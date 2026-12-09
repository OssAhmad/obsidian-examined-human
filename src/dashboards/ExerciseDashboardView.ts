import { moment, type WorkspaceLeaf } from 'obsidian';
import { DashboardViewBase, formatDashboardDate, formatDashboardDuration, formatDashboardNumber } from './DashboardViewBase.ts';
import { renderExerciseMuscles } from './exercise-muscle-map.ts';
import { openDashboardEntry, renderDashboardCapture, type ContextualDashboardServices } from './contextual-capture.ts';
import { ExerciseMuscleMappingModal } from './ExerciseMuscleMappingModal.ts';
import type { ExerciseDashboardQueryResult, ExerciseWorkoutRecord } from '../read-models/exercise.ts';
import type { LoggedExercise, LoggedSet } from '../read-models/exercise-workload.ts';

export const EXAMINED_HUMAN_EXERCISE_DASHBOARD_VIEW_TYPE = 'examined-human-exercise-dashboard';
const PAGE_SIZE = 30;

export class ExerciseDashboardView extends DashboardViewBase<ExerciseDashboardQueryResult, ContextualDashboardServices> {
  private selectedWorkout: number | null = null;
  private visibleCount = PAGE_SIZE;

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
    const layout = this.contentEl.createDiv({ cls: 'eh-exercise-layout' });
    const navigation = layout.createEl('nav', { cls: 'eh-exercise-nav', attr: { 'aria-label': 'Workouts' } });
    const detail = layout.createEl('section', { cls: 'eh-exercise-detail', attr: { 'aria-label': 'Exercise details' } });
    const matchingWorkout = result.recentWorkouts.find((workout) => workout.id === this.selectedWorkout);
    this.selectedWorkout = matchingWorkout?.id ?? null;
    const buttons = new Map<number | null, HTMLButtonElement>();
    function addNavigationButton(date: string, label: string, workoutId: number | null) {
      const button = navigation.createEl('button', { type: 'button', cls: 'eh-exercise-navigation-button' });
      if (date) button.createEl('small', { text: date });
      button.createSpan({ text: label });
      buttons.set(workoutId, button);
      return button;
    }
    const select = (workout: ExerciseWorkoutRecord | null) => {
      this.selectedWorkout = workout?.id ?? null;
      detail.empty();
      for (const [id, button] of buttons) {
        button.setAttribute('aria-pressed', String(id === this.selectedWorkout));
      }
      if (workout) this.renderWorkout(detail, workout, result);
      else this.renderRecentMuscles(detail, result);
    };
    addNavigationButton('', 'My Muscles Today', null).addEventListener('click', () => select(null));
    const workoutList = navigation.createDiv({ cls: 'eh-exercise-navigation-workouts' });
    let count = 0;
    const showWorkouts = () => {
      for (const workout of result.recentWorkouts.slice(count, this.visibleCount)) {
        const button = addNavigationButton(formatDashboardDate(workout.date), workout.engagementName, workout.id);
        workoutList.appendChild(button);
        button.addEventListener('click', () => select(workout));
        button.setAttribute('aria-pressed', String(workout.id === this.selectedWorkout));
        count++;
      }
    };
    showWorkouts();
    if (result.recentWorkouts.length === 0) navigation.createEl('p', { cls: 'eh-exercise-muted', text: 'No workouts logged in this period.' });
    if (count < result.recentWorkouts.length) {
      const more = navigation.createEl('button', { type: 'button', text: 'Show older workouts' });
      more.addEventListener('click', () => {
        this.visibleCount += PAGE_SIZE;
        showWorkouts();
        if (count >= result.recentWorkouts.length) more.remove();
      });
    }
    select(matchingWorkout ?? null);
  }

  private renderRecentMuscles(container: HTMLElement, result: ExerciseDashboardQueryResult): void {
    container.createEl('h3', { text: 'My Muscles Today' });
    container.createEl('p', { cls: 'eh-exercise-muted', text: 'Today and the previous two days. More recent workouts count more.' });
    container.createEl('p', { cls: 'eh-exercise-muted', text: 'This is an estimate based on your workout log, not a measure of fatigue, soreness, or readiness; listen to your body.' });
    if (result.recentWorkload.muscles.length === 0 && result.recentWorkload.unmappedExercises.length === 0) {
      container.createEl('p', { cls: 'eh-exercise-muted', text: 'No structured exercise details were logged in those days.' });
    }
    renderExerciseMuscles(container, result.recentWorkload);
  }

  private renderWorkout(container: HTMLElement, workout: ExerciseWorkoutRecord, result: ExerciseDashboardQueryResult): void {
    container.createEl('h3', { text: workout.engagementName });
    const duration = workout.durationMinutes > 0 ? ' · ' + formatDashboardDuration(workout.durationMinutes) : '';
    container.createEl('p', { cls: 'eh-exercise-muted', text: formatDashboardDate(workout.date) + duration });
    if (workout.notes) container.createEl('p', { cls: 'eh-exercise-note', text: workout.notes });
    const actions = container.createDiv({ cls: 'eh-command-inline-controls' });
    actions.createEl('button', { type: 'button', text: 'Edit workout' }).addEventListener('click', () =>
      openDashboardEntry(this.app, this.plugin, workout.date, 'Sessions', { recordId: workout.id }));
    actions.createEl('button', { type: 'button', text: 'Add exercise' }).addEventListener('click', () =>
      openDashboardEntry(this.app, this.plugin, workout.date, 'Exercise Details', { ownerSessionId: workout.id }));
    const exercises = result.details.get(workout.id) ?? [];
    if (!exercises.length) container.createEl('p', { cls: 'eh-exercise-muted', text: 'No exercise details linked to this workout.' });
    for (const exercise of exercises) {
      renderExerciseSets(container, exercise, () => {
        new ExerciseMuscleMappingModal(this.app, this.plugin, { id: exercise.exerciseId, name: exercise.name }).open();
      }, () => openDashboardEntry(this.app, this.plugin, workout.date, 'Exercise Details', { recordId: exercise.sessionExerciseId }));
    }
    container.createEl('h4', { text: 'Muscles trained' });
    container.createEl('p', { cls: 'eh-exercise-muted', text: 'Estimated workload versus your recent workouts for the same exercises.' });
    renderExerciseMuscles(container, result.workoutWorkload(workout.id));
  }
}

