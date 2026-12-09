import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database, SQL } from '../../test-support/database.mjs';
import { querySessions } from '../examined-human-query.ts';
import { inspectDailyNote, serializeExerciseNotes, writeHistoricalDailyNote } from './daily-note.ts';
import { queryMealComponentState, writeMealInspection } from './meal-import.ts';
import { inspectMeals } from './meals.ts';
import { inspectPlannedNote, syncPlanningDate, syncPlanningNotes } from './planning.ts';
import {
  inspectWeeklyPlan,
  writeWeeklyPlan,
} from './legacy/weekly.ts';

function database() {
  const db = createSchemaV1Database();
  db.run(`
    INSERT INTO engagements (name, type_id, status_id)
    SELECT 'Project Alpha', et.id, es.id
    FROM engagement_types et, engagement_statuses es
    WHERE et.code = 'course' AND es.code = 'active';
    INSERT INTO engagement_aliases (engagement_id, alias)
    SELECT id, 'Alpha spending' FROM engagements WHERE name = 'Project Alpha';
    INSERT INTO accounts (name, type) VALUES ('Cash', 'cash');
    INSERT INTO exercises (name, category) VALUES ('Run', 'endurance');
    INSERT INTO foods (
      name, calories_kcal_per_100g, protein_g_per_100g, carbs_g_per_100g,
      fat_g_per_100g, salt_g_per_100g, fiber_g_per_100g, cholesterol_mg_per_100g
    ) VALUES
      ('Eggs', 300, 25, 0, 20, 1, 0, 0),
      ('Rice', 600, 15, 100, 3, 1, 2, 0),
      ('Chicken', 550, 60, 0, 20, 1, 0, 90),
      ('Chocolate', 550, 0, 60, 30, 1, 4, 0);
  `);
  return db;
}

const thresholds = {
  mealCalorieLimitKcal: 700,
  dailyCalorieLimitKcal: 1850,
  minimumProteinG: 90,
};

function dailyNote(date = '2026-08-20') {
  return `#### EH Daily Form
date: ${date}

##### Daily Metrics
mood: 1
energy: 2
stress: -1
weight_kg: 80
sleep_hours: 7.5
calories: 2000
protein_g: 100
fasted: 0
dieted: 1

##### Sessions
ENTRIES:
07:00-08:00 | exercise | Project Alpha | morning run
09:00-10:30 |  | Project Alpha | reading

##### Meals
###### Breakfast
is_leisure: 0
ENTRIES:
Eggs | 100

###### Lunch
is_leisure: 0
ENTRIES:
Rice | 100

###### Dinner
is_leisure: 0
ENTRIES:
Chicken | 100

###### Snacks
is_leisure: 0
ENTRIES:
Chocolate | 100

##### Transactions
ENTRIES:
12.5 | Cash | Alpha spending | lunch

##### Exercise Details
ENTRIES:
Run | [30min, 5km] | easy

##### Milestones
ENTRIES:
Project Alpha | First run | distance_km | 5 | 07:00-08:00

##### Stoicism
score: 4
notes: calm

##### Admin Events
ENTRIES:
ACCOUNT_ALIAS | Cash | Wallet

##### Valuation Rates
ENTRIES:
USD | 1
Apartment | 2300000

#### END`;
}

test('native historical validation and import cover every Daily Note component', () => {
  const db = database();
  const input = {
    noteDate: '2026-08-20',
    todayDate: '2026-08-21',
    fileName: '2026-08-20.md',
    filePath: 'Oss Ahmad Journal/2026/daily/2026-08-20.md',
    sourceText: dailyNote(),
    sourceChecksum: 'checksum-daily',
    pluginVersion: '0.8.5',
    nutritionThresholds: thresholds,
  };
  const inspectionDb = new SQL.Database(db.export());
  const inspection = inspectDailyNote(inspectionDb, input);
  inspectionDb.close();
  assert.equal(inspection.ready, true);
  assert.equal(inspection.completeness.session_count, 2);
  assert.equal(inspection.mealInspection.leisureMeals, 2);
  assert.equal(inspection.preview.transactions[0].engagement, 'Project Alpha');
  assert.equal(inspection.preview.transactions[0].engagement_raw, 'Alpha spending');
  assert.equal(inspection.preview.transactions[0].engagement_id, 1);
  assert.deepEqual(inspection.preview.valuationRates, [{ unit: 'USD', value: 1 }, { unit: 'Apartment', value: 2300000 }]);

  const result = writeHistoricalDailyNote(db, input);
  assert.equal(result.sessionCount, 2);
  assert.equal(result.exerciseSetCount, 1);
  assert.equal(result.valuationRateCount, 2);
  assert.equal(db.exec('SELECT COUNT(*) FROM imported_notes')[0].values[0][0], 1);
  assert.equal(db.exec('SELECT dieted FROM daily_metrics')[0].values[0][0], 0);
  assert.equal(db.exec('SELECT COUNT(*) FROM account_aliases')[0].values[0][0], 1);
  assert.equal(String(db.exec('SELECT category FROM transactions')[0].values[0][0]), '1');
  assert.equal(db.exec('SELECT COUNT(*) FROM engagement_measurements')[0].values[0][0], 1);
  assert.deepEqual(db.exec('SELECT unit_key, value FROM valuation_rates ORDER BY source_ordinal')[0].values, [['USD', 1], ['APARTMENT', 2300000]]);
  assert.deepEqual(db.exec('SELECT session_type_id FROM sessions ORDER BY id')[0].values, [[3], [null]]);
  assert.throws(() => writeHistoricalDailyNote(db, input), /already represented/);
  db.close();
});

