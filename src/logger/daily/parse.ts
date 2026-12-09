import type { Database } from 'sql.js';
import { entryLines, findEntriesMarker, dailyFormSections, requireEhForm } from '../../forms/form-document.ts';
import { splitDelimitedFields } from '../../forms/fields.ts';
import { parseSessionRowFields, SESSION_ROW_FORMAT } from '../../forms/session-row.ts';
import { checkRow, RowDiagnostics, rowError, type RowLocation } from '../../forms/row-diagnostics.ts';
import { normalizeInputTime, inputTimeMinutes } from '../../domain/time.ts';
import { requireIsoDate } from '../database-utils.ts';
import { inspectMeals, type NutritionThresholds } from '../meals.ts';
import { splitAdminFields } from '../admin/named-fields.ts';
import { parseValuationRateEntries } from '../valuation-rates.ts';
import type { ParsedDailyNote, ParsedInterval, ParsedSession, ParsedTransaction, ParsedExerciseSet, ParsedExercise, ParsedMilestone } from './parsed.ts';

const FEEDBACK_PATTERN = /(?:\r?\n)?<!-- EH LOGGER FEEDBACK START -->.*?<!-- EH LOGGER FEEDBACK END -->(?:\r?\n)?/gs;
export const METRIC_FIELDS = [
  'mood', 'energy', 'stress', 'weight_kg', 'sleep_hours',
  'calories', 'protein_g', 'studied', 'worked', 'exercised',
] as const;
function splitFields(line: string, expected?: number): string[] {
  return splitDelimitedFields(line, expected);
}

export function dailyFormBlock(sourceText: string, expectedDate: string) {
  const text = sourceText.replace(FEEDBACK_PATTERN, block => block.replace(/[^\r\n]/g, ' '));
  const form = requireEhForm(
    text,
    'daily',
    'The note does not contain an EH Daily Form heading.',
    'The note does not contain a #### END marker.',
  );
  const { body } = form;
  const declared = /^date:\s*(.*?)\s*$/im.exec(body)?.[1]?.trim() ?? '';
  requireIsoDate(declared, 'EH Daily Form date');
  if (declared !== expectedDate) {
    throw new Error(`EH Daily Form declares ${declared}, but this import targets ${expectedDate}.`);
  }
  return form;
}

export function dailyFormBody(sourceText: string, expectedDate: string): string {
  return dailyFormBlock(sourceText, expectedDate).body;
}

export function entries(section: string | undefined): string[] {
  return section ? entryLines(section) : [];
}

class ExpressionParser {
  private index = 0;
  private text: string;

  constructor(text: string) {
    this.text = text;
  }

  parse(): number {
    const value = this.expression();
    this.space();
    if (this.index !== this.text.length || !Number.isFinite(value)) throw new Error('invalid expression');
    return value;
  }

  private expression(): number {
    let value = this.term();
    while (true) {
      this.space();
      const operator = this.text[this.index];
      if (operator !== '+' && operator !== '-') return value;
      this.index += 1;
      const right = this.term();
      value = operator === '+' ? value + right : value - right;
    }
  }

  private term(): number {
    let value = this.factor();
    while (true) {
      this.space();
      const operator = this.text[this.index];
      if (operator !== '*' && operator !== '/') return value;
      this.index += 1;
      const right = this.factor();
      if (operator === '/' && right === 0) throw new Error('division by zero');
      value = operator === '*' ? value * right : value / right;
    }
  }

  private factor(): number {
    this.space();
    const sign = this.text[this.index] === '-' || this.text[this.index] === '+'
      ? this.text[this.index++]
      : '+';
    this.space();
    let value: number;
    if (this.text[this.index] === '(') {
      this.index += 1;
      value = this.expression();
      this.space();
      if (this.text[this.index] !== ')') throw new Error('missing closing parenthesis');
      this.index += 1;
    } else {
      const match = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(this.text.slice(this.index));
      if (!match) throw new Error('number expected');
      this.index += match[0].length;
      value = Number(match[0]);
    }
    return sign === '-' ? -value : value;
  }

  private space(): void {
    while (/\s/.test(this.text[this.index] ?? '')) this.index += 1;
  }
}

export function optionalNumber(raw: string | null | undefined, label: string, errors: string[]): number | null {
  const text = raw?.trim() ?? '';
  if (!text) return null;
  try {
    return new ExpressionParser(text).parse();
  } catch {
    errors.push(`${label} must be numeric or a simple arithmetic expression.`);
    return null;
  }
}

