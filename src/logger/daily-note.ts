import { inspectDailyHealth, writeDailyHealth, type DailyHealth } from './daily-health.ts';
import type { Database, SqlValue } from 'sql.js';
import { inferDailyActivity, inferSleepHours, type DailySessionSignal } from '../daily-inference.ts';
import { normalizeValuationUnit } from '../domain/valuation.ts';
import { parseDatabaseTime, type CalendarEvent } from '../events.ts';
import { entryLines, findEntriesMarker, dailyFormSections, requireEhForm } from '../forms/form-document.ts';
import { splitDelimitedFields } from '../forms/fields.ts';
import { splitAdminFields } from './admin/named-fields.ts';
import type { AdminFieldChange } from './admin/named-fields.ts';
import { normalizeInputTime, inputTimeMinutes } from '../domain/time.ts';
import { evaluateClosingCommitments, parseConfirmations, writeConfirmations, type CommitmentEvaluation } from '../commitments/domain.ts';
import { parseSessionRowFields, SESSION_ROW_FORMAT } from '../forms/session-row.ts';
import { checkRow, orderRowErrors, RowDiagnostics, rowError, type RowLocation } from '../forms/row-diagnostics.ts';
import { applyAdminEvents, type AdminEvent } from './admin/command-handlers.ts';
import { deleteDailyRecords, previewDailyReplacement, type DailyReplacementPreview } from './daily-replacement.ts';
import { inspectMeals, type MealInspection, type NutritionThresholds } from './meals.ts';
import { mealComponentMatchesInspection, queryMealComponentState, writeMealInspection } from './meal-import.ts';
import {
  assertOptionalSessionTypeSchema,
  assertSchemaV1,
  assertValuationHistorySchema,
  lastInsertId,
  queryRows,
  requireIsoDate,
  resolveEntity,
  resolveTaxonomy,
  taxonomyCodes,
  type ResolvedEntity,
  type ResolvedTaxonomy,
  type AliasEntityTable,
} from './database-utils.ts';
import {
  parseValuationRateEntries,
  writeHistoricalValuationRates,
  type ParsedValuationRate,
} from './valuation-rates.ts';

export interface DailyNoteInput {
  noteDate: string;
  todayDate: string;
  fileName: string;
  filePath: string;
  sourceText: string;
  sourceChecksum: string;
  pluginVersion: string;
  nutritionThresholds: NutritionThresholds;
  valuationLabel?: string;
  valuationReferenceUnit?: string;
  sleepDayBoundaryHour?: number;
  firstDayOfWeek?: number;
  /** Explicitly authorize replacing all dated records when a receipt exists. */
  replaceExisting?: boolean;
}

export interface DashboardCompleteness {
  missing_daily_metrics: string[];
  session_count: number;
  transaction_count: number;
  exercise_count: number;
  meal_count: number;
  milestone_count: number;
  admin_event_count: number;
  valuation_rate_count: number;
}

export interface DashboardPreviewSession {
  ordinal: number;
  interval: string;
  start_time: string | null;
  end_time: string | null;
  duration_minutes: number | null;
  session_type: string;
  engagement: string;
  engagement_type: string;
  notes: string | null;
}

export interface DashboardPreviewTransaction {
  ordinal: number;
  amount: number | string;
  account: string;
  engagement: string;
  engagement_raw: string;
  engagement_id: number | null;
  description: string;
  currency: string;
  valuation_amount: number | null;
}

export interface DashboardPreviewExerciseSet {
  set_number?: number | null;
  weight?: number | null;
  reps?: number | null;
  distance?: number | null;
  duration_minutes?: number | null;
  notes?: string | null;
}

export interface DashboardPreviewExercise {
  ordinal: number;
  exercise: string;
  sets: DashboardPreviewExerciseSet[];
  notes: string | null;
}

export interface DailyInspection {
  date: string;
  filename: string;
  file_path: string;
  imported: boolean;
  replacement: DailyReplacementPreview | null;
  ready: boolean;
  errors: string[];
  warnings: string[];
  commitmentResults?: CommitmentEvaluation[];
  adminFieldChanges?: AdminFieldChange[];
  completeness: DashboardCompleteness;
  preview: {
    health?: DailyHealth;
    daily_metrics: Record<string, string | number | null>;
    meals: Array<{
      meal_type: string;
      food: string;
      amount_g: number;
      calories: number;
      protein_g: number;
      carbs_g: number;
      fat_g: number;
      salt_g: number;
      fiber_g: number | null;
      cholesterol_mg: number | null;
    }>;
    sessions: DashboardPreviewSession[];
    transactions: DashboardPreviewTransaction[];
    exercises: DashboardPreviewExercise[];
    valuationRates: Array<{ unit: string; value: number }>;
  };
  mealInspection: MealInspection;
}

export interface DailyImportResult {
  commitmentResults?: CommitmentEvaluation[];
  noteDate: string;
  replaced: boolean;
  sessionCount: number;
  transactionCount: number;
  exerciseCount: number;
  exerciseSetCount: number;
  milestoneCount: number;
  foodRowCount: number;
  adminEventCount: number;
  valuationRateCount: number;
  rowCount: number;
}

/** @deprecated Use DailyNoteInput. */
export type NativeDailyNoteInput = DailyNoteInput;
/** @deprecated Use DailyInspection. */
export type NativeDailyInspection = DailyInspection;
/** @deprecated Use DailyImportResult. */
export type NativeDailyImportResult = DailyImportResult;

interface ParsedInterval {
  start: string;
  end: string;
  durationMinutes: number;
}

interface ParsedSession {
  location?: RowLocation;
  ordinal: number;
  interval: string;
  type: string;
  engagement: string;
  notes: string;
  parsedInterval: ParsedInterval | null;
  sessionType: ResolvedTaxonomy | null;
  resolvedEngagement: ResolvedEntity | null;
  engagementType: string;
}

interface ParsedTransaction {
  location?: RowLocation;
  ordinal: number;
  amountRaw: string;
  amount: number | null;
  account: string;
  engagement: string;
  description: string;
  resolvedAccount: ResolvedEntity | null;
  resolvedEngagement: ResolvedEntity | null;
}

