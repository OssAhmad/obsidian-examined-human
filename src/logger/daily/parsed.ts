import type { DailyHealth } from '../daily-health.ts';
import type { RowLocation } from '../../forms/row-diagnostics.ts';
import type { ResolvedEntity, ResolvedTaxonomy } from '../database-utils.ts';
import type { ParsedValuationRate } from '../valuation-rates.ts';
import type { AdminEvent } from '../admin/command-handlers.ts';
import type { MealInspection } from '../meals.ts';

export interface ParsedInterval {
  start: string;
  end: string;
  durationMinutes: number;
}

export interface ParsedSession {
  location?: RowLocation;
  ordinal: number;
  interval: string;
  type: string;
  engagement: string;
  notes: string;
  parsedInterval: ParsedInterval | null;
  sessionType: ResolvedTaxonomy | null;
  resolvedEngagement: ResolvedEntity | null;
  engagementType: string;
}

export interface ParsedTransaction {
  location?: RowLocation;
  ordinal: number;
  amountRaw: string;
  amount: number | null;
  account: string;
  engagement: string;
  description: string;
  resolvedAccount: ResolvedEntity | null;
  resolvedEngagement: ResolvedEntity | null;
}

export interface ParsedExerciseSet {
  notes?: string | null;
  weight: number | null;
  reps: number | null;
  distance: number | null;
  duration_minutes: number | null;
  pain_level: number | null;
  duration_seconds: number | null;
}

export interface ParsedExercise {
  location?: RowLocation;
  ordinal: number;
  exercise: string;
  setsRaw: string;
  ownerOrdinal?: number | null;
  setNotes?: (string | null)[];
  sessionIndex?: number;
  notes: string;
  sets: ParsedExerciseSet[];
  resolvedExercise: ResolvedEntity | null;
}

export interface ParsedMilestone {
  location?: RowLocation;
  engagement: string;
  milestone: string;
  metric: string;
  value: string;
  sessionInterval: string;
  resolvedEngagement: ResolvedEntity | null;
  sessionIndex: number | null;
}

export interface ParsedDailyNote {
  health?: DailyHealth;
  metricLocations?: Map<string, RowLocation>;
  metrics: Record<string, string | number | null>;
  sessions: ParsedSession[];
  transactions: ParsedTransaction[];
  exercises: ParsedExercise[];
  milestones: ParsedMilestone[];
  valuationRates: ParsedValuationRate[];
  stoicism: { score: string | null; notes: string | null };
  adminEvents: AdminEvent[];
  confirmationLines?: string[];
  confirmationLocations?: RowLocation[];
  mealInspection: MealInspection;
}
