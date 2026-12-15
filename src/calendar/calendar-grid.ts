import { moment, Notice, Platform, type App } from 'obsidian';
import type { CalendarDayState, CalendarEvent } from '../events.ts';
import { SessionDetailsModal } from './SessionDetailsModal.ts';
import { GUTTER_WIDTH, renderPortableCalendarGrid, type CalendarGridDay, type CalendarGrid,
  type CalendarStageActions, type CalendarGridHost } from './grid-renderer.ts';
export { GUTTER_WIDTH, MOBILE_GUTTER_WIDTH, type CalendarGrid, type CalendarStageActions, type CalendarGridHost } from './grid-renderer.ts';

export function canonicalSessionId(event: CalendarEvent): number | undefined {
  const id = Number(event.id);
  return event.sourceKind === 'actual' && /^[1-9]\d*$/.test(event.id) && Number.isSafeInteger(id) ? id : undefined;
}

export function editableSessionTarget(event: CalendarEvent): { recordId?: number; rowKey?: string } | undefined {
  const recordId = canonicalSessionId(event);
  if (recordId !== undefined) return { recordId };
  if (event.planningSource === 'commitment' || !event.pendingReview) return undefined;
  if (event.draftRowKey) return { rowKey: event.draftRowKey };
  const pending = /^pending:\d{4}-\d{2}-\d{2}:([1-9]\d*)$/.exec(event.id);
  if (pending) return { rowKey: `markdown:${pending[1]}` };
  const draft = /^draft:\d{4}-\d{2}-\d{2}:([1-9]\d*)$/.exec(event.id);
  if (draft) return { rowKey: `draft:${draft[1]}` };
  return undefined;
}

export function suggestAvailableSessionSlot(
  dayEvents: ReadonlyArray<Pick<CalendarEvent, 'startMinutes' | 'endMinutes' | 'planningSource'>>,
  todayDate: string,
  targetDate: string,
  nowMinutes: number,
  defaultStartHour: number,
): { start: number; end: number } {
  const defaultAnchor = Math.max(0, Math.min(23 * 60, Math.round(defaultStartHour * 60)));
  const anchorStart = targetDate === todayDate
    ? Math.max(defaultAnchor, Math.min(23 * 60, Math.ceil(nowMinutes / 15) * 15))
    : defaultAnchor;
  const occupied = dayEvents
    .filter((event) => event.planningSource !== 'commitment' && event.endMinutes > event.startMinutes)
    .map((event) => ({
      start: Math.max(0, Math.min(1439, event.startMinutes)),
      end: Math.max(0, Math.min(1439, event.endMinutes)),
    }))
    .sort((left, right) => left.start - right.start || left.end - right.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const interval of occupied) {
    const last = merged.at(-1);
    if (last && interval.start <= last.end) last.end = Math.max(last.end, interval.end);
    else merged.push({ ...interval });
  }
  const freeGaps: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const busy of merged) {
    if (busy.start > cursor) freeGaps.push({ start: cursor, end: busy.start });
    cursor = Math.max(cursor, busy.end);
  }
  if (cursor < 1439) freeGaps.push({ start: cursor, end: 1439 });

  const containingAnchor = freeGaps.find((gap) => gap.start <= anchorStart && gap.end - anchorStart >= 30);
  if (containingAnchor) return { start: anchorStart, end: Math.min(containingAnchor.end, anchorStart + 60) };
  const afterAnchor = freeGaps.find((gap) => gap.end > anchorStart && gap.end - Math.max(gap.start, anchorStart) >= 30);
  if (afterAnchor) {
    const start = Math.max(afterAnchor.start, anchorStart);
    return { start, end: Math.min(afterAnchor.end, start + 60) };
  }
  const anyLongGap = freeGaps.find((gap) => gap.end - gap.start >= 30);
  if (anyLongGap) return { start: anyLongGap.start, end: Math.min(anyLongGap.end, anyLongGap.start + 60) };
  const anyShortGap = freeGaps.find((gap) => gap.end - gap.start >= 15);
  if (anyShortGap) return { start: anyShortGap.start, end: Math.min(anyShortGap.end, anyShortGap.start + 60) };
  const fallbackStart = Math.min(1424, anchorStart);
  return { start: fallbackStart, end: Math.min(1439, fallbackStart + 60) };
}

/** Obsidian adapter around the shared fixed-range grid. */
export function renderCalendarGrid(parent: HTMLElement, app: App, rangeStart: moment.Moment, rangeEnd: moment.Moment,
  eventsByDate: Map<string, CalendarEvent[]>, dayStates: Record<string, CalendarDayState>,
  dayWidth: number, pxPerMinute: number, sessionColors: Record<string, string>, openDailyLog: (date: string) => Promise<void>,
  reminders: Record<string,string[]> = {}, gutterWidth = GUTTER_WIDTH, stageActions?: CalendarStageActions,
  host?: CalendarGridHost): CalendarGrid {
  const days: CalendarGridDay[] = [];
  for (let day = rangeStart.clone(); day.isSameOrBefore(rangeEnd, 'day'); day.add(1, 'day')) {
    days.push({date: day.format('YYYY-MM-DD'), label: day.format('MMM D'), weekday: day.format('ddd')});
  }
  const now = moment();
  const openSession = (event: CalendarEvent) => {
    const edit = stageActions?.onEditSession && editableSessionTarget(event) !== undefined
      ? () => stageActions.onEditSession?.(event)
      : undefined;
    new SessionDetailsModal(app, event, () => openDailyLog(event.date), edit).open();
  };
  return renderPortableCalendarGrid(parent, createEl, days, eventsByDate, dayStates, dayWidth, pxPerMinute,
    sessionColors, openDailyLog, openSession, now.format('YYYY-MM-DD'), now.hours() * 60 + now.minutes(),
    Platform.isMobile, reminders, gutterWidth, stageActions, host,
    error => new Notice(`Could not open daily log: ${String(error)}`), true);
}
