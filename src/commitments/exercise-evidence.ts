import type { ExerciseMetric } from './conditions.ts';

export interface ExerciseSetEvidence {
  weight?: number | null;
  reps?: number | null;
  distance?: number | null;
  duration_minutes?: number | null;
  duration_seconds?: number | null;
}

export function exerciseSetValue(metric: ExerciseMetric, set: ExerciseSetEvidence): number {
  switch (metric) {
    case 'sets': return 1;
    case 'reps': return set.reps ?? 0;
    case 'distance': return set.distance ?? 0;
    case 'duration': return set.duration_minutes ?? (set.duration_seconds ?? 0) / 60;
    case 'volume': return (set.weight ?? 0) * (set.reps ?? 0);
  }
}
