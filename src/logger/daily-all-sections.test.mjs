import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database, SQL } from '../../test-support/database.mjs';
import { persistenceVault } from '../../test-support/persistence-vault.mjs';
import { createCommitment } from '../commitments/definitions.ts';
import { queryRows } from '../read-models/sql.ts';
import { writeDirectDaily } from './daily-direct.ts';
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
  const rules = [
    ['Calories','nutrition.calories >= 900',925],
    ['Protein','nutrition.protein >= 25',30],
    ['Carbs','nutrition.carbs >= 170',175],
    ['Spending','transactions.outflow.USD >= 12',12.5],
    ['Mood','daily.mood >= 1',1],
    ['Weight','daily.weight_kg >= 71',71.5],
    ['Dose','medication.count("Sample medicine") >= 1 @ 07:00-09:00',1],
  ];
  for(const [name,condition] of rules)createCommitment(fixture,[name,date+'..','Example','daily',condition]);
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
    ['Exercise Details', 'Test squat | [40x10@0.75min] | workout note | session: #1 | set-notes: ["set note"]'],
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
  const commitmentReader=new ExaminedHumanDatabase(app);
  const portfolio=await commitmentReader.commitmentPortfolio(databasePath,date,date,date,undefined,'USD',false,undefined,{thresholds,sleepBoundary:21});
  for(const [name,_condition,expected] of rules){
    const outcome=portfolio.find(record=>record.name===name).outcomes[0];
    assert.equal(outcome.progress.evidence[0].value,expected,name);
    assert.equal(outcome.progress.passed,true,name);
    assert.equal(outcome.progress.draft,true,name);
    assert.equal(outcome.recorded,false,name);
  }
  assert.equal(state.writes,writes,'provisional evaluation performs no writes to the vault');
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
    assert.equal(workout.sets[0].durationMinutes,0.75);
    assert.equal(workout.sets[0].reps,10);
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
  for(const [name,_condition,expected] of rules){
    const final=result.value.commitmentResults.find(item=>item.name===name);
    assert.equal(final.evidence[0].value,expected,name);
    assert.equal(final.passed,true,name);
  }
  assert.equal(state.writes, writes + 1, 'validation commits once');
  const finished = await reopened.readDailyEditor(databasePath, date, draftRequest);
  assert.equal(finished.validated, true);
  assert.equal(finished.hasDrafts, false);
  const after = new SQL.Database(state.bytes);
  try {
    assert.deepEqual(tables.map(table => count(after, table)), [1, 1, 4, 4, 1, 1, 1, 1, 1, 1, 1, rules.length + 1]);
    assertAssessment(await new ExaminedHumanDatabase(app).dailyAssessment(databasePath, date, date));
    assert.deepEqual(queryRows(after, 'SELECT commitment_id, time FROM commitment_confirmations'), [{ commitment_id: commitmentId, time: '12:00' }]);
    assert.deepEqual(queryRows(after, 'PRAGMA foreign_key_check'), []);
  } finally { after.close(); }
});

test('open SQL commitments receive only valid projected observations and no draft metadata',async()=>{
  const date='2026-08-22';
  const thresholds={mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0};
  const fixture=createSchemaV1Database();
  fixture.run("INSERT INTO engagements(id,name,type_id) SELECT 900,'Example',id FROM engagement_types WHERE code='course'");
  const sql='SELECT CASE WHEN sum(duration_minutes)>=30 THEN 1 ELSE 0 END FROM sessions WHERE date=:evaluation_date';
  createCommitment(fixture,['SQL live',date+'..','Example','daily','sql('+JSON.stringify(sql)+')']);
  const {app,state}=persistenceVault({original:fixture.export(),filePath:'unused.md',text:''});
  fixture.close();
  const adapterRead=app.vault.adapter.readBinary;
  app.vault.adapter.readBinary=path=>path==='EH.db'?app.vault.readBinary():adapterRead(path);
  const logger=new LoggerService(app,'test');
  const save=async(day,line)=>logger.saveDailyEntry('EH.db',(await logger.readDailyEditor('EH.db',day)).checksum,
    {date:day,today:date,section:'Sessions',line,thresholds});
  await save(date,'09:00-09:35 | Example | valid');
  await save(date,'bad | Example | invalid');
  await save('2026-08-23','10:00-11:00 | Example | future');
  const db=new ExaminedHumanDatabase(app);
  let workerCalls=0;
  db.runLiveSql=async(bytes,rules)=>{
    workerCalls++;
    assert.deepEqual(rules,[{sql,date}]);
    const snapshot=new SQL.Database(bytes);
    try{
      assert.deepEqual(queryRows(snapshot,'SELECT date,duration_minutes FROM sessions'),[{date,duration_minutes:35}]);
      assert.equal(queryRows(snapshot,'SELECT count(*) AS n FROM eh_daily_draft_rows')[0].n,0);
      assert.equal(queryRows(snapshot,'SELECT count(*) AS n FROM commitment_results')[0].n,0);
      return [{status:'pass'}];
    }finally{snapshot.close();}
  };
  await db.withReadSnapshot('EH.db',async()=>{
    const read=()=>db.commitmentPortfolio('EH.db',date,date,date);
    const [a,b]=await Promise.all([read(),read()]);
    for(const [record] of [a,b]){
      const [outcome]=record.outcomes;
      assert.equal(outcome.progress.passed,true);
      assert.equal(outcome.progress.draft,true);
      assert.equal(outcome.recorded,false);
    }
    assert.equal(workerCalls,1);
  });
  assert.equal(state.writes,3,'no SQL preview writes to the vault');
});

test('an incomplete replacement cannot change a SQL commitment preview',async()=>{
  const date='2026-08-22';
  const thresholds={mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0};
  const fixture=createSchemaV1Database();
  fixture.run("INSERT INTO engagements(id,name,type_id) SELECT 900,'Example',id FROM engagement_types WHERE code='course'");
  writeDirectDaily(fixture,{date,today:date,section:'Sessions',line:'09:00-10:00 | Example | canonical',thresholds});
  const sql='SELECT CASE WHEN sum(duration_minutes)<30 THEN 1 ELSE 0 END FROM sessions WHERE date=:evaluation_date';
  createCommitment(fixture,['SQL limit',date+'..','Example','daily','sql('+JSON.stringify(sql)+')']);
  const {app,state}=persistenceVault({original:fixture.export(),filePath:'unused.md',text:''});
  fixture.close();
  const adapterRead=app.vault.adapter.readBinary;
  app.vault.adapter.readBinary=path=>path==='EH.db'?app.vault.readBinary():adapterRead(path);
  const logger=new LoggerService(app,'test');
  const editor=await logger.readDailyEditor('EH.db',date);
  await logger.saveDailyEntry('EH.db',editor.checksum,{date,today:date,section:'Sessions',
    key:editor.sections.Sessions[0].key,line:'bad | Example | incomplete replacement',thresholds});

  const db=new ExaminedHumanDatabase(app);
  db.runLiveSql=async()=>assert.fail('Incomplete replacements must not be evaluated');
  const [record]=await db.commitmentPortfolio('EH.db',date,date,date);
  assert.equal(record.outcomes[0].recorded,false);
  assert.match(record.outcomes[0].progress.warning,/complete, valid replacement form/);
  const stored=new SQL.Database(state.bytes);
  try{
    assert.deepEqual(queryRows(stored,'SELECT notes,duration_minutes FROM sessions'),[{notes:'canonical',duration_minutes:60}]);
    assert.equal(queryRows(stored,'SELECT count(*) AS n FROM commitment_results')[0].n,0);
  }finally{stored.close();}
});
