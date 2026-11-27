import { Modal, Notice, TFile, moment, setTooltip, type App } from 'obsidian';
import { addIsoDays } from '../domain/date.ts';
import { colorForSession, formatMinutesAsClock } from '../events.ts';
import { readPendingDailySources } from '../pending-daily-sources.ts';
import type { DashboardNavigationServices, NoteStagingServices } from '../plugin-services.ts';
import { confirmWeeklyAction } from '../WeeklyActionConfirmationModal.ts';
import type { CheckCard, CheckEvaluation, ChecksReport } from './model.ts';
import { checkClosed, type CheckClock } from './rules.ts';

type CheckServices = Pick<DashboardNavigationServices, 'database' | 'settings' | 'logger' | 'refreshViews' | 'knownForms'>;

export function checkClock(): CheckClock {
  const now = moment();
  const local = new Date();
  return { date: now.format('YYYY-MM-DD'), minute: local.getHours() * 60 + local.getMinutes() };
}

export async function loadChecks(app: App, services: CheckServices, clock: CheckClock, from: string | null, to: string): Promise<ChecksReport> {
  // A yearly check can start well before the date selected in the sidebar.
  const draftFloor = addIsoDays(from ?? clock.date, -366);
  const pending = await readPendingDailySources(app, services.knownForms(), draftFloor, clock.date);
  return services.database.checks(services.settings.databasePath, clock, from, to, pending);
}

export function checkColor(check: CheckCard, services: CheckServices): string {
  return colorForSession({ engagementType: check.type, sessionType: '' }, services.settings.sessionColors);
}

export function formatObserved(check: CheckCard, amount: number): string {
  if (check.rule.kind === 'minutes') return formatMinutesAsClock(amount);
  if (check.rule.kind === 'spend') return `${new Intl.NumberFormat().format(amount)} ${check.rule.currency}`;
  return String(amount);
}

function ruleSummary(check: CheckCard): string {
  const rule = check.rule;
  if (rule.kind === 'manual') return 'Manual checkoff';
  const comparison = rule.kind === 'spend' ? rule.strict ? 'Under' : 'At most'
    : 'strict' in rule && rule.strict ? 'More than' : 'At least';
  const name = rule.kind === 'medication' ? ` logged intakes of ${rule.name}`
    : rule.kind === 'sessions' ? ' sessions' : '';
  const windows = rule.kind === 'medication' && rule.windows?.length ? rule.windows
    : 'window' in rule && rule.window ? [rule.window] : [];
  const times = windows.map(window => `${formatMinutesAsClock(window.start)}–${formatMinutesAsClock(window.end)}`);
  return `${comparison} ${formatObserved(check, rule.target)}${name}${times.length ? ` · ${times.length > 1 ? 'each window ' : ''}${times.join(', ')}` : ''}`;
}

export function resultLabel(result: CheckEvaluation): string {
  const label = { passed: 'Passed', failed: 'Failed', open: 'In progress', upcoming: 'Upcoming', unverified: 'Awaiting records' }[result.state];
  return `${label}${result.draft ? ' · Daily Form draft' : result.recorded ? ' · Recorded' : ''}`;
}

