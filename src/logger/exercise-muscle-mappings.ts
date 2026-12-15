import type { Database } from 'sql.js';
import { EXERCISE_MUSCLE_OVERRIDE_TABLE } from '../domain/exercise-muscle-overrides.ts';
import { findReferenceExerciseMuscles } from '../domain/starter-catalog.ts';
import { hasTableColumns, queryRows, validateDashboardSchema } from '../read-models/sql.ts';
import { nullableText } from '../read-models/values.ts';
import { muscleRole, type MuscleRole } from '../domain/muscle-roles.ts';

export interface ExerciseMuscleMappingEntry {
  muscleName: string;
  bodyRegion: string | null;
  role: MuscleRole | null;
}

export interface ExerciseMuscleMappingEdit {
  exerciseId: number;
  /** Null removes the override; an empty list deliberately suppresses reference muscle groups. */
  mappings: readonly ExerciseMuscleMappingEntry[] | null;
}

const normalizeName = (name: string) => name.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');

export function readExerciseForMuscleEditor(db: Database, exerciseId: number) {
  validateDashboardSchema(db, 'Muscle mapping editor', {
    exercises: ['id', 'name'],
    muscles: ['id', 'name', 'body_region'],
    exercise_muscles: ['exercise_id', 'muscle_id', 'role'],
  });
  const exercise = queryRows(db, 'SELECT name FROM exercises WHERE id = ?', [exerciseId])[0];
  if (!exercise) throw new Error('This exercise no longer exists.');
  const name = String(exercise.name);
  const ownMappings = queryRows(db, `
    SELECT m.name AS muscle_name, m.body_region, em.role
    FROM exercise_muscles em JOIN muscles m ON m.id = em.muscle_id
    WHERE em.exercise_id = ?
    ORDER BY m.name COLLATE NOCASE, em.role
  `, [exerciseId]).map((row): ExerciseMuscleMappingEntry => ({
    muscleName: String(row.muscle_name),
    bodyRegion: nullableText(row.body_region),
    role: muscleRole(row.role),
  }));
  const explicit = hasTableColumns(db, EXERCISE_MUSCLE_OVERRIDE_TABLE, ['exercise_id'])
    && queryRows(db, `SELECT exercise_id FROM ${EXERCISE_MUSCLE_OVERRIDE_TABLE} WHERE exercise_id = ?`, [exerciseId]).length > 0;
  const reference = findReferenceExerciseMuscles(name);
  return { name, ownMappings, reference, explicit };
}

// The service owns the transaction, stale-write check, and database export.
export function writeExerciseMuscleMappings(db: Database, edit: ExerciseMuscleMappingEdit): void {
  readExerciseForMuscleEditor(db, edit.exerciseId);
  const mappings = edit.mappings?.map(({ muscleName, bodyRegion, role }) => ({
    muscleName: muscleName.trim().replace(/\s+/gu, ' '),
    bodyRegion: bodyRegion?.trim().replace(/\s+/gu, ' ') || null,
    role,
  }));
  const names = new Set<string>();
  for (const { muscleName, bodyRegion, role } of mappings ?? []) {
    if (!muscleName || muscleName.length > 120 || (bodyRegion?.length ?? 0) > 120) {
      throw new Error('Enter a muscle name of 1–120 characters and an optional body region of up to 120 characters.');
    }
    const normalized = normalizeName(muscleName);
    if (names.has(normalized)) throw new Error(`List "${muscleName}" only once.`);
    if (!role || role !== muscleRole(role)) throw new Error(`Choose a role for "${muscleName}".`);
    names.add(normalized);
  }

  db.run('DELETE FROM exercise_muscles WHERE exercise_id = ?', [edit.exerciseId]);
  if (edit.mappings === null) {
    if (hasTableColumns(db, EXERCISE_MUSCLE_OVERRIDE_TABLE, ['exercise_id'])) {
      db.run(`DELETE FROM ${EXERCISE_MUSCLE_OVERRIDE_TABLE} WHERE exercise_id = ?`, [edit.exerciseId]);
    }
    return;
  }
  db.run(`
    CREATE TABLE IF NOT EXISTS ${EXERCISE_MUSCLE_OVERRIDE_TABLE} (
      exercise_id INTEGER PRIMARY KEY REFERENCES exercises(id) ON DELETE CASCADE
    )
  `);
  db.run(`INSERT OR IGNORE INTO ${EXERCISE_MUSCLE_OVERRIDE_TABLE} (exercise_id) VALUES (?)`, [edit.exerciseId]);
  const existing = queryRows(db, 'SELECT id, name FROM muscles ORDER BY id');
  for (const { muscleName, bodyRegion, role } of mappings ?? []) {
    const matches = existing.filter(row => normalizeName(String(row.name)) === normalizeName(muscleName));
    const exact = matches.find(row => row.name === muscleName);
    if (!exact && matches.length > 1) throw new Error(`More than one muscle matches "${muscleName}". Use its exact name.`);
    let target = exact ?? matches[0];
    if (!target) {
      db.run('INSERT INTO muscles (name, body_region) VALUES (?, ?)', [muscleName, bodyRegion]);
      target = queryRows(db, 'SELECT id FROM muscles WHERE id = last_insert_rowid()')[0];
      if (!target) throw new Error('Could not locate the new muscle.');
    }
    db.run('INSERT INTO exercise_muscles (exercise_id, muscle_id, role) VALUES (?, ?, ?)',
      [edit.exerciseId, target.id, role]);
  }
}
