import { MedicalDashboardView, MEDICAL_DASHBOARD_VIEW_TYPE } from './medical/MedicalDashboardView.ts';
import { ReleaseNotesModal, RELEASE_NOTES_ID } from './ui/ReleaseNotesModal.ts';
import { importMedicalActiveFile } from './medical/MedicalForms.ts';
import { addIcon, Modal, moment, Notice, Platform, Plugin, TFile, TFolder, type WorkspaceLeaf } from 'obsidian';
import { ExaminedHumanDatabase } from './examined-human-database.ts';
import { DailyAssessmentView, DAILY_LOG_VIEW_TYPE, EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE } from './daily/DailyAssessmentView.ts';
import { DailyLogModal } from './daily/DailyLogModal.ts';
import { CommandCenterView, EXAMINED_HUMAN_COMMAND_CENTER_VIEW_TYPE } from './commands/CommandCenterView.ts';
import { EngagementDashboardView, EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE } from './engagements/EngagementDashboardView.ts';
import { ExerciseDashboardView, EXAMINED_HUMAN_EXERCISE_DASHBOARD_VIEW_TYPE } from './dashboards/ExerciseDashboardView.ts';
import { FinancialDashboardView, EXAMINED_HUMAN_FINANCIAL_DASHBOARD_VIEW_TYPE } from './dashboards/FinancialDashboardView.ts';
import { DEFAULT_DAILY_NOTE_NAME_FORMAT, normalizeDailyNoteNameFormat } from './forms/daily-note-name.ts';
import { normalizeJournalFolder } from './forms/journal-folder.ts';
import { formsInText, type EhFormKind, type FormDiscoveryResult } from './forms/form-discovery.ts';
import { LoggerService } from './logger/service.ts';
import { NutritionDashboardView, EXAMINED_HUMAN_NUTRITION_DASHBOARD_VIEW_TYPE } from './dashboards/NutritionDashboardView.ts';
import { TimelineView, EXAMINED_HUMAN_CALENDAR_VIEW_TYPE } from './calendar/TimelineView.ts';
import { DEFAULT_SETTINGS, ExaminedHumanSettingTab, type ExaminedHumanSettings } from './settings.ts';
import { sanitizeDismissedWarningKeys } from './dashboards/warning-preferences.ts';
import { confirmDailyImport } from './daily/DailyImportConfirmationModal.ts';
import { dailyAssessmentTitle, effectiveDayColumnWidth } from './daily/DailyAssessmentReport.ts';
import { SourceMonitor } from './refresh/source-monitor.ts';
import { DashboardSidebarView } from './sidebar/DashboardSidebarView.ts';
import { CommitmentsView } from './commitments/CommitmentsView.ts';
import { InlineAssessment } from './reports/inline-assessment.ts';
import { dailyRequest, dailyNutritionThresholds } from './daily/request.ts';
import { loadCommitmentPortfolio, patchRenderedCommitments, captureCommitmentFeedback, restoreCommitmentFeedback } from './commitments/presentation.ts';
import { loadDailyCommitments, loadDailyPreview } from './reports/assessment-loaders.ts';
import type { DraftCommitmentChange } from './plugin-services.ts';
import { AnalyticsClient } from './analytics/client.ts';
import { isIsoDate } from './domain/date.ts';
import { InlineAnalysis } from './analytics/inline-analysis.ts';
import { COMMITMENTS_VIEW_TYPE, DASHBOARD_SIDEBAR_VIEW_TYPE, STOA_ICON, STOA_ICON_SVG, navigateToDashboard, pruneDashboardSidebarDuplicates, type DashboardViewType } from './sidebar/dashboard-navigation.ts';
import { McpDraftBridge, generateMcpToken } from './mcp/draft-bridge.ts';

const AUTHORITATIVE_DATABASE_RELOAD_INTERVAL_MS = 10 * 60 * 1000;
const DATABASE_FINGERPRINT_INTERVAL_MS = 10_000;
const MCP_SETTINGS_KEY = 'examined-human.mcp-draft-bridge';
const DEFAULT_MCP_SETTINGS = { enabled: false, port: 3847, token: '' };
type McpBridgeSettings = typeof DEFAULT_MCP_SETTINGS;
const COMMAND_DASHBOARD_COMMAND_ID = 'open-command-dashboard';
const COMMAND_DASHBOARD_COMMAND_NAME = 'Open Command Dashboard';

function boundedInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}

function storedJournalFolder(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_SETTINGS.journalFolder;
  try {
    return normalizeJournalFolder(value);
  } catch {
    return DEFAULT_SETTINGS.journalFolder;
  }
}

function storedDailyNoteNameFormat(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_DAILY_NOTE_NAME_FORMAT;
  try {
    return normalizeDailyNoteNameFormat(value);
  } catch {
    return DEFAULT_DAILY_NOTE_NAME_FORMAT;
  }
}

