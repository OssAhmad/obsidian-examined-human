import type { Database } from 'sql.js';
import { addIsoDays } from '../domain/date.ts';
import { parseDatabaseTime } from '../events.ts';
import { reviewDailyNote } from '../logger/daily-note.ts';
import { resolveEntity } from '../logger/database-utils.ts';
import { resolveHealth } from '../logger/medical.ts';
import type { PendingDailySources } from '../pending-daily-sources.ts';
import { hasTableColumns, queryRows } from '../read-models/sql.ts';
import { checkClosed, checkPeriod, checkPeriods, parseChecks, type CheckClock, type CheckDefinition, type CheckPeriod } from './rules.ts';

export interface CommitmentSource {
  name: string;
  path: string;
  engagements: string[];
  text: string;
}

interface StoredCheck extends CheckDefinition {
  id: number;
  commitmentId: number;
  commitment: string;
  path: string;
  type: string;
  engagementIds: number[];
  engagementNames: string[];
  medicationId: number | null;
}

export interface CheckEvaluation extends CheckPeriod {
  state: 'upcoming' | 'open' | 'unverified' | 'passed' | 'failed';
  observed: number;
  draft: boolean;
  recorded: boolean;
}

export interface CheckCard extends StoredCheck { periods: CheckEvaluation[] }
export interface ChecksReport { available: boolean; cards: CheckCard[]; atMinute?: (minute: number) => CheckCard[] }

export function hasChecksSchema(db: Database): boolean {
  return hasTableColumns(db, 'commitments', ['id', 'name', 'source_path', 'type_id'])
    && hasTableColumns(db, 'commitment_engagements', ['commitment_id', 'engagement_id'])
    && hasTableColumns(db, 'commitment_checks', ['id', 'commitment_id', 'definition', 'active'])
    && hasTableColumns(db, 'commitment_check_results', ['check_id', 'period_start', 'passed', 'observed']);
}

export function prepareChecks(db: Database, input: CommitmentSource) {
  if (!hasChecksSchema(db)) throw new Error('Enable commitments using Update to schema v1 in Examined Human settings.');
  if (!input.name.trim() || !input.engagements.length) throw new Error('Enter a commitment name and at least one linked engagement.');
  const ids = new Set<number>();
  let typeId: number | undefined;
  for (const name of input.engagements) {
    const engagement = resolveEntity(db, name, 'engagements');
    if (!engagement) throw new Error(`Unknown engagement “${name}”.`);
    ids.add(engagement.id);
    typeId ??= Number(queryRows(db, 'SELECT type_id FROM engagements WHERE id = ?', [engagement.id])[0].type_id);
  }
  const engagementIds = [...ids];
  const rules = parseChecks(input.text).map(check => ({
    ...check,
    engagementIds,
    medicationId: check.rule.kind === 'medication' ? resolveHealth(db, 'medication', check.rule.name).id : null,
  }));
  return { typeId: typeId!, engagementIds, rules };
}

export function storeChecks(db: Database, input: CommitmentSource): void {
  const { typeId, engagementIds, rules } = prepareChecks(db, input);
  db.run(`INSERT INTO commitments (name, source_path, type_id) VALUES (?, ?, ?)
    ON CONFLICT(source_path) DO UPDATE SET name = excluded.name, type_id = excluded.type_id`,
  [input.name.trim(), input.path, typeId]);
  const id = Number(queryRows(db, 'SELECT id FROM commitments WHERE source_path = ?', [input.path])[0].id);
  db.run('DELETE FROM commitment_engagements WHERE commitment_id = ?', [id]);
  for (const engagementId of engagementIds) db.run('INSERT INTO commitment_engagements VALUES (?, ?)', [id, engagementId]);
  db.run('UPDATE commitment_checks SET active = 0 WHERE commitment_id = ?', [id]);
  for (const check of rules) {
    db.run(`INSERT INTO commitment_checks (commitment_id, definition) VALUES (?, ?)
      ON CONFLICT(commitment_id, definition) DO UPDATE SET active = 1`, [id, JSON.stringify(check)]);
  }
}

