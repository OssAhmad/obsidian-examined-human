import type { DailyMealRecord } from '../read-models/daily.ts';
import type { DailyEntryActions } from './daily-entry-ui.ts';
import type { DailyDraftIssue } from '../logger/daily-direct.ts';
import { formatMinutesAsClock, type CalendarEvent } from '../events.ts';
import type { DailyMetricsRecord } from '../read-models/daily.ts';
import { dailyTimeTotals, type DailyTimeGrouping } from './daily-time.ts';

function append<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement, tag: K, options: {cls?: string; text?: string; value?: string; attr?: Record<string, string>} = {},
): HTMLElementTagNameMap[K] {
  // This renderer also runs in Android WebView without Obsidian DOM extensions.
  const element = parent.ownerDocument.createElement(tag);
  if (options.cls) element.className = options.cls;
  if (options.text !== undefined) element.textContent = options.text;
  if (options.value !== undefined) element.setAttribute('value', options.value);
  for (const [name, value] of Object.entries(options.attr ?? {})) element.setAttribute(name, value);
  parent.append(element);
  return element;
}

function setText(element: HTMLElement, text: string): void { element.textContent = text; }

function decimal(value: number | null): string {
  return value == null ? '—' : value.toFixed(2);
}

function flag(value: number | null): string {
  return value == null ? '—' : Number(value) === 1 ? 'Yes' : 'No';
}

export function renderMetrics(container: HTMLElement, metrics: DailyMetricsRecord | null, onEdit?: () => void): void {
  const section = append(container, 'section', { cls: 'examined-human-daily-panel' });
  const heading = append(section, 'div', { cls: 'examined-human-daily-section-heading' });
  append(heading, 'h3', { text: 'Daily metrics' });
  if (onEdit) append(heading, 'button', { text: '+', attr: { type: 'button', 'aria-label': 'Edit daily metrics' } }).addEventListener('click', onEdit);
  const grid = append(section, 'div', { cls: 'examined-human-daily-metrics-grid' });
  const definitions: Array<[string, string]> = [
    ['Mood', metrics?.mood == null ? '—' : String(metrics.mood)],
    ['Energy', metrics?.energy == null ? '—' : String(metrics.energy)],
    ['Stress', metrics?.stress == null ? '—' : String(metrics.stress)],
    ['Weight', metrics?.weightKg == null ? '—' : `${metrics.weightKg} kg`],
    ['Sleep', metrics?.sleepHours == null ? '—' : `${decimal(metrics.sleepHours)} h`],
    ['Calories', metrics?.calories == null ? '—' : `${decimal(metrics.calories)} kcal`],
    ['Protein', metrics?.proteinG == null ? '—' : `${decimal(metrics.proteinG)} g`],
    ['Studied', flag(metrics?.studied ?? null)],
    ['Worked', flag(metrics?.worked ?? null)],
    ['Exercised', flag(metrics?.exercised ?? null)],
  ];
  for (const [label, value] of definitions) {
    const card = append(grid, 'div', { cls: `examined-human-daily-metric-card ${value === '—' ? 'is-empty' : ''}` });
    append(card, 'div', { cls: 'examined-human-weekly-eyebrow', text: label });
    append(card, 'div', { cls: 'examined-human-daily-metric-value', text: value });
  }
}

