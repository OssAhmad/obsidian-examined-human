import { exerciseSetField, rawValues, serialize } from '../../src/daily/entry-fields.ts';
import { parseSessionRowFields } from '../../src/forms/session-row.ts';
import { renderCommitments, renderExercises, renderHealth, renderMilestones, renderNotes, renderStagedSourceControls } from '../../src/daily/portable-extra-panels.ts';
import { dashboardElement } from '../../src/dashboards/dashboard-render.ts';
import type { DailyEntryActions } from '../../src/daily/daily-entry-ui.ts';
import { decodeSelector, splitQuotedFields } from '../../src/forms/command-fields.ts';
import { DEFAULT_SESSION_COLORS, formatTimeOfDay } from '../../src/events.ts';
import { renderPortableDaySessions } from '../../src/calendar/session-renderer.ts';
import type { Page } from './app.ts';
import { DAILY_EDIT_SECTIONS, DAILY_METRIC_KEYS, type DailyEditSection, type DailyMetricValues } from '../../src/logger/daily-row-edit.ts';
import type { DirectDailyRow } from '../../src/logger/daily-direct.ts';
import { draftManualStatus, matchingConfirmationRows } from '../../src/commitments/manual-interaction.ts';
import { renderDraftIssueList, renderFinance, renderFoods, renderMetrics, renderTimeBreakdown, renderTimeline } from '../../src/daily/portable-panels.ts';
import type { DailyTimeGrouping } from '../../src/daily/daily-time.ts';
import { area, badge, box, button, card, confirm, el, field, fold, grid, input, label, link, muted, pages,
  pair, pretty, row, select, sheet, suggest, title, warn, type Child } from './ui.ts';
import type { ImportMode } from './model.ts';
export { catalogs } from './catalogs.ts';

