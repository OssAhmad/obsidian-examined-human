import type { DailyRequest } from '../logger/service.ts';
import type { ExaminedHumanSettings } from '../settings-model.ts';

type DailySource = Pick<DailyRequest, 'noteDate' | 'todayDate' | 'fileName' | 'filePath' | 'sourceText' | 'replaceExisting' | 'activeMarkdownOnly'>;

/** One settings snapshot for all Daily preview, review and import surfaces.
 * Capturing the weekday policy here also keeps a confirmed request stable if
 * Settings changes between preview and confirmation. */
export function dailyNutritionThresholds(settings: ExaminedHumanSettings) {
  return {
    mealCalorieLimitKcal: settings.mealCalorieLimitKcal,
    dailyCalorieLimitKcal: settings.dailyCalorieLimitKcal,
    minimumProteinG: settings.minimumProteinG,
  };
}

export function dailyRequest<T extends Omit<DailySource, 'sourceText'>>(settings: ExaminedHumanSettings, source: T): T & Omit<DailyRequest, keyof DailySource> {
  return {
    ...source,
    databasePath: settings.databasePath,
    nutritionThresholds: dailyNutritionThresholds(settings),
    valuationLabel: settings.valuationUnitLabel,
    valuationReferenceUnit: settings.valuationReferenceUnit,
    sleepDayBoundaryHour: settings.sleepDayBoundaryHour,
    firstDayOfWeek: settings.firstDayOfWeek,
  };
}
