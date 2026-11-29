import { parse, stringify } from 'yaml';
import { parseAnalysis, resolveDateRange, type AnalysisSpec } from '../analytics/spec.ts';

export const DEFAULT_SIDEBAR_CONFIGURATION = `version: 1
sections:
  - id: today
    title: This day so far
    blocks:
      - type: activity
        range: today
      - type: commitments
        range: today
        cadence: [daily, weekdays, anniversary, once]
        activeOnly: true
  - id: week
    title: This week so far
    blocks:
      - type: activity
        range: this-week
      - type: commitments
        range: this-week
        cadence: [weekly, monthly, seasonal, yearly]
        activeOnly: true
      - type: commitments
        range: next-7-days
        cadence: [once, anniversary]
        upcoming: true
  - id: dashboards
    title: Dashboards
    blocks:
      - type: navigation
  - id: life
    title: Your life so far
    bare: true
    blocks:
      - type: lifetime
`;

export type SidebarBlock =
  | {type:'navigation'} | {type:'lifetime'}
  | {type:'activity';range:string} | {type:'calendar';range:string}
  | {type:'file';path:string;label:string}
  | {type:'commitments';range:string;cadence?:string[];engagement?:string;recursive:boolean;upcoming:boolean;activeOnly:boolean;domains?:string[]}
  | {type:'analysis';spec:AnalysisSpec};
export interface SidebarSection {id:string;title:string;collapsed:boolean;bare:boolean;blocks:SidebarBlock[]}

function object(value:unknown,label:string):Record<string,unknown>{
  if(value==null||typeof value!=='object'||Array.isArray(value))throw new Error(label+' must be a mapping.');
  return value as Record<string,unknown>;
}
function text(value:unknown,label:string):string{
  if(typeof value!=='string'||!value.trim())throw new Error(label+' must be text.');
  return value;
}
function optionalList(value:unknown,label:string):string[]|undefined{
  if(value===undefined)return undefined;
  if(!Array.isArray(value)||!value.every(v=>typeof v==='string'))throw new Error(label+' must be a list of strings.');
  return value;
}
export function parseSidebarConfiguration(source:string,today:string,firstDay:number):SidebarSection[]{
  if(source.length>65536)throw new Error('Sidebar configuration is too large.');
  const raw=object(parse(source.trim()||DEFAULT_SIDEBAR_CONFIGURATION,{maxAliasCount:0}) as unknown,'Configuration');
  if(raw.version!==1||!Array.isArray(raw.sections)||raw.sections.length>24)throw new Error('Use version: 1 and at most 24 sections.');
  const ids=new Set<string>();
  return raw.sections.map((value,index)=>{
    const section=object(value,`Section ${index+1}`),id=text(section.id,'Section id');
    if(!/^[\w-]{1,64}$/.test(id)||ids.has(id))throw new Error('Section IDs must be unique and use letters, numbers, underscores or hyphens.');
    ids.add(id);
    if(!Array.isArray(section.blocks)||section.blocks.length>20)throw new Error('A section must have at most 20 blocks.');
    const blocks:SidebarBlock[]=section.blocks.map((value:unknown):SidebarBlock=>{
      const block=object(value,'Block');
      const type=text(block.type,'Block type');
      if(type==='navigation')return {type};
      if(type==='lifetime')return {type};
      if(type==='analysis'){
        const {type:_,sql,...options}=block;
        void _;
        return {type,spec:parseAnalysis((Object.keys(options).length?stringify(options)+'---\n':'')+text(sql,'Analysis SQL'),today,firstDay)};
      }
      if(type==='file')return {type,path:text(block.path,'Note path'),label:typeof block.label==='string'?block.label:text(block.path,'Note path')};
      const range=typeof block.range==='string'?block.range:'today';
      const resolved=resolveDateRange(range,today,firstDay);
      if(!resolved)throw new Error('Native sidebar blocks need a bounded range.');
      if(type==='activity')return {type,range};
      if(type==='calendar')return {type,range};
      if(type==='commitments')return {type,range,cadence:optionalList(block.cadence,'Cadence'),domains:optionalList(block.domains,'Domains'),
        engagement:typeof block.engagement==='string'?block.engagement:undefined,recursive:block.recursive!==false,upcoming:block.upcoming===true,activeOnly:block.activeOnly===true};
      throw new Error('Unknown sidebar block: '+type);
    });
    return {id,title:text(section.title,'Section title'),collapsed:section.collapsed!==false,bare:section.bare===true,blocks};
  });
}
