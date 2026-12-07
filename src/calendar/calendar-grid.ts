import { moment, Notice, Platform, type App } from 'obsidian';
import type { CalendarDayState, CalendarEvent } from '../events.ts';
import { renderDaySessions } from './session-element.ts';
import { SessionDetailsModal } from './SessionDetailsModal.ts';

export const GUTTER_WIDTH = 68;
export const MOBILE_GUTTER_WIDTH = 48;
const HEADER_HEIGHT = 58;
const MOBILE_HEADER_HEIGHT = 48;

export interface CalendarStageActions {
  canAddSession?: (date: string) => boolean;
  onAddSession?: (date: string, dayEvents: CalendarEvent[]) => Promise<void> | void;
  onEditStagedSession?: (event: CalendarEvent) => Promise<void> | void;
}

export interface CalendarGrid {
  scroll: HTMLElement;
  dispose: () => void;
}

export function stagedDailySessionOrdinal(event: CalendarEvent): number | undefined {
  if (event.sourceKind !== 'planned' || event.planningSource !== 'daily-note' || !event.pendingReview) return undefined;
  const match = /^pending:\d{4}-\d{2}-\d{2}:(\d+)$/.exec(event.id);
  return match ? Number(match[1]) : undefined;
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

/** Shared fixed-range Calendar surface, independent of viewport/navigation. */
export function renderCalendarGrid(parent: HTMLElement, app: App, rangeStart: moment.Moment, rangeEnd: moment.Moment,
  eventsByDate: Map<string, CalendarEvent[]>, dayStates: Record<string, CalendarDayState>,
  dayWidth: number, pxPerMinute: number, sessionColors: Record<string, string>, openDailyLog: (date: string) => Promise<void>,
  reminders: Record<string,string[]> = {}, gutterWidth = GUTTER_WIDTH, stageActions?: CalendarStageActions): CalendarGrid {
    const days: moment.Moment[] = [];
    for (let day = rangeStart.clone(); day.isSameOrBefore(rangeEnd, 'day'); day.add(1, 'day'))
      days.push(day.clone());

    const scroll = parent.createDiv({ cls: 'examined-human-scroll' });
    const headerHeight = Platform.isMobile ? MOBILE_HEADER_HEIGHT : HEADER_HEIGHT;

    const grid = scroll.createDiv({ cls: 'examined-human-grid' });
    grid.style.setProperty('--examined-human-day-width', `${dayWidth}px`);
    grid.style.setProperty('--examined-human-px-per-minute', `${pxPerMinute}px`);
    grid.style.setProperty('--examined-human-header-height', `${headerHeight}px`);
    grid.style.gridTemplateColumns = `${gutterWidth}px repeat(${days.length}, ${dayWidth}px)`;
    grid.style.gridTemplateRows = `${Object.keys(reminders).length ? headerHeight + 36 : headerHeight}px ${1440 * pxPerMinute}px`;

    const corner = grid.createDiv({ cls: 'examined-human-grid-corner' });
    corner.setText('Time');

    const now = moment();
    const today = now.format('YYYY-MM-DD');
    for (let index = 0; index < days.length; index++) {
      const day = days[index];
      const date = day.format('YYYY-MM-DD');
      const relation = date === today ? 'today' : date < today ? 'past' : 'future';
      const dayState = dayStates[date];
      const dayEvents = eventsByDate.get(date) ?? [];
      const canAdd = Boolean(stageActions?.onAddSession && stageActions.canAddSession?.(date));
      const dayHeader = grid.createEl('button', {
        attr: { type: 'button', 'aria-label': `Open daily log for ${date}` },
        cls: [
          'examined-human-day-header',
          `examined-human-day-header--${relation}`,
          dayState?.overdue ? 'examined-human-day-header--awaiting' : '',
          canAdd ? 'eh-day-header--has-add' : '',
        ].filter(Boolean).join(' '),
      });
      dayHeader.style.setProperty('--examined-human-grid-column', String(index + 2));
      dayHeader.addEventListener('click', () => {
        void openDailyLog(date).catch(error => new Notice(`Could not open daily log: ${String(error)}`));
      });
      if (dayState) {
        dayHeader.setAttribute(
          'title',
          dayState.message
            || (dayState.overdue
              ? 'This journal note is awaiting historical finalization.'
              : 'This date is sourced from a planned journal note.'),
        );
      }
      dayHeader.createSpan({ cls: 'examined-human-day-weekday', text: day.format('ddd') });
      dayHeader.createSpan({ cls: 'examined-human-day-date', text: day.format('MMM D') });
      if (dayState?.pendingReview) dayHeader.createSpan({ cls: 'examined-human-day-pending', text: 'Unimported' });
      const items=reminders[date]??[];
      if(items.length) dayHeader.createSpan({cls:'eh-calendar-reminders',text:items.join(' · '),attr:{title:items.join('\n')}});
      if (canAdd) {
        const addButton = grid.createEl('button', {
          text: '+',
          cls: 'eh-calendar-add-session',
          attr: { type: 'button', 'aria-label': `Add session for ${date}`, title: `Add session for ${date}` },
        });
        addButton.style.setProperty('--examined-human-grid-column', String(index + 2));
        addButton.addEventListener('click', (clickEvent) => {
          clickEvent?.stopPropagation?.();
          void Promise.resolve(stageActions?.onAddSession?.(date, dayEvents));
        });
      }
    }

    const hourGutter = grid.createDiv({ cls: 'examined-human-hour-gutter' });
    for (let hour = 0; hour < 24; hour++) {
      const label = hourGutter.createDiv({ cls: 'examined-human-hour-label', text: `${String(hour).padStart(2, '0')}:00` });
      label.style.top = `${hour * 60 * pxPerMinute}px`;
    }

    const columns = new Map<Element, {
      events: CalendarEvent[];
      cards?: HTMLElement;
      nearby: boolean;
    }>();
    const openSession = (event: CalendarEvent) => {
      const onEditStaged = stageActions?.onEditStagedSession && stagedDailySessionOrdinal(event) !== undefined
        ? () => stageActions.onEditStagedSession?.(event)
        : undefined;
      new SessionDetailsModal(app, event, () => openDailyLog(event.date), onEditStaged).open();
    };
    const Observer = scroll.ownerDocument?.defaultView?.IntersectionObserver;
    const observer = Observer ? new Observer(entries => {
      for (const entry of entries) {
        const state = columns.get(entry.target);
        if (!state) continue;
        state.nearby = entry.isIntersecting;
        if (state.nearby && !state.cards) {
          const column = entry.target as HTMLElement;
          // A static wrapper lets the absolute-positioned cards use the day column.
          state.cards = column.createDiv();
          renderDaySessions(state.cards, app, state.events, pxPerMinute, sessionColors, openSession);
        } else if (!state.nearby && state.cards
          && !state.cards.contains(state.cards.ownerDocument.activeElement)) {
          state.cards.remove();
          state.cards = undefined;
        }
      }
    }, { root: scroll, rootMargin: `0px ${2 * dayWidth}px` }) : null;

    for (let index = 0; index < days.length; index++) {
      const day = days[index];
      const date = day.format('YYYY-MM-DD');
      const relation = date === today ? 'today' : date < today ? 'past' : 'future';
      const column = grid.createDiv({
        cls: [
          'examined-human-day-column',
          `examined-human-day-column--${relation}`,
          dayStates[date]?.overdue ? 'examined-human-day-column--awaiting' : '',
        ].filter(Boolean).join(' '),
      });
      column.style.setProperty('--examined-human-grid-column', String(index + 2));
      column.dataset.date = date;
      column.style.backgroundSize = `100% ${60 * pxPerMinute}px, 100% ${30 * pxPerMinute}px`;

      const events = eventsByDate.get(date);
      if (events?.length) {
        if (observer) {
          columns.set(column, { events, nearby: false });
          observer.observe(column);
          column.addEventListener('focusout', (event) => {
            const state = columns.get(column);
            if (!state?.cards || state.nearby) return;
            const destination = event.relatedTarget;
            const NodeClass = column.ownerDocument.defaultView?.Node;
            if (NodeClass && destination instanceof NodeClass && state.cards.contains(destination)) return;
            state.cards.remove();
            state.cards = undefined;
          });
        } else renderDaySessions(column, app, events, pxPerMinute, sessionColors, openSession);
      }

      if (relation === 'today') {
        const nowLine = column.createDiv({ cls: 'examined-human-now-line' });
        nowLine.style.top = `${(now.hours() * 60 + now.minutes()) * pxPerMinute}px`;
      }
    }

    return {
      scroll,
      dispose: () => {
        observer?.disconnect();
        columns.clear();
      },
    };
}
