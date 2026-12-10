import { ReadingView } from '../refresh/reading-view.ts';
import { bindRefreshButton } from '../refresh/refresh-button.ts';
import { moment, Notice, TFile, WorkspaceLeaf } from 'obsidian';
import type { DraftCommitmentChange, FormWorkflowServices } from '../plugin-services.ts';
import { captureScrollState, restoreScrollState } from '../refresh/scroll-state.ts';
import { buildDailyNoteList, type DailyNoteListItem } from './daily-note-index.ts';
import type { DailyAssessmentQueryResult } from '../read-models/daily.ts';
import type { DirectDailyContext } from '../logger/daily-direct.ts';
import type { DailyDraftDisplay } from '../logger/service.ts';
import type { DailyInspection } from '../logger/daily-note.ts';
import type { DailyTimeGrouping } from './daily-time.ts';
import { openReferenceRepair } from '../commands/CommandForms.ts';
import { unresolvedReferencesFromErrors } from '../commands/unresolved-references.ts';
import { addIsoDays, isIsoDate } from '../domain/date.ts';
import { makeDailyEntryActions, DAILY_EDIT_SECTIONS } from './daily-entry-ui.ts';
import { BulkDailyEditModal } from './BulkDailyEditModal.ts';
import { dailyRequest } from './request.ts';
import { renderSnippetDateControls } from './snippet-ui.ts';
import { loadDailyCommitments, loadDailyPreview } from '../reports/assessment-loaders.ts';
import type { CommitmentRecord } from '../read-models/commitment-progress.ts';
import { matchingConfirmationRows } from '../commitments/manual-interaction.ts';
import { captureCommitmentFeedback, patchRenderedCommitments, restoreCommitmentFeedback } from '../commitments/presentation.ts';
import {
  effectiveDayColumnWidth,
  renderDailyAssessmentReport,
  renderDraftConfirmations,
  reportFromAssessment,
  reportFromInspection,
  reportWithDailyDiagnostics,
} from './DailyAssessmentReport.ts';

export const EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE = 'examined-human-daily-assessment';
export const DAILY_LOG_VIEW_TYPE = 'examined-human-daily-log';

const DATE_PAGE_SIZE = 35;
const FIRST_DATE = '0001-01-01';

export function dailySidebarPage(latest: string, count = DATE_PAGE_SIZE): string[] {
  const dates: string[] = [];
  for (let date = latest; dates.length < count && date >= FIRST_DATE; date = addIsoDays(date, -1)) {
    dates.push(date);
    if (date === FIRST_DATE) break;
  }
  return dates;
}

export function dailySidebarState(date: string, today: string, validated: boolean): 'imported' | 'overdue' | 'current' | 'future' {
  if (date > today) return 'future';
  if (validated) return 'imported';
  return date === today ? 'current' : 'overdue';
}


export class DailyAssessmentView extends ReadingView {
  private selectedDate: string | null = null;
  private timeGrouping: DailyTimeGrouping = 'engagement';
  private items: DailyNoteListItem[] = [];
  private validatedDates?: Set<string>;
  private futureDraftDates: string[] = [];
  private selectedItem: DailyNoteListItem | null = null;
  private assessment: DailyAssessmentQueryResult | null = null;
  private inspection: DailyInspection | null = null;
  private pendingReview: DailyInspection | null = null;
  private validationFailure: string | undefined;
  private loggerOutput: string | null = null;
  private renderGeneration = 0;
  private commitments:CommitmentRecord[]=[];
  private displayedSource: string | undefined;
  private reportMain: HTMLElement | null = null;
  private stagedGeneration = 0;
  private editor: (DirectDailyContext & { checksum: string; display?: DailyDraftDisplay }) | null = null;
  private draftDisplayFailure: string | null = null;
  private dayErrors: {date:string; checksum:string; messages:string[]} | null = null;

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
      let draftDisplayFailure:string|null=null;
      const date=this.selectedDate;
      const draftReader = typeof (this.plugin.database as Partial<{ readDailyEditor: unknown }>).readDailyEditor === 'function'
        ? this.plugin.database
        : this.plugin.logger;
      const draftRequest = date ? dailyRequest(this.plugin.settings,{
        noteDate:date,todayDate:today,fileName:date,filePath:'@eh/days/'+date,
      }) : null;
      const editor = !this.readOnly && date && draftRequest && (!this.selectedItem?.filePath||this.selectedItem.status==='imported') && draftReader
        ? await draftReader.readDailyEditor(this.plugin.settings.databasePath,date,draftRequest).catch(async(error:unknown)=>{
          draftDisplayFailure=error instanceof Error?error.message:String(error);
          return draftReader.readDailyEditor(this.plugin.settings.databasePath,date).catch(()=>null);
        })
        : null;
      if(generation!==this.renderGeneration)return;
      this.editor=editor;
      this.draftDisplayFailure=draftDisplayFailure;
      // The pinned dates belong to the database, not to the selected note.
      const sidebarReader = typeof (this.plugin.database as Partial<{ readDailySidebarDates: unknown }>).readDailySidebarDates === 'function'
        ? this.plugin.database
        : this.plugin.logger;
      const sidebarDates = !this.readOnly && sidebarReader
        ? await sidebarReader.readDailySidebarDates(this.plugin.settings.databasePath,today).catch(() => null)
        : null;
      this.validatedDates = sidebarDates ? new Set(sidebarDates.validated) : undefined;
      this.futureDraftDates = sidebarDates?.futureDrafts ?? [];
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

