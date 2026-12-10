export const SESSION_TYPES = [
  'authorship',
  'chore',
  'exercise',
  'leisure',
  'maintenance',
  'meditation',
  'reading',
  'research',
  'social',
  'study',
  'thinking',
  'work',
  'writing',
] as const;

export const ENGAGEMENT_TYPES = [
  'article',
  'authorship',
  'book',
  'career',
  'certification',
  'course',
  'exam',
  'fitness',
  'leisure',
  'maintenance',
  'practice',
  'relationship',
  'speech',
  'startup',
] as const;

export const DEFAULT_ENGAGEMENT_COLORS: Record<string, string> = {
  article: '#d946ef',
  authorship: '#a855f7',
  book: '#06b6d4',
  career: '#22c55e',
  certification: '#3b82f6',
  course: '#2563eb',
  exam: '#eab308',
  fitness: '#f97316',
  leisure: '#14b8a6',
  maintenance: '#78716c',
  practice: '#6366f1',
  relationship: '#ec4899',
  speech: '#f59e0b',
  startup: '#10b981',
};

export const DEFAULT_SESSION_COLORS: Record<string, string> = {
  ...DEFAULT_ENGAGEMENT_COLORS,
  authorship: '#a855f7',
  chore: '#64748b',
  exercise: '#f97316',
  leisure: '#14b8a6',
  maintenance: '#78716c',
  meditation: '#8b5cf6',
  reading: '#06b6d4',
  research: '#6366f1',
  social: '#ec4899',
  study: '#3b82f6',
  thinking: '#eab308',
  work: '#22c55e',
  writing: '#d946ef',
};

export const UNKNOWN_TYPE_COLOR = '#6b7280';

/** Sidebar accents stay independent of user-defined session colors. */
export const DASHBOARD_COLORS: Record<string, string> = {
  calendar: '#60a5fa',
  daily: '#eab308',
  weekly: '#818cf8',
  commitments: '#5eead4',
  engagements: '#c084fc',
  finance: '#4ade80',
  nutrition: '#2dd4bf',
  exercise: '#fb923c',
  medical: '#fb7185',
  commands: '#94a3b8',
};

export interface ExerciseSetDetails {
  setNumber: number | null;
  weight: number | null;
  reps: number | null;
  distance: number | null;
  durationMinutes: number | null;
  notes: string | null;
}

export interface SessionExerciseDetails {
  notes?: string | null;
  name: string;
  category: string | null;
  sets: ExerciseSetDetails[];
}

export interface MilestoneMeasurementDetails {
  metricName: string;
  metricValue: string;
  measurementDate: string | null;
  notes: string | null;
}

export interface SessionMilestoneDetails {
  name: string;
  date: string | null;
  notes: string | null;
  measurements: MilestoneMeasurementDetails[];
}

export interface CalendarDayState {
  source: 'planned';
  lifecycleState: string;
  overdue: boolean;
  pendingReview?: boolean;
  message: string | null;
}

export interface CalendarEvent {
  id: string;
  date: string;
  sessionType: string;
  engagementName: string;
  engagementType: string;
  engagementColor?:string|null;
  title: string;
  kind: 'timed';
  startMinutes: number;
  endMinutes: number;
  durationMinutes: number;
  notes: string | null;
  sourceKind?: 'actual' | 'planned';
  planningSource?: 'daily-note' | 'commitment';
  projectionColor?: string;
  projectionGroupId?: string;
  pendingReview?: boolean;
  draftRowKey?: string;
  timeEstimated?: boolean;
  planningWarnings?: string[];
  exerciseDetails?: SessionExerciseDetails[];
  milestoneDetails?: SessionMilestoneDetails[];
  dataWarning?: string;
}

export interface DataIssue {
  sessionId?: string;
  message: string;
}

export function parseDatabaseTime(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59)
    return null;
  return hour * 60 + minute;
}

export function formatMinutesAsClock(totalMinutes: number): string {
  const normalized = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function formatTimeOfDay(totalMinutes: number): string {
  const normalized = Math.max(0, Math.min(1439, Math.round(totalMinutes)));
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function formatExerciseNumber(value: number): string {
  return String(value);
}

export const SESSION_TYPE_FOOTER_MIN_HEIGHT_PX = 44;

export function titleForEngagement(engagementName: string): string {
  return engagementName;
}

const DAILY_TIME_TYPE_LABELS: Record<string, string> = {
  study: 'Study', academia: 'Study', academic: 'Study', course: 'Study', certification: 'Study', exam: 'Study',
  work: 'Work', career: 'Work', startup: 'Work',
  exercise: 'Exercise', fitness: 'Exercise',
  social: 'Social', relationship: 'Social',
  writing: 'Writing', authorship: 'Writing', article: 'Writing', book: 'Writing', speech: 'Writing',
  maintenance: 'Maintenance', chore: 'Maintenance',
  reading: 'Reading', research: 'Research', thinking: 'Thinking', practice: 'Practice',
  sleep: 'Sleep', leisure: 'Leisure', meditation: 'Meditation',
};

/** Display-only grouping for the Daily report; never changes stored taxonomy. */
export function dailyTimeTypeLabel(event: Pick<CalendarEvent, 'sessionType' | 'engagementType' | 'engagementName'>): string {
  const sessionType = event.sessionType.trim().toLowerCase();
  // Sleep is deliberately separated from its usual Maintenance engagement type.
  if (event.engagementName.trim().toLowerCase() === 'sleep') return 'Sleep';
  const type = sessionType || event.engagementType.trim().toLowerCase();
  if (!type) return 'Unspecified';
  return Object.prototype.hasOwnProperty.call(DAILY_TIME_TYPE_LABELS, type)
    ? DAILY_TIME_TYPE_LABELS[type]
    : type.charAt(0).toUpperCase() + type.slice(1);
}

export function shouldShowSessionTypeFooter(renderedHeightPx: number, stacked: boolean): boolean {
  return !stacked && renderedHeightPx >= SESSION_TYPE_FOOTER_MIN_HEIGHT_PX;
}

export function sessionFooterText(event: CalendarEvent): string {
  const milestoneCount = event.milestoneDetails?.length ?? 0;
  const parts: string[] = [];
  if (event.sessionType.trim()) parts.push(event.sessionType);
  if (milestoneCount > 0) parts.push(`${milestoneCount} milestone${milestoneCount === 1 ? '' : 's'}`);
  return parts.join(', ');
}

export function colorForSession(event: Pick<CalendarEvent, 'sessionType' | 'engagementType'|'engagementColor'>, colors: Record<string, string>): string {
  const sessionType = event.sessionType.trim().toLowerCase();
  if (sessionType === 'chor') return UNKNOWN_TYPE_COLOR;
  if(!sessionType&&event.engagementColor&&/^#[0-9a-f]{6}$/i.test(event.engagementColor))return event.engagementColor;
  const engagementType = event.engagementType.trim().toLowerCase();
  return colors[sessionType || engagementType] ?? UNKNOWN_TYPE_COLOR;
}
