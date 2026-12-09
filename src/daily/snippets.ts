import { splitQuotedFields } from '../forms/command-fields.ts';
import { splitDelimitedFields } from '../forms/fields.ts';
import { DAILY_EDIT_SECTIONS, type DailyEditSection } from '../logger/daily-row-edit.ts';

export interface DailySnippet {
  name: string;
  section: DailyEditSection;
  template: string;
}

export const SNIPPET_FORMATS: Record<DailyEditSection, string> = {
  Sessions: 'start-end | type | engagement | notes',
  Transactions: 'signed amount | account | engagement | description',
  Breakfast: 'food | amount (g)',
  Lunch: 'food | amount (g)',
  Dinner: 'food | amount (g)',
  Snacks: 'food | amount (g)',
  'Exercise Details': 'exercise | sets | notes | session: #N',
  Medication: 'actual time | medication | recorded amount | notes',
  Symptoms: 'actual time | symptom | notes',
  Commitments: 'commitment | confirmation time',
};

const fieldCount: Record<Exclude<DailyEditSection, 'Sessions'>, number> = {
  Transactions: 4, Breakfast: 2, Lunch: 2, Dinner: 2, Snacks: 2,
  'Exercise Details': 4, Medication: 4, Symptoms: 3, Commitments: 2,
};

export function snippetPrefill(section: DailyEditSection, template: string): string[] {
  if (/[\r\n]/.test(template)) throw new Error('Enter one Markdown row, not multiple lines.');
  const fields = section === 'Commitments'
    ? splitQuotedFields(template, '|').map(value => value.trim())
    : splitDelimitedFields(template);
  if (section === 'Sessions') {
    if (fields.length > 4) throw new Error('Use ' + SNIPPET_FORMATS.Sessions + '.');
    const [interval = '', ...rest] = fields;
    const time = interval.split(/\s*-\s*/);
    if (time.length > 2) throw new Error('Use one start-end interval.');
    // A three-column session is typeless in EH Markdown. Use a fourth column
    // (even blank) to distinguish a typed template.
    const [type, engagement, notes] = fields.length === 4
      ? rest : ['', rest[0] ?? '', rest[1] ?? ''];
    return [time[0] ?? '', time[1] ?? '', type, engagement, notes];
  }
  const count = fieldCount[section];
  if (fields.length > count) throw new Error('Use ' + SNIPPET_FORMATS[section] + '.');
  while (fields.length < count) fields.push('');
  if (section === 'Exercise Details' && fields[3]) {
    const owner = /^session\s*:\s*#([1-9]\d*)$/i.exec(fields[3]);
    if (!owner) throw new Error('Use session: #N for a workout row, or leave it blank.');
    fields[3] = owner[1];
  }
  return fields;
}

export const snippetKey = (name: string): string => name.trim().toLowerCase();

export function validateSnippet(snippet: DailySnippet, existing: readonly DailySnippet[] = []): DailySnippet {
  const name = snippet.name.trim();
  if (!name || /[\r\n]/.test(name)) throw new Error('Enter a snippet name on one line.');
  if (existing.some(other => snippetKey(other.name) === snippetKey(name))) throw new Error('That snippet name is already in use.');
  snippetPrefill(snippet.section, snippet.template);
  return { ...snippet, name };
}

export function readDailySnippets(value: unknown): DailySnippet[] {
  const snippets: DailySnippet[] = [];
  if (!Array.isArray(value)) return snippets;
  for (const candidate of value as unknown[]) {
    if (!candidate || typeof candidate !== 'object') continue;
    const { name, section, template } = candidate as Record<string, unknown>;
    if (typeof name !== 'string' || typeof template !== 'string') continue;
    const knownSection = DAILY_EDIT_SECTIONS.find(item => item === section);
    if (!knownSection) continue;
    try { snippets.push(validateSnippet({ name, section: knownSection, template }, snippets)); } catch { /* Skip invalid saved entries. */ }
  }
  return snippets;
}
