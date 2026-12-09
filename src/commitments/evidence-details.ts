import type { Database } from 'sql.js';
import { hasTableColumns, queryRows } from '../read-models/sql.ts';
import type { Period } from './schedule.ts';

export const NUTRITION_COLUMNS: Readonly<Record<string, string>> = {
  'nutrition.calories': 'calories', 'nutrition.protein': 'protein_g', 'nutrition.carbs': 'carbs_g',
  'nutrition.fat': 'fat_g', 'nutrition.salt': 'salt_g', 'nutrition.fiber': 'fiber_g', 'nutrition.cholesterol': 'cholesterol_mg',
};

export interface SessionEvidenceRow {
  id: string;
  date: string;
  engagementId: number;
  engagementName?: string;
  start: number;
  end: number;
  includedStart: number;
  includedEnd: number;
  sessionType: string | null;
}

export interface ServingEvidenceRow {
  id: string;
  date: string;
  food: string;
  meal: string | null;
  grams: number | null;
  value: number;
}

export function importedServingEvidence(db: Database, field: string, period: Period, includedDates: ReadonlySet<string>): ServingEvidenceRow[] {
  const column = NUTRITION_COLUMNS[field];
  if (!column || !includedDates.size || !hasTableColumns(db, 'daily_meals', ['id', 'day', 'food', 'meal_event_id', 'amount_g', column])
    || !hasTableColumns(db, 'meal_events', ['id', 'meal_type'])) return [];
  return queryRows(db, 'SELECT m.id,m.day,m.food,m.amount_g,e.meal_type,m.' + column + ' AS amount FROM daily_meals m ' +
    'LEFT JOIN meal_events e ON e.id=m.meal_event_id WHERE m.day BETWEEN ? AND ? ORDER BY m.day,m.id',
  [period.start, period.end]).flatMap(row => {
    if (!includedDates.has(String(row.day)) || typeof row.amount !== 'number' || !Number.isFinite(row.amount)) return [];
    return [{ id: 'stored:' + String(row.id), date: String(row.day), food: String(row.food), meal: row.meal_type == null ? null : String(row.meal_type),
      grams: typeof row.amount_g === 'number' ? row.amount_g : null, value: row.amount }];
  });
}
