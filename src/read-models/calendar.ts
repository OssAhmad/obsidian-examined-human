import type { Database } from 'sql.js';
import { queryRows as rows, hasTableColumns as hasColumns } from './sql.ts';
import { finiteNumber as nullableNumber, trimmedText as nullableText } from './values.ts';
import { validateSchema } from './core-schema.ts';
import type { PendingDailySources } from '../forms/pending-daily-sources.ts';
import { reviewDailySessions } from '../logger/daily/resolve.ts';
import { parseDatabaseTime, titleForEngagement } from '../events.ts';
import { attachExerciseDetails, attachMilestoneDetails } from './session-details.ts';
import { sessionDraftOverlays } from './session-draft-evidence.ts';

import type { CalendarDayState, CalendarEvent, DataIssue } from '../events.ts';
import type { ProjectionResult } from '../commitments/projection.ts';

export interface SessionQueryResult {
  events: CalendarEvent[];
  issues: DataIssue[];
  dayStates: Record<string, CalendarDayState>;
  importedDates?: string[];
  projection?: ProjectionResult;
}

export type ParsedCalendarDrafts = Map<string, { text: string; events: CalendarEvent[] }>;

const PLANNING_COLUMNS: Record<string, string[]> = {
  note_sources: ['id', 'note_date', 'lifecycle_state', 'parse_status', 'last_error'],
  planned_sessions: [
    'id', 'source_note_id', 'source_ordinal', 'date', 'start_time', 'end_time', 'duration_minutes',
    'time_is_estimated', 'session_type_raw', 'resolved_session_type_id',
    'engagement_raw', 'resolved_engagement_id',
    'notes', 'warning_text',
  ],
};

function hasPlanningSchema(db: Database): boolean {
  return Object.entries(PLANNING_COLUMNS).every(([table, required]) => hasColumns(db, table, required));
}

export function importedNoteDates(db: Database, startDate: string, endDate: string): Set<string> {
  if (!hasColumns(db, 'imported_notes', ['note_date'])) return new Set();
  return new Set(rows(db, `
    SELECT DISTINCT note_date
    FROM imported_notes
    WHERE note_date >= ? AND note_date <= ?
  `, [startDate, endDate]).map((row) => String(row.note_date)));
}

function queryPlanningState(
  db: Database,
  startDate: string,
  endDate: string,
  todayDate: string,
  importedDates: Set<string>,
): { dayStates: Record<string, CalendarDayState>; unfinalizedDates: Set<string> } {
  const dayStates: Record<string, CalendarDayState> = {};
  const unfinalizedDates = new Set<string>();
  if (!hasPlanningSchema(db)) return { dayStates, unfinalizedDates };

  const sourceRows = rows(db, `
    SELECT note_date, lifecycle_state, parse_status, last_error
    FROM note_sources
    WHERE note_date >= ? AND note_date <= ?
      AND note_date = ?
      AND lifecycle_state NOT IN ('finalized', 'deleted')
  `, [startDate, endDate, todayDate]);
  for (const row of sourceRows) {
    const date = String(row.note_date);
    if (importedDates.has(date)) continue;
    unfinalizedDates.add(date);
    dayStates[date] = {
      source: 'planned',
      lifecycleState: String(row.lifecycle_state),
      overdue: date < todayDate,
      message: nullableText(row.last_error),
    };
  }
  return { dayStates, unfinalizedDates };
}