export function renderTimeBreakdown(container: HTMLElement, events: CalendarEvent[], options: {timeGrouping?: DailyTimeGrouping; onTimeGroupingChange?: (grouping: DailyTimeGrouping) => void} = {}): void {
  const section = append(container, 'section', { cls: 'examined-human-daily-panel' });
  const heading = append(section, 'div', { cls: 'examined-human-daily-section-heading' });
  const title = append(heading, 'h3');
  const selector = append(heading, 'select', { cls: 'dropdown', attr: { 'aria-label': 'Group daily time by' } });
  append(selector, 'option', { value: 'engagement', text: 'Engagement' });
  append(selector, 'option', { value: 'session-type', text: 'Session type' });
  selector.value = options.timeGrouping ?? 'engagement';
  const chart = append(section, 'div', { cls: 'examined-human-daily-engagement-chart', attr: { tabindex: '0', 'aria-label': 'Daily time summary' } });
  const render = (): void => {
    const grouping: DailyTimeGrouping = selector.value === 'session-type' ? 'session-type' : 'engagement';
    setText(title, grouping === 'session-type' ? 'Time by session type' : 'Time by engagement');
    chart.replaceChildren();
    const rows = dailyTimeTotals(events, grouping);
    if (rows.length === 0) {
      append(chart, 'div', { cls: 'examined-human-daily-empty-inline', text: 'No session time is available.' });
      return;
    }
    const maximum = Math.max(...rows.map((row) => row.minutes));
    for (const { label, minutes } of rows) {
      const row = append(chart, 'div', { cls: 'examined-human-daily-engagement-row' });
      const labels = append(row, 'div', { cls: 'examined-human-daily-engagement-labels' });
      append(labels, 'span', { text: label });
      append(labels, 'strong', { text: formatMinutesAsClock(minutes) });
      const track = append(row, 'div', { cls: 'examined-human-daily-engagement-track' });
      const bar = append(track, 'div', { cls: 'examined-human-daily-engagement-bar' });
      bar.style.width = `${maximum > 0 ? minutes / maximum * 100 : 0}%`;
    }
  };
  selector.addEventListener('change', () => {
    render();
    options.onTimeGroupingChange?.(selector.value === 'session-type' ? 'session-type' : 'engagement');
  });
  render();
}


export function renderDraftIssueList(
  host: HTMLElement, issues: DailyDraftIssue[], onEdit: (issue: DailyDraftIssue) => void,
): void {
  if (!issues.length) return;
  const panel = append(host, 'section', {cls: 'examined-human-daily-validation'});
  append(panel, 'h3', {text: 'Needs attention'});
  for (const issue of issues) {
    const row = append(panel, 'div');
    append(row, 'button', {text: issue.section + (issue.text ? ' · ' + issue.text : ''),
      cls: 'eh-entry-row-choice', attr: {type: 'button'}}).addEventListener('click', () => onEdit(issue));
    append(row, 'div', {text: issue.message, cls: 'examined-human-daily-validation-note'});
  }
}

type DailyTransaction = {
  id: number; accountName: string; amount: number; engagement: string; description: string;
  currency: string; valuationAmount: number | null;
};

function createRecordTable(host: HTMLElement, headings: string[], options: {cls: string}): HTMLTableElement {
  const table = append(host, 'table', options);
  const header = append(append(table, 'thead'), 'tr');
  for (const text of headings) append(header, 'th', {text, attr: {scope: 'col'}});
  return table;
}

export function renderTimeline(
  container: HTMLElement,
  events: CalendarEvent[],
  options: {
    pxPerMinute: number; initialScrollHour: number;
    onAdd?: (start?: number, end?: number) => void;
    renderSessions: (column: HTMLElement, pxPerMinute: number) => void;
  },
): void {
  const section = append(container, 'section', { cls: 'examined-human-daily-panel' });
  const heading = append(section, 'div', { cls: 'examined-human-daily-section-heading' });
  append(heading, 'h3', { text: 'Day timeline' });
  const add=options.onAdd;
  if(add)append(heading, 'button',{text:'+',attr:{'aria-label':'Add session'}}).addEventListener('click',()=>add());
  append(heading, 'span', { text: `${events.length} session${events.length === 1 ? '' : 's'}`, cls: 'examined-human-daily-section-meta' });
  if (events.length === 0 && !add) {
    append(section, 'div', { cls: 'examined-human-daily-empty-inline', text: 'No sessions are available for this date.' });
    return;
  }
  const scroll = append(section, 'div', { cls: 'examined-human-daily-timeline-scroll' });
  const grid = append(scroll, 'div', { cls: 'examined-human-daily-timeline-grid' });
  const { pxPerMinute } = options;
  grid.style.height = `${1440 * pxPerMinute}px`;
  grid.style.setProperty('--examined-human-px-per-minute', `${pxPerMinute}px`);
  const gutter = append(grid, 'div', { cls: 'examined-human-daily-time-gutter' });
  const column = append(grid, 'div', { cls: 'examined-human-day-column examined-human-daily-session-column' });
  if(add){
    const minute=(event:PointerEvent)=>Math.max(0,Math.min(1440,Math.round((event.clientY-column.getBoundingClientRect().top)/pxPerMinute/5)*5));
    let selection:{minute:number;x:number;y:number;pointer:string}|null=null;
    column.addEventListener('pointerdown',event=>{
      if((event.target as HTMLElement).closest('button'))return;
      selection={minute:minute(event),x:event.clientX,y:event.clientY,pointer:event.pointerType};
    });
    column.addEventListener('pointercancel',()=>{selection=null;});
    column.addEventListener('pointerup',event=>{
      const start=selection;selection=null;if(!start||(event.target as HTMLElement).closest('button'))return;
      const finish=minute(event);
      if(start.pointer==='touch'&&Math.hypot(event.clientX-start.x,event.clientY-start.y)>12)return;
      if(Math.abs(finish-start.minute)>=10&&start.pointer!=='touch')add(Math.min(start.minute,finish),Math.max(start.minute,finish));
      else add(Math.min(1435,start.minute));
    });
  }
  column.style.backgroundSize = `100% ${60 * pxPerMinute}px, 100% ${30 * pxPerMinute}px`;
  for (let hour = 0; hour < 24; hour += 1) {
    const label = append(gutter, 'div', { cls: 'examined-human-hour-label', text: `${String(hour).padStart(2, '0')}:00` });
    label.style.top = `${hour * 60 * pxPerMinute}px`;
  }
  options.renderSessions(column, pxPerMinute);
  window.requestAnimationFrame(() => {
    scroll.scrollTop = options.initialScrollHour * 60 * pxPerMinute;
  });
}

