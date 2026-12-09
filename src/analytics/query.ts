import type { Database } from 'sql.js';
import { ANALYSIS_LIMITS, type AnalysisQuery, type AnalysisResult, type AnalysisValue } from './types.ts';

/** Restrict queries to one well-balanced SQL expression placed within a
 * SELECT subquery. SQLite itself validates the expression grammar. This is
 * deliberately narrower than a SQL shell; the isolated database is also
 * query-only and has no access to the canonical writer. */
export function readExpression(source: string): string {
  if (!source.trim() || source.length > ANALYSIS_LIMITS.sqlCharacters) {
    throw new Error('Enter a SQL query of at most 32,768 characters.');
  }
  let quote = '', depth = 0, first = '', terminator = -1;
  let onlyWhitespaceAfterTerminator = true;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i], next = source[i + 1];
    if (quote) {
      if (ch === quote) {
        if (next === quote && quote !== ']') i++;
        else quote = '';
      }
      continue;
    }
    if (ch === '-' && next === '-') {
      const end = source.indexOf('\n', i + 2);
      i = end < 0 ? source.length : end;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) throw new Error('Unclosed SQL comment.');
      i = end + 1;
      continue;
    }
    if (/\s/.test(ch)) continue;
    if (terminator >= 0) {
      onlyWhitespaceAfterTerminator = false;
      break;
    }
    if (!first && /[a-z]/i.test(ch)) first = /^[a-z]+/i.exec(source.slice(i))?.[0].toUpperCase() ?? '';
    if (ch === "'" || ch === '"' || ch === '`' || ch === '[') quote = ch === '[' ? ']' : ch;
    else if (ch === '(') depth++;
    else if (ch === ')') {
      if (--depth < 0) throw new Error('Unbalanced SQL parentheses.');
    } else if (ch === ';') {
      if (depth !== 0) throw new Error('Use a single SELECT query.');
      terminator = i;
    }
  }
  if (quote || depth !== 0) throw new Error('Unclosed SQL string or parentheses.');
  if (!onlyWhitespaceAfterTerminator || !['SELECT', 'WITH', 'VALUES'].includes(first)) {
    throw new Error('Analysis accepts one read-only SELECT, WITH or VALUES query.');
  }
  return source.slice(0, terminator < 0 ? source.length : terminator).trim();
}

/** Only drains a bounded number of rows from a prepared statement. */
export function runAnalysisQuery(db: Database, input: AnalysisQuery): AnalysisResult {
  const expression = readExpression(input.sql);
  const rowLimit = Math.min(ANALYSIS_LIMITS.rows, Math.max(1, Math.floor(input.rowLimit ?? ANALYSIS_LIMITS.rows)));
  if (!Number.isFinite(rowLimit)) throw new Error('Invalid analytical row limit.');
  db.run('PRAGMA query_only = ON');
  const statement = db.prepare(`SELECT * FROM (\n${expression}\n) LIMIT ${rowLimit + 1}`);
  try {
    statement.bind(input.params);
    const columns = statement.getColumnNames();
    if (columns.length > ANALYSIS_LIMITS.columns) throw new Error('Query returned too many columns (maximum 64).');
    const rows: AnalysisValue[][] = [];
    let size = 0, truncated = false;
    while (statement.step()) {
      if (rows.length === rowLimit) {
        truncated = true;
        break;
      }
      const row = statement.get().map(value => {
        if (value instanceof Uint8Array) return `[BLOB: ${value.byteLength} bytes]`;
        if (typeof value === 'string') {
          if (value.length > ANALYSIS_LIMITS.cellCharacters) throw new Error('A result cell exceeds the text limit.');
          size += value.length;
        } else size += 16;
        return value;
      });
      if (size > ANALYSIS_LIMITS.resultCharacters) throw new Error('Query result exceeds the size limit. Narrow your query.');
      rows.push(row);
    }
    return { columns, rows, truncated };
  } finally {
    statement.free();
  }
}
