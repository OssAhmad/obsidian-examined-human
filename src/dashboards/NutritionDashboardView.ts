import { WorkspaceLeaf } from 'obsidian';
import { DashboardViewBase } from './DashboardViewBase.ts';
import { mealCaptureActions, renderDashboardCapture, type ContextualDashboardServices } from './contextual-capture.ts';
import { renderNutritionDashboard } from './nutrition-render.ts';
import type { NutritionDashboardQueryResult } from '../read-models/nutrition.ts';

export const EXAMINED_HUMAN_NUTRITION_DASHBOARD_VIEW_TYPE = 'examined-human-nutrition-dashboard';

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
    renderNutritionDashboard(this.contentEl, result, (host, day) => {
      renderDashboardCapture(host, this.app, this.plugin, {
        noun: 'food', actions: mealCaptureActions, fixedDate: day, add: false, edit: true,
      });
    });
  }
}
