import type { Page } from './app.ts';
import { renderExerciseDashboard } from '../../src/dashboards/exercise-render.ts';
import { editMuscles } from './muscle-editor.ts';
import { capture, openDashboardEntry } from './dashboard-entry.ts';
import { button, el, report } from './ui.ts';
export async function androidExerciseDashboard(page:Page):Promise<HTMLElement> {
  const host=el('div','eh-exercise-report');
  const data=await page.db.query('exercise');
  const controls=capture(page,{noun:'workout',sections:['Sessions'],options:{sessionType:'exercise'}});
  controls.append(button('Edit muscle mappings',()=>editMuscles(page)));
  host.append(controls);
  renderExerciseDashboard(host,data,page.exerciseState,{
    editWorkout:workout=>openDashboardEntry(page,workout.date,'Sessions',{recordId:workout.id}).catch(report),
    addExercise:workout=>openDashboardEntry(page,workout.date,'Exercise Details',{ownerSessionId:workout.id}).catch(report),
    editExercise:(workout,exercise)=>openDashboardEntry(page,workout.date,'Exercise Details',{recordId:exercise.sessionExerciseId}).catch(report),
    workoutWorkload:(id,exerciseId)=>page.db.query('exerciseWorkload',id,exerciseId),
    editMapping:exercise=>editMuscles(page,exercise.exerciseId),
  });
  return host;
}
