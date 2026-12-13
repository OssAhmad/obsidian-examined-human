import type { CommandCatalog } from '../read-models/command-catalog.ts';
import type { CommitmentDefinition } from '../commitments/definitions.ts';
import { CONDITION_FACT_META, parseCondition, sessionSelectorSyntax, type Compare, type Condition, type Predicate, type Window } from '../commitments/conditions.ts';
import { parseLifetime, parseSchedule, WEEKDAYS, type Schedule } from '../commitments/schedule.ts';
import { formatWeeklyFixedSlots, parseWeeklyFixedSlots, withWeeklyFixedSlots } from '../commitments/fixed-slots.ts';
import { requireIsoDate } from '../domain/date.ts';
import { formatTimeOfDay } from '../events.ts';
import { formatNamedCommand } from '../forms/command-fields.ts';

export type CommitmentOperation = 'create' | 'update' | 'discontinue' | 'supersede';
const OPTIONS = ['week_start', 'planned_start', 'planned_end', 'fixed_slots', 'color', 'emoji', 'notes', 'streak_enabled'] as const;
const UPDATE_FIELDS = ['name', 'start_date', 'end_date', 'scope', 'schedule', 'condition', ...OPTIONS] as const;
export interface ConditionClauseDraft {
  type: string;
  compare: Compare;
  target: string;
  durationUnit: 'm' | 'h';
  sessionType?: string;
  allEngagements?: boolean;
  currency: string;
  itemName: string;
  windowStart: string;
  windowEnd: string;
}

function required(value: string | undefined, label: string): string {
  const text = value?.trim();
  if (!text) throw new Error(label + ' is required.');
  if (/[\r\n]/.test(text)) throw new Error(label + ' must be on one line.');
  return text;
}

