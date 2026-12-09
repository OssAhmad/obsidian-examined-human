import type { DailyHealth } from '../logger/daily-health.ts';
import type { DraftPreviewKeys } from '../logger/daily-direct.ts';
import { Platform, App, Notice } from 'obsidian';
import type { DailyAssessmentQueryResult, DailyMealRecord, DailyMetricsRecord } from '../read-models/daily.ts';
import type {
  DashboardCompleteness,
  DashboardPreviewExercise,
  DashboardPreviewTransaction,
  DailyInspection,
} from '../logger/daily-note.ts';
import type { CalendarEvent, ExerciseSetDetails } from '../events.ts';
import { formatExerciseNumber, formatMinutesAsClock, parseDatabaseTime, titleForEngagement } from '../events.ts';
import { dailyTimeTotals, type DailyTimeGrouping } from './daily-time.ts';
import { renderDaySessions } from '../calendar/session-element.ts';
import { unresolvedReferencesFromErrors, type UnresolvedReference } from '../commands/unresolved-references.ts';
import type { DailyEntryActions } from './daily-entry-ui.ts';
import type { CommitmentEvaluation } from '../commitments/evaluation.ts';
import type { CommitmentRecord } from '../read-models/commitment-progress.ts';
import { renderOutcome } from '../commitments/presentation.ts';
import { hasManualCondition } from '../commitments/definitions.ts';

const dayPxPerMinute = () => Platform.isMobile ? 0.6 : 0.8;

export function effectiveDayColumnWidth(settings: { dayColumnWidth: number; mobileDayColumnWidth?: number }): number {
  return Platform.isMobile ? (settings.mobileDayColumnWidth ?? settings.dayColumnWidth) : settings.dayColumnWidth;
}

export interface DailyReportExercise {
  name: string;
  category: string | null;
  sets: ExerciseSetDetails[];
  notes: string | null;
}

export interface DailyAssessmentReport {
  health?: DailyHealth;
  date: string;
  imported: boolean;
  ready: boolean;
  partial?: boolean;
  validationChecked?: boolean;
  errors: string[];
  warnings: string[];
  completeness: DashboardCompleteness | null;
  metrics: DailyMetricsRecord | null;
  events: CalendarEvent[];
  foods: DailyMealRecord[];
  transactions: Array<{
    id: number;
    accountName: string;
    amount: number;
    engagement: string;
    description: string;
    currency: string;
    valuationAmount: number | null;
  }>;
  exercises: DailyReportExercise[];
  commitmentResults?: CommitmentEvaluation[];
  commitmentRecords?: CommitmentRecord[];
  draftConfirmations?: Array<{ key:string; id:number; time:string }>;
}

export interface DailyAssessmentReportRenderOptions {
  dayColumnWidth?: number;
  timeGrouping?: DailyTimeGrouping;
  onTimeGroupingChange?: (grouping: DailyTimeGrouping) => void;
  sessionColors: Record<string, string>;
  initialScrollHour: number;
  valuationLabel: string;
  onResolveReference?: (reference: UnresolvedReference) => void;
  entryActions?: DailyEntryActions;
  draftKeys?: DraftPreviewKeys;
  inspectionOrdinals?: boolean;
  manualStatus?: (record:CommitmentRecord)=>{checked:boolean;draft:boolean}|undefined;
}

