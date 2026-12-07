import { MedicalDashboardView, MEDICAL_DASHBOARD_VIEW_TYPE } from './medical/MedicalDashboardView.ts';
import { ReleaseNotesModal, RELEASE_NOTES_ID } from './ui/ReleaseNotesModal.ts';
import { importMedicalActiveFile } from './medical/MedicalForms.ts';
import { addIcon, moment, Notice, Platform, Plugin, TFile, TFolder, type WorkspaceLeaf } from 'obsidian';
import { ExaminedHumanDatabase } from './examined-human-database.ts';
import { DailyAssessmentView, DAILY_LOG_VIEW_TYPE, EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE } from './daily/DailyAssessmentView.ts';
import { DailyLogModal } from './daily/DailyLogModal.ts';
import { CommandCenterView, EXAMINED_HUMAN_COMMAND_CENTER_VIEW_TYPE } from './commands/CommandCenterView.ts';
import { EngagementDashboardView, EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE } from './engagements/EngagementDashboardView.ts';
import { ExerciseDashboardView, EXAMINED_HUMAN_EXERCISE_DASHBOARD_VIEW_TYPE } from './dashboards/ExerciseDashboardView.ts';
import { FinancialDashboardView, EXAMINED_HUMAN_FINANCIAL_DASHBOARD_VIEW_TYPE } from './dashboards/FinancialDashboardView.ts';
import { DEFAULT_DAILY_NOTE_NAME_FORMAT, normalizeDailyNoteNameFormat } from './forms/daily-note-name.ts';
import { normalizeJournalFolder } from './forms/journal-folder.ts';
import {
  cachedEhForms,
  discoverEhForms,
  formsInText,
  sanitizeFormDiscoveryCache,
  type EhFormKind,
  type FormDiscoveryResult,
} from './forms/form-discovery.ts';
import { requireEhForm } from './forms/form-document.ts';
import {
  ehFormFrontmatterEntry,
  ehFormFrontmatterStatus,
  fileHasCompletedImportableForms,
} from './forms/form-status.ts';
import { LoggerService } from './logger/service.ts';
import { NutritionDashboardView, EXAMINED_HUMAN_NUTRITION_DASHBOARD_VIEW_TYPE } from './dashboards/NutritionDashboardView.ts';
import { TimelineView, EXAMINED_HUMAN_CALENDAR_VIEW_TYPE } from './calendar/TimelineView.ts';
import { DEFAULT_SETTINGS, ExaminedHumanSettingTab, type ExaminedHumanSettings } from './settings.ts';
import { sanitizeDismissedWarningKeys } from './dashboards/warning-preferences.ts';
import { confirmDailyImport } from './daily/DailyImportConfirmationModal.ts';
import { dailyAssessmentTitle, effectiveDayColumnWidth } from './daily/DailyAssessmentReport.ts';
import { openReferenceRepair } from './commands/CommandForms.ts';
import type { DailyNoteListItem } from './daily/daily-note-index.ts';
import { SourceMonitor } from './refresh/source-monitor.ts';
import { DashboardSidebarView } from './sidebar/DashboardSidebarView.ts';
import { CommitmentsView } from './commitments/CommitmentsView.ts';
import { InlineAssessment } from './reports/inline-assessment.ts';
import { makeDailyEntryActions } from './daily/daily-entry-ui.ts';
import { dailyRequest } from './daily/request.ts';
import { loadCommitmentPortfolio, patchRenderedCommitments } from './commitments/presentation.ts';
import { loadDailyCommitments, loadDailyPreview } from './reports/assessment-loaders.ts';
import type { DraftCommitmentChange } from './plugin-services.ts';
import { AnalyticsClient } from './analytics/client.ts';
import { isIsoDate } from './domain/date.ts';
import { InlineAnalysis } from './analytics/inline-analysis.ts';
import { COMMITMENTS_VIEW_TYPE, DASHBOARD_SIDEBAR_VIEW_TYPE, STOA_ICON, STOA_ICON_SVG, navigateToDashboard, type DashboardViewType } from './sidebar/dashboard-navigation.ts';

