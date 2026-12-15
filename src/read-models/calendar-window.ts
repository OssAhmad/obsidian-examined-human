import type { Database } from 'sql.js';
import type { PendingDailySources } from '../forms/pending-daily-sources.ts';
import { querySessions, type ParsedCalendarDrafts, type SessionQueryResult } from './calendar.ts';
import { queryCommitmentOccurrences } from './commitment-occurrences.ts';
import { addIsoDays } from '../domain/date.ts';
import { queryRows } from './sql.ts';
import { projectCommitments, type ProjectionOptions } from '../commitments/projection.ts';
import { hasEngagementHierarchy } from '../domain/engagement-hierarchy.ts';

/** Use identical bounds and history for the Obsidian and Android calendars. */
export async function queryCalendarWindow(
  db: Database,
  startDate: string,
  endDate: string,
  todayDate: string,
  includePlanning = true,
  pendingSources?: PendingDailySources | ((from: string, through: string) => Promise<PendingDailySources>),
  projectionOptions?: Pick<ProjectionOptions,'now'|'earliest'|'latest'>,
): Promise<SessionQueryResult> {
  const defs = projectionOptions && endDate >= todayDate
    ? queryCommitmentOccurrences(db, addIsoDays(startDate > todayDate ? startDate : todayDate, -1), endDate, todayDate)
      .filter(def => def.scopeIds.length && def.outcomes.some(period =>
        (period.end >= todayDate && (period.state === 'open' || period.state === 'upcoming')) ||
        (period.end >= addIsoDays(todayDate,-1) && (def.schedule.overnight ||
          (def.schedule.kind === 'weekly' && def.schedule.fixedSlots?.some(slot => slot.start > slot.end))))))
    : [];
  const projectionStart = defs.length ? addIsoDays(todayDate, -366) : startDate;
  const historyStart = startDate < projectionStart ? startDate : projectionStart;
  const deadline = defs.flatMap(def => def.outcomes.filter(period =>
    period.state === 'open' || period.state === 'upcoming').map(period => period.end)).sort().at(-1) ?? endDate;
  const cap = defs.length ? addIsoDays(endDate, 366) : endDate;
  const historyEnd = deadline < endDate ? endDate : deadline > cap ? cap : deadline;
  const pending = typeof pendingSources === 'function'
    ? await pendingSources(historyStart, historyEnd)
    : pendingSources;
  const parsedDrafts: ParsedCalendarDrafts | undefined = defs.length ? new Map() : undefined;
  const result = querySessions(db, startDate, endDate, todayDate, includePlanning, pending, true, parsedDrafts);
  if (projectionOptions && defs.length) {
    const history = querySessions(db, historyStart, historyEnd, todayDate, true, pending, false, parsedDrafts);
    const engagements = queryRows(db, `SELECT e.id,e.name,t.code AS type,${hasEngagementHierarchy(db)?'e.color':'NULL'} AS color
      FROM engagements e JOIN engagement_types t ON t.id=e.type_id`).map(row => ({
        id: Number(row.id), name: String(row.name), type: String(row.type), color: row.color == null ? null : String(row.color),
      }));
    result.projection = projectCommitments(defs, engagements, history.events, {from:startDate,through:endDate,today:todayDate,importedDates:new Set(history.importedDates),...projectionOptions});
  }
  return result;
}