test('current forms omit retired daily flags without inventing false observations', () => {
  const db = database();
  try {
    const input = {
      noteDate: '2026-08-20', todayDate: '2026-08-21', fileName: 'day.md', filePath: 'day.md',
      sourceText: dailyNote().replace(/^fasted:.*\n|^dieted:.*\n/gm, ''),
      sourceChecksum: 'current', pluginVersion: 'test',
      nutritionThresholds: { mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 0, minimumProteinG: 0 },
    };
    const preview = inspectDailyNote(db, input);
    assert.equal(preview.ready, true);
    assert.equal('fasted' in preview.preview.daily_metrics, false);
    assert.equal('dieted' in preview.preview.daily_metrics, false);
    assert.ok(!preview.completeness.missing_daily_metrics.includes('fasted'));
    assert.ok(!preview.completeness.missing_daily_metrics.includes('dieted'));
    writeHistoricalDailyNote(db, input);
    assert.deepEqual(db.exec('SELECT fasted, dieted FROM daily_metrics')[0].values, [[null, null]]);
  } finally { db.close(); }
});

test('today is previewable but only yesterday can finalize calculated nutrition, activity, and sleep', () => {
  const db = database();
  db.run(`
    INSERT INTO engagements (name, type_id, status_id)
    SELECT 'Sleep', et.id, es.id
    FROM engagement_types et, engagement_statuses es
    WHERE et.code = 'maintenance' AND es.code = 'active';
    INSERT INTO sessions (engagement_id, date, start_time, end_time, duration_minutes, notes)
    SELECT id, '2026-08-19', '22:00', '23:59', 119, 'first sleep segment'
    FROM engagements WHERE name = 'Sleep';
  `);
  const sourceText = dailyNote().replace(
    '07:00-08:00 | exercise | Project Alpha | morning run',
    '00:00-07:00 |  | Sleep | second sleep segment\n07:00-08:00 | exercise | Project Alpha | morning run\n19:00-20:00 |  | Sleep | belongs to the next assessment window',
  );
  const input = {
    noteDate: '2026-08-20', todayDate: '2026-08-20', fileName: '2026-08-20.md',
    filePath: 'Journal/2026-08-20.md', sourceText, sourceChecksum: 'today-import',
    pluginVersion: '0.9.6', nutritionThresholds: thresholds, sleepDayBoundaryHour: 18,
  };
  const inspection = inspectDailyNote(db, input);
  assert.equal(inspection.ready, true, inspection.errors.join('\n'));
  assert.equal(inspection.preview.daily_metrics.sleep_hours, 9);
  assert.equal(inspection.preview.daily_metrics.calories, 2000);
  assert.equal(inspection.preview.daily_metrics.protein_g, 100);
  assert.equal(inspection.preview.daily_metrics.studied, 1);
  assert.equal(inspection.preview.daily_metrics.worked, 0);
  assert.equal(inspection.preview.daily_metrics.exercised, 1);
  assert.throws(() => writeHistoricalDailyNote(db, input), /Today and future Daily Forms/);
  writeHistoricalDailyNote(db, { ...input, todayDate: '2026-08-21' });
  assert.deepEqual(db.exec(`
    SELECT sleep_hours, calories, protein_g, studied, worked, exercised
    FROM daily_metrics WHERE date = '2026-08-20'
  `)[0].values[0], [9, 2000, 100, 1, 0, 1]);
  db.close();
});

test('canonical Daily import refuses future dates', () => {
  const db = database();
  const input = {
    noteDate: '2026-08-21', todayDate: '2026-08-20', fileName: '2026-08-21.md',
    filePath: 'Journal/2026-08-21.md', sourceText: dailyNote('2026-08-21'),
    sourceChecksum: 'future-import', pluginVersion: '0.9.4', nutritionThresholds: thresholds,
  };
  assert.throws(() => writeHistoricalDailyNote(db, input), /Today and future Daily Forms cannot be imported/);
  assert.equal(db.exec('SELECT COUNT(*) FROM imported_notes')[0].values[0][0], 0);
  db.close();
});