function numberFromRecord(record: Record<string, string | number | null>, key: string): number | null {
  const value = record[key];
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function metricsFromInspection(inspection: DailyInspection): DailyMetricsRecord {
  const metrics = inspection.preview.daily_metrics;
  return {
    mood: numberFromRecord(metrics, 'mood'),
    energy: numberFromRecord(metrics, 'energy'),
    stress: numberFromRecord(metrics, 'stress'),
    weightKg: numberFromRecord(metrics, 'weight_kg'),
    sleepHours: numberFromRecord(metrics, 'sleep_hours'),
    calories: numberFromRecord(metrics, 'calories'),
    proteinG: numberFromRecord(metrics, 'protein_g'),
    studied: numberFromRecord(metrics, 'studied'),
    worked: numberFromRecord(metrics, 'worked'),
    exercised: numberFromRecord(metrics, 'exercised'),
    notes: typeof metrics.notes === 'string' ? metrics.notes : null,
  };
}

function inspectionEvents(inspection: DailyInspection): CalendarEvent[] {
  return inspection.preview.sessions.flatMap((session) => {
    const start = parseDatabaseTime(session.start_time ?? '');
    const end = parseDatabaseTime(session.end_time ?? '');
    if (start == null || end == null || end <= start) return [];
    return [{
      id: `inspection:${session.ordinal}`,
      date: inspection.date,
      sessionType: session.session_type,
      engagementName: session.engagement,
      engagementType: session.engagement_type,
      title: titleForEngagement(session.engagement),
      kind: 'timed' as const,
      startMinutes: start,
      endMinutes: end,
      durationMinutes: session.duration_minutes ?? end - start,
      notes: session.notes,
      sourceKind: 'planned' as const,
      planningSource: 'daily-note' as const,
    }];
  });
}

function previewExercises(exercises: DashboardPreviewExercise[]): DailyReportExercise[] {
  return exercises.map((exercise) => ({
    name: exercise.exercise,
    category: null,
    sets: exercise.sets.map((set, index) => ({
      setNumber: set.set_number ?? index + 1,
      weight: set.weight ?? null,
      reps: set.reps ?? null,
      distance: set.distance ?? null,
      durationMinutes: set.duration_minutes ?? null,
      notes: set.notes ?? null,
    })),
    notes: exercise.notes,
  }));
}

function previewTransactions(transactions: DashboardPreviewTransaction[]): DailyAssessmentReport['transactions'] {
  return transactions.flatMap((transaction) => {
    const amount = Number(transaction.amount);
    if (!Number.isFinite(amount)) return [];
    return [{
      id: transaction.ordinal,
      accountName: transaction.account,
      amount,
      engagement: transaction.engagement,
      description: transaction.description,
      currency: transaction.currency,
      valuationAmount: transaction.valuation_amount,
    }];
  });
}

export function reportFromInspection(inspection: DailyInspection): DailyAssessmentReport {
  return {
    date: inspection.date,
    imported: inspection.imported,
    ready: inspection.ready,
    validationChecked: true,
    errors: [...inspection.errors],
    warnings: [...inspection.warnings],
    completeness: inspection.completeness,
    health: inspection.preview.health,
    metrics: metricsFromInspection(inspection),
    events: inspectionEvents(inspection),
    foods: inspection.preview.meals.map((food, index) => ({
      id: index + 1,
      mealType: food.meal_type,
      food: food.food,
      amountG: food.amount_g,
      calories: food.calories,
      proteinG: food.protein_g,
      carbsG: food.carbs_g,
      fatG: food.fat_g,
      saltG: food.salt_g,
      fiberG: food.fiber_g,
      cholesterolMg: food.cholesterol_mg,
    })),
    transactions: previewTransactions(inspection.preview.transactions),
    exercises: previewExercises(inspection.preview.exercises),
    commitmentResults: inspection.commitmentResults,
  };
}

/** Keep strict validation separate from the forgiving display-only preview. */
export function reportWithDailyDiagnostics(
  report: DailyAssessmentReport, strict: DailyInspection | null, partial: boolean, failure?: string,
): DailyAssessmentReport {
  return {
    ...report,
    ready: strict?.ready === true && !failure,
    partial,
    validationChecked: true,
    errors: [...(strict?.errors ?? report.errors), ...(failure ? [failure] : [])],
    warnings: [...new Set([...(strict?.warnings ?? []), ...report.warnings])],
  };
}

export function reportFromAssessment(date: string, assessment: DailyAssessmentQueryResult): DailyAssessmentReport {
  const exercises: DailyReportExercise[] = [];
  for (const event of assessment.sessionResult.events) {
    for (const exercise of event.exerciseDetails ?? []) {
      exercises.push({ name: exercise.name, category: exercise.category, sets: exercise.sets, notes: exercise.notes ?? null });
    }
  }
  return {
    date,
    imported: assessment.imported,
    health: assessment.health,
    ready: false,
    errors: [],
    warnings: assessment.sessionResult.issues.map((issue) => issue.message),
    completeness: null,
    metrics: assessment.metrics,
    events: assessment.sessionResult.events,
    foods: assessment.meals,
    transactions: assessment.transactions,
    exercises,
  };
}

export function dailyAssessmentTitle(date: string, todayDate: string): string {
  if (date === todayDate) return 'Daily assessment so far';
  if (date > todayDate) return 'Future date assessment';
  return 'Daily assessment';
}

function decimal(value: number | null): string {
  return value == null ? '—' : value.toFixed(2);
}

function flag(value: number | null): string {
  return value == null ? '—' : Number(value) === 1 ? 'Yes' : 'No';
}

function duration(totalMinutes: number): string {
  const minutes = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (hours === 0) return `${remainder}m`;
  if (remainder === 0) return `${hours}h`;
  return `${hours}h ${remainder}m`;
}

function renderMessages(container: HTMLElement, label: string, messages: string[], className: string): void {
  if (messages.length === 0) return;
  const callout = container.createDiv({ cls: `examined-human-daily-validation-callout ${className}` });
  callout.createEl('strong', { text: label });
  const list = callout.createEl('ul');
  for (const message of messages) list.createEl('li', { text: message });
}

function renderBlockers(
  container: HTMLElement,
  report: DailyAssessmentReport,
  options: DailyAssessmentReportRenderOptions,
): void {
  const section = container.createEl('section', { cls: 'examined-human-daily-validation' });
  const heading = section.createDiv({ cls: 'examined-human-daily-section-heading' });
  heading.createEl('h3', { text: 'Validation errors' });
  heading.createSpan({ cls: 'examined-human-daily-status-badge is-blocked', text: 'Import blocked' });
  section.createDiv({
    cls: 'examined-human-daily-validation-note',
    text: report.partial ? 'Partial review of an unimported Daily Form: only valid rows are shown. Import remains blocked. No database write has occurred.' : 'Resolve all errors before importing. No database write has occurred.',
  });
  const references = unresolvedReferencesFromErrors(report.errors);
  if (references.length > 0 && options.onResolveReference) {
    const panel = section.createDiv({ cls: 'examined-human-unresolved-references' });
    panel.createEl('h4', { text: 'Resolve references' });
    for (const reference of references) {
      const row = panel.createDiv({ cls: 'examined-human-unresolved-item' });
      const text = row.createDiv();
      text.createEl('strong', { text: reference.rawName });
      text.createDiv({ cls: 'examined-human-unresolved-meta', text: `${reference.kind} · ${reference.contexts.join(', ')}` });
      if (options.onResolveReference) {
        row.createEl('button', { text: 'Resolve…' }).addEventListener('click', () => options.onResolveReference?.(reference));
      }
    }
  }
  const list = section.createEl('ol', { cls: 'examined-human-daily-validation-callout is-error eh-daily-error-list' });
  for (const error of report.errors) list.createEl('li', { text: error });
  const copy = section.createEl('button', { text: 'Copy errors', cls: 'examined-human-toolbar-button' });
  copy.addEventListener('click', () => {
    void navigator.clipboard.writeText(report.errors.map((error, index) => (index + 1) + '. ' + error).join('\n\n')).then(() => new Notice('Copied validation errors.')).catch(() => new Notice('Could not copy validation errors.'));
  });
}

function renderMetrics(container: HTMLElement, metrics: DailyMetricsRecord | null, edit?: DailyEntryActions): void {
  const section = container.createEl('section', { cls: 'examined-human-daily-panel' });
  const heading = section.createDiv({ cls: 'examined-human-daily-section-heading' });
  heading.createEl('h3', { text: 'Daily metrics' });
  if (edit) heading.createEl('button', { text: '+', attr: { type: 'button', 'aria-label': 'Edit daily metrics' } }).addEventListener('click', () => edit.openMetrics());
  const grid = section.createDiv({ cls: 'examined-human-daily-metrics-grid' });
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
    const card = grid.createDiv({ cls: `examined-human-daily-metric-card ${value === '—' ? 'is-empty' : ''}` });
    card.createDiv({ cls: 'examined-human-weekly-eyebrow', text: label });
    card.createDiv({ cls: 'examined-human-daily-metric-value', text: value });
  }
}

