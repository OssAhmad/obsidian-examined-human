import type { Database } from 'sql.js';
import { hasTableColumns, queryRows } from '../read-models/sql.ts';
import { engagementScopeIds } from '../domain/engagement-hierarchy.ts';
import { resolveHealth } from '../logger/medical.ts';
import { inputTimeMinutes } from '../domain/time.ts';
import { normalizeValuationUnit } from '../domain/valuation.ts';
import { closingPeriod, daysInPeriod, type Period } from './schedule.ts';
import { exerciseSetValue } from './exercise-evidence.ts';
import { compareValue, type Condition, type Predicate } from './conditions.ts';
import { definitions, hasCommitmentSchema, type CommitmentDefinition } from './definitions.ts';
import type { SqlRuleResult } from './sql-rules.ts';
import { captureInitialInheritance, updateStreak } from './streaks.ts';
import { importedSessionObservations, measureSessionEvidence } from './session-evidence.ts';
import { importedServingEvidence, type ServingEvidenceRow, type SessionEvidenceRow } from './evidence-details.ts';
export interface Evidence {
  predicate: Predicate;
  value: number;
  passed: boolean;
  contributions?: Record<number, number>;
  sessions?: SessionEvidenceRow[];
  servings?: ServingEvidenceRow[];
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
  observedDates: Set<string>;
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
  return { value, observedDates: coveredDays, complete: [...imported].every(day => coveredDays.has(day)) && !rows.some(r => imported.has(String(r.day)) && r.value == null) };
}
function evaluatePredicate(db: Database, p: Predicate, def: CommitmentDefinition, period: Period, ids: Set<number>, imported: Set<string>, reference: string): Evidence {
  if (p.kind === 'sql') throw new Error('Advanced SQL must be evaluated by the isolated worker.');
  const complete = imported.size === daysInPeriod(period);
  let value = 0, covered = complete;
  let contributions: Record<number, number> = {};
  let sessions: SessionEvidenceRow[] | undefined;
  let servings: ServingEvidenceRow[] | undefined;
  if (p.kind === 'manual') {
    const rows = queryRows(db, 'SELECT date,time FROM commitment_confirmations WHERE commitment_id=? AND date BETWEEN ? AND ?', [def.id, period.start, period.end]);
    value = rows.filter(r => imported.has(String(r.date)) && (!p.window || inWindow(String(r.time), p.window))).length;
    return { predicate: p, value, passed: value > 0 };
  }
  if (p.kind === 'duration' || p.kind === 'count' || p.kind === 'distinct_days') {
    const result = measureSessionEvidence(importedSessionObservations(db, period, imported), ids, period, p);
    value = result.value;
    contributions = result.contributions;
    sessions = result.sessions;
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
  else if (p.kind === 'exercise') {
    if (hasTableColumns(db, 'exercise_sets', ['session_exercise_id', 'weight', 'reps', 'distance'])) {
      const hasMinutes = hasTableColumns(db, 'exercise_sets', ['duration_minutes']);
      const hasSeconds = hasTableColumns(db, 'exercise_sets', ['duration_seconds']);
      for (const row of queryRows(db, `SELECT s.date,s.engagement_id,e.id AS exercise_id,e.name,x.weight,x.reps,x.distance,
        ${hasMinutes ? 'x.duration_minutes' : 'NULL'} AS minutes, ${hasSeconds ? 'x.duration_seconds' : 'NULL'} AS seconds
        FROM sessions s JOIN session_exercises se ON se.session_id=s.id
        JOIN exercises e ON e.id=se.exercise_id JOIN exercise_sets x ON x.session_exercise_id=se.id
        WHERE s.date BETWEEN ? AND ?`, [period.start, period.end])) {
        const engagement = Number(row.engagement_id);
        if (!imported.has(String(row.date)) || !ids.has(engagement) || (p.exerciseId != null
          ? Number(row.exercise_id) !== p.exerciseId : p.exercise != null && String(row.name).toLowerCase() !== p.exercise.toLowerCase())) continue;
        const amount = exerciseSetValue(p.metric, { weight: Number(row.weight), reps: Number(row.reps), distance: Number(row.distance),
          duration_minutes: row.minutes == null ? null : Number(row.minutes), duration_seconds: Number(row.seconds) });
        value += amount;
        if (amount) contributions[engagement] = (contributions[engagement] ?? 0) + amount;
      }
    }
  }
  else if (p.kind === 'fact') {
    const fact = factValue(db, p, period, imported);
    value = fact.value;
    covered &&= fact.complete;
    if (p.field.startsWith('nutrition.')) servings = importedServingEvidence(db, p.field, period, fact.observedDates);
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
    ...(Object.keys(contributions).length ? { contributions } : {}), ...(sessions ? { sessions } : {}), ...(servings ? { servings } : {}) };
}
function inWindow(raw: string, window: {
  start: number;
  end: number;
}): boolean {
  const minute = inputTimeMinutes(raw);
  return minute !== null && minute >= window.start && minute < window.end;
}
export function canonicalDayDates(db:Database,start:string,end:string):Set<string>{
  const saved = queryRows(db, 'SELECT note_date AS day FROM imported_notes WHERE note_date BETWEEN ? AND ? UNION SELECT date AS day FROM daily_metrics WHERE date BETWEEN ? AND ?', [start,end,start,end]);
  if(hasTableColumns(db,'eh_daily_review',['date','validated'])){
    saved.push(...queryRows(db,'SELECT date AS day FROM eh_daily_review WHERE validated=1 AND date BETWEEN ? AND ?',[start,end]));
  }
  return new Set(saved.map(row=>String(row.day)));
}
export function evaluate(db: Database, def: CommitmentDefinition, period: Period, reference: string, sqlPassed?: boolean,
  options?: {through?:string;excludeDates?:ReadonlySet<string>}): CommitmentEvaluation {
  const imported = canonicalDayDates(db,period.start,options?.through??period.end);
  for(const date of options?.excludeDates??[])imported.delete(date);
  const ids = new Set(engagementScopeIds(db, def.scopes)), evidence: Evidence[] = [];
  function walk(node: Condition): boolean {
    if ('left' in node) {
      const left = walk(node.left), right = walk(node.right);
      return node.kind === 'and' ? left && right : left || right;
    }
    if (node.kind === 'sql' && sqlPassed !== undefined) {
      evidence.push({ predicate: node, value: Number(sqlPassed), passed: sqlPassed });
      return sqlPassed;
    }
    const result = evaluatePredicate(db, node, def, period, ids, imported, reference);
    evidence.push(result);
    return result.passed;
  }
  return { commitmentId: def.id, name: def.name, period, passed: walk(def.condition), evidence, scopeIds: [...ids],
    importedDays: imported.size, expectedDays: daysInPeriod(period) };
}
export function evaluateClosingCommitments(db: Database, date: string, reference = 'USD', sqlResults?: ReadonlyMap<number, SqlRuleResult>): CommitmentEvaluation[] {
  if (!hasCommitmentSchema(db))
    return [];
  const outcomes: CommitmentEvaluation[] = [];
  for (const def of definitions(db)) {
    const period = closingPeriod(def.schedule, date, def.weekStart, def.start, def.end, def.discontinued);
    if (!period)
      continue;
    if (def.condition.kind !== 'sql' && sqlResults) continue;
    const sql = sqlResults?.get(def.id);
    if (def.condition.kind === 'sql') {
      if (!sql) continue;
      if (sql.status !== 'pass' && sql.status !== 'fail') {
        db.run('DELETE FROM commitment_results WHERE commitment_id=? AND period_start=? AND period_end=?', [def.id, period.start, period.end]);
        updateStreak(db, def, date);
        continue;
      }
    }
    captureInitialInheritance(db, def);
    const result = evaluate(db, def, period, normalizeValuationUnit(reference), sql && sql.status === 'pass');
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
