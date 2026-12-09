import type { Database } from 'sql.js';
import { hasTableColumns, queryRows } from '../read-models/sql.ts';
import type { EngagementScope } from '../domain/engagement-hierarchy.ts';
import { resolveEntity, lastInsertId, resolveTaxonomy } from '../logger/database-utils.ts';
import { resolveHealth } from '../logger/medical.ts';
import { requireIsoDate } from '../domain/date.ts';
import { normalizeInputTime } from '../domain/time.ts';
import { decodeSelector, splitQuotedFields, decodeCommandValue } from '../forms/command-fields.ts';
import { parseLifetime, parseSchedule, parseWeekday, type Schedule } from './schedule.ts';
import { parseCondition, type Condition } from './conditions.ts';
import { parseWeeklyFixedSlots, withWeeklyFixedSlots } from './fixed-slots.ts';
export function hasCommitmentSchema(db: Database): boolean {
  return hasTableColumns(db, 'commitments', ['schedule', 'week_start', 'condition', 'continuous_streak'])
    && hasTableColumns(db, 'commitment_results', ['period_start', 'period_end', 'evidence'])
    && hasTableColumns(db, 'commitment_confirmations', ['date', 'time']);
}
export interface CommitmentDefinition {
  id: number;
  name: string;
  start: string;
  end: string | null;
  discontinued: string | null;
  schedule: Schedule;
  weekStart: number;
  condition: Condition;
  scopes: EngagementScope[];
  successor: number | null;
  inherit: boolean;
  inherited: number;
  inheritedDays: number;
  plannedStart: string | null;
  plannedEnd: string | null;
  color: string | null;
  emoji: string | null;
  notes: string | null;
  streakEnabled: boolean | null;
}
export function definitions(db: Database): CommitmentDefinition[] {
  return queryRows(db, 'SELECT * FROM commitments ORDER BY id').map(row => {
    const schedule = JSON.parse(String(row.schedule)) as Schedule;
    return {
    id: Number(row.id), name: String(row.name), start: String(row.start_date), end: row.end_date == null ? null : String(row.end_date),
    discontinued: row.discontinued_on == null ? null : String(row.discontinued_on), schedule,
    weekStart: Number(row.week_start), condition: JSON.parse(String(row.condition)) as Condition,
    scopes: queryRows(db, 'SELECT engagement_id,recursive FROM commitment_engagements WHERE commitment_id=?', [row.id]).map(s => ({ id: Number(s.engagement_id), recursive: Number(s.recursive) === 1 })),
    successor: row.successor_id == null ? null : Number(row.successor_id), inherit: Number(row.inherit_streak) === 1, inherited: Number(row.inherited_streak), inheritedDays: Number(row.inherited_days),
    plannedStart: schedule.overnight?.start ?? (row.planned_start==null?null:String(row.planned_start)), plannedEnd:schedule.overnight?.end ?? (row.planned_end==null?null:String(row.planned_end)),
    color:row.color==null?null:String(row.color), emoji:row.emoji==null?null:String(row.emoji), notes:row.notes==null?null:String(row.notes),
    streakEnabled: row.streak_enabled == null ? null : Number(row.streak_enabled) === 1,
    };
  });
}

/** Native reports show streaks only for open-ended recurring commitments.
 * An explicit opt-out does not erase historical counters or SQL access. */
export function streakEligible(def: Pick<CommitmentDefinition, 'schedule' | 'end' | 'streakEnabled'>): boolean {
  return def.schedule.kind !== 'once' && def.schedule.kind !== 'anniversary' && def.end === null && def.streakEnabled !== false;
}