  /** Re-read the selected DB draft without tearing down the header, sidebar, or scroll. */
  async refreshDirectDraft(date:string,records:CommitmentRecord[]):Promise<boolean>{
    if(this.readOnly)return false;
    const generation=this.renderGeneration;
    const today=moment().format('YYYY-MM-DD');
    const settings=this.plugin.settings;
    const sidebarReader=typeof (this.plugin.database as Partial<{readDailySidebarDates:unknown}>).readDailySidebarDates==='function'
      ? this.plugin.database : this.plugin.logger;
    const sidebarDates=sidebarReader
      ? await sidebarReader.readDailySidebarDates(settings.databasePath,today).catch(()=>null)
      : null;
    if(generation!==this.renderGeneration)return false;
    if(sidebarDates){
      this.validatedDates=new Set(sidebarDates.validated);
      this.futureDraftDates=sidebarDates.futureDrafts;
      for(const button of Array.from(this.contentEl.querySelectorAll<HTMLButtonElement>('.examined-human-daily-date-button'))){
        const btnDate=/^(\d{4}-\d{2}-\d{2})/.exec(button.getAttribute('aria-label')??'')?.[1];
        if(btnDate)this.styleDateButton(button,btnDate,today,this.validatedDates.has(btnDate),btnDate>today&&this.futureDraftDates.includes(btnDate));
      }
    }
    const main=this.reportMain;
    if(!main?.isConnected||this.selectedDate!==date)return true;
    const draftReader=typeof (this.plugin.database as Partial<{readDailyEditor:unknown}>).readDailyEditor==='function'
      ? this.plugin.database : this.plugin.logger;
    const request=dailyRequest(settings,{noteDate:date,todayDate:today,fileName:date,filePath:'@eh/days/'+date});
    const [editor,assessment]=await Promise.all([
      draftReader.readDailyEditor(settings.databasePath,date,request).catch(()=>null),
      this.plugin.database.dailyAssessment(settings.databasePath,date,today,
        {label:settings.valuationUnitLabel,referenceUnit:settings.valuationReferenceUnit},settings.sleepDayBoundaryHour),
    ]);
    if(generation!==this.renderGeneration||this.selectedDate!==date||!main.isConnected)return false;
    this.editor=editor;
    this.assessment=assessment;
    if(this.selectedItem){
      this.selectedItem={
        ...this.selectedItem,
        status:assessment.imported?'imported':'needs-import',
        temporalState:assessment.imported?'imported':date<today?'overdue':date===today?'current':'future',
      };
    }
    this.commitments=records;
    const scroll=captureScrollState(this.contentEl);
    const before=captureCommitmentFeedback(main);
    main.empty();
    this.renderReport(main);
    restoreCommitmentFeedback(main,before);
    const validate=this.contentEl.querySelector<HTMLButtonElement>('.eh-daily-validate-button');
    if(validate)validate.disabled=(!editor||editor.validated||date>today);
    if(this.selectedItem)this.contentEl.querySelector<HTMLElement>('.examined-human-toolbar-status')
      ?.setText(`${moment(date,'YYYY-MM-DD').format('ddd, MMM D, YYYY')} · ${this.statusLabel(this.selectedItem)}`);
    for(const button of Array.from(this.contentEl.querySelectorAll<HTMLButtonElement>('.examined-human-daily-date-button'))){
      if(button.getAttribute('aria-current')==='date'&&editor)this.styleDateButton(button,date,today,editor.validated,date>today&&editor.hasDrafts);
    }
    restoreScrollState(this.contentEl,scroll);
    window.requestAnimationFrame(()=>{if(generation===this.renderGeneration)restoreScrollState(this.contentEl,scroll);});
    return true;
  }

