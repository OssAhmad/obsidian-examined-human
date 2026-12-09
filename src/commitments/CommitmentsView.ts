import { moment, WorkspaceLeaf } from 'obsidian';
import { disposeHeatmaps } from '../heatmap/render.ts';
import { COMMITMENTS_VIEW_TYPE } from '../sidebar/dashboard-navigation.ts';
import type { CommandServices } from '../plugin-services.ts';
import { ReadingView } from '../refresh/reading-view.ts';
import { bindRefreshButton } from '../refresh/refresh-button.ts';
import { loadCommitmentPortfolio, renderCommitmentDetails, renderOutcome, commitmentScopeLabel } from './presentation.ts';
import { addIsoDays } from '../domain/date.ts';
import { resolveDateRange } from '../analytics/spec.ts';
import { renderPeriodControl } from '../dashboards/dashboard-range.ts';
import { hasManualCondition } from './definitions.ts';
import { recordManualConfirmation } from '../daily/daily-entry-ui.ts';

export class CommitmentsView extends ReadingView {
  private generation=0;
  private search='';
  private status='active';
  private cadence='all';
  private domain='all';
  private range='past-365-days';
  private expanded=new Set<number>();
  constructor(leaf: WorkspaceLeaf, private plugin: CommandServices) { super(leaf, plugin); }
  getViewType(): string { return COMMITMENTS_VIEW_TYPE; }
  getDisplayText(): string { return 'Examined Human — Commitments'; }
  getIcon(): string { return 'list-checks'; }
  protected sourceNotePath():string[]{return this.plugin.knownForms().filter(f=>f.kind==='daily').map(f=>f.filePath);}
  async onOpen(): Promise<void> { this.startReadingUpdates();await this.refresh(); }
  async onClose(): Promise<void> { this.generation++;this.stopReadingUpdates();disposeHeatmaps(this.contentEl);this.contentEl.empty(); }
  protected async refreshContent(): Promise<void> {
    const generation=++this.generation;
    disposeHeatmaps(this.contentEl);this.contentEl.empty();this.contentEl.addClass('examined-human-domain-view');this.contentEl.addClass('examined-human-commitments-view');
    const header=this.contentEl.createDiv({cls:'examined-human-toolbar'});
    header.createEl('h2',{text:'Commitments'});
    const controls=header.createDiv({cls:'examined-human-toolbar-actions'});
    const today=moment().format('YYYY-MM-DD');
    const selection=renderPeriodControl(controls,this.app,'commitments',this.range,(value)=>{this.range=value;void this.refresh();});
    this.range=selection;
    bindRefreshButton(controls.createEl('button',{text:'Refresh'}),()=>this.plugin.refreshViews());
    const search=this.contentEl.createEl('input',{type:'search',placeholder:'Search commitment or engagement',value:this.search});
    const filters=this.contentEl.createDiv({cls:'eh-portfolio-filters'});
    const select=(items:string[],value:string,fn:(v:string)=>void)=>{const el=filters.createEl('select');for(const item of items)el.createEl('option',{text:item,value:item});el.value=value;el.addEventListener('change',()=>fn(el.value));return el;};
    const list=this.contentEl.createDiv({cls:'eh-portfolio-list'});
    list.createDiv({text:'Loading commitments…'});
    try{
      const range=resolveDateRange(this.range,today,this.plugin.settings.firstDayOfWeek);
      const from=range?.from??addIsoDays(today,-3290),through=range?.to??addIsoDays(today,365);
      const records=await loadCommitmentPortfolio(this.app,this.plugin,from,through,today,true);
      if(generation!==this.generation)return;
      const draw=()=>{
        disposeHeatmaps(list);list.empty();
        const needle=this.search.trim().toLowerCase();
        const filtered=records.filter(r=>[r.name,...r.scopeNames].some(n=>n.toLowerCase().includes(needle))&&
          (this.status==='all'||this.status==='archived'&&['expired','discontinued','superseded'].includes(r.lifecycle)||r.lifecycle===this.status)&&
          (this.cadence==='all'||r.schedule.kind===this.cadence)&&(this.domain==='all'||r.domains.some(d=>d===this.domain)));
        for(const record of filtered){
          const card=list.createEl('details',{cls:'eh-portfolio-card'});
          const summary=card.createEl('summary');
          summary.createSpan({text:`${record.emoji??''} ${record.name}`.trim()});
          summary.createSpan({cls:'eh-commitment-muted',text:`${record.lifecycle} · ${commitmentScopeLabel(record)}`});
          const open=record.outcomes.find(o=>o.state==='open');
          if(open)renderOutcome(card,record,open,{compact:true,manualDate:today,onManual:today>=record.start&&hasManualCondition(record.condition)?
            ()=>recordManualConfirmation(this.plugin,today,record.id,record.name,undefined,undefined,record.condition):undefined});
          let detailsHost:HTMLElement|null=null;
          const mountDetails=()=>{
            if(card.open&&!detailsHost){
              detailsHost=card.createDiv();
              renderCommitmentDetails(detailsHost,record,{app:this.app,services:this.plugin,today,from:range?.from??null,through:range?.to??today});
            } else if(!card.open&&detailsHost){disposeHeatmaps(detailsHost);detailsHost.remove();detailsHost=null;}
          };
          card.open=this.expanded.has(record.id);mountDetails();
          card.addEventListener('toggle',()=>{if(card.open)this.expanded.add(record.id);else this.expanded.delete(record.id);mountDetails();});
        }
        if(!filtered.length)list.createDiv({text:'No commitments matching these filters.'});
      };
      select(['active','scheduled','archived','all'],this.status,value=>{this.status=value;draw();});
      select(['all','once','daily','weekdays','weekly','monthly','seasonal','yearly','anniversary'],this.cadence,v=>{this.cadence=v;draw();});
      select(['all','sessions','finance','exercise','nutrition','daily','health','manual','milestones'],this.domain,v=>{this.domain=v;draw();});
      search.addEventListener('input',()=>{this.search=search.value;draw();});draw();
    }catch(error){if(generation===this.generation){list.empty();list.createDiv({text:String(error)});}}
  }
}
