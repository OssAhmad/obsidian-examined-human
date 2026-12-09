import type { TFile } from 'obsidian';
import { findAllEhForms, type EhFormKind } from './form-document.ts';
import { addIsoDays, isIsoDate } from '../domain/date.ts';

export type { EhFormKind } from './form-document.ts';

export interface DiscoveredEhForm {
  kind: EhFormKind;
  date: string | null;
  startDate: string | null;
  endDate: string | null;
  fileName: string;
  filePath: string;
  formText: string;
}

export type CachedEhForm = Omit<DiscoveredEhForm, 'fileName' | 'filePath' | 'formText'>;

export interface FormDiscoveryResult {
  forms: Array<Omit<DiscoveredEhForm, 'formText'>>;
}

function labeledDate(formText: string, label: string): string | null {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const value = new RegExp(`^${escaped}:\\s*(.*?)\\s*$`, 'im').exec(formText)?.[1]?.trim() ?? '';
  return isIsoDate(value) ? value : null;
}

function formDates(kind: EhFormKind, formText: string): Pick<CachedEhForm, 'date' | 'startDate' | 'endDate'> {
  if (kind === 'medical') return { date: labeledDate(formText, 'reported'), startDate: null, endDate: null };
  if (kind === 'daily') {
    const date = labeledDate(formText, 'date');
    if (!date) throw new Error('EH Daily Form requires a valid date: YYYY-MM-DD field.');
    return { date, startDate: null, endDate: null };
  }
  if (kind === 'weekly') {
    const startDate = labeledDate(formText, 'start date');
    const endDate = labeledDate(formText, 'end date');
    if (!startDate || !endDate) throw new Error('EH Weekly Form requires valid start date: and end date: YYYY-MM-DD fields.');
    if (startDate && endDate && addIsoDays(startDate, 6) !== endDate) {
      throw new Error(`Weekly Form declares ${startDate} through ${endDate}; end date must be start date + 6 days.`);
    }
    return { date: null, startDate, endDate };
  }
  const startDate = labeledDate(formText, 'period start');
  const endDate = labeledDate(formText, 'period end');
  if (!startDate || !endDate) throw new Error('EH Budget Form requires valid period start: and period end: YYYY-MM-DD fields.');
  return {
    date: null,
    startDate,
    endDate,
  };
}

/** Extract every complete EH form from a single Markdown file. */
export function formsInText(file: Pick<TFile, 'name' | 'path'>, sourceText: string, kinds?: readonly EhFormKind[]): DiscoveredEhForm[] {
  try {
    return findAllEhForms(sourceText,kinds).map((form) => ({
      kind: form.kind,
      ...formDates(form.kind, form.text),
      fileName: file.name,
      filePath: file.path,
      formText: form.text,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${file.path}: ${message}`);
  }
}
