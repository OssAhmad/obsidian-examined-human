import type { Database } from 'sql.js';
import { queryRows, hasTableColumns } from './sql.ts';
import { engagementScopeIds } from '../domain/engagement-hierarchy.ts';
import { parseDatabaseTime } from '../events.ts';
import { heatmapGrid, type HeatmapRange } from '../heatmap/calendar.ts';
import { addIsoDays } from '../domain/date.ts';
import { calendarPeriod, closingPeriod } from '../commitments/schedule.ts';
import type { CommitmentDefinition } from '../commitments/definitions.ts';

export type HeatmapState='passed'|'failed'|'open'|'empty';
export interface HeatmapValue { minutes?:number; observed?:boolean; state?:HeatmapState; description?:string; deadline?:boolean }
export interface HeatmapData { years:number[]; values:HeatmapValue[] }
export function importedHeatmapYears(db:Database):number[]{
  if(!hasTableColumns(db,'imported_notes',['note_date']))return [];
  return queryRows(db,'SELECT DISTINCT substr(note_date,1,4) AS year FROM imported_notes ORDER BY year')
    .map(r=>Number(r.year)).filter(y=>Number.isInteger(y)&&y>=1&&y<=9999);
}
export function queryEngagementHeatmap(db:Database,id:number,recursive:boolean,range:HeatmapRange,firstDay:number):HeatmapData{
  const grid=heatmapGrid(range,firstDay);
  const ids=engagementScopeIds(db,[{id,recursive}]);
  const byDate=new Map<string,{minutes:number;right:number;observed:boolean}>();
  if(ids.length){
    const placeholders=ids.map(()=>'?').join(',');
    for(const row of queryRows(db,`SELECT date,start_time,end_time,duration_minutes FROM sessions
      WHERE engagement_id IN (${placeholders}) AND date BETWEEN ? AND ? ORDER BY date,start_time,id`,[...ids,range.from,range.through])){
      const date=String(row.date),total=byDate.get(date)??{minutes:0,right:0,observed:true};
      if(recursive){
        const start=parseDatabaseTime(String(row.start_time??'')),end=parseDatabaseTime(String(row.end_time??''));
        if(start!=null&&end!=null&&end>start){total.minutes+=Math.max(0,end-Math.max(start,total.right));total.right=Math.max(total.right,end);}
      }else total.minutes+=Math.max(0,Number(row.duration_minutes??0));
      byDate.set(date,total);
    }
  }
  return {years:importedHeatmapYears(db),values:grid.cells.map(cell=>{
    let minutes=0,observed=false;
    for(let date=cell.start;date<=cell.end;date=addIsoDays(date,1)){
      const value=byDate.get(date);if(value){minutes+=value.minutes;observed=true;}
    }
    return {minutes,observed};
  })};
}
/** This status map reads finalized outcomes only. Missing elapsed closing dates
 * fail; active/future occurrences are neutral, and dates outside the lifetime
 * are not scheduled. Never evaluate underlying facts from this read model. */
export function queryCommitmentHeatmap(db:Database,def:CommitmentDefinition,range:HeatmapRange,firstDay:number,today:string):HeatmapData{
  const grid=heatmapGrid(range,firstDay);
  const stored=new Map(queryRows(db,'SELECT period_start,period_end,passed FROM commitment_results WHERE commitment_id=? AND period_start<=? AND period_end>=?',
    [def.id,range.through,range.from]).map(row=>[String(row.period_start)+':'+String(row.period_end),Number(row.passed)===1]));
  const states=new Map<string,{state:HeatmapState;missing:boolean}>();
  function occurrence(date:string):{state:HeatmapState;missing:boolean}|null{
    if(date<def.start||(def.end&&date>def.end)||(def.discontinued&&date>=def.discontinued))return null;
    const period=calendarPeriod(def.schedule,date,def.weekStart,def);
    if(!period||!closingPeriod(def.schedule,period.end,def.weekStart,def.start,def.end,def.discontinued))return null;
    const key=period.start+':'+period.end;
    const known=states.get(key);if(known)return known;
    const persisted=stored.get(key);
    const value:{state:HeatmapState;missing:boolean}=persisted!==undefined?{state:persisted?'passed':'failed',missing:false}:
      period.end<today?{state:'failed',missing:true}:{state:'open',missing:false};
    states.set(key,value);return value;
  }
  return {years:importedHeatmapYears(db),values:grid.cells.map(cell=>{
    let passed=0,failed=0,open=0,missing=0,deadline=false;
    for(let date=cell.start;date<=cell.end;date=addIsoDays(date,1)){
      const inLifetime=date>=def.start&&(!def.end||date<=def.end)&&(!def.discontinued||date<def.discontinued);
      if(inLifetime&&(def.schedule.kind==='anniversary'?date.slice(5)===def.schedule.monthDay:
        def.schedule.kind==='once'?date<=(def.end??def.start):def.end!==null))deadline=true;
      const value=occurrence(date);if(!value)continue;
      if(value.state==='passed')passed++;else if(value.state==='failed'){failed++;if(value.missing)missing++;}else open++;
    }
    const state:HeatmapState=failed?'failed':open?'open':passed?'passed':'empty';
    const description=state==='empty'?'No scheduled occurrence':state==='open'?'Incomplete or upcoming':state==='passed'?'Passed':
      missing?'Failed · closing date not imported':'Failed';
    return {state,description:description+(deadline?' · Scheduled date or bounded period':''),deadline};
  })};
}
