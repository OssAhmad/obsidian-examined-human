import { dashboardElement } from '../dashboards/dashboard-render.ts';
import { renderExerciseSetTables } from '../ui/exercise-set-tables.ts';
import { renderOutcome } from '../commitments/outcome-render.ts';
import { hasManualCondition } from '../commitments/definitions.ts';
import { formatMinutesAsClock } from '../events.ts';
import type { CommitmentRecord } from '../read-models/commitment-progress.ts';
import type { DailyEntryActions } from './daily-entry-ui.ts';
import type { DailyAssessmentReport, DailyAssessmentReportRenderOptions, DailyReportExercise } from './DailyAssessmentReport.ts';

export function renderExercises(container: HTMLElement, exercises: DailyReportExercise[],edit?:Pick<DailyEntryActions,'open'>): void {
  const section = dashboardElement(container, 'section', { cls: 'examined-human-daily-panel' });
  const heading = dashboardElement(section, 'div', { cls: 'examined-human-daily-section-heading' });
  dashboardElement(heading, 'h3', { text: 'Exercise details' });
  if(edit)dashboardElement(heading, 'button',{text:'+',attr:{'aria-label':'Add exercise'}}).addEventListener('click',()=>edit.open('Exercise Details'));
  dashboardElement(heading, 'span', { text: String(exercises.length), cls: 'examined-human-daily-section-meta' });
  if (exercises.length === 0) {
    dashboardElement(section, 'div', { cls: 'examined-human-daily-empty-inline', text: 'No exercise details recorded.' });
    return;
  }
  const grid = dashboardElement(section, 'div', { cls: 'examined-human-daily-exercise-grid' });
  for (const exercise of exercises) {
    const card = dashboardElement(grid, 'div', { cls: 'examined-human-daily-exercise-card' });
    const cardHeader = dashboardElement(card, 'div', { cls: 'examined-human-daily-exercise-heading' });
    dashboardElement(cardHeader, 'h4', { text: exercise.name });
    if (edit) dashboardElement(cardHeader, 'button', { text: 'Edit sets / delete', attr: { type: 'button' } }).addEventListener('click', () => edit.open('Exercise Details', { name: exercise.name }));
    if (exercise.category) dashboardElement(card, 'div', { cls: 'examined-human-exercise-category', text: exercise.category });
    renderExerciseSetTables(card,exercise.sets);
    if (exercise.notes) dashboardElement(card, 'div', { cls: 'examined-human-session-notes', text: exercise.notes });
  }
}

export interface DailyMilestoneRow { text: string; key?: string; ordinal?: number }

export function renderMilestones(container:HTMLElement,rows:readonly DailyMilestoneRow[],edit?:Pick<DailyEntryActions,'open'>):void {
  const section=dashboardElement(container,'section',{cls:'examined-human-daily-panel'});
  const heading=dashboardElement(section,'div',{cls:'examined-human-daily-section-heading'});
  dashboardElement(heading,'h3',{text:'Milestones'});
  if(edit)dashboardElement(heading,'button',{text:'+',attr:{type:'button','aria-label':'Add milestone'}})
    .addEventListener('click',()=>edit.open('Milestones'));
  if(!rows.length)dashboardElement(section,'div',{cls:'examined-human-daily-empty-inline',text:'No milestones recorded.'});
  for(const entry of rows){
    const row=dashboardElement(section,'div',{cls:'eh-health-entry-row'});
    dashboardElement(row,'span',{text:entry.text});
    if(edit&&(entry.key!==undefined||entry.ordinal!==undefined))dashboardElement(row,'button',{text:'Edit',cls:'eh-row-edit-button',attr:{type:'button','aria-label':'Edit milestone'}})
      .addEventListener('click',()=>edit.open('Milestones',entry.key!==undefined?{rowKey:entry.key}:{ordinal:entry.ordinal}));
  }
}

