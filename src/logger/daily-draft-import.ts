import type { Database } from 'sql.js';
import { normalizeInputTime } from '../domain/time.ts';
import { splitQuotedFields } from '../forms/command-fields.ts';
import { dailyFormSections, findEntriesMarker } from '../forms/form-document.ts';
import { parseSessionRowFields } from '../forms/session-row.ts';
import { resolveCommitment } from '../commitments/definitions.ts';
import { dailyFormBody, parseExerciseRow, parseSessionInterval } from './daily/parse.ts';
import { resolveHealth } from './medical.ts';
import { previewDailyReplacement } from './daily-replacement.ts';
import { resolveEntity, resolveFood } from './database-utils.ts';
import {
  DAILY_EDIT_SECTIONS, DAILY_METRIC_KEYS, readStagedDailyMetrics, remapExerciseOwner, stagedDailyRows,
  type DailyEditSection, type DailyMetricKey,
} from './daily-row-edit.ts';
import {
  exportDirectDaily,
  readDailyEditorState,
  readDirectDaily,
  saveDailyDraft,
  saveDailyDraftRows,
  saveDailyMarkdownDraft,
  saveDailyMetricsDraft,
  type DailyDraftIssue,
  type DirectDailyContext,
  type DirectDailyRow,
} from './daily-direct.ts';
import type { DailyInspection, DailyNoteInput } from './daily-note.ts';
import type { NutritionThresholds } from './meals.ts';
import type { DailyDraftPreviewRequest } from './service.ts';

export interface DraftImportRow {
  id: string;
  section: DailyEditSection;
  line: string;
  unchangedKey?: string;
  candidates: DirectDailyRow[];
}
export interface DraftImportPlan {
  rows: DraftImportRow[];
  metrics: Array<{ field: DailyMetricKey; before: string; after: string }>;
  blockers: string[];
  unchangedOnMerge: string[];
  wholeNewDraft: boolean;
}
export type DraftImportChoices = Record<string, string>;
const ADD='@add';
export const addDraftImportRow=ADD;
const normalize=(value:string)=>value.trim().toLowerCase();
const number=(value:string)=>{
  const raw=value.trim().replace(/\s*g$/i,'');
  return raw&&Number.isFinite(Number(raw))?String(Number(raw)):raw;
};
const signature=(...fields:string[])=>JSON.stringify(fields);
const rowFields=(line:string)=>line.split('|').map(value=>value.trim());
function entity(db:Database,value:string,kind:'engagements'|'accounts'|'exercises'|'medications'|'symptoms'|'food'|'commitment'){
  if(!value)return '';
  try{
    if(kind==='commitment')return '#'+resolveCommitment(db,value);
    const found=kind==='food'?resolveFood(db,value):kind==='medications'||kind==='symptoms'
      ? resolveHealth(db,kind==='medications'?'medication':'symptom',value):resolveEntity(db,value,kind);
    if(found)return '#'+found.id;
  }catch{ /* Unresolved rows may still be stored as drafts. */ }
  return normalize(value);
}
function rowIdentity(db:Database,section:DailyEditSection,line:string,owners:readonly string[]) {
  const clean=line.trim();
  const raw={exact:clean,key:''};
  if(section==='Sessions'){
    const row=parseSessionRowFields(line);
    if(!row)return raw;
    const time=parseSessionInterval(row.interval);
    const engagement=entity(db,row.engagement,'engagements');
    return {exact:signature(time?time.start+'-'+time.end:row.interval,normalize(row.type),engagement,row.notes),
      key:time&&engagement?signature(time.start,engagement):''};
  }
  if(section==='Commitments'){
    let cells:string[];
    try{cells=splitQuotedFields(line,'|');}catch{return raw;}
    if(cells.length!==2)return raw;
    const time=normalizeInputTime(cells[1]);
    return {...raw,exact:signature(entity(db,cells[0],'commitment'),time??cells[1])};
  }
  const fields=rowFields(line);
  const [a='',b='',c='',...rest]=fields;
  if(section==='Transactions'){
    if(fields.length!==4)return raw;
    const account=entity(db,b,'accounts'), engagement=entity(db,c,'engagements'), details=rest[0]??'';
    return {exact:signature(number(a),account,engagement,details),key:account&&engagement&&details?signature(account,engagement,normalize(details)):''};
  }
  if(section==='Medication'||section==='Symptoms'){
    if(fields.length<(section==='Medication'?3:2))return raw;
    const time=normalizeInputTime(a), name=entity(db,b,section==='Medication'?'medications':'symptoms');
    return {exact:signature(time??a,name,section==='Medication'?number(c):c,...rest),key:time&&name?signature(time,name):''};
  }
  if(section==='Exercise Details'){
    if(fields.length<2)return raw;
    try{
      const data=parseExerciseRow(line);
      const exercise=entity(db,data.exercise,'exercises');
      const owner=data.ownerOrdinal==null?undefined:owners[data.ownerOrdinal-1];
      return {exact:signature(exercise,data.setsRaw,data.notes,JSON.stringify(data.setNotes??[]),owner??String(data.ownerOrdinal??'')),
        key:exercise&&owner?signature(exercise,owner):''};
    }catch{return raw;}
  }
  if(fields.length!==2)return raw;
  const food=entity(db,a,'food');
  return {exact:signature(food,number(b)),key:food};
}
function unsupportedSections(source:string,date:string):string[]{
  const sections=dailyFormSections(dailyFormBody(source,date));
  const supported=new Set(['daily metrics','meals','financial','medical',...DAILY_EDIT_SECTIONS.map(normalize)]);
  const blockers:string[]=[];
  for(const [name,section] of sections){
    if(supported.has(name))continue;
    const marker=findEntriesMarker(section.content);
    const text=marker?section.content.slice(marker.end):section.content;
    if(text.split(/\r?\n/).some(line=>line.trim()&&!/^\s*[\w ]+:\s*$/.test(line))) blockers.push(section.name);
  }
  return blockers;
}

