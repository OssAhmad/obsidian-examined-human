import type { Database } from 'sql.js';
import type { Commitment, CommitmentEvidence } from '../commitments/rules.ts';
import { parseDatabaseTime } from '../events.ts';
import { importedNoteDates } from '../examined-human-query.ts';
import { reviewDailySessions } from '../logger/daily-note.ts';
import { resolveEntity } from '../logger/database-utils.ts';
import type { PendingDailySources } from '../pending-daily-sources.ts';
import { queryRows } from './sql.ts';

export interface CommitmentEvidenceInput {
  commitments: readonly Commitment[];
  start: string;
  end: string;
  pendingDays: PendingDailySources;
}

export function queryCommitmentEvidence(db: Database, input: CommitmentEvidenceInput): Map<string, CommitmentEvidence> {
  const { commitments, start, end, pendingDays } = input;
  const receipts = importedNoteDates(db, start, end);
  const stored = queryRows(db, `
    SELECT date, engagement_id, start_time, end_time, duration_minutes
    FROM sessions WHERE date >= ? AND date <= ?
  `, [start, end]);
  for (const row of stored) receipts.add(String(row.date));

  const draftByDate = new Map([...pendingDays].flatMap(([date, text]) => (
    date < start || date > end || receipts.has(date) || text == null
      ? [] : [[date, reviewDailySessions(db, date, text)] as const]
  )));
  const result = new Map<string, CommitmentEvidence>();
  for (const { path, rule } of commitments) {
    if (rule.mode !== 'time') continue;
    const recorded = new Map<string, number>();
    const draft = new Map<string, number>();
    try {
      const engagements = rule.engagements.map(name => {
        const entity = resolveEntity(db, name, 'engagements');
        if (!entity) throw new Error(`Unknown engagement “${name}”.`);
        return entity;
      });
      const ids = new Set(engagements.map(entity => entity.id));
      const names = new Set(engagements.map(entity => entity.name));
      for (const row of stored) {
        if (!ids.has(Number(row.engagement_id))) continue;
        const startTime = parseDatabaseTime(String(row.start_time ?? ''));
        const endTime = parseDatabaseTime(String(row.end_time ?? ''));
        if (startTime == null || endTime == null || endTime <= startTime) continue;
        const duration = Number(row.duration_minutes ?? NaN);
        const minutes = Number.isFinite(duration) && duration >= 0 ? Math.round(duration) : endTime - startTime;
        const date = String(row.date);
        recorded.set(date, (recorded.get(date) ?? 0) + minutes);
      }
      for (const [date, events] of draftByDate) {
        const minutes = events.filter(event => names.has(event.engagementName))
          .reduce((total, event) => total + event.durationMinutes, 0);
        if (minutes) draft.set(date, minutes);
      }
      result.set(path, { recorded, draft });
    } catch (error) {
      result.set(path, { recorded, draft, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}