test('focused Admin Events safely maintain aliases, engagements, exercises, and accounts', () => {
  const db = database();
  const sourceText = dailyNote()
    .replace('12.5 | Cash | Alpha spending | lunch', '12.5 | Pocket cash | Project Alpha | lunch')
    .replace('ACCOUNT_ALIAS | Cash | Wallet', [
    'ENGAGEMENT_CREATE | Project Beta | course | active |',
    'SESSION_TYPE_ADD | deep-work | Deep Work | Deliberate focus',
    'SESSION_TYPE_REMOVE | writing',
    'ENGAGEMENT_TYPE_ADD | laboratory | Laboratory | Experimental work',
    'ENGAGEMENT_TYPE_REMOVE | article',
    'ENGAGEMENT_ALIAS_ADD | Project Alpha | Alpha alt',
    'ENGAGEMENT_ALIAS_MOVE | Alpha spending | Project Beta',
    'ENGAGEMENT_ALIAS_REMOVE | Project Beta | Alpha spending',
    'ENGAGEMENT_SET_STATUS | Project Alpha | paused',
    'ENGAGEMENT_REOPEN | Project Alpha',
    'ENGAGEMENT_SET_DATES | Project Alpha | 2026-08-01 | 2026-09-01',
    'ENGAGEMENT_SET_NOTES | Project Alpha | Focused notes',
    'EXERCISE_ALIAS_ADD | Run | Jog',
    'EXERCISE_ALIAS_REMOVE | Run | Jog',
    'EXERCISE_CREATE | Kettlebell swing | strength',
    'EXERCISE_UPDATE | Kettlebell swing | Kettlebell Swing | power | [KB swing]',
    'ACCOUNT_CREATE | Euro card | cash | EUR | Visa',
    'ACCOUNT_SET_CURRENCY | Cash | USD',
    'ACCOUNT_RENAME | Cash | Pocket cash',
    'ACCOUNT_ALIAS_ADD | Pocket cash | Wallet',
    'ACCOUNT_ALIAS_REMOVE | Pocket cash | Wallet',
    'FOOD_CREATE | Greek yogurt | dairy | 100 | 10 | 4 | 2 | 0.1 |  | 15 | creamy | [yogurt, greek]',
    'FOOD_UPDATE | Greek yogurt | dairy | 110 | 11 | 5 | 2 | 0.1 | 1 | 16 | updated',
    'FOOD_ALIAS_REMOVE | Greek yogurt | [greek]',
    'FOOD_RENAME | Greek yogurt | Yogurt Greek',
    'FOOD_CREATE | Temporary food | misc | 1 | 1 | 1 | 1 | 1 |  |  |  |',
    'FOOD_DELETE | Temporary food',
    ].join('\n'));
  const input = {
    noteDate: '2026-08-20',
    todayDate: '2026-08-21',
    fileName: '2026-08-20.md',
    filePath: 'Oss Ahmad Journal/2026/daily/2026-08-20.md',
    sourceText,
    sourceChecksum: 'focused-admin-events',
    pluginVersion: '0.9.2',
    nutritionThresholds: thresholds,
  };
  const inspectionDb = new SQL.Database(db.export());
  const inspection = inspectDailyNote(inspectionDb, input);
  assert.equal(inspection.ready, true, inspection.errors.join('\n'));
  inspectionDb.close();
  writeHistoricalDailyNote(db, input);
  const engagement = db.exec(`
    SELECT e.start_date, e.target_date, e.notes, s.code
    FROM engagements e JOIN engagement_statuses s ON s.id = e.status_id
    WHERE e.name = 'Project Alpha'
  `)[0].values[0];
  assert.deepEqual(engagement, ['2026-08-01', '2026-09-01', 'Focused notes', 'active']);
  assert.equal(db.exec("SELECT COUNT(*) FROM engagement_aliases WHERE alias = 'Alpha spending'")[0].values[0][0], 0);
  assert.equal(db.exec("SELECT COUNT(*) FROM engagement_aliases WHERE alias = 'Alpha alt'")[0].values[0][0], 1);
  assert.equal(db.exec("SELECT COUNT(*) FROM exercise_aliases WHERE alias = 'Jog'")[0].values[0][0], 0);
  assert.deepEqual(
    db.exec("SELECT name, category FROM exercises WHERE name = 'Kettlebell Swing'")[0].values[0],
    ['Kettlebell Swing', 'power'],
  );
  assert.equal(db.exec("SELECT COUNT(*) FROM exercise_aliases WHERE alias = 'KB swing'")[0].values[0][0], 1);
  assert.deepEqual(
    db.exec("SELECT name, type, currency, address FROM accounts WHERE name = 'Euro card'")[0].values[0],
    ['Euro card', 'cash', 'EUR', 'Visa'],
  );
  assert.deepEqual(
    db.exec("SELECT name, currency FROM accounts WHERE id = 1")[0].values[0],
    ['Pocket cash', 'USD'],
  );
  assert.equal(db.exec("SELECT COUNT(*) FROM account_aliases WHERE alias = 'Wallet'")[0].values[0][0], 0);
  assert.deepEqual(
    db.exec("SELECT name, calories_kcal_per_100g, fiber_g_per_100g, cholesterol_mg_per_100g FROM foods WHERE name = 'Yogurt Greek'")[0].values[0],
    ['Yogurt Greek', 110, 1, 16],
  );
  assert.equal(db.exec("SELECT COUNT(*) FROM food_aliases WHERE alias = 'yogurt'")[0].values[0][0], 1);
  assert.equal(db.exec("SELECT COUNT(*) FROM food_aliases WHERE alias = 'greek'")[0].values[0][0], 0);
  assert.equal(db.exec("SELECT COUNT(*) FROM foods WHERE name = 'Temporary food'")[0].values[0][0], 0);
  assert.deepEqual(db.exec("SELECT code, label, is_active FROM session_types WHERE code IN ('deep-work', 'writing') ORDER BY code")[0].values, [
    ['deep-work', 'Deep Work', 1], ['writing', 'Writing', 0],
  ]);
  assert.deepEqual(db.exec("SELECT code, label, is_active FROM engagement_types WHERE code IN ('article', 'laboratory') ORDER BY code")[0].values, [
    ['article', 'Article', 0], ['laboratory', 'Laboratory', 1],
  ]);
  db.close();
});

