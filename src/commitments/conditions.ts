import { inputTimeMinutes } from '../domain/time.ts';
export type Compare = '>=' | '<=' | '>' | '<' | '=' | '!=';
export interface Window {
  start: number;
  end: number;
}
export type Predicate = {
  kind: 'manual';
  window?: Window;
} | {
  kind: 'duration' | 'count' | 'distinct_days';
  compare: Compare;
  target: number;
  window?: Window;
} | {
  kind: 'money';
  direction: 'outflow' | 'inflow' | 'net';
  currency: string;
  compare: Compare;
  target: number;
} | {
  kind: 'fact';
  field: string;
  compare: Compare;
  target: number;
} | {
  kind: 'medication' | 'milestone';
  name: string;
  catalogId?: number;
  compare: Compare;
  target: number;
  window?: Window;
};
export type Condition = Predicate | {
  kind: 'and' | 'or';
  left: Condition;
  right: Condition;
};

export type EvidenceDomain = 'sessions' | 'finance' | 'nutrition' | 'daily' | 'health' | 'manual' | 'milestones';
/** A compound condition may belong to several domains, without creating
 * separate commitments or results. */
export function evidenceDomains(condition: Condition): EvidenceDomain[] {
  if ('left' in condition) return [...new Set([...evidenceDomains(condition.left), ...evidenceDomains(condition.right)])];
  switch (condition.kind) {
    case 'manual': return ['manual'];
    case 'money': return ['finance'];
    case 'fact': return [condition.field.startsWith('nutrition.') ? 'nutrition' : 'daily'];
    case 'medication': return ['health'];
    case 'milestone': return ['milestones'];
    default: return ['sessions'];
  }
}
function parseWindow(raw?: string): Window | undefined {
  if (!raw)
    return undefined;
  const parts = raw.split('-');
  const start = inputTimeMinutes(parts[0]), end = inputTimeMinutes(parts[1] ?? '', true);
  if (parts.length !== 2 || start == null || end == null || start >= end)
    throw new Error('Invalid same-day time window.');
  return { start, end };
}
const NUMBER = '(\\d+(?:\\.\\d+)?)';
const OP = '(>=|<=|!=|=|>|<)';
const TIME = '(?:\\s*@\\s*(\\d{1,2}:?\\d{2}-\\d{1,2}:?\\d{2}))?';
export const FACT_FIELDS = new Set(['daily.sleep_hours', 'daily.mood', 'daily.energy', 'daily.stress', 'daily.weight_kg', 'nutrition.calories', 'nutrition.protein', 'nutrition.carbs', 'nutrition.fat', 'nutrition.salt', 'nutrition.fiber', 'nutrition.cholesterol']);
export function parsePredicate(raw: string): Predicate {
  let m = new RegExp('^manual' + TIME + '$', 'i').exec(raw);
  if (m)
    return { kind: 'manual', window: parseWindow(m[1]) };
  m = new RegExp('^sessions\\.(duration|count|distinct_days)\\s*' + OP + '\\s*' + NUMBER + '(h|m)?' + TIME + '$', 'i').exec(raw);
  if (m) {
    const kind = m[1].toLowerCase() as 'duration' | 'count' | 'distinct_days';
    if (kind !== 'duration' && (m[4] || !Number.isSafeInteger(Number(m[3]))))
      throw new Error('Counts require whole numbers without units.');
    if (kind === 'duration' && !m[4])
      throw new Error('Use h or m for session duration.');
    return { kind, compare: m[2] as Compare, target: Number(m[3]) * (m[4]?.toLowerCase() === 'h' ? 60 : 1), window: parseWindow(m[5]) };
  }
  m = new RegExp('^transactions\\.(outflow|inflow|net)\\.([\\p{L}\\p{N}_-]+)\\s*' + OP + '\\s*(-?\\d+(?:\\.\\d+)?)$', 'iu').exec(raw);
  if (m)
    return { kind: 'money', direction: m[1].toLowerCase() as 'outflow' | 'inflow' | 'net', currency: m[2].toUpperCase(), compare: m[3] as Compare, target: Number(m[4]) };
  m = new RegExp('^([a-z_]+\\.[a-z_]+)\\s*' + OP + '\\s*' + NUMBER + '$', 'i').exec(raw);
  if (m && FACT_FIELDS.has(m[1].toLowerCase()))
    return { kind: 'fact', field: m[1].toLowerCase(), compare: m[2] as Compare, target: Number(m[3]) };
  m = new RegExp('^(medication|milestones)\\.count\\(("(?:[^"\\\\]|\\\\.)*")\\)\\s*' + OP + '\\s*' + NUMBER + TIME + '$', 'i').exec(raw);
  if (m)
    return { kind: m[1].toLowerCase() === 'medication' ? 'medication' : 'milestone', name: JSON.parse(m[2]) as string, compare: m[3] as Compare, target: Number(m[4]), window: parseWindow(m[5]) };
  m = /^milestones\.exists\(("(?:[^"\\]|\\.)*")\)$/i.exec(raw);
  if (m)
    return { kind: 'milestone', name: JSON.parse(m[1]) as string, compare: '>=', target: 1 };
  throw new Error(`Unsupported commitment predicate: ${raw}`);
}
/** Split only at top-level operators; quoted names and predicate arguments remain intact. */
function topLevel(raw: string, operator: string): number {
  let depth = 0, quoted = false, escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quoted && ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      quoted = !quoted;
      continue;
    }
    if (quoted)
      continue;
    if (ch === '(')
      depth++;
    else if (ch === ')')
      depth--;
    if (depth === 0 && raw.slice(i, i + operator.length).toUpperCase() === operator && /\s/.test(raw[i - 1] ?? '') && /\s/.test(raw[i + operator.length] ?? ''))
      return i;
  }
  return -1;
}
export function parseCondition(text: string): Condition {
  const raw = text.trim();
  if (!raw || raw.length > 4096)
    throw new Error('Enter a condition, at most 4096 characters.');
  for (const operator of ['OR', 'AND']) {
    const i = topLevel(raw, operator);
    if (i >= 0)
      return { kind: operator === 'OR' ? 'or' : 'and', left: parseCondition(raw.slice(0, i)), right: parseCondition(raw.slice(i + operator.length)) };
  }
  if (raw.startsWith('(') && raw.endsWith(')'))
    return parseCondition(raw.slice(1, -1));
  return parsePredicate(raw);
}
export function compareValue(value: number, op: Compare, target: number): boolean {
  if (op === '>=')
    return value >= target;
  if (op === '>')
    return value > target;
  if (op === '<=')
    return value <= target;
  if (op === '<')
    return value < target;
  if (op === '=')
    return value === target;
  return value !== target;
}