export function buildCommitmentCommand(operation: CommitmentOperation, values: Readonly<Record<string, string>>, id?: number): string {
  if (operation !== 'create' && !id) throw new Error('Choose an existing commitment.');
  const selector = '#' + id;
  if (operation === 'update') {
    const fields = new Map<string, string | null>();
    for (const key of UPDATE_FIELDS) {
      const value = values[key]?.trim();
      if (value) fields.set(key, value === 'null' ? null : value);
    }
    if (!fields.size) throw new Error('Enter at least one change.');
    return formatNamedCommand('COMMITMENT_UPDATE', selector, fields);
  }
  if (operation === 'discontinue') {
    const date = values.date?.trim();
    if (date) requireIsoDate(date, 'Discontinuation date');
    return ['COMMITMENT_DISCONTINUE', selector, date].filter(Boolean).join(' | ');
  }
  const name = required(values.name, 'Name');
  const lifetime = required(values.lifetime, 'Lifetime');
  const scope = required(values.scope, 'Engagement scope');
  const schedule = required(values.schedule, 'Schedule');
  const condition = required(values.condition, 'Condition');
  parseLifetime(lifetime);
  const parsedSchedule = parseSchedule(schedule);
  const parsedCondition = parseCondition(condition);
  if (values.fixed_slots?.trim()) withWeeklyFixedSlots(parsedSchedule, parseWeeklyFixedSlots(values.fixed_slots),
    parsedCondition, values.planned_start?.trim() || null, values.planned_end?.trim() || null);
  // Scope/condition use their existing nested grammar, not a quoted whole field.
  if ([scope, condition].some(value => value.includes('|'))) throw new Error('Use the documented scope and and/or condition syntax, not a vertical bar.');
  const options = OPTIONS.flatMap(key => values[key]?.trim() ? [key + '=' + JSON.stringify(values[key].trim())] : []);
  const creation = [JSON.stringify(name), lifetime, scope, schedule, condition, ...options];
  if (operation === 'create') return ['COMMITMENT_CREATE', ...creation].join(' | ');
  const additionalIds = (values.predecessors ?? '').split(',').map(value => value.trim()).filter(Boolean);
  if (additionalIds.some(value => !/^#\d+$/.test(value))) throw new Error('Use comma-separated #ID selectors for additional predecessors.');
  const predecessors = '[' + [...new Set([selector, ...additionalIds])].join(', ') + ']';
  return ['COMMITMENT_SUPERSEDE', predecessors, 'inherit=' + (values.inherit === 'true' ? 'true' : 'false'), ...creation].join(' | ');
}

export function scheduleCommandText(schedule: Schedule): string {
  if (schedule.kind === 'weekdays') return 'every ' + schedule.days.map(day => WEEKDAYS[day]).join(', ');
  if (schedule.kind === 'anniversary') return 'yearly on ' + schedule.monthDay;
  return schedule.kind;
}

export function scheduleReadableText(definition: CommitmentDefinition): string {
  const s = definition.schedule;
  switch (s.kind) {
    case 'daily': return 'Daily';
    case 'weekly': return `Weekly (week starts ${WEEKDAYS[definition.weekStart] ?? 'Mon'})${s.fixedSlots?.length ? ' · Fixed: ' + formatWeeklyFixedSlots(s.fixedSlots) : ''}`;
    case 'monthly': return 'Monthly';
    case 'seasonal': return 'Seasonal (quarterly)';
    case 'yearly': return 'Yearly';
    case 'once': return 'One-off window';
    case 'weekdays': return 'Every ' + s.days.map(d => WEEKDAYS[d]).join(', ');
    case 'anniversary': return `Yearly on ${s.monthDay}`;
  }
}

export function scopeCommandText(scopes: ReadonlyArray<{ id: number; recursive: boolean }>, catalog: CommandCatalog): string {
  const formatted = scopes.map(scope => {
    const name = JSON.stringify(catalog.engagements.find(item => item.id === scope.id)?.name ?? String(scope.id));
    return scope.recursive ? `recursive(${name})` : name;
  });
  return formatted.length === 1 ? formatted[0] : `[${formatted.join(', ')}]`;
}

export function scopeReadableText(definition: CommitmentDefinition, catalog: CommandCatalog): string {
  return definition.scopes.map(scope => {
    const name = catalog.engagements.find(item => item.id === scope.id)?.name ?? `#${scope.id}`;
    return scope.recursive ? `${name} (+ sub-engagements)` : name;
  }).join(', ');
}

export function formatCommitmentStatusBadge(definition: CommitmentDefinition, today: string): string {
  if (definition.discontinued) return `Discontinued ${definition.discontinued}`;
  if (definition.successor) return `Superseded by #${definition.successor}`;
  if (definition.start > today) return `Scheduled (${definition.start})`;
  if (definition.end && definition.end < today) return `Ended (${definition.end})`;
  return 'Active';
}

function windowTimes(window?: Window): { windowStart: string; windowEnd: string } {
  if (!window) return { windowStart: '', windowEnd: '' };
  return {
    windowStart: formatTimeOfDay(window.start),
    windowEnd: window.end >= 1440 ? '24:00' : formatTimeOfDay(window.end),
  };
}

export function predicateToClauseDraft(predicate: Exclude<Predicate, { kind: 'sql' }>): ConditionClauseDraft {
  const defaults = { durationUnit: 'm' as const, currency: 'USD', itemName: '', windowStart: '', windowEnd: '' };
  if (predicate.kind === 'manual') {
    return { ...defaults, type: 'manual', compare: '>=', target: '1', ...windowTimes(predicate.window) };
  }
  const draft = { ...defaults, compare: predicate.compare, target: String(predicate.target) };
  switch (predicate.kind) {
    case 'duration':
    case 'count':
    case 'distinct_days': {
      const isHours = predicate.kind === 'duration' && predicate.target > 0 && predicate.target % 60 === 0;
      return {
        ...draft,
        type: `sessions.${predicate.kind}`,
        target: isHours ? String(predicate.target / 60) : draft.target,
        durationUnit: isHours ? 'h' : 'm',
        ...(predicate.sessionType ? { sessionType: predicate.sessionType } : {}),
        ...(predicate.scope === 'all' ? { allEngagements: true } : {}),
        ...windowTimes(predicate.window),
      };
    }
    case 'money':
      return { ...draft, type: `transactions.${predicate.direction}`, currency: predicate.currency };
    case 'exercise':
      return { ...draft, type: `exercise.${predicate.metric}`, itemName: predicate.exercise ?? '' };
    case 'fact':
      return { ...draft, type: predicate.field in CONDITION_FACT_META ? predicate.field : 'nutrition.calories' };
    case 'medication':
    case 'milestone':
      return { ...draft, type: predicate.kind, itemName: predicate.name, ...windowTimes(predicate.window) };
  }
}

export function extractConditionClauses(
  condition: Condition,
): { operator: 'and' | 'or'; clauses: ConditionClauseDraft[] } | null {
  if (condition.kind === 'sql') return null;
  if (!('left' in condition)) return { operator: 'and', clauses: [predicateToClauseDraft(condition)] };
  const targetOp = condition.kind;
  const flat: ConditionClauseDraft[] = [];
  const walk = (node: Condition): boolean => {
    if (node.kind === 'sql') return false;
    if (!('left' in node)) {
      flat.push(predicateToClauseDraft(node));
      return true;
    }
    if (node.kind !== targetOp) return false;
    return walk(node.left) && walk(node.right);
  };
  return walk(condition) ? { operator: targetOp, clauses: flat } : null;
}

export function serializeClauseDraft(clause: ConditionClauseDraft): string {
  const windowSuffix = clause.windowStart && clause.windowEnd ? ` @ ${clause.windowStart}-${clause.windowEnd}` : '';
  if (clause.type === 'manual') return `manual${windowSuffix}`;
  const target = clause.target.trim() || '0';
  if (clause.type === 'sessions.duration' || clause.type === 'sessions.count' || clause.type === 'sessions.distinct_days') {
    const selector = sessionSelectorSyntax(clause.sessionType, clause.allEngagements);
    const unit = clause.type === 'sessions.duration' ? clause.durationUnit : '';
    return `${clause.type}${selector} ${clause.compare} ${target}${unit}${windowSuffix}`;
  }
  if (clause.type.startsWith('transactions.')) {
    const currency = (clause.currency.trim() || 'USD').toUpperCase();
    return `${clause.type}.${currency} ${clause.compare} ${target}`;
  }
  if (clause.type.startsWith('exercise.')) {
    const name = clause.itemName.trim();
    return `${clause.type}${name ? `(${JSON.stringify(name).replace(/\|/g, '\\u007c')})` : ''} ${clause.compare} ${target}`;
  }
  if (clause.type === 'medication') {
    const name = clause.itemName.trim() || 'Medication';
    return `medication.count(${JSON.stringify(name)}) ${clause.compare} ${target}${windowSuffix}`;
  }
  if (clause.type === 'milestone') {
    const name = clause.itemName.trim() || 'Milestone';
    if (!windowSuffix && clause.compare === '>=' && target === '1') {
      return `milestones.exists(${JSON.stringify(name)})`;
    }
    return `milestones.count(${JSON.stringify(name)}) ${clause.compare} ${target}${windowSuffix}`;
  }
  return `${clause.type} ${clause.compare} ${target}`;
}
