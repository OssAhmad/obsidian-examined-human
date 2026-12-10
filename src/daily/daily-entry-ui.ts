import { moment, Modal, Notice, TFile, TFolder, normalizePath, type App } from 'obsidian';
import type { FormWorkflowServices, DashboardNavigationServices } from '../plugin-services.ts';
import {
  DAILY_EDIT_SECTIONS,
  DAILY_METRIC_KEYS,
  applyDailyMetricsEdit,
  minimalDailyForm,
  readStagedDailyMetrics,
  stagedDailyRows,
  type DailyEditSection,
  type DailyMetricKey,
  type DailyMetricValues,
  type StagedDailyRow,
} from '../logger/daily-row-edit.ts';
import { formatDailyNoteRelativePath } from '../forms/daily-note-name.ts';
import { announceStagingFeedback, stagedCommitmentMessage, stagedDraftMessage } from '../ui/staging-feedback.ts';
import { formatMinutesAsClock, SESSION_TYPES } from '../events.ts';
import { parseSessionRowFields } from '../forms/session-row.ts';
import type { CommandCatalog } from '../read-models/command-catalog.ts';
import { splitQuotedFields } from '../forms/command-fields.ts';
import { exerciseRowEditorValues, serializeExerciseNotes } from '../logger/daily/parse.ts';
import { parseExerciseSets } from '../logger/daily-note.ts';
import type { DirectDailyContext } from '../logger/daily-direct.ts';
import type { Condition } from '../commitments/conditions.ts';
import { manualTimeAllowed, matchingConfirmationRows } from '../commitments/manual-interaction.ts';
import { dailyNutritionThresholds } from './request.ts';

type EntryServices=Pick<FormWorkflowServices,'app'|'logger'|'database'|'settings'|'knownForms'|'refreshViews'|'refreshDraftViews'|'discoverFormsWithNotice'>;
type ManualServices=Pick<EntryServices,'app'|'logger'|'database'|'settings'|'knownForms'|'refreshViews'|'refreshDraftViews'>;
type Choice={name:string;aliases?:string[];unit?:string|null};
interface Field {label:string;choices?:Choice[];placeholder?:string;value?:string}
interface EditorOptions {rowKey?:string;recordId?:number;ownerSessionId?:number;prefill?:readonly string[];ordinal?:number;start?:number;end?:number;preferredPath?:string;name?:string;amount?:number;choose?:boolean;expectedSource?:string;onSaved?:()=>Promise<void>|void;commitmentId?:number}
type ReviewedDraft=DirectDailyContext & {checksum:string;databasePath:string};
type Target={file:TFile;text:string;direct?:undefined}|{file?:undefined;text:string;direct:ReviewedDraft};
type EditorRow=StagedDailyRow & {key?:string};
function editorRows(target:Target,date:string,section:DailyEditSection):EditorRow[]{
  return target.direct ? target.direct.sections[section].map((row,ordinal)=>({...row,section,ordinal:ordinal+1,start:0,end:0})) : stagedDailyRows(target.text,date,section);
}
async function editorTarget(plugin:ManualServices,date:string,preferredPath?:string):Promise<Target>{
  if(preferredPath)return targetFor(plugin,date,preferredPath);
  const databasePath=plugin.settings.databasePath;
  const db=plugin.database as Partial<Pick<ManualServices['logger'],'readDailyEditor'>>|undefined;
  const direct=db?.readDailyEditor
    ? await db.readDailyEditor(databasePath,date)
    : await plugin.logger.readDailyEditor(databasePath,date);
  return {text:'',direct:{...direct,databasePath}};
}
function reviewedDraftPath(plugin:ManualServices, draft:ReviewedDraft):string{
  if(plugin.settings.databasePath!==draft.databasePath)throw new Error('The database changed. Reopen this editor before saving.');
  return draft.databasePath;
}
const clock=(n:number)=>formatMinutesAsClock(Math.min(1439,Math.max(0,Math.round(n))));
async function targetFor(plugin:Pick<ManualServices,'app'|'knownForms'>,date:string,preferredPath?:string):Promise<Target>{
  const candidates=plugin.knownForms().filter(form=>form.kind==='daily'&&form.date===date);
  const paths=new Set(candidates.map(c=>c.filePath));if(preferredPath)paths.add(preferredPath);
  if(paths.size!==1)throw new Error(paths.size?'Multiple Daily Forms declare this date. Resolve the duplicates first.':'Create a Daily Form for this date first.');
  const file=plugin.app.vault.getAbstractFileByPath([...paths][0]);
  if(!(file instanceof TFile))throw new Error('Daily Form file not found.');
  return {file,text:await plugin.app.vault.read(file)};
}
async function ensureVaultFolder(app: App, folderPath: string): Promise<void> {
  if (!folderPath) return;
  const parts = folderPath.split('/').filter(Boolean);
  let current = '';
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    const existing = app.vault.getAbstractFileByPath(current);
    if (!existing) await app.vault.createFolder(current);
    else if (!(existing instanceof TFolder)) throw new Error(`A note already exists at folder path ${current}.`);
  }
}

