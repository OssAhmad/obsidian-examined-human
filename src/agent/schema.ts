// A small JSON Schema subset for tool inputs, with the forgiveness cheap models need: field names
// are matched loosely (and through per-tool synonyms), "5" becomes 5, "yes" becomes true, a single
// value becomes a one-item list, and enum values are matched without case or small typos. What
// cannot be repaired comes back as one short list of problems the model can fix in a single retry.
import { parseLooseJson, unwrapEncoded } from './loose-json.ts';

export interface Schema {
  type?: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array';
  description?: string;
  enum?: readonly string[];
  properties?: Readonly<Record<string, Schema>>;
  required?: readonly string[];
  items?: Schema;
  additionalProperties?: boolean;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  maxItems?: number;
}

export interface Coerced<T = Record<string, unknown>> { value: T; problems: string[]; notes: string[] }

const squash = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Edit distance with transpositions, capped for speed. */
export function editDistance(a: string, b: string, cap = 4): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) rows.push([i]);
  for (let j = 1; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let best = cap + 1;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, rows[i - 2][j - 2] + 1);
      rows[i][j] = value;
      best = Math.min(best, value);
    }
    if (best > cap) return cap + 1;
  }
  return rows[a.length][b.length];
}

/** The closest allowed value: exact, ignoring case and punctuation, a unique prefix, or one or two typos. */
export function closest(input: string, allowed: readonly string[]): string | undefined {
  if (allowed.includes(input)) return input;
  const target = squash(input);
  if (!target) return undefined;
  const same = allowed.filter(value => squash(value) === target);
  if (same.length === 1) return same[0];
  const prefixed = allowed.filter(value => squash(value).startsWith(target) || (target.length >= 4 && target.startsWith(squash(value))));
  if (prefixed.length === 1) return prefixed[0];
  // Plurals and similar endings: "engagements" for "engagement".
  const singular = target.replace(/(?:es|s)$/, '');
  const plural = allowed.filter(value => squash(value).replace(/(?:es|s)$/, '') === singular);
  if (plural.length === 1) return plural[0];
  if (target.length < 4) return undefined;
  const scored = allowed.map(value => ({ value, distance: editDistance(target, squash(value), 2) })).filter(item => item.distance <= 2);
  scored.sort((a, b) => a.distance - b.distance);
  if (scored.length && (scored.length === 1 || scored[0].distance < scored[1].distance)) return scored[0].value;
  return undefined;
}

function describe(schema: Schema): string {
  if (schema.enum) return 'one of ' + schema.enum.map(value => `"${value}"`).join(', ');
  if (schema.type === 'array') return 'a list' + (schema.items?.enum ? ' of ' + describe(schema.items) : '');
  return schema.type === 'integer' ? 'a whole number' : schema.type === 'number' ? 'a number' : schema.type === 'boolean' ? 'true or false' : 'text';
}