export interface ParsedExerciseSet {
  weight: number | null;
  reps: number | null;
  distance: number | null;
  duration_minutes: number | null;
  pain_level: number | null;
  duration_seconds: number | null;
}

interface ParsedExercise {
  location?: RowLocation;
  ordinal: number;
  exercise: string;
  setsRaw: string;
  notes: string;
  sets: ParsedExerciseSet[];
  resolvedExercise: ResolvedEntity | null;
}

interface ParsedMilestone {
  location?: RowLocation;
  engagement: string;
  milestone: string;
  metric: string;
  value: string;
  sessionInterval: string;
  resolvedEngagement: ResolvedEntity | null;
  sessionIndex: number | null;
}

interface ParsedDailyNote {
  health?: DailyHealth;
  metricLocations?: Map<string, RowLocation>;
  metrics: Record<string, string | number | null>;
  sessions: ParsedSession[];
  transactions: ParsedTransaction[];
  exercises: ParsedExercise[];
  milestones: ParsedMilestone[];
  valuationRates: ParsedValuationRate[];
  stoicism: { score: string | null; notes: string | null };
  adminEvents: AdminEvent[];
  confirmationLines?: string[];
  confirmationLocations?: RowLocation[];
  mealInspection: MealInspection;
}

interface PreparedDailyNote {
  parsed: ParsedDailyNote;
  inspection: DailyInspection;
}

const FEEDBACK_PATTERN = /(?:\r?\n)?<!-- EH LOGGER FEEDBACK START -->.*?<!-- EH LOGGER FEEDBACK END -->(?:\r?\n)?/gs;
const METRIC_FIELDS = [
  'mood', 'energy', 'stress', 'weight_kg', 'sleep_hours',
  'calories', 'protein_g', 'fasted', 'dieted', 'studied', 'worked', 'exercised',
] as const;
function splitFields(line: string, expected?: number): string[] {
  return splitDelimitedFields(line, expected);
}