export async function createDailyForm(plugin:EntryServices,date:string):Promise<void>{
  const index=await plugin.database.dailyNoteIndex(plugin.settings.databasePath);
  if(index.importedNotes.some(n=>n.date===date))throw new Error('An imported date cannot receive a new partial Daily Form.');
  if(plugin.knownForms().some(f=>f.kind==='daily'&&f.date===date))throw new Error('A Daily Form already exists for this date.');
  const folder=plugin.settings.journalFolder.trim();
  if(folder&&!(plugin.app.vault.getAbstractFileByPath(folder) instanceof TFolder))throw new Error('The configured Journal folder does not exist. Create it or select a different folder in EH Settings.');
  const path=normalizePath(formatDailyNoteRelativePath(folder, plugin.settings.dailyNoteNameFormat, date));
  const parentDir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  if (parentDir && parentDir !== folder) await ensureVaultFolder(plugin.app, parentDir);
  if(plugin.app.vault.getAbstractFileByPath(path))throw new Error('A note already exists at '+path+'. Add the EH Daily Form there using your template; it will not be overwritten.');
  await plugin.app.vault.create(path,minimalDailyForm(date));
  await plugin.discoverFormsWithNotice();
  announceStagingFeedback(`Created draft Daily Form at ${path} (not yet imported to EH.db).`);
}
function optionsFor(catalog:CommandCatalog,foods:Choice[],section:DailyEditSection):Field[]{
  const sessionTypes:readonly string[]=catalog.sessionTypes??SESSION_TYPES;
  switch(section){
    case 'Sessions':return [{label:'Start (HH:mm)'},{label:'End (HH:mm)'},{label:'Session type (optional)',choices:sessionTypes.map(name=>({name}))},{label:'Engagement',choices:catalog.engagements},{label:'Notes'}];
    case 'Transactions':return [{label:'Signed amount'},{label:'Account',choices:catalog.accounts},{label:'Engagement',choices:catalog.engagements},{label:'Description'}];
    case 'Breakfast':case 'Lunch':case 'Dinner':case 'Snacks':return [{label:'Food',choices:foods},{label:'Amount (g)'}];
    case 'Exercise Details':return [{label:'Exercise',choices:catalog.exercises},{label:'Sets'},{label:'Notes'},{label:'Workout session'}];
    case 'Medication':return [{label:'Actual time (HH:mm)'},{label:'Medication',choices:catalog.health.entries.medication},{label:'Recorded amount'},{label:'Notes'}];
    case 'Symptoms':return [{label:'Actual time (HH:mm)'},{label:'Symptom',choices:catalog.health.entries.symptom},{label:'Notes'}];
    case 'Commitments':return [{label:'Commitment'},{label:'Confirmation time (HH:mm)'}];
  }
}
/** Numeric controls for the existing set grammar; the source remains one
 * Exercise Details row. Invalid legacy tokens are editable through raw mode. */