export function renderNotes(container: HTMLElement, report: DailyAssessmentReport): void {
  const notes = [
    ...(report.metrics?.notes ? [{ label: 'Daily note', text: report.metrics.notes }] : []),
    ...report.events.flatMap((event) => event.notes ? [{ label: event.engagementName, text: event.notes }] : []),
    ...report.exercises.flatMap((exercise) => exercise.notes ? [{ label: exercise.name, text: exercise.notes }] : []),
  ];
  if (notes.length === 0) return;
  const section = dashboardElement(container, 'section', { cls: 'examined-human-daily-panel' });
  dashboardElement(section, 'h3', { text: 'Notes' });
  const list = dashboardElement(section, 'ul', { cls: 'examined-human-daily-notes-list' });
  for (const note of notes) {
    const item = dashboardElement(list, 'li');
    dashboardElement(item, 'strong', { text: `${note.label}: ` });
    dashboardElement(item, 'span', {text: note.text});
  }
}

export function renderDraftConfirmations(host:HTMLElement,confirmations:DailyAssessmentReport['draftConfirmations'],
  records:CommitmentRecord[]|undefined,edit?:Pick<DailyEntryActions,'open'>):void{
  host.replaceChildren();
  for(const confirmation of confirmations??[]){
    const name=records?.find(record=>record.id===confirmation.id)?.name??'Commitment #'+confirmation.id;
    const text=name+' · '+confirmation.time+' (draft)';
    if(edit)dashboardElement(host, 'button',{text,cls:'eh-entry-row-choice',attr:{type:'button'}})
      .addEventListener('click',()=>edit.open('Commitments',{rowKey:confirmation.key}));
    else dashboardElement(host, 'div', {text});
  }
}

