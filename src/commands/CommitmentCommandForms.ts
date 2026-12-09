import { App, Modal, Notice, moment } from 'obsidian';
import type { CommandCatalog } from '../read-models/command-catalog.ts';
import type { CommitmentDefinition } from '../commitments/definitions.ts';
import {
  CONDITION_FACT_META,
  EXERCISE_METRICS,
  describeConditionPlain,
  formatConditionSyntax,
  parseCondition,
  sessionSelectorSyntax,
  type Compare,
  type Condition,
  type Predicate,
  type Window,
} from '../commitments/conditions.ts';
import type { SqlRuleResult } from '../commitments/sql-rules.ts';
import { addIsoDays, requireIsoDate } from '../domain/date.ts';
import { formatTimeOfDay } from '../events.ts';
import { parseLifetime, parseSchedule, WEEKDAYS, type Schedule } from '../commitments/schedule.ts';
import { formatWeeklyFixedSlots, parseWeeklyFixedSlots, withWeeklyFixedSlots } from '../commitments/fixed-slots.ts';
import { formatNamedCommand } from '../forms/command-fields.ts';
import type { CommandServices } from '../plugin-services.ts';
import { applyAdminCommands } from './command-staging.ts';

export type CommitmentOperation = 'create' | 'update' | 'discontinue' | 'supersede';
const OPTIONS = ['week_start', 'planned_start', 'planned_end', 'fixed_slots', 'color', 'emoji', 'notes', 'streak_enabled'] as const;
const UPDATE_FIELDS = ['name', 'start_date', 'end_date', 'scope', 'schedule', 'condition', ...OPTIONS] as const;
const COMPARE_OPS: ReadonlyArray<{ op: Compare; label: string }> = [
  { op: '>=', label: 'at least (>=)' },
  { op: '<=', label: 'at most (<=)' },
  { op: '>', label: 'greater than (>)' },
  { op: '<', label: 'less than (<)' },
  { op: '=', label: 'equals (=)' },
  { op: '!=', label: 'not equal (!=)' },
];
const PRESET_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#64748b'];
const PRESET_EMOJIS = ['🎯', '🥗', '💪', '📚', '🧘', '💊', '💰', '⏱️'];

type ClauseType = string;

