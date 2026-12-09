import { moment, WorkspaceLeaf } from 'obsidian';
import {
  createDashboardMetric,
  createDashboardPanel,
  DashboardViewBase,
  formatDashboardDate,
  formatDashboardNumber,
  humanizeDashboardCode,
  renderDashboardBars,
  renderDashboardTrend,
} from './DashboardViewBase.ts';
import { mealCaptureActions, renderDashboardCapture, type ContextualDashboardServices } from './contextual-capture.ts';
import type { NutritionDashboardQueryResult, NutritionDailyRecord } from '../read-models/nutrition.ts';

export const EXAMINED_HUMAN_NUTRITION_DASHBOARD_VIEW_TYPE = 'examined-human-nutrition-dashboard';

function average(values: Array<number | null>): number | null {
  const available = values.filter((value): value is number => value != null && Number.isFinite(value));
  return available.length > 0 ? available.reduce((sum, value) => sum + value, 0) / available.length : null;
}

function latestDailyRecords(records: NutritionDailyRecord[]): NutritionDailyRecord[] {
  return records.slice(-24);
}

export class NutritionDashboardView extends DashboardViewBase<NutritionDashboardQueryResult, ContextualDashboardServices> {
  constructor(leaf: WorkspaceLeaf, plugin: ContextualDashboardServices) {
    super(leaf, plugin);
  }

  getViewType(): string {
    return EXAMINED_HUMAN_NUTRITION_DASHBOARD_VIEW_TYPE;
  }

  getDisplayText(): string {
    return 'Examined Human — Nutrition';
  }

  getIcon(): string {
    return 'utensils';
  }

  protected dashboardTitle(): string {
    return 'Nutrition';
  }

  protected loadDashboard(startDate: string | null, endDate: string): Promise<NutritionDashboardQueryResult> {
    return this.plugin.database.nutritionDashboard(this.plugin.settings.databasePath, startDate, endDate);
  }

  protected renderDashboard(result: NutritionDashboardQueryResult): void {
    this.renderToolbar(`${this.periodLabel()} · Recorded nutrition observations`, controls => {
      renderDashboardCapture(controls, this.app, this.plugin, { noun: 'food', actions: mealCaptureActions, edit: true });
    });
    const avgCalories = average(result.daily.map((day) => day.calories));
    const avgProtein = average(result.daily.map((day) => day.proteinG));
    const metrics = this.contentEl.createDiv({ cls: 'examined-human-domain-metrics' });
    createDashboardMetric(metrics, 'Recorded days', formatDashboardNumber(result.recordedDays, 0), `${result.missingCaloriesDays} without calories`);
    createDashboardMetric(metrics, 'Average calories', avgCalories == null ? '—' : `${formatDashboardNumber(avgCalories, 0)} kcal`, 'Days with a calorie value');
    createDashboardMetric(metrics, 'Average protein', avgProtein == null ? '—' : `${formatDashboardNumber(avgProtein, 1)} g`, 'Days with a protein value');
    const panels = this.contentEl.createDiv({ cls: 'examined-human-domain-panel-grid' });
    this.renderCalorieTrend(panels, result);
    this.renderProteinTrend(panels, result);
    this.renderMealMix(panels, result);
    this.renderFoods(panels, result);
    this.renderRecentDays(panels, result);
  }

  private renderCalorieTrend(container: HTMLElement, result: NutritionDashboardQueryResult): void {
    const records = latestDailyRecords(result.daily).filter((day) => day.calories != null);
    const panel = createDashboardPanel(container, 'Calories', 'Latest 24 recorded days in the selected period');
    renderDashboardTrend(panel, records.map((day) => ({
      label: moment(day.date, 'YYYY-MM-DD', true).format('MMM D'),
      value: day.calories ?? 0,
      displayValue: `${formatDashboardNumber(day.calories ?? 0, 0)}`,
      ariaLabel: `${formatDashboardDate(day.date)}, calories`,
    })));
  }

  private renderProteinTrend(container: HTMLElement, result: NutritionDashboardQueryResult): void {
    const records = latestDailyRecords(result.daily).filter((day) => day.proteinG != null);
    const panel = createDashboardPanel(container, 'Protein', 'Latest 24 recorded days in the selected period');
    renderDashboardTrend(panel, records.map((day) => ({
      label: moment(day.date, 'YYYY-MM-DD', true).format('MMM D'),
      value: day.proteinG ?? 0,
      displayValue: `${formatDashboardNumber(day.proteinG ?? 0, 0)} g`,
      ariaLabel: `${formatDashboardDate(day.date)}, protein`,
    })));
  }

  private renderMealMix(container: HTMLElement, result: NutritionDashboardQueryResult): void {
    const panel = createDashboardPanel(container, 'Meal-type calories', 'Structured food rows grouped by meal');
    renderDashboardBars(panel, result.mealTypes.map((meal) => ({
      label: humanizeDashboardCode(meal.mealType),
      value: meal.calories,
      displayValue: `${formatDashboardNumber(meal.calories, 0)} kcal`,
      detail: `${meal.itemCount} foods · ${formatDashboardNumber(meal.proteinG, 1)} g protein`,
    })));
  }

  private renderFoods(container: HTMLElement, result: NutritionDashboardQueryResult): void {
    const panel = createDashboardPanel(container, 'Top foods by calories', 'Structured food items in the selected period');
    renderDashboardBars(panel, result.topFoods.slice(0, 12).map((food) => ({
      label: food.food,
      value: food.calories,
      displayValue: `${formatDashboardNumber(food.calories, 0)} kcal`,
      detail: `${food.timesLogged} logs · ${formatDashboardNumber(food.proteinG, 1)} g protein`,
    })));
  }

  private renderRecentDays(container: HTMLElement, result: NutritionDashboardQueryResult): void {
    const records = [...result.daily].reverse().slice(0, 20);
    const panel = createDashboardPanel(container, 'Recent nutrition days', 'Effective values prefer Schema v1 assessment snapshots', true);
    if (records.length === 0) {
      panel.createDiv({ cls: 'examined-human-domain-empty', text: 'No nutrition days were recorded in this period.' });
      return;
    }
    const wrap = panel.createDiv({ cls: 'examined-human-exercise-table-wrap' });
    const table = wrap.createEl('table', { cls: 'examined-human-domain-table' });
    const head = table.createEl('thead').createEl('tr');
    for (const label of ['Date', 'Calories', 'Protein', 'Entries']) head.createEl('th', { text: label });
    const body = table.createEl('tbody');
    for (const day of records) {
      const row = body.createEl('tr');
      row.createEl('td', { text: formatDashboardDate(day.date) });
      row.createEl('td', { text: day.calories == null ? '—' : `${formatDashboardNumber(day.calories, 0)} kcal` });
      row.createEl('td', { text: day.proteinG == null ? '—' : `${formatDashboardNumber(day.proteinG, 1)} g` });
      renderDashboardCapture(row.createEl('td'), this.app, this.plugin, {
        noun: 'food', actions: mealCaptureActions, fixedDate: day.date, add: false, edit: true,
      });
    }
  }
}