test('Daily inspection resolves foods and engagements created by same-form Admin Events', () => {
  const db = database();
  const sourceText = dailyNote()
    .replace('Eggs | 100', 'oily tuna | 100')
    .replace(
      '09:00-10:30 |  | Project Alpha | reading',
      '09:00-10:30 |  | Project Alpha | reading\n11:10-12:03 | going home | just going to home',
    )
    .replace('ACCOUNT_ALIAS | Cash | Wallet', [
      'FOOD_CREATE | Canned Tuna in more-than-usual Oil | Seafood | 225 | 16.9 | 0 | 17.5 | 1.5 | 0 | 20 | Package-derived values: 135 kcal, 10.5 g fat, 0 g carbs and 0.9 g salt per 60 g serving. Protein estimated from the package energy/macros because exact protein was not provided; product appears substantially oilier than generic drained canned tuna. Cholesterol is a generic estimate. | [oily tuna, oil-packed tuna]',
      'ENGAGEMENT_CREATE | Home commute | maintenance | active |',
      'ENGAGEMENT_ALIAS_ADD | Home commute | [commute, going home]',
    ].join('\n'));
  const input = {
    noteDate: '2026-08-20', todayDate: '2026-08-21', fileName: '2026-08-20.md',
    filePath: 'Journal/2026-08-20.md', sourceText, sourceChecksum: 'same-form-aliases',
    pluginVersion: '0.9.6', nutritionThresholds: thresholds,
  };

  const inspectionDb = new SQL.Database(db.export());
  const inspection = inspectDailyNote(inspectionDb, input);
  assert.equal(inspection.ready, true, inspection.errors.join('\n'));
  assert.equal(inspection.mealInspection.errors.length, 0);
  assert.equal(inspection.preview.meals[0].food, 'Canned Tuna in more-than-usual Oil');
  assert.deepEqual(
    inspection.preview.sessions.find((session) => session.interval === '11:10-12:03'),
    {
      ordinal: 3,
      interval: '11:10-12:03',
      start_time: '11:10',
      end_time: '12:03',
      duration_minutes: 53,
      session_type: '',
      engagement: 'Home commute',
      engagement_type: 'maintenance',
      notes: 'just going to home',
    },
  );
  inspectionDb.close();

  assert.equal(db.exec("SELECT COUNT(*) FROM foods WHERE name = 'Canned Tuna in more-than-usual Oil'")[0].values[0][0], 0);
  assert.equal(db.exec("SELECT COUNT(*) FROM engagements WHERE name = 'Home commute'")[0].values[0][0], 0);
  db.close();
});

