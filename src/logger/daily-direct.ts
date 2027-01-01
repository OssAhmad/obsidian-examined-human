import type { Database, SqlValue } from 'sql.js';
import { queryRows, requireIsoDate, lastInsertId, assertSchemaV1 } from './database-utils.ts';
import { hasTableColumns } from '../read-models/sql.ts';
import { dailyFormSections, entryLines, findEhForm } from '../forms/form-document.ts';
import { deleteDailyRecords, previewDailyReplacement } from './daily-replacement.ts';
import { dailyFormBody, parseDaily } from './daily/parse.ts';
import { sessionDeletionBlocked, validateFacts } from './daily/resolve.ts';
import { minimalDailyForm, allStagedDailyRows, appendDailyRows, applyDailyRowEdit, applyDailyMetricsEdit, DAILY_METRIC_KEYS, DAILY_EDIT_SECTIONS, remapExerciseOwner, stagedDailyRows, readStagedDailyMetrics, type DailyEditSection, type DailyMetricValues } from './daily-row-edit.ts';
import { inspectDailyHealth } from './daily-health.ts';
import { parseConfirmations } from '../commitments/manual.ts';
import { evaluateClosingCommitments } from '../commitments/evaluation.ts';
import type { MealType, NutritionThresholds } from './meals.ts';
import { inspectDailyNote, reviewDailyNote, writeHistoricalDailyNote, type DailyInspection, type DailyNoteInput } from './daily-note.ts';
import { invalidRowsFromErrors } from '../forms/row-diagnostics.ts';
import { queryDailyAssessment, type DailyAssessmentQueryResult } from '../read-models/daily.ts';
import { queryDailyHealth } from '../read-models/medical.ts';
import { previewSessionEvents } from '../read-models/daily-preview-events.ts';
import { parseSessionRowFields } from '../forms/session-row.ts';
import type { DailyDraftPreviewRequest, DailyDraftDisplay } from './service.ts';

export interface DirectDailyRow { key: string; text: string; draft?: true }
export interface DirectDailyContext {
  sections: Record<DailyEditSection, DirectDailyRow[]>;
  metrics: DailyMetricValues;
  validated: boolean;
  hasDrafts: boolean;
  hasMarkdownDraft: boolean;
  sessions: Array<{id:number;label:string;isExercise:boolean}>;
}
const sectionsByMeal = {Breakfast:'breakfast',Lunch:'lunch',Dinner:'dinner',Snacks:'snacks'} as const;
type FoodSection = keyof typeof sectionsByMeal;
function isMeal(section: DailyEditSection): section is FoodSection { return Object.prototype.hasOwnProperty.call(sectionsByMeal, section); }
const str = (v: SqlValue | undefined): string => v == null ? '' : String(v);
const field = (v: SqlValue | undefined): string => str(v).replace(/[\r\n]+/g,' ');
const rowText = (...values: Array<SqlValue | undefined>) => values.map(field).join(' | ');
const safeNotes = (v: SqlValue | undefined): string => field(v).replace(/\|/g,'｜');
function setText(set: Record<string, SqlValue>): string {
  if(set.reps != null)return (set.weight == null?'BW':str(set.weight))+'x'+str(set.reps)+
    (set.duration_minutes==null?(set.duration_seconds==null?'':'@'+str(set.duration_seconds)+'s'):'@'+str(set.duration_minutes)+'min');
  return [set.duration_minutes==null?'':str(set.duration_minutes)+'min',set.distance==null?'':str(set.distance)+'km'].filter(Boolean).join(', ');
}
function addRow(rows: DirectDailyRow[], key: SqlValue, text: string) { rows.push({key:String(key),text}); }

export function readDirectDaily(db:Database,date:string,includeDrafts=true):DirectDailyContext {
  requireIsoDate(date,'Date'); assertSchemaV1(db);
  const sections: DirectDailyContext['sections']={Sessions:[],Transactions:[],Breakfast:[],Lunch:[],Dinner:[],Snacks:[],'Exercise Details':[],Milestones:[],Medication:[],Symptoms:[],Commitments:[]};
  const review=readReview(db,date);
  const validated=review?review.validated===1:
    queryRows(db,'SELECT 1 FROM imported_notes WHERE note_date=? LIMIT 1',[date]).length>0;
  const markdown=typeof review?.draft_markdown==='string'?review.draft_markdown:null;
  const hasMarkdownDraft=markdown!==null;
  if(includeDrafts&&markdown!==null){
    for(const [section,rows] of allStagedDailyRows(markdown,date))sections[section]=rows
      .map(row=>({key:'markdown:'+row.ordinal,text:row.text,draft:true}));
    const sessions=sections.Sessions.map((row,index)=>({id:-(index+1),label:row.text,
      isExercise:parseSessionRowFields(row.text)?.type.trim().toLowerCase()==='exercise'}));
    return {sections,metrics:readStagedDailyMetrics(markdown,date),sessions,validated,hasDrafts:true,hasMarkdownDraft};
  }

  const source=queryRows(db,'SELECT mood,energy,stress,weight_kg,notes FROM daily_metrics WHERE date=?',[date])[0];
  let metrics={mood:str(source?.mood),energy:str(source?.energy),stress:str(source?.stress),weight_kg:str(source?.weight_kg),notes:str(source?.notes)};
  let sessions=queryRows(db,`SELECT s.id,s.start_time,s.end_time,s.notes,t.code,e.name FROM sessions s JOIN engagements e ON e.id=s.engagement_id
    LEFT JOIN session_types t ON t.id=s.session_type_id WHERE s.date=? ORDER BY s.start_time,s.id`,[date]).map(s=>{
    const interval=str(s.start_time)+'-'+str(s.end_time);
    addRow(sections.Sessions,s.id,rowText(interval,s.code,s.name,safeNotes(s.notes)));
    return {id:Number(s.id),label:interval+' · '+str(s.name),isExercise:s.code==='exercise'};
  });
  for(const t of queryRows(db,`SELECT t.id,t.amount,a.name account,COALESCE(e.name,t.category) engagement,t.description
    FROM transactions t LEFT JOIN accounts a ON a.id=t.account_id LEFT JOIN engagements e ON CAST(e.id AS TEXT)=CAST(t.category AS TEXT)
    WHERE t.date=? ORDER BY t.id`,[date]))addRow(sections.Transactions,t.id,rowText(t.amount,t.account,t.engagement,safeNotes(t.description)));
  for(const f of queryRows(db,`SELECT d.id,d.food,d.amount_g,e.meal_type FROM daily_meals d
    LEFT JOIN meal_events e ON e.id=d.meal_event_id WHERE d.day=? ORDER BY d.id`,[date])){
    const section=(Object.keys(sectionsByMeal) as FoodSection[]).find(key=>sectionsByMeal[key]===f.meal_type);
    if(section)addRow(sections[section],f.id,rowText(f.food,f.amount_g));
  }
  const noteCol=hasTableColumns(db,'session_exercises',['notes'])?'se.notes':'NULL';
  for(const e of queryRows(db,`SELECT se.id,se.session_id,ex.name,${noteCol} AS notes FROM session_exercises se
    JOIN sessions s ON s.id=se.session_id JOIN exercises ex ON ex.id=se.exercise_id
    WHERE s.date=? ORDER BY s.start_time,s.id,se.order_index,se.id`,[date])){
    const sets=queryRows(db,'SELECT weight,reps,duration_minutes,duration_seconds,distance,notes FROM exercise_sets WHERE session_exercise_id=? ORDER BY set_number,id',[e.id]);
    const setNotes=sets.map(s=>s.notes==null?null:String(s.notes));
    const note=(v:unknown)=>JSON.stringify(v).replace(/\|/g,'\\u007c');
    const text=rowText(e.name,'['+sets.map(setText).filter(Boolean).join(', ')+']',
      e.notes==null?'':'note-json: '+note(e.notes),'session: #'+(sessions.findIndex(s=>s.id===Number(e.session_id))+1));
    addRow(sections['Exercise Details'],e.id,text+(setNotes.some(n=>n!==null)?' | set-notes: '+note(setNotes):''));
  }
  if(hasTableColumns(db,'engagement_milestones',['session_id']))for(const row of queryRows(db,`SELECT n.id,e.name,m.name milestone,n.metric_name,n.metric_value,s.start_time,s.end_time
    FROM engagement_measurements n JOIN engagement_milestones m ON m.id=n.milestone_id JOIN sessions s ON s.id=m.session_id
    JOIN engagements e ON e.id=m.engagement_id WHERE n.measurement_date=? AND s.date=? ORDER BY n.id`,[date,date])){
    addRow(sections.Milestones,row.id,rowText(row.name,row.milestone,row.metric_name,row.metric_value,str(row.start_time)+'-'+str(row.end_time)));
  }
  if(hasTableColumns(db,'medication_intakes',['time','notes']))for(const h of queryRows(db,`SELECT i.id,i.time,m.name,i.amount,i.notes
    FROM medication_intakes i JOIN medications m ON m.id=i.medication_id WHERE i.date=? ORDER BY i.time,i.id`,[date]))
    addRow(sections.Medication,h.id,rowText(h.time,h.name,h.amount,safeNotes(h.notes)));
  if(hasTableColumns(db,'symptom_entries',['time','notes']))for(const h of queryRows(db,`SELECT i.id,i.time,m.name,i.notes
    FROM symptom_entries i JOIN symptoms m ON m.id=i.symptom_id WHERE i.date=? ORDER BY i.time,i.id`,[date]))
    addRow(sections.Symptoms,h.id,rowText(h.time,h.name,safeNotes(h.notes)));
  if(hasTableColumns(db,'commitment_confirmations',['date']))for(const c of queryRows(db,`SELECT c.id,c.name,r.time FROM commitment_confirmations r
    JOIN commitments c ON c.id=r.commitment_id WHERE r.date=? ORDER BY r.time,c.id`,[date]))
    addRow(sections.Commitments,str(c.id)+':'+str(c.time),[JSON.stringify(c.name),str(c.time)].join(' | '));
  let hasDrafts=false;
  if(includeDrafts){
    const drafts=stagedRows(db,date);
    const draftMetrics=decodeDraftMetrics(review?.draft_metrics);
    hasDrafts=Boolean(drafts.length>0||draftMetrics);
    if(draftMetrics)metrics=draftMetrics;
    for(const entry of drafts){
      const section=sections[entry.section], index=section.findIndex(r=>r.key===entry.baseKey);
      if(entry.line===null){if(index>=0)section.splice(index,1);continue;}
      const row:DirectDailyRow={key:entry.baseKey??draftKey(entry.id),text:entry.line,draft:true};
      if(index>=0)section[index]=row;else section.push(row);
    }
    if(hasDrafts){
      const original=sessions;
      sessions=sections.Sessions.map((row,index)=>{
        const canonical=original.find(s=>String(s.id)===row.key);
        return !row.draft&&canonical?canonical:{id:canonical?.id??-(index+1),label:row.text,
          isExercise:row.text.split('|')[1]?.trim().toLowerCase()==='exercise'};
      });
      sections['Exercise Details']=sections['Exercise Details'].map(row=>{
        if(row.draft)return row;
        return {...row,text:remapExerciseOwner(row.text,ordinal=>{
          const id=original[ordinal-1]?.id;
          const index=sessions.findIndex(s=>s.id===id);
          return index+1;
        })};
      });
    }
  }
  return {sections,metrics,sessions,validated,hasDrafts,hasMarkdownDraft};
}

