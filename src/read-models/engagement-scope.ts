import type { Database } from 'sql.js';
import { engagementScopeIds } from '../domain/engagement-hierarchy.ts';
import { requireIsoDate } from '../domain/date.ts';
import { parseDatabaseTime } from '../events.ts';
import { queryRows } from './sql.ts';
/** Explicit aggregate read model. The existing Engagement Dashboard remains
 * direct-only until its range/scope controls are redesigned. */
export function queryEngagementScope(db: Database, engagementId: number, recursive: boolean, start: string, end: string) {
  requireIsoDate(start, 'Scope start');
  requireIsoDate(end, 'Scope end');
  if (start > end)
    throw new Error('Scope start must precede its end.');
  const ids = engagementScopeIds(db, [{ id: engagementId, recursive }]);
  const scope = new Set(ids);
  const sessions = queryRows(db, 'SELECT * FROM sessions WHERE date BETWEEN ? AND ? ORDER BY date,start_time,id', [start, end])
    .filter(row => scope.has(Number(row.engagement_id)));
  const transactions = queryRows(db, `SELECT t.*,a.currency FROM transactions t JOIN accounts a ON a.id=t.account_id
  WHERE t.date BETWEEN ? AND ? ORDER BY t.date,t.id`, [start, end])
    .filter(row => scope.has(Number(row.category)));
  const milestones = queryRows(db, 'SELECT * FROM engagement_milestones WHERE date BETWEEN ? AND ? ORDER BY date,id', [start, end])
    .filter(row => scope.has(Number(row.engagement_id)));
  const intervals = new Map<string, Array<{
    start: number;
    end: number;
  }>>();
  for (const row of sessions) {
    const from = parseDatabaseTime(String(row.start_time ?? ''));
    const to = parseDatabaseTime(String(row.end_time ?? ''));
    if (from == null || to == null || from >= to)
      continue;
    const key = String(row.date), day = intervals.get(key) ?? [];
    day.push({ start: from, end: to });
    intervals.set(key, day);
  }
  const activity = [...intervals].map(([date, day]) => {
    let totalMinutes = 0, right = 0;
    for (const interval of day.sort((left, next) => left.start - next.start)) {
      totalMinutes += Math.max(0, interval.end - Math.max(right, interval.start));
      right = Math.max(right, interval.end);
    }
    return { date, totalMinutes };
  });
  const currencyTotals = new Map<string, {
    inflow: number;
    outflow: number;
  }>();
  for (const row of transactions) {
    const unit = String(row.currency ?? ''), amount = Number(row.amount);
    const total = currencyTotals.get(unit) ?? { inflow: 0, outflow: 0 };
    if (amount < 0)
      total.outflow -= amount;
    else
      total.inflow += amount;
    currencyTotals.set(unit, total);
  }
  return { engagementIds: ids, sessions, transactions, milestones, activity,
    totalMinutes: activity.reduce((sum, day) => sum + day.totalMinutes, 0),
    currencyTotals: [...currencyTotals].map(([currency, totals]) => ({ currency, ...totals, net: totals.inflow - totals.outflow })) };
}
