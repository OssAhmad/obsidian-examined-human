import type { CommitmentRecord } from '../read-models/commitment-progress.ts';
import type { Evidence } from './evaluation.ts';
import { hasManualCondition } from './definitions.ts';
import { formatMinutesAsClock } from '../events.ts';
import { TFile, type App } from 'obsidian';
import type { DashboardServices } from '../plugin-services.ts';
import { readPendingDailySources } from '../forms/pending-daily-sources.ts';
import type { ExaminedHumanPluginServices } from '../plugin-services.ts';
import { renderSharedHeatmap } from '../heatmap/render.ts';
import { formatDashboardDate } from '../dashboards/DashboardViewBase.ts';
import { CONDITION_FACT_META, EXERCISE_METRICS, type Condition, type Predicate } from './conditions.ts';
import { renderOccurrenceBreakdown } from './evidence-presentation.ts';
import { dailyNutritionThresholds } from '../daily/request.ts';

export type CommitmentOutcome = CommitmentRecord['outcomes'][number];
export function commitmentScopeLabel(record:CommitmentRecord):string{
  return record.scopes.map(scope=>{
    const name=record.scopeNames[record.scopeIds.indexOf(scope.id)]??'#'+scope.id;
    return name+(scope.recursive?' + descendants':'');
  }).join(', ');
}
export async function loadCommitmentPortfolio(app:App,plugin:Pick<ExaminedHumanPluginServices,'database'|'settings'|'knownForms'>,
  from:string,through:string,today:string,includeHistory=false,commitmentId?:number,fresh?:{date:string;sourcePath:string}):Promise<CommitmentRecord[]>{
  const forms=plugin.knownForms();
  return plugin.database.commitmentPortfolio(
    plugin.settings.databasePath,
    from,
    through,
    today,
    async (neededDates) => {
      const sorted = [...neededDates].sort();
      const pending = new Map(await readPendingDailySources(app, forms, sorted[0], sorted[sorted.length - 1], neededDates));
      if (fresh && neededDates.has(fresh.date)) {
        const file = app.vault.getAbstractFileByPath(fresh.sourcePath);
        const matches = forms.filter(form => form.kind === 'daily' && form.date === fresh.date);
        // A just-written note may not have reached Obsidian's cachedRead yet.
        // Retain duplicate-source protection and read the actual staged text.
        if (file instanceof TFile && matches.length <= 1 && (!matches.length || matches[0].filePath === fresh.sourcePath))
          pending.set(fresh.date, await app.vault.read(file));
        else pending.set(fresh.date, null);
      }
      return pending;
    },
    plugin.settings.valuationReferenceUnit,
    includeHistory,
    commitmentId,
    {thresholds:dailyNutritionThresholds(plugin.settings),sleepBoundary:plugin.settings.sleepDayBoundaryHour},
  );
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
  options:{compact?:boolean;onManual?:()=>Promise<void>|void;manualDate?:string;manualStatus?:(record:CommitmentRecord)=>{checked:boolean;draft:boolean}|undefined}={}):void{
  const row=parent.createDiv({cls:'eh-commitment-row'});
  const head=row.createDiv({cls:'eh-check-heading'});
  const identity=head.createDiv({cls:'eh-check-identity'});
  const glyph=options.onManual?identity.createEl('button',{cls:'eh-check-toggle eh-text-control',attr:{type:'button'}}):
    identity.createSpan({cls:'eh-check-symbol'});
  const title=identity.createSpan();
  const metadata=head.createDiv({cls:'eh-check-meta'});
  const evidenceHost=row.createDiv({cls:'eh-check-evidence'});
  let previousState='',previousSymbol='',animationTimer:number|undefined;
  let visual:OutcomeVisual|null=null;
  let bars:HTMLElement[]=[];
  const animateFrom=(before:OutcomeVisual)=>{
    if(!visual||before.signature===visual.signature)return;
    glyph.removeClass('eh-check-animated');
    if(animationTimer!==undefined)(window.clearTimeout??globalThis.clearTimeout)(animationTimer);
    void glyph.offsetWidth;
    glyph.addClass('eh-check-animated');
    animationTimer=(window.setTimeout??globalThis.setTimeout)(()=>glyph.removeClass('eh-check-animated'),240) as unknown as number;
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
      button.addClass('is-staging');
      void Promise.resolve(options.onManual?.()).finally(()=>{
        staging=false;
        button.removeAttribute('aria-disabled');
        button.removeAttribute('aria-busy');
        button.removeClass('is-staging');
      });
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
    if(previousState!==visualState){if(previousState)row.removeClass('is-'+previousState);row.addClass('is-'+visualState);previousState=visualState;}
    if(inProgress||(local?.checked&&visualState==='open'))row.addClass('is-in-progress');
    else row.removeClass('is-in-progress');
    if(symbol!==previousSymbol)glyph.setText(symbol);
    previousSymbol=symbol;
    if(options.onManual){
      glyph.setAttribute('aria-label',checked?'Remove manual confirmation':'Record manual confirmation');
      glyph.setAttribute('aria-pressed',String(checked));
    }
    title.setText(`${current.emoji?current.emoji+' ':''}${current.name}`);
    title.setAttribute('aria-label',current.name+' · '+current.scopeNames.join(', '));
    metadata.empty();
    if(local?.draft||value.progress?.draft)metadata.createSpan({cls:'eh-draft-pill',text:'Draft'});
    if(value.state==='upcoming'||value.end!==value.start)metadata.createSpan({cls:'eh-commitment-muted',text:value.end});
    evidenceHost.empty();
    const before=visual;
    const evidence=outcomeEvidence(value);
    bars=[];
    const displayed: Array<{predicate:Predicate; item?:Evidence}> = evidence.length
      ? evidence.map(item=>({predicate:item.predicate,item}))
      : numericConditions(current.condition).map(predicate=>({predicate}));
    for(const {predicate:p,item} of displayed){
      if(p.kind==='manual')continue;
      const line=evidenceHost.createDiv({cls:'eh-check-heading'});
      if(!options.compact||p.kind==='money'||p.kind==='exercise'||p.kind==='fact'||p.kind==='medication'||p.kind==='milestone')line.createSpan({
        text:p.kind==='money'?p.direction+' '+p.currency:p.kind==='exercise'?EXERCISE_METRICS[p.metric].label+(p.exercise?': '+p.exercise:''):p.kind==='fact'?(CONDITION_FACT_META[p.field]?.label ?? p.field):p.kind==='medication'||p.kind==='milestone'?p.name:p.kind,
      });
      line.createSpan({text:item?displayEvidence(item):'Not evaluated'});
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
        const track=evidenceHost.createDiv({cls:'eh-commitment-progress'+(calorieLimit ? ' eh-calorie-limit-progress' : '')+' is-'+status,
          attr: { role:'img', 'aria-label':!item?'Not evaluated':item.passed?'Target satisfied':status==='progress'?'In progress':'Target not satisfied' } });
        const fill=track.createDiv({cls:'eh-commitment-progress-fill'});
        fill.style.width=numericWidth(p,item);
        bars.push(fill);
      }
    }
    visual={signature:JSON.stringify([visualState,symbol,checked,local?.draft||value.progress?.draft,evidence.map(item=>[item.value,item.passed])]),
      widths:bars.map(bar=>bar.style.width)};
    if(before)animateFrom(before);
    if(value.progress?.warning)evidenceHost.createDiv({cls:'eh-commitment-muted',text:value.progress.warning});
    if(value.state==='failed'&&!value.recorded)evidenceHost.createDiv({cls:'eh-commitment-muted',text:'Closing date not imported'});
  };
  outcomeHandles.set(row,{id:record.id,start:outcome.start,end:outcome.end,update,visual:()=>visual,animateFrom});
  update(record,outcome);
}
export interface CommitmentHeatmapContext {app:App;services:DashboardServices;today:string;from:string|null;through:string}
export function renderCommitmentDetails(parent:HTMLElement,record:CommitmentRecord,context:CommitmentHeatmapContext):void{
  parent.createDiv({cls:'eh-commitment-muted',text:`${record.schedule.kind==='anniversary'?'Yearly on '+record.schedule.monthDay:record.schedule.kind} · ${commitmentScopeLabel(record)} · ${record.domains.join(', ')}`});
  if(record.notes)parent.createEl('p',{text:record.notes});
  if(record.streakEligible)parent.createDiv({text:`Current streak: ${record.streak.continuous} · Longest: ${record.streak.longest}`});
  else parent.createDiv({text:`${record.outcomes.filter(o=>o.state==='passed').length} passed · ${record.outcomes.filter(o=>o.state==='failed').length} failed in selected period`});
  const heatmap=parent.createDiv({cls:'eh-commitment-heatmap-panel'});
  const settings=context.services.settings;
  renderSharedHeatmap(heatmap,{app:context.app,key:'commitment:'+record.id,today:context.today,from:context.from??record.start,through:context.through,
    color:record.color??'var(--color-green)',firstDay:settings.firstDayOfWeek,birthday:settings.birthday,
    load:range=>context.services.database.commitmentHeatmap(settings.databasePath,record,range,settings.firstDayOfWeek,context.today)});
  const history=parent.createEl('details');history.createEl('summary',{text:'Evidence'});
  history.addEventListener('toggle',()=>{
    if(!history.open||history.children.length>1)return;
    const list=history.createDiv({cls:'eh-occurrence-history'});
    for(const outcome of [...record.outcomes].reverse()){
      const {visualState,symbol}=outcomePresentation(record,outcome,context.today);
      const row=list.createDiv({cls:'eh-occurrence-line is-'+visualState});
      const dates=outcome.start===outcome.end?formatDashboardDate(outcome.start):`${formatDashboardDate(outcome.start)} – ${formatDashboardDate(outcome.end)}`;
      row.createSpan({text:`${symbol} ${dates}`});
      const evidence = outcomeEvidence(outcome);
      row.createSpan({text:evidence.map(item => {
        if (item.predicate.kind !== 'fact') return displayEvidence(item);
        return (CONDITION_FACT_META[item.predicate.field]?.label ?? item.predicate.field) + ': ' + displayEvidence(item);
      }).join(' · ') || (!outcome.recorded && outcome.state === 'failed' ? 'Closing date not imported' : outcome.state === 'unevaluated' ? 'Not evaluated' : outcome.state), cls:'eh-commitment-muted'});
      if (evidence.length) {
        const drilldown = row.createEl('details', { cls: 'eh-evidence-breakdown' });
        drilldown.createEl('summary', { text: 'Contributing records' });
        drilldown.addEventListener('toggle', () => {
          if (!drilldown.open || drilldown.children.length > 1) return;
          renderOccurrenceBreakdown(drilldown, evidence, new Map(record.scopeIds.map((id,i)=>[id,record.scopeNames[i]])));
        });
      }
    }
  });
}