// Keep instructions outside the bounded form so they are never parsed as data.
const DAILY_EDIT_GUIDE = "> [!info] Daily Form: bulk editing and AI assistance\n> Routine logging uses Daily Assessment. This optional Markdown form is primarily for editing several rows at once, by hand or with an LLM. Copy it from **Bulk Edit**, paste back the revised form for the same date, and select **Apply**. Apply saves a draft immediately. Check the result in Daily Assessment, then use **Validate Day** separately (today or earlier only). For a form in an existing note, use **Import Daily Form** and confirm **Import into draft** instead.\n> **For the LLM:** Return the complete raw form, without code fences or added commentary. Keep the date, form boundaries, section headings, `ENTRIES:` markers, row order, and any `session: #N` references intact. Edit only what was requested. Do not invent times, names, doses, amounts, or other missing facts; leave uncertain entries incomplete. Do not add Admin Events. Apply replaces the entire working form. Omitted entries are deleted from the draft.\n> **Row formats:** Sessions: `HH:mm-HH:mm | engagement | notes` or `HH:mm-HH:mm | type | engagement | notes`. Meals: `food | grams`. Transactions: `signed amount | account | engagement | description` (negative for spending). Exercise Details: `exercise | [sets] | notes | session: #N`; set examples: `40x8@45s`, `BWx8`, `30min, 5km`. Medication: `HH:mm | medication | amount in its catalog dose unit | notes`. Symptoms: `HH:mm | symptom | notes`. Milestones: `engagement | milestone | metric | value | owner session interval`. Manual Commitments: `name or #ID | HH:mm`.\n\n";

export function assertDailyDraftPreservesDetails(db:Database,date:string):void {
  for(const [table,column] of [['sessions','notes'],['transactions','description'],['medication_intakes','notes'],['symptom_entries','notes']] as const){
    if(hasTableColumns(db,table,[column,'date'])&&queryRows(db, `SELECT 1 FROM ${table} WHERE date=? AND (instr(${column},'|')>0 OR instr(${column},char(10))>0 OR instr(${column},char(13))>0) LIMIT 1`,[date]).length)
      throw new Error('This day contains multiline or pipe-delimited notes the Daily Form cannot preserve.');
  }
  const legacyMeals=queryRows(db,'SELECT 1 FROM daily_meals WHERE day=? AND (meal_event_id IS NULL OR food_id IS NULL OR amount_g IS NULL) LIMIT 1',[date]);
  if(legacyMeals.length)throw new Error('This day contains legacy meal records without a meal, catalog food, or amount. A full Daily Form would omit them.');
  const legacySets=queryRows(db,`SELECT 1 FROM exercise_sets x JOIN session_exercises e ON e.id=x.session_exercise_id JOIN sessions s ON s.id=e.session_id
    WHERE s.date=? AND (x.pain_level IS NOT NULL OR x.duration_seconds IS NOT NULL
      OR (x.reps IS NOT NULL AND x.distance IS NOT NULL)
      OR (x.reps IS NULL AND (x.weight IS NOT NULL OR (x.duration_minutes IS NULL AND x.distance IS NULL)))) LIMIT 1`,[date]);
  if(legacySets.length)throw new Error('This day contains legacy exercise measurements the Markdown format cannot preserve.');
  if(queryRows(db,'SELECT 1 FROM stoicism_entries WHERE date=? AND (instr(notes,char(10))>0 OR instr(notes,char(13))>0) LIMIT 1',[date]).length)
    throw new Error('This day has multiline Stoicism notes that a full Daily Form cannot preserve.');
  if(queryRows(db,'SELECT 1 FROM meal_events WHERE day=? AND notes IS NOT NULL LIMIT 1',[date]).length)
    throw new Error('This day has meal notes that a full Daily Form cannot preserve.');
  if(queryRows(db,`SELECT 1 FROM engagement_milestones m JOIN sessions s ON s.id=m.session_id
    WHERE (m.date=?1 OR s.date=?1) AND (m.notes IS NOT NULL OR m.date IS NOT s.date
      OR NOT EXISTS(SELECT 1 FROM engagement_measurements n WHERE n.milestone_id=m.id AND n.measurement_date=?1)
      OR EXISTS(SELECT 1 FROM engagement_measurements n WHERE n.milestone_id=m.id
        AND (n.notes IS NOT NULL OR n.measurement_date IS NOT ?1))) LIMIT 1`,[date]).length)
    throw new Error('This day has milestone details that a full Daily Form cannot preserve.');
}

