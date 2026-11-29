import { ReadingView } from './refresh/reading-view.ts';
import { moment, Notice, Platform, WorkspaceLeaf } from 'obsidian';
import { renderDismissibleWarning } from './dismissible-warning.ts';
import type { TimelineServices } from './plugin-services.ts';
import type { CalendarDayState, CalendarEvent } from './events.ts';
import type { SessionQueryResult } from './read-models/calendar.ts';
import { readPendingDailySources } from './pending-daily-sources.ts';
import { GUTTER_WIDTH, renderCalendarGrid } from './calendar-grid.ts';
import { DASHBOARD_WARNING_KEYS } from './warning-preferences.ts';
import { addIsoDays } from './domain/date.ts';
import { formatMinutesAsClock } from './events.ts';

export const EXAMINED_HUMAN_CALENDAR_VIEW_TYPE = 'examined-human';

const INITIAL_DAYS_EACH_SIDE = 45;
const WINDOW_SHIFT_DAYS = 28;
const BASE_PX_PER_MINUTE = 1.15;
const ZOOM_LEVELS = [0.7, 0.85, 1, 1.25, 1.5, 2];

interface ViewportState {
  centerDate: string;
  scrollMinute: number;
  dayFraction?: number;
}

interface RenderOptions {
  viewport?: ViewportState;
}

export class TimelineView extends ReadingView {
  private rangeStart = moment().startOf('day').subtract(INITIAL_DAYS_EACH_SIDE, 'days');
  private rangeEnd = moment().startOf('day').add(INITIAL_DAYS_EACH_SIDE, 'days');
  private zoomIndex = 2;
  private scrollEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private warningEl: HTMLElement | null = null;
  private renderGeneration = 0;
  private shifting = false;
  private scrollTimer: number | null = null;
  private resizeTimer: number | null = null;
  private warningNoticeShown = false;
  private showProjections = true;

  constructor(leaf: WorkspaceLeaf, private plugin: TimelineServices) {
    super(leaf, plugin);
  }

  getViewType(): string {
    return EXAMINED_HUMAN_CALENDAR_VIEW_TYPE;
  }

  getDisplayText(): string {
    return 'Examined Human — Calendar';
  }

  getIcon(): string {
    return 'calendar-clock';
  }

  protected sourceNotePath(): string[] {
    const start = this.rangeStart.format('YYYY-MM-DD');
    const end = this.rangeEnd.format('YYYY-MM-DD');
    return this.plugin.knownForms().filter(form => form.kind === 'daily' && form.date
      && form.date >= addIsoDays(start,-366) && form.date <= addIsoDays(end,366)).map(form => form.filePath);
  }

  protected scrollContext(): string { return `${this.getViewType()}:${this.rangeStart.format('YYYY-MM-DD')}`; }

  async onOpen(): Promise<void> {
    this.showProjections = this.app.loadLocalStorage?.('eh-calendar-projections') !== false;
    this.startReadingUpdates();
    this.contentEl.addClass('examined-human-view');
    await this.plugin.syncTodayPlanningFromDailyForm();
    await this.renderCalendar({
      viewport: {
        centerDate: moment().format('YYYY-MM-DD'),
        scrollMinute: this.plugin.settings.initialScrollHour * 60,
      },
    });

    const viewWindow = this.contentEl.ownerDocument.defaultView;
    if (viewWindow) {
      this.registerDomEvent(viewWindow, 'resize', () => {
        if (!Platform.isMobile) return;
        if (this.resizeTimer != null) window.clearTimeout(this.resizeTimer);
        this.resizeTimer = window.setTimeout(() => { void this.refresh(); }, 150);
      });
    }
  }

  async onClose(): Promise<void> {
    this.stopReadingUpdates();
    if (this.scrollTimer != null) window.clearTimeout(this.scrollTimer);
    if (this.resizeTimer != null) window.clearTimeout(this.resizeTimer);
    this.contentEl.empty();
  }

  protected async refreshContent(): Promise<void> {
    await this.plugin.syncTodayPlanningFromDailyForm();
    await this.renderCalendar({ viewport: this.captureViewport() });
  }

  private get pxPerMinute(): number {
    return BASE_PX_PER_MINUTE * ZOOM_LEVELS[this.zoomIndex];
  }

  private get dayWidth(): number {
    if (Platform.isMobile) {
      return this.plugin.settings.mobileDayColumnWidth;
    }
    return this.plugin.settings.dayColumnWidth;
  }

