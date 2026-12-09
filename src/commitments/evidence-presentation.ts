import type { Evidence } from './evaluation.ts';
import { CONDITION_FACT_META } from './conditions.ts';
import { formatMinutesAsClock } from '../events.ts';
import { formatDashboardDate } from '../dashboards/DashboardViewBase.ts';
import type { ServingEvidenceRow, SessionEvidenceRow } from './evidence-details.ts';

const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const quantity = (n: number) => numberFormat.format(n);

function measureText(field: string, value: number): string {
  const meta = CONDITION_FACT_META[field];
  return (meta?.label ?? field) + ': ' + quantity(value) + (meta?.unit ? ' ' + meta.unit : '');
}

type Slice = { date: string; start: number; end: number };
function observationMinutes(slices: Slice[]): number {
  let total = 0, date = '', end = 0;
  for (const slice of [...slices].sort((a,b) => a.date.localeCompare(b.date) || a.start - b.start)) {
    if (slice.date !== date) { date = slice.date; end = 0; }
    total += Math.max(0, slice.end - Math.max(end, slice.start));
    end = Math.max(end, slice.end);
  }
  return total;
}

function renderSessions(parent: HTMLElement, evidence: Evidence[]): boolean {
  const byId = new Map<string, { row: SessionEvidenceRow; slices: Slice[] }>();
  for (const item of evidence) for (const row of item.sessions ?? []) {
    const current = byId.get(row.id) ?? { row, slices: [] };
    const slice = { date: row.date, start: row.includedStart, end: row.includedEnd };
    if (!current.slices.some(s => s.start === slice.start && s.end === slice.end)) current.slices.push(slice);
    byId.set(row.id, current);
  }
  if (!byId.size) return false;
  const byEngagement = new Map<number, Array<{ row: SessionEvidenceRow; slices: Slice[] }>>();
  for (const entry of byId.values()) {
    const list = byEngagement.get(entry.row.engagementId) ?? [];
    list.push(entry);
    byEngagement.set(entry.row.engagementId, list);
  }
  const groupMinutes = [...byEngagement.values()].map(group => observationMinutes(group.flatMap(entry => entry.slices)));
  const allMinutes = observationMinutes([...byId.values()].flatMap(entry => entry.slices));
  const nonAdditive = groupMinutes.reduce((sum, minutes) => sum + minutes, 0) > allMinutes;
  const section = parent.createDiv({ cls: 'eh-evidence-category' });
  section.createEl('strong', { text: 'Sessions by engagement' });
  section.createDiv({ cls: 'eh-commitment-muted', text: nonAdditive
    ? 'Engagement times overlap. Do not add these times; the rule totals above already count overlap once.'
    : 'Times below count each eligible minute once. The result above remains separate for each rule.' });
  let index = 0;
  for (const [engagementId, group] of byEngagement) {
    const details = section.createEl('details');
    const name = group[0].row.engagementName ?? 'Engagement #' + engagementId;
    details.createEl('summary', { text: name + ' · ' + formatMinutesAsClock(groupMinutes[index++]) });
    details.addEventListener('toggle', () => {
      if (!details.open || details.children.length > 1) return;
      const list = details.createEl('ul');
      for (const entry of group.sort((a,b) => a.row.date.localeCompare(b.row.date) || a.row.start - b.row.start)) {
        const { row, slices } = entry;
        const range = (start: number, end: number) => formatMinutesAsClock(start) + '–' + formatMinutesAsClock(end);
        const included = slices.length !== 1 || slices[0].start !== row.start || slices[0].end !== row.end;
        const source = row.id.startsWith('pending:') ? ' · Draft' : '';
        list.createEl('li', { text: formatDashboardDate(row.date) + ' · ' + range(row.start, row.end)
          + (row.sessionType ? ' · ' + row.sessionType : '') + (included ? ' · Rule windows: ' + slices.map(s => range(s.start, s.end)).join(', ') : '') + source });
      }
    });
  }
  return true;
}

