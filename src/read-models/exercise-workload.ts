import type { Database } from 'sql.js';
import { findReferenceExerciseMuscles } from '../domain/starter-catalog.ts';
import { readExplicitExerciseMuscleOverrideIds } from '../domain/exercise-muscle-overrides.ts';
import { iterateQueryRows, queryRows, tableColumns } from './sql.ts';
import { nullableNumber, nullableText } from './values.ts';

export interface LoggedSet {
  setNumber: number | null;
  reps: number | null;
  weight: number | null;
  distance: number | null;
  durationSeconds: number | null;
  notes: string | null;
}

interface MuscleMapping {
  muscleName: string;
  bodyRegion: string | null;
  role: string | null;
}
export interface LoggedExercise {
  sessionExerciseId: number;
  exerciseId: number;
  workoutId: number;
  date: string;
  name: string;
  notes: string | null;
  sets: LoggedSet[];
  muscles: readonly MuscleMapping[];
}
export interface MuscleWorkload {
  muscleName: string;
  bodyRegion: string | null;
  ratio: number | null;
}
export interface WorkloadSummary {
  muscles: MuscleWorkload[];
  unmappedExercises: string[];
}

type Mode = 'volume' | 'repetitions' | 'duration' | 'distance';
const DAY = 864e5;
export const EXERCISE_BASELINE_DAYS = 90;

function dateMillis(date: string): number {
  return Date.parse(date + 'T00:00:00Z');
}

function summarize(exercise: LoggedExercise): Partial<Record<Mode, number>> {
  const sums: Partial<Record<Mode, number>> = {};
  for (const set of exercise.sets) {
    const { weight, reps, distance, durationSeconds } = set;
    let mode: Mode | undefined;
    let value = 0;
    if (reps != null && reps > 0) {
      mode = weight != null && weight > 0 ? 'volume' : 'repetitions';
      value = mode === 'volume' ? weight! * reps : reps;
    } else if (distance != null && distance > 0) {
      mode = 'distance';
      value = distance;
    } else if (durationSeconds != null && durationSeconds > 0) {
      mode = 'duration';
      value = durationSeconds;
    }
    if (mode && Number.isFinite(value)) sums[mode] = (sums[mode] ?? 0) + value;
  }
  return sums;
}