  private async renderCalendar(options: RenderOptions = {}): Promise<void> {
    const generation = ++this.renderGeneration;
    const viewport = options.viewport ?? this.captureViewport();
    this.contentEl.empty();
    this.contentEl.addClass('examined-human-view');
    this.renderHeader();

    const loading = this.contentEl.createDiv({ cls: 'examined-human-loading', text: 'Loading Examined Human sessions…' });
    let result: SessionQueryResult;
    try {
      const start = this.rangeStart.format('YYYY-MM-DD');
      const end = this.rangeEnd.format('YYYY-MM-DD');
      const today = moment().format('YYYY-MM-DD');
      const pending = await readPendingDailySources(this.app, this.plugin.knownForms(),
        this.showProjections?addIsoDays(start < today ? start : today,-366):start,
        this.showProjections?addIsoDays(end,366):end);
      const now=moment();
      const earliest=(this.plugin.settings.projectionStartHour??7)*60,latest=(this.plugin.settings.projectionEndHour??22)*60;
      result = await this.plugin.database.sessionsBetween(
        this.plugin.settings.databasePath,
        start, end, today, true, pending,
        this.showProjections ? {now:now.hours()*60+now.minutes(),earliest,latest:latest>earliest?latest:1440} : undefined,
      );
    } catch (error) {
      if (generation !== this.renderGeneration) return;
      loading.remove();
      this.renderError(error);
      return;
    }
    if (generation !== this.renderGeneration) return;
    loading.remove();

    const eventsByDate = new Map<string, CalendarEvent[]>();
    for (const event of [...result.events,...(result.projection?.events??[])]) {
      const dayEvents = eventsByDate.get(event.date) ?? [];
      dayEvents.push(event);
      eventsByDate.set(event.date, dayEvents);
    }

    this.renderWarnings(result.issues.map((issue) => issue.message));
    if(result.projection?.overflowMinutes || result.projection?.warnings.length) {
      const warning=this.contentEl.createDiv({cls:'eh-projection-overload',text:
        `${formatMinutesAsClock(result.projection.overflowMinutes)} overlapping projected workload`});
      for(const issue of result.projection.warnings)warning.createDiv({text:issue});
    }
    this.renderGrid(eventsByDate, result.dayStates,result.projection?.reminders);
    if (this.statusEl) {
      const dayCount = this.rangeEnd.diff(this.rangeStart, 'days') + 1;
      const overdueCount = Object.values(result.dayStates).filter((state) => state.overdue).length;
      const overdueLabel = overdueCount > 0 ? ` · ${overdueCount} awaiting finalization` : '';
      const appointments = result.events.filter(event => event.planningSource === 'appointment').length;
      const appointmentLabel = appointments ? ` · ${appointments} appointment${appointments === 1 ? '' : 's'}` : '';
      this.statusEl.setText(`${result.events.length - appointments} sessions${appointmentLabel} · ${dayCount} days loaded${overdueLabel}`);
    }

    window.requestAnimationFrame(() => {
      if (generation !== this.renderGeneration || !this.scrollEl) return;
      const centerDate = viewport?.centerDate ?? moment().format('YYYY-MM-DD');
      const centerIndex = moment(centerDate, 'YYYY-MM-DD', true).diff(this.rangeStart, 'days');
      const desiredLeft = GUTTER_WIDTH + (centerIndex + (viewport?.dayFraction ?? 0.5)) * this.dayWidth - this.scrollEl.clientWidth / 2;
      this.scrollEl.scrollLeft = Math.max(0, desiredLeft);
      this.scrollEl.scrollTop = Math.max(0, (viewport?.scrollMinute ?? this.plugin.settings.initialScrollHour * 60) * this.pxPerMinute);
      this.shifting = false;
    });
  }

  private renderHeader(): void {
    const header = this.contentEl.createDiv({ cls: 'examined-human-toolbar' });
    const identity = header.createDiv({ cls: 'examined-human-toolbar-identity' });
    identity.createEl('h2', { text: 'Examined Human — Calendar' });
    this.statusEl = identity.createDiv({ cls: 'examined-human-status', text: 'Loading…' });

    this.warningEl = header.createDiv({ cls: 'examined-human-toolbar-warning-host examined-human-hidden' });

    const actions = header.createDiv({ cls: 'examined-human-toolbar-actions' });
    actions.createEl('button', { text: 'Today', cls: 'examined-human-toolbar-button' })
      .addEventListener('click', () => { void this.goToToday(); });
    actions.createEl('button', { text: 'Refresh', cls: 'examined-human-toolbar-button', attr: { 'aria-label': 'Refresh database' } })
      .addEventListener('click', () => { void this.plugin.refreshViews(); });
    const projection = actions.createEl('button', {text:this.showProjections?'Hide projections':'Show projections',attr:{'aria-pressed':String(this.showProjections)}});
    projection.addEventListener('click',()=>{
      this.showProjections=!this.showProjections;
      this.app.saveLocalStorage?.('eh-calendar-projections',this.showProjections);
      void this.renderCalendar({viewport:this.captureViewport()});
    });
    actions.createEl('button', { text: '−', cls: 'examined-human-toolbar-button examined-human-zoom-button', attr: { 'aria-label': 'Zoom out' } })
      .addEventListener('click', () => { void this.changeZoom(-1); });
    actions.createEl('button', { text: '+', cls: 'examined-human-toolbar-button examined-human-zoom-button', attr: { 'aria-label': 'Zoom in' } })
      .addEventListener('click', () => { void this.changeZoom(1); });
  }

