import type { CalendarDayState, CalendarEvent } from '../events.ts';
import { appendElement, type ElementFactory } from './calendar-dom.ts';
import { renderPortableDaySessions } from './session-renderer.ts';

export const GUTTER_WIDTH = 68;
export const MOBILE_GUTTER_WIDTH = 48;
export const MOBILE_PX_PER_MINUTE = 0.78;
const HEADER_HEIGHT = 58;
const MOBILE_HEADER_HEIGHT = 48;
const RECENT_CALENDAR_COLUMNS = 4;

export interface CalendarStageActions {
  canAddSession?: (date: string) => boolean;
  onAddSession?: (date: string, dayEvents: CalendarEvent[]) => Promise<void> | void;
  onEditSession?: (event: CalendarEvent) => Promise<void> | void;
}

export interface CalendarGrid {
  scroll: HTMLElement;
  timeGutter: HTMLElement;
  setCompactHeaderVisible?: (visible: boolean) => void;
  dispose: () => void;
}

export interface CalendarGridHost {
  scroll: HTMLElement;
  body: HTMLElement;
  compactStickyHeader?: boolean;
}

interface DayCards {
  events: CalendarEvent[];
  cards?: HTMLElement;
}

export interface CalendarGridDay { date: string; label: string; weekday: string }