function optionalFlag(raw: string | null | undefined, label: string, errors: string[]): 0 | 1 | null {
  const text = raw?.trim() ?? '';
  if (!text) return null;
  if (text === '0') return 0;
  if (text === '1') return 1;
  errors.push(`${label} must be blank, 0, or 1.`);
  return null;
}

export function parseSessionInterval(raw: string): ParsedInterval | null {
  const match = /^\s*(\d{1,2}:?\d{2})\s*-\s*(\d{1,2}:?\d{2})\s*$/.exec(raw);
  if (!match) return null;
  const start = normalizeInputTime(match[1]), end = normalizeInputTime(match[2]);
  const startTotal = inputTimeMinutes(match[1]), endTotal = inputTimeMinutes(match[2]);
  if (start == null || end == null || startTotal == null || endTotal == null) return null;
  if (endTotal <= startTotal) return null;
  return {
    start,
    end,
    durationMinutes: endTotal - startTotal,
  };
}

function parseNoteJson(value: string): unknown {
  try { return JSON.parse(value) as unknown; }
  catch { throw new Error('Exercise note metadata must be valid JSON.'); }
}

function noteJson(value: string | (string | null)[]): string {
  return JSON.stringify(value).replace(/[|;]/g, (delimiter) => delimiter === '|' ? '\\u007c' : '\\u003b');
}

/** Encode free text in one field without exposing delimiters or newlines to the Daily Form grammar. */
export function serializeExerciseNotes(notes: string | null, setNotes: readonly (string | null)[]): {
  notesCell: string;
  setNotesCell: string;
} {
  const values = setNotes.map((value) => value === '' ? null : value);
  return {
    notesCell: notes ? 'note-json: ' + noteJson(notes) : '',
    setNotesCell: values.some((value) => value !== null) ? 'set-notes: ' + noteJson(values) : '',
  };
}

export function parseExerciseSets(rawSets: string, setNotes?: readonly (string | null)[]): ParsedExerciseSet[] {
  const text = rawSets.trim().replace(/^\[/, '').replace(/\]$/, '');
  const tokens = text.split(',').map((token) => token.trim()).filter(Boolean);
  const result: ParsedExerciseSet[] = [];
  let endurance: ParsedExerciseSet | null = null;
  const empty = (): ParsedExerciseSet => ({
    weight: null, reps: null, distance: null, duration_minutes: null,
    pain_level: null, duration_seconds: null,
  });
  const flush = (): void => {
    if (endurance) result.push(endurance);
    endurance = null;
  };
  for (const token of tokens) {
    const enduranceMatch = /^(\d+(?:\.\d+)?)(min|km)$/i.exec(token);
    if (enduranceMatch) {
      endurance ??= empty();
      const field = enduranceMatch[2].toLowerCase() === 'min' ? 'duration_minutes' : 'distance';
      if (endurance[field] != null) throw new Error(`Exercise set '${token}' duplicates an endurance ${field}.`);
      endurance[field] = Number(enduranceMatch[1]);
      if (endurance.duration_minutes != null && endurance.distance != null) flush();
      continue;
    }
    flush();
    // An @ duration belongs to this resistance set, never the next endurance set.
    const resistance = /^(BW|\+?\d+(?:\.\d+)?)x(\d+)(?:\s*@\s*(\d+(?:\.\d+)?)(min|s))?$/i.exec(token);
    if (!resistance) {
      throw new Error(`Unsupported exercise set '${token}'. Use 80x6, BWx8@45s, 30min, or 5km.`);
    }
    const set = empty();
    set.weight = resistance[1].toUpperCase() === 'BW' ? null : Number(resistance[1]);
    set.reps = Number(resistance[2]);
    if (resistance[3]) {
      set.duration_minutes = Number(resistance[3]) / (resistance[4].toLowerCase() === 's' ? 60 : 1);
    }
    result.push(set);
  }
  flush();
  if (setNotes === undefined) return result;
  if (setNotes.length !== result.length) {
    throw new Error('Set notes must provide one JSON string or null per parsed set.');
  }
  return result.map((set, index) => ({ ...set, notes: setNotes[index] }));
}

