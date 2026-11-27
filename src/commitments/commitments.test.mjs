import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { buildDailyForm } from '../../test-support/forms.mjs';
import { ehFormFrontmatterStatus, shouldDiscoverEhFormFile } from '../form-status.ts';
import { queryCommitmentEvidence } from '../read-models/commitments.ts';
import { commitmentPeriods, commitmentWeekStart, isCommitmentNote, parseCommitment } from './rules.ts';
const { TFile } = await import('obsidian');
const { setManualCompletion } = await import('./sources.ts');

const saturday = '2026-11-14';
const friday = '2026-11-20';
const today = '2026-11-18';
const base = { 'EH Form': 'Commitment', commitment_schedule: 'daily', commitment_start: saturday };
const manual = { ...base, commitment_mode: 'manual' };
const time = { ...base, commitment_mode: 'time', commitment_minutes: 50, commitment_engagements: ['Math', 'Mathematics', 'Stats'] };
const parse = (properties) => parseCommitment(properties, 'Example.md', 'Example');

test('rules validate independently of importable forms and use the EH Saturday week', () => {
  assert.equal(isCommitmentNote({ 'eh form': ' COMMITMENT ' }), true);
  assert.equal(shouldDiscoverEhFormFile(ehFormFrontmatterStatus(base), 'journal-folder', true), false);
  assert.equal(commitmentWeekStart(today), saturday);
  assert.equal(commitmentWeekStart('2026-11-21'), '2026-11-21');
  assert.throws(() => parse({ ...time, commitment_start: '2026-02-30' }), /valid start/);
  assert.throws(() => parse({ ...time, commitment_engagements: [' '] }), /nonempty/);
  assert.throws(() => parse({ ...time, commitment_schedule: 'once' }), /manual checkoff/);
  assert.throws(() => parse({ ...manual, commitment_schedule: 'weekly', commitment_completed: [today] }), /Saturday/);

  const daily = parse({ ...manual, commitment_weekdays: ['mon', 'wed', 'fri'],
    commitment_completed: ['2026-11-16'], commitment_end: '2026-11-19' });
  assert.deepEqual(commitmentPeriods(daily, saturday, friday, today).map(({ key, state }) => [key, state]),
    [['2026-11-16', 'done'], [today, 'open']]);
  const partialWeek = parse({ ...manual, commitment_start: today, commitment_schedule: 'weekly' });
  assert.deepEqual(commitmentPeriods(partialWeek, saturday, friday, today),
    [{ key: saturday, start: today, end: friday, state: 'open', recorded: 0, draft: 0 }]);
});

test('linked time combines engagements and aliases once and keeps provisional evidence separate', () => {
  const db = createSchemaV1Database();
  try {
    db.run(`
      INSERT INTO engagements (id, name, type_id)
        SELECT 1, 'Mathematics', id FROM engagement_types WHERE code = 'course';
      INSERT INTO engagements (id, name, type_id)
        SELECT 2, 'Stats', id FROM engagement_types WHERE code = 'course';
      INSERT INTO engagement_aliases (engagement_id, alias) VALUES (1, 'Math');
      INSERT INTO sessions (engagement_id, date, start_time, end_time, duration_minutes)
        VALUES (1, '2026-11-14', '10:00', '10:30', 30), (2, '2026-11-14', '10:30', '10:45', 15);
      INSERT INTO imported_notes (note_date, file_name, file_path)
        VALUES ('2026-11-15', 'day.md', 'day.md');
    `);
    const daily = date => buildDailyForm({ date, sections: [{ name: 'Sessions', entries: true,
      lines: ['10:00-10:30 | Math | draft', 'broken', '10:30-11:00 | Stats | draft'] }] });
    const pendingDays = new Map(['2026-11-14', '2026-11-15', '2026-11-16', '2026-11-20'].map(date => [date, daily(date)]));
    const weekly = parse({ ...time, commitment_schedule: 'weekly' });
    const unresolved = { ...parse({ ...time, commitment_engagements: ['Math', 'Missing'] }), path: 'Missing.md' };
    db.run('PRAGMA query_only = ON');
    const results = queryCommitmentEvidence(db, { start: saturday, end: today, commitments: [weekly, unresolved], pendingDays });
    const evidence = results.get(weekly.path);
    assert.deepEqual([...evidence.recorded], [[saturday, 45]]);
    assert.deepEqual([...evidence.draft], [['2026-11-16', 60]], 'receipts, stored days and future drafts are excluded');
    assert.deepEqual(commitmentPeriods(weekly, saturday, friday, today, evidence),
      [{ key: saturday, start: saturday, end: friday, state: 'draft', recorded: 45, draft: 60 }]);
    assert.match(results.get(unresolved.path).error, /Unknown engagement/);
  } finally { db.close(); }
});

test('manual checkoff edits only the requested period in the latest note', async () => {
  const file = new TFile('Example.md');
  const properties = { ...manual, commitment_schedule: 'weekly', commitment_completed: ['2026-11-07'],
    commitment_start: '2026-11-07', unrelated: 'keep' };
  const stale = parse({ ...properties, commitment_completed: [] });
  const app = {
    vault: { getAbstractFileByPath: () => file },
    fileManager: { async processFrontMatter(_file, callback) { callback(properties); } },
  };
  await setManualCompletion(app, stale, saturday, true, today);
  assert.deepEqual(properties.commitment_completed, ['2026-11-07', saturday]);
  assert.equal(properties.unrelated, 'keep');
  await setManualCompletion(app, stale, saturday, false, today);
  assert.deepEqual(properties.commitment_completed, ['2026-11-07']);
  await assert.rejects(setManualCompletion(app, stale, '2026-11-21', true, today), /period is unavailable/);
  properties.commitment_end = '2026-11-19';
  await assert.rejects(setManualCompletion(app, stale, saturday, true, today), /changed/);
});
