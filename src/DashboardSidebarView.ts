import { moment, Notice, setIcon, WorkspaceLeaf } from 'obsidian';
import { DASHBOARDS, DASHBOARD_SIDEBAR_VIEW_TYPE, STOA_ICON, opensDashboardInNewTab } from './dashboard-navigation.ts';
import { DASHBOARD_COLORS, formatMinutesAsClock } from './events.ts';
import type { DashboardNavigationServices } from './plugin-services.ts';
import { ReadingView } from './refresh/reading-view.ts';
import { addIsoDays, isIsoDate } from './domain/date.ts';
import { weekStart } from './checks/rules.ts';
import { checkClock, loadChecks, renderCheckItem } from './checks/views.ts';
import type { CheckCard } from './checks/model.ts';

export class DashboardSidebarView extends ReadingView {
  private generation = 0;
  private dashboardButtons = new Map<string, HTMLButtonElement>();
  private checkPaths: string[] = [];
  private rangeMode = 'today';
  private startDate = '';
  private endDate = '';
  private agendaGeneration = 0;
  private checkTicker: number | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: DashboardNavigationServices) { super(leaf, plugin); }
  getViewType(): string { return DASHBOARD_SIDEBAR_VIEW_TYPE; }
  getDisplayText(): string { return 'Examined Human'; }
  getIcon(): string { return STOA_ICON; }
  protected sourceNotePath(): string[] { return this.checkPaths; }

  async onOpen(): Promise<void> {
    this.startReadingUpdates();
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.updateActiveDashboard()));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.updateActiveDashboard()));
    await this.refresh();
  }

  async onClose(): Promise<void> {
    this.generation++;
    this.agendaGeneration++;
    this.stopCheckTicker();
    this.stopReadingUpdates();
    this.dashboardButtons.clear();
    this.contentEl.empty();
  }

  protected async refreshContent(): Promise<void> {
    const generation = ++this.generation;
    this.contentEl.empty();
    this.contentEl.addClass('examined-human-dashboard-sidebar');
    this.dashboardButtons.clear();

    const header = this.contentEl.createDiv({ cls: 'eh-navigation-header' });
    setIcon(header.createSpan({ cls: 'eh-navigation-emblem', attr: { 'aria-hidden': 'true' } }), STOA_ICON);
    header.createEl('h2', { text: 'Examined Human' });
    const refresh = header.createEl('button', {
      cls: 'clickable-icon eh-navigation-refresh',
      attr: { 'aria-label': 'Refresh all EH dashboards', title: 'Refresh all EH dashboards' },
    });
    setIcon(refresh, 'refresh-cw');
    refresh.addEventListener('click', () => {
      refresh.disabled = true;
      void this.plugin.refreshViews().catch(error => new Notice(String(error))).finally(() => { refresh.disabled = false; });
    });

    const agenda = this.contentEl.createEl('section', { cls: 'eh-check-agenda', attr: { 'aria-label': 'Checks' } });
    const today = moment().format('YYYY-MM-DD');
    const agendaRefresh = this.mountChecks(agenda, today);

    const fold = this.contentEl.createEl('details', { cls: 'eh-dashboard-fold' });
    fold.open = this.app.loadLocalStorage?.('examined-human-dashboards-open') === true;
    fold.createEl('summary', { text: 'Dashboards' });
    fold.addEventListener('toggle', () => this.app.saveLocalStorage?.('examined-human-dashboards-open', fold.open));
    const nav = fold.createEl('nav', { cls: 'eh-navigation-list', attr: { 'aria-label': 'EH dashboards' } });
    for (const dashboard of DASHBOARDS) {
      const row = nav.createDiv({ cls: 'eh-navigation-row' });
      row.style.setProperty('--eh-dashboard-color', DASHBOARD_COLORS[dashboard.color]);
      const button = row.createEl('button', {
        cls: 'eh-navigation-dashboard',
        attr: { title: `${dashboard.label} · Ctrl/Cmd-click to open a new tab` },
      });
      setIcon(button.createSpan({ cls: 'eh-navigation-icon', attr: { 'aria-hidden': 'true' } }), dashboard.icon);
      button.createSpan({ text: dashboard.label, cls: 'eh-navigation-label' });
      button.addEventListener('click', event => this.openDashboard(dashboard.viewType, opensDashboardInNewTab(event)));
      button.addEventListener('auxclick', event => {
        if (event.button !== 1) return;
        event.preventDefault();
        this.openDashboard(dashboard.viewType, true);
      });
      this.dashboardButtons.set(dashboard.viewType, button);

      const newTab = row.createEl('button', {
        cls: 'eh-navigation-new-tab',
        attr: { 'aria-label': `Open ${dashboard.label} in a new tab`, title: `Open ${dashboard.label} in a new tab` },
      });
      setIcon(newTab, 'arrow-up-right');
      newTab.addEventListener('click', () => this.openDashboard(dashboard.viewType, true));
    }
    const summary = fold.createEl('section', {
      cls: 'eh-navigation-summary', attr: { 'aria-label': 'Recorded activity through today', 'aria-live': 'polite' },
    });
    summary.createDiv({ text: 'Loading recorded activity…', cls: 'eh-navigation-muted' });
    this.updateActiveDashboard();

    try {
      const result = await this.plugin.database.dashboardOverview(this.plugin.settings.databasePath, today);
      if (generation !== this.generation) return;
      const count = (value: number): string => new Intl.NumberFormat().format(value);
      summary.empty();
      const time = summary.createDiv({ cls: 'eh-navigation-time' });
      time.createEl('strong', { text: formatMinutesAsClock(result.totalMinutes) });
      time.createSpan({ text: ' time logged', cls: 'eh-navigation-muted' });
      summary.createDiv({
        cls: 'eh-navigation-counts',
        text: `${count(result.sessionCount)} session${result.sessionCount === 1 ? '' : 's'} across ${count(result.engagementCount)} engagement${result.engagementCount === 1 ? '' : 's'}`,
      });
      summary.createDiv({
        cls: 'eh-navigation-muted',
        text: `${count(result.recordedDays)} recorded day${result.recordedDays === 1 ? '' : 's'} · All time through today`,
      });
      summary.setAttribute('title', 'Imported sessions only; planned sessions are excluded. Time is shown as hours:minutes and sums recorded non-negative durations.');
    } catch (error) {
      if (generation !== this.generation) return;
      summary.empty();
      summary.createDiv({ cls: 'eh-navigation-muted', text: 'Activity summary unavailable. Check the database in EH Settings.' });
      summary.setAttribute('title', error instanceof Error ? error.message : String(error));
    }
    await agendaRefresh;
  }

  private mountChecks(container: HTMLElement, today: string): Promise<void> {
    const header = container.createDiv({ cls: 'eh-check-heading' });
    header.createEl('h3', { text: 'Checks' });
    const range = header.createEl('select', { attr: { 'aria-label': 'Check date range' } });
    for (const [value, label] of [['today', 'Today'], ['week', 'This week'], ['custom', 'Custom dates']]) {
      range.createEl('option', { value, text: label });
    }
    range.value = this.rangeMode;
    const dates = container.createEl('form', { cls: 'eh-check-dates' });
    const from = dates.createEl('input', { type: 'date', value: this.startDate || today, attr: { 'aria-label': 'First check date', required: 'true' } });
    const to = dates.createEl('input', { type: 'date', value: this.endDate || today, attr: { 'aria-label': 'Last check date', required: 'true' } });
    dates.createEl('button', { text: 'Apply', type: 'submit' });
    const body = container.createDiv();
    const render = () => {
      dates.hidden = this.rangeMode !== 'custom';
      const clock = checkClock();
      const start = this.rangeMode === 'custom' ? this.startDate || clock.date : this.rangeMode === 'week' ? weekStart(clock.date) : clock.date;
      const end = this.rangeMode === 'custom' ? this.endDate || clock.date : this.rangeMode === 'week' ? addIsoDays(start, 6) : clock.date;
      return this.renderChecks(body, clock, start, end);
    };
    range.addEventListener('change', () => { this.rangeMode = range.value; void render(); });
    dates.addEventListener('submit', event => {
      event.preventDefault();
      if (!isIsoDate(from.value) || !isIsoDate(to.value) || from.value > to.value) {
        new Notice('Choose a start date on or before the end date.');
        return;
      }
      this.startDate = from.value;
      this.endDate = to.value;
      void render();
    });
    return render();
  }

  private async renderChecks(body: HTMLElement, clock: ReturnType<typeof checkClock>, start: string, end: string): Promise<void> {
    const generation = ++this.agendaGeneration;
    this.stopCheckTicker();
    body.empty();
    body.createDiv({ cls: 'eh-navigation-muted', text: 'Loading checks…' });
    try {
      const report = await loadChecks(this.app, this.plugin, clock, start, end);
      if (generation !== this.agendaGeneration) return;
      this.checkPaths = [...report.cards.map(check => check.path), ...this.plugin.knownForms()
        .filter(form => form.kind === 'daily' && form.date && form.date >= addIsoDays(start, -366) && form.date <= clock.date)
        .map(form => form.filePath)];
      const draw = (cards: CheckCard[], current: ReturnType<typeof checkClock>) => {
        body.empty();
        const daily = cards.filter(check => check.cadence === 'daily').flatMap(check => check.periods.map(result => ({ check, result })));
        daily.sort((a, b) => a.result.start.localeCompare(b.result.start));
        for (const { check, result } of daily) renderCheckItem(body, check, result, current, this.plugin);
        const longer = cards.filter(check => check.cadence !== 'daily' && check.periods.length);
        if (longer.length) body.createEl('h4', { text: 'Non-Daily Checks' });
        for (const check of longer) for (const result of check.periods) renderCheckItem(body, check, result, current, this.plugin);
        if (!daily.length && !longer.length) body.createDiv({ cls: 'eh-navigation-muted', text: report.available
          ? 'No checks in this range.' : 'Enable commitments with Update to schema v1 in Settings.' });
      };
      draw(report.cards, clock);
      const atMinute = report.atMinute;
      if (atMinute && report.cards.some(check => check.periods.some(period => period.start <= clock.date && clock.date <= period.end))) {
        let minute = clock.minute;
        let previous = JSON.stringify(report.cards.map(check => check.periods));
        this.checkTicker = window.setInterval(() => {
          const current = checkClock();
          if (current.date !== clock.date) { this.stopCheckTicker(); return; }
          if (current.minute === minute || body.contains(body.ownerDocument.activeElement)) return;
          minute = current.minute;
          const cards = atMinute(minute);
          const signature = JSON.stringify(cards.map(check => check.periods));
          if (signature === previous) return;
          previous = signature;
          draw(cards, current);
        }, 30_000);
      }
    } catch (error) {
      if (generation !== this.agendaGeneration) return;
      body.empty();
      body.createDiv({ cls: 'eh-navigation-muted', text: `Checks unavailable. ${String(error)}` });
    }
  }

  private stopCheckTicker(): void {
    if (this.checkTicker != null) window.clearInterval(this.checkTicker);
    this.checkTicker = null;
  }

  private updateActiveDashboard(): void {
    const type = this.app.workspace.getMostRecentLeaf()?.getViewState().type;
    for (const [viewType, button] of this.dashboardButtons) {
      if (viewType === type) {
        button.addClass('is-active');
        button.setAttribute('aria-current', 'page');
      } else {
        button.removeClass('is-active');
        button.removeAttribute('aria-current');
      }
    }
  }

  private openDashboard(type: typeof DASHBOARDS[number]['viewType'], newTab: boolean): void {
    void this.plugin.openDashboard(type, newTab).catch(error => new Notice(`Could not open dashboard: ${String(error)}`));
  }
}