function coerceValue(schema: Schema, input: unknown, path: string, problems: string[]): unknown {
  let value = input;
  switch (schema.type) {
    case 'string': {
      if (typeof value === 'number' || typeof value === 'boolean') value = String(value);
      if (Array.isArray(value) && value.every(item => typeof item === 'string' || typeof item === 'number')) value = value.join(', ');
      if (value && typeof value === 'object') value = JSON.stringify(value);
      if (typeof value !== 'string') { problems.push(`"${path}" must be ${describe(schema)}.`); return undefined; }
      value = value.trim();
      if (schema.enum) {
        const match = closest(value as string, schema.enum);
        if (!match) { problems.push(`"${path}" must be ${describe(schema)}; got "${value as string}".`); return undefined; }
        value = match;
      }
      if (schema.maxLength !== undefined && (value as string).length > schema.maxLength) {
        problems.push(`"${path}" is longer than ${schema.maxLength} characters.`);
        return undefined;
      }
      return value;
    }
    case 'number': case 'integer': {
      if (typeof value === 'string') {
        const text = value.trim().replace(/,(?=\d{3}\b)/g, '').replace(/^\+/, '');
        value = /^-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?$/i.test(text) ? Number(text) : NaN;
      }
      if (typeof value !== 'number' || !Number.isFinite(value)) { problems.push(`"${path}" must be ${describe(schema)}.`); return undefined; }
      if (schema.type === 'integer' && !Number.isInteger(value)) { problems.push(`"${path}" must be a whole number.`); return undefined; }
      if (schema.minimum !== undefined && value < schema.minimum) { problems.push(`"${path}" must be at least ${schema.minimum}.`); return undefined; }
      if (schema.maximum !== undefined && value > schema.maximum) { problems.push(`"${path}" must be at most ${schema.maximum}.`); return undefined; }
      return value;
    }
    case 'boolean': {
      if (typeof value === 'string') {
        const word = value.trim().toLowerCase();
        if (/^(?:true|yes|y|1|on)$/.test(word)) return true;
        if (/^(?:false|no|n|0|off)$/.test(word)) return false;
      }
      if (typeof value === 'number') return value !== 0;
      if (typeof value !== 'boolean') { problems.push(`"${path}" must be true or false.`); return undefined; }
      return value;
    }
    case 'array': {
      if (typeof value === 'string') {
        const parsed = /^\s*\[/.test(value) ? (() => { try { return parseLooseJson(value); } catch { return value; } })() : value;
        value = Array.isArray(parsed) ? parsed
          : schema.items?.type === 'object' ? [parsed]
          : (parsed as string).split(/\s*[,;\n]\s*/).filter(Boolean);
      }
      if (!Array.isArray(value)) value = [value];
      const list = value as unknown[];
      if (schema.maxItems !== undefined && list.length > schema.maxItems) { problems.push(`"${path}" may hold at most ${schema.maxItems} items.`); return undefined; }
      const items = schema.items ?? {};
      return list.map((item, index) => coerceValue(items, item, `${path}[${index}]`, problems)).filter(item => item !== undefined);
    }
    case 'object': {
      const nested = coerceObject(schema, value, {}, path);
      problems.push(...nested.problems);
      return nested.value;
    }
    default:
      return value;
  }
}

/** Accepts `{arguments:{…}}`, a JSON string, or a one-object list where an object is expected. */
function unwrap(input: unknown, schema: Schema): unknown {
  let value = unwrapEncoded(input);
  if (typeof value === 'string') { try { value = parseLooseJson(value); } catch { /* Reported below. */ } }
  if (Array.isArray(value) && value.length === 1) value = value[0];
  for (let depth = 0; depth < 2 && value && typeof value === 'object' && !Array.isArray(value); depth++) {
    const keys = Object.keys(value);
    const wrapper = keys.length === 1 && /^(?:arguments|args|input|params|parameters|data)$/i.test(keys[0]) && !(schema.properties && keys[0] in schema.properties);
    if (!wrapper) break;
    value = unwrapEncoded((value as Record<string, unknown>)[keys[0]]);
  }
  return value;
}

/**
 * Coerces tool arguments to `schema`. `synonyms` maps other field names a model may use
 * (lowercase, no punctuation) to the real ones, e.g. {starttime: 'start', from: 'start'}.
 */
export function coerceObject(schema: Schema, input: unknown, synonyms: Readonly<Record<string, string>> = {}, path = ''): Coerced {
  const problems: string[] = [];
  const notes: string[] = [];
  const properties = schema.properties ?? {};
  const names = Object.keys(properties);
  const value = unwrap(input ?? {}, schema);
  const out: Record<string, unknown> = {};
  const failed = new Set<string>();
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { value: out, problems: [`${path ? `"${path}"` : 'The arguments'} must be an object with: ${names.join(', ')}.`], notes };
  }
  for (const [rawKey, raw] of Object.entries(value)) {
    const key = names.includes(rawKey) ? rawKey
      : synonyms[squash(rawKey)] ?? closest(rawKey, names);
    const label = path ? `${path}.${key ?? rawKey}` : key ?? rawKey;
    if (!key) {
      if (schema.additionalProperties === false) problems.push(`Unknown field "${rawKey}". Use: ${names.join(', ')}.`);
      continue;
    }
    if (key !== rawKey) notes.push(`${rawKey}→${key}`);
    if (raw === null || raw === undefined || (typeof raw === 'string' && !raw.trim())) continue;
    if (key in out) continue;
    const before = problems.length;
    const coerced = coerceValue(properties[key], raw, label, problems);
    if (coerced !== undefined) out[key] = coerced;
    else if (problems.length > before) failed.add(key);
  }
  for (const name of schema.required ?? []) {
    if (!(name in out) && !failed.has(name)) {
      const hint = properties[name]?.description;
      problems.push(`Missing "${path ? path + '.' : ''}${name}"${hint ? ` (${hint})` : ''}.`);
    }
  }
  return { value: out, problems, notes };
}
