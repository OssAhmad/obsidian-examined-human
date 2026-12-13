import { DEFAULT_SESSION_COLORS } from './events.ts';
import { DEFAULT_DAILY_NOTE_NAME_FORMAT, normalizeDailyNoteNameFormat } from './forms/daily-note-name.ts';
import { DEFAULT_JOURNAL_FOLDER, normalizeJournalFolder } from './forms/journal-folder.ts';
import { sanitizeDismissedWarningKeys } from './dashboards/warning-preferences.ts';
import type { DailySnippet } from './daily/snippets.ts';
import { isIsoDate } from './domain/date.ts';

export interface ExaminedHumanSettings {
  databasePath: string;
  journalFolder: string;
  dailyNoteNameFormat: string;
  mealCalorieLimitKcal: number;
  dailyCalorieLimitKcal: number;
  minimumProteinG: number;
  sleepDayBoundaryHour: number;
  firstDayOfWeek: number;
  birthday: string;
  projectionStartHour: number;
  projectionEndHour: number;
  sidebarConfiguration: string;
  dailySnippets: DailySnippet[];
  backupRetentionLimit: number;
  dismissedWarningKeys: string[];
  initialScrollHour: number;
  dayColumnWidth: number;
  mobileDayColumnWidth: number;
  defaultDashboardDays: number;
  valuationUnitLabel: string;
  valuationReferenceUnit: string;
  sessionColors: Record<string, string>;
  milestoneLineColor: string;
  lastSeenReleaseNotes: string;
}

export const DEFAULT_SETTINGS: ExaminedHumanSettings = {
  databasePath: 'EH.db',
  journalFolder: DEFAULT_JOURNAL_FOLDER,
  dailyNoteNameFormat: DEFAULT_DAILY_NOTE_NAME_FORMAT,
  mealCalorieLimitKcal: 0,
  dailyCalorieLimitKcal: 0,
  minimumProteinG: 0,
  sleepDayBoundaryHour: 21,
  firstDayOfWeek: 1,
  birthday: '',
  projectionStartHour: 7,
  projectionEndHour: 22,
  sidebarConfiguration: '',
  dailySnippets: [],
  backupRetentionLimit: 0,
  dismissedWarningKeys: [],
  initialScrollHour: 7,
  dayColumnWidth: 180,
  mobileDayColumnWidth: 160,
  defaultDashboardDays: 14,
  valuationUnitLabel: 'EHM',
  valuationReferenceUnit: 'USD',
  sessionColors: { ...DEFAULT_SESSION_COLORS },
  milestoneLineColor: '',
  lastSeenReleaseNotes: '',
};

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

/** Apply persisted settings and identify retired fields that should be removed on load. */
export function readSettings(raw: unknown, today: string): { settings: ExaminedHumanSettings; hadRetiredSettings: boolean } {
  const stored = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? { ...raw } as Partial<ExaminedHumanSettings> & Record<string, unknown>
    : null;
  const retiredSettings = [
    'pythonInterpreterPath', 'formDiscoveryCache', 'formDiscoveryMode', 'removeFormAfterDailyImport',
    'mcpDraftBridgeEnabled', 'mcpDraftBridgePort', 'mcpDraftBridgeToken',
  ];
  const hadRetiredSettings = stored !== null && retiredSettings.some(key => key in stored);
  if (stored) for (const key of retiredSettings) delete stored[key];
  const settings: ExaminedHumanSettings = {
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
    birthday: typeof stored?.birthday==='string'&&isIsoDate(stored.birthday)&&stored.birthday<=today?stored.birthday:'',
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
  return { settings, hadRetiredSettings };
}
