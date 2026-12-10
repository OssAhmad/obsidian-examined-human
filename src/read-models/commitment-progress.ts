import type { Database } from 'sql.js';
import { exerciseSetValue } from '../commitments/exercise-evidence.ts';
import { hasTableColumns, queryRows } from './sql.ts';
import { queryCommitmentOccurrences } from './commitment-occurrences.ts';
import { canonicalDayDates, evaluate, rate, type Evidence } from '../commitments/evaluation.ts';
import { compareValue } from '../commitments/conditions.ts';
import { importedSessionObservations, measureSessionEvidence, type SessionObservation } from '../commitments/session-evidence.ts';
import { parseConfirmations, type Confirmation } from '../commitments/manual.ts';
import { stagedDailyRows } from '../logger/daily-row-edit.ts';
import { dailyFormSections, entryLines, findEhForm } from '../forms/form-document.ts';
import { reviewDailySessions } from '../logger/daily/resolve.ts';
import { reviewDailyNote, type DailyInspection } from '../logger/daily-note.ts';
import { inputTimeMinutes } from '../domain/time.ts';
import { normalizeValuationUnit } from '../domain/valuation.ts';
import type { PendingDailySources } from '../forms/pending-daily-sources.ts';
import { addIsoDays } from '../domain/date.ts';
import { type ServingEvidenceRow } from '../commitments/evidence-details.ts';
import { sessionDraftOverlays, type SessionDraftOverlay } from './session-draft-evidence.ts';
import { captureSqlDraftProjection, projectCommitmentEvidence, type CommitmentDraftProjectionOptions } from './daily-commitment-projection.ts';

export interface ProvisionalProgress { evidence: Evidence[]; passed: boolean; draft: boolean; warning?: string; manualDates?:string[] }
export type CommitmentRecord = Omit<ReturnType<typeof queryCommitmentOccurrences>[number],'outcomes'> & {
  scopeNames: string[];
  heatmapOutcomes?: Array<ReturnType<typeof queryCommitmentOccurrences>[number]['outcomes'][number] & { selected:boolean }>;
  outcomes: Array<ReturnType<typeof queryCommitmentOccurrences>[number]['outcomes'][number] & { progress?: ProvisionalProgress }>;
};
const FACT_COLUMNS: Record<string,string> = {'nutrition.calories':'calories','nutrition.protein':'protein_g',
  'nutrition.carbs':'carbs_g','nutrition.fat':'fat_g','nutrition.salt':'salt_g','nutrition.fiber':'fiber_g','nutrition.cholesterol':'cholesterol_mg'};

export interface CommitmentPortfolioDraftPlan {
  records: Array<Omit<ReturnType<typeof queryCommitmentOccurrences>[number], 'outcomes'> & {
    heatmapOutcomes?: Array<ReturnType<typeof queryCommitmentOccurrences>[number]['outcomes'][number] & { selected: boolean }>;
    outcomes: Array<ReturnType<typeof queryCommitmentOccurrences>[number]['outcomes'][number] & {reopened?:boolean}>;
  }>;
  earliest: string;
  imported: Set<string>;
  neededDates: Set<string>;
  hasOpen: boolean;
}

