import type { Database } from 'sql.js';
import { findEntriesMarker, findFormSection, lineEndingFor, requireEhForm } from '../forms/form-document.ts';
import { labeledValue as findLabeledValue } from '../forms/fields.ts';
import { orderRowErrors, rowError } from '../forms/row-diagnostics.ts';
import {
  addIsoDays,
  assertSchemaV1,
  lastInsertId,
  queryRows,
  requireIsoDate,
  resolveEntity,
} from './database-utils.ts';

export interface WeeklyNoteInput {
  weekStartDate: string;
  fileName: string;
  filePath: string;
  sourceText: string;
  sourceChecksum: string;
}

/** @deprecated Use WeeklyNoteInput. */
export type NativeWeeklyNoteInput = WeeklyNoteInput;

export interface WeeklyCommitment {
  ordinal: number;
  targetMinutes: number;
  engagementId: number;
  engagementRaw: string;
  commitmentText: string;
}

export interface WeeklySession {
  date: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  sessionTypeId: number | null;
  engagementId: number;
  originalCellText: string;
  notes: string | null;
  sourceRow: number;
  sourceColumnStart: number;
  sourceColumnEnd: number;
}

export interface ParsedWeeklyPlan {
  weekStart: string;
  mainOutcome: string | null;
  importantDeadline: string | null;
  constraintOrRisk: string | null;
  commitments: WeeklyCommitment[];
  sessions: WeeklySession[];
}

export interface WeeklyImportResult {
  weekStart: string;
  commitmentCount: number;
  sessionCount: number;
  plannedMinutes: number;
}

export interface DailyNoteWriteInput {
  noteDate: string;
  fileName: string;
  filePath: string;
  sourceText: string;
  sourceChecksum: string;
}

export interface PreparedDailyNoteWrite {
  noteDate: string;
  fileName: string;
  filePath: string;
  status: 'ready' | 'skipped-existing-sessions' | 'no-planned-sessions';
  sessionCount: number;
  rows: string[];
  sourceChecksum: string;
  updatedText: string | null;
}

export interface WeeklyNoteWritePreview {
  selector: string;
  weekStart: string;
  relevantDayCount: number;
  writableNoteCount: number;
  skippedNoteCount: number;
  writtenSessionCount: number;
  notes: PreparedDailyNoteWrite[];
}

function weeklyFormBody(text: string): { body: string; weekStart: string; firstLine: number } {
  const { body, bodyStart } = requireEhForm(
    text,
    'weekly',
    'Weekly note has no #### EH Weekly Form heading.',
    'EH Weekly Form has no matching #### END marker.',
  );
  const start = /^start date:\s*(.*?)\s*$/im.exec(body)?.[1]?.trim() ?? '';
  const finish = /^end date:\s*(.*?)\s*$/im.exec(body)?.[1]?.trim() ?? '';
  requireIsoDate(start, 'Weekly plan start date');
  requireIsoDate(finish, 'Weekly plan end date');
  if (addIsoDays(start, 6) !== finish) throw new Error('Weekly plan end date must equal start date + 6 days.');
  return { body, weekStart: start, firstLine: text.slice(0, bodyStart).split('\n').length };
}

function labeledValue(text: string, label: string): string | null {
  return findLabeledValue(text, label, true);
}

function parseCommitments(db: Database, text: string, review = false, diagnostics?: string[], firstLine = 1): WeeklyCommitment[] {
  const heading = /^#{4,5}\s+(?:Expected time per engagement|(?:Fixed\s+)?Commitments)\s*$/im.exec(text);
  if (!heading) {
    if (diagnostics) diagnostics.push('Weekly note has no Expected time per engagement section.');
    if (review || diagnostics) return [];
    throw new Error('Weekly note has no Commitments section.');
  }
  const offset = heading.index + heading[0].length;
  const tail = text.slice(offset);
  const lineBase = firstLine + text.slice(0, offset).split('\n').length - 1;
  const end = /^(?:#{1,6}\s+|Total:\s*|\|\s*Day\s*\|)/im.exec(tail);
  const block = end ? tail.slice(0, end.index) : tail;
  const commitments: WeeklyCommitment[] = [];
  for (const [index, rawLine] of block.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line || line === '-') continue;
    const entry = line.startsWith('-') ? line.slice(1).trim() : line;
    try {
      commitments.push(parseCommitment(db, entry, line, commitments.length + 1));
    } catch (error) {
      if (diagnostics) diagnostics.push(rowError({ line: lineBase + index, section: 'Expected time per engagement', text: rawLine },
        error instanceof Error ? error.message : String(error)));
      else if (!review) throw error;
    }
  }
  return commitments;
}

