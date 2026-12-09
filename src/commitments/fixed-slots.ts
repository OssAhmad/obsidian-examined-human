import { inputTimeMinutes } from '../domain/time.ts';
import { formatMinutesAsClock } from '../events.ts';
import type { Condition } from './conditions.ts';
import { parseWeekday, WEEKDAYS, type Schedule, type WeeklyFixedSlot } from './schedule.ts';

export function parseWeeklyFixedSlots(raw: string): WeeklyFixedSlot[] {
  const segments = raw.split(',');
  if (segments.length > 35) throw new Error('Use at most 35 fixed session slots per week.');
  const slots = segments.map(segment => {
    const match = /^([a-z]+)\s+(\d{1,2}:?\d{2})\s*-\s*(\d{1,2}:?\d{2})$/i.exec(segment.trim());
    if (!match) throw new Error('Use fixed slots like Mon 09:00-10:00, Wed 14:00-15:00.');
    const day = parseWeekday(match[1]);
    const start = inputTimeMinutes(match[2]), end = inputTimeMinutes(match[3], true);
    if (start === null || end === null || end === start) throw new Error('A fixed slot needs two different valid times.');
    return { day, start, end };
  }).sort((a,b) => a.day - b.day || a.start - b.start);
  const segmentsByDay = slots.flatMap(slot => slot.end > slot.start ? [slot] : [
    { day: slot.day, start: slot.start, end: 1440 },
    ...(slot.end > 0 ? [{ day: (slot.day + 1) % 7, start: 0, end: slot.end }] : []),
  ]).sort((a,b) => a.day - b.day || a.start - b.start);
  if (segmentsByDay.some((slot, i) => i > 0 && segmentsByDay[i - 1].day === slot.day && segmentsByDay[i - 1].end > slot.start))
    throw new Error('Fixed slots in the same commitment cannot overlap.');
  return slots;
}

export function formatWeeklyFixedSlots(slots: readonly WeeklyFixedSlot[]): string {
  return slots.map(slot => `${WEEKDAYS[slot.day]} ${formatMinutesAsClock(slot.start)}-${formatMinutesAsClock(slot.end)}`).join(', ');
}

export function withWeeklyFixedSlots(schedule: Schedule, slots: WeeklyFixedSlot[], condition: Condition,
  plannedStart: string | null, plannedEnd: string | null): Schedule {
  if (!slots.length) return schedule.kind === 'weekly' ? { kind: 'weekly' } : schedule;
  if (schedule.kind !== 'weekly' || condition.kind !== 'duration' ||
      (condition.compare !== '>=' && condition.compare !== '>') || condition.target <= 0 ||
      ('sessionType' in condition && condition.sessionType != null) || ('scope' in condition && condition.scope === 'all'))
    throw new Error('Fixed slots need a weekly linked session-duration minimum, such as sessions.duration >= 12h.');
  if (plannedStart !== null || plannedEnd !== null)
    throw new Error('Fixed slots cannot be combined with planned_start or planned_end.');
  const window = condition.window;
  if (window && slots.some(slot => slot.start < window.start || slot.end > window.end || (slot.end < slot.start && (window.start !== 0 || window.end !== 1440))))
    throw new Error('Fixed slots must fit inside the duration rule’s time window.');
  return { kind: 'weekly', fixedSlots: slots };
}
