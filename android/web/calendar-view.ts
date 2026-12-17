// The calendar is one scroller under the app bar. Day names stick to the top and hours to the left;
// everything else moves as one piece. Swipe sideways through days (Day, 3 days or Week fit the screen),
// tap a day name to open it, tap an empty time to add a session there, and tap the month to jump.
import type { Page } from './app.ts';
import { addIsoDays } from '../../src/domain/date.ts';
import { DEFAULT_SESSION_COLORS, formatMinutesAsClock as clock, formatTimeOfDay as time,
  type CalendarEvent } from '../../src/events.ts';
import { MOBILE_PX_PER_MINUTE, renderPortableCalendarGrid, type CalendarGrid, type CalendarGridDay } from '../../src/calendar/grid-renderer.ts';
import { badge, box, button, dismiss, el, icon, main, muted, pair, pretty, report, sheet, title, toast, warn } from './ui.ts';
import type { QueryResult } from './model.ts';
import { calendarWindowShift, WINDOW_DAYS, WINDOW_STEP } from './calendar-window.ts';
import { addRow } from './edit.ts';
import { slimHours } from './timeline.ts';

type Span = 1 | 3 | 7;
const SPANS: [Span, string][] = [[1, 'Day'], [3, '3 days'], [7, 'Week']];
const SPAN_KEY = 'eh-calendar-days';
/** The hour column: just wide enough for "23". */
const GUTTER = 32;
const SCALE = MOBILE_PX_PER_MINUTE;
const HEADER = 50, REMINDER_LINE = 16;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const weekday = (iso: string) => new Date(iso + 'T00:00:00Z').getUTCDay();
const minutesNow = () => { const now = new Date(); return now.getHours() * 60 + now.getMinutes(); };
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const dayWidth = (span: Span, viewport: number) => Math.max(40, Math.floor((viewport - GUTTER) / span));

function storedSpan(): Span {
  const n = Number(localStorage.getItem(SPAN_KEY));
  return n === 1 || n === 3 || n === 7 ? n : innerWidth >= 700 ? 7 : 3;
}

/** Where the calendar was, so Refresh, Back and saves return to the same dates and hour. */
const memory = { db: '', anchor: '', span: 0, from: '', left: 0, top: 0 };

function monthTitle(first: string, last: string, today: string): string {
  const month = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1];
  const year = last.slice(0, 4) === today.slice(0, 4) ? '' : ' ' + last.slice(0, 4);
  if (first.slice(0, 7) === last.slice(0, 7)) return month(first) + year;
  return month(first).slice(0, 3) + ' – ' + month(last).slice(0, 3) + year;
}

function openSession(page: Page, event: CalendarEvent): void {
  sheet(event.title, badge(event.planningSource === 'commitment' ? 'Commitment projection' :
    event.pendingReview || event.sourceKind === 'planned' ? 'Draft or planned' : 'Recorded'),
  muted(pretty(event.date) + ' · ' + time(event.startMinutes) + '–' + time(event.endMinutes) + ' · ' + clock(event.durationMinutes)),
  ...(event.planningWarnings ?? []).map(muted),
  event.sessionType && pair('Session type', event.sessionType), event.notes && el('p', 'pre', event.notes), event.dataWarning && warn(event.dataWarning),
  ...(event.exerciseDetails ?? []).map(x => box(title(x.name), muted(x.notes ?? ''), ...x.sets.map((set, i) => pair('Set ' + (i + 1),
    [set.weight != null ? 'Load ' + set.weight : '', set.reps != null ? set.reps + ' reps' : '', set.durationMinutes != null ? clock(set.durationMinutes) : '',
      set.distance != null ? 'Distance ' + set.distance : '', set.notes].filter(Boolean).join(' · '))))),
  ...(event.milestoneDetails ?? []).map(m => box(title(m.name), muted(m.notes ?? ''), ...m.measurements.map(v => pair(v.metricName, v.metricValue)))),
  button('Open Daily', () => page.navigate('daily', event.date), 'primary'));
}

