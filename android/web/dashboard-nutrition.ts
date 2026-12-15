import type { Page } from './app.ts';
import { capture } from './dashboard-entry.ts';
import { renderNutritionDashboard } from '../../src/dashboards/nutrition-render.ts';
import { domainDashboardFrame } from './dashboard-frame.ts';

export async function nutritionDashboard(page: Page):Promise<HTMLElement> {
  const {root,subtitle,controls,content,periodLabel}=domainDashboardFrame(page,'nutrition');
  subtitle.textContent=periodLabel+' \u00b7 Recorded nutrition observations';
  const config={noun:'food',sections:['Breakfast','Lunch','Dinner','Snacks'],edit:true} as const;
  controls.append(capture(page,config));
  renderNutritionDashboard(content,await page.db.query('nutrition'),(host,day)=>{
    host.append(capture(page,{...config,date:day,add:false}));
  });
  return root;
}
