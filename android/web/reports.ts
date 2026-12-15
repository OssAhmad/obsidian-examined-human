import type { Page } from './app.ts';
import { addIsoDays } from '../../src/domain/date.ts';
import { colorForSession, DEFAULT_SESSION_COLORS, formatMinutesAsClock as clock, formatTimeOfDay as time,
  sessionFooterText, shouldShowSessionTypeFooter, type CalendarEvent } from '../../src/events.ts';
import { layoutOverlappingEvents } from '../../src/calendar/overlap.ts';
import { layoutVisualStack } from '../../src/calendar/visual-stack.ts';
import { describeConditionPlain } from '../../src/commitments/conditions.ts';
import { scheduleReadableText } from '../../src/commands/commitment-command.ts';
import { amount, badge, box, button, card, el, field, fold, grid, icon, input, label, link, muted, pages, pair, pretty,
  report, row, select, sheet, small, stat, title, warn, type Child } from './ui.ts';

function detail(page:Page,e:CalendarEvent) {
  sheet(e.title,badge(e.planningSource==='commitment'?'Commitment projection':e.pendingReview||e.sourceKind==='planned'?'Draft or planned':'Recorded'),muted(pretty(e.date)+' · '+time(e.startMinutes)+'–'+time(e.endMinutes)+' · '+clock(e.durationMinutes)),
    ...(e.planningWarnings??[]).map(muted),
    e.sessionType&&pair('Session type',e.sessionType),e.notes&&el('p','pre',e.notes),e.dataWarning&&warn(e.dataWarning),
    ...(e.exerciseDetails??[]).map(x=>box(title(x.name),muted(x.notes??''),...x.sets.map((set,i)=>pair('Set '+(i+1),
      [set.weight!=null?'Load '+set.weight:'',set.reps!=null?set.reps+' reps':'',set.durationMinutes!=null?clock(set.durationMinutes):'',set.distance!=null?'Distance '+set.distance:'',set.notes].filter(Boolean).join(' · '))))),
    ...(e.milestoneDetails??[]).map(m=>box(title(m.name),muted(m.notes??''),...m.measurements.map(v=>pair(v.metricName,v.metricValue)))),
    button('Open Daily',()=>page.navigate('daily',e.date),'primary'));
}
function bars(values:{day:string;value:number|null}[],format:(x:number)=>string,action:(day:string)=>unknown){
  const max=Math.max(1,...values.map(v=>v.value??0));
  return el('div','bars',...values.map(({day,value})=>{
    const bar=el('span','bar');
    bar.style.height=value===null?'0':Math.max(3,Math.round(value/max*100))+'%';
    const b=button(box(el('span','track',bar),small(pretty(day,{weekday:'short'}))),()=>action(day),'bar-button');
    b.setAttribute('aria-label',day+' · '+(value===null?'Unrecorded':format(value)));
    return b;
  }));
}
export async function home(page:Page) {
  const {today}=page.ctx();
  const data=await page.db.query('home');
  const current=data.week.events.filter(e=>e.date===today);
  const sum=(events:CalendarEvent[])=>events.reduce((a,e)=>a+e.durationMinutes,0);
  const open=(day:string)=>page.navigate('daily',day);
  const week=Array.from({length:7},(_,i)=>{
    const day=addIsoDays(today,i-6),entries=data.week.events.filter(e=>e.date===day);
    return {day,value:entries.length?sum(entries):null};
  });
  const panels:Record<string,HTMLElement>={
    week:card(row(title('Last seven days'),badge(clock(sum(data.week.events)))),
      bars(week,clock,open),muted('Recorded session time · Tap a day to open it.')),
    drafts:card(row(title('Working drafts'),badge(String(data.pending.length))),
      ...data.pending.slice(-4).reverse().map(day=>button(pair(pretty(day),icon('next')),()=>open(day),'plain')),
      !data.pending.length&&muted('No drafts near today.'),data.pending.length>4&&fold('Earlier drafts',...data.pending.slice(0,-4).map(day=>button(day,()=>open(day))))),
    totals:card(title('Through today'),grid(stat(clock(data.overview.totalMinutes),'Recorded time'),stat(data.overview.recordedDays,'Days with sessions'),
      stat(data.overview.sessionCount,'Sessions'),stat(data.overview.engagementCount,'Engagements'))),
  };
  return box(el('section','hero stack',label(pretty(today,{weekday:'long',month:'long',day:'numeric'})),el('div','big',clock(sum(current))),
    el('p','','Recorded today · '+current.length+' session'+(current.length===1?'':'s')),
    grid(button(row(icon('plus'),'Session'),()=>page.entry('Sessions'),'gold'),button('Open Daily',()=>open(today),'glass'))),
    data.pending.includes(today)&&warn('Today has saved changes. Totals reflect validated records.'),
    !data.overview.sessionCount&&link('Set up an engagement','Create one for work, sleep or a personal project.','engagements',()=>page.navigate('catalog')),
    ...data.week.issues.map(i=>warn(i.message)),
    ...page.settings.cards.map(key=>panels[key]),
    current.length>0&&card(title('Today’s sessions'),...current.map(e=>button(pair(e.title,clock(e.durationMinutes)),()=>detail(page,e),'plain'))),
    !data.medical&&muted('Medical reports require a newer database schema.'));
}
export async function calendar(page:Page){
  const result=await page.db.query('calendar');
  const forecast=result.projection;
  const all=[...result.events,...forecast?.events??[]];
  const {start,date}=page.ctx();
  const scale=1.1;
  const firstHour=all.length?Math.min(7,...all.map(e=>Math.floor(e.startMinutes/60))):7;
  const origin=firstHour*60;
  const track=el('div','timeline');
  track.style.setProperty('--hour',scale*60+'px');
  track.style.setProperty('--track',(1440-origin)*scale+'px');
  const gutter=el('div','gutter',el('div','day-head',''));
  for(let i=firstHour;i<24;i++)gutter.append(el('div','hour',time(i*60)));
  track.append(gutter);
  for(let i=0;i<7;i++){
    const day=addIsoDays(start,i),draft=result.dayStates[day]?.pendingReview;
    const lane=el('div','lane'),header=button(box(pretty(day),small(draft?'Draft':'Open Daily')),()=>page.navigate('daily',day),'day-head'+(date===day?' chosen':''));
    const events=all.filter(e=>e.date===day);
    const packed=events.some(e=>e.planningSource==='commitment')?null:layoutVisualStack(events,scale);
    for(const {event:e,spans} of layoutOverlappingEvents(events)){
      const compact=spans.some(s=>s.columnCount>1)?undefined:packed?.get(e.id);
      const pieces=compact?[{startMinutes:compact.startMinutes,endMinutes:compact.startMinutes+compact.durationMinutes,column:0,columnCount:1}]:spans;
      const b=button('',()=>detail(page,e),'event'+(e.sourceKind==='planned'?' draft':''));
      b.setAttribute('aria-label',[e.title,e.sessionType,time(e.startMinutes),time(e.endMinutes),clock(e.durationMinutes),e.notes].filter(Boolean).join(', '));
      b.style.setProperty('--color',e.projectionColor&&/^#[a-f0-9]{6}$/i.test(e.projectionColor)?e.projectionColor:colorForSession(e,DEFAULT_SESSION_COLORS));
      let tallest=0;for(let j=1;j<pieces.length;j++)if(pieces[j].endMinutes-pieces[j].startMinutes>pieces[tallest].endMinutes-pieces[tallest].startMinutes)tallest=j;
      pieces.forEach((s,j)=>{
        const h=(s.endMinutes-s.startMinutes)*scale;
        const segment=el('span','segment',j===tallest&&box(el('strong','',(e.planningSource==='commitment'?'Plan · ':'')+e.title),small(clock(e.durationMinutes)),
          shouldShowSessionTypeFooter(h,!!compact?.stacked)&&small(sessionFooterText(e))));
        Object.assign(segment.style,{top:(s.startMinutes-origin)*scale+'px',height:h+'px',left:s.column*100/s.columnCount+'%',width:100/s.columnCount+'%'});
        b.append(segment);
      });
      lane.append(b);
    }
    track.append(el('div','day',header,lane));
  }
  return box(row(title('Week view'),button('Add session',()=>page.entry('Sessions'),'quiet')),
    ...result.issues.map(i=>warn(i.message)),
    forecast&&Object.keys(forecast.reminders).length>0&&fold('Reminders',...Object.entries(forecast.reminders).map(([day,items])=>pair(day,items.join(', ')))),
    forecast&&!!forecast.warnings.length&&fold('Projection notices',...forecast.warnings.map(warn)),
    el('div','pan',track),muted('Swipe to browse. Dashed cards show drafts or plans. Tap a date to edit.'));
}
function averages(values:(number|null)[]) {
  const observed=values.filter((n):n is number=>n!==null);
  return observed.length?amount(observed.reduce((a,b)=>a+b,0)/observed.length):'—';
}
function record(name:string,meta:string,value:Child) {return pair(box(el('strong','',name),small(meta)),value);}
function money(n:number,unit:string){return amount(n)+' '+unit;}

export async function dashboard(page:Page,key:'nutrition'|'exercise'|'finance'|'engagements'|'commitments'|'medical') {
  const {db}=page,{end}=page.ctx();
  if(key==='nutrition'){
    const n=await db.query('nutrition');
    const week=Array.from({length:7},(_,i)=>addIsoDays(end,i-6)).filter(d=>d>=page.ctx().start)
      .map(day=>({day,value:n.daily.find(x=>x.date===day)?.calories??null}));
    return box(card(title('Daily averages'),grid(stat(averages(n.daily.map(x=>x.calories)),'Calories · kcal'),stat(averages(n.daily.map(x=>x.proteinG)),'Protein · g')),
      muted(n.recordedDays+' recorded days · '+n.missingCaloriesDays+' missing calorie values. Averages use recorded values only.')),
      card(title('Recent calories'),bars(week,amount,day=>page.navigate('daily',day)),muted('Days without a bar have no calorie record.')),
      card(title('Meal totals'),...n.mealTypes.map(m=>record(m.mealType,m.itemCount+' foods · '+amount(m.proteinG)+' g protein',amount(m.calories)+' kcal'))),
      card(title('Daily records'),pages([...n.daily].reverse(),d=>button(record(d.date,amount(d.proteinG)+' g protein',amount(d.calories)+' kcal'),()=>page.navigate('daily',d.date),'plain'))),
      card(title('Foods'),pages(n.topFoods,f=>record(f.food,f.timesLogged+' entries · '+amount(f.proteinG)+' g protein',amount(f.calories)+' kcal'))));
  }
  if(key==='exercise'){
    const x=await db.query('exercise');
    return box(card(title('Training'),grid(stat(clock(x.totalMinutes),'Workout time'),stat(x.workoutCount,'Workouts'),stat(x.trainingDays,'Training days'),stat(x.totalSets,'Recorded sets')),
      muted(x.detailedWorkoutCount+' workouts with details · '+x.setsWithoutMeasurements+' sets without measurements.')),
      card(title('Exercises'),pages(x.exercises,e=>record(e.exerciseName,e.workoutCount+' workouts · Load × reps '+amount(e.loadVolume),e.setCount+' sets'))),
      card(title('Muscle exposure'),muted('One set can contribute to multiple muscles.'),pages(x.muscles,m=>button(record(m.muscleName,[m.bodyRegion,m.role].filter(Boolean).join(' · '),m.exposureSets+' sets'),()=>{
        const ratio=x.recentWorkload.muscles.find(r=>r.muscleName===m.muscleName)?.ratio;
        sheet(m.muscleName,pair('Recent workload ratio',amount(ratio)),muted('Measured through today. A dash means no comparison is available.'));
      },'plain'))),
      card(title('Recent workouts'),pages(x.recentWorkouts,w=>button(record(w.engagementName,w.date+' · '+w.setCount+' sets',clock(w.durationMinutes)),()=>page.navigate('daily',w.date),'plain'))));
  }
  if(key==='finance'){
    const account=select([['','All accounts']]),result=box();
    let run=0;
    async function show(){
      const token=++run;
      const f=await db.query('finance',Number(account.value)||null);
      if(token!==run)return;
      if(account.length===1)for(const a of f.accounts)account.add(new Option(a.accountName,String(a.accountId)));
      const e=f.explorer,ref=f.valuation.referenceUnit;
      result.replaceChildren(card(title('Period flow'),label(e.accountName),
        pair('Converted net',money(e.valuationNet,ref)),pair('Converted balance · '+end,e.valuationBalance===null?'—':money(e.valuationBalance,ref)),
        e.nativeCurrency&&pair('Native net',money(e.nativeNet??0,e.nativeCurrency)),
        !!e.missingFlowValuationTransactionCount&&warn(e.missingFlowValuationTransactionCount+' transactions lack dated rates.'),
        !!e.missingCurrentValuationAccountCount&&warn(e.missingCurrentValuationAccountCount+' balances have no applicable rate.'),
        !!f.unresolvedTransactionCount&&warn(f.unresolvedTransactionCount+' entries lack a linked engagement.')),
        card(title('All accounts by currency'),...f.currencies.map(c=>record(c.currency,'In '+amount(c.inflow)+' · Out '+amount(c.outflow),amount(c.net)))),
        card(title('Balances at '+end),...f.accounts.map(a=>pair(a.accountName,money(a.balance,a.currency)))),
        card(title('Ledger · '+f.recentTransactions.length),pages(f.recentTransactions,t=>record(t.description||t.engagementName||t.kind,
          [t.date,t.accountName,t.kind==='normal'?'':t.kind].filter(Boolean).join(' · '),money(t.amount,t.currency)))));
    }
    account.onchange=()=>void show().catch(report);await show();
    return box(field('Account',account),result);
  }
  if(key==='engagements'){
    const search=input('','search','Search name or alias'),list=box(),result=box();
    const recursive=input('','checkbox');recursive.checked=true;
    const initial=await db.query('engagements',null,true);
    let id=initial.selectedEngagement?.id??null,run=0;
    async function show(first=false){
      const token=++run;
      const data=first?initial:await db.query('engagements',id,recursive.checked);
      if(token!==run)return;
      const s=data.selectedEngagement;
      if(!s){result.replaceChildren(muted('Add an engagement in Command Center.'));return;}
      const net=data.netFlow;
      result.replaceChildren(card(title(s.name),muted([s.type,s.status].join(' · ')),grid(stat(clock(s.totalMinutes),'Recorded time'),stat(s.sessionCount,'Sessions')),
        pair('Converted net flow',money(net.value,net.unit)),!!net.missingCount&&warn(net.missingCount+' transactions lack rates.'),
        ...data.transactionTotals.map(t=>pair('Net · '+t.currency,amount(t.net))),!!data.unassignedTransactionCount&&warn('Unlinked transactions are excluded.')),
        card(title('Sessions'),pages(data.sessions,e=>button(record(e.engagementName??s.name,e.date+' · '+e.startTime,clock(e.durationMinutes)),()=>page.navigate('daily',e.date),'plain'))),
        card(title('Milestones'),pages(data.milestones,m=>fold(m.name,muted(m.date??m.ownerSessionDate??''),...m.measurements.map(v=>pair(v.metricName,v.metricValue))))),
        card(title('Ledger'),pages(data.transactions,t=>record(t.description||t.accountName,t.date,money(t.amount,t.currency)))));
    }
    function filter(){
      const q=search.value.toLowerCase();
      const items=initial.engagements.filter(e=>[e.name,...e.aliases].some(v=>v.toLowerCase().includes(q)));
      list.replaceChildren(pages(items,e=>button(e.name,async()=>{id=e.id;search.value=e.name;list.replaceChildren();await show();},'plain'),6));
    }
    search.oninput=filter;search.onfocus=filter;recursive.onchange=()=>void show().catch(report);
    await show(true);
    return box(search,list,el('label','check',recursive,'Include child engagements'),result);
  }
  if(key==='medical'){
    const out=box();
    async function show(i:number) {
      const m=await db.query('medical',i);
      if(m.needsMigration){out.replaceChildren(warn('Medical records need a schema update in Settings.'));return;}
      const o=m.observations!;
      out.replaceChildren(card(title('Daily observations'),muted(o.days+' days in this range'),
        ...o.medication.map(v=>pair(v.name,v.count+' intakes')),...o.symptoms.map(v=>pair(v.name,v.count+' entries'))),
        card(title('All reports · '+m.total),...m.items.map(item=>button(record(item.title,item.date||'Undated',icon('next')),async()=>{
          const {report:r,measurements,procedures}=await db.query('report',item.reportId);
          sheet(item.title,muted(item.date),pair('Measurements',String(r.measurements_state)),
            ...measurements.map(v=>record(String(v.name),String(v.notes??''),[v.value_text,v.unit_at_time].filter(Boolean).join(' '))),
            pair('Procedures',String(r.procedures_state)),...procedures.map(v=>pair(String(v.name),String(v.notes??''))));
        },'plain')),row(i>0&&button('Previous',()=>show(i-1)),(i+1)*50<m.total&&button('Next',()=>show(i+1)))));
    }
    await show(0);return out;
  }
  const commitments=await db.query('commitments');
  return box(muted('Only saved decisions count as outcomes. Open a day to check off a manual commitment.'),
    button('Open today’s checkoffs',()=>page.navigate('daily',page.ctx().today),'primary'),
    pages(commitments,c=>card(row(title(c.name),badge(c.lifecycle)),muted(scheduleReadableText(c)),el('p','',describeConditionPlain(c.condition)),
      ...c.outcomes.filter(p=>p.progress).map(p=>p.progress!.warning?warn(p.progress!.warning!):
        pair('Provisional · '+p.end,p.progress!.passed?'Met so far':'In progress')),
      fold('Periods · '+c.outcomes.length,...[...c.outcomes].reverse().map(p=>button(pair(p.end,p.state),()=>page.navigate('daily',p.end),'plain'))))));
}
