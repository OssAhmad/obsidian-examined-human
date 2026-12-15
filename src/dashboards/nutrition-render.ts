import { createDashboardMetric, createDashboardPanel, dashboardCells, dashboardElement, dashboardTable,
  formatDashboardDate, formatDashboardDateLabel, formatDashboardNumber, humanizeDashboardCode,
  renderDashboardBars, renderDashboardTrend } from './dashboard-render.ts';
import type { NutritionDashboardQueryResult, NutritionDailyRecord } from '../read-models/nutrition.ts';

type NutritionRowCapture = (host: HTMLElement, day: string) => void;

function average(values: Array<number | null>): number | null {
  const available = values.filter((value): value is number => value != null && Number.isFinite(value));
  return available.length > 0 ? available.reduce((sum, value) => sum + value, 0) / available.length : null;
}

function latestDailyRecords(records: NutritionDailyRecord[]): NutritionDailyRecord[] {
  return records.slice(-24);
}

export function renderNutritionDashboard(container: HTMLElement, result: NutritionDashboardQueryResult, capture?: NutritionRowCapture): void {
    const avgCalories = average(result.daily.map((day) => day.calories));
    const avgProtein = average(result.daily.map((day) => day.proteinG));
    const metrics = dashboardElement(container, 'div', { cls: 'examined-human-domain-metrics' });
    createDashboardMetric(metrics, 'Recorded days', formatDashboardNumber(result.recordedDays, 0), `${result.missingCaloriesDays} without calories`);
    createDashboardMetric(metrics, 'Average calories', avgCalories == null ? '—' : `${formatDashboardNumber(avgCalories, 0)} kcal`, 'Days with a calorie value');
    createDashboardMetric(metrics, 'Average protein', avgProtein == null ? '—' : `${formatDashboardNumber(avgProtein, 1)} g`, 'Days with a protein value');
    const panels = dashboardElement(container, 'div', { cls: 'examined-human-domain-panel-grid' });
    renderCalorieTrend(panels, result);
    renderProteinTrend(panels, result);
    renderMealMix(panels, result);
    renderFoods(panels, result);
    renderRecentDays(panels, result, capture);
}

function renderCalorieTrend(container: HTMLElement, result: NutritionDashboardQueryResult): void {
    const records = latestDailyRecords(result.daily).filter((day) => day.calories != null);
    const panel = createDashboardPanel(container, 'Calories', 'Latest 24 recorded days in the selected period');
    renderDashboardTrend(panel, records.map((day) => ({
      label: formatDashboardDateLabel(day.date,'MMM D'),
      value: day.calories ?? 0,
      displayValue: `${formatDashboardNumber(day.calories ?? 0, 0)}`,
      ariaLabel: `${formatDashboardDate(day.date)}, calories`,
    })));
  }

function renderProteinTrend(container: HTMLElement, result: NutritionDashboardQueryResult): void {
    const records = latestDailyRecords(result.daily).filter((day) => day.proteinG != null);
    const panel = createDashboardPanel(container, 'Protein', 'Latest 24 recorded days in the selected period');
    renderDashboardTrend(panel, records.map((day) => ({
      label: formatDashboardDateLabel(day.date,'MMM D'),
      value: day.proteinG ?? 0,
      displayValue: `${formatDashboardNumber(day.proteinG ?? 0, 0)} g`,
      ariaLabel: `${formatDashboardDate(day.date)}, protein`,
    })));
  }

function renderMealMix(container: HTMLElement, result: NutritionDashboardQueryResult): void {
    const panel = createDashboardPanel(container, 'Meal-type calories', 'Structured food rows grouped by meal');
    renderDashboardBars(panel, result.mealTypes.map((meal) => ({
      label: humanizeDashboardCode(meal.mealType),
      value: meal.calories,
      displayValue: `${formatDashboardNumber(meal.calories, 0)} kcal`,
      detail: `${meal.itemCount} foods · ${formatDashboardNumber(meal.proteinG, 1)} g protein`,
    })));
  }

function renderFoods(container: HTMLElement, result: NutritionDashboardQueryResult): void {
    const panel = createDashboardPanel(container, 'Top foods by calories', 'Structured food items in the selected period');
    renderDashboardBars(panel, result.topFoods.slice(0, 12).map((food) => ({
      label: food.food,
      value: food.calories,
      displayValue: `${formatDashboardNumber(food.calories, 0)} kcal`,
      detail: `${food.timesLogged} logs · ${formatDashboardNumber(food.proteinG, 1)} g protein`,
    })));
  }

function renderRecentDays(container: HTMLElement, result: NutritionDashboardQueryResult, capture?: NutritionRowCapture): void {
    const records = [...result.daily].reverse().slice(0, 20);
    const panel = createDashboardPanel(container, 'Recent nutrition days', 'Effective values prefer Schema v1 assessment snapshots', true);
    if (records.length === 0) {
      dashboardElement(panel, 'div', { cls: 'examined-human-domain-empty', text: 'No nutrition days were recorded in this period.' });
      return;
    }
    const wrap = dashboardElement(panel, 'div', { cls: 'examined-human-exercise-table-wrap' });
    const table = dashboardTable(wrap, ['Date', 'Calories', 'Protein', 'Entries'], { cls: 'examined-human-domain-table' });
    const body = dashboardElement(table, 'tbody');
    for (const day of records) {
      const row = dashboardElement(body, 'tr');
      dashboardCells(row, [
        formatDashboardDate(day.date),
        day.calories == null ? '—' : `${formatDashboardNumber(day.calories, 0)} kcal`,
        day.proteinG == null ? '—' : `${formatDashboardNumber(day.proteinG, 1)} g`,
      ]);
      capture?.(dashboardElement(row, 'td'), day.date);
      if (!capture) dashboardElement(row, 'td', {text: '-'});
    }
  }