export function encodeExerciseSets(rows:string[][]):string{
  const parts:string[]=[];
  const nonempty=rows.filter(values=>values.some(value=>value.trim()));
  for(const values of nonempty){
    const [weight,reps,minutes,distance]=values.map(value=>value.trim());
    if([weight,reps,minutes,distance].some(s=>s&&(Number(s)<0||!Number.isFinite(Number(s)))))throw new Error('Use nonnegative recorded set values.');
    if(weight||reps){
      if(!reps||!Number.isInteger(Number(reps))||distance)throw new Error('Enter whole repetitions with optional weight and duration, or enter an endurance set — not both.');
      parts.push((weight||'BW')+'x'+reps+(minutes?'@'+minutes+'min':''));
    }else{
      if(minutes)parts.push(minutes+'min');
      if(distance)parts.push(distance+'km');
    }
  }
  const raw='['+parts.join(', ')+']';
  if(parseExerciseSets(raw).length!==nonempty.length)
    throw new Error('These endurance sets cannot be expressed separately with the current EH row grammar. Use raw editing or separate exercise rows.');
  return raw;
}
function exerciseSetField(host:HTMLElement,initial:string,initialNotes:string):{read:()=>{sets:string;setNotes:(string|null)[]};valid:boolean}{
  const wrap=host.createDiv({cls:'eh-entry-field eh-entry-set-field'});
  wrap.createEl('label',{text:'Recorded sets'});
  wrap.createDiv({cls:'eh-commitment-muted',text:'Resistance: enter reps, with optional weight and duration. Endurance: enter duration, distance, or both.'});
  const list=wrap.createDiv({cls:'eh-entry-set-list'});
  let valid=true;
  const rows:Array<{node:HTMLElement;fields:{input:HTMLInputElement;field:HTMLElement}[];note:HTMLTextAreaElement;mode:HTMLSelectElement}>=[];
  const add=(values:string[]=[],initialNote:string|null=null,initialMode='resistance')=>{
    const node=list.createDiv({cls:'eh-entry-set-row'});
    const kind=node.createDiv({cls:'eh-entry-field'});
    kind.createEl('label',{text:'Set type'});
    const mode=kind.createEl('select',{attr:{'aria-label':'Set type'}});
    mode.createEl('option',{value:'resistance',text:'Resistance'});
    mode.createEl('option',{value:'endurance',text:'Endurance'});
    mode.value=initialMode;
    const fields=['Weight','Reps','Duration (min)','Distance (km)'].map((label,i)=>{
      const field=node.createDiv({cls:'eh-entry-field'});
      field.createEl('label',{text:label});
      return {field,input:field.createEl('input',{type:'number',value:values[i]??'',attr:{min:'0',step:i===1?'1':'any','aria-label':label}})};
    });
    const showFields=()=>{
      fields[0].field.hidden=fields[1].field.hidden=mode.value==='endurance';
      fields[3].field.hidden=mode.value==='resistance';
    };
    mode.addEventListener('change',showFields);
    showFields();
    const noteField=node.createDiv({cls:'eh-entry-field eh-entry-set-note'});
    noteField.createEl('label',{text:'Set note'});
    const note=noteField.createEl('textarea',{value:initialNote??'',placeholder:'Optional',attr:{'aria-label':'Set note',rows:'2'}});
    const row={node,fields,note,mode};rows.push(row);
    node.createEl('button',{text:'Remove',attr:{'aria-label':'Remove recorded set'}}).addEventListener('click',()=>{
      rows.splice(rows.indexOf(row),1);node.remove();
    });
  };
  try{
    const noteValues: unknown = initialNotes ? JSON.parse(initialNotes) as unknown : undefined;
    if(noteValues!==undefined&&(!Array.isArray(noteValues)||!noteValues.every((value:unknown)=>value===null||typeof value==='string')))throw new Error('Invalid set notes.');
    for(const set of parseExerciseSets(initial,noteValues)){
      add([set.weight,set.reps,set.duration_minutes,set.distance].map(value=>value==null?'':String(value)),set.notes??null,
        set.reps!=null||set.weight!=null?'resistance':'endurance');
    }
  }catch{valid=false;}
  if(!rows.length)add();
  wrap.createEl('button',{text:'＋ Set'}).addEventListener('click',()=>add([],null,rows.at(-1)?.mode.value));
  const read=()=>{
    const active=rows.map(({fields,note,mode})=>({values:fields.map(({input,field})=>field.hidden?'':input.value),note:note.value.trim()||null,mode:mode.value}))
      .filter(row=>row.note!==null||row.values.some(value=>value.trim()));
    if(active.some(row=>!row.values.some(value=>value.trim())))throw new Error('Enter measurements for the set that has a note.');
    if(active.some(row=>row.mode==='resistance'&&!row.values[1].trim()))throw new Error('Enter repetitions for a resistance set, or select Endurance for duration and distance only.');
    return {sets:encodeExerciseSets(active.map(row=>row.values)),setNotes:active.map(row=>row.note)};
  };
  return {read,valid};
}
function rawValues(section:DailyEditSection,text:string):string[]|null{
  if(section==='Sessions'){
    const s=parseSessionRowFields(text.trim());
    if(!s)return null;
    const split=s.interval.split('-');return split.length===2?[split[0],split[1],s.type,s.engagement,s.notes]:null;
  }
  if(section==='Exercise Details'){
    try { return exerciseRowEditorValues(text.trim()); } catch { return null; }
  }
  if(section==='Commitments')return splitQuotedFields(text.trim(),'|').map(v=>v.trim());
  return text.trim().split('|').map(v=>v.trim());
}
function serialize(section:DailyEditSection,values:string[],setNotes:readonly (string|null)[]=[],draft=false):string{
  if(values.some((v,i)=>!(section==='Exercise Details'&&i===2)&&/[\r\n|]/.test(v)))throw new Error('Use one-line values without pipe delimiters. Use the raw row editor for advanced syntax.');
  if(section==='Sessions'){
    const [start,end,type,engagement,notes]=values;
    if(!draft&&(!start||!end||!engagement))throw new Error('Enter start, end and engagement (unknown catalog names are allowed).');
    return type?[start+'-'+end,type,engagement,notes].join(' | '):[start+'-'+end,engagement,notes].join(' | ');
  }
  if(section==='Exercise Details'){
    const [exercise,sets,notes,owner]=values;
    if(!draft&&!/^[1-9]\d*$/.test(owner??''))throw new Error('Choose which workout session owns these sets.');
    const encoded=serializeExerciseNotes(notes||null,setNotes);
    const cells=[exercise,sets,encoded.notesCell,owner ? `session: #${owner}` : ''];
    if(encoded.setNotesCell)cells.push(encoded.setNotesCell);
    return cells.join(' | ');
  }
  return values.join(' | ');
}
let suggestionListSeq = 0;
function suggestionField(host:HTMLElement,field:Field,initial:string):HTMLInputElement {
  const wrap=host.createDiv({cls:'eh-entry-field'});
  wrap.createEl('label',{text:field.label});
  const listId = `eh-entry-suggestions-${++suggestionListSeq}`;
  const input=wrap.createEl('input',{type:'text',value:initial,placeholder:field.placeholder??'',attr:{
    'aria-label':field.label,
    role:'combobox',
    'aria-autocomplete':'list',
    'aria-expanded':'false',
    'aria-controls':listId,
  }});
  if(!field.choices)return input;
  const choices=field.choices;
  const dropdown=wrap.createDiv({cls:'eh-entry-suggestions',attr:{id:listId,role:'listbox','aria-label':field.label+' suggestions'}});
  const warning=wrap.createDiv({cls:'eh-commitment-muted'});
  let active=-1,buttons:HTMLButtonElement[]=[],blurTimer:ReturnType<typeof setTimeout>|undefined,selectingOption=false;
  const selected=(raw:string)=>choices.some(c=>[c.name,...(c.aliases??[])].some(n=>n.toLowerCase()===raw.trim().toLowerCase()));
  const clearBlurTimer=()=>{if(blurTimer!==undefined){clearTimeout(blurTimer);blurTimer=undefined;}};
  const closeDropdown=()=>{
    dropdown.empty();buttons=[];active=-1;
    input.setAttribute('aria-expanded','false');
    input.removeAttribute('aria-activedescendant');
  };
  const highlight=(index:number)=>{
    active=index;
    buttons.forEach((b,i)=>{
      const chosen=i===active;
      if(chosen)b.addClass('is-selected');else b.removeClass('is-selected');
      b.setAttribute('aria-selected',chosen?'true':'false');
    });
    const current=buttons[active];
    if(current){
      const id=current.getAttribute?.('id')||current.id;
      if(id)input.setAttribute('aria-activedescendant',id);
      current.scrollIntoView?.({block:'nearest'});
    }else{
      input.removeAttribute('aria-activedescendant');
    }
  };
  const chooseOption=(name:string)=>{
    selectingOption=false;
    clearBlurTimer();
    input.value=name;
    closeDropdown();
    warning.setText('');
    input.focus();
  };
  const draw=(showAll=false)=>{
    clearBlurTimer();
    closeDropdown();
    const needle=input.value.toLowerCase().trim();
    warning.setText(needle&&!selected(needle)?'This value is not in the database. You can stage it and resolve it with Command Center.':'');
    if(!needle&&!showAll)return;
    const matches=(needle
      ? choices.filter(c=>[c.name,...(c.aliases??[])].some(n=>n.toLowerCase().includes(needle)))
      : choices).slice(0,15);
    for(const [index,choice] of matches.entries()){
      const optionId=`${listId}-opt-${index}`;
      const button=dropdown.createEl('button',{cls:'eh-entry-suggestion-row',attr:{id:optionId,type:'button',role:'option','aria-selected':'false',tabindex:'-1'}});
      button.createSpan({cls:'eh-entry-suggestion-name',text:choice.name});
      const alias=needle&&!choice.name.toLowerCase().includes(needle)?choice.aliases?.find(a=>a.toLowerCase().includes(needle)):undefined;
      if(alias||choice.unit){
        const meta=button.createSpan({cls:'eh-entry-suggestion-meta'});
        if(alias)meta.createSpan({cls:'eh-entry-suggestion-alias eh-commitment-muted',text:`alias: ${alias}`});
        if(choice.unit)meta.createSpan({cls:'eh-entry-suggestion-unit eh-commitment-muted',text:choice.unit});
      }
      button.addEventListener('mousedown',event=>{event.preventDefault();selectingOption=true;clearBlurTimer();});
      button.addEventListener('pointerdown',()=>{selectingOption=true;clearBlurTimer();});
      button.addEventListener('touchstart',()=>{selectingOption=true;clearBlurTimer();});
      button.addEventListener('touchmove',()=>{selectingOption=false;});
      button.addEventListener('pointercancel',()=>{selectingOption=false;});
      button.addEventListener('focus',()=>highlight(index));
      button.addEventListener('click',()=>chooseOption(choice.name));
      buttons.push(button);
    }
    input.setAttribute('aria-expanded',buttons.length?'true':'false');
  };
  input.addEventListener('input',()=>draw(false));
  input.addEventListener('focus',()=>{selectingOption=false;draw(true);});
  input.addEventListener('blur',()=>{
    clearBlurTimer();
    blurTimer=setTimeout(()=>{
      blurTimer=undefined;
      const activeEl=input.ownerDocument?.activeElement??null;
      if(!selectingOption&&!wrap.contains(activeEl as Node|null))closeDropdown();
      selectingOption=false;
    },220);
  });
  input.addEventListener('keydown',event=>{
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      event.preventDefault();
      if(!buttons.length)draw(true);
      if(buttons.length){
        const next=event.key==='ArrowDown'?(active+1)%buttons.length:(active<=0?buttons.length-1:active-1);
        highlight(next);
      }
    }
    if(event.key==='Enter'&&active>=0&&buttons[active]){event.preventDefault();buttons[active].click();}
    if(event.key==='Escape'&&buttons.length){event.preventDefault();closeDropdown();}
  });
  if(initial&&!selected(initial))warning.setText('This value is not in the database. Resolve through Command Center before validating this day.');
  return input;
}
class DailyRowModal extends Modal {
  constructor(app:App,private plugin:ManualServices,private date:string,private target:Target,private section:DailyEditSection,
    private fields:Field[],private options:EditorOptions,private row?:EditorRow,private chooseRows?:EditorRow[]){super(app);}
  onOpen():void {
    this.contentEl.createEl('h2',{text:(this.row?'Edit ':'Add ')+this.section+' · '+this.date});
    if(this.chooseRows){
      this.contentEl.createEl('p',{text:'Select the exact entry to edit or delete.'});
      for(const row of this.chooseRows)this.contentEl.createEl('button',{cls:'eh-entry-row-choice',text:row.text}).addEventListener('click',()=>{
        this.close();new DailyRowModal(this.app,this.plugin,this.date,this.target,this.section,this.fields,this.options,row).open();
      });return;
    }
    const raw=this.row?rawValues(this.section,this.row.text):null;
    const hasRawFields=raw?.length===this.fields.length||(this.section==='Exercise Details'&&raw?.length===this.fields.length+1);
    const initial=hasRawFields&&raw?raw:this.fields.map((field,index)=>(this.row?undefined:this.options.prefill?.[index])??field.value??'');
    if(!this.row&&this.section==='Sessions'){
      if(this.options.start!==undefined)initial[0]=clock(this.options.start);
      if(this.options.end!==undefined)initial[1]=clock(this.options.end);
    }
    const box=this.contentEl.createDiv({cls:'eh-entry-fields'});
    const exercise=this.section==='Exercise Details';
    let sets:ReturnType<typeof exerciseSetField>|undefined;
    const inputs=this.fields.map((field,i)=>{
      if(exercise&&i===1){
        sets=exerciseSetField(box,initial[i]??'',initial[4]??this.options.prefill?.[4]??'');
        return undefined;
      }
      if(exercise&&i===2){
        const fieldBox=box.createDiv({cls:'eh-entry-field'});
        fieldBox.createEl('label',{text:'Exercise note'});
        return fieldBox.createEl('textarea',{value:initial[i]??'',placeholder:'Optional',attr:{'aria-label':'Exercise note',rows:'3'}});
      }
      if(exercise&&i===3){
        const sessions=editorRows(this.target,this.date,'Sessions');
        const candidates=sessions.filter((session,index)=>this.target.direct?.sessions[index]?.isExercise??(parseSessionRowFields(session.text.trim())?.type.toLowerCase()==='exercise'));
        const obvious=candidates.length===1?candidates[0]:sessions.length===1?sessions[0]:undefined;
        const holder=box.createDiv({cls:'eh-entry-field'});
        holder.createEl('label',{text:field.label});
        const select=holder.createEl('select',{attr:{'aria-label':field.label}});
        select.createEl('option',{text:sessions.length?'Select a session':'Add a session for this day first',value:''});
        for(const session of sessions)select.createEl('option',{value:String(session.ordinal),text:session.text.trim()});
        const ownerOrdinal=this.target.direct?.sessions.findIndex(s=>s.id===this.options.ownerSessionId)??-1;
        select.value=initial[i]||(ownerOrdinal>=0?String(ownerOrdinal+1):(!this.options.prefill&&obvious?String(obvious.ordinal):''));
        return select;
      }
      return suggestionField(box,field,initial[i]??'');
    });
    const rawLabel=this.contentEl.createEl('label',{cls:'eh-entry-raw-toggle'});
    const rawToggle=rawLabel.createEl('input',{type:'checkbox'});
    rawLabel.createSpan({text:'Edit raw Markdown row instead'});
    const rawInput=this.contentEl.createEl('textarea',{cls:'eh-entry-raw-editor',value:this.row?.text.trim()??'',attr:{'aria-label':'Raw row'}});
    rawToggle.checked=!!this.row&&(!hasRawFields||sets?.valid===false);
    const serializeFields=()=>{
      const record=sets?.read();
      return serialize(this.section,inputs.map((input,index)=>input?.value.trim()??(index===1?record?.sets??'':'')),record?.setNotes,Boolean(this.target.direct));
    };
    rawInput.hidden=!rawToggle.checked;box.hidden=rawToggle.checked;
    rawToggle.addEventListener('change',()=>{
      if(rawToggle.checked&&!rawInput.value.trim()){
        try{rawInput.value=serializeFields();}catch{/* Incomplete draft can be typed in raw mode. */}
      }
      rawInput.hidden=!rawToggle.checked;box.hidden=rawToggle.checked;
    });
    const error=this.contentEl.createDiv({cls:'eh-inline-status'});
    const actions=this.contentEl.createDiv({cls:'modal-button-container'});
    const save=actions.createEl('button',{text:this.target.direct?'Save':'Stage',cls:'mod-cta'});
    const run=async(line:string|null)=>{
      if(save.disabled)return;
      save.disabled=true;
      try{
        const {file,direct}=this.target;
        if(direct){
          const result=await this.plugin.logger.saveDailyEntry(reviewedDraftPath(this.plugin,direct),direct.checksum,{date:this.date,today:moment().format('YYYY-MM-DD'),section:this.section,key:this.row?.key,line,thresholds:dailyNutritionThresholds(this.plugin.settings)}, this.plugin.settings.valuationReferenceUnit);
          this.close();
          await this.plugin.refreshDraftViews({date:this.date,section:this.section,commitmentId:this.options.commitmentId,databaseChecksum:result?.databaseChecksum});
        }else{
          await this.plugin.logger.stageDailyRow({databasePath:this.plugin.settings.databasePath,filePath:file.path,noteDate:this.date,
            sourceText:this.target.text,edit:{section:this.section,row:this.row,line}});
          this.close();
          announceStagingFeedback(stagedDraftMessage(this.section, file.name, line === null));
          await this.plugin.refreshDraftViews({date:this.date,sourcePath:file.path,section:this.section,commitmentId:this.options.commitmentId});
        }
        await this.options.onSaved?.();
      }catch(e){error.setText(String(e));save.disabled=false;}
    };
    save.addEventListener('click',()=>{try{void run(rawToggle.checked?rawInput.value:serializeFields());}catch(e){error.setText(String(e));}});
    if(this.row)actions.createEl('button',{text:'Delete entry',cls:'mod-warning'}).addEventListener('click',()=>{void run(null);});
    actions.createEl('button',{text:'Cancel'}).addEventListener('click',()=>this.close());
  }
}
const METRIC_LABELS: Record<DailyMetricKey, { label: string; type: 'number' | 'text'; step?: string; placeholder?: string }> = {
  mood: { label: 'Mood', type: 'number', step: 'any', placeholder: 'e.g. 7' },
  energy: { label: 'Energy', type: 'number', step: 'any', placeholder: 'e.g. 7' },
  stress: { label: 'Stress', type: 'number', step: 'any', placeholder: 'e.g. 3' },
  weight_kg: { label: 'Weight (kg)', type: 'number', step: 'any', placeholder: 'e.g. 72.5' },
  notes: { label: 'Daily notes', type: 'text', placeholder: 'Optional one-line note' },
};

