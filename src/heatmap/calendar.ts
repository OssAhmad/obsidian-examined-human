import { addIsoDays, isIsoDate, requireIsoDate } from '../domain/date.ts';
import { startOfWeek, weekday } from '../commitments/schedule.ts';

export type HeatmapMode = 'day' | 'week';
export interface HeatmapRange { from: string; through: string; mode: HeatmapMode }
export interface HeatmapCell { start: string; end: string; row: number; column: number }
export interface HeatmapGrid { range: HeatmapRange; rows: number; columns: number; cells: HeatmapCell[] }
export const LIFE_WEEKS = 52 * 100;
const DAY_MS = 86400000;
export function yearRange(year: number): HeatmapRange {
  const value=String(year).padStart(4,'0');
  const from=value+'-01-01', through=value+'-12-31';
  requireIsoDate(from,'Year');
  return {from,through,mode:'day'};
}
export function lifeRange(anchor: string, firstDay: number, birthday?: string): HeatmapRange {
  const week=startOfWeek(anchor,firstDay);
  let from=addIsoDays(week,-7*(LIFE_WEEKS-1));
  if(birthday&&isIsoDate(birthday)){
    const origin=startOfWeek(birthday,firstDay);
    const offset=Math.floor((Date.parse(week)-Date.parse(origin))/DAY_MS/7/LIFE_WEEKS);
    from=addIsoDays(origin,offset*LIFE_WEEKS*7);
  }
  return {from,through:addIsoDays(from,LIFE_WEEKS*7-1),mode:'week'};
}
export function initialHeatmapYear(today:string, selectedEnd:string):number {
  return Number(selectedEnd.slice(0,4)) || Number(today.slice(0,4));
}
export function heatmapGrid(range:HeatmapRange,firstDay:number):HeatmapGrid {
  const count=Math.round((Date.parse(range.through)-Date.parse(range.from))/DAY_MS)+1;
  if(count<1||count>LIFE_WEEKS*7)throw new Error('Heatmap range is outside the supported bounds.');
  const padding=range.mode==='day'?(weekday(range.from)-firstDay+7)%7:0;
  const step=range.mode==='day'?1:7;
  const cells:HeatmapCell[]=[];
  for(let offset=0;offset<count;offset+=step){
    const n=offset/step+padding;
    cells.push({start:addIsoDays(range.from,offset),end:addIsoDays(range.from,Math.min(count-1,offset+step-1)),
      row:range.mode==='day'?n%7:Math.floor(n/52),column:range.mode==='day'?Math.floor(n/7):n%52});
  }
  return {range,rows:range.mode==='day'?7:Math.ceil(cells.length/52),
    columns:range.mode==='day'?Math.ceil((count+padding)/7):52,cells};
}
export function intersectsRange(cell:{start:string;end:string},from:string|null,through:string):boolean{
  return (!from||cell.end>=from)&&cell.start<=through;
}
export function containsDate(cell:{start:string;end:string},date:string|null|undefined):boolean{
  return !!date&&cell.start<=date&&cell.end>=date;
}
