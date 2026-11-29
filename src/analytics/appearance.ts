import type { AnalysisResult, AnalysisValue } from './types.ts';
import { requireHexColor, type AnalysisSpec } from './spec.ts';
import { columnIndex } from './data-model.ts';

export function mappedColor(spec:AnalysisSpec,keys:readonly (string|null|undefined)[]):string|undefined{
  if(spec.colors){
    for(const key of keys){
      if(key==null)continue;
      if(Object.prototype.hasOwnProperty.call(spec.colors,key))return spec.colors[key];
      const matched=Object.keys(spec.colors).find(name=>name.toLowerCase()===key.toLowerCase());
      if(matched!==undefined)return spec.colors[matched];
    }
  }
  return undefined;
}
export function rowColorResolver(result:AnalysisResult,spec:AnalysisSpec){
  const index=spec.color_column?columnIndex(result,spec.color_column,0,'color'):null;
  if(index!==null)for(const row of result.rows)if(row[index]!=null)requireHexColor(row[index],spec.color_column??'color column');
  return (row:readonly AnalysisValue[]|undefined,keys:readonly (string|null|undefined)[]):string|undefined=>{
    const explicit=index===null?undefined:row?.[index];
    return explicit!=null?requireHexColor(explicit,spec.color_column??'color column'):mappedColor(spec,keys)??spec.color;
  };
}
export function colorKeys(row:readonly AnalysisValue[],result:AnalysisResult,spec:AnalysisSpec):string[]{
  const indexes=[spec.status,spec.label].flatMap(name=>name===undefined?[]:[result.columns.indexOf(name)]).filter(index=>index>=0);
  indexes.push(0);
  return [...new Set(indexes)].flatMap(index=>row[index]==null?[]:[String(row[index])]);
}
export function hexAlpha(color:string,alpha:number):string{
  const value=requireHexColor(color,'chart color').slice(1);
  const r=parseInt(value.slice(0,2),16),g=parseInt(value.slice(2,4),16),b=parseInt(value.slice(4,6),16);
  return `rgba(${r},${g},${b},${Math.max(0,Math.min(1,alpha))})`;
}
