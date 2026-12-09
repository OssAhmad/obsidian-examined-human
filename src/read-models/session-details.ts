import type { Database } from 'sql.js';
import { queryRows as rows, hasTableColumns as hasColumns } from './sql.ts';
import { finiteNumber as nullableNumber, trimmedText as nullableText } from './values.ts';
import type { CalendarEvent, ExerciseSetDetails, MilestoneMeasurementDetails, SessionExerciseDetails, SessionMilestoneDetails } from '../events.ts';

const EXERCISE_DETAIL_COLUMNS: Record<string, string[]> = {
  exercises: ['id', 'name', 'category'],
  session_exercises: ['id', 'session_id', 'exercise_id', 'order_index'],
  exercise_sets: ['id', 'session_exercise_id', 'set_number', 'weight', 'reps', 'distance', 'duration_minutes', 'notes'],
};

const MILESTONE_DETAIL_COLUMNS: Record<string, string[]> = {
  engagement_milestones: ['id', 'session_id', 'name', 'date', 'notes'],
  engagement_measurements: ['id', 'milestone_id', 'metric_name', 'metric_value', 'measurement_date', 'notes'],
};

function hasExerciseDetailSchema(db: Database): boolean {
  return Object.entries(EXERCISE_DETAIL_COLUMNS).every(([table, required]) => hasColumns(db, table, required));
}

function hasMilestoneDetailSchema(db: Database): boolean {
  return Object.entries(MILESTONE_DETAIL_COLUMNS).every(([table, required]) => hasColumns(db, table, required));
}

export function attachExerciseDetails(
  db: Database,
  startDate: string,
  endDate: string,
  events: CalendarEvent[],
): void {
  const actualEvents = events.filter((event) => event.sourceKind !== 'planned');
  if (actualEvents.length === 0 || !hasExerciseDetailSchema(db)) return;

  const eventsById = new Map(actualEvents.map((event) => {
    if (event.sessionType.trim().toLowerCase() === 'exercise') event.exerciseDetails = [];
    return [event.id, event] as const;
  }));
  const exercisesByAssociationId = new Map<string, SessionExerciseDetails>();
  const exerciseNotes = hasColumns(db, 'session_exercises', ['notes']) ? 'se.notes' : 'NULL';
  const exerciseRows = rows(db, `
    SELECT se.id AS session_exercise_id,
           se.session_id,
           e.name AS exercise_name,
           e.category AS exercise_category,
           ${exerciseNotes} AS exercise_notes,
           es.id AS set_id,
           es.set_number,
           es.weight,
           es.reps,
           es.distance,
           es.duration_minutes,
           es.notes AS set_notes
    FROM sessions AS s
    JOIN session_exercises AS se ON se.session_id = s.id
    JOIN exercises AS e ON e.id = se.exercise_id
    LEFT JOIN exercise_sets AS es ON es.session_exercise_id = se.id
    WHERE s.date >= ? AND s.date <= ?
    ORDER BY s.date,
             s.start_time,
             COALESCE(se.order_index, 2147483647),
             se.id,
             COALESCE(es.set_number, 2147483647),
             es.id
  `, [startDate, endDate]);

  for (const row of exerciseRows) {
    const event = eventsById.get(String(row.session_id));
    if (!event) continue;
    event.exerciseDetails ??= [];

    const associationId = String(row.session_exercise_id);
    let exercise = exercisesByAssociationId.get(associationId);
    if (!exercise) {
      exercise = {
        name: String(row.exercise_name ?? '').trim(),
        category: nullableText(row.exercise_category),
        sets: [],
      };
      const note = nullableText(row.exercise_notes);
      if (note != null) exercise.notes = note;
      exercisesByAssociationId.set(associationId, exercise);
      event.exerciseDetails.push(exercise);
    }

    if (row.set_id == null) continue;
    const set: ExerciseSetDetails = {
      setNumber: nullableNumber(row.set_number),
      weight: nullableNumber(row.weight),
      reps: nullableNumber(row.reps),
      distance: nullableNumber(row.distance),
      durationMinutes: nullableNumber(row.duration_minutes),
      notes: nullableText(row.set_notes),
    };
    exercise.sets.push(set);
  }
}

export function attachMilestoneDetails(
  db: Database,
  startDate: string,
  endDate: string,
  events: CalendarEvent[],
): void {
  const actualEvents = events.filter((event) => event.sourceKind !== 'planned');
  if (actualEvents.length === 0 || !hasMilestoneDetailSchema(db)) return;

  const eventsById = new Map(actualEvents.map((event) => {
    event.milestoneDetails = [];
    return [event.id, event] as const;
  }));
  const milestonesById = new Map<string, SessionMilestoneDetails>();
  const milestoneRows = rows(db, `
    SELECT m.id AS milestone_id,
           m.session_id,
           m.name AS milestone_name,
           m.date AS milestone_date,
           m.notes AS milestone_notes,
           em.id AS measurement_id,
           em.metric_name,
           em.metric_value,
           em.measurement_date,
           em.notes AS measurement_notes
    FROM sessions AS s
    JOIN engagement_milestones AS m ON m.session_id = s.id
    LEFT JOIN engagement_measurements AS em ON em.milestone_id = m.id
    WHERE s.date >= ? AND s.date <= ?
    ORDER BY s.date,
             s.start_time,
             m.id,
             em.measurement_date,
             em.id
  `, [startDate, endDate]);

  for (const row of milestoneRows) {
    const event = eventsById.get(String(row.session_id));
    if (!event?.milestoneDetails) continue;

    const milestoneId = String(row.milestone_id);
    let milestone = milestonesById.get(milestoneId);
    if (!milestone) {
      milestone = {
        name: String(row.milestone_name ?? '').trim(),
        date: nullableText(row.milestone_date),
        notes: nullableText(row.milestone_notes),
        measurements: [],
      };
      milestonesById.set(milestoneId, milestone);
      event.milestoneDetails.push(milestone);
    }

    if (row.measurement_id == null) continue;
    const measurement: MilestoneMeasurementDetails = {
      metricName: String(row.metric_name ?? '').trim(),
      metricValue: String(row.metric_value ?? '').trim(),
      measurementDate: nullableText(row.measurement_date),
      notes: nullableText(row.measurement_notes),
    };
    milestone.measurements.push(measurement);
  }
}
