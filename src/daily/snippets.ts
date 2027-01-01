import { splitQuotedFields } from '../forms/command-fields.ts';
import { splitDelimitedFields } from '../forms/fields.ts';
import { exerciseRowEditorValues } from '../logger/daily/parse.ts';
import { DAILY_EDIT_SECTIONS, type DailyEditSection } from '../logger/daily-row-edit.ts';

export interface DailySnippetEntry {
  section: DailyEditSection;
  template: string;
}

export interface DailySnippet {
  name: string;
  section: DailyEditSection;
  template: string;
  entries?: DailySnippetEntry[];
}

export const SNIPPET_FORMATS: Record<DailyEditSection, string> = {
  Sessions: 'start-end | type | engagement | notes',
  Transactions: 'signed amount | account | engagement | description',
  Breakfast: 'food | amount (g)',
  Lunch: 'food | amount (g)',
  Dinner: 'food | amount (g)',
  Snacks: 'food | amount (g)',
  'Exercise Details': 'exercise | sets | notes | session: #N | set-notes: [optional JSON]',
  Milestones: 'engagement | milestone | metric | value | owner session interval',
  Medication: 'actual time | medication | recorded amount | notes',
  Symptoms: 'actual time | symptom | notes',
  Commitments: 'commitment | confirmation time',
};

const fieldCount: Record<Exclude<DailyEditSection, 'Sessions'>, number> = {
  Transactions: 4, Breakfast: 2, Lunch: 2, Dinner: 2, Snacks: 2,
  'Exercise Details': 4, Milestones: 5, Medication: 4, Symptoms: 3, Commitments: 2,
};

export function snippetPrefill(section: DailyEditSection, template: string): string[] {
  if (/[\r\n]/.test(template)) throw new Error('Enter one Markdown row, not multiple lines.');
  if (section === 'Exercise Details') return exerciseRowEditorValues(template, true);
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

  return fields;
}

export const snippetKey = (name: string): string => name.trim().toLowerCase();

const searchableSnippetName = (name:string):string =>
  snippetKey(name).normalize('NFD').replace(/\p{M}+/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();

function scoreSnippet(name:string,query:string):number {
  if(name===query)return 0;
  if(name.startsWith(query))return 1;
  if(name.includes(query))return 2;
  const compact=query.replace(/ /g,'');
  if(name.split(' ').map(word=>word[0]??'').join('').startsWith(compact))return 3;
  let index=0,first=-1,last=-1;
  for(let i=0;i<name.length&&index<compact.length;i++){
    if(name[i]!==compact[index])continue;
    if(first<0)first=i;
    last=i;
    index++;
  }
  return index===compact.length?4+((last-first+1-compact.length)+first/Math.max(1,name.length))/Math.max(1,name.length):Infinity;
}

export function searchDailySnippets(snippets:readonly DailySnippet[],query:string):DailySnippet[] {
  const clean=searchableSnippetName(query);
  if(!clean)return [...snippets];
  return snippets.map(snippet=>({snippet,score:scoreSnippet(searchableSnippetName(snippet.name),clean)}))
    .filter(result=>Number.isFinite(result.score))
    .sort((left,right)=>left.score-right.score)
    .map(result=>result.snippet);
}

export function snippetEntries(snippet: Pick<DailySnippet, 'section' | 'template' | 'entries'>): DailySnippetEntry[] {
  return snippet.entries?.length ? snippet.entries : [{ section: snippet.section, template: snippet.template }];
}

export function snippetTemplateLines(template: string): string[] {
  const lines = template.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return lines.length ? lines : [''];
}

export function isMultiEntrySnippet(snippet: Pick<DailySnippet, 'section' | 'template' | 'entries'>): boolean {
  const entries = snippetEntries(snippet);
  if (entries.length > 1) return true;
  return entries[0].template.split(/\r?\n/).map(line => line.trim()).filter(Boolean).length > 1;
}

export function validateSnippet(snippet: DailySnippet, existing: readonly DailySnippet[] = []): DailySnippet {
  const name = snippet.name.trim();
  if (!name || /[\r\n]/.test(name)) throw new Error('Enter a snippet name on one line.');
  if (existing.some(other => snippetKey(other.name) === snippetKey(name))) throw new Error('That snippet name is already in use.');
  const rawEntries = snippetEntries(snippet);
  const cleanedEntries: DailySnippetEntry[] = [];
  for (const [index, entry] of rawEntries.entries()) {
    const normalizedTemplate = entry.template.replace(/\r\n/g, '\n');
    const lines = normalizedTemplate.split('\n').map(line => line.trim()).filter(Boolean);
    if (!lines.length) {
      if (rawEntries.length > 1 || index > 0) throw new Error('Enter at least one row for each entry type.');
      snippetPrefill(entry.section, normalizedTemplate);
      cleanedEntries.push({ section: entry.section, template: normalizedTemplate });
      continue;
    }
    for (const line of lines) snippetPrefill(entry.section, line);
    cleanedEntries.push({ section: entry.section, template: lines.join('\n') });
  }
  const first = cleanedEntries[0];
  if (cleanedEntries.length === 1) return { name, section: first.section, template: first.template };
  return { name, section: first.section, template: first.template, entries: cleanedEntries };
}

export function readDailySnippets(value: unknown): DailySnippet[] {
  const snippets: DailySnippet[] = [];
  if (!Array.isArray(value)) return snippets;
  for (const candidate of value as unknown[]) {
    if (!candidate || typeof candidate !== 'object') continue;
    const { name, section, template, entries } = candidate as Record<string, unknown>;
    if (typeof name !== 'string') continue;
    const parsedEntries: DailySnippetEntry[] = [];
    if (Array.isArray(entries)) {
      let validList = true;
      for (const item of entries) {
        if (!item || typeof item !== 'object') { validList = false; break; }
        const rec = item as Record<string, unknown>;
        const known = DAILY_EDIT_SECTIONS.find(s => s === rec.section);
        if (!known || typeof rec.template !== 'string') { validList = false; break; }
        parsedEntries.push({ section: known, template: rec.template });
      }
      if (validList && parsedEntries.length) {
        try {
          snippets.push(validateSnippet({ name, section: parsedEntries[0].section, template: parsedEntries[0].template, entries: parsedEntries }, snippets));
        } catch { /* Skip invalid saved entries. */ }
        continue;
      }
    }
    if (typeof template !== 'string') continue;
    const knownSection = DAILY_EDIT_SECTIONS.find(item => item === section);
    if (!knownSection) continue;
    try { snippets.push(validateSnippet({ name, section: knownSection, template }, snippets)); } catch { /* Skip invalid saved entries. */ }
  }
  return snippets;
}
