import type { Database } from 'sql.js';
import { queryRows } from '../read-models/sql.ts';
import { inputTimeMinutes } from '../domain/time.ts';
import type { SessionPredicate } from './conditions.ts';
import type { Period } from './schedule.ts';
import type { SessionEvidenceRow } from './evidence-details.ts';

export interface SessionObservation {
  date: string;
  id?: string;
  engagementName?: string;
  engagement: number;
  start: number;
  end: number;
  sessionType: string | null;
}

export function importedSessionObservations(db: Database, period: Period, imported: ReadonlySet<string>): SessionObservation[] {
  return queryRows(db, `SELECT s.id,s.date,s.engagement_id,e.name,s.start_time,s.end_time,st.code AS session_type
    FROM sessions s LEFT JOIN session_types st ON st.id=s.session_type_id LEFT JOIN engagements e ON e.id=s.engagement_id
    WHERE s.date BETWEEN ? AND ?`, [period.start, period.end]).flatMap(row => {
    const date = String(row.date);
    const start = inputTimeMinutes(String(row.start_time));
    const end = inputTimeMinutes(String(row.end_time), true);
    if (!imported.has(date) || start == null || end == null || end <= start) return [];
    return [{ id: 'stored:' + String(row.id), date, engagementName: row.name == null ? undefined : String(row.name), engagement: Number(row.engagement_id), start, end, sessionType: row.session_type == null ? null : String(row.session_type) }];
  });
}

function unionMinutes(intervals: SessionObservation[]): number {
  let right = 0, minutes = 0;
  for (const row of intervals.sort((a, b) => a.start - b.start)) {
    minutes += Math.max(0, row.end - Math.max(row.start, right));
    right = Math.max(right, row.end);
  }
  return minutes;
}

export function measureSessionEvidence(
  activity: readonly SessionObservation[], ids: ReadonlySet<number>, period: Period, predicate: SessionPredicate,
): { value: number; contributions: Record<number, number>; dates: Set<string>; sessions: SessionEvidenceRow[] } {
  const days = new Map<string, SessionObservation[]>();
  const sessions: SessionEvidenceRow[] = [];
  for (const row of activity) {
    if (row.date < period.start || row.date > period.end || (predicate.scope !== 'all' && !ids.has(row.engagement))) continue;
    if (predicate.sessionType && row.sessionType !== predicate.sessionType) continue;
    const start = Math.max(row.start, predicate.window?.start ?? 0);
    const end = Math.min(row.end, predicate.window?.end ?? 1440);
    if (end <= start) continue;
    if (row.id) sessions.push({ id: row.id, date: row.date, engagementId: row.engagement, engagementName: row.engagementName,
      start: row.start, end: row.end, includedStart: start, includedEnd: end, sessionType: row.sessionType });
    const existing = days.get(row.date);
    if (existing) existing.push({ ...row, start, end });
    else days.set(row.date, [{ ...row, start, end }]);
  }
  const measure = (rows: SessionObservation[]): number => predicate.kind === 'count'
    ? rows.length : predicate.kind === 'distinct_days' ? Number(rows.length > 0) : unionMinutes(rows);
  let value = 0;
  const contributions: Record<number, number> = {};
  for (const day of days.values()) {
    value += measure(day);
    const groups = new Map<number, SessionObservation[]>();
    for (const row of day) {
      const own = groups.get(row.engagement);
      if (own) own.push(row);
      else groups.set(row.engagement, [row]);
    }
    for (const [id, rows] of groups) contributions[id] = (contributions[id] ?? 0) + measure(rows);
  }
  return { value, contributions, dates: new Set(days.keys()), sessions };
}