function storedChecks(db: Database): StoredCheck[] {
  const names = new Map(queryRows(db, 'SELECT id, name FROM engagements').map(row => [Number(row.id), String(row.name)]));
  return queryRows(db, `SELECT k.id, k.definition, c.id AS commitment_id, c.name, c.source_path, t.code
    FROM commitment_checks AS k JOIN commitments AS c ON c.id = k.commitment_id
    JOIN engagement_types AS t ON t.id = c.type_id WHERE k.active = 1 ORDER BY c.name, k.id`).map(row => {
    const def = JSON.parse(String(row.definition)) as CheckDefinition & Pick<StoredCheck, 'engagementIds' | 'medicationId'>;
    return { ...def, engagementNames: def.engagementIds.map(id => names.get(id) ?? String(id)),
      id: Number(row.id), commitmentId: Number(row.commitment_id),
      path: String(row.source_path), type: String(row.code), commitment: String(row.name) };
  });
}

type Fact =
  | { kind: 'session'; date: string; engagementId: number; start: string; end: string }
  | { kind: 'spend'; date: string; engagementId: number; currency: string; amount: number }
  | { kind: 'medication'; date: string; medicationId: number; time: string };

function factsInRange(db: Database, start: string, end: string, clock: CheckClock, pending?: PendingDailySources) {
  const facts: Fact[] = [];
  const imported = new Set(queryRows(db, 'SELECT note_date FROM imported_notes WHERE note_date BETWEEN ? AND ?', [start, end])
    .map(row => String(row.note_date)));
  const stored = new Set(imported);
  const append = (fact: Fact) => { facts.push(fact); stored.add(fact.date); };
  for (const row of queryRows(db, 'SELECT date, engagement_id, start_time, end_time FROM sessions WHERE date BETWEEN ? AND ?', [start, end])) {
    append({ kind: 'session', date: String(row.date), engagementId: Number(row.engagement_id), start: String(row.start_time ?? ''), end: String(row.end_time ?? '') });
  }
  for (const row of queryRows(db, `SELECT t.date, e.id, a.currency, t.amount FROM transactions AS t
    JOIN accounts AS a ON a.id = t.account_id JOIN engagements AS e ON CAST(e.id AS TEXT) = TRIM(CAST(t.category AS TEXT))
    WHERE t.date BETWEEN ? AND ? AND t.amount < 0`, [start, end])) {
    append({ kind: 'spend', date: String(row.date), engagementId: Number(row.id), currency: String(row.currency).trim().toUpperCase(), amount: -Number(row.amount) });
  }
  if (hasTableColumns(db, 'medication_intakes', ['date', 'time', 'medication_id'])) {
    for (const row of queryRows(db, 'SELECT date, time, medication_id FROM medication_intakes WHERE date BETWEEN ? AND ?', [start, end])) {
      append({ kind: 'medication', date: String(row.date), medicationId: Number(row.medication_id), time: String(row.time) });
    }
  }
  const draftDates = new Set<string>();
  if (pending?.size) {
    const engagements = new Map(queryRows(db, 'SELECT name,id FROM engagements').map(row => [String(row.name), Number(row.id)]));
    for (const [date, text] of pending) {
      if (stored.has(date) || date < start || date > end) continue;
      draftDates.add(date);
      if (text == null) continue;
      const preview = reviewDailyNote(db, {
        noteDate: date, todayDate: clock.date, fileName: '', filePath: '', sourceText: text,
        nutritionThresholds: { mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 0, minimumProteinG: 0 },
      })?.preview;
      if (!preview) continue;
      for (const row of preview.sessions) {
        const id = engagements.get(row.engagement);
        if (id && row.start_time && row.end_time) facts.push({ kind: 'session', date, engagementId: id, start: row.start_time, end: row.end_time });
      }
      for (const row of preview.transactions) {
        if (row.engagement_id && typeof row.amount === 'number' && row.amount < 0) {
          facts.push({ kind: 'spend', date, engagementId: row.engagement_id, currency: row.currency.toUpperCase(), amount: -row.amount });
        }
      }
      for (const row of preview.health?.intakes ?? []) {
        facts.push({ kind: 'medication', date, medicationId: row.medicationId, time: row.time });
      }
    }
  }
  const byDate = new Map<string, Fact[]>();
  for (const fact of facts) {
    const day = byDate.get(fact.date) ?? [];
    day.push(fact);
    byDate.set(fact.date, day);
  }
  return { byDate, imported, draftDates, stored };
}