/** Returns false when hard blockers intentionally suppress the report body. */
export function renderHealth(fullWidth: HTMLElement, health: DailyAssessmentReport['health'], edit?: Pick<DailyEntryActions,'open'>): void {
  if (health||edit) {
    const panel = dashboardElement(fullWidth, 'section', { cls: 'examined-human-daily-panel' });
    const heading = dashboardElement(panel, 'div', { cls: 'examined-human-daily-section-heading' });
    dashboardElement(heading, 'h3', { text: 'Medication and symptoms' });
    if (edit) {
      const actions = dashboardElement(heading, 'div', { cls: 'examined-human-daily-section-actions' });
      for (const name of ['Medication', 'Symptoms'] as const) {
        dashboardElement(actions, 'button', { text: '＋ ' + name, attr: { type: 'button' } }).addEventListener('click', () => edit.open(name));
      }
    }
    if(health){
      dashboardElement(panel, 'p', { text: `Medication: ${health.medicationState}; Symptoms: ${health.symptomsState}` });
      for (const i of health.intakes) {
        const row = dashboardElement(panel, 'div', { cls: 'eh-health-entry-row' });
        dashboardElement(row, 'span', { text: `${i.time} | ${i.name} | ${i.amount} ${i.unit} | ${i.notes}` });
        if (edit) {
          row.className = 'eh-editable-row';
          row.addEventListener('click', () => edit.open('Medication', { name: i.name }));
          dashboardElement(row, 'button', {
            text: 'Edit',
            cls: 'eh-row-edit-button',
            attr: { type: 'button', 'aria-label': `Edit medication ${i.name}` },
          }).addEventListener('click', (event) => {
            event.stopPropagation();
            edit.open('Medication', { name: i.name });
          });
        }
      }
      for (const s of health.occurrences) {
        const row = dashboardElement(panel, 'div', { cls: 'eh-health-entry-row' });
        dashboardElement(row, 'span', { text: `${s.time} | ${s.name} | ${s.notes}` });
        if (edit) {
          row.className = 'eh-editable-row';
          row.addEventListener('click', () => edit.open('Symptoms', { name: s.name }));
          dashboardElement(row, 'button', {
            text: 'Edit',
            cls: 'eh-row-edit-button',
            attr: { type: 'button', 'aria-label': `Edit symptom ${s.name}` },
          }).addEventListener('click', (event) => {
            event.stopPropagation();
            edit.open('Symptoms', { name: s.name });
          });
        }
      }
    }
  }
}
export function renderCommitments(fullWidth: HTMLElement, report: Pick<DailyAssessmentReport,'date'|'imported'|'commitmentResults'|'commitmentRecords'|'draftConfirmations'>,
  manualStatus?: DailyAssessmentReportRenderOptions['manualStatus'], edit?: Pick<DailyEntryActions,'open'|'manual'>): void {
  if(report.commitmentResults?.length||report.commitmentRecords?.length||report.draftConfirmations?.length){
    const panel=dashboardElement(fullWidth, 'section',{cls:'examined-human-daily-panel'});
    dashboardElement(panel, 'h3',{text:report.commitmentResults?'Commitment import evaluations':'Commitments'});
    renderDraftConfirmations(dashboardElement(panel, 'div', {cls:'eh-daily-draft-confirmations'}),report.draftConfirmations,report.commitmentRecords,edit);
    const results=report.commitmentResults??[];
    const groups=[{label:'Daily and date-specific closing results',items:results.filter(r=>r.period.start===r.period.end)},
      {label:'Longer-period closing results',items:results.filter(r=>r.period.start!==r.period.end)}];
    for(const group of groups){
      if(!group.items.length)continue;
      dashboardElement(panel, 'h4',{text:group.label});
      for(const result of group.items){
      const definition=report.commitmentRecords?.find(record=>record.id===result.commitmentId);
      const row=dashboardElement(panel, 'div', {cls:`eh-commitment-row is-${result.passed?'passed':'failed'}`});
      if(definition?.color)row.style.setProperty('--eh-commitment-color',definition.color);
      const head=dashboardElement(row, 'div', {cls:'eh-check-heading'});
      dashboardElement(head, 'strong',{text:`${result.passed?'✓':'✕'} ${result.name} · ${result.period.start}–${result.period.end}`});
      if(edit&&definition&&report.date>=definition.start&&hasManualCondition(definition.condition)){
        const manualDone=result.evidence.some(item=>item.predicate.kind==='manual'&&item.passed);
        dashboardElement(head, 'button',{cls:'eh-check-toggle eh-text-control',text:result.passed?'✓':manualDone?'◉':'○',attr:{type:'button','aria-pressed':String(manualDone),'aria-label':'Record or edit manual confirmation'}}).addEventListener('click',()=>{void edit.manual(definition.id,definition.name,definition.condition);});
      }
      if(result.previousPassed!==undefined)dashboardElement(row, 'div', {text:`Previous: ${result.previousPassed?'passed':'failed'} → Proposed: ${result.passed?'passed':'failed'}`});
      dashboardElement(row, 'div', {cls:'eh-commitment-muted',text:`${result.importedDays}/${result.expectedDays} imported days`});
      for(const e of result.evidence){const p=e.predicate;const display=(value:number)=>p.kind==='duration'?formatMinutesAsClock(value):String(value);
        dashboardElement(row, 'div', {text:`${p.kind}: ${display(e.value)}${'target' in p?' / '+display(p.target):''}`});}
      }
    }
    for(const record of report.commitmentRecords??[])for(const outcome of record.outcomes){
      if(report.imported&&outcome.end!==report.date&&outcome.state!=='open')continue;
      if(results.some(r=>r.commitmentId===record.id&&r.period.end===outcome.end))continue;
      renderOutcome(panel,record,outcome,{manualDate:report.date,manualStatus:manualStatus,onManual:edit&&report.date>=record.start&&hasManualCondition(record.condition)?()=>edit.manual(record.id,record.name,record.condition):undefined});
    }
  }
}
export function renderStagedSourceControls(fullWidth:HTMLElement, edit?: Pick<DailyEntryActions,'open'>): void {
  if(edit){
    const details=dashboardElement(fullWidth, 'details',{cls:'examined-human-daily-panel'});
    dashboardElement(details, 'summary',{text:'Inspect or repair staged source rows'});
    const actions=dashboardElement(details, 'div', {cls:'examined-human-daily-section-actions'});
    for(const section of ['Sessions','Breakfast','Lunch','Dinner','Snacks','Transactions','Exercise Details','Medication','Symptoms','Commitments'] as const)
      dashboardElement(actions, 'button',{text:section,attr:{type:'button'}}).addEventListener('click',()=>edit.open(section,{choose:true}));
  }
}