function queryPlannedEvents(
  db: Database,
  startDate: string,
  endDate: string,
  importedDates: Set<string>,
  todayDate: string,
  issues: DataIssue[],
): CalendarEvent[] {
  if (!hasPlanningSchema(db)) return [];
  const plannedRows = rows(db, `
    SELECT ps.id,
           ps.date,
           ps.start_time,
           ps.end_time,
           ps.duration_minutes,
           ps.time_is_estimated,
           ps.session_type_raw,
           ps.engagement_raw,
           ps.notes,
           ps.warning_text,
           st.code AS resolved_session_type,
           e.name AS resolved_engagement_name,
           et.code AS resolved_engagement_type
    FROM planned_sessions AS ps
    JOIN note_sources AS ns ON ns.id = ps.source_note_id
    LEFT JOIN engagements AS e ON e.id = ps.resolved_engagement_id
    LEFT JOIN engagement_types AS et ON et.id = e.type_id
    LEFT JOIN session_types AS st ON st.id = ps.resolved_session_type_id
    WHERE ps.date >= ? AND ps.date <= ?
      AND ps.date = ?
      AND ns.lifecycle_state NOT IN ('finalized', 'deleted')
    ORDER BY ps.date, ps.start_time, ps.source_ordinal, ps.id
  `, [startDate, endDate, todayDate]);

  const events: CalendarEvent[] = [];
  for (const row of plannedRows) {
    const date = String(row.date);
    if (importedDates.has(date)) continue;
    const id = `planned:${String(row.id)}`;
    const start = parseDatabaseTime(String(row.start_time ?? ''));
    const end = parseDatabaseTime(String(row.end_time ?? ''));
    if (start == null || end == null || end <= start) {
      issues.push({ sessionId: id, message: `Planned session ${id} has an invalid display time.` });
      continue;
    }

    const rawEngagement = String(row.engagement_raw ?? '').trim();
    const engagementName = (nullableText(row.resolved_engagement_name) ?? rawEngagement) || 'Untitled session';
    const warningText = nullableText(row.warning_text);
    events.push({
      id,
      date,
      sessionType: nullableText(row.resolved_session_type) ?? String(row.session_type_raw ?? '').trim(),
      engagementName,
      engagementType: nullableText(row.resolved_engagement_type) ?? '',
      title: titleForEngagement(engagementName),
      kind: 'timed',
      startMinutes: start,
      endMinutes: end,
      durationMinutes: nullableNumber(row.duration_minutes) ?? end - start,
      notes: nullableText(row.notes),
      sourceKind: 'planned',
      planningSource: 'daily-note',
      timeEstimated: Number(row.time_is_estimated) === 1,
      planningWarnings: warningText ? warningText.split('\n').filter(Boolean) : [],
    });
  }
  return events;
}

