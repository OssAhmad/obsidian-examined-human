import { findEntriesMarker, findFormSection } from '../forms/form-document.ts';
import { rowError, type RowDiagnostics } from '../forms/row-diagnostics.ts';

export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snacks'] as const;
export const COUNTED_MEAL_TYPES = ['breakfast', 'lunch', 'dinner'] as const;

export type MealType = typeof MEAL_TYPES[number];
export type MealClassificationSource = 'default' | 'manual' | 'meal_limit' | 'manual_and_meal_limit';

export interface NutritionThresholds {
  mealCalorieLimitKcal: number;
  dailyCalorieLimitKcal: number;
  minimumProteinG: number;
}

export interface ParsedMealItem {
  ordinal: number;
  foodId: number;
  food: string;
  amountG: number;
  caloriesKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  saltG: number;
  fiberG: number | null;
  cholesterolMg: number | null;
}

export interface EvaluatedMeal {
  type: MealType;
  presentInNote: boolean;
  recordedIsLeisure: 0 | 1;
  evaluatedIsLeisure: 0 | 1;
  classificationSource: MealClassificationSource;
  calorieLimitKcal: number | null;
  totalCaloriesKcal: number;
  totalProteinG: number;
  items: ParsedMealItem[];
}

export interface NutritionMetricSnapshot {
  dailyMetricsCaloriesKcal: number | null;
  mealItemsCaloriesKcal: number;
  dailyCaloriesKcal: number | null;
  dailyCalorieSource: 'daily_metrics' | 'meal_items' | 'higher_of_both' | 'missing';
  proteinG: number | null;
  recordedDieted: 0 | 1 | null;
  evaluatedDieted: 0 | 1 | null;
}

export interface MealInspection {
  ready: boolean;
  errors: string[];
  warnings: string[];
  thresholds: NutritionThresholds;
  meals: EvaluatedMeal[];
  nutrition: NutritionMetricSnapshot;
  countedMeals: 3;
  directLeisureMeals: number;
  dailyLimitExceeded: boolean;
  leisureMeals: number;
  foodRowCount: number;
}

interface ParsedMealSection {
  type: MealType;
  presentInNote: boolean;
  recordedIsLeisure: 0 | 1;
  items: ParsedMealItem[];
}

function sectionBody(content: string, name: string): string | null {
  return findFormSection(content, name)?.content ?? null;
}

function parseOptionalNumber(
  raw: string | null,
  label: string,
  errors: string[],
): number | null {
  if (raw == null || raw.trim() === '') return null;
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value < 0) {
    errors.push(`${label} must be a non-negative number.`);
    return null;
  }
  return value;
}

function metricValue(body: string | null, key: string): string | null {
  if (body == null) return null;
  const match = new RegExp(`^${key}:[ \\t]*(.*?)[ \\t]*$`, 'im').exec(body);
  return match?.[1] ?? null;
}

function parseOptionalFlag(raw: string | null, label: string, errors: string[]): 0 | 1 | null {
  if (raw == null || raw.trim() === '') return null;
  const normalized = raw.trim();
  if (normalized === '0') return 0;
  if (normalized === '1') return 1;
  errors.push(`${label} must be blank, 0, or 1.`);
  return null;
}

