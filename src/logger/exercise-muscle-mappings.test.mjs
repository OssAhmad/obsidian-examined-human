import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { SQL, createSchemaV1Database } from '../../test-support/database.mjs';
import { persistenceVault } from '../../test-support/persistence-vault.mjs';
import { readExplicitExerciseMuscleOverrideIds } from '../domain/exercise-muscle-overrides.ts';
import { queryRows } from '../read-models/sql.ts';

const { LoggerService } = await import('./service.ts');

function fixture() {
  const db = createSchemaV1Database();
  db.run(`
    INSERT INTO exercises (id, name) VALUES (10, 'Front Plank'), (20, 'Other exercise');
    INSERT INTO muscles (id, name, body_region) VALUES (30, 'Glutes', 'Hips');
    INSERT INTO exercise_muscles (exercise_id, muscle_id, role) VALUES (20, 30, 'primary');
  `);
  const original = db.export();
  db.close();
  const { app, state } = persistenceVault({ original, filePath: 'Journal/example.md' });
  return { service: new LoggerService(app, 'test'), state, original };
}

test('custom mapping writes only the selected exercise, in place of its reference defaults', async () => {
  const { service, state, original } = fixture();
  assert.equal((await service.listExercisesForMuscleEditor('EH.db')).length, 2);
  const review = await service.inspectExerciseMuscleMappings('EH.db', 10);
  assert.equal(review.explicit, false);
  assert.equal(review.ownMappings.length, 0);
  assert.deepEqual(review.reference.map(row => row.muscleName), ['Abdominals', 'Glutes']);
  assert.deepEqual(state.bytes, original);
  await service.saveExerciseMuscleMappings('EH.db', { exerciseId: 10, mappings: [
    { muscleName: 'Custom group', bodyRegion: 'Core', role: 'primary' },
    { muscleName: 'glutes', bodyRegion: 'Ignored for shared muscle', role: 'secondary' },
  ] }, review.databaseChecksum);
  const stored = await service.inspectExerciseMuscleMappings('EH.db', 10);
  assert.equal(stored.explicit, true);
  assert.deepEqual(stored.ownMappings, [
    { muscleName: 'Custom group', bodyRegion: 'Core', role: 'primary' },
    { muscleName: 'Glutes', bodyRegion: 'Hips', role: 'secondary' },
  ]);
  assert.deepEqual((await service.inspectExerciseMuscleMappings('EH.db', 20)).ownMappings, [
    { muscleName: 'Glutes', bodyRegion: 'Hips', role: 'primary' },
  ]);
  await assert.rejects(service.saveExerciseMuscleMappings('EH.db', { exerciseId: 10, mappings: [] },
    review.databaseChecksum), /changed after preview/);
  assert.equal(state.writes, 1);
});

test('a stabilizer mapping survives an editor save and reopen', async () => {
  const {service}=fixture();
  const review=await service.inspectExerciseMuscleMappings('EH.db',10);
  const mappings=[{muscleName:'Front Deltoid',bodyRegion:'Shoulders',role:'stabilizer'}];
  await service.saveExerciseMuscleMappings('EH.db',{exerciseId:10,mappings},review.databaseChecksum);
  const saved=await service.inspectExerciseMuscleMappings('EH.db',10);
  assert.deepEqual(saved.ownMappings,mappings);
  await service.saveExerciseMuscleMappings('EH.db',{exerciseId:10,mappings:saved.ownMappings},saved.databaseChecksum);
  assert.deepEqual((await service.inspectExerciseMuscleMappings('EH.db',10)).ownMappings,mappings);
});

test('explicit empty list suppresses default and reset restores reference without backfilling the catalog', async () => {
  const { service, state } = fixture();
  const review = await service.inspectExerciseMuscleMappings('EH.db', 10);
  await service.saveExerciseMuscleMappings('EH.db', { exerciseId: 10, mappings: [] }, review.databaseChecksum);
  const suppressed = await service.inspectExerciseMuscleMappings('EH.db', 10);
  assert.equal(suppressed.explicit, true);
  assert.deepEqual(suppressed.ownMappings, []);
  const db = new SQL.Database(state.bytes);
  try {
    assert.deepEqual([...readExplicitExerciseMuscleOverrideIds(db)], [10]);
  } finally { db.close(); }
  await service.saveExerciseMuscleMappings('EH.db', { exerciseId: 10, mappings: null }, suppressed.databaseChecksum);
  const reset = await service.inspectExerciseMuscleMappings('EH.db', 10);
  assert.equal(reset.explicit, false);
  assert.deepEqual(reset.ownMappings, []);
  assert.equal(reset.reference.length, 2);
  const result = new SQL.Database(state.bytes);
  try {
    assert.deepEqual([...readExplicitExerciseMuscleOverrideIds(result)], []);
    assert.deepEqual(queryRows(result, 'SELECT name FROM exercises ORDER BY id').map(row => row.name),
      ['Front Plank', 'Other exercise']);
  } finally { result.close(); }
});

test('invalid inputs never change the vault database', async () => {
  const { service, state, original } = fixture();
  const { databaseChecksum } = await service.inspectExerciseMuscleMappings('EH.db', 10);
  const mapping = { muscleName: 'Calves', bodyRegion: 'Legs', role: 'primary' };
  await assert.rejects(service.saveExerciseMuscleMappings('EH.db', { exerciseId: 10, mappings: [
    mapping, { ...mapping, muscleName: ' CALVES ' },
  ] }, databaseChecksum), /only once/);
  await assert.rejects(service.saveExerciseMuscleMappings('EH.db', { exerciseId: 10, mappings: [] }, ''),
    /Review the current muscle mappings/);
  assert.equal(state.writes, 0);
  assert.deepEqual(state.bytes, original);
});