const now=()=>new Date().toTimeString().slice(0,5);
const hints:Record<DailyEditSection,string>={
  Sessions:'09:00-10:00 | study | Course | Notes',
  Breakfast:'Food | grams',Lunch:'Food | grams',Dinner:'Food | grams',Snacks:'Food | grams',
  Transactions:'Amount | Account | Engagement | Description',
  'Exercise Details':'Exercise | [BWx10, BWx8] | Notes | session: #1',
  Milestones:'Engagement | Milestone | Metric | Value | HH:mm-HH:mm',
  Symptoms:'HH:mm | Symptom | Notes',Medication:'HH:mm | Medication | Amount | Notes',
  Commitments:'Commitment | HH:mm',
};
function checkLine(line:string) {
  if(!line.trim()||/[\r\n]/.test(line))throw new Error('Enter one observation.');
  return line;
}
export interface EntryOptions {
  date?: string;
  sessionType?: string;
  ownerSessionId?: number;
  commitment?: string;
  interval?: {start:number; end?:number};
  transaction?: [string,string,string,string];
}
export async function addRow(page:Page,section:DailyEditSection,existing?:DirectDailyRow,options:EntryOptions={}) {
  const {commitment,interval,transaction}=options;
  const date=options.date??page.ctx().date;
  const save=(line:string|null)=>page.save({kind:'row',section,key:existing?.key,line,entryDate:options.date},
    'Saved to '+date+' draft',options.date?undefined:date);
  const items:Child[]=[badge(pretty(date,{dateStyle:'medium'}))];
  let initial:string[]|null=null;
  if(existing) {
    try { initial=rawValues(section,existing.text); }
    catch { /* Leave unusual legacy rows available in raw mode. */ }
  }
  const raw=area(existing?.text??'',3);
  raw.placeholder=hints[section];
  const fields=box();
  const catalog=await page.db.query('catalog');
  const names=(entries:{name:string}[])=>entries.map(e=>e.name);
  const values:Record<string,HTMLInputElement>={};
  let valid=true;
  function entry(name:string,index:number,choices?:string[],type='text',fallback='',placeholder='',host=fields) {
    const value=initial?.[index]??fallback;
    const node=values[name]=input(value,type,placeholder);
    if(type==='number')node.step='any';
    if(value && node.value!==value)valid=false;
    host.append(field(name,choices?suggest(node,choices):node));
  }
  const time=()=>entry('Time',0,undefined,'time',now());
  let line:()=>string;
  switch(section) {
    case 'Sessions': {
      if(!catalog.engagements.length)fields.append(warn('Create your first engagement in Command Center.'),button('Open Command Center',()=>page.navigate('catalog')));
      const times=grid();
      fields.append(times);
      entry('From',0,undefined,'time',interval?formatTimeOfDay(interval.start):'','',times);
      entry('Until',1,undefined,'time',interval?.end===undefined?now():formatTimeOfDay(interval.end),'',times);
      entry('Engagement',3,names(catalog.engagements));
      entry('Session type',2,catalog.sessionTypes,'text',options.sessionType,'Optional');
      entry('Notes',4);
      line=()=>serialize(section,['From','Until','Session type','Engagement','Notes'].map(k=>values[k].value.trim()),[],true);
      break;
    }
    case 'Transactions':
      entry('Amount',0,undefined,'number',transaction?.[0],'Negative for spending');
      entry('Account',1,names(catalog.accounts),'text',transaction?.[1]);
      entry('Engagement',2,names(catalog.engagements),'text',transaction?.[2]);
      entry('Description',3,undefined,'text',transaction?.[3]);
      line=()=>serialize(section,['Amount','Account','Engagement','Description'].map(k=>values[k].value.trim()),[],true);
      break;
    case 'Exercise Details':{
      const sessions=await page.db.query('entryRows',date,'Sessions');
      const index=sessions.findIndex(row=>row.key===String(options.ownerSessionId));
      const needsOwner=options.ownerSessionId!==undefined && index<0;
      if(needsOwner && !sessions.length)throw new Error('No workout remains in this draft. Add a session in Daily first.');
      const typed=sessions.filter(row=>parseSessionRowFields(row.text)?.type.toLowerCase()==='exercise');
      const obvious=typed.length===1?String(sessions.indexOf(typed[0])+1):sessions.length===1?'1':'';
      const selected=needsOwner?'':initial?.[3] || (index>=0?String(index+1):obvious);
      const owner=select([['',sessions.length?'Select a session':'Add a session first'],...sessions.map((s,i):[string,string]=>[String(i+1),'#'+(i+1)+' · '+s.text])],selected);
      entry('Exercise',0,names(catalog.exercises));
      const sets=exerciseSetField(fields,initial?.[1]??'',initial?.[4]??'');
      const note=area(initial?.[2]??'',2);
      fields.append(field('Exercise note',note));
      if(needsOwner)fields.append(warn('The draft has changed. Select the session that owns these sets.'));
      fields.append(field('Workout session',owner));
      valid=sets.valid && owner.value===selected;
      line=()=>{
        if(needsOwner&&!owner.value)throw new Error('Select the workout session first.');
        const record=sets.read();
        return serialize(section,[values.Exercise.value.trim(),record.sets,note.value.trim(),owner.value],record.setNotes,true);
      };
      break;
    }
    case 'Milestones': {
      entry('Engagement',0,names(catalog.engagements));
      entry('Milestone',1); entry('Metric',2); entry('Value',3);
      const sessions=await page.db.query('entryRows',date,'Sessions');
      entry('Owner session interval',4,sessions.flatMap(row=>{const parsed=parseSessionRowFields(row.text);return parsed?[parsed.interval]:[];}));
      line=()=>serialize(section,['Engagement','Milestone','Metric','Value','Owner session interval'].map(k=>values[k].value.trim()),[],true);
      break;
    }
    case 'Medication':case 'Symptoms':{
      const meds=section==='Medication';
      time();
      entry(section,1,names(catalog.health.entries[meds?'medication':'symptom']));
      if(meds)entry('Dose',2,undefined,'number');
      entry('Notes',meds?3:2);
      if(!existing)fields.append(button('Record none',()=>save('none'),'quiet'));
      line=()=>serialize(section,[values.Time.value,values[section].value.trim(),...(meds?[values.Dose.value]:[]),values.Notes.value.trim()||'-'],[],true);
      break;
    }
    case 'Commitments':
      entry('Commitment',0,names(catalog.commitmentDefinitions??[]),'text',commitment);
      entry('Time',1,undefined,'time',now());
      line=()=>serialize(section,[values.Commitment.value.trim(),values.Time.value],[],true);
      break;
    default:
      entry('Food',0,names(catalog.foods));
      entry('Grams',1,undefined,'number');
      line=()=>serialize(section,[values.Food.value.trim(),values.Grams.value],[],true);
  }
  if(!page.isCurrent())return;
  const expected=Object.keys(values).length;
  const hasFields=section==='Exercise Details'?initial?.length===4||initial?.length===5:initial?.length===expected;
  const toggle=input('','checkbox');
  const rawBox=box(field('Raw row',raw),muted(hints[section]));
  toggle.checked=!!existing&&(!hasFields||!valid);
  let rawOnOpen=raw.value;
  let needsRawEdit=false;
  const modeWarning=warn('');
  modeWarning.hidden=true;
  function mode(){fields.hidden=toggle.checked;rawBox.hidden=!toggle.checked;}
  function showModeWarning(text:string){
    modeWarning.textContent=text;
    modeWarning.hidden=!text;
  }
  toggle.onchange=()=>{
    showModeWarning('');
    if(toggle.checked){
      try { raw.value=line();needsRawEdit=false; }
      catch {
        raw.value=existing?.text??'';
        needsRawEdit=true;
        showModeWarning('The fields could not be converted. The raw editor shows the original row. Edit it directly or switch back to your fields.');
      }
      rawOnOpen=raw.value;
    }else if(raw.value!==rawOnOpen){
      toggle.checked=true;
      showModeWarning('Save or undo your raw Markdown changes before switching back to fields.');
    }
    mode();
  };
  mode();
  items.push(fields,el('label','check',toggle,'Edit raw Markdown row instead'),modeWarning,rawBox,
    button(existing?'Save change':'Save to draft',()=>{
      if(toggle.checked&&needsRawEdit&&raw.value===rawOnOpen)
        throw new Error('Edit the raw row or switch back to the fields before saving.');
      return save(checkLine(toggle.checked?raw.value:line()));
    },'primary'),
    existing&&button('Remove from draft',()=>confirm('Remove observation?',muted(existing.text),()=>save(null),'Remove'),'danger-text'));
  const singular:Partial<Record<DailyEditSection,string>>={Sessions:'session',Transactions:'transaction',Symptoms:'symptom',Commitments:'checkoff'};
  sheet((existing?'Edit ':'Add ')+(singular[section]??section.toLowerCase()),...items);
}
function metrics(page:Page,m:DailyMetricValues){
  const values={...m};
  sheet('Daily metrics',...DAILY_METRIC_KEYS.map(key=>{
    const node=key==='notes'?area(m[key],3):input(m[key],'number');
    node.oninput=()=>values[key]=node.value;
    return field(key==='weight_kg'?'Weight (kg)':key[0].toUpperCase()+key.slice(1),node);
  }),button('Save metrics',()=>page.save({kind:'metrics',values}),'primary'));
}
async function bulk(page:Page) {
  const {text}=await page.db.query('bulk');
  const source=area(text,17);
  sheet('Bulk edit',muted('Apply replaces the entire working draft. Omitted entries are removed. Validate Day remains separate.'),source,
    button('Apply',()=>page.save({kind:'bulk',text:source.value},'Draft replaced'),'primary'));
}
function snippet(page:Page) {
  const section=select([...DAILY_EDIT_SECTIONS]);
  const lines=area('',6);
  sheet('Add multiple entries',field('Section',section),field('One EH observation per line',lines),button('Add to draft',()=>{
    const entries=lines.value.split(/\r?\n/).filter(v=>v.trim());
    if(!entries.length)throw new Error('Enter at least one observation.');
    return page.save({kind:'snippet',entries:[{section:section.value as DailyEditSection,lines:entries}]});
  },'primary'));
}
let dailyTimeGrouping:DailyTimeGrouping='engagement';
export async function daily(page:Page) {
  const day=await page.db.query('daily'),{editor,recorded}=day;
  const {date,today}=page.ctx();
  const commitments=await page.db.query('commitments',date,date,true).catch(()=>undefined);
  const inspection=editor.display?.inspection;
  const replacesDay=editor.hasMarkdownDraft && (recorded.imported || !!inspection?.replacement);
  const assessment=editor.display?.assessment??recorded;
  const entryActions:Pick<DailyEntryActions,'open'|'manual'>={
    open(section, options={}) {
      const rows=editor.sections[section];
      const key=options.rowKey??(options.recordId===undefined?undefined:String(options.recordId));
      const selected=key?rows.find(row=>row.key===key):options.ordinal?rows[options.ordinal-1]:undefined;
      if(selected){void addRow(page,section,selected);return;}
      if(options.choose||options.name!==undefined||key!==undefined||options.ordinal!==undefined){
        const keyword=options.name?.toLowerCase();
        const matches=keyword?rows.filter(row=>{
          try{const fields=splitQuotedFields(row.text,'|');
            const name=section==='Medication'||section==='Symptoms'?fields[1]:fields[0];
            return !!name&&decodeSelector(name).trim().toLowerCase()===keyword&&
              (options.amount===undefined||Number(fields[1]?.replace(/g$/i,'').trim())===options.amount);
          }catch{return false;}
        }):[];
        if(matches.length===1){void addRow(page,section,matches[0]);return;}
        sheet('Edit '+section,...(matches.length?matches:rows).map(entry=>button(entry.text,()=>addRow(page,section,entry))),
          button('Add entry',()=>addRow(page,section)));
        return;
      }
      void addRow(page,section,undefined,{interval:options.start===undefined?undefined:{start:options.start,end:options.end}});
    },
    async manual(id,name) {
      const rows=matchingConfirmationRows(editor.sections.Commitments,id,name);
      if(rows.length>1){entryActions.open('Commitments',{choose:true});return;}
      await addRow(page,'Commitments',rows[0],{commitment:'#'+id});
    },
  };
  const reportPanels=box();
  renderMetrics(reportPanels, assessment.metrics, ()=>metrics(page,editor.metrics));
  const reportLayout=el('div','examined-human-daily-report-layout');
  const columns=el('div','examined-human-daily-report-columns');
  const details=el('div','examined-human-daily-report-details');
  const fullWidth=el('div','examined-human-daily-report-full-width');
  const events=assessment.sessionResult.events;
  renderTimeline(columns,events,{
    pxPerMinute:0.6, initialScrollHour:page.ctx().settings.earliest??7,
    onAdd:(start,end)=>{void addRow(page,'Sessions',undefined,{interval:start===undefined?undefined:{start,end}});},
    renderSessions:(column,px)=>renderPortableDaySessions(column,tag=>column.ownerDocument.createElement(tag),events,px,DEFAULT_SESSION_COLORS,event=>{
      const key=editor.display?.keys.Sessions?.[event.id]??event.id;
      const entry=editor.sections.Sessions.find(row=>row.key===key);
      if(entry) void addRow(page,'Sessions',entry);
      else if(event.sourceKind!=='planned') entryActions.open('Sessions',{choose:true});
    }),
  });
  renderTimeBreakdown(details, events, {
    timeGrouping: dailyTimeGrouping,
    onTimeGroupingChange: grouping=>{dailyTimeGrouping=grouping;},
  });
  const exercises=events.flatMap(event=>(event.exerciseDetails??[]).map(exercise=>({
    name:exercise.name,category:exercise.category,sets:exercise.sets,notes:exercise.notes??null,
  })));
  renderFoods(fullWidth, assessment.meals, entryActions);
  renderFinance(fullWidth, assessment.transactions, page.ctx().settings.reference,entryActions,
    Boolean(inspection),editor.display?.keys.Transactions);
  renderExercises(fullWidth,exercises,entryActions);
  renderMilestones(fullWidth,editor.sections.Milestones,entryActions);
  renderHealth(fullWidth,assessment.health,entryActions);
  renderCommitments(fullWidth,{date,imported:editor.validated,commitmentRecords:commitments,
    draftConfirmations:editor.display?.confirmations},record=>draftManualStatus(editor,record),entryActions);
  if(!commitments) fullWidth.append(warn('Commitments could not be loaded.'));
  renderStagedSourceControls(fullWidth,entryActions);
  renderNotes(fullWidth,{date,metrics:assessment.metrics,events,exercises,imported:editor.validated,ready:false,
    errors:[],warnings:[],completeness:null,foods:assessment.meals,transactions:assessment.transactions});
  columns.append(details);
  reportLayout.append(columns,fullWidth);
  reportPanels.append(reportLayout);
  const issues=[...new Set([...(inspection?.errors??[]),...(editor.display?.issues.map(i=>i.message)??[])])];
  const invalidRows=editor.display?.issues??[];
  const issueList=box();
  renderDraftIssueList(issueList, invalidRows, issue=>{
    if (issue.section==='Daily Metrics') { metrics(page,editor.metrics); return; }
    const entry=editor.sections[issue.section].find(row=>row.key===issue.key);
    if(entry) void addRow(page,issue.section,entry);
    else void addRow(page,issue.section);
  });
  const toolbar=el('div','examined-human-toolbar examined-human-daily-toolbar');
  const identity=dashboardElement(toolbar,'div',{cls:'examined-human-toolbar-identity'});
  dashboardElement(identity,'h2',{text:'Examined Human - Daily Assessment'});
  dashboardElement(identity,'div',{cls:'examined-human-toolbar-status',text:pretty(date,{dateStyle:'full'})+' - '+
    (editor.validated?'Validated':editor.hasDrafts?'Working draft':'Not validated')});
  const actions=dashboardElement(toolbar,'div',{cls:'examined-human-toolbar-actions'});
  const toolbarButton=(text:string,action:()=>unknown)=>button(text,action,'examined-human-toolbar-button');
  const validate=toolbarButton('Validate Day',()=>confirm('Validate '+date+'?',box(
    replacesDay&&warn('This draft replaces the finalized day. Any omitted observations will be removed.'),
    muted('Finalize the draft and evaluate commitments closing on this date.'),
    ...DAILY_EDIT_SECTIONS.filter(s=>editor.sections[s].length).map(s=>pair(s,editor.sections[s].length)),
    editor.hasMarkdownDraft&&muted('A verified copy of the database will be saved first.'),
    ...issues.map(warn)),()=>page.save({kind:'validate'},'Day validated'),replacesDay?'Replace day':'Validate',replacesDay));
  validate.disabled=date>today||editor.validated;
  actions.append(validate,toolbarButton('Import Daily Form',()=>page.navigate('imports')),
    toolbarButton('Add Snippet',()=>snippet(page)),toolbarButton('Bulk Edit',()=>bulk(page)));
  return box(toolbar,...issues.filter(message=>!invalidRows.some(issue=>issue.message===message)).map(warn),
    ...(inspection?.warnings??[]).map(warn),issueList,reportPanels);

}