function renderNutrition(parent: HTMLElement, evidence: Evidence[]): boolean {
  const byId = new Map<string, { row: ServingEvidenceRow; amount: Map<string, number> }>();
  for (const item of evidence) {
    if (item.predicate.kind !== 'fact') continue;
    const field = item.predicate.field;
    for (const row of item.servings ?? []) {
      const current = byId.get(row.id) ?? { row, amount: new Map<string, number>() };
      current.amount.set(field, row.value);
      byId.set(row.id, current);
    }
  }
  if (!byId.size) return false;
  const foods = new Map<string, Array<{ row: ServingEvidenceRow; amount: Map<string, number> }>>();
  const servingTotals = new Map<string, number>();
  for (const entry of byId.values()) {
    const foodKey = entry.row.food.toLowerCase();
    const group = foods.get(foodKey) ?? [];
    group.push(entry);
    foods.set(foodKey, group);
    for (const [field, value] of entry.amount) servingTotals.set(field, (servingTotals.get(field) ?? 0) + value);
  }
  const section = parent.createDiv({ cls: 'eh-evidence-category' });
  section.createEl('strong', { text: 'Nutrition by food' });
  section.createDiv({ cls: 'eh-commitment-muted', text: 'Servings show the recorded date and meal; exact eating times are not recorded.' });
  if (evidence.some(item => item.predicate.kind === 'fact' && item.predicate.field.startsWith('nutrition.')
    && Math.abs(item.value - (servingTotals.get(item.predicate.field) ?? 0)) > 0.01)) {
    section.createDiv({ cls: 'eh-commitment-muted', text: 'Serving subtotals may differ from the recorded rule total because of daily rounding or incomplete serving records.' });
  }
  for (const group of foods.values()) {
    const totals = new Map<string, number>();
    for (const entry of group) for (const [field, value] of entry.amount) totals.set(field, (totals.get(field) ?? 0) + value);
    const details = section.createEl('details');
    details.createEl('summary', { text: group[0].row.food + ' · ' + [...totals].map(([field, value]) => measureText(field, value)).join(' · ') });
    details.addEventListener('toggle', () => {
      if (!details.open || details.children.length > 1) return;
      const list = details.createEl('ul');
      for (const { row, amount } of group) {
        list.createEl('li', { text: [formatDashboardDate(row.date), row.meal, row.grams == null ? null : quantity(row.grams) + ' g',
          ...[...amount].map(([field, value]) => measureText(field, value)), row.id.startsWith('draft:') ? 'Draft' : null].filter(Boolean).join(' · ') });
      }
    });
  }
  return true;
}

export function renderOccurrenceBreakdown(parent: HTMLElement, evidence: Evidence[], names = new Map<number, string>()): void {
  const hasSessions = renderSessions(parent, evidence);
  const hasNutrition = renderNutrition(parent, evidence);
  const historical = evidence.filter(item => Object.keys(item.contributions ?? {}).length && !item.sessions);
  if (historical.length) {
    const section = parent.createDiv({ cls: 'eh-evidence-category' });
    section.createEl('strong', { text: 'Recorded engagement contributions' });
    section.createDiv({ cls: 'eh-commitment-muted', text: 'These amounts are shown per rule. Do not combine subtotals across rules or overlapping time.' });
    for (const item of historical) {
      const predicate = item.predicate;
      const label = predicate.kind === 'money' ? predicate.direction + ' (' + predicate.currency + ')' : predicate.kind;
      const list = section.createEl('ul');
      for (const [id, value] of Object.entries(item.contributions ?? {})) {
        const amount = predicate.kind === 'duration' ? formatMinutesAsClock(value) : quantity(value);
        list.createEl('li', { text: label + ': ' + (names.get(Number(id)) ?? 'Engagement #' + id) + ' (' + amount + ')' });
      }
    }
  }
  if (!hasSessions && !hasNutrition && !historical.length) {
    parent.createDiv({ cls: 'eh-commitment-muted', text: 'No contributing session or serving details were recorded for this occurrence.' });
  }
}