class DailyMetricsModal extends Modal {
  constructor(app: App, private plugin: ManualServices, private date: string, private target: Target, private options: EditorOptions) { super(app); }
  onOpen(): void {
    this.contentEl.createEl('h2', { text: `Daily Metrics · ${this.date}` });
    const current = this.target.direct?.metrics ?? readStagedDailyMetrics(this.target.text, this.date);
    const box = this.contentEl.createDiv({ cls: 'eh-entry-fields' });
    const inputs = {} as Record<DailyMetricKey, HTMLInputElement>;
    for (const key of DAILY_METRIC_KEYS) {
      const meta = METRIC_LABELS[key];
      const field = box.createDiv({ cls: 'eh-entry-field' });
      field.createEl('label', { text: meta.label });
      const attr: Record<string, string> = { 'aria-label': meta.label };
      if (meta.step) attr.step = meta.step;
      if (key === 'weight_kg') attr.min = '0';
      inputs[key] = field.createEl('input', {
        type: meta.type,
        value: current[key],
        placeholder: meta.placeholder ?? '',
        attr,
      });
    }
    const error = this.contentEl.createDiv({ cls: 'eh-inline-status' });
    const actions = this.contentEl.createDiv({ cls: 'modal-button-container' });
    const save = actions.createEl('button', { text: this.target.direct?'Save':'Stage', cls: 'mod-cta', attr: { type: 'button' } });
    save.addEventListener('click', () => {
      const values = {} as DailyMetricValues;
      for (const key of DAILY_METRIC_KEYS) values[key] = inputs[key].value;
      const {file,direct}=this.target;
      if(direct){
        save.disabled=true;
        void Promise.resolve().then(()=>this.plugin.logger.saveDailyMetrics(reviewedDraftPath(this.plugin,direct),
          direct.checksum,this.date,moment().format('YYYY-MM-DD'),values,this.plugin.settings.valuationReferenceUnit))
          .then(async result=>{this.close();await this.plugin.refreshDraftViews({date:this.date,section:'Daily Metrics',databaseChecksum:result?.databaseChecksum});await this.options.onSaved?.();})
          .catch((caught:unknown)=>{error.setText(String(caught));save.disabled=false;});
        return;
      }
      try {
        applyDailyMetricsEdit(this.target.text, this.date, values);
      } catch (caught) {
        error.setText(caught instanceof Error ? caught.message : String(caught));
        return;
      }
      save.disabled = true;
      void this.plugin.logger.stageDailyMetrics({
        databasePath: this.plugin.settings.databasePath,
        filePath: file.path,
        noteDate: this.date,
        sourceText: this.target.text,
        values,
      }).then(async () => {
        this.close();
        announceStagingFeedback(stagedDraftMessage('Daily Metrics', file.name));
        await this.plugin.refreshDraftViews({ date: this.date, sourcePath: file.path, section: 'Daily Metrics' });
        await this.options.onSaved?.();
      }).catch((caught) => {
        error.setText(caught instanceof Error ? caught.message : String(caught));
        save.disabled = false;
      });
    });
    actions.createEl('button', { text: 'Cancel', attr: { type: 'button' } }).addEventListener('click', () => this.close());
  }
}