async function preview(page:Page,mode:ImportMode) {
  const result=await page.db.preview(mode);
  const run=(date?:string,choices:Record<string,string>={})=>page.save({kind:'import',choices},mode==='draft'?'Merged into draft':'Import complete',date);
  if(result.mode==='medical'){
    const r=result.review;
    confirm(r.reportId?'Replace report #'+r.reportId+'?':'Import Medical Form?',box(title(r.title),
      r.reportId&&warn('This removes '+r.previousMeasurements+' previous measurements and '+r.previousProcedures+' procedures from this report.'),
      pair('Measurements',r.measurementState),...r.measurements.map(x=>pair(x.name,[x.value,x.unit,x.notes].filter(Boolean).join(' · '))),
      pair('Procedures',r.procedureState),...r.procedures.map(x=>pair(x.name,x.notes))),()=>run(),r.reportId?'Replace':'Import',!!r.reportId);
    return;
  }
  if(result.mode==='whole'){
    const r=result.review,removed=Object.entries(r.replacement?.records??{}).filter(([,n])=>n>0);
    const review=box(warn('Whole-day import replaces dated records, including rows omitted from this note. A verified backup is created first.'),
      removed.length>0&&label('To be removed'),...removed.map(([key,n])=>pair(key,n)),
      label('Incoming form'),...Object.entries(r.completeness).filter(([,n])=>typeof n==='number').map(([key,n])=>pair(key,String(n))),
      ...r.preview.sessions.map(e=>pair(e.interval,e.engagement)),...r.preview.transactions.map(t=>pair(t.description,t.amount+' '+t.currency)),
      ...r.warnings.map(warn),...r.errors.map(warn));
    if(!r.ready){sheet('Cannot import '+r.date,review);return;}
    confirm('Whole day · '+r.date,review,()=>run(r.date),'Import day',true);return;
  }
  const {plan,inspection}=result.review,choices:Record<string,string>={};
  const items=plan.rows.map(r=>{
    const options=select([['','Choose match'],['@add','Append a separate row'],...r.candidates.map(c=>[c.key,'Replace · '+c.text] as [string,string])],r.candidates.length===1?r.candidates[0].key:'');
    if(r.candidates.length){choices[r.id]=options.value;options.onchange=()=>choices[r.id]=options.value;}
    return card(label(r.section+' · '+(r.unchangedKey?'Unchanged':r.candidates.length?'Review':'Add')),el('p','pre',r.line),
      r.candidates.length>0&&options);
  });
  sheet('Merge · '+inspection.date,muted('Omitted observations stay in place. Changes are saved as a draft.'),
    plan.wholeNewDraft&&warn('The complete form will become the working draft for this empty date.'),
    ...plan.blockers.map(warn),...plan.unchangedOnMerge.map(x=>muted('Kept as is · '+x)),
    ...plan.metrics.map(m=>pair(m.field,(m.before||'—')+' → '+m.after)),...items,
    ...inspection.errors.map(warn),...inspection.warnings.map(warn),
    !plan.blockers.length&&button('Merge into draft',()=>run(inspection.date,choices),'primary'));
}
export function imports(page:Page) {
  return box(muted('Choose one local Markdown note. EH reads it again before saving and leaves the note intact.'),
    card(link('Daily Form','Review each row and merge into a draft','daily',()=>preview(page,'draft')),
      link('Medical Form','Import or replace one report','medical',()=>preview(page,'medical'))),
    card(label('Advanced'),title('Whole-day replacement'),warn('A complete historical Daily Form can remove existing observations. Review all affected records before confirming.'),
      button('Review whole-day import',()=>preview(page,'whole'),'danger-text')));
}