const MEAL_SECTIONS = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'] as const;
const FOOD_COLUMNS = [
  ['Amount g', 'amountG'], ['Calories', 'calories'], ['Protein g', 'proteinG'], ['Carbs g', 'carbsG'],
  ['Fat g', 'fatG'], ['Salt g', 'saltG'], ['Fiber g', 'fiberG'], ['Cholesterol mg', 'cholesterolMg'],
] as const;

export function renderFoods(container: HTMLElement, foods: DailyMealRecord[],edit?:Pick<DailyEntryActions, 'open'>): void {
  const section = append(container, 'section', { cls: 'examined-human-daily-panel' });
  const heading = append(section, 'div', { cls: 'examined-human-daily-section-heading' });
  append(heading, 'h3', { text: 'Foods consumed' });
  if (edit) {
    const actions = append(heading, 'div', { cls: 'examined-human-daily-section-actions' });
    for (const meal of MEAL_SECTIONS) {
      append(actions, 'button', { text: '＋ ' + meal, attr: { type: 'button' } }).addEventListener('click', () => edit.open(meal));
    }
  }
  append(heading, 'span', { text: `${foods.length} row${foods.length === 1 ? '' : 's'}`, cls: 'examined-human-daily-section-meta' });
  if (foods.length === 0) {
    append(section, 'div', { cls: 'examined-human-daily-empty-inline', text: 'No foods recorded.' });
    return;
  }
  const wrap = append(section, 'div', { cls: 'examined-human-exercise-table-wrap' });
  const table = createRecordTable(wrap, ['Meal', 'Food', ...FOOD_COLUMNS.map(([label]) => label), ...(edit ? ['Actions'] : [])],
    { cls: 'examined-human-exercise-table examined-human-daily-food-table' });
  const body = append(table, 'tbody');
  const sums = FOOD_COLUMNS.map<number | null>(() => null);
  for (const food of foods) {
    const row = append(body, 'tr');
    const section=MEAL_SECTIONS.find(name=>name.toLowerCase()===food.mealType?.toLowerCase());
    if(edit&&section){row.className = 'eh-editable-row';row.addEventListener('click',()=>edit.open(section,{name:food.food,amount:food.amountG??undefined}));}
    append(row, 'td', { text: food.mealType ?? '—' });
    append(row, 'td', { text: food.food });
    for (const [index, [, key]] of FOOD_COLUMNS.entries()) {
      const value = food[key];
      append(row, 'td', { text: decimal(value) });
      if (typeof value === 'number') sums[index] = (sums[index] ?? 0) + value;
    }
    if (edit) {
      const actionCell = append(row, 'td', { cls: 'eh-row-action-cell' });
      if (section) {
        append(actionCell, 'button', {
          text: 'Edit',
          cls: 'eh-row-edit-button',
          attr: { type: 'button', 'aria-label': `Edit ${section} ${food.food}` },
        }).addEventListener('click', (event) => {
          event.stopPropagation();
          edit.open(section, { name: food.food, amount: food.amountG ?? undefined });
        });
      }
    }
  }
  const total = append(append(table, 'tfoot'), 'tr');
  append(total, 'th', { text: 'Total', attr: { colspan: '2' } });
  for (const sum of sums) append(total, 'th', { text: decimal(sum) });
  if (edit) append(total, 'th', { text: '' });
}

