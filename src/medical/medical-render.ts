import { dashboardElement, dashboardTable, dashboardCells } from '../dashboards/dashboard-render.ts';
import type { MedicalDashboardItem, queryHealthObservations, queryMedicalDashboardPage, queryMedicalReport } from '../read-models/medical.ts';

function recordsTable(container:HTMLElement,headings:string[],rows:string[][]):void {
  const wrapper=dashboardElement(container,'div',{cls:'examined-human-records-scroll'});
  const table=dashboardTable(wrapper,headings,{cls:'examined-human-records-table'});
  const body=dashboardElement(table,'tbody');
  for(const row of rows) dashboardCells(dashboardElement(body,'tr'),row);
  if(!rows.length) dashboardElement(dashboardElement(body,'tr'),'td',{text:'No recorded entries.',attr:{colspan:String(headings.length)}});
}

export function renderMedicalDashboard(host:HTMLElement,index:ReturnType<typeof queryMedicalDashboardPage>,
  observations:ReturnType<typeof queryHealthObservations>|null, item:MedicalDashboardItem|null,
  report:ReturnType<typeof queryMedicalReport>|null,page:number,
  actions:{openSource?:(file:string)=>unknown;select:(key:string)=>void;turnPage:(page:number)=>void}):void {
      if(observations){
        const summary=dashboardElement(host, 'details',{cls:'eh-portfolio-card'});
        dashboardElement(summary, 'summary',{text:`Daily observations · ${observations.days} recorded days`});
        dashboardElement(summary, 'h4',{text:'Recorded medication entries'});
        recordsTable(summary,['Medication','Entries'],observations.medication.map(r=>[r.name,String(r.count)]));
        dashboardElement(summary, 'h4',{text:'Recorded symptom entries'});
        recordsTable(summary,['Symptom','Entries'],observations.symptoms.map(r=>[r.name,String(r.count)]));
      }

      const layout = dashboardElement(host, 'div', { cls: 'examined-human-medical-layout' });
      const sidebar = dashboardElement(layout, 'aside', { cls: 'examined-human-medical-sidebar', attr: { 'aria-label': 'Imported medical records, newest first' } });
      const main = dashboardElement(layout, 'main', { cls: 'examined-human-medical-report', attr: { 'aria-label': 'Selected medical record' } });
      main.dataset.ehScrollKey = 'medical-report';
      if (!item) {
        dashboardElement(main, 'p', { text: 'No imported medical records yet. Import an EH Medical Form to begin.' });
      } else {
        dashboardElement(main, 'h3', { text: item.title });
        dashboardElement(main, 'p', { cls: 'examined-human-medical-meta', text: item.date || 'Unknown date' });
        if (actions.openSource) dashboardElement(main,'button',{text:'Open source note',cls:'examined-human-toolbar-button'})
          .addEventListener('click',()=>actions.openSource?.(item.sourcePath));
        if (report) {
          dashboardElement(main, 'p', { cls: 'examined-human-medical-meta', text: `Report ID: ${String(report.report.report_id)} · Performed: ${String(report.report.performed ?? 'unknown')} · Reported: ${String(report.report.reported ?? 'unknown')}` });
          dashboardElement(main, 'h4', { text: 'Measurements' });
          dashboardElement(main, 'p', { text: `Recording state: ${String(report.report.measurements_state)}` });
          recordsTable(main, ['Measurement', 'Value', 'Unit', 'Notes'], report.measurements.map(m => [String(m.name), String(m.value_text), String(m.unit_at_time ?? '—'), String(m.notes ?? '')]));
          dashboardElement(main, 'h4', { text: 'Procedures' });
          dashboardElement(main, 'p', { text: `Recording state: ${String(report.report.procedures_state)}` });
          recordsTable(main, ['Procedure', 'Notes'], report.procedures.map(p => [String(p.name), String(p.notes)]));
        }
      }

      sidebar.dataset.ehScrollKey = 'medical-list';
      dashboardElement(sidebar, 'h3', { text: 'Imported records' });
      dashboardElement(sidebar, 'p', { text: `${index.total} records` });
      for (const entry of index.items) {
        const button = dashboardElement(sidebar, 'button', {
          cls: `examined-human-daily-date-button${entry.key === item?.key ? ' is-selected' : ''}`,
          attr: { 'aria-pressed': String(entry.key === item?.key) },
        });
        dashboardElement(button, 'span', { cls: 'examined-human-daily-date-primary', text: entry.title });
        dashboardElement(button, 'span', { cls: 'examined-human-daily-date-secondary', text: `${entry.date || 'Unknown date'} · Medical report` });
        button.addEventListener('click', () => {
          if (entry.key === item?.key) return;
          actions.select(entry.key);
        });
      }
      if (index.total > 50) {
        const paging = dashboardElement(sidebar, 'div', { cls: 'examined-human-medical-paging' });
        const previous = dashboardElement(paging, 'button', { text: 'Newer' }); previous.disabled = page === 0;
        previous.addEventListener('click', () => { actions.turnPage(page-1); });
        const next = dashboardElement(paging, 'button', { text: 'Older' }); next.disabled = (page + 1) * 50 >= index.total;
        next.addEventListener('click', () => { actions.turnPage(page+1); });
      }
}
