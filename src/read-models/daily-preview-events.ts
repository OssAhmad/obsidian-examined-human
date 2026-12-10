import { parseDatabaseTime, titleForEngagement, type CalendarEvent, type SessionExerciseDetails } from '../events.ts';
import type { DailyInspection, DashboardPreviewExercise } from '../logger/daily-note.ts';

export function previewExerciseDetails(exercise: DashboardPreviewExercise): SessionExerciseDetails & { notes: string | null } {
  return {
    name: exercise.exercise,
    category: null,
    notes: exercise.notes,
    sets: exercise.sets.map((set, index) => ({
      setNumber: set.set_number ?? index + 1,
      weight: set.weight ?? null,
      reps: set.reps ?? null,
      distance: set.distance ?? null,
      durationMinutes: set.duration_minutes ?? null,
      notes: set.notes ?? null,
    })),
  };
}

export function previewSessionEvents(inspection: DailyInspection): CalendarEvent[] {
  const exercises = new Map<number, SessionExerciseDetails[]>();
  for (const exercise of inspection.preview.exercises) {
    if (exercise.sessionOrdinal == null) continue;
    const list = exercises.get(exercise.sessionOrdinal) ?? [];
    list.push(previewExerciseDetails(exercise));
    exercises.set(exercise.sessionOrdinal, list);
  }
  return inspection.preview.sessions.flatMap(session => {
    const start = parseDatabaseTime(session.start_time ?? '');
    const end = parseDatabaseTime(session.end_time ?? '');
    if (start == null || end == null || end <= start) return [];
    return [{
      id: 'inspection:' + session.ordinal,
      date: inspection.date,
      sessionType: session.session_type,
      engagementName: session.engagement,
      engagementType: session.engagement_type,
      title: titleForEngagement(session.engagement),
      kind: 'timed',
      startMinutes: start,
      endMinutes: end,
      durationMinutes: session.duration_minutes ?? end - start,
      notes: session.notes,
      sourceKind: 'planned',
      planningSource: 'daily-note',
      exerciseDetails: exercises.get(session.ordinal),
    }];
  });
}
