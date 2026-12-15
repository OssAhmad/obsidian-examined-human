import type { Page } from './app.ts';
import { addRow } from './edit.ts';
import { report } from './ui.ts';
import { dashboardElement } from '../../src/dashboards/dashboard-render.ts';
import { renderNutritionDashboard } from '../../src/dashboards/nutrition-render.ts';
import { domainDashboardFrame } from './dashboard-frame.ts';

export async function nutritionDashboard(page: Page):Promise<HTMLElement> {
  const {root,subtitle,controls,content,periodLabel}=domainDashboardFrame(page,'nutrition');
  subtitle.textContent=periodLabel+' \u00b7 Recorded nutrition observations';
  const meals=dashboardElement(controls,'select',{cls:'dropdown',attr:{'aria-label':'Add food'}});
  dashboardElement(meals,'option',{value:'',text:'Add food'});
  for(const meal of ['Breakfast','Lunch','Dinner','Snacks'] as const) dashboardElement(meals,'option',{value:meal,text:meal});
  meals.addEventListener('change',()=>{
    const meal=mealSection(meals.value);
    meals.value='';
    if(meal) void addRow(page,meal).catch(report);
  });
  renderNutritionDashboard(content,await page.db.query('nutrition'),(host,day)=>{
    dashboardElement(host,'button',{type:'button',text:'Edit food entries'}).addEventListener('click',()=>void page.navigate('daily',day));
  });
  return root;
}
function mealSection(value:string):'Breakfast'|'Lunch'|'Dinner'|'Snacks'|undefined {
  switch(value){case 'Breakfast':case 'Lunch':case 'Dinner':case 'Snacks':return value;}
}