const AUTHORITATIVE_DATABASE_RELOAD_INTERVAL_MS = 10 * 60 * 1000;
const DATABASE_FINGERPRINT_INTERVAL_MS = 10_000;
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
  private todayPlanningSyncPromise: Promise<void> | null = null;
  private lastTodayPlanningSyncError: string | null = null;
  private sourceMonitor: SourceMonitor | null = null;
  private sourceCheckTimer: number | null = null;
  private pendingDatabaseCheck = false;
  private sourceListeners = new Set<{ listener: (message: string) => void; notePath: () => string | readonly string[] | null }>();
  private dashboardNavigation: Promise<void> = Promise.resolve();
  private sidebarCreation: Promise<WorkspaceLeaf | null> | null = null;

  async onload(): Promise<void> {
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
    this.addCommand({ id: 'import-medical-form-from-active-file', name: 'Import or reimport Medical Form from Active File', callback: () => { void importMedicalActiveFile(this); } });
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
      name: 'Import Daily Form from Active File',
      callback: () => { void this.importActiveForm('daily'); },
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
    this.app.workspace.onLayoutReady?.(() => {
      for(const leaf of this.app.workspace.getLeavesOfType('examined-human-weekly-assessment'))void leaf.setViewState({type:COMMITMENTS_VIEW_TYPE,active:false});
      void this.discoverForms().catch(error=>new Notice('EH Form discovery: '+String(error)))
        .then(()=>this.ensureDashboardSidebar()).catch(error => new Notice(`Could not create EH sidebar: ${String(error)}`));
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
    const raw = await this.loadData() as (Partial<ExaminedHumanSettings> & { pythonInterpreterPath?: unknown }) | null;
    const stored = raw ? { ...raw } : null;
    const hadLegacyPythonSetting = stored !== null && 'pythonInterpreterPath' in stored;
    if (stored) delete stored.pythonInterpreterPath;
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
      formDiscoveryMode: stored?.formDiscoveryMode === 'journal-folder' ? 'journal-folder' : 'tagged-vault',
      formDiscoveryCache: sanitizeFormDiscoveryCache(stored?.formDiscoveryCache),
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
      removeFormAfterDailyImport: stored?.removeFormAfterDailyImport === true,
      lastSeenReleaseNotes: typeof stored?.lastSeenReleaseNotes === 'string' ? stored.lastSeenReleaseNotes : '',
    };
    if (hadLegacyPythonSetting) await this.saveData(this.settings);
  }

  async activateMedicalDashboardView(): Promise<void> {
    await this.openDashboard(MEDICAL_DASHBOARD_VIEW_TYPE, true);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  knownForms(): FormDiscoveryResult['forms'] {
    return cachedEhForms(this.app, this.settings.formDiscoveryCache).filter(form=>form.kind==='daily'||form.kind==='medical');
  }

  async discoverForms(): Promise<FormDiscoveryResult> {
    const result = await discoverEhForms(
      this.app,
      this.settings.formDiscoveryMode,
      this.settings.journalFolder,
      this.settings.formDiscoveryCache,
      ['daily','medical'],
    );
    this.settings.formDiscoveryCache = result.cache;
    await this.saveSettings();
    return result;
  }

  async discoverFormsWithNotice(): Promise<void> {
    try {
      const result = await this.discoverForms();
      new Notice(`Found ${result.forms.length} EH Form${result.forms.length === 1 ? '' : 's'}; scanned ${result.scannedFileCount} changed file${result.scannedFileCount === 1 ? '' : 's'} and reused ${result.reusedFileCount} cached file${result.reusedFileCount === 1 ? '' : 's'}.`, 8_000);
      await this.refreshViews();
    } catch (error) {
      new Notice(`EH Form discovery stopped: ${error instanceof Error ? error.message : String(error)}`, 12_000);
    }
  }

  async syncTodayPlanningFromDailyForm(): Promise<void> {
    if (this.todayPlanningSyncPromise) return this.todayPlanningSyncPromise;
    if (this.logger.isRunning) return;
    this.todayPlanningSyncPromise = this.performTodayPlanningSync();
    try {
      await this.todayPlanningSyncPromise;
      this.lastTodayPlanningSyncError = null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== this.lastTodayPlanningSyncError) {
        new Notice(`Today's Daily Form could not be projected: ${message}`, 12_000);
        this.lastTodayPlanningSyncError = message;
      }
    } finally {
      this.todayPlanningSyncPromise = null;
    }
  }

  private async performTodayPlanningSync(): Promise<void> {
    const today = moment().format('YYYY-MM-DD');
    const discovery = await this.discoverForms();
    const matches = discovery.forms.filter((form) => form.kind === 'daily' && form.date === today);
    if (matches.length > 1) {
      throw new Error(`Multiple eligible Daily Forms declare ${today}. Keep exactly one current form.`);
    }

    let note: {
      noteDate: string;
      fileName: string;
      filePath: string;
      sourceText: string;
    } | null = null;
    if (matches.length === 1) {
      const discovered = matches[0];
      const file = this.app.vault.getAbstractFileByPath(discovered.filePath);
      if (!(file instanceof TFile)) throw new Error(`Daily Form was not found: ${discovered.filePath}`);
      const sourceText = await this.app.vault.read(file);
      const dailyForms = formsInText(file, sourceText,['daily']);
      if (dailyForms.length !== 1 || dailyForms[0].date !== today) {
        throw new Error(`${file.path} must contain exactly one Daily Form dated ${today}.`);
      }
      note = { noteDate: today, fileName: file.name, filePath: file.path, sourceText };
    }

    const result = await this.logger.syncPlanningDate({
      databasePath: this.settings.databasePath,
      noteDate: today,
      note,
    });
    if (result.changed && !this.refreshPromise) this.database = new ExaminedHumanDatabase(this.app);
  }

  async markImportedEhFormFileIfComplete(file: TFile): Promise<boolean> {
    try {
      const sourceText = await this.app.vault.read(file);
      const forms = formsInText(file, sourceText,['daily','medical']);
      const [dailyIndex, medicalPaths] = await Promise.all([
        this.database.dailyNoteIndex(this.settings.databasePath),
        this.database.medicalImportPaths(this.settings.databasePath, file.path),
      ]);
      const complete = fileHasCompletedImportableForms(
        forms.filter(form=>form.kind==='daily'||form.kind==='medical'),
        file.path,
        dailyIndex.importedNotes,
        [],
        medicalPaths,
      );
      if (!complete) return false;

      let markerAccepted = false;
      await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
        if (ehFormFrontmatterStatus(frontmatter) === 'excluded') return;
        const entry = ehFormFrontmatterEntry(frontmatter);
        frontmatter[entry?.[0] ?? 'EH form'] = 'imported';
        markerAccepted = true;
      });
      if (!markerAccepted) return false;
      delete this.settings.formDiscoveryCache.entries[file.path];
      await this.saveSettings();
      return true;
    } catch (error) {
      new Notice(
        `The form import succeeded, but its EH form status could not be updated: ${error instanceof Error ? error.message : String(error)}`,
        12_000,
      );
      return false;
    }
  }

  async removeImportedFormAfterImport(
    file: TFile,
    kind: EhFormKind,
    importedSourceText: string,
  ): Promise<'disabled' | 'removed' | 'retained'> {
    if (kind !== 'daily' || !this.settings.removeFormAfterDailyImport) return 'disabled';

    try {
      const expectedFormText = requireEhForm(importedSourceText, kind).text;
      await this.logger.removeImportedForm({
        fileName: file.name,
        filePath: file.path,
        kind,
        expectedFormText,
      });
      delete this.settings.formDiscoveryCache.entries[file.path];
      await this.saveSettings();
      return 'removed';
    } catch (error) {
      new Notice(
        `The form was imported successfully, but its source block was retained: ${error instanceof Error ? error.message : String(error)}`,
        12_000,
      );
      return 'retained';
    }
  }

  private async activeForm(kind: EhFormKind): Promise<{ file: TFile; sourceText: string; form: FormDiscoveryResult['forms'][number] }> {
    const file = this.app.workspace.getActiveFile();
    if (!(file instanceof TFile)) throw new Error('Open a Markdown note that contains the form you want to import.');
    const sourceText = await this.app.vault.read(file);
    const matches = formsInText(file, sourceText,[kind]);
    if (matches.length === 0) throw new Error(`The active note contains no EH ${kind === 'daily' ? 'Daily' : kind === 'weekly' ? 'Weekly' : 'Budget'} Form.`);
    if (matches.length > 1) throw new Error(`The active note contains ${matches.length} EH ${kind} forms. Keep one form of each kind per note before importing.`);
    return { file, sourceText, form: matches[0] };
  }

  private async importActiveForm(kind: 'daily'): Promise<void> {
    try {
      const { file, sourceText, form } = await this.activeForm(kind);

        const today = moment().format('YYYY-MM-DD');
        const noteDate = form.date!;
        const request = dailyRequest(this.settings, {
          noteDate, todayDate: today, fileName: file.name, filePath: file.path, sourceText,
          replaceExisting: true,
        });
        const { inspection, partial, failure } = await loadDailyPreview(this, request);
        if (!inspection) throw new Error(failure ?? 'Daily validation could not complete.');
        const temporalState: DailyNoteListItem['temporalState'] = noteDate < today
          ? 'overdue'
          : noteDate === today ? 'current' : 'future';
        const preferredTarget: DailyNoteListItem = {
          date: noteDate,
          fileName: file.name,
          filePath: file.path,
          status: noteDate < today ? 'needs-import' : 'current-future',
          temporalState,
          importedAt: null,
          sourceState: null,
        };
        const future = noteDate >= today;
        const commitmentRecords = await loadDailyCommitments(this.app, this, noteDate, today);
        const confirmed = await confirmDailyImport(this.app, {
          title: inspection.replacement ? `Reimport daily assessment — ${noteDate}` : `${dailyAssessmentTitle(noteDate, today)} — ${noteDate}`,
          explanation: future
            ? 'Review the form below. It cannot become a canonical Daily receipt until its date has ended.'
            : `Review the complete assessment below. Confirmation writes a durable canonical Daily receipt with a backup.${this.settings.removeFormAfterDailyImport ? ' The exact imported Daily Form will then be removed from this note.' : ''}`,
          confirmLabel: 'Import daily assessment',
          inspection,
          partialInspection: partial,
          commitmentRecords,
          entryActions:inspection.imported?undefined:makeDailyEntryActions(this,noteDate,file.path,()=>this.importActiveForm('daily'),sourceText),
          dayColumnWidth: effectiveDayColumnWidth(this.settings),
          sessionColors: this.settings.sessionColors,
          initialScrollHour: this.settings.initialScrollHour,
          valuationLabel: this.settings.valuationUnitLabel,
          canConfirm: !future,
          blockedReason: future
            ? 'Today and future Daily Forms are assessment-only. Wait until the date has ended.'
            : undefined,
          onResolveReference: (reference) => {
            void this.database.commandCatalog(this.settings.databasePath).then((catalog) => {
              openReferenceRepair(this.app, {
                plugin: this,
                reference,
                catalog,
                preferredTarget,
                onStaged: async () => this.importActiveForm('daily'),
              });
            }).catch((error) => new Notice(error instanceof Error ? error.message : String(error), 10_000));
          },
        });
        if (!confirmed) return;
        const result = await this.logger.importHistoricalDaily({ ...request, expectedDatabaseChecksum: inspection.databaseChecksum });
        await this.markImportedEhFormFileIfComplete(file);
        const cleanup = await this.removeImportedFormAfterImport(file, 'daily', sourceText);
        new Notice(`${result.replaced ? 'Day replaced successfully.' : 'Imported successfully.'}${cleanup === 'removed' ? ' Source form removed.' : ''}`, 8_000);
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

  onunload(): void { this.dailyLogModal?.close(); this.analytics.invalidate(); this.inlineRefreshers.clear(); }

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

  private ensureDashboardSidebar(): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    const [existing,...duplicates] = workspace.getLeavesOfType(DASHBOARD_SIDEBAR_VIEW_TYPE);
    if (existing) {
      for(const duplicate of duplicates) duplicate.detach();
      return Promise.resolve(existing);
    }
    if (this.sidebarCreation) return this.sidebarCreation;
    this.sidebarCreation = (async () => {
      const leaf = workspace.getRightLeaf(false);
      if (leaf) await leaf.setViewState({ type: DASHBOARD_SIDEBAR_VIEW_TYPE, active: false });
      return leaf;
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

  /** Draft rows are Markdown-only; never invoke global refresh, Calendar's
   * planning synchronization, or the persistent writer after staging. */
  async refreshDraftViews(change:DraftCommitmentChange):Promise<void>{
    // Vault modify events can be suppressed while LoggerService writes. Mark
    // other affected readers stale without forcing their view to redraw.
    if(change.section) this.notifySourceUpdates('Source note updated', change.sourcePath);
    let records:Awaited<ReturnType<typeof loadCommitmentPortfolio>>|undefined;
    try{
      const today=moment().format('YYYY-MM-DD');
      records=await loadCommitmentPortfolio(this.app,this,change.date,change.date,today,false,change.section?undefined:change.commitmentId,change);
    }catch{/* A missing commitment schema must not prevent a Daily row preview. */}
    try{
      const types=[DASHBOARD_SIDEBAR_VIEW_TYPE,COMMITMENTS_VIEW_TYPE,EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE,DAILY_LOG_VIEW_TYPE,EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE,EXAMINED_HUMAN_CALENDAR_VIEW_TYPE];
      for(const leaf of types.flatMap(type=>this.app.workspace.getLeavesOfType(type))){
        const view=leaf.view;
        if(view instanceof TimelineView){
          if(change.section==='Sessions')await view.refreshStagedCalendar(change.date).catch(()=>false);
          continue;
        }
        if(view instanceof DashboardSidebarView||view instanceof CommitmentsView||view instanceof DailyAssessmentView||view instanceof EngagementDashboardView){
          if(records)patchRenderedCommitments(view.contentEl,records);
          if(view instanceof DailyAssessmentView){
            if(change.section && await view.refreshStagedReport(change,records).catch(()=>false)) continue;
            // Other snapshots retain their stale-source guard and notice.
            view.draftSourceChanged(change.sourcePath);
          }
        }
      }
      if(this.dailyLogModal){
        if(records)patchRenderedCommitments(this.dailyLogModal.contentEl,records);
        this.dailyLogModal.draftSourceChanged(change.sourcePath);
      }
    }catch(error){
      new Notice('The row was staged, but its display could not be updated. Refresh the report. '+String(error),6000);
    }
  }

  private async performAuthoritativeRefresh(): Promise<void> {
    // Reconcile today before opening the shared read-only refresh snapshot.
    if (this.app.workspace.getLeavesOfType(EXAMINED_HUMAN_CALENDAR_VIEW_TYPE).length > 0) {
      await this.syncTodayPlanningFromDailyForm();
    } else await this.discoverForms().catch(error=>new Notice('EH Form discovery: '+String(error)));
    this.database = new ExaminedHumanDatabase(this.app);
    this.analytics.invalidate();
    const database = this.database;
    const path = this.settings.databasePath;
    await database.withRefreshSnapshot(path, async () => {
      await this.sourceMonitor?.acknowledge(() => database.contentSignature(path));
      await this.redrawViews();
    });
  }

  private async redrawViews(): Promise<void> {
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
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
}
