import { addIsoDays, isIsoDate } from '../domain/date.ts';
import { ehFormFrontmatterEntry } from '../form-status.ts';

export const WEEKDAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'] as const;
type Weekday = typeof WEEKDAYS[number];
export type CommitmentSchedule = 'daily' | 'weekly' | 'once';
export interface Commitment {
  path: string;
  title: string;
  schedule: CommitmentSchedule;
  start: string;
  end: string | null;
  weekdays: Weekday[];
  rule: { mode: 'manual'; completed: string[] } | { mode: 'time'; minutes: number; engagements: string[] };
}

export interface CommitmentPeriod {
  key: string;
  start: string;
  end: string;
  state: 'done' | 'draft' | 'open' | 'past' | 'upcoming' | 'unavailable';
  recorded: number;
  draft: number;
}

export interface CommitmentEvidence {
  recorded: ReadonlyMap<string, number>;
  draft: ReadonlyMap<string, number>;
  error?: string;
}

export function isCommitmentNote(properties: Record<string, unknown>): boolean {
  const marker = ehFormFrontmatterEntry(properties)?.[1];
  return typeof marker === 'string' && marker.trim().toLowerCase() === 'commitment';
}

export function commitmentWeekStart(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addIsoDays(date, -((day + 1) % 7));
}

function stringList(value: unknown, label: string): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string' && item.trim())) {
    throw new Error(`${label} must be a list of nonempty values.`);
  }
  return [...new Set((value as string[]).map(item => item.trim()))];
}

export function parseCommitment(properties: Record<string, unknown>, path: string, title: string): Commitment {
  const schedule = properties.commitment_schedule;
  const mode = properties.commitment_mode;
  const start = properties.commitment_start;
  const end = properties.commitment_end ?? null;
  const weekdays = stringList(properties.commitment_weekdays, 'Weekdays');
  if (schedule !== 'daily' && schedule !== 'weekly' && schedule !== 'once') {
    throw new Error('Schedule must be daily, weekly, or once.');
  }
  if (typeof start !== 'string' || !isIsoDate(start)
    || (end !== null && (typeof end !== 'string' || !isIsoDate(end) || end < start))) {
    throw new Error('Enter a valid start date and an optional end date on or after it.');
  }
  if (weekdays.length && (schedule !== 'daily' || !weekdays.every(day => WEEKDAYS.includes(day as Weekday)))) {
    throw new Error('Weekdays are available for daily commitments. Use sat, sun, mon, tue, wed, thu, or fri.');
  }
  if (schedule === 'once' && end !== null) throw new Error('Use only the start date for a one-time commitment.');
  const base: Omit<Commitment, 'rule'> = { path, title, schedule, start, end, weekdays: weekdays as Weekday[] };
  if (mode === 'manual') {
    const completed = stringList(properties.commitment_completed, 'Completed periods');
    if (completed.some(date => !isIsoDate(date) || (schedule === 'weekly' && commitmentWeekStart(date) !== date))) {
      throw new Error('Completed periods must be dates. Use Saturday dates for weekly commitments.');
    }
    return { ...base, rule: { mode, completed } };
  }
  if (mode === 'time') {
    if (schedule === 'once') throw new Error('A one-time commitment uses manual checkoff.');
    const minutes = properties.commitment_minutes;
    const engagements = stringList(properties.commitment_engagements, 'Engagements');
    if (typeof minutes !== 'number' || !Number.isSafeInteger(minutes) || minutes <= 0 || !engagements.length) {
      throw new Error('A time target needs a positive whole number of minutes and at least one engagement.');
    }
    return { ...base, rule: { mode, minutes, engagements } };
  }
  throw new Error('Completion mode must be manual or time.');
}

export function commitmentPeriods(
  commitment: Commitment, from: string, to: string, today: string, evidence?: CommitmentEvidence,
): CommitmentPeriod[] {
  const first = from > commitment.start ? from : commitment.start;
  const last = commitment.end && commitment.end < to ? commitment.end : to;
  if (first > last) return [];
  const weekly = commitment.schedule === 'weekly';
  const periods: CommitmentPeriod[] = [];
  for (let key = weekly ? commitmentWeekStart(first) : first; key <= last; key = addIsoDays(key, weekly ? 7 : 1)) {
    if (commitment.schedule === 'once' && key !== commitment.start) break;
    if (commitment.weekdays.length && !commitment.weekdays.includes(WEEKDAYS[(new Date(`${key}T00:00:00Z`).getUTCDay() + 1) % 7])) continue;
    const start = commitment.start > key ? commitment.start : key;
    const periodEnd = weekly ? addIsoDays(key, 6) : key;
    const end = commitment.end && commitment.end < periodEnd ? commitment.end : periodEnd;
    let recorded = 0;
    let draft = 0;
    for (let date = start; date <= end && date <= today; date = addIsoDays(date, 1)) {
      recorded += evidence?.recorded.get(date) ?? 0;
      draft += evidence?.draft.get(date) ?? 0;
    }
    const rule = commitment.rule;
    const state = start > today ? 'upcoming'
      : rule.mode === 'time' && (!evidence || evidence.error) ? 'unavailable'
      : (rule.mode === 'manual' ? rule.completed.includes(key) : recorded >= rule.minutes) ? 'done'
      : rule.mode === 'time' && recorded + draft >= rule.minutes ? 'draft'
      : end < today ? 'past' : 'open';
    periods.push({ key, start, end, state, recorded, draft });
    if (commitment.schedule === 'once') break;
  }
  return periods;
}