function parseAmountG(raw: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*(?:g)?$/i.exec(raw.trim());
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function parseMealItems(db: Database, segment: string, type: MealType, errors: string[], diagnostics?: RowDiagnostics, offset = 0): ParsedMealItem[] {
  const marker = findEntriesMarker(segment);
  if (!marker) {
    errors.push(`${type} is missing its ENTRIES: marker.`);
    return [];
  }

  const items: ParsedMealItem[] = [];
  const firstLine = diagnostics?.line(type, offset + marker.end).line;
  for (const [index, originalLine] of segment.slice(marker.end).split(/\r?\n/).entries()) {
    const line = originalLine.trim().replace(/^[-*]\s+/, '');
    if (!line) continue;
    const reject = (message: string) => errors.push(rowError(
      firstLine == null ? undefined : { line: firstLine + index, section: type, text: originalLine },
      message,
    ));
    const fields = line.split('|').map((field) => field.trim());
    if (fields.length !== 2) {
      reject(`${type} row "${line}" must use food | amount_g.`);
      continue;
    }
    const [foodRaw, amountRaw] = fields;
    if (!foodRaw) {
      reject(`${type} contains a food row with an empty food name.`);
      continue;
    }
    const amountG = parseAmountG(amountRaw);
    if (amountG == null) {
      reject(`${type} food "${foodRaw}" has invalid gram amount: ${amountRaw || '(blank)'}.`);
      continue;
    }
    const food = resolveFood(db, foodRaw);
    if (!food) {
      reject(`${type} food "${foodRaw}" is not in the Food Library. Add a canonical food or food alias before importing.`);
      continue;
    }
    const multiplier = amountG / 100;
    items.push({
      ordinal: items.length + 1,
      foodId: food.id,
      food: food.name,
      amountG,
      caloriesKcal: food.caloriesKcalPer100g * multiplier,
      proteinG: food.proteinGPer100g * multiplier,
      carbsG: food.carbsGPer100g * multiplier,
      fatG: food.fatGPer100g * multiplier,
      saltG: food.saltGPer100g * multiplier,
      fiberG: food.fiberGPer100g == null ? null : food.fiberGPer100g * multiplier,
      cholesterolMg: food.cholesterolMgPer100g == null ? null : food.cholesterolMgPer100g * multiplier,
    });
  }
  return items;
}

function parseMealSections(db: Database, body: string, errors: string[], warnings: string[], diagnostics?: RowDiagnostics, offset = 0): ParsedMealSection[] {
  const heading = /^######\s+(Breakfast|Lunch|Dinner|Snacks)\s*$/gim;
  const matches = [...body.matchAll(heading)];
  const parsed = new Map<MealType, ParsedMealSection>();

  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index];
    const type = match[1].toLowerCase() as MealType;
    if (parsed.has(type)) {
      errors.push(rowError(diagnostics?.line(type, offset + (match.index ?? 0)), `Meals contains more than one ${type} heading.`));
      if (diagnostics) {
        // Check the duplicate's rows too, without adding those rows to the preview.
        const start = (match.index ?? 0) + match[0].length;
        const end = matches[index + 1]?.index ?? body.length;
        parseMealItems(db, body.slice(start, end), type, errors, diagnostics, offset + start);
      }
      continue;
    }
    const start = (match.index ?? 0) + match[0].length;
    const end = index + 1 < matches.length ? matches[index + 1].index ?? body.length : body.length;
    const segment = body.slice(start, end);
    const flag = /^is_leisure:[ \t]*(.*?)[ \t]*$/im.exec(segment);
    const flagErrors: string[] = [];
    const parsedFlag = parseOptionalFlag(flag?.[1] ?? null, `${type} is_leisure`, flagErrors);
    const flagLocation = flag ? diagnostics?.line(type, offset + start + flag.index) : undefined;
    for (const error of flagErrors) errors.push(rowError(flagLocation, error));
    if (type === 'snacks' && parsedFlag === 1) {
      warnings.push('Snacks never count as an individual leisure meal; its is_leisure value was ignored.');
    }
    parsed.set(type, {
      type,
      presentInNote: true,
      recordedIsLeisure: type === 'snacks' ? 0 : parsedFlag ?? 0,
      items: parseMealItems(db, segment, type, errors, diagnostics, offset + start),
    });
  }

  return MEAL_TYPES.map((type) => {
    const existing = parsed.get(type);
    if (existing) return existing;
    warnings.push(`${type} is missing and will be evaluated as an empty, non-leisure meal.`);
    return { type, presentInNote: false, recordedIsLeisure: 0, items: [] };
  });
}

function evaluateMeal(section: ParsedMealSection, thresholds: NutritionThresholds): EvaluatedMeal {
  const totalCaloriesKcal = section.items.reduce((total, item) => total + item.caloriesKcal, 0);
  const totalProteinG = section.items.reduce((total, item) => total + item.proteinG, 0);
  const limitApplied = section.type !== 'snacks'
    && thresholds.mealCalorieLimitKcal > 0
    && totalCaloriesKcal > thresholds.mealCalorieLimitKcal;
  const manual = section.type !== 'snacks' && section.recordedIsLeisure === 1;
  const evaluatedIsLeisure: 0 | 1 = manual || limitApplied ? 1 : 0;
  let classificationSource: MealClassificationSource = 'default';
  if (manual && limitApplied) classificationSource = 'manual_and_meal_limit';
  else if (manual) classificationSource = 'manual';
  else if (limitApplied) classificationSource = 'meal_limit';

  return {
    type: section.type,
    presentInNote: section.presentInNote,
    recordedIsLeisure: section.recordedIsLeisure,
    evaluatedIsLeisure,
    classificationSource,
    calorieLimitKcal: section.type !== 'snacks' && thresholds.mealCalorieLimitKcal > 0
      ? thresholds.mealCalorieLimitKcal
      : null,
    totalCaloriesKcal,
    totalProteinG,
    items: section.items,
  };
}

function evaluateDieted(
  dailyCaloriesKcal: number | null,
  proteinG: number | null,
  recordedDieted: 0 | 1 | null,
  thresholds: NutritionThresholds,
  errors: string[],
): 0 | 1 | null {
  const calorieRuleEnabled = thresholds.dailyCalorieLimitKcal > 0;
  const proteinRuleEnabled = thresholds.minimumProteinG > 0;
  if (!calorieRuleEnabled && !proteinRuleEnabled) return recordedDieted;
  if (calorieRuleEnabled && dailyCaloriesKcal == null) {
    errors.push('Daily Metrics calories is required while the daily calorie limit is enabled.');
  }
  if (proteinRuleEnabled && proteinG == null) {
    errors.push('Daily Metrics protein_g is required while the minimum protein setting is enabled.');
  }
  if ((calorieRuleEnabled && dailyCaloriesKcal == null) || (proteinRuleEnabled && proteinG == null)) return null;
  const caloriesPass = !calorieRuleEnabled || (dailyCaloriesKcal ?? 0) <= thresholds.dailyCalorieLimitKcal;
  const proteinPass = !proteinRuleEnabled || (proteinG ?? 0) >= thresholds.minimumProteinG;
  return caloriesPass && proteinPass ? 1 : 0;
}

