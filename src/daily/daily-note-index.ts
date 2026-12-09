import type { App } from 'obsidian';
import type { DailyNoteIndexQueryResult, DailyNoteSourceRecord } from '../read-models/daily.ts';
import type { DiscoveredEhForm } from '../forms/form-discovery.ts';

export type DailyNoteStatus = 'needs-import' | 'current-future' | 'imported';
export type NoteTemporalState = 'overdue' | 'current' | 'future' | 'imported';

export interface DailyNoteListItem {
  date: string;
  fileName: string;
  filePath: string;
  status: DailyNoteStatus;
  temporalState: NoteTemporalState;
  importedAt: string | null;
  sourceState: DailyNoteSourceRecord | null;
}

export async function buildDailyNoteList(
  _app: App,
  index: DailyNoteIndexQueryResult,
  todayDate: string,
  discoveredForms: Array<Omit<DiscoveredEhForm, 'formText'>> = [],
  includeOlderPending = false,
): Promise<DailyNoteListItem[]> {
  const importedByDate = new Map(index.importedNotes.map((note) => [note.date, note]));
  const sourceByDate = new Map(index.noteSources.map((source) => [source.date, source]));
  const earliestImported = index.importedNotes.length > 0
    ? index.importedNotes[index.importedNotes.length - 1].date
    : null;
  const unimportedCandidates = discoveredForms
    .filter((form): form is Omit<DiscoveredEhForm, 'formText'> & { date: string } => (
      form.kind === 'daily'
      && form.date != null
      && !importedByDate.has(form.date)
      && (includeOlderPending || earliestImported == null || form.date >= earliestImported)
    ));
  const unimported = unimportedCandidates.map((form) => ({
    date: form.date,
    fileName: form.fileName,
    filePath: form.filePath,
    status: form.date < todayDate ? 'needs-import' as const : 'current-future' as const,
    temporalState: form.date < todayDate ? 'overdue' as const : form.date === todayDate ? 'current' as const : 'future' as const,
    importedAt: null,
    sourceState: sourceByDate.get(form.date) ?? null,
  }));
  const byDate = new Map<string, DailyNoteListItem>();
  for (const item of unimported) {
    const existing = byDate.get(item.date);
    if (existing) throw new Error(`Two EH Daily Forms declare ${item.date}: ${existing.filePath} and ${item.filePath}.`);
    byDate.set(item.date, item);
  }
  const imported = index.importedNotes.slice(0, 50).map((note) => {
    const candidates = discoveredForms.filter((form) => form.kind === 'daily' && form.date === note.date);
    if (candidates.length > 1) throw new Error(`Two EH Daily Forms declare ${note.date}: ${candidates.map((form) => form.filePath).join(' and ')}.`);
    const source = candidates[0] ?? note;
    return {
      date: note.date,
      fileName: source.fileName,
      filePath: source.filePath,
      status: 'imported' as const,
      temporalState: 'imported' as const,
      importedAt: note.importedAt,
      sourceState: sourceByDate.get(note.date) ?? null,
    };
  });
  const saved: DailyNoteListItem[]=(index.savedDates??[]).filter(date=>!importedByDate.has(date)&&!byDate.has(date)).map(date=>({
    date,fileName:'',filePath:'',status:'imported',temporalState:'imported',importedAt:null,sourceState:null,
  }));
  return [...byDate.values(), ...imported, ...saved].sort((left, right) => right.date.localeCompare(left.date)).slice(0,50);
}
