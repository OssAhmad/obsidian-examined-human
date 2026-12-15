import { moment, WorkspaceLeaf } from 'obsidian';
import { disposeHeatmaps } from '../heatmap/render.ts';
import { COMMITMENTS_VIEW_TYPE } from '../sidebar/dashboard-navigation.ts';
import type { CommandServices } from '../plugin-services.ts';
import { ReadingView } from '../refresh/reading-view.ts';
import { bindRefreshButton } from '../refresh/refresh-button.ts';
import { loadCommitmentPortfolio, renderCommitmentDetails } from './presentation.ts';
import { createCommitmentPortfolioState, renderCommitmentPortfolio } from './portfolio-render.ts';
import { addIsoDays } from '../domain/date.ts';
import { resolveDateRange } from '../analytics/spec.ts';
import { renderPeriodControl } from '../dashboards/dashboard-range.ts';
import { hasManualCondition } from './definitions.ts';
import { recordManualConfirmation } from '../daily/daily-entry-ui.ts';

export class CommitmentsView extends ReadingView {
  private generation=0;
  private portfolio=createCommitmentPortfolioState();
  private range='past-365-days';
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
    const loading=this.contentEl.createDiv({text:'Loading commitments.'});
    try{
      const range=resolveDateRange(this.range,today,this.plugin.settings.firstDayOfWeek);
      const from=range?.from??addIsoDays(today,-3290),through=range?.to??addIsoDays(today,365);
      const records=await loadCommitmentPortfolio(this.app,this.plugin,from,through,today,true);
      if(generation!==this.generation)return;
      loading.remove();
      renderCommitmentPortfolio(this.contentEl,records,this.portfolio,{
        today,preserveExistingChildren:true,
        dispose:disposeHeatmaps,
        renderDetails:(host,record)=>renderCommitmentDetails(host,record,{
          app:this.app,services:this.plugin,today,from:range?.from??null,through:range?.to??today,
        }),
        manual:(record)=>today>=record.start&&hasManualCondition(record.condition)?
          ()=>recordManualConfirmation(this.plugin,today,record.id,record.name,undefined,undefined,record.condition):undefined,
      });
    }catch(error){if(generation===this.generation){loading.setText(String(error));}}
  }
}
