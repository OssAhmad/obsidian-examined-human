/** Compatibility barrel for repository consumers. New code imports the owning read model. */
export { validateSchema } from './read-models/core-schema.ts';
export { inspectDatabase } from './read-models/database-inspection.ts';
export type { DatabaseInspection } from './read-models/database-inspection.ts';
export { queryCommandCatalog, queryFoodLibrary } from './read-models/command-catalog.ts';
export { queryExerciseDashboard } from './read-models/exercise.ts';
export { queryNutritionDashboard } from './read-models/nutrition.ts';
export { queryWeeklyAssessment, queryWeeklyPlan, queryWeeklyPlanIndex } from './read-models/weekly.ts';
export type {
  CommandAccountRecord,
  CommandCatalog,
  CommandEngagementRecord,
  CommandExerciseRecord,
  FoodLibraryRecord,
} from './read-models/command-catalog.ts';
export * from './read-models/calendar.ts';
export * from './read-models/daily.ts';
export * from './read-models/engagement.ts';
export * from './read-models/finance.ts';
export type * from './read-models/nutrition.ts';
export type * from './read-models/exercise.ts';
export type * from './read-models/weekly.ts';