function metricMap(section: string | undefined, errors: string[], locations?: Map<string, RowLocation>): Record<string, string | number | null> {
  const raw: Record<string, string> = {};
  for (const line of (section ?? '').split(/\r?\n/)) {
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    raw[line.slice(0, separator).trim().toLowerCase()] = line.slice(separator + 1).trim();
  }
  const metrics: Record<string, string | number | null> = { ...raw };
  for (const field of ['mood', 'energy', 'stress', 'weight_kg', 'sleep_hours', 'calories', 'protein_g']) {
    checkRow(errors, locations?.get(field), () => { metrics[field] = optionalNumber(raw[field], field, errors); });
  }
  // Older forms may contain dieted/fasted. Accept explicitly logged legacy
  // values for historical imports, but do not include them in current metrics.
  for (const field of ['fasted', 'dieted', 'studied', 'worked', 'exercised']) {
    checkRow(errors, locations?.get(field), () => { metrics[field] = optionalFlag(raw[field], field, errors); });
  }
  return metrics;
}

export function parseExerciseRow(line: string, allowPartial = false): Pick<ParsedExercise, 'exercise' | 'setsRaw' | 'notes' | 'ownerOrdinal' | 'setNotes'> {
  const parts = splitFields(line, 3);
  const [exercise = '', setsRaw = '', notesCell = '', ...options] = parts;
  if ((!allowPartial && parts.length < 3) || options.length > 2) {
    throw new Error('Expected exercise | [sets] | notes, optionally followed by session: #N and set-notes: [JSON].');
  }
  let ownerOrdinal: number | null = null;
  let setNotes: (string | null)[] | undefined;
  for (const option of options) {
    if (allowPartial && !option) continue;
    const owner = /^session\s*:\s*#([1-9]\d*)$/i.exec(option);
    const set = /^set-notes\s*:\s*(.*)$/i.exec(option);
    if (owner && ownerOrdinal === null && Number.isSafeInteger(Number(owner[1]))) {
      ownerOrdinal = Number(owner[1]);
    } else if (set && setNotes === undefined) {
      const value = parseNoteJson(set[1]);
      if (!Array.isArray(value) || !value.every((note: unknown): note is string | null => note === null || typeof note === 'string')) {
        throw new Error('Set notes must be a JSON array of strings and nulls.');
      }
      setNotes = value;
    } else {
      throw new Error('Invalid exercise options; use session: #N and set-notes: [JSON] at most once each.');
    }
  }
  const note = /^note-json\s*:\s*(.*)$/i.exec(notesCell);
  const notes = note ? parseNoteJson(note[1]) : notesCell;
  if (typeof notes !== 'string') throw new Error('Exercise note metadata must be a JSON string.');
  return { exercise, setsRaw, notes, ownerOrdinal, setNotes };
}

export function exerciseRowEditorValues(line: string, allowPartial = false): string[] {
  const item = parseExerciseRow(line, allowPartial);
  if (item.setNotes && item.setsRaw) parseExerciseSets(item.setsRaw, item.setNotes);
  const values = [item.exercise, item.setsRaw, item.notes, item.ownerOrdinal?.toString() ?? ''];
  if (item.setNotes) values.push(JSON.stringify(item.setNotes));
  return values;
}

