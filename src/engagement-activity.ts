import { addIsoDays } from './domain/date.ts';
import { startOfWeek } from './commitments/schedule.ts';
import type { EngagementActivityRecord } from './read-models/engagement.ts';

const WINDOW_DAYS = 55 * 7;

export function engagementHeatmapStart(startDate: string | null, firstLoggedDate: string | null, end: string): string {
  const start = startDate ?? firstLoggedDate ?? addIsoDays(end, 1 - WINDOW_DAYS);
  return !startDate && start < addIsoDays(end, 1 - 730) ? addIsoDays(end, 1 - WINDOW_DAYS) : start;
}

export function buildEngagementHeatmap(activity: EngagementActivityRecord[], start: string, end: string, weekly: boolean, firstDayOfWeek = 1) {
  const totals = new Map<string, number>();
  for (const { date, totalMinutes } of activity) {
    if (date < start || date > end) continue;
    const key = weekly ? startOfWeek(date, firstDayOfWeek) : date;
    totals.set(key, (totals.get(key) ?? 0) + totalMinutes);
  }
  const cells: Array<{ date: string; start: string; end: string; minutes: number }> = [];
  const step = weekly ? 7 : 1;
  for (let date = weekly ? startOfWeek(start, firstDayOfWeek) : start; date <= end;) {
    const last = weekly ? addIsoDays(date, 6) : date;
    cells.push({ date, start: date < start ? start : date, end: last > end ? end : last, minutes: totals.get(date) ?? 0 });
    if (last >= end) break;
    date = addIsoDays(date, step);
  }
  return cells;
}
