import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { buildDailyForm } from '../../test-support/forms.mjs';
import { checkPeriods, parseChecks } from './rules.ts';
import { queryChecks, recordImportedCheckResults, storeChecks, writeManualResult } from './model.ts';

const date = '2026-11-21';

function fixture() {
  const db = createSchemaV1Database();
  db.run(`INSERT INTO engagements (id,name,type_id) SELECT 1,'Practice',id FROM engagement_types WHERE code='practice';
    INSERT INTO engagement_aliases (engagement_id,alias) VALUES (1,'Practice alias');
    INSERT INTO accounts (id,name,currency) VALUES (1,'Cash','TOMAN');
    INSERT INTO medications (id,name,unit) VALUES (1,'Example tablet','tablet');`);
  storeChecks(db, {
    path: 'Practices.md', name: 'Practice', engagements: ['Practice alias'],
    text: `#### EH Checks
Practice time | daily | ${date} | | minutes >= 60 @ 12:00-20:00
Spending | daily | ${date} | | spend TOMAN < 500
Evening log | daily | ${date} | | medication Example tablet >= 1 @ 18:00-22:00
Reflect | weekly | ${date} | | manual`,
  });
  return db;
}

test('cadences clip first and last periods to the rule dates', () => {
  const [rule] = parseChecks('#### EH Checks\nRead | seasonal | 2026-11-21 | 2027-04-04 | sessions >= 2');
  assert.deepEqual(checkPeriods(rule, '2026-12-27', '2027-06-01'), [
    { start: '2026-11-21', end: '2026-12-31' },
    { start: '2027-01-01', end: '2027-03-31' },
    { start: '2027-04-01', end: '2027-04-04' },
  ]);
  assert.throws(() => parseChecks('#### EH Checks\nX | daily | 2026-02-30 | | manual'), /Line 2/);
});

test('check evidence uses forgiving drafts, clips overlapping minutes, advances deadlines, and honors empty receipts', () => {
  const db = fixture();
  try {
    const draft = buildDailyForm({ date, sections: [
      { name: 'Sessions', entries: true, lines: ['11:30-12:30 | Practice | early', '12:15-12:45 | Practice | overlap', 'broken'] },
      { name: 'Transactions', entries: true, lines: ['-400 | Cash | Practice | snack', 'bad transaction'] },
      { name: 'Medication', entries: true, lines: ['19:30 | Example tablet | 1 | taken'] },
    ] });
    const pending = new Map([[date, draft]]);
    const data = queryChecks(db, { date, minute: 19 * 60 }, date, date, pending);
    const periods = cards => cards.map(card => [card.name, card.periods[0].state, card.periods[0].observed]);
    assert.deepEqual(periods(data.cards), [
      ['Practice time', 'open', 45], ['Spending', 'open', 400], ['Evening log', 'open', 0], ['Reflect', 'open', 0],
    ]);
    assert.deepEqual(periods(data.atMinute(20 * 60)), [
      ['Practice time', 'failed', 45], ['Spending', 'open', 400], ['Evening log', 'passed', 1], ['Reflect', 'open', 0],
    ]);
    assert.equal(data.cards[0].periods[0].draft, true);
    db.run("INSERT INTO imported_notes (note_date,file_name,file_path) VALUES (?, 'day.md','day.md')", [date]);
    const stored = queryChecks(db, { date, minute: 20 * 60 }, date, date, pending);
    assert.equal(stored.cards[0].periods[0].observed, 0);
    assert.equal(stored.cards[0].periods[0].draft, false);
  } finally { db.close(); }
});

test('automatic and manual results persist by period and reconcile after canonical evidence is replaced', () => {
  const db = fixture();
  try {
    const clock = { date: '2026-11-22', minute: 60 };
    db.run("INSERT INTO imported_notes (note_date,file_name,file_path) VALUES (?, 'day.md','day.md')", [date]);
    db.run("INSERT INTO sessions (engagement_id,date,start_time,end_time,duration_minutes) VALUES (1,?, '12:00','13:30',90)", [date]);
    recordImportedCheckResults(db, date, clock);
    const report = queryChecks(db, clock, date, date);
    assert.deepEqual(report.cards.slice(0, 3).map(card => [card.periods[0].state, card.periods[0].recorded]),
      [['passed', true], ['passed', true], ['failed', true]]);
    writeManualResult(db, report.cards[3].id, date, true, clock);
    assert.equal(queryChecks(db, clock, date, date).cards[3].periods[0].state, 'passed');
    db.run('DELETE FROM sessions WHERE date = ?', [date]);
    recordImportedCheckResults(db, date, clock);
    assert.equal(queryChecks(db, clock, date, date).cards[0].periods[0].state, 'failed');
    assert.equal(db.exec('PRAGMA foreign_key_check').length, 0);
  } finally { db.close(); }
});

test('a compound medication check requires a logged intake in each listed window', () => {
  const db = fixture();
  try {
    storeChecks(db, { path: 'Two windows.md', name: 'Routine', engagements: ['Practice'], text:
      `#### EH Checks\nDaily log | daily | ${date} | | medication Example tablet >= 1 @ 06:00-10:00 + 18:00-22:00` });
    db.run('INSERT INTO daily_metrics (date) VALUES (?)', [date]);
    db.run("INSERT INTO daily_health (date,medication_state,symptoms_state) VALUES (?, 'recorded','unrecorded')", [date]);
    const insert = (time, ordinal) => db.run(`INSERT INTO medication_intakes
      (date,time,medication_id,amount,unit_at_time,notes,source_ordinal) VALUES (?,?,1,1,'tablet','',?)`, [date,time,ordinal]);
    insert('07:00', 1);
    insert('08:00', 2);
    const result = () => queryChecks(db, { date, minute: 22 * 60 }, date, date)
      .cards.find(card => card.name === 'Daily log').periods[0];
    assert.equal(result().state, 'failed');
    insert('19:00', 3);
    assert.equal(result().state, 'passed');
  } finally { db.close(); }
});
