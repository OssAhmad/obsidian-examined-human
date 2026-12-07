import { ReadingView } from '../refresh/reading-view.ts';
import { bindRefreshButton } from '../refresh/refresh-button.ts';
import { App, Modal, moment, Notice, Platform, WorkspaceLeaf } from 'obsidian';
import { renderDismissibleWarning } from '../dashboards/dismissible-warning.ts';
import type { TimelineServices } from '../plugin-services.ts';
import type { CalendarDayState, CalendarEvent } from '../events.ts';
import type { SessionQueryResult } from '../read-models/calendar.ts';
import type { ProjectionWarningSummary } from '../commitments/projection.ts';
import { readPendingDailySources, type PendingDailySources } from '../forms/pending-daily-sources.ts';
import { openDailyEntryEditor } from '../daily/daily-entry-ui.ts';
import {
  type CalendarStageActions,
  type CalendarGridHost,
  GUTTER_WIDTH,
  MOBILE_GUTTER_WIDTH,
  renderCalendarGrid,
  stagedDailySessionOrdinal,
  suggestAvailableSessionSlot,
} from './calendar-grid.ts';
import { DASHBOARD_WARNING_KEYS } from '../dashboards/warning-preferences.ts';
import { addIsoDays } from '../domain/date.ts';
import { formatMinutesAsClock } from '../events.ts';

export const EXAMINED_HUMAN_CALENDAR_VIEW_TYPE = 'examined-human';

const INITIAL_DAYS_EACH_SIDE = 45;
const WINDOW_SHIFT_DAYS = 28;
const DESKTOP_PX_PER_MINUTE = 1.15;
const MOBILE_PX_PER_MINUTE = 0.78;
const ZOOM_LEVELS = [0.7, 0.85, 1, 1.25, 1.5, 2];

interface CalendarErrorState {
  loadError?: string;
  issues: string[];
  overflowMinutes: number;
  warningGroups: ProjectionWarningSummary[];
  warnings: string[];
}

export function renderProjectionSummary(
  container: HTMLElement,
  overflowMinutes: number,
  warningGroups: ProjectionWarningSummary[],
  fallbackWarnings: string[] = [],
): void {
  const affectedCount = warningGroups.reduce((sum, group) => sum + group.count, 0);
  const parts: string[] = [];
  if (overflowMinutes > 0) parts.push(`${formatMinutesAsClock(overflowMinutes)} overlapping projected workload`);
  if (warningGroups.length > 0) {
    const primary = warningGroups[0];
    parts.push(
      warningGroups.length === 1
        ? `${affectedCount} date${affectedCount === 1 ? '' : 's'} skipped for ${primary.commitmentName}: ${primary.reason}`
        : `${affectedCount} projection conflict${affectedCount === 1 ? '' : 's'} across ${warningGroups.length} commitments`,
    );
  } else if (fallbackWarnings.length > 0) {
    parts.push(`${fallbackWarnings.length} projection warning${fallbackWarnings.length === 1 ? '' : 's'}`);
  }
  const details = container.createEl('details', { cls: 'eh-projection-overload' });
  details.createEl('summary', { text: parts.join(' · ') || 'Projection notice' });
  if (warningGroups.length > 0) {
    for (const group of warningGroups) {
      const row = details.createDiv({ cls: 'eh-projection-warning-group' });
      const span = group.dates.length <= 1
        ? (group.dates[0] ?? '')
        : `${group.count} dates (${group.dates[0]}–${group.dates[group.dates.length - 1]})`;
      row.createEl('strong', { text: `${group.commitmentName}${span ? ` · ${span}` : ''}` });
      row.createDiv({ text: group.reason });
      if (group.dates.length > 1) {
        const preview = group.dates.slice(0, 8).join(', ');
        row.createDiv({
          cls: 'eh-commitment-muted',
          text: group.dates.length > 8 ? `Affected dates: ${preview}, +${group.dates.length - 8} more` : `Affected dates: ${preview}`,
        });
      }
    }
  } else {
    for (const warning of fallbackWarnings) details.createDiv({ text: warning });
  }
}

