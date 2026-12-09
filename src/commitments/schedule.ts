import { addIsoDays, requireIsoDate } from '../domain/date.ts';
export interface Period {
  start: string;
  end: string;
}
export interface WeeklyFixedSlot { day: number; start: number; end: number }
export type Schedule = ({
  kind: 'once' | 'daily' | 'monthly' | 'seasonal' | 'yearly';
} | {
  kind: 'weekly';
  fixedSlots?: WeeklyFixedSlot[];
} | {
  kind: 'weekdays';
  days: number[];
} | {
  kind: 'anniversary';
  monthDay: string;
}) & { overnight?: { start: string; end: string } };
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function weekday(date: string): number { return new Date(date + 'T00:00:00Z').getUTCDay(); }
export function startOfWeek(date: string, first = 1): string {
  return addIsoDays(date, -((weekday(date) - first + 7) % 7));
}
export function parseWeekday(raw: string): number {
  const value = raw.trim().toLowerCase();
  const index = WEEKDAYS.findIndex(day => day.toLowerCase() === value || ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][WEEKDAYS.indexOf(day)] === value);
  if (index < 0)
    throw new Error('Use a weekday such as Mon or Saturday.');
  return index;
}
export function parseSchedule(raw: string): Schedule {
  const value = raw.trim().toLowerCase();
  const anniversary = /^yearly on (\d{2}-\d{2})$/.exec(value);
  if (anniversary) {
    // Leap-day anniversaries occur only in leap years; no invented substitute date.
    requireIsoDate('2000-' + anniversary[1], 'Annual date');
    return { kind: 'anniversary', monthDay: anniversary[1] };
  }
  const kinds = ['once', 'daily', 'weekly', 'monthly', 'seasonal', 'yearly'] as const;
  const kind = kinds.find(candidate => candidate === value);
  if (kind)
    return { kind };
  if (value.startsWith('every ')) {
    const days = [...new Set(value.slice(6).split(',').map(parseWeekday))].sort();
    if (days.length)
      return { kind: 'weekdays', days };
  }
  throw new Error('Use once, daily, every Mon, Wed, Fri, weekly, monthly, seasonal, yearly or yearly on MM-DD.');
}
export function parseLifetime(raw: string): {
  start: string;
  end: string | null;
} {
  const parts = raw.split('..');
  if (parts.length > 2)
    throw new Error('Use YYYY-MM-DD..YYYY-MM-DD or YYYY-MM-DD..');
  const start = parts[0].trim(), end = parts[1]?.trim() || null;
  requireIsoDate(start, 'Commitment start');
  if (end)
    requireIsoDate(end, 'Commitment end');
  if (end && end < start)
    throw new Error('Commitment end precedes start.');
  return { start, end };
}
export function calendarPeriod(schedule: Schedule, date: string, first: number, lifetime: {
  start: string;
  end: string | null;
}): Period | null {
  if (schedule.kind === 'once') {
    const end = lifetime.end ?? lifetime.start;
    return date >= lifetime.start && date <= end ? { start: lifetime.start, end } : null;
  }
  if (schedule.kind === 'anniversary')
    return date.slice(5) === schedule.monthDay ? { start: date, end: date } : null;
  if (schedule.kind === 'weekdays' && !schedule.days.includes(weekday(date)))
    return null;
  if (schedule.kind === 'daily' || schedule.kind === 'weekdays')
    return { start: date, end: date };
  if (schedule.kind === 'weekly') {
    const start = startOfWeek(date, first);
    return { start, end: addIsoDays(start, 6) };
  }
  const d = new Date(date + 'T00:00:00Z');
  const span = schedule.kind === 'monthly' ? 1 : schedule.kind === 'seasonal' ? 3 : 12;
  const month = Math.floor(d.getUTCMonth() / span) * span;
  d.setUTCMonth(month, 1);
  const start = d.toISOString().slice(0, 10);
  d.setUTCMonth(month + span, 0);
  return { start, end: d.toISOString().slice(0, 10) };
}
export function closingPeriod(schedule: Schedule, date: string, first: number, start: string, end: string | null, discontinued: string | null): Period | null {
  if (date < start || (end && date > end) || (discontinued && date >= discontinued))
    return null;
  const period = calendarPeriod(schedule, date, first, { start, end });
  return period?.end === date ? period : null;
}
export function daysInPeriod(period: Period): number {
  return Math.round((Date.parse(period.end) - Date.parse(period.start)) / 86400000) + 1;
}