test('typeless three-field sessions import and render with their engagement type', () => {
  const db = database();
  const sourceText = dailyNote().replace(
    '09:00-10:30 |  | Project Alpha | reading',
    '11:10-12:03 | Project Alpha | just going to home',
  );
  const input = {
    noteDate: '2026-08-20', todayDate: '2026-08-21', fileName: '2026-08-20.md',
    filePath: 'Journal/2026-08-20.md', sourceText, sourceChecksum: 'typeless-session',
    pluginVersion: '0.9.6', nutritionThresholds: thresholds,
  };

  const inspectionDb = new SQL.Database(db.export());
  const inspection = inspectDailyNote(inspectionDb, input);
  assert.equal(inspection.ready, true, inspection.errors.join('\n'));
  const preview = inspection.preview.sessions.find((session) => session.interval === '11:10-12:03');
  assert.equal(preview?.session_type, '');
  assert.equal(preview?.engagement_type, 'course');
  inspectionDb.close();

  writeHistoricalDailyNote(db, input);
  const imported = db.exec("SELECT session_type_id FROM sessions WHERE start_time = '11:10'")[0].values[0][0];
  assert.equal(imported, null);
  const event = querySessions(db, '2026-08-20', '2026-08-20', '2026-08-21').events
    .find((candidate) => candidate.startMinutes === 11 * 60 + 10);
  assert.equal(event?.sessionType, '');
  assert.equal(event?.engagementType, 'course');
  db.close();
});