function dailyFormBlock(sourceText: string, expectedDate: string) {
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

function dailyFormBody(sourceText: string, expectedDate: string): string {
  return dailyFormBlock(sourceText, expectedDate).body;
}

function entries(section: string | undefined): string[] {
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

function optionalNumber(raw: string | null | undefined, label: string, errors: string[]): number | null {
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

export function parseExerciseSets(rawSets: string): ParsedExerciseSet[] {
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
    const bodyweight = /^BWx(\d+)$/i.exec(token);
    const strength = /^\+?(\d+(?:\.\d+)?)x(\d+)$/.exec(token);
    if (!bodyweight && !strength) {
      throw new Error(`Unsupported exercise set '${token}'. Use 80x6, +10x5, BWx8, 30min, or 5km.`);
    }
    const set = empty();
    if (bodyweight) set.reps = Number(bodyweight[1]);
    else if (strength) {
      set.weight = Number(strength[1]);
      set.reps = Number(strength[2]);
    }
    result.push(set);
  }
  flush();
  return result;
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
  for (const field of ['fasted', 'dieted', 'studied', 'worked', 'exercised']) {
    checkRow(errors, locations?.get(field), () => { metrics[field] = optionalFlag(raw[field], field, errors); });
  }
  return metrics;
}

function parseDaily(db: Database, sourceText: string, noteDate: string, thresholds: NutritionThresholds, errors: string[], review = false, collect = false): ParsedDailyNote {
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
    const parts = splitFields(line, 3);
    const location = exerciseLocations[index];
    if (parts.length !== 3) errors.push(rowError(location, `Invalid exercise row '${line}'; expected exercise | [sets] | notes.`));
    const [exercise = '', setsRaw = '', notes = ''] = parts;
    if ((review || collect) && parts.length !== 3) return [];
    return [{ ordinal: index + 1, location, exercise, setsRaw, notes, sets: [], resolvedExercise: null }];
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

function validateFacts(db: Database, parsed: ParsedDailyNote, errors: string[], warnings: string[], review = false): void {
  if (parsed.valuationRates.length > 0) {
    try {
      assertValuationHistorySchema(db);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  for (const metric of ['mood', 'energy', 'stress']) {
    const value = parsed.metrics[metric];
    if (value != null && (typeof value !== 'number' || value < -2 || value > 2)) {
      errors.push(rowError(parsed.metricLocations?.get(metric), `${metric} must be between -2 and 2.`));
      if (review) parsed.metrics[metric] = null;
    }
  }
  for (const metric of ['weight_kg', 'sleep_hours', 'calories', 'protein_g']) {
    const value = parsed.metrics[metric];
    if (value != null && (typeof value !== 'number' || value < 0)) {
      errors.push(rowError(parsed.metricLocations?.get(metric), `${metric} cannot be negative.`));
      if (review) parsed.metrics[metric] = null;
    }
  }
  const intervals: Array<{ start: string; end: string; ordinal: number }> = [];
  for (const session of parsed.sessions) {
    checkRow(errors, session.location, () => {
      resolveSession(db, session, errors, review);
      if (session.parsedInterval) intervals.push({ start: session.parsedInterval.start, end: session.parsedInterval.end, ordinal: session.ordinal });
    });
  }
  intervals.sort((left, right) => left.start.localeCompare(right.start));
  for (let index = 1; index < intervals.length; index += 1) {
    if (intervals[index].start < intervals[index - 1].end) {
      warnings.push(`Overlapping sessions #${intervals[index - 1].ordinal} and #${intervals[index].ordinal} (allowed).`);
    }
  }
  for (const transaction of parsed.transactions) {
    checkRow(errors, transaction.location, () => {
      transaction.amount = optionalNumber(transaction.amountRaw, `Transaction #${transaction.ordinal} amount`, errors);
      if (!transaction.amountRaw) errors.push(`Transaction #${transaction.ordinal} amount is empty.`);
      transaction.resolvedAccount = resolveDailyEntity(db, transaction.account, 'accounts', review);
      if (!transaction.account) errors.push(`Transaction #${transaction.ordinal} account is empty.`);
      else if (!transaction.resolvedAccount) errors.push(`Unknown account in transaction #${transaction.ordinal}: '${transaction.account}'.`);
      transaction.resolvedEngagement = resolveDailyEntity(db, transaction.engagement, 'engagements', review);
      if (!transaction.engagement) {
        errors.push(`Transaction #${transaction.ordinal} engagement is empty; provide an engagement name or alias.`);
      } else if (!transaction.resolvedEngagement) {
        errors.push(`Unknown engagement in transaction #${transaction.ordinal}: '${transaction.engagement}'.`);
      }
    });
  }
  if (review) {
    parsed.sessions = parsed.sessions.filter(validReviewSession);
    parsed.transactions = parsed.transactions.filter(row => row.amount != null && row.resolvedAccount && row.resolvedEngagement);
  }
  const exerciseSessions = parsed.sessions.filter((session) => session.sessionType?.code === 'exercise');
  if (parsed.exercises.length > 0 && exerciseSessions.length === 0) {
    errors.push("Exercise Details require one owning session. Add 'exercise' to the optional type field of that session.");
  } else if (parsed.exercises.length > 0 && exerciseSessions.length > 1) {
    errors.push(`Exercise Details require exactly one owning session, but ${exerciseSessions.length} sessions use type 'exercise'. Leave 'exercise' on only one session.`);
  }
  for (const exercise of parsed.exercises) {
    checkRow(errors, exercise.location, () => {
      exercise.resolvedExercise = resolveDailyEntity(db, exercise.exercise, 'exercises', review);
      if (!exercise.resolvedExercise) errors.push(`Unknown exercise: '${exercise.exercise}'.`);
      try {
        exercise.sets = parseExerciseSets(exercise.setsRaw);
      } catch (error) {
        errors.push(`Exercise '${exercise.exercise}': ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }
  if (review) {
    parsed.exercises = exerciseSessions.length === 1
      ? parsed.exercises.filter(row => row.resolvedExercise && row.sets.length > 0)
      : [];
  }
  for (const milestone of review ? [] : parsed.milestones) {
    checkRow(errors, milestone.location, () => {
      milestone.resolvedEngagement = resolveEntity(db, milestone.engagement, 'engagements');
      if (!milestone.resolvedEngagement) {
        errors.push(`Unknown engagement in milestone '${milestone.milestone}': '${milestone.engagement}'.`);
        return;
      }
      if (!milestone.sessionInterval) {
        errors.push(`Milestone '${milestone.milestone}' requires an owner session interval.`);
        return;
      }
      const target = parseSessionInterval(milestone.sessionInterval);
      if (!target) {
        errors.push(`Milestone '${milestone.milestone}' has invalid session interval '${milestone.sessionInterval}'.`);
        return;
      }
      const matches = parsed.sessions.map((session, index) => ({ session, index })).filter(({ session }) => (
        session.resolvedEngagement?.id === milestone.resolvedEngagement?.id
        && session.parsedInterval?.start === target.start
        && session.parsedInterval?.end === target.end
      ));
      if (matches.length !== 1) {
        errors.push(`Milestone '${milestone.milestone}' must reference exactly one same-engagement session at '${milestone.sessionInterval}'; found ${matches.length}.`);
      } else milestone.sessionIndex = matches[0].index;
    });
  }
  errors.push(...parsed.mealInspection.errors);
  warnings.push(...parsed.mealInspection.warnings);
}

function resolveDailyEntity(db: Database, name: string, table: AliasEntityTable, review: boolean): ResolvedEntity | null {
  try {
    return resolveEntity(db, name, table);
  } catch (error) {
    if (review && error instanceof Error && error.message.startsWith('Ambiguous ')) return null;
    throw error;
  }
}

function resolveSession(db: Database, session: ParsedSession, errors?: string[], review = false): void {
  session.parsedInterval = parseSessionInterval(session.interval);
  if (!session.parsedInterval) errors?.push(`Session #${session.ordinal} has an invalid interval '${session.interval}'.`);
  session.sessionType = session.type ? resolveTaxonomy(db, 'session_types', session.type) : null;
  if (session.type && !session.sessionType) errors?.push(`Unknown session type '${session.type}'. Supported: ${taxonomyCodes(db, 'session_types').join(', ')}.`);
  session.resolvedEngagement = resolveDailyEntity(db, session.engagement, 'engagements', review);
  if (!session.engagement) errors?.push(`Session #${session.ordinal} has an empty engagement.`);
  else if (!session.resolvedEngagement) errors?.push(`Unknown engagement in session #${session.ordinal}: '${session.engagement}'.`);
  else {
    const row = queryRows(db, `
      SELECT engagement_type.code
      FROM engagements AS engagement
      JOIN engagement_types AS engagement_type ON engagement_type.id = engagement.type_id
      WHERE engagement.id = ?
    `, [session.resolvedEngagement.id])[0];
    session.engagementType = String(row?.code ?? '');
  }
}

function validReviewSession(session: ParsedSession): boolean {
  return session.parsedInterval != null && session.resolvedEngagement != null && (!session.type || session.sessionType != null);
}

function reviewDailyBody(sourceText: string, date: string): string | null {
  if ([...sourceText.matchAll(/^####[ \t]+EH[ \t]+Daily[ \t]+Form[ \t]*$/gmi)].length !== 1) return null;
  try {
    const body = dailyFormBody(sourceText, date);
    return /^####[ \t]+EH[ \t]+/mi.test(body) ? null : body;
  } catch {
    return null;
  }
}

export function reviewDailySessions(db: Database, date: string, sourceText: string): CalendarEvent[] {
  const body = reviewDailyBody(sourceText, date);
  if (body == null) return [];
  const sessions = dailyFormSections(body, []).get('sessions');
  return entries(sessions?.content).flatMap((line, index) => {
    const fields = parseSessionRowFields(line);
    if (!fields) return [];
    const session: ParsedSession = {
      ...fields, ordinal: index + 1, parsedInterval: null, sessionType: null,
      resolvedEngagement: null, engagementType: '',
    };
    resolveSession(db, session, undefined, true);
    if (!validReviewSession(session)) return [];
    const interval = session.parsedInterval!;
    const name = session.resolvedEngagement!.name;
    return [{
      id: `pending:${date}:${session.ordinal}`,
      date, title: name, engagementName: name, engagementType: session.engagementType,
      sessionType: session.sessionType?.code ?? '', notes: session.notes || null,
      kind: 'timed', sourceKind: 'planned', planningSource: 'daily-note', pendingReview: true,
      startMinutes: parseDatabaseTime(interval.start)!,
      endMinutes: parseDatabaseTime(interval.end)!,
      durationMinutes: interval.durationMinutes,
    }];
  });
}

function canonicalPreviousSleepSignals(db: Database, assessmentDate: string): DailySessionSignal[] {
  return queryRows(db, `
    SELECT session.date, session.start_time, session.end_time,
           session_type.code AS session_type,
           engagement_type.code AS engagement_type,
           engagement.name AS engagement_name
    FROM sessions AS session
    JOIN engagements AS engagement ON engagement.id = session.engagement_id
    JOIN engagement_types AS engagement_type ON engagement_type.id = engagement.type_id
    LEFT JOIN session_types AS session_type ON session_type.id = session.session_type_id
    WHERE session.date = date(?, '-1 day')
  `, [assessmentDate]).flatMap((row) => {
    const start = parseDatabaseTime(String(row.start_time ?? ''));
    const end = parseDatabaseTime(String(row.end_time ?? ''));
    if (start == null || end == null || end <= start) return [];
    return [{
      date: String(row.date),
      startMinutes: start,
      endMinutes: end,
      sessionType: String(row.session_type ?? ''),
      engagementType: String(row.engagement_type ?? ''),
      engagementName: String(row.engagement_name ?? ''),
    }];
  });
}

function applyInferredMetrics(db: Database, parsed: ParsedDailyNote, input: DailyNoteInput, warnings: string[]): void {
  const currentSignals: DailySessionSignal[] = parsed.sessions.flatMap((session) => {
    if (!session.parsedInterval) return [];
    return [{
      date: input.noteDate,
      startMinutes: Number(session.parsedInterval.start.slice(0, 2)) * 60 + Number(session.parsedInterval.start.slice(3, 5)),
      endMinutes: Number(session.parsedInterval.end.slice(0, 2)) * 60 + Number(session.parsedInterval.end.slice(3, 5)),
      sessionType: session.sessionType?.code ?? session.type,
      engagementType: session.engagementType,
      engagementName: session.resolvedEngagement?.name ?? session.engagement,
      hasExerciseDetails: parsed.exercises.length > 0 && session.sessionType?.code === 'exercise',
    }];
  });
  const activity = inferDailyActivity(currentSignals);
  const sleepHours = inferSleepHours(input.noteDate, [
    ...canonicalPreviousSleepSignals(db, input.noteDate),
    ...currentSignals,
  ], input.sleepDayBoundaryHour ?? 21);
  const derived: Record<string, number> = {
    calories: parsed.mealInspection.nutrition.dailyCaloriesKcal ?? 0,
    protein_g: parsed.mealInspection.nutrition.proteinG ?? 0,
    sleep_hours: sleepHours,
    studied: activity.studied,
    worked: activity.worked,
    exercised: activity.exercised,
  };
  for (const [field, value] of Object.entries(derived)) {
    const manual = parsed.metrics[field];
    if (manual != null && Number(manual) !== value) {
      warnings.push(`${field} was inferred as ${value}; the calculated value replaces the Daily Metrics entry.`);
    }
    parsed.metrics[field] = value;
  }
  parsed.metrics.dieted = parsed.mealInspection.nutrition.evaluatedDieted ?? parsed.metrics.dieted ?? null;
}

function historicalValuationRate(
  db: Database,
  unit: string,
  date: string,
  referenceUnit: string,
): number | null {
  const unitKey = normalizeValuationUnit(unit);
  if (unitKey === normalizeValuationUnit(referenceUnit)) return 1;
  try {
    const row = queryRows(db, `
      SELECT rate.value
      FROM valuation_rates AS rate
      JOIN valuation_rate_sets AS rate_set ON rate_set.id = rate.rate_set_id
      WHERE rate.unit_key = ? AND rate_set.rate_date <= ?
      ORDER BY rate_set.rate_date DESC, rate.id DESC
      LIMIT 1
    `, [unitKey, date])[0];
    return row == null ? null : Number(row.value);
  } catch {
    return null;
  }
}

function inspectionFor(
  db: Database,
  input: DailyNoteInput,
  parsed: ParsedDailyNote,
  imported: boolean,
  errors: string[],
  warnings: string[],
): DailyInspection {
  const missing = METRIC_FIELDS.filter((field) => parsed.metrics[field] == null || parsed.metrics[field] === '');
  return {
    date: input.noteDate,
    filename: input.fileName,
    file_path: input.filePath,
    imported,
    replacement: null,
    ready: errors.length === 0,
    errors,
    warnings,
    completeness: {
      missing_daily_metrics: missing,
      session_count: parsed.sessions.length,
      transaction_count: parsed.transactions.length,
      exercise_count: parsed.exercises.length,
      meal_count: parsed.mealInspection.foodRowCount,
      milestone_count: parsed.milestones.length,
      admin_event_count: parsed.adminEvents.length,
      valuation_rate_count: parsed.valuationRates.length,
    },
    preview: {
      health: parsed.health,
      daily_metrics: {
        ...Object.fromEntries(METRIC_FIELDS.map((field) => [field, parsed.metrics[field] ?? null])),
        notes: parsed.metrics.notes ?? null,
      },
      meals: parsed.mealInspection.meals.flatMap((meal) => meal.items.map((item) => ({
        meal_type: meal.type,
        food: item.food,
        amount_g: item.amountG,
        calories: item.caloriesKcal,
        protein_g: item.proteinG,
        carbs_g: item.carbsG,
        fat_g: item.fatG,
        salt_g: item.saltG,
        fiber_g: item.fiberG,
        cholesterol_mg: item.cholesterolMg,
      }))),
      sessions: parsed.sessions.map((session) => ({
        ordinal: session.ordinal,
        interval: session.interval,
        start_time: session.parsedInterval?.start ?? null,
        end_time: session.parsedInterval?.end ?? null,
        duration_minutes: session.parsedInterval?.durationMinutes ?? null,
        session_type: session.sessionType?.code ?? session.type,
        engagement: session.resolvedEngagement?.name ?? session.engagement,
        engagement_type: session.engagementType,
        notes: session.notes || null,
      })),
      transactions: parsed.transactions.map((transaction) => {
        const account = transaction.resolvedAccount == null ? null : queryRows(
          db,
          'SELECT currency FROM accounts WHERE id = ?',
          [transaction.resolvedAccount.id],
        )[0];
        const currency = normalizeValuationUnit(String(account?.currency ?? '')) || 'Unspecified';
        const amount = transaction.amount;
        const rate = currency === normalizeValuationUnit(input.valuationReferenceUnit ?? 'USD')
          ? 1
          : parsed.valuationRates.find((candidate) => candidate.unitKey === currency)?.value ?? historicalValuationRate(
          db,
          currency,
          input.noteDate,
          input.valuationReferenceUnit ?? 'USD',
        );
        return {
          ordinal: transaction.ordinal,
          amount: amount ?? transaction.amountRaw,
          account: transaction.resolvedAccount?.name ?? transaction.account,
          engagement: transaction.resolvedEngagement?.name ?? transaction.engagement,
          engagement_raw: transaction.engagement,
          engagement_id: transaction.resolvedEngagement?.id ?? null,
          description: transaction.description,
          currency,
          valuation_amount: amount == null || (rate == null && amount !== 0) ? null : amount * (rate ?? 0),
        };
      }),
      exercises: parsed.exercises.map((exercise) => ({
        ordinal: exercise.ordinal,
        exercise: exercise.resolvedExercise?.name ?? exercise.exercise,
        sets: exercise.sets.map((set, index) => ({ set_number: index + 1, ...set })),
        notes: exercise.notes || null,
      })),
      valuationRates: parsed.valuationRates.map((rate) => ({ unit: rate.unitLabel, value: rate.value })),
    },
    mealInspection: parsed.mealInspection,
  };
}

function prepareDaily(db: Database, input: DailyNoteInput, collect = false): PreparedDailyNote {
  assertOptionalSessionTypeSchema(db);
  requireIsoDate(input.noteDate, 'Note date');
  requireIsoDate(input.todayDate, 'Today date');
  const errors: string[] = [];
  const warnings: string[] = [];
  const adminFieldChanges:AdminFieldChange[]=[];
  const imported = queryRows(db, 'SELECT 1 AS found FROM imported_notes WHERE note_date = ? LIMIT 1', [input.noteDate]).length > 0;
  const replacement = imported && input.replaceExisting
    ? previewDailyReplacement(db, input.noteDate)
    : null;
  let parsed: ParsedDailyNote;
  let reviewBody: ReturnType<typeof dailyFormBlock> | undefined;
  try {
    if (replacement) {
      try {
        validateReplacementForm(input.sourceText, input.noteDate);
      } catch (error) {
        if (!collect) throw error;
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
    parsed = parseDaily(db, input.sourceText, input.noteDate, input.nutritionThresholds, errors, false, collect);
    if (collect) reviewBody = dailyFormBlock(input.sourceText, input.noteDate);
  } catch (error) {
    let mealInspection: MealInspection;
    try {
      mealInspection = inspectMeals(db, dailyFormBody(input.sourceText, input.noteDate), input.nutritionThresholds);
    } catch {
      mealInspection = inspectMeals(db, '', input.nutritionThresholds);
    }
    parsed = {
      metrics: {}, sessions: [], transactions: [], exercises: [], milestones: [], valuationRates: [],
      stoicism: { score: null, notes: null }, adminEvents: [], mealInspection,
    };
    errors.push(error instanceof Error ? error.message : String(error));
  }
  if (imported && !input.replaceExisting) errors.push(`${input.noteDate} is already represented by a canonical imported note.`);
  if (replacement && parsed.adminEvents.length > 0) {
    errors.push('Reimport requires an empty Admin Events section. Those commands change shared catalogs and cannot be undone or replayed as daily records. Remove the previously executed commands; shared foods, accounts, exercises, engagements, and aliases remain available.');
  }
  if (replacement && errors.length === 0) {
    try {
      deleteDailyRecords(db, input.noteDate);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (reviewBody) {
    const diagnostics = new RowDiagnostics(reviewBody.body, input.sourceText.slice(0, reviewBody.bodyStart).split('\n').length);
    inspectAdminRows(db, parsed.adminEvents, input.noteDate, replacement != null, errors, input.firstDayOfWeek,input.todayDate,adminFieldChanges);
    try{
      parseConfirmations(db,parsed.confirmationLines??[],input.noteDate,(index,message)=>errors.push(rowError(parsed.confirmationLocations?.[index],message)));
    }catch(error){errors.push(error instanceof Error?error.message:String(error));}
    parsed.health = inspectDailyHealth(db, reviewBody.body, errors, diagnostics);
    const sections = dailyFormSections(reviewBody.body, []);
    const selectedSections = new Map([...sections].map(([name, section]) => [name, section.content]));
    parsed.mealInspection = inspectMeals(db, reviewBody.body, input.nutritionThresholds, selectedSections, diagnostics);
    validateFacts(db, parsed, errors, warnings);
  } else if (errors.length === 0) {
    applyAdminEvents(db, parsed.adminEvents, input.noteDate, errors, input.firstDayOfWeek,input.todayDate);
  }
  if (!reviewBody && errors.length === 0) {
    try {
      parsed.health = inspectDailyHealth(db, dailyFormBody(input.sourceText, input.noteDate));
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (!reviewBody && errors.length === 0) {
    parsed.mealInspection = inspectMeals(db, dailyFormBody(input.sourceText, input.noteDate), input.nutritionThresholds);
    errors.push(...parsed.mealInspection.errors);
    warnings.push(...parsed.mealInspection.warnings);
  }
  if (!reviewBody && errors.length === 0) validateFacts(db, parsed, errors, warnings);
  if (errors.length === 0) {
    const existingMeals = queryMealComponentState(db, input.noteDate);
    if (existingMeals?.lifecycleState === 'finalized'
      && !mealComponentMatchesInspection(db, input.noteDate, parsed.mealInspection)) {
      errors.push(`Historical Meals for ${input.noteDate} differ from the finalized meal component and cannot be replaced.`);
    }
  }
  if (errors.length === 0) applyInferredMetrics(db, parsed, input, warnings);
  return { parsed, inspection: { ...inspectionFor(db, input, parsed, imported, orderRowErrors(errors), warnings), replacement, adminFieldChanges } };
}

function inspectAdminRows(
  db: Database,
  events: Array<AdminEvent & { location?: RowLocation }>,
  date: string,
  replacing: boolean,
  errors: string[],
  weekStart = 1,
  todayDate = date,
  changes?:AdminFieldChange[],
): void {
  for (const event of events) {
    if (replacing) {
      errors.push(rowError(event.location, 'Remove this Admin Event before reimporting.'));
      continue;
    }
    const start = errors.length;
    db.run('SAVEPOINT admin_row_inspection');
    try {
      checkRow(errors, event.location, () => applyAdminEvents(db, [event], date, errors, weekStart,todayDate,changes));
    } finally {
      if (errors.length > start) db.run('ROLLBACK TO admin_row_inspection');
      db.run('RELEASE admin_row_inspection');
    }
  }
}

function validateReplacementForm(sourceText: string, date: string): void {
  if ([...sourceText.matchAll(/^####[ \t]+EH[ \t]+Daily[ \t]+Form[ \t]*$/gmi)].length !== 1) {
    throw new Error('Reimport requires exactly one complete EH Daily Form in the source note.');
  }
  const body = dailyFormBody(sourceText, date);
  const seen = new Set<string>();
  const known = new Set(['daily metrics', 'sessions', 'meals', 'transactions', 'exercise details', 'milestones', 'stoicism', 'admin events', 'valuation rates', 'medication', 'symptoms', 'medical', 'financial','commitments']);
  const rowSections = new Set(['sessions', 'transactions', 'exercise details', 'milestones', 'admin events', 'valuation rates', 'medication', 'symptoms','commitments']);
  for (const match of body.matchAll(/^#####(?!#)[ \t]+(.+?)[ \t]*$/gm)) {
    const name = match[1].trim().toLowerCase();
    if (!known.has(name)) throw new Error(`Reimport has an unrecognized section '${match[1]}'. Correct its heading so entries are not silently discarded.`);
    if (seen.has(name)) throw new Error(`Reimport has duplicate '${match[1]}' sections. Keep exactly one section to avoid losing entries.`);
    seen.add(name);
  }
  for (const [name, section] of dailyFormSections(body)) {
    if (rowSections.has(name) && !findEntriesMarker(section.content)) {
      throw new Error(`Reimport section '${section.name}' requires an ENTRIES: marker, even when it is empty.`);
    }
  }
}

export function inspectDailyNote(db: Database, input: DailyNoteInput): DailyInspection {
  db.run('SAVEPOINT daily_inspection');
  let inspection:DailyInspection;
  try {
    inspection=prepareDaily(db, input, true).inspection;
  } finally {
    db.run('ROLLBACK TO daily_inspection');
    db.run('RELEASE daily_inspection');
  }
  if(inspection.ready && input.noteDate<input.todayDate){
    db.run('SAVEPOINT commitment_preview');
    try{inspection.commitmentResults=writeHistoricalDailyNote(db,input).commitmentResults;}
    catch(error){inspection.ready=false;inspection.errors.push(error instanceof Error?error.message:String(error));}
    finally{db.run('ROLLBACK TO commitment_preview');db.run('RELEASE commitment_preview');}
  }
  return inspection;
}

/** Review only. Resolve against the stored catalog and never run Admin Events. */
export function reviewDailyNote(db: Database, input: Omit<DailyNoteInput, 'sourceChecksum' | 'pluginVersion'>): DailyInspection | null {
  const errors: string[] = [];
  const warnings: string[] = [];
  const body = reviewDailyBody(input.sourceText, input.noteDate);
  if (body == null) return null;
  const draft = { ...input, sourceChecksum: '', pluginVersion: '' };
  const parsed = parseDaily(db, input.sourceText, input.noteDate, input.nutritionThresholds, errors, true);
  validateFacts(db, parsed, errors, warnings, true);
  parsed.health = inspectDailyHealth(db, body, errors);
  applyInferredMetrics(db, parsed, draft, warnings);
  if (parsed.mealInspection.errors.length) {
    // A partial food total cannot establish whether the day's diet goal was met.
    parsed.metrics.dieted = null;
  }
  return { ...inspectionFor(db, draft, parsed, false, errors, warnings), ready: false };
}

function insertComponent(
  db: Database,
  input: DailyNoteInput,
  component: string,
  rowCount: number,
): void {
  db.run(`
    INSERT INTO note_import_components (
      note_date, component, lifecycle_state, source_file_path, source_checksum,
      plugin_version, row_count, imported_at, updated_at
    ) VALUES (?, ?, 'finalized', ?, ?, ?, ?, datetime('now'), datetime('now'))
    ON CONFLICT(note_date, component) DO UPDATE SET
      lifecycle_state = 'finalized', source_file_path = excluded.source_file_path,
      source_checksum = excluded.source_checksum, plugin_version = excluded.plugin_version,
      row_count = excluded.row_count, updated_at = datetime('now')
  `, [input.noteDate, component, input.filePath, input.sourceChecksum, input.pluginVersion, rowCount]);
}

export function writeHistoricalDailyNote(db: Database, input: DailyNoteInput): DailyImportResult {
  db.run('SAVEPOINT daily_import');
  try {
    const result = writeDailyNote(db, input);
    db.run('RELEASE daily_import');
    return result;
  } catch (error) {
    db.run('ROLLBACK TO daily_import');
    db.run('RELEASE daily_import');
    throw error;
  }
}

function writeDailyNote(db: Database, input: DailyNoteInput): DailyImportResult {
  if (input.noteDate >= input.todayDate) throw new Error('Today and future Daily Forms cannot be imported. Wait until the date has ended.');
  const prepared = prepareDaily(db, input);
  if (!prepared.inspection.ready) throw new Error(prepared.inspection.errors.join('\n\n'));
  const parsed = prepared.parsed;
  const confirmations=parseConfirmations(db,parsed.confirmationLines??[],input.noteDate);

  const existingMeals = queryMealComponentState(db, input.noteDate);
  if (existingMeals?.lifecycleState === 'finalized'
    && !mealComponentMatchesInspection(db, input.noteDate, parsed.mealInspection)) {
    throw new Error(`Historical Meals for ${input.noteDate} differ from the finalized meal component and cannot be replaced.`);
  }
  if (!existingMeals || existingMeals.lifecycleState === 'ephemeral') {
    db.run('DELETE FROM daily_meals WHERE day = ? AND meal_event_id IS NULL', [input.noteDate]);
    writeMealInspection(db, {
      noteDate: input.noteDate,
      todayDate: input.todayDate,
      sourceFilePath: input.filePath,
      sourceChecksum: input.sourceChecksum,
      pluginVersion: input.pluginVersion,
      inspection: parsed.mealInspection,
    });
  } else {
    insertComponent(db, input, 'meals', parsed.mealInspection.foodRowCount);
  }

  const metrics = parsed.metrics;
  db.run(`
    INSERT OR REPLACE INTO daily_metrics (
      date, mood, energy, stress, weight_kg, sleep_hours, calories, protein_g,
      fasted, dieted, studied, worked, exercised, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    input.noteDate, metrics.mood, metrics.energy, metrics.stress,
    metrics.weight_kg, metrics.sleep_hours,
    parsed.mealInspection.nutrition.dailyCaloriesKcal,
    parsed.mealInspection.nutrition.proteinG,
    metrics.fasted ?? 0,
    parsed.mealInspection.nutrition.evaluatedDieted ?? metrics.dieted ?? 0,
    metrics.studied ?? 0, metrics.worked ?? 0, metrics.exercised ?? 0,
    typeof metrics.notes === 'string' ? metrics.notes : null,
  ] as SqlValue[]);

  if (parsed.health) writeDailyHealth(db, input.noteDate, parsed.health);

  if (parsed.stoicism.score || parsed.stoicism.notes) {
    db.run('INSERT INTO stoicism_entries (date, score, notes) VALUES (?, ?, ?)', [
      input.noteDate, parsed.stoicism.score ? Number(parsed.stoicism.score) : null, parsed.stoicism.notes,
    ]);
  }

  const sessionIds: number[] = [];
  for (const session of parsed.sessions) {
    db.run(`INSERT INTO sessions (
      engagement_id, date, start_time, end_time, duration_minutes, session_type_id, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
      session.resolvedEngagement!.id, input.noteDate,
      session.parsedInterval!.start, session.parsedInterval!.end,
      session.parsedInterval!.durationMinutes, session.sessionType?.id ?? null, session.notes || null,
    ]);
    sessionIds.push(lastInsertId(db));
  }

  for (const transaction of parsed.transactions) {
    db.run('INSERT INTO transactions (account_id, date, amount, category, description) VALUES (?, ?, ?, ?, ?)', [
      transaction.resolvedAccount!.id, input.noteDate, transaction.amount!,
      transaction.resolvedEngagement!.id, transaction.description || null,
    ]);
  }
  const valuationRateCount = writeHistoricalValuationRates(db, input, parsed.valuationRates);

  const exerciseSessionIndex = parsed.sessions.findIndex((session) => session.sessionType?.code === 'exercise');
  let exerciseSetCount = 0;
  for (const exercise of parsed.exercises) {
    db.run('INSERT INTO session_exercises (session_id, exercise_id, order_index) VALUES (?, ?, ?)', [
      sessionIds[exerciseSessionIndex], exercise.resolvedExercise!.id, exercise.ordinal,
    ]);
    const sessionExerciseId = lastInsertId(db);
    exercise.sets.forEach((set, index) => {
      db.run(`INSERT INTO exercise_sets (
        session_exercise_id, set_number, weight, reps, distance,
        duration_minutes, pain_level, duration_seconds
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [
        sessionExerciseId, index + 1, set.weight, set.reps, set.distance,
        set.duration_minutes, set.pain_level, set.duration_seconds,
      ]);
      exerciseSetCount += 1;
    });
  }

  for (const milestone of parsed.milestones) {
    const sessionId = sessionIds[milestone.sessionIndex!];
    const rows = queryRows(db, `SELECT id, date, session_id FROM engagement_milestones
      WHERE engagement_id = ? AND name = ? COLLATE NOCASE`, [milestone.resolvedEngagement!.id, milestone.milestone]);
    if (rows.length > 1) throw new Error(`Milestone '${milestone.milestone}' is duplicated in the database.`);
    let milestoneId: number;
    if (rows[0]) {
      milestoneId = Number(rows[0].id);
      if (rows[0].session_id != null && Number(rows[0].session_id) !== sessionId) {
        throw new Error(`Milestone '${milestone.milestone}' is already linked to another session.`);
      }
      if (rows[0].session_id == null) {
        db.run('UPDATE engagement_milestones SET session_id = ?, date = COALESCE(date, ?) WHERE id = ?', [sessionId, input.noteDate, milestoneId]);
      }
    } else {
      db.run('INSERT INTO engagement_milestones (engagement_id, name, date, session_id) VALUES (?, ?, ?, ?)', [
        milestone.resolvedEngagement!.id, milestone.milestone, input.noteDate, sessionId,
      ]);
      milestoneId = lastInsertId(db);
    }
    db.run(`INSERT INTO engagement_measurements (
      milestone_id, metric_name, metric_value, measurement_date
    ) VALUES (?, ?, ?, ?)`, [milestoneId, milestone.metric, milestone.value, input.noteDate]);
  }

  db.run(`INSERT INTO imported_notes (
    note_date, file_name, file_path, checksum
  ) VALUES (?, ?, ?, ?)`, [input.noteDate, input.fileName, input.filePath, input.sourceChecksum]);
  db.run(`
    INSERT INTO note_sources (
      note_date, file_name, file_path, content_checksum, lifecycle_state,
      parse_status, last_error, last_scanned_at, last_import_attempt_at, finalized_at
    ) VALUES (?, ?, ?, ?, 'finalized', 'ok', NULL, datetime('now'), datetime('now'), datetime('now'))
    ON CONFLICT(note_date) DO UPDATE SET
      file_name = excluded.file_name, file_path = excluded.file_path,
      content_checksum = excluded.content_checksum, lifecycle_state = 'finalized',
      parse_status = 'ok', last_error = NULL, last_scanned_at = datetime('now'),
      last_import_attempt_at = datetime('now'), finalized_at = datetime('now')
  `, [input.noteDate, input.fileName, input.filePath, input.sourceChecksum]);
  const source = queryRows(db, 'SELECT id FROM note_sources WHERE note_date = ?', [input.noteDate])[0];
  if (source) db.run('DELETE FROM planned_sessions WHERE source_note_id = ?', [Number(source.id)]);

  const rowCount = 1 + parsed.sessions.length + parsed.transactions.length + parsed.exercises.length
    + exerciseSetCount + parsed.milestones.length * 2 + parsed.mealInspection.foodRowCount + valuationRateCount;
  insertComponent(db, input, 'full_note', rowCount);
  insertComponent(db, input, 'daily_metrics', 1);
  insertComponent(db, input, 'sessions', parsed.sessions.length);
  insertComponent(db, input, 'transactions', parsed.transactions.length);
  insertComponent(db, input, 'exercises', parsed.exercises.length + exerciseSetCount);
  insertComponent(db, input, 'milestones', parsed.milestones.length * 2);
  insertComponent(db, input, 'valuation_rates', valuationRateCount);
  writeConfirmations(db,input.noteDate,confirmations);
  const commitmentResults=evaluateClosingCommitments(db,input.noteDate,input.valuationReferenceUnit);

  return {
    commitmentResults,
    noteDate: input.noteDate,
    replaced: prepared.inspection.replacement != null,
    sessionCount: parsed.sessions.length,
    transactionCount: parsed.transactions.length,
    exerciseCount: parsed.exercises.length,
    exerciseSetCount,
    milestoneCount: parsed.milestones.length,
    foodRowCount: parsed.mealInspection.foodRowCount,
    adminEventCount: parsed.adminEvents.length,
    valuationRateCount,
    rowCount,
  };
}

export interface MilestoneReconciliationResult {
  milestoneCount: number;
  createdMilestones: number;
  linkedMilestones: number;
  createdMeasurements: number;
}

export function reconcileImportedMilestones(
  db: Database,
  input: DailyNoteInput,
): MilestoneReconciliationResult {
  assertSchemaV1(db);
  if (queryRows(db, 'SELECT id FROM imported_notes WHERE note_date = ?', [input.noteDate]).length !== 1) {
    throw new Error(`${input.noteDate} must be represented by exactly one imported note before milestone reconciliation.`);
  }
  const errors: string[] = [];
  const parsed = parseDaily(db, input.sourceText, input.noteDate, input.nutritionThresholds, errors);
  if (errors.length > 0) throw new Error(errors.join('\n\n'));
  let createdMilestones = 0;
  let linkedMilestones = 0;
  let createdMeasurements = 0;
  for (const milestone of parsed.milestones) {
    const engagement = resolveEntity(db, milestone.engagement, 'engagements');
    if (!engagement) throw new Error(`Unknown engagement in milestone '${milestone.milestone}': '${milestone.engagement}'.`);
    if (!milestone.sessionInterval) throw new Error(`Milestone '${milestone.milestone}' requires an owner session interval.`);
    const interval = parseSessionInterval(milestone.sessionInterval);
    if (!interval) throw new Error(`Invalid milestone session interval '${milestone.sessionInterval}'.`);
    const sessions = queryRows(db, `SELECT id FROM sessions WHERE date = ? AND engagement_id = ?
      AND start_time = ? AND end_time = ?`, [input.noteDate, engagement.id, interval.start, interval.end]);
    if (sessions.length !== 1) throw new Error(`Milestone '${milestone.milestone}' must match exactly one imported session; found ${sessions.length}.`);
    const sessionId = Number(sessions[0].id);
    const rows = queryRows(db, `SELECT id, date, session_id FROM engagement_milestones
      WHERE engagement_id = ? AND name = ? COLLATE NOCASE`, [engagement.id, milestone.milestone]);
    if (rows.length > 1) throw new Error(`Milestone '${milestone.milestone}' is duplicated in the database.`);
    let milestoneId: number;
    if (!rows[0]) {
      db.run('INSERT INTO engagement_milestones (engagement_id, name, date, session_id) VALUES (?, ?, ?, ?)', [
        engagement.id, milestone.milestone, input.noteDate, sessionId,
      ]);
      milestoneId = lastInsertId(db);
      createdMilestones += 1;
      linkedMilestones += 1;
    } else {
      milestoneId = Number(rows[0].id);
      if (rows[0].date != null && String(rows[0].date) !== input.noteDate) {
        throw new Error(`Milestone '${milestone.milestone}' already belongs to ${String(rows[0].date)}.`);
      }
      if (rows[0].session_id != null && Number(rows[0].session_id) !== sessionId) {
        throw new Error(`Milestone '${milestone.milestone}' is already linked to another session.`);
      }
      if (rows[0].session_id == null) {
        db.run('UPDATE engagement_milestones SET session_id = ?, date = COALESCE(date, ?) WHERE id = ?', [sessionId, input.noteDate, milestoneId]);
        linkedMilestones += 1;
      }
    }
    const exists = queryRows(db, `SELECT 1 AS found FROM engagement_measurements
      WHERE milestone_id = ? AND metric_name = ? COLLATE NOCASE
        AND metric_value = ? AND measurement_date = ? LIMIT 1`, [
      milestoneId, milestone.metric, milestone.value, input.noteDate,
    ]).length > 0;
    if (!exists) {
      db.run('INSERT INTO engagement_measurements (milestone_id, metric_name, metric_value, measurement_date) VALUES (?, ?, ?, ?)', [
        milestoneId, milestone.metric, milestone.value, input.noteDate,
      ]);
      createdMeasurements += 1;
    }
  }
  return { milestoneCount: parsed.milestones.length, createdMilestones, linkedMilestones, createdMeasurements };
}
