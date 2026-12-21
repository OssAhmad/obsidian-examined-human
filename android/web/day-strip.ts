// Daily's date control: the week around the selected day, in the calendar's language (weekday over a date
// circle). Tap a day to open it, swipe or use the arrows for other weeks, tap the month for any date.
import { addIsoDays } from '../../src/domain/date.ts';
import { button, el, icon, input, pretty } from './ui.ts';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const weekday = (iso: string) => new Date(iso + 'T00:00:00Z').getUTCDay();

interface Options { date: string; today: string; firstDay: number; pick: (date: string) => unknown }

export function dayStrip({ date, today, firstDay, pick }: Options): HTMLElement {
  const start = addIsoDays(date, -((weekday(date) - firstDay + 7) % 7));
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = addIsoDays(start, i);
    const cell = button(el('span', 'ds-cell', el('small', 'ds-dow', WEEKDAYS[weekday(day)]), el('b', 'ds-num', String(Number(day.slice(8))))),
      () => day === date ? undefined : pick(day), 'ds-day');
    cell.setAttribute('aria-label', pretty(day, { weekday: 'long', month: 'long', day: 'numeric' }) + (day === today ? ', today' : ''));
    if (day === date) cell.setAttribute('aria-current', 'date');
    if (day === today) cell.classList.add('is-today');
    if (day > today) cell.classList.add('is-future');
    return cell;
  });
  // The native picker stays the one place to type or choose any date; it opens from the month.
  const picker = input(date, 'date');
  picker.className = 'ds-picker';
  picker.setAttribute('aria-label', 'Selected date');
  picker.tabIndex = -1;
  picker.onchange = () => { if (picker.value && picker.value !== date) void pick(picker.value); };
  const month = button(el('span', 'ds-month-inner', MONTHS[Number(date.slice(5, 7)) - 1] + ' ' + date.slice(0, 4), icon('next')), () => {
    try { picker.showPicker(); } catch { picker.focus(); picker.click(); }
  }, 'ds-month');
  month.setAttribute('aria-label', 'Choose a date. Showing ' + pretty(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }));
  const toToday = date === today ? null : button('Today', () => pick(today), 'quiet ds-today');
  const prev = button(icon('back'), () => pick(addIsoDays(date, -7)), 'square'), next = button(icon('next'), () => pick(addIsoDays(date, 7)), 'square');
  prev.setAttribute('aria-label', 'Previous week');
  next.setAttribute('aria-label', 'Next week');
  const week = el('div', 'ds-days', ...days);
  week.setAttribute('role', 'group');
  week.setAttribute('aria-label', 'Week of ' + pretty(start, { month: 'long', day: 'numeric' }));
  // A sideways swipe on the week moves a week; vertical drags still scroll the page.
  let from: { x: number; y: number } | null = null;
  week.addEventListener('pointerdown', event => { if (event.pointerType === 'touch') from = { x: event.clientX, y: event.clientY }; });
  week.addEventListener('pointercancel', () => { from = null; });
  week.addEventListener('pointerup', event => {
    const start = from; from = null;
    if (!start) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) void pick(addIsoDays(date, dx < 0 ? 7 : -7));
  });
  return el('div', 'day-strip', el('div', 'ds-head', month, toToday, picker), el('div', 'ds-week', prev, week, next));
}