test('Exercise Details require a selection for ambiguous owners and accept explicit typeless owners', () => {
  const db = database();
  const input = {
    noteDate: '2026-08-20', todayDate: '2026-08-21', fileName: '2026-08-20.md',
    filePath: 'Journal/2026-08-20.md',
    sourceText: dailyNote().replace('07:00-08:00 | exercise |', '07:00-08:00 |  |'),
    sourceChecksum: 'missing-exercise-owner', pluginVersion: '0.9.4', nutritionThresholds: thresholds,
  };
  const inspection = inspectDailyNote(db, input);
  assert.equal(inspection.ready, false);
  assert.match(inspection.errors.join('\n'), /Choose it with/);
  const duplicate = inspectDailyNote(db, {
    ...input,
    sourceText: dailyNote().replace('09:00-10:30 |  |', '09:00-10:30 | exercise |'),
    sourceChecksum: 'duplicate-exercise-owner',
  });
  assert.equal(duplicate.ready, false);
  assert.match(duplicate.errors.join('\n'), /Choose it with/);
  assert.equal(db.exec('SELECT COUNT(*) FROM sessions')[0].values[0][0], 0);
  const explicit = dailyNote().replace('Run | [30min, 5km] | easy',
    'Run | [30min, 5km] | easy | session: #1\nRun | [20min, 2km] | second | session: #2');
  const invalid = inspectDailyNote(db,{...input,sourceText:explicit.replace('session: #2','session: #99')});
  assert.equal(invalid.ready,false);
  assert.match(invalid.errors.join('\n'),/unavailable same-day session #99/);
  writeHistoricalDailyNote(db,{...input,sourceText:explicit});
  assert.deepEqual(db.exec(`SELECT s.start_time, es.distance FROM exercise_sets es
    JOIN session_exercises se ON se.id=es.session_exercise_id JOIN sessions s ON s.id=se.session_id
    ORDER BY s.start_time`)[0].values, [['07:00',5],['09:00',2]]);
  db.close();
});

test('exercise and set notes preserve punctuation and lines through inspection, import, and calendar reads', () => {
  const db = database();
  try {
    const whole = 'easy; form | keep this\nSecond line';
    const setNote = 'Run | easy; "a quote"\nNo pain';
    const encoded = serializeExerciseNotes(whole, [setNote, null]);
    const src = dailyNote().replace('Run | [30min, 5km] | easy',
      ['Run', '[30min, 5km, BWx5]', encoded.notesCell, 'session: #1', encoded.setNotesCell].join(' | '));
    const input = {
      noteDate: '2026-08-20', todayDate: '2026-08-21', fileName: '2026-08-20.md',
      filePath: 'Journal/2026-08-20.md', sourceText: src, sourceChecksum: 'exercise-notes',
      pluginVersion: '1.0.0', nutritionThresholds: thresholds,
    };
    const invalid = inspectDailyNote(db, {...input, sourceText: src.replace(encoded.setNotesCell, 'set-notes: ["only one"]')});
    assert.equal(invalid.ready, false);
    assert.match(invalid.errors.join('\n'), /one JSON string or null/);
    const inspection = inspectDailyNote(db, input);
    assert.deepEqual(inspection.errors, []);
    assert.equal(inspection.preview.exercises[0].notes, whole);
    assert.equal(inspection.preview.exercises[0].sets[0].notes, setNote);
    writeHistoricalDailyNote(db, input);
    assert.deepEqual(db.exec('SELECT notes FROM session_exercises')[0].values, [[whole]]);
    assert.deepEqual(db.exec('SELECT notes FROM exercise_sets ORDER BY set_number')[0].values, [[setNote], [null]]);
    const workout = querySessions(db, '2026-08-20', '2026-08-20').events.find((e) => e.exerciseDetails?.length);
    assert.equal(workout.exerciseDetails[0].notes, whole);
    assert.equal(workout.exerciseDetails[0].sets[0].notes, setNote);
  } finally { db.close(); }
});

test('full historical import adopts an identical earlier Meals component despite a changed whole-note checksum', () => {
  const db = database();
  const sourceText = dailyNote();
  writeMealInspection(db, {
    noteDate: '2026-08-20',
    todayDate: '2026-08-21',
    sourceFilePath: 'Oss Ahmad Journal/2026/daily/2026-08-20.md',
    sourceChecksum: 'meals-only-checksum',
    pluginVersion: '0.9.0',
    inspection: inspectMeals(db, sourceText, thresholds),
  });
  const result = writeHistoricalDailyNote(db, {
    noteDate: '2026-08-20',
    todayDate: '2026-08-21',
    fileName: '2026-08-20.md',
    filePath: 'Oss Ahmad Journal/2026/daily/2026-08-20.md',
    sourceText,
    sourceChecksum: 'full-note-checksum-after-other-sections-changed',
    pluginVersion: '0.9.0',
    nutritionThresholds: thresholds,
  });
  assert.equal(result.sessionCount, 2);
  assert.equal(db.exec('SELECT COUNT(*) FROM meal_events')[0].values[0][0], 4);
  assert.equal(db.exec('SELECT COUNT(*) FROM daily_meals')[0].values[0][0], 4);
  const component = queryMealComponentState(db, '2026-08-20');
  assert.equal(component?.lifecycleState, 'finalized');
  assert.equal(component?.sourceChecksum, 'full-note-checksum-after-other-sections-changed');
  db.close();
});

test('full historical import replaces and finalizes a changed ephemeral Meals component', () => {
  const db = database();
  writeMealInspection(db, {
    noteDate: '2026-08-20',
    todayDate: '2026-08-20',
    sourceFilePath: 'Oss Ahmad Journal/2026/daily/2026-08-20.md',
    sourceChecksum: 'ephemeral-meals-checksum',
    pluginVersion: '0.9.0',
    inspection: inspectMeals(db, dailyNote(), thresholds),
  });
  const changed = dailyNote().replace('Eggs | 100', 'Eggs | 110');
  const result = writeHistoricalDailyNote(db, {
    noteDate: '2026-08-20',
    todayDate: '2026-08-21',
    fileName: '2026-08-20.md',
    filePath: 'Oss Ahmad Journal/2026/daily/2026-08-20.md',
    sourceText: changed,
    sourceChecksum: 'full-note-checksum-with-final-meals',
    pluginVersion: '0.9.0',
    nutritionThresholds: thresholds,
  });
  assert.equal(result.sessionCount, 2);
  assert.equal(db.exec("SELECT calories FROM daily_meals WHERE food='Eggs'")[0].values[0][0], 330);
  const component = queryMealComponentState(db, '2026-08-20');
  assert.equal(component?.lifecycleState, 'finalized');
  assert.equal(component?.sourceChecksum, 'full-note-checksum-with-final-meals');
  db.close();
});

test('full historical import still rejects a changed finalized Meals component', () => {
  const db = database();
  writeMealInspection(db, {
    noteDate: '2026-08-20',
    todayDate: '2026-08-21',
    sourceFilePath: 'Oss Ahmad Journal/2026/daily/2026-08-20.md',
    sourceChecksum: 'meals-only-checksum',
    pluginVersion: '0.9.0',
    inspection: inspectMeals(db, dailyNote(), thresholds),
  });
  const changed = dailyNote().replace('Eggs | 100', 'Eggs | 101');
  assert.throws(() => writeHistoricalDailyNote(db, {
    noteDate: '2026-08-20',
    todayDate: '2026-08-21',
    fileName: '2026-08-20.md',
    filePath: 'Oss Ahmad Journal/2026/daily/2026-08-20.md',
    sourceText: changed,
    sourceChecksum: 'changed-meals-checksum',
    pluginVersion: '0.9.0',
    nutritionThresholds: thresholds,
  }), /differ from the finalized meal component/);
  assert.equal(db.exec('SELECT COUNT(*) FROM imported_notes')[0].values[0][0], 0);
  db.close();
});

test('transaction engagements must resolve to an engagement name or alias', () => {
  const db = database();
  const input = {
    noteDate: '2026-08-20',
    todayDate: '2026-08-21',
    fileName: '2026-08-20.md',
    filePath: 'Oss Ahmad Journal/2026/daily/2026-08-20.md',
    sourceText: dailyNote().replace('Alpha spending | lunch', 'unmapped category | lunch'),
    sourceChecksum: 'checksum-unmapped-transaction',
    pluginVersion: '0.8.5',
    nutritionThresholds: thresholds,
  };
  const inspection = inspectDailyNote(db, input);
  assert.equal(inspection.ready, false);
  assert.match(inspection.errors.join('\n'), /Unknown engagement in transaction #1: 'unmapped category'/);
  assert.throws(() => writeHistoricalDailyNote(db, input), /Unknown engagement in transaction #1/);
  assert.equal(db.exec('SELECT COUNT(*) FROM transactions')[0].values[0][0], 0);
  db.close();
});

test('every milestone requires exactly one same-engagement owner session', () => {
  const db = database();
  const input = {
    noteDate: '2026-08-20',
    todayDate: '2026-08-21',
    fileName: '2026-08-20.md',
    filePath: 'Oss Ahmad Journal/2026/daily/2026-08-20.md',
    sourceText: dailyNote().replace(
      'Project Alpha | First run | distance_km | 5 | 07:00-08:00',
      'Project Alpha | First run | distance_km | 5',
    ),
    sourceChecksum: 'checksum-ownerless-milestone',
    pluginVersion: '0.8.5',
    nutritionThresholds: thresholds,
  };
  const inspection = inspectDailyNote(db, input);
  assert.equal(inspection.ready, false);
  assert.match(inspection.errors.join('\n'), /owner session interval/);
  assert.throws(() => writeHistoricalDailyNote(db, input), /owner session interval/);
  assert.equal(db.exec('SELECT COUNT(*) FROM engagement_milestones')[0].values[0][0], 0);
  db.close();
});

test('current and future planning is tolerant, replaceable, and marks missing notes deleted', () => {
  const db = database();
  const sourceText = `#### EH Daily Form
date: 2026-08-21
##### Sessions
ENTRIES:
bad time | study | Project Alpha | draft
| unknown | Missing project |
#### END`;
  const parsed = inspectPlannedNote(sourceText);
  assert.equal(parsed.sessions.length, 2);
  assert.equal(parsed.sessions[0].timeIsEstimated, true);

  const first = syncPlanningNotes(db, [{
    noteDate: '2026-08-21',
    fileName: '2026-08-21.md',
    filePath: 'Oss Ahmad Journal/2026/daily/2026-08-21.md',
    sourceText,
    sourceChecksum: 'one',
  }], '2026-08-21');
  assert.equal(first.sessionCount, 2);
  assert.ok(first.warningCount >= 3);
  assert.equal(db.exec('SELECT COUNT(*) FROM planned_sessions')[0].values[0][0], 2);

  const second = syncPlanningNotes(db, [], '2026-08-21');
  assert.equal(second.deletedSourceCount, 1);
  assert.equal(db.exec('SELECT lifecycle_state FROM note_sources')[0].values[0][0], 'deleted');
  assert.equal(db.exec('SELECT COUNT(*) FROM planned_sessions')[0].values[0][0], 0);
  db.close();
});

test('automatic Calendar planning sync changes only today and is idempotent', () => {
  const db = database();
  const note = (date, interval, checksum) => ({
    noteDate: date,
    fileName: `${date}.md`,
    filePath: `Journal/${date}.md`,
    sourceText: `#### EH Daily Form
date: ${date}
##### Sessions
ENTRIES:
${interval} | study | Project Alpha | planned work
#### END`,
    sourceChecksum: checksum,
  });
  const today = note('2026-08-21', '09:00-10:00', 'today-one');
  const future = note('2026-08-22', '11:00-12:00', 'future-one');
  syncPlanningNotes(db, [today, future], '2026-08-21');

  const replacement = note('2026-08-21', '14:00-15:30', 'today-two');
  const projected = syncPlanningDate(db, '2026-08-21', replacement);
  assert.deepEqual(projected, { noteDate: '2026-08-21', action: 'projected', changed: true });
  assert.deepEqual(
    db.exec('SELECT date, start_time, end_time FROM planned_sessions ORDER BY date')[0].values,
    [
      ['2026-08-21', '14:00', '15:30'],
      ['2026-08-22', '11:00', '12:00'],
    ],
  );

  const unchanged = syncPlanningDate(db, '2026-08-21', replacement);
  assert.deepEqual(unchanged, { noteDate: '2026-08-21', action: 'unchanged', changed: false });

  const deleted = syncPlanningDate(db, '2026-08-21', null);
  assert.deepEqual(deleted, { noteDate: '2026-08-21', action: 'deleted', changed: true });
  assert.deepEqual(
    db.exec('SELECT date, start_time, end_time FROM planned_sessions ORDER BY date')[0].values,
    [['2026-08-22', '11:00', '12:00']],
  );
  assert.deepEqual(
    db.exec('SELECT note_date, lifecycle_state FROM note_sources ORDER BY note_date')[0].values,
    [
      ['2026-08-21', 'deleted'],
      ['2026-08-22', 'planned'],
    ],
  );
  db.close();
});

test('today planning accepts a typeless three-field session and exposes its engagement type', () => {
  const db = database();
  const note = {
    noteDate: '2026-08-21',
    fileName: '2026-08-21.md',
    filePath: 'Journal/2026-08-21.md',
    sourceText: `#### EH Daily Form
date: 2026-08-21
##### Sessions
ENTRIES:
11:10-12:03 | Project Alpha | just going to home
#### END`,
    sourceChecksum: 'typeless-planning',
  };

  const parsed = inspectPlannedNote(note.sourceText, note.noteDate);
  assert.equal(parsed.parseStatus, 'ok');
  assert.deepEqual(parsed.sessions[0], {
    ordinal: 1,
    intervalRaw: '11:10-12:03',
    startTime: '11:10',
    endTime: '12:03',
    durationMinutes: 53,
    timeIsEstimated: false,
    sessionTypeRaw: '',
    engagementRaw: 'Project Alpha',
    notes: 'just going to home',
    warnings: [],
  });

  syncPlanningDate(db, note.noteDate, note);
  assert.deepEqual(
    db.exec('SELECT session_type_raw, resolved_session_type_id, engagement_raw, resolved_engagement_id FROM planned_sessions')[0].values[0],
    ['', null, 'Project Alpha', 1],
  );
  const event = querySessions(db, note.noteDate, note.noteDate, note.noteDate).events[0];
  assert.equal(event.sessionType, '');
  assert.equal(event.engagementType, 'course');
  db.close();
});

test('automatic Calendar planning sync never replaces canonical history', () => {
  const db = database();
  db.run(`INSERT INTO imported_notes (note_date, file_name, file_path, checksum)
    VALUES ('2026-08-21', '2026-08-21.md', 'Journal/2026-08-21.md', 'canonical')`);
  const result = syncPlanningDate(db, '2026-08-21', {
    noteDate: '2026-08-21',
    fileName: '2026-08-21.md',
    filePath: 'Journal/2026-08-21.md',
    sourceText: `#### EH Daily Form
date: 2026-08-21
##### Sessions
ENTRIES:
09:00-10:00 | study | Project Alpha | should not project
#### END`,
    sourceChecksum: 'planning',
  });
  assert.deepEqual(result, { noteDate: '2026-08-21', action: 'unchanged', changed: false });
  assert.equal(db.exec('SELECT COUNT(*) FROM note_sources')[0].values[0][0], 0);
  assert.equal(db.exec('SELECT COUNT(*) FROM planned_sessions')[0].values[0][0], 0);
  db.close();
});

test('current and future planning ignores examples and instructional ENTRIES mentions', () => {
  const sourceText = `#### EH Daily Form
date: 2026-08-21
##### Sessions
FORMAT:
\`interval | type (optional) | engagement | notes\`

EXAMPLES (do not copy these below \`ENTRIES:\` unless they are real):
\`09:00-10:30 | study | Jannach German for Reading | studied Kapitel 4\`
\`14:00-15:30 | work | Mensonaut Paper | wrote related zettels\`

ENTRIES:
10:00-11:00 | study | Project Alpha | real session
##### Meals
#### END`;

  const parsed = inspectPlannedNote(sourceText, '2026-08-21');
  assert.equal(parsed.parseStatus, 'ok');
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.sessions.length, 1);
  assert.equal(parsed.sessions[0].engagementRaw, 'Project Alpha');
  assert.equal(parsed.sessions[0].notes, 'real session');
});

function weeklyNote() {
  const empty = ' |'.repeat(4);
  return `#### EH Weekly Form
start date: 2026-08-22
end date: 2026-08-28
- Main outcome: Ship native logger
- Important deadline: Friday
- Constraint or risk: Mobile testing

#### Commitments
10 | Project Alpha | Finish migration

| Day | 07-08 | 08-09 | 09-10 | 10-11 |
| --- | --- | --- | --- | --- |
| Saturday | ; Project Alpha | ; Project Alpha | | |
| Sunday |${empty}
| Monday |${empty}
| Tuesday |${empty}
| Wednesday |${empty}
| Thursday |${empty}
| Friday |${empty}
#### END`;
}

test('legacy weekly fixture stores historical expected time but no scheduled sessions', () => {
  const db = database();
  const input = {
    weekStartDate: '2026-08-22',
    fileName: '2026-W34.md',
    filePath: 'Oss Ahmad Journal/2026/weekly/2026-W34.md',
    sourceText: weeklyNote(),
    sourceChecksum: 'weekly-checksum',
  };
  const preview = inspectWeeklyPlan(db, input);
  assert.equal(preview.commitmentCount, 1);
  assert.equal(preview.sessionCount, 0);
  assert.equal(preview.plannedMinutes, 600);
  writeWeeklyPlan(db, input);
  assert.equal(inspectWeeklyPlan(db, input).weekStart, '2026-08-22');

  assert.equal(db.exec("SELECT COUNT(*) FROM weekly_plan_sessions")[0].values[0][0], 0);
  db.close();
});
