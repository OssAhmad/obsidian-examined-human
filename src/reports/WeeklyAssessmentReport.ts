import { moment } from 'obsidian';
import type { WeeklyAssessmentQueryResult, WeeklyCommitmentAssessmentRecord } from '../read-models/weekly.ts';
import type { FinancialDashboardQueryResult } from '../read-models/finance.ts';
import { formatDashboardAmount, formatDashboardDate } from '../dashboards/DashboardViewBase.ts';
import { formatMinutesAsClock } from '../events.ts';

function formatDuration(totalMinutes: number): string {
  return formatMinutesAsClock(totalMinutes);
}

export function formatWeekRange(startDate: string, endDate: string): string {
  const start = moment(startDate, 'YYYY-MM-DD', true);
  const end = moment(endDate, 'YYYY-MM-DD', true);
  if (!start.isValid() || !end.isValid()) return `${startDate} – ${endDate}`;
  if (start.year() === end.year() && start.month() === end.month()) {
    return `${start.format('MMM D')}–${end.format('D, YYYY')}`;
  }
  if (start.year() === end.year()) return `${start.format('MMM D')} – ${end.format('MMM D, YYYY')}`;
  return `${start.format('MMM D, YYYY')} – ${end.format('MMM D, YYYY')}`;
}

function renderDirection(container: HTMLElement, result: WeeklyAssessmentQueryResult): void {
  const values = [
    ['Main outcome', result.mainOutcome],
    ['Important deadline', result.importantDeadline],
    ['Constraint or risk', result.constraintOrRisk],
  ] as const;
  if (!values.some(([, value]) => value)) return;
  const section = container.createEl('section', { cls: 'examined-human-weekly-direction' });
  section.createEl('h3', { text: 'Weekly direction' });
  const grid = section.createDiv({ cls: 'examined-human-weekly-direction-grid' });
  for (const [label, value] of values) {
    if (!value) continue;
    const card = grid.createDiv({ cls: 'examined-human-weekly-direction-card' });
    card.createDiv({ cls: 'examined-human-weekly-eyebrow', text: label });
    card.createDiv({ cls: 'examined-human-weekly-direction-value', text: value });
  }
}

function renderSummary(container: HTMLElement, commitments: WeeklyCommitmentAssessmentRecord[]): void {
  const target = commitments.reduce((sum, commitment) => sum + commitment.targetMinutes, 0);
  const actual = commitments.reduce((sum, commitment) => sum + commitment.actualMinutes, 0);
  const pending = commitments.reduce((sum, commitment) => sum + (commitment.pendingMinutes ?? 0), 0);
  const remaining = Math.max(0, target - actual);
  const summary = container.createEl('section', {
    cls: 'examined-human-weekly-summary',
    attr: { 'aria-label': 'Weekly totals' },
  });
  const cards = [
    ['Engagements', String(commitments.length)],
    ['Expected time', formatDuration(target)],
    ['Total logged', formatDuration(actual)],
    [actual > target ? 'Above expected' : 'Remaining', formatDuration(Math.abs(actual > target ? actual - target : remaining))],
  ];
  if (pending > 0) cards.push(['From unimported Daily Forms', formatDuration(pending)]);
  for (const [label, value] of cards) {
    const card = summary.createDiv({ cls: 'examined-human-weekly-summary-card' });
    card.createDiv({ cls: 'examined-human-weekly-eyebrow', text: label });
    card.createDiv({ cls: 'examined-human-weekly-summary-value', text: value });
  }
}

function renderFinanceBriefing(container: HTMLElement, finance: FinancialDashboardQueryResult | null): void {
  if (!finance) return;
  const section = container.createEl('section', { cls: 'examined-human-weekly-direction' });
  section.createEl('h3', { text: 'Weekly finance briefing' });
  const subtitle = section.createDiv({ cls: 'examined-human-weekly-chart-subtitle' });
  const budget = finance.activeBudget;
  subtitle.setText(budget
    ? `Active budget: ${formatDashboardDate(budget.periodStart)} – ${formatDashboardDate(budget.periodEnd)} · transfers and balance adjustments are excluded from cash flow.`
    : 'No active Budget Form. Cash flow excludes conservative internal transfers and marked balance adjustments.');
  const grid = section.createDiv({ cls: 'examined-human-weekly-direction-grid' });
  for (const currency of finance.currencies) {
    const card = grid.createDiv({ cls: 'examined-human-weekly-direction-card' });
    card.createDiv({ cls: 'examined-human-weekly-eyebrow', text: `${currency.currency} cash flow` });
    card.createDiv({ cls: 'examined-human-weekly-direction-value', text: formatDashboardAmount(currency.net, currency.currency) });
    card.createDiv({ text: `Inflow ${formatDashboardAmount(currency.inflow, currency.currency)} · outflow ${formatDashboardAmount(currency.outflow, currency.currency)}` });
  }
  if (finance.currencies.length === 0) grid.createDiv({ cls: 'examined-human-weekly-empty', text: 'No personal cash-flow entries were recorded in this week.' });
  if (!budget) return;
  const unmatched = budget.expectedMovements.filter((movement) => !movement.isMatched).length;
  section.createDiv({ cls: 'examined-human-daily-validation-note', text: `${budget.targets.length} budget target${budget.targets.length === 1 ? '' : 's'} · ${unmatched} expected movement${unmatched === 1 ? '' : 's'} unmatched` });
}