export function querySessions(
  db: Database,
  startDate: string,
  endDate: string,
  todayDate = startDate,
  includePlanning = true,
  pendingSources?: PendingDailySources,
  includeDetails = true,
  parsedDrafts?: ParsedCalendarDrafts,
): SessionQueryResult {
  validateSchema(db);
  const draftEvents = (date: string, text: string): CalendarEvent[] => {
    const cached = parsedDrafts?.get(date);
    if (cached?.text === text) return cached.events;
    const events = reviewDailySessions(db, date, text);
    parsedDrafts?.set(date, { text, events });
    return events;
  };
  const importedDates = includePlanning ? importedNoteDates(db, startDate, endDate) : new Set<string>();
  const { dayStates, unfinalizedDates } = includePlanning
    ? queryPlanningState(db, startDate, endDate, todayDate, importedDates)
    : { dayStates: {}, unfinalizedDates: new Set<string>() };
  const draftMarkdownByDate = new Map<string, string>();
  const legacyDraftDates = new Set<string>();
  if (includePlanning && hasColumns(db, 'eh_daily_review', ['date', 'validated', 'draft_markdown', 'draft_metrics'])) {
    const hasDraftRows = hasColumns(db, 'eh_daily_draft_rows', ['date', 'section']);
    const legacySql = hasDraftRows
      ? `EXISTS(SELECT 1 FROM eh_daily_draft_rows d WHERE d.date = r.date AND d.section = 'Sessions')`
      : '0';
    for (const draft of rows(db, `
      SELECT r.date, r.draft_markdown, ${legacySql} AS has_legacy_sessions
      FROM eh_daily_review r
      WHERE r.date >= ? AND r.date <= ?
        AND r.validated = 0
        AND (r.draft_markdown IS NOT NULL OR ${legacySql})
    `, [startDate, endDate])) {
      const date = String(draft.date);
      if (typeof draft.draft_markdown === 'string') draftMarkdownByDate.set(date, draft.draft_markdown);
      else if (Number(draft.has_legacy_sessions) === 1) legacyDraftDates.add(date);
    }
  }
  const sourceRows = rows(db, `
    SELECT s.id,
           s.date,
           s.start_time,
           s.end_time,
           s.duration_minutes,
           st.code AS session_type,
           s.notes,
           e.name AS engagement_name,
           et.code AS engagement_type
    FROM sessions AS s
    JOIN engagements AS e ON e.id = s.engagement_id
    LEFT JOIN session_types AS st ON st.id = s.session_type_id
    JOIN engagement_types AS et ON et.id = e.type_id
    WHERE s.date >= ? AND s.date <= ?
  `, [startDate, endDate]);

  const events: CalendarEvent[] = [];
  const issues: DataIssue[] = [];
  const canonicalByDateId = new Map<string, CalendarEvent>();
  for (const row of sourceRows) {
    const date = String(row.date);
    if (draftMarkdownByDate.has(date)) continue;
    if (includePlanning && date > todayDate && !legacyDraftDates.has(date)) continue;
    if (unfinalizedDates.has(date) && !pendingSources?.has(date) && !legacyDraftDates.has(date)) continue;
    const id = String(row.id);
    const start = parseDatabaseTime(String(row.start_time ?? ''));
    const end = parseDatabaseTime(String(row.end_time ?? ''));
    if (start == null || end == null || end <= start) {
      issues.push({ sessionId: id, message: `Session ${id} has an invalid time range.` });
      continue;
    }

    const sessionType = String(row.session_type ?? '').trim();
    const engagementName = String(row.engagement_name ?? '').trim();
    // A legacy NULL duration is missing evidence, not a zero-minute session.
    const durationValue = nullableNumber(row.duration_minutes);
    const durationMinutes = durationValue != null && durationValue >= 0
      ? Math.round(durationValue)
      : end - start;
    const event: CalendarEvent = {
      id,
      date,
      sessionType,
      engagementName,
      engagementType: String(row.engagement_type ?? ''),
      title: titleForEngagement(engagementName),
      kind: 'timed',
      startMinutes: start,
      endMinutes: end,
      durationMinutes,
      notes: row.notes == null ? null : String(row.notes),
      sourceKind: 'actual',
    };

    if (sessionType.toLowerCase() === 'chor') {
      event.dataWarning = `Session ${id} uses the invalid type "chor". Correct it in EH.db.`;
      issues.push({ sessionId: id, message: event.dataWarning });
    }
    if (legacyDraftDates.has(date)) canonicalByDateId.set(`stored:${id}`, event);
    else events.push(event);
  }

  if (legacyDraftDates.size > 0) {
    const overlays = sessionDraftOverlays(db, startDate, endDate, [...canonicalByDateId.values()].map(event => ({
      id: `stored:${event.id}`, date: event.date, engagement: 0, engagementName: event.engagementName,
      start: event.startMinutes, end: event.endMinutes, sessionType: event.sessionType || null,
    })), false);
    for (const date of legacyDraftDates) {
      const overlay = overlays.get(date);
      if (!overlay) continue;
      for(const item of overlay.rows){
        const itemId = item.id ?? '';
        if(itemId.startsWith('stored:')){
          const original = canonicalByDateId.get(itemId);
          if(original) events.push(original);
        } else {
          events.push({
            id: itemId,
            date: item.date,
            sessionType: item.sessionType ?? '',
            engagementName: item.engagementName ?? '',
            engagementType: item.engagementType ?? '',
            title: titleForEngagement(item.engagementName ?? ''),
            kind: 'timed',
            startMinutes: item.start,
            endMinutes: item.end,
            durationMinutes: item.end - item.start,
            notes: item.notes ?? null,
            draftRowKey: item.draftRowKey,
            sourceKind: 'planned',
            planningSource: 'daily-note',
            pendingReview: true,
          });
        }
      }
      dayStates[date] = {
        source: 'planned', lifecycleState: 'draft', overdue: false,
        pendingReview: true, message: 'Saved Daily draft awaiting validation.',
      };
    }
  }

  if (includeDetails) {
    attachExerciseDetails(db, startDate, endDate, events);
    attachMilestoneDetails(db, startDate, endDate, events);
  }
  if (includePlanning) {
    for (const [date, text] of draftMarkdownByDate) {
      if (date < startDate || date > endDate) continue;
      events.push(...draftEvents(date, text));
      dayStates[date] = {
        source: 'planned', lifecycleState: 'draft', overdue: false,
        pendingReview: true, message: 'Saved Daily draft awaiting validation.',
      };
    }
    const storedDates = new Set(sourceRows.map(row => String(row.date)));
    for (const [date, text] of pendingSources ?? []) {
      if (date < startDate || date > endDate || importedDates.has(date)
        || draftMarkdownByDate.has(date) || legacyDraftDates.has(date)) continue;
      if (!storedDates.has(date) && text != null) events.push(...draftEvents(date, text));
      if (!storedDates.has(date)) dayStates[date] = {
        source: 'planned', lifecycleState: 'pending-review', overdue: date < todayDate,
        pendingReview: true, message: 'Unimported Daily Form. Open Daily Assessment to review import readiness.',
      };
      else delete dayStates[date];
    }
    if (!pendingSources?.has(todayDate) && !draftMarkdownByDate.has(todayDate) && !legacyDraftDates.has(todayDate)) {
      events.push(...queryPlannedEvents(db, startDate, endDate, importedDates, todayDate, issues));
    }
  }
  for (const [date, state] of Object.entries(dayStates)) {
    if (state.pendingReview) continue;
    if (state.overdue) {
      issues.push({
        message: `${date} is awaiting finalization. Open its journal note for EH Logger feedback.`,
      });
    } else if (state.message) {
      issues.push({
        message: `${date} has planning-form issues. Open its journal note or run EH Logger in dry-run mode.`,
      });
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes || a.id.localeCompare(b.id));
  return {
    events,
    issues,
    dayStates,
    ...(includePlanning && importedDates.size > 0 ? { importedDates: [...importedDates].sort() } : {}),
  };
}
