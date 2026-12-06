import type { Database } from 'sql.js';
import { queryRows } from '../read-models/sql.ts';
import { addIsoDays } from '../domain/date.ts';
import { splitQuotedFields } from '../forms/command-fields.ts';
import { calendarPeriod, closingPeriod, daysInPeriod, parseLifetime } from './schedule.ts';
import { ensureSchema, definitions, resolveCommitment, createCommitment, discontinueCommitment, type CommitmentDefinition } from './definitions.ts';
export function updateStreak(db: Database, def: CommitmentDefinition, through: string): void {
  const rows = queryRows(db, 'SELECT period_start,period_end,passed FROM commitment_results WHERE commitment_id=? ORDER BY period_end', [def.id]);
  if (def.schedule.kind === 'once' || def.schedule.kind === 'anniversary')
    return;
  let local = 0, longest = 0, last: string | null = null, continuousFromStart = true;
  for (const row of rows) {
    const start = String(row.period_start), end = String(row.period_end);
    const gapStart = last ? addIsoDays(last, 1) : def.start;
    for (let d = gapStart; d < start; d = addIsoDays(d, 1)) {
      if (closingPeriod(def.schedule, d, def.weekStart, def.start, def.end, def.discontinued)) {
        local = 0;
        continuousFromStart = false;
        break;
      }
    }
    if (Number(row.passed) === 1)
      local++;
    else {
      local = 0;
      continuousFromStart = false;
    }
    longest = Math.max(longest, local);
    last = end;
  }
  const scanStart = last ? addIsoDays(last, 1) : def.start;
  let missing = false;
  for (let d = scanStart; d <= through; d = addIsoDays(d, 1))
    if (closingPeriod(def.schedule, d, def.weekStart, def.start, def.end, def.discontinued)) {
      missing = true;
      break;
    }
  if (missing)
    local = 0;
  const continuous = continuousFromStart && !missing ? local + def.inherited : local;
  db.run('UPDATE commitments SET local_streak=?,longest_streak=?,continuous_streak=? WHERE id=?', [local, longest, continuous, def.id]);
}
/** Convert using the actual calendar duration represented by the successful
 * predecessor periods, never by duplicating historical results. */
function inheritedDays(db: Database, def: CommitmentDefinition, transition: string): number {
  if (def.schedule.kind === 'once' || def.schedule.kind === 'anniversary' || (def.end && def.end < addIsoDays(transition, -1)))
    return 0;
  const rows = queryRows(db, 'SELECT period_start,period_end,passed FROM commitment_results WHERE commitment_id=? AND period_end<? ORDER BY period_end DESC', [def.id, transition]);
  if (!rows.length)
    return 0;
  let days = 0, expected = addIsoDays(transition, -1);
  for (const row of rows) {
    const period = { start: String(row.period_start), end: String(row.period_end) };
    if (Number(row.passed) !== 1)
      break;
    while (expected > period.end && !closingPeriod(def.schedule, expected, def.weekStart, def.start, def.end, def.discontinued))
      expected = addIsoDays(expected, -1);
    if (period.end !== expected)
      break;
    days += daysInPeriod(period);
    expected = addIsoDays(period.start, -1);
  }
  if (days > 0) {
    let earlier = false;
    for (let d = def.start; d <= expected; d = addIsoDays(d, 1))
      if (closingPeriod(def.schedule, d, def.weekStart, def.start, def.end, def.discontinued)) {
        earlier = true;
        break;
      }
    if (!earlier)
      days += def.inheritedDays;
  }
  return days;
}
function convertDays(days: number, successor: CommitmentDefinition, transition: string): number {
  if (successor.schedule.kind === 'once' || successor.schedule.kind === 'anniversary') return 0;
  let count = 0, date = addIsoDays(transition, -1);
  // Count whole target periods ending before the transition; partial units
  // remain represented by the predecessor's history rather than rounded up.
  while (days > 0) {
    const period = calendarPeriod(successor.schedule, date, successor.weekStart, { start: '0001-01-01', end: null });
    if (!period) {
      date = addIsoDays(date, -1);
      continue;
    }
    const length = daysInPeriod(period);
    if (length > days)
      break;
    days -= length;
    count++;
    date = addIsoDays(period.start, -1);
  }
  return count;
}
/** Compute inherited streak and days from stored predecessor results without writing. */
export function previewInheritedStreak(db: Database, successor: CommitmentDefinition): { count: number; days: number } {
  const predecessors = definitions(db).filter(def => def.successor === successor.id && def.inherit);
  if (!predecessors.length) return { count: successor.inherited, days: successor.inheritedDays };
  const days = Math.max(...predecessors.map(def => inheritedDays(db, def, successor.start)));
  return { count: convertDays(days, successor, successor.start), days };
}
/** Future successors capture their final inheritance at their first actual
 * closing evaluation, after predecessor periods have had a chance to close. */
export function captureInitialInheritance(db: Database, successor: CommitmentDefinition): void {
  if (queryRows(db, 'SELECT 1 FROM commitment_results WHERE commitment_id=? LIMIT 1', [successor.id]).length) return;
  const predecessors = definitions(db).filter(def => def.successor === successor.id && def.inherit);
  if (!predecessors.length) return;
  const { count, days } = previewInheritedStreak(db, successor);
  db.run('UPDATE commitments SET inherited_streak=?,inherited_days=?,continuous_streak=? WHERE id=?',
    [count, days, count, successor.id]);
  successor.inherited = count;
  successor.inheritedDays = days;
}
/** COMMITMENT_SUPERSEDE | [old names] | inherit=true/false | new definition ... */
export function supersedeCommitments(db: Database, args: string[], weekStart: number): void {
  db.run('SAVEPOINT commitment_succession');
  try {
    applySuccession(db, args, weekStart);
  } catch (error) {
    db.run('ROLLBACK TO commitment_succession');
    throw error;
  } finally {
    db.run('RELEASE commitment_succession');
  }
}
function applySuccession(db: Database, args: string[], weekStart: number): void {
  ensureSchema(db);
  const [selectors, inherit, ...creation] = args;
  if (inherit !== 'inherit=true' && inherit !== 'inherit=false')
    throw new Error('Specify inherit=true or inherit=false.');
  const names = selectors.startsWith('[') && selectors.endsWith(']') ? splitQuotedFields(selectors.slice(1, -1), ',') : [selectors];
  const ids = [...new Set(names.map(name => resolveCommitment(db, name.trim())))];
  const previous = definitions(db).filter(def => ids.includes(def.id));
  const transition = parseLifetime(creation[1]).start;
  if (!previous.length || previous.some(def => def.discontinued || transition < def.start))
    throw new Error('Cannot supersede a discontinued or invalid predecessor.');
  const id = createCommitment(db, creation, weekStart);
  const successor = definitions(db).find(def => def.id === id)!;
  const days = inherit === 'inherit=true' ? Math.max(...previous.map(def => inheritedDays(db, def, transition))) : 0;
  const inherited = convertDays(days, successor, transition);
  for (const def of previous) {
    discontinueCommitment(db, '#' + def.id, transition);
    db.run('UPDATE commitments SET successor_id=?,inherit_streak=? WHERE id=?', [id, Number(inherit === 'inherit=true'), def.id]);
  }
  db.run('UPDATE commitments SET inherited_streak=?,inherited_days=?,continuous_streak=? WHERE id=?', [inherited, days, inherited, id]);
}
