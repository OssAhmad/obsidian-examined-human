import { findAllEhForms, dailyFormSections, formSections, findEntriesMarker, lineEndingFor, type FormSection } from '../forms/form-document.ts';
import { requireIsoDate } from '../domain/date.ts';
import { stageDailyFormSection } from './note-staging.ts';

export const DAILY_EDIT_SECTIONS=['Sessions','Breakfast','Lunch','Dinner','Snacks','Transactions','Exercise Details','Medication','Symptoms','Commitments'] as const;
export type DailyEditSection=typeof DAILY_EDIT_SECTIONS[number];
export interface StagedDailyRow {section:DailyEditSection;ordinal:number;start:number;end:number;text:string}
export interface DailyRowEdit {section:DailyEditSection;row?:StagedDailyRow;line:string|null}
const meals=new Set(['Breakfast','Lunch','Dinner','Snacks']);
function formFor(source:string,date:string){
  requireIsoDate(date,'Date');
  const forms=findAllEhForms(source,['daily']);
  if(forms.length!==1)throw new Error('Exactly one bounded EH Daily Form is required.');
  const form=forms[0];
  const dates=[...form.body.matchAll(/^date:[ \t]*(\d{4}-\d{2}-\d{2})[ \t]*$/gmi)];
  if(dates.length!==1||dates[0][1]!==date)throw new Error('The Daily Form date changed or is ambiguous.');
  return form;
}
function selectedSection(body:string,name:DailyEditSection):FormSection|undefined{
  const sections=dailyFormSections(body);
  if(!meals.has(name))return sections.get(name.toLowerCase());
  const parent=sections.get('meals');
  if(!parent)return;
  const matches=[...parent.content.matchAll(new RegExp('^######(?!#)[ \\t]+'+name+'[ \\t]*$','gmi'))];
  if(matches.length>1)throw new Error('Duplicate meal section: '+name);
  const child=formSections(parent.content,6).get(name.toLowerCase());
  return child?{...child,headingStart:child.headingStart+parent.contentStart,contentStart:child.contentStart+parent.contentStart,contentEnd:child.contentEnd+parent.contentStart}:undefined;
}
export function stagedDailyRows(source:string,date:string,section:DailyEditSection):StagedDailyRow[]{
  const form=formFor(source,date),selected=selectedSection(form.body,section);
  if(!selected)return [];
  const marker=findEntriesMarker(selected.content);
  if(!marker)return [];
  let offset=form.bodyStart+selected.contentStart+marker.end,ordinal=0;
  const rows:StagedDailyRow[]=[];
  for(const part of selected.content.slice(marker.end).matchAll(/[^\r\n]*(?:\r\n|\n|$)/g)){
    const text=part[0].replace(/\r?\n$/,'');
    if(text.trim())rows.push({section,ordinal:++ordinal,start:offset,end:offset+part[0].length,text});
    offset+=part[0].length;
  }
  return rows;
}
export function applyDailyRowEdit(source:string,date:string,edit:DailyRowEdit):string{
  const form=formFor(source,date);
  if(!DAILY_EDIT_SECTIONS.includes(edit.section))throw new Error('Unsupported Daily Form section.');
  if(edit.line!==null&&(!edit.line.trim()||/[\r\n]/.test(edit.line)||/^\s*#+(?:\s|$)/.test(edit.line)))throw new Error('Enter exactly one nonempty observation row.');
  const rows=stagedDailyRows(source,date,edit.section),nl=lineEndingFor(source);
  if(edit.row){
    const row=rows.find(r=>r.ordinal===edit.row?.ordinal&&r.start===edit.row.start&&r.end===edit.row.end&&r.text===edit.row.text);
    if(!row)throw new Error('The source row changed. Refresh and retry.');
    const ending=source.slice(row.start,row.end).endsWith(nl)?nl:'';
    return source.slice(0,row.start)+(edit.line===null?'':edit.line+ending)+source.slice(row.end);
  }
  if(edit.line===null)throw new Error('Select a row to delete.');
  if(edit.section==='Commitments'&&rows.some(row=>row.text.trim()===edit.line?.trim()))
    throw new Error('This confirmation is already staged.');
  if((edit.section==='Medication'||edit.section==='Symptoms')&&rows.length===1&&rows[0].text.trim().toLowerCase()==='none')
    return applyDailyRowEdit(source,date,{...edit,row:rows[0]});
  const section=selectedSection(form.body,edit.section);
  if(section){
    const marker=findEntriesMarker(section.content);
    if(marker&&rows.length){
      const at=rows[rows.length-1].end;
      const prefix=source.slice(0,at).endsWith(nl)?'':nl;
      return source.slice(0,at)+prefix+edit.line+nl+source.slice(at);
    }
    const at=form.bodyStart+(marker?section.contentStart+marker.end:section.contentEnd);
    return source.slice(0,at)+(marker?nl:nl+'ENTRIES:'+nl)+edit.line+nl+source.slice(at);
  }
  if(meals.has(edit.section)){
    const parent=dailyFormSections(form.body).get('meals');
    const at=parent?form.bodyStart+parent.contentEnd:form.endStart;
    return source.slice(0,at)+nl+(parent?'':'##### Meals'+nl)+`###### ${edit.section}`+nl+'ENTRIES:'+nl+edit.line+nl+nl+source.slice(at);
  }
  return stageDailyFormSection({sourceText:source,sectionName:edit.section,lines:[edit.line],
    missingFormMessage:'Missing Daily Form',missingFormEndMessage:'Missing END',createSectionIfMissing:true,createEntriesIfMissing:true,
    parentSectionName:edit.section==='Transactions'?'Financial':edit.section==='Medication'||edit.section==='Symptoms'?'Medical':undefined});
}

export function minimalDailyForm(date:string):string{
  requireIsoDate(date,'Date');
  return ['---','EH form: unimported','---','','# Examined Human Daily Form','','#### EH Daily Form','date: '+date,'',
    '##### Daily Metrics','mood:','energy:','stress:','weight_kg:','notes:','',
    '##### Sessions','ENTRIES:','','##### Meals',...['Breakfast','Lunch','Dinner','Snacks'].flatMap(name=>['###### '+name,'ENTRIES:','']),
    '##### Medical','###### Medication','ENTRIES:','','###### Symptoms','ENTRIES:','',
    '##### Financial','###### Transactions','ENTRIES:','','###### Valuation Rates','ENTRIES:','',
    '##### Exercise Details','ENTRIES:','','##### Milestones','ENTRIES:','','##### Stoicism','score:','notes:','',
    '##### Commitments','ENTRIES:','','##### Admin Events','ENTRIES:','','#### END',''].join('\n');
}