/** Pair identical rows one-for-one before proposing edits, so a change cannot
 * claim a row that this same form also explicitly keeps. */
export function planDailyDraftImport(db:Database,source:string,date:string,choices:DraftImportChoices={},bulk=false):DraftImportPlan{
  const ctx=readDirectDaily(db,date);
  const rows:DraftImportRow[]=[];
  const extra=unsupportedSections(source,date);
  const wholeNewDraft=!bulk&&extra.length>0&&!ctx.hasDrafts&&Object.values(previewDailyReplacement(db,date).records).every(count=>count===0);
  const blockers:string[]=[];
  const existingOwners=ctx.sections.Sessions.map(row=>row.key);
  let importedOwners:string[]=[];
  let inferredExerciseOwner:number|undefined;
  for(const section of DAILY_EDIT_SECTIONS){
    const imported=stagedDailyRows(source,date,section).map(row=>section==='Exercise Details'&&inferredExerciseOwner!==undefined&&
      !/\bsession:[ \t]*#/i.test(row.text)?{...row,text:row.text+' | session: #'+inferredExerciseOwner}:row);
    const existing=ctx.sections[section];
    const oldIds=existing.map(row=>rowIdentity(db,section,row.text,existingOwners));
    const newIds=imported.map(row=>rowIdentity(db,section,row.text,importedOwners));
    const reserved=new Set<string>();
    const unchanged=imported.map((_,index)=>{
      const match=existing.find((row,i)=>!reserved.has(row.key)&&oldIds[i].exact===newIds[index].exact);
      if(match)reserved.add(match.key);
      return match?.key;
    });
    const planned=imported.map((row,index)=>{
      const ident=newIds[index].key;
      const candidates=!unchanged[index]&&ident?existing.filter((old,i)=>!reserved.has(old.key)&&oldIds[i].key===ident):[];
      return {id:section+':'+row.ordinal,section,line:row.text,unchangedKey:unchanged[index],candidates};
    });
    if(section==='Sessions'){
      const exerciseRows=imported.filter(row=>normalize(parseSessionRowFields(row.text)?.type??'')==='exercise');
      inferredExerciseOwner=exerciseRows.length===1?exerciseRows[0].ordinal:undefined;
      importedOwners=planned.map(row=>{
        const choice=bulk?automaticDraftChoice(row,planned):choices[row.id]??(row.candidates.length===1?row.candidates[0].key:undefined);
        return row.unchangedKey??(choice&&choice!==ADD?choice:row.id);
      });
      // If the form changes ownership choices, do not silently assume which
      // stored workout to replace. This row can still be added to that session.
      const repeatedTarget=planned.some(row=>row.candidates.some(a=>planned.some(other=>other!==row&&other.candidates.some(b=>a.key===b.key))));
      if(!bulk&&(planned.some(row=>row.candidates.length>1)||repeatedTarget)&&stagedDailyRows(source,date,'Exercise Details').length)
        blockers.push('More than one existing session matches a workout in this form. Resolve the matching session first, then import the workout.');
    }
    rows.push(...planned);
  }
  const incomingMetrics=readStagedDailyMetrics(source,date);
  const metrics=DAILY_METRIC_KEYS.flatMap(field=>{
    const before=ctx.metrics[field], after=incomingMetrics[field];
    const same=before===after||(field!=='notes'&&before&&after&&number(before)===number(after));
    return after&&!same?[{field,before,after}]:[];
  });
  return {rows,metrics,blockers,wholeNewDraft,unchangedOnMerge:wholeNewDraft?[]:extra};
}

function automaticDraftChoice(row:DraftImportRow,rows:readonly DraftImportRow[]):string {
  const match=row.candidates.length===1?row.candidates[0]:undefined;
  return match&&!rows.some(other=>other!==row&&other.section===row.section&&other.candidates.some(candidate=>candidate.key===match.key))
    ? match.key : ADD;
}

export function saveBulkDailyDraft(db:Database,source:string,date:string,today:string,_thresholds:NutritionThresholds) {
  const plan=planDailyDraftImport(db,source,date,{},true);
  const pending=plan.rows.filter(row=>!row.unchangedKey);
  const choices=Object.fromEntries(pending.map(row=>[row.id,automaticDraftChoice(row,pending)]));
  const overridden=pending.filter(row=>choices[row.id]!==ADD).length+plan.metrics.filter(metric=>metric.before).length;
  const ambiguous=pending.filter(row=>row.candidates.length&&choices[row.id]===ADD).length;
  const before=plan.unchangedOnMerge.length?dailyFormSections(dailyFormBody(exportDirectDaily(db,date),date)):null;
  const after=before?dailyFormSections(dailyFormBody(source,date)):null;
  const unchangedSections=plan.unchangedOnMerge.filter(name=>
    before?.get(normalize(name))?.content.trim()!==after?.get(normalize(name))?.content.trim());
  const saved=applyDraftPlan(db,source,date,today,choices,plan,true);
  return {saved,overridden,ambiguous,unchangedSections};
}

export function applyDailyDraftImport(db:Database,source:string,date:string,today:string,_thresholds:NutritionThresholds,choices:DraftImportChoices):number{
  return applyDraftPlan(db,source,date,today,choices,planDailyDraftImport(db,source,date,choices));
}

function applyDraftPlan(db:Database,source:string,date:string,today:string,choices:DraftImportChoices,plan:DraftImportPlan,bulk=false):number{
  if(plan.blockers.length)throw new Error(plan.blockers.join('\n'));
  if(plan.wholeNewDraft){saveDailyMarkdownDraft(db,date,source);return plan.rows.length+plan.metrics.length;}
  const commands=plan.rows.filter(row=>!row.unchangedKey).map(row=>{
    const chosen=choices[row.id]??(row.candidates.length===1?row.candidates[0].key:row.candidates.length===0?ADD:'');
    if(!chosen||(chosen!==ADD&&!row.candidates.some(old=>old.key===chosen)))throw new Error('Review the matching row for '+row.id+'.');
    return {...row,key:chosen===ADD?undefined:chosen};
  });
  const targets=commands.flatMap(row=>row.key===undefined?[]:[row.section+':'+row.key]);
  if(new Set(targets).size!==targets.length)throw new Error('Two incoming rows target the same record. Choose a separate target or add one as a new row.');
  const ctx=readDirectDaily(db,date);
  const owners=ctx.sections.Sessions.map(row=>row.key);
  const byId=new Map(commands.map(row=>[row.id,row]));
  const ownerOrdinals=new Map<number,number>();
  for(const row of plan.rows.filter(row=>row.section==='Sessions')){
    const next=byId.get(row.id);
    const key=row.unchangedKey??next?.key;
    if(key===undefined)owners.push(row.id);
    ownerOrdinals.set(Number(row.id.split(':')[1]),owners.indexOf(key??row.id)+1);
  }
  const edits=commands.map(row=>{
    const line=row.section==='Exercise Details'
      ? remapExerciseOwner(row.line, ordinal=>ownerOrdinals.get(ordinal)??0)
      : row.line;
    return {section:row.section,line,key:row.key};
  });
  saveDailyDraftRows(db,date,today,edits,ctx);
  if(plan.metrics.length){
    const values={...ctx.metrics};
    for(const change of plan.metrics)values[change.field]=change.after;
    saveDailyMetricsDraft(db,date,today,values,bulk);
  }
  return commands.length+plan.metrics.length;
}

export interface McpDraftRowRef {
  ref: string;
  section: DailyEditSection;
  key: string;
  text: string;
}
export interface McpRowReplacement {
  ref: string;
  section?: DailyEditSection;
  line: string;
}
export interface McpRowDeletion {
  ref: string;
  section?: DailyEditSection;
}
export interface McpDraftMutationInput {
  markdown?: string;
  replace?: readonly McpRowReplacement[];
  delete?: readonly McpRowDeletion[];
}
export interface McpDraftSnapshot {
  date: string;
  validated: boolean;
  hasDrafts: boolean;
  markdown: string;
  rows: McpDraftRowRef[];
  issues: DailyDraftIssue[];
}
export interface McpDraftMutationResult extends McpDraftSnapshot {
  preview: boolean;
  saved: number;
  overridden: number;
  deleted: number;
  ambiguous: number;
  unchangedSections: string[];
  warnings: string[];
}

function listEditableDraftRows(ctx: DirectDailyContext): McpDraftRowRef[] {
  return DAILY_EDIT_SECTIONS.flatMap(section =>
    ctx.sections[section].map(row => ({ ref: `${section}:${row.key}`, section, key: row.key, text: row.text })),
  );
}

function resolveTargetRow(
  rows: readonly McpDraftRowRef[],
  ctx: DirectDailyContext,
  ref: string,
  sectionHint?: DailyEditSection,
): McpDraftRowRef & { index: number } {
  const candidates = rows.filter(row =>
    (!sectionHint || row.section === sectionHint) && (row.ref === ref || row.key === ref),
  );
  if (candidates.length === 1) {
    const match = candidates[0];
    const index = ctx.sections[match.section].findIndex(item => item.key === match.key);
    return { ...match, index };
  }
  if (candidates.length > 1) {
    throw new Error(`Target ref "${ref}" matches multiple sections (${candidates.map(c => c.ref).join(', ')}). Use the full <Section>:<key> ref.`);
  }
  throw new Error(`Target row "${ref}" was not found in the current draft.`);
}

export function readMcpDailyDraftSnapshot(
  db: Database,
  date: string,
  request: DailyDraftPreviewRequest,
  pluginVersion: string,
  inspect: (input: DailyNoteInput) => DailyInspection,
): McpDraftSnapshot {
  const ctx = readDirectDaily(db, date);
  const state = readDailyEditorState(db, date, request, pluginVersion, inspect);
  return {
    date,
    validated: state.validated,
    hasDrafts: state.hasDrafts,
    markdown: exportDirectDaily(db, date),
    rows: listEditableDraftRows(ctx),
    issues: state.display?.issues ?? [],
  };
}

export function applyMcpDraftMutation(
  db: Database,
  date: string,
  today: string,
  thresholds: NutritionThresholds,
  input: McpDraftMutationInput,
  request: DailyDraftPreviewRequest,
  pluginVersion: string,
  inspect: (input: DailyNoteInput) => DailyInspection,
  preview = false,
): McpDraftMutationResult {
  const ctx = readDirectDaily(db, date);
  const existingRows = listEditableDraftRows(ctx);
  const seenRefs = new Set<string>();
  const resolvedOps: Array<{ ref: string; section: DailyEditSection; key: string; index: number; line: string | null }> = [];
  for (const item of input.replace ?? []) {
    const match = resolveTargetRow(existingRows, ctx, item.ref, item.section);
    if (seenRefs.has(match.ref)) throw new Error(`Duplicate target ref "${match.ref}" in replace/delete.`);
    seenRefs.add(match.ref);
    resolvedOps.push({ ref: match.ref, section: match.section, key: match.key, index: match.index, line: item.line });
  }
  for (const item of input.delete ?? []) {
    const match = resolveTargetRow(existingRows, ctx, item.ref, item.section);
    if (seenRefs.has(match.ref)) throw new Error(`Duplicate target ref "${match.ref}" in replace/delete.`);
    seenRefs.add(match.ref);
    resolvedOps.push({ ref: match.ref, section: match.section, key: match.key, index: match.index, line: null });
  }

  // Apply explicit deletes/replacements in descending index order per section so
  // Markdown row ordinals never shift under subsequent targeted operations.
  resolvedOps.sort((left, right) => right.index - left.index);
  for (const op of resolvedOps) {
    saveDailyDraft(db, { date, today, section: op.section, key: op.key, line: op.line, thresholds });
  }

  let bulkSaved = 0;
  let overridden = input.replace?.length ?? 0;
  let ambiguous = 0;
  let unchangedSections: string[] = [];
  const warnings: string[] = [];

  if (input.markdown !== undefined) {
    const prePlan = planDailyDraftImport(db, input.markdown, date, {}, true);
    const currentAfterOps = readDirectDaily(db, date);
    const pendingAdditions = prePlan.rows.filter(row => !row.unchangedKey && automaticDraftChoice(row, prePlan.rows) === ADD);
    for (const addedRow of pendingAdditions) {
      if (addedRow.section !== 'Sessions') continue;
      const incoming = parseSessionRowFields(addedRow.line);
      if (!incoming) continue;
      const incomingEngagement = entity(db, incoming.engagement, 'engagements');
      const sibling = currentAfterOps.sections.Sessions.find(old => {
        const parsed = parseSessionRowFields(old.text);
        return parsed && entity(db, parsed.engagement, 'engagements') === incomingEngagement;
      });
      if (sibling) {
        warnings.push(
          `Session "${addedRow.line}" will be added alongside existing Sessions:${sibling.key} ("${sibling.text}"). Pass replace/delete with that ref to move or remove it.`,
        );
      }
    }
    const bulkResult = saveBulkDailyDraft(db, input.markdown, date, today, thresholds);
    bulkSaved = bulkResult.saved;
    overridden += bulkResult.overridden;
    ambiguous += bulkResult.ambiguous;
    unchangedSections = bulkResult.unchangedSections;
    if (bulkResult.ambiguous > 0) {
      warnings.push(`${bulkResult.ambiguous} ambiguous row match(es) were added separately.`);
    }
    if (bulkResult.unchangedSections.length > 0) {
      warnings.push(`Ignored edits in non-draft sections: ${bulkResult.unchangedSections.join(', ')}.`);
    }
  }

  const snapshot = readMcpDailyDraftSnapshot(db, date, request, pluginVersion, inspect);
  return {
    ...snapshot,
    preview,
    saved: bulkSaved + resolvedOps.length,
    overridden,
    deleted: input.delete?.length ?? 0,
    ambiguous,
    unchangedSections,
    warnings,
  };
}
