// What the coach needs from the app it runs in. Android, Obsidian and the test harness each provide
// one host; the tools never touch SQLite, the DOM or the network directly. Every write goes through
// the app's own guarded draft save, so nothing the coach does is final until Validate Day.

export type DailySection =
  | 'Sessions' | 'Breakfast' | 'Lunch' | 'Dinner' | 'Snacks' | 'Transactions'
  | 'Exercise Details' | 'Medication' | 'Symptoms' | 'Commitments';
export const DAILY_SECTIONS: readonly DailySection[] = ['Sessions', 'Breakfast', 'Lunch', 'Dinner', 'Snacks', 'Transactions', 'Exercise Details', 'Medication', 'Symptoms', 'Commitments'];
export type MetricKey = 'mood' | 'energy' | 'stress' | 'weight_kg' | 'notes';

export interface Named { id: number; name: string; aliases: readonly string[] }
export interface CatalogEngagement extends Named { type: string; status: string; parentId?: number | null }
export interface CatalogExercise extends Named { category: string | null }
export interface CatalogAccount extends Named { currency: string | null; type: string | null }
export interface CatalogCommitment extends Named { manual: boolean }
export interface CatalogMedication extends Named {
  /** The canonical dose unit; Daily rows give the amount as a number in it. */
  unit: string;
  /** The amount logged most often lately, offered when the person names no dose. */
  usualDose?: number | null;
}

export interface AgentCatalog {
  engagements: readonly CatalogEngagement[];
  exercises: readonly CatalogExercise[];
  accounts: readonly CatalogAccount[];
  foods: readonly Named[];
  medications: readonly CatalogMedication[];
  symptoms: readonly Named[];
  commitments: readonly CatalogCommitment[];
  /** Active session type codes, such as work or study. */
  sessionTypes: readonly string[];
  engagementTypes: readonly string[];
  engagementStatuses: readonly string[];
  /** Times each name was used recently, keyed `kind:id`; breaks ties between similar names. */
  usage?: Readonly<Record<string, number>>;
}

export interface DayRow { key: string; text: string }
export interface DayView {
  date: string;
  sections: Readonly<Record<DailySection, readonly DayRow[]>>;
  metrics: Readonly<Record<MetricKey, string>>;
  /** The day was validated; new entries reopen it as a working draft. */
  validated: boolean;
  /** Commitments with a manual condition that are scheduled on this day, when the host knows them. */
  commitments?: ReadonlyArray<{ id: number; name: string }>;
}

export type Screen =
  | 'daily' | 'calendar' | 'engagements' | 'commitments' | 'nutrition' | 'exercise' | 'medical'
  | 'finance' | 'dashboards' | 'custom' | 'catalog' | 'settings' | 'imports' | 'practice';
export const SCREENS: readonly Screen[] = ['daily', 'calendar', 'engagements', 'commitments', 'nutrition', 'exercise', 'medical', 'finance', 'dashboards', 'custom', 'catalog', 'settings', 'imports', 'practice'];
export const SCREEN_TITLES: Readonly<Record<Screen, string>> = {
  daily: 'Daily Assessment', calendar: 'Calendar', engagements: 'Engagements', commitments: 'Commitments',
  nutrition: 'Nutrition', exercise: 'Exercise', medical: 'Medical', finance: 'Finance', dashboards: 'All dashboards',
  custom: 'Custom dashboards', catalog: 'Command Center', settings: 'Settings', imports: 'Imports', practice: 'Practice',
};
export type Range =
  | 'today' | 'this-week' | 'last-week' | 'this-month' | 'last-month' | 'this-year' | 'last-year'
  | 'past-7-days' | 'past-14-days' | 'past-30-days' | 'past-90-days' | 'past-365-days' | 'all-time';
export const RANGES: readonly Range[] = ['today', 'this-week', 'last-week', 'this-month', 'last-month', 'this-year', 'last-year', 'past-7-days', 'past-14-days', 'past-30-days', 'past-90-days', 'past-365-days', 'all-time'];
/** Screens with a date range control. */
export const RANGED: ReadonlySet<Screen> = new Set(['engagements', 'nutrition', 'exercise', 'medical', 'finance', 'commitments']);

export interface OpenRequest { screen: Screen; date?: string; range?: Range; engagementId?: number }
/** What one screen of an app can be opened with. */
export interface ScreenSupport { date?: boolean; range?: boolean; engagement?: boolean }
/** Every screen with everything it takes: the Android app. */
export const ALL_SCREENS: Readonly<Partial<Record<Screen, ScreenSupport>>> = Object.fromEntries(SCREENS.map(screen => [screen, {
  date: screen === 'daily' || screen === 'calendar', range: RANGED.has(screen), engagement: screen === 'engagements',
}]));
/** Keeps only what the app's screen can show, so replies never claim more than happened. */
export function supportedRequest(request: OpenRequest, screens: Readonly<Partial<Record<Screen, ScreenSupport>>>): OpenRequest | undefined {
  const support = screens[request.screen];
  if (!support) return undefined;
  return {
    screen: request.screen,
    ...(request.date !== undefined && support.date ? { date: request.date } : {}),
    ...(request.range !== undefined && support.range ? { range: request.range } : {}),
    ...(request.engagementId !== undefined && support.engagement ? { engagementId: request.engagementId } : {}),
  };
}
export interface SqlResult { columns: string[]; rows: unknown[][]; truncated: boolean }
export interface DashboardResult { ok: boolean; error?: string; rows?: number }

export interface AgentHost {
  /** Today in the device's time zone, YYYY-MM-DD. */
  today(): string;
  /** The current time, HH:mm. */
  now(): string;
  /** The day the person is looking at, when a Daily screen is open. */
  focusDay?(): string | undefined;
  /** What is on screen, in a few words, for the model's context line. */
  screen?(): string;
  catalog(): Promise<AgentCatalog>;
  day(date: string): Promise<DayView>;
  /** Appends rows to one day's working draft in a single save. Exercise owners use the snippet rules. */
  append(date: string, entries: ReadonlyArray<{ section: DailySection; lines: readonly string[] }>): Promise<void>;
  /** Deletes one draft row by key. */
  removeRow(date: string, section: DailySection, key: string): Promise<void>;
  setMetrics(date: string, values: Partial<Record<MetricKey, string>>): Promise<void>;
  open(request: OpenRequest): Promise<void>;
  /** The screens this app has and what each can be opened with; every screen when left out. */
  screens?: Readonly<Partial<Record<Screen, ScreenSupport>>>;
  /** Puts an eh-analysis block on the Custom dashboards screen and reports whether it rendered. */
  showDashboard?(code: string): Promise<DashboardResult>;
  /** Read-only SQL over validated data, when the person allowed it. */
  sql?(query: string): Promise<SqlResult>;
  /** Canonical catalog commands (aliases, new items); applied only after the person confirmed. */
  admin?(commands: readonly string[]): Promise<void>;
}
