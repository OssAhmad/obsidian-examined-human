import assert from 'node:assert/strict';
import test from 'node:test';
import '../../test-support/plugin-module-hooks.mjs';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { buildDailyForm, buildEhForm } from '../../test-support/forms.mjs';
import { querySessions } from '../examined-human-query.ts';
import { inspectDailyNote, reviewDailyNote, writeHistoricalDailyNote } from '../logger/daily-note.ts';
import { inspectWeeklyPlan } from '../logger/legacy/weekly.ts';
import { queryWeeklyReview } from './weekly-review.ts';
import { saveDailyDraft } from '../logger/daily-direct.ts';
import { queryRows } from './sql.ts';
const { createSessionElement } = await import('../calendar/session-element.ts');
const { editableSessionTarget } = await import('../calendar/calendar-grid.ts');

const date = '2026-11-14';
const today = '2026-11-15';
const weekStartDate = '2026-11-09';
const weekEndDate = today;

function fixture() {
  const db = createSchemaV1Database();
  db.run(`
    INSERT INTO engagements (id, name, type_id)
      SELECT 1, 'Mathematics', id FROM engagement_types WHERE code = 'course';
    INSERT INTO engagement_aliases (engagement_id, alias) VALUES (1, 'Math');
    INSERT INTO accounts (id, name, currency) VALUES (1, 'Cash', 'USD');
    INSERT INTO foods (name, calories_kcal_per_100g, protein_g_per_100g, carbs_g_per_100g,
      fat_g_per_100g, salt_g_per_100g) VALUES ('Rice', 200, 5, 40, 1, 0);
  `);
  return db;
}

function daily(noteDate = date) {
  return buildDailyForm({ date: noteDate, sections: [
    { name: 'Daily Metrics', lines: ['mood: 8', 'notes: Review these sessions'] },
    { name: 'Sessions', entries: true, lines: [
      '09:00-17:00 | Math | practice problems',
      'broken row',
      '99:00-18:00 | Math | invalid time',
      '18:00-19:00 | nonexistent | Math | invalid type',
      '19:00-20:00 | Unknown engagement | unresolved',
    ] },
    { name: 'Meals', lines: ['###### Lunch', 'ENTRIES:', 'Rice | 150', 'Unknown food | 99'] },
    { name: 'Transactions', entries: true, lines: ['-2 | Cash | Math | notebook', '-3 | Missing account | Math | excluded'] },
  ] });
}

test('Calendar opens the real editor row for a legacy replacement and keeps its notes and type',()=>{
  const db=fixture();
  try{
    db.run("INSERT INTO sessions(engagement_id,date,start_time,end_time,duration_minutes,notes) VALUES(1,?,'09:00','10:00',60,?)",
      [date,'Legacy\nnotes']);
    const [{id}]=queryRows(db,'SELECT id FROM sessions');
    saveDailyDraft(db,{date,today,section:'Sessions',key:String(id),line:'09:00-10:30 | Math | edited notes',
      thresholds:{mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0}});
    db.run('UPDATE eh_daily_draft_rows SET id=99 WHERE date=?',[date]);
    const {events}=querySessions(db,date,date,today);
    assert.equal(events.length,1);
    assert.equal(events[0].notes,'edited notes');
    assert.equal(events[0].engagementType,'course');
    assert.deepEqual(editableSessionTarget(events[0]),{rowKey:String(id)});
  }finally{db.close();}
});

test('Calendar prefers a saved SQLite draft to an available legacy note for the same day',()=>{
  const db=fixture();
  try{
    saveDailyDraft(db,{date,today,section:'Sessions',line:'07:00-07:30 | Math | saved draft',
      thresholds:{mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0}});
    const result=querySessions(db,date,date,today,true,new Map([[date,daily()]]));
    assert.deepEqual(result.events.map(event=>event.notes),['saved draft']);
    assert.equal(result.dayStates[date].lifecycleState,'draft');
  }finally{db.close();}
});

