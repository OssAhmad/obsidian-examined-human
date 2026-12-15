import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkloadIndex, queryLoggedExercises } from './exercise-workload.ts';
import { queryExerciseDashboard } from './exercise.ts';
import { createSchemaV1Database } from '../../test-support/database.mjs';

const muscle = { muscleName: 'Lats', bodyRegion: 'Back', role: 'primary' };
const secondary = { muscleName: 'Biceps', bodyRegion: 'Arms', role: 'secondary' };
function lift(workoutId, date, weight, reps = 8, extra = {}) {
  return { exerciseId: 3, workoutId, date, name: 'Lat Pulldown', notes: null,
    sets: [{ weight, reps }], muscles: [muscle, secondary], ...extra };
}

test('exercise workload compares like with like, and secondary muscles are weighted less', () => {
  const score = createWorkloadIndex([
    lift(1, '2026-07-01', 35),
    lift(2, '2026-07-03', 35),
    lift(3, '2026-07-06', 48),
    lift(4, '2026-07-09', 5000),
  ]);
  assert.equal(score([{ id: 1, weight: 1 }]).muscles[0].ratio, null);
  const measured = score([{ id: 3, weight: 1 }]).muscles;
  assert.ok(Math.abs(measured[0].ratio - 48 / 35) < 0.0001);
  assert.equal(measured[1].ratio, measured[0].ratio * 0.45);
  assert.equal(score([{ id: 3, weight: 0.3 }]).muscles[0].ratio, measured[0].ratio * 0.3);
});

test('same-day duplicate headings aggregate into one workout; no baseline and no mapping are distinct', () => {
  const score = createWorkloadIndex([
    lift(1, '2026-07-01', 35),
    lift(2, '2026-07-03', 35),
    lift(3, '2026-07-03', 80),
    lift(4, '2026-07-04', 35),
    lift(4, '2026-07-04', 35),
    lift(4, '2026-07-04', 50, 8, { exerciseId: 4, name: 'Mystery Lift', muscles: [] }),
    lift(4, '2026-07-04', 50, 8, { exerciseId: 5, name: 'Other lift', muscles: [{ ...muscle, muscleName: 'Other' }] }),
  ]);
  assert.equal(score([{ id: 3, weight: 1 }]).muscles[0].ratio, null);
  const current = score([{ id: 4, weight: 1 }]);
  assert.equal(current.muscles.find((m) => m.muscleName === 'Lats').ratio, 2);
  assert.equal(current.muscles.find((m) => m.muscleName === 'Other').ratio, null);
  assert.deepEqual(current.unmappedExercises, ['Mystery Lift']);
});

test('workout reader preserves set order and notes and prefers custom muscle mappings', () => {
  const db = createSchemaV1Database();
  try {
    db.run(`
      INSERT INTO engagements (id, name, type_id, status_id)
        VALUES (12, 'Strength', (SELECT id FROM engagement_types WHERE code = 'fitness'),
          (SELECT id FROM engagement_statuses WHERE code = 'active'));
      INSERT INTO sessions (id, engagement_id, date, start_time, end_time, duration_minutes)
        VALUES (11, 12, '2026-07-05', '08:00', '09:00', 60);
      INSERT INTO exercises (id, name) VALUES (10, 'Lat Pulldown');
      INSERT INTO session_exercises (id, session_id, exercise_id) VALUES (9, 11, 10);
      INSERT INTO exercise_sets (session_exercise_id, set_number, weight, reps, notes)
        VALUES (9, 2, 45, 8, 'Second note'), (9, 1, 40, 10, 'First note');
      INSERT INTO muscles (id, name, body_region) VALUES (7, 'Custom Muscle', 'other');
      INSERT INTO exercise_muscles (exercise_id, muscle_id, role) VALUES (10, 7, 'primary');
    `);
    if (!db.exec("PRAGMA table_info('session_exercises')")[0].values.some((row) => row[1] === 'notes')) {
      db.run('ALTER TABLE session_exercises ADD COLUMN notes TEXT');
    }
    db.run("UPDATE session_exercises SET notes = 'Whole exercise note'");
    const [workout] = queryLoggedExercises(db, '2026-07-05', '2026-07-05');
    assert.equal(workout.notes, 'Whole exercise note');
    assert.deepEqual(workout.sets.map(({ notes }) => notes), ['First note', 'Second note']);
    assert.deepEqual(workout.muscles.map(({ muscleName }) => muscleName), ['Custom Muscle']);
    const historicalView = queryExerciseDashboard(db, '2026-07-01', '2026-07-02', '2026-07-06');
    assert.equal(historicalView.recentWorkouts.length, 0);
    assert.deepEqual(historicalView.recentWorkload.muscles, [
      { muscleName: 'Custom Muscle', bodyRegion: 'other', ratio: null },
    ]);
  } finally { db.close(); }
});

test('isolating an exercise does not include cardio muscles or discard its own baseline', () => {
  const running = { exerciseId: 7, name: 'Running', sets: [{ distance: 0.4 }], muscles: [
    { muscleName: 'Quadriceps', bodyRegion: 'Legs', role: 'primary' },
  ] };
  const score = createWorkloadIndex([
    lift(1, '2026-07-01', 35), lift(2, '2026-07-03', 35), lift(3, '2026-07-05', 42),
    lift(3, '2026-07-05', null, 0, running),
  ]);
  assert.ok(score([{ id: 3, weight: 1 }]).muscles.some(m => m.muscleName === 'Quadriceps'));
  const isolatingLift = score([{ id: 3, weight: 1 }], 3);
  assert.deepEqual(isolatingLift.muscles.map(m => m.muscleName), ['Lats', 'Biceps']);
  assert.equal(isolatingLift.muscles[0].ratio, 1.2);
  assert.deepEqual(score([{ id: 3, weight: 1 }], 7).muscles.map(m => m.muscleName), ['Quadriceps']);
});