  /** Re-read the selected draft without replacing its timeline or checkbox. */
  async refreshManualDraft(date:string,records:CommitmentRecord[]):Promise<void>{
    const main=this.reportMain;
    if(this.readOnly||!main?.isConnected||!this.editor||this.selectedDate!==date)return;
    const generation=this.renderGeneration;
    const today=moment().format('YYYY-MM-DD');
    const settings=this.plugin.settings;
    const draftReader = typeof (this.plugin.database as Partial<{ readDailyEditor: unknown }>).readDailyEditor === 'function'
      ? this.plugin.database
      : this.plugin.logger;
    const editor=await draftReader.readDailyEditor(settings.databasePath,date,dailyRequest(settings,{
      noteDate:date,todayDate:today,fileName:date,filePath:'@eh/days/'+date,
    }));
    if(generation!==this.renderGeneration||this.selectedDate!==date||!main.isConnected)return;
    this.editor=editor;
    this.draftDisplayFailure=null;
    const byId=new Map(records.map(record=>[record.id,record]));
    this.commitments=this.commitments.map(record=>byId.get(record.id)??record);
    const edit=makeDailyEntryActions(this.plugin,date);
    const pending=main.querySelector<HTMLElement>('.eh-daily-draft-issues');
    const issues=pending??main.createDiv({cls:'eh-daily-draft-issues'});
    this.renderDraftIssues(issues,date,edit);
    if(!pending&&issues.isConnected)main.prepend(issues);
    const confirmations=main.querySelector<HTMLElement>('.eh-daily-draft-confirmations');
    if(confirmations)renderDraftConfirmations(confirmations,editor.display?.confirmations,this.commitments,edit);
    patchRenderedCommitments(main,records.length?records:this.commitments);

    if(date>today){
      this.futureDraftDates=this.futureDraftDates.filter(value=>value!==date);
      if(editor.hasDrafts)this.futureDraftDates.push(date);
      this.futureDraftDates.sort();
    }else{
      this.validatedDates??=new Set(this.items.filter(item=>item.status==='imported').map(item=>item.date));
      if(editor.validated)this.validatedDates.add(date);
      else this.validatedDates.delete(date);
    }
    const validate=this.contentEl.querySelector<HTMLButtonElement>('.eh-daily-validate-button');
    if(validate)validate.disabled=editor.validated||date>today;
    if(this.selectedItem)this.contentEl.querySelector<HTMLElement>('.examined-human-toolbar-status')
      ?.setText(`${moment(date,'YYYY-MM-DD').format('ddd, MMM D, YYYY')} · ${this.statusLabel(this.selectedItem)}`);
    for(const button of Array.from(this.contentEl.querySelectorAll<HTMLButtonElement>('.examined-human-daily-date-button'))){
      if(button.getAttribute('aria-current')==='date')this.styleDateButton(button,date,today,editor.validated,date>today&&editor.hasDrafts);
    }
  }

  private renderDraftIssues(host:HTMLElement,date:string,edit?:ReturnType<typeof makeDailyEntryActions>):void{
    host.empty();
    const draft=this.editor?.display;
    if (this.dayErrors?.date === date && this.dayErrors.checksum===this.editor?.checksum) {
      const errors = host.createDiv({cls:'examined-human-daily-validation-callout is-warning', attr:{role:'alert'}});
      errors.createEl('strong',{text:'Day not validated'});
      const list=errors.createEl('ul');
      for(const error of this.dayErrors.messages)list.createEl('li',{text:error});
    }
    if(this.editor?.hasDrafts && edit) {
      const issues=draft?.issues??DAILY_EDIT_SECTIONS.flatMap(section=>
        this.editor?.sections[section].filter(row=>row.draft).map(row=>({...row,section,message:'Preview unavailable.'}))??[]);
      if(this.draftDisplayFailure)host.createDiv({text:this.draftDisplayFailure,cls:'examined-human-daily-validation-callout is-warning'});
      if(issues.length){
        const pending=host.createEl('section',{cls:'examined-human-daily-validation'});
        pending.createEl('h3',{text:'Needs attention'});
        for(const issue of issues){
          const row=pending.createDiv();
          row.createEl('button',{text:issue.section+(issue.text?' · '+issue.text:''),cls:'eh-entry-row-choice',attr:{type:'button'}})
            .addEventListener('click',()=>issue.section==='Daily Metrics'?edit.openMetrics():edit.open(issue.section,{rowKey:issue.key,choose:!issue.key}));
          row.createDiv({text:issue.message,cls:'examined-human-daily-validation-note'});
        }
      }
    }

    if(!host.children.length)host.remove();
  }