test('partial Daily review uses valid rows and leaves strict inspection and import blocked', () => {
  const db = fixture();
  try {
    const input = { noteDate: date, todayDate: today, fileName: 'day.md', filePath: 'day.md',
      sourceText: daily(), sourceChecksum: 'source', pluginVersion: 'test',
      nutritionThresholds: { mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 500, minimumProteinG: 0 } };
    const before = db.export();
    assert.equal(inspectDailyNote(db, input).ready, false);
    assert.throws(() => writeHistoricalDailyNote(db, input), /Invalid session row/);
    db.run('PRAGMA query_only = ON');
    const result = reviewDailyNote(db, input);
    assert.equal(result.ready, false);
    assert.deepEqual(result.preview.sessions.map(row => [row.engagement, row.duration_minutes]), [['Mathematics', 480]]);
    assert.deepEqual(result.preview.transactions.map(row => row.amount), [-2]);
    assert.deepEqual(result.preview.meals.map(row => row.food), ['Rice']);
    assert.equal(result.preview.daily_metrics.calories, 300);
    assert.equal('dieted' in result.preview.daily_metrics, false);
    assert.equal('fasted' in result.preview.daily_metrics, false);
    assert.equal(result.preview.daily_metrics.mood, null);
    assert.equal(result.preview.daily_metrics.studied, 1);
    assert.deepEqual(db.export(), before);
  } finally { db.close(); }
});

test('Calendar keeps overdue and future valid staged rows with imported-date precedence', () => {
  const db = fixture();
  try {
    const future = '2026-11-16';
    const pending = new Map([[date, daily()], [future, daily(future)]]);
    const read = () => querySessions(db, date, future, today, true, pending);
    assert.deepEqual(read().events.map(row => [row.date, row.durationMinutes, row.pendingReview]), [[date, 480, true],[future,480,true]]);
    assert.equal(read().dayStates[date].overdue, true);
    db.run("INSERT INTO imported_notes (note_date, file_name, file_path) VALUES (?, 'day.md', 'day.md')", [date]);
    assert.deepEqual(read().events.map(row=>row.date),[future], 'an imported date with zero sessions stays empty');
    db.run("INSERT INTO sessions (engagement_id,date,start_time,end_time,duration_minutes) VALUES (1,?, '10:00','11:00',60)", [date]);
    assert.deepEqual(read().events.map(row => [row.durationMinutes, row.sourceKind]), [[60, 'actual'],[480,'planned']]);
  } finally { db.close(); }
});

test('weekly review adds valid unimported math time to imported time for both pending and stored goals', () => {
  const db = fixture();
  try {
    db.run(`
      INSERT INTO sessions (engagement_id,date,start_time,end_time,duration_minutes)
        VALUES (1, '2026-11-13', '10:00','11:00',60);
      INSERT INTO weekly_plans (id,week_start_date,source_file_name,source_file_path,source_checksum)
        VALUES (1,'2026-11-09','week.md','week.md','week');
      INSERT INTO weekly_commitments (weekly_plan_id,source_ordinal,target_minutes,engagement_id,engagement_raw,commitment_text)
        VALUES (1,1,360,1,'Math','Practice problems');
    `);
    const text = buildEhForm('weekly', { fields: { 'start date': weekStartDate, 'end date': weekEndDate },
      sections: [{ name: 'Commitments', lines: ['- 6 | Math | Practice problems', '- broken commitment'] }] });
    const input = { weekStartDate, weekEndDate, today, pendingDays: new Map([[date, daily()]]) };
    assert.throws(() => inspectWeeklyPlan(db, { ...input, sourceText: text }), /Invalid weekly expected-time entry/);
    for (const pendingPlan of [undefined, { text, fileName: 'week.md' }]) {
      const result = queryWeeklyReview(db, { ...input, pendingPlan });
      assert.deepEqual(result.commitments.map(row => [row.engagementName, row.targetMinutes, row.actualMinutes, row.pendingMinutes]),
        [['Mathematics', 360, 540, 480]]);
    }
    db.run("INSERT INTO imported_notes (note_date, file_name, file_path) VALUES (?, 'day.md', 'day.md')", [date]);
    assert.equal(queryWeeklyReview(db, input).commitments[0].actualMinutes, 60);
  } finally { db.close(); }
});

