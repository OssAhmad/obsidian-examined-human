import type { Page } from './app.ts';
import { exerciseRenderState, renderExerciseDashboard } from '../../src/dashboards/exercise-render.ts';
import { el } from './ui.ts';
export async function androidExerciseDashboard(page:Page):Promise<HTMLElement> {
  const host=el('div','eh-exercise-report');
  const data=await page.db.query('exercise');
  renderExerciseDashboard(host,data,exerciseRenderState(),{
    openDay:date=>page.navigate('daily',date),
    workoutWorkload:(id,exerciseId)=>page.db.query('exerciseWorkload',id,exerciseId),
    editMapping:()=>page.navigate('catalog'),
  });
  return host;
}