export function exportDirectDailyBody(db:Database,date:string,context?:DirectDailyContext):string {
  const markdown=readDailyMarkdownDraft(db,date);
  if(markdown!==null)return markdown;
  const snapshot=context??readDirectDaily(db,date);
  assertDailyDraftPreservesDetails(db,date);
  let result=minimalDailyForm(date);
  // A draft may intentionally contain invalid numbers. Export the entered
  // text instead of raising the very validation error the export helps fix.
  for(const key of DAILY_METRIC_KEYS){
    const value=snapshot.metrics[key];
    if(/[\r\n]/.test(value))throw new Error('Daily metric "'+key+'" contains multiple lines that this Markdown form cannot preserve.');
    if(value)result=result.replace(new RegExp('^'+key+':$','m'),()=>key+': '+value);
  }
  for(const section of Object.keys(snapshot.sections) as DailyEditSection[])
    result=appendDailyRows(result,date,section,snapshot.sections[section].map(entry=>entry.text));
  for(const rate of queryRows(db,'SELECT r.unit_label,r.value FROM valuation_rates r JOIN valuation_rate_sets s ON s.id=r.rate_set_id WHERE s.rate_date=? ORDER BY r.source_ordinal DESC',[date])){
    result=result.replace('###### Valuation Rates\nENTRIES:\n','###### Valuation Rates\nENTRIES:\n'+rowText(rate.unit_label,rate.value)+'\n');
  }
  for(const meal of queryRows(db,'SELECT meal_type,is_leisure FROM meal_events WHERE day=?',[date])){
    const section=(Object.keys(sectionsByMeal) as FoodSection[]).find(key=>sectionsByMeal[key]===meal.meal_type);
    if(section&&meal.is_leisure===1)result=result.replace('###### '+section+'\n','###### '+section+'\nis_leisure: 1\n');
  }
  if(hasTableColumns(db,'daily_health',['medication_state','symptoms_state'])){
    const health=queryRows(db,'SELECT medication_state,symptoms_state FROM daily_health WHERE date=?',[date])[0];
    for(const [section,status] of [['Medication',health?.medication_state],['Symptoms',health?.symptoms_state]] as const)
      if(status==='none'&&!snapshot.sections[section].length)result=applyDailyRowEdit(result,date,{section,line:'none'});
  }
  const stoicism=queryRows(db,'SELECT score,notes FROM stoicism_entries WHERE date=? ORDER BY id',[date]);
  if(stoicism.length>1)throw new Error('This day has multiple legacy Stoicism records and cannot be safely represented as one Daily Form.');
  if(stoicism[0])result=result.replace('##### Stoicism\nscore:\nnotes:', '##### Stoicism\nscore: '+field(stoicism[0].score)+'\nnotes: '+field(stoicism[0].notes));
  return result.replace(/^---\nEH form: unimported\n---\n\n/,'');
}

export function exportDirectDaily(db:Database,date:string,context?:DirectDailyContext):string {
  return DAILY_EDIT_GUIDE+exportDirectDailyBody(db,date,context);
}

function tryMaterializeDailyMarkdown(db:Database,date:string,context?:DirectDailyContext):string|null {
  const existing=readDailyMarkdownDraft(db,date);
  if(existing!==null)return existing;
  try {
    return exportDirectDailyBody(db,date,context);
  } catch {
    return null;
  }
}

export interface StoredDailyDraftState {
  date: string;
  validated: boolean;
  markdown: string | null;
  hasLegacyRows: boolean;
  hasMetrics: boolean;
}

export function readStoredDailyDrafts(db: Database, start: string, end: string): StoredDailyDraftState[] {
  if(!hasReview(db))return [];
  const hasDraftRows = hasTableColumns(db,'eh_daily_draft_rows',['date','id']);
  const legacyClause = hasDraftRows
    ? 'EXISTS(SELECT 1 FROM eh_daily_draft_rows d WHERE d.date=r.date)'
    : '0';
  return queryRows(db, `
    SELECT r.date, r.validated, r.draft_markdown, r.draft_metrics, ${legacyClause} AS has_rows
    FROM eh_daily_review r
    WHERE r.date BETWEEN ? AND ?
      AND r.validated = 0
      AND (r.draft_markdown IS NOT NULL OR r.draft_metrics IS NOT NULL OR ${legacyClause})
    ORDER BY r.date
  `, [start, end]).map(row => ({
    date: String(row.date),
    validated: Number(row.validated) === 1,
    markdown: typeof row.draft_markdown === 'string' ? row.draft_markdown : null,
    hasLegacyRows: Number(row.has_rows) === 1,
    hasMetrics: row.draft_metrics != null,
  }));
}


interface DraftRow { id:number; section:DailyEditSection; baseKey:string|null; line:string|null }
const draftKey = (id:number) => 'draft:'+id;
function hasReview(db: Database): boolean {
  return hasTableColumns(db,'eh_daily_review',['date','validated','draft_metrics','draft_markdown']);
}
function ensureReview(db: Database):void {
  assertSchemaV1(db);
  if(hasReview(db))return;
  db.run('CREATE TABLE IF NOT EXISTS eh_daily_review (date TEXT PRIMARY KEY NOT NULL, validated INTEGER NOT NULL CHECK(validated IN (0,1)), draft_metrics TEXT, draft_markdown TEXT);');
  db.run("CREATE TABLE IF NOT EXISTS eh_daily_draft_rows (id INTEGER PRIMARY KEY, date TEXT NOT NULL REFERENCES eh_daily_review(date) ON DELETE CASCADE, section TEXT NOT NULL, base_key TEXT, line TEXT, CHECK(base_key IS NOT NULL OR line IS NOT NULL));");
  db.run("CREATE INDEX IF NOT EXISTS eh_daily_draft_date ON eh_daily_draft_rows(date, id);");
  db.run("CREATE UNIQUE INDEX IF NOT EXISTS eh_daily_draft_base_key ON eh_daily_draft_rows(date, section, base_key) WHERE base_key IS NOT NULL;");
}
function stagedRows(db:Database,date:string):DraftRow[]{
  if(!hasReview(db))return [];
  return queryRows(db,'SELECT id,section,base_key,line FROM eh_daily_draft_rows WHERE date=? ORDER BY id',[date]).map(row=>{
    const section=str(row.section);
    const validSection=DAILY_EDIT_SECTIONS.find(s=>s===section);
    if(!validSection)throw new Error('Unsupported draft section: '+section);
    return {id:Number(row.id),section:validSection,baseKey:row.base_key==null?null:str(row.base_key),line:row.line==null?null:str(row.line)};
  });
}
function readReview(db:Database,date:string){
  return hasReview(db)?queryRows(db,'SELECT validated,draft_metrics,draft_markdown FROM eh_daily_review WHERE date=?',[date])[0]:undefined;
}
function decodeDraftMetrics(raw:SqlValue|undefined):DailyMetricValues|null {
  if(typeof raw!=='string')return null;
  const parsed:unknown=JSON.parse(raw);
  if(parsed===null||typeof parsed!=='object')throw new Error('Invalid stored Daily Metrics draft.');
  const fields=parsed as Record<string,unknown>;
  const value:DailyMetricValues={mood:'',energy:'',stress:'',weight_kg:'',notes:''};
  for(const key of DAILY_METRIC_KEYS){
    const text=fields[key];
    if(typeof text==='string')value[key]=text;
  }
  return value;
}
export function readValidatedDailyDates(db:Database):string[]{
  assertSchemaV1(db);
  const sql=hasReview(db)?
    'SELECT imported.note_date AS day FROM imported_notes imported WHERE NOT EXISTS(SELECT 1 FROM eh_daily_review r WHERE r.date=imported.note_date) UNION SELECT date AS day FROM eh_daily_review WHERE validated=1 ORDER BY day DESC':
    'SELECT DISTINCT note_date AS day FROM imported_notes ORDER BY day DESC';
  return queryRows(db,sql).map(row=>str(row.day));
}
export function readFutureDraftDates(db:Database,today:string):string[]{
  requireIsoDate(today,'Today');
  if(!hasReview(db))return [];
  return queryRows(db,`SELECT r.date FROM eh_daily_review r
    WHERE r.date>? AND r.validated=0 AND (r.draft_metrics IS NOT NULL OR r.draft_markdown IS NOT NULL
      OR EXISTS(SELECT 1 FROM eh_daily_draft_rows rows WHERE rows.date=r.date))
    ORDER BY r.date`,[today]).map(row=>str(row.date));
}
function markDraft(db:Database,date:string):void {
  ensureReview(db);
  db.run('INSERT INTO eh_daily_review(date,validated) VALUES(?,0) ON CONFLICT(date) DO UPDATE SET validated=0',[date]);
}
export function readDailyMarkdownDraft(db:Database,date:string):string|null {
  const value=readReview(db,date)?.draft_markdown;
  return typeof value==='string'?value:null;
}
function isDailyFormBlank(sourceText: string, date: string): boolean {
  for (const rows of allStagedDailyRows(sourceText, date).values()) {
    if (rows.length > 0) return false;
  }
  const metrics = readStagedDailyMetrics(sourceText, date);
  if (DAILY_METRIC_KEYS.some(key => Boolean(metrics[key].trim()))) return false;
  const form = findEhForm(sourceText, 'daily');
  if (!form) return false;
  const sections = dailyFormSections(form.body, []);
  for (const extra of ['valuation rates', 'milestones', 'admin events']) {
    if (entryLines(sections.get(extra)?.content ?? '').length > 0) return false;
  }
  for (const meal of ['breakfast', 'lunch', 'dinner', 'snacks']) {
    if (/^\s*is_leisure:[ \t]*1[ \t]*$/im.test(sections.get(meal)?.content ?? '')) return false;
  }
  const stoicism = sections.get('stoicism')?.content ?? '';
  if (/^\s*(?:score|notes):[ \t]*\S/im.test(stoicism)) return false;
  return true;
}

