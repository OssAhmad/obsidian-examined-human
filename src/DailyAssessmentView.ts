import { ReadingView } from './refresh/reading-view.ts';
import { moment, Notice, TFile, WorkspaceLeaf } from 'obsidian';
import type { FormWorkflowServices } from './plugin-services.ts';
import { buildDailyNoteList, type DailyNoteListItem } from './daily-note-index.ts';
import { confirmMealImport } from './MealImportConfirmationModal.ts';
import { confirmDailyImport } from './DailyImportConfirmationModal.ts';
import { renderDailyReplacementWarning } from './DailyReplacementWarning.ts';
import type { DailyAssessmentQueryResult } from './read-models/daily.ts';
import type { DailyInspection } from './logger/daily-note.ts';
import type { MealInspection } from './logger/meals.ts';
import type { DailyTimeGrouping } from './daily-time.ts';
import { backupMutationOutput } from './logger/service.ts';
import { openReferenceRepair } from './CommandForms.ts';
import { unresolvedReferencesFromErrors } from './unresolved-references.ts';
import { isIsoDate } from './domain/date.ts';
import { makeDailyEntryActions, DAILY_EDIT_SECTIONS } from './daily-entry-ui.ts';
import { loadCommitmentPortfolio } from './commitments/presentation.ts';
import type { CommitmentRecord } from './read-models/commitment-progress.ts';
import {
  renderDailyAssessmentReport,
  reportFromAssessment,
  reportFromInspection,
} from './DailyAssessmentReport.ts';

export const EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE = 'examined-human-daily-assessment';
export const DAILY_LOG_VIEW_TYPE = 'examined-human-daily-log';


function formatDecimal(value: number): string {
  return value.toFixed(2);
}