function describeSet(set: LoggedSet): string {
  const values: string[] = [];
  if (set.reps != null) values.push(`${formatDashboardNumber(set.reps)} reps`);
  if (set.weight != null) values.push(`${formatDashboardNumber(set.weight, 2)} kg`);
  if (set.reps == null && set.weight == null && set.distance != null) values.push(`${formatDashboardNumber(set.distance, 2)} km`);
  if (set.durationSeconds != null) {
    const min = Math.floor(set.durationSeconds / 60);
    const sec = set.durationSeconds % 60;
    if (min) values.push(min + ' min' + (sec ? ' ' + formatDashboardNumber(sec, 1) + ' sec' : ''));
    else values.push(formatDashboardNumber(sec, 1) + ' sec');
  }
  return values.length ? values.join(' · ') : 'No measurements logged';
}

function renderExerciseSets(host: HTMLElement, exercise: LoggedExercise, editMapping: () => void, editEntry: () => void): void {
  const group = host.createEl('section', { cls: 'eh-exercise-set-group' });
  const headingRow = group.createDiv({ cls: 'eh-exercise-set-heading' });
  headingRow.createEl('h4', { text: exercise.name });
  const button = headingRow.createEl('button', { type: 'button', text: 'Edit muscle mappings' });
  button.addEventListener('click', editMapping);
  headingRow.createEl('button', { type: 'button', text: 'Edit sets' }).addEventListener('click', editEntry);
  if (!exercise.sets.length) group.createEl('p', { cls: 'eh-exercise-muted', text: 'No sets logged.' });
  if (exercise.sets.length) {
    const list = group.createEl('ol', { cls: 'eh-exercise-sets' });
    exercise.sets.forEach((set, index) => {
      const row = list.createEl('li');
      const heading = row.createDiv({ cls: 'eh-exercise-set-heading' });
      heading.createEl('strong', { text: 'Set ' + (set.setNumber ?? (index + 1)) });
      heading.createSpan({ text: describeSet(set) });
      if (set.notes) row.createEl('p', { cls: 'eh-exercise-note', text: set.notes });
    });
  }
  if (exercise.notes) group.createEl('p', { cls: 'eh-exercise-note', text: 'Exercise note: ' + exercise.notes });
}
