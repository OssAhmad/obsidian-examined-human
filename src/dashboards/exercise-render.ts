import { dashboardElement, formatDashboardDate, formatDashboardDuration, formatDashboardNumber } from './dashboard-render.ts';
import { renderExerciseMuscles } from './exercise-muscle-map.ts';
import { MUSCLE_ROLES } from '../domain/muscle-roles.ts';
import type { ExerciseReport, ExerciseWorkoutRecord } from '../read-models/exercise.ts';
import type { LoggedExercise, LoggedSet, WorkloadSummary } from '../read-models/exercise-workload.ts';

const PAGE_SIZE = 30;
export interface ExerciseRenderState { selectedWorkout: number|null; visibleCount: number; exerciseId?: number }
export const exerciseRenderState = (): ExerciseRenderState => ({selectedWorkout:null,visibleCount:PAGE_SIZE});
type ExerciseRenderData = Omit<ExerciseReport,'workoutWorkload'>;
interface ExerciseRenderActions {
  workoutWorkload: (id:number, exerciseId?:number)=>WorkloadSummary|Promise<WorkloadSummary>;
  openDay?: (date:string)=>unknown;
  editWorkout?: (workout:ExerciseWorkoutRecord)=>unknown;
  addExercise?: (workout:ExerciseWorkoutRecord)=>unknown;
  editExercise?: (workout:ExerciseWorkoutRecord, exercise:LoggedExercise)=>unknown;
  editMapping?: (exercise:LoggedExercise)=>unknown;
}

export function renderExerciseDashboard(host:HTMLElement,result:ExerciseRenderData,state:ExerciseRenderState,actions:ExerciseRenderActions):void {
    const layout = dashboardElement(host, 'div', { cls: 'eh-exercise-layout' });
    const navigation = dashboardElement(layout, 'nav', { cls: 'eh-exercise-nav', attr: { 'aria-label': 'Workouts' } });
    const detail = dashboardElement(layout, 'section', { cls: 'eh-exercise-detail', attr: { 'aria-label': 'Exercise details' } });
    const matchingWorkout = result.recentWorkouts.find((workout) => workout.id === state.selectedWorkout);
    if (!matchingWorkout) state.exerciseId = undefined;
    state.selectedWorkout = matchingWorkout?.id ?? null;
    const buttons = new Map<number | null, HTMLButtonElement>();
    function addNavigationButton(date: string, label: string, workoutId: number | null) {
      const button = dashboardElement(navigation, 'button', { type: 'button', cls: 'eh-exercise-navigation-button' });
      if (date) dashboardElement(button, 'small', { text: date });
      dashboardElement(button, 'span', { text: label });
      buttons.set(workoutId, button);
      return button;
    }
    const select = (workout: ExerciseWorkoutRecord | null) => {
      if (state.selectedWorkout !== (workout?.id ?? null)) state.exerciseId = undefined;
      state.selectedWorkout = workout?.id ?? null;
      detail.replaceChildren();
      for (const [id, button] of buttons) {
        button.setAttribute('aria-pressed', String(id === state.selectedWorkout));
      }
      if (workout) renderWorkout(detail, workout, result, actions, state);
      else renderRecentMuscles(detail, result);
    };
    addNavigationButton('', 'My Muscles Today', null).addEventListener('click', () => select(null));
    const workoutList = dashboardElement(navigation, 'div', { cls: 'eh-exercise-navigation-workouts' });
    let count = 0;
    const showWorkouts = () => {
      for (const workout of result.recentWorkouts.slice(count, state.visibleCount)) {
        const button = addNavigationButton(formatDashboardDate(workout.date), workout.engagementName, workout.id);
        workoutList.appendChild(button);
        button.addEventListener('click', () => select(workout));
        button.setAttribute('aria-pressed', String(workout.id === state.selectedWorkout));
        count++;
      }
    };
    showWorkouts();
    if (result.recentWorkouts.length === 0) dashboardElement(navigation, 'p', { cls: 'eh-exercise-muted', text: 'No workouts logged in this period.' });
    if (count < result.recentWorkouts.length) {
      const more = dashboardElement(navigation, 'button', { type: 'button', text: 'Show older workouts' });
      more.addEventListener('click', () => {
        state.visibleCount += PAGE_SIZE;
        showWorkouts();
        if (count >= result.recentWorkouts.length) more.remove();
      });
    }
    select(matchingWorkout ?? null);
  }


function renderRecentMuscles(container: HTMLElement, result: ExerciseRenderData): void {
    dashboardElement(container, 'h3', { text: 'My Muscles Today' });
    dashboardElement(container, 'p', { cls: 'eh-exercise-muted', text: 'Today and the previous two days. More recent workouts count more.' });
    dashboardElement(container, 'p', { cls: 'eh-exercise-muted', text: 'This is an estimate based on your workout log, not a measure of fatigue, soreness, or readiness; listen to your body.' });
    if (result.recentWorkload.muscles.length === 0 && result.recentWorkload.unmappedExercises.length === 0) {
      dashboardElement(container, 'p', { cls: 'eh-exercise-muted', text: 'No structured exercise details were logged in those days.' });
    }
    renderExerciseMuscles(container, result.recentWorkload);
  }

