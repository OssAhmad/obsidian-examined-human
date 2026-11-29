import type { Database } from 'sql.js';
import { queryRows } from '../read-models/sql.ts';
import { engagementScopeIds } from '../domain/engagement-hierarchy.ts';
import { resolveHealth } from '../logger/medical.ts';
import { inputTimeMinutes } from '../domain/time.ts';
import { normalizeValuationUnit } from '../domain/valuation.ts';
import { closingPeriod, daysInPeriod, type Period } from './schedule.ts';
import { compareValue, type Condition, type Predicate } from './conditions.ts';
import { definitions, hasCommitmentSchema, type CommitmentDefinition } from './definitions.ts';
import { captureInitialInheritance, updateStreak } from './streaks.ts';
export interface Evidence {
  predicate: Predicate;
  value: number;
  passed: boolean;
  contributions?: Record<number, number>;
}
export interface CommitmentEvaluation {
  commitmentId: number;
  name: string;
  period: Period;
  passed: boolean;
  evidence: Evidence[];
  scopeIds: number[];
  importedDays: number;
  expectedDays: number;
  previousPassed?: boolean;
}
export function rate(db: Database, unit: string, date: string, reference: string, closing: string): number {
  const key = normalizeValuationUnit(unit);
  if (key === normalizeValuationUnit(reference))
    return 1;
  // Prefer observation-date rates. A newly supplied closing-date observation
  // can explicitly fill missing coverage for this evaluation.
  const lookup = (asOf: string) => queryRows(db, `SELECT r.value FROM valuation_rates r JOIN valuation_rate_sets s ON s.id=r.rate_set_id
  WHERE r.unit_key=? AND s.rate_date<=? ORDER BY s.rate_date DESC LIMIT 1`, [key, asOf])[0];
  const value = Number((lookup(date) ?? lookup(closing))?.value);
  if (!(value > 0))
    throw new Error(`Commitment evaluation needs a valuation rate for ${unit} on ${date}. Add it to the closing Daily Form's Valuation Rates.`);
  return value;
}
function factValue(db: Database, p: Extract<Predicate, {
  kind: 'fact';
}>, period: Period, imported: Set<string>): {
  value: number;
  complete: boolean;
} {
  const fields: Record<string, string> = { 'nutrition.calories': 'calories', 'nutrition.protein': 'protein_g', 'nutrition.carbs': 'carbs_g', 'nutrition.fat': 'fat_g', 'nutrition.salt': 'salt_g', 'nutrition.fiber': 'fiber_g', 'nutrition.cholesterol': 'cholesterol_mg' };
  const nutrition = p.field.startsWith('nutrition.') && !['nutrition.calories', 'nutrition.protein'].includes(p.field);
  const column = p.field.startsWith('nutrition.') ? fields[p.field] : p.field.slice(6);
  if (!column)
    throw new Error('Unknown observation field.');
  const rows = queryRows(db, `SELECT ${nutrition ? 'day' : 'date'} AS day,${column} AS value FROM ${nutrition ? 'daily_meals' : 'daily_metrics'} WHERE ${nutrition ? 'day' : 'date'} BETWEEN ? AND ?`, [period.start, period.end]);
  const known = rows.filter(r => imported.has(String(r.day)) && r.value != null);
  const value = known.reduce((s, r) => s + Number(r.value), 0);
  const coveredDays = new Set(known.map(row => String(row.day)));
  if (nutrition) {
    for (const row of queryRows(db, 'SELECT day FROM daily_meal_assessments WHERE day BETWEEN ? AND ?', [period.start, period.end])) {
      const day = String(row.day);
      if (imported.has(day) && !rows.some(item => String(item.day) === day))
        coveredDays.add(day);
    }
  }
  return { value, complete: [...imported].every(day => coveredDays.has(day)) && !rows.some(r => imported.has(String(r.day)) && r.value == null) };
}
function evaluatePredicate(db: Database, p: Predicate, def: CommitmentDefinition, period: Period, ids: Set<number>, imported: Set<string>, reference: string): Evidence {
  const complete = imported.size === daysInPeriod(period);
  let value = 0, covered = complete;
  const contributions: Record<number, number> = {};
  if (p.kind === 'manual') {
    const rows = queryRows(db, 'SELECT date,time FROM commitment_confirmations WHERE commitment_id=? AND date BETWEEN ? AND ?', [def.id, period.start, period.end]);
    value = rows.filter(r => imported.has(String(r.date)) && (!p.window || inWindow(String(r.time), p.window))).length;
    return { predicate: p, value, passed: value > 0 };
  }
  if (p.kind === 'duration' || p.kind === 'count' || p.kind === 'distinct_days') {
    const days = new Map<string, Array<{
      start: number;
      end: number;
      id: number;
    }>>();
    for (const row of queryRows(db, 'SELECT date,engagement_id,start_time,end_time FROM sessions WHERE date BETWEEN ? AND ?', [period.start, period.end])) {
      const date = String(row.date);
      if (!imported.has(date) || !ids.has(Number(row.engagement_id)))
        continue;
      const start = inputTimeMinutes(String(row.start_time)), end = inputTimeMinutes(String(row.end_time), true);
      if (start == null || end == null)
        continue;
      const left = Math.max(start, p.window?.start ?? 0), right = Math.min(end, p.window?.end ?? 1440);
      if (right <= left)
        continue;
      const entries = days.get(date) ?? [];
      entries.push({ start: left, end: right, id: Number(row.engagement_id) });
      days.set(date, entries);
    }
    if (p.kind === 'distinct_days')
      value = days.size;
    else if (p.kind === 'count')
      value = [...days.values()].reduce((s, a) => s + a.length, 0);
    else
      for (const intervals of days.values()) {
        let right = 0;
        for (const i of intervals.sort((a, b) => a.start - b.start)) {
          value += Math.max(0, i.end - Math.max(i.start, right));
          right = Math.max(right, i.end);
        }
      }
    for (const id of ids) {
      let contribution = 0;
      for (const intervals of days.values()) {
        const own = intervals.filter(i => i.id === id);
        if (p.kind === 'count')
          contribution += own.length;
        else if (p.kind === 'distinct_days')
          contribution += Number(own.length > 0);
        else {
          let right = 0;
          for (const i of own.sort((a, b) => a.start - b.start)) {
            contribution += Math.max(0, i.end - Math.max(i.start, right));
            right = Math.max(right, i.end);
          }
        }
      }
      if (contribution)
        contributions[id] = contribution;
    }
  }
  else if (p.kind === 'money') {
    for (const row of queryRows(db, `SELECT t.date,t.category,t.amount,a.currency FROM transactions t JOIN accounts a ON a.id=t.account_id WHERE t.date BETWEEN ? AND ?`, [period.start, period.end])) {
      const date = String(row.date), amount = Number(row.amount);
      if (!imported.has(date) || !ids.has(Number(row.category)) || !amount)
        continue;
      if (p.direction === 'outflow' && amount > 0 || p.direction === 'inflow' && amount < 0)
        continue;
      const currency = normalizeValuationUnit(String(row.currency ?? ''));
      if (!currency)
        throw new Error('Commitment evaluation needs an account currency.');
      const converted = currency === p.currency ? amount : amount * rate(db, currency, date, reference, period.end) / rate(db, p.currency, date, reference, period.end);
      const measured = p.direction === 'outflow' ? -converted : converted;
      value += measured;
      const id = Number(row.category);
      contributions[id] = (contributions[id] ?? 0) + measured;
    }
  }
  else if (p.kind === 'fact') {
    const fact = factValue(db, p, period, imported);
    value = fact.value;
    covered &&= fact.complete;
  }
  else if (p.kind === 'milestone') {
    value = queryRows(db, 'SELECT date,engagement_id FROM engagement_milestones WHERE name=? COLLATE NOCASE AND date BETWEEN ? AND ?', [p.name, period.start, period.end])
      .filter(r => imported.has(String(r.date)) && ids.has(Number(r.engagement_id))).length;
  }
  else if (p.kind === 'medication') {
    const id = p.catalogId ?? resolveHealth(db, 'medication', p.name).id;
    value = queryRows(db, 'SELECT date,time FROM medication_intakes WHERE medication_id=? AND date BETWEEN ? AND ?', [id, period.start, period.end])
      .filter(r => imported.has(String(r.date)) && (!p.window || inWindow(String(r.time), p.window))).length;
    const known = new Set(queryRows(db, "SELECT date FROM daily_health WHERE medication_state<>'unrecorded' AND date BETWEEN ? AND ?", [period.start, period.end]).map(row => String(row.date)));
    covered &&= [...imported].every(date => known.has(date));
  }
  const monotonic = p.kind !== 'money' || p.direction !== 'net';
  return { predicate: p, value, passed: compareValue(value, p.compare, p.target) && (covered || (monotonic && (p.compare === '>=' || p.compare === '>'))),
    ...(Object.keys(contributions).length ? { contributions } : {}) };
}
function inWindow(raw: string, window: {
  start: number;
  end: number;
}): boolean {
  const minute = inputTimeMinutes(raw);
  return minute !== null && minute >= window.start && minute < window.end;
}
export function evaluate(db: Database, def: CommitmentDefinition, period: Period, reference: string): CommitmentEvaluation {
  const imported = new Set(queryRows(db, 'SELECT DISTINCT note_date FROM imported_notes WHERE note_date BETWEEN ? AND ?', [period.start, period.end]).map(r => String(r.note_date)));
  const ids = new Set(engagementScopeIds(db, def.scopes)), evidence: Evidence[] = [];
  function walk(node: Condition): boolean {
    if ('left' in node) {
      const left = walk(node.left), right = walk(node.right);
      return node.kind === 'and' ? left && right : left || right;
    }
    const result = evaluatePredicate(db, node, def, period, ids, imported, reference);
    evidence.push(result);
    return result.passed;
  }
  return { commitmentId: def.id, name: def.name, period, passed: walk(def.condition), evidence, scopeIds: [...ids],
    importedDays: imported.size, expectedDays: daysInPeriod(period) };
}
export function evaluateClosingCommitments(db: Database, date: string, reference = 'USD'): CommitmentEvaluation[] {
  if (!hasCommitmentSchema(db))
    return [];
  const outcomes: CommitmentEvaluation[] = [];
  for (const def of definitions(db)) {
    const period = closingPeriod(def.schedule, date, def.weekStart, def.start, def.end, def.discontinued);
    if (!period)
      continue;
    captureInitialInheritance(db, def);
    const result = evaluate(db, def, period, normalizeValuationUnit(reference));
    const previous = queryRows(db, 'SELECT passed FROM commitment_results WHERE commitment_id=? AND period_start=? AND period_end=?',
      [def.id, period.start, period.end])[0];
    if (previous) result.previousPassed = Number(previous.passed) === 1;
    db.run(`INSERT INTO commitment_results(commitment_id,period_start,period_end,passed,evidence) VALUES(?,?,?,?,?)
   ON CONFLICT(commitment_id,period_start,period_end) DO UPDATE SET passed=excluded.passed,evidence=excluded.evidence,recorded_at=CURRENT_TIMESTAMP`, [def.id, period.start, period.end, Number(result.passed), JSON.stringify({ predicates: result.evidence, scopeIds: result.scopeIds, importedDays: result.importedDays, expectedDays: result.expectedDays })]);
    outcomes.push(result);
    updateStreak(db, def, date);
  }
  return outcomes;
}
