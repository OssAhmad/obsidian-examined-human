import type { Page } from './app.ts';
import { dashboardElement, formatDashboardDate } from '../../src/dashboards/dashboard-render.ts';
import { el } from './ui.ts';
export function domainDashboardFrame(page: Page, key: 'nutrition'|'finance') {
  const root=el('div','examined-human-domain-view');
  const {start,end,today,allTime}=page.ctx();
  const periodLabel=allTime?'All time':formatDashboardDate(start)+' \u2013 '+formatDashboardDate(end);
  const toolbar=dashboardElement(root,'div',{cls:'examined-human-toolbar examined-human-domain-toolbar'});
  const identity=dashboardElement(toolbar,'div',{cls:'examined-human-toolbar-identity'});
  dashboardElement(identity,'h2',{text:key==='finance'?'Examined Human - Finance':'Examined Human - Nutrition'});
  const subtitle=dashboardElement(identity,'div',{cls:'examined-human-toolbar-status'});
  const controls=dashboardElement(toolbar,'div',{cls:'examined-human-domain-toolbar-controls'});
  const content=dashboardElement(root,'div');
  return {root,subtitle,controls,content,periodLabel,today};
}