class CalendarErrorsModal extends Modal {
  constructor(
    app: App,
    private plugin: TimelineServices,
    private state: CalendarErrorState,
    private onDismissed: () => void,
    private restoreFocusTo?: HTMLElement | null,
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('eh-calendar-errors-modal');
    this.contentEl.createEl('h2', { text: 'Calendar errors and warnings' });
    if (this.state.loadError) {
      const panel = this.contentEl.createDiv({ cls: 'examined-human-error-panel' });
      panel.createEl('h3', { text: 'Could not open Examined Human database' });
      panel.createDiv({ text: this.state.loadError });
      panel.createEl('code', { text: this.plugin.settings?.databasePath || '(no path configured)' });
      panel.createEl('p', { text: 'Set the vault-relative database path in Settings → Community plugins → Examined Human, then use Test connection.' });
    }
    if (this.state.overflowMinutes > 0 || this.state.warningGroups.length > 0 || this.state.warnings.length > 0) {
      renderProjectionSummary(
        this.contentEl,
        this.state.overflowMinutes,
        this.state.warningGroups,
        this.state.warnings,
      );
    }
    if (this.state.issues.length > 0) {
      if (this.plugin.settings?.dismissedWarningKeys) {
        renderDismissibleWarning(
          this.contentEl,
          this.plugin,
          DASHBOARD_WARNING_KEYS.calendarDataQuality,
          `${this.state.issues.length} calendar data warning${this.state.issues.length === 1 ? '' : 's'}`,
          'examined-human-toolbar-warning',
          (permanent) => {
            if (permanent) {
              this.close();
              this.onDismissed();
            }
          },
        );
      }
      const list = this.contentEl.createEl('ul', { cls: 'eh-calendar-errors-list' });
      for (const issue of this.state.issues) list.createEl('li', { text: issue });
    }
    const actions = this.contentEl.createDiv({ cls: 'modal-button-container' });
    actions.createEl('button', { text: 'Close', attr: { type: 'button' } }).addEventListener('click', () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
    if (this.restoreFocusTo?.isConnected) this.restoreFocusTo.focus();
  }
}

interface ViewportState {
  centerDate: string;
  scrollMinute: number;
  dayFraction?: number;
  headerOffset?: number;
}

interface RenderOptions {
  freshDraftDate?: string;
  viewport?: ViewportState;
  nextRange?: { start: moment.Moment; end: moment.Moment };
}

interface CalendarGridData {
  eventsByDate: Map<string, CalendarEvent[]>;
  dayStates: Record<string, CalendarDayState>;
  reminders?: Record<string, string[]>;
}

export class TimelineView extends ReadingView {
  private rangeStart = moment().startOf('day').subtract(INITIAL_DAYS_EACH_SIDE, 'days');
  private rangeEnd = moment().startOf('day').add(INITIAL_DAYS_EACH_SIDE, 'days');
  private zoomIndex = 2;
  private scrollEl: HTMLElement | null = null;
  private gridHost: CalendarGridHost | null = null;
  private timeGutter: HTMLElement | null = null;
  private pendingViewport: ViewportState | undefined;
  private lastScrollLeft = 0;
  private disposeGrid: (() => void) | null = null;
  private setCompactHeaderVisible: ((visible: boolean) => void) | undefined;
  private gridData: CalendarGridData | null = null;
  private statusEl: HTMLElement | null = null;
  private renderGeneration = 0;
  private shifting = false;
  private scrollTimer: number | null = null;
  private warningNoticeShown = false;
  private showProjections = true;
  private pendingSourcesForRender: Map<string, string | null> = new Map();
  private importedDatesForRender: Set<string> = new Set();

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
    const start = addIsoDays(this.rangeStart.format('YYYY-MM-DD'), -366);
    const end = addIsoDays(this.rangeEnd.format('YYYY-MM-DD'), 366);
    return this.plugin.knownForms().filter(form => form.kind === 'daily' && form.date
      && form.date >= start && form.date <= end).map(form => form.filePath);
  }

  protected scrollContext(): string { return `${this.getViewType()}:${this.rangeStart.format('YYYY-MM-DD')}`; }

  async onOpen(): Promise<void> {
    this.showProjections = this.app.loadLocalStorage?.('eh-calendar-projections') !== false;
    this.startReadingUpdates();
    this.contentEl.addClass('examined-human-view');
    const generation = this.renderGeneration;
    await this.plugin.syncTodayPlanningFromDailyForm();
    if (generation !== this.renderGeneration) return;
    await this.renderCalendar({
      viewport: {
        centerDate: moment().format('YYYY-MM-DD'),
        scrollMinute: this.plugin.settings.initialScrollHour * 60,
      },
    });
  }