function middle(values: number[]): number | null {
  if (values.length < 2) return null;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

export function createWorkloadIndex(exercises: readonly LoggedExercise[]) {
  // Aggregate repeated headings for the same exercise once per workout.
  const workoutGroups = new Map<number, Map<number, LoggedExercise>>();
  for (const exercise of exercises) {
    let group = workoutGroups.get(exercise.workoutId);
    if (!group) workoutGroups.set(exercise.workoutId, (group = new Map<number, LoggedExercise>()));
    const existing = group.get(exercise.exerciseId);
    if (existing) existing.sets.push(...exercise.sets);
    else group.set(exercise.exerciseId, { ...exercise, sets: exercise.sets.slice() });
  }
  // Keep the measurements needed for comparison, without retaining full sets or notes in the index.
  type Score = Pick<LoggedExercise,'name'|'muscles'> & { date:number; loads:ReturnType<typeof summarize> };
  const scores = new Map<number, Map<number, Score>>();
  const history = new Map<number, { date: number; loads: ReturnType<typeof summarize> }[]>();
  for (const [workoutId, group] of workoutGroups) {
    const workoutScores = new Map<number, Score>();
    scores.set(workoutId, workoutScores);
    for (const exercise of group.values()) {
      const loads = summarize(exercise);
      const date = dateMillis(exercise.date);
      workoutScores.set(exercise.exerciseId, { name: exercise.name, muscles: exercise.muscles, date, loads });
      const series = history.get(exercise.exerciseId) ?? [];
      if (series.length === 0) history.set(exercise.exerciseId, series);
      series.push({ date, loads });
    }
  }

  return (workouts: readonly { id: number; weight: number }[], exerciseId?: number): WorkloadSummary => {
    const result = new Map<string, MuscleWorkload>();
    const unmapped = new Set<string>();
    for (const workout of workouts) {
      for (const [id, { name, muscles, date, loads }] of scores.get(workout.id) ?? []) {
        if (exerciseId !== undefined && id !== exerciseId) continue;
        if (muscles.length === 0) unmapped.add(name);
        const earlier = (history.get(id) ?? [])
          .filter((entry) => entry.date < date && entry.date >= date - EXERCISE_BASELINE_DAYS * DAY);
        let ratio: number | null = null;
        for (const [mode, total] of Object.entries(loads) as [Mode, number][]) {
          const samples = earlier.map((entry) => entry.loads[mode]).filter((n): n is number => n != null && n > 0);
          const baseline = middle(samples);
          if (baseline) ratio = Math.max(ratio ?? 0, Math.min(3, total / baseline));
        }
        for (const muscle of muscles) {
          const key = muscle.muscleName.toLowerCase();
          const item = result.get(key) ?? { muscleName: muscle.muscleName, bodyRegion: muscle.bodyRegion, ratio: null };
          if (ratio != null) {
            const roleWeight = muscle.role?.toLowerCase() === 'primary' ? 1 : 0.45;
            item.ratio = (item.ratio ?? 0) + ratio * roleWeight * workout.weight;
          }
          result.set(key, item);
        }
      }
    }
    return { muscles: [...result.values()], unmappedExercises: [...unmapped] };
  };
}

export function queryLoggedExercises(db: Database, firstDate: string | null, endDate: string): LoggedExercise[] {
  const sets = tableColumns(db, 'exercise_sets');
  const links = tableColumns(db, 'session_exercises');
  const columns = (name: string, known: Set<string>, alias: string) => known.has(name) ? alias + '.' + name : 'NULL';
  const date = firstDate ? new Date(dateMillis(firstDate) - EXERCISE_BASELINE_DAYS * DAY).toISOString().slice(0, 10) : null;
  const explicit = readExplicitExerciseMuscleOverrideIds(db);
  const mappings = new Map<number, MuscleMapping[]>();
  for (const row of queryRows(db, `SELECT exercise_id, muscle.name, muscle.body_region, link.role
      FROM exercise_muscles AS link JOIN muscles AS muscle ON muscle.id = link.muscle_id`)) {
    const id = Number(row.exercise_id);
    const values = mappings.get(id) ?? [];
    values.push({ muscleName: String(row.name), bodyRegion: nullableText(row.body_region), role: nullableText(row.role) });
    mappings.set(id, values);
  }
  const details = new Map<number, LoggedExercise>();
  for (const row of iterateQueryRows(db, `
    SELECT source.date, source.id AS workout_id, link.id AS link_id, e.id AS exercise_id, e.name,
      ${columns('notes', links, 'link')} AS exercise_notes,
      s.id AS set_id, ${columns('set_number', sets, 's')} AS set_number, s.reps, s.weight, s.distance,
      COALESCE(s.duration_seconds, s.duration_minutes * 60) AS duration_seconds,
      ${columns('notes', sets, 's')} AS set_notes
    FROM session_exercises AS link
    JOIN sessions AS source ON source.id = link.session_id
    JOIN exercises AS e ON e.id = link.exercise_id
    LEFT JOIN exercise_sets AS s ON s.session_exercise_id = link.id
    WHERE (? IS NULL OR source.date >= ?) AND source.date <= ?
    ORDER BY source.date, source.id, ${columns('order_index', links, 'link')} IS NULL,
      ${columns('order_index', links, 'link')}, link.id, set_number IS NULL, set_number, s.id
  `, [date, date, endDate])) {
    const linkId = Number(row.link_id);
    let exercise = details.get(linkId);
    if (!exercise) {
      const exerciseId = Number(row.exercise_id);
      const name = String(row.name);
      exercise = { sessionExerciseId: linkId, exerciseId, workoutId: Number(row.workout_id), date: String(row.date), name,
        notes: nullableText(row.exercise_notes), sets: [],
        muscles: mappings.get(exerciseId) ?? (explicit.has(exerciseId) ? [] : findReferenceExerciseMuscles(name)) };
      details.set(linkId, exercise);
    }
    if (row.set_id != null) exercise.sets.push({
      setNumber: nullableNumber(row.set_number), weight: nullableNumber(row.weight), reps: nullableNumber(row.reps),
      distance: nullableNumber(row.distance), durationSeconds: nullableNumber(row.duration_seconds), notes: nullableText(row.set_notes),
    });
  }
  return [...details.values()];
}
