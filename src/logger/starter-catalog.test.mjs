import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { SQL, createSchemaV1Database } from '../../test-support/database.mjs';
import { persistenceVault } from '../../test-support/persistence-vault.mjs';
import { findReferenceExerciseMuscles, STARTER_EXERCISES, STARTER_FOODS } from '../domain/starter-catalog.ts';
import { queryRows } from '../read-models/sql.ts';

const { LoggerService } = await import('./service.ts');

function readDatabase(bytes, read) {
  const db = new SQL.Database(bytes);
  try { return read(db); } finally { db.close(); }
}

function catalog(db) {
  return ['foods', 'exercises', 'exercise_aliases', 'muscles', 'exercise_muscles']
    .map(table => queryRows(db, `SELECT * FROM ${table} ORDER BY id`));
}

test('fresh database starts with food and exercise catalogs and no user facts', async () => {
  const { app, state } = persistenceVault({ filePath: 'Journal/example.md' });
  await new LoggerService(app, 'test').createDatabase('EH.db');
  assert.equal(state.writes, 1);
  readDatabase(state.bytes, db => {
    const [foods, exercises, aliases, muscles, mappings] = catalog(db);
    assert.deepEqual(foods.map(row => row.name), STARTER_FOODS.map(([name]) => name));
    assert.deepEqual(exercises.map(row => row.name), STARTER_EXERCISES.map(row => row.name));
    assert.ok(aliases.length > 0);
    assert.ok(muscles.length > 0);
    assert.equal(mappings.length, STARTER_EXERCISES.reduce((sum, { muscles }) => sum + muscles.length, 0));
    assert.deepEqual([...new Set(mappings.map(row => row.role))].sort(), ['primary', 'secondary']);
    for (const table of ['accounts', 'valuation_rate_sets', 'transactions', 'sessions', 'daily_metrics', 'daily_meals', 'exercise_sets']) {
      assert.equal(queryRows(db, `SELECT COUNT(*) AS count FROM ${table}`)[0].count, 0, table);
    }
    assert.deepEqual(queryRows(db, 'PRAGMA foreign_key_check'), []);
  });
  const persisted = state.bytes.slice();
  const reopened = new LoggerService(app, 'test');
  const preview = await reopened.inspectSchemaV1Upgrade('EH.db');
  assert.equal(preview.needed, false);
  await assert.rejects(reopened.createDatabase('EH.db'), /Refusing to overwrite an existing vault file/);
  assert.deepEqual(state.bytes, persisted);
  assert.equal(state.writes, 1);
});

for (const existingEntries of [false, true]) {
  test(`schema upgrade leaves ${existingEntries ? 'user-maintained' : 'empty'} catalogs untouched`, async () => {
    const old = createSchemaV1Database();
    let before;
    let original;
    try {
      old.run('ALTER TABLE commitments DROP COLUMN streak_enabled; DELETE FROM schema_migrations WHERE version = 11');
      if (existingEntries) {
        old.run(`
          INSERT INTO foods (name, calories_kcal_per_100g, protein_g_per_100g, carbs_g_per_100g,
            fat_g_per_100g, salt_g_per_100g) VALUES ('Banana (raw)', 120, 1, 21, .5, 0);
          INSERT INTO exercises (id, name, category) VALUES (9, 'Flat Barbell Bench Press', 'user category');
          INSERT INTO muscles (id, name) VALUES (10, 'Custom muscle label');
          INSERT INTO exercise_muscles (exercise_id, muscle_id, role) VALUES (9, 10, 'primary');
        `);
      }
      before = catalog(old);
      original = old.export();
    } finally { old.close(); }
    const { app, state } = persistenceVault({ original, filePath: 'Journal/example.md' });
    const service = new LoggerService(app, 'test');
    const preview = await service.inspectSchemaV1Upgrade('EH.db');
    assert.equal(preview.needed, true);
    assert.deepEqual(state.bytes, original);
    await service.upgradeToOfficialSchemaV1('EH.db', preview.databaseChecksum);
    assert.equal(state.writes, 1);
    assert.deepEqual(readDatabase(state.bytes, catalog), before);
  });
}

test('only exact normalized names and explicit aliases receive read-only reference defaults', () => {
  const muscles = findReferenceExerciseMuscles('  FRONT  PLANK ');
  assert.deepEqual(findReferenceExerciseMuscles('Forearm Plank'), muscles);
  assert.deepEqual(muscles, [
    { muscleName: 'Abdominals', bodyRegion: 'Core', role: 'primary' },
    { muscleName: 'Glutes', bodyRegion: 'Hips', role: 'secondary' },
  ]);
  assert.deepEqual(findReferenceExerciseMuscles('Plank'), []);
  assert.deepEqual(findReferenceExerciseMuscles('Incline Barbell Bench Press'), []);
  assert.deepEqual(findReferenceExerciseMuscles('Cable Fly'), []);
});