function parseCommitment(db: Database, entry: string, line: string, ordinal: number): WeeklyCommitment {
  const parts = entry.split('|').map((part) => part.trim());
  if (parts.length !== 3) throw new Error(`Invalid weekly expected-time entry '${line}'; use hours | engagement | goal.`);
  const hours = Number(parts[0]);
  if (!Number.isFinite(hours)) throw new Error(`Invalid commitment hours: '${parts[0]}'.`);
  const targetMinutes = Math.floor(hours * 60 + 0.5);
  if (targetMinutes <= 0) throw new Error('Weekly commitment hours must be greater than zero.');
  const engagement = resolveEntity(db, parts[1], 'engagements');
  if (!engagement) throw new Error(`Unknown engagement in weekly commitment: '${parts[1]}'.`);
  if (!parts[2]) throw new Error('Weekly commitment description cannot be empty.');
  return { ordinal, targetMinutes, engagementId: engagement.id, engagementRaw: parts[1], commitmentText: parts[2] };
}

export function reviewWeeklyPlan(db: Database, sourceText: string, weekStartDate: string) {
  if ([...sourceText.matchAll(/^####[ \t]+EH[ \t]+Weekly[ \t]+Form[ \t]*$/gmi)].length !== 1) return null;
  let form: ReturnType<typeof weeklyFormBody>;
  try {
    form = weeklyFormBody(sourceText);
  } catch {
    return null;
  }
  if (form.weekStart !== weekStartDate || /^####[ \t]+EH[ \t]+/mi.test(form.body)) return null;
  return {
    mainOutcome: labeledValue(form.body, 'Main outcome'),
    importantDeadline: labeledValue(form.body, 'Important deadline'),
    constraintOrRisk: labeledValue(form.body, 'Constraint or risk'),
    commitments: parseCommitments(db, form.body, true),
  };
}

export function parseWeeklyPlan(db: Database, input: WeeklyNoteInput): ParsedWeeklyPlan {
  assertSchemaV1(db);
  const form = weeklyFormBody(input.sourceText);
  const weekStart = form.weekStart;
  if (weekStart !== input.weekStartDate) {
    throw new Error(`Weekly Form discovery says ${input.weekStartDate}, but the form says ${weekStart}.`);
  }
  return {
    weekStart,
    mainOutcome: labeledValue(form.body, 'Main outcome'),
    importantDeadline: labeledValue(form.body, 'Important deadline'),
    constraintOrRisk: labeledValue(form.body, 'Constraint or risk'),
    commitments: parseCommitments(db, form.body),
    sessions: [],
  };
}

export function inspectWeeklyPlan(db: Database, input: WeeklyNoteInput): WeeklyImportResult {
  let plan: ParsedWeeklyPlan;
  try {
    plan = parseWeeklyPlan(db, input);
  } catch (error) {
    assertSchemaV1(db);
    const { body, weekStart, firstLine } = weeklyFormBody(input.sourceText);
    if (weekStart !== input.weekStartDate) throw error;
    const diagnostics: string[] = [];
    parseCommitments(db, body, false, diagnostics, firstLine);
    if (diagnostics.length === 0) throw error;
    throw new Error(orderRowErrors(diagnostics).join('\n\n'));
  }
  const overlap = queryRows(db, `SELECT week_start_date, source_file_name FROM weekly_plans
    WHERE week_start_date <> ?
      AND NOT (date(week_start_date, '+6 days') < ? OR week_start_date > ?)
    LIMIT 1`, [plan.weekStart, plan.weekStart, addIsoDays(plan.weekStart, 6)])[0];
  if (overlap) {
    throw new Error(`Week ${plan.weekStart} overlaps imported week ${String(overlap.week_start_date)} from ${String(overlap.source_file_name)}.`);
  }
  return {
    weekStart: plan.weekStart,
    commitmentCount: plan.commitments.length,
    sessionCount: plan.sessions.length,
    plannedMinutes: plan.commitments.reduce((total, item) => total + item.targetMinutes, 0),
  };
}

export function writeWeeklyPlan(db: Database, input: WeeklyNoteInput): WeeklyImportResult {
  const result = inspectWeeklyPlan(db, input);
  const plan = parseWeeklyPlan(db, input);
  const existing = queryRows(db, 'SELECT id FROM weekly_plans WHERE week_start_date = ?', [plan.weekStart])[0];
  let planId: number;
  if (existing) {
    planId = Number(existing.id);
    db.run('DELETE FROM weekly_commitments WHERE weekly_plan_id = ?', [planId]);
    db.run(`UPDATE weekly_plans SET
      source_file_name = ?, source_file_path = ?, source_checksum = ?,
      main_outcome = ?, important_deadline = ?, constraint_or_risk = ?, imported_at = CURRENT_TIMESTAMP
      WHERE id = ?`, [
      input.fileName, input.filePath, input.sourceChecksum,
      plan.mainOutcome, plan.importantDeadline, plan.constraintOrRisk, planId,
    ]);
  } else {
    db.run(`INSERT INTO weekly_plans (
      week_start_date, source_file_name, source_file_path, source_checksum,
      main_outcome, important_deadline, constraint_or_risk
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
    plan.weekStart, input.fileName, input.filePath, input.sourceChecksum,
    plan.mainOutcome, plan.importantDeadline, plan.constraintOrRisk,
    ]);
    planId = lastInsertId(db);
  }
  for (const item of plan.commitments) {
    db.run(`INSERT INTO weekly_commitments (
      weekly_plan_id, source_ordinal, target_minutes, engagement_id, engagement_raw, commitment_text
    ) VALUES (?, ?, ?, ?, ?, ?)`, [
      planId, item.ordinal, item.targetMinutes, item.engagementId, item.engagementRaw, item.commitmentText,
    ]);
  }

  return result;
}

function resolveWeeklyPlan(db: Database, selector: string): { id: number; weekStart: string } {
  const normalized = selector.trim();
  if (!normalized) throw new Error('Week selector cannot be empty.');
  const records = queryRows(db, 'SELECT id, week_start_date, source_file_name FROM weekly_plans');
  let matches: typeof records;
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    matches = records.filter((record) => String(record.week_start_date) === normalized);
  } else if (/^\d{4}-W\d{1,2}$/i.test(normalized)) {
    matches = records.filter((record) => String(record.source_file_name).replace(/\.md$/i, '').toLowerCase() === normalized.toLowerCase());
  } else if (/^W\d{1,2}$/i.test(normalized)) {
    const suffix = `-${normalized.toLowerCase()}`;
    matches = records.filter((record) => {
      const stem = String(record.source_file_name).replace(/\.md$/i, '').toLowerCase();
      return stem === normalized.toLowerCase() || stem.endsWith(suffix);
    });
  } else throw new Error('Use YYYY-MM-DD, WNN, or YYYY-WNN as the week selector.');
  if (matches.length === 0) throw new Error(`No imported weekly plan matches '${selector}'.`);
  if (matches.length > 1) throw new Error(`Week selector '${selector}' is ambiguous; use YYYY-WNN or the exact start date.`);
  return { id: Number(matches[0].id), weekStart: String(matches[0].week_start_date) };
}

function sessionRows(db: Database, planId: number): Map<string, string[]> {
  const records = queryRows(db, `SELECT date, start_time, end_time, original_cell_text
    FROM weekly_plan_sessions WHERE weekly_plan_id = ? ORDER BY date, start_time, id`, [planId]);
  const result = new Map<string, string[]>();
  for (const record of records) {
    const original = String(record.original_cell_text);
    const parts = original.split(';').map((part) => part.trim());
    if ((parts.length !== 2 && parts.length !== 3) || !parts[1]) {
      throw new Error(`Stored weekly session has invalid source text: '${original}'.`);
    }
    const date = String(record.date);
    const rows = result.get(date) ?? [];
    rows.push(`${String(record.start_time)}-${String(record.end_time)} | ${parts[0]} | ${parts[1]} |`);
    result.set(date, rows);
  }
  return result;
}

function sessionEntryLocation(text: string): { position: number; prefix: string; occupied: boolean } {
  const form = requireEhForm(text, 'daily', 'no EH Daily Form heading', 'missing #### END');
  const formText = text.slice(form.headingStart, form.endStart);
  const section = findFormSection(formText, 'Sessions');
  if (!section) throw new Error('no Sessions section');
  const sectionText = formText.slice(section.contentStart, section.contentEnd);
  const entries = findEntriesMarker(sectionText);
  if (!entries) throw new Error('Sessions section has no ENTRIES marker');
  const markerEnd = form.headingStart + section.contentStart + entries.end;
  const newline = /^(\r?\n)/.exec(text.slice(markerEnd))?.[0] ?? '';
  const position = markerEnd + newline.length;
  const prefix = newline ? '' : lineEndingFor(text);
  const sectionEnd = form.headingStart + section.contentEnd;
  const body = text.slice(position, sectionEnd);
  let insideComment = false;
  let occupied = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (insideComment) {
      if (line.includes('-->')) insideComment = false;
      continue;
    }
    if (line.startsWith('<!--')) {
      insideComment = !line.includes('-->');
      continue;
    }
    if (!line.startsWith('#') && !line.startsWith('>')) {
      occupied = true;
      break;
    }
  }
  return { position, prefix, occupied };
}

export function prepareWeeklyDailyNoteWrites(
  db: Database,
  selector: string,
  todayDate: string,
  notes: DailyNoteWriteInput[],
): WeeklyNoteWritePreview {
  assertSchemaV1(db);
  requireIsoDate(todayDate, 'Today');
  const plan = resolveWeeklyPlan(db, selector);
  const finalDate = addIsoDays(plan.weekStart, 6);
  const firstDate = todayDate > plan.weekStart ? todayDate : plan.weekStart;
  if (firstDate > finalDate) throw new Error(`Week ${plan.weekStart} has no current or future Daily Notes left to write.`);
  const relevantDates: string[] = [];
  for (let date = firstDate; date <= finalDate; date = addIsoDays(date, 1)) relevantDates.push(date);
  const byDate = new Map(notes.map((note) => [note.noteDate, note]));
  const missing = relevantDates.filter((date) => !byDate.has(date));
  if (missing.length > 0) {
    throw new Error(`Weekly-plan write aborted; create every relevant Daily Note first:\n  ${missing.map((date) => `${date}.md`).join('\n  ')}`);
  }
  const rowsByDate = sessionRows(db, plan.id);
  const prepared: PreparedDailyNoteWrite[] = [];
  const errors: string[] = [];
  for (const date of relevantDates) {
    const note = byDate.get(date)!;
    try {
      const location = sessionEntryLocation(note.sourceText);
      const rows = rowsByDate.get(date) ?? [];
      if (location.occupied) {
        prepared.push({ ...note, status: 'skipped-existing-sessions', sessionCount: 0, rows: [], updatedText: null });
      } else if (rows.length === 0) {
        prepared.push({ ...note, status: 'no-planned-sessions', sessionCount: 0, rows: [], updatedText: null });
      } else {
        const newline = note.sourceText.includes('\r\n') ? '\r\n' : '\n';
        const insertion = location.prefix + rows.join(newline) + newline;
        const updatedText = note.sourceText.slice(0, location.position) + insertion + note.sourceText.slice(location.position);
        prepared.push({ ...note, status: 'ready', sessionCount: rows.length, rows, updatedText });
      }
    } catch (error) {
      errors.push(`${note.fileName}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (errors.length > 0) {
    throw new Error(`Weekly-plan write aborted; these Daily Notes do not have a writable Sessions ENTRIES section:\n  ${errors.join('\n  ')}`);
  }
  return {
    selector,
    weekStart: plan.weekStart,
    relevantDayCount: relevantDates.length,
    writableNoteCount: prepared.filter((note) => note.status === 'ready').length,
    skippedNoteCount: prepared.filter((note) => note.status === 'skipped-existing-sessions').length,
    writtenSessionCount: prepared.reduce((total, note) => total + note.sessionCount, 0),
    notes: prepared,
  };
}
