import type { Page } from './app.ts';
import { renderExerciseDashboard } from '../../src/dashboards/exercise-render.ts';
import { editMuscles } from './muscle-editor.ts';
import { button, el } from './ui.ts';
export async function androidExerciseDashboard(page:Page):Promise<HTMLElement> {
  const host=el('div','eh-exercise-report');
  const data=await page.db.query('exercise');
  host.append(button('Edit muscle mappings',()=>editMuscles(page)));
  renderExerciseDashboard(host,data,page.exerciseState,{
    openDay:date=>page.navigate('daily',date),
    workoutWorkload:(id,exerciseId)=>page.db.query('exerciseWorkload',id,exerciseId),
    editMapping:exercise=>editMuscles(page,exercise.exerciseId),
  });
  return host;
}