export interface ConditionClauseDraft {
  type: ClauseType;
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

export interface ScopeEntryDraft {
  id: number;
  name: string;
  recursive: boolean;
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
  return schedule.kind === 'weekdays'
    ? 'every ' + schedule.days.map(day => WEEKDAYS[day]).join(', ')
    : schedule.kind === 'anniversary'
      ? 'yearly on ' + schedule.monthDay
      : schedule.kind;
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
  switch (predicate.kind) {
    case 'manual': {
      const { windowStart, windowEnd } = windowTimes(predicate.window);
      return { type: 'manual', compare: '>=', target: '1', durationUnit: 'm', currency: 'USD', itemName: '', windowStart, windowEnd };
    }
    case 'duration': {
      const { windowStart, windowEnd } = windowTimes(predicate.window);
      const isHours = predicate.target > 0 && predicate.target % 60 === 0;
      return {
        type: 'sessions.duration',
        compare: predicate.compare,
        target: String(isHours ? predicate.target / 60 : predicate.target),
        durationUnit: isHours ? 'h' : 'm',
        currency: 'USD',
        itemName: '',
        ...(predicate.sessionType ? { sessionType: predicate.sessionType } : {}),
        ...(predicate.scope === 'all' ? { allEngagements: true } : {}),
        windowStart,
        windowEnd,
      };
    }
    case 'count':
    case 'distinct_days': {
      const { windowStart, windowEnd } = windowTimes(predicate.window);
      return {
        type: predicate.kind === 'count' ? 'sessions.count' : 'sessions.distinct_days',
        compare: predicate.compare,
        target: String(predicate.target),
        durationUnit: 'm',
        currency: 'USD',
        itemName: '',
        ...(predicate.sessionType ? { sessionType: predicate.sessionType } : {}),
        ...(predicate.scope === 'all' ? { allEngagements: true } : {}),
        windowStart,
        windowEnd,
      };
    }
    case 'money':
      return {
        type: `transactions.${predicate.direction}`,
        compare: predicate.compare,
        target: String(predicate.target),
        durationUnit: 'm',
        currency: predicate.currency,
        itemName: '',
        windowStart: '',
        windowEnd: '',
      };
    case 'exercise':
      return { type: `exercise.${predicate.metric}`, compare: predicate.compare, target: String(predicate.target),
        durationUnit: 'm', currency: 'USD', itemName: predicate.exercise ?? '', windowStart: '', windowEnd: '' };
    case 'fact':
      return {
        type: predicate.field in CONDITION_FACT_META ? predicate.field : 'nutrition.calories',
        compare: predicate.compare,
        target: String(predicate.target),
        durationUnit: 'm',
        currency: 'USD',
        itemName: '',
        windowStart: '',
        windowEnd: '',
      };
    case 'medication':
    case 'milestone': {
      const { windowStart, windowEnd } = windowTimes(predicate.window);
      return {
        type: predicate.kind,
        compare: predicate.compare,
        target: String(predicate.target),
        durationUnit: 'm',
        currency: 'USD',
        itemName: predicate.name,
        windowStart,
        windowEnd,
      };
    }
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

export function renderCommitmentCommands(container: HTMLElement, plugin: CommandServices, catalog: CommandCatalog, onStaged: () => Promise<void>): void {
  if (!catalog.commitmentDefinitions) {
    container.createEl('p', { text: 'Update to schema v1 in Settings to enable commitment commands.' });
    return;
  }
  const today = moment().format('YYYY-MM-DD');
  const panel = container.createDiv({ cls: 'examined-human-command-main' });
  const intro = panel.createDiv({ cls: 'eh-command-guide' });
  intro.createEl('p', { text: 'Create, adjust, discontinue, or replace canonical commitments. Changes are previewed before saving to the database and preserve historical records.' });
  const legend = intro.createDiv({ cls: 'eh-command-action-legend' });
  for (const [label, desc] of [
    ['Set update', 'Rename, pick color or emoji, edit notes/streaks (and rules before start date).'],
    ['Discontinuation', 'Stop future periods from a chosen date forward while preserving history.'],
    ['Set succession', 'Replace an active commitment rule, schedule, or scope with a linked successor.'],
  ] as const) {
    const row = legend.createDiv({ cls: 'eh-command-legend-item' });
    row.createEl('strong', { text: label + ': ' });
    row.createSpan({ text: desc });
  }

  const controls = panel.createDiv({ cls: 'eh-command-toolbar-row' });
  controls.createEl('button', { cls: 'mod-cta', text: 'Create commitment', attr: { type: 'button' } })
    .addEventListener('click', () => new CommitmentCommandModal(plugin.app, plugin, catalog, 'create', onStaged).open());
  const search = controls.createEl('input', {
    type: 'search',
    attr: { placeholder: 'Search commitments by name, rule, or engagement…', 'aria-label': 'Search commitments' },
  });
  const list = panel.createDiv({ cls: 'eh-command-commitment-list' });
  const render = () => {
    list.empty();
    const needle = search.value.trim().toLowerCase();
    for (const definition of catalog.commitmentDefinitions ?? []) {
      const scopeLabel = scopeReadableText(definition, catalog);
      const conditionPlain = definition.condition ? describeConditionPlain(definition.condition) : 'No condition';
      const conditionSyntax = definition.condition ? formatConditionSyntax(definition.condition) : '';
      const haystack = `${definition.name} ${scopeLabel} ${conditionPlain} ${conditionSyntax}`.toLowerCase();
      if (needle && !haystack.includes(needle)) continue;

      const card = list.createEl('details', { cls: 'examined-human-daily-panel eh-command-commitment-card' });
      const summary = card.createEl('summary', { cls: 'eh-command-commitment-summary' });
      if (definition.color) {
        const dot = summary.createSpan({ cls: 'eh-command-color-dot', attr: { 'aria-hidden': 'true' } });
        dot.style.background = definition.color;
      }
      summary.createSpan({ text: [definition.emoji, definition.name, `#${definition.id}`].filter(Boolean).join(' · ') });
      summary.createSpan({ cls: 'eh-command-status-pill', text: formatCommitmentStatusBadge(definition, today) });

      const meta = card.createDiv({ cls: 'eh-command-commitment-meta' });
      meta.createDiv({ text: `Dates: ${definition.start} → ${definition.end ?? 'Ongoing'}${definition.plannedStart && definition.plannedEnd ? ` · Planned slot ${definition.plannedStart}–${definition.plannedEnd}` : ''}` });
      meta.createDiv({ text: `Schedule: ${scheduleReadableText(definition)}` });
      meta.createDiv({ text: `Applies to: ${scopeLabel}` });

      const ruleBox = card.createDiv({ cls: 'eh-command-rule-box' });
      ruleBox.createEl('strong', { text: 'Rule: ' });
      ruleBox.createSpan({ text: conditionPlain });
      if (conditionSyntax) ruleBox.createDiv({ cls: 'eh-command-dsl-preview', text: conditionSyntax });
      if (definition.notes) card.createDiv({ cls: 'eh-commitment-muted', text: `Notes: ${definition.notes}` });

      const actions = card.createDiv({ cls: 'eh-command-card-actions' });
      for (const [operation, label, hint] of [
        ['update', 'Set update', 'Edit name, emoji, color, notes, or streak display (and rules before start date)'],
        ['discontinue', 'Discontinuation', 'End this commitment cleanly on a chosen date'],
        ['supersede', 'Set succession', 'Replace an active rule, schedule, or scope with a linked successor'],
      ] as const) {
        if (definition.discontinued && operation !== 'update') continue;
        actions.createEl('button', {
          text: label,
          attr: { type: 'button', 'aria-label': `${label}: ${hint}` },
        }).addEventListener('click', () => new CommitmentCommandModal(plugin.app, plugin, catalog, operation, onStaged, definition).open());
      }
    }
    if (!list.children.length) {
      list.createDiv({ cls: 'eh-commitment-muted', text: 'No matching commitments.' });
    }
  };
  search.addEventListener('input', render);
  render();
}

const OPERATION_META: Record<CommitmentOperation, { title: string; subtitle: string; cta: string }> = {
  create: {
    title: 'Create commitment',
    subtitle: 'Define what counts toward success, how often it repeats, and which engagement(s) it applies to.',
    cta: 'Preview create commitment',
  },
  update: {
    title: 'Set update',
    subtitle: 'Adjust appearance details anytime. Rules, dates, schedule, and scope are locked once a commitment starts.',
    cta: 'Preview set update',
  },
  discontinue: {
    title: 'Discontinuation',
    subtitle: 'Stop this commitment from opening future periods starting on the selected date. Past history is preserved.',
    cta: 'Preview discontinuation',
  },
  supersede: {
    title: 'Set succession',
    subtitle: 'Close out the current commitment and replace it with an updated rule, schedule, or engagement scope.',
    cta: 'Preview set succession',
  },
};

export class CommitmentCommandModal extends Modal {
  private nameValue = '';
  private startDate = '';
  private endDate = '';
  private ongoing = true;
  private scopeEntries: ScopeEntryDraft[] = [];
  private scheduleKind: Schedule['kind'] = 'daily';
  private scheduleWeekdays = new Set<number>([1, 3, 5]);
  private scheduleMonthDay = '01-01';
  private weekStart = 6;
  private fixedSlots = '';
  private plannedStart = '';
  private plannedEnd = '';
  private colorValue = '';
  private emojiValue = '';
  private notesValue = '';
  private streakValue = '';
  private advancedSql = false;
  private sqlText = 'SELECT sleep_hours >= 7 FROM daily_metrics WHERE date = :evaluation_date';
  private sqlDate = moment().format('YYYY-MM-DD');
  private sqlPreview: { sql: string; date: string; result: SqlRuleResult } | null = null;
  private conditionOperator: 'and' | 'or' = 'and';
  private conditionClauses: ConditionClauseDraft[] = [];
  private rawConditionText = '';
  private useRawCondition = false;
  private discontinueDate = '';
  private inheritStreak = true;
  private additionalPredecessors = new Set<number>();

  private initialSnapshot: Record<string, string> = {};

  constructor(
    app: App,
    private plugin: CommandServices,
    private catalog: CommandCatalog,
    private operation: CommitmentOperation,
    private onStaged: () => Promise<void>,
    private definition?: CommitmentDefinition,
  ) {
    super(app);
    const today = moment().format('YYYY-MM-DD');
    this.weekStart = plugin.settings?.firstDayOfWeek ?? 6;
    if (definition) {
      this.nameValue = definition.name;
      this.startDate = operation === 'supersede' ? (today >= definition.start ? today : definition.start) : definition.start;
      this.endDate = operation === 'supersede' ? '' : (definition.end ?? '');
      this.ongoing = operation === 'supersede' ? true : !definition.end;
      this.scopeEntries = definition.scopes.map(scope => ({
        id: scope.id,
        name: catalog.engagements.find(item => item.id === scope.id)?.name ?? String(scope.id),
        recursive: scope.recursive,
      }));
      this.scheduleKind = definition.schedule.kind;
      if (definition.schedule.kind === 'weekdays') this.scheduleWeekdays = new Set(definition.schedule.days);
      if (definition.schedule.kind === 'anniversary') this.scheduleMonthDay = definition.schedule.monthDay;
      this.weekStart = definition.weekStart;
      this.fixedSlots = definition.schedule.kind === 'weekly' ? formatWeeklyFixedSlots(definition.schedule.fixedSlots ?? []) : '';
      this.plannedStart = definition.plannedStart ?? '';
      this.plannedEnd = definition.plannedEnd ?? '';
      this.colorValue = definition.color ?? '';
      this.emojiValue = definition.emoji ?? '';
      this.notesValue = definition.notes ?? '';
      this.streakValue = definition.streakEnabled === null ? 'auto' : String(definition.streakEnabled);
      if (definition.condition) {
        this.rawConditionText = formatConditionSyntax(definition.condition);
        const extracted = extractConditionClauses(definition.condition);
        if (definition.condition.kind === 'sql') {
          this.advancedSql = true;
          this.sqlText = definition.condition.sql;
          this.conditionClauses = [predicateToClauseDraft({ kind: 'manual' })];
        } else if (extracted) {
          this.conditionOperator = extracted.operator;
          this.conditionClauses = extracted.clauses;
        } else {
          this.useRawCondition = true;
          this.conditionClauses = [predicateToClauseDraft({ kind: 'manual' })];
        }
      }
      this.discontinueDate = today >= definition.start ? today : definition.start;
      this.initialSnapshot = {
        name: this.nameValue,
        start_date: definition.start,
        end_date: definition.end ?? '',
        scope: this.scopeText(),
        schedule: this.scheduleText(),
        condition: this.rawConditionText,
        week_start: WEEKDAYS[definition.weekStart],
        fixed_slots: this.fixedSlots,
        planned_start: definition.plannedStart ?? '',
        planned_end: definition.plannedEnd ?? '',
        color: definition.color ?? '',
        emoji: definition.emoji ?? '',
        notes: definition.notes ?? '',
        streak_enabled: definition.streakEnabled === null ? 'auto' : String(definition.streakEnabled),
      };
    } else {
      const firstEngagement = catalog.engagements[0];
      this.startDate = today;
      this.ongoing = true;
      if (firstEngagement) {
        this.scopeEntries = [{ id: firstEngagement.id, name: firstEngagement.name, recursive: false }];
      }
      this.conditionClauses = [{
        type: 'sessions.duration',
        compare: '>=',
        target: '30',
        durationUnit: 'm',
        currency: 'USD',
        itemName: '',
        windowStart: '',
        windowEnd: '',
      }];
      this.rawConditionText = this.conditionText();
    }
  }

  onOpen(): void {
    this.modalEl.addClass('examined-human-command-modal');
    this.modalEl.addClass('eh-commitment-command-modal');
    const { contentEl } = this;
    contentEl.empty();

    const meta = OPERATION_META[this.operation];
    const header = contentEl.createDiv({ cls: 'eh-command-modal-header' });
    header.createEl('h2', {
      text: this.definition ? `${meta.title} · ${this.definition.name} (#${this.definition.id})` : meta.title,
    });
    header.createEl('p', { cls: 'eh-commitment-muted', text: meta.subtitle });

    const today = moment().format('YYYY-MM-DD');
    const isStartedUpdate = this.operation === 'update' && Boolean(this.definition && today >= this.definition.start);

    if (this.operation === 'discontinue') {
      this.renderDiscontinueSection(contentEl);
    } else {
      if (this.operation === 'supersede') this.renderSuccessionSection(contentEl);
      if (isStartedUpdate && this.definition) {
        this.renderLockedRuleSummary(contentEl, this.definition);
        this.renderIdentityFields(contentEl, false);
        this.renderAppearanceFields(contentEl);
      } else {
        this.renderIdentityFields(contentEl, true);
        this.renderScopeBuilder(contentEl);
        this.renderScheduleBuilder(contentEl);
        this.renderConditionBuilder(contentEl);
        this.renderAppearanceFields(contentEl, true);
      }
    }

    const errorEl = contentEl.createDiv({ cls: 'eh-inline-status' });
    const actions = contentEl.createDiv({ cls: 'modal-button-container' });
    actions.createEl('button', { text: 'Cancel', attr: { type: 'button' } }).addEventListener('click', () => this.close());
    const stageBtn = actions.createEl('button', { cls: 'mod-cta', text: meta.cta, attr: { type: 'button' } });
    stageBtn.addEventListener('click', () => { void this.stage(stageBtn, errorEl); });
  }

  private renderDiscontinueSection(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'eh-command-form-section' });
    section.createEl('h3', { text: 'Discontinuation effective date' });
    section.createDiv({
      cls: 'eh-commitment-muted',
      text: 'Any period ending on or after this date will stop generating. Leave blank to use the target note date.',
    });
    const row = section.createDiv({ cls: 'eh-command-inline-controls' });
    const dateInput = row.createEl('input', {
      type: 'date',
      value: this.discontinueDate,
      attr: { 'aria-label': 'Discontinuation date' },
    });
    dateInput.addEventListener('change', () => { this.discontinueDate = dateInput.value; });
    const today = moment().format('YYYY-MM-DD');
    for (const [label, date] of [['Today', today], ['Tomorrow', addIsoDays(today, 1)]] as const) {
      row.createEl('button', { text: label, attr: { type: 'button' } }).addEventListener('click', () => {
        this.discontinueDate = date;
        dateInput.value = date;
      });
    }
    row.createEl('button', { text: 'Clear date', attr: { type: 'button' } }).addEventListener('click', () => {
      this.discontinueDate = '';
      dateInput.value = '';
    });
  }

