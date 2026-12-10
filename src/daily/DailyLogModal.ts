import { App, Modal, Notice, moment } from 'obsidian';
import type { FormWorkflowServices } from '../plugin-services.ts';
import { effectiveDayColumnWidth, renderDailyAssessmentReport, renderDraftConfirmations } from './DailyAssessmentReport.ts';
import { loadDailyReport } from '../reports/assessment-loaders.ts';
import type { DailyTimeGrouping } from './daily-time.ts';
import { captureScrollState, restoreScrollState } from '../refresh/scroll-state.ts';
import { bindRefreshButton } from '../refresh/refresh-button.ts';
import { makeDailyEntryActions } from './daily-entry-ui.ts';
import { ApplySnippetModal, renderSnippetPicker } from './snippet-ui.ts';
import { BulkDailyEditModal } from './BulkDailyEditModal.ts';
import { draftManualStatus } from '../commitments/manual-interaction.ts';
import { captureCommitmentFeedback, patchRenderedCommitments, restoreCommitmentFeedback } from '../commitments/presentation.ts';
import type { CommitmentRecord } from '../read-models/commitment-progress.ts';
import type { LoggerService } from '../logger/service.ts';
import { dailyRequest } from './request.ts';

/** The calendar's date-scoped report and draft controls. */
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
  private headingEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private editor: Awaited<ReturnType<LoggerService['readDailyEditor']>> | null = null;
  private commitmentRecords: CommitmentRecord[] = [];
  private draftGeneration = 0;

  constructor(app: App, private plugin: FormWorkflowServices, private date: string, private dismissed?: () => void) {
    super(app);
  }

  onOpen(): void {
    this.closed = false;
    this.modalEl.addClass('examined-human-daily-log-modal');
    this.releaseUpdates = this.plugin.watchSourceUpdates(message => this.markDataUpdated(message), () => this.sourcePath);
    this.renderShell();
    this.bodyEl?.createEl('p', { cls: 'examined-human-loading', text: 'Loading Daily Log…' });
    void this.refresh();
  }

  setDate(date: string): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (date === this.date) return this.refreshing ?? Promise.resolve();
    this.date = date;
    this.sourcePath = null;
    this.editor = null;
    this.commitmentRecords = [];
    this.generation++;
    this.headingEl?.setText(`Daily Log — ${moment(this.date, 'YYYY-MM-DD').format('ddd, MMM D, YYYY')}`);
    if (this.bodyEl) {
      this.bodyEl.empty();
      this.bodyEl.createEl('p', { cls: 'examined-human-loading', text: 'Loading Daily Log…' });
    }
    return this.refresh(true);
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
    this.markDataUpdated('Daily Form changed');
  }

  async refreshSavedDraft(date: string, manualRecords?: CommitmentRecord[]): Promise<void> {
    if (this.closed || date !== this.date) return;
    if (!manualRecords || !this.editor || !this.bodyEl) {
      const before = captureCommitmentFeedback(this.contentEl);
      await this.refresh(true);
      if (!this.closed && date === this.date) restoreCommitmentFeedback(this.contentEl, before);
      return;
    }

    const body = this.bodyEl;
    const generation = this.generation;
    const revision = ++this.draftGeneration;
    const today = moment().format('YYYY-MM-DD');
    const { settings, database, logger } = this.plugin;
    const reader = typeof database.readDailyEditor === 'function' ? database : logger;
    const editor = await reader.readDailyEditor(settings.databasePath, date, dailyRequest(settings, {
      noteDate: date, todayDate: today, fileName: date, filePath: '@eh/days/' + date,
    }));
    if (this.closed || date !== this.date || generation !== this.generation || revision !== this.draftGeneration) return;
    this.editor = editor;
    const recordsById = new Map(this.commitmentRecords.map(record => [record.id, record]));
    for (const record of manualRecords) recordsById.set(record.id, record);
    this.commitmentRecords = [...recordsById.values()];
    const confirmations = body.querySelector<HTMLElement>('.eh-daily-draft-confirmations');
    if (confirmations) renderDraftConfirmations(confirmations, editor.display?.confirmations, this.commitmentRecords,
      makeDailyEntryActions(this.plugin, date));
    patchRenderedCommitments(body, manualRecords);
    const validate = body.querySelector<HTMLButtonElement>('.eh-daily-validate-button');
    if (validate) validate.disabled = editor.validated || date > today;
  }

  private markDataUpdated(message: string): void {
    this.updateVersion++;
    const isNoteUpdate = (value: string) => value === 'Source note updated' || value === 'Daily Form changed';
    if (!isNoteUpdate(message) || !this.pendingMessage || isNoteUpdate(this.pendingMessage)) this.pendingMessage = message;
    this.renderNotice();
  }

  private async refreshContent(): Promise<void> {
    const generation = ++this.generation;
    const requestedDate = this.date;
    const version = this.updateVersion;
    this.activeVersion = version;
    const scroll = captureScrollState(this.contentEl);
    try {
      const today = moment().format('YYYY-MM-DD');
      const settings = this.plugin.settings;
      const { report, sourcePath, displayedSource, parsedPreview, editor } = await loadDailyReport(this.app, this.plugin, requestedDate, today);
      if (this.closed || generation !== this.generation || requestedDate !== this.date) return;
      this.sourcePath = sourcePath;
      this.editor = editor;
      this.commitmentRecords = report.commitmentRecords ?? [];
      const body = this.ensureBody();
      body.empty();
      const canEditDirect = Boolean(this.plugin.logger && 'saveDailyEntry' in (this.plugin.logger as object));
      const notePath = !report.imported && parsedPreview ? sourcePath ?? undefined : undefined;
      const editing = canEditDirect || notePath
        ? makeDailyEntryActions(this.plugin, requestedDate, notePath,
          notePath ? () => this.refreshSavedDraft(requestedDate) : undefined, displayedSource)
        : undefined;
      if (canEditDirect && editing) {
        const databasePath = settings.databasePath;
        const draftBar = body.createDiv({ cls: 'eh-daily-log-draft-actions' });
        const validate = draftBar.createEl('button', { text: 'Validate Day', cls: 'examined-human-toolbar-button eh-daily-validate-button', attr: { type: 'button' } });
        validate.disabled = !editor || editor.validated || requestedDate > today;
        validate.addEventListener('click', () => {
          const current = this.editor;
          if (!current || validate.disabled || requestedDate !== this.date) return;
          if (databasePath !== this.plugin.settings.databasePath) {
            new Notice('The database changed. Refresh the Daily Log before validating.');
            return;
          }
          validate.disabled = true;
          void this.plugin.logger.validateDailyDay(databasePath, current.checksum, requestedDate, moment().format('YYYY-MM-DD'), {
            mealCalorieLimitKcal: settings.mealCalorieLimitKcal,
            dailyCalorieLimitKcal: settings.dailyCalorieLimitKcal,
            minimumProteinG: settings.minimumProteinG,
          }, settings.valuationReferenceUnit, settings.sleepDayBoundaryHour).then(async () => {
            await this.plugin.refreshViews();
            new Notice('Day validated.');
          }).catch((caught: unknown) => {
            validate.disabled = false;
            new Notice(caught instanceof Error ? caught.message : String(caught), 8000);
          });
        });
        renderSnippetPicker(draftBar, () => settings.dailySnippets, (section, prefill) => {
          editing.open(section, { prefill });
        }, (snippet) => {
          new ApplySnippetModal(this.app, this.plugin, requestedDate, snippet).open();
        });
        const bulk = draftBar.createEl('button', { text: 'Bulk Edit', cls: 'examined-human-toolbar-button', attr: { type: 'button' } });
        bulk.addEventListener('click', () => {
          if (bulk.disabled) return;
          bulk.disabled = true;
          void this.plugin.logger.readBulkDailyDraft(settings.databasePath, requestedDate)
            .then(snapshot => {
              if (!this.closed && requestedDate === this.date) new BulkDailyEditModal(this.app, this.plugin, requestedDate, settings.databasePath, snapshot).open();
            })
            .catch((caught: unknown) => new Notice(caught instanceof Error ? caught.message : String(caught), 8000))
            .finally(() => { bulk.disabled = false; });
        });
      }
      renderDailyAssessmentReport(this.app, body, report, {
        dayColumnWidth: effectiveDayColumnWidth(settings), sessionColors: settings.sessionColors,
        initialScrollHour: settings.initialScrollHour, valuationLabel: settings.valuationUnitLabel,
        timeGrouping: this.timeGrouping, onTimeGroupingChange: grouping => { this.timeGrouping = grouping; },
        entryActions: canEditDirect || (sourcePath && parsedPreview) ? editing : undefined,
        manualStatus: canEditDirect && !parsedPreview ? (record => draftManualStatus(this.editor, record)) : undefined,
        draftKeys: editor?.display?.keys,
        inspectionOrdinals: Boolean(editor?.display?.inspection),
      });
    } catch (error) {
      if (this.closed || generation !== this.generation || requestedDate !== this.date) return;
      this.editor = null;
      const body = this.ensureBody();
      body.empty();
      body.createEl('p', { text: error instanceof Error ? error.message : String(error) });
    }
    if (this.closed || generation !== this.generation || requestedDate !== this.date) return;
    if (!(this.plugin.logger && 'saveDailyEntry' in (this.plugin.logger as object))) {
      this.bodyEl?.createEl('p', { cls: 'examined-human-daily-import-guidance', text: 'Import is optional: use Import Daily Form from Current Note.' });
    }
    if (!this.refreshAgain && version === this.updateVersion) this.pendingMessage = null;
    this.renderNotice();
    restoreScrollState(this.contentEl, scroll);
    window.requestAnimationFrame(() => {
      if (!this.closed && generation === this.generation && requestedDate === this.date) restoreScrollState(this.contentEl, scroll);
    });
  }

  private ensureBody(): HTMLElement {
    if (!this.bodyEl?.isConnected) this.renderShell();
    return this.bodyEl!;
  }

  private renderShell(): void {
    this.contentEl.empty();
    const header = this.contentEl.createDiv({ cls: 'examined-human-toolbar examined-human-daily-toolbar' });
    this.headingEl = header.createEl('h2', { text: `Daily Log — ${moment(this.date, 'YYYY-MM-DD').format('ddd, MMM D, YYYY')}` });
    bindRefreshButton(header.createEl('button', { text: 'Refresh', cls: 'examined-human-toolbar-button' }), () => this.plugin.refreshViews());
    this.noticeEl = this.contentEl.createDiv();
    this.bodyEl = this.contentEl.createDiv({ cls: 'examined-human-daily-log-body' });
    this.contentEl.createDiv({ cls: 'examined-human-daily-log-actions' }).createEl('button', { text: 'Close', attr: { type: 'button' } })
      .addEventListener('click', () => this.close());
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
    this.headingEl = null;
    this.bodyEl = null;
    this.editor = null;
    this.commitmentRecords = [];
    this.contentEl.empty();
    this.dismissed?.();
  }
}
