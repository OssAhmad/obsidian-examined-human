import { parseSessionRowFields } from '../forms/session-row.ts';
import { splitQuotedFields } from '../forms/command-fields.ts';
import { exerciseRowEditorValues, parseExerciseSets, serializeExerciseNotes } from '../logger/daily/parse.ts';
import type { DailyEditSection } from '../logger/daily-row-edit.ts';
import { appendElement } from '../ui/portable-dom.ts';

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
export function exerciseSetField(host:HTMLElement,initial:string,initialNotes:string):{read:()=>{sets:string;setNotes:(string|null)[]};valid:boolean}{
  const wrap=appendElement(host,'div',{cls:'eh-entry-field eh-entry-set-field'});
  appendElement(wrap,'label',{text:'Recorded sets'});
  appendElement(wrap,'div',{cls:'eh-commitment-muted',text:'Resistance: enter reps, with optional weight and duration. Endurance: enter duration, distance, or both.'});
  const list=appendElement(wrap,'div',{cls:'eh-entry-set-list'});
  let valid=true;
  const rows:Array<{node:HTMLElement;fields:{input:HTMLInputElement;field:HTMLElement}[];note:HTMLTextAreaElement;mode:HTMLSelectElement}>=[];
  const add=(values:string[]=[],initialNote:string|null=null,initialMode='resistance')=>{
    const node=appendElement(list,'div',{cls:'eh-entry-set-row'});
    const kind=appendElement(node,'div',{cls:'eh-entry-field'});
    appendElement(kind,'label',{text:'Set type'});
    const mode=appendElement(kind,'select',{attr:{'aria-label':'Set type'}});
    appendElement(mode,'option',{value:'resistance',text:'Resistance'});
    appendElement(mode,'option',{value:'endurance',text:'Endurance'});
    mode.value=initialMode;
    const fields=['Weight','Reps','Duration (min)','Distance (km)'].map((label,i)=>{
      const field=appendElement(node,'div',{cls:'eh-entry-field'});
      appendElement(field,'label',{text:label});
      return {field,input:appendElement(field,'input',{type:'number',value:values[i]??'',attr:{min:'0',step:i===1?'1':'any','aria-label':label}})};
    });
    const showFields=()=>{
      fields[0].field.hidden=fields[1].field.hidden=mode.value==='endurance';
      fields[3].field.hidden=mode.value==='resistance';
    };
    mode.addEventListener('change',showFields);
    showFields();
    const noteField=appendElement(node,'div',{cls:'eh-entry-field eh-entry-set-note'});
    appendElement(noteField,'label',{text:'Set note'});
    const note=appendElement(noteField,'textarea',{value:initialNote??'',attr:{placeholder:'Optional','aria-label':'Set note',rows:'2'}});
    const row={node,fields,note,mode};rows.push(row);
    appendElement(node,'button',{text:'Remove',attr:{'aria-label':'Remove recorded set'}}).addEventListener('click',()=>{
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
  appendElement(wrap,'button',{text:'＋ Set'}).addEventListener('click',()=>add([],null,rows.at(-1)?.mode.value));
  const read=()=>{
    const active=rows.map(({fields,note,mode})=>({values:fields.map(({input,field})=>field.hidden?'':input.value),note:note.value.trim()||null,mode:mode.value}))
      .filter(row=>row.note!==null||row.values.some(value=>value.trim()));
    if(active.some(row=>!row.values.some(value=>value.trim())))throw new Error('Enter measurements for the set that has a note.');
    if(active.some(row=>row.mode==='resistance'&&!row.values[1].trim()))throw new Error('Enter repetitions for a resistance set, or select Endurance for duration and distance only.');
    return {sets:encodeExerciseSets(active.map(row=>row.values)),setNotes:active.map(row=>row.note)};
  };
  return {read,valid};
}
export function rawValues(section:DailyEditSection,text:string):string[]|null{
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
export function serialize(section:DailyEditSection,values:string[],setNotes:readonly (string|null)[]=[],draft=false):string{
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