export function planCommitmentPortfolioDraftDates(
  db: Database,
  from: string,
  through: string,
  today: string,
  includeHistory = false,
  commitmentId?: number,
): CommitmentPortfolioDraftPlan {
  const historyFrom = addIsoDays(through, -384);
  const scanStart = includeHistory && historyFrom < from ? historyFrom : from;
  const scanEnd = through < today ? through : today;
  const reopenedDates = scanStart <= scanEnd &&
    hasTableColumns(db, 'eh_daily_review', ['date', 'validated', 'draft_metrics', 'draft_markdown'])
    ? (() => {
      const hasDraftRows = hasTableColumns(db, 'eh_daily_draft_rows', ['date', 'id']);
      const rowsClause = hasDraftRows ? ' OR EXISTS(SELECT 1 FROM eh_daily_draft_rows d WHERE d.date=r.date)' : '';
      return queryRows(db, `
        SELECT r.date FROM eh_daily_review r
        WHERE r.date BETWEEN ? AND ? AND r.validated=0 AND
          (r.draft_metrics IS NOT NULL OR r.draft_markdown IS NOT NULL${rowsClause})`, [scanStart, scanEnd])
        .map(row => String(row.date));
    })()
    : [];
  const hasReopened = (start: string, end: string) => reopenedDates.some(date => start <= date && date <= end);
  const records = queryCommitmentOccurrences(db, scanStart, through, today, undefined, commitmentId)
    .map(record => ({
      ...record,
      heatmapOutcomes: includeHistory ? record.outcomes.filter(o => o.end >= historyFrom).map(o => ({ ...o, selected: o.start <= through && o.end >= from })) : undefined,
      outcomes: record.outcomes.filter(o => o.start <= through && o.end >= from).map(o => o.recorded && hasReopened(o.start, o.end)
        ? { ...o, state: 'open' as const, reopened: true, recorded: false, evidence: null }
        : { ...o, reopened: false }),
    }));
  const open = records.flatMap(r => r.outcomes.filter(o => o.state === 'open'));
  if (!open.length) {
    return { records, earliest: today, imported: new Set(), neededDates: new Set(), hasOpen: false };
  }
  const earliest = open.map(o => o.start).sort()[0] ?? today;
  const imported = canonicalDayDates(db,earliest,today);
  const neededDates = new Set<string>();
  for (const outcome of open) {
    const cap = outcome.end < today ? outcome.end : today;
    for (let date = outcome.start; date <= cap; date = addIsoDays(date, 1)) {
      if (!imported.has(date)) neededDates.add(date);
    }
  }
  return { records, earliest, imported, neededDates, hasOpen: true };
}

/** Manual drafts overlay just the affected dates, without writing results or
 * counting unrelated database drafts as evidence. */
function manualDraftOverrides(db:Database,start:string,end:string,canonical:ReadonlyMap<string,Confirmation[]>){
  const overrides=new Map<string,{rows:Confirmation[];affected:Set<number>}>();
  if(!hasTableColumns(db,'eh_daily_review',['date','draft_markdown'])||!hasTableColumns(db,'eh_daily_draft_rows',['date','section','base_key','line']))return overrides;
  const changes=queryRows(db,"SELECT date,base_key,line FROM eh_daily_draft_rows WHERE section='Commitments' AND date BETWEEN ? AND ? ORDER BY date,id",[start,end]);
  const full=queryRows(db,'SELECT date,draft_markdown FROM eh_daily_review WHERE draft_markdown IS NOT NULL AND date BETWEEN ? AND ?',[start,end]);
  const byDate=new Map<string,typeof changes>();
  for(const row of changes){const date=String(row.date),group=byDate.get(date)??[];group.push(row);byDate.set(date,group);}
  for(const [date,group] of byDate){
    const kept=new Map((canonical.get(date)??[]).map(row=>[row.id+':'+row.time,row]));
    const affected=new Set<number>();
    for(const row of group){
      if(row.base_key!=null){const key=String(row.base_key);const prior=kept.get(key);if(prior)affected.add(prior.id);kept.delete(key);}
      if(typeof row.line==='string')for(const next of parseConfirmations(db,[row.line],date,()=>{})){
        kept.set(next.id+':'+next.time,next);affected.add(next.id);
      }
    }
    overrides.set(date,{rows:[...kept.values()],affected});
  }
  for(const source of full){
    const date=String(source.date);
    try{
      const rows=parseConfirmations(db,stagedDailyRows(String(source.draft_markdown),date,'Commitments').map(row=>row.text),date,()=>{});
      overrides.set(date,{rows,affected:new Set([...(canonical.get(date)??[]),...rows].map(row=>row.id))});
    }catch{ /* Unreadable legacy markup cannot replace valid confirmations. */ }
  }
  return overrides;
}

/** Closed outcomes are never evaluated by this read model. Only open
 * occurrences receive a provisional observation; future staged rows do not
 * constitute progress before their date. */
