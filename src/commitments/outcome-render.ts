import type { CommitmentRecord } from '../read-models/commitment-progress.ts';
import type { Evidence } from './evaluation.ts';
import { hasManualCondition } from './definitions.ts';
import { formatMinutesAsClock } from '../events.ts';
import { dashboardElement as el, formatDashboardDate } from '../dashboards/dashboard-render.ts';
import { CONDITION_FACT_META, EXERCISE_METRICS, describeConditionPlain, type Condition, type Predicate } from './conditions.ts';
import { renderOccurrenceBreakdown } from './evidence-presentation.ts';

export type CommitmentOutcome = CommitmentRecord['outcomes'][number];
export function commitmentScopeLabel(record:CommitmentRecord):string{
  return record.scopes.map(scope=>{
    const name=record.scopeNames[record.scopeIds.indexOf(scope.id)]??'#'+scope.id;
    return name+(scope.recursive?' + descendants':'');
  }).join(', ');
}
export function outcomeEvidence(outcome:CommitmentOutcome):Evidence[]{
  if(outcome.progress)return outcome.progress.evidence;
  const stored=outcome.evidence as {predicates?:Evidence[]}|null;
  return Array.isArray(stored?.predicates) ? stored.predicates : [];
}
function displayEvidence(item:Evidence):string{
  const p=item.predicate;
  if(p.kind==='manual')return item.passed?'Manual confirmed':'Manual not confirmed';
  if(p.kind==='sql')return item.passed?'SQL: Pass':'SQL: Fail';
  const display=(n:number)=>p.kind==='duration'?formatMinutesAsClock(n):new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(n);
  if (p.kind === 'exercise') return display(item.value) + ' / ' + display(p.target) + ' ' + EXERCISE_METRICS[p.metric].unit;
  if (p.kind === 'fact' && CONDITION_FACT_META[p.field]?.unit)
    return display(item.value) + ' / ' + display(p.target) + ' ' + CONDITION_FACT_META[p.field].unit;
  return display(item.value) + ' / ' + display(p.target);
}
type NumericPredicate = Exclude<Predicate, { kind:'manual' } | { kind:'sql' }>;
function numericConditions(node:Condition|null|undefined):NumericPredicate[]{
  if(!node)return [];
  if('left' in node)return [...numericConditions(node.left),...numericConditions(node.right)];
  return 'target' in node?[node]:[];
}
function numericWidth(p:NumericPredicate,item:Evidence|undefined):string{
  if(!item)return '0%';
  const ratio=p.target===0?(item.passed||item.value!==0?1:0):item.value/p.target;
  return `${Math.max(0,Math.min(100,ratio*100))}%`;
}
interface OutcomeVisual { signature:string; widths:string[] }
interface OutcomeHandle {
  id:number; start:string; end:string;
  update:(record:CommitmentRecord,outcome:CommitmentOutcome)=>void;
  visual:()=>OutcomeVisual|null;
  animateFrom:(before:OutcomeVisual)=>void;
}
const outcomeHandles=new WeakMap<HTMLElement,OutcomeHandle>();
const outcomeKey=(handle:OutcomeHandle)=>`${handle.id}:${handle.start}:${handle.end}`;

export function captureCommitmentFeedback(root:HTMLElement):Map<string,OutcomeVisual>{
  const visuals=new Map<string,OutcomeVisual>();
  for(const row of Array.from(root.querySelectorAll<HTMLElement>('.eh-commitment-row'))){
    const handle=outcomeHandles.get(row),visual=handle?.visual();
    if(handle&&visual)visuals.set(outcomeKey(handle),visual);
  }
  return visuals;
}

export function restoreCommitmentFeedback(root:HTMLElement,before:ReadonlyMap<string,OutcomeVisual>):void{
  if(!before.size)return;
  for(const row of Array.from(root.querySelectorAll<HTMLElement>('.eh-commitment-row'))){
    const handle=outcomeHandles.get(row);
    const previous=handle&&before.get(outcomeKey(handle));
    if(previous)handle.animateFrom(previous);
  }
}

/** Patch only registered visible cards for the changed occurrence. No view
 * rebuild, no replacement of the checkbox DOM, and no expensive heatmap redraw. */