export function parseDaily(db: Database, sourceText: string, noteDate: string, thresholds: NutritionThresholds, errors: string[], review = false, collect = false): ParsedDailyNote {
  const form = dailyFormBlock(sourceText, noteDate);
  const formBody = form.body;
  const formSections = dailyFormSections(formBody, review || collect ? errors : undefined);
  const sections = new Map([...formSections].map(([name, section]) => [name, section.content.trim()]));
  const diagnostics = collect ? new RowDiagnostics(formBody, sourceText.slice(0, form.bodyStart).split('\n').length) : undefined;
  const rowLocations = (name: string): RowLocation[] => diagnostics?.entries(formSections.get(name)) ?? [];
  const sessionLocations = rowLocations('sessions');
  const transactionLocations = rowLocations('transactions');
  const exerciseLocations = rowLocations('exercise details');
  const milestoneLocations = rowLocations('milestones');
  const adminLocations = rowLocations('admin events');
  const metricsSection = formSections.get('daily metrics');
  const metricLocations = new Map<string, RowLocation>();
  if (diagnostics && metricsSection) {
    const firstLine = diagnostics.line(metricsSection.name, metricsSection.contentStart).line;
    for (const [index, text] of metricsSection.content.split(/\r?\n/).entries()) {
      const field = /^\s*([^:]+):/.exec(text)?.[1]?.trim().toLowerCase();
      if (field) metricLocations.set(field, { line: firstLine + index, section: metricsSection.name, text });
    }
  }
  const metrics = metricMap(sections.get('daily metrics'), errors, metricLocations);
  const sessions: ParsedSession[] = entries(sections.get('sessions')).flatMap((line, index) => {
    const fields = parseSessionRowFields(line);
    const location = sessionLocations[index];
    if (!fields) errors.push(rowError(location, `Invalid session row '${line}'; expected ${SESSION_ROW_FORMAT}.`));
    if (!fields && (review || collect)) return [];
    const { interval = '', type = '', engagement = '', notes = '' } = fields ?? {};
    return [{
      ordinal: index + 1, interval, type, engagement, notes, location,
      parsedInterval: null, sessionType: null, resolvedEngagement: null, engagementType: '',
    }];
  });
  const transactions: ParsedTransaction[] = entries(sections.get('transactions')).flatMap((line, index) => {
    const parts = splitFields(line, 4);
    const location = transactionLocations[index];
    if (parts.length !== 4) errors.push(rowError(location, `Invalid transaction row '${line}'; expected amount | account | engagement | description.`));
    if ((review || collect) && parts.length !== 4) return [];
    const [amountRaw = '', account = '', engagement = '', description = ''] = parts;
    return [{
      ordinal: index + 1, location,
      amountRaw,
      amount: null,
      account,
      engagement,
      description,
      resolvedAccount: null,
      resolvedEngagement: null,
    }];
  });
  const valuationRates = parseValuationRateEntries(entries(sections.get('valuation rates')), errors, rowLocations('valuation rates'));
  const exercises: ParsedExercise[] = entries(sections.get('exercise details')).flatMap((line, index) => {
    const location = exerciseLocations[index];
    try {
      return [{ ordinal: index + 1, location, ...parseExerciseRow(line), sets: [], resolvedExercise: null }];
    } catch (error) {
      errors.push(rowError(location, error instanceof Error ? error.message : String(error)));
      return [];
    }
  });
  const milestones: ParsedMilestone[] = entries(sections.get('milestones')).flatMap((line, index) => {
    const location = milestoneLocations[index];
    const parts = splitFields(line, 5);
    if (parts.length !== 5) {
      errors.push(rowError(location, `Invalid milestone row '${line}'; expected engagement | milestone | metric | value | owner session interval.`));
      if (collect) return [];
    }
    return [{
      location,
      engagement: parts[0] ?? '', milestone: parts[1] ?? '', metric: parts[2] ?? '',
      value: parts[3] ?? '', sessionInterval: parts[4] ?? '',
      resolvedEngagement: null, sessionIndex: null,
    }];
  });
  const stoicismLines = sections.get('stoicism') ?? '';
  const score = /^score:[ \t]*(.*?)\s*$/im.exec(stoicismLines)?.[1]?.trim() || null;
  const notes = /^notes:[ \t]*(.*?)\s*$/im.exec(stoicismLines)?.[1]?.trim() || null;
  const adminEvents = entries(sections.get('admin events')).flatMap((line, index) => {
    try {
      const parts = splitAdminFields(line);
      return [{ command: parts[0] ?? '', args: parts.slice(1), raw: line, location: adminLocations[index] }];
    } catch(error) {
      errors.push(rowError(adminLocations[index],error instanceof Error?error.message:String(error)));
      return [];
    }
  });
  if(sections.has('commitments')&&!findEntriesMarker(sections.get('commitments')!))errors.push('Commitments requires a standalone ENTRIES: marker.');
  return {
    metrics, metricLocations, sessions, transactions, exercises, milestones, valuationRates,
    stoicism: { score, notes }, adminEvents, confirmationLines:entries(sections.get('commitments')),confirmationLocations:rowLocations('commitments'),
    mealInspection: inspectMeals(db, formBody, thresholds, review ? sections : undefined),
  };
}

export function reviewDailyBody(sourceText: string, date: string): string | null {
  if ([...sourceText.matchAll(/^####[ \t]+EH[ \t]+Daily[ \t]+Form[ \t]*$/gmi)].length !== 1) return null;
  try {
    const body = dailyFormBody(sourceText, date);
    return /^####[ \t]+EH[ \t]+/mi.test(body) ? null : body;
  } catch {
    return null;
  }
}
