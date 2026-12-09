import { addIsoDays } from '../domain/date.ts';
import { inputTimeMinutes } from '../domain/time.ts';
import { formatMinutesAsClock, type CalendarEvent } from '../events.ts';
import type { CommitmentDefinition } from './definitions.ts';
import type { Condition, Predicate } from './conditions.ts';
import { weekday, type Period, type WeeklyFixedSlot } from './schedule.ts';

type Interval = { start: number; end: number };
type Activity = Interval & { date: string; engagement: number };
type SessionPredicate = Extract<Predicate, { kind: 'duration' | 'count' | 'distinct_days' }>;
export type ProjectionDefinition = CommitmentDefinition & { scopeIds: number[]; outcomes: Array<Period & { state: string }> };
export interface ProjectionEngagement { id: number; name: string; type: string; color?: string | null }
export interface ProjectionOptions { from: string; through: string; today: string; now: number; earliest: number; latest: number; importedDates?: ReadonlySet<string> }
export interface ProjectionWarningSummary {
  commitmentId: number;
  commitmentName: string;
  reason: string;
  dates: string[];
  count: number;
}
export interface ProjectionResult {
  events: CalendarEvent[];
  reminders: Record<string, string[]>;
  overflowMinutes: number;
  warnings: string[];
  warningGroups: ProjectionWarningSummary[];
}

