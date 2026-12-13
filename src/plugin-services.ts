import type { App, TFile } from 'obsidian';
import type { ExaminedHumanDatabase } from './examined-human-database.ts';
import type { FormDiscoveryResult } from './forms/form-discovery.ts';
import type { EhFormKind } from './forms/form-document.ts';
import type { LoggerService } from './logger/service.ts';
import type { ExaminedHumanSettings } from './settings-model.ts';
import type { ReadingServices } from './refresh/reading-view.ts';
import type { DashboardViewType } from './sidebar/dashboard-navigation.ts';
import type { AnalysisQuery, AnalysisResult } from './analytics/types.ts';
import type { DailyEditSection } from './logger/daily-row-edit.ts';
export type DraftCommitmentChange =
  | { date:string; sourcePath:string; commitmentId?:number; section?:DailyEditSection | 'Daily Metrics'; databaseChecksum?:string }
  | { date:string; sourcePath?:undefined; commitmentId?:number; section?:DailyEditSection | 'Daily Metrics'; databaseChecksum?:string };

/**
 * Stable service boundary supplied to views and staging workflows.
 *
 * Keeping this structural contract separate from the Obsidian Plugin subclass
 * lets consumers depend only on application capabilities rather than plugin
 * lifecycle and registration details.
 */
export interface ExaminedHumanPluginServices extends ReadingServices {
  readonly app: App;
  settings: ExaminedHumanSettings;
  readonly database: ExaminedHumanDatabase;
  readonly logger: LoggerService;
  saveSettings(): Promise<void>;
  refreshViews(): Promise<void>;
  refreshDraftViews(change:DraftCommitmentChange): Promise<void>;
  importDailyFromActiveNote(): Promise<void>;
  previewDailyMarkdown(file?: TFile): Promise<string | null>;
  knownForms(): FormDiscoveryResult['forms'];
  discoverFormsWithNotice(): Promise<void>;
  syncTodayPlanningFromDailyForm(): Promise<void>;
  openDailyLog(date: string): Promise<void>;
  runAnalysis(query: AnalysisQuery): Promise<AnalysisResult>;
  markImportedEhFormFileIfComplete(file: TFile): Promise<boolean>;
  removeImportedFormAfterImport(
    file: TFile,
    kind: EhFormKind,
    importedSourceText: string,
  ): Promise<'disabled' | 'removed' | 'retained'>;
}

export type DashboardServices = Pick<
  ExaminedHumanPluginServices,
  'database' | 'logger' | 'refreshViews' | 'refreshDraftViews' | 'saveSettings' | 'settings' | 'watchSourceUpdates'
>;

export type DashboardNavigationServices = DashboardServices & Pick<ExaminedHumanPluginServices, 'knownForms'|'openDailyLog'|'runAnalysis'|'app'|'discoverFormsWithNotice'> & {
  openDashboard(type: DashboardViewType, newTab?: boolean): Promise<void>;
};

export type NoteStagingServices = Pick<
  ExaminedHumanPluginServices,
  'app' | 'database' | 'knownForms' | 'logger' | 'settings'
>;

export type CommandServices = DashboardServices & NoteStagingServices;

export type FormWorkflowServices = DashboardServices & Pick<
  ExaminedHumanPluginServices,
  'app' | 'importDailyFromActiveNote' | 'previewDailyMarkdown' | 'discoverFormsWithNotice' | 'knownForms' | 'markImportedEhFormFileIfComplete' | 'removeImportedFormAfterImport'
>;

export type TimelineServices = DashboardServices & Pick<
  ExaminedHumanPluginServices,
  'syncTodayPlanningFromDailyForm'
  | 'knownForms'
  | 'openDailyLog'
>;

export type FinancialDashboardServices = DashboardServices & Pick<
  ExaminedHumanPluginServices,
  'knownForms' | 'removeImportedFormAfterImport'
>;
