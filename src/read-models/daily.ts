import type { Database } from 'sql.js';
import { queryRows as rows, hasTableColumns as hasColumns } from './sql.ts';
import { finiteNumber as nullableNumber, trimmedText as nullableText } from './values.ts';
import { validateSchema } from './core-schema.ts';
import { parseDatabaseTime } from '../events.ts';
import { eventSignal, inferDailyActivity, inferSleepHours, type DailySessionSignal } from '../domain/daily-inference.ts';
import { normalizeValuationUnit } from '../domain/valuation.ts';
import { querySessions } from './calendar.ts';
import type { FinancialValuationOptions } from './finance.ts';

import type { DailyHealth } from '../logger/daily-health.ts';
import type { SessionQueryResult } from './calendar.ts';

export interface ImportedDailyNoteRecord {
  date: string;
  fileName: string;
  filePath: string;
  importedAt: string | null;
}

export interface DailyNoteSourceRecord {
  date: string;
  lifecycleState: string;
  parseStatus: string;
  lastError: string | null;
}

export interface MealImportComponentRecord {
  lifecycleState: 'ephemeral' | 'finalized';
  sourceFilePath: string;
  sourceChecksum: string;
  pluginVersion: string;
  rowCount: number;
  importedAt: string;
  updatedAt: string;
}

export interface DailyNoteIndexQueryResult {
  importedNotes: ImportedDailyNoteRecord[];
  noteSources: DailyNoteSourceRecord[];
  savedDates?: string[];
}

export interface DailyMetricsRecord {
  mood: number | null;
  energy: number | null;
  stress: number | null;
  weightKg: number | null;
  sleepHours: number | null;
  calories: number | null;
  proteinG: number | null;
  studied: number | null;
  worked: number | null;
  exercised: number | null;
  notes: string | null;
}

export interface DailyMealRecord {
  id: number;
  mealType: string | null;
  food: string;
  amountG: number | null;
  calories: number | null;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
  saltG: number | null;
  fiberG: number | null;
  cholesterolMg: number | null;
}

export interface DailyTransactionRecord {
  id: number;
  accountName: string;
  amount: number;
  engagement: string;
  description: string;
  currency: string;
  valuationAmount: number | null;
}

export interface DailyAssessmentQueryResult {
  health?: DailyHealth;
  sessionResult: SessionQueryResult;
  metrics: DailyMetricsRecord | null;
  meals: DailyMealRecord[];
  transactions: DailyTransactionRecord[];
  imported: boolean;
  importedAt: string | null;
  sourceState: DailyNoteSourceRecord | null;
  mealImport: MealImportComponentRecord | null;
}

export function queryDailyNoteIndex(db: Database): DailyNoteIndexQueryResult {
  validateSchema(db);
  const importedNotes = hasColumns(db, 'imported_notes', ['note_date', 'file_name', 'file_path', 'imported_at'])
    ? rows(db, `
        SELECT note_date, file_name, file_path, imported_at
        FROM imported_notes
        ORDER BY note_date DESC
      `).map((row) => ({
        date: String(row.note_date),
        fileName: String(row.file_name),
        filePath: String(row.file_path),
        importedAt: nullableText(row.imported_at),
      }))
    : [];
  const noteSources = hasColumns(db, 'note_sources', ['note_date', 'lifecycle_state', 'parse_status', 'last_error'])
    ? rows(db, `
        SELECT note_date, lifecycle_state, parse_status, last_error
        FROM note_sources
        ORDER BY note_date DESC
      `).map((row) => ({
        date: String(row.note_date),
        lifecycleState: String(row.lifecycle_state),
        parseStatus: String(row.parse_status),
        lastError: nullableText(row.last_error),
      }))
    : [];
  const savedDates=hasColumns(db,'daily_metrics',['date']) ? rows(db,'SELECT date FROM daily_metrics ORDER BY date DESC LIMIT 50').map(row=>String(row.date)) : [];
  return { importedNotes, noteSources, savedDates };
}