  async onClose(): Promise<void> {
    this.renderGeneration++;
    this.stopReadingUpdates();
    this.clearGrid();
    this.gridData = null;
    this.contentEl.empty();
  }

  protected async refreshContent(): Promise<void> {
    // The global refresh reconciles today's planning before opening its read snapshot.
    await this.renderCalendar({ viewport: this.captureViewport() });
  }

  async refreshStagedCalendar(date: string): Promise<boolean> {
    const start = this.rangeStart.format('YYYY-MM-DD');
    const end = this.rangeEnd.format('YYYY-MM-DD');
    if (date < start || date > end) return false;
    await this.renderCalendar({ viewport: this.captureViewport(), freshDraftDate: date });
    return true;
  }

  private get pxPerMinute(): number {
    const base = Platform.isMobile ? MOBILE_PX_PER_MINUTE : DESKTOP_PX_PER_MINUTE;
    return base * ZOOM_LEVELS[this.zoomIndex];
  }

  private get gutterWidth(): number {
    return Platform.isMobile ? MOBILE_GUTTER_WIDTH : GUTTER_WIDTH;
  }

  private get dayWidth(): number {
    if (Platform.isMobile) {
      return this.plugin.settings.mobileDayColumnWidth;
    }
    return this.plugin.settings.dayColumnWidth;
  }

  private async renderCalendar(options: RenderOptions = {}): Promise<void> {
    const generation = ++this.renderGeneration;
    const { nextRange } = options;
    let viewport = options.viewport ?? this.captureViewport();
    let loading: HTMLElement | undefined;
    if (!nextRange) {
      loading = this.resetCalendarContent().createDiv({
        cls: 'examined-human-loading', text: 'Loading Examined Human sessions…',
      });
    }

    const start = (nextRange?.start ?? this.rangeStart).format('YYYY-MM-DD');
    const end = (nextRange?.end ?? this.rangeEnd).format('YYYY-MM-DD');
    let result: SessionQueryResult;
    let capturedPending: PendingDailySources = new Map();
    try {
      const today = moment().format('YYYY-MM-DD');
      const now=moment();
      const earliest=(this.plugin.settings.projectionStartHour??7)*60,latest=(this.plugin.settings.projectionEndHour??22)*60;
      result = await this.plugin.database.sessionsBetween(
        this.plugin.settings.databasePath,
        start, end, today, true,
        async (from, through) => {
          capturedPending = await readPendingDailySources(this.app, this.plugin.knownForms(), from, through, undefined, options.freshDraftDate);
          return capturedPending;
        },
        this.showProjections ? {now:now.hours()*60+now.minutes(),earliest,latest:latest>earliest?latest:1440} : undefined,
      );
    } catch (error) {
      if (generation !== this.renderGeneration) return;
      this.shifting = false;
      if (nextRange) {
        new Notice(`Could not load more Calendar days: ${error instanceof Error ? error.message : String(error)}`);
      } else {
        loading?.remove();
        this.renderError(error);
      }
      return;
    }
    if (generation !== this.renderGeneration) return;
    this.shifting = false;
    if (nextRange) {
      viewport = this.captureViewport() ?? viewport;
      if (viewport && (viewport.centerDate < start || viewport.centerDate > end)) {
        this.scheduleEdgeCheck();
        return;
      }
      this.rangeStart = nextRange.start;
      this.rangeEnd = nextRange.end;
      this.resetCalendarContent();
    }
    loading?.remove();
    this.pendingSourcesForRender = new Map(capturedPending);
    this.importedDatesForRender = new Set(result.importedDates ?? []);

    const eventsByDate = new Map<string, CalendarEvent[]>();
    for (const events of [result.events, result.projection?.events ?? []]) {
      for (const event of events) {
        const dayEvents = eventsByDate.get(event.date);
        if (dayEvents) dayEvents.push(event);
        else eventsByDate.set(event.date, [event]);
      }
    }

    this.gridData = { eventsByDate, dayStates: result.dayStates, reminders: result.projection?.reminders };
    this.renderGrid(eventsByDate, result.dayStates, this.gridData.reminders);
    this.renderErrorsButton({
      issues: result.issues.map((issue) => issue.message),
      overflowMinutes: result.projection?.overflowMinutes ?? 0,
      warningGroups: result.projection?.warningGroups ?? [],
      warnings: result.projection?.warnings ?? [],
    });
    if (this.statusEl) {
      const dayCount = this.rangeEnd.diff(this.rangeStart, 'days') + 1;
      const overdueCount = Object.values(result.dayStates).filter((state) => state.overdue).length;
      const overdueLabel = overdueCount > 0 ? ` · ${overdueCount} awaiting finalization` : '';
      this.statusEl.setText(`${result.events.length} sessions · ${dayCount} days loaded${overdueLabel}`);
    }

    this.scheduleViewportRestore(viewport);
  }

