import { moment, Modal, Notice, TFile, TFolder, normalizePath, type App } from 'obsidian';
import type { FormWorkflowServices, DashboardNavigationServices } from '../plugin-services.ts';
import { DAILY_EDIT_SECTIONS, minimalDailyForm, stagedDailyRows, type DailyEditSection, type StagedDailyRow } from '../logger/daily-row-edit.ts';
import { formatMinutesAsClock, SESSION_TYPES } from '../events.ts';
import { parseSessionRowFields } from '../forms/session-row.ts';
import type { CommandCatalog } from '../read-models/command-catalog.ts';
import { splitQuotedFields } from '../forms/command-fields.ts';
import { parseExerciseSets } from '../logger/daily-note.ts';
import type { Condition } from '../commitments/conditions.ts';
import { manualTimeAllowed, matchingConfirmationRows } from '../commitments/manual-interaction.ts';

type EntryServices=Pick<FormWorkflowServices,'app'|'logger'|'database'|'settings'|'knownForms'|'refreshViews'|'refreshDraftViews'|'discoverFormsWithNotice'>;
type ManualServices=Pick<EntryServices,'app'|'logger'|'database'|'settings'|'knownForms'|'refreshViews'|'refreshDraftViews'>;
type Choice={name:string;aliases?:string[];unit?:string|null};
interface Field {label:string;choices?:Choice[];placeholder?:string;value?:string}
interface EditorOptions {ordinal?:number;start?:number;end?:number;preferredPath?:string;name?:string;amount?:number;choose?:boolean;expectedSource?:string;onSaved?:()=>Promise<void>|void;commitmentId?:number}
interface Target{file:TFile;text:string}
const clock=(n:number)=>formatMinutesAsClock(Math.min(1439,Math.max(0,Math.round(n))));
async function targetFor(plugin:Pick<ManualServices,'app'|'knownForms'>,date:string,preferredPath?:string):Promise<Target>{
  const candidates=plugin.knownForms().filter(form=>form.kind==='daily'&&form.date===date);
  const paths=new Set(candidates.map(c=>c.filePath));if(preferredPath)paths.add(preferredPath);
  if(paths.size!==1)throw new Error(paths.size?'Multiple Daily Forms declare this date. Resolve the duplicates first.':'Create a Daily Form for this date first.');
  const file=plugin.app.vault.getAbstractFileByPath([...paths][0]);
  if(!(file instanceof TFile))throw new Error('Daily Form file not found.');
  return {file,text:await plugin.app.vault.read(file)};
}
export async function createDailyForm(plugin:EntryServices,date:string):Promise<void>{
  const index=await plugin.database.dailyNoteIndex(plugin.settings.databasePath);
  if(index.importedNotes.some(n=>n.date===date))throw new Error('An imported date cannot receive a new partial Daily Form.');
  if(plugin.knownForms().some(f=>f.kind==='daily'&&f.date===date))throw new Error('A Daily Form already exists for this date.');
  const folder=plugin.settings.journalFolder.trim();
  if(folder&&!(plugin.app.vault.getAbstractFileByPath(folder) instanceof TFolder))throw new Error('The configured Journal folder does not exist. Create it or select a different folder in EH Settings.');
  const path=normalizePath((folder?folder+'/':'')+date+'.md');
  if(plugin.app.vault.getAbstractFileByPath(path))throw new Error('A note already exists at '+path+'. Add the EH Daily Form there using your template; it will not be overwritten.');
  await plugin.app.vault.create(path,minimalDailyForm(date));
  await plugin.discoverFormsWithNotice();
  await plugin.refreshViews();
  new Notice('Created '+path);
}
function optionsFor(catalog:CommandCatalog,foods:Choice[],section:DailyEditSection):Field[]{
  const sessionTypes:readonly string[]=catalog.sessionTypes??SESSION_TYPES;
  switch(section){
    case 'Sessions':return [{label:'Start (HH:mm)'},{label:'End (HH:mm)'},{label:'Session type (optional)',choices:sessionTypes.map(name=>({name}))},{label:'Engagement',choices:catalog.engagements},{label:'Notes'}];
    case 'Transactions':return [{label:'Signed amount'},{label:'Account',choices:catalog.accounts},{label:'Engagement',choices:catalog.engagements},{label:'Description'}];
    case 'Breakfast':case 'Lunch':case 'Dinner':case 'Snacks':return [{label:'Food',choices:foods},{label:'Amount (g)'}];
    case 'Exercise Details':return [{label:'Exercise',choices:catalog.exercises},{label:'Sets'},{label:'Notes'}];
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
      if(!reps||!Number.isInteger(Number(reps))||minutes||distance)throw new Error('Enter whole repetitions, with optional weight, or an endurance set — not both.');
      parts.push((weight||'BW')+'x'+reps);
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
function exerciseSetField(host:HTMLElement,initial:string):{read:()=>string;valid:boolean}{
  const wrap=host.createDiv({cls:'eh-entry-field eh-entry-set-field'});
  wrap.createEl('label',{text:'Recorded sets'});
  wrap.createDiv({cls:'eh-commitment-muted',text:'Enter weight and repetitions, just repetitions for bodyweight, or duration and distance. Leave unused values blank.'});
  const list=wrap.createDiv({cls:'eh-entry-set-list'});
  let valid=true;
  const rows:Array<{node:HTMLElement;inputs:HTMLInputElement[]}>=[];
  const add=(values:string[]=[])=>{
    const node=list.createDiv({cls:'eh-entry-set-row'});
    const inputs=['Weight','Reps','Minutes','Distance (km)'].map((label,i)=>{
      const field=node.createDiv({cls:'eh-entry-field'});
      field.createEl('label',{text:label});
      return field.createEl('input',{type:'number',value:values[i]??'',attr:{min:'0',step:i===1?'1':'any','aria-label':label}});
    });
    const row={node,inputs};rows.push(row);
    node.createEl('button',{text:'Remove',attr:{'aria-label':'Remove recorded set'}}).addEventListener('click',()=>{
      rows.splice(rows.indexOf(row),1);node.remove();
    });
  };
  try{
    for(const set of parseExerciseSets(initial))add([set.weight,set.reps,set.duration_minutes,set.distance].map(value=>value==null?'':String(value)));
  }catch{valid=false;}
  if(!rows.length)add();
  wrap.createEl('button',{text:'＋ Set'}).addEventListener('click',()=>add());
  const read=()=>encodeExerciseSets(rows.map(({inputs})=>inputs.map(input=>input.value)));
  return {read,valid};
}
function rawValues(section:DailyEditSection,text:string):string[]|null{
  if(section==='Sessions'){
    const s=parseSessionRowFields(text.trim());
    if(!s)return null;
    const split=s.interval.split('-');return split.length===2?[split[0],split[1],s.type,s.engagement,s.notes]:null;
  }
  if(section==='Commitments')return splitQuotedFields(text.trim(),'|').map(v=>v.trim());
  return text.trim().split('|').map(v=>v.trim());
}
function serialize(section:DailyEditSection,values:string[]):string{
  if(values.some(v=>/[\r\n|]/.test(v)))throw new Error('Use one-line values without pipe delimiters. Use the raw row editor for advanced syntax.');
  if(section==='Sessions'){
    const [start,end,type,engagement,notes]=values;
    if(!start||!end||!engagement)throw new Error('Enter start, end and engagement (unknown catalog names are allowed).');
    return type?[start+'-'+end,type,engagement,notes].join(' | '):[start+'-'+end,engagement,notes].join(' | ');
  }
  return values.join(' | ');
}
function suggestionField(host:HTMLElement,field:Field,initial:string):HTMLInputElement {
  const wrap=host.createDiv({cls:'eh-entry-field'});
  wrap.createEl('label',{text:field.label});
  const input=wrap.createEl('input',{type:'text',value:initial,placeholder:field.placeholder??'',attr:{'aria-label':field.label}});
  if(!field.choices)return input;
  const choices=field.choices;
  const dropdown=wrap.createDiv({cls:'eh-entry-suggestions'});
  const warning=wrap.createDiv({cls:'eh-commitment-muted'});
  let active=-1,buttons:HTMLButtonElement[]=[];
  const selected=(raw:string)=>choices.some(c=>[c.name,...(c.aliases??[])].some(n=>n.toLowerCase()===raw.trim().toLowerCase()));
  const draw=()=>{
    dropdown.empty();buttons=[];active=-1;
    const needle=input.value.toLowerCase().trim();
    warning.setText(needle&&!selected(needle)?'This value is not in the database. You can stage it and resolve it with Command Center or Admin Events.':'');
    if(!needle)return;
    for(const choice of choices.filter(c=>[c.name,...(c.aliases??[])].some(n=>n.toLowerCase().includes(needle))).slice(0,10)){
      const button=dropdown.createEl('button',{text:choice.name+(choice.unit?' · '+choice.unit:'')});
      button.addEventListener('mousedown',event=>event.preventDefault());
      button.addEventListener('click',()=>{input.value=choice.name;dropdown.empty();warning.setText('');input.focus();});
      buttons.push(button);
    }
  };
  input.addEventListener('input',draw);
  input.addEventListener('focus',draw);
  input.addEventListener('blur',()=>window.setTimeout(()=>{if(!wrap.contains(input.ownerDocument.activeElement))dropdown.empty();},150));
  input.addEventListener('keydown',event=>{
    if(event.key==='ArrowDown'&&buttons.length){event.preventDefault();active=(active+1)%buttons.length;buttons.forEach((b,i)=>b.toggleClass('is-selected',i===active));}
    if(event.key==='Enter'&&active>=0){event.preventDefault();buttons[active].click();}
    if(event.key==='Escape')dropdown.empty();
  });
  if(initial&&!selected(initial))warning.setText('This value is not in the database. Resolve through Command Center or Admin Events before import.');
  return input;
}
class DailyRowModal extends Modal {
  constructor(app:App,private plugin:ManualServices,private date:string,private target:Target,private section:DailyEditSection,
    private fields:Field[],private options:EditorOptions,private row?:StagedDailyRow,private chooseRows?:StagedDailyRow[]){super(app);}
  onOpen():void {
    this.contentEl.createEl('h2',{text:(this.row?'Edit ':'Add ')+this.section+' · '+this.date});
    if(this.chooseRows){
      this.contentEl.createEl('p',{text:'Select the exact staged Markdown row to edit or delete.'});
      for(const row of this.chooseRows)this.contentEl.createEl('button',{cls:'eh-entry-row-choice',text:row.text}).addEventListener('click',()=>{
        this.close();new DailyRowModal(this.app,this.plugin,this.date,this.target,this.section,this.fields,this.options,row).open();
      });return;
    }
    const raw=this.row?rawValues(this.section,this.row.text):null;
    const initial=raw?.length===this.fields.length?raw:this.fields.map(f=>f.value??'');
    if(!this.row&&this.section==='Sessions'){initial[0]=this.options.start===undefined?'':clock(this.options.start);initial[1]=this.options.end===undefined?'':clock(this.options.end);}
    const box=this.contentEl.createDiv({cls:'eh-entry-fields'});
    const exercise=this.section==='Exercise Details';
    let sets:ReturnType<typeof exerciseSetField>|undefined;
    const inputs=this.fields.map((field,i)=>{
      if(exercise&&i===1){sets=exerciseSetField(box,initial[i]??'');return undefined;}
      return suggestionField(box,field,initial[i]??'');
    });
    const rawLabel=this.contentEl.createEl('label',{cls:'eh-entry-raw-toggle'});
    const rawToggle=rawLabel.createEl('input',{type:'checkbox'});
    rawLabel.createSpan({text:'Edit raw Markdown row instead'});
    const rawInput=this.contentEl.createEl('textarea',{cls:'eh-entry-raw-editor',value:this.row?.text.trim()??'',attr:{'aria-label':'Raw row'}});
    rawToggle.checked=!!this.row&&(raw?.length!==this.fields.length||sets?.valid===false);
    rawInput.hidden=!rawToggle.checked;box.hidden=rawToggle.checked;
    rawToggle.addEventListener('change',()=>{
      if(rawToggle.checked&&!rawInput.value.trim()){
        try{rawInput.value=serialize(this.section,inputs.map((input,index)=>input?.value.trim()??(index===1?sets?.read()??'':'')));}catch{/* Incomplete draft can be typed in raw mode. */}
      }
      rawInput.hidden=!rawToggle.checked;box.hidden=rawToggle.checked;
    });
    const error=this.contentEl.createDiv({cls:'eh-inline-status'});
    const actions=this.contentEl.createDiv({cls:'modal-button-container'});
    const save=actions.createEl('button',{text:'Stage',cls:'mod-cta'});
    const run=async(line:string|null)=>{
      save.disabled=true;
      try{
        await this.plugin.logger.stageDailyRow({databasePath:this.plugin.settings.databasePath,filePath:this.target.file.path,noteDate:this.date,
          sourceText:this.target.text,edit:{section:this.section,row:this.row,line}});
        this.close();new Notice(line===null?'Staged row removed':'Saved to '+this.target.file.name);
        if(this.section==='Commitments')await this.plugin.refreshDraftViews({date:this.date,sourcePath:this.target.file.path,commitmentId:this.options.commitmentId});
        else await this.plugin.refreshViews();
        await this.options.onSaved?.();
      }catch(e){error.setText(String(e));save.disabled=false;}
    };
    save.addEventListener('click',()=>{try{void run(rawToggle.checked?rawInput.value:serialize(this.section,inputs.map((input,index)=>input?.value.trim()??(index===1?sets?.read()??'':''))));}catch(e){error.setText(String(e));}});
    if(this.row)actions.createEl('button',{text:'Delete row',cls:'mod-warning'}).addEventListener('click',()=>{void run(null);});
    actions.createEl('button',{text:'Cancel'}).addEventListener('click',()=>this.close());
  }
}
export async function openDailyEntryEditor(plugin:EntryServices,date:string,section:DailyEditSection,options:EditorOptions={}):Promise<void>{
  try{
    const target=await targetFor(plugin,date,options.preferredPath);
    if(options.expectedSource!==undefined&&target.text!==options.expectedSource)throw new Error('The source changed since this report was displayed. Refresh before editing.');
    const [catalog,foods]=await Promise.all([plugin.database.commandCatalog(plugin.settings.databasePath),plugin.database.foodLibrary(plugin.settings.databasePath)]);
    const fields=optionsFor(catalog,foods,section);
    const rows=stagedDailyRows(target.text,date,section);
    let row=options.ordinal!==undefined?rows.find(r=>r.ordinal===options.ordinal):undefined;
    let chooseRows:StagedDailyRow[]|undefined=options.choose?rows:undefined;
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
    if(options.ordinal!==undefined&&!row)throw new Error('The selected staged row is unavailable. Refresh and retry.');
    if(chooseRows&&!chooseRows.length)throw new Error('No staged rows in this section.');
    new DailyRowModal(plugin.app,plugin,date,target,section,fields,options,row,chooseRows).open();
  }catch(error){new Notice(String(error),8000);}
}
export function makeDailyEntryActions(plugin:EntryServices,date:string,preferredPath?:string,onSaved?:()=>Promise<void>|void,expectedSource?:string,onManualSaved=onSaved){
  return {
    open:(section:DailyEditSection,options:EditorOptions={})=>{void openDailyEntryEditor(plugin,date,section,{...options,preferredPath,onSaved,expectedSource});},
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
    const target=await targetFor(plugin,date,preferredPath);
    const rows=stagedDailyRows(target.text,date,'Commitments');
    const matching=matchingConfirmationRows(rows,id,name);
    const today=moment().format('YYYY-MM-DD'),time=moment().format('HH:mm');
    if(date===today&&matching.length===1){
      await plugin.logger.stageDailyRow({databasePath:plugin.settings.databasePath,filePath:target.file.path,noteDate:date,sourceText:target.text,
        edit:{section:'Commitments',row:matching[0],line:null}});
      await plugin.refreshDraftViews({date,sourcePath:target.file.path,commitmentId:id});await onSaved?.();return;
    }
    if(date!==today||matching.length>1||condition&&!manualTimeAllowed(condition,time)){
      const fields:Field[]=[{label:'Commitment',value:'#'+id},{label:'Confirmation time (HH:mm)',value:''}];
      if(date===today&&!matching.length)new Notice('Enter the actual confirmation time. The rule will determine whether it passes.');
      new DailyRowModal(plugin.app,plugin,date,target,'Commitments',fields,{onSaved,commitmentId:id},matching.length===1?matching[0]:undefined,matching.length>1?matching:undefined).open();return;
    }
    await plugin.logger.stageDailyRow({databasePath:plugin.settings.databasePath,filePath:target.file.path,noteDate:date,sourceText:target.text,
      edit:{section:'Commitments',line:'#'+id+' | '+time}});
    await plugin.refreshDraftViews({date,sourcePath:target.file.path,commitmentId:id});
    await onSaved?.();
  }catch(e){new Notice(String(e),8000);}
}
export { DAILY_EDIT_SECTIONS };