function renderTimeline(
  app: App,
  container: HTMLElement,
  events: CalendarEvent[],
  options: DailyAssessmentReportRenderOptions,
): void {
  const section = container.createEl('section', { cls: 'examined-human-daily-panel' });
  const heading = section.createDiv({ cls: 'examined-human-daily-section-heading' });
  heading.createEl('h3', { text: 'Day timeline' });
  const edit=options.entryActions;
  if(edit)heading.createEl('button',{text:'+',attr:{'aria-label':'Add session'}}).addEventListener('click',()=>edit.open('Sessions'));
  heading.createSpan({ text: `${events.length} session${events.length === 1 ? '' : 's'}`, cls: 'examined-human-daily-section-meta' });
  if (events.length === 0 && !edit) {
    section.createDiv({ cls: 'examined-human-daily-empty-inline', text: 'No sessions are available for this date.' });
    return;
  }
  const scroll = section.createDiv({ cls: 'examined-human-daily-timeline-scroll' });
  const grid = scroll.createDiv({ cls: 'examined-human-daily-timeline-grid' });
  const pxPerMinute = dayPxPerMinute();
  grid.style.height = `${1440 * pxPerMinute}px`;
  grid.style.setProperty('--examined-human-px-per-minute', `${pxPerMinute}px`);
  const gutter = grid.createDiv({ cls: 'examined-human-daily-time-gutter' });
  const column = grid.createDiv({ cls: 'examined-human-day-column examined-human-daily-session-column' });
  if(edit){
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
      if(Math.abs(finish-start.minute)>=10&&start.pointer!=='touch')edit.open('Sessions',{start:Math.min(start.minute,finish),end:Math.max(start.minute,finish)});
      else edit.open('Sessions',{start:Math.min(1435,start.minute)});
    });
  }
  column.style.backgroundSize = `100% ${60 * pxPerMinute}px, 100% ${30 * pxPerMinute}px`;
  for (let hour = 0; hour < 24; hour += 1) {
    const label = gutter.createDiv({ cls: 'examined-human-hour-label', text: `${String(hour).padStart(2, '0')}:00` });
    label.style.top = `${hour * 60 * pxPerMinute}px`;
  }
  renderDaySessions(column, app, events, pxPerMinute, options.sessionColors, edit ? (event) => {
    const ordinal = Number(/^(?:inspection|pending:\d{4}-\d{2}-\d{2}):(\d+)$/.exec(event.id)?.[1]);
    const rowKey=options.draftKeys?.Sessions?.[event.id];
    if(rowKey)edit.open('Sessions',{rowKey});
    else if (Number.isSafeInteger(ordinal) && ordinal > 0) edit.open('Sessions', { ordinal });
    else if (/^\d+$/.test(event.id)) edit.open('Sessions', { recordId: Number(event.id) });
    else if (event.sourceKind!=='planned') edit.open('Sessions', { choose: true });
  } : undefined);
  window.requestAnimationFrame(() => {
    scroll.scrollTop = options.initialScrollHour * 60 * pxPerMinute;
  });
}

