// Streaks for the coach layer. Pure functions over read-model output, so the same
// numbers drive the in-app Practice screen, the widgets and the nudge scheduler.
import { addIsoDays } from '../../src/domain/date.ts';
import { formatMinutesAsClock } from '../../src/events.ts';
import type { CommitmentRecord } from '../../src/read-models/commitment-progress.ts';
import type { Evidence } from '../../src/commitments/evaluation.ts';

export const MILESTONES = [3, 7, 14, 30, 50, 100, 150, 200, 365, 500, 730, 1000] as const;
export type PracticeStatus = 'done' | 'pending' | 'due' | 'open' | 'rest' | 'missed';
export interface ExaminedStreak {
  /** Consecutive validated days ending today, or ending yesterday while today is still open. */
  streak: number;
  longest: number;
  todayDone: boolean;
  /** Validating yesterday (allowed after midnight) would restore this many days. */
  rescue: { date: string; streak: number } | null;
  week: Array<{ date: string; done: boolean }>;
  totalDays: number;
}
export interface CommitmentPractice {
  id: number; name: string; emoji: string | null; color: string | null; engagement: string;
  unit: 'day' | 'week' | 'month' | 'season' | 'year';
  cadence: string;
  streak: number; longest: number;
  status: PracticeStatus;
  /** Period that contains today, when there is one. */
  period: { start: string; end: string } | null;
  /** 0–1 progress towards passing the current period. */
  progress: number;
  progressText: string;
  next: number | null;
}
export interface PracticeSnapshot {
  version: 1;
  today: string;
  examined: ExaminedStreak;
  commitments: CommitmentPractice[];
  /** Every validated date up to today, ascending, so widgets can re-derive the streak after midnight. */
  validated: string[];
}

export function nextMilestone(streak: number): number | null {
  return MILESTONES.find(step => step > streak) ?? null;
}
export function isMilestone(streak: number): boolean {
  return (MILESTONES as readonly number[]).includes(streak);
}

/** `validated` may be in any order and contain future or duplicate dates. */
export function examinedStreak(validated: readonly string[], today: string): ExaminedStreak {
  const days = new Set(validated.filter(day => day <= today));
  const run = (from: string) => { let n = 0; for (let d = from; days.has(d); d = addIsoDays(d, -1)) n++; return n; };
  const yesterday = addIsoDays(today, -1);
  const todayDone = days.has(today);
  const streak = todayDone ? run(today) : run(yesterday);
  let rescue: ExaminedStreak['rescue'] = null;
  if (!todayDone && !days.has(yesterday)) {
    const before = run(addIsoDays(yesterday, -1));
    if (before > 0) rescue = { date: yesterday, streak: before + 1 };
  }
  let longest = 0, current = 0, previous = '';
  for (const day of [...days].sort()) {
    current = previous && addIsoDays(previous, 1) === day ? current + 1 : 1;
    longest = Math.max(longest, current);
    previous = day;
  }
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = addIsoDays(today, i - 6);
    return { date, done: days.has(date) };
  });
  return { streak, longest, todayDone, rescue, week, totalDays: days.size };
}

const UNITS: Record<string, CommitmentPractice['unit']> = { daily: 'day', weekdays: 'day', weekly: 'week', monthly: 'month', seasonal: 'season', yearly: 'year' };
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function cadence(record: CommitmentRecord): string {
  const schedule = record.schedule as { kind: string; days?: number[] };
  if (schedule.kind === 'weekdays' && schedule.days) return schedule.days.map(day => DAY_NAMES[day] ?? '').join(' · ');
  return schedule.kind === 'daily' ? 'Every day' : schedule.kind === 'weekly' ? 'Every week' : schedule.kind === 'monthly' ? 'Every month'
    : schedule.kind === 'seasonal' ? 'Every season' : 'Every year';
}
function evidenceOf(outcome: CommitmentRecord['outcomes'][number]): Evidence[] {
  if (outcome.progress) return outcome.progress.evidence;
  const stored = outcome.evidence as { predicates?: Evidence[] } | null;
  return Array.isArray(stored?.predicates) ? stored.predicates : [];
}
function measure(items: Evidence[], passed: boolean): { progress: number; text: string } {
  const numeric = items.filter(item => 'target' in item.predicate) as Array<Evidence & { predicate: { kind: string; target: number } }>;
  if (!numeric.length) return { progress: passed ? 1 : 0, text: passed ? 'Confirmed' : items.some(i => i.predicate.kind === 'manual') ? 'Tap to confirm in Daily' : '' };
  const item = numeric[0];
  const target = item.predicate.target;
  const show = (n: number) => item.predicate.kind === 'duration' ? formatMinutesAsClock(n) : new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(n);
  const ratio = target > 0 ? item.value / target : item.passed ? 1 : 0;
  return { progress: Math.max(0, Math.min(1, passed ? Math.max(ratio, 1) : ratio)), text: show(item.value) + ' / ' + show(target) };
}

export function commitmentPractice(records: readonly CommitmentRecord[], today: string): CommitmentPractice[] {
  return records.filter(record => record.streakEligible && record.lifecycle === 'active').map(record => {
    const unit = UNITS[record.schedule.kind] ?? 'day';
    const current = record.outcomes.find(o => o.start <= today && o.end >= today) ?? null;
    const closed = [...record.outcomes].filter(o => o.end < today).sort((a, b) => a.end.localeCompare(b.end)).pop();
    let status: PracticeStatus;
    let progress = { progress: 0, text: '' };
    if (current) {
      const provisional = current.progress?.passed === true;
      progress = measure(evidenceOf(current), current.state === 'passed' || provisional);
      status = current.state === 'passed' ? 'done' : provisional ? 'pending' : current.end === today ? 'due' : 'open';
    } else status = 'rest';
    const streak = Number(record.streak.continuous) || 0;
    if (status !== 'done' && status !== 'pending' && streak === 0 && closed && closed.state !== 'passed') status = 'missed';
    return {
      id: record.id, name: record.name, emoji: record.emoji, color: record.color,
      engagement: record.scopeNames.join(', '), unit, cadence: cadence(record),
      streak, longest: Math.max(Number(record.streak.longest) || 0, streak),
      status, period: current ? { start: current.start, end: current.end } : null,
      progress: progress.progress, progressText: progress.text, next: nextMilestone(streak),
    };
  });
}

export function practiceSnapshot(validated: readonly string[], records: readonly CommitmentRecord[], today: string): PracticeSnapshot {
  const dates = [...new Set(validated.filter(day => day <= today))].sort();
  return { version: 1, today, examined: examinedStreak(dates, today), commitments: commitmentPractice(records, today), validated: dates };
}