export function inspectMeals(db: Database, content: string, thresholds: NutritionThresholds, reviewSections?: ReadonlyMap<string, string>, diagnostics?: RowDiagnostics): MealInspection {
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const label of ['mealCalorieLimitKcal', 'dailyCalorieLimitKcal', 'minimumProteinG'] as const) {
    const value = thresholds[label];
    if (!Number.isFinite(value) || value < 0) errors.push(`${label} must be a non-negative number.`);
  }

  const mealsBody = reviewSections ? reviewSections.get('meals') ?? null : sectionBody(content, 'Meals');
  const dailyMetricsBody = reviewSections ? reviewSections.get('daily metrics') ?? null : sectionBody(content, 'Daily Metrics');
  if (mealsBody == null) errors.push('The Daily Note does not contain a ##### Meals section.');
  if (dailyMetricsBody == null) errors.push('The Daily Note does not contain a ##### Daily Metrics section.');

  const parsedSections = mealsBody == null
    ? MEAL_TYPES.map((type) => ({ type, presentInNote: false, recordedIsLeisure: 0 as const, items: [] }))
    : parseMealSections(db, mealsBody, errors, warnings, diagnostics, findFormSection(content, 'Meals')?.contentStart);
  const dailyMetricsCaloriesKcal = parseOptionalNumber(
    metricValue(dailyMetricsBody, 'calories'),
    'Daily Metrics calories',
    errors,
  );
  const dailyMetricsProteinG = parseOptionalNumber(
    metricValue(dailyMetricsBody, 'protein_g'),
    'Daily Metrics protein_g',
    errors,
  );
  const recordedDieted = parseOptionalFlag(
    metricValue(dailyMetricsBody, 'dieted'),
    'Daily Metrics dieted',
    errors,
  );
  const meals = parsedSections.map((section) => evaluateMeal(section, thresholds));
  const foodRowCount = meals.reduce((total, meal) => total + meal.items.length, 0);
  const mealItemsCaloriesKcal = meals.reduce((total, meal) => total + meal.totalCaloriesKcal, 0);
  const proteinG = meals.reduce((total, meal) => total + meal.totalProteinG, 0);
  const dailyCaloriesKcal: number | null = mealsBody == null ? null : mealItemsCaloriesKcal;
  const dailyCalorieSource: NutritionMetricSnapshot['dailyCalorieSource'] = mealsBody == null
    ? 'missing'
    : 'meal_items';
  if (dailyMetricsCaloriesKcal != null && dailyCaloriesKcal != null
    && Math.abs(dailyMetricsCaloriesKcal - dailyCaloriesKcal) > 0.005) {
    warnings.push(
      `Structured foods total ${mealItemsCaloriesKcal} kcal, while Daily Metrics calories says ${dailyMetricsCaloriesKcal}; the calculated food total was used.`,
    );
  }
  if (dailyMetricsProteinG != null && Math.abs(dailyMetricsProteinG - proteinG) > 0.005) {
    warnings.push(
      `Structured foods total ${proteinG} g protein, while Daily Metrics protein_g says ${dailyMetricsProteinG}; the calculated food total was used.`,
    );
  }
  const evaluatedDieted = evaluateDieted(
    dailyCaloriesKcal,
    proteinG,
    recordedDieted,
    thresholds,
    errors,
  );
  const directLeisureMeals = meals
    .filter((meal) => meal.type !== 'snacks')
    .reduce((total, meal) => total + meal.evaluatedIsLeisure, 0);
  const dailyLimitExceeded = thresholds.dailyCalorieLimitKcal > 0
    && dailyCaloriesKcal != null
    && dailyCaloriesKcal > thresholds.dailyCalorieLimitKcal;
  const leisureMeals = dailyLimitExceeded ? Math.max(directLeisureMeals, 2) : directLeisureMeals;

  return {
    ready: errors.length === 0,
    errors,
    warnings,
    thresholds: { ...thresholds },
    meals,
    nutrition: {
      dailyMetricsCaloriesKcal,
      mealItemsCaloriesKcal,
      dailyCaloriesKcal,
      dailyCalorieSource,
      proteinG,
      recordedDieted,
      evaluatedDieted,
    },
    countedMeals: 3,
    directLeisureMeals,
    dailyLimitExceeded,
    leisureMeals,
    foodRowCount,
  };
}
import type { Database } from 'sql.js';
import { resolveFood } from './database-utils.ts';