export class DailyAssessmentView extends ReadingView {
  private selectedDate: string | null = null;
  private timeGrouping: DailyTimeGrouping = 'engagement';
  private items: DailyNoteListItem[] = [];
  private selectedItem: DailyNoteListItem | null = null;
  private assessment: DailyAssessmentQueryResult | null = null;
  private inspection: DailyInspection | null = null;
  private pendingReview: DailyInspection | null = null;
  private mealInspection: MealInspection | null = null;
  private standaloneMealInspection: MealInspection | null = null;
  private loggerOutput: string | null = null;
  private renderGeneration = 0;
  private actionButton: HTMLButtonElement | null = null;
  private commitments:CommitmentRecord[]=[];
  private displayedSource: string | undefined;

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
    this.stopReadingUpdates();
    this.contentEl.empty();
  }

  protected async refreshContent(): Promise<void> {
    const generation = ++this.renderGeneration;
    this.contentEl.empty();
    this.contentEl.addClass('examined-human-daily-view');
    this.contentEl.createDiv({ cls: 'examined-human-loading', text: 'Loading Daily Assessment…' });
    try {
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
      this.mealInspection = null;
      this.standaloneMealInspection = null;
      if (this.selectedItem && this.selectedItem.status !== 'imported') {
        const noteFile = this.app.vault.getAbstractFileByPath(this.selectedItem.filePath);
        if (noteFile instanceof TFile) {
          const sourceText = await this.app.vault.read(noteFile);
          this.displayedSource = sourceText;
          const thresholds = {
            mealCalorieLimitKcal: this.plugin.settings.mealCalorieLimitKcal,
            dailyCalorieLimitKcal: this.plugin.settings.dailyCalorieLimitKcal,
            minimumProteinG: this.plugin.settings.minimumProteinG,
          };
          const request = {
            databasePath: this.plugin.settings.databasePath,
            noteDate: this.selectedItem.date,
            todayDate: today,
            fileName: this.selectedItem.fileName,
            filePath: this.selectedItem.filePath,
            sourceText,
            replaceExisting: true,
            nutritionThresholds: thresholds,
            valuationLabel: this.plugin.settings.valuationUnitLabel,
            valuationReferenceUnit: this.plugin.settings.valuationReferenceUnit,
            sleepDayBoundaryHour: this.plugin.settings.sleepDayBoundaryHour,
          };
          try {
            this.standaloneMealInspection = await this.plugin.logger.inspectMeals(request);
            this.inspection = await this.plugin.logger.inspectDaily(request);
            // The full Daily inspection stages Admin Events in its disposable
            // database before resolving foods and engagements. Its Meals result
            // is therefore authoritative for the Daily assessment preview.
            this.mealInspection = this.inspection.mealInspection;
          } catch (error) {
            this.mealInspection = this.standaloneMealInspection;
            this.loggerOutput = error instanceof Error ? error.message : String(error);
          }
          if (!this.inspection?.ready) this.pendingReview = await this.plugin.database.reviewDaily(request);
        }
      }
      try{this.commitments=this.selectedDate?await loadCommitmentPortfolio(this.app,this.plugin,this.selectedDate,this.selectedDate,today):[];}
      catch{this.commitments=[];}
      if (generation !== this.renderGeneration) return;
      this.renderDashboard();
    } catch (error) {
      if (generation !== this.renderGeneration) return;
      this.contentEl.empty();
      this.renderError(error);
    }
  }

  private renderDashboard(): void {
    this.contentEl.empty();
    this.contentEl.addClass('examined-human-daily-view');
    this.renderHeader();
    if (!this.selectedItem || !this.assessment) {
      this.contentEl.createDiv({ cls: 'examined-human-daily-empty', text: 'No EH Daily Notes were found.' });
      return;
    }
    const body = this.contentEl.createDiv({ cls: 'examined-human-daily-layout' });
    this.renderSidebar(body);
    const main = body.createEl('main', { cls: 'examined-human-daily-main' });
    if (!this.readOnly) this.renderValidation(main);
    const preview = this.inspection?.ready ? this.inspection : this.pendingReview;
    const report = preview
      ? reportFromInspection(preview)
      : reportFromAssessment(this.selectedItem.date, this.assessment);
    report.commitmentRecords=this.commitments;
    const edit=report.imported?undefined:makeDailyEntryActions(this.plugin,this.selectedItem.date,this.selectedItem.filePath||undefined,undefined,this.displayedSource);
    if(edit&&!this.selectedItem.filePath)main.createEl('button',{text:'Create Daily Form'}).addEventListener('click',edit.create);
    if (preview) {
      report.errors = [];
      report.warnings = [];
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
      dayColumnWidth: this.plugin.settings.dayColumnWidth,
      sessionColors: this.plugin.settings.sessionColors,
      initialScrollHour: this.plugin.settings.initialScrollHour,
      valuationLabel: this.plugin.settings.valuationUnitLabel,
      entryActions:this.selectedItem.filePath&&preview?edit:undefined,
    });
    if(edit&&this.selectedItem.filePath&&!preview) {
      main.createDiv({text:'No trustworthy parsed preview is available. Repair the original Markdown rows before importing.'});
      for(const section of DAILY_EDIT_SECTIONS)main.createEl('button',{text:'Edit '+section}).addEventListener('click',()=>edit.open(section,{choose:true}));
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
    const dateInput=actions.createEl('input',{type:'date',value:this.selectedDate??'',attr:{'aria-label':'Daily Assessment date'}});
    dateInput.addEventListener('change',()=>{if(isIsoDate(dateInput.value)){this.selectedDate=dateInput.value;void this.refresh();}});
    if (this.readOnly) {
      actions.createEl('button', { text: 'Refresh', cls: 'examined-human-toolbar-button' })
        .addEventListener('click', () => { void this.plugin.refreshViews(); });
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
    const discoverButton = actions.createEl('button', { text: 'Discover forms', cls: 'examined-human-toolbar-button' });
    discoverButton.addEventListener('click', () => {
      discoverButton.disabled = true;
      discoverButton.setText('Discovering…');
      void this.plugin.discoverFormsWithNotice().finally(() => {
        if (discoverButton.isConnected) { discoverButton.disabled = false; discoverButton.setText('Discover forms'); }
      });
    });
    actions.createEl('button', { text: 'Refresh', cls: 'examined-human-toolbar-button' })
      .addEventListener('click', () => { void this.plugin.refreshViews(); });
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
      renderDailyReplacementWarning(section, this.inspection?.replacement ?? { date: item.date, records: {} });
      section.createDiv({ text: 'Edit or restore the complete EH Daily Form in its source note, then choose Reimport to preview and confirm replacement. The source form is required even if automatic cleanup previously removed it.', cls: 'examined-human-daily-validation-note' });
    }
    if (this.inspection) {
      badge.addClass(this.inspection.ready ? 'is-ready' : 'is-blocked');
      badge.setText(this.inspection.ready ? item.date>=moment().format('YYYY-MM-DD')?'Valid draft · assessment only':'Ready for confirmation' : 'Needs attention');
      this.renderCompleteness(section, this.inspection);
      this.renderUnresolvedReferences(section);
      if (this.inspection.warnings.length > 0) {
        this.renderMessageList(section, 'Warnings', this.inspection.warnings, 'is-warning');
      }
      if (this.inspection.errors.length > 0) {
        this.renderCopyableOutput(section, 'Validation errors', this.inspection.errors.join('\n\n'));
      }
    }
    this.renderNativeMeals(section, item);
    if (this.loggerOutput) this.renderCopyableOutput(section, 'Logger output', this.loggerOutput);
  }

  private renderUnresolvedReferences(container: HTMLElement): void {
    const item = this.selectedItem;
    if (!item || item.status === 'imported') return;
    const references = unresolvedReferencesFromErrors([
      ...(this.inspection?.errors ?? []),
      ...(this.inspection ? [] : (this.mealInspection?.errors ?? [])),
    ]);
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
        preferredTarget: this.selectedItem?.status === 'imported' ? null : this.selectedItem,
        onStaged: async () => this.refresh(),
      });
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 10_000);
    } finally {
      button.disabled = false;
    }
  }

  private renderNativeMeals(container: HTMLElement, item: DailyNoteListItem): void {
    const block = container.createDiv({ cls: 'examined-human-native-meals' });
    const heading = block.createDiv({ cls: 'examined-human-daily-section-heading' });
    heading.createEl('h4', { text: 'Native Meals' });
    const component = this.assessment?.mealImport ?? null;
    const state = heading.createSpan({ cls: 'examined-human-daily-status-badge' });
    if (item.status === 'imported' || component?.lifecycleState === 'finalized') {
      state.addClass('is-ready');
      state.setText('Finalized');
      block.createDiv({
        cls: 'examined-human-daily-validation-note',
        text: item.status === 'imported'
          ? 'Meals-only edits are disabled. Reimport the complete Daily Form to replace this day, including its Meals.'
          : 'Historical Meals are finalized. Complete the first Daily import with matching Meals before using full-day reimport.',
      });
      return;
    }

    const inspection = this.mealInspection;
    if (!inspection) {
      state.addClass('is-blocked');
      state.setText('Unavailable');
      block.createDiv({ cls: 'examined-human-daily-validation-note', text: 'The selected Daily Note could not be read.' });
      return;
    }

    const requiresDailyImport = inspection.ready && this.standaloneMealInspection?.ready === false;
    state.addClass(inspection.ready ? 'is-ready' : 'is-blocked');
    state.setText(requiresDailyImport
      ? 'Included in Daily import'
      : component ? 'Ephemeral · replaceable' : inspection.ready ? 'Ready' : 'Needs attention');
    block.createDiv({
      cls: 'examined-human-daily-section-subtitle',
      text: 'Parsed and validated inside Obsidian on desktop and mobile. All recorded foods contribute to nutritional totals.',
    });
    const grid = block.createDiv({ cls: 'examined-human-daily-completeness-grid' });
    const values = [
      ['Foods', inspection.foodRowCount],
      ['Calories', inspection.nutrition.dailyCaloriesKcal == null ? '—' : formatDecimal(inspection.nutrition.dailyCaloriesKcal)],
      ['Protein', inspection.nutrition.proteinG == null ? '—' : `${formatDecimal(inspection.nutrition.proteinG)} g`],
    ];
    for (const [label, value] of values) {
      const card = grid.createDiv({ cls: 'examined-human-daily-mini-stat' });
      card.createSpan({ text: String(label) });
      card.createEl('strong', { text: String(value) });
    }
    if (inspection.warnings.length > 0) {
      this.renderMessageList(block, 'Meals warnings', inspection.warnings, 'is-warning');
    }
    if (inspection.errors.length > 0) {
      this.renderMessageList(block, 'Meals blockers', inspection.errors, 'is-error');
    }
    const actions = block.createDiv({ cls: 'examined-human-native-meals-actions' });
    const button = actions.createEl('button', {
      cls: 'mod-cta',
      text: requiresDailyImport ? 'Import Daily first' : component ? 'Replace Meals' : 'Import Meals',
    });
    button.disabled = !inspection.ready || requiresDailyImport || this.plugin.logger.isRunning;
    button.addEventListener('click', () => { void this.handleNativeMealImport(); });
    if (requiresDailyImport) {
      actions.createSpan({
        cls: 'examined-human-daily-validation-note',
        text: 'These meals use a food or alias created by this form. The full Daily import commits the Admin Event before importing Meals.',
      });
    }
    if (component) {
      actions.createSpan({
        cls: 'examined-human-daily-validation-note',
        text: `Last written by v${component.pluginVersion} · ${component.rowCount} food row${component.rowCount === 1 ? '' : 's'}`,
      });
      if (item.status === 'needs-import' && component.lifecycleState === 'ephemeral') {
        actions.createSpan({
          cls: 'examined-human-daily-validation-note',
          text: 'This replacement finalizes the completed historical Meals component.',
        });
      }
    } else if (item.status === 'needs-import') {
      actions.createSpan({
        cls: 'examined-human-daily-validation-note',
        text: 'First import finalizes this historical Meals component.',
      });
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

  private renderMessageList(container: HTMLElement, label: string, messages: string[], className: string): void {
    const callout = container.createDiv({ cls: `examined-human-daily-validation-callout ${className}` });
    callout.createEl('strong', { text: label });
    const list = callout.createEl('ul');
    for (const message of messages) list.createEl('li', { text: message });
  }

  private renderCopyableOutput(container: HTMLElement, label: string, output: string): void {
    const block = container.createDiv({ cls: 'examined-human-daily-output-block' });
    const header = block.createDiv({ cls: 'examined-human-daily-output-header' });
    header.createEl('strong', { text: label });
    header.createEl('button', { text: 'Copy', cls: 'examined-human-toolbar-button' }).addEventListener('click', () => {
      void navigator.clipboard.writeText(output).then(() => new Notice('Copied logger output.'));
    });
    const textarea = block.createEl('textarea', { cls: 'examined-human-daily-output', attr: { readonly: 'true', rows: '7' } });
    textarea.value = output;
  }

  private async handleNativeMealImport(): Promise<void> {
    if (this.readOnly) return;
    const item = this.selectedItem;
    if (!item || item.status === 'imported') return;
    if (item.status === 'needs-import'
      && this.assessment?.mealImport?.lifecycleState === 'finalized') {
      new Notice(`Meals for historical date ${item.date} were already imported.`, 8000);
      return;
    }
    const noteFile = this.app.vault.getAbstractFileByPath(item.filePath);
    if (!(noteFile instanceof TFile)) {
      new Notice(`Daily Note not found: ${item.filePath}`, 8000);
      return;
    }

    try {
      const sourceText = await this.app.vault.read(noteFile);
      const inspection = await this.plugin.logger.inspectMeals({
        databasePath: this.plugin.settings.databasePath,
        sourceText,
        nutritionThresholds: {
          mealCalorieLimitKcal: this.plugin.settings.mealCalorieLimitKcal,
          dailyCalorieLimitKcal: this.plugin.settings.dailyCalorieLimitKcal,
          minimumProteinG: this.plugin.settings.minimumProteinG,
        },
      });
      this.mealInspection = inspection;
      if (!inspection.ready) {
        this.renderDashboard();
        new Notice('Meals validation failed. Review the blockers before importing.', 10000);
        return;
      }
      const confirmed = await confirmMealImport(this.app, {
        date: item.date,
        historical: item.status === 'needs-import',
        replacing: this.assessment?.mealImport != null,
        inspection,
      });
      if (!confirmed) return;

      const result = await this.plugin.logger.importMeals({
        databasePath: this.plugin.settings.databasePath,
        noteDate: item.date,
        todayDate: moment().format('YYYY-MM-DD'),
        sourceFilePath: item.filePath,
        sourceText,
        inspection,
      });
      this.loggerOutput = [
        `${result.replaced ? 'Replaced' : 'Imported'} ${result.foodRowCount} food row${result.foodRowCount === 1 ? '' : 's'} across ${result.mealEventCount} meal events.`,
        `Lifecycle: ${result.lifecycleState}.`,
        ...backupMutationOutput(result),
      ].join('\n');
      await this.refresh();
      new Notice(
        `${result.replaced ? 'Meals replaced' : 'Meals imported'} for ${item.date}. ${result.backupPath ? 'Backup created.' : 'No backup was needed for this ephemeral write.'}`,
        8000,
      );
    } catch (error) {
      this.loggerOutput = error instanceof Error ? error.message : String(error);
      this.renderDashboard();
      new Notice('Native Meals import did not complete. No unverified write was kept.', 10000);
    }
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
      const request = {
        databasePath: this.plugin.settings.databasePath,
        replaceExisting: true,
        noteDate: item.date,
        todayDate: moment().format('YYYY-MM-DD'),
        fileName: item.fileName,
        filePath: item.filePath,
        sourceText,
        nutritionThresholds: {
          mealCalorieLimitKcal: this.plugin.settings.mealCalorieLimitKcal,
          dailyCalorieLimitKcal: this.plugin.settings.dailyCalorieLimitKcal,
          minimumProteinG: this.plugin.settings.minimumProteinG,
        },
        valuationLabel: this.plugin.settings.valuationUnitLabel,
        valuationReferenceUnit: this.plugin.settings.valuationReferenceUnit,
        sleepDayBoundaryHour: this.plugin.settings.sleepDayBoundaryHour,
      };
      const inspection = await this.plugin.logger.inspectDaily(request);
      this.inspection = inspection;
      if (!inspection.ready) {
        this.loggerOutput = inspection.errors.join('\n\n');
        this.renderDashboard();
        new Notice('Failed. Look at the errors in the assessment.', 10000);
        return;
      }
      const confirmed = await confirmDailyImport(this.app, {
        title: `${inspection.replacement ? 'Reimport' : 'Import'} daily assessment — ${item.date}`,
        explanation: `Review the complete assessment. Confirmation writes the day with a database backup.${this.plugin.settings.removeFormAfterDailyImport ? ' The exact imported Daily Form will then be removed from the note.' : ''}`,
        confirmLabel: 'Import daily assessment',
        inspection,
        dayColumnWidth: this.plugin.settings.dayColumnWidth,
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
