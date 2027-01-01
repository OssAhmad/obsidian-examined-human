import type { Database } from 'sql.js';
import { parseDatabaseTime, type CalendarEvent } from '../../events.ts';
import { dailyFormSections } from '../../forms/form-document.ts';
import { parseSessionRowFields } from '../../forms/session-row.ts';
import { checkRow, rowError } from '../../forms/row-diagnostics.ts';
import { assertValuationHistorySchema, resolveEntity, resolveTaxonomy, taxonomyCodes, queryRows, type AliasEntityTable, type ResolvedEntity } from '../database-utils.ts';
import { parseExerciseSets, parseSessionInterval, optionalNumber, entries, reviewDailyBody } from './parse.ts';
import type { ParsedDailyNote, ParsedSession } from './parsed.ts';

export function validateFacts(db: Database, parsed: ParsedDailyNote, errors: string[], warnings: string[], review = false): void {
  if (parsed.valuationRates.length > 0) {
    try {
      assertValuationHistorySchema(db);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  for (const metric of ['mood', 'energy', 'stress']) {
    const value = parsed.metrics[metric];
    if (value != null && (typeof value !== 'number' || value < -2 || value > 2)) {
      errors.push(rowError(parsed.metricLocations?.get(metric), `${metric} must be between -2 and 2.`));
      if (review) parsed.metrics[metric] = null;
    }
  }
  for (const metric of ['weight_kg', 'sleep_hours', 'calories', 'protein_g']) {
    const value = parsed.metrics[metric];
    if (value != null && (typeof value !== 'number' || value < 0)) {
      errors.push(rowError(parsed.metricLocations?.get(metric), `${metric} cannot be negative.`));
      if (review) parsed.metrics[metric] = null;
    }
  }
  const intervals: Array<{ start: string; end: string; ordinal: number }> = [];
  for (const session of parsed.sessions) {
    checkRow(errors, session.location, () => {
      resolveSession(db, session, errors, review);
      if (session.parsedInterval) intervals.push({ start: session.parsedInterval.start, end: session.parsedInterval.end, ordinal: session.ordinal });
    });
  }
  intervals.sort((left, right) => left.start.localeCompare(right.start));
  for (let index = 1; index < intervals.length; index += 1) {
    if (intervals[index].start < intervals[index - 1].end) {
      warnings.push(`Overlapping sessions #${intervals[index - 1].ordinal} and #${intervals[index].ordinal} (allowed).`);
    }
  }
  for (const transaction of parsed.transactions) {
    checkRow(errors, transaction.location, () => {
      transaction.amount = optionalNumber(transaction.amountRaw, `Transaction #${transaction.ordinal} amount`, errors);
      if (!transaction.amountRaw) errors.push(`Transaction #${transaction.ordinal} amount is empty.`);
      transaction.resolvedAccount = resolveDailyEntity(db, transaction.account, 'accounts', review);
      if (!transaction.account) errors.push(`Transaction #${transaction.ordinal} account is empty.`);
      else if (!transaction.resolvedAccount) errors.push(`Unknown account in transaction #${transaction.ordinal}: '${transaction.account}'.`);
      transaction.resolvedEngagement = resolveDailyEntity(db, transaction.engagement, 'engagements', review);
      if (!transaction.engagement) {
        errors.push(`Transaction #${transaction.ordinal} engagement is empty; provide an engagement name or alias.`);
      } else if (!transaction.resolvedEngagement) {
        errors.push(`Unknown engagement in transaction #${transaction.ordinal}: '${transaction.engagement}'.`);
      }
    });
  }
  if (review) {
    parsed.sessions = parsed.sessions.filter(validReviewSession);
    parsed.transactions = parsed.transactions.filter(row => row.amount != null && row.resolvedAccount && row.resolvedEngagement);
  }
  const exerciseSessions = parsed.sessions.flatMap((session, index) => session.sessionType?.code === 'exercise' && validReviewSession(session) ? [index] : []);
  for (const exercise of parsed.exercises) {
    checkRow(errors, exercise.location, () => {
      const owner = exercise.ownerOrdinal == null ? (exerciseSessions.length === 1 ? exerciseSessions[0] : -1)
        : parsed.sessions.findIndex(session => session.ordinal === exercise.ownerOrdinal && validReviewSession(session));
      if (owner < 0) errors.push(exercise.ownerOrdinal == null
        ? 'Exercise Details need an owning session. Choose it with | session: #N, where N is the session row number.'
        : `Exercise Details reference unavailable same-day session #${exercise.ownerOrdinal}.`);
      else exercise.sessionIndex = owner;
      exercise.resolvedExercise = resolveDailyEntity(db, exercise.exercise, 'exercises', review);
      if (!exercise.resolvedExercise) errors.push(`Unknown exercise: '${exercise.exercise}'.`);
      try {
        exercise.sets = parseExerciseSets(exercise.setsRaw, exercise.setNotes);
      } catch (error) {
        errors.push(`Exercise '${exercise.exercise}': ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }
  if (review) {
    parsed.exercises = parsed.exercises.filter(row => row.sessionIndex !== undefined && row.resolvedExercise && row.sets.length > 0);
  }
  for (const milestone of parsed.milestones) {
    checkRow(errors, milestone.location, () => {
      if(!milestone.milestone.trim()||!milestone.metric.trim()||!milestone.value.trim()) {
        errors.push('Enter a milestone name, metric, and value.');
        return;
      }
      milestone.resolvedEngagement = resolveDailyEntity(db, milestone.engagement, 'engagements', review);
      if (!milestone.resolvedEngagement) {
        errors.push(`Unknown engagement in milestone '${milestone.milestone}': '${milestone.engagement}'.`);
        return;
      }
      if (!milestone.sessionInterval) {
        errors.push(`Milestone '${milestone.milestone}' requires an owner session interval.`);
        return;
      }
      const target = parseSessionInterval(milestone.sessionInterval);
      if (!target) {
        errors.push(`Milestone '${milestone.milestone}' has invalid session interval '${milestone.sessionInterval}'.`);
        return;
      }
      const matches = parsed.sessions.map((session, index) => ({ session, index })).filter(({ session }) => (
        session.resolvedEngagement?.id === milestone.resolvedEngagement?.id
        && session.parsedInterval?.start === target.start
        && session.parsedInterval?.end === target.end
      ));
      if (matches.length !== 1) {
        errors.push(`Milestone '${milestone.milestone}' must reference exactly one same-engagement session at '${milestone.sessionInterval}'; found ${matches.length}.`);
      } else milestone.sessionIndex = matches[0].index;
    });
  }
  errors.push(...parsed.mealInspection.errors);
  warnings.push(...parsed.mealInspection.warnings);
}

function resolveDailyEntity(db: Database, name: string, table: AliasEntityTable, review: boolean): ResolvedEntity | null {
  try {
    return resolveEntity(db, name, table);
  } catch (error) {
    if (review && error instanceof Error && error.message.startsWith('Ambiguous ')) return null;
    throw error;
  }
}

function resolveSession(db: Database, session: ParsedSession, errors?: string[], review = false): void {
  session.parsedInterval = parseSessionInterval(session.interval);
  if (!session.parsedInterval) errors?.push(`Session #${session.ordinal} has an invalid interval '${session.interval}'.`);
  session.sessionType = session.type ? resolveTaxonomy(db, 'session_types', session.type) : null;
  if (session.type && !session.sessionType) errors?.push(`Unknown session type '${session.type}'. Supported: ${taxonomyCodes(db, 'session_types').join(', ')}.`);
  session.resolvedEngagement = resolveDailyEntity(db, session.engagement, 'engagements', review);
  if (!session.engagement) errors?.push(`Session #${session.ordinal} has an empty engagement.`);
  else if (!session.resolvedEngagement) errors?.push(`Unknown engagement in session #${session.ordinal}: '${session.engagement}'.`);
  else {
    const row = queryRows(db, `
      SELECT engagement_type.code
      FROM engagements AS engagement
      JOIN engagement_types AS engagement_type ON engagement_type.id = engagement.type_id
      WHERE engagement.id = ?
    `, [session.resolvedEngagement.id])[0];
    session.engagementType = String(row?.code ?? '');
  }
}

function validReviewSession(session: ParsedSession): boolean {
  return session.parsedInterval != null && session.resolvedEngagement != null && (!session.type || session.sessionType != null);
}

/** Resolve one row with the same grammar and catalogs as Daily Assessment. */
export function reviewSessionRow(db: Database, line: string, ordinal: number): ParsedSession | null {
  const fields = parseSessionRowFields(line);
  if (!fields) return null;
  const session: ParsedSession = {
    ...fields, ordinal, parsedInterval: null, sessionType: null,
    resolvedEngagement: null, engagementType: '',
  };
  resolveSession(db, session, undefined, true);
  return validReviewSession(session) ? session : null;
}

export function sessionDeletionBlocked(db: Database, id: number | string | null): boolean {
  return queryRows(db,'SELECT 1 FROM session_exercises WHERE session_id=? UNION ALL SELECT 1 FROM engagement_milestones WHERE session_id=? LIMIT 1',[id,id]).length > 0;
}

export function reviewDailySessions(db: Database, date: string, sourceText: string): CalendarEvent[] {
  const body = reviewDailyBody(sourceText, date);
  if (body == null) return [];
  const sessions = dailyFormSections(body, []).get('sessions');
  return entries(sessions?.content).flatMap((line, index) => {
    const session = reviewSessionRow(db, line, index + 1);
    if (!session) return [];
    const interval = session.parsedInterval!;
    const name = session.resolvedEngagement!.name;
    return [{
      id: `pending:${date}:${session.ordinal}`,
      date, title: name, engagementName: name, engagementType: session.engagementType,
      sessionType: session.sessionType?.code ?? '', notes: session.notes || null,
      kind: 'timed', sourceKind: 'planned', planningSource: 'daily-note', pendingReview: true,
      startMinutes: parseDatabaseTime(interval.start)!,
      endMinutes: parseDatabaseTime(interval.end)!,
      durationMinutes: interval.durationMinutes,
    }];
  });
}