export function queryCommitmentPortfolio(
  db: Database,
  from: string,
  through: string,
  today: string,
  pending: PendingDailySources = new Map(),
  reference = 'USD',
  includeHistory = false,
  commitmentId?: number,
  precomputedPlan?: CommitmentPortfolioDraftPlan,
  projectionOptions?: CommitmentDraftProjectionOptions,
): CommitmentRecord[] {
  const plan = precomputedPlan ?? planCommitmentPortfolioDraftDates(db, from, through, today, includeHistory, commitmentId);
  const { records, earliest, imported, hasOpen } = plan;
  if(!records.length)return [];
  const names=new Map(queryRows(db,'SELECT id,name FROM engagements').map(row=>[Number(row.id),String(row.name)]));
  const ids=new Map([...names].map(([id,name])=>[name,id]));
  const stored = hasOpen ? importedSessionObservations(db, { start: earliest, end: today }, imported) : [];
  const sessionOverlays = hasOpen ? sessionDraftOverlays(db,earliest,today,stored) : new Map<string,SessionDraftOverlay>();
  const activity: SessionObservation[] = stored.filter(row=>!sessionOverlays.has(row.date));
  const changedSessions: SessionObservation[] = [];
  for(const overlay of sessionOverlays.values()){
    activity.push(...overlay.rows);
    changedSessions.push(...overlay.touched);
  }
  const hasOpenSql=records.some(record=>record.condition.kind==='sql'&&record.outcomes.some(outcome=>outcome.state==='open'));
  const needsProjection=hasOpenSql||records.some(record=>record.domains.some(domain=>['daily','nutrition','finance','exercise','health','milestones'].includes(domain)));
  const {markdown,directDates,projection}=hasOpen?projectCommitmentEvidence(db,earliest,today,needsProjection?projectionOptions:undefined):
    {markdown:new Map<string,string>(),directDates:new Set<string>(),projection:null};
  try{
  const draft=new Map<string,{review:DailyInspection|null;confirmations:ReturnType<typeof parseConfirmations>}>();
  const canonicalManual=new Map<string,Confirmation[]>();
  if(hasOpen)for(const row of queryRows(db,'SELECT date,commitment_id,time FROM commitment_confirmations WHERE date BETWEEN ? AND ?',[earliest,today])){
    const date=String(row.date),list=canonicalManual.get(date)??[];
    list.push({id:Number(row.commitment_id),time:String(row.time)});canonicalManual.set(date,list);
  }
  const dbManual=hasOpen?manualDraftOverrides(db,earliest,today,canonicalManual):new Map<string,{rows:Confirmation[];affected:Set<number>}>();
  if (hasOpen) {
    for(const [date,text] of new Map([...pending,...markdown])) {
      if(!text||date<earliest||date>today||(!markdown.has(date)&&(imported.has(date)||directDates.has(date))))continue;
      try {
        const form=findEhForm(text,'daily');
        if(!form)continue;
        const sections=dailyFormSections(form.body,[]);
        const confirmations=parseConfirmations(db,entryLines(sections.get('commitments')?.content??''),date,()=>{});
        const review=reviewDailyNote(db,{noteDate:date,todayDate:today,fileName:date+'.md',filePath:date+'.md',
          sourceText:text,nutritionThresholds:projectionOptions?.thresholds??{mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0},
          sleepDayBoundaryHour:projectionOptions?.sleepBoundary,valuationReferenceUnit:reference});
        if (!review) continue;
        draft.set(date,{review,confirmations});
        if (!sessionOverlays.has(date)) for (const event of reviewDailySessions(db, date, text)) {
          const engagement = ids.get(event.engagementName);
          if (engagement != null) activity.push({ id: event.id, date, engagement, engagementName: event.engagementName, start: event.startMinutes, end: event.endMinutes, sessionType: event.sessionType || null });
        }
      } catch { /* A malformed/unavailable form never counts as evidence. */ }
    }
  }
  const result=records.map(record=>({...record,scopeNames:record.scopeIds.map(id=>names.get(id)??'#'+id),outcomes:record.outcomes.map(outcome=>{
    if(outcome.state!=='open'||record.condition.kind==='sql')return outcome;
    try {
      const excludeDates=new Set([...markdown.keys()].filter(date=>draft.has(date)));
      const cutoff={through:outcome.end<today?outcome.end:today,excludeDates};
      const canonical=evaluate(db,record,outcome,reference,undefined,cutoff);
      const effective=projection?evaluate(projection,record,outcome,reference,undefined,cutoff):canonical;
      let hasDraft=Boolean(outcome.reopened);
      const manualDays=new Map<string,Confirmation[]>();
      for(const date of new Set([...canonicalManual.keys(),...draft.keys(),...dbManual.keys()])){
        if(date<outcome.start||date>outcome.end)continue;
        const overlay=dbManual.get(date);
        if(overlay?.affected.has(record.id))hasDraft=true;
        if(!overlay&&draft.get(date)?.confirmations.some(row=>row.id===record.id))hasDraft=true;
        manualDays.set(date,overlay?.rows??(imported.has(date)?canonicalManual.get(date):draft.get(date)?.confirmations)??[]);
      }
      const evidence=effective.evidence.map((item,index)=>{
        const p=item.predicate;
        if(p.kind==='sql')return item;
        let value=item.value;
        const servings = item.servings ? [...item.servings] : undefined;
        const contributions={...item.contributions};
        const before=canonical.evidence[index];
        if(before&&JSON.stringify(item)!==JSON.stringify(before))hasDraft=true;
        const inWindow=(time:string)=>{const n=inputTimeMinutes(time);return n!=null&&(!('window' in p)||!p.window||n>=p.window.start&&n<p.window.end);};
        if(p.kind==='duration'||p.kind==='count'||p.kind==='distinct_days'){
          const scope = new Set(record.scopeIds);
          const measured = measureSessionEvidence(activity, scope, outcome, p);
          hasDraft ||= measured.sessions.some(row => row.id.startsWith('pending:')) ||
            measureSessionEvidence(changedSessions, scope, outcome, p).dates.size > 0;
          const needsCoverage = (p.sessionType != null || p.scope === 'all') && p.compare !== '>=' && p.compare !== '>';
          let covered = true;
          if (needsCoverage) {
            for (let date = outcome.start; date <= outcome.end && date <= today; date = addIsoDays(date, 1)) {
              if (imported.has(date)) continue;
              const savedDraft=sessionOverlays.get(date);
              if(savedDraft?savedDraft.complete:draft.has(date))hasDraft=true;
              else { covered = false; break; }
            }
          }
          return { predicate: p, value: measured.value, passed: covered && compareValue(measured.value, p.compare, p.target), sessions: measured.sessions,
            ...(Object.keys(measured.contributions).length ? { contributions: measured.contributions } : {}) };
        }else if(p.kind==='manual'){
          value=[...manualDays.values()].flat().filter(c=>c.id===record.id&&inWindow(c.time)).length;
        }else for(const [date,entry] of draft){
          if(date<outcome.start||date>outcome.end)continue;
          const review=entry.review?.preview;
          if(p.kind==='milestone'&&review){
            const matched=(review.milestones??[]).filter(m=>record.scopeIds.includes(m.engagementId)&&m.name.toLowerCase()===p.name.toLowerCase());
            value+=new Set(matched.map(m=>m.engagementId)).size;
            hasDraft||=matched.length>0;
          }else if(p.kind==='medication'&&review?.health){
            const count=review.health.intakes.filter(i=>(p.catalogId!=null?i.medicationId===p.catalogId:i.name.toLowerCase()===p.name.toLowerCase())&&inWindow(i.time)).length;
            value+=count;hasDraft||=count>0;
          }else if(p.kind==='exercise'&&review){
            for(const row of review.exercises){
              if(row.engagementId==null||!record.scopeIds.includes(row.engagementId)||(p.exerciseId!=null
                ? row.exerciseId!==p.exerciseId : p.exercise!=null&&row.exercise.toLowerCase()!==p.exercise.toLowerCase()))continue;
              const amount=row.sets.reduce((sum,set)=>sum+exerciseSetValue(p.metric,set),0);
              if(!amount)continue;
              value+=amount;
              contributions[row.engagementId]=(contributions[row.engagementId]??0)+amount;
              hasDraft=true;
            }
          }else if(p.kind==='money'&&review){
            for(const row of review.transactions){
              if(row.engagement_id==null||!record.scopeIds.includes(row.engagement_id)||typeof row.amount!=='number'||!row.currency||row.currency==='Unspecified')continue;
              if(p.direction==='outflow'&&row.amount>0||p.direction==='inflow'&&row.amount<0)continue;
              const currency=normalizeValuationUnit(row.currency);
              const conversion=(unit:string)=>unit===normalizeValuationUnit(reference)?1:
                review.valuationRates.find(r=>normalizeValuationUnit(r.unit)===unit)?.value??rate(db,unit,date,reference,date);
              try {
                const amount=(p.direction==='outflow'?-row.amount:row.amount)*(currency===p.currency?1:conversion(currency)/conversion(p.currency));
                value+=amount;
                contributions[row.engagement_id]=(contributions[row.engagement_id]??0)+amount;
                hasDraft=true;
              }catch { /* Missing conversion cannot become evidence. */ }
            }
          }else if(p.kind==='fact'&&review){
            const column=FACT_COLUMNS[p.field]??p.field.slice(6);
            if (servings && p.field.startsWith('nutrition.')) review.meals.forEach((row, i) => {
              const amount = (row as unknown as Record<string, unknown>)[column];
              if (typeof amount !== 'number' || !Number.isFinite(amount)) return;
              const serving: ServingEvidenceRow = { id: 'draft:' + date + ':' + i, date, food: row.food,
                meal: row.meal_type, grams: row.amount_g, value: amount };
              servings.push(serving);
            });
            if(p.kind==='fact'&&review&&p.field.startsWith('nutrition.')&&!['nutrition.calories','nutrition.protein'].includes(p.field)){
              const values=review.meals.map(row=>(row as unknown as Record<string,unknown>)[column]).filter((v):v is number=>typeof v==='number'&&Number.isFinite(v));
              value+=values.reduce((s,v)=>s+v,0);hasDraft||=values.length>0;
            }else if(p.kind==='fact'&&review){
              const observed=review.daily_metrics[column];
              const recordedNutrition=p.field.startsWith('nutrition.')&&review.meals.length>0;
              const explicitMetric=!p.field.startsWith('nutrition.')&&typeof observed==='number'&&Number.isFinite(observed);
              if(typeof observed==='number'&&Number.isFinite(observed)&&(observed!==0||recordedNutrition||explicitMetric)){
                value+=observed;
                hasDraft=true;
              }
            }
          }
        }
        return {...item,value,...(servings ? { servings } : {}),
          ...(Object.keys(contributions).length ? { contributions } : {}),
          passed:p.kind==='manual'?value>0:compareValue(value,p.compare,p.target)};
      });
      let i=0;
      const walk=(node:import('../commitments/conditions.ts').Condition):boolean=>{
        if('left' in node){const l=walk(node.left),r=walk(node.right);return node.kind==='and'?l&&r:l||r;}
        return evidence[i++]?.passed??false;
      };
      const manualDates=[...manualDays].filter(([,rows])=>rows.some(c=>c.id===record.id)).map(([date])=>date).sort();
      return {...outcome,progress:{evidence,passed:walk(record.condition),draft:hasDraft,manualDates}};
    } catch(error){return {...outcome,progress:{evidence:[],passed:false,draft:false,warning:String(error)}};}
  })}));
  if(hasOpenSql&&projectionOptions?.captureSqlDraft)
    captureSqlDraftProjection(projection,markdown,directDates,today,reference,projectionOptions);
  return result;
  }finally{projection?.close();}
}
