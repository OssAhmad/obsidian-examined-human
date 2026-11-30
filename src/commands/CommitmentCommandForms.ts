import { App, Modal, Notice, Setting } from 'obsidian';
import type { CommandCatalog } from '../read-models/command-catalog.ts';
import type { CommitmentDefinition } from '../commitments/definitions.ts';
import { parseCondition } from '../commitments/conditions.ts';
import { requireIsoDate } from '../domain/date.ts';
import { parseLifetime, parseSchedule, WEEKDAYS } from '../commitments/schedule.ts';
import { formatNamedCommand } from '../forms/command-fields.ts';
import type { CommandServices } from '../plugin-services.ts';
import { stageAdminCommands } from './command-staging.ts';

export type CommitmentOperation = 'create' | 'update' | 'discontinue' | 'supersede';
const OPTIONS = ['week_start', 'planned_start', 'planned_end', 'color', 'emoji', 'notes', 'streak_enabled'] as const;
const UPDATE_FIELDS = ['name', 'start_date', 'end_date', 'scope', 'schedule', 'condition', ...OPTIONS] as const;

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
  parseSchedule(schedule);
  parseCondition(condition);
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

function scheduleText(definition: CommitmentDefinition): string {
  const schedule = definition.schedule;
  return schedule.kind === 'weekdays' ? 'every ' + schedule.days.map(day => WEEKDAYS[day]).join(', ')
    : schedule.kind === 'anniversary' ? 'yearly on ' + schedule.monthDay : schedule.kind;
}

function scopeText(definition: CommitmentDefinition, catalog: CommandCatalog): string {
  return '[' + definition.scopes.map(scope => {
    const name = JSON.stringify(catalog.engagements.find(item => item.id === scope.id)?.name ?? String(scope.id));
    return scope.recursive ? 'recursive(' + name + ')' : name;
  }).join(', ') + ']';
}

export function renderCommitmentCommands(container: HTMLElement, plugin: CommandServices, catalog: CommandCatalog, onStaged: () => Promise<void>): void {
  if (!catalog.commitmentDefinitions) {
    container.createEl('p', { text: 'Update to schema v1 in Settings to enable commitment commands.' });
    return;
  }
  const panel = container.createDiv({ cls: 'examined-human-command-main' });
  panel.createEl('p', { text: 'Create, edit, discontinue or supersede canonical commitments by staging Admin Events in an unimported Daily Form. Existing outcomes are unchanged until a valid import.' });
  panel.createEl('button', { cls: 'mod-cta', text: 'Create commitment' }).addEventListener('click', () => new CommitmentCommandModal(plugin.app, plugin, catalog, 'create', onStaged).open());
  const search = panel.createEl('input', { type: 'search', attr: { placeholder: 'Search commitments…', 'aria-label': 'Search commitments' } });
  const list = panel.createDiv({ cls: 'examined-human-command-main' });
  const render = () => {
    list.empty();
    for (const definition of catalog.commitmentDefinitions ?? []) {
      const scope = scopeText(definition, catalog);
      if (!(definition.name + ' ' + scope).toLowerCase().includes(search.value.toLowerCase())) continue;
      const card = list.createEl('details', { cls: 'examined-human-daily-panel' });
      card.createEl('summary', { text: definition.name + ' · #' + definition.id + (definition.discontinued ? ' · Discontinued' : '') });
      card.createEl('p', { text: definition.start + '..' + (definition.end ?? '') + ' · ' + scheduleText(definition) + ' · ' + scope });
      card.createEl('p', { text: 'Rule: ' + JSON.stringify(definition.condition) });
      for (const [operation, label] of [['update', 'Stage update'], ['discontinue', 'Stage discontinuation'], ['supersede', 'Stage succession']] as const) {
        if (definition.discontinued && operation !== 'update') continue;
        card.createEl('button', { text: label }).addEventListener('click', () => new CommitmentCommandModal(plugin.app, plugin, catalog, operation, onStaged, definition).open());
      }
    }
  };
  search.addEventListener('input', render);
  render();
}

class CommitmentCommandModal extends Modal {
  private values: Record<string, string> = {};
  constructor(app: App, private plugin: CommandServices, private catalog: CommandCatalog, private operation: CommitmentOperation, private onStaged: () => Promise<void>, private definition?: CommitmentDefinition) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('examined-human-command-modal');
    this.contentEl.createEl('h2', { text: this.operation + ' commitment' });
    if (this.definition) this.contentEl.createEl('p', { text: this.definition.name + ' · #' + this.definition.id });
    if (this.operation === 'update') {
      this.contentEl.createEl('p', { text: 'Enter only fields to change. Enter null to clear an optional field. Active semantic rules cannot change: use succession instead. Import validation is authoritative.' });
      const def = this.definition!;
      const current: Record<string, string | null> = {
        name: def.name, start_date: def.start, end_date: def.end, scope: scopeText(def, this.catalog),
        schedule: scheduleText(def), condition: JSON.stringify(def.condition), week_start: WEEKDAYS[def.weekStart],
        planned_start: def.plannedStart, planned_end: def.plannedEnd, color: def.color, emoji: def.emoji, notes: def.notes,
        streak_enabled: def.streakEnabled === null ? 'auto' : String(def.streakEnabled),
      };
      for (const key of UPDATE_FIELDS) this.field(key, key, current[key] ?? '(unset)');
    } else if (this.operation === 'discontinue') {
      this.field('date', 'Discontinuation date', 'YYYY-MM-DD; blank uses the target Daily Form date');
    } else {
      if (this.operation === 'supersede') {
        this.field('predecessors', 'Additional predecessor IDs', '#12, #34 (optional)');
        new Setting(this.contentEl).setName('Inherit streak').addToggle(toggle => toggle.onChange(value => { this.values.inherit = String(value); }));
      }
      this.field('name', 'Name', 'New commitment name');
      this.field('lifetime', 'Lifetime', 'YYYY-MM-DD..YYYY-MM-DD or YYYY-MM-DD..');
      this.field('scope', 'Engagement scope', 'One name, [A, B], or recursive(A)');
      const available = this.contentEl.createEl('details');
      available.createEl('summary', { text: 'Available engagements' });
      for (const item of this.catalog.engagements) available.createDiv({ text: item.name });
      this.field('schedule', 'Schedule', 'daily, weekly, once, every Mon, yearly on MM-DD…');
      this.field('condition', 'Condition', 'manual or sessions.duration >= 20m');
      const optional = this.contentEl.createEl('details');
      optional.createEl('summary', { text: 'Optional attributes' });
      for (const key of OPTIONS) this.field(key, key, key === 'streak_enabled' ? 'true, false or auto' : '', optional);
    }
    const actions = this.contentEl.createDiv({ cls: 'modal-button-container' });
    actions.createEl('button', { text: 'Cancel' }).addEventListener('click', () => this.close());
    const stage = actions.createEl('button', { cls: 'mod-cta', text: 'Review and stage command' });
    stage.addEventListener('click', () => { void this.stage(stage); });
  }

  private field(key: string, title: string, placeholder: string, parent = this.contentEl): void {
    new Setting(parent).setName(title).addText(input => input.setPlaceholder(placeholder).onChange(value => { this.values[key] = value; }));
  }

  private async stage(button: HTMLButtonElement): Promise<void> {
    button.disabled = true;
    try {
      const command = buildCommitmentCommand(this.operation, this.values, this.definition?.id);
      if (await stageAdminCommands({ plugin: this.plugin, commands: [command] })) { this.close(); await this.onStaged(); }
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 10_000);
    } finally { button.disabled = false; }
  }

  onClose(): void { this.contentEl.empty(); }
}
