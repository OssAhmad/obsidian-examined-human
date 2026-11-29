import type { Database } from 'sql.js';
import { importedNoteDates, querySessions } from './calendar.ts';
import { reviewDailySessions } from '../logger/daily/resolve.ts';
import { reviewWeeklyPlan } from '../logger/legacy/weekly.ts';
import type { PendingDailySources } from '../forms/pending-daily-sources.ts';
import { queryRows } from './sql.ts';
import { queryWeeklyAssessment, type WeeklyAssessmentQueryResult } from './weekly.ts';

export interface WeeklyReviewInput {
  weekStartDate: string;
  weekEndDate: string;
  today: string;
  pendingDays: PendingDailySources;
  pendingPlan?: { text: string; fileName: string };
}

export function queryWeeklyReview(db: Database, input: WeeklyReviewInput): WeeklyAssessmentQueryResult | null {
  const { weekStartDate, weekEndDate, today, pendingDays, pendingPlan } = input;
  const end = weekEndDate < today ? weekEndDate : today;
  const storedDates = importedNoteDates(db, weekStartDate, end);
  for (const row of queryRows(db, 'SELECT DISTINCT date FROM sessions WHERE date >= ? AND date <= ?', [weekStartDate, end])) {
    storedDates.add(String(row.date));
  }
  const pendingMinutes = new Map<string, number>();
  for (const [date, text] of pendingDays) {
    if (date < weekStartDate || date > end || storedDates.has(date) || text == null) continue;
    for (const event of reviewDailySessions(db, date, text)) {
      pendingMinutes.set(event.engagementName, (pendingMinutes.get(event.engagementName) ?? 0) + event.durationMinutes);
    }
  }

  let result: WeeklyAssessmentQueryResult | null;
  if (pendingPlan) {
    const plan = reviewWeeklyPlan(db, pendingPlan.text, weekStartDate);
    if (!plan) return null;
    const actuals = new Map<string, number>();
    for (const event of querySessions(db, weekStartDate, end, today, false).events) {
      actuals.set(event.engagementName, (actuals.get(event.engagementName) ?? 0) + event.durationMinutes);
    }
    const names = new Map(queryRows(db, 'SELECT id, name FROM engagements').map(row => [Number(row.id), String(row.name)]));
    result = {
      ...plan, weekStartDate, weekEndDate, sourceFileName: pendingPlan.fileName,
      previousWeekStart: null, nextWeekStart: null,
      commitments: plan.commitments.map(commitment => {
        const engagementName = names.get(commitment.engagementId)!;
        return { ...commitment, id: commitment.ordinal, engagementName, actualMinutes: actuals.get(engagementName) ?? 0 };
      }),
    };
  } else {
    result = queryWeeklyAssessment(db, weekStartDate);
    if (result?.weekStartDate !== weekStartDate) {
      const actuals = new Map<string, number>();
      for (const event of querySessions(db, weekStartDate, end, today, false).events) {
        actuals.set(event.engagementName, (actuals.get(event.engagementName) ?? 0) + event.durationMinutes);
      }
      const names = [...new Set([...actuals.keys(), ...pendingMinutes.keys()])].sort();
      result = {
        weekStartDate, weekEndDate, sourceFileName: '', mainOutcome: null, importantDeadline: null, constraintOrRisk: null,
        previousWeekStart: null, nextWeekStart: null,
        commitments: names.map((engagementName, id) => ({
          id, ordinal: id + 1, engagementName, actualMinutes: actuals.get(engagementName) ?? 0,
          targetMinutes: 0, commitmentText: '',
        })),
      };
    }
  }
  return result && {
    ...result,
    commitments: result.commitments.map(commitment => {
      const minutes = pendingMinutes.get(commitment.engagementName) ?? 0;
      return { ...commitment, pendingMinutes: minutes, actualMinutes: commitment.actualMinutes + minutes };
    }),
  };
}
