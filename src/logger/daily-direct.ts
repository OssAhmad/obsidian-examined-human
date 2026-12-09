import type { Database, SqlValue } from 'sql.js';
import { queryRows, requireIsoDate, lastInsertId, assertSchemaV1 } from './database-utils.ts';
import { hasTableColumns } from '../read-models/sql.ts';
import { dailyFormBody, parseDaily } from './daily/parse.ts';
import { validateFacts } from './daily/resolve.ts';
import { minimalDailyForm, applyDailyRowEdit, applyDailyMetricsEdit, DAILY_METRIC_KEYS, type DailyEditSection, type DailyMetricValues } from './daily-row-edit.ts';
import { inspectDailyHealth } from './daily-health.ts';
import { parseConfirmations } from '../commitments/manual.ts';
import type { MealType, NutritionThresholds } from './meals.ts';

export interface DirectDailyRow { key: string; text: string }
export interface DirectDailyContext {
  sections: Record<DailyEditSection, DirectDailyRow[]>;
  metrics: DailyMetricValues;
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
  if(set.reps != null)return (set.weight == null?'BW':str(set.weight))+'x'+str(set.reps);
  return [set.duration_minutes==null?'':str(set.duration_minutes)+'min',set.distance==null?'':str(set.distance)+'km'].filter(Boolean).join(', ');
}
function addRow(rows: DirectDailyRow[], key: SqlValue, text: string) { rows.push({key:String(key),text}); }

export function readDirectDaily(db:Database,date:string):DirectDailyContext {
  requireIsoDate(date,'Date'); assertSchemaV1(db);
  const sections: DirectDailyContext['sections']={Sessions:[],Transactions:[],Breakfast:[],Lunch:[],Dinner:[],Snacks:[],'Exercise Details':[],Medication:[],Symptoms:[],Commitments:[]};
  const source=queryRows(db,'SELECT mood,energy,stress,weight_kg,notes FROM daily_metrics WHERE date=?',[date])[0];
  const metrics={mood:str(source?.mood),energy:str(source?.energy),stress:str(source?.stress),weight_kg:str(source?.weight_kg),notes:str(source?.notes)};
  const sessions=queryRows(db,`SELECT s.id,s.start_time,s.end_time,s.notes,t.code,e.name FROM sessions s JOIN engagements e ON e.id=s.engagement_id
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
    const sets=queryRows(db,'SELECT weight,reps,duration_minutes,distance,notes FROM exercise_sets WHERE session_exercise_id=? ORDER BY set_number,id',[e.id]);
    const setNotes=sets.map(s=>s.notes==null?null:String(s.notes));
    const note=(v:unknown)=>JSON.stringify(v).replace(/\|/g,'\\u007c');
    const text=rowText(e.name,'['+sets.map(setText).filter(Boolean).join(', ')+']',
      e.notes==null?'':'note-json: '+note(e.notes),'session: #'+(sessions.findIndex(s=>s.id===Number(e.session_id))+1));
    addRow(sections['Exercise Details'],e.id,text+(setNotes.some(n=>n!==null)?' | set-notes: '+note(setNotes):''));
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
  return {sections,metrics,sessions};
}

export function exportDirectDaily(db:Database,date:string):string {
  const snapshot=readDirectDaily(db,date);
  for(const [table,column] of [['sessions','notes'],['transactions','description'],['medication_intakes','notes'],['symptom_entries','notes']] as const){
    if(hasTableColumns(db,table,[column,'date'])&&queryRows(db, `SELECT 1 FROM ${table} WHERE date=? AND (instr(${column},'|')>0 OR instr(${column},char(10))>0 OR instr(${column},char(13))>0) LIMIT 1`,[date]).length)
      throw new Error('This day contains multiline or pipe-delimited notes the Daily Form cannot preserve.');
  }
  const legacyMeals=queryRows(db,'SELECT 1 FROM daily_meals WHERE day=? AND (meal_event_id IS NULL OR food_id IS NULL OR amount_g IS NULL) LIMIT 1',[date]);
  if(legacyMeals.length)throw new Error('This day contains legacy meal records without a meal, catalog food, or amount. A full Daily Form would omit them.');
  const legacySets=queryRows(db,`SELECT 1 FROM exercise_sets x JOIN session_exercises e ON e.id=x.session_exercise_id JOIN sessions s ON s.id=e.session_id
    WHERE s.date=? AND (x.pain_level IS NOT NULL OR x.duration_seconds IS NOT NULL OR (x.reps IS NULL AND x.duration_minutes IS NULL AND x.distance IS NULL)) LIMIT 1`,[date]);
  if(legacySets.length)throw new Error('This day contains legacy exercise measurements the Markdown format cannot preserve.');
  let result=applyDailyMetricsEdit(minimalDailyForm(date),date,snapshot.metrics);
  for(const section of Object.keys(snapshot.sections) as DailyEditSection[])
    for(const entry of snapshot.sections[section])result=applyDailyRowEdit(result,date,{section,line:entry.text});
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
  for(const row of queryRows(db,`SELECT e.name,m.name milestone,n.metric_name,n.metric_value,s.start_time,s.end_time
    FROM engagement_measurements n JOIN engagement_milestones m ON m.id=n.milestone_id JOIN sessions s ON s.id=m.session_id
    JOIN engagements e ON e.id=m.engagement_id WHERE n.measurement_date=? AND s.date=? ORDER BY n.id`,[date,date])){
    result=result.replace('##### Milestones\nENTRIES:\n','##### Milestones\nENTRIES:\n'+rowText(row.name,row.milestone,row.metric_name,row.metric_value,str(row.start_time)+'-'+str(row.end_time))+'\n');
  }
  return result.replace(/^---\nEH form: unimported\n---\n\n/,'');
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

export function writeDirectDaily(db:Database,edit:DirectDailyEdit):void {
  const {date,today,section,key,line,thresholds}=edit;
  validateDate(date,today);
  const ctx=readDirectDaily(db,date);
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
    db.run(`INSERT INTO daily_health(date,medication_state,symptoms_state) VALUES(?,'unrecorded','unrecorded') ON CONFLICT(date) DO NOTHING`,[date]);
    db.run(`UPDATE daily_health SET ${col}=CASE WHEN EXISTS(SELECT 1 FROM ${table} WHERE date=?) THEN 'recorded' ELSE 'unrecorded' END WHERE date=?`,[date,date]);
    return;
  }
  if(section==='Sessions'&&line===null){
    if(queryRows(db,'SELECT 1 FROM session_exercises WHERE session_id=? UNION ALL SELECT 1 FROM engagement_milestones WHERE session_id=? LIMIT 1',[id,id]).length)
      throw new Error('Move or remove the workout details or milestones before deleting this session.');
    db.run('DELETE FROM sessions WHERE id=? AND date=?',[id,date]);return;
  }
  if(section==='Transactions'&&line===null){db.run('DELETE FROM transactions WHERE id=? AND date=?',[id,date]);return;}
  if(section==='Exercise Details'&&line===null){
    db.run('DELETE FROM exercise_sets WHERE session_exercise_id=?',[id]);db.run('DELETE FROM session_exercises WHERE id=?',[id]);return;
  }
  let source=one;
  if(source&&section==='Exercise Details')for(const s of ctx.sections.Sessions)source=applyDailyRowEdit(source,date,{section:'Sessions',line:s.text});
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
  }else if(section==='Exercise Details'){
    const e=parsed?.exercises[0];
    const owner=typeof e?.sessionIndex==='number'?ctx.sessions[e.sessionIndex]:undefined;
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
