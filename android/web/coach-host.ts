// Coach choice and nudge settings live in the Android host (widgets and alarms need them while the
// WebView is closed). In a plain browser (smoke tests) they fall back to localStorage.
import { host } from './bridge.ts';
import type { CoachId } from './coach-art.ts';
import type { PracticeSnapshot } from './practice.ts';

export type GuardTarget = 'examined' | number;
export interface NudgeSettings {
  enabled: boolean;
  voice: CoachId | 'rotate';
  maxPerDay: 1 | 2;
  quiet: { start: string; end: string };
  evening: { on: boolean; time: string; days: number[]; guard: GuardTarget[] };
  rescue: { on: boolean; time: string };
  weekly: { on: boolean; day: number; time: string };
}
export type Permission = 'granted' | 'denied' | 'prompt' | 'unsupported';
export interface CoachState {
  coach: CoachId;
  nudges: NudgeSettings;
  status: { paused: boolean; ignored: number; permission: Permission; lastNudge: string | null };
}
export const DEFAULT_NUDGES: NudgeSettings = {
  enabled: false, voice: 'rotate', maxPerDay: 1, quiet: { start: '22:00', end: '08:00' },
  evening: { on: true, time: '20:30', days: [0, 1, 2, 3, 4, 5, 6], guard: ['examined'] },
  rescue: { on: false, time: '09:30' },
  weekly: { on: false, day: 0, time: '18:00' },
};
const LOCAL = 'eh.coach.1';
function local(): CoachState {
  const saved = JSON.parse(localStorage.getItem(LOCAL) ?? '{}') as Partial<CoachState>;
  return { coach: saved.coach ?? 'marcus', nudges: { ...DEFAULT_NUDGES, ...saved.nudges },
    status: { paused: false, ignored: 0, permission: 'unsupported', lastNudge: null } };
}
let native = true;
async function call<T>(action: string, fields: object, fallback: () => T): Promise<T> {
  if (native) {
    try { return await host<T>(action, fields); }
    catch (error) { if (!(error instanceof Error) || !/Unexpected request|Unknown host action/.test(error.message)) throw error; native = false; }
  }
  return fallback();
}
export const coachState = () => call<CoachState>('coach', {}, local);
/** The route a widget or notification asked for, consumed once (practice, daily or daily:YYYY-MM-DD). */
export const takeLaunch = () => call<string | null>('coach-launch', {}, () => null);
export function saveCoach(change: { coach?: CoachId; nudges?: NudgeSettings; resume?: boolean }) {
  return call<CoachState>('coach-set', change, () => {
    const next = local();
    if (change.coach) next.coach = change.coach;
    if (change.nudges) next.nudges = change.nudges;
    localStorage.setItem(LOCAL, JSON.stringify({ coach: next.coach, nudges: next.nudges }));
    return next;
  });
}
export const publishSnapshot = (snapshot: PracticeSnapshot) => call<boolean>('coach-snapshot', { snapshot }, () => true);
export const requestNotifications = () => call<CoachState>('coach-permission', {}, local);
export const testNudge = (kind: 'evening' | 'rescue' | 'weekly') => call<boolean>('coach-test', { kind }, () => true);

const minutes = (time: string) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
/** True when `time` falls inside the quiet window, which may cross midnight. */
export function inQuietHours(time: string, quiet: NudgeSettings['quiet']): boolean {
  const t = minutes(time), s = minutes(quiet.start), e = minutes(quiet.end);
  return s === e ? false : s < e ? t >= s && t < e : t >= s || t < e;
}
