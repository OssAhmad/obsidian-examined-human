import { formatExerciseNumber, type ExerciseSetDetails } from '../events.ts';

function formatSetDuration(minutes: number|null):string{
  if(minutes==null)return '-';
  const unit=minutes>0&&minutes<1?'sec':'min';
  const value=unit==='sec'?minutes*60:minutes;
  return new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(value)+' '+unit;
}

/** Separate contiguous runs by measurement type without reordering mixed sets. */
export function renderExerciseSetTables(host:HTMLElement,sets:readonly ExerciseSetDetails[]):void{
  const groups:Array<{resistance:boolean;rows:Array<{set:ExerciseSetDetails;number:number}>}>=[];
  sets.forEach((set,index)=>{
    const resistance=set.reps!=null||set.weight!=null;
    let group=groups.at(-1);
    if(!group||group.resistance!==resistance){group={resistance,rows:[]};groups.push(group);}
    group.rows.push({set,number:set.setNumber??index+1});
  });
  const numeric=(value:number|null)=>value==null?'-':formatExerciseNumber(value);
  for(const {resistance,rows} of groups){
    const wrapper=host.createDiv({cls:'examined-human-exercise-table-wrap'});
    const table=wrapper.createEl('table',{cls:'examined-human-exercise-table',
      attr:{'aria-label':resistance?'Resistance sets':'Endurance sets'}});
    const head=table.createEl('thead').createEl('tr');
    const showNotes=rows.some(({set})=>set.notes);
    const labels=['Set',...(resistance?['Weight','Reps']:['Distance']),'Duration',...(showNotes?['Notes']:[])];
    for(const text of labels)head.createEl('th',{text,attr:{scope:'col'}});
    const body=table.createEl('tbody');
    for(const {set,number} of rows){
      const row=body.createEl('tr');
      const values=[String(number),...(resistance?[numeric(set.weight),numeric(set.reps)]:[numeric(set.distance)]),
        formatSetDuration(set.durationMinutes),...(showNotes?[set.notes??'-']:[])];
      for(const text of values)row.createEl('td',{text});
    }
  }
}
