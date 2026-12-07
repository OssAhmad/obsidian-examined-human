import { App, Modal, moment } from 'obsidian';
import type { FormWorkflowServices } from '../plugin-services.ts';
import { renderDailyAssessmentReport } from './DailyAssessmentReport.ts';
import { loadDailyReport } from '../reports/assessment-loaders.ts';
import type { DailyTimeGrouping } from './daily-time.ts';
import { captureScrollState, restoreScrollState } from '../refresh/scroll-state.ts';
import { bindRefreshButton } from '../refresh/refresh-button.ts';
import { makeDailyEntryActions } from './daily-entry-ui.ts';

/** The calendar's read-only day report, presented over the unchanged calendar. */
export class DailyLogModal extends Modal {
  private closed = false;
  private generation = 0;
  private refreshing: Promise<void> | null = null;
  private releaseUpdates: (() => void) | null = null;
  private sourcePath: string | null = null;
  private timeGrouping: DailyTimeGrouping = 'engagement';
  private updateVersion = 0;
  private activeVersion = 0;
  private refreshAgain = false;
  private pendingMessage: string | null = null;
  private noticeEl: HTMLElement | null = null;

  constructor(app: App, private plugin: FormWorkflowServices, private date: string, private dismissed?: () => void) {
    super(app);
  }

  onOpen(): void {
    this.closed = false;
    this.modalEl.addClass('examined-human-daily-log-modal');
    this.releaseUpdates = this.plugin.watchSourceUpdates(message => {
      this.updateVersion++;
      this.pendingMessage = message;
      this.renderNotice();
    }, () => this.sourcePath);
    this.contentEl.createEl('p', { text: 'Loading Daily Log…' });
    void this.refresh();
  }

  refresh(force = false): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.refreshing) {
      this.refreshAgain ||= force || this.updateVersion !== this.activeVersion;
      return this.refreshing;
    }
    const run = async (): Promise<void> => {
      do {
        this.refreshAgain = false;
        await this.refreshContent();
      } while (this.refreshAgain && !this.closed);
    };
    this.refreshing = run().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  draftSourceChanged(path: string): void {
    if (this.sourcePath !== path) return;
    this.updateVersion++;
    this.pendingMessage = 'Daily Form changed';
    this.renderNotice();
  }

  private async refreshContent(): Promise<void> {
    const generation = ++this.generation;
    const version = this.updateVersion;
    this.activeVersion = version;
    const scroll = captureScrollState(this.contentEl);
    try {
      const today = moment().format('YYYY-MM-DD');
      const settings = this.plugin.settings;
      const { report, sourcePath, displayedSource, parsedPreview } = await loadDailyReport(this.app, this.plugin, this.date, today);
      this.sourcePath = sourcePath;
      if (this.closed || generation !== this.generation) return;
      this.renderHeader();
      const editing=!report.imported?makeDailyEntryActions(this.plugin,this.date,sourcePath??undefined,()=>this.refresh(),displayedSource,()=>{}):undefined;
      if(editing&&!sourcePath)this.contentEl.createEl('button',{text:'Create Daily Form'}).addEventListener('click',editing.create);
      renderDailyAssessmentReport(this.app, this.contentEl, report, {
        dayColumnWidth: settings.dayColumnWidth, sessionColors: settings.sessionColors,
        initialScrollHour: settings.initialScrollHour, valuationLabel: settings.valuationUnitLabel,
        timeGrouping: this.timeGrouping, onTimeGroupingChange: grouping => { this.timeGrouping = grouping; },
        entryActions:sourcePath&&parsedPreview?editing:undefined,
      });
    } catch (error) {
      if (this.closed || generation !== this.generation) return;
      this.renderHeader();
      this.contentEl.createEl('p', { text: error instanceof Error ? error.message : String(error) });
    }
    if (this.closed || generation !== this.generation) return;
    this.contentEl.createEl('p', { cls: 'examined-human-daily-import-guidance', text: 'For imports, please visit the Daily Assessment dashboard.' });
    this.contentEl.createDiv({ cls: 'examined-human-daily-log-actions' }).createEl('button', { text: 'Close' })
      .addEventListener('click', () => this.close());
    if (!this.refreshAgain && version === this.updateVersion) this.pendingMessage = null;
    this.renderNotice();
    restoreScrollState(this.contentEl, scroll);
    window.requestAnimationFrame(() => {
      if (!this.closed && generation === this.generation) restoreScrollState(this.contentEl, scroll);
    });
  }

  private renderHeader(): void {
    this.contentEl.empty();
    const header = this.contentEl.createDiv({ cls: 'examined-human-toolbar examined-human-daily-toolbar' });
    header.createEl('h2', { text: `Daily Log — ${moment(this.date, 'YYYY-MM-DD').format('ddd, MMM D, YYYY')}` });
    bindRefreshButton(header.createEl('button', { text: 'Refresh', cls: 'examined-human-toolbar-button' }), () => this.plugin.refreshViews());
    this.noticeEl = this.contentEl.createDiv();
  }

  private renderNotice(): void {
    this.noticeEl?.empty();
    if (!this.pendingMessage || !this.noticeEl) return;
    this.noticeEl.createEl('p', { attr: { role: 'status' }, text: `${this.pendingMessage}. Your current display is unchanged. Use Refresh to update this report.` });
  }

  onClose(): void {
    this.closed = true;
    this.generation++;
    this.releaseUpdates?.();
    this.releaseUpdates = null;
    this.noticeEl = null;
    this.contentEl.empty();
    this.dismissed?.();
  }
}
