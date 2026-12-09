import type { Database } from 'sql.js';
import { queryRows } from './sql.ts';
import { queryCommitmentOccurrences } from './commitment-occurrences.ts';
import { evaluate, rate, type Evidence } from '../commitments/evaluation.ts';
import { compareValue } from '../commitments/conditions.ts';
import { importedSessionObservations, measureSessionEvidence, type SessionObservation } from '../commitments/session-evidence.ts';
import { parseConfirmations } from '../commitments/manual.ts';
import { dailyFormSections, entryLines, findEhForm } from '../forms/form-document.ts';
import { reviewDailySessions } from '../logger/daily/resolve.ts';
import { reviewDailyNote, type DailyInspection } from '../logger/daily-note.ts';
import { inputTimeMinutes } from '../domain/time.ts';
import { normalizeValuationUnit } from '../domain/valuation.ts';
import type { PendingDailySources } from '../forms/pending-daily-sources.ts';
import { addIsoDays } from '../domain/date.ts';
import { type ServingEvidenceRow } from '../commitments/evidence-details.ts';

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
    outcomes: ReturnType<typeof queryCommitmentOccurrences>[number]['outcomes'];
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
  const records = queryCommitmentOccurrences(db, includeHistory && historyFrom < from ? historyFrom : from, through, today, undefined, commitmentId)
    .map(record => ({
      ...record,
      heatmapOutcomes: includeHistory ? record.outcomes.filter(o => o.end >= historyFrom).map(o => ({ ...o, selected: o.start <= through && o.end >= from })) : undefined,
      outcomes: record.outcomes.filter(o => o.start <= through && o.end >= from),
    }));
  const open = records.flatMap(r => r.outcomes.filter(o => o.state === 'open'));
  if (!open.length) {
    return { records, earliest: today, imported: new Set(), neededDates: new Set(), hasOpen: false };
  }
  const earliest = open.map(o => o.start).sort()[0] ?? today;
  const imported = new Set(queryRows(db, 'SELECT DISTINCT note_date FROM imported_notes WHERE note_date BETWEEN ? AND ?', [earliest, today]).map(row => String(row.note_date)));
  const neededDates = new Set<string>();
  for (const outcome of open) {
    const cap = outcome.end < today ? outcome.end : today;
    for (let date = outcome.start; date <= cap; date = addIsoDays(date, 1)) {
      if (!imported.has(date)) neededDates.add(date);
    }
  }
  return { records, earliest, imported, neededDates, hasOpen: true };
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
): CommitmentRecord[] {
  const plan = precomputedPlan ?? planCommitmentPortfolioDraftDates(db, from, through, today, includeHistory, commitmentId);
  const { records, earliest, imported, hasOpen } = plan;
  if(!records.length)return [];
  const names=new Map(queryRows(db,'SELECT id,name FROM engagements').map(row=>[Number(row.id),String(row.name)]));
  const ids=new Map([...names].map(([id,name])=>[name,id]));
  const activity: SessionObservation[] = hasOpen ? importedSessionObservations(db, { start: earliest, end: today }, imported) : [];
  const draft=new Map<string,{review:DailyInspection|null;confirmations:ReturnType<typeof parseConfirmations>}>();
  if (hasOpen) {
    for(const [date,text] of pending) {
      if(!text||date<earliest||date>today||imported.has(date))continue;
      try {
        const form=findEhForm(text,'daily');
        if(!form)continue;
        const sections=dailyFormSections(form.body,[]);
        const confirmations=parseConfirmations(db,entryLines(sections.get('commitments')?.content??''),date,()=>{});
        const review=reviewDailyNote(db,{noteDate:date,todayDate:today,fileName:date+'.md',filePath:date+'.md',
          sourceText:text,nutritionThresholds:{mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0},valuationReferenceUnit:reference});
        if (!review) continue;
        draft.set(date,{review,confirmations});
        for (const event of reviewDailySessions(db, date, text)) {
          const engagement = ids.get(event.engagementName);
          if (engagement != null) activity.push({ id: event.id, date, engagement, engagementName: event.engagementName, start: event.startMinutes, end: event.endMinutes, sessionType: event.sessionType || null });
        }
      } catch { /* A malformed/unavailable form never counts as evidence. */ }
    }
  }
  return records.map(record=>({...record,scopeNames:record.scopeIds.map(id=>names.get(id)??'#'+id),outcomes:record.outcomes.map(outcome=>{
    if(outcome.state!=='open'||record.condition.kind==='sql')return outcome;
    try {
      const canonical=evaluate(db,record,outcome,reference);
      let hasDraft=false;
      const evidence=canonical.evidence.map(item=>{
        const p=item.predicate;
        if(p.kind==='sql')return item;
        let value=item.value;
        const servings = item.servings ? [...item.servings] : undefined;
        const inWindow=(time:string)=>{const n=inputTimeMinutes(time);return n!=null&&(!('window' in p)||!p.window||n>=p.window.start&&n<p.window.end);};
        if(p.kind==='duration'||p.kind==='count'||p.kind==='distinct_days'){
          const measured = measureSessionEvidence(activity, new Set(record.scopeIds), outcome, p);
          hasDraft ||= [...measured.dates].some(date => draft.has(date));
          const needsCoverage = (p.sessionType != null || p.scope === 'all') && p.compare !== '>=' && p.compare !== '>';
          let covered = true;
          if (needsCoverage) {
            for (let date = outcome.start; date <= outcome.end && date <= today; date = addIsoDays(date, 1)) {
              if (imported.has(date)) continue;
              if (draft.has(date)) hasDraft = true;
              else { covered = false; break; }
            }
          }
          return { predicate: p, value: measured.value, passed: covered && compareValue(measured.value, p.compare, p.target), sessions: measured.sessions,
            ...(Object.keys(measured.contributions).length ? { contributions: measured.contributions } : {}) };
        }else for(const [date,entry] of draft){
          if(date<outcome.start||date>outcome.end)continue;
          const review=entry.review?.preview;
          if(p.kind==='manual'){
            const count=entry.confirmations.filter(c=>c.id===record.id&&inWindow(c.time)).length;
            value+=count;hasDraft||=count>0;
          }else if(p.kind==='medication'&&review?.health){
            const count=review.health.intakes.filter(i=>(p.catalogId!=null?i.medicationId===p.catalogId:i.name.toLowerCase()===p.name.toLowerCase())&&inWindow(i.time)).length;
            value+=count;hasDraft||=count>0;
          }else if(p.kind==='money'&&review){
            for(const row of review.transactions){
              if(row.engagement_id==null||!record.scopeIds.includes(row.engagement_id)||typeof row.amount!=='number'||!row.currency||row.currency==='Unspecified')continue;
              if(p.direction==='outflow'&&row.amount>0||p.direction==='inflow'&&row.amount<0)continue;
              const currency=normalizeValuationUnit(row.currency);
              const conversion=(unit:string)=>unit===normalizeValuationUnit(reference)?1:
                review.valuationRates.find(r=>normalizeValuationUnit(r.unit)===unit)?.value??rate(db,unit,date,reference,date);
              try {
                value+=(p.direction==='outflow'?-row.amount:row.amount)*(currency===p.currency?1:conversion(currency)/conversion(p.currency));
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
            if(p.field.startsWith('nutrition.')&&!['nutrition.calories','nutrition.protein'].includes(p.field)){
              const values=review.meals.map(row=>(row as unknown as Record<string,unknown>)[column]).filter((v):v is number=>typeof v==='number'&&Number.isFinite(v));
              value+=values.reduce((s,v)=>s+v,0);hasDraft||=values.length>0;
            }else{
              const observed=review.daily_metrics[column];
              if(typeof observed==='number'&&Number.isFinite(observed)){value+=observed;hasDraft=true;}
            }
          }
        }
        return {...item,value,...(servings ? { servings } : {}),passed:p.kind==='manual'?value>0:compareValue(value,p.compare,p.target)};
      });
      let i=0;
      const walk=(node:import('../commitments/conditions.ts').Condition):boolean=>{
        if('left' in node){const l=walk(node.left),r=walk(node.right);return node.kind==='and'?l&&r:l||r;}
        return evidence[i++]?.passed??false;
      };
      const manualDates=[...draft].filter(([date,entry])=>date>=outcome.start&&date<=outcome.end&&entry.confirmations.some(c=>c.id===record.id)).map(([date])=>date);
      return {...outcome,progress:{evidence,passed:walk(record.condition),draft:hasDraft,manualDates}};
    } catch(error){return {...outcome,progress:{evidence:[],passed:false,draft:false,warning:String(error)}};}
  })}));
}
