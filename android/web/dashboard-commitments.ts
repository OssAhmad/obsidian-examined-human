import type { Page } from './app.ts';
import type { CommitmentRecord } from '../../src/read-models/commitment-progress.ts';
import { dashboardElement as el } from '../../src/dashboards/dashboard-render.ts';
import { createCommitmentPortfolioState, renderCommitmentPortfolio } from '../../src/commitments/portfolio-render.ts';
import { renderPortableCommitmentDetails } from '../../src/commitments/outcome-render.ts';
import { disposeHeatmaps, renderSharedHeatmap } from '../../src/heatmap/render.ts';
import { hasManualCondition } from '../../src/commitments/definitions.ts';
import { matchingConfirmationRows } from '../../src/commitments/manual-interaction.ts';
import { addRow } from './edit.ts';
import { report } from './ui.ts';

let currentDatabase: string | undefined;
let state = createCommitmentPortfolioState('all');

export async function dashboardCommitments(page: Page): Promise<HTMLElement> {
  const {start,end,today}=page.ctx();
  const records = await page.db.query('commitments',start,end,true) as CommitmentRecord[];
  if(currentDatabase!==page.db.name){
    currentDatabase=page.db.name;
    state=createCommitmentPortfolioState('all');
  }
  const host=document.createElement('section');
  host.className='examined-human-domain-view examined-human-commitments-view';
  const actions=el(host,'div',{cls:'examined-human-toolbar-actions'});
  el(actions,'button',{type:'button',text:"Open today's checkoffs"})
    .addEventListener('click',()=>page.navigate('daily',today));
  renderCommitmentPortfolio(host,records,state,{
    today,preserveExistingChildren:true,dispose:disposeHeatmaps,onError:report,
    manual:record=>record.start<=today&&hasManualCondition(record.condition)?
      ()=>openAndroidManualCommitment(page,record,today,()=>host.isConnected):undefined,
    renderDetails:(parent,record)=>renderAndroidCommitmentDetails(parent,record,page),
  });
  return host;
}

export async function openAndroidManualCommitment(page: Page, record: CommitmentRecord, date: string, alive=()=>true): Promise<void> {
  if(page.ctx().date!==date){await page.navigate('daily',date);return;}
  const day=await page.db.query('daily');
  if(!alive()||page.ctx().date!==date)return;
  const existing=matchingConfirmationRows(day.editor.sections.Commitments,record.id,record.name);
  if(existing.length>1){await page.navigate('daily',date);return;}
  await addRow(page,'Commitments',existing[0],{commitment:'#'+record.id});
}

export function renderAndroidCommitmentDetails(parent: HTMLElement,record: CommitmentRecord,page: Page): void {
  const {start,end,today,settings}=page.ctx();
  renderPortableCommitmentDetails(parent,record,{
    today,openDay:date=>page.navigate('daily',date),
    historyLabel:outcome=>(outcome as typeof outcome & {draftReview?:boolean}).draftReview?'Under review':undefined,
    renderHeatmap:(target,current)=>renderSharedHeatmap(target,{
      app:{
        loadLocalStorage:key=>{try {return JSON.parse(localStorage.getItem(key)??'null');}catch{return null;}},
        saveLocalStorage:(key,value)=>{try {localStorage.setItem(key,JSON.stringify(value));}catch{/* preferences are optional */}},
      },
      key:'commitment:'+current.id,from:start,through:end,today,
      firstDay:settings.firstDay,birthday:settings.birthday,color:current.color??'var(--color-green)',
      load:range=>page.db.query('commitmentHeatmap',current,range,settings.firstDay),
    }),
  });
}