export function renderFinance(
  container: HTMLElement,
  transactions: DailyTransaction[],
  valuationLabel: string,
  edit?:Pick<DailyEntryActions, 'open'>,
  preview=false,
  draftKeys?:Record<string,string>,
): void {
  const section = append(container, 'section', { cls: 'examined-human-daily-panel' });
  const heading = append(section, 'div', { cls: 'examined-human-daily-section-heading' });
  append(heading, 'h3', { text: 'Finance' });
  if(edit)append(heading, 'button',{text:'+',attr:{type:'button','aria-label':'Add transaction'}}).addEventListener('click',()=>edit.open('Transactions'));
  append(heading, 'span', { text: `${transactions.length} transaction${transactions.length === 1 ? '' : 's'}`, cls: 'examined-human-daily-section-meta' });
  if (transactions.length === 0) {
    append(section, 'div', { cls: 'examined-human-daily-empty-inline', text: 'No transactions recorded.' });
    return;
  }
  const wrap = append(section, 'div', { cls: 'examined-human-exercise-table-wrap' });
  const table = createRecordTable(wrap, ['Account', 'Amount', 'Unit', valuationLabel, 'Engagement', 'Description', ...(edit ? ['Actions'] : [])],
    { cls: 'examined-human-exercise-table examined-human-daily-transaction-table' });
  const body = append(table, 'tbody');
  for (const transaction of transactions) {
    const row = append(body, 'tr');
    const rowKey=draftKeys?.[transaction.id];
    const target=rowKey?{rowKey}:preview?{ordinal:transaction.id}:{recordId:transaction.id};
    if(edit){row.className = 'eh-editable-row';row.addEventListener('click',()=>edit.open('Transactions',target));}
    for (const text of [
      transaction.accountName, decimal(transaction.amount), transaction.currency,
      transaction.valuationAmount == null ? '%$% error' : decimal(transaction.valuationAmount),
      transaction.engagement || '—', transaction.description || '—',
    ]) append(row, 'td', {text});
    if (edit) {
      const actionCell = append(row, 'td', { cls: 'eh-row-action-cell' });
      append(actionCell, 'button', {
        text: 'Edit',
        cls: 'eh-row-edit-button',
        attr: { type: 'button', 'aria-label': `Edit transaction ${transaction.description || transaction.accountName}` },
      }).addEventListener('click', (event) => {
        event.stopPropagation();
        edit.open('Transactions',target);
      });
    }
  }
  const totals = new Map<string, number>();
  for (const transaction of transactions) totals.set(transaction.currency, (totals.get(transaction.currency) ?? 0) + transaction.amount);
  const foot = append(table, 'tfoot');
  for (const [currency, amount] of [...totals.entries()].sort()) {
    const row = append(foot, 'tr');
    append(row, 'th', { text: `Total ${currency}` });
    append(row, 'th', { text: decimal(amount) });
    append(row, 'th', { text: currency });
    append(row, 'th', { text: '' });
    append(row, 'th', { text: '', attr: { colspan: edit ? '3' : '2' } });
  }
  const net = append(foot, 'tr', { cls: 'examined-human-daily-net-flow' });
  append(net, 'th', { text: 'Net flow', attr: { colspan: '3' } });
  const missing = transactions.some((transaction) => transaction.amount !== 0 && transaction.valuationAmount == null);
  const netAmount = transactions.reduce((sum, transaction) => sum + (transaction.valuationAmount ?? 0), 0);
  append(net, 'th', { text: missing ? '%$% error' : `${decimal(netAmount)} ${valuationLabel}`, attr: { colspan: edit ? '4' : '3' } });
}
