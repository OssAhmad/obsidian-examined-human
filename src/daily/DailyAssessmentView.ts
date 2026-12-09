import { ReadingView } from '../refresh/reading-view.ts';
import { bindRefreshButton } from '../refresh/refresh-button.ts';
import { moment, Notice, TFile, WorkspaceLeaf } from 'obsidian';
import type { DraftCommitmentChange, FormWorkflowServices } from '../plugin-services.ts';
import { captureScrollState, restoreScrollState } from '../refresh/scroll-state.ts';
import { buildDailyNoteList, type DailyNoteListItem } from './daily-note-index.ts';
import { confirmDailyImport } from './DailyImportConfirmationModal.ts';
import type { DailyAssessmentQueryResult } from '../read-models/daily.ts';
import type { DailyInspection } from '../logger/daily-note.ts';
import type { DailyTimeGrouping } from './daily-time.ts';
import { backupMutationOutput } from '../logger/service.ts';
import { openReferenceRepair } from '../commands/CommandForms.ts';
import { unresolvedReferencesFromErrors } from '../commands/unresolved-references.ts';
import { isIsoDate } from '../domain/date.ts';
import { makeDailyEntryActions, DAILY_EDIT_SECTIONS } from './daily-entry-ui.ts';
import { dailyRequest } from './request.ts';
import { renderSnippetDateControls } from './snippet-ui.ts';
import { loadDailyCommitments, loadDailyPreview } from '../reports/assessment-loaders.ts';
import type { CommitmentRecord } from '../read-models/commitment-progress.ts';
import {
  effectiveDayColumnWidth,
  renderDailyAssessmentReport,
  reportFromAssessment,
  reportFromInspection,
  reportWithDailyDiagnostics,
} from './DailyAssessmentReport.ts';

export const EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE = 'examined-human-daily-assessment';
export const DAILY_LOG_VIEW_TYPE = 'examined-human-daily-log';


