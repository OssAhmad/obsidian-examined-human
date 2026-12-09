import type { Condition, Window } from './conditions.ts';
import { inputTimeMinutes } from '../domain/time.ts';
import { decodeSelector, splitQuotedFields } from '../forms/command-fields.ts';

export function manualWindows(condition:Condition):Array<Window|undefined>{
  if('left' in condition)return [...manualWindows(condition.left),...manualWindows(condition.right)];
  return condition.kind==='manual'?[condition.window]:[];
}
export function manualTimeAllowed(condition:Condition,time:string):boolean{
  const minute=inputTimeMinutes(time);
  return minute!=null&&manualWindows(condition).some(window=>!window||minute>=window.start&&minute<window.end);
}
export function matchingConfirmationRows<T extends {text:string}>(rows:readonly T[],id:number,name:string):T[]{
  return rows.filter(row=>{
    try{
      const parts=splitQuotedFields(row.text,'|');
      if(parts.length!==2)return false;
      const selector=decodeSelector(parts[0]);
      return selector==='#'+id||selector.toLowerCase()===name.toLowerCase();
    }catch{return false;}
  });
}