function dailyValue(check: StoredCheck, facts: Fact[], until: number): number {
  const rule = check.rule;
  if (rule.kind === 'manual') return 0;
  const start = 'window' in rule ? rule.window?.start ?? 0 : 0;
  const end = Math.min(until, 'window' in rule ? rule.window?.end ?? 1440 : 1440);
  if (rule.kind === 'spend') {
    return facts.reduce((sum, fact) => sum + (fact.kind === 'spend' && fact.currency === rule.currency
      && check.engagementIds.includes(fact.engagementId) ? fact.amount : 0), 0);
  }
  if (rule.kind === 'medication') {
    return facts.filter(fact => {
      if (fact.kind !== 'medication' || fact.medicationId !== check.medicationId) return false;
      const time = parseDatabaseTime(fact.time);
      return time != null && time >= start && time <= until && time < (rule.window?.end ?? 1440);
    }).length;
  }
  const intervals = facts.flatMap(fact => {
    if (fact.kind !== 'session' || !check.engagementIds.includes(fact.engagementId)) return [];
    const from = parseDatabaseTime(fact.start);
    const to = parseDatabaseTime(fact.end);
    if (from == null || to == null || from >= to) return [];
    const left = Math.max(start, from);
    const right = Math.min(end, to);
    return right > left ? [{ left, right }] : [];
  });
  if (rule.kind === 'sessions') return intervals.length;
  let observed = 0;
  let right = 0;
  for (const interval of intervals.sort((a, b) => a.left - b.left)) {
    observed += Math.max(0, interval.right - Math.max(right, interval.left));
    right = Math.max(right, interval.right);
  }
  return observed;
}

function evaluate(
  check: StoredCheck, period: CheckPeriod, clock: CheckClock, data: ReturnType<typeof factsInRange>,
  persisted?: { passed: boolean; observed: number },
): CheckEvaluation {
  const rule = check.rule;
  let observed = 0;
  let draft = false;
  let covered = true;
  const medicationWindows = rule.kind === 'medication' && (rule.windows?.length ?? 0) > 1 ? rule.windows! : null;
  const counts = medicationWindows?.map(() => 0);
  const closed = checkClosed(rule, period, clock);
  const future = period.start > clock.date || (period.start === clock.date && 'window' in rule && clock.minute < (rule.window?.start ?? 0));
  const end = period.end < clock.date ? period.end : clock.date;
  for (let date = period.start; date <= end; date = addIsoDays(date, 1)) {
    const facts = data.byDate.get(date) ?? [];
    const until = date === clock.date ? clock.minute : 1440;
    if (counts && medicationWindows && rule.kind === 'medication') {
      medicationWindows.forEach((window, index) => { counts[index] += dailyValue({ ...check, rule: { ...rule, window } }, facts, until); });
    } else observed += dailyValue(check, facts, until);
    draft ||= data.draftDates.has(date);
    covered &&= data.stored.has(date) || data.draftDates.has(date);
  }
  if (counts) observed = Math.min(...counts);
  let state: CheckEvaluation['state'] = future ? 'upcoming' : 'open';
  if (rule.kind === 'manual') {
    if (persisted) { state = persisted.passed ? 'passed' : 'failed'; observed = persisted.observed; }
    else if (closed) state = 'failed';
  } else if (!future) {
    const met = rule.kind === 'spend' ? (rule.strict ? observed < rule.target : observed <= rule.target)
      : ('strict' in rule && rule.strict ? observed > rule.target : observed >= rule.target);
    if (rule.kind === 'spend' && closed && met && !covered) state = 'unverified';
    else if (rule.kind === 'spend' ? closed && met : met) state = 'passed';
    else if (closed || (rule.kind === 'spend' && !met)) state = 'failed';
  }
  return { ...period, state, observed, draft: rule.kind !== 'manual' && draft,
    recorded: !!persisted && persisted.passed === (state === 'passed') && persisted.observed === observed };
}

export function queryChecks(db: Database, clock: CheckClock, from: string | null, through: string, pending?: PendingDailySources): ChecksReport {
  if (!hasChecksSchema(db)) return { available: false, cards: [] };
  const cards = storedChecks(db).map(check => ({ ...check, windows: checkPeriods(check, from ?? check.start, through) }));
  if (!cards.length) return { available: true, cards: [] };
  const first = cards.reduce((min, check) => check.windows[0]?.start < min ? check.windows[0].start : min, through);
  // Multi-day periods which intersect the selected range still use their full elapsed evidence.
  const tail = cards.reduce((max, card) => {
    const last = card.windows[card.windows.length - 1]?.end;
    return last && last > max ? last : max;
  }, through);
  const evidence = factsInRange(db, first, clock.date < tail ? clock.date : tail, clock, pending);
  const results = new Map(queryRows(db, 'SELECT check_id, period_start, passed, observed FROM commitment_check_results WHERE period_start BETWEEN ? AND ?', [first, through])
    .map(row => [`${Number(row.check_id)}:${String(row.period_start)}`, { passed: Number(row.passed) === 1, observed: Number(row.observed) }]));
  const atMinute = (minute: number) => cards.map(({ windows, ...card }) => ({
    ...card, periods: windows.map(window => evaluate(card, window, { date: clock.date, minute },
      evidence, results.get(`${card.id}:${window.start}`))),
  }));
  return { available: true, cards: atMinute(clock.minute), atMinute };
}