  private renderSuccessionSection(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'eh-command-form-section' });
    section.createEl('h3', { text: 'Succession options' });
    const inheritRow = section.createEl('label', { cls: 'eh-entry-raw-toggle' });
    const inheritToggle = inheritRow.createEl('input', { type: 'checkbox' });
    inheritToggle.checked = this.inheritStreak;
    inheritRow.createSpan({ text: 'Carry forward streak from predecessor commitment' });
    inheritToggle.addEventListener('change', () => { this.inheritStreak = inheritToggle.checked; });

    const others = (this.catalog.commitmentDefinitions ?? [])
      .filter(def => def.id !== this.definition?.id && !def.discontinued && !def.successor);
    if (others.length) {
      const extraDetails = section.createEl('details', { cls: 'eh-command-subfold' });
      extraDetails.createEl('summary', { text: 'Also supersede additional active commitments (optional)' });
      for (const other of others) {
        const label = extraDetails.createEl('label', { cls: 'eh-entry-raw-toggle' });
        const box = label.createEl('input', { type: 'checkbox' });
        box.checked = this.additionalPredecessors.has(other.id);
        label.createSpan({ text: `${other.name} (#${other.id})` });
        box.addEventListener('change', () => {
          if (box.checked) this.additionalPredecessors.add(other.id);
          else this.additionalPredecessors.delete(other.id);
        });
      }
    }
  }

  private renderLockedRuleSummary(parent: HTMLElement, def: CommitmentDefinition): void {
    const box = parent.createDiv({ cls: 'eh-command-locked-summary' });
    const head = box.createDiv({ cls: 'eh-command-locked-head' });
    head.createEl('strong', { text: `Active rules locked (started ${def.start})` });
    head.createEl('button', {
      text: 'Switch to Set succession',
      cls: 'mod-cta',
      attr: { type: 'button' },
    }).addEventListener('click', () => {
      this.close();
      new CommitmentCommandModal(this.app, this.plugin, this.catalog, 'supersede', this.onStaged, def).open();
    });
    box.createDiv({
      cls: 'eh-commitment-muted',
      text: 'To keep past evaluations accurate, schedule, scope, dates, and rules cannot be edited in place once active. Use Set succession to modify them with prefilled values.',
    });
    box.createDiv({ text: `Dates: ${def.start} → ${def.end ?? 'Ongoing'}${def.plannedStart && def.plannedEnd ? ` · Planned ${def.plannedStart}–${def.plannedEnd}` : ''}` });
    box.createDiv({ text: `Schedule: ${scheduleReadableText(def)}` });
    box.createDiv({ text: `Applies to: ${scopeReadableText(def, this.catalog)}` });
    if (def.condition) {
      box.createDiv({ text: `Rule: ${describeConditionPlain(def.condition)}` });
    }
  }

  private renderIdentityFields(parent: HTMLElement, includeDates: boolean): void {
    const section = parent.createDiv({ cls: 'eh-command-form-section' });
    section.createEl('h3', { text: includeDates ? 'Name & dates' : 'Name' });
    const nameField = section.createDiv({ cls: 'eh-entry-field' });
    nameField.createEl('label', { text: 'Commitment name' });
    const nameInput = nameField.createEl('input', {
      type: 'text',
      value: this.nameValue,
      placeholder: 'e.g. Daily focus or Calorie target',
      attr: { 'aria-label': 'Commitment name' },
    });
    nameInput.addEventListener('input', () => { this.nameValue = nameInput.value; });

    if (!includeDates) return;
    const grid = section.createDiv({ cls: 'eh-entry-fields' });
    const startField = grid.createDiv({ cls: 'eh-entry-field' });
    startField.createEl('label', { text: 'Start date' });
    const startInput = startField.createEl('input', { type: 'date', value: this.startDate, attr: { 'aria-label': 'Start date' } });
    startInput.addEventListener('change', () => { this.startDate = startInput.value; });
    const startQuick = startField.createDiv({ cls: 'eh-command-inline-controls' });
    const today = moment().format('YYYY-MM-DD');
    for (const [label, date] of [['Today', today], ['Tomorrow', addIsoDays(today, 1)]] as const) {
      startQuick.createEl('button', { text: label, attr: { type: 'button' } }).addEventListener('click', () => {
        this.startDate = date;
        startInput.value = date;
      });
    }

    const endField = grid.createDiv({ cls: 'eh-entry-field' });
    endField.createEl('label', { text: 'End date' });
    const ongoingToggle = endField.createEl('label', { cls: 'eh-entry-raw-toggle' });
    const ongoingCheck = ongoingToggle.createEl('input', { type: 'checkbox' });
    ongoingCheck.checked = this.ongoing;
    ongoingToggle.createSpan({ text: 'Ongoing (no end date)' });
    const endInput = endField.createEl('input', { type: 'date', value: this.endDate, attr: { 'aria-label': 'End date' } });
    endInput.disabled = this.ongoing;
    ongoingCheck.addEventListener('change', () => {
      this.ongoing = ongoingCheck.checked;
      endInput.disabled = this.ongoing;
      if (this.ongoing) {
        this.endDate = '';
        endInput.value = '';
      }
    });
    endInput.addEventListener('change', () => {
      this.endDate = endInput.value;
      if (this.endDate) {
        this.ongoing = false;
        ongoingCheck.checked = false;
      }
    });
  }

  private renderScopeBuilder(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'eh-command-form-section' });
    section.createEl('h3', { text: 'Applies to (Engagement scope)' });
    section.createDiv({
      cls: 'eh-commitment-muted',
      text: 'Choose one or more engagements. Enable "Include nested" to also count child engagements underneath.',
    });
    const chipsHost = section.createDiv({ cls: 'eh-command-scope-list' });
    const pickerRow = section.createDiv({ cls: 'eh-command-inline-controls' });
    const select = pickerRow.createEl('select', { attr: { 'aria-label': 'Choose engagement to add' } });
    const drawChips = () => {
      chipsHost.empty();
      for (const entry of this.scopeEntries) {
        const row = chipsHost.createDiv({ cls: 'eh-command-scope-row' });
        row.createSpan({ text: entry.name });
        const recLabel = row.createEl('label', { cls: 'eh-entry-raw-toggle' });
        const recBox = recLabel.createEl('input', { type: 'checkbox' });
        recBox.checked = entry.recursive;
        recLabel.createSpan({ text: 'Include nested children' });
        recBox.addEventListener('change', () => { entry.recursive = recBox.checked; });
        row.createEl('button', { text: 'Remove', attr: { type: 'button', 'aria-label': `Remove ${entry.name}` } })
          .addEventListener('click', () => {
            this.scopeEntries = this.scopeEntries.filter(item => item.id !== entry.id);
            drawChips();
          });
      }
      if (!this.scopeEntries.length) {
        chipsHost.createDiv({ cls: 'eh-inline-status', text: 'Select at least one engagement below.' });
      }
      select.empty();
      const remaining = this.catalog.engagements.filter(e => !this.scopeEntries.some(s => s.id === e.id));
      for (const item of remaining) {
        select.createEl('option', { value: String(item.id), text: item.name });
      }
      select.disabled = remaining.length === 0;
    };
    pickerRow.createEl('button', { text: '+ Add engagement', attr: { type: 'button' } })
      .addEventListener('click', () => {
        const picked = this.catalog.engagements.find(item => String(item.id) === select.value);
        if (!picked || this.scopeEntries.some(entry => entry.id === picked.id)) return;
        this.scopeEntries.push({ id: picked.id, name: picked.name, recursive: false });
        drawChips();
      });
    drawChips();
  }

  private renderScheduleBuilder(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'eh-command-form-section' });
    section.createEl('h3', { text: 'Cadence (Schedule)' });
    const row = section.createDiv({ cls: 'eh-command-inline-controls' });
    const select = row.createEl('select', { attr: { 'aria-label': 'Commitment cadence' } });
    for (const [value, label] of [
      ['daily', 'Daily — closes every day'],
      ['weekdays', 'Specific days of the week'],
      ['weekly', 'Weekly — closes every 7 days'],
      ['monthly', 'Monthly — closes at month end'],
      ['seasonal', 'Seasonal — quarterly'],
      ['yearly', 'Yearly — calendar year'],
      ['anniversary', 'Yearly on exact date (MM-DD)'],
      ['once', 'One-off window (start..end)'],
    ] as const) {
      select.createEl('option', { value, text: label });
    }
    select.value = this.scheduleKind;
    const detailHost = section.createDiv({ cls: 'eh-command-schedule-detail' });
    const drawDetail = () => {
      detailHost.empty();
      if (this.scheduleKind === 'weekdays') {
        const daysWrap = detailHost.createDiv({ cls: 'eh-command-day-chips' });
        WEEKDAYS.forEach((dayName, dayIndex) => {
          const btn = daysWrap.createEl('button', {
            text: dayName,
            cls: this.scheduleWeekdays.has(dayIndex) ? 'is-active' : '',
            attr: { type: 'button', 'aria-pressed': String(this.scheduleWeekdays.has(dayIndex)) },
          });
          btn.addEventListener('click', () => {
            if (this.scheduleWeekdays.has(dayIndex) && this.scheduleWeekdays.size > 1) {
              this.scheduleWeekdays.delete(dayIndex);
            } else {
              this.scheduleWeekdays.add(dayIndex);
            }
            drawDetail();
          });
        });
      } else if (this.scheduleKind === 'anniversary') {
        const field = detailHost.createDiv({ cls: 'eh-entry-field' });
        field.createEl('label', { text: 'Annual month-day (MM-DD)' });
        const input = field.createEl('input', {
          type: 'text',
          value: this.scheduleMonthDay,
          placeholder: '03-21',
          attr: { 'aria-label': 'Annual month-day' },
        });
        input.addEventListener('input', () => { this.scheduleMonthDay = input.value; });
      } else if (this.scheduleKind === 'weekly') {
        const field = detailHost.createDiv({ cls: 'eh-entry-field' });
        field.createEl('label', { text: 'Week starts on' });
        const ws = field.createEl('select', { attr: { 'aria-label': 'Week start day' } });
        WEEKDAYS.forEach((name, idx) => ws.createEl('option', { value: String(idx), text: name }));
        ws.value = String(this.weekStart);
        ws.addEventListener('change', () => { this.weekStart = Number(ws.value); });
        const slotsField = detailHost.createDiv({ cls: 'eh-entry-field' });
        slotsField.createEl('label', { text: 'Fixed weekly sessions (optional)' });
        const slots = slotsField.createEl('input', {
          type: 'text',
          value: this.fixedSlots,
          placeholder: 'Mon 09:00-10:00, Wed 14:00-15:00',
          attr: { 'aria-label': 'Fixed weekly sessions' },
        });
        slots.addEventListener('input', () => { this.fixedSlots = slots.value; });
        slotsField.createEl('p', { text: 'Use a linked session-duration minimum or cap. Fixed sessions reserve Calendar time; they are not logged activity.' });
      }
    };
    select.addEventListener('change', () => {
      this.scheduleKind = select.value as Schedule['kind'];
      drawDetail();
    });
    drawDetail();
  }

  private renderConditionBuilder(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'eh-command-form-section' });
    section.createEl('h3', { text: 'Success condition (Rule builder)' });

    const modeLabel = section.createEl('label', { text: ' Rule mode ' });
    const mode = modeLabel.createEl('select', { attr: { 'aria-label': 'Rule mode' } });
    mode.createEl('option', { value: 'builder', text: 'Normal rule builder' });
    mode.createEl('option', { value: 'sql', text: 'Advanced SQL' });
    mode.value = this.advancedSql ? 'sql' : 'builder';

    const presets = section.createDiv({ cls: 'eh-command-presets' });
    presets.createSpan({ cls: 'eh-commitment-muted', text: 'Quick templates: ' });
    for (const [label, dsl] of [
      ['Focus 1h', 'sessions.duration >= 1h'],
      ['Manual check', 'manual'],
      ['Morning check (05–09)', 'manual @ 05:00-09:00'],
      ['Calories & Protein', 'nutrition.calories < 1850 AND nutrition.protein > 65'],
      ['Sleep >= 7h', 'daily.sleep_hours >= 7'],
      ['Spending <= 50 USD', 'transactions.outflow.USD <= 50'],
      ['Milestone achieved', 'milestones.exists("Goal")'],
    ] as const) {
      presets.createEl('button', { text: label, attr: { type: 'button' } })
        .addEventListener('click', () => {
          this.rawConditionText = dsl;
          const parsed = extractConditionClauses(parseCondition(dsl));
          if (parsed) {
            this.conditionOperator = parsed.operator;
            this.conditionClauses = parsed.clauses;
            this.useRawCondition = false;
          }
          draw();
        });
    }

    const host = section.createDiv();
    const draw = () => {
      host.empty();
      presets.hidden = this.advancedSql;
      if (this.advancedSql) {
        this.renderAdvancedSqlRule(host);
        return;
      }
      const rawToggleLabel = host.createEl('label', { cls: 'eh-entry-raw-toggle' });
      const rawCheck = rawToggleLabel.createEl('input', { type: 'checkbox' });
      rawCheck.checked = this.useRawCondition;
      rawToggleLabel.createSpan({ text: 'Edit raw rule syntax instead (for advanced nested AND/OR logic)' });
      rawCheck.addEventListener('change', () => {
        if (rawCheck.checked) {
          this.rawConditionText = this.conditionText();
          this.useRawCondition = true;
        } else {
          try {
            const parsed = extractConditionClauses(parseCondition(this.rawConditionText));
            if (!parsed) throw new Error('Nested mixed AND/OR expressions remain in raw editor.');
            this.conditionOperator = parsed.operator;
            this.conditionClauses = parsed.clauses;
            this.useRawCondition = false;
          } catch (error) {
            new Notice(error instanceof Error ? error.message : String(error), 6000);
            rawCheck.checked = true;
            return;
          }
        }
        draw();
      });

      const previewBox = host.createDiv({ cls: 'eh-command-rule-preview' });
      const updatePreview = () => {
        previewBox.empty();
        const text = this.useRawCondition ? this.rawConditionText : this.conditionText();
        this.rawConditionText = text;
        try {
          const parsed = parseCondition(text);
          previewBox.createDiv({ text: `Reads as: ${describeConditionPlain(parsed)}` });
          previewBox.createDiv({ cls: 'eh-command-dsl-preview', text: `Rule syntax: ${text}` });
        } catch (error) {
          previewBox.createDiv({ cls: 'eh-inline-status', text: error instanceof Error ? error.message : String(error) });
        }
      };

      if (this.useRawCondition) {
        const rawArea = host.createEl('textarea', {
          cls: 'eh-entry-raw-editor',
          value: this.rawConditionText,
          attr: { 'aria-label': 'Raw condition syntax' },
        });
        rawArea.addEventListener('input', () => {
          this.rawConditionText = rawArea.value;
          updatePreview();
        });
        host.appendChild(previewBox);
        updatePreview();
        return;
      }

      if (this.conditionClauses.length > 1) {
        const joinRow = host.createDiv({ cls: 'eh-command-inline-controls' });
        joinRow.createSpan({ text: 'Combine rules with:' });
        const joinSelect = joinRow.createEl('select', { attr: { 'aria-label': 'Condition combinator' } });
        joinSelect.createEl('option', { value: 'and', text: 'ALL conditions must pass (AND)' });
        joinSelect.createEl('option', { value: 'or', text: 'ANY condition passes (OR)' });
        joinSelect.value = this.conditionOperator;
        joinSelect.addEventListener('change', () => {
          this.conditionOperator = joinSelect.value === 'or' ? 'or' : 'and';
          updatePreview();
        });
      }

      const list = host.createDiv({ cls: 'eh-command-clause-list' });
      for (const [idx, clause] of this.conditionClauses.entries()) {
        const card = list.createDiv({ cls: 'eh-command-clause-card' });
        const typeRow = card.createDiv({ cls: 'eh-command-clause-grid' });

        const typeSelect = typeRow.createEl('select', { attr: { 'aria-label': `Condition ${idx + 1} metric` } });
        for (const [value, label] of [
          ['manual', 'Manual confirmation'],
          ['sessions.duration', 'Sessions: Total duration'],
          ['sessions.count', 'Sessions: Session count'],
          ['sessions.distinct_days', 'Sessions: Distinct active days'],
          ...Object.entries(CONDITION_FACT_META).map(([k, m]) => [k, `${k.startsWith('nutrition.') ? 'Nutrition' : 'Daily metric'}: ${m.label}`] as const),
          ['transactions.outflow', 'Finance: Spending (Outflow)'],
          ['transactions.inflow', 'Finance: Income (Inflow)'],
          ['transactions.net', 'Finance: Net flow'],
          ...Object.entries(EXERCISE_METRICS).map(([metric, meta]) => [`exercise.${metric}`, `Exercise: ${meta.label}`] as const),
          ['medication', 'Health: Medication taken'],
          ['milestone', 'Milestones: Achieved / Count'],
        ] as const) {
          typeSelect.createEl('option', { value, text: label });
        }
        typeSelect.value = clause.type;
        typeSelect.addEventListener('change', () => {
          if (!clause.type.startsWith('exercise.') && typeSelect.value.startsWith('exercise.')) clause.itemName = '';
          clause.type = typeSelect.value;
          if (clause.type === 'medication' && !clause.itemName) {
            clause.itemName = this.catalog.health.entries.medication[0]?.name ?? '';
          }
          if (clause.type === 'transactions.outflow' || clause.type === 'transactions.inflow' || clause.type === 'transactions.net') {
            clause.currency = clause.currency || this.catalog.accounts[0]?.currency || 'USD';
          }
          draw();
        });

        const supportsWindow = clause.type === 'manual' || clause.type.startsWith('sessions.') || clause.type === 'medication' || clause.type === 'milestone';

        if (clause.type !== 'manual') {
          const cmpSelect = typeRow.createEl('select', { attr: { 'aria-label': `Condition ${idx + 1} operator` } });
          for (const item of COMPARE_OPS) cmpSelect.createEl('option', { value: item.op, text: item.label });
          cmpSelect.value = clause.compare;
          cmpSelect.addEventListener('change', () => { clause.compare = cmpSelect.value as Compare; updatePreview(); });

          const valInput = typeRow.createEl('input', {
            type: 'number',
            value: clause.target,
            placeholder: 'Target',
            attr: { step: 'any', 'aria-label': `Condition ${idx + 1} target` },
          });
          valInput.addEventListener('input', () => { clause.target = valInput.value; updatePreview(); });

          if (clause.type === 'sessions.duration') {
            const unitSelect = typeRow.createEl('select', { attr: { 'aria-label': 'Duration unit' } });
            unitSelect.createEl('option', { value: 'm', text: 'minutes' });
            unitSelect.createEl('option', { value: 'h', text: 'hours' });
            unitSelect.value = clause.durationUnit;
            unitSelect.addEventListener('change', () => { clause.durationUnit = unitSelect.value === 'h' ? 'h' : 'm'; updatePreview(); });
          } else if (clause.type.startsWith('exercise.')) {
            typeRow.createSpan({ cls: 'eh-commitment-muted', text: EXERCISE_METRICS[clause.type.slice(9) as keyof typeof EXERCISE_METRICS].unit });
          } else if (clause.type in CONDITION_FACT_META && CONDITION_FACT_META[clause.type]?.unit) {
            typeRow.createSpan({ cls: 'eh-commitment-muted', text: CONDITION_FACT_META[clause.type].unit });
          }
        }

        if (clause.type.startsWith('sessions.')) {
          const options = card.createDiv({ cls: 'eh-command-inline-controls' });
          const typeLabel = options.createEl('label', { text: 'Session type ' });
          const filter = typeLabel.createEl('select', { attr: { 'aria-label': `Condition ${idx + 1} session type` } });
          filter.createEl('option', { value: '', text: 'Any session type' });
          const codes = new Set(this.catalog.sessionTypes ?? []);
          if (clause.sessionType) codes.add(clause.sessionType);
          for (const code of codes) filter.createEl('option', { value: code, text: code });
          filter.value = clause.sessionType ?? '';
          filter.addEventListener('change', () => { clause.sessionType = filter.value || undefined; updatePreview(); });
          const scopeLabel = options.createEl('label', { text: 'Evidence scope ' });
          const scope = scopeLabel.createEl('select', { attr: { 'aria-label': `Condition ${idx + 1} evidence scope` } });
          scope.createEl('option', { value: 'linked', text: 'Linked engagements' });
          scope.createEl('option', { value: 'all', text: 'All engagements' });
          scope.value = clause.allEngagements ? 'all' : 'linked';
          scope.addEventListener('change', () => { clause.allEngagements = scope.value === 'all'; updatePreview(); });
        }

        if (clause.type.startsWith('transactions.')) {
          const currRow = card.createDiv({ cls: 'eh-command-inline-controls' });
          currRow.createSpan({ text: 'Currency:' });
          const currInput = currRow.createEl('input', {
            type: 'text',
            value: clause.currency,
            placeholder: 'USD',
            attr: { 'aria-label': 'Currency code' },
          });
          currInput.addEventListener('input', () => { clause.currency = currInput.value; updatePreview(); });
          const knownCurrencies = [...new Set(this.catalog.accounts.map(a => a.currency).filter((c): c is string => Boolean(c)))];
          for (const code of knownCurrencies.slice(0, 4)) {
            currRow.createEl('button', { text: code, attr: { type: 'button' } }).addEventListener('click', () => {
              clause.currency = code;
              currInput.value = code;
              updatePreview();
            });
          }
        }

        if (clause.type.startsWith('exercise.')) {
          const itemRow = card.createDiv({ cls: 'eh-command-inline-controls' });
          const select = itemRow.createEl('select', { attr: { 'aria-label': 'Choose exercise' } });
          select.createEl('option', { value: '', text: 'All exercises in linked engagements' });
          for (const entry of this.catalog.exercises) select.createEl('option', { value: entry.name, text: entry.name });
          if (clause.itemName && !this.catalog.exercises.some(entry => entry.name === clause.itemName))
            select.createEl('option', { value: clause.itemName, text: clause.itemName });
          select.value = clause.itemName;
          select.addEventListener('change', () => { clause.itemName = select.value; updatePreview(); });
        }
        if (clause.type === 'medication' || clause.type === 'milestone') {
          const itemRow = card.createDiv({ cls: 'eh-command-inline-controls' });
          itemRow.createSpan({ text: clause.type === 'medication' ? 'Medication:' : 'Milestone name:' });
          if (clause.type === 'medication' && this.catalog.health.entries.medication.length) {
            const medSelect = itemRow.createEl('select', { attr: { 'aria-label': 'Choose medication' } });
            for (const med of this.catalog.health.entries.medication) {
              medSelect.createEl('option', { value: med.name, text: med.name });
            }
            if (clause.itemName) medSelect.value = clause.itemName;
            medSelect.addEventListener('change', () => { clause.itemName = medSelect.value; updatePreview(); });
          } else {
            const nameInput = itemRow.createEl('input', {
              type: 'text',
              value: clause.itemName,
              placeholder: clause.type === 'medication' ? 'Medication name' : 'Milestone title',
              attr: { 'aria-label': 'Target name' },
            });
            nameInput.addEventListener('input', () => { clause.itemName = nameInput.value; updatePreview(); });
          }
        }

        if (supportsWindow) {
          const winRow = card.createDiv({ cls: 'eh-command-inline-controls' });
          winRow.createSpan({ cls: 'eh-commitment-muted', text: 'Optional time window:' });
          const fromTime = winRow.createEl('input', { type: 'time', value: clause.windowStart, attr: { 'aria-label': 'Window start' } });
          winRow.createSpan({ text: '–' });
          const toTime = winRow.createEl('input', { type: 'time', value: clause.windowEnd === '24:00' ? '23:59' : clause.windowEnd, attr: { 'aria-label': 'Window end' } });
          fromTime.addEventListener('change', () => { clause.windowStart = fromTime.value; updatePreview(); });
          toTime.addEventListener('change', () => { clause.windowEnd = toTime.value; updatePreview(); });
          winRow.createEl('button', { text: 'Clear window', attr: { type: 'button' } }).addEventListener('click', () => {
            clause.windowStart = '';
            clause.windowEnd = '';
            fromTime.value = '';
            toTime.value = '';
            updatePreview();
          });
        }

        if (this.conditionClauses.length > 1) {
          card.createEl('button', { text: 'Remove clause', attr: { type: 'button' } }).addEventListener('click', () => {
            this.conditionClauses.splice(idx, 1);
            draw();
          });
        }
      }

      const addClauseRow = host.createDiv({ cls: 'eh-command-inline-controls' });
      addClauseRow.createEl('button', { text: '+ Add condition clause', attr: { type: 'button' } })
        .addEventListener('click', () => {
          this.conditionClauses.push({
            type: 'nutrition.protein',
            compare: '>=',
            target: '65',
            durationUnit: 'm',
            currency: 'USD',
            itemName: '',
            windowStart: '',
            windowEnd: '',
          });
          draw();
        });

      host.appendChild(previewBox);
      updatePreview();
    };
    mode.addEventListener('change', () => {
      this.advancedSql = mode.value === 'sql';
      this.sqlPreview = null;
      draw();
    });
    draw();
  }

  private renderAdvancedSqlRule(host: HTMLElement): void {
    host.createEl('p', { text: 'Read one column and at most one row from the local database. Use 1 for pass, 0 for fail, or NULL for no data. Bind your date filters to :evaluation_date. The engagement above files the commitment; it does not filter this query.' });
    host.createEl('a', {
      text: 'Examined Human SQLite schema',
      href: 'https://github.com/OssAhmad/obsidian-examined-human/blob/main/migrations/000_create_schema_v1.sql',
      attr: { target: '_blank', rel: 'noopener noreferrer' },
    });
    const area = host.createEl('textarea', { cls: 'eh-entry-raw-editor', value: this.sqlText, attr: { 'aria-label': 'Read-only SQL rule' } });
    const label = host.createEl('label', { text: ' Evaluation date ' });
    const date = label.createEl('input', { type: 'date', value: this.sqlDate, attr: { 'aria-label': 'SQL evaluation date' } });
    const button = host.createEl('button', { text: 'Preview SQL rule', attr: { type: 'button' } });
    const status = host.createDiv({ cls: 'eh-inline-status', attr: { role: 'status' } });
    const invalidate = () => {
      this.sqlText = area.value;
      this.sqlDate = date.value;
      this.sqlPreview = null;
      status.setText('Preview the current query and date before saving.');
    };
    area.addEventListener('input', invalidate);
    date.addEventListener('change', invalidate);
    button.addEventListener('click', () => {
      const sql = this.sqlText, evaluationDate = this.sqlDate;
      this.sqlPreview = null;
      status.setText('Evaluating a local, read-only snapshot…');
      button.disabled = true;
      void (async () => {
        try {
          const { executeSqlRules } = await import('../commitments/sql-runner.ts');
          const [result] = await executeSqlRules(
            () => this.plugin.database.analysisSnapshot(this.plugin.settings.databasePath), [{ sql, date: evaluationDate }]);
          if (this.sqlText !== sql || this.sqlDate !== evaluationDate || !this.advancedSql || !host.contains(status)) return;
          this.sqlPreview = { sql, date: evaluationDate, result };
          const labels = { pass: 'Pass', fail: 'Fail', 'no-data': 'No data', invalid: 'Invalid result', error: 'Query error', timeout: 'Timed out' };
          status.setText(labels[result.status] + ('message' in result ? ': ' + result.message : ''));
        } catch (error) {
          status.setText(error instanceof Error ? error.message : String(error));
        } finally {
          button.disabled = false;
        }
      })();
    });
  }

  private renderAppearanceFields(parent: HTMLElement, includePlannedAndWeekStart = false): void {
    const section = parent.createDiv({ cls: 'eh-command-form-section' });
    section.createEl('h3', { text: 'Appearance, notes & calendar display' });

    // Color picker pop-up + swatches + HEX readout + Clear button.
    const colorBlock = section.createDiv({ cls: 'eh-command-color-row' });
    colorBlock.createEl('label', { text: 'Badge & projection color' });
    const colorControls = colorBlock.createDiv({ cls: 'eh-command-inline-controls' });
    const picker = colorControls.createEl('input', {
      type: 'color',
      value: /^#[0-9a-f]{6}$/i.test(this.colorValue) ? this.colorValue : '#3b82f6',
      cls: 'eh-command-color-picker',
      attr: { 'aria-label': 'Pick commitment HEX color' },
    });
    const hexInput = colorControls.createEl('input', {
      type: 'text',
      value: this.colorValue,
      placeholder: 'No custom color',
      cls: 'eh-command-hex-input',
      attr: { 'aria-label': 'HEX color value' },
    });
    colorControls.createEl('button', { text: 'Choose color…', attr: { type: 'button' } })
      .addEventListener('click', () => picker.click());
    colorControls.createEl('button', { text: 'Clear color', attr: { type: 'button' } })
      .addEventListener('click', () => {
        this.colorValue = '';
        hexInput.value = '';
      });
    picker.addEventListener('input', () => {
      this.colorValue = picker.value.toLowerCase();
      hexInput.value = this.colorValue;
    });
    hexInput.addEventListener('input', () => {
      this.colorValue = hexInput.value.trim();
      if (/^#[0-9a-f]{6}$/i.test(this.colorValue)) picker.value = this.colorValue;
    });
    const swatches = colorBlock.createDiv({ cls: 'eh-command-color-swatches' });
    for (const hex of PRESET_COLORS) {
      const swatch = swatches.createEl('button', {
        cls: 'eh-command-color-swatch',
        attr: { type: 'button', 'aria-label': `Use color ${hex}` },
      });
      swatch.style.background = hex;
      swatch.addEventListener('click', () => {
        this.colorValue = hex;
        picker.value = hex;
        hexInput.value = hex;
      });
    }

    const grid = section.createDiv({ cls: 'eh-entry-fields' });
    const emojiField = grid.createDiv({ cls: 'eh-entry-field' });
    emojiField.createEl('label', { text: 'Emoji icon' });
    const emojiRow = emojiField.createDiv({ cls: 'eh-command-inline-controls' });
    const emojiInput = emojiRow.createEl('input', {
      type: 'text',
      value: this.emojiValue,
      placeholder: 'Optional emoji',
      attr: { 'aria-label': 'Emoji icon' },
    });
    emojiInput.addEventListener('input', () => { this.emojiValue = emojiInput.value; });
    emojiRow.createEl('button', { text: 'Clear', attr: { type: 'button' } })
      .addEventListener('click', () => { this.emojiValue = ''; emojiInput.value = ''; });
    const emojiChips = emojiField.createDiv({ cls: 'eh-command-inline-controls' });
    for (const em of PRESET_EMOJIS) {
      emojiChips.createEl('button', { text: em, attr: { type: 'button' } }).addEventListener('click', () => {
        this.emojiValue = em;
        emojiInput.value = em;
      });
    }

    const streakField = grid.createDiv({ cls: 'eh-entry-field' });
    streakField.createEl('label', { text: 'Streak counter' });
    const streakSelect = streakField.createEl('select', { attr: { 'aria-label': 'Streak display' } });
    streakSelect.createEl('option', { value: 'auto', text: 'Auto (follow cadence)' });
    streakSelect.createEl('option', { value: 'true', text: 'Show streaks' });
    streakSelect.createEl('option', { value: 'false', text: 'Hide streaks' });
    streakSelect.value = this.streakValue || 'auto';
    streakSelect.addEventListener('change', () => { this.streakValue = streakSelect.value; });

    const notesField = section.createDiv({ cls: 'eh-entry-field' });
    notesField.createEl('label', { text: 'Notes / instructions' });
    const notesRow = notesField.createDiv({ cls: 'eh-command-inline-controls' });
    const notesInput = notesRow.createEl('input', {
      type: 'text',
      value: this.notesValue,
      placeholder: 'Optional guidance shown on Calendar & details',
      attr: { 'aria-label': 'Commitment notes' },
    });
    notesInput.addEventListener('input', () => { this.notesValue = notesInput.value; });
    notesRow.createEl('button', { text: 'Clear notes', attr: { type: 'button' } })
      .addEventListener('click', () => { this.notesValue = ''; notesInput.value = ''; });

    if (!includePlannedAndWeekStart) return;
    const planGrid = section.createDiv({ cls: 'eh-entry-fields' });
    const wsField = planGrid.createDiv({ cls: 'eh-entry-field' });
    wsField.createEl('label', { text: 'Week starts on' });
    const wsSelect = wsField.createEl('select', { attr: { 'aria-label': 'Commitment week start' } });
    WEEKDAYS.forEach((dayName, idx) => wsSelect.createEl('option', { value: String(idx), text: dayName }));
    wsSelect.value = String(this.weekStart);
    wsSelect.addEventListener('change', () => { this.weekStart = Number(wsSelect.value); });

    const psField = planGrid.createDiv({ cls: 'eh-entry-field' });
    psField.createEl('label', { text: 'Preferred Calendar start time (optional)' });
    const psInput = psField.createEl('input', { type: 'time', value: this.plannedStart, attr: { 'aria-label': 'Planned start time' } });
    psInput.addEventListener('change', () => { this.plannedStart = psInput.value; });

    const peField = planGrid.createDiv({ cls: 'eh-entry-field' });
    peField.createEl('label', { text: 'Preferred Calendar end time (optional)' });
    const peInput = peField.createEl('input', { type: 'time', value: this.plannedEnd, attr: { 'aria-label': 'Planned end time' } });
    peInput.addEventListener('change', () => { this.plannedEnd = peInput.value; });
  }

  private scopeText(): string {
    return scopeCommandText(this.scopeEntries, this.catalog);
  }

  private scheduleText(): string {
    return scheduleCommandText(
      this.scheduleKind === 'weekdays'
        ? { kind: 'weekdays', days: [...this.scheduleWeekdays].sort() }
        : this.scheduleKind === 'anniversary'
          ? { kind: 'anniversary', monthDay: this.scheduleMonthDay.trim() }
          : { kind: this.scheduleKind },
    );
  }

  private conditionText(): string {
    if (this.advancedSql) return formatConditionSyntax({ kind: 'sql', sql: this.sqlText });
    if (this.useRawCondition) return this.rawConditionText.trim();
    const joiner = this.conditionOperator === 'or' ? ' OR ' : ' AND ';
    return this.conditionClauses.map(serializeClauseDraft).join(joiner);
  }

  private collectValues(): Record<string, string> {
    if (this.operation === 'discontinue') return { date: this.discontinueDate.trim() };
    const values: Record<string, string> = {};
    const lifetime = this.ongoing ? `${this.startDate.trim()}..` : `${this.startDate.trim()}..${this.endDate.trim()}`;
    if (this.operation === 'update') {
      const today = moment().format('YYYY-MM-DD');
      const isStarted = Boolean(this.definition && today >= this.definition.start);
      const next: Record<string, string> = {
        name: this.nameValue.trim(),
        color: this.colorValue.trim(),
        emoji: this.emojiValue.trim(),
        notes: this.notesValue.trim(),
        streak_enabled: this.streakValue || 'auto',
      };
      if (!isStarted) {
        next.start_date = this.startDate.trim();
        next.end_date = this.ongoing ? '' : this.endDate.trim();
        next.scope = this.scopeText();
        next.schedule = this.scheduleText();
        next.condition = this.conditionText();
        next.week_start = WEEKDAYS[this.weekStart];
        next.fixed_slots = this.scheduleKind === 'weekly' ? this.fixedSlots.trim() : '';
        next.planned_start = this.plannedStart.trim();
        next.planned_end = this.plannedEnd.trim();
      }
      for (const [key, value] of Object.entries(next)) {
        const before = this.initialSnapshot[key] ?? '';
        if (value === before) continue;
        values[key] = value === '' ? 'null' : value;
      }
      return values;
    }

    if (this.operation === 'supersede') {
      values.inherit = String(this.inheritStreak);
      if (this.additionalPredecessors.size) {
        values.predecessors = [...this.additionalPredecessors].map(id => `#${id}`).join(', ');
      }
    }
    values.name = this.nameValue.trim();
    values.lifetime = lifetime;
    values.scope = this.scopeText();
    values.schedule = this.scheduleText();
    values.condition = this.conditionText();
    values.week_start = WEEKDAYS[this.weekStart];
    if (this.scheduleKind === 'weekly' && this.fixedSlots.trim()) values.fixed_slots = this.fixedSlots.trim();
    if (this.plannedStart.trim()) values.planned_start = this.plannedStart.trim();
    if (this.plannedEnd.trim()) values.planned_end = this.plannedEnd.trim();
    if (this.colorValue.trim()) values.color = this.colorValue.trim();
    if (this.emojiValue.trim()) values.emoji = this.emojiValue.trim();
    if (this.notesValue.trim()) values.notes = this.notesValue.trim();
    if (this.streakValue && this.streakValue !== 'auto') values.streak_enabled = this.streakValue;
    return values;
  }

  private async stage(button: HTMLButtonElement, errorEl: HTMLElement): Promise<void> {
    button.disabled = true;
    errorEl.setText('');
    try {
      if (this.operation !== 'discontinue' && this.operation !== 'update' && !this.scopeEntries.length) {
        throw new Error('Select at least one engagement.');
      }
      const values = this.collectValues();
      if (values.condition && parseCondition(values.condition).kind === 'sql') {
        if (!this.advancedSql) throw new Error('Use Advanced SQL mode to preview this rule.');
        const preview = this.sqlPreview;
        if (!preview || preview.sql !== this.sqlText || preview.date !== this.sqlDate || 'message' in preview.result) {
          throw new Error('Preview the current SQL and evaluation date successfully before saving.');
        }
      }
      const command = buildCommitmentCommand(this.operation, values, this.definition?.id);
      if (await applyAdminCommands({ plugin: this.plugin, commands: [command] })) {
        this.close();
        await this.onStaged();
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errorEl.setText(msg);
      new Notice(msg, 8000);
    } finally {
      button.disabled = false;
    }
  }

  onClose(): void { this.contentEl.empty(); }
}