export function queryDailyAssessment(
  db: Database,
  date: string,
  todayDate: string,
  valuationOptions: FinancialValuationOptions = { label: 'EHM', referenceUnit: 'USD' },
  sleepDayBoundaryHour = 21,
  includePlanning = true,
): DailyAssessmentQueryResult {
  validateSchema(db);
  const sessionResult = querySessions(db, date, date, todayDate, includePlanning);
  const hasCoreMetrics = hasColumns(db, 'daily_metrics', [
    'date', 'mood', 'energy', 'stress', 'weight_kg', 'sleep_hours',
    'calories', 'protein_g',
  ]);
  const metricField = (field: string): string => hasColumns(db, 'daily_metrics', [field])
    ? field
    : `NULL AS ${field}`;
  const metricRows = hasCoreMetrics ? rows(db, `
    SELECT mood, energy, stress, weight_kg, sleep_hours,
           calories, protein_g,
           ${metricField('studied')}, ${metricField('worked')},
           ${metricField('exercised')}, ${metricField('notes')}
    FROM daily_metrics
    WHERE date = ?
  `, [date]) : [];
  const metricRow = metricRows[0];
  let metrics = metricRow ? {
    mood: nullableNumber(metricRow.mood),
    energy: nullableNumber(metricRow.energy),
    stress: nullableNumber(metricRow.stress),
    weightKg: nullableNumber(metricRow.weight_kg),
    sleepHours: nullableNumber(metricRow.sleep_hours),
    calories: nullableNumber(metricRow.calories),
    proteinG: nullableNumber(metricRow.protein_g),
    studied: nullableNumber(metricRow.studied),
    worked: nullableNumber(metricRow.worked),
    exercised: nullableNumber(metricRow.exercised),
    notes: nullableText(metricRow.notes),
  } : null;
  const detailedMeals = hasColumns(db, 'daily_meals', [
    'id', 'day', 'food', 'amount_g', 'calories', 'protein_g', 'carbs_g', 'fat_g',
    'salt_g', 'fiber_g', 'cholesterol_mg', 'meal_event_id',
  ]) && hasColumns(db, 'meal_events', ['id', 'meal_type']);
  const meals = detailedMeals
    ? rows(db, `
        SELECT daily_meal.id, meal_event.meal_type, daily_meal.food, daily_meal.amount_g,
               daily_meal.calories, daily_meal.protein_g, daily_meal.carbs_g,
               daily_meal.fat_g, daily_meal.salt_g, daily_meal.fiber_g,
               daily_meal.cholesterol_mg
        FROM daily_meals AS daily_meal
        LEFT JOIN meal_events AS meal_event ON meal_event.id = daily_meal.meal_event_id
        WHERE daily_meal.day = ?
        ORDER BY daily_meal.id
      `, [date]).map((row) => ({
        id: Number(row.id),
        mealType: nullableText(row.meal_type),
        food: String(row.food),
        amountG: nullableNumber(row.amount_g),
        calories: nullableNumber(row.calories),
        proteinG: nullableNumber(row.protein_g),
        carbsG: nullableNumber(row.carbs_g),
        fatG: nullableNumber(row.fat_g),
        saltG: nullableNumber(row.salt_g),
        fiberG: nullableNumber(row.fiber_g),
        cholesterolMg: nullableNumber(row.cholesterol_mg),
      }))
    : hasColumns(db, 'daily_meals', ['id', 'day', 'food', 'calories', 'protein_g'])
      ? rows(db, `SELECT id, food, calories, protein_g FROM daily_meals WHERE day = ? ORDER BY id`, [date])
        .map((row) => ({
          id: Number(row.id), mealType: null, food: String(row.food), amountG: null,
          calories: nullableNumber(row.calories), proteinG: nullableNumber(row.protein_g),
          carbsG: null, fatG: null, saltG: null, fiberG: null, cholesterolMg: null,
        }))
      : [];
  const mealAssessment = hasColumns(db, 'daily_meal_assessments', ['day', 'daily_calories_kcal', 'protein_g'])
    ? rows(db, 'SELECT daily_calories_kcal, protein_g FROM daily_meal_assessments WHERE day = ? LIMIT 1', [date])[0]
    : null;
  const activity = inferDailyActivity(sessionResult.events.map(eventSignal));
  const previousSleepSignals: DailySessionSignal[] = rows(db, `
    SELECT session.date, session.start_time, session.end_time,
           session_type.code AS session_type, engagement_type.code AS engagement_type,
           engagement.name AS engagement_name
    FROM sessions AS session
    JOIN engagements AS engagement ON engagement.id = session.engagement_id
    JOIN engagement_types AS engagement_type ON engagement_type.id = engagement.type_id
    LEFT JOIN session_types AS session_type ON session_type.id = session.session_type_id
    WHERE session.date = date(?, '-1 day')
  `, [date]).flatMap((row) => {
    const start = parseDatabaseTime(String(row.start_time ?? ''));
    const end = parseDatabaseTime(String(row.end_time ?? ''));
    return start == null || end == null || end <= start ? [] : [{
      date: String(row.date), startMinutes: start, endMinutes: end,
      sessionType: String(row.session_type ?? ''), engagementType: String(row.engagement_type ?? ''),
      engagementName: String(row.engagement_name ?? ''),
    }];
  });
  const inferredSleepHours = inferSleepHours(date, [
    ...previousSleepSignals,
    ...sessionResult.events.map(eventSignal),
  ], sleepDayBoundaryHour);
  metrics = {
    mood: metrics?.mood ?? null,
    energy: metrics?.energy ?? null,
    stress: metrics?.stress ?? null,
    weightKg: metrics?.weightKg ?? null,
    sleepHours: inferredSleepHours,
    calories: mealAssessment ? nullableNumber(mealAssessment.daily_calories_kcal) : metrics?.calories ?? null,
    proteinG: mealAssessment ? nullableNumber(mealAssessment.protein_g) : metrics?.proteinG ?? null,
    studied: activity.studied,
    worked: activity.worked,
    exercised: activity.exercised,
    notes: metrics?.notes ?? null,
  };
  const referenceUnit = normalizeValuationUnit(valuationOptions.referenceUnit) || 'USD';
  const valuationRateFor = (unit: string): number | null => {
    const unitKey = normalizeValuationUnit(unit);
    if (unitKey === referenceUnit) return 1;
    if (!hasColumns(db, 'valuation_rate_sets', ['id', 'rate_date'])
      || !hasColumns(db, 'valuation_rates', ['id', 'rate_set_id', 'unit_key', 'value'])) return null;
    const row = rows(db, `
      SELECT rate.value
      FROM valuation_rates AS rate
      JOIN valuation_rate_sets AS rate_set ON rate_set.id = rate.rate_set_id
      WHERE rate.unit_key = ? AND rate_set.rate_date <= ?
      ORDER BY rate_set.rate_date DESC, rate.id DESC
      LIMIT 1
    `, [unitKey, date])[0];
    return row == null ? null : Number(row.value);
  };
  const hasAccountCurrency = hasColumns(db, 'accounts', ['currency']);
  const transactions = hasColumns(db, 'transactions', ['id', 'account_id', 'date', 'amount', 'category', 'description'])
    && hasColumns(db, 'accounts', ['id', 'name'])
    ? rows(db, `
        SELECT t.id, a.name AS account_name, ${hasAccountCurrency ? 'a.currency' : "'Unspecified' AS currency"}, t.amount,
               COALESCE(e.name, CAST(t.category AS TEXT)) AS engagement_display,
               t.description
        FROM transactions AS t
        JOIN accounts AS a ON a.id = t.account_id
        LEFT JOIN engagements AS e ON CAST(e.id AS TEXT) = TRIM(CAST(t.category AS TEXT))
        WHERE t.date = ?
        ORDER BY t.id
      `, [date]).map((row) => {
        const amount = Number(row.amount);
        const currency = normalizeValuationUnit(String(row.currency ?? '')) || 'Unspecified';
        const rate = valuationRateFor(currency);
        return {
          id: Number(row.id), accountName: String(row.account_name), amount,
          engagement: String(row.engagement_display ?? ''), description: String(row.description ?? ''),
          currency, valuationAmount: rate == null && amount !== 0 ? null : amount * (rate ?? 0),
        };
      })
    : [];
  const importedRows = hasColumns(db, 'imported_notes', ['note_date', 'imported_at'])
    ? rows(db, `SELECT imported_at FROM imported_notes WHERE note_date = ? LIMIT 1`, [date])
    : [];
  const sourceRows = hasColumns(db, 'note_sources', ['note_date', 'lifecycle_state', 'parse_status', 'last_error'])
    ? rows(db, `
        SELECT note_date, lifecycle_state, parse_status, last_error
        FROM note_sources
        WHERE note_date = ?
        LIMIT 1
      `, [date])
    : [];
  const sourceRow = sourceRows[0];
  const mealImportRows = hasColumns(db, 'note_import_components', [
    'note_date', 'component', 'lifecycle_state', 'source_file_path', 'source_checksum',
    'plugin_version', 'row_count', 'imported_at', 'updated_at',
  ]) ? rows(db, `
    SELECT lifecycle_state, source_file_path, source_checksum, plugin_version,
           row_count, imported_at, updated_at
    FROM note_import_components
    WHERE note_date = ? AND component = 'meals'
    LIMIT 1
  `, [date]) : [];
  const mealImportRow = mealImportRows[0];
  return {
    sessionResult,
    metrics,
    meals,
    transactions,
    imported: importedRows.length > 0,
    importedAt: importedRows.length > 0 ? nullableText(importedRows[0].imported_at) : null,
    sourceState: sourceRow ? {
      date: String(sourceRow.note_date),
      lifecycleState: String(sourceRow.lifecycle_state),
      parseStatus: String(sourceRow.parse_status),
      lastError: nullableText(sourceRow.last_error),
    } : null,
    mealImport: mealImportRow ? {
      lifecycleState: String(mealImportRow.lifecycle_state) as 'ephemeral' | 'finalized',
      sourceFilePath: String(mealImportRow.source_file_path),
      sourceChecksum: String(mealImportRow.source_checksum),
      pluginVersion: String(mealImportRow.plugin_version),
      rowCount: Number(mealImportRow.row_count),
      importedAt: String(mealImportRow.imported_at),
      updatedAt: String(mealImportRow.updated_at),
    } : null,
  };
}