  private resetCalendarContent(): HTMLElement {
    this.clearGrid();
    this.gridData = null;
    this.contentEl.empty();
    this.contentEl.addClass('examined-human-view');
    this.containerEl.removeClass('has-calendar-errors');
    const { body } = this.createGridHost();
    this.renderHeader(body);
    return body;
  }

  private renderHeader(scroll: HTMLElement): void {
    const header = scroll.createDiv({ cls: 'examined-human-toolbar' });
    const identity = header.createDiv({ cls: 'examined-human-toolbar-identity' });
    identity.createEl('h2', { text: 'Examined Human — Calendar' });
    this.statusEl = identity.createDiv({ cls: 'examined-human-status', text: 'Loading…' });

    const actions = header.createDiv({ cls: 'examined-human-toolbar-actions' });
    actions.createEl('button', { text: 'Today', cls: 'examined-human-toolbar-button', attr: { type: 'button' } })
      .addEventListener('click', () => { void this.goToToday(); });
    bindRefreshButton(
      actions.createEl('button', { text: 'Refresh', cls: 'examined-human-toolbar-button', attr: { 'aria-label': 'Refresh database' } }),
      () => this.plugin.refreshViews(),
    );
    const projection = actions.createEl('button', {
      text: this.showProjections ? 'Hide projections' : 'Show projections',
      cls: 'examined-human-toolbar-button',
      attr: { type: 'button', 'aria-pressed': String(this.showProjections) },
    });
    projection.addEventListener('click',()=>{
      this.showProjections=!this.showProjections;
      this.app.saveLocalStorage?.('eh-calendar-projections',this.showProjections);
      void this.renderCalendar({viewport:this.captureViewport()});
    });
    actions.createEl('button', { text: '−', cls: 'examined-human-toolbar-button examined-human-zoom-button', attr: { type: 'button', 'aria-label': 'Zoom out' } })
      .addEventListener('click', () => this.changeZoom(-1));
    actions.createEl('button', { text: '+', cls: 'examined-human-toolbar-button examined-human-zoom-button', attr: { type: 'button', 'aria-label': 'Zoom in' } })
      .addEventListener('click', () => this.changeZoom(1));
  }

  renderErrorsButton(input: CalendarErrorState): void {
    const dismissed = this.plugin.settings?.dismissedWarningKeys?.includes(DASHBOARD_WARNING_KEYS.calendarDataQuality) ?? false;
    const issues = dismissed ? [] : input.issues;
    const chorMessages = issues.filter((message) => message.includes('"chor"'));
    if (chorMessages.length > 0 && !this.warningNoticeShown) {
      this.warningNoticeShown = true;
      new Notice(`Examined Human found ${chorMessages.length} session${chorMessages.length === 1 ? '' : 's'} with type "chor". Correct the data in EH.db.`, 10000);
    }
    const count = (input.loadError ? 1 : 0) + issues.length + input.warningGroups.length + (input.warningGroups.length ? 0 : input.warnings.length) + (input.overflowMinutes > 0 && !input.warningGroups.length && !input.warnings.length ? 1 : 0);
    if (count === 0) return;

    this.containerEl.addClass('has-calendar-errors');
    const state: CalendarErrorState = { ...input, issues };
    const button = this.contentEl.createEl('button', {
      text: 'Errors',
      cls: 'eh-calendar-errors-button',
      attr: { type: 'button', 'aria-label': `Errors (${count})` },
    });
    button.dataset.errorCount = String(count);
    button.addEventListener('click', () => {
      new CalendarErrorsModal(this.app, this.plugin, state, () => {
        void this.renderCalendar({ viewport: this.captureViewport() });
      }, button).open();
    });
  }