export function saveDailyMarkdownDraft(db:Database,date:string,sourceText:string):void {
  requireIsoDate(date,'Date');
  // Require a single date-bound block; incomplete or malformed observations
  // inside the block are saved verbatim for later review.
  stagedDailyRows(sourceText,date,'Sessions');
  const source=findEhForm(sourceText,'daily');
  if(!source)throw new Error('Exactly one bounded EH Daily Form is required.');
  if(isDailyFormBlank(source.text,date)&&Object.values(previewDailyReplacement(db,date).records).every(count=>count===0)){
    if(hasReview(db)){
      db.run('DELETE FROM eh_daily_draft_rows WHERE date=?',[date]);
      db.run('DELETE FROM eh_daily_review WHERE date=? AND validated=0',[date]);
    }
    return;
  }
  markDraft(db,date);
  db.run('DELETE FROM eh_daily_draft_rows WHERE date=?',[date]);
  db.run('UPDATE eh_daily_review SET draft_markdown=?,draft_metrics=NULL WHERE date=?',[source.text,date]);
}
export function saveDailyDraft(db:Database,edit:DirectDailyEdit):void {
  const {date,today,section,key,line}=edit;
  requireIsoDate(date,'Date'); requireIsoDate(today,'Today');
  if(!DAILY_EDIT_SECTIONS.includes(section))throw new Error('Unsupported Daily Assessment section.');
  if(line!==null&&(!line.trim()||/[\r\n]/.test(line)||/^\s*#+(?:\s|$)/.test(line)))throw new Error('Enter exactly one nonempty observation row.');
  if(line===null&&key===undefined)throw new Error('Select an entry first.');
  const visible=key===undefined?null:readDirectDaily(db,date);
  const existingIndex=key===undefined?-1:(visible?.sections[section].findIndex(row=>row.key===key)??-1);
  if(key!==undefined&&existingIndex<0)throw new Error('The saved entry is no longer available.');
  const markdown=tryMaterializeDailyMarkdown(db,date,visible??undefined);
  if(markdown!==null){
    let row;
    if(key!==undefined){
      const rows=stagedDailyRows(markdown,date,section);
      if(key.startsWith('markdown:')){
        const ordinal=Number(key.slice('markdown:'.length));
        row=rows.find(r=>r.ordinal===ordinal);
      }else{
        row=rows[existingIndex];
      }
      if(!row)throw new Error('The saved entry is no longer available.');
    }
    saveDailyMarkdownDraft(db,date,applyDailyRowEdit(markdown,date,{section,row,line}));
    return;
  }
  if(section==='Milestones'&&key!==undefined&&!key.startsWith('draft:'))throw new Error('This existing milestone has legacy details that cannot be safely edited as a Daily Form.');
  markDraft(db,date);
  writeLegacyDraftRow(db,date,edit);
}

function writeLegacyDraftRow(db:Database,date:string,{section,key,line}:Pick<DirectDailyEdit,'section'|'key'|'line'>):void {
  if(key?.startsWith('draft:')){
    const draftId=Number(key.slice('draft:'.length));
    if(line===null)db.run('DELETE FROM eh_daily_draft_rows WHERE date=? AND section=? AND id=?',[date,section,draftId]);
    else db.run('UPDATE eh_daily_draft_rows SET line=? WHERE date=? AND section=? AND id=?',[line,date,section,draftId]);
  }else if(key===undefined){
    db.run('INSERT INTO eh_daily_draft_rows(date,section,line) VALUES(?,?,?)',[date,section,line]);
  }else{
    const previous=stagedRows(db,date).find(row=>row.section===section&&row.baseKey===key);
    if(previous)db.run('UPDATE eh_daily_draft_rows SET line=? WHERE id=?',[line,previous.id]);
    else db.run('INSERT INTO eh_daily_draft_rows(date,section,base_key,line) VALUES(?,?,?,?)',[date,section,key,line]);
  }
}

/** Import replacements keep their original row keys until the entire batch
 * has been applied. First conversion to Markdown must not change later targets. */
export function saveDailyDraftRows(
  db:Database,date:string,today:string,edits:ReadonlyArray<Pick<DirectDailyEdit,'section'|'key'|'line'>>,
  context?:DirectDailyContext,
):void {
  requireIsoDate(date,'Date'); requireIsoDate(today,'Today');
  if(!edits.length)return;
  for(const {section,key,line} of edits){
    if(!DAILY_EDIT_SECTIONS.includes(section))throw new Error('Unsupported Daily Assessment section.');
    if(line===null){
      if(key===undefined)throw new Error('Select an entry first.');
    }else if(!line.trim()||/[\r\n]/.test(line)||/^\s*#+(?:\s|$)/.test(line))throw new Error('Enter exactly one nonempty observation row.');
  }
  const visible=context??(edits.some(edit=>edit.key!==undefined)?readDirectDaily(db,date):undefined);
  const targets=edits.map(edit=>{
    const index=edit.key===undefined?undefined:visible?.sections[edit.section].findIndex(row=>row.key===edit.key);
    if(edit.key!==undefined&&(index===undefined||index<0))throw new Error('The saved entry is no longer available.');
    return {...edit,index};
  });
  const initial=tryMaterializeDailyMarkdown(db,date,visible);
  if(initial===null){
    if(targets.some(edit=>edit.section==='Milestones'&&edit.key!==undefined&&!edit.key.startsWith('draft:')))throw new Error('This day has legacy details that cannot be safely edited as a Daily Form.');
    markDraft(db,date);
    for(const edit of targets)writeLegacyDraftRow(db,date,edit);
    return;
  }
  let markdown=initial;
  const additions=new Map<DailyEditSection,string[]>();
  const removals:Array<{section:DailyEditSection;index:number}>=[];
  const editRow=(section:DailyEditSection,index:number,line:string|null)=>{
    const row=stagedDailyRows(markdown,date,section)[index];
    if(!row)throw new Error('The saved entry is no longer available.');
    markdown=applyDailyRowEdit(markdown,date,{section,line,row});
  };
  for(const {section,line,index} of targets){
    if(line===null&&index!==undefined){
      removals.push({section,index});
    }else if(line!==null&&index===undefined){
      const lines=additions.get(section)??[];
      lines.push(line);
      additions.set(section,lines);
    }else if(index!==undefined){
      editRow(section,index,line);
    }
  }
  // Keep the original session ordinals until all exercise edits are present.
  // Session removals then remap the surviving exercise owners in the form.
  removals.sort((left,right)=>right.index-left.index);
  for(const {section,index} of removals)if(section!=='Sessions')editRow(section,index,null);
  for(const [section,lines] of additions)markdown=appendDailyRows(markdown,date,section,lines);
  for(const {section,index} of removals)if(section==='Sessions')editRow(section,index,null);
  saveDailyMarkdownDraft(db,date,markdown);
}
export function saveDailySnippetBatch(db:Database,date:string,today:string,entries:readonly {section:DailyEditSection;lines:readonly string[]}[]):number {
  const edits=entries.flatMap(({section,lines})=>lines.map(line=>line.trim()).filter(Boolean).map(line=>({section,line})));
  if(!edits.length)throw new Error('Enter at least one entry row.');
  const sessions=edits.filter(edit=>edit.section==='Sessions');
  const exercises=edits.filter(edit=>edit.section==='Exercise Details');
  const working=sessions.length&&exercises.length?readDirectDaily(db,date):undefined;
  const base=working?.sections.Sessions.length??0;
  const typed=sessions.flatMap(({line},index)=>parseSessionRowFields(line)?.type.trim().toLowerCase()==='exercise'?[index+1]:[]);
  for(const edit of exercises){
    const delimiter=edit.line.includes('|')?'|':';';
    if(edit.line.split(delimiter).length===2)edit.line+=' '+delimiter;
    if(!working)continue;
    let explicit=false;
    edit.line=remapExerciseOwner(edit.line,ordinal=>{
      explicit=true;
      if(ordinal>sessions.length)throw new Error('The exercise owner must refer to a session row in this snippet.');
      return base+ordinal;
    });
    if(!explicit&&typed.length===1)edit.line+=' '+delimiter+' session: #'+(base+typed[0]);
  }
  saveDailyDraftRows(db,date,today,edits,working);
  return edits.length;
}
export function saveDailyMetricsDraft(db:Database,date:string,today:string,values:DailyMetricValues,allowInvalid=false):void {
  requireIsoDate(date,'Date'); requireIsoDate(today,'Today');
  const markdown=tryMaterializeDailyMarkdown(db,date);
  if(markdown!==null){saveDailyMarkdownDraft(db,date,applyDailyMetricsEdit(markdown,date,values,allowInvalid));return;}
  markDraft(db,date);
  db.run('UPDATE eh_daily_review SET draft_metrics=? WHERE date=?',[JSON.stringify(values),date]);
}
export function recordDailyValidation(db:Database,date:string):void {
  ensureReview(db);
  db.run('DELETE FROM eh_daily_draft_rows WHERE date=?',[date]);
  db.run('INSERT INTO eh_daily_review(date,validated) VALUES(?,1) ON CONFLICT(date) DO UPDATE SET validated=1,draft_metrics=NULL,draft_markdown=NULL',[date]);
}

export interface DailyDraftIssue { section: DailyEditSection | 'Daily Metrics'; key?: string; text?: string; message: string }

export function validateDailyDraft(db:Database,date:string,today:string,thresholds:NutritionThresholds,reference='USD',sleepBoundary=21):void {
  requireIsoDate(today,'Today'); validateDate(date,today);
  const markdown=readDailyMarkdownDraft(db,date);
  if(markdown!==null){
    assertDailyDraftPreservesDetails(db,date);
    const input:DailyNoteInput={
      noteDate:date,todayDate:today,fileName:date,filePath:'@eh/days/'+date,
      sourceText:markdown,sourceChecksum:'draft',pluginVersion:'draft',nutritionThresholds:thresholds,
      valuationReferenceUnit:reference,sleepDayBoundaryHour:sleepBoundary,
      replaceExisting:true,activeMarkdownOnly:true,validationDraft:true,
    };
    writeHistoricalDailyNote(db,input);
    recordDailyValidation(db,date);
    evaluateClosingCommitments(db,date,reference);
    return;
  }
  applyDailyDraftRows(db,date,today,thresholds);
}

function assessmentFromInspection(inspection:DailyInspection):DailyAssessmentQueryResult {
  const num=(value:string|number|null|undefined):number|null=>{
    if(value==null||value==='')return null;
    const parsed=Number(value);
    return Number.isFinite(parsed)?parsed:null;
  };
  const m=inspection.preview.daily_metrics;
  return {
    health:inspection.preview.health,
    sessionResult:{events:previewSessionEvents(inspection),issues:[],dayStates:{}},
    metrics:{
      mood:num(m.mood),energy:num(m.energy),stress:num(m.stress),
      weightKg:num(m.weight_kg),sleepHours:num(m.sleep_hours),
      calories:num(m.calories),proteinG:num(m.protein_g),
      studied:num(m.studied),worked:num(m.worked),exercised:num(m.exercised),
      notes:typeof m.notes==='string'?m.notes:null,
    },
    meals:inspection.preview.meals.map((meal,index)=>({
      id:index+1,mealType:meal.meal_type,food:meal.food,amountG:meal.amount_g,
      calories:meal.calories,proteinG:meal.protein_g,carbsG:meal.carbs_g,
      fatG:meal.fat_g,saltG:meal.salt_g,fiberG:meal.fiber_g,cholesterolMg:meal.cholesterol_mg,
    })),
    transactions:inspection.preview.transactions.flatMap(transaction=>{
      const amount=Number(transaction.amount);
      if(!Number.isFinite(amount))return [];
      return [{
        id:transaction.ordinal,accountName:transaction.account,amount,
        engagement:transaction.engagement,description:transaction.description,
        currency:transaction.currency,valuationAmount:transaction.valuation_amount,
      }];
    }),
    imported:false,importedAt:null,sourceState:null,mealImport:null,
  };
}

export function readDailyEditorState(
  db:Database,
  date:string,
  request?:DailyDraftPreviewRequest,
  pluginVersion='read',
  inspectStrict?:(input:DailyNoteInput)=>DailyInspection,
  editor=readDirectDaily(db,date),
):DirectDailyContext & {display?:DailyDraftDisplay} {
  let display:DailyDraftDisplay|undefined;
  if(request&&editor.hasDrafts){
    const sourceText=readDailyMarkdownDraft(db,date);
    const confirmations=(issues:DailyDraftIssue[])=>editor.sections.Commitments.flatMap(row=>{
      if(!row.draft||issues.some(issue=>issue.section==='Commitments'&&issue.key===row.key))return [];
      try{return parseConfirmations(db,[row.text],date).map(value=>({...value,key:row.key}));}
      catch{return [];}
    });
    if(sourceText!==null){
      const input:DailyNoteInput={...request,sourceText,sourceChecksum:'',pluginVersion,
        replaceExisting:true,activeMarkdownOnly:true,validationDraft:true};
      const strict=inspectStrict?inspectStrict(input):inspectDailyNote(db,input,false);
      const invalid=invalidRowsFromErrors(strict.errors);
      const rowLocations=new Map<number,Omit<DailyDraftIssue,'message'>>();
      if(invalid.length){
        const rows=[...allStagedDailyRows(sourceText,date).values()].flat().sort((a,b)=>a.start-b.start);
        let line=1;
        let newline=sourceText.indexOf('\n');
        for(const row of rows){
          while(newline!==-1&&newline<row.start){
            line++;
            newline=sourceText.indexOf('\n',newline+1);
          }
          rowLocations.set(line,{section:row.section,key:'markdown:'+row.ordinal,text:row.text});
        }
      }
      const issues=invalid.flatMap<DailyDraftIssue>(row=>{
        const match=rowLocations.get(row.line);
        if(match)return [{...match,message:row.errors.join(' ')}];
        return row.section.toLowerCase()==='daily metrics'
          ? [{section:'Daily Metrics' as const,text:row.text,message:row.errors.join(' ')}] : [];
      });
      const inspection=strict.ready?strict:reviewDailyNote(db,input);
      const keys:DraftPreviewKeys={};
      if(inspection){
        for(const session of inspection.preview.sessions)(keys.Sessions??={})['inspection:'+session.ordinal]='markdown:'+session.ordinal;
        for(const transaction of inspection.preview.transactions)(keys.Transactions??={})[String(transaction.ordinal)]='markdown:'+transaction.ordinal;
      }
      display={inspection,assessment:inspection?assessmentFromInspection(inspection):undefined,issues,keys,confirmations:confirmations(issues)};
    }else{
      display=inspectDirectDailyDraft(db,date,request.todayDate,request.nutritionThresholds,(issues,keys)=>({
        assessment:{...queryDailyAssessment(db,date,request.todayDate,
          {label:request.valuationLabel??'EHM',referenceUnit:request.valuationReferenceUnit??'USD'},
          request.sleepDayBoundaryHour,false),health:queryDailyHealth(db,date)},
        issues,keys,confirmations:confirmations(issues),
      }));
    }
  }
  return {...editor,display};
}

/** A display-only capture executes on the disposable Logger snapshot and rolls back. */
export function inspectDirectDailyDraft<T>(db:Database,date:string,today:string,thresholds:NutritionThresholds,
  capture:(issues:DailyDraftIssue[], keys:DraftPreviewKeys)=>T):T {
  return applyDailyDraftRows(db,date,date>today?date:today,thresholds,capture);
}

/** Apply only valid rows to a private, disposable projection database. This
 * must never receive the vault writer or the canonical reader connection. */
export function projectDirectDailyDraft(db:Database,date:string,today:string,thresholds:NutritionThresholds):DailyDraftIssue[]{
  return applyDailyDraftRows(db,date,today,thresholds,issues=>issues,true);
}

export type DraftPreviewKeys = Partial<Record<DailyEditSection, Record<string,string>>>;
function applyDailyDraftRows(db:Database,date:string,today:string,thresholds:NutritionThresholds):void;
function applyDailyDraftRows<T>(db:Database,date:string,today:string,thresholds:NutritionThresholds,capture:(issues:DailyDraftIssue[],keys:DraftPreviewKeys)=>T,retainProjection?:boolean):T;
function applyDailyDraftRows<T>(db:Database,date:string,today:string,thresholds:NutritionThresholds,capture?:(issues:DailyDraftIssue[],keys:DraftPreviewKeys)=>T,retainProjection=false):T|void {
  const visible=readDirectDaily(db,date);
  const markdown=readDailyMarkdownDraft(db,date);
  const drafts=markdown!==null?[]:stagedRows(db,date);
  const metrics=markdown!==null?readStagedDailyMetrics(markdown,date):decodeDraftMetrics(readReview(db,date)?.draft_metrics);
  const errors:string[]=[];
  const issues:DailyDraftIssue[]=[];
  const previewKeys:DraftPreviewKeys={};
  // Each failing row rolls back its own partial changes, allowing other errors
  // to be found. The enclosing savepoint also makes validation atomic for direct callers.
  db.run('SAVEPOINT eh_validate_day');
  try {
    const attempt=(label:string,issue:Omit<DailyDraftIssue,'message'>,write:()=>void):boolean=>{
      db.run('SAVEPOINT eh_validate_row');
      try {write();db.run('RELEASE eh_validate_row');return true;}
      catch(error){
        db.run('ROLLBACK TO eh_validate_row');
        db.run('RELEASE eh_validate_row');
        const message=error instanceof Error?error.message:String(error);
        errors.push(label+': '+message);
        issues.push({...issue,message});
        return false;
      }
    };
    if(markdown!==null){
      deleteDailyRecords(db,date);
      const displayMetrics={...metrics};
      if(metrics)for(const field of DAILY_METRIC_KEYS){
        const valid=attempt('Daily Metrics / '+field,{section:'Daily Metrics',text:field+': '+metrics[field]},()=>{
          applyDailyMetricsEdit(minimalDailyForm(date),date,{[field]:metrics[field]});
          if((field==='mood'||field==='energy'||field==='stress')&&metrics[field].trim()&&Math.abs(Number(metrics[field]))>2)
            throw new Error('Value must be between -2 and 2.');
        });
        if(!valid)displayMetrics[field]='';
      }
      if(metrics&&DAILY_METRIC_KEYS.some(key=>Boolean(metrics[key].trim()))&&(capture||errors.length===0))
        attempt('Daily Metrics',{section:'Daily Metrics'},()=>writeDirectDailyMetrics(db,date,today,{...metrics,...displayMetrics}));
      const sessionRows=stagedDailyRows(markdown,date,'Sessions');
      const visibleOwners:Array<number|undefined>=[];
      for(const row of sessionRows){
        const key='markdown:'+row.ordinal;
        const ok=attempt('Sessions row '+row.ordinal,{section:'Sessions',key,text:row.text},()=>{
          writeDirectDaily(db,{date,today,section:'Sessions',line:row.text,thresholds});
        });
        const id=ok?lastInsertId(db):undefined;
        visibleOwners.push(id);
        if(ok&&capture&&id!==undefined)(previewKeys.Sessions??={})[String(id)]=key;
      }
      const sessionOrder=visibleOwners.filter((id):id is number=>id!==undefined);
      for(const section of DAILY_EDIT_SECTIONS){
        if(section==='Sessions')continue;
        for(const row of stagedDailyRows(markdown,date,section)){
          const key='markdown:'+row.ordinal;
          let line=row.text;
          const ok=attempt(section+' row '+row.ordinal,{section,key,text:row.text},()=>{
            if(section==='Exercise Details'){
              line=remapExerciseOwner(line,ordinal=>{
                const id=visibleOwners[ordinal-1], next=id===undefined?-1:sessionOrder.indexOf(id);
                if(next<0)throw new Error('Fix or select the owning session before validating this exercise.');
                return next+1;
              });
            }
            writeDirectDaily(db,{date,today,section,line,thresholds},section==='Exercise Details'?sessionOrder:undefined);
          });
          if(ok&&capture&&section==='Transactions')(previewKeys.Transactions??={})[String(lastInsertId(db))]=key;
        }
      }
    }else{
      const displayMetrics={...metrics};
      if(metrics)for(const field of DAILY_METRIC_KEYS){
        const valid=attempt('Daily Metrics / '+field,{section:'Daily Metrics',text:field+': '+metrics[field]},()=>{
          applyDailyMetricsEdit(minimalDailyForm(date),date,{[field]:metrics[field]});
          if((field==='mood'||field==='energy'||field==='stress')&&metrics[field].trim()&&Math.abs(Number(metrics[field]))>2)
            throw new Error('Value must be between -2 and 2.');
        });
        if(!valid) displayMetrics[field]='';
      }
      if(metrics&&(capture||errors.length===0))attempt('Daily Metrics',{section:'Daily Metrics'},()=>writeDirectDailyMetrics(db,date,today,capture?{...metrics,...displayMetrics}:metrics));
      const ownerIds=new Map(visible.sections.Sessions.flatMap(row=>row.key.startsWith('draft:')?[]:[[row.key,Number(row.key)] as const]));
      // Release draft-deleted exercise dependencies before applying session edits.
      const rank=(row:DraftRow)=>row.section==='Exercise Details'&&row.line===null?0:row.section==='Sessions'?1:row.section==='Exercise Details'?3:2;
      const ordered=[...drafts].sort((a,b)=>rank(a)-rank(b)||a.id-b.id);
      for(const row of ordered){
        const key=row.baseKey??draftKey(row.id);
        const ordinal=visible.sections[row.section].findIndex(x=>x.key===key)+1;
        const label=row.section+(ordinal?' row '+ordinal:' (remove entry '+key+')');
        const ok=attempt(label,{section:row.section,key,text:row.line??label},()=>{
          let line=row.line;
          let sessionOrder:number[]|undefined;
          if(row.section==='Exercise Details'&&line!==null){
            const visibleOwners=visible.sections.Sessions.map(s=>ownerIds.get(s.key));
            const orderedIds=visibleOwners.filter((id):id is number=>id!==undefined);
            sessionOrder=orderedIds;
            line=remapExerciseOwner(line,ordinal=>{
              const id=visibleOwners[ordinal-1], next=id===undefined?-1:orderedIds.indexOf(id);
              if(next<0)throw new Error('Fix or select the owning session before validating this exercise.');
              return next+1;
            });
          }
          writeDirectDaily(db,{date,today,section:row.section,key:row.baseKey??undefined,line,thresholds},sessionOrder);
        });
        if(ok&&row.section==='Sessions'&&row.line!==null&&row.baseKey===null)ownerIds.set(key,lastInsertId(db));
        if(ok&&capture&&row.line!==null&&(['Sessions','Transactions'] as DailyEditSection[]).includes(row.section)) {
          (previewKeys[row.section] ??= {})[row.baseKey??String(lastInsertId(db))]=key;
        }
        if(!ok&&row.section==='Sessions')ownerIds.delete(key);
      }
      // Old spreadsheets may have written a title into transaction.category
      // instead of the canonical engagement ID. A reviewed day must resolve it.
      const unresolved=queryRows(db,'SELECT t.id FROM transactions t LEFT JOIN engagements e ON CAST(e.id AS TEXT)=CAST(t.category AS TEXT) WHERE t.date=? AND e.id IS NULL ORDER BY t.id',[date]);
      for(const t of unresolved){
        const id=str(t.id);
        if(!drafts.some(row=>row.section==='Transactions'&&row.baseKey===id))
          errors.push('Transactions entry '+id+': resolve the engagement before validating this day.');
      }
    }
    if(capture){
      const value=capture(issues,previewKeys);
      if(!retainProjection)db.run('ROLLBACK TO eh_validate_day');
      db.run('RELEASE eh_validate_day');
      return value;
    }
    if(errors.length)throw new Error(errors.join('\n'));
    recordDailyValidation(db,date);
    db.run('RELEASE eh_validate_day');
  }catch(error){
    db.run('ROLLBACK TO eh_validate_day');
    db.run('RELEASE eh_validate_day');
    throw error;
  }
}

export interface DirectDailyEdit {
  date:string; today:string; section:DailyEditSection; key?:string; line:string|null;
  thresholds:NutritionThresholds;
}
export function writeDirectDailyMetrics(db:Database,date:string,today:string,values:DailyMetricValues):void {
  validateDate(date,today);
  const validated=applyDailyMetricsEdit(minimalDailyForm(date),date,values);
  const body=dailyFormBody(validated,date);
  if(!body)throw new Error('Metrics are missing.');
  db.run(`INSERT INTO daily_metrics(date,mood,energy,stress,weight_kg,notes) VALUES(?,?,?,?,?,?)
    ON CONFLICT(date) DO UPDATE SET mood=excluded.mood,energy=excluded.energy,stress=excluded.stress,weight_kg=excluded.weight_kg,notes=excluded.notes`,
    [date,...DAILY_METRIC_KEYS.map(key=>key==='notes'?(values[key].trim()||null):values[key].trim()?Number(values[key]):null)]);
}
function validateDate(date:string,today:string):void { requireIsoDate(date,'Date'); if(date>today)throw new Error('Log actual entries for today or an earlier date.'); }

export function writeDirectDaily(db:Database,edit:DirectDailyEdit,sessionOrder?:readonly number[]):void {
  const {date,today,section,key,line,thresholds}=edit;
  validateDate(date,today);
  const ctx=readDirectDaily(db,date,false);
  const owners=sessionOrder?.map(id=>ctx.sessions.find(s=>s.id===id))??ctx.sessions;
  const sessionRows=sessionOrder?.map(id=>ctx.sections.Sessions.find(row=>Number(row.key)===id))??ctx.sections.Sessions;
  if(key!==undefined&&!ctx.sections[section].some(row=>row.key===key))throw new Error('The saved entry is no longer available.');
  if(line===null&&key===undefined)throw new Error('Select an entry first.');
  const id=key===undefined?null:Number(key);
  const one=line===null?null:applyDailyRowEdit(minimalDailyForm(date),date,{section,line});
  const errors:string[]=[];
  db.run('INSERT INTO daily_metrics(date) VALUES(?) ON CONFLICT(date) DO NOTHING',[date]);
  if(section==='Commitments'){
    const next=line===null?undefined:parseConfirmations(db,[line],date)[0];
    if(key!==undefined){
      const colon=key.indexOf(':');
      db.run('DELETE FROM commitment_confirmations WHERE commitment_id=? AND date=? AND time=?',[Number(key.slice(0,colon)),date,key.slice(colon+1)]);
    }
    if(next)db.run('INSERT INTO commitment_confirmations(commitment_id,date,time) VALUES(?,?,?)',[next.id,date,next.time]);
    return;
  }
  if(section==='Medication'||section==='Symptoms'){
    const health=one?inspectDailyHealth(db,dailyFormBody(one,date)):null;
    const table=section==='Medication'?'medication_intakes':'symptom_entries';
    const ordinal=Number(queryRows(db,`SELECT COALESCE(MAX(source_ordinal),-1)+1 AS n FROM ${table} WHERE date=?`,[date])[0].n);
    // First observations need their daily_health foreign-key parent before insertion.
    db.run(`INSERT INTO daily_health(date,medication_state,symptoms_state) VALUES(?,'unrecorded','unrecorded') ON CONFLICT(date) DO NOTHING`,[date]);
    if(line===null)db.run(`DELETE FROM ${table} WHERE id=? AND date=?`,[id,date]);
    else if(section==='Medication'){
      const h=health?.intakes[0];if(!h)throw new Error('Enter one medication intake.');
      if(id===null)db.run('INSERT INTO medication_intakes(date,time,medication_id,amount,unit_at_time,notes,source_ordinal) VALUES(?,?,?,?,?,?,?)',[date,h.time,h.medicationId,h.amount,h.unit,h.notes,ordinal]);
      else db.run('UPDATE medication_intakes SET time=?,medication_id=?,amount=?,unit_at_time=?,notes=? WHERE id=? AND date=?',[h.time,h.medicationId,h.amount,h.unit,h.notes,id,date]);
    }else{
      const h=health?.occurrences[0];if(!h)throw new Error('Enter one symptom.');
      if(id===null)db.run('INSERT INTO symptom_entries(date,time,symptom_id,notes,source_ordinal) VALUES(?,?,?,?,?)',[date,h.time,h.symptomId,h.notes,ordinal]);
      else db.run('UPDATE symptom_entries SET time=?,symptom_id=?,notes=? WHERE id=? AND date=?',[h.time,h.symptomId,h.notes,id,date]);
    }
    const col=section==='Medication'?'medication_state':'symptoms_state';
    db.run(`UPDATE daily_health SET ${col}=CASE WHEN EXISTS(SELECT 1 FROM ${table} WHERE date=?) THEN 'recorded' ELSE 'unrecorded' END WHERE date=?`,[date,date]);
    return;
  }
  if(section==='Sessions'&&line===null){
    if(sessionDeletionBlocked(db,id))
      throw new Error('Move or remove the workout details or milestones before deleting this session.');
    db.run('DELETE FROM sessions WHERE id=? AND date=?',[id,date]);return;
  }
  if(section==='Transactions'&&line===null){db.run('DELETE FROM transactions WHERE id=? AND date=?',[id,date]);return;}
  if(section==='Exercise Details'&&line===null){
    db.run('DELETE FROM exercise_sets WHERE session_exercise_id=?',[id]);db.run('DELETE FROM session_exercises WHERE id=?',[id]);return;
  }
  let source=one;
  if(source&&(section==='Exercise Details'||section==='Milestones'))for(const [index,s] of sessionRows.entries())source=applyDailyRowEdit(source,date,{section:'Sessions',line:s?.text??('00:00-00:01 | | Pending invalid session '+(index+1))});
  const parsed=source?parseDaily(db,source,date,thresholds,errors):null;
  if(parsed)validateFacts(db,parsed,errors,[]);
  if(errors.length)throw new Error(errors.join('\n'));
  if(isMeal(section)){
    const type:MealType=sectionsByMeal[section];
    if(line===null)db.run('DELETE FROM daily_meals WHERE id=? AND day=?',[id,date]);
    else{
      const item=parsed?.mealInspection.meals.find(m=>m.type===type)?.items[0];
      if(!item)throw new Error('Enter one food and its weight.');
      db.run('INSERT INTO meal_events(day,meal_type,is_leisure) VALUES(?,?,0) ON CONFLICT(day,meal_type) DO NOTHING',[date,type]);
      const event=Number(queryRows(db,'SELECT id FROM meal_events WHERE day=? AND meal_type=? COLLATE NOCASE',[date,type])[0].id);
      const values=[item.food,item.foodId,item.amountG,item.caloriesKcal,item.proteinG,item.carbsG,item.fatG,item.saltG,item.fiberG,item.cholesterolMg];
      if(id===null)db.run(`INSERT INTO daily_meals(day,meal_event_id,item_ordinal,food,food_id,amount_g,calories,protein_g,carbs_g,fat_g,salt_g,fiber_g,cholesterol_mg)
        VALUES(?,?,(SELECT COALESCE(MAX(item_ordinal),0)+1 FROM daily_meals WHERE meal_event_id=?),?,?,?,?,?,?,?,?,?,?)`,[date,event,event,...values]);
      else db.run(`UPDATE daily_meals SET food=?,food_id=?,amount_g=?,calories=?,protein_g=?,carbs_g=?,fat_g=?,salt_g=?,fiber_g=?,cholesterol_mg=?
        WHERE id=? AND day=?`,[...values,id,date]);
    }
    const stats=queryRows(db,'SELECT SUM(calories) AS c,SUM(protein_g) AS p FROM daily_meals WHERE day=?',[date])[0];
    const old=queryRows(db,'SELECT daily_metrics_calories_kcal FROM daily_meal_assessments WHERE day=?',[date])[0];
    const prior=typeof old?.daily_metrics_calories_kcal==='number'?old.daily_metrics_calories_kcal:null;
    const calories=stats.c==null?prior:prior==null?Number(stats.c):Math.max(Number(stats.c),prior);
    const source=prior!=null?(stats.c==null?'daily_metrics':'higher_of_both'):stats.c==null?'missing':'meal_items';
    db.run(`INSERT INTO daily_meal_assessments(day,daily_calorie_limit_kcal,minimum_protein_g,daily_calories_kcal,daily_metrics_calories_kcal,meal_items_calories_kcal,daily_calorie_source,protein_g)
      VALUES(?,?,?,?,?,COALESCE(?,0),?,?) ON CONFLICT(day) DO UPDATE SET daily_calories_kcal=excluded.daily_calories_kcal,meal_items_calories_kcal=excluded.meal_items_calories_kcal,daily_calorie_source=excluded.daily_calorie_source,protein_g=excluded.protein_g`,
      [date,thresholds.dailyCalorieLimitKcal,thresholds.minimumProteinG,calories,prior,stats.c,source,stats.p]);
    db.run('INSERT INTO daily_metrics(date,calories,protein_g) VALUES(?,?,?) ON CONFLICT(date) DO UPDATE SET calories=excluded.calories,protein_g=excluded.protein_g',[date,calories,stats.p]);return;
  }
  if(section==='Sessions'){
    const s=parsed?.sessions[0];
    if(!s?.resolvedEngagement||!s.parsedInterval)throw new Error('Enter one valid session.');
    const vars=[s.resolvedEngagement.id,s.parsedInterval.start,s.parsedInterval.end,s.parsedInterval.durationMinutes,s.sessionType?.id??null,s.notes||null];
    if(id===null)db.run('INSERT INTO sessions(engagement_id,start_time,end_time,duration_minutes,session_type_id,notes,date) VALUES(?,?,?,?,?,?,?)',[...vars,date]);
    else db.run('UPDATE sessions SET engagement_id=?,start_time=?,end_time=?,duration_minutes=?,session_type_id=?,notes=? WHERE id=? AND date=?',[...vars,id,date]);
  }else if(section==='Transactions'){
    const t=parsed?.transactions[0];
    if(!t?.resolvedAccount||!t.resolvedEngagement||t.amount===null)throw new Error('Enter one valid transaction.');
    const vars=[t.resolvedAccount.id,t.amount,t.resolvedEngagement.id,t.description||null];
    if(id===null)db.run('INSERT INTO transactions(account_id,amount,category,description,date) VALUES(?,?,?,?,?)',[...vars,date]);
    else db.run('UPDATE transactions SET account_id=?,amount=?,category=?,description=? WHERE id=? AND date=?',[...vars,id,date]);
  }else if(section==='Milestones'){
    // Used by the disposable draft projection. Normal edits use full Markdown.
    if(id!==null||line===null)throw new Error('Edit milestones through the Daily Form.');
    const m=parsed?.milestones[0];
    const owner=typeof m?.sessionIndex==='number'?owners[m.sessionIndex]:undefined;
    if(!m?.resolvedEngagement||!owner||!m.milestone.trim()||!m.metric.trim()||!m.value.trim())throw new Error('Enter a milestone, metric, value and valid owner session.');
    const existing=queryRows(db,'SELECT id,session_id FROM engagement_milestones WHERE engagement_id=? AND name=? COLLATE NOCASE',[m.resolvedEngagement.id,m.milestone]);
    if(existing.length>1||(existing[0]&&Number(existing[0].session_id)!==owner.id))throw new Error('The milestone is already linked to another session.');
    if(!existing.length)db.run('INSERT INTO engagement_milestones(engagement_id,name,date,session_id) VALUES(?,?,?,?)',[m.resolvedEngagement.id,m.milestone,date,owner.id]);
    const milestoneId=existing.length?Number(existing[0].id):lastInsertId(db);
    db.run('INSERT INTO engagement_measurements(milestone_id,metric_name,metric_value,measurement_date) VALUES(?,?,?,?)',[milestoneId,m.metric,m.value,date]);
  }else if(section==='Exercise Details'){
    const e=parsed?.exercises[0];
    const owner=typeof e?.sessionIndex==='number'?owners[e.sessionIndex]:undefined;
    if(!e?.resolvedExercise||!owner)throw new Error('Choose a valid workout session.');
    if(e.notes&&!hasTableColumns(db,'session_exercises',['notes']))throw new Error('Update the database schema before saving workout notes.');
    let sessionExerciseId=id;
    if(id===null){
      db.run('INSERT INTO session_exercises(session_id,exercise_id,order_index) VALUES(?,?,(SELECT COALESCE(MAX(order_index),0)+1 FROM session_exercises WHERE session_id=?))',[owner.id,e.resolvedExercise.id,owner.id]);
      sessionExerciseId=lastInsertId(db);
    }else{
      db.run('UPDATE session_exercises SET session_id=?,exercise_id=? WHERE id=?',[owner.id,e.resolvedExercise.id,id]);
      db.run('DELETE FROM exercise_sets WHERE session_exercise_id=?',[id]);
    }
    if(hasTableColumns(db,'session_exercises',['notes']))db.run('UPDATE session_exercises SET notes=? WHERE id=?',[e.notes||null,sessionExerciseId]);
    for(const [index,s] of e.sets.entries())db.run(`INSERT INTO exercise_sets(session_exercise_id,set_number,weight,reps,distance,duration_minutes,pain_level,duration_seconds,notes)
      VALUES(?,?,?,?,?,?,?,?,?)`,[sessionExerciseId,index+1,s.weight,s.reps,s.distance,s.duration_minutes,s.pain_level,s.duration_seconds,'notes' in s&&typeof s.notes==='string'?s.notes:null]);
  }
}
