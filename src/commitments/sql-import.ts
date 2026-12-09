import type { Database } from 'sql.js';
import type { DailyImportResult } from '../logger/daily-note.ts';
import { runDatabaseTransaction } from '../logger/persistence/sqlite-transaction.ts';
import { definitions, hasCommitmentSchema } from './definitions.ts';
import { evaluateClosingCommitments } from './evaluation.ts';
import { closingPeriod } from './schedule.ts';
import type { SqlRuleResult } from './sql-rules.ts';

export interface CommitmentSqlNote {
  name: string;
  status: 'no-data' | 'invalid' | 'error' | 'timeout';
  message?: string;
}

export async function finalizeClosingSqlRules(db: Database, date: string, result: Pick<DailyImportResult,'commitmentResults'|'commitmentSqlNotes'>, reference = 'USD'): Promise<void> {
  if (!hasCommitmentSchema(db)) return;
  const rules = definitions(db).flatMap(def => {
    if (def.condition.kind !== 'sql' || !closingPeriod(def.schedule, date, def.weekStart, def.start, def.end, def.discontinued)) return [];
    return [{ id: def.id, name: def.name, sql: def.condition.sql, date }];
  });
  if (!rules.length) return;
  const { executeSqlRules } = await import('./sql-runner.ts');
  // This is the staged, integrity-checked, in-memory database including this
  // closing import. The live vault database remains untouched until persistence.
  const snapshot = db.export();
  const replies = await executeSqlRules(async () => snapshot, rules);
  const outcomes = new Map<number, SqlRuleResult>();
  const notes: CommitmentSqlNote[] = [];
  rules.forEach((rule, index) => {
    const reply = replies[index];
    outcomes.set(rule.id, reply);
    if (reply.status === 'no-data') notes.push({ name: rule.name, status: reply.status });
    else if ('message' in reply) notes.push({ name: rule.name, status: reply.status, message: reply.message });
  });
  const sqlOutcomes = runDatabaseTransaction(db, staged => evaluateClosingCommitments(staged, date, reference, outcomes));
  result.commitmentResults = [...(result.commitmentResults ?? []), ...sqlOutcomes];
  if (notes.length) result.commitmentSqlNotes = notes;
}