  private renderGrid(
    eventsByDate: Map<string, CalendarEvent[]>,
    dayStates: Record<string, CalendarDayState>,
    reminders?: Record<string,string[]>,
  ): void {
    const canEdit = Boolean(
      this.plugin.logger
      && typeof (this.plugin.database as { commandCatalog?: unknown }).commandCatalog === 'function',
    );
    const draftCounts = new Map<string, number>();
    if (canEdit) {
      for (const form of this.plugin.knownForms()) {
        if (form.kind !== 'daily' || !form.date) continue;
        draftCounts.set(form.date, (draftCounts.get(form.date) ?? 0) + 1);
      }
    }
    const canStageDate = (date: string): boolean => !this.importedDatesForRender.has(date)
      && !(eventsByDate.get(date) ?? []).some(event => event.sourceKind === 'actual');
    const hasCurrentDraft = (date: string): boolean => canStageDate(date)
      && this.plugin.knownForms().filter(form => form.kind === 'daily' && form.date === date).length === 1;
    const editorServices = {
      app: this.app,
      settings: this.plugin.settings,
      database: this.plugin.database,
      logger: this.plugin.logger,
      knownForms: () => this.plugin.knownForms(),
      refreshViews: () => this.plugin.refreshViews(),
      refreshDraftViews: (change: Parameters<TimelineServices['refreshDraftViews']>[0]) => this.plugin.refreshDraftViews(change),
    };
    const displayedSources = this.pendingSourcesForRender;
    const stageActions: CalendarStageActions | undefined = canEdit ? {
      canAddSession: date => draftCounts.get(date) === 1 && canStageDate(date),
      onAddSession: async (date, dayEvents) => {
        if (!hasCurrentDraft(date)) return;
        const nowMoment = moment();
        const slot = suggestAvailableSessionSlot(
          dayEvents,
          nowMoment.format('YYYY-MM-DD'),
          date,
          nowMoment.hours() * 60 + nowMoment.minutes(),
          this.plugin.settings.initialScrollHour ?? 7,
        );
        const generationBefore = this.renderGeneration;
        await openDailyEntryEditor(editorServices, date, 'Sessions', {
          start: slot.start,
          end: slot.end,
          expectedSource: displayedSources.get(date) ?? undefined,
          onSaved: async () => {
            if (this.renderGeneration === generationBefore) {
              await this.renderCalendar({ viewport: this.captureViewport() });
            }
          },
        });
      },
      onEditStagedSession: async (event) => {
        if (!hasCurrentDraft(event.date)) return;
        const ordinal = stagedDailySessionOrdinal(event);
        if (ordinal === undefined || displayedSources.get(event.date) == null) return;
        const generationBefore = this.renderGeneration;
        await openDailyEntryEditor(editorServices, event.date, 'Sessions', {
          ordinal,
          expectedSource: displayedSources.get(event.date) ?? undefined,
          onSaved: async () => {
            if (this.renderGeneration === generationBefore) {
              await this.renderCalendar({ viewport: this.captureViewport() });
            }
          },
        });
      },
    } : undefined;
    const grid = renderCalendarGrid(this.contentEl, this.app, this.rangeStart, this.rangeEnd, eventsByDate, dayStates,
      this.dayWidth, this.pxPerMinute, this.plugin.settings.sessionColors, date => this.plugin.openDailyLog(date),
      reminders, this.gutterWidth, stageActions, this.gridHost ?? this.createGridHost());
    this.timeGutter = grid.timeGutter;
    this.setCompactHeaderVisible = grid.setCompactHeaderVisible;
    this.disposeGrid = grid.dispose;
    this.syncCompactHeader();
  }

  private syncCompactHeader(): void {
    if (!this.setCompactHeaderVisible || !this.scrollEl) return;
    const timeOrigin = this.timeGutter?.offsetTop ?? 0;
    const threshold = Math.max(0, timeOrigin - 8);
    this.setCompactHeaderVisible(this.scrollEl.scrollTop >= threshold);
  }

  private createGridHost(): CalendarGridHost {
    const scroll = this.contentEl.createDiv({ cls: 'examined-human-scroll examined-human-timeline-scroll' });
    this.scrollEl = scroll;
    this.lastScrollLeft = scroll.scrollLeft;
    scroll.addEventListener('scroll', () => {
      if (scroll !== this.scrollEl) return;
      this.syncCompactHeader();
      if (scroll.scrollLeft === this.lastScrollLeft) return;
      this.lastScrollLeft = scroll.scrollLeft;
      this.scheduleEdgeCheck();
    }, { passive: true });
    this.gridHost = {
      scroll,
      body: scroll.createDiv({ cls: 'examined-human-calendar-body' }),
      compactStickyHeader: true,
    };
    return this.gridHost;
  }