export function renderPortableCalendarGrid(parent: HTMLElement, makeElement: ElementFactory, days: CalendarGridDay[],
  eventsByDate: Map<string, CalendarEvent[]>, dayStates: Record<string, CalendarDayState>,
  dayWidth: number, pxPerMinute: number, sessionColors: Record<string, string>, openDailyLog: (date: string) => Promise<void>,
  openSession: (event: CalendarEvent) => void, today: string, nowMinutes: number, mobile: boolean,
  reminders: Record<string,string[]> = {}, gutterWidth = GUTTER_WIDTH, stageActions?: CalendarStageActions,
  host?: CalendarGridHost, onOpenError?: (error: unknown) => void, virtualize = false): CalendarGrid {
    const scroll = host?.scroll ?? appendElement(parent, 'div', { cls: 'examined-human-scroll' });
    const headerHeight = mobile ? MOBILE_HEADER_HEIGHT : HEADER_HEIGHT;
    const hostBody = host?.body ?? scroll;

    let compactPin: HTMLElement | null = null;
    let compactStrip: HTMLElement | null = null;
    let compactVisible = false;
    if (host?.compactStickyHeader) {
      compactPin = appendElement(hostBody, 'div', { cls: 'eh-calendar-compact-header-pin' });
      compactPin.style.setProperty('--examined-human-header-height', `${headerHeight}px`);
      compactStrip = appendElement(compactPin, 'div', {
        cls: 'eh-calendar-compact-strip',
        attr: { 'aria-hidden': 'true' },
      });
      compactStrip.style.gridTemplateColumns = `${gutterWidth}px repeat(${days.length}, ${dayWidth}px)`;
      appendElement(compactStrip, 'div', { cls: 'eh-calendar-compact-corner', attr: { 'aria-hidden': 'true' } });
      for (const day of days) {
        const date = day.date;
        const relation = date === today ? 'today' : date < today ? 'past' : 'future';
        const compactBtn = appendElement(compactStrip, 'button', {
          text: day.label,
          attr: { type: 'button', 'aria-label': `Open daily log for ${date}`, tabindex: '-1' },
          cls: [
            'eh-calendar-compact-day',
            `eh-calendar-compact-day--${relation}`,
            dayStates[date]?.overdue ? 'eh-calendar-compact-day--awaiting' : '',
          ].filter(Boolean).join(' '),
        });
        compactBtn.addEventListener('click', () => {
          void openDailyLog(date).catch(error => onOpenError?.(error));
        });
      }
    }

    const grid = appendElement(hostBody, 'div', { cls: 'examined-human-grid' });
    grid.style.setProperty('--examined-human-day-width', `${dayWidth}px`);
    grid.style.setProperty('--examined-human-px-per-minute', `${pxPerMinute}px`);
    grid.style.setProperty('--examined-human-header-height', `${headerHeight}px`);
    grid.style.gridTemplateColumns = `${gutterWidth}px repeat(${days.length}, ${dayWidth}px)`;
    grid.style.gridTemplateRows = `${Object.keys(reminders).length ? headerHeight + 36 : headerHeight}px ${1440 * pxPerMinute}px`;

    const corner = appendElement(grid, 'div', { cls: 'examined-human-grid-corner' });
    corner.textContent = 'Time';
    for (let index = 0; index < days.length; index++) {
      const day = days[index];
      const date = day.date;
      const relation = date === today ? 'today' : date < today ? 'past' : 'future';
      const dayState = dayStates[date];
      const dayEvents = eventsByDate.get(date) ?? [];
      const canAdd = Boolean(stageActions?.onAddSession && stageActions.canAddSession?.(date));
      const dayHeader = appendElement(grid, 'button', {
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
        void openDailyLog(date).catch(error => onOpenError?.(error));
      });
      if (dayState) {
        const guidance = dayState.message
          || (dayState.overdue
            ? 'This journal note is awaiting historical finalization.'
            : 'This date is sourced from a planned journal note.');
        dayHeader.setAttribute('aria-label', `Open daily log for ${date} — ${guidance}`);
      }
      appendElement(dayHeader, 'span', { cls: 'examined-human-day-weekday', text: day.weekday });
      appendElement(dayHeader, 'span', { cls: 'examined-human-day-date', text: day.label });
      if (dayState?.pendingReview) appendElement(dayHeader, 'span', { cls: 'examined-human-day-pending', text: 'Unimported' });
      const items=reminders[date]??[];
      if(items.length) appendElement(dayHeader, 'span', {cls:'eh-calendar-reminders',text:items.join(' · '),attr:{'aria-label':items.join('\n')}});
      if (canAdd) {
        const addButton = appendElement(grid, 'button', {
          text: '+',
          cls: 'eh-calendar-add-session',
          attr: { type: 'button', 'aria-label': `Add session for ${date}` },
        });
        addButton.style.setProperty('--examined-human-grid-column', String(index + 2));
        addButton.addEventListener('click', (clickEvent) => {
          clickEvent?.stopPropagation?.();
          void Promise.resolve(stageActions?.onAddSession?.(date, dayEvents));
        });
      }
    }

    const hourGutter = appendElement(grid, 'div', { cls: 'examined-human-hour-gutter' });
    for (let hour = 0; hour < 24; hour++) {
      const label = appendElement(hourGutter, 'div', { cls: 'examined-human-hour-label', text: `${String(hour).padStart(2, '0')}:00` });
      label.style.top = `${hour * 60 * pxPerMinute}px`;
    }

    const columns = new Map<Element, DayCards>();
    const recent = new Set<DayCards>();
    const Observer = virtualize ? scroll.ownerDocument?.defaultView?.IntersectionObserver : undefined;
    const observer = Observer ? new Observer(entries => {
      for (const entry of entries) {
        const state = columns.get(entry.target);
        if (!state) continue;
        if (!entry.isIntersecting) {
          if (state.cards) recent.add(state);
          continue;
        }
        recent.delete(state);
        if (!state.cards) {
          const column = entry.target as HTMLElement;
          // A static wrapper lets the absolute-positioned cards use the day column.
          state.cards = appendElement(column, 'div');
          renderPortableDaySessions(state.cards, makeElement, state.events, pxPerMinute, sessionColors, openSession);
        }
      }
      const active = scroll.ownerDocument.activeElement;
      for (const state of recent) {
        if (recent.size <= RECENT_CALENDAR_COLUMNS) break;
        if (state.cards?.contains(active)) continue;
        state.cards?.remove();
        state.cards = undefined;
        recent.delete(state);
      }
    }, { root: scroll, rootMargin: `0px ${2 * dayWidth}px` }) : null;

    for (let index = 0; index < days.length; index++) {
      const day = days[index];
      const date = day.date;
      const relation = date === today ? 'today' : date < today ? 'past' : 'future';
      const column = appendElement(grid, 'div', {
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
          columns.set(column, { events });
          observer.observe(column);
        } else renderPortableDaySessions(column, makeElement, events, pxPerMinute, sessionColors, openSession);
      }

      if (relation === 'today') {
        const nowLine = appendElement(column, 'div', { cls: 'examined-human-now-line' });
        nowLine.style.top = `${nowMinutes * pxPerMinute}px`;
      }
    }

    return {
      scroll,
      timeGutter: hourGutter,
      setCompactHeaderVisible: compactStrip ? (visible: boolean) => {
        if (visible === compactVisible || !compactStrip) return;
        compactVisible = visible;
        if (visible) {
          compactStrip.classList.add('is-visible');
          compactStrip.setAttribute('aria-hidden', 'false');
        } else {
          compactStrip.classList.remove('is-visible');
          compactStrip.setAttribute('aria-hidden', 'true');
        }
        for (const child of Array.from(compactStrip.children)) {
          if (child.tagName === 'BUTTON') {
            if (visible) child.removeAttribute('tabindex');
            else child.setAttribute('tabindex', '-1');
          }
        }
      } : undefined,
      dispose: () => {
        observer?.disconnect();
        columns.clear();
        recent.clear();
        compactPin?.remove();
        grid.remove();
      },
    };
}