function putResult(db: Database, id: number, date: string, passed: boolean, observed: number) {
  db.run(`INSERT INTO commitment_check_results (check_id, period_start, passed, observed) VALUES (?, ?, ?, ?)
    ON CONFLICT(check_id, period_start) DO UPDATE SET passed = excluded.passed, observed = excluded.observed, recorded_at = CURRENT_TIMESTAMP
    WHERE passed <> excluded.passed OR observed <> excluded.observed`, [id, date, Number(passed), observed]);
}

export function writeManualResult(db: Database, id: number, date: string, passed: boolean, clock: CheckClock): void {
  const check = storedChecks(db).find(row => row.id === id);
  if (!check || check.rule.kind !== 'manual' || date < check.start || (check.end && date > check.end)
    || date > clock.date || checkPeriod(check, date).start !== date) throw new Error('This manual check period is no longer available.');
  putResult(db, id, date, passed, Number(passed));
}

/** Reconcile the canonical periods affected by a confirmed import, including a reimport. */
export function recordImportedCheckResults(db: Database, date: string, clock: CheckClock): void {
  if (!hasChecksSchema(db)) return;
  const checks = storedChecks(db).filter(check => check.rule.kind !== 'manual' && date >= check.start && (!check.end || date <= check.end));
  if (!checks.length) return;
  const windows = checks.map(check => ({ check, period: checkPeriod(check, date) }));
  const first = windows.reduce((min, { period }) => period.start < min ? period.start : min, date);
  const last = windows.reduce((max, { period }) => period.end > max ? period.end : max, date);
  const data = factsInRange(db, first, last < clock.date ? last : clock.date, clock);
  for (const { check, period } of windows) {
    const outcome = evaluate(check, period, clock, data);
    let complete = true;
    for (let day = period.start; day <= period.end; day = addIsoDays(day, 1)) complete &&= data.imported.has(day);
    const monotonic = check.rule.kind === 'spend' ? outcome.state === 'failed' : outcome.state === 'passed';
    if (monotonic || (complete && (outcome.state === 'passed' || outcome.state === 'failed') && checkClosed(check.rule, period, clock))) {
      putResult(db, check.id, period.start, outcome.state === 'passed', outcome.observed);
    } else {
      db.run('DELETE FROM commitment_check_results WHERE check_id = ? AND period_start = ?', [check.id, period.start]);
    }
  }
}

export function canonicalCheckResults(db: Database, clock: CheckClock) {
  if (!hasChecksSchema(db)) return [];
  const { cards } = queryChecks(db, clock, null, clock.date);
  const imported = new Set(queryRows(db, 'SELECT note_date FROM imported_notes WHERE note_date <= ?', [clock.date]).map(row => String(row.note_date)));
  return cards.flatMap(check => {
    if (check.rule.kind === 'manual') return [];
    return check.periods.filter(period => {
      if (period.recorded || (period.state !== 'passed' && period.state !== 'failed')) return false;
      if (check.rule.kind === 'spend' ? period.state === 'failed' : period.state === 'passed') return true;
      if (!checkClosed(check.rule, period, clock)) return false;
      for (let date = period.start; date <= period.end; date = addIsoDays(date, 1)) {
        if (!imported.has(date)) return false;
      }
      return true;
    }).map(period => ({ id: check.id, date: period.start, passed: period.state === 'passed', observed: period.observed }));
  });
}

export function saveCanonicalCheckResults(db: Database, clock: CheckClock): number {
  const results = canonicalCheckResults(db, clock);
  if (!results.length) throw new Error('There are no new results from imported records to save.');
  for (const result of results) putResult(db, result.id, result.date, result.passed, result.observed);
  return results.length;
}