export function patchRenderedCommitments(root:HTMLElement,records:CommitmentRecord[]):number{
  const byId=new Map(records.map(record=>[record.id,record]));
  let patched=0;
  for(const row of Array.from(root.querySelectorAll<HTMLElement>('.eh-commitment-row'))){
    const handle=outcomeHandles.get(row);if(!handle)continue;
    const record=byId.get(handle.id);if(!record)continue;
    const outcome=record.outcomes.find(o=>o.start===handle.start&&o.end===handle.end);
    if(!outcome)continue;
    handle.update(record,outcome);patched++;
  }
  return patched;
}
function hasPartialProgress(value:CommitmentOutcome):boolean{
  const evidence=outcomeEvidence(value);
  return evidence.some(item=>{
    const p=item.predicate;
    if(p.kind==='manual'||p.kind==='sql')return item.passed;
    if('compare' in p&&(p.compare==='<'||p.compare==='<='))return item.value>0&&item.passed;
    return item.value>0;
  });
}
function outcomePresentation(record:CommitmentRecord,value:CommitmentOutcome,manualDate?:string,hasToggle=false):{
  visualState:'passed'|'failed'|'open'|'upcoming';
  symbol:string;
  checked:boolean;
  inProgress:boolean;
}{
  const passed=value.state==='passed'||value.state==='open'&&Boolean(value.progress?.passed);
  const checkable=hasToggle||(record.condition!=null&&hasManualCondition(record.condition));
  const checked=Boolean(manualDate&&value.progress?.manualDates?.includes(manualDate));
  const manualVerified=checked||Boolean(value.progress?.evidence.some(item=>item.predicate.kind==='manual'&&item.passed));
  const partial=!passed&&(value.state==='open'||value.state==='unevaluated')&&(manualVerified||hasPartialProgress(value));
  if(passed)return {visualState:'passed',symbol:'✓',checked,inProgress:false};
  if(value.state==='upcoming')return {visualState:'upcoming',symbol:'◷',checked,inProgress:false};
  if(value.state==='failed')return {visualState:'failed',symbol:'✕',checked,inProgress:false};
  if(checkable)return {visualState:'open',symbol:manualVerified?'◉':'○',checked,inProgress:partial};
  // Open non-manual commitments show blue partial progress (◔) or neutral open (◌), never ○ (reserved for manual toggles) or ✕.
  return {visualState:'open',symbol:partial?'◔':'◌',checked,inProgress:partial};
}
export function renderOutcome(parent:HTMLElement,record:CommitmentRecord,outcome:CommitmentOutcome,
  options:{compact?:boolean;onManual?:()=>Promise<void>|void;manualDate?:string;onError?:(error:unknown)=>void;manualStatus?:(record:CommitmentRecord)=>{checked:boolean;draft:boolean}|undefined}={}):void{
  const row=el(parent,'div',{cls:'eh-commitment-row'});
  const head=el(row,'div',{cls:'eh-check-heading'});
  const identity=el(head,'div',{cls:'eh-check-identity'});
  const glyph=options.onManual?el(identity,'button',{cls:'eh-check-toggle eh-text-control',attr:{type:'button'}}):
    el(identity,'span',{cls:'eh-check-symbol'});
  const title=el(identity,'span');
  const metadata=el(head,'div',{cls:'eh-check-meta'});
  const evidenceHost=el(row,'div',{cls:'eh-check-evidence'});
  let previousState='',previousSymbol='',animationTimer:number|undefined;
  let visual:OutcomeVisual|null=null;
  let bars:HTMLElement[]=[];
  const animateFrom=(before:OutcomeVisual)=>{
    if(!visual||before.signature===visual.signature)return;
    glyph.classList.remove('eh-check-animated');
    const window=parent.ownerDocument.defaultView;
    if(animationTimer!==undefined)window?.clearTimeout(animationTimer);
    void glyph.offsetWidth;
    glyph.classList.add('eh-check-animated');
    animationTimer=window?.setTimeout(()=>glyph.classList.remove('eh-check-animated'),240);
    for(const [index,bar] of bars.entries()){
      const prior=before.widths[index], target=visual.widths[index];
      if(!prior||prior===target)continue;
      bar.style.width=prior;
      void bar.offsetWidth;
      bar.style.width=target;
    }
  };
  if(options.onManual){
    const button=glyph as HTMLButtonElement;
    let staging=false;
    button.addEventListener('click',()=>{
      if(staging)return;
      staging=true;
      button.setAttribute('aria-disabled','true');
      button.setAttribute('aria-busy','true');
      button.classList.add('is-staging');
      void (async()=>{
        try {
          // Start in this click event so host editors can capture the active day
          // and callers can await the action they captured synchronously.
          await options.onManual?.();
        } catch(error) {
          if(options.onError)options.onError(error);
          else console.error('Examined Human: Could not change manual confirmation.',error);
        } finally {
          staging=false;
          button.removeAttribute('aria-disabled');
          button.removeAttribute('aria-busy');
          button.classList.remove('is-staging');
        }
      })();
    });
  }
  const update=(current:CommitmentRecord,value:CommitmentOutcome)=>{
    const base=outcomePresentation(current,value,options.manualDate,Boolean(options.onManual));
    const local=options.onManual?options.manualStatus?.(current):undefined;
    const checked=local?.checked??base.checked;
    const {visualState,inProgress}=base;
    // The checkbox shows the selected day's saved confirmation independently
    // of the occurrence's official result (including past and future dates).
    const symbol=local ? (checked?'✓':'○') : base.symbol;
    if(current.color)row.style.setProperty('--eh-commitment-color',current.color);
    else row.style.removeProperty?.('--eh-commitment-color');
    if(previousState!==visualState){if(previousState)row.classList.remove('is-'+previousState);row.classList.add('is-'+visualState);previousState=visualState;}
    if(inProgress||(local?.checked&&visualState==='open'))row.classList.add('is-in-progress');
    else row.classList.remove('is-in-progress');
    if(symbol!==previousSymbol)glyph.textContent=(symbol);
    previousSymbol=symbol;
    if(options.onManual){
      glyph.setAttribute('aria-label',checked?'Remove manual confirmation':'Record manual confirmation');
      glyph.setAttribute('aria-pressed',String(checked));
    }
    title.textContent=(`${current.emoji?current.emoji+' ':''}${current.name}`);
    title.setAttribute('aria-label',current.name+' · '+current.scopeNames.join(', '));
    metadata.replaceChildren();
    if(local?.draft||value.progress?.draft)el(metadata,'span',{cls:'eh-draft-pill',text:'Draft'});
    if(value.state==='upcoming'||value.end!==value.start)el(metadata,'span',{cls:'eh-commitment-muted',text:value.end});
    evidenceHost.replaceChildren();
    const before=visual;
    const evidence=outcomeEvidence(value);
    bars=[];
    const displayed: Array<{predicate:Predicate; item?:Evidence}> = evidence.length
      ? evidence.map(item=>({predicate:item.predicate,item}))
      : numericConditions(current.condition).map(predicate=>({predicate}));
    for(const {predicate:p,item} of displayed){
      if(p.kind==='manual')continue;
      const line=el(evidenceHost,'div',{cls:'eh-check-heading'});
      if(!options.compact||p.kind==='money'||p.kind==='exercise'||p.kind==='fact'||p.kind==='medication'||p.kind==='milestone')el(line,'span',{
        text:p.kind==='money'?p.direction+' '+p.currency:p.kind==='exercise'?EXERCISE_METRICS[p.metric].label+(p.exercise?': '+p.exercise:''):p.kind==='fact'?(CONDITION_FACT_META[p.field]?.label ?? p.field):p.kind==='medication'||p.kind==='milestone'?p.name:p.kind,
      });
      el(line,'span',{text:item?displayEvidence(item):'Not evaluated'});
      const limitPredicate = 'compare' in p && (p.compare === '<' || p.compare === '<=');
      const calorieLimit = p.kind === 'fact' && p.field === 'nutrition.calories' && (p.compare === '<' || p.compare === '<=');
      if ('target' in p) {
        const exceededLimit = Boolean(item && limitPredicate && !item.passed);
        const status = !item
          ? 'pending'
          : item.passed
            ? 'met'
            : value.state === 'failed' || exceededLimit
              ? 'unmet'
              : item.value > 0
                ? 'progress'
                : 'pending';
        const track=el(evidenceHost,'div',{cls:'eh-commitment-progress'+(calorieLimit ? ' eh-calorie-limit-progress' : '')+' is-'+status,
          attr: { role:'img', 'aria-label':!item?'Not evaluated':item.passed?'Target satisfied':status==='progress'?'In progress':'Target not satisfied' } });
        const fill=el(track,'div',{cls:'eh-commitment-progress-fill'});
        fill.style.width=numericWidth(p,item);
        bars.push(fill);
      }
    }
    visual={signature:JSON.stringify([visualState,symbol,checked,local?.draft||value.progress?.draft,evidence.map(item=>[item.value,item.passed])]),
      widths:bars.map(bar=>bar.style.width)};
    if(before)animateFrom(before);
    if(value.progress?.warning)el(evidenceHost,'div',{cls:'eh-commitment-muted',text:value.progress.warning});
    if(value.state==='failed'&&!value.recorded)el(evidenceHost,'div',{cls:'eh-commitment-muted',text:'Closing date not imported'});
  };
  outcomeHandles.set(row,{id:record.id,start:outcome.start,end:outcome.end,update,visual:()=>visual,animateFrom});
  update(record,outcome);
}
export interface CommitmentDetailsHost {
  today: string;
  renderHeatmap?: (host: HTMLElement, record: CommitmentRecord) => void;
  openDay?: (date: string) => unknown;
  historyLabel?: (outcome: CommitmentOutcome) => string | undefined;
}
export function renderPortableCommitmentDetails(parent:HTMLElement,record:CommitmentRecord,context:CommitmentDetailsHost):void{
  el(parent,'div',{cls:'eh-commitment-muted',text:`${record.schedule.kind==='anniversary'?'Yearly on '+record.schedule.monthDay:record.schedule.kind} · ${commitmentScopeLabel(record)} · ${record.domains.join(', ')}`});
  if(record.notes)el(parent,'p',{text:record.notes});
  if(record.streakEligible)el(parent,'div',{text:`Current streak: ${record.streak.continuous} · Longest: ${record.streak.longest}`});
  else el(parent,'div',{text:`${record.outcomes.filter(o=>o.state==='passed').length} passed · ${record.outcomes.filter(o=>o.state==='failed').length} failed in selected period`});
  el(parent,'p',{cls:'eh-commitment-muted',text:describeConditionPlain(record.condition)});
  if(context.renderHeatmap)context.renderHeatmap(el(parent,'div',{cls:'eh-commitment-heatmap-panel'}),record);
  const history=el(parent,'details');el(history,'summary',{text:'Evidence'});
  history.addEventListener('toggle',()=>{
    if(!history.open||history.children.length>1)return;
    const list=el(history,'div',{cls:'eh-occurrence-history'});
    for(const outcome of [...record.outcomes].reverse()){
      const {visualState,symbol}=outcomePresentation(record,outcome,context.today);
      const row=el(list,'div',{cls:'eh-occurrence-line is-'+visualState});
      const dates=outcome.start===outcome.end?formatDashboardDate(outcome.start):`${formatDashboardDate(outcome.start)} – ${formatDashboardDate(outcome.end)}`;
      el(row,'span',{text:`${symbol} ${dates}`});
      const evidence = outcomeEvidence(outcome);
      const historyLabel=context.historyLabel?.(outcome);
      el(row,'span',{text:evidence.map(item => {
        if (item.predicate.kind !== 'fact') return displayEvidence(item);
        return (CONDITION_FACT_META[item.predicate.field]?.label ?? item.predicate.field) + ': ' + displayEvidence(item);
      }).join(' · ') || (!outcome.recorded && outcome.state === 'failed' ? 'Closing date not imported' : outcome.state === 'unevaluated' ? 'Not evaluated' : outcome.state), cls:'eh-commitment-muted'});
      if(historyLabel)el(row,'span',{cls:'eh-commitment-muted',text:historyLabel});
      if(context.openDay)el(row,'button',{text:'Open day',type:'button',
        attr:{'aria-label':'Open Daily Assessment for '+outcome.end}}).addEventListener('click',()=>context.openDay?.(outcome.end));
      if (evidence.length) {
        const drilldown = el(row,'details', { cls: 'eh-evidence-breakdown' });
        el(drilldown,'summary', { text: 'Contributing records' });
        drilldown.addEventListener('toggle', () => {
          if (!drilldown.open || drilldown.children.length > 1) return;
          renderOccurrenceBreakdown(drilldown, evidence, new Map(record.scopeIds.map((id,i)=>[id,record.scopeNames[i]])));
        });
      }
    }
  });
}
