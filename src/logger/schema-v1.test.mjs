import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { assertMealImportSchema } from './meal-import.ts';

test('native database creation SQL builds official Data Schema v1', () => {
  const db = createSchemaV1Database();
  try {
    assertMealImportSchema(db);
    assert.equal(db.exec('PRAGMA quick_check')[0].values[0][0], 'ok');
    assert.equal(db.exec('PRAGMA foreign_key_check').length, 0);
    assert.equal(db.exec('PRAGMA user_version')[0].values[0][0], 1);
    assert.deepEqual(db.exec('SELECT version FROM schema_migrations ORDER BY version')[0].values, [[1], [6], [7], [10], [11], [12]]);
    assert.equal(db.exec('SELECT COUNT(*) FROM session_types')[0].values[0][0], 13);
    assert.equal(db.exec('SELECT COUNT(*) FROM sessions')[0].values[0][0], 0);
    const sessionColumns = db.exec("PRAGMA table_info('sessions')")[0];
    const sessionTypeRow = sessionColumns.values.find((row) => row[1] === 'session_type_id');
    assert.equal(sessionTypeRow[3], 0);
    db.run(`INSERT INTO engagements (name, type_id, status_id)
      SELECT 'Typeless test', et.id, es.id FROM engagement_types et, engagement_statuses es
      WHERE et.code = 'practice' AND es.code = 'active'`);
    db.run("INSERT INTO sessions (engagement_id, date, session_type_id) VALUES (1, '2026-08-20', NULL)");
    assert.equal(db.exec('SELECT session_type_id FROM sessions')[0].values[0][0], null);
    const milestoneColumns = db.exec("PRAGMA table_info('engagement_milestones')")[0];
    const sessionIdRow = milestoneColumns.values.find((row) => row[1] === 'session_id');
    assert.equal(sessionIdRow[3], 1);
    const milestoneForeignKeys = db.exec("PRAGMA foreign_key_list('engagement_milestones')")[0];
    const sessionForeignKey = milestoneForeignKeys.values.find((row) => row[3] === 'session_id');
    assert.equal(sessionForeignKey[6], 'RESTRICT');
    assert.equal(db.exec('SELECT COUNT(*) FROM foods')[0].values[0][0], 0);
    assert.equal(db.exec('SELECT COUNT(*) FROM food_aliases')[0].values[0][0], 0);
    const mealForeignKeys = db.exec("PRAGMA foreign_key_list('daily_meals')")[0];
    const foodForeignKey = mealForeignKeys.values.find((row) => row[3] === 'food_id');
    assert.equal(foodForeignKey[6], 'SET NULL');
  } finally {
    db.close();
  }
});
