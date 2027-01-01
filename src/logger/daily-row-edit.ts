import { findAllEhForms, dailyFormSections, formSections, findEntriesMarker, lineEndingFor, type FormSection } from '../forms/form-document.ts';
import { requireIsoDate } from '../domain/date.ts';
import { parseSessionRowFields } from '../forms/session-row.ts';
import { stageDailyFormSection } from './note-staging.ts';

export const DAILY_EDIT_SECTIONS=['Sessions','Breakfast','Lunch','Dinner','Snacks','Transactions','Exercise Details','Milestones','Medication','Symptoms','Commitments'] as const;
export type DailyEditSection=typeof DAILY_EDIT_SECTIONS[number];
export const DAILY_METRIC_KEYS = ['mood', 'energy', 'stress', 'weight_kg', 'notes'] as const;
export type DailyMetricKey = (typeof DAILY_METRIC_KEYS)[number];
export type DailyMetricValues = Record<DailyMetricKey, string>;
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
function selectedSection(sections:ReadonlyMap<string,FormSection>,name:DailyEditSection):FormSection|undefined{
  if(!meals.has(name))return sections.get(name.toLowerCase());
  const parent=sections.get('meals');
  if(!parent)return;
  const matches=[...parent.content.matchAll(new RegExp('^######(?!#)[ \\t]+'+name+'[ \\t]*$','gmi'))];
  if(matches.length>1)throw new Error('Duplicate meal section: '+name);
  const child=formSections(parent.content,6).get(name.toLowerCase());
  return child?{...child,headingStart:child.headingStart+parent.contentStart,contentStart:child.contentStart+parent.contentStart,contentEnd:child.contentEnd+parent.contentStart}:undefined;
}
export function stagedDailyRows(source:string,date:string,section:DailyEditSection):StagedDailyRow[]{
  const form=formFor(source,date);
  return rowsForSection(form.bodyStart,selectedSection(dailyFormSections(form.body),section),section);
}

/** A malformed legacy note must not suppress the rest of its partial report. */
export function previewMilestoneRows(source:string,date:string):StagedDailyRow[]|undefined {
  try {return stagedDailyRows(source,date,'Milestones');}
  catch {return undefined;}
}

export function allStagedDailyRows(source:string,date:string):Map<DailyEditSection,StagedDailyRow[]>{
  const form=formFor(source,date);
  const sections=dailyFormSections(form.body);
  return new Map(DAILY_EDIT_SECTIONS.map(section=>[
    section,rowsForSection(form.bodyStart,selectedSection(sections,section),section),
  ]));
}

function rowsForSection(bodyStart:number,selected:FormSection|undefined,section:DailyEditSection):StagedDailyRow[]{
  if(!selected)return [];
  const marker=findEntriesMarker(selected.content);
  if(!marker)return [];
  let offset=bodyStart+selected.contentStart+marker.end,ordinal=0;
  const rows:StagedDailyRow[]=[];
  for(const part of selected.content.slice(marker.end).matchAll(/[^\r\n]*(?:\r\n|\n|$)/g)){
    const text=part[0].replace(/\r?\n$/,'');
    if(text.trim())rows.push({section,ordinal:++ordinal,start:offset,end:offset+part[0].length,text});
    offset+=part[0].length;
  }
  return rows;
}

/** The owner is an option after the three base fields. Notes may contain
 * similar text or JSON with a reference that is meant to stay literal. */