  private clearGrid(): void {
    if (this.scrollTimer != null) window.clearTimeout(this.scrollTimer);
    this.scrollTimer = null;
    this.disposeGrid?.();
    this.disposeGrid = null;
    this.setCompactHeaderVisible = undefined;
    this.scrollEl?.remove();
    this.scrollEl = null;
    this.gridHost = null;
    this.timeGutter = null;
    this.pendingViewport = undefined;
  }

  private renderError(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    if (this.statusEl) this.statusEl.setText('Calendar unavailable');
    (this.gridHost?.body ?? this.contentEl).createDiv({
      cls: 'examined-human-loading', text: 'Calendar could not load. Open Errors to inspect details.',
    });
    this.renderErrorsButton({
      loadError: message,
      issues: [],
      overflowMinutes: 0,
      warningGroups: [],
      warnings: [],
    });
  }

  private captureViewport(): ViewportState | undefined {
    if (this.pendingViewport) return this.pendingViewport;
    if (!this.scrollEl?.isConnected) return undefined;
    const centerPixel = this.scrollEl.scrollLeft + this.scrollEl.clientWidth / 2 - this.gutterWidth;
    const dayIndex = Math.max(0, Math.floor(centerPixel / this.dayWidth));
    const top = this.scrollEl.scrollTop;
    const timeOrigin = this.timeGutter?.offsetTop ?? 0;
    return {
      centerDate: this.rangeStart.clone().add(dayIndex, 'days').format('YYYY-MM-DD'),
      scrollMinute: Math.max(0, top - timeOrigin) / this.pxPerMinute,
      dayFraction: centerPixel / this.dayWidth - dayIndex,
      headerOffset: top < timeOrigin ? top : undefined,
    };
  }

  private scheduleViewportRestore(viewport: ViewportState = {
    centerDate: moment().format('YYYY-MM-DD'),
    scrollMinute: this.plugin.settings.initialScrollHour * 60,
  }): void {
    const scroll = this.scrollEl;
    if (!scroll) return;
    const pending = { ...viewport };
    this.pendingViewport = pending;
    window.requestAnimationFrame(() => {
      if (scroll !== this.scrollEl || pending !== this.pendingViewport) return;
      this.pendingViewport = undefined;
      const centerIndex = moment(viewport.centerDate, 'YYYY-MM-DD', true).diff(this.rangeStart, 'days');
      const centerPixel = this.gutterWidth + (centerIndex + (viewport.dayFraction ?? 0.5)) * this.dayWidth;
      scroll.scrollLeft = Math.max(0, centerPixel - scroll.clientWidth / 2);
      const timeOrigin = this.timeGutter?.offsetTop ?? 0;
      scroll.scrollTop = viewport.headerOffset ?? timeOrigin + viewport.scrollMinute * this.pxPerMinute;
      this.lastScrollLeft = scroll.scrollLeft;
      this.syncCompactHeader();
    });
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

  private changeZoom(direction: number): void {
    const next = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, this.zoomIndex + direction));
    if (next === this.zoomIndex) return;
    const viewport = this.captureViewport();
    this.zoomIndex = next;
    if (!this.gridData) return;
    this.disposeGrid?.();
    const { eventsByDate, dayStates, reminders } = this.gridData;
    this.renderGrid(eventsByDate, dayStates, reminders);
    this.scheduleViewportRestore(viewport);
  }

  private scheduleEdgeCheck(): void {
    if (this.shifting || !this.scrollEl || this.scrollTimer != null) return;
    this.scrollTimer = window.setTimeout(() => {
      this.scrollTimer = null;
      void this.shiftWindowAtEdge();
    }, 100);
  }

  private async shiftWindowAtEdge(): Promise<void> {
    if (this.shifting || this.pendingViewport || !this.scrollEl) return;
    const threshold = this.dayWidth * 3;
    const nearLeft = this.scrollEl.scrollLeft < threshold;
    const nearRight = this.scrollEl.scrollLeft + this.scrollEl.clientWidth > this.scrollEl.scrollWidth - threshold;
    if (!nearLeft && !nearRight) return;

    this.shifting = true;
    const offset = nearLeft ? -WINDOW_SHIFT_DAYS : WINDOW_SHIFT_DAYS;
    await this.renderCalendar({
      nextRange: {
        start: this.rangeStart.clone().add(offset, 'days'),
        end: this.rangeEnd.clone().add(offset, 'days'),
      },
    });
  }


}
