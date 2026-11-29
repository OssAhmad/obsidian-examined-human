import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { invalidRowsFromErrors } from '../forms/row-diagnostics.ts';
import { replacementDatabase, replacementInput } from '../../test-support/daily-reimport.mjs';
import { inspectDailyNote, writeHistoricalDailyNote } from './daily-note.ts';
import { inspectWeeklyPlan, writeWeeklyPlan } from './legacy/weekly.ts';

test('Daily validation reports every bad row across sections at its original CRLF line number', () => {
  const db = replacementDatabase();
  try {
    const input = replacementInput();
    const badLines = [
      'mood: 9', 'bad session row', 'bad session row', '99:00-10:00 | Practice | bad time',
      'Unknown food | 100', 'Rice | huge',
      'bad amount | Unknown account | Unknown engagement | broken',
      ' | Cash | Practice | blank amount', 'USD | -1',
      'Unknown exercise | [wrong] | test', 'Practice | Missing owner | Count | 1 | nope',
      '25:00 | Missing medication | 1 | example', '11:00 | Missing symptom | example',
      'UNKNOWN_COMMAND | a', 'ANOTHER_COMMAND | b',
    ];
    input.sourceText = [
      'Journal preface', '', '<!-- EH LOGGER FEEDBACK START -->', 'Previous feedback',
      '<!-- EH LOGGER FEEDBACK END -->', '', '#### EH Daily Form', `date: ${input.noteDate}`,
      '##### Daily Metrics', badLines[0], '##### Sessions', 'ENTRIES:', ...badLines.slice(1, 4),
      '##### Meals', '###### Lunch', 'ENTRIES:', ...badLines.slice(4, 6),
      '##### Financial', '###### Transactions', 'ENTRIES:', ...badLines.slice(6, 8),
      '###### Valuation Rates', 'ENTRIES:', badLines[8],
      '##### Exercise Details', 'ENTRIES:', badLines[9], '##### Milestones', 'ENTRIES:', badLines[10],
      '##### Medical', '###### Medication', 'ENTRIES:', badLines[11], '###### Symptoms', 'ENTRIES:', badLines[12],
      '##### Admin Events', 'ENTRIES:', ...badLines.slice(13), '#### END',
    ].join('\r\n');
    const before = db.export();
    const inspection = inspectDailyNote(db, input);
    assert.equal(inspection.ready, false);
    const rejected = invalidRowsFromErrors(inspection.errors);
    assert.deepEqual(rejected.map(row => row.text), badLines);
    for (const row of rejected) assert.equal(input.sourceText.split('\r\n')[row.line - 1], row.text);
    assert.ok(rejected.find(row => row.text.startsWith('bad amount')).errors.length >= 3);
    assert.throws(() => writeHistoricalDailyNote(db, input), /Invalid session row/);
    assert.deepEqual(db.export(), before);
  } finally { db.close(); }
});

test('Weekly validation reports expected-time errors and ignores retired grid rows', () => {
  const db = replacementDatabase();
  try {
    const sourceText = [
      '# Journal', '#### EH Weekly Form', 'start date: 2026-11-14', 'end date: 2026-11-20',
      '##### Commitments', '- invalid commitment', '- nope | Practice | target',
      '| Day | invalid interval | 10:00-11:00 |', '| --- | --- | --- |',
      '| Saturday | broken cell | ; Unresolved |', '| Sunday | ; Unresolved | broken cell |',
      '| Monday | | |', '| Tuesday | | |', '| Wednesday | | |', '| Thursday | | |', '| Friday | | |',
      '#### END',
    ].join('\n');
    const input = { weekStartDate: '2026-11-14', filePath: 'week.md', fileName: 'week.md', sourceChecksum: 'test', sourceText };
    assert.throws(() => inspectWeeklyPlan(db, input), error => {
      const rows = invalidRowsFromErrors(error.message.split('\n\n'));
      assert.deepEqual(rows.map(row => row.line), [6, 7]);
      return true;
    });
    assert.throws(() => writeWeeklyPlan(db, input), /Line 7 \[Expected time per engagement\]/);
    assert.equal(db.exec('SELECT COUNT(*) FROM weekly_plans')[0].values[0][0], 0);
  } finally { db.close(); }
});

test('the notes command prints machine-readable locations and continues past a failed note', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'eh-row-diagnostics-'));
  const db = replacementDatabase();
  const database = join(directory, 'EH.db');
  const invalid = join(directory, 'Journal entry.md');
  const valid = join(directory, 'Another entry.md');
  try {
    const snapshot = db.export();
    const input = replacementInput();
    await writeFile(database, snapshot);
    await writeFile(invalid, `Preface\n${input.sourceText.replace('##### Sessions\nENTRIES:', '##### Sessions\nENTRIES:\nbad session row')}`);
    await writeFile(valid, input.sourceText);
    const script = fileURLToPath(new URL('../../scripts/validate-native-notes.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [script, database, invalid, valid], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(run.status, 1, run.stderr);
    const [blocked, ready] = JSON.parse(run.stdout);
    assert.equal(blocked.notePath, invalid);
    assert.equal(blocked.noteDate, input.noteDate);
    assert.equal(blocked.ready, false);
    assert.equal(blocked.invalidRows[0].text, 'bad session row');
    assert.equal(ready.ready, true);
  } finally {
    db.close();
    await Promise.all([database, invalid, valid].map(path => rm(path, { force: true })));
    await rmdir(directory);
  }
});