function streakPreference(db: Database, raw: string | null): number | null {
  if (!hasTableColumns(db, 'commitments', ['streak_enabled'])) throw new Error('Update the database schema before setting a commitment streak preference.');
  if (raw === null || raw.toLowerCase() === 'auto') return null;
  if (raw.toLowerCase() === 'true') return 1;
  if (raw.toLowerCase() === 'false') return 0;
  throw new Error('Use streak_enabled=true, false or auto.');
}
export function resolveCommitment(db: Database, selector: string): number {
  selector = decodeSelector(selector);
  const byId = /^#(\d+)$/.exec(selector.trim());
  const row = queryRows(db, byId ? 'SELECT id FROM commitments WHERE id=?' : 'SELECT id FROM commitments WHERE name=? COLLATE NOCASE', [byId ? Number(byId[1]) : selector.trim()])[0];
  if (!row)
    throw new Error(`Unknown commitment: ${selector}`);
  return Number(row.id);
}
export function parseScopes(db: Database, raw: string): EngagementScope[] {
  const text = raw.trim();
  const entries = text.startsWith('[') && text.endsWith(']') ? splitQuotedFields(text.slice(1, -1), ',') : [text];
  const ids = new Map<number, boolean>();
  for (const entry of entries) {
    const match = /^recursive\((.+)\)$/i.exec(entry.trim());
    const name = decodeSelector(match?.[1] ?? entry);
    const entity = resolveEntity(db, name, 'engagements');
    if (!entity)
      throw new Error(`Unknown commitment engagement: ${name}`);
    ids.set(entity.id, !!match || !!ids.get(entity.id));
  }
  if (!ids.size)
    throw new Error('A commitment requires at least one engagement.');
  return [...ids].map(([id, recursive]) => ({ id, recursive }));
}
export function ensureSchema(db: Database): void {
  if (!hasCommitmentSchema(db))
    throw new Error('Update to schema v1 to enable the new commitment model.');
}
function resolveCondition(db: Database, node: Condition): Condition {
  if ('left' in node)
    return { ...node, left: resolveCondition(db, node.left), right: resolveCondition(db, node.right) };
  if ('target' in node && !Number.isFinite(node.target))
    throw new Error('Commitment target must be finite.');
  if (node.kind === 'exercise' && node.exercise) {
    const exercise = resolveEntity(db, node.exercise, 'exercises');
    if (!exercise) throw new Error(`Unknown exercise: ${node.exercise}`);
    return { ...node, exercise: exercise.name, exerciseId: exercise.id };
  }
  if (node.kind === 'medication')
    return { ...node, catalogId: resolveHealth(db, 'medication', node.name).id };
  if ((node.kind === 'duration' || node.kind === 'count' || node.kind === 'distinct_days') && node.sessionType) {
    const type = resolveTaxonomy(db, 'session_types', node.sessionType);
    if (!type) throw new Error(`Unknown or inactive session type: ${node.sessionType}`);
    return { ...node, sessionType: type.code };
  }
  return node;
}
export function hasManualCondition(node: Condition): boolean {
  return 'left' in node ? hasManualCondition(node.left) || hasManualCondition(node.right) : node.kind === 'manual';
}
// Keep the schema's same-day CHECK intact. Overnight display plans live in
// schedule JSON, separate from evaluation and from persisted session facts.
function encodePlannedTimes(schedule: Schedule, start: string | null, end: string | null, single: boolean) {
  const clean = { ...schedule };
  delete clean.overnight;
  if (start && end && start > end) {
    if (!single && (clean.kind === 'once' || clean.kind === 'weekly' || clean.kind === 'monthly' || clean.kind === 'seasonal' || clean.kind === 'yearly'))
      throw new Error('Use overnight planned times only on a single-day cadence, or use weekly fixed slots.');
    clean.overnight = { start, end };
    return { schedule: clean, start: null, end: null };
  }
  return { schedule: clean, start, end };
}

