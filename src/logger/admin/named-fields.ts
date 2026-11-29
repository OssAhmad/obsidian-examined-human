import type { Database, SqlValue } from 'sql.js';
import { resolveEntity, queryRows, resolveTaxonomy, requireIsoDate, ensureAlias, parseAliases, type AliasEntityTable } from '../database-utils.ts';
import { validateParent } from '../../domain/engagement-hierarchy.ts';
import { normalizeValuationUnit } from '../../domain/valuation.ts';
import { queryHealthCatalog, type HealthCatalogKind } from '../../read-models/medical.ts';
import { writeHealthCatalog } from '../medical.ts';
import { updateCommitment, resolveCommitment } from '../../commitments/definitions.ts';
import { decodeSelector, parseNamedFields } from '../../forms/command-fields.ts';
export { splitAdminFields, isNamedUpdate, parseNamedFields } from '../../forms/command-fields.ts';
const FOOD_NUMERIC = ['calories_kcal_per_100g', 'protein_g_per_100g', 'carbs_g_per_100g', 'fat_g_per_100g', 'salt_g_per_100g', 'fiber_g_per_100g', 'cholesterol_mg_per_100g'];
const TABLES: Record<string, {
  table: AliasEntityTable;
  fields: readonly string[];
}> = {
  ENGAGEMENT_UPDATE: { table: 'engagements', fields: ['name', 'type', 'status', 'start_date', 'target_date', 'completion_date', 'notes', 'parent', 'color', 'emoji', 'linked_note_path', 'aliases'] },
  ACCOUNT_UPDATE: { table: 'accounts', fields: ['name', 'type', 'currency', 'address', 'aliases'] },
  FOOD_UPDATE: { table: 'foods', fields: ['name', 'category', 'notes', ...FOOD_NUMERIC, 'aliases'] },
  EXERCISE_UPDATE: { table: 'exercises', fields: ['name', 'category', 'aliases'] },
};
function updateField(db: Database, table: AliasEntityTable, id: number, key: string, raw: string | null): void {
  let column = key, value: SqlValue = raw;
  if (key === 'name') {
    if (!raw?.trim())
      throw new Error('Name cannot be empty.');
    const existing = resolveEntity(db, raw, table);
    if (existing && existing.id !== id)
      throw new Error('Name conflicts with another canonical name or alias.');
  }
  if (table === 'engagements') {
    if (key === 'type' || key === 'status') {
      if (key === 'type' && !raw)
        throw new Error('Engagement type is required.');
      const tax = raw ? resolveTaxonomy(db, key === 'type' ? 'engagement_types' : 'engagement_statuses', raw) : null;
      if (raw && !tax)
        throw new Error(`Unknown engagement ${key}: ${raw}`);
      column = key + '_id';
      value = tax?.id ?? null;
    }
    else if (key === 'parent') {
      const parent = raw ? resolveEntity(db, raw, 'engagements') : null;
      if (raw && !parent)
        throw new Error(`Unknown parent: ${raw}`);
      validateParent(db, id, parent?.id ?? null);
      column = 'parent_id';
      value = parent?.id ?? null;
    }
    else if (key.endsWith('_date') && raw)
      requireIsoDate(raw, key);
    else if (key === 'color' && raw && !/^#[0-9a-f]{6}$/i.test(raw))
      throw new Error('Use #RRGGBB for color.');
    else if (key === 'linked_note_path' && raw) {
      if (/^(?:[\\/]|[A-Za-z]:)/.test(raw) || raw.split(/[\\/]/).includes('..') || !raw.toLowerCase().endsWith('.md'))
        throw new Error('Use a vault-relative Markdown note path.');
      value = raw.replace(/\\/g, '/');
    }
  }
  if (table === 'accounts' && key === 'currency' && raw)
    value = normalizeValuationUnit(raw);
  if (table === 'foods' && FOOD_NUMERIC.includes(key)) {
    const nullable = key === 'fiber_g_per_100g' || key === 'cholesterol_mg_per_100g';
    if (raw === null && nullable)
      value = null;
    else if (raw == null || raw === '' || !Number.isFinite(Number(raw)) || Number(raw) < 0)
      throw new Error(`${key} requires a nonnegative number.`);
    else
      value = Number(raw);
  }
  db.run(`UPDATE ${table} SET ${column}=? WHERE id=?`, [value, id]);
}
const HEALTH: Record<string, HealthCatalogKind> = { MEASUREMENT_UPDATE: 'measurement', PROCEDURE_UPDATE: 'procedure', MEDICATION_UPDATE: 'medication', SYMPTOM_UPDATE: 'symptom' };
const TAXONOMIES: Record<string, string> = { SESSION_TYPE_UPDATE: 'session_types', ENGAGEMENT_TYPE_UPDATE: 'engagement_types', ENGAGEMENT_STATUS_UPDATE: 'engagement_statuses' };
export interface AdminFieldChange {
  command: string;
  entity: string;
  field: string;
  before: string | null;
  after: string | null;
}
function applyFields(db: Database, command: string, args: string[], date: string): void {
  const fields = parseNamedFields(args.slice(1));
  args = [decodeSelector(args[0]), ...args.slice(1)];
  if (command === 'COMMITMENT_UPDATE') {
    updateCommitment(db, args[0], fields, date);
    return;
  }
  if (TAXONOMIES[command]) {
    const table = TAXONOMIES[command], row = queryRows(db, `SELECT id FROM ${table} WHERE code=? COLLATE NOCASE`, [args[0]])[0];
    if (!row)
      throw new Error(`Unknown taxonomy code: ${args[0]}`);
    for (const [key, raw] of fields) {
      if (!['label', 'description', 'is_active', 'sort_order'].includes(key))
        throw new Error(`Unknown taxonomy field: ${key}`);
      let value: SqlValue = raw;
      if (key === 'label' && !raw)
        throw new Error('Label cannot be empty.');
      if (key === 'is_active') {
        if (raw === 'true' || raw === '1')
          value = 1;
        else if (raw === 'false' || raw === '0')
          value = 0;
        else
          throw new Error('is_active must be true or false.');
      }
      if (key === 'sort_order') {
        if (raw == null || raw === '' || !Number.isSafeInteger(Number(raw)))
          throw new Error('sort_order must be an integer.');
        value = Number(raw);
      }
      db.run(`UPDATE ${table} SET ${key}=? WHERE id=?`, [value, row.id]);
    }
    return;
  }
  if (HEALTH[command]) {
    const kind = HEALTH[command];
    const old = queryHealthCatalog(db, kind).filter(row => [row.name, ...row.aliases].some(name => name.toLowerCase() === args[0].toLowerCase()));
    if (old.length !== 1)
      throw new Error(`Expected one existing ${kind}: ${args[0]}`);
    const allowed = ['name', 'aliases', ...(kind === 'measurement' ? ['unit', 'value_type'] : kind === 'medication' ? ['unit'] : [])];
    for (const key of fields.keys())
      if (!allowed.includes(key))
        throw new Error(`Unknown ${kind} field: ${key}`);
    const row = old[0];
    writeHealthCatalog(db, { kind, id: row.id, name: fields.has('name') ? fields.get('name') ?? '' : row.name,
      unit: fields.has('unit') ? fields.get('unit') ?? '' : row.unit, valueType: fields.has('value_type') ? fields.get('value_type') ?? '' : row.valueType,
      aliases: fields.has('aliases') ? parseAliases(fields.get('aliases') ?? '') : row.aliases });
    return;
  }
  const config = TABLES[command];
  if (!config)
    throw new Error(`Named update not supported for ${command}.`);
  const entity = resolveEntity(db, args[0], config.table);
  if (!entity)
    throw new Error(`Unknown entity: ${args[0]}`);
  for (const [key, value] of fields) {
    if (!config.fields.includes(key))
      throw new Error(`Unknown field: ${key}`);
    if (key === 'aliases') {
      const aliasTables = { engagements: ['engagement_aliases', 'engagement_id'], accounts: ['account_aliases', 'account_id'], foods: ['food_aliases', 'food_id'], exercises: ['exercise_aliases', 'exercise_id'] } as const;
      const [table, owner] = aliasTables[config.table];
      db.run(`DELETE FROM ${table} WHERE ${owner}=?`, [entity.id]);
      for (const alias of parseAliases(value ?? '')) {
        const existing = resolveEntity(db, alias, config.table);
        if (existing && existing.id !== entity.id)
          throw new Error(`Alias conflicts: ${alias}`);
        ensureAlias(db, config.table, entity, alias);
      }
    }
    else
      updateField(db, config.table, entity.id, key, value);
  }
  if (config.table === 'foods' && queryRows(db, 'PRAGMA table_info(foods)').some(r => r.name === 'updated_at'))
    db.run("UPDATE foods SET updated_at=datetime('now') WHERE id=?", [entity.id]);
}
/** A field-level comparison for the rollback-only Daily import preview. */
function targetSnapshot(db: Database, command: string, selector: string, id?: number): {
  id: number;
  values: Record<string, unknown>;
} | null {
  if (HEALTH[command]) {
    const entries = queryHealthCatalog(db, HEALTH[command]);
    const entry = entries.find(row => id === undefined ? [row.name, ...row.aliases].some(n => n.toLowerCase() === selector.toLowerCase()) : row.id === id);
    return entry ? { id: entry.id, values: { name: entry.name, unit: entry.unit, value_type: entry.valueType, aliases: entry.aliases } } : null;
  }
  const config = TABLES[command];
  const table = config?.table ?? TAXONOMIES[command] ?? (command === 'COMMITMENT_UPDATE' ? 'commitments' : null);
  if (!table)
    return null;
  const entity = id ?? (config ? resolveEntity(db, selector, config.table)?.id : command==='COMMITMENT_UPDATE'?resolveCommitment(db,selector):undefined);
  const row = entity !== undefined ? queryRows(db, `SELECT * FROM ${table} WHERE id=?`, [entity])[0] :
    queryRows(db, `SELECT * FROM ${table} WHERE ${TAXONOMIES[command] ? 'code' : 'name'}=? COLLATE NOCASE`, [selector])[0];
  if (!row)
    return null;
  const values: Record<string, unknown> = { ...row };
  if (config) {
    const aliasTables = { engagements: ['engagement_aliases', 'engagement_id'], accounts: ['account_aliases', 'account_id'], foods: ['food_aliases', 'food_id'], exercises: ['exercise_aliases', 'exercise_id'] } as const;
    const [aliases, owner] = aliasTables[config.table];
    values.aliases = queryRows(db, `SELECT alias FROM ${aliases} WHERE ${owner}=? ORDER BY alias`, [row.id]).map(a => String(a.alias));
  }
  if (table === 'engagements') {
    values.parent = row.parent_id == null ? null : queryRows(db,'SELECT name FROM engagements WHERE id=?',[row.parent_id])[0]?.name??null;
    values.type = queryRows(db, 'SELECT code FROM engagement_types WHERE id=?', [row.type_id])[0]?.code ?? null;
    values.status = queryRows(db, 'SELECT code FROM engagement_statuses WHERE id=?', [row.status_id])[0]?.code ?? null;
  }
  if(command==='COMMITMENT_UPDATE')values.scope=queryRows(db,'SELECT engagement_id,recursive FROM commitment_engagements WHERE commitment_id=? ORDER BY engagement_id',[row.id]);
  return { id: Number(row.id), values };
}
export function applyNamedUpdate(db: Database, command: string, args: string[], date: string): AdminFieldChange[] {
  const selector = decodeSelector(args[0]);
  const before = targetSnapshot(db, command, selector);
  applyFields(db, command, args, date);
  const after = before ? targetSnapshot(db, command, selector, before.id) : null;
  if (!before || !after)
    return [];
  const display = (value: unknown): string | null => value == null ? null : typeof value === 'string' ? value : JSON.stringify(value);
  return [...parseNamedFields(args.slice(1)).keys()].flatMap(field => {
    const old = display(before.values[field]), next = display(after.values[field]);
    return old === next ? [] : [{ command, entity: selector, field, before: old, after: next }];
  });
}