export async function openDailyMetricsEditor(plugin: EntryServices, date: string, options: EditorOptions = {}): Promise<void> {
  try {
    const target = await editorTarget(plugin, date, options.preferredPath);
    if (options.expectedSource !== undefined && target.text !== options.expectedSource) {
      throw new Error('The source changed since this report was displayed. Refresh before editing.');
    }
    new DailyMetricsModal(plugin.app, plugin, date, target, options).open();
  } catch (error) {
    new Notice(String(error), 8000);
  }
}

export async function openDailyEntryEditor(plugin:ManualServices,date:string,section:DailyEditSection,options:EditorOptions={}):Promise<void>{
  try{
    const run=async()=>{
      const target=await editorTarget(plugin,date,options.preferredPath);
      if(options.expectedSource!==undefined&&target.text!==options.expectedSource)throw new Error('The source changed since this report was displayed. Refresh before editing.');
      const needsFoods=section==='Breakfast'||section==='Lunch'||section==='Dinner'||section==='Snacks';
      const [catalog,foods]=await Promise.all([
        plugin.database.commandCatalog(plugin.settings.databasePath),
        needsFoods?plugin.database.foodLibrary(plugin.settings.databasePath):Promise.resolve([]),
      ]);
      return {target,catalog,foods};
    };
    type EditorPayload = Awaited<ReturnType<typeof run>>;
    const withSnapshot=(plugin.database as Partial<{withReadSnapshot:(path:string,work:()=>Promise<EditorPayload>)=>Promise<EditorPayload>}>).withReadSnapshot;
    const {target,catalog,foods}=await (typeof withSnapshot==='function'?withSnapshot.call(plugin.database,plugin.settings.databasePath,run):run());
    const fields=optionsFor(catalog,foods,section);
    const rows=editorRows(target,date,section);
    let row=options.rowKey!==undefined?rows.find(r=>r.key===options.rowKey):options.recordId!==undefined?rows.find(r=>r.key===String(options.recordId)):options.ordinal!==undefined?rows.find(r=>r.ordinal===options.ordinal):undefined;
    let chooseRows:EditorRow[]|undefined=options.choose&&!row?rows:undefined;
    if(options.name!==undefined){
      const matches=rows.filter(r=>{
        const values=rawValues(section,r.text);
        if(!values)return false;
        const index=section==='Medication'||section==='Symptoms'?1:0;
        const name=values[index]?.toLowerCase();
        const field=fields[index];
        const known=field?.choices?.find(c=>c.name.toLowerCase()===options.name?.toLowerCase());
        return [options.name?.toLowerCase(),...(known?.aliases??[]).map(a=>a.toLowerCase())].includes(name)&&
          (options.amount===undefined||Number(values[1]?.replace(/g$/i,''))===options.amount);
      });
      if(matches.length===1)row=matches[0];else chooseRows=matches.length?matches:rows;
    }
    if((options.rowKey!==undefined||options.recordId!==undefined||options.ordinal!==undefined)&&!row)throw new Error('The selected entry is unavailable. Refresh and retry.');
    if(chooseRows&&!chooseRows.length)throw new Error('No entries in this section.');
    new DailyRowModal(plugin.app,plugin,date,target,section,fields,options,row,chooseRows).open();
  }catch(error){new Notice(String(error),8000);}
}
export function makeDailyEntryActions(plugin:EntryServices,date:string,preferredPath?:string,onSaved?:()=>Promise<void>|void,expectedSource?:string,onManualSaved=onSaved){
  return {
    open:(section:DailyEditSection,options:EditorOptions={})=>{void openDailyEntryEditor(plugin,date,section,{...options,preferredPath,onSaved,expectedSource});},
    openMetrics:()=>{void openDailyMetricsEditor(plugin,date,{preferredPath,onSaved,expectedSource});},
    create:()=>{void createDailyForm(plugin,date).catch(e=>new Notice(String(e),8000));},
    manual:(id:number,name:string,condition?:Condition)=>recordManualConfirmation(plugin,date,id,name,preferredPath,onManualSaved,condition),
  };
}
export type DailyEntryActions=ReturnType<typeof makeDailyEntryActions>;
const manualActions=new WeakMap<object,Promise<void>>();
export async function recordManualConfirmation(plugin:ManualServices|DashboardNavigationServices,date:string,id:number,name:string,preferredPath?:string,onSaved?:()=>Promise<void>|void,condition?:Condition):Promise<void>{
  const prior=manualActions.get(plugin)??Promise.resolve();
  const next=prior.then(()=>performManualConfirmation(plugin,date,id,name,preferredPath,onSaved,condition));
  manualActions.set(plugin,next);
  try{await next;}finally{if(manualActions.get(plugin)===next)manualActions.delete(plugin);}
}
async function performManualConfirmation(plugin:ManualServices|DashboardNavigationServices,date:string,id:number,name:string,preferredPath?:string,onSaved?:()=>Promise<void>|void,condition?:Condition):Promise<void>{
  try{
    const target=await editorTarget(plugin,date,preferredPath);
    const rows=editorRows(target,date,'Commitments');
    const matching=rows.filter(row=>matchingConfirmationRows([row],id,name).length>0);
    const today=moment().format('YYYY-MM-DD'),time=moment().format('HH:mm');
    if(target.direct&&date===today&&(matching.length===1||matching.length===0&&(!condition||manualTimeAllowed(condition,time)))){
      const result=await plugin.logger.saveDailyEntry(reviewedDraftPath(plugin,target.direct),target.direct.checksum,{date,today,section:'Commitments',key:matching[0]?.key,line:matching.length?null:'#'+id+' | '+time,thresholds:dailyNutritionThresholds(plugin.settings)},plugin.settings.valuationReferenceUnit);
      await plugin.refreshDraftViews({date,section:'Commitments',commitmentId:id,databaseChecksum:result?.databaseChecksum});await onSaved?.();return;
    }
    if(target.file&&date===today&&matching.length===1){
      await plugin.logger.stageDailyRow({databasePath:plugin.settings.databasePath,filePath:target.file.path,noteDate:date,sourceText:target.text,
        edit:{section:'Commitments',row:matching[0],line:null}});
      announceStagingFeedback(stagedCommitmentMessage(name, target.file.name, true));
      await plugin.refreshDraftViews({date,sourcePath:target.file.path,commitmentId:id});await onSaved?.();return;
    }
    if(date!==today||matching.length>1||condition&&!manualTimeAllowed(condition,time)){
      const fields:Field[]=[{label:'Commitment',value:'#'+id},{label:'Confirmation time (HH:mm)',value:''}];
      if(date===today&&!matching.length)new Notice('Enter the actual confirmation time. The rule will determine whether it passes.');
      new DailyRowModal(plugin.app,plugin,date,target,'Commitments',fields,{onSaved,commitmentId:id},matching.length===1?matching[0]:undefined,matching.length>1?matching:undefined).open();return;
    }
    if(!target.file)return;
    await plugin.logger.stageDailyRow({databasePath:plugin.settings.databasePath,filePath:target.file.path,noteDate:date,sourceText:target.text,
      edit:{section:'Commitments',line:'#'+id+' | '+time}});
    announceStagingFeedback(stagedCommitmentMessage(name, target.file.name, false));
    await plugin.refreshDraftViews({date,sourcePath:target.file.path,commitmentId:id});
    await onSaved?.();
  }catch(e){new Notice(String(e),8000);}
}
export { DAILY_EDIT_SECTIONS };
