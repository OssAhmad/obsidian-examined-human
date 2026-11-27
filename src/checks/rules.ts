import { addIsoDays, requireIsoDate } from '../domain/date.ts';

export type Cadence = 'daily' | 'weekly' | 'monthly' | 'seasonal' | 'yearly';
interface Window { start: number; end: number }
export type CheckRule =
  | { kind: 'manual' }
  | { kind: 'minutes' | 'sessions'; target: number; strict: boolean; window: Window | null }
  | { kind: 'spend'; target: number; strict: boolean; currency: string }
  | { kind: 'medication'; target: number; name: string; window: Window | null; windows?: Window[] };
export interface CheckDefinition {
  name: string;
  cadence: Cadence;
  start: string;
  end: string | null;
  rule: CheckRule;
}
export interface CheckPeriod { start: string; end: string }
export interface CheckClock { date: string; minute: number }

const CADENCES = new Set<string>(['daily', 'weekly', 'monthly', 'seasonal', 'yearly']);

function positive(raw: string, integer: boolean): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || (integer && !Number.isSafeInteger(value))) throw new Error('Enter a positive target.');
  return value;
}

function parseWindow(raw?: string): Window | null {
  if (!raw) return null;
  const time = (part: string) => {
    if (part === '24:00') return 1440;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(part)) throw new Error('Use HH:mm for window times.');
    const [hour, minute] = part.split(':').map(Number);
    return hour * 60 + minute;
  };
  const [start, end] = raw.split('-').map(time);
  if (start >= end) throw new Error('A window must end after it starts on the same day.');
  return { start, end };
}

export function parseCheckRule(value: string): CheckRule {
  if (value === 'manual') return { kind: 'manual' };
  const timed = /^(minutes|sessions) (>=|>) (\d+)(?: @ (\d\d:\d\d-\d\d:\d\d))?$/.exec(value);
  if (timed) return { kind: timed[1] === 'minutes' ? 'minutes' : 'sessions', strict: timed[2] === '>',
    target: positive(timed[3], true), window: parseWindow(timed[4]) };
  const spend = /^spend ([\p{L}\p{N}_-]+) (<=|<) (\d+(?:\.\d+)?)$/u.exec(value);
  if (spend) return { kind: 'spend', strict: spend[2] === '<', currency: spend[1].toUpperCase(), target: positive(spend[3], false) };
  const medication = /^medication (.+?) >= (\d+)(?: @ (\d\d:\d\d-\d\d:\d\d(?: \+ \d\d:\d\d-\d\d:\d\d)*))?$/.exec(value);
  if (medication) {
    const windows = medication[3]?.split(' + ').map(raw => parseWindow(raw)!).sort((a, b) => a.start - b.start) ?? [];
    if (windows.some((window, index) => index > 0 && windows[index - 1].end > window.start)) {
      throw new Error('Medication windows must not overlap.');
    }
    const window = windows.length ? { start: windows[0].start, end: windows[windows.length - 1].end } : null;
    return { kind: 'medication', name: medication[1], target: positive(medication[2], true), window, windows };
  }
  throw new Error('Use manual, minutes >= N, sessions >= N, spend CURRENCY < N, or medication NAME >= N.');
}

export function parseChecks(source: string): CheckDefinition[] {
  const lines = source.split(/\r?\n/);
  const headings = lines.flatMap((line, index) => /^####[ \t]+EH Checks[ \t]*$/i.test(line) ? [index] : []);
  if (headings.length !== 1) throw new Error('The source note needs exactly one #### EH Checks heading.');
  const definitions: CheckDefinition[] = [];
  const names = new Set<string>();
  for (let i = headings[0] + 1; i < lines.length; i++) {
    if (/^#{1,4}\s/.test(lines[i])) break;
    const line = lines[i].trim().replace(/^-\s+/, '');
    if (!line) continue;
    try {
      const [name, cadence, start, finish, rule, ...extra] = line.split('|').map(field => field.trim());
      if (!name || !CADENCES.has(cadence) || !rule || extra.length) throw new Error('Use name | cadence | start | end (optional) | rule.');
      requireIsoDate(start, 'Check start');
      if (finish) requireIsoDate(finish, 'Check end');
      if (finish && finish < start) throw new Error('The end date must be on or after the start date.');
      const key = name.toLowerCase();
      if (names.has(key)) throw new Error(`Duplicate check name “${name}”.`);
      names.add(key);
      definitions.push({ name, cadence: cadence as Cadence, start, end: finish || null, rule: parseCheckRule(rule) });
    } catch (error) {
      throw new Error(`Line ${i + 1}. ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!definitions.length) throw new Error('Add at least one row below #### EH Checks.');
  return definitions;
}

export function weekStart(date: string): string {
  return addIsoDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 1) % 7));
}

export function checkPeriod(check: CheckDefinition, date: string): CheckPeriod {
  let start = date;
  let end = date;
  if (check.cadence === 'weekly') {
    start = weekStart(date);
    end = addIsoDays(start, 6);
  } else if (check.cadence !== 'daily') {
    const calendar = new Date(`${date}T00:00:00Z`);
    const span = check.cadence === 'monthly' ? 1 : check.cadence === 'seasonal' ? 3 : 12;
    const month = Math.floor(calendar.getUTCMonth() / span) * span;
    calendar.setUTCMonth(month, 1);
    start = calendar.toISOString().slice(0, 10);
    calendar.setUTCMonth(month + span, 0);
    end = calendar.toISOString().slice(0, 10);
  }
  return { start: start < check.start ? check.start : start, end: check.end && end > check.end ? check.end : end };
}

export function checkPeriods(check: CheckDefinition, from: string, through: string): CheckPeriod[] {
  const periods: CheckPeriod[] = [];
  const last = check.end && check.end < through ? check.end : through;
  for (let date = from > check.start ? from : check.start; date <= last;) {
    const period = checkPeriod(check, date);
    periods.push(period);
    if (period.end >= last) break;
    date = addIsoDays(period.end, 1);
  }
  return periods;
}

export function checkClosed(rule: CheckRule, period: CheckPeriod, clock: CheckClock): boolean {
  const deadline = 'window' in rule ? rule.window?.end ?? 1440 : 1440;
  return clock.date > period.end || (clock.date === period.end && clock.minute >= deadline);
}
