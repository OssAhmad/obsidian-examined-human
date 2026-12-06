import { moment, Notice, Platform, type App } from 'obsidian';
import type { CalendarDayState, CalendarEvent } from '../events.ts';
import { layoutOverlappingEvents } from './overlap.ts';
import { createSessionElement } from './session-element.ts';
import { SessionDetailsModal } from './SessionDetailsModal.ts';
import { layoutVisualStack } from './visual-stack.ts';

export const GUTTER_WIDTH = 68;
export const MOBILE_GUTTER_WIDTH = 48;
const HEADER_HEIGHT = 58;
const MOBILE_HEADER_HEIGHT = 48;

/** Shared fixed-range Calendar surface, independent of viewport/navigation. */
export function renderCalendarGrid(parent: HTMLElement, app: App, rangeStart: moment.Moment, rangeEnd: moment.Moment,
  eventsByDate: Map<string, CalendarEvent[]>, dayStates: Record<string, CalendarDayState>,
  dayWidth: number, pxPerMinute: number, sessionColors: Record<string, string>, openDailyLog: (date: string) => Promise<void>,
  reminders: Record<string,string[]> = {}, gutterWidth = GUTTER_WIDTH): HTMLElement {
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

    const today = moment().format('YYYY-MM-DD');
    for (let index = 0; index < days.length; index++) {
      const day = days[index];
      const date = day.format('YYYY-MM-DD');
      const relation = date === today ? 'today' : date < today ? 'past' : 'future';
      const dayState = dayStates[date];
      const dayHeader = grid.createEl('button', {
        attr: { type: 'button', 'aria-label': `Open daily log for ${date}` },
        cls: [
          'examined-human-day-header',
          `examined-human-day-header--${relation}`,
          dayState?.overdue ? 'examined-human-day-header--awaiting' : '',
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
    }

    const hourGutter = grid.createDiv({ cls: 'examined-human-hour-gutter' });
    for (let hour = 0; hour < 24; hour++) {
      const label = hourGutter.createDiv({ cls: 'examined-human-hour-label', text: `${String(hour).padStart(2, '0')}:00` });
      label.style.top = `${hour * 60 * pxPerMinute}px`;
    }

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

      const events = eventsByDate.get(date) ?? [];
      const visualPositions = events.some(event => event.planningSource === 'commitment')
        ? null : layoutVisualStack(events, pxPerMinute);
      for (const positioned of layoutOverlappingEvents(events)) {
        const vertical = visualPositions?.get(positioned.event.id) ?? {
          startMinutes: positioned.event.startMinutes,
          durationMinutes: positioned.event.endMinutes - positioned.event.startMinutes,
          stacked: false,
        };
        const eventElement = createSessionElement(
          app,
          positioned.event,
          positioned.column,
          positioned.columnCount,
          vertical,
          pxPerMinute,
          sessionColors,
          (event) => new SessionDetailsModal(app, event, () => openDailyLog(event.date)).open(),
        );
        column.appendChild(eventElement);
      }

      if (relation === 'today') {
        const now = moment();
        const nowLine = column.createDiv({ cls: 'examined-human-now-line' });
        nowLine.style.top = `${(now.hours() * 60 + now.minutes()) * pxPerMinute}px`;
      }
    }

    return scroll;
}