export function renderCheckItem(parent: HTMLElement, check: CheckCard, result: CheckEvaluation, clock: CheckClock, services: CheckServices): void {
  const item = parent.createEl('article', { cls: 'eh-check-item', attr: { title: ruleSummary(check) } });
  item.style.setProperty('--eh-check-color', checkColor(check, services));
  const heading = item.createDiv({ cls: 'eh-check-heading' });
  heading.createEl('strong', { text: check.name });
  const marker = heading.createSpan({
    cls: 'eh-check-marker', attr: { 'data-state': result.state, 'aria-label': resultLabel(result) },
    text: result.state === 'passed' ? '✓' : result.state === 'failed' ? '×' : '○',
  });
  if (check.rule.kind === 'manual' && result.state !== 'upcoming') {
    marker.remove();
    const box = heading.createEl('input', { type: 'checkbox', attr: { 'aria-label': `Mark ${check.name} passed for ${result.start}` } });
    box.checked = result.state === 'passed';
    box.addEventListener('change', () => {
      box.disabled = true;
      void services.logger.saveManualCheck(services.settings.databasePath, check.id, result.start, box.checked, checkClock())
        .then(() => services.refreshViews())
        .catch(error => { box.checked = result.state === 'passed'; new Notice(String(error)); })
        .finally(() => { box.disabled = false; });
    });
  }
  const days = Math.round((Date.parse(result.end) - Date.parse(clock.date)) / 86_400_000);
  const windowEnd = 'window' in check.rule ? check.rule.window?.end : undefined;
  const deadline = checkClosed(check.rule, result, clock) ? `Closed ${result.end}`
    : days > 0 ? `Due in ${days} ${days === 1 ? 'day' : 'days'} · ${result.end}` : 'Due today';
  const when = check.cadence === 'daily' ? [result.start, windowEnd == null ? '' : `Closes ${formatMinutesAsClock(windowEnd)}`].filter(Boolean).join(' · ') : deadline;
  item.createDiv({ cls: 'eh-commitment-muted', text: `${check.commitment} · ${when}` });
  item.createDiv({ cls: 'eh-commitment-muted', text: resultLabel(result) });
  if ('target' in check.rule) {
    const measured = `${formatObserved(check, result.observed)} / ${formatObserved(check, check.rule.target)}`;
    item.createDiv({ cls: 'eh-commitment-muted', text: measured });
    if (check.rule.kind === 'minutes' || check.rule.kind === 'sessions') {
      const track = item.createDiv({ cls: 'eh-check-progress', attr: { role: 'meter', 'aria-label': measured,
        'aria-valuemin': '0', 'aria-valuemax': String(check.rule.target), 'aria-valuenow': String(Math.min(result.observed, check.rule.target)) } });
      track.createDiv().style.width = `${Math.min(1, result.observed / check.rule.target) * 100}%`;
    }
  }
}

export class CheckSourceModal extends Modal {
  constructor(app: App, private services: NoteStagingServices, private onSaved: () => Promise<void>, private check?: CheckCard) { super(app); }

  onOpen(): void {
    this.setTitle(this.check ? 'Update commitment' : 'Link a commitment note');
    const form = this.contentEl.createEl('form', { cls: 'eh-commitment-form' });
    const field = (label: string, value: string) => {
      const wrapper = form.createEl('label');
      wrapper.createSpan({ text: label });
      return wrapper.createEl('input', { type: 'text', value, attr: { required: 'true' } });
    };
    const name = field('Commitment name', this.check?.commitment ?? '');
    const path = field('Source Markdown path in this vault', this.check?.path ?? '');
    path.readOnly = !!this.check;
    const engagementLabel = form.createEl('label');
    engagementLabel.createSpan({ text: 'Engagement names or aliases, one per line' });
    const engagements = engagementLabel.createEl('textarea', { attr: { rows: '4', required: 'true' } });
    engagements.value = this.check?.engagementNames.join('\n') ?? '';
    form.createEl('p', { cls: 'eh-commitment-muted', text: 'Put check rules under #### EH Checks in the source note. The first linked engagement supplies the color.' });
    const error = form.createDiv({ cls: 'eh-commitment-form-error', attr: { role: 'alert' } });
    const submit = form.createEl('button', { text: 'Review check rules', type: 'submit', cls: 'mod-cta' });
    form.addEventListener('submit', event => {
      event.preventDefault();
      submit.disabled = true;
      error.empty();
      void this.save(name.value, path.value, engagements.value).catch(problem => {
        error.setText(problem instanceof Error ? problem.message : String(problem));
      }).finally(() => { submit.disabled = false; });
    });
  }