function renderExpectedTime(container: HTMLElement, result: WeeklyAssessmentQueryResult): void {
  const section = container.createEl('section', { cls: 'examined-human-weekly-commitments' });
  const heading = section.createDiv({ cls: 'examined-human-weekly-section-heading' });
  const copy = heading.createDiv();
  copy.createEl('h3', { text: 'Expected time per engagement' });
  copy.createDiv({
    cls: 'examined-human-weekly-chart-subtitle',
    text: `Hours for ${formatWeekRange(result.weekStartDate, result.weekEndDate)} · imported and unimported logs`,
  });
  const legend = heading.createDiv({ cls: 'examined-human-weekly-legend', attr: { 'aria-label': 'Chart legend' } });
  renderLegendItem(legend, 'Expected target', 'target');
  renderLegendItem(legend, 'Actual logged', 'actual');
  if (result.commitments.length === 0) {
    section.createDiv({ cls: 'examined-human-weekly-empty', text: 'This Weekly Form has no expected time entries.' });
    return;
  }
  const maximum = Math.max(1, ...result.commitments.flatMap((item) => [item.targetMinutes, item.actualMinutes]));
  const chart = section.createDiv({ cls: 'examined-human-weekly-chart' });
  for (const commitment of result.commitments) renderCommitment(chart, commitment, maximum);
}

function renderLegendItem(container: HTMLElement, text: string, type: 'target' | 'actual'): void {
  const item = container.createDiv({ cls: 'examined-human-weekly-legend-item' });
  item.createSpan({ cls: `examined-human-weekly-legend-swatch examined-human-weekly-legend-swatch--${type}` });
  item.createSpan({ text });
}

function renderCommitment(
  container: HTMLElement,
  commitment: WeeklyCommitmentAssessmentRecord,
  maximum: number,
): void {
  const item = container.createEl('article', { cls: 'examined-human-weekly-commitment-card' });
  item.createEl('h4', { text: commitment.engagementName });
  const stage = item.createDiv({
    cls: 'examined-human-weekly-bar-stage',
    attr: {
      'aria-label': `${commitment.engagementName}: expected ${formatDuration(commitment.targetMinutes)}, actual ${formatDuration(commitment.actualMinutes)}`,
    },
  });
  const target = stage.createDiv({ cls: 'examined-human-weekly-bar-column' });
  target.createDiv({ cls: 'examined-human-weekly-bar-value', text: formatDuration(commitment.targetMinutes) });
  const targetBar = target.createDiv({ cls: 'examined-human-weekly-bar examined-human-weekly-bar--target' });
  targetBar.style.height = `calc((100% - 52px) * ${commitment.targetMinutes / maximum})`;
  target.createDiv({ cls: 'examined-human-weekly-bar-label', text: 'Planned' });
  const actual = stage.createDiv({ cls: 'examined-human-weekly-bar-column' });
  actual.createDiv({ cls: 'examined-human-weekly-bar-value', text: formatDuration(commitment.actualMinutes) });
  const actualBar = actual.createDiv({ cls: 'examined-human-weekly-bar examined-human-weekly-bar--actual' });
  actualBar.style.height = `calc((100% - 52px) * ${commitment.actualMinutes / maximum})`;
  actual.createDiv({ cls: 'examined-human-weekly-bar-label', text: 'Actual' });
  if (commitment.pendingMinutes) {
    item.createDiv({ cls: 'examined-human-pending-review', text: `${formatDuration(commitment.pendingMinutes)} from unimported Daily Forms` });
  }
  if (commitment.commitmentText) {
    item.createDiv({ cls: 'examined-human-weekly-goal-label', text: 'Goal' });
    item.createDiv({ cls: 'examined-human-weekly-goal', text: commitment.commitmentText });
  }
  const difference = commitment.targetMinutes - commitment.actualMinutes;
  item.createDiv({
    cls: `examined-human-weekly-variance ${difference >= 0 ? 'is-remaining' : 'is-exceeded'}`,
    text: difference >= 0
      ? `${formatDuration(difference)} remaining`
      : `${formatDuration(Math.abs(difference))} above commitment`,
  });
}


export function renderWeeklyAssessment(container: HTMLElement, result: WeeklyAssessmentQueryResult, finance: FinancialDashboardQueryResult | null): void {
  renderDirection(container, result);
  renderSummary(container, result.commitments);
  renderFinanceBriefing(container, finance);
  renderExpectedTime(container, result);
}