export class DailyAssessmentView extends ReadingView {
  private selectedDate: string | null = null;
  private timeGrouping: DailyTimeGrouping = 'engagement';
  private items: DailyNoteListItem[] = [];
  private selectedItem: DailyNoteListItem | null = null;
  private assessment: DailyAssessmentQueryResult | null = null;
  private inspection: DailyInspection | null = null;
  private pendingReview: DailyInspection | null = null;
  private validationFailure: string | undefined;
  private loggerOutput: string | null = null;
  private renderGeneration = 0;
  private actionButton: HTMLButtonElement | null = null;
  private commitments:CommitmentRecord[]=[];
  private displayedSource: string | undefined;
  private reportMain: HTMLElement | null = null;
  private stagedGeneration = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: FormWorkflowServices, private readonly readOnly = false) {
    super(leaf, plugin);
  }

  getViewType(): string {
    return this.readOnly ? DAILY_LOG_VIEW_TYPE : EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.readOnly ? 'Examined Human — Daily Log' : 'Examined Human — Daily Assessment';
  }

  getIcon(): string {
    return 'clipboard-check';
  }

  getState(): Record<string, unknown> { return { date: this.selectedDate }; }

  async setState(state: unknown): Promise<void> {
    const date = state && typeof state === 'object' && 'date' in state ? state.date : null;
    if (typeof date === 'string' && isIsoDate(date)) this.selectedDate = date;
    await this.refresh();
  }

  protected scrollContext(): string { return this.selectedDate ?? ''; }
  protected sourceNotePath(): string | null { return this.selectedItem?.filePath ?? null; }
  draftSourceChanged(path: string): void {
    if (this.sourceNotePath() === path) this.markDataUpdated('Daily Form changed');
  }

  async onOpen(): Promise<void> {
    this.startReadingUpdates();
    this.contentEl.addClass('examined-human-daily-view');
    await this.refresh();
  }

  async onClose(): Promise<void> {
    this.renderGeneration++;
    this.reportMain = null;
    this.stopReadingUpdates();
    this.contentEl.empty();
  }

  protected async refreshContent(): Promise<void> {
    const generation = ++this.renderGeneration;
    this.reportMain = null;
    this.contentEl.empty();
    this.contentEl.addClass('examined-human-daily-view');
    this.contentEl.createDiv({ cls: 'examined-human-loading', text: 'Loading Daily Assessment…' });
    const db = this.plugin.database as Partial<{ withReadSnapshot: <T>(path: string, work: () => Promise<T>) => Promise<T> }>;
    const run = async () => {
      const today = moment().format('YYYY-MM-DD');
      const index = await this.plugin.database.dailyNoteIndex(this.plugin.settings.databasePath);
      const items = await buildDailyNoteList(this.app, index, today, this.plugin.knownForms(), true);
      if (generation !== this.renderGeneration) return;
      this.items = items;
      if (!this.selectedDate) {
        this.selectedDate = today;
      }
      this.selectedItem = items.find((item) => item.date === this.selectedDate) ?? null;
      // A calendar date can fall outside the bounded recent-note index or have
      // no form at all. Keep that requested date instead of changing days.
      if (this.selectedDate && !this.selectedItem) {
        const sources = this.plugin.knownForms().filter(form => form.kind === 'daily' && form.date === this.selectedDate);
        if (sources.length > 1) throw new Error(`Two EH Daily Forms declare ${this.selectedDate}.`);
        const source = sources[0];
        this.selectedItem = { date: this.selectedDate, fileName: source?.fileName ?? '', filePath: source?.filePath ?? '',
          status: 'needs-import', temporalState: this.selectedDate < today ? 'overdue' : this.selectedDate === today ? 'current' : 'future',
          importedAt: null, sourceState: null };
      }
      this.assessment = this.selectedDate
        ? await this.plugin.database.dailyAssessment(
          this.plugin.settings.databasePath,
          this.selectedDate,
          today,
          {
            label: this.plugin.settings.valuationUnitLabel,
            referenceUnit: this.plugin.settings.valuationReferenceUnit,
          },
          this.plugin.settings.sleepDayBoundaryHour,
        )
        : null;
      if (this.assessment?.imported && this.selectedItem) {
        this.selectedItem = { ...this.selectedItem, status: 'imported', temporalState: 'imported' };
      }
      this.inspection = null;
      this.displayedSource = undefined;
      this.pendingReview = null;
      this.validationFailure = undefined;
      if (this.selectedItem && this.selectedItem.status !== 'imported') {
        const noteFile = this.app.vault.getAbstractFileByPath(this.selectedItem.filePath);
        if (noteFile instanceof TFile) {
          const sourceText = await this.app.vault.read(noteFile);
          this.displayedSource = sourceText;
          const request = dailyRequest(this.plugin.settings, {
            noteDate: this.selectedItem.date,
            todayDate: today,
            fileName: this.selectedItem.fileName,
            filePath: this.selectedItem.filePath,
            sourceText,
            replaceExisting: true,
          });
          const preview = await loadDailyPreview(this.plugin, request);
          this.inspection = preview.inspection;
          this.pendingReview = preview.partial;
          this.validationFailure = preview.failure;
        }
      }
      this.commitments = this.selectedDate
        ? await loadDailyCommitments(this.app, this.plugin, this.selectedDate, today) ?? []
        : [];
      if (generation !== this.renderGeneration) return;
      this.renderDashboard();
    };
    try {
      await (db.withReadSnapshot ? db.withReadSnapshot(this.plugin.settings.databasePath, run) : run());
    } catch (error) {
      if (generation !== this.renderGeneration) return;
      this.contentEl.empty();
      this.renderError(error);
    }
  }

  private renderDashboard(): void {
    this.contentEl.empty();
    this.contentEl.scrollTop = 0;
    this.contentEl.addClass('examined-human-daily-view');
    this.renderHeader();
    if (!this.selectedItem || !this.assessment) {
      this.contentEl.createDiv({ cls: 'examined-human-daily-empty', text: 'No EH Daily Notes were found.' });
      return;
    }
    const body = this.contentEl.createDiv({ cls: 'examined-human-daily-layout' });
    this.renderSidebar(body);
    const main = body.createEl('main', { cls: 'examined-human-daily-main' });
    this.reportMain = main;
    this.renderReport(main);
  }

  /** A confirmed Markdown row edit only affects the selected draft. Keep the
   * navigation and old report mounted until the refreshed inspection is ready. */
  async refreshStagedReport(change: DraftCommitmentChange, records?: CommitmentRecord[]): Promise<boolean> {
    const item = this.selectedItem, main = this.reportMain;
    if (!item || !main?.isConnected || !this.assessment || item.status === 'imported' ||
        item.date !== change.date || item.filePath !== change.sourcePath || this.selectedDate !== item.date) return false;
    const generation = this.renderGeneration, staged = ++this.stagedGeneration;
    const version = this.sourceUpdateVersion();
    const current = () => generation === this.renderGeneration && staged === this.stagedGeneration &&
      this.selectedItem === item && this.selectedDate === item.date && this.reportMain === main && main.isConnected;
    const sources = this.plugin.knownForms().filter(form => form.kind === 'daily' && form.date === item.date);
    const file = this.app.vault.getAbstractFileByPath(item.filePath);
    if (!(file instanceof TFile) || sources.length > 1 || (sources.length === 1 && sources[0].filePath !== item.filePath)) return false;
    const sourceText = await this.app.vault.read(file);
    const request = dailyRequest(this.plugin.settings, { noteDate:item.date, todayDate:moment().format('YYYY-MM-DD'),
      fileName:item.fileName, filePath:item.filePath, sourceText, replaceExisting:true });
    const { inspection, partial, failure } = await loadDailyPreview(this.plugin, request);
    if (!current() || inspection?.imported || partial?.imported) return false;
    const scroll = captureScrollState(this.contentEl);
    this.displayedSource = sourceText; this.inspection = inspection; this.pendingReview = partial;
    this.validationFailure = failure; this.loggerOutput = null;
    this.commitments = records ?? [];
    main.empty(); this.renderReport(main);
    restoreScrollState(this.contentEl, scroll);
    window.requestAnimationFrame(() => { if (current()) restoreScrollState(this.contentEl, scroll); });
    this.acknowledgeStagedNote(version);
    return true;
  }

  private renderReport(main:HTMLElement):void {
    if (!this.selectedItem || !this.assessment) return;
    if (!this.readOnly) this.renderValidation(main);
    const preview = this.inspection?.ready ? this.inspection : this.pendingReview;
    let report = preview
      ? reportFromInspection(preview)
      : reportFromAssessment(this.selectedItem.date, this.assessment);
    if (this.inspection || this.validationFailure || this.pendingReview) report = reportWithDailyDiagnostics(report, this.inspection, Boolean(this.pendingReview), this.validationFailure);
    report.commitmentRecords=this.commitments;
    const edit=report.imported?undefined:makeDailyEntryActions(this.plugin,this.selectedItem.date,this.selectedItem.filePath||undefined,undefined,this.displayedSource);
    if(edit&&!this.selectedItem.filePath)main.createEl('button',{text:'Create Daily Form'}).addEventListener('click',edit.create);
    if (preview) {
      if (preview === this.pendingReview) {
        for (const event of report.events) event.pendingReview = true;
      }
      main.createDiv({ cls: 'examined-human-pending-review', text: preview === this.pendingReview
        ? 'Partial review of an unimported Daily Form. Totals use the valid rows shown below.'
        : 'Preview of an unimported Daily Form.' });
    }
    renderDailyAssessmentReport(this.app, main, report, {
      timeGrouping: this.timeGrouping,
      onTimeGroupingChange: (grouping) => { this.timeGrouping = grouping; },
      dayColumnWidth: effectiveDayColumnWidth(this.plugin.settings),
      sessionColors: this.plugin.settings.sessionColors,
      initialScrollHour: this.plugin.settings.initialScrollHour,
      valuationLabel: this.plugin.settings.valuationUnitLabel,
      entryActions:this.selectedItem.filePath&&preview?edit:undefined,
    });
    if(edit&&this.selectedItem.filePath&&!preview) {
      main.createDiv({text:'No trustworthy parsed preview is available. Repair the original Markdown rows before importing.'});
      const actions=main.createDiv({cls:'examined-human-daily-section-actions'});
      for(const section of DAILY_EDIT_SECTIONS)actions.createEl('button',{text:'Edit '+section,attr:{type:'button'}}).addEventListener('click',()=>edit.open(section,{choose:true}));
    }
    if (this.readOnly) main.createEl('p', { cls: 'examined-human-daily-import-guidance', text: 'For imports, please visit the Daily Assessment dashboard.' });
  }

  private renderHeader(): void {
    const header = this.contentEl.createDiv({ cls: 'examined-human-toolbar examined-human-daily-toolbar' });
    const identity = header.createDiv({ cls: 'examined-human-toolbar-identity' });
    identity.createEl('h2', { text: this.getDisplayText() });
    identity.createDiv({
      cls: 'examined-human-toolbar-status',
      text: this.selectedItem
        ? `${moment(this.selectedItem.date, 'YYYY-MM-DD').format('ddd, MMM D, YYYY')} · ${this.statusLabel(this.selectedItem)}`
        : 'Review journal data and safely import historical notes',
    });
    const actions = header.createDiv({ cls: 'examined-human-toolbar-actions' });
    const date = this.selectedDate ?? moment().format('YYYY-MM-DD');
    const onDate = (next: string) => { this.selectedDate = next; void this.refresh(); };
    if (this.readOnly) {
      renderSnippetDateControls(actions, { app: this.app, date, onDate, snippets: () => [] });
      bindRefreshButton(actions.createEl('button', { text: 'Refresh', cls: 'examined-human-toolbar-button' }), () => this.plugin.refreshViews());
      return;
    }
    this.actionButton = actions.createEl('button', { cls: 'examined-human-toolbar-button mod-cta' });
    if (!this.selectedItem || !this.selectedItem.filePath) {
      this.actionButton.setText('Import');
      this.actionButton.disabled = true;
    } else if (this.selectedItem.status === 'imported') {
      this.actionButton.setText('Reimport…');
      this.actionButton.removeClass('mod-cta');
      this.actionButton.addClass('mod-warning');
      this.actionButton.addEventListener('click', () => { void this.handleImport(); });
    } else {
      if (this.selectedItem.temporalState === 'future' || this.selectedItem.temporalState === 'current') {
        this.actionButton.setText('Assessment only');
        this.actionButton.disabled = true;
      } else {
        this.actionButton.setText('Import');
        this.actionButton.addEventListener('click', () => { void this.handleImport(); });
      }
    }
    renderSnippetDateControls(actions, {
      app: this.app, date, onDate,
      snippets: () => this.plugin.settings.dailySnippets,
      onOpen: (section, prefill) => {
        const path = this.selectedItem?.filePath || undefined;
        makeDailyEntryActions(this.plugin, date, path, undefined, this.displayedSource).open(section, { prefill });
      },
    });
    const discoverButton = actions.createEl('button', { text: 'Discover forms', cls: 'examined-human-toolbar-button' });
    discoverButton.addEventListener('click', () => {
      discoverButton.disabled = true;
      discoverButton.setText('Discovering…');
      void this.plugin.discoverFormsWithNotice().finally(() => {
        if (discoverButton.isConnected) { discoverButton.disabled = false; discoverButton.setText('Discover forms'); }
      });
    });
    bindRefreshButton(actions.createEl('button', { text: 'Refresh', cls: 'examined-human-toolbar-button' }), () => this.plugin.refreshViews());
  }

  private renderSidebar(container: HTMLElement): void {
    const sidebar = container.createEl('aside', {
      cls: 'examined-human-daily-sidebar',
      attr: { 'aria-label': 'Daily Notes, newest first' },
    });
    for (const item of this.items) {
      const button = sidebar.createEl('button', {
        cls: [
          'examined-human-daily-date-button',
          `is-${item.temporalState}`,
          item.date === this.selectedDate ? 'is-selected' : '',
        ].join(' '),
        attr: { 'aria-label': `${item.date}, ${this.statusLabel(item)}` },
      });
      button.createSpan({ cls: 'examined-human-daily-date-primary', text: moment(item.date, 'YYYY-MM-DD').format('MMM D, YYYY') });
      button.createSpan({ cls: 'examined-human-daily-date-secondary', text: moment(item.date, 'YYYY-MM-DD').format('dddd') });
      button.addEventListener('click', () => {
        if (item.date === this.selectedDate) return;
        this.selectedDate = item.date;
        this.loggerOutput = null;
        void this.refresh();
      });
    }
  }

  private renderValidation(container: HTMLElement): void {
    const item = this.selectedItem;
    if (!item) return;
    const section = container.createEl('section', { cls: 'examined-human-daily-validation' });
    const heading = section.createDiv({ cls: 'examined-human-daily-section-heading' });
    heading.createEl('h3', { text: 'Import readiness' });
    const badge = heading.createSpan({ cls: 'examined-human-daily-status-badge' });
    if (item.status === 'imported') {
      badge.addClass('is-ready');
      badge.setText('Imported');
      section.createDiv({ text: 'Edit or restore the complete EH Daily Form in its source note, then choose Reimport to preview and confirm replacement. The source form is required even if automatic cleanup previously removed it.', cls: 'examined-human-daily-validation-note' });
    }
    if (this.inspection) {
      badge.addClass(this.inspection.ready ? 'is-ready' : 'is-blocked');
      badge.setText(this.inspection.ready ? item.date>=moment().format('YYYY-MM-DD')?'Valid draft · assessment only':'Ready for confirmation' : 'Needs attention');
      this.renderCompleteness(section, this.inspection);
      this.renderUnresolvedReferences(section);
    }
    if (this.loggerOutput) this.renderCopyableOutput(section, 'Logger output', this.loggerOutput);
  }

  private renderUnresolvedReferences(container: HTMLElement): void {
    const item = this.selectedItem;
    if (!item || item.status === 'imported') return;
    const references = unresolvedReferencesFromErrors(this.inspection?.errors ?? []);
    if (references.length === 0) return;
    const panel = container.createDiv({ cls: 'examined-human-unresolved-references' });
    const heading = panel.createDiv({ cls: 'examined-human-daily-section-heading' });
    heading.createEl('h4', { text: 'Unresolved references' });
    heading.createSpan({
      cls: 'examined-human-daily-section-meta',
      text: `${references.length} to review`,
    });
    panel.createDiv({
      cls: 'examined-human-daily-section-subtitle',
      text: 'Resolve only the names you are ready to decide. A correction is staged in this Daily Note, then validation runs again.',
    });
    const list = panel.createDiv({ cls: 'examined-human-unresolved-list' });
    for (const reference of references) {
      const row = list.createDiv({ cls: 'examined-human-unresolved-item' });
      const text = row.createDiv();
      text.createEl('strong', { text: reference.rawName });
      text.createDiv({
        cls: 'examined-human-unresolved-meta',
        text: `${reference.kind} · ${reference.contexts.join(', ')}`,
      });
      const fix = row.createEl('button', { text: 'Resolve…' });
      fix.addEventListener('click', () => { void this.openReferenceRepair(reference, fix); });
    }
  }

  private async openReferenceRepair(
    reference: ReturnType<typeof unresolvedReferencesFromErrors>[number],
    button: HTMLButtonElement,
  ): Promise<void> {
    try {
      button.disabled = true;
      const catalog = await this.plugin.database.commandCatalog(this.plugin.settings.databasePath);
      openReferenceRepair(this.app, {
        plugin: this.plugin,
        reference,
        catalog,
        onStaged: async () => this.refresh(),
      });
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 10_000);
    } finally {
      button.disabled = false;
    }
  }

  private renderCompleteness(container: HTMLElement, inspection: DailyInspection): void {
    const completeness = inspection.completeness;
    if (!completeness) return;
    const grid = container.createDiv({ cls: 'examined-human-daily-completeness-grid' });
    const counts = [
      ['Sessions', completeness.session_count],
      ['Transactions', completeness.transaction_count],
      ['Exercises', completeness.exercise_count],
      ['Foods', completeness.meal_count],
      ['Milestones', completeness.milestone_count],
    ];
    for (const [label, value] of counts) {
      const card = grid.createDiv({ cls: 'examined-human-daily-mini-stat' });
      card.createSpan({ text: String(label) });
      card.createEl('strong', { text: String(value) });
    }
    const missing = completeness.missing_daily_metrics;
    const metricState = container.createDiv({
      cls: `examined-human-daily-completeness-callout ${missing.length > 0 ? 'is-incomplete' : 'is-complete'}`,
    });
    metricState.createEl('strong', {
      text: missing.length > 0
        ? `${missing.length} empty daily metric cell${missing.length === 1 ? '' : 's'}`
        : 'All daily metric cells are filled',
    });
    if (missing.length > 0) metricState.createDiv({ text: missing.join(', ') });
  }


  private renderCopyableOutput(container: HTMLElement, label: string, output: string): void {
    const block = container.createDiv({ cls: 'examined-human-daily-output-block' });
    const header = block.createDiv({ cls: 'examined-human-daily-output-header' });
    header.createEl('strong', { text: label });
    header.createEl('button', { text: 'Copy', cls: 'examined-human-toolbar-button' }).addEventListener('click', () => {
      void navigator.clipboard.writeText(output)
        .then(() => new Notice('Copied logger output.'))
        .catch(() => new Notice('Could not copy logger output.'));
    });
    const textarea = block.createEl('textarea', { cls: 'examined-human-daily-output', attr: { readonly: 'true', rows: '7' } });
    textarea.value = output;
  }

  private async handleImport(): Promise<void> {
    if (this.readOnly) return;
    const item = this.selectedItem;
    if (!item) return;
    if (item.date >= moment().format('YYYY-MM-DD')) {
      new Notice('Today and future Daily Forms cannot be imported. Wait until the date has ended.', 10_000);
      return;
    }
    this.actionButton?.setText('Validating…');
    const activeButton = this.actionButton;
    if (activeButton) activeButton.disabled = true;
    try {
      const noteFile = this.app.vault.getAbstractFileByPath(item.filePath);
      if (!(noteFile instanceof TFile)) throw new Error(`Daily Note not found: ${item.filePath}`);
      const sourceText = await this.app.vault.read(noteFile);
      const request = dailyRequest(this.plugin.settings, {
        replaceExisting: true,
        noteDate: item.date,
        todayDate: moment().format('YYYY-MM-DD'),
        fileName: item.fileName,
        filePath: item.filePath,
        sourceText,
      });
      const { inspection, partial, failure } = await loadDailyPreview(this.plugin, request);
      if (!inspection) throw new Error(failure ?? 'Daily validation could not complete.');
      this.inspection = inspection;
      this.displayedSource = sourceText;
      this.validationFailure = undefined;
      this.pendingReview = null;
      if (!inspection.ready) {
        if (!inspection.imported) this.pendingReview = partial;
        this.loggerOutput = null;
        this.renderDashboard();
        new Notice('Failed. Look at the errors in the assessment.', 10000);
        return;
      }
      const confirmed = await confirmDailyImport(this.app, {
        title: `${inspection.replacement ? 'Reimport' : 'Import'} daily assessment — ${item.date}`,
        explanation: `Review the complete assessment. Confirmation writes the day with a database backup.${this.plugin.settings.removeFormAfterDailyImport ? ' The exact imported Daily Form will then be removed from the note.' : ''}`,
        confirmLabel: 'Import daily assessment',
        inspection,
        dayColumnWidth: effectiveDayColumnWidth(this.plugin.settings),
        sessionColors: this.plugin.settings.sessionColors,
        initialScrollHour: this.plugin.settings.initialScrollHour,
        valuationLabel: this.plugin.settings.valuationUnitLabel,
      });
      if (!confirmed) return;
      this.actionButton?.setText('Importing…');
      const result = await this.plugin.logger.importHistoricalDaily({ ...request, expectedDatabaseChecksum: inspection.databaseChecksum });
      await this.plugin.markImportedEhFormFileIfComplete(noteFile);
      const cleanup = await this.plugin.removeImportedFormAfterImport(noteFile, 'daily', sourceText);
      this.loggerOutput = [
        `${result.replaced ? 'Replaced the day with' : 'Imported'} ${result.sessionCount} sessions, ${result.transactionCount} transactions, ${result.exerciseCount} exercises, and ${result.foodRowCount} food rows.`,
        `Milestones: ${result.milestoneCount}. Admin events: ${result.adminEventCount}.`,
        cleanup === 'removed' ? 'Source Daily Form removed from the note.' : '',
        ...(result.commitmentSqlNotes ?? []).map(note => {
          const label = { 'no-data': 'no data', invalid: 'invalid result', error: 'query error', timeout: 'timed out' }[note.status];
          return `SQL rule "${note.name}" was not evaluated: ${label}${note.message ? ' (' + note.message + ')' : ''}.`;
        }),
        ...backupMutationOutput(result),
      ].filter(Boolean).join('\n');
      await this.plugin.refreshViews();
      const imported = this.selectedItem?.status === 'imported';
      if (imported) new Notice(result.replaced ? 'Day replaced successfully.' : 'Imported successfully.', 8000);
      else new Notice('Failed. Look at the errors in the assessment.', 10000);
    } catch (error) {
      this.loggerOutput = error instanceof Error ? error.message : String(error);
      this.renderDashboard();
      new Notice('EH Logger could not complete the requested action.', 10000);
    } finally {
      if (activeButton?.isConnected) {
        activeButton.disabled = false;
        activeButton.setText(item.status === 'imported' ? 'Reimport…' : 'Import');
      }
    }
  }

  private statusLabel(item: DailyNoteListItem): string {
    if (item.status === 'imported') return 'Imported';
    if (item.temporalState === 'overdue') return 'Awaiting historical import';
    if (item.temporalState === 'current') return item.sourceState ? 'Today · projected' : 'Today';
    return item.sourceState ? 'Future · projected' : 'Future';
  }

  private renderError(error: unknown): void {
    const panel = this.contentEl.createDiv({ cls: 'examined-human-error-panel' });
    panel.createEl('h3', { text: 'Could not open Daily Assessment' });
    panel.createDiv({ text: error instanceof Error ? error.message : String(error) });
  }


}