  private async save(name: string, path: string, engagements: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path.trim());
    if (!(file instanceof TFile) || file.extension !== 'md') throw new Error('Choose an existing Markdown note by its vault-relative path.');
    const input = { name, path: file.path, text: await this.app.vault.read(file),
      engagements: engagements.split(/\r?\n/).map(value => value.trim()).filter(Boolean) };
    const databasePath = this.services.settings.databasePath;
    const preview = await this.services.logger.checkRulePreview(databasePath, input);
    const confirmed = await confirmWeeklyAction(this.app, {
      title: `Save ${name.trim()}`, confirmLabel: 'Save checks',
      explanation: 'Save this note’s recurring rules and engagement links in the database.',
      dryRunOutput: preview.checks.map(check => `${check.name} · ${check.cadence} · ${check.start}${check.end ? ` – ${check.end}` : ''}`).join('\n'),
      warning: 'Changing a check’s rule or its engagement links starts a separate result history.',
    });
    if (!confirmed) return;
    await this.services.logger.saveCheckRules(databasePath, input, preview.checksum);
    this.close();
    await this.onSaved();
  }

  onClose(): void { this.contentEl.empty(); }
}

export function renderCheckHistory(parent: HTMLElement, check: CheckCard, clock: CheckClock, services: CheckServices): void {
  const section = parent.createEl('article', { cls: 'examined-human-engagement-panel eh-check-history' });
  section.style.setProperty('--eh-check-color', checkColor(check, services));
  section.createEl('h4', { text: check.name });
  section.createDiv({ cls: 'eh-commitment-muted', text: `${check.cadence} · ${check.start}${check.end ? ` – ${check.end}` : ''}` });
  section.createDiv({ text: ruleSummary(check) });
  const finished = check.periods.filter(period => period.state !== 'upcoming'
    && (period.state === 'passed' || checkClosed(check.rule, period, clock)));
  let current = 0;
  let best = 0;
  for (const result of finished) {
    current = result.state === 'passed' && !result.draft ? current + 1 : 0;
    best = Math.max(best, current);
  }
  if (check.end) {
    const last = check.periods.find(period => period.end === check.end);
    const closed = !!last && checkClosed(check.rule, last, clock);
    const successful = finished.length > 0 && finished.every(period => period.state === 'passed');
    const awaiting = finished.some(period => period.state === 'unverified');
    const failed = finished.some(period => period.state === 'failed');
    section.createEl('strong', { text: !closed ? 'Run in progress' : successful ? 'Successful run' : awaiting && !failed ? 'Run awaiting records' : 'Failed run' });
    if (finished.some(period => period.draft)) section.createSpan({ cls: 'eh-commitment-muted', text: ' · Includes Daily Form drafts' });
    if (check.rule.kind !== 'manual') section.createDiv({ text: `Total ${formatObserved(check, check.periods.reduce((total, period) => total + period.observed, 0))}` });
  } else {
    const unit = { daily: 'day', weekly: 'week', monthly: 'month', seasonal: 'season', yearly: 'year' }[check.cadence];
    const streak = (count: number) => `${count} ${unit}${count === 1 ? '' : 's'}`;
    section.createDiv({ text: `Current streak ${streak(current)} · Longest streak ${streak(best)}` });
  }
  const chart = section.createDiv({ cls: 'eh-engagement-heatmap-scroll' });
  const grid = chart.createDiv({ cls: `eh-engagement-heatmap eh-check-heatmap${check.cadence === 'daily' ? '' : ' is-weekly'}` });
  const visible = check.periods.slice(check.cadence === 'daily' ? -182 : -52);
  if (check.cadence === 'daily' && visible.length) {
    const offset = (new Date(`${visible[0].start}T00:00:00Z`).getUTCDay() + 1) % 7;
    for (let i = 0; i < offset; i++) grid.createSpan();
  }
  const detail = section.createDiv({ cls: 'eh-commitment-muted', attr: { 'aria-live': 'polite' } });
  for (const result of visible) {
    const dates = result.start === result.end ? result.start : `${result.start} – ${result.end}`;
    const label = `${dates} · ${resultLabel(result)}${check.rule.kind === 'manual' ? '' : ` · ${formatObserved(check, result.observed)}`}`;
    const cell = grid.createEl('button', { cls: 'eh-engagement-heatmap-cell', attr: {
      'aria-label': label, 'data-state': result.state, 'data-draft': String(result.draft),
    } });
    setTooltip(cell, label);
    cell.addEventListener('click', () => detail.setText(label));
  }
}
