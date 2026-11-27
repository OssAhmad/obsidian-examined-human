import { findEntriesMarker, type FormSection } from './form-document.ts';

export interface RowLocation {
  line: number;
  section: string;
  text: string;
}

export class RowDiagnostics {
  private readonly sourceLines: string[];
  private readonly body: string;
  private readonly firstLine: number;

  constructor(body: string, firstLine: number) {
    this.body = body;
    this.firstLine = firstLine;
    this.sourceLines = body.split(/\r?\n/);
  }

  line(section: string, offset: number): RowLocation {
    const index = this.body.slice(0, offset).split('\n').length - 1;
    return { line: this.firstLine + index, section, text: this.sourceLines[index] ?? '' };
  }

  entries(section: FormSection | undefined): RowLocation[] {
    if (!section) return [];
    const marker = findEntriesMarker(section.content);
    if (!marker) return [];
    const start = this.line(section.name, section.contentStart + marker.end).line;
    return section.content.slice(marker.end).split(/\r?\n/).flatMap((text, index) => (
      text.trim() ? [{ line: start + index, section: section.name, text }] : []
    ));
  }
}

export function rowError(location: RowLocation | undefined, message: string): string {
  return location ? `Line ${location.line} [${location.section}] ${message}\n  ${location.text}` : message;
}

/** Attach an exact source location to errors from existing row validators. */
export function checkRow(errors: string[], location: RowLocation | undefined, check: () => void): void {
  const start = errors.length;
  try {
    check();
  } catch (error) {
    if (!location) throw error;
    errors.push(error instanceof Error ? error.message : String(error));
  } finally {
    if (location) {
      for (let index = start; index < errors.length; index++) errors[index] = rowError(location, errors[index]);
    }
  }
}

export function orderRowErrors(errors: string[]): string[] {
  const line = (message: string): number => Number(/^Line (\d+) /.exec(message)?.[1] ?? 0);
  return errors.sort((left, right) => line(left) - line(right));
}

export function invalidRowsFromErrors(errors: string[]): Array<RowLocation & { errors: string[] }> {
  const rows = new Map<number, RowLocation & { errors: string[] }>();
  for (const error of errors) {
    const match = /^Line (\d+) \[([^\]]+)\] ([\s\S]*)\n {2}([^\n]*)$/.exec(error);
    if (!match) continue;
    const [, number, section, message, text] = match;
    const line = Number(number);
    const row = rows.get(line) ?? { line, section, text, errors: [] };
    row.errors.push(message);
    rows.set(line, row);
  }
  return [...rows.values()].sort((left, right) => left.line - right.line);
}
