import { moment, type WorkspaceLeaf } from 'obsidian';
import { DashboardViewBase } from './DashboardViewBase.ts';
import { exerciseRenderState, renderExerciseDashboard } from './exercise-render.ts';
import { openDashboardEntry, renderDashboardCapture, type ContextualDashboardServices } from './contextual-capture.ts';
import { ExerciseMuscleMappingModal } from './ExerciseMuscleMappingModal.ts';
import type { ExerciseDashboardQueryResult } from '../read-models/exercise.ts';

export const EXAMINED_HUMAN_EXERCISE_DASHBOARD_VIEW_TYPE = 'examined-human-exercise-dashboard';

export class ExerciseDashboardView extends DashboardViewBase<ExerciseDashboardQueryResult, ContextualDashboardServices> {
  private readonly dashboardState = exerciseRenderState();

  constructor(leaf: WorkspaceLeaf, plugin: ContextualDashboardServices) { super(leaf, plugin); }
  getViewType(): string { return EXAMINED_HUMAN_EXERCISE_DASHBOARD_VIEW_TYPE; }
  getDisplayText(): string { return 'Examined Human - Exercise'; }
  getIcon(): string { return 'dumbbell'; }
  protected dashboardTitle(): string { return 'Exercise'; }

  protected loadDashboard(startDate: string | null, endDate: string): Promise<ExerciseDashboardQueryResult> {
    return this.plugin.database.exerciseDashboard(this.plugin.settings.databasePath, startDate, endDate, moment().format('YYYY-MM-DD'));
  }

  protected renderDashboard(result: ExerciseDashboardQueryResult): void {
    this.renderToolbar(this.periodLabel(), (controls) => {
      renderDashboardCapture(controls, this.app, this.plugin, {
        noun: 'workout', actions: [{ section: 'Sessions', label: 'Workout' }], prefill: ['', '', 'exercise'],
      });
      const mapping = controls.createEl('button', { type: 'button', text: 'Edit muscle mappings' });
      mapping.addEventListener('click', () => new ExerciseMuscleMappingModal(this.app, this.plugin).open());
    });
    renderExerciseDashboard(this.contentEl,result,this.dashboardState,{
      workoutWorkload:result.workoutWorkload,
      editWorkout:workout=>openDashboardEntry(this.app,this.plugin,workout.date,'Sessions',{recordId:workout.id}),
      addExercise:workout=>openDashboardEntry(this.app,this.plugin,workout.date,'Exercise Details',{ownerSessionId:workout.id}),
      editExercise:(workout,exercise)=>openDashboardEntry(this.app,this.plugin,workout.date,'Exercise Details',{recordId:exercise.sessionExerciseId}),
      editMapping:exercise=>new ExerciseMuscleMappingModal(this.app,this.plugin,{id:exercise.exerciseId,name:exercise.name}).open(),
    });
  }
}