function renderWorkout(container: HTMLElement, workout: ExerciseWorkoutRecord, result: ExerciseRenderData, actions: ExerciseRenderActions, state: ExerciseRenderState): void {
    dashboardElement(container, 'h3', { text: workout.engagementName });
    const duration = workout.durationMinutes > 0 ? ' · ' + formatDashboardDuration(workout.durationMinutes) : '';
    dashboardElement(container, 'p', { cls: 'eh-exercise-muted', text: formatDashboardDate(workout.date) + duration });
    if (workout.notes) dashboardElement(container, 'p', { cls: 'eh-exercise-note', text: workout.notes });
    const controls = dashboardElement(container, 'div', { cls: 'eh-command-inline-controls' });
    if (actions.editWorkout) dashboardElement(controls, 'button', { type:'button', text: 'Edit workout' }).addEventListener('click', () => actions.editWorkout?.(workout));
    else if (actions.openDay) dashboardElement(controls, 'button', { type:'button', text: 'Open Daily Assessment' }).addEventListener('click', () => actions.openDay?.(workout.date));
    if (actions.addExercise) dashboardElement(controls, 'button', { type:'button', text: 'Add exercise' }).addEventListener('click', () => actions.addExercise?.(workout));
    const exercises = result.details.get(workout.id) ?? [];
    if (!exercises.length) dashboardElement(container, 'p', { cls: 'eh-exercise-muted', text: 'No exercise details linked to this workout.' });
    for (const exercise of exercises) {
      renderExerciseSets(container, exercise,
        actions.editMapping ? () => actions.editMapping?.(exercise) : undefined,
        actions.editExercise ? () => actions.editExercise?.(workout, exercise) : undefined);
    }
    dashboardElement(container, 'h4', { text: 'Muscles trained' });
    dashboardElement(container, 'p', { cls: 'eh-exercise-muted', text: 'Includes all logged exercises, even cardio. Color compares each exercise to its own history, not to other exercises.' });
    const options = new Map(exercises.map(exercise => [exercise.exerciseId, exercise.name]));
    let selectExercise: HTMLSelectElement | undefined;
    if (options.size > 1) {
      const label = dashboardElement(container, 'label', { cls: 'eh-command-inline-controls' });
      dashboardElement(label, 'span', { text: 'Show muscle workload for' });
      selectExercise = dashboardElement(label, 'select');
      dashboardElement(selectExercise, 'option', { value: '', text: 'All exercises' });
      for (const [id, name] of options) {
        dashboardElement(selectExercise, 'option', { value: String(id), text: name });
      }
      if (state.exerciseId !== undefined && options.has(state.exerciseId)) selectExercise.value = String(state.exerciseId);
    }
    const map = dashboardElement(container, 'div');
    let revision = 0;
    const drawMap = () => {
      const current = ++revision;
      const selection = selectExercise?.value;
      state.exerciseId = selection ? Number(selection) : undefined;
      const workload = actions.workoutWorkload(workout.id, state.exerciseId);
      map.replaceChildren();
      if (workload instanceof Promise) {
        const placeholder = dashboardElement(map, 'p', { cls: 'eh-exercise-muted', text: 'Loading muscle workload…' });
        void workload.then(value => {
          if (current !== revision || placeholder.parentNode !== map) return;
          placeholder.remove();
          renderExerciseMuscles(map, value);
        }).catch(error => {
          if (current === revision && placeholder.parentNode === map) placeholder.textContent = String(error);
        });
      } else renderExerciseMuscles(map, workload);
    };
    selectExercise?.addEventListener('change', drawMap);
    drawMap();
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

function renderExerciseSets(host: HTMLElement, exercise: LoggedExercise, editMapping?: () => void, editEntry?: () => void): void {
  const group = dashboardElement(host, 'section', { cls: 'eh-exercise-set-group' });
  const headingRow = dashboardElement(group, 'div', { cls: 'eh-exercise-set-heading' });
  dashboardElement(headingRow, 'h4', { text: exercise.name });
  if (editMapping) dashboardElement(headingRow, 'button', {type:'button',text:'Edit muscle mappings'}).addEventListener('click', editMapping);
  if (editEntry) dashboardElement(headingRow, 'button', { type: 'button', text: 'Edit sets' }).addEventListener('click', editEntry);
  for (const [role, label] of MUSCLE_ROLES) {
    const names = exercise.muscles.filter(m => m.role?.toLowerCase() === role).map(m => m.muscleName);
    if (names.length) dashboardElement(group, 'p', { cls: 'eh-exercise-muted', text: label + ' · ' + names.join(', ') });
  }
  if (!exercise.sets.length) dashboardElement(group, 'p', { cls: 'eh-exercise-muted', text: 'No sets logged.' });
  if (exercise.sets.length) {
    const list = dashboardElement(group, 'ol', { cls: 'eh-exercise-sets' });
    exercise.sets.forEach((set, index) => {
      const row = dashboardElement(list, 'li');
      const heading = dashboardElement(row, 'div', { cls: 'eh-exercise-set-heading' });
      dashboardElement(heading, 'strong', { text: 'Set ' + (set.setNumber ?? (index + 1)) });
      dashboardElement(heading, 'span', { text: describeSet(set) });
      if (set.notes) dashboardElement(row, 'p', { cls: 'eh-exercise-note', text: set.notes });
    });
  }
  if (exercise.notes) dashboardElement(group, 'p', { cls: 'eh-exercise-note', text: 'Exercise note: ' + exercise.notes });
}
