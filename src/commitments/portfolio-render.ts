import type { CommitmentRecord } from '../read-models/commitment-progress.ts';
import { dashboardElement as el } from '../dashboards/dashboard-render.ts';
import { commitmentScopeLabel, renderOutcome } from './outcome-render.ts';

export interface CommitmentPortfolioState {
  search: string;
  status: string;
  cadence: string;
  domain: string;
  expanded: Set<number>;
}
export function createCommitmentPortfolioState(status = 'active'): CommitmentPortfolioState {
  return {search:'', status, cadence:'all', domain:'all', expanded:new Set()};
}
export interface CommitmentPortfolioHost {
  today: string;
  dispose?: (host: ParentNode) => void;
  manual?: (record: CommitmentRecord) => (()=>Promise<void>|void) | undefined;
  onError?: (error: unknown) => void;
  preserveExistingChildren?: boolean;
  renderDetails: (host: HTMLElement, record: CommitmentRecord) => void;
}
const archived = new Set(['expired','discontinued','superseded']);
const cadences=['all','once','daily','weekdays','weekly','monthly','seasonal','yearly','anniversary'];
const domains=['all','sessions','finance','exercise','nutrition','daily','health','manual','milestones','sql'];

/** Both hosts own range selection and data access; this renderer owns the shared
 * native portfolio body, live rows and deferred expansion. */
export function renderCommitmentPortfolio(root: HTMLElement, records: readonly CommitmentRecord[],
  state: CommitmentPortfolioState, host: CommitmentPortfolioHost): void {
  if(!host.preserveExistingChildren){host.dispose?.(root);root.replaceChildren();}
  const search=el(root,'input',{type:'search',value:state.search,attr:{
    'aria-label':'Search commitments',placeholder:'Search commitment or engagement',
  }});
  const filters=el(root,'div',{cls:'eh-portfolio-filters'});
  const list=el(root,'div',{cls:'eh-portfolio-list'});
  const draw=()=>{
    host.dispose?.(list);
    list.replaceChildren();
    const needle=state.search.trim().toLowerCase();
    const filtered=records.filter(r=>[r.name,...r.scopeNames].some(n=>n.toLowerCase().includes(needle))&&
      (state.status==='all'||state.status==='archived'&&archived.has(r.lifecycle)||r.lifecycle===state.status)&&
      (state.cadence==='all'||r.schedule.kind===state.cadence)&&(state.domain==='all'||r.domains.some(d=>d===state.domain)));
    for(const record of filtered){
      const card=el(list,'details',{cls:'eh-portfolio-card'});
      const summary=el(card,'summary');
      el(summary,'span',{text:(record.emoji?record.emoji+' ':'')+record.name});
      el(summary,'span',{cls:'eh-commitment-muted',text:record.lifecycle+' / '+commitmentScopeLabel(record)});
      const open=record.outcomes.find(o=>o.state==='open');
      if(open)renderOutcome(card,record,open,{compact:true,manualDate:host.today,onManual:host.manual?.(record),onError:host.onError});
      let detailsHost:HTMLElement|null=null;
      const mountDetails=()=>{
        if(card.open&&!detailsHost){
          detailsHost=el(card,'div');
          host.renderDetails(detailsHost,record);
        } else if(!card.open&&detailsHost){
          host.dispose?.(detailsHost);
          detailsHost.remove();
          detailsHost=null;
        }
      };
      card.open=state.expanded.has(record.id);
      mountDetails();
      card.addEventListener('toggle',()=>{
        if(!list.contains(card))return;
        if(card.open)state.expanded.add(record.id);
        else state.expanded.delete(record.id);
        mountDetails();
      });
    }
    if(!filtered.length)el(list,'div',{text:'No commitments matching these filters.'});
  };
  const filter=(label:string,values:readonly string[],key:'status'|'cadence'|'domain')=>{
    const control=el(filters,'select',{attr:{'aria-label':label}});
    for(const value of values)el(control,'option',{text:value,value});
    control.value=state[key];
    control.addEventListener('change',()=>{state[key]=control.value;draw();});
  };
  filter('Commitment status',['active','scheduled','archived','all'],'status');
  filter('Commitment cadence',cadences,'cadence');
  filter('Evidence domain',domains,'domain');
  search.addEventListener('input',()=>{state.search=search.value;draw();});
  draw();
}
