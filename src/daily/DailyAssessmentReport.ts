import { renderCommitments, renderExercises, renderHealth, renderMilestones, type DailyMilestoneRow, renderNotes, renderStagedSourceControls } from './portable-extra-panels.ts';
export { renderDraftConfirmations } from './portable-extra-panels.ts';
import { renderFinance, renderFoods, renderMetrics, renderTimeBreakdown, renderTimeline } from './portable-panels.ts';
import type { DailyHealth } from '../logger/daily-health.ts';
import type { DraftPreviewKeys } from '../logger/daily-direct.ts';
import { Platform, App } from 'obsidian';
import type { DailyAssessmentQueryResult, DailyMealRecord, DailyMetricsRecord } from '../read-models/daily.ts';
import type {
  DashboardCompleteness,
  DashboardPreviewTransaction,
  DailyInspection,
} from '../logger/daily-note.ts';
import type { CalendarEvent, ExerciseSetDetails } from '../events.ts';
import { formatMinutesAsClock } from '../events.ts';
import { previewExerciseDetails, previewSessionEvents } from '../read-models/daily-preview-events.ts';
import { type DailyTimeGrouping } from './daily-time.ts';
import { renderDaySessions } from '../calendar/session-element.ts';
import { unresolvedReferencesFromErrors, type UnresolvedReference } from '../commands/unresolved-references.ts';
import type { DailyEntryActions } from './daily-entry-ui.ts';
import type { CommitmentEvaluation } from '../commitments/evaluation.ts';
import type { CommitmentRecord } from '../read-models/commitment-progress.ts';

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
  milestoneRows?: readonly DailyMilestoneRow[];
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
    events: previewSessionEvents(inspection),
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
    exercises: inspection.preview.exercises.map(previewExerciseDetails),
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
  const select = section.createEl('button', { text: 'Select errors to copy', cls: 'examined-human-toolbar-button' });
  select.addEventListener('click', () => {
    const selection=list.ownerDocument.getSelection();
    const range=list.ownerDocument.createRange();
    range.selectNodeContents(list);
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
}

function renderTimelineForObsidian(app: App, container: HTMLElement, events: CalendarEvent[], options: DailyAssessmentReportRenderOptions): void {
  const edit = options.entryActions;
  renderTimeline(container, events, {
    pxPerMinute: dayPxPerMinute(), initialScrollHour: options.initialScrollHour,
    onAdd: edit ? (start, end) => edit.open('Sessions', {start, end}) : undefined,
    renderSessions: (column, pxPerMinute) => {
      renderDaySessions(column, app, events, pxPerMinute, options.sessionColors, edit ? (event) => {
        const ordinal = Number(/^(?:inspection|pending:\d{4}-\d{2}-\d{2}):(\d+)$/.exec(event.id)?.[1]);
        const rowKey=options.draftKeys?.Sessions?.[event.id];
        if(rowKey)edit.open('Sessions',{rowKey});
        else if (Number.isSafeInteger(ordinal) && ordinal > 0) edit.open('Sessions', { ordinal });
        else if (/^\d+$/.test(event.id)) edit.open('Sessions', { recordId: Number(event.id) });
        else if (event.sourceKind!=='planned') edit.open('Sessions', { choose: true });
      } : undefined);
    },
  });
}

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
  renderMetrics(container, report.metrics, options.entryActions ? () => options.entryActions?.openMetrics() : undefined);
  const reportLayout = container.createDiv({ cls: 'examined-human-daily-report-layout' });
  if (options.dayColumnWidth != null) {
    reportLayout.style.setProperty('--examined-human-daily-day-width', `${options.dayColumnWidth}px`);
  }
  const columns = reportLayout.createDiv({ cls: 'examined-human-daily-report-columns' });
  renderTimelineForObsidian(app, columns, report.events, options);
  const details = columns.createDiv({ cls: 'examined-human-daily-report-details' });
  renderTimeBreakdown(details, report.events, options);
  const fullWidth = reportLayout.createDiv({ cls: 'examined-human-daily-report-full-width' });
  const edit=options.entryActions;
  renderFoods(fullWidth, report.foods,edit);
  renderFinance(fullWidth, report.transactions, options.valuationLabel,edit,report.validationChecked===true||options.inspectionOrdinals===true,options.draftKeys?.Transactions);
  renderExercises(fullWidth, report.exercises,edit);
  const milestones=options.milestoneRows??report.events.flatMap(event=>(event.milestoneDetails??[]).flatMap(m=>
    m.measurements.length?m.measurements.map(n=>({text:[event.engagementName,m.name,n.metricName,n.metricValue].join(' | ')})):
      [{text:[event.engagementName,m.name,m.notes].filter(Boolean).join(' | ')}]));
  if(edit||milestones.length)renderMilestones(fullWidth,milestones,edit);
  renderHealth(fullWidth, report.health, edit);
  renderCommitments(fullWidth, report, options.manualStatus, edit);
  renderStagedSourceControls(fullWidth, edit);
  renderNotes(fullWidth, report);
  if (blockers) renderBlockers(fullWidth, report, options);
  else if (report.validationChecked) {
    const section = fullWidth.createEl('section', { cls: 'examined-human-daily-validation' });
    section.createEl('h3', { text: 'Validation errors' });
    section.createDiv({ cls: 'examined-human-daily-validation-note', text: 'No validation errors.' });
  }
  return !blockers;
}