export async function calendar(page: Page): Promise<HTMLElement> {
  const { date: anchor, today, settings } = page.ctx();
  const firstDay = settings.firstDay ?? 1;
  let span = storedSpan();
  let width = dayWidth(span, main.clientWidth || innerWidth);
  const host = el('div', 'eh-cal eh-timeline days-' + span);
  host.setAttribute('role', 'region');
  host.setAttribute('aria-label', 'Calendar. Swipe sideways for other dates and up or down for hours. Tap an empty time to add a session.');
  host.tabIndex = 0;
  const restoring = memory.db === page.db.name && memory.anchor === anchor && memory.span === span;
  let from = restoring ? memory.from : addIsoDays(anchor, -Math.floor(WINDOW_DAYS / 2));
  let dates: CalendarGridDay[] = [];
  let grid: CalendarGrid | undefined, data: QueryResult<'calendar'> | undefined;
  let timer: number | undefined, frame = 0, pending = false, live = true;

  const titleText = el('span', 'eh-cal-title-text', MONTHS[Number(anchor.slice(5, 7)) - 1]);
  const caret = icon('next');
  const titleButton = button(el('span', 'eh-cal-title-inner', titleText, caret), openJump, 'eh-cal-title');
  titleButton.setAttribute('aria-haspopup', 'dialog');
  const todayButton = button(el('span', 'eh-today-glyph', String(Number(today.slice(8)))), () => goTo(today), 'square eh-cal-today');
  todayButton.setAttribute('aria-label', 'Go to today');

  function visible(): [number, number] {
    const first = Math.min(dates.length - 1, Math.max(0, Math.round(host.scrollLeft / width)));
    return [first, Math.min(dates.length - 1, first + span - 1)];
  }
  function updateTitle() {
    if (!dates.length) return;
    const [a, b] = visible();
    titleText.textContent = monthTitle(dates[a].date, dates[b].date, today);
    titleButton.setAttribute('aria-label', titleText.textContent + '. Choose dates and view');
  }
  function remember() {
    Object.assign(memory, { db: page.db.name, anchor, span, from, left: host.scrollLeft, top: host.scrollTop });
  }
  function leftFor(focus: string): number {
    let index = dates.findIndex(day => day.date === focus);
    if (index < 0) return 0;
    if (span === 3) index -= 1;
    if (span === 7) index -= (weekday(focus) - firstDay + 7) % 7;
    return Math.max(0, index) * width;
  }
  function topFor(focus: string): number {
    const earliest = (settings.earliest ?? 7) * 60, now = minutesNow();
    const minute = focus === today && now - 90 > earliest ? now - 90 : earliest;
    return Math.max(0, minute * SCALE - 10);
  }

  function notices(result: QueryResult<'calendar'>): HTMLElement | null {
    const items = [...result.issues.map(issue => issue.message), ...result.projection?.warnings ?? []];
    if (!items.length) return null;
    const open = button(el('span', 'eh-cal-notice-count', '!' + (items.length > 1 ? ' ' + items.length : '')),
      () => sheet('Calendar notices', ...items.map(warn)), 'square eh-cal-notices');
    open.setAttribute('aria-label', items.length + (items.length === 1 ? ' calendar notice' : ' calendar notices'));
    return open;
  }

  function mount(result: QueryResult<'calendar'>, start: string) {
    grid?.dispose();
    data = result; from = start;
    const forecast = result.projection;
    dates = Array.from({ length: WINDOW_DAYS }, (_, i) => {
      const day = addIsoDays(start, i);
      return { date: day, label: String(Number(day.slice(8))), weekday: WEEKDAYS[weekday(day)] };
    });
    const grouped = new Map<string, CalendarEvent[]>();
    for (const event of [...result.events, ...forecast?.events ?? []]) {
      const group = grouped.get(event.date);
      if (group) group.push(event); else grouped.set(event.date, [event]);
    }
    const reminders = forecast?.reminders ?? {};
    const drawn = renderPortableCalendarGrid(host, tag => host.ownerDocument.createElement(tag), dates, grouped, result.dayStates,
      width, SCALE, DEFAULT_SESSION_COLORS, async day => { await page.navigate('daily', day); }, event => openSession(page, event),
      today, minutesNow(), true, reminders, GUTTER, undefined, { scroll: host, body: host }, report, true);
    grid = drawn;
    // A slimmer header row and hour column than the shared renderer's mobile defaults.
    const head = HEADER + (Object.keys(reminders).length ? REMINDER_LINE : 0);
    const layout = host.querySelector<HTMLElement>('.examined-human-grid');
    if (layout) {
      layout.style.gridTemplateRows = head + 'px ' + 1440 * SCALE + 'px';
      layout.style.setProperty('--examined-human-header-height', head + 'px');
    }
    const corner = host.querySelector('.examined-human-grid-corner');
    if (corner) corner.textContent = '';
    slimHours(drawn.timeGutter);
    const headers = host.querySelectorAll('.examined-human-day-header');
    host.querySelectorAll('.examined-human-day-column').forEach((column, i) => {
      const day = weekday(dates[i].date);
      if (day === 0 || day === 6) { column.classList.add('eh-weekend'); headers[i]?.classList.add('eh-weekend'); }
    });
    page.toolbar(notices(result), todayButton);
  }

  async function shift() {
    if (pending || !live || !host.isConnected) return;
    const direction = calendarWindowShift(host.scrollLeft, host.scrollWidth, host.clientWidth, width);
    if (!direction) return;
    pending = true;
    const step = direction * WINDOW_STEP, next = addIsoDays(from, step);
    try {
      const result = await page.db.query('calendar', next, addIsoDays(next, WINDOW_DAYS - 1));
      if (!live || !host.isConnected || calendarWindowShift(host.scrollLeft, host.scrollWidth, host.clientWidth, width) !== direction) return;
      const left = host.scrollLeft - step * width, top = host.scrollTop;
      mount(result, next);
      host.scrollLeft = left;
      host.scrollTop = top;
      remember();
    } catch (error) {
      if (live) toast(error instanceof Error ? error.message : String(error));
    } finally {
      pending = false;
      const edge = live && host.isConnected ? calendarWindowShift(host.scrollLeft, host.scrollWidth, host.clientWidth, width) : 0;
      if (edge && edge !== direction) scrolled();
    }
  }

  function scrolled(): void {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      if (!live) return;
      host.classList.toggle('is-scrolled', host.scrollTop > 1);
      remember();
      updateTitle();
    });
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => { timer = undefined; void shift(); }, 115);
  }

  /** Re-lay the same dates at a new column width, keeping the first visible day and the hour. */
  function relayout(focus?: string) {
    if (!data) return;
    const keep = focus ?? dates[visible()[0]]?.date;
    const top = host.scrollTop;
    mount(data, from);
    host.scrollLeft = focus ? leftFor(focus) : Math.max(0, dates.findIndex(day => day.date === keep)) * width;
    host.scrollTop = top;
    remember();
    updateTitle();
  }

  function setSpan(next: Span) {
    if (next === span || !dates.length) return;
    const [a, b] = visible();
    const shown = dates.slice(a, b + 1).map(day => day.date);
    const focus = shown.includes(today) ? today : shown.includes(anchor) ? anchor : shown[Math.floor(shown.length / 2)];
    span = next;
    localStorage.setItem(SPAN_KEY, String(next));
    host.classList.remove('days-1', 'days-3', 'days-7');
    host.classList.add('days-' + next);
    width = dayWidth(next, host.clientWidth);
    relayout(focus);
  }

  /** Today (or the open date) glides into view; any other date redraws the calendar around it. */
  function goTo(day: string) {
    if (day === anchor && dates.some(d => d.date === day)) {
      host.scrollTo({ left: leftFor(day), top: topFor(day), behavior: reduced() ? 'auto' : 'smooth' });
      return;
    }
    memory.anchor = '';
    return page.setDay(day);
  }

  function addAt(column: HTMLElement, clientY: number) {
    const day = column.dataset.date;
    if (!day) return;
    const box = column.getBoundingClientRect();
    const minute = Math.min(23 * 60, Math.max(0, Math.floor((clientY - box.top) / SCALE / 15) * 15));
    const ghost = el('div', 'eh-cal-ghost', '+ ' + time(minute));
    ghost.style.top = minute * SCALE + 'px';
    ghost.style.height = 60 * SCALE + 'px';
    column.append(ghost);
    window.setTimeout(() => ghost.remove(), 1400);
    void addRow(page, 'Sessions', undefined, { date: day, interval: { start: minute, end: Math.min(minute + 60, 23 * 60 + 59) } }).catch(report);
  }
  host.addEventListener('click', event => {
    const target = event.target as HTMLElement;
    if (target.closest('button')) return;
    const column = target.closest<HTMLElement>('.examined-human-day-column');
    if (column) addAt(column, event.clientY);
  });

  function openJump() {
    let month = dates.length ? dates[visible()[0]].date.slice(0, 7) : anchor.slice(0, 7);
    const [a, b] = dates.length ? visible() : [0, 0];
    const shownFrom = dates[a]?.date ?? anchor, shownTo = dates[b]?.date ?? anchor;
    const label = el('strong', 'eh-month-label');
    const cells = el('div', 'eh-month');
    cells.setAttribute('role', 'group');
    const move = (step: number) => {
      const [y, m] = month.split('-').map(Number);
      const next = new Date(Date.UTC(y, m - 1 + step, 1));
      month = next.toISOString().slice(0, 7);
      paint();
    };
    const prev = button(icon('back'), () => move(-1), 'square'), next = button(icon('next'), () => move(1), 'square');
    prev.setAttribute('aria-label', 'Previous month'); next.setAttribute('aria-label', 'Next month');
    function paint() {
      const [y, m] = month.split('-').map(Number);
      label.textContent = MONTHS[m - 1] + ' ' + y;
      cells.setAttribute('aria-label', label.textContent);
      const first = month + '-01', lead = (weekday(first) - firstDay + 7) % 7, start = addIsoDays(first, -lead);
      const names = Array.from({ length: 7 }, (_, i) => el('span', 'eh-month-dow', WEEKDAYS[(firstDay + i) % 7].slice(0, 2)));
      const days = Array.from({ length: 42 }, (_, i) => {
        const day = addIsoDays(start, i);
        const cell = button(String(Number(day.slice(8))), () => { dismiss(); return goTo(day); });
        cell.className = [day.slice(0, 7) === month ? '' : 'is-other', day === today ? 'is-today' : '',
          day >= shownFrom && day <= shownTo ? 'is-shown' : ''].filter(Boolean).join(' ');
        cell.setAttribute('aria-label', pretty(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }));
        if (day >= shownFrom && day <= shownTo) cell.setAttribute('aria-current', 'date');
        return cell;
      });
      cells.replaceChildren(...names, ...days);
    }
    const spans = el('div', 'eh-segmented', ...SPANS.map(([n, name]) => {
      const choice = button(name, () => { dismiss(); setSpan(n); });
      choice.setAttribute('aria-pressed', String(n === span));
      return choice;
    }));
    spans.setAttribute('role', 'group');
    spans.setAttribute('aria-label', 'Days on screen');
    const focusDay = dates[a]?.date ?? anchor;
    sheet('Calendar', spans, el('div', 'eh-month-head', prev, label, next), cells,
      el('div', 'eh-month-actions', button('Today', () => { dismiss(); return goTo(today); }, 'quiet'),
        button('Add session', () => { dismiss(); return addRow(page, 'Sessions', undefined, focusDay === today ? {} : { date: focusDay }); }, 'primary')));
    paint();
  }

  const resize = new ResizeObserver(() => {
    if (!live || !data || !host.clientWidth) return;
    const next = dayWidth(span, host.clientWidth);
    if (next === width) return;
    width = next;
    relayout();
  });
  const tick = window.setInterval(() => {
    const line = host.querySelector<HTMLElement>('.examined-human-now-line');
    if (line) line.style.top = minutesNow() * SCALE + 'px';
  }, 60000);
  page.onDispose(() => {
    live = false;
    if (timer !== undefined) window.clearTimeout(timer);
    cancelAnimationFrame(frame);
    window.clearInterval(tick);
    resize.disconnect();
    host.removeEventListener('scroll', scrolled);
    grid?.dispose();
  });

  const result = await page.db.query('calendar', from, addIsoDays(from, WINDOW_DAYS - 1));
  if (!live) return host;
  mount(result, from);
  page.heading(titleButton);
  requestAnimationFrame(() => {
    if (!live || !host.isConnected) return;
    host.scrollLeft = restoring ? memory.left : leftFor(anchor);
    host.scrollTop = restoring ? memory.top : topFor(anchor);
    host.classList.toggle('is-scrolled', host.scrollTop > 1);
    remember();
    updateTitle();
    host.addEventListener('scroll', scrolled, { passive: true });
    resize.observe(host);
  });
  return host;
}
