import { moment, WorkspaceLeaf } from 'obsidian';
import { addIsoDays, isIsoDate } from './domain/date.ts';
import { formatDashboardDate, humanizeDashboardCode } from './DashboardViewBase.ts';
import { renderDismissibleWarning } from './dismissible-warning.ts';
import { engagementMatchesSearch } from './engagement-search.ts';
import {
  renderActivityHeatmap, renderAppointments, renderMilestoneTimeline, renderSessions, renderTransactions,
} from './engagement-panels.ts';
import type { DashboardServices } from './plugin-services.ts';
import type { EngagementDashboardQueryResult, EngagementDashboardSummaryRecord } from './read-models/engagement.ts';
import { ReadingView } from './refresh/reading-view.ts';
import { DASHBOARD_WARNING_KEYS } from './warning-preferences.ts';

export const EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE = 'examined-human-engagement-dashboard';

export class EngagementDashboardView extends ReadingView {
  private engagements: EngagementDashboardSummaryRecord[] = [];
  private selectedId: number | null = null;
  private range: 'days' | 'all' | 'custom' = 'days';
  private days: number;
  private customStart = '';
  private customEnd = '';
  private generation = 0;
  private panel: HTMLElement | null = null;
  private search: HTMLInputElement | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: DashboardServices) {
    super(leaf, plugin);
    this.days = plugin.settings?.defaultDashboardDays ?? 30;
  }

  getViewType(): string { return EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE; }
  getDisplayText(): string { return 'Examined Human — Engagements'; }
  getIcon(): string { return 'target'; }
  protected scrollContext(): string { return `${this.selectedId}:${this.range}:${this.days}:${this.customStart}:${this.customEnd}`; }

  async onOpen(): Promise<void> {
    this.startReadingUpdates();
    await this.refresh();
  }

  async onClose(): Promise<void> {
    this.generation++;
    this.stopReadingUpdates();
    this.contentEl.empty();
    this.panel = null;
  }

  protected async refreshContent(): Promise<void> {
    if (!this.panel) this.mount();
    const panel = this.panel!;
    const generation = ++this.generation;
    const today = moment().format('YYYY-MM-DD');
    const start = this.range === 'all' ? null : this.range === 'custom' ? this.customStart : addIsoDays(today, 1 - this.days);
    const end = this.range === 'custom' ? this.customEnd : today;
    panel.setAttribute('aria-busy', 'true');
    if (!panel.children.length) panel.createDiv({ cls: 'examined-human-loading', text: 'Loading engagement…' });
    let report: EngagementDashboardQueryResult;
    try {
      report = await this.plugin.database.engagementDashboard(this.plugin.settings.databasePath, this.selectedId, start, end, {
        allTime: this.range === 'all',
        referenceUnit: this.plugin.settings.valuationReferenceUnit,
      });
    } catch (error) {
      if (generation !== this.generation) return;
      panel.empty();
      panel.setAttribute('aria-busy', 'false');
      panel.createDiv({ cls: 'examined-human-error', text: error instanceof Error ? error.message : String(error) });
      return;
    }
    if (generation !== this.generation) return;
    this.engagements = report.engagements;
    this.selectedId = report.selectedEngagement?.id ?? null;
    const engagement = report.selectedEngagement;
    this.search?.setAttribute('placeholder', engagement ? `Search engagements · ${engagement.name}` : 'Search engagements or aliases');
    const replacement = panel.createDiv({ cls: 'examined-human-engagement-report' });
    if (engagement) this.renderReport(replacement, report, engagement, today);
    else replacement.createDiv({ cls: 'examined-human-engagement-empty-inline', text: 'No engagements found.' });
    for (const child of Array.from(panel.children)) if (child !== replacement) child.remove();
    panel.setAttribute('aria-busy', 'false');
  }

  private mount(): void {
    this.contentEl.addClass('examined-human-engagement-view');
    const header = this.contentEl.createDiv({ cls: 'examined-human-toolbar eh-engagement-toolbar' });
    header.createEl('h2', { text: 'Engagements' });
    this.mountSearch(header);
    this.mountRange(header);
    header.createEl('button', { text: 'Refresh' }).addEventListener('click', () => { void this.plugin.refreshViews(); });
    this.panel = this.contentEl.createEl('main', { cls: 'eh-engagement-content' });
  }

  private mountSearch(header: HTMLElement): void {
    const chooser = header.createDiv({ cls: 'eh-engagement-chooser' });
    const input = chooser.createEl('input', {
      type: 'search', attr: { 'aria-label': 'Search engagements and aliases', placeholder: 'Search engagements or aliases', 'aria-expanded': 'false' },
    });
    this.search = input;
    const list = chooser.createDiv({ cls: 'eh-engagement-options' });
    list.hidden = true;
    const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); };
    const select = (id: number) => {
      this.selectedId = id;
      input.value = '';
      input.focus();
      close();
      void this.refreshContent();
    };
    const open = () => {
      list.empty();
      const matches = this.engagements.filter(engagement => engagementMatchesSearch(engagement.name, engagement.aliases, input.value)).slice(0, 30);
      for (const match of matches) {
        const option = list.createEl('button', { text: match.name, attr: { type: 'button' } });
        option.addEventListener('click', () => select(match.id));
      }
      if (!matches.length) list.createDiv({ text: 'No matching engagements.' });
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    };
    input.addEventListener('focus', open);
    input.addEventListener('click', open);
    input.addEventListener('input', open);
    chooser.addEventListener('focusout', event => {
      if (!(event.relatedTarget instanceof Node) || !chooser.contains(event.relatedTarget)) close();
    });
    chooser.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        input.focus();
        close();
      }
      if (event.target === input && (event.key === 'ArrowDown' || event.key === 'Enter')) {
        event.preventDefault();
        open();
        const first = list.querySelector('button');
        if (event.key === 'Enter') first?.click();
        else first?.focus();
      }
    });
  }

  private mountRange(header: HTMLElement): void {
    const form = header.createEl('form', { cls: 'eh-engagement-range' });
    const mode = form.createEl('select', { attr: { 'aria-label': 'Date range' } });
    for (const [value, label] of [['days', 'Past days'], ['all', 'All time'], ['custom', 'Custom dates']]) {
      mode.createEl('option', { value, text: label });
    }
    const today = moment().format('YYYY-MM-DD');
    const days = form.createEl('input', { type: 'number', value: String(this.days), attr: { min: '1', max: '36500', 'aria-label': 'Number of past days' } });
    const from = form.createEl('input', { type: 'date', value: addIsoDays(today, 1 - this.days), attr: { 'aria-label': 'Start date' } });
    const to = form.createEl('input', { type: 'date', value: today, attr: { 'aria-label': 'End date' } });
    const error = form.createSpan({ cls: 'eh-commitment-form-error', attr: { role: 'alert' } });
    const apply = form.createEl('button', { text: 'Apply range', type: 'submit' });
    const update = () => {
      days.hidden = mode.value !== 'days';
      from.hidden = to.hidden = mode.value !== 'custom';
      days.disabled = days.hidden;
      from.disabled = to.disabled = from.hidden;
      apply.hidden = mode.value === 'all';
      error.empty();
    };
    mode.addEventListener('change', () => {
      update();
      if (mode.value === 'all') { this.range = 'all'; void this.refreshContent(); }
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const count = Number(days.value);
      if (mode.value === 'days' && (!Number.isInteger(count) || count < 1 || count > 36500)) {
        error.setText('Enter 1 to 36,500 days.');
        return;
      }
      if (mode.value === 'custom' && (!isIsoDate(from.value) || !isIsoDate(to.value) || from.value > to.value)) {
        error.setText('Enter a valid start and end date in order.');
        return;
      }
      this.range = mode.value === 'custom' ? 'custom' : mode.value === 'all' ? 'all' : 'days';
      if (this.range === 'days') this.days = count;
      this.customStart = from.value;
      this.customEnd = to.value;
      error.empty();
      void this.refreshContent();
    });
    update();
  }

  private renderReport(parent: HTMLElement, report: EngagementDashboardQueryResult, engagement: EngagementDashboardSummaryRecord, today: string): void {
    const intro = parent.createEl('section', { cls: 'examined-human-engagement-intro examined-human-engagement-panel' });
    const title = intro.createDiv({ cls: 'examined-human-engagement-section-heading' });
    title.createEl('h3', { text: engagement.name });
    const badges = title.createDiv({ cls: 'examined-human-engagement-badges' });
    badges.createSpan({ cls: `examined-human-engagement-badge is-${engagement.status}`, text: humanizeDashboardCode(engagement.status) });
    badges.createSpan({ cls: 'examined-human-engagement-badge', text: humanizeDashboardCode(engagement.type) });
    intro.createDiv({
      cls: 'examined-human-engagement-period',
      text: report.startDate ? `${formatDashboardDate(report.startDate)} – ${formatDashboardDate(report.endDate)}` : 'All time',
    });
    const dates = intro.createDiv({ cls: 'examined-human-engagement-dates' });
    for (const [label, date] of [['Started', engagement.startDate], ['Target', engagement.targetDate], ['Completed', engagement.completionDate]] as const) {
      const item = dates.createDiv({ cls: 'examined-human-engagement-date' });
      item.createSpan({ text: label });
      item.createEl('strong', { text: formatDashboardDate(date) });
    }
    if (engagement.notes) intro.createDiv({ cls: 'examined-human-engagement-notes', text: engagement.notes });
    renderActivityHeatmap(parent, report, engagement, this.plugin.settings.sessionColors,this.plugin.settings.firstDayOfWeek);
    renderMilestoneTimeline(this.app, parent, report);
    if (report.unassignedTransactionCount) {
      renderDismissibleWarning(parent, this.plugin, DASHBOARD_WARNING_KEYS.engagementUnresolvedTransactions,
        `${report.unassignedTransactionCount} transaction rows in this period lack an engagement reference.`,
        'examined-human-engagement-coverage-warning');
    }
    renderTransactions(parent, report);
    renderSessions(parent, report.sessions);
    renderAppointments(parent, report, today);
  }
}
