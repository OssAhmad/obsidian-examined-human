import type { Database } from 'sql.js';
import { hasTableColumns, queryRows } from '../read-models/sql.ts';

export const EXERCISE_MUSCLE_OVERRIDE_TABLE = 'exercise_muscle_overrides';

/** Optional explicit selections; older databases do not have this table until a mapping is saved. */
export function readExplicitExerciseMuscleOverrideIds(db: Database): Set<number> {
  if (!hasTableColumns(db, EXERCISE_MUSCLE_OVERRIDE_TABLE, ['exercise_id'])) return new Set();
  return new Set(queryRows(db, `SELECT exercise_id FROM ${EXERCISE_MUSCLE_OVERRIDE_TABLE}`)
    .map(row => Number(row.exercise_id)));
}
