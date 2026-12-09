import { inputTimeMinutes } from '../domain/time.ts';
import { readExpression } from '../analytics/query.ts';
import { parseNamedFields, splitQuotedFields } from '../forms/command-fields.ts';
export type Compare = '>=' | '<=' | '>' | '<' | '=' | '!=';
export interface Window {
  start: number;
  end: number;
}
export type Predicate = {
  kind: 'sql';
  sql: string;
} | {
  kind: 'manual';
  window?: Window;
} | {
  kind: 'duration' | 'count' | 'distinct_days';
  sessionType?: string;
  scope?: 'all';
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
  kind: 'exercise';
  metric: ExerciseMetric;
  exercise?: string;
  exerciseId?: number;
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

export type SessionPredicate = Extract<Predicate, { kind: 'duration' | 'count' | 'distinct_days' }>;

export function sessionSelectorSyntax(sessionType?: string, globalScope?: boolean): string {
  const options = [
    ...(sessionType ? [`session_type=${JSON.stringify(sessionType)}`] : []),
    ...(globalScope ? ['scope=all'] : []),
  ];
  return options.length ? `(${options.join(', ')})` : '';
}

function sessionSelector(raw?: string): Pick<SessionPredicate, 'sessionType' | 'scope'> {
  if (raw === undefined) return {};
  const fields = parseNamedFields(splitQuotedFields(raw, ','));
  for (const key of fields.keys()) {
    if (key !== 'session_type' && key !== 'scope') throw new Error(`Unknown session predicate option: ${key}`);
  }
  const scope = fields.get('scope')?.toLowerCase();
  if (fields.has('scope') && scope !== 'all' && scope !== 'linked')
    throw new Error('Session scope must be linked or all.');
  const sessionType = fields.get('session_type')?.trim();
  if (fields.has('session_type') && !sessionType) throw new Error('Enter a nonempty session type code.');
  return { ...(sessionType ? { sessionType } : {}), ...(scope === 'all' ? { scope } : {}) };
}

function sessionSelectorPlain(predicate: SessionPredicate): string {
  return `${predicate.sessionType ? ` of type ${JSON.stringify(predicate.sessionType)}` : ''}${predicate.scope === 'all' ? ' across all engagements' : ''}`;
}

export const EXERCISE_METRICS = {
  reps: { label: 'Reps', unit: 'reps' },
  sets: { label: 'Sets', unit: 'sets' },
  duration: { label: 'Set duration', unit: 'min' },
  distance: { label: 'Distance', unit: 'km' },
  volume: { label: 'Load volume', unit: 'kg-reps' },
} as const;
export type ExerciseMetric = keyof typeof EXERCISE_METRICS;

export type EvidenceDomain = 'sessions' | 'finance' | 'exercise' | 'nutrition' | 'daily' | 'health' | 'manual' | 'milestones' | 'sql';
/** A compound condition may belong to several domains, without creating
 * separate commitments or results. */
export function evidenceDomains(condition: Condition): EvidenceDomain[] {
  if ('left' in condition) return [...new Set([...evidenceDomains(condition.left), ...evidenceDomains(condition.right)])];
  switch (condition.kind) {
    case 'manual': return ['manual'];
    case 'sql': return ['sql'];
    case 'money': return ['finance'];
    case 'exercise': return ['exercise'];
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

export const CONDITION_FACT_META: Readonly<Record<string, { label: string; unit?: string }>> = {
  'daily.sleep_hours': { label: 'Sleep duration', unit: 'h' },
  'daily.mood': { label: 'Mood (-2 to 2)' },
  'daily.energy': { label: 'Energy (-2 to 2)' },
  'daily.stress': { label: 'Stress (-2 to 2)' },
  'daily.weight_kg': { label: 'Body weight', unit: 'kg' },
  'nutrition.calories': { label: 'Calories', unit: 'kcal' },
  'nutrition.protein': { label: 'Protein', unit: 'g' },
  'nutrition.carbs': { label: 'Carbs', unit: 'g' },
  'nutrition.fat': { label: 'Fat', unit: 'g' },
  'nutrition.salt': { label: 'Salt', unit: 'g' },
  'nutrition.fiber': { label: 'Fiber', unit: 'g' },
  'nutrition.cholesterol': { label: 'Cholesterol', unit: 'mg' },
};

function formatWindowMinutes(minutes: number, isEnd = false): string {
  const clamped = isEnd && minutes >= 1440 ? 1440 : Math.max(0, Math.min(1439, Math.round(minutes)));
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function windowSyntax(window?: Window): string {
  if (!window) return '';
  return ` @ ${formatWindowMinutes(window.start)}-${formatWindowMinutes(window.end, true)}`;
}

function windowPlain(window?: Window): string {
  if (!window) return '';
  return ` (between ${formatWindowMinutes(window.start)}–${formatWindowMinutes(window.end, true)})`;
}

function formatDurationSyntax(minutes: number): string {
  if (minutes > 0 && minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

function formatDurationPlain(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours > 0 && mins === 0) return `${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${minutes}m`;
}

export function formatConditionSyntax(condition: Condition): string {
  if ('left' in condition) {
    const joiner = condition.kind === 'and' ? ' AND ' : ' OR ';
    const child = (node: Condition): string => {
      if ('left' in node && condition.kind === 'and' && node.kind === 'or') {
        return `(${formatConditionSyntax(node)})`;
      }
      return formatConditionSyntax(node);
    };
    return `${child(condition.left)}${joiner}${child(condition.right)}`;
  }
  switch (condition.kind) {
    case 'sql':
      return `sql(${JSON.stringify(condition.sql).replace(/\|/g, '\\u007c')})`;
    case 'manual':
      return `manual${windowSyntax(condition.window)}`;
    case 'duration':
      return `sessions.duration${sessionSelectorSyntax(condition.sessionType, condition.scope === 'all')} ${condition.compare} ${formatDurationSyntax(condition.target)}${windowSyntax(condition.window)}`;
    case 'count':
      return `sessions.count${sessionSelectorSyntax(condition.sessionType, condition.scope === 'all')} ${condition.compare} ${condition.target}${windowSyntax(condition.window)}`;
    case 'distinct_days':
      return `sessions.distinct_days${sessionSelectorSyntax(condition.sessionType, condition.scope === 'all')} ${condition.compare} ${condition.target}${windowSyntax(condition.window)}`;
    case 'money':
      return `transactions.${condition.direction}.${condition.currency} ${condition.compare} ${condition.target}`;
    case 'exercise':
      return `exercise.${condition.metric}${condition.exercise ? `(${JSON.stringify(condition.exercise).replace(/\|/g, '\\u007c')})` : ''} ${condition.compare} ${condition.target}`;
    case 'fact':
      return `${condition.field} ${condition.compare} ${condition.target}`;
    case 'medication':
      return `medication.count(${JSON.stringify(condition.name)}) ${condition.compare} ${condition.target}${windowSyntax(condition.window)}`;
    case 'milestone':
      if (!condition.window && condition.compare === '>=' && condition.target === 1) {
        return `milestones.exists(${JSON.stringify(condition.name)})`;
      }
      return `milestones.count(${JSON.stringify(condition.name)}) ${condition.compare} ${condition.target}${windowSyntax(condition.window)}`;
  }
}

export function describeConditionPlain(condition: Condition): string {
  if ('left' in condition) {
    const joiner = condition.kind === 'and' ? ' AND ' : ' OR ';
    const child = (node: Condition): string => {
      if ('left' in node && condition.kind === 'and' && node.kind === 'or') {
        return `(${describeConditionPlain(node)})`;
      }
      return describeConditionPlain(node);
    };
    return `${child(condition.left)}${joiner}${child(condition.right)}`;
  }
  switch (condition.kind) {
    case 'sql':
      return 'Advanced SQL (local database)';
    case 'manual':
      return `Manual confirmation${windowPlain(condition.window)}`;
    case 'duration':
      return `Session duration${sessionSelectorPlain(condition)} ${condition.compare} ${formatDurationPlain(condition.target)}${windowPlain(condition.window)}`;
    case 'count':
      return `Session count${sessionSelectorPlain(condition)} ${condition.compare} ${condition.target}${windowPlain(condition.window)}`;
    case 'distinct_days':
      return `Active days${sessionSelectorPlain(condition)} ${condition.compare} ${condition.target}${windowPlain(condition.window)}`;
    case 'money': {
      const dir = condition.direction === 'outflow' ? 'Spending' : condition.direction === 'inflow' ? 'Income' : 'Net cash flow';
      return `${dir} (${condition.currency}) ${condition.compare} ${condition.target}`;
    }
    case 'exercise':
      return `${EXERCISE_METRICS[condition.metric].label}${condition.exercise ? ` (${condition.exercise})` : ''} ${condition.compare} ${condition.target} ${EXERCISE_METRICS[condition.metric].unit}`;
    case 'fact': {
      const meta = CONDITION_FACT_META[condition.field];
      const name = meta?.label ?? condition.field;
      const unit = meta?.unit ? ` ${meta.unit}` : '';
      return `${name} ${condition.compare} ${condition.target}${unit}`;
    }
    case 'medication':
      return `Medication "${condition.name}" count ${condition.compare} ${condition.target}${windowPlain(condition.window)}`;
    case 'milestone':
      if (!condition.window && condition.compare === '>=' && condition.target === 1) {
        return `Milestone achieved: "${condition.name}"`;
      }
      return `Milestone "${condition.name}" count ${condition.compare} ${condition.target}${windowPlain(condition.window)}`;
  }
}
export function parsePredicate(raw: string): Predicate {
  let m = new RegExp('^manual' + TIME + '$', 'i').exec(raw);
  if (m)
    return { kind: 'manual', window: parseWindow(m[1]) };
  const sessionPrefix = /^sessions\.(duration|count|distinct_days)(?:\(((?:[^()"\\]|"(?:[^"\\]|\\.)*")*)\))?\s*/.source;
  m = new RegExp(sessionPrefix + OP + '\\s*' + NUMBER + '(h|m)?' + TIME + '$', 'i').exec(raw);
  if (m) {
    const kind = m[1].toLowerCase() as SessionPredicate['kind'];
    if (kind !== 'duration' && (m[5] || !Number.isSafeInteger(Number(m[4]))))
      throw new Error('Counts require whole numbers without units.');
    if (kind === 'duration' && !m[5])
      throw new Error('Use h or m for session duration.');
    return { kind, compare: m[3] as Compare, target: Number(m[4]) * (m[5]?.toLowerCase() === 'h' ? 60 : 1),
      window: parseWindow(m[6]), ...sessionSelector(m[2]) };
  }
  m = new RegExp('^transactions\\.(outflow|inflow|net)\\.([\\p{L}\\p{N}_-]+)\\s*' + OP + '\\s*(-?\\d+(?:\\.\\d+)?)$', 'iu').exec(raw);
  if (m)
    return { kind: 'money', direction: m[1].toLowerCase() as 'outflow' | 'inflow' | 'net', currency: m[2].toUpperCase(), compare: m[3] as Compare, target: Number(m[4]) };
  const exercisePrefix = /^exercise\.(reps|sets|duration|distance|volume)(?:\(("(?:[^"\\]|\\.)*")\))?\s*/.source;
  m = new RegExp(exercisePrefix + OP + '\\s*' + NUMBER + '$', 'i').exec(raw);
  if (m) {
    const metric = m[1].toLowerCase() as ExerciseMetric;
    const exercise = m[2] ? (JSON.parse(m[2]) as string).trim() : undefined;
    const target = Number(m[4]);
    if (m[2] && !exercise) throw new Error('Enter an exercise name or omit it to count all linked exercises.');
    if ((metric === 'reps' || metric === 'sets') && !Number.isSafeInteger(target)) throw new Error('Reps and sets require whole-number targets.');
    return { kind: 'exercise', metric, ...(exercise ? { exercise } : {}), compare: m[3] as Compare, target };
  }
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
  const advanced = /^sql\(("(?:[^"\\]|\\.)*")\)$/i.exec(raw);
  if (advanced) {
    const sql = JSON.parse(advanced[1]) as string;
    readExpression(sql);
    return { kind: 'sql', sql };
  }
  if (!raw || raw.length > 4096)
    throw new Error('Enter a condition, at most 4096 characters.');
  for (const operator of ['OR', 'AND']) {
    const i = topLevel(raw, operator);
    if (i >= 0) {
      const left = parseCondition(raw.slice(0, i)), right = parseCondition(raw.slice(i + operator.length));
      if (left.kind === 'sql' || right.kind === 'sql') throw new Error('Advanced SQL must be the whole condition. Combine criteria inside the query.');
      return { kind: operator === 'OR' ? 'or' : 'and', left, right };
    }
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
