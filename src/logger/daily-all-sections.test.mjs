import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database, SQL } from '../../test-support/database.mjs';
import { persistenceVault } from '../../test-support/persistence-vault.mjs';
import { createCommitment } from '../commitments/definitions.ts';
import { queryRows } from '../read-models/sql.ts';
const { ExaminedHumanDatabase } = await import('../examined-human-database.ts');
const { LoggerService } = await import('./service.ts');

test('every Daily Assessment editor round-trips through draft save, reopen, preview, and Validate Day', async () => {
  const date = '2026-08-22';
  const databasePath = 'EH.db';
  const thresholds = { mealCalorieLimitKcal: 850, dailyCalorieLimitKcal: 2300, minimumProteinG: 75 };
  const draftRequest = {
    databasePath, noteDate: date, todayDate: date, fileName: date, filePath: '@eh/days/' + date,
    nutritionThresholds: thresholds,
  };
  const fixture = createSchemaV1Database();
  fixture.run("INSERT INTO engagements(id,name,type_id,status_id) SELECT 900,'Example',(SELECT MIN(id) FROM engagement_types),(SELECT MIN(id) FROM engagement_statuses)");
  fixture.run("INSERT INTO accounts(id,name,currency) VALUES(900,'Wallet','USD')");
  fixture.run("INSERT INTO exercises(id,name,category) VALUES(900,'Test squat','strength')");
  fixture.run("INSERT INTO foods(name,calories_kcal_per_100g,protein_g_per_100g,carbs_g_per_100g,fat_g_per_100g,salt_g_per_100g) VALUES('Oats',370,12,70,6,0)");
  fixture.run("INSERT INTO medications(id,name,unit) VALUES(900,'Sample medicine','mg')");
  fixture.run("INSERT INTO symptoms(id,name) VALUES(900,'Sample symptom')");
  const commitmentId = createCommitment(fixture, ['Sample check', date + '..', 'Example', 'daily', 'manual']);
  const original = fixture.export();
  fixture.close();

  const { app, state } = persistenceVault({ original, filePath: 'unused.md', text: '' });
  const readBinary = app.vault.adapter.readBinary;
  app.vault.adapter.readBinary = async (path) => path === databasePath ? state.bytes.slice().buffer : readBinary(path);
  app.vault.read = async () => assert.fail('Direct daily workflow must not read a Markdown note.');
  const logger = new LoggerService(app, 'all-daily-sections');
  const metrics = { mood: '1', energy: '2', stress: '-1', weight_kg: '71.5', notes: 'Daily notes' };
  await logger.saveDailyMetrics(databasePath, (await logger.readDailyEditor(databasePath, date)).checksum, date, date, metrics);
  const rows = [
    ['Sessions', '09:00-10:00 | exercise | Example | Lift'],
    ['Breakfast', 'Oats | 50'],
    ['Lunch', 'Oats | 100'],
    ['Dinner', 'Oats | 75'],
    ['Snacks', 'Oats | 25'],
    ['Transactions', '-12.5 | Wallet | Example | Fixture expense'],
    ['Exercise Details', 'Test squat | [40x10] | workout note | session: #1 | set-notes: ["set note"]'],
    ['Medication', '08:00 | Sample medicine | 10 | dose note'],
    ['Symptoms', '11:30 | Sample symptom | symptom note'],
    ['Commitments', '#' + commitmentId + ' | 12:00'],
  ];
  for (const [section, line] of rows) {
    const { checksum } = await logger.readDailyEditor(databasePath, date);
    await logger.saveDailyEntry(databasePath, checksum, { date, today: date, section, line, thresholds });
  }
  const writes = state.writes;
  assert.equal(writes, rows.length + 1);
  const tables = ['daily_metrics', 'sessions', 'meal_events', 'daily_meals', 'transactions', 'session_exercises',
    'exercise_sets', 'daily_health', 'medication_intakes', 'symptom_entries', 'commitment_confirmations', 'commitment_results'];
  const count = (db, table) => queryRows(db, 'SELECT count(*) AS n FROM ' + table)[0].n;
  const before = new SQL.Database(state.bytes);
  try {
    assert.deepEqual(tables.map(table => count(before, table)), tables.map(() => 0));
  } finally { before.close(); }

  const reopened = new LoggerService(app, 'reopened');
  const review = await reopened.readDailyEditor(databasePath, date, draftRequest);
  assert.equal(review.validated, false);
  assert.equal(review.hasDrafts, true);
  assert.deepEqual(review.metrics, metrics);
  for (const [section, line] of rows) {
    assert.equal(review.sections[section].length, 1, section);
    assert.equal(review.sections[section][0].draft, true, section);
    assert.equal(review.sections[section][0].text, line, section);
  }
  assert.deepEqual(review.display.issues, []);
  const assertAssessment = (assessment) => {
    assert.equal(assessment.metrics.notes, metrics.notes);
    assert.equal(assessment.metrics.weightKg, 71.5);
    assert.equal(assessment.metrics.calories, 925);
    assert.equal(assessment.metrics.proteinG, 30);
    assert.equal(assessment.sessionResult.events[0].notes, 'Lift');
    const workout = assessment.sessionResult.events[0].exerciseDetails[0];
    assert.equal(workout.name, 'Test squat');
    assert.equal(workout.notes, 'workout note');
    assert.equal(workout.sets[0].notes, 'set note');
    assert.deepEqual(assessment.meals.map(meal => [meal.mealType, meal.amountG]),
      [['breakfast', 50], ['lunch', 100], ['dinner', 75], ['snacks', 25]]);
    assert.equal(assessment.transactions[0].amount, -12.5);
    assert.equal(assessment.transactions[0].accountName, 'Wallet');
    assert.equal(assessment.health.medicationState, 'recorded');
    assert.equal(assessment.health.symptomsState, 'recorded');
    assert.equal(assessment.health.intakes[0].name, 'Sample medicine');
    assert.equal(assessment.health.intakes[0].amount, 10);
    assert.equal(assessment.health.occurrences[0].name, 'Sample symptom');
  };
  assertAssessment(review.display.assessment);
  assert.deepEqual(review.display.confirmations.map(({ id, time }) => [id, time]), [[commitmentId, '12:00']]);
  assert.equal(state.writes, writes, 'opening preview does not write or finalize');

  const result = await reopened.validateDailyDay(databasePath, review.checksum, date, date, thresholds);
  assert.equal(result.value.commitmentResults.find(item => item.commitmentId === commitmentId).passed, true);
  assert.equal(state.writes, writes + 1, 'validation commits once');
  const finished = await reopened.readDailyEditor(databasePath, date, draftRequest);
  assert.equal(finished.validated, true);
  assert.equal(finished.hasDrafts, false);
  const after = new SQL.Database(state.bytes);
  try {
    assert.deepEqual(tables.map(table => count(after, table)), [1, 1, 4, 4, 1, 1, 1, 1, 1, 1, 1, 1]);
    assertAssessment(await new ExaminedHumanDatabase(app).dailyAssessment(databasePath, date, date));
    assert.deepEqual(queryRows(after, 'SELECT commitment_id, time FROM commitment_confirmations'), [{ commitment_id: commitmentId, time: '12:00' }]);
    assert.deepEqual(queryRows(after, 'PRAGMA foreign_key_check'), []);
  } finally { after.close(); }
});
