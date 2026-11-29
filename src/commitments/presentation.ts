import type { CommitmentRecord } from '../read-models/commitment-progress.ts';
import type { Evidence } from './evaluation.ts';
import { formatMinutesAsClock } from '../events.ts';
import { addIsoDays } from '../domain/date.ts';
import type { App } from 'obsidian';
import type { DashboardServices } from '../plugin-services.ts';
import { readPendingDailySources } from '../pending-daily-sources.ts';
import type { ExaminedHumanPluginServices } from '../plugin-services.ts';

export type CommitmentOutcome = CommitmentRecord['outcomes'][number];
export async function loadCommitmentPortfolio(app:App,plugin:DashboardServices & Pick<ExaminedHumanPluginServices,'knownForms'>,
  from:string,through:string,today:string,includeHistory=false):Promise<CommitmentRecord[]>{
  const pending=await readPendingDailySources(app,plugin.knownForms(),addIsoDays(from<today?from:today,-366),today);
  return plugin.database.commitmentPortfolio(plugin.settings.databasePath,from,through,today,pending,plugin.settings.valuationReferenceUnit,includeHistory);
}
export function outcomeEvidence(outcome:CommitmentOutcome):Evidence[]{
  if(outcome.progress)return outcome.progress.evidence;
  const stored=outcome.evidence as {predicates?:Evidence[]}|null;
  return stored?.predicates??[];
}
export function renderOutcome(parent:HTMLElement,record:CommitmentRecord,outcome:CommitmentOutcome,options:{compact?:boolean;onManual?:()=>void}={}):void{
  const passed=outcome.state==='passed'||outcome.state==='open'&&outcome.progress?.passed;
  const state=passed?'passed':outcome.state;
  const row=parent.createDiv({cls:`eh-commitment-row is-${state}`});
  if(record.color)row.style.setProperty('--eh-commitment-color',record.color);
  const head=row.createDiv({cls:'eh-check-heading'});
  const title=head.createSpan({text:`${passed?'✓':state==='failed'?'✕':state==='upcoming'?'◷':'○'} ${record.emoji?record.emoji+' ':''}${record.name}`});
  title.setAttribute('title',record.scopeNames.join(', '));
  if(outcome.progress?.draft)head.createSpan({cls:'eh-commitment-muted',text:'Draft'});
  if(outcome.state==='upcoming'||outcome.end!==outcome.start)head.createSpan({cls:'eh-commitment-muted',text:outcome.end});
  for(const item of outcomeEvidence(outcome)){
    if(item.predicate.kind==='manual')continue;
    const p=item.predicate;
    const display=(n:number)=>p.kind==='duration'?formatMinutesAsClock(n):new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(n);
    const line=row.createDiv({cls:'eh-check-heading'});
    if(!options.compact||p.kind==='money'||p.kind==='fact'||p.kind==='medication'||p.kind==='milestone')line.createSpan({
      text:p.kind==='money'?p.direction+' '+p.currency:p.kind==='fact'?p.field:p.kind==='medication'||p.kind==='milestone'?p.name:p.kind,
    });
    line.createSpan({text:`${display(item.value)} / ${p.compare} ${display(p.target)}`});
    if((p.kind==='duration'||p.kind==='count'||p.kind==='distinct_days')&&p.target>0){
      const track=row.createDiv({cls:'eh-commitment-progress'});
      track.createDiv({cls:'eh-commitment-progress-fill'}).style.width=`${Math.max(0,Math.min(100,item.value/p.target*100))}%`;
    }
  }
  if(outcome.progress?.warning)row.createDiv({cls:'eh-commitment-muted',text:outcome.progress.warning});
  if(outcome.state==='failed'&&!outcome.recorded)row.createDiv({cls:'eh-commitment-muted',text:'Closing date not imported'});
  if(options.onManual)row.createEl('button',{text:'Record manual confirmation'}).addEventListener('click',options.onManual);
}
export function renderCommitmentDetails(parent:HTMLElement,record:CommitmentRecord):void{
  parent.createDiv({cls:'eh-commitment-muted',text:`${record.schedule.kind==='anniversary'?'Yearly on '+record.schedule.monthDay:record.schedule.kind} · ${record.scopeNames.join(', ')} · ${record.domains.join(', ')}`});
  if(record.notes)parent.createEl('p',{text:record.notes});
  if(record.streakEligible)parent.createDiv({text:`Current streak: ${record.streak.continuous} · Longest: ${record.streak.longest}`});
  else parent.createDiv({text:`${record.outcomes.filter(o=>o.state==='passed').length} passed · ${record.outcomes.filter(o=>o.state==='failed').length} failed in selected period`});
  const heatmap=parent.createDiv({cls:'eh-commitment-history'+(['daily','weekdays'].includes(record.schedule.kind)?'':' is-aggregate')});
  if(record.color)heatmap.style.setProperty('--eh-commitment-color',record.color);
  for(const outcome of record.heatmapOutcomes??record.outcomes){
    const square=heatmap.createSpan({cls:`eh-commitment-square is-${outcome.state}`,attr:{title:`${outcome.start}–${outcome.end}: ${outcome.state}`,'aria-label':`${outcome.end}: ${outcome.state}`}});
    square.setAttribute('role','img');
    if('selected' in outcome&&outcome.selected)square.addClass('is-selected-period');
  }
  const history=parent.createEl('details');history.createEl('summary',{text:'Occurrence history and evidence'});
  history.addEventListener('toggle',()=>{
    if(!history.open||history.children.length>1)return;
    const list=history.createDiv({cls:'eh-analysis-table-scroll'});
    for(const outcome of [...record.outcomes].reverse())renderOutcome(list,record,outcome);
  });
}
