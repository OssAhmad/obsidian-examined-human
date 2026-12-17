import { addIcon, type Workspace, type WorkspaceLeaf } from 'obsidian';
import { EXAMINED_HUMAN_CALENDAR_VIEW_TYPE, TimelineView } from './calendar/TimelineView.ts';
import { CommandCenterView, EXAMINED_HUMAN_COMMAND_CENTER_VIEW_TYPE } from './commands/CommandCenterView.ts';
import { CommitmentsView } from './commitments/CommitmentsView.ts';
import { DAILY_LOG_VIEW_TYPE, DailyAssessmentView, EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE } from './daily/DailyAssessmentView.ts';
import { EXAMINED_HUMAN_EXERCISE_DASHBOARD_VIEW_TYPE, ExerciseDashboardView } from './dashboards/ExerciseDashboardView.ts';
import { EXAMINED_HUMAN_FINANCIAL_DASHBOARD_VIEW_TYPE, FinancialDashboardView } from './dashboards/FinancialDashboardView.ts';
import { EXAMINED_HUMAN_NUTRITION_DASHBOARD_VIEW_TYPE, NutritionDashboardView } from './dashboards/NutritionDashboardView.ts';
import { EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE, EngagementDashboardView } from './engagements/EngagementDashboardView.ts';
import type ExaminedHumanPlugin from './main.ts';
import { MEDICAL_DASHBOARD_VIEW_TYPE, MedicalDashboardView } from './medical/MedicalDashboardView.ts';
import { importMedicalActiveFile } from './medical/MedicalForms.ts';
import { ReadingView } from './refresh/reading-view.ts';
import { COMMITMENTS_VIEW_TYPE, DASHBOARD_SIDEBAR_VIEW_TYPE, STOA_ICON, STOA_ICON_SVG, type DashboardViewType } from './sidebar/dashboard-navigation.ts';
import { DashboardSidebarView } from './sidebar/DashboardSidebarView.ts';
import { COACH_VIEW_TYPE, CoachView } from './coach/CoachView.ts';

type RegisteredView = DashboardViewType | typeof DAILY_LOG_VIEW_TYPE | typeof DASHBOARD_SIDEBAR_VIEW_TYPE;
type ViewFactory = (leaf: WorkspaceLeaf, plugin: ExaminedHumanPlugin) => ReadingView;

const viewFactories: Record<RegisteredView, ViewFactory> = {
  [DASHBOARD_SIDEBAR_VIEW_TYPE]: (leaf, plugin) => new DashboardSidebarView(leaf, plugin),
  [COMMITMENTS_VIEW_TYPE]: (leaf, plugin) => new CommitmentsView(leaf, plugin),
  [MEDICAL_DASHBOARD_VIEW_TYPE]: (leaf, plugin) => new MedicalDashboardView(leaf, plugin),
  [EXAMINED_HUMAN_CALENDAR_VIEW_TYPE]: (leaf, plugin) => new TimelineView(leaf, plugin),
  [EXAMINED_HUMAN_DAILY_ASSESSMENT_VIEW_TYPE]: (leaf, plugin) => new DailyAssessmentView(leaf, plugin),
  // Restore saved tabs from before Calendar switched to opening a modal.
  [DAILY_LOG_VIEW_TYPE]: (leaf, plugin) => new DailyAssessmentView(leaf, plugin, true),
  [EXAMINED_HUMAN_COMMAND_CENTER_VIEW_TYPE]: (leaf, plugin) => new CommandCenterView(leaf, plugin),
  [EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE]: (leaf, plugin) => new EngagementDashboardView(leaf, plugin),
  [EXAMINED_HUMAN_FINANCIAL_DASHBOARD_VIEW_TYPE]: (leaf, plugin) => new FinancialDashboardView(leaf, plugin),
  [EXAMINED_HUMAN_NUTRITION_DASHBOARD_VIEW_TYPE]: (leaf, plugin) => new NutritionDashboardView(leaf, plugin),
  [EXAMINED_HUMAN_EXERCISE_DASHBOARD_VIEW_TYPE]: (leaf, plugin) => new ExerciseDashboardView(leaf, plugin),
};

const commands: ReadonlyArray<readonly [id: string, name: string, run: (plugin: ExaminedHumanPlugin) => Promise<void>]> = [
  ['import-medical-form-from-active-file', 'Import Medical Form from Current Note', importMedicalActiveFile],
  ['manage-health-catalogs', 'Health catalogs', plugin => plugin.activateHealthCatalogs()],
  ['open-medical-dashboard', 'Medical Dashboard', plugin => plugin.activateMedicalDashboardView()],
  ['open-dashboard-sidebar', 'Open dashboard navigator', plugin => plugin.activateDashboardSidebar()],
  ['open-daily-assessment', 'Daily Assessment', plugin => plugin.activateDailyAssessmentView()],
  ['import-daily-form-from-active-file', 'Import Daily Form', plugin => plugin.importDailyFromActiveNote()],
  ['open-command-dashboard', 'Open Command Dashboard', plugin => plugin.activateCommandCenterView()],
  ['open-commitments', 'Commitments', plugin => plugin.activateCommitmentsView()],
  ['open-engagement-dashboard', 'Engagement Dashboard', plugin => plugin.activateEngagementDashboardView()],
  ['open-financial-dashboard', 'Financial Dashboard', plugin => plugin.activateFinancialDashboardView()],
  ['open-nutrition-dashboard', 'Nutrition Dashboard', plugin => plugin.activateNutritionDashboardView()],
  ['open-exercise-dashboard', 'Exercise Dashboard', plugin => plugin.activateExerciseDashboardView()],
  ['open-calendar', 'Open calendar dashboard', plugin => plugin.activateView()],
  ['refresh-calendar', 'Reload EH.db and refresh all dashboards', plugin => plugin.refreshViews()],
  ['open-coach', 'Coach: log by typing', plugin => plugin.activateCoach()],
];

export function registerPluginViewsAndCommands(plugin: ExaminedHumanPlugin): void {
  addIcon(STOA_ICON, STOA_ICON_SVG);
  for (const [type, factory] of Object.entries(viewFactories)) {
    plugin.registerView(type, leaf => factory(leaf, plugin));
  }
  // The coach is a side panel, not a reading view: Refresh has nothing to redraw in it.
  plugin.registerView(COACH_VIEW_TYPE, leaf => new CoachView(leaf, plugin));
  for (const [id, name, run] of commands) {
    plugin.addCommand({ id, name, callback: () => { void run(plugin); } });
  }
  plugin.addRibbonIcon(STOA_ICON, 'Open Examined Human dashboards', () => { void plugin.activateDashboardSidebar(); });
}

export function refreshRegisteredViews(workspace: Pick<Workspace, 'getLeavesOfType'>): Promise<void>[] {
  return Object.keys(viewFactories).flatMap(type => workspace.getLeavesOfType(type).map(async ({ view }) => {
    if (view instanceof ReadingView) await view.refresh(true);
  }));
}