test('today prefers forgiving Daily rows over stale estimates and retired Weekly slots', () => {
  const db = fixture();
  try {
    db.run(`
      INSERT INTO note_sources (id,note_date,file_name,file_path,content_checksum,lifecycle_state,parse_status)
        VALUES (1,'2026-11-15','day.md','day.md','stale','active','ok');
      INSERT INTO planned_sessions
        (source_note_id,source_ordinal,date,start_time,end_time,duration_minutes,time_is_estimated,session_type_raw,engagement_raw)
        VALUES (1,1,'2026-11-15','07:00','08:00',60,1,'','Math');
      INSERT INTO weekly_plans (id,week_start_date,source_file_name,source_file_path,source_checksum)
        VALUES (1,'2026-11-09','week.md','week.md','week');
    `);
    db.run(`
      INSERT INTO weekly_plan_sessions
        (weekly_plan_id,date,start_time,end_time,duration_minutes,engagement_id,original_cell_text,source_row,source_column_start,source_column_end)
        VALUES (1,'2026-11-15','10:00','11:00',60,1,'Math',1,1,2),
               (1,'2026-11-15','20:00','21:00',60,1,'Math',1,2,3);
    `);
    const result = querySessions(db, today, today, today, true, new Map([[today, daily(today)]]));
    assert.deepEqual(result.events.map(row => [row.startMinutes, row.planningSource]),
      [[540, 'daily-note']]);
  } finally { db.close(); }
});

test('future planned sessions preserve notes and surface them on Calendar cards and tooltips', () => {
  const db = fixture();
  const prevCreateEl = globalThis.createEl;
  const prevCreateSpan = globalThis.createSpan;
  globalThis.createEl = (tag, options) => new TestElement(tag, options);
  globalThis.createSpan = (options) => new TestElement('span', options);
  try {
    const future = '2026-11-20';
    const noteText = 'Bring formula sheet and solve exercises 1-5';
    const futureForm = buildDailyForm({
      date: future,
      sections: [{ name: 'Sessions', entries: true, lines: [`09:00-10:00 | Math | ${noteText}`] }],
    });
    const result = querySessions(db, future, future, today, true, new Map([[future, futureForm]]));
    assert.equal(result.events.length, 1);
    const [plannedEvent] = result.events;
    assert.equal(plannedEvent.sourceKind, 'planned');
    assert.equal(plannedEvent.notes, noteText);

    const positioned = { event: plannedEvent, spans: [] };
    const tallCard = createSessionElement({}, positioned, { startMinutes: 540, durationMinutes: 60, stacked: false }, 1.15, {});
    assert.equal(tallCard.title, undefined, 'session card omits HTML title so only Obsidian blue pop-up renders');
    assert.match(tallCard.attributes['aria-label'], /Notes: Bring formula sheet and solve exercises 1-5/);
    assert.equal(tallCard.all().some(el => el.className.includes('examined-human-event-note') && el.textContent === noteText), true);

    const shortCard = createSessionElement({}, positioned, { startMinutes: 540, durationMinutes: 20, stacked: false }, 1.15, {});
    assert.equal(shortCard.title, undefined);
    assert.match(shortCard.attributes['aria-label'], /Notes: Bring formula sheet and solve exercises 1-5/);
    assert.equal(shortCard.all().some(el => el.className.includes('examined-human-event-note-badge')), true);
  } finally {
    globalThis.createEl = prevCreateEl;
    globalThis.createSpan = prevCreateSpan;
    db.close();
  }
});