  private renderWarnings(messages: string[]): void {
    if (!this.warningEl || messages.length === 0) return;
    const chorMessages = messages.filter((message) => message.includes('"chor"'));
    const label = chorMessages.length > 0 && chorMessages.length === messages.length
      ? `${chorMessages.length} “chor” session${chorMessages.length === 1 ? '' : 's'} — fix the type in EH.db`
      : `${messages.length} calendar warning${messages.length === 1 ? '' : 's'}`;
    const warning = renderDismissibleWarning(
      this.warningEl,
      this.plugin,
      DASHBOARD_WARNING_KEYS.calendarDataQuality,
      label,
      'examined-human-toolbar-warning',
    );
    if (!warning) return;
    this.warningEl.removeClass('examined-human-hidden');
    warning.setAttribute('title', messages.join('\n'));

    if (chorMessages.length > 0 && !this.warningNoticeShown) {
      this.warningNoticeShown = true;
      new Notice(`Examined Human found ${chorMessages.length} session${chorMessages.length === 1 ? '' : 's'} with type "chor". Correct the data in EH.db.`, 10000);
    }
  }

  private renderGrid(
    eventsByDate: Map<string, CalendarEvent[]>,
    dayStates: Record<string, CalendarDayState>,
    reminders?: Record<string,string[]>,
  ): void {
    const scroll = renderCalendarGrid(this.contentEl, this.app, this.rangeStart, this.rangeEnd, eventsByDate, dayStates,
      this.dayWidth, this.pxPerMinute, this.plugin.settings.sessionColors, date => this.plugin.openDailyLog(date),reminders);
    this.scrollEl = scroll;
    scroll.addEventListener('scroll', () => this.scheduleEdgeCheck(), { passive: true });
  }

  private renderError(error: unknown): void {
    const panel = this.contentEl.createDiv({ cls: 'examined-human-error-panel' });
    panel.createEl('h3', { text: 'Could not open Examined Human database' });
    panel.createDiv({ text: error instanceof Error ? error.message : String(error) });
    panel.createEl('code', { text: this.plugin.settings.databasePath || '(no path configured)' });
    panel.createEl('p', { text: 'Set the vault-relative database path in Settings → Community plugins → Examined Human, then use Test connection.' });
  }

  private captureViewport(): ViewportState | undefined {
    if (!this.scrollEl?.isConnected) return undefined;
    const centerPixel = this.scrollEl.scrollLeft + this.scrollEl.clientWidth / 2 - GUTTER_WIDTH;
    const dayIndex = Math.max(0, Math.floor(centerPixel / this.dayWidth));
    return {
      centerDate: this.rangeStart.clone().add(dayIndex, 'days').format('YYYY-MM-DD'),
      scrollMinute: this.scrollEl.scrollTop / this.pxPerMinute,
      dayFraction: centerPixel / this.dayWidth - dayIndex,
    };
  }

  private async goToToday(): Promise<void> {
    const today = moment().startOf('day');
    this.rangeStart = today.clone().subtract(INITIAL_DAYS_EACH_SIDE, 'days');
    this.rangeEnd = today.clone().add(INITIAL_DAYS_EACH_SIDE, 'days');
    await this.renderCalendar({
      viewport: {
        centerDate: today.format('YYYY-MM-DD'),
        scrollMinute: this.plugin.settings.initialScrollHour * 60,
      },
    });
  }

  private async changeZoom(direction: number): Promise<void> {
    const next = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, this.zoomIndex + direction));
    if (next === this.zoomIndex) return;
    const viewport = this.captureViewport();
    this.zoomIndex = next;
    await this.renderCalendar({ viewport });
  }

  private scheduleEdgeCheck(): void {
    if (this.shifting || !this.scrollEl) return;
    if (this.scrollTimer != null) window.clearTimeout(this.scrollTimer);
    this.scrollTimer = window.setTimeout(() => { void this.shiftWindowAtEdge(); }, 100);
  }

  private async shiftWindowAtEdge(): Promise<void> {
    if (this.shifting || !this.scrollEl) return;
    const threshold = this.dayWidth * 3;
    const nearLeft = this.scrollEl.scrollLeft < threshold;
    const nearRight = this.scrollEl.scrollLeft + this.scrollEl.clientWidth > this.scrollEl.scrollWidth - threshold;
    if (!nearLeft && !nearRight) return;

    this.shifting = true;
    const viewport = this.captureViewport();
    const direction = nearLeft ? -1 : 1;
    this.rangeStart.add(direction * WINDOW_SHIFT_DAYS, 'days');
    this.rangeEnd.add(direction * WINDOW_SHIFT_DAYS, 'days');
    await this.renderCalendar({ viewport });
  }


}
