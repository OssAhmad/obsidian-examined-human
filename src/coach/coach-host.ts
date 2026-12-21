// The coach's link to the Obsidian plugin. Reads go through the read-only database; drafts are saved
// through LoggerService, with the same checksum guard as the Daily Assessment editors, and open
// views refresh afterwards. Screens open as the plugin's own views.
import { moment, type App, type WorkspaceLeaf } from 'obsidian';
import { SCREEN_TITLES, type AgentHost, type MetricKey, type Screen, type ScreenSupport } from '../agent/host.ts';
import { dailyNutritionThresholds } from '../daily/request.ts';
import type { ExaminedHumanPluginServices } from '../plugin-services.ts';
import { COMMITMENTS_VIEW_TYPE, type DashboardViewType } from '../sidebar/dashboard-navigation.ts';

export type CoachServices = Pick<ExaminedHumanPluginServices,
  'app' | 'settings' | 'database' | 'logger' | 'refreshDraftViews' | 'refreshViews' | 'runAnalysis' | 'watchSourceUpdates'> & {
  openDashboard(type: DashboardViewType, newTab?: boolean): Promise<void>;
  activateDashboardSidebar(): Promise<void>;
  /** Opens Settings at this plugin's tab; false where Obsidian offers no way to. */
  openPluginSettings(): boolean;
};

const DAILY_VIEW = 'examined-human-daily-assessment';
const VIEW_TYPES: Partial<Record<Screen, DashboardViewType>> = {
  daily: DAILY_VIEW, calendar: 'examined-human', engagements: 'examined-human-engagement-dashboard',
  commitments: COMMITMENTS_VIEW_TYPE, nutrition: 'examined-human-nutrition-dashboard', exercise: 'examined-human-exercise-dashboard',
  medical: 'examined-human-records', finance: 'examined-human-financial-dashboard', catalog: 'examined-human-command-center',
};

/** The plugin's screens and what each can be opened with. */
export const OBSIDIAN_SCREENS: Readonly<Partial<Record<Screen, ScreenSupport>>> = {
  daily: { date: true }, calendar: { date: true }, engagements: { range: true, engagement: true },
  commitments: {}, nutrition: { range: true }, exercise: { range: true }, medical: {}, finance: { range: true },
  dashboards: {}, catalog: {}, settings: {},
};

interface PeriodView { showPeriod(period: string): Promise<void> }
interface SelectionView { showSelection(selection: { period?: string; engagementId?: number }): Promise<void> }
interface DateView { goToDate(date: string): Promise<void> }
const can = <T>(view: unknown, method: keyof T & string): view is T =>
  typeof (view as Record<string, unknown> | null)?.[method] === 'function';

const pad = (value: number) => String(value).padStart(2, '0');

/** The Daily Assessment's date when it is the main view in front. */
export function focusedDay(app: App): string | undefined {
  const view = app.workspace.getMostRecentLeaf()?.view;
  if (view?.getViewType() !== DAILY_VIEW) return undefined;
  const date = (view.getState() as { date?: unknown }).date;
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
}

export function obsidianHost(services: CoachServices): AgentHost {
  const { app } = services;
  const path = () => services.settings.databasePath;
  const today = () => moment().format('YYYY-MM-DD');
  const checksum = async (date: string) => (await services.database.readDailyEditor(path(), date)).checksum;
  const settle = async (date: string, result: { databaseChecksum?: string }) => {
    await services.refreshDraftViews({ date, databaseChecksum: result.databaseChecksum }).catch(() => undefined);
  };

  const reveal = async (type: DashboardViewType): Promise<WorkspaceLeaf> => {
    const { workspace } = app;
    const inMain = () => workspace.getLeavesOfType(type).find(leaf => leaf.getRoot() === workspace.rootSplit);
    const open = inMain();
    if (open) await workspace.revealLeaf(open);
    else await services.openDashboard(type, false);
    const leaf = open ?? inMain() ?? workspace.getLeavesOfType(type)[0];
    if (!leaf) throw new Error('That screen did not open.');
    await leaf.loadIfDeferred();
    return leaf;
  };

  const host: AgentHost = {
    today,
    now: () => { const now = new Date(); return `${pad(now.getHours())}:${pad(now.getMinutes())}`; },
    focusDay: () => focusedDay(app),
    screen: () => {
      const type = app.workspace.getMostRecentLeaf()?.view.getViewType();
      const screen = (Object.keys(VIEW_TYPES) as Screen[]).find(key => VIEW_TYPES[key] === type);
      if (!screen) return '';
      const day = screen === 'daily' ? focusedDay(app) : undefined;
      return SCREEN_TITLES[screen] + (day ? ` for ${day}` : '');
    },
    screens: OBSIDIAN_SCREENS,
    catalog: () => services.database.agentCatalog(path(), today()),
    day: date => services.database.agentDay(path(), date),
    async append(date, entries) {
      const result = await services.logger.saveDailySnippetEntries(path(), await checksum(date), date, today(), entries);
      await settle(date, result);
    },
    async removeRow(date, section, key) {
      const result = await services.logger.saveDailyEntry(path(), await checksum(date),
        { date, today: today(), section, key, line: null, thresholds: dailyNutritionThresholds(services.settings) });
      await settle(date, result);
    },
    async setMetrics(date, values) {
      // Metrics are saved as a whole, so unchanged ones are carried over.
      const merged = { ...(await services.database.agentDay(path(), date)).metrics };
      for (const [key, value] of Object.entries(values)) if (value !== undefined) merged[key as MetricKey] = value;
      const result = await services.logger.saveDailyMetrics(path(), await checksum(date), date, today(), merged);
      await settle(date, result);
    },
    async open(request) {
      if (request.screen === 'dashboards') return services.activateDashboardSidebar();
      if (request.screen === 'settings') {
        if (!services.openPluginSettings()) throw new Error('Open Settings → Examined Human to change the coach.');
        return;
      }
      const type = VIEW_TYPES[request.screen];
      if (!type) throw new Error(`${SCREEN_TITLES[request.screen]} is not in Obsidian.`);
      const leaf = await reveal(type);
      const view: unknown = leaf.view;
      if (request.screen === 'daily' && request.date) await leaf.setViewState({ type, active: true, state: { date: request.date } });
      else if (request.screen === 'calendar' && request.date && can<DateView>(view, 'goToDate')) await view.goToDate(request.date);
      else if (request.screen === 'engagements' && (request.range || request.engagementId !== undefined) && can<SelectionView>(view, 'showSelection')) {
        await view.showSelection({ period: request.range, engagementId: request.engagementId });
      } else if (request.range && can<PeriodView>(view, 'showPeriod')) await view.showPeriod(request.range);
    },
    async sql(query) {
      const result = await services.runAnalysis({ sql: query, params: {}, rowLimit: 200 });
      return { columns: result.columns, rows: result.rows, truncated: result.truncated };
    },
    async admin(commands) {
      const preview = await services.logger.previewAdminCommands(path(), commands, today());
      await services.logger.applyConfirmedAdminCommands(preview);
      await services.refreshViews().catch(() => undefined);
    },
  };
  return host;
}
