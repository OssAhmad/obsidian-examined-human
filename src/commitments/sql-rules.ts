import { readExpression } from '../analytics/query.ts';
import type { AnalysisQuery, AnalysisResult } from '../analytics/types.ts';
import { requireIsoDate } from '../domain/date.ts';

export const SQL_RULE_MILLISECONDS = 2_000;
export const SQL_BATCH_MILLISECONDS = 10_000;

export type SqlRuleResult = { status: 'pass' | 'fail' | 'no-data' }
  | { status: 'invalid' | 'error' | 'timeout'; message: string };

export function classifySqlRuleResult(result: AnalysisResult): SqlRuleResult {
  const shapeError = { status: 'invalid', message: 'Return one column and at most one row, with integer 1 (pass), integer 0 (fail), or NULL (no data).' } as const;
  if (result.columns.length !== 1 || result.rows.length > 1 || result.truncated) return shapeError;
  if (result.rows.length === 0 || result.rows[0][0] === null) return { status: 'no-data' };
  const value = result.rows[0][0];
  return value === 1 ? { status: 'pass' } : value === 0 ? { status: 'fail' } : shapeError;
}

interface RuleClient {
  query(path: string, query: AnalysisQuery): Promise<AnalysisResult>;
  invalidate(): void;
}

export async function runSqlRuleBatch(
  client: RuleClient,
  rules: readonly { sql: string; date: string }[],
  now = () => performance.now(),
): Promise<SqlRuleResult[]> {
  const batchDeadline = now() + SQL_BATCH_MILLISECONDS;
  const results: SqlRuleResult[] = [];
  try {
    for (const { sql, date } of rules) {
      const stopAt = Math.min(batchDeadline, now() + SQL_RULE_MILLISECONDS);
      const remaining = stopAt - now();
      if (remaining <= 0) {
        results.push({ status: 'timeout', message: 'The 10-second SQL batch budget was exhausted.' });
        continue;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const expression = readExpression(sql);
        requireIsoDate(date, 'SQL evaluation date');
        const reply = await Promise.race([
          client.query('commitment-rules', { sql: expression, params: { ':evaluation_date': date }, rowLimit: 1 }),
          new Promise<null>(resolve => { timer = globalThis.setTimeout(() => resolve(null), remaining); }),
        ]);
        if (reply === null || now() >= stopAt) {
          client.invalidate();
          results.push({ status: 'timeout', message: 'This SQL rule ran out of time.' });
        } else {
          results.push(classifySqlRuleResult(reply));
        }
      } catch (error) {
        results.push({ status: 'error', message: error instanceof Error ? error.message : String(error) });
      } finally {
        globalThis.clearTimeout(timer);
      }
    }
    return results;
  } finally {
    client.invalidate();
  }
}