function intersects(a: Interval, b: Interval): boolean { return a.start < b.end && b.start < a.end; }
function unionMinutes(intervals: Interval[]): number {
  let end = 0, total = 0;
  for (const i of [...intervals].sort((a,b) => a.start-b.start)) {
    total += Math.max(0,i.end-Math.max(end,i.start));
    end = Math.max(end,i.end);
  }
  return total;
}
function gaps(window: Interval, busy: Interval[]): Interval[] {
  let cursor = window.start;
  const result: Interval[] = [];
  for (const i of [...busy].sort((a,b) => a.start-b.start)) {
    if (i.end <= cursor || i.start >= window.end) continue;
    if (i.start > cursor) result.push({start:cursor,end:Math.min(i.start,window.end)});
    cursor = Math.max(cursor,i.end);
    if (cursor >= window.end) break;
  }
  if (cursor < window.end) result.push({start:cursor,end:window.end});
  return result;
}
/** Seeded variation remains stable across refreshes and changes with evidence/date. */
export function stableRandom(seed: string): number {
  let h = 2166136261;
  for (const char of seed) { h ^= char.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}
function sessionRequirements(condition: Condition): SessionPredicate[] {
  if ('left' in condition) return condition.kind === 'and'
    ? [...sessionRequirements(condition.left), ...sessionRequirements(condition.right)] : [];
  return (condition.kind === 'duration' || condition.kind === 'count' || condition.kind === 'distinct_days')
    && !('sessionType' in condition && condition.sessionType != null)
    && !('scope' in condition && condition.scope === 'all')
    && (condition.compare === '>=' || condition.compare === '>') && condition.target > 0 ? [condition] : [];
}
function target(p: SessionPredicate): number {
  return p.compare === '>' ? Math.floor(p.target)+1 : Math.ceil(p.target);
}
export function sessionMeasure(activity: Activity[], ids: Set<number>, period: Period, predicate: SessionPredicate): number {
  const days = new Map<string,Interval[]>();
  for (const a of activity) {
    if (!ids.has(a.engagement) || a.date < period.start || a.date > period.end) continue;
    const start = Math.max(a.start,predicate.window?.start ?? 0);
    const end = Math.min(a.end,predicate.window?.end ?? 1440);
    if (end <= start) continue;
    const day = days.get(a.date) ?? []; day.push({start,end}); days.set(a.date,day);
  }
  if (predicate.kind === 'distinct_days') return days.size;
  return [...days.values()].reduce((sum,day) => sum+(predicate.kind === 'count' ? day.length : unionMinutes(day)),0);
}
export function guessSessionMinutes(history: readonly number[], seed: string): number {
  const valid = history.filter(n => Number.isFinite(n) && n > 0 && n <= 1440).sort((a,b)=>a-b);
  if (valid.length) return Math.max(1,Math.round(valid[Math.min(valid.length-1,Math.floor(stableRandom(seed)*valid.length))]));
  return 10+Math.floor(stableRandom(seed)*111);
}
interface Demand { def: ProjectionDefinition; period: Period; predicate: SessionPredicate; ids: Set<number> }
interface WeeklyCap extends Demand { maximum: number }

function weeklyDurationCaps(condition: Condition): SessionPredicate[] {
  if ('left' in condition) return condition.kind === 'and'
    ? [...weeklyDurationCaps(condition.left), ...weeklyDurationCaps(condition.right)] : [];
  return condition.kind === 'duration' && (condition.compare === '<=' || condition.compare === '<')
    && !condition.sessionType && condition.scope !== 'all' ? [condition] : [];
}

function capRemainder(cap: WeeklyCap, activity: Activity[]): number {
  return Math.max(0,cap.maximum-sessionMeasure(activity,cap.ids,cap.period,cap.predicate));
}

function restrictToBudget(slot: Interval, window: Interval, allowance: number): Interval[] {
  const start=Math.max(slot.start,window.start),end=Math.min(slot.end,window.end);
  if(end-start<=allowance)return [slot];
  const before={start:slot.start,end:start+allowance};
  const after={start:end-allowance,end:slot.end};
  return [before,after].filter(piece=>piece.end>piece.start);
}


function placementFailureReason(
  predicate: SessionPredicate,
  remaining: number,
  options: ProjectionOptions,
  fixedStart: number | null,
  fixedEnd: number | null,
  eligibleCount: number,
  first: string,
  end: string,
): string {
  if (eligibleCount === 0) {
    const ruleStart = Math.max(predicate.window?.start ?? 0, fixedStart ?? 0);
    const ruleEnd = Math.min(predicate.window?.end ?? 1440, fixedEnd ?? 1440);
    if (ruleEnd <= ruleStart) {
      return 'Required time window and fixed planned window do not overlap.';
    }
    const overlapStart = Math.max(options.earliest, ruleStart);
    const overlapEnd = Math.min(options.latest, ruleEnd);
    if (overlapEnd <= overlapStart) {
      return `Schedule window ${formatMinutesAsClock(ruleStart)}–${formatMinutesAsClock(ruleEnd)} does not overlap projection hours ${formatMinutesAsClock(options.earliest)}–${formatMinutesAsClock(options.latest)}.`;
    }
    if (first === options.today && end === options.today && options.now >= overlapEnd) {
      return `Remaining projection window today is after ${formatMinutesAsClock(overlapEnd)}.`;
    }
    return 'No eligible projection window in range.';
  }
  const amount = predicate.kind === 'duration'
    ? formatMinutesAsClock(Math.ceil(remaining))
    : `${Math.ceil(remaining)} ${predicate.kind === 'count' ? 'sessions' : 'days'}`;
  return `Insufficient free time (${amount} could not be placed).`;
}

/** Pure, display-only allocator. Real and staged sessions always own their
 * intervals. Overflow may overlap virtual allocations but never real facts. */
export function projectCommitments(defs: ProjectionDefinition[], engagements: ProjectionEngagement[],
  observed: CalendarEvent[], options: ProjectionOptions): ProjectionResult {
  const result: ProjectionResult = {events:[],reminders:{},overflowMinutes:0,warnings:[],warningGroups:[]};
  const byName = new Map(engagements.map(e=>[e.name,e.id]));
  const byId = new Map(engagements.map(e=>[e.id,e]));
  const warningBuckets = new Map<string, { commitmentId: number; commitmentName: string; reason: string; dates: Set<string> }>();
  const actual: Activity[] = observed.flatMap(e => {
    const engagement = byName.get(e.engagementName);
    return engagement === undefined || e.planningSource === 'commitment' ? [] :
      [{date:e.date,start:e.startMinutes,end:e.endMinutes,engagement}];
  });
  const busy = new Map<string,Interval[]>();
  for (const e of observed) {
    const list = busy.get(e.date) ?? []; list.push({start:e.startMinutes,end:e.endMinutes}); busy.set(e.date,list);
  }
  const actualBusy = new Map([...busy].map(([day,items])=>[day,[...items]]));
  const hard = new Map([...busy].map(([day,items])=>[day,[...items]]));
  const activity = [...actual], budgetActivity=[...actual], demands: Demand[] = [], caps: WeeklyCap[] = [];
  const history = new Map<number,number[]>();
  for (const a of actual.filter(a=>a.date<options.today)) {
    const lengths=history.get(a.engagement)??[]; lengths.push(a.end-a.start); history.set(a.engagement,lengths);
  }
  const weeklyReservations: Array<{def: ProjectionDefinition; period: ProjectionDefinition["outcomes"][number]; owner: number; slots: WeeklyFixedSlot[]}> = [];
  function warn(def: ProjectionDefinition, reason: string, dates: readonly string[]) {
    const key=`${def.id}\0${reason}`;
    let bucket=warningBuckets.get(key);
    if(!bucket) {
      bucket={commitmentId:def.id,commitmentName:def.name,reason,dates:new Set()};
      warningBuckets.set(key,bucket);
    }
    for (const date of dates) bucket.dates.add(date);
  }
  let sequence = 0;
  function append(def: ProjectionDefinition, period: Period, date: string, interval: Interval, engagement: number, estimated: boolean, overflow = false, countAsSession = true, overnight?: {id: string; label: string}) {
    const owner=byId.get(engagement);
    if (!owner) return;
    const event: CalendarEvent = {id:`commitment:${def.id}:${period.end}:${sequence++}`,date,
      title:def.name,engagementName:owner.name,engagementType:owner.type,sessionType:'',kind:'timed',
      startMinutes:interval.start,endMinutes:interval.end,durationMinutes:interval.end-interval.start,notes:def.notes,
      sourceKind:'planned',planningSource:'commitment',timeEstimated:estimated,projectionColor:def.color??owner.color??undefined,
      projectionGroupId:overnight?.id,
      planningWarnings:overnight?[overnight.label,'Commitment projection; not a recorded session.']:
        overflow?['Overlapping forecast — not feasible sequentially.']:['Commitment projection; not a recorded session.']};
    const list=busy.get(date)??[];list.push(interval);busy.set(date,list);
    // A fixed event is an allocation for a session predicate only if the
    // predicate applies; it is never passed to canonical evaluation.
    const scheduled={...interval,date,engagement};
    budgetActivity.push(scheduled);
    if(countAsSession)activity.push(scheduled);
    if (date>=options.from&&date<=options.through) result.events.push(event);
    if(overflow)result.overflowMinutes+=interval.end-interval.start;
  }
  function reserve(def: ProjectionDefinition, period: Period, date: string, start: number, end: number,
    owner: number, counts: boolean, weekly: boolean, includeStart: boolean) {
    const next = addIsoDays(date,1);
    const overnight = start>end;
    const id = `commitment-fixed:${def.id}:${date}:${start}:${end}`;
    const segments = overnight
      ? [{date,start,end:1440}, ...(end>0?[{date:next,start:0,end}]:[])]
      : [{date,start,end}];
    for (const [part, segment] of segments.entries()) {
      if((!includeStart&&part===0)||segment.date<options.today||
          (segment.date===options.today&&segment.end<=options.now)||options.importedDates?.has(segment.date))continue;
      if ((actualBusy.get(segment.date)??[]).some(i=>intersects(i,segment))) {
        if (weekly) {
          const covered=unionMinutes(actual.filter(a=>a.date===segment.date&&def.scopeIds.includes(a.engagement)&&intersects(a,segment))
            .map(a=>({start:Math.max(a.start,segment.start),end:Math.min(a.end,segment.end)})));
          if(covered<segment.end-segment.start)warn(def,'Fixed slot overlaps a recorded or draft session; the slot was not counted.',[segment.date]);
        }
        continue;
      }
      if(weekly&&(hard.get(segment.date)??[]).some(i=>intersects(i,segment))) {
        warn(def,'Fixed slot overlaps another fixed projection; the slot was not counted.',[segment.date]);
        continue;
      }
      const detail=overnight&&end>0?{id,label:`Overnight plan: ${date} ${formatMinutesAsClock(start)} to ${next} ${formatMinutesAsClock(end)} (part ${part+1} of 2).`}:undefined;
      append(def,period,segment.date,segment,owner,false,false,counts,detail);
      const list=hard.get(segment.date)??[];list.push(segment);hard.set(segment.date,list);
    }
  }
  for(const def of defs) for(const period of def.outcomes) {
    if(!def.scopeIds.length)continue;
    const closed=period.end<options.today||period.state==='passed'||period.state==='failed';
    const fixedStart=def.plannedStart?inputTimeMinutes(def.plannedStart):null;
    const fixedEnd=def.plannedEnd?inputTimeMinutes(def.plannedEnd,true):null;
    const single=period.start===period.end;
    const requirements=sessionRequirements(def.condition);
    const engagement=def.scopeIds[0];
    if(single&&fixedStart!=null&&fixedEnd!=null&&fixedEnd!==fixedStart) {
      if(!closed||(fixedStart>fixedEnd&&period.end>=addIsoDays(options.today,-1)))
        reserve(def,period,period.start,fixedStart,fixedEnd,engagement,requirements.length>0,false,!closed);
      continue;
    }
    if(def.schedule.kind==='weekly'&&def.schedule.fixedSlots?.length&&(!closed||period.end>=addIsoDays(options.today,-1))) {
      const owner=def.scopes[0]?.id??engagement;
      if(byId.has(owner))weeklyReservations.push({def,period,owner,slots:def.schedule.fixedSlots});
    }
    if(closed)continue;
    if(def.schedule.kind==='weekly') {
      for(const predicate of weeklyDurationCaps(def.condition)) {
        const maximum=predicate.compare==='<'?Math.ceil(predicate.target)-1:Math.floor(predicate.target);
        caps.push({def,period,predicate,ids:new Set(def.scopeIds),maximum});
      }
    }
    if(!requirements.length) {
      if((single||def.schedule.kind==='once')&&period.end>=options.from&&period.end<=options.through)
        (result.reminders[period.end]??=[]).push(def.name);
      continue;
    }
    for(const predicate of requirements) demands.push({def,period,predicate,ids:new Set(def.scopeIds)});
  }
  // Reserve recurring times in every visible period before allocating any flexible work.
  // Include the end of the last visible week in the budget, even if its slot card is offscreen.
  weeklyReservations.sort((a,b)=>a.period.start.localeCompare(b.period.start)||a.def.id-b.def.id);
  for(const {def,period,owner,slots} of weeklyReservations) {
    const first=[addIsoDays(options.today,-1),period.start,def.start].sort().at(-1)!;
    for(let date=first;date<=period.end;date=addIsoDays(date,1)) {
      if((def.end&&date>def.end)||(def.discontinued&&date>=def.discontinued))continue;
      for(const slot of slots) {
        if(slot.day!==weekday(date))continue;
        reserve(def,period,date,slot.start,slot.end,owner,true,true,period.state!=='passed'&&period.state!=='failed');
      }
    }
  }
  for(const cap of caps) {
    if(sessionMeasure(budgetActivity,cap.ids,cap.period,cap.predicate)>cap.maximum)
      warn(cap.def,'Recorded, draft, or fixed workload exceeds the weekly planning cap; explicit times were preserved.',[cap.period.end]);
  }
  // Narrower scopes and nearer deadlines first: a child allocation also
  // contributes to eligible parent targets without duplicate planned time.
  demands.sort((a,b)=>a.period.end.localeCompare(b.period.end)||a.ids.size-b.ids.size||a.def.id-b.def.id);
  let steps=0;
  for(const demand of demands) {
    const {def,period,predicate,ids}=demand;
    const first=[options.today,period.start,def.start].sort().at(-1)!;
    const end=[period.end,addIsoDays(first,365)].sort()[0];
    const eligible: Array<{date:string;window:Interval}>= [];
    const fixedStart=def.plannedStart?inputTimeMinutes(def.plannedStart):null;
    const fixedEnd=def.plannedEnd?inputTimeMinutes(def.plannedEnd,true):null;
    for(let date=first;date<=end;date=addIsoDays(date,1)){
      if(def.schedule.kind==='weekly'&&def.schedule.fixedSlots?.length&&options.importedDates?.has(date))continue;
      const start=Math.max(options.earliest,predicate.window?.start??0,fixedStart??0,date===options.today?options.now:0);
      const finish=Math.min(options.latest,predicate.window?.end??1440,fixedEnd??1440);
      if(finish>start)eligible.push({date,window:{start,end:finish}});
    }
    const candidates=[...ids].filter(id=>byId.has(id));
    // Prefer a concrete member shared with other applicable commitments.
    const score=(id:number)=>demands.filter(d=>d.ids.has(id)&&d.period.start<=period.end&&d.period.end>=period.start).length;
    candidates.sort((a,b)=>score(b)-score(a)||a-b);
    const owner=candidates[0];
    if(owner==null)continue;
    const applicableCaps=caps.filter(cap=>cap.ids.has(owner)&&cap.period.start<=period.end&&cap.period.end>=period.start);
    const required=target(predicate);
    const lengths=candidates.flatMap(id=>history.get(id)??[]);
    let remaining=required-sessionMeasure(activity,ids,period,predicate);
    let budgetRestricted=false;
    while(remaining>0 && steps++<5000 && eligible.length) {
      const seed=`${def.id}:${period.end}:${sequence}`;
      const desired=predicate.kind==='duration'
        ? Math.min(remaining,120,Math.max(15,Math.ceil(remaining/Math.max(1,eligible.length))))
        : guessSessionMinutes(lengths,seed);
      const candidateDays=eligible.filter(d=>predicate.kind!=='distinct_days'||
        !activity.some(a=>a.date===d.date&&ids.has(a.engagement)&&intersects(a,d.window)));
      let chosen:{date:string;slot:Interval;overflow:boolean}|undefined;
      const activeBudgets=applicableCaps.map(cap=>({cap,allowance:capRemainder(cap,budgetActivity)}));
      for(const overflow of [false,true]) {
        const slots=candidateDays.flatMap(d=>{
          let dateGaps=gaps(d.window,(overflow?hard:busy).get(d.date)??[]);
          for(const {cap,allowance} of activeBudgets) {
            if(d.date<cap.period.start||d.date>cap.period.end)continue;
            const window=cap.predicate.window??{start:0,end:1440};
            dateGaps=dateGaps.flatMap(slot=>{
              const pieces=restrictToBudget(slot,window,allowance);
              if(pieces.length!==1||pieces[0]!==slot)budgetRestricted=true;
              return pieces;
            });
          }
          return dateGaps.filter(g=>predicate.kind==='duration'?g.end>g.start:g.end-g.start>=desired)
            .map(slot=>({date:d.date,slot,overflow}));
        });
        slots.sort((a,b)=>unionMinutes(busy.get(a.date)??[])-unionMinutes(busy.get(b.date)??[])
          ||stableRandom(seed+a.date+a.slot.start)-stableRandom(seed+b.date+b.slot.start));
        chosen=slots[0];if(chosen)break;
      }
      if(!chosen)break;
      const duration=Math.min(desired,chosen.slot.end-chosen.slot.start);
      const slack=chosen.slot.end-chosen.slot.start-duration;
      const start=chosen.slot.start+Math.floor(stableRandom(seed+'position')*Math.max(0,slack)/5)*5;
      // Distinct intervals in overflow can still fail to advance unioned
      // duration. Retain the visual excess, but bound the number of attempts.
      append(def,period,chosen.date,{start,end:start+duration},owner,true,chosen.overflow);
      const next=required-sessionMeasure(activity,ids,period,predicate);
      remaining=chosen.overflow?Math.min(next,remaining-(predicate.kind==='duration'?duration:1)):next;
    }
    if(remaining>0) {
      const reason=budgetRestricted
        ? 'Weekly cap limits the remaining flexible allocation.'
        : placementFailureReason(predicate,remaining,options,fixedStart,fixedEnd,eligible.length,first,end);
      const dates:string[]=[];
      if(eligible.length===0){
        for(let date=first;date<=end;date=addIsoDays(date,1))dates.push(date);
      }else dates.push(period.end);
      warn(def,reason,dates);
    }
  }
  result.warningGroups=[...warningBuckets.values()].map(bucket=>{
    const dates=[...bucket.dates].sort();
    return {commitmentId:bucket.commitmentId,commitmentName:bucket.commitmentName,reason:bucket.reason,dates,count:dates.length};
  });
  result.warnings=result.warningGroups.map(group=>{
    const span=group.dates.length<=1?(group.dates[0]??''):`${group.dates.length} dates, ${group.dates[0]}–${group.dates[group.dates.length-1]}`;
    return `${group.commitmentName}${span?` (${span})`:''}: ${group.reason}`;
  });
  return result;
}