export function remapExerciseOwner(line:string,remap:(ordinal:number)=>number):string{
  const delimiter=line.includes('|')?'|':';';
  const fields=line.split(delimiter);
  for(let index=3;index<fields.length;index++){
    const owner=/^([ \t]*session\s*:\s*#)([1-9]\d*)([ \t]*)$/i.exec(fields[index]);
    if(!owner)continue;
    const ordinal=Number(owner[2]);
    if(!Number.isSafeInteger(ordinal))continue;
    fields[index]=owner[1]+remap(ordinal)+owner[3];
    return fields.join(delimiter);
  }
  return line;
}

export function appendDailyRows(source:string,date:string,section:DailyEditSection,lines:readonly string[]):string{
  if(!lines.length)return source;
  for(const line of lines){
    if(!line.trim()||/[\r\n]/.test(line)||/^\s*#+(?:\s|$)/.test(line))
      throw new Error('Enter exactly one nonempty observation row.');
  }
  if((section==='Medication'||section==='Symptoms')&&lines.some(line=>line.trim().toLowerCase()==='none')){
    return lines.reduce((text,line)=>applyDailyRowEdit(text,date,{section,line}),source);
  }
  const [first,...rest]=lines;
  const updated=applyDailyRowEdit(source,date,{section,line:first});
  if(!rest.length)return updated;
  const rows=stagedDailyRows(updated,date,section);
  if(section==='Commitments'){
    const confirmations=new Set(rows.map(row=>row.text.trim()));
    for(const line of rest){
      const value=line.trim();
      if(confirmations.has(value))throw new Error('This confirmation is already staged.');
      confirmations.add(value);
    }
  }
  const end=rows.at(-1)?.end;
  if(end===undefined)throw new Error('The saved entry is no longer available.');
  const nl=lineEndingFor(updated);
  return updated.slice(0,end)+(updated.slice(0,end).endsWith(nl)?'':nl)+rest.join(nl)+nl+updated.slice(end);
}

function deleteSessionRow(source:string,date:string,session:StagedDailyRow,rows:StagedDailyRow[],nl:string):string{
  const owner=parseSessionRowFields(session.text.trim());
  if(owner&&stagedDailyRows(source,date,'Milestones').some(m=>{
    const [engagement,,,,interval]=m.text.split('|').map(v=>v.trim().toLowerCase());
    return engagement===owner.engagement.trim().toLowerCase()&&interval===owner.interval.trim().toLowerCase();
  }))throw new Error('Move or remove the linked Milestones before deleting this session.');
  const typed=rows.filter(row=>parseSessionRowFields(row.text)?.type.trim().toLowerCase()==='exercise');
  const implicitOwner=typed.length===1&&typed[0].ordinal===session.ordinal;
  const changed: Array<{row:StagedDailyRow;line:string|null}>=[{row:session,line:null}];
  for(const exercise of stagedDailyRows(source,date,'Exercise Details')){
    let explicit=false;
    const line=remapExerciseOwner(exercise.text,ordinal=>{
      explicit=true;
      if(ordinal===session.ordinal)throw new Error('Move or remove the linked Exercise Details before deleting this session.');
      return ordinal>session.ordinal?ordinal-1:ordinal;
    });
    if(!explicit&&implicitOwner)throw new Error('Move or remove the linked Exercise Details before deleting this session.');
    if(line!==exercise.text)changed.push({row:exercise,line});
  }
  for(const {row,line} of changed.sort((a,b)=>b.row.start-a.row.start)){
    const ending=source.slice(row.start,row.end).endsWith(nl)?nl:'';
    source=source.slice(0,row.start)+(line===null?'':line+ending)+source.slice(row.end);
  }
  return source;
}

export function applyDailyRowEdit(source:string,date:string,edit:DailyRowEdit):string{
  const form=formFor(source,date);
  if(!DAILY_EDIT_SECTIONS.includes(edit.section))throw new Error('Unsupported Daily Form section.');
  if(edit.line!==null&&(!edit.line.trim()||/[\r\n]/.test(edit.line)||/^\s*#+(?:\s|$)/.test(edit.line)))throw new Error('Enter exactly one nonempty observation row.');
  const rows=stagedDailyRows(source,date,edit.section),nl=lineEndingFor(source);
  if(edit.row){
    const row=rows.find(r=>r.ordinal===edit.row?.ordinal&&r.start===edit.row.start&&r.end===edit.row.end&&r.text===edit.row.text);
    if(!row)throw new Error('The source row changed. Refresh and retry.');
    if(edit.section==='Sessions'&&edit.line===null)return deleteSessionRow(source,date,row,rows,nl);
    const ending=source.slice(row.start,row.end).endsWith(nl)?nl:'';
    return source.slice(0,row.start)+(edit.line===null?'':edit.line+ending)+source.slice(row.end);
  }
  if(edit.line===null)throw new Error('Select a row to delete.');
  if(edit.section==='Commitments'&&rows.some(row=>row.text.trim()===edit.line?.trim()))
    throw new Error('This confirmation is already staged.');
  if((edit.section==='Medication'||edit.section==='Symptoms')&&rows.length===1&&rows[0].text.trim().toLowerCase()==='none')
    return applyDailyRowEdit(source,date,{...edit,row:rows[0]});
  const section=selectedSection(dailyFormSections(form.body),edit.section);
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

export function readStagedDailyMetrics(source: string, date: string): DailyMetricValues {
  const form = formFor(source, date);
  const values: DailyMetricValues = { mood: '', energy: '', stress: '', weight_kg: '', notes: '' };
  const section = dailyFormSections(form.body).get('daily metrics');
  if (!section) return values;
  for (const line of section.content.split(/\r?\n/)) {
    const match = /^([a-z_]+)\s*:\s*(.*)$/i.exec(line.trim());
    if (!match) continue;
    const key = match[1].toLowerCase() as DailyMetricKey;
    if (DAILY_METRIC_KEYS.includes(key)) values[key] = match[2].trim();
  }
  return values;
}

export function applyDailyMetricsEdit(source: string, date: string, updates: Partial<DailyMetricValues>, allowInvalid = false): string {
  const form = formFor(source, date);
  const nl = lineEndingFor(source);
  const cleaned: Partial<DailyMetricValues> = {};
  for (const key of DAILY_METRIC_KEYS) {
    if (updates[key] === undefined) continue;
    const value = updates[key].trim();
    if (/[\r\n]/.test(value)) throw new Error(`Daily metric "${key}" must be a single line.`);
    if (!allowInvalid && key !== 'notes' && value !== '') {
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || (key === 'weight_kg' && parsed < 0)) {
        throw new Error(`Enter a valid numeric value for ${key}.`);
      }
    }
    cleaned[key] = value;
  }
  const section = dailyFormSections(form.body).get('daily metrics');
  if (!section) {
    const dateMatch = /^date:[ \t]*\d{4}-\d{2}-\d{2}[ \t]*(?:\r\n|\n)?/im.exec(form.body);
    const insertAt = form.bodyStart + (dateMatch ? dateMatch.index + dateMatch[0].length : 0);
    const block = ['##### Daily Metrics', ...DAILY_METRIC_KEYS.map((key) => `${key}:${cleaned[key] ? ` ${cleaned[key]}` : ''}`), ''].join(nl);
    const prefix = insertAt > 0 && !source.slice(0, insertAt).endsWith(nl) ? nl : '';
    return source.slice(0, insertAt) + prefix + block + nl + source.slice(insertAt);
  }
  const contentStart = form.bodyStart + section.contentStart;
  const contentEnd = form.bodyStart + section.contentEnd;
  const rawContent = source.slice(contentStart, contentEnd);
  const existingLines = rawContent ? rawContent.split(/\r\n|\n/) : [];
  const seen = new Set<DailyMetricKey>();
  const nextLines = existingLines.map((line) => {
    const match = /^([a-z_]+)\s*:\s*(.*)$/i.exec(line.trim());
    if (!match) return line;
    const key = match[1].toLowerCase() as DailyMetricKey;
    if (!DAILY_METRIC_KEYS.includes(key)) return line;
    seen.add(key);
    if (cleaned[key] === undefined) return line;
    return `${key}:${cleaned[key] ? ` ${cleaned[key]}` : ''}`;
  });
  for (const key of DAILY_METRIC_KEYS) {
    if (cleaned[key] !== undefined && !seen.has(key)) {
      const line = `${key}:${cleaned[key] ? ` ${cleaned[key]}` : ''}`;
      const insertIdx = nextLines.length > 0 && nextLines[nextLines.length - 1] === '' ? nextLines.length - 1 : nextLines.length;
      nextLines.splice(insertIdx, 0, line);
    }
  }
  return source.slice(0, contentStart) + nextLines.join(nl) + source.slice(contentEnd);
}

export function minimalDailyForm(date:string):string{
  requireIsoDate(date,'Date');
  return ['---','EH form: unimported','---','','# Examined Human Daily Form','','#### EH Daily Form','date: '+date,'',
    '##### Daily Metrics','mood:','energy:','stress:','weight_kg:','notes:','',
    '##### Sessions','ENTRIES:','','##### Meals',...['Breakfast','Lunch','Dinner','Snacks'].flatMap(name=>['###### '+name,'ENTRIES:','']),
    '##### Medical','###### Medication','ENTRIES:','','###### Symptoms','ENTRIES:','',
    '##### Financial','###### Transactions','ENTRIES:','','###### Valuation Rates','ENTRIES:','',
    '##### Exercise Details','ENTRIES:','','##### Milestones','ENTRIES:','','##### Stoicism','score:','notes:','',
    '##### Commitments','ENTRIES:','','#### END',''].join('\n');
}
