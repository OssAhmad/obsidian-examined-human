import { AnalyticsClient } from '../analytics/client.ts';
import { runSqlRuleBatch } from './sql-rules.ts';

/** Use a separate background worker from dashboard analysis. Its only database
 * is a private copy of the explicitly provided snapshot. */
export function executeSqlRules(readSnapshot: () => Promise<Uint8Array>, rules: readonly { sql: string; date: string }[]) {
  return runSqlRuleBatch(new AnalyticsClient(readSnapshot), rules);
}