  private renderReport(main:HTMLElement):void {
    if (!this.selectedItem || !this.assessment) return;
    if (!this.readOnly && (this.inspection || this.validationFailure)) this.renderValidation(main);
    const preview = this.inspection?.ready ? this.inspection : this.pendingReview;
    const draft=this.editor?.display;
    const renderedInspection=preview??draft?.inspection;
    let report = renderedInspection
      ? reportFromInspection(renderedInspection)
      : reportFromAssessment(this.selectedItem.date, draft?.assessment??this.assessment);
    if(draft) {
      // The local preview must not hide valid rows behind full-day blockers.
      report={...report,errors:[],warnings:[],validationChecked:false,imported:false,commitmentResults:undefined,
        draftConfirmations:draft.confirmations};
      for(const event of report.events) {
        const key=draft.keys.Sessions?.[event.id];
        if(draft.inspection||key)event.pendingReview=true;
      }
    }
    if (this.inspection || this.validationFailure || this.pendingReview) report = reportWithDailyDiagnostics(report, this.inspection, Boolean(this.pendingReview), this.validationFailure);
    report.commitmentRecords=this.commitments;
    const edit=!this.readOnly
      ? makeDailyEntryActions(this.plugin,this.selectedItem.date,preview?this.selectedItem.filePath||undefined:undefined,undefined,preview?this.displayedSource:undefined)
      : undefined;
    this.renderDraftIssues(main.createDiv({cls:'eh-daily-draft-issues'}),this.selectedItem.date,edit);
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
      entryActions:edit,
      manualStatus:!preview&&edit?(record=>{
        const editor=this.editor;
        if(!editor)return undefined;
        const matching=matchingConfirmationRows(editor.sections.Commitments,record.id,record.name);
        const draft=matching.some(row=>row.draft&&editor.display?.confirmations.some(saved=>saved.key===row.key));
        return {checked:draft||matching.some(row=>!row.draft),draft};
      }):undefined,
      draftKeys:draft?.keys,
      inspectionOrdinals: Boolean(draft?.inspection),
    });
    if(edit&&this.selectedItem.filePath&&!preview) {
      main.createDiv({text:'No trustworthy parsed preview is available. Repair the original Markdown rows before importing.'});
      const actions=main.createDiv({cls:'examined-human-daily-section-actions'});
      for(const section of DAILY_EDIT_SECTIONS)actions.createEl('button',{text:'Edit '+section,attr:{type:'button'}}).addEventListener('click',()=>edit.open(section,{choose:true}));
    }
    if (this.readOnly) main.createEl('p', { cls: 'examined-human-daily-import-guidance', text: 'Import is optional: use Import Daily Form from Current Note.' });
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
    const validate = actions.createEl('button', { text: 'Validate Day', cls: 'examined-human-toolbar-button eh-daily-validate-button' });
    validate.disabled=(!this.editor || this.editor.validated || date>moment().format('YYYY-MM-DD'));
    const validateNow=()=>{
      const editor=this.editor;
      if(!editor)return;
      validate.disabled=true;
      const settings=this.plugin.settings;
      void this.plugin.logger.validateDailyDay(settings.databasePath, editor.checksum, date, moment().format('YYYY-MM-DD'), {
        mealCalorieLimitKcal:settings.mealCalorieLimitKcal, dailyCalorieLimitKcal:settings.dailyCalorieLimitKcal, minimumProteinG:settings.minimumProteinG,
      }, settings.valuationReferenceUnit,settings.sleepDayBoundaryHour).then(async()=>{
        this.dayErrors=null;
        await this.plugin.refreshViews();
        new Notice('Day validated.');
      }).catch(async(error:unknown)=>{
        const message=error instanceof Error?error.message:String(error);
        this.dayErrors={date,checksum:editor.checksum,messages:message.split('\n').filter(Boolean)};
        if(this.selectedDate===date)await this.refresh();
      });
    };
    validate.addEventListener('click',()=>{
      if(!this.editor?.hasMarkdownDraft || !this.assessment?.imported) {validateNow();return;}
      if(actions.querySelector('.eh-validate-replacement'))return;
      const warning=actions.createDiv({cls:'eh-validate-replacement examined-human-daily-validation-callout is-warning',attr:{role:'alert'}});
      warning.createEl('p',{text:'This Markdown draft will replace finalized entries for '+date+'. Entries omitted from the draft will be removed. Review before continuing.'});
      warning.createEl('button',{text:'Cancel'}).addEventListener('click',()=>warning.remove());
      warning.createEl('button',{text:'Validate and replace',cls:'mod-warning'}).addEventListener('click',()=>{warning.remove();validateNow();});
    });
    const importButton = actions.createEl('button', { text: 'Import Daily Form', cls: 'examined-human-toolbar-button' });
    importButton.addEventListener('click', () => { void this.plugin.previewDailyMarkdown().then(date=>{if(date){this.selectedDate=date;void this.refresh();}}); });
     renderSnippetDateControls(actions, {
      app: this.app, date, onDate,
      snippets: () => this.plugin.settings.dailySnippets,
      onOpen: (section, prefill) => {
        makeDailyEntryActions(this.plugin, date).open(section, { prefill });
      },
    });
    const bulkButton = actions.createEl('button', { text: 'Bulk Edit', cls: 'examined-human-toolbar-button' });
    const bulkStatus = actions.createDiv({cls:'eh-bulk-edit-status is-warning',attr:{role:'status'}});
    bulkButton.addEventListener('click', () => {
      if(bulkButton.disabled)return;
      bulkButton.disabled=true;
      bulkStatus.setText('');
      const databasePath=this.plugin.settings.databasePath;
      void this.plugin.logger.readBulkDailyDraft(databasePath,date)
        .then(snapshot=>{if(this.selectedDate===date)new BulkDailyEditModal(this.app,this.plugin,date,databasePath,snapshot).open();})
        .catch((error:unknown)=>bulkStatus.setText(error instanceof Error?error.message:String(error)))
        .finally(()=>{bulkButton.disabled=false;});
    });
    bindRefreshButton(actions.createEl('button', { text: 'Refresh', cls: 'examined-human-toolbar-button' }), () => this.plugin.refreshViews());
  }

  private isDayValidated(date: string): boolean {
    if(date===this.selectedDate&&this.editor)return this.editor.validated;
    return this.validatedDates?.has(date) ?? (
      this.items.some(item => item.date === date && item.status === 'imported') ||
      (this.selectedItem?.date === date && this.selectedItem.status === 'imported')
    );
  }

  private styleDateButton(button:HTMLButtonElement,date:string,today:string,validated:boolean,savedFuture:boolean):void{
    const state=dailySidebarState(date,today,validated);
    const label=state==='imported'?'Validated':state==='current'?'Today, not validated':state==='overdue'?'Not validated':savedFuture?'Future date, saved draft':'Future date, draft only';
    for(const status of ['imported','overdue','current','future','future-draft'])button.removeClass('is-'+status);
    button.addClass('is-'+state);
    if(state==='future'&&savedFuture)button.addClass('is-future-draft');
    button.setAttribute('aria-label',date+', '+label);
    (button.children[1] as HTMLElement).setText(state==='future'?(savedFuture?'Saved draft':'Future date'):moment(date,'YYYY-MM-DD').format('dddd'));
  }

  private renderSidebar(container: HTMLElement): void {
    const today = moment().format('YYYY-MM-DD');
    const selected = this.selectedDate ?? today;
    const sidebar = container.createEl('aside', {
      cls: 'examined-human-daily-sidebar',
      attr: { 'aria-label': 'Daily Assessment dates, newest first' },
    });
    const dates = sidebar.createDiv({ cls: 'eh-daily-date-list' });
    const validated = this.validatedDates ?? new Set(this.items.filter(item => item.status === 'imported').map(item => item.date));
    const futureDrafts=new Set(this.futureDraftDates);
    const dateButton = (host: HTMLElement, date: string): HTMLButtonElement => {
      const button = host.createEl('button', {
        cls:'examined-human-daily-date-button'+(date===selected?' is-selected':''),
        attr: { type: 'button', 'aria-current': date === selected ? 'date' : 'false' },
      });
      button.createSpan({ cls: 'examined-human-daily-date-primary', text: moment(date, 'YYYY-MM-DD').format('MMM D, YYYY') });
      button.createSpan({ cls: 'examined-human-daily-date-secondary' });
      this.styleDateButton(button,date,today,validated.has(date)||(date===selected&&this.isDayValidated(date)),futureDrafts.has(date));
      button.addEventListener('click', () => {
        if (date === this.selectedDate) return;
        this.selectedDate = date;
        this.loggerOutput = null;
        void this.refresh();
      });
      return button;
    };
    if (selected > today&&!futureDrafts.has(selected)) dateButton(dates, selected);
    for (const date of futureDrafts) if(date>today) dateButton(dates,date);
    // Calendar jumps to remote dates do not allocate the intervening DOM. The
    // user can page in either direction from that anchor without losing a day.
    let latest = selected < addIsoDays(today, -(DATE_PAGE_SIZE - 1))
      ? addIsoDays(selected, 8)
      : today;
    const pinnedToday=latest<today&&futureDrafts.size>0;
    if(pinnedToday)dateButton(dates,today);
    let oldest = latest;
    const newer = dates.createEl('button', {
      cls: 'eh-daily-date-more', text: 'More recent dates', attr: { type: 'button' },
    });
    const dayRows = dates.createDiv({ cls: 'eh-daily-date-rows' });
    const older = dates.createEl('button', {
      cls: 'eh-daily-date-more', text: 'Earlier dates', attr: { type: 'button' },
    });
    const append = (from: string) => {
      const page = dailySidebarPage(from);
      for (const date of page) dateButton(dayRows, date);
      oldest = page[page.length - 1] ?? oldest;
      older.hidden = oldest <= FIRST_DATE;
    };
    newer.hidden = latest >= today;
    append(latest);
    const loadOlder = () => { if (!older.hidden) append(addIsoDays(oldest, -1)); };
    older.addEventListener('click', loadOlder);
    newer.addEventListener('click', () => {
      const bound = addIsoDays(latest, DATE_PAGE_SIZE);
      const next = bound > today ? today : bound;
      const batch = dayRows.createDiv({ cls: 'eh-daily-date-batch' });
      for (const date of dailySidebarPage(next).filter(date => date > latest&&(!pinnedToday||date!==today))) dateButton(batch, date);
      dayRows.prepend(batch);
      latest = next;
      newer.hidden = latest >= today;
    });
    sidebar.addEventListener('scroll', () => {
      const vertical = sidebar.scrollHeight > sidebar.clientHeight + 1;
      const horizontal = sidebar.scrollWidth > sidebar.clientWidth + 1;
      if ((vertical && sidebar.scrollHeight - sidebar.clientHeight - sidebar.scrollTop < 120) ||
          (horizontal && sidebar.scrollWidth - sidebar.clientWidth - Math.abs(sidebar.scrollLeft) < 280)) {
        loadOlder();
      }
    }, { passive: true });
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
    header.createEl('button', { text: 'Select output', cls: 'examined-human-toolbar-button' }).addEventListener('click', () => {
      textarea.focus();textarea.select();
    });
    const textarea = block.createEl('textarea', { cls: 'examined-human-daily-output', attr: { readonly: 'true', rows: '7' } });
    textarea.value = output;
  }

  private statusLabel(item: DailyNoteListItem): string {
    const state = dailySidebarState(item.date, moment().format('YYYY-MM-DD'), this.isDayValidated(item.date));
    if (state === 'imported') return 'Validated';
    if (state === 'overdue') return 'Not validated';
    if (state === 'current') return 'Today, not validated';
    return 'Future date, draft only';
  }

  private renderError(error: unknown): void {
    const panel = this.contentEl.createDiv({ cls: 'examined-human-error-panel' });
    panel.createEl('h3', { text: 'Could not open Daily Assessment' });
    panel.createDiv({ text: error instanceof Error ? error.message : String(error) });
  }


}