function storedText(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

export default class ExaminedHumanPlugin extends Plugin {
  private dailyLogModal: DailyLogModal | null = null;
  settings: ExaminedHumanSettings = DEFAULT_SETTINGS;
  database!: ExaminedHumanDatabase;
  private analytics = new AnalyticsClient(path => this.database.analysisSnapshot(path));
  private inlineRefreshers = new Set<() => Promise<void>>();
  logger!: LoggerService;
  /** @deprecated Use logger. Retained temporarily for integration compatibility. */
  get nativeLogger(): LoggerService { return this.logger; }
  private refreshPromise: Promise<void> | null = null;
  private sourceMonitor: SourceMonitor | null = null;
  private sourceCheckTimer: number | null = null;
  private pendingDatabaseCheck = false;
  private sourceListeners = new Set<{ listener: (message: string) => void; notePath: () => string | readonly string[] | null }>();
  private dashboardNavigation: Promise<void> = Promise.resolve();
  private sidebarCreation: Promise<WorkspaceLeaf | null> | null = null;
  private mcpBridge: McpDraftBridge | null = null;
  private mcpBridgeDisposed = false;
  private localMcpSettings = { ...DEFAULT_MCP_SETTINGS };

  get mcpBridgePort(): number | null {
    return this.mcpBridge?.port ?? null;
  }

  get mcpBridgeSettings(): Readonly<McpBridgeSettings> {
    return this.localMcpSettings;
  }

  async onload(): Promise<void> {
    this.mcpBridgeDisposed = false;
    await this.loadSettings();
    addIcon(STOA_ICON, STOA_ICON_SVG);
    this.database = new ExaminedHumanDatabase(this.app);
    this.logger = new LoggerService(
      this.app,
      this.manifest.version,
      () => this.settings.backupRetentionLimit,
      () => this.settings.firstDayOfWeek,
    );
    this.registerMarkdownCodeBlockProcessor('eh-report', (source, element, context) => {
      context.addChild(new InlineAssessment(element, this, source));
    });
    this.registerMarkdownCodeBlockProcessor('eh-analysis', (source, element, context) => {
      context.addChild(new InlineAnalysis(element, this, source, this.analytics));
    });

    this.registerView(EXAMINED_HUMAN_CALENDAR_VIEW_TYPE, (leaf) => new TimelineView(leaf, this));
    this.registerView(EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE, (leaf) => new DailyAssessmentView(leaf, this));
    // Restore tabs saved by the earlier review build; new calendar clicks open a modal.
    this.registerView(DAILY_LOG_VIEW_TYPE, (leaf) => new DailyAssessmentView(leaf, this, true));
    this.registerView(EXAMINED_HUMAN_COMMAND_CENTER_VIEW_TYPE, (leaf) => new CommandCenterView(leaf, this));
    this.registerView(EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE, (leaf) => new EngagementDashboardView(leaf, this));
    this.registerView(EXAMINED_HUMAN_FINANCIAL_DASHBOARD_VIEW_TYPE, (leaf) => new FinancialDashboardView(leaf, this));
    this.registerView(EXAMINED_HUMAN_NUTRITION_DASHBOARD_VIEW_TYPE, (leaf) => new NutritionDashboardView(leaf, this));
    this.registerView(EXAMINED_HUMAN_EXERCISE_DASHBOARD_VIEW_TYPE, (leaf) => new ExerciseDashboardView(leaf, this));
    this.registerView(MEDICAL_DASHBOARD_VIEW_TYPE, leaf => new MedicalDashboardView(leaf, this));
    this.registerView(DASHBOARD_SIDEBAR_VIEW_TYPE, leaf => new DashboardSidebarView(leaf, this));
    this.registerView(COMMITMENTS_VIEW_TYPE, leaf => new CommitmentsView(leaf, this));
    this.addCommand({ id: 'import-medical-form-from-active-file', name: 'Import Medical Form from Current Note', callback: () => { void importMedicalActiveFile(this); } });
    this.addCommand({ id: 'manage-health-catalogs', name: 'Health catalogs', callback: () => { void this.activateHealthCatalogs(); } });
    this.addCommand({ id: 'open-medical-dashboard', name: 'Medical Dashboard', callback: () => { void this.activateMedicalDashboardView(); } });
    this.addRibbonIcon(STOA_ICON, 'Open Examined Human dashboards', () => { void this.activateDashboardSidebar(); });
    this.addCommand({
      id: 'open-dashboard-sidebar', name: 'Open dashboard navigator',
      callback: () => { void this.activateDashboardSidebar(); },
    });
    this.addCommand({
      id: 'open-daily-assessment',
      name: 'Daily Assessment',
      callback: () => { void this.activateDailyAssessmentView(); },
    });
    this.addCommand({
      id: 'import-daily-form-from-active-file',
      name: 'Import Daily Form',
      callback: () => { void this.importDailyFromActiveNote(); },
    });
    this.addCommand({
      id: COMMAND_DASHBOARD_COMMAND_ID,
      name: COMMAND_DASHBOARD_COMMAND_NAME,
      callback: () => { void this.activateCommandCenterView(); },
    });
    this.addCommand({
      id: 'open-commitments',
      name: 'Commitments',
      callback: () => { void this.activateCommitmentsView(); },
    });
    this.addCommand({
      id: 'open-engagement-dashboard',
      name: 'Engagement Dashboard',
      callback: () => { void this.activateEngagementDashboardView(); },
    });
    this.addCommand({
      id: 'open-financial-dashboard',
      name: 'Financial Dashboard',
      callback: () => { void this.activateFinancialDashboardView(); },
    });
    this.addCommand({
      id: 'open-nutrition-dashboard',
      name: 'Nutrition Dashboard',
      callback: () => { void this.activateNutritionDashboardView(); },
    });
    this.addCommand({
      id: 'open-exercise-dashboard',
      name: 'Exercise Dashboard',
      callback: () => { void this.activateExerciseDashboardView(); },
    });
    this.addCommand({
      id: 'open-calendar',
      name: 'Open calendar dashboard',
      callback: () => { void this.activateView(); },
    });
    this.addCommand({
      id: 'refresh-calendar',
      name: 'Reload EH.db and refresh all dashboards',
      callback: () => { void this.refreshViews(); },
    });
    this.addSettingTab(new ExaminedHumanSettingTab(this.app, this));
    if (this.localMcpSettings.enabled) {
      void this.reconcileMcpBridge().catch(error => {
        new Notice(`EH MCP draft bridge could not start: ${error instanceof Error ? error.message : String(error)}`, 8000);
      });
    }
    this.app.workspace.onLayoutReady?.(() => {
      for(const leaf of this.app.workspace.getLeavesOfType('examined-human-weekly-assessment'))void leaf.setViewState({type:COMMITMENTS_VIEW_TYPE,active:false});
      this.watchDashboardSidebarLayout();
      void this.ensureDashboardSidebar().catch(error => new Notice(`Could not create EH sidebar: ${String(error)}`));
    });
    this.app.workspace.onLayoutReady?.(() => {
      if (this.settings.lastSeenReleaseNotes === RELEASE_NOTES_ID) return;
      new ReleaseNotesModal(this.app, () => {
        this.settings.lastSeenReleaseNotes = RELEASE_NOTES_ID;
        void this.saveSettings().catch(error => new Notice(`Could not save release-note preference: ${String(error)}`));
      }).open();
    });
    this.sourceMonitor = new SourceMonitor({
      fingerprint: async () => `${this.settings.databasePath}:${await this.database.fingerprint(this.settings.databasePath)}`,
      signature: async (authoritative) => {
        if (authoritative && !this.refreshPromise) this.database = new ExaminedHumanDatabase(this.app);
        return this.database.contentSignature(this.settings.databasePath);
      },
      day: () => moment().format('YYYY-MM-DD'),
      changed: (message) => this.notifySourceUpdates(message),
    });
    void this.sourceMonitor.check(true);
    this.registerInterval(window.setInterval(() => {
      if (!this.logger.isRunning && !this.refreshPromise) void this.sourceMonitor?.check();
    }, DATABASE_FINGERPRINT_INTERVAL_MS));
    this.registerInterval(window.setInterval(() => {
      if (!this.logger.isRunning && !this.refreshPromise) void this.sourceMonitor?.check(true);
    }, AUTHORITATIVE_DATABASE_RELOAD_INTERVAL_MS));
    const changedFile = (path: string): void => {
      if (this.logger.isRunning) return;
      try {
        const databasePath = this.database.normalizeVaultPath(this.settings.databasePath);
        if (path === databasePath || path === `${databasePath}-wal`) {
          if (this.sourceCheckTimer != null) window.clearTimeout(this.sourceCheckTimer);
          this.sourceCheckTimer = window.setTimeout(() => {
            this.sourceCheckTimer = null;
            if (this.logger.isRunning || this.refreshPromise) {
              this.pendingDatabaseCheck = true;
              return;
            }
            void this.sourceMonitor?.check(true);
          }, 200);
        }
      } catch { /* An invalid source is surfaced by the shared checker. */ }
      this.notifySourceUpdates('Source note updated', path);
    };
    this.registerEvent(this.app.vault.on('modify', (file) => changedFile(file.path)));
    this.registerEvent(this.app.vault.on('delete', (file) => changedFile(file.path)));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      changedFile(oldPath); changedFile(file.path);
      if(file instanceof TFolder || (file instanceof TFile && file.extension==='md')){
        void this.logger.followEngagementNoteRename(this.settings.databasePath,oldPath,file.path)
          .catch(error=>new Notice(`EH linked note path was not updated: ${String(error)}`,10000));
      }
    }));
    this.register(() => {
      if (this.sourceCheckTimer != null) window.clearTimeout(this.sourceCheckTimer);
      this.sourceListeners.clear();
    });
  }

  watchSourceUpdates(listener: (message: string) => void, notePath: () => string | readonly string[] | null): () => void {
    const subscription = { listener, notePath };
    this.sourceListeners.add(subscription);
    return () => { this.sourceListeners.delete(subscription); };
  }

  registerInlineRefresh(refresh: () => Promise<void>): () => void {
    this.inlineRefreshers.add(refresh);
    return () => { this.inlineRefreshers.delete(refresh); };
  }

  runAnalysis(query: import('./analytics/types.ts').AnalysisQuery) {
    return this.analytics.query(this.settings.databasePath,query);
  }

  private notifySourceUpdates(message: string, path?: string): void {
    // Already-rendered blocks retain their output; subsequent queries must
    // not silently reuse an old snapshot after the shared monitor detects a change.
    if (path == null) this.analytics.invalidate();
    for (const subscription of this.sourceListeners) {
      if (path == null) {
        subscription.listener(message);
        continue;
      }
      const paths = subscription.notePath();
      if (typeof paths === 'string' ? paths === path : paths?.includes(path)) subscription.listener(message);
    }
  }

  async loadSettings(): Promise<void> {
    const raw = await this.loadData() as (Partial<ExaminedHumanSettings> & Record<string, unknown>) | null;
    const stored = raw ? { ...raw } : null;
    const retiredSettings = [
      'pythonInterpreterPath', 'formDiscoveryCache', 'formDiscoveryMode', 'removeFormAfterDailyImport',
      'mcpDraftBridgeEnabled', 'mcpDraftBridgePort', 'mcpDraftBridgeToken',
    ];
    const hadRetiredSettings = stored !== null && retiredSettings.some(key => key in stored);
    if (stored) for (const key of retiredSettings) delete stored[key];
    const local = Platform.isDesktopApp
      ? this.app.loadLocalStorage?.(MCP_SETTINGS_KEY) as Partial<McpBridgeSettings> | null | undefined
      : null;
    const token = typeof local?.token === 'string' && /^[a-f0-9]{48}$/.test(local.token) ? local.token : '';
    this.localMcpSettings = {
      enabled: local?.enabled === true && token !== '',
      port: boundedInteger(local?.port, DEFAULT_MCP_SETTINGS.port, 1024, 65535),
      token,
    };
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(stored ?? {}),
      sessionColors: {
        ...DEFAULT_SETTINGS.sessionColors,
        ...(stored?.sessionColors ?? {}),
      },
      milestoneLineColor: typeof stored?.milestoneLineColor === 'string' && /^#[0-9a-f]{6}$/i.test(stored.milestoneLineColor) ? stored.milestoneLineColor : '',
      backupRetentionLimit: Number.isSafeInteger(stored?.backupRetentionLimit)
        && Number(stored?.backupRetentionLimit) >= 0
        ? Number(stored?.backupRetentionLimit)
        : DEFAULT_SETTINGS.backupRetentionLimit,
      journalFolder: storedJournalFolder(stored?.journalFolder),
      dailyNoteNameFormat: storedDailyNoteNameFormat(stored?.dailyNoteNameFormat),
      dayColumnWidth: boundedInteger(stored?.dayColumnWidth, DEFAULT_SETTINGS.dayColumnWidth, 120, 280),
      mobileDayColumnWidth: boundedInteger(
        stored?.mobileDayColumnWidth,
        DEFAULT_SETTINGS.mobileDayColumnWidth,
        120,
        280,
      ),
      defaultDashboardDays: boundedInteger(
        stored?.defaultDashboardDays,
        DEFAULT_SETTINGS.defaultDashboardDays,
        1,
        3650,
      ),
      firstDayOfWeek: boundedInteger(stored?.firstDayOfWeek,1,0,6),
      birthday: typeof stored?.birthday==='string'&&isIsoDate(stored.birthday)&&stored.birthday<=moment().format('YYYY-MM-DD')?stored.birthday:'',
      mealCalorieLimitKcal:0,
      dailyCalorieLimitKcal:0,
      minimumProteinG:0,
      projectionStartHour: boundedInteger(stored?.projectionStartHour,7,0,23),
      projectionEndHour: boundedInteger(stored?.projectionEndHour,22,1,24),
      sidebarConfiguration: typeof stored?.sidebarConfiguration === 'string' ? stored.sidebarConfiguration : '',
      sleepDayBoundaryHour: boundedInteger(
        stored?.sleepDayBoundaryHour,
        DEFAULT_SETTINGS.sleepDayBoundaryHour,
        0,
        23,
      ),
      valuationUnitLabel: storedText(stored?.valuationUnitLabel, DEFAULT_SETTINGS.valuationUnitLabel),
      valuationReferenceUnit: storedText(stored?.valuationReferenceUnit, DEFAULT_SETTINGS.valuationReferenceUnit),
      dismissedWarningKeys: sanitizeDismissedWarningKeys(stored?.dismissedWarningKeys),
      lastSeenReleaseNotes: typeof stored?.lastSeenReleaseNotes === 'string' ? stored.lastSeenReleaseNotes : '',
    };
    if (hadRetiredSettings) await this.saveData(this.settings);
  }

  async activateMedicalDashboardView(): Promise<void> {
    await this.openDashboard(MEDICAL_DASHBOARD_VIEW_TYPE, true);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  /** Legacy read-model seam: vault discovery is retired; canonical data is authoritative. */
  knownForms(): FormDiscoveryResult['forms'] { return []; }

  async discoverFormsWithNotice(): Promise<void> {
    new Notice('Open a Markdown note and use the explicit Import Form command. Examined Human does not scan the vault.');
  }

  /** Legacy Calendar seam; never scan or automatically write drafts. */
  async syncTodayPlanningFromDailyForm(): Promise<void> { /* no-op */ }

  async markImportedEhFormFileIfComplete(_file: TFile): Promise<boolean> { return false; }

  async removeImportedFormAfterImport(
    _file: TFile, _kind: EhFormKind, _sourceText: string,
  ): Promise<'disabled' | 'removed' | 'retained'> { return 'disabled'; }

  private async activeForm(kind: EhFormKind): Promise<{ file: TFile; sourceText: string; form: FormDiscoveryResult['forms'][number] }> {
    const file = this.app.workspace.getActiveFile();
    if (!(file instanceof TFile) || file.extension !== 'md') throw new Error('Open a Markdown note that contains the form you want to import.');
    const sourceText = await this.app.vault.read(file);
    const matches = formsInText(file, sourceText,[kind]);
    if (matches.length === 0) throw new Error(`The active note contains no EH ${kind === 'daily' ? 'Daily' : kind === 'weekly' ? 'Weekly' : 'Budget'} Form.`);
    if (matches.length > 1) throw new Error(`The active note contains ${matches.length} EH ${kind} forms. Keep one form of each kind per note before importing.`);
    return { file, sourceText, form: matches[0] };
  }

  importDailyFromActiveNote(): Promise<void> { return this.previewDailyMarkdown().then(() => undefined); }

  async previewDailyMarkdown(chosen?: TFile): Promise<string | null> {
    try {
      let file=chosen ?? this.app.workspace.getActiveFile();
      if(!(file instanceof TFile) || file.extension !== 'md') {
        file=await new Promise<TFile | null>(resolve=>{
          const modal=new Modal(this.app);
          modal.onOpen=()=>{
            modal.contentEl.createEl('h2',{text:'Import Daily Form'});
            modal.contentEl.createEl('p',{text:'Choose a recent note or enter its vault-relative path. Nothing is saved until you confirm.'});
            const open=(note:TFile)=>{resolve(note);modal.close();};
            const recent=this.app.workspace.getLastOpenFiles().slice(0,12);
            for(const path of recent){
              const note=this.app.vault.getAbstractFileByPath(path);
              if(note instanceof TFile&&note.extension==='md')modal.contentEl.createEl('button',{text:note.path,cls:'eh-entry-row-choice'})
                .addEventListener('click',()=>open(note));
            }
            const path=modal.contentEl.createEl('input',{type:'text',placeholder:'Folder/Daily note.md',attr:{'aria-label':'Vault-relative Markdown path'}});
            const status=modal.contentEl.createDiv({attr:{role:'alert'}});
            modal.contentEl.createEl('button',{text:'Review import'}).addEventListener('click',()=>{
              const named=this.app.vault.getAbstractFileByPath(path.value.trim());
              if(named instanceof TFile && named.extension==='md')open(named);
              else status.setText('Markdown note not found.');
            });
          };
          modal.onClose=()=>resolve(null);
          modal.open();
        });
      }
      if(!file)return null;
      const sourceText=await this.app.vault.read(file);
      const forms=formsInText(file,sourceText,['daily']);
      if(forms.length!==1||!forms[0].date)throw new Error('Choose a note containing exactly one dated EH Daily Form.');
      const noteDate=forms[0].date, today=moment().format('YYYY-MM-DD');
      const request=dailyRequest(this.settings,{noteDate,todayDate:today,fileName:file.name,filePath:file.path,sourceText,replaceExisting:true,activeMarkdownOnly:true});
      const {inspection,partial,plan,databaseChecksum}=await this.logger.inspectDailyDraftImport(request);
      const choices:Record<string,string>={};
      const hasChanges=plan.wholeNewDraft||plan.metrics.length>0||plan.rows.some(row=>!row.unchangedKey);
      const confirmed=await confirmDailyImport(this.app,{
        title:'Import Daily Form · '+noteDate,
        explanation:'Review the rows below. Import saves them into the day’s draft. Rows missing from this form stay as they are. Validate the day separately in Daily Assessment.',
        confirmLabel:'Import into draft', saveDraft:true, inspection, partialInspection:partial,
        blockedReason:plan.blockers.length?plan.blockers.join(' '):undefined,
        canConfirm:hasChanges, draftMerge:{plan,choices},
        dayColumnWidth:effectiveDayColumnWidth(this.settings),sessionColors:this.settings.sessionColors,
        initialScrollHour:this.settings.initialScrollHour,valuationLabel:this.settings.valuationUnitLabel,
      });
      if(!confirmed)return null;
      await this.logger.importDailyFormDraft({...request,expectedDatabaseChecksum:databaseChecksum},choices);
      new Notice('Saved as a database draft. Validate the day when ready.');
      await this.refreshViews();
      return noteDate;
    } catch (error) {
      new Notice(`Daily Form import: ${error instanceof Error?error.message:String(error)}`,10000);
      return null;
    }
  }

  async importActiveForm(kind: 'daily'): Promise<void> {
    try {
      const { file, sourceText, form } = await this.activeForm(kind);

        const today = moment().format('YYYY-MM-DD');
        const noteDate = form.date!;
        const request = dailyRequest(this.settings, {
          noteDate, todayDate: today, fileName: file.name, filePath: file.path, sourceText,
          replaceExisting: true, activeMarkdownOnly: true,
        });
        const { inspection, partial, failure } = await loadDailyPreview(this, request);
        if (!inspection) throw new Error(failure ?? 'Daily validation could not complete.');
        const future = noteDate >= today;
        const commitmentRecords = await loadDailyCommitments(this.app, this, noteDate, today);
        const confirmed = await confirmDailyImport(this.app, {
          title: inspection.replacement ? `Reimport daily assessment — ${noteDate}` : `${dailyAssessmentTitle(noteDate, today)} — ${noteDate}`,
          explanation: future
            ? 'Review the form below. It cannot become a canonical Daily receipt until its date has ended.'
            : 'Review the proposed rows below. Confirmation writes the day to the database with a backup. The Markdown note is not changed.',
          confirmLabel: 'Import daily assessment',
          inspection,
          partialInspection: partial,
          commitmentRecords,
          dayColumnWidth: effectiveDayColumnWidth(this.settings),
          sessionColors: this.settings.sessionColors,
          initialScrollHour: this.settings.initialScrollHour,
          valuationLabel: this.settings.valuationUnitLabel,
          canConfirm: !future,
          blockedReason: future
            ? 'Today and future Daily Forms are assessment-only. Wait until the date has ended.'
            : undefined,
        });
        if (!confirmed) return;
        const result = await this.logger.importHistoricalDaily({ ...request, expectedDatabaseChecksum: inspection.databaseChecksum });
        new Notice(result.replaced ? 'Day replaced successfully.' : 'Imported successfully.', 8_000);
      await this.refreshViews();
    } catch (error) {
      new Notice(`EH Form import did not complete: ${error instanceof Error ? error.message : String(error)}`, 12_000);
    }
  }

  async activateView(): Promise<void> {
    await this.openDashboard(EXAMINED_HUMAN_CALENDAR_VIEW_TYPE, true);
  }

  async activateCommitmentsView(): Promise<void> {
    await this.openDashboard(COMMITMENTS_VIEW_TYPE, true);
  }

  async activateDailyAssessmentView(): Promise<void> {
    await this.openDashboard(EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE, true);
  }

  async openDailyLog(date: string): Promise<void> {
    this.dailyLogModal?.close();
    const modal = new DailyLogModal(this.app, this, date, () => {
      if (this.dailyLogModal === modal) this.dailyLogModal = null;
    });
    this.dailyLogModal = modal;
    modal.open();
    await modal.refresh();
  }

  async configureMcpBridge(change: Partial<McpBridgeSettings>): Promise<void> {
    if (this.mcpBridgeDisposed || !Platform.isDesktopApp) return;
    const updated = { ...this.localMcpSettings, ...change };
    if (!Number.isInteger(updated.port) || updated.port < 1024 || updated.port > 65535) {
      throw new Error('Enter a port between 1024 and 65535.');
    }
    if (updated.enabled && !updated.token) updated.token = generateMcpToken();
    this.app.saveLocalStorage(MCP_SETTINGS_KEY, updated);
    this.localMcpSettings = updated;
    await this.reconcileMcpBridge();
  }

  private async reconcileMcpBridge(): Promise<void> {
    const { enabled, port, token } = this.localMcpSettings;
    if (this.mcpBridgeDisposed || !Platform.isDesktopApp || !enabled) {
      await this.mcpBridge?.stop();
      return;
    }
    if (!this.mcpBridge) {
      this.mcpBridge = new McpDraftBridge({
        today: () => moment().format('YYYY-MM-DD'),
        version: this.manifest?.version ?? '0.10.3',
        readDraft: date => this.logger.readMcpDailyDraft(
          this.settings.databasePath,
          date,
          moment().format('YYYY-MM-DD'),
          dailyNutritionThresholds(this.settings),
          this.settings.valuationReferenceUnit,
          this.settings.sleepDayBoundaryHour,
        ),
        previewDraft: (date, revision, input) => this.logger.previewMcpDailyDraft(
          this.settings.databasePath,
          revision,
          date,
          moment().format('YYYY-MM-DD'),
          input,
          dailyNutritionThresholds(this.settings),
          this.settings.valuationReferenceUnit,
          this.settings.sleepDayBoundaryHour,
        ),
        saveDraft: async (date, revision, input) => {
          const databasePath = this.settings.databasePath;
          const { databaseChecksum, ...result } = await this.logger.saveMcpDailyDraft(
            databasePath,
            revision,
            date,
            moment().format('YYYY-MM-DD'),
            input,
            dailyNutritionThresholds(this.settings),
            this.settings.valuationReferenceUnit,
            this.settings.sleepDayBoundaryHour,
          );
          if (result.saved > 0 && this.settings.databasePath === databasePath) {
            try {
              await this.refreshDraftViews({ date, databaseChecksum });
            } catch {
              result.warnings.push('Draft saved. Refresh Daily Assessment to see the changes.');
            }
          }
          return result;
        },
      });
    }
    await this.mcpBridge.start(port, token);
  }

  onunload(): void {
    this.mcpBridgeDisposed = true;
    void this.mcpBridge?.stop();
    this.dailyLogModal?.close();
    this.analytics.invalidate();
    this.inlineRefreshers.clear();
  }

  async activateCommandCenterView(): Promise<void> {
    await this.openDashboard(EXAMINED_HUMAN_COMMAND_CENTER_VIEW_TYPE, true);
  }

  async activateHealthCatalogs(): Promise<void> {
    await this.activateCommandCenterView();
    const leaf = this.app.workspace.getMostRecentLeaf();
    if (leaf?.view instanceof CommandCenterView) await leaf.view.showHealthCatalog();
  }

  async activateEngagementDashboardView(): Promise<void> {
    await this.openDashboard(EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE, true);
  }

  async activateFinancialDashboardView(): Promise<void> {
    await this.openDashboard(EXAMINED_HUMAN_FINANCIAL_DASHBOARD_VIEW_TYPE, true);
  }

  async activateNutritionDashboardView(): Promise<void> {
    await this.openDashboard(EXAMINED_HUMAN_NUTRITION_DASHBOARD_VIEW_TYPE, true);
  }

  async activateExerciseDashboardView(): Promise<void> {
    await this.openDashboard(EXAMINED_HUMAN_EXERCISE_DASHBOARD_VIEW_TYPE, true);
  }

  openDashboard(type: DashboardViewType, newTab = false): Promise<void> {
    const navigation = this.dashboardNavigation.then(async () => {
      await navigateToDashboard(this.app.workspace, type, newTab);
      if (Platform.isMobile) this.app.workspace.rightSplit.collapse();
    });
    this.dashboardNavigation = navigation.catch(() => {});
    return navigation;
  }

  private watchDashboardSidebarLayout(): void {
    const { workspace } = this.app;
    let active = true;
    let queued = false;
    this.register(() => { active = false; });
    this.registerEvent(workspace.on('layout-change', () => {
      if (queued || !active) return;
      queued = true;
      // Let restoration finish updating its tree; detach itself emits layout changes.
      queueMicrotask(() => {
        queued = false;
        if (active && !this.sidebarCreation) pruneDashboardSidebarDuplicates(workspace);
      });
    }));
  }

  private ensureDashboardSidebar(): Promise<WorkspaceLeaf | null> {
    if (this.sidebarCreation) return this.sidebarCreation;
    const { workspace } = this.app;
    const existing = pruneDashboardSidebarDuplicates(workspace);
    if (existing) return Promise.resolve(existing);
    this.sidebarCreation = (async () => {
      const leaf = workspace.getRightLeaf(false);
      if (leaf) await leaf.setViewState({ type: DASHBOARD_SIDEBAR_VIEW_TYPE, active: false });
      // A saved layout can restore another candidate while setViewState is pending.
      return pruneDashboardSidebarDuplicates(workspace);
    })().finally(() => { this.sidebarCreation = null; });
    return this.sidebarCreation;
  }

  async activateDashboardSidebar(): Promise<void> {
    try {
      const leaf = await this.ensureDashboardSidebar();
      if (leaf) await this.app.workspace.revealLeaf(leaf);
    } catch (error) {
      new Notice(`Could not open EH sidebar: ${String(error)}`);
    }
  }

  async refreshViews(): Promise<void> {
    if (this.refreshPromise) return this.refreshPromise;
    if (this.logger.isRunning) return;
    if (this.sourceCheckTimer != null) {
      window.clearTimeout(this.sourceCheckTimer);
      this.sourceCheckTimer = null;
    }
    this.pendingDatabaseCheck = false;
    this.refreshPromise = this.performAuthoritativeRefresh();
    try {
      await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
      if (this.pendingDatabaseCheck && !this.logger.isRunning) {
        this.pendingDatabaseCheck = false;
        void this.sourceMonitor?.check(true);
      }
    }
  }

  private async acknowledgeOwnDatabaseWrite(databasePath: string, checksum: string): Promise<void> {
    this.database = new ExaminedHumanDatabase(this.app);
    this.analytics.invalidate();
    if (!this.sourceMonitor) return;
    let normalized = databasePath;
    try { normalized = this.database.normalizeVaultPath(databasePath); } catch { /* Keep raw setting. */ }
    await this.sourceMonitor.acknowledgeWrite(`${normalized}:${checksum}`);
  }

  /** Refresh the affected draft controls without rebuilding open views or
   * triggering Calendar's planning synchronization or false Refresh notices. */
  async refreshDraftViews(change:DraftCommitmentChange):Promise<void>{
    if(change.databaseChecksum)await this.acknowledgeOwnDatabaseWrite(this.settings.databasePath,change.databaseChecksum);
    if(change.sourcePath===undefined&&change.section==='Commitments'&&!change.databaseChecksum){
      await this.refreshManualDraftViews(change.date,change.commitmentId);
      return;
    }
    if(change.sourcePath!==undefined){
      // Vault modify events can be suppressed while LoggerService writes. Mark
      // other affected readers stale without forcing their view to redraw.
      if(change.section) this.notifySourceUpdates('Source note updated', change.sourcePath);
    }
    const db = this.database;
    const path = this.settings.databasePath;
    const run = async () => {
      let records:Awaited<ReturnType<typeof loadCommitmentPortfolio>>|undefined;
      try{
        const today=moment().format('YYYY-MM-DD');
        const targetedId = change.section==='Commitments'||change.section===undefined ? change.commitmentId : undefined;
        const fresh = change.sourcePath !== undefined ? { date: change.date, sourcePath: change.sourcePath } : undefined;
        records=await loadCommitmentPortfolio(this.app,this,change.date,change.date,today,false,targetedId,fresh);
      }catch{/* A missing commitment schema must not prevent a Daily row preview. */}
      try{
        const types=[DASHBOARD_SIDEBAR_VIEW_TYPE,COMMITMENTS_VIEW_TYPE,EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE,DAILY_LOG_VIEW_TYPE,EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE,EXAMINED_HUMAN_CALENDAR_VIEW_TYPE];
        for(const leaf of types.flatMap(type=>this.app.workspace.getLeavesOfType(type))){
          const view=leaf.view;
          if(view instanceof TimelineView){
            if(change.section==='Sessions'||change.section===undefined)await view.refreshStagedCalendar(change.date).catch(()=>false);
            continue;
          }
          if(view instanceof DashboardSidebarView){
            if(records)patchRenderedCommitments(view.contentEl,records);
            if(change.section==='Sessions'||change.section===undefined)await view.refreshActivitySummary(change.date).catch(()=>{});
            continue;
          }
          if(view instanceof CommitmentsView||view instanceof EngagementDashboardView){
            if(records)patchRenderedCommitments(view.contentEl,records);
            continue;
          }
          if(view instanceof DailyAssessmentView){
            if(change.sourcePath===undefined&&change.section==='Commitments'){
              await view.refreshManualDraft(change.date,records??[]);
              continue;
            }
            if(change.sourcePath===undefined){
              await view.refreshDirectDraft(change.date,records??[]).catch(()=>false);
              continue;
            }
            if(change.section){
              const before=captureCommitmentFeedback(view.contentEl);
              if(await view.refreshStagedReport(change,records).catch(()=>false)){
                restoreCommitmentFeedback(view.contentEl,before);
                continue;
              }
            }
            if(records)patchRenderedCommitments(view.contentEl,records);
            view.draftSourceChanged(change.sourcePath);
          }
        }
        if(this.dailyLogModal){
          if(change.sourcePath===undefined){
            await this.dailyLogModal.refreshSavedDraft(change.date, change.section==='Commitments'?records:undefined);
          }else{
            if(records)patchRenderedCommitments(this.dailyLogModal.contentEl,records);
            this.dailyLogModal.draftSourceChanged(change.sourcePath);
          }
        }
      }catch(error){
        new Notice('The row was staged, but its display could not be updated. Refresh the report. '+String(error),6000);
      }
    };
    await (typeof db.withReadSnapshot==='function'?db.withReadSnapshot(path,run):run());
  }

  private async refreshManualDraftViews(date:string,commitmentId?:number):Promise<void>{
    try{
      // Do not join an already-open reader snapshot taken before this write.
      const database=new ExaminedHumanDatabase(this.app);
      const today=moment().format('YYYY-MM-DD');
      const records=await loadCommitmentPortfolio(this.app,{database,settings:this.settings,knownForms:()=>this.knownForms()},
        date,date,today,false,commitmentId).catch(()=>[]);
      const types=[DASHBOARD_SIDEBAR_VIEW_TYPE,COMMITMENTS_VIEW_TYPE,EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE,DAILY_LOG_VIEW_TYPE,EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE];
      for(const leaf of types.flatMap(type=>this.app.workspace.getLeavesOfType(type))){
        const view=leaf.view;
        if(view instanceof DailyAssessmentView)await view.refreshManualDraft(date,records);
        else if(view instanceof DashboardSidebarView||view instanceof CommitmentsView||view instanceof EngagementDashboardView)
          patchRenderedCommitments(view.contentEl,records);
      }
      await this.dailyLogModal?.refreshSavedDraft(date,records);
    }catch(error){
      new Notice('The draft was saved, but its display could not be updated. Refresh the report. '+String(error),6000);
    }
  }

  private async performAuthoritativeRefresh(): Promise<void> {
    this.database = new ExaminedHumanDatabase(this.app);
    this.analytics.invalidate();
    const database = this.database;
    const path = this.settings.databasePath;
    await database.withRefreshSnapshot(path, async () => {
      await this.sourceMonitor?.acknowledge(() => database.contentSignature(path, true));
      await this.redrawViews();
    });
  }

  private async redrawViews(): Promise<void> {
    const feedbackTypes=[EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE,DAILY_LOG_VIEW_TYPE,DASHBOARD_SIDEBAR_VIEW_TYPE,COMMITMENTS_VIEW_TYPE,EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE];
    const hosts=feedbackTypes.flatMap(type=>this.app.workspace.getLeavesOfType(type))
      .flatMap(({view})=>view instanceof DailyAssessmentView||view instanceof DashboardSidebarView||view instanceof CommitmentsView||view instanceof EngagementDashboardView?[view.contentEl]:[]);
    if(this.dailyLogModal)hosts.push(this.dailyLogModal.contentEl);
    const feedback=hosts.map(host=>({host,before:captureCommitmentFeedback(host)}));
    const calendarRefreshes = this.app.workspace.getLeavesOfType(EXAMINED_HUMAN_CALENDAR_VIEW_TYPE)
      .map(async (leaf) => {
        if (leaf.view instanceof TimelineView) await leaf.view.refresh(true);
      });
    const dailyRefreshes = [EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE, DAILY_LOG_VIEW_TYPE]
      .flatMap(type => this.app.workspace.getLeavesOfType(type))
      .map(async (leaf) => {
        if (leaf.view instanceof DailyAssessmentView) await leaf.view.refresh(true);
      });
    const commandCenterRefreshes = this.app.workspace.getLeavesOfType(EXAMINED_HUMAN_COMMAND_CENTER_VIEW_TYPE)
      .map(async (leaf) => {
        if (leaf.view instanceof CommandCenterView) await leaf.view.refresh(true);
      });
    const engagementRefreshes = this.app.workspace.getLeavesOfType(EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE)
      .map(async (leaf) => {
        if (leaf.view instanceof EngagementDashboardView) await leaf.view.refresh(true);
      });
    const financialRefreshes = this.app.workspace.getLeavesOfType(EXAMINED_HUMAN_FINANCIAL_DASHBOARD_VIEW_TYPE)
      .map(async (leaf) => {
        if (leaf.view instanceof FinancialDashboardView) await leaf.view.refresh(true);
      });
    const nutritionRefreshes = this.app.workspace.getLeavesOfType(EXAMINED_HUMAN_NUTRITION_DASHBOARD_VIEW_TYPE)
      .map(async (leaf) => {
        if (leaf.view instanceof NutritionDashboardView) await leaf.view.refresh(true);
      });
    const exerciseRefreshes = this.app.workspace.getLeavesOfType(EXAMINED_HUMAN_EXERCISE_DASHBOARD_VIEW_TYPE)
      .map(async (leaf) => {
        if (leaf.view instanceof ExerciseDashboardView) await leaf.view.refresh(true);
      });
    const recordsRefreshes = this.app.workspace.getLeavesOfType(MEDICAL_DASHBOARD_VIEW_TYPE).map(async leaf => {
      if (leaf.view instanceof MedicalDashboardView) await leaf.view.refresh(true);
    });
    const navigationRefreshes = this.app.workspace.getLeavesOfType(DASHBOARD_SIDEBAR_VIEW_TYPE).map(async leaf => {
      if (leaf.view instanceof DashboardSidebarView) await leaf.view.refresh(true);
    });
    const commitmentRefreshes = this.app.workspace.getLeavesOfType(COMMITMENTS_VIEW_TYPE).map(async leaf => {
      if (leaf.view instanceof CommitmentsView) await leaf.view.refresh(true);
    });
    const results = await Promise.allSettled([
      ...Array.from(this.inlineRefreshers, async refresh => refresh()),
      this.dailyLogModal?.refresh(true),
      ...navigationRefreshes,
      ...commitmentRefreshes,
      ...recordsRefreshes,
      ...calendarRefreshes,
      ...dailyRefreshes,
      ...commandCenterRefreshes,
      ...engagementRefreshes,
      ...financialRefreshes,
      ...nutritionRefreshes,
      ...exerciseRefreshes,
    ]);
    for(const {host,before} of feedback)restoreCommitmentFeedback(host,before);
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
}