function renderTimeBreakdown(container: HTMLElement, events: CalendarEvent[], options: DailyAssessmentReportRenderOptions): void {
  const section = container.createEl('section', { cls: 'examined-human-daily-panel' });
  const heading = section.createDiv({ cls: 'examined-human-daily-section-heading' });
  const title = heading.createEl('h3');
  const selector = heading.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Group daily time by' } });
  selector.createEl('option', { value: 'engagement', text: 'Engagement' });
  selector.createEl('option', { value: 'session-type', text: 'Session type' });
  selector.value = options.timeGrouping ?? 'engagement';
  const chart = section.createDiv({ cls: 'examined-human-daily-engagement-chart', attr: { tabindex: '0', 'aria-label': 'Daily time summary' } });
  const render = (): void => {
    const grouping: DailyTimeGrouping = selector.value === 'session-type' ? 'session-type' : 'engagement';
    title.setText(grouping === 'session-type' ? 'Time by session type' : 'Time by engagement');
    chart.empty();
    const rows = dailyTimeTotals(events, grouping);
    if (rows.length === 0) {
      chart.createDiv({ cls: 'examined-human-daily-empty-inline', text: 'No session time is available.' });
      return;
    }
    const maximum = Math.max(...rows.map((row) => row.minutes));
    for (const { label, minutes } of rows) {
      const row = chart.createDiv({ cls: 'examined-human-daily-engagement-row' });
      const labels = row.createDiv({ cls: 'examined-human-daily-engagement-labels' });
      labels.createSpan({ text: label });
      labels.createEl('strong', { text: formatMinutesAsClock(minutes) });
      const track = row.createDiv({ cls: 'examined-human-daily-engagement-track' });
      const bar = track.createDiv({ cls: 'examined-human-daily-engagement-bar' });
      bar.style.width = `${maximum > 0 ? minutes / maximum * 100 : 0}%`;
    }
  };
  selector.addEventListener('change', () => {
    render();
    options.onTimeGroupingChange?.(selector.value === 'session-type' ? 'session-type' : 'engagement');
  });
  render();
}