export function createCommitment(db: Database, args: string[], defaultWeekStart = 1): number {
  ensureSchema(db);
  const [rawName, lifetime, scope, scheduleRaw, conditionRaw, ...options] = args;
  const name = decodeSelector(rawName ?? '');
  if (!name?.trim())
    throw new Error('Commitment name is required.');
  const { start, end } = parseLifetime(lifetime);
  const schedule = parseSchedule(scheduleRaw), condition = resolveCondition(db, parseCondition(conditionRaw)), scopes = parseScopes(db, scope);
  const opts = new Map<string, string>();
  for (const option of options) {
    const i = option.indexOf('='), key = option.slice(0, i).trim().toLowerCase();
    if (i < 1 || !['week_start', 'planned_start', 'planned_end', 'fixed_slots', 'color', 'emoji', 'notes', 'streak_enabled'].includes(key) || opts.has(key))
      throw new Error(`Unknown or duplicate commitment option: ${option}`);
    opts.set(key, decodeCommandValue(option.slice(i + 1)) ?? '');
  }
  const first = opts.has('week_start') ? parseWeekday(opts.get('week_start')!) : defaultWeekStart;
  const plannedStart = opts.has('planned_start') ? normalizeInputTime(opts.get('planned_start')!) : null;
  const plannedEnd = opts.has('planned_end') ? normalizeInputTime(opts.get('planned_end')!, true) : null;
  if (opts.has('planned_start') || opts.has('planned_end')) {
    if (!plannedStart || !plannedEnd || plannedStart === plannedEnd)
      throw new Error('Provide a valid planned start and end.');
  }
  const rawSlots = opts.get('fixed_slots');
  const storedSchedule = withWeeklyFixedSlots(schedule, rawSlots ? parseWeeklyFixedSlots(rawSlots) : [], condition, plannedStart, plannedEnd);
  const planned = encodePlannedTimes(storedSchedule, plannedStart, plannedEnd, schedule.kind === 'once' && (end ?? start) === start);
  const color = opts.get('color') ?? null;
  const preference = opts.has('streak_enabled') ? streakPreference(db, opts.get('streak_enabled')!) : null;
  if (color && !/^#[0-9a-f]{6}$/i.test(color))
    throw new Error('Use #RRGGBB for commitment color.');
  db.run(`INSERT INTO commitments(name,start_date,end_date,schedule,week_start,condition,planned_start,planned_end,color,emoji,notes)
  VALUES(?,?,?,?,?,?,?,?,?,?,?)`, [name.trim(), start, schedule.kind === 'once' ? (end ?? start) : end, JSON.stringify(planned.schedule), first, JSON.stringify(condition),
    planned.start, planned.end, color, opts.get('emoji') ?? null, opts.get('notes') ?? null]);
  const id = lastInsertId(db);
  if (opts.has('streak_enabled')) db.run('UPDATE commitments SET streak_enabled=? WHERE id=?', [preference, id]);
  for (const s of scopes)
    db.run('INSERT INTO commitment_engagements VALUES(?,?,?)', [id, s.id, Number(s.recursive)]);
  return id;
}
export function discontinueCommitment(db: Database, selector: string, date: string): void {
  ensureSchema(db);
  requireIsoDate(date, 'Discontinuation date');
  const id = resolveCommitment(db, selector), def = definitions(db).find(d => d.id === id)!;
  if (def.discontinued || date < def.start)
    throw new Error('Invalid or already discontinued commitment.');
  if (queryRows(db, 'SELECT 1 FROM commitment_results WHERE commitment_id=? AND period_end>=? LIMIT 1', [id, date]).length)
    throw new Error('Cannot discontinue before an evaluated occurrence.');
  db.run('UPDATE commitments SET discontinued_on=? WHERE id=?', [date, id]);
}
export function updateCommitment(db: Database, selector: string, fields: Map<string, string | null>, date: string): void {
  ensureSchema(db);
  const id = resolveCommitment(db, selector), def = definitions(db).find(d => d.id === id)!;
  const pairedFields=['start_date','end_date','planned_start','planned_end'];
  const semanticFields=['schedule','condition','fixed_slots'];
  if ([...pairedFields,...semanticFields].some(key => fields.has(key))) {
    if (date >= def.start) throw new Error('Active commitment semantics are immutable; supersede it instead.');
    const value=(key:string,fallback:string|null)=>fields.has(key)?fields.get(key)??null:fallback;
    const start=value('start_date',def.start),end=value('end_date',def.end);
    if(!start)throw new Error('Commitment start date is required.');
    requireIsoDate(start,'Start date');
    if(end)requireIsoDate(end,'End date');
    if(end&&end<start)throw new Error('Commitment end precedes start.');
    const rawStart=value('planned_start',def.plannedStart),rawEnd=value('planned_end',def.plannedEnd);
    const plannedStart=rawStart?normalizeInputTime(rawStart):null,plannedEnd=rawEnd?normalizeInputTime(rawEnd,true):null;
    if((rawStart||rawEnd)&&(!plannedStart||!plannedEnd||plannedStart===plannedEnd))
      throw new Error('Provide a valid planned start and end, or clear both.');
    const scheduleText = fields.get('schedule'), conditionText = fields.get('condition');
    if ((fields.has('schedule') && !scheduleText) || (fields.has('condition') && !conditionText))
      throw new Error('Schedule and condition cannot be cleared.');
    const schedule = scheduleText ? parseSchedule(scheduleText) : def.schedule;
    const condition = conditionText ? resolveCondition(db,parseCondition(conditionText)) : def.condition;
    const existingSlots=def.schedule.kind==='weekly' ? def.schedule.fixedSlots??[] : [];
    const rawSlots = fields.get('fixed_slots');
    const slots = fields.has('fixed_slots') ? (rawSlots ? parseWeeklyFixedSlots(rawSlots) : []) : existingSlots;
    const storedSchedule = withWeeklyFixedSlots(schedule,slots,condition,plannedStart,plannedEnd);
    const planned = encodePlannedTimes(storedSchedule,plannedStart,plannedEnd,schedule.kind === 'once' && (end ?? start) === start);
    db.run('UPDATE commitments SET start_date=?,end_date=?,planned_start=?,planned_end=?,schedule=?,condition=? WHERE id=?',
      [start,end,planned.start,planned.end,JSON.stringify(planned.schedule),JSON.stringify(condition),id]);
  }
  for (const [key, value] of fields) {
    if(pairedFields.includes(key)||semanticFields.includes(key))continue;
    if (key === 'streak_enabled') {
      db.run('UPDATE commitments SET streak_enabled=? WHERE id=?', [streakPreference(db, value), id]);
      continue;
    }
    if (['name', 'emoji', 'color', 'notes'].includes(key)) {
      if (key === 'name' && !value)
        throw new Error('Commitment name cannot be empty.');
      if (key === 'color' && value && !/^#[0-9a-f]{6}$/i.test(value))
        throw new Error('Use #RRGGBB.');
      db.run(`UPDATE commitments SET ${key}=? WHERE id=?`, [value, id]);
      continue;
    }
    if (date >= def.start)
      throw new Error('Active commitment semantics are immutable; supersede it instead.');
    if (key === 'week_start' && value)
      db.run('UPDATE commitments SET week_start=? WHERE id=?', [parseWeekday(value), id]);
    else if (key === 'scope' && value) {
      const scopes = parseScopes(db, value);
      db.run('DELETE FROM commitment_engagements WHERE commitment_id=?', [id]);
      for (const scope of scopes)
        db.run('INSERT INTO commitment_engagements VALUES(?,?,?)', [id, scope.id, Number(scope.recursive)]);
    }
    else
      throw new Error(`Unsupported commitment field: ${key}`);
  }
}