function renderFoods(container: HTMLElement, foods: DailyMealRecord[],edit?:DailyEntryActions): void {
  const section = container.createEl('section', { cls: 'examined-human-daily-panel' });
  const heading = section.createDiv({ cls: 'examined-human-daily-section-heading' });
  heading.createEl('h3', { text: 'Foods consumed' });
  if (edit) {
    const actions = heading.createDiv({ cls: 'examined-human-daily-section-actions' });
    for (const meal of ['Breakfast', 'Lunch', 'Dinner', 'Snacks'] as const) {
      actions.createEl('button', { text: '＋ ' + meal, attr: { type: 'button' } }).addEventListener('click', () => edit.open(meal));
    }
  }
  heading.createSpan({ text: `${foods.length} row${foods.length === 1 ? '' : 's'}`, cls: 'examined-human-daily-section-meta' });
  if (foods.length === 0) {
    section.createDiv({ cls: 'examined-human-daily-empty-inline', text: 'No foods recorded.' });
    return;
  }
  const wrap = section.createDiv({ cls: 'examined-human-exercise-table-wrap' });
  const table = wrap.createEl('table', { cls: 'examined-human-exercise-table examined-human-daily-food-table' });
  const header = table.createEl('thead').createEl('tr');
  for (const label of ['Meal', 'Food', 'Amount g', 'Calories', 'Protein g', 'Carbs g', 'Fat g', 'Salt g', 'Fiber g', 'Cholesterol mg', ...(edit ? ['Actions'] : [])]) {
    header.createEl('th', { text: label });
  }
  const body = table.createEl('tbody');
  for (const food of foods) {
    const row = body.createEl('tr');
    const section=(['Breakfast','Lunch','Dinner','Snacks'] as const).find(name=>name.toLowerCase()===food.mealType?.toLowerCase());
    if(edit&&section){row.addClass('eh-editable-row');row.addEventListener('click',()=>edit.open(section,{name:food.food,amount:food.amountG??undefined}));}
    row.createEl('td', { text: food.mealType ?? '—' });
    row.createEl('td', { text: food.food });
    for (const value of [food.amountG, food.calories, food.proteinG, food.carbsG, food.fatG, food.saltG, food.fiberG, food.cholesterolMg]) {
      row.createEl('td', { text: decimal(value) });
    }
    if (edit) {
      const actionCell = row.createEl('td', { cls: 'eh-row-action-cell' });
      if (section) {
        actionCell.createEl('button', {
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
  const total = table.createEl('tfoot').createEl('tr');
  total.createEl('th', { text: 'Total', attr: { colspan: '2' } });
  const numericKeys: Array<keyof DailyMealRecord> = [
    'amountG', 'calories', 'proteinG', 'carbsG', 'fatG', 'saltG', 'fiberG', 'cholesterolMg',
  ];
  for (const key of numericKeys) {
    const values = foods.map((food) => food[key]).filter((value): value is number => typeof value === 'number');
    total.createEl('th', { text: values.length === 0 ? '—' : decimal(values.reduce((sum, value) => sum + value, 0)) });
  }
  if (edit) total.createEl('th', { text: '' });
}

function renderFinance(
  container: HTMLElement,
  transactions: DailyAssessmentReport['transactions'],
  valuationLabel: string,
  edit?:DailyEntryActions,
  preview=false,
  draftKeys?:Record<string,string>,
): void {
  const section = container.createEl('section', { cls: 'examined-human-daily-panel' });
  const heading = section.createDiv({ cls: 'examined-human-daily-section-heading' });
  heading.createEl('h3', { text: 'Finance' });
  if(edit)heading.createEl('button',{text:'+',attr:{type:'button','aria-label':'Add transaction'}}).addEventListener('click',()=>edit.open('Transactions'));
  heading.createSpan({ text: `${transactions.length} transaction${transactions.length === 1 ? '' : 's'}`, cls: 'examined-human-daily-section-meta' });
  if (transactions.length === 0) {
    section.createDiv({ cls: 'examined-human-daily-empty-inline', text: 'No transactions recorded.' });
    return;
  }
  const wrap = section.createDiv({ cls: 'examined-human-exercise-table-wrap' });
  const table = wrap.createEl('table', { cls: 'examined-human-exercise-table examined-human-daily-transaction-table' });
  const header = table.createEl('thead').createEl('tr');
  for (const label of ['Account', 'Amount', 'Unit', valuationLabel, 'Engagement', 'Description', ...(edit ? ['Actions'] : [])]) header.createEl('th', { text: label });
  const body = table.createEl('tbody');
  for (const transaction of transactions) {
    const row = body.createEl('tr');
    const rowKey=draftKeys?.[transaction.id];
    const target=rowKey?{rowKey}:preview?{ordinal:transaction.id}:{recordId:transaction.id};
    if(edit){row.addClass('eh-editable-row');row.addEventListener('click',()=>edit.open('Transactions',target));}
    row.createEl('td', { text: transaction.accountName });
    row.createEl('td', { text: decimal(transaction.amount) });
    row.createEl('td', { text: transaction.currency });
    row.createEl('td', { text: transaction.valuationAmount == null ? '%$% error' : decimal(transaction.valuationAmount) });
    row.createEl('td', { text: transaction.engagement || '—' });
    row.createEl('td', { text: transaction.description || '—' });
    if (edit) {
      const actionCell = row.createEl('td', { cls: 'eh-row-action-cell' });
      actionCell.createEl('button', {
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
  const foot = table.createEl('tfoot');
  for (const [currency, amount] of [...totals.entries()].sort()) {
    const row = foot.createEl('tr');
    row.createEl('th', { text: `Total ${currency}` });
    row.createEl('th', { text: decimal(amount) });
    row.createEl('th', { text: currency });
    row.createEl('th', { text: '' });
    row.createEl('th', { text: '', attr: { colspan: edit ? '3' : '2' } });
  }
  const net = foot.createEl('tr', { cls: 'examined-human-daily-net-flow' });
  net.createEl('th', { text: 'Net flow', attr: { colspan: '3' } });
  const missing = transactions.some((transaction) => transaction.amount !== 0 && transaction.valuationAmount == null);
  const netAmount = transactions.reduce((sum, transaction) => sum + (transaction.valuationAmount ?? 0), 0);
  net.createEl('th', { text: missing ? '%$% error' : `${decimal(netAmount)} ${valuationLabel}`, attr: { colspan: edit ? '4' : '3' } });
}

function renderExercises(container: HTMLElement, exercises: DailyReportExercise[],edit?:DailyEntryActions): void {
  const section = container.createEl('section', { cls: 'examined-human-daily-panel' });
  const heading = section.createDiv({ cls: 'examined-human-daily-section-heading' });
  heading.createEl('h3', { text: 'Exercise details' });
  if(edit)heading.createEl('button',{text:'+',attr:{'aria-label':'Add exercise'}}).addEventListener('click',()=>edit.open('Exercise Details'));
  heading.createSpan({ text: String(exercises.length), cls: 'examined-human-daily-section-meta' });
  if (exercises.length === 0) {
    section.createDiv({ cls: 'examined-human-daily-empty-inline', text: 'No exercise details recorded.' });
    return;
  }
  const grid = section.createDiv({ cls: 'examined-human-daily-exercise-grid' });
  for (const exercise of exercises) {
    const card = grid.createDiv({ cls: 'examined-human-daily-exercise-card' });
    const cardHeader = card.createDiv({ cls: 'examined-human-daily-exercise-heading' });
    cardHeader.createEl('h4', { text: exercise.name });
    if (edit) cardHeader.createEl('button', { text: 'Edit sets / delete', attr: { type: 'button' } }).addEventListener('click', () => edit.open('Exercise Details', { name: exercise.name }));
    if (exercise.category) card.createDiv({ cls: 'examined-human-exercise-category', text: exercise.category });
    if (exercise.sets.length > 0) {
      const wrap = card.createDiv({ cls: 'examined-human-exercise-table-wrap' });
      const table = wrap.createEl('table', { cls: 'examined-human-exercise-table' });
      const head = table.createEl('thead').createEl('tr');
      for (const label of ['Set', 'Weight', 'Reps', 'Distance', 'Duration', 'Notes']) head.createEl('th', { text: label });
      const body = table.createEl('tbody');
      for (const [index, set] of exercise.sets.entries()) {
        const row = body.createEl('tr');
        row.createEl('td', { text: String(set.setNumber ?? index + 1) });
        row.createEl('td', { text: set.weight == null ? '—' : formatExerciseNumber(set.weight) });
        row.createEl('td', { text: set.reps == null ? '—' : formatExerciseNumber(set.reps) });
        row.createEl('td', { text: set.distance == null ? '—' : formatExerciseNumber(set.distance) });
        row.createEl('td', { text: set.durationMinutes == null ? '—' : duration(set.durationMinutes) });
        row.createEl('td', { text: set.notes ?? '—' });
      }
    }
    if (exercise.notes) card.createDiv({ cls: 'examined-human-session-notes', text: exercise.notes });
  }
}

function renderNotes(container: HTMLElement, report: DailyAssessmentReport): void {
  const notes = [
    ...(report.metrics?.notes ? [{ label: 'Daily note', text: report.metrics.notes }] : []),
    ...report.events.flatMap((event) => event.notes ? [{ label: event.engagementName, text: event.notes }] : []),
    ...report.exercises.flatMap((exercise) => exercise.notes ? [{ label: exercise.name, text: exercise.notes }] : []),
  ];
  if (notes.length === 0) return;
  const section = container.createEl('section', { cls: 'examined-human-daily-panel' });
  section.createEl('h3', { text: 'Notes' });
  const list = section.createEl('ul', { cls: 'examined-human-daily-notes-list' });
  for (const note of notes) {
    const item = list.createEl('li');
    item.createEl('strong', { text: `${note.label}: ` });
    item.appendText(note.text);
  }
}

export function renderDraftConfirmations(host:HTMLElement,confirmations:DailyAssessmentReport['draftConfirmations'],
  records:CommitmentRecord[]|undefined,edit?:DailyEntryActions):void{
  host.empty();
  for(const confirmation of confirmations??[]){
    const name=records?.find(record=>record.id===confirmation.id)?.name??'Commitment #'+confirmation.id;
    const text=name+' · '+confirmation.time+' (draft)';
    if(edit)host.createEl('button',{text,cls:'eh-entry-row-choice',attr:{type:'button'}})
      .addEventListener('click',()=>edit.open('Commitments',{rowKey:confirmation.key}));
    else host.createDiv({text});
  }
}

/** Returns false when hard blockers intentionally suppress the report body. */
export function renderDailyAssessmentReport(
  app: App,
  container: HTMLElement,
  report: DailyAssessmentReport,
  options: DailyAssessmentReportRenderOptions,
): boolean {
  const blockers=report.errors.length>0;
  if (blockers && !report.partial) {
    renderBlockers(container, report, options);
    return false;
  }
  renderMessages(container, 'Assessment warnings', report.warnings, 'is-warning');
  renderMetrics(container, report.metrics, options.entryActions);
  const reportLayout = container.createDiv({ cls: 'examined-human-daily-report-layout' });
  if (options.dayColumnWidth != null) {
    reportLayout.style.setProperty('--examined-human-daily-day-width', `${options.dayColumnWidth}px`);
  }
  const columns = reportLayout.createDiv({ cls: 'examined-human-daily-report-columns' });
  renderTimeline(app, columns, report.events, options);
  const details = columns.createDiv({ cls: 'examined-human-daily-report-details' });
  renderTimeBreakdown(details, report.events, options);
  const fullWidth = reportLayout.createDiv({ cls: 'examined-human-daily-report-full-width' });
  const edit=options.entryActions;
  renderFoods(fullWidth, report.foods,edit);
  renderFinance(fullWidth, report.transactions, options.valuationLabel,edit,report.validationChecked===true||options.inspectionOrdinals===true,options.draftKeys?.Transactions);
  renderExercises(fullWidth, report.exercises,edit);
  if (report.health||edit) {
    const panel = fullWidth.createEl('section', { cls: 'examined-human-daily-panel' });
    const heading = panel.createDiv({ cls: 'examined-human-daily-section-heading' });
    heading.createEl('h3', { text: 'Medication and symptoms' });
    if (edit) {
      const actions = heading.createDiv({ cls: 'examined-human-daily-section-actions' });
      for (const name of ['Medication', 'Symptoms'] as const) {
        actions.createEl('button', { text: '＋ ' + name, attr: { type: 'button' } }).addEventListener('click', () => edit.open(name));
      }
    }
    if(report.health){
      panel.createEl('p', { text: `Medication: ${report.health.medicationState}; Symptoms: ${report.health.symptomsState}` });
      for (const i of report.health.intakes) {
        const row = panel.createDiv({ cls: 'eh-health-entry-row' });
        row.createSpan({ text: `${i.time} | ${i.name} | ${i.amount} ${i.unit} | ${i.notes}` });
        if (edit) {
          row.addClass('eh-editable-row');
          row.addEventListener('click', () => edit.open('Medication', { name: i.name }));
          row.createEl('button', {
            text: 'Edit',
            cls: 'eh-row-edit-button',
            attr: { type: 'button', 'aria-label': `Edit medication ${i.name}` },
          }).addEventListener('click', (event) => {
            event.stopPropagation();
            edit.open('Medication', { name: i.name });
          });
        }
      }
      for (const s of report.health.occurrences) {
        const row = panel.createDiv({ cls: 'eh-health-entry-row' });
        row.createSpan({ text: `${s.time} | ${s.name} | ${s.notes}` });
        if (edit) {
          row.addClass('eh-editable-row');
          row.addEventListener('click', () => edit.open('Symptoms', { name: s.name }));
          row.createEl('button', {
            text: 'Edit',
            cls: 'eh-row-edit-button',
            attr: { type: 'button', 'aria-label': `Edit symptom ${s.name}` },
          }).addEventListener('click', (event) => {
            event.stopPropagation();
            edit.open('Symptoms', { name: s.name });
          });
        }
      }
    }
  }
  if(report.commitmentResults?.length||report.commitmentRecords?.length||report.draftConfirmations?.length){
    const panel=fullWidth.createEl('section',{cls:'examined-human-daily-panel'});
    panel.createEl('h3',{text:report.commitmentResults?'Commitment import evaluations':'Commitments'});
    renderDraftConfirmations(panel.createDiv({cls:'eh-daily-draft-confirmations'}),report.draftConfirmations,report.commitmentRecords,edit);
    const results=report.commitmentResults??[];
    const groups=[{label:'Daily and date-specific closing results',items:results.filter(r=>r.period.start===r.period.end)},
      {label:'Longer-period closing results',items:results.filter(r=>r.period.start!==r.period.end)}];
    for(const group of groups){
      if(!group.items.length)continue;
      panel.createEl('h4',{text:group.label});
      for(const result of group.items){
      const row=panel.createDiv({cls:`eh-commitment-row is-${result.passed?'passed':'failed'}`});
      row.createEl('strong',{text:`${result.passed?'✓':'✕'} ${result.name} · ${result.period.start}–${result.period.end}`});
      if(result.previousPassed!==undefined)row.createDiv({text:`Previous: ${result.previousPassed?'passed':'failed'} → Proposed: ${result.passed?'passed':'failed'}`});
      row.createDiv({cls:'eh-commitment-muted',text:`${result.importedDays}/${result.expectedDays} imported days`});
      for(const e of result.evidence){const p=e.predicate;const display=(value:number)=>p.kind==='duration'?formatMinutesAsClock(value):String(value);
        row.createDiv({text:`${p.kind}: ${display(e.value)}${'target' in p?' / '+display(p.target):''}`});}
      const definition=report.commitmentRecords?.find(record=>record.id===result.commitmentId);
      if(edit&&definition&&report.date>=definition.start&&hasManualCondition(definition.condition)){
        const manualDone=result.evidence.some(item=>item.predicate.kind==='manual'&&item.passed);
        row.createEl('button',{cls:'eh-check-toggle eh-text-control',text:result.passed?'✓':manualDone?'◉':'○',attr:{'aria-label':'Record or edit manual confirmation'}}).addEventListener('click',()=>{void edit.manual(definition.id,definition.name,definition.condition);});
      }
      }
    }
    for(const record of report.commitmentRecords??[])for(const outcome of record.outcomes){
      if(report.imported&&outcome.end!==report.date)continue;
      if(results.some(r=>r.commitmentId===record.id&&r.period.end===outcome.end))continue;
      renderOutcome(panel,record,outcome,{manualDate:report.date,manualStatus:options.manualStatus,onManual:edit&&report.date>=record.start&&hasManualCondition(record.condition)?()=>edit.manual(record.id,record.name,record.condition):undefined});
    }
  }
  if(edit){
    const details=fullWidth.createEl('details',{cls:'examined-human-daily-panel'});
    details.createEl('summary',{text:'Inspect or repair staged source rows'});
    const actions=details.createDiv({cls:'examined-human-daily-section-actions'});
    for(const section of ['Sessions','Breakfast','Lunch','Dinner','Snacks','Transactions','Exercise Details','Medication','Symptoms','Commitments'] as const)
      actions.createEl('button',{text:section,attr:{type:'button'}}).addEventListener('click',()=>edit.open(section,{choose:true}));
  }
  renderNotes(fullWidth, report);
  if (blockers) renderBlockers(fullWidth, report, options);
  else if (report.validationChecked) {
    const section = fullWidth.createEl('section', { cls: 'examined-human-daily-validation' });
    section.createEl('h3', { text: 'Validation errors' });
    section.createDiv({ cls: 'examined-human-daily-validation-note', text: 'No validation errors.' });
  }
  return !blockers;
}
