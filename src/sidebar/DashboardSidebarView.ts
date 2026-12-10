import { moment, Notice, setIcon, WorkspaceLeaf } from 'obsidian';
import { DASHBOARDS, DASHBOARD_SIDEBAR_VIEW_TYPE, STOA_ICON, opensDashboardInNewTab } from './dashboard-navigation.ts';
import { DASHBOARD_COLORS, formatMinutesAsClock } from '../events.ts';
import type { DashboardNavigationServices } from '../plugin-services.ts';
import { ReadingView } from '../refresh/reading-view.ts';
import { bindRefreshButton } from '../refresh/refresh-button.ts';
import { parseSidebarConfiguration, type SidebarBlock, type SidebarSection } from './config.ts';
import { resolveDateRange } from '../analytics/spec.ts';
import { renderAnalysis, type DisposeRenderer } from '../analytics/render.ts';
import { loadCommitmentPortfolio, renderOutcome } from '../commitments/presentation.ts';
import { readPendingDailySources } from '../forms/pending-daily-sources.ts';
import { addIsoDays } from '../domain/date.ts';
import { hasManualCondition } from '../commitments/definitions.ts';
import { recordManualConfirmation } from '../daily/daily-entry-ui.ts';

export class DashboardSidebarView extends ReadingView {
  private generation = 0;
  private dashboardButtons = new Map<string, HTMLButtonElement>();
  private disposers: DisposeRenderer[] = [];
  private activityHosts: Array<{ range: string; timeEl: HTMLElement; countEl: HTMLElement }> = [];
  constructor(leaf: WorkspaceLeaf, private plugin: DashboardNavigationServices) { super(leaf, plugin); }
  getViewType(): string { return DASHBOARD_SIDEBAR_VIEW_TYPE; }
  getDisplayText(): string { return 'Examined Human'; }
  getIcon(): string { return STOA_ICON; }
  protected sourceNotePath(): string[] { return this.plugin.knownForms().filter(f=>f.kind==='daily').map(f=>f.filePath); }
  async onOpen(): Promise<void> {
    this.startReadingUpdates();
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.updateActiveDashboard()));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.updateActiveDashboard()));
    await this.refresh();
  }
  async onClose(): Promise<void> {
    this.generation++;
    this.stopReadingUpdates();
    for(const dispose of this.disposers.splice(0))dispose();
    this.dashboardButtons.clear();
    this.contentEl.empty();
  }
  protected async refreshContent(): Promise<void> {
    const generation=++this.generation;
    this.activityHosts=[];
    for(const dispose of this.disposers.splice(0))dispose();
    this.contentEl.empty();
    this.contentEl.addClass('examined-human-dashboard-sidebar');
    this.dashboardButtons.clear();
    const header=this.contentEl.createDiv({cls:'eh-navigation-header'});
    setIcon(header.createSpan({cls:'eh-navigation-emblem'}),STOA_ICON);
    header.createEl('h2',{text:'Examined Human'});
    const refresh=header.createEl('button',{cls:'clickable-icon eh-navigation-refresh',attr:{'aria-label':'Refresh all EH dashboards'}});
    setIcon(refresh,'refresh-cw');
    bindRefreshButton(refresh,()=>this.plugin.refreshViews(),{iconOnly:true,onError:e=>new Notice(String(e))});
    const today=moment().format('YYYY-MM-DD');
    let sections: SidebarSection[];
    try { sections=parseSidebarConfiguration(this.plugin.settings.sidebarConfiguration??'',today,this.plugin.settings.firstDayOfWeek); }
    catch(error){
      header.createDiv({cls:'eh-inline-status',text:'Invalid sidebar configuration: '+String(error)});
      sections=parseSidebarConfiguration('',today,this.plugin.settings.firstDayOfWeek);
    }
    let hasNavigation=false;
    const jobs:Promise<void>[]=[];
    for(const section of sections){
      if(section.blocks.some(b=>b.type==='navigation'))hasNavigation=true;
      const fold=section.bare?null:this.contentEl.createEl('details',{cls:'eh-dashboard-fold'});
      if(fold)fold.createEl('summary',{text:section.title});
      const content=fold?fold.createDiv({cls:'eh-sidebar-section'}):this.contentEl.createDiv({cls:'eh-sidebar-section eh-sidebar-life'});
      if(fold){
        const key='eh-sidebar-fold:'+section.id, stored:unknown=this.app.loadLocalStorage?.(key);
        fold.open=typeof stored==='boolean'?stored:!section.collapsed;
        fold.addEventListener('toggle',()=>{
          this.app.saveLocalStorage?.(key,fold.open);
          if(fold.open)void mount();
        });
      } else content.createEl('h4',{text:section.title});
      let mounted=false;
      const mount=async()=>{
        if(mounted||generation!==this.generation)return;mounted=true;
        for(const block of section.blocks){
          if(generation!==this.generation)return;
          const host=content.createDiv({cls:'eh-sidebar-block'});
          try{await this.renderBlock(host,block,today,generation);}
          catch(error){if(generation===this.generation)host.createDiv({cls:'eh-inline-status',text:String(error)});}
        }
      };
      if(!fold||fold.open||section.blocks.every(b=>b.type==='navigation'))jobs.push(mount());
    }
    if(!hasNavigation){
      const fold=this.contentEl.createEl('details',{cls:'eh-dashboard-fold'});
      fold.createEl('summary',{text:'Dashboards'});this.renderNavigation(fold);
    }
    await Promise.all(jobs);
    this.updateActiveDashboard();
  }
  private async renderBlock(host:HTMLElement,block:SidebarBlock,today:string,generation:number):Promise<void>{
    const path=this.plugin.settings.databasePath;
    if(block.type==='navigation'){this.renderNavigation(host);return;}
    if(block.type==='lifetime'){
      const r=await this.plugin.database.dashboardOverview(path,today).catch(()=>null);
      if(generation!==this.generation)return;
      if(!r){host.createDiv({cls:'eh-navigation-muted',text:'Activity summary unavailable. Check the database in EH Settings.'});return;}
      host.createEl('strong',{cls:'eh-navigation-time',text:formatMinutesAsClock(r.totalMinutes)});
      host.createDiv({cls:'eh-navigation-muted',text:`${r.sessionCount} sessions across ${r.engagementCount} engagements · ${r.recordedDays} days`});
      return;
    }
    if(block.type==='file'){
      host.createEl('button',{text:block.label}).addEventListener('click',()=>{void this.app.workspace.openLinkText(block.path,'',false);});return;
    }
    if(block.type==='analysis'){
      const result=await this.plugin.runAnalysis(block.spec);
      if(generation!==this.generation)return;
      if(block.spec.title)host.createEl('h4',{text:block.spec.title});
      this.disposers.push(renderAnalysis(host,result,block.spec));return;
    }
    const range=resolveDateRange(block.range,today,this.plugin.settings.firstDayOfWeek);
    if(!range)return;
    if(block.type==='calendar'){
      for(let date=range.from;date<=range.to&&date<=addIsoDays(range.from,60);date=addIsoDays(date,1)){
        const d=date;host.createEl('button',{text:d}).addEventListener('click',()=>{void this.plugin.openDailyLog(d);});
      }return;
    }
    if(block.type==='activity'){
      const pending=await readPendingDailySources(this.app,this.plugin.knownForms(),range.from,range.to<today?range.to:today);
      const r=await this.plugin.database.sessionsBetween(path,range.from,range.to<today?range.to:today,today,true,pending);
      if(generation!==this.generation)return;
      const timeEl=host.createEl('strong',{cls:'eh-navigation-time',text:formatMinutesAsClock(r.events.reduce((sum,e)=>sum+e.durationMinutes,0))});
      const countEl=host.createDiv({cls:'eh-navigation-muted',text:`${r.events.length} sessions`});
      const targetDate=range.to<=today?range.to:today;
      host.createEl('button',{cls:'eh-text-control eh-sidebar-draft-link',text:targetDate===today?"+ Add to today's draft":`+ Add draft (${targetDate})`,attr:{type:'button'}})
        .addEventListener('click',()=>{void this.plugin.openDailyLog(targetDate);});
      this.activityHosts.push({range:block.range,timeEl,countEl});
      return;
    }
    const records=await loadCommitmentPortfolio(this.app,this.plugin,range.from,range.to,today);
    let selectedScope: Set<number> | undefined;
    if(block.engagement){
      const catalog=await this.plugin.database.commandCatalog(path);
      const needle=block.engagement.toLowerCase();
      const root=catalog.engagements.find(e=>[e.name,...e.aliases].some(n=>n.toLowerCase()===needle));
      selectedScope=new Set(root?[root.id]:[]);
      if(block.recursive&&root){
        let changed=true;
        while(changed){
          changed=false;
          for(const e of catalog.engagements)if(e.parentId!=null&&selectedScope.has(e.parentId)&&!selectedScope.has(e.id)){
            selectedScope.add(e.id);changed=true;
          }
        }
      }
    }
    if(generation!==this.generation)return;
    let count=0;
    for(const record of records){
      if(block.cadence&&!block.cadence.includes(record.schedule.kind))continue;
      if(block.domains&&!block.domains.some(d=>record.domains.some(domain=>domain===d)))continue;
      if(selectedScope&&!record.scopeIds.some(id=>selectedScope.has(id)))continue;
      for(const outcome of record.outcomes){
        if(block.upcoming&&outcome.start<=today||block.activeOnly&&(outcome.start>today||outcome.end<today))continue;
        count++;
        renderOutcome(host,record,outcome,{compact:true,manualDate:today,onManual:!block.upcoming&&outcome.state==='open'&&outcome.start<=today&&outcome.end>=today&&today>=record.start&&hasManualCondition(record.condition)?
          ()=>recordManualConfirmation(this.plugin,today,record.id,record.name,undefined,undefined,record.condition):undefined});
      }
    }
    if(!count)host.createDiv({cls:'eh-navigation-muted',text:'No applicable commitments.'});
  }
  async refreshActivitySummary(date:string):Promise<void>{
    const generation=this.generation;
    const today=moment().format('YYYY-MM-DD');
    const path=this.plugin.settings.databasePath;
    for(const item of this.activityHosts){
      if(!item.timeEl.isConnected||!item.countEl.isConnected)continue;
      const range=resolveDateRange(item.range,today,this.plugin.settings.firstDayOfWeek);
      if(!range)continue;
      const through=range.to<today?range.to:today;
      if(date<range.from||date>through)continue;
      const pending=await readPendingDailySources(this.app,this.plugin.knownForms(),range.from,through);
      const r=await this.plugin.database.sessionsBetween(path,range.from,through,today,true,pending);
      if(generation!==this.generation||!item.timeEl.isConnected)return;
      item.timeEl.setText(formatMinutesAsClock(r.events.reduce((sum,e)=>sum+e.durationMinutes,0)));
      item.countEl.setText(`${r.events.length} sessions`);
    }
  }

  private renderNavigation(nav:HTMLElement):void{
    nav.addClass('eh-navigation-list');
    for(const dashboard of DASHBOARDS){
      const row=nav.createDiv({cls:'eh-navigation-row'});
      row.style.setProperty('--eh-dashboard-color',DASHBOARD_COLORS[dashboard.color]);
      const button=row.createEl('button',{cls:'eh-navigation-dashboard',attr:{title:dashboard.label}});
      setIcon(button.createSpan({cls:'eh-navigation-icon'}),dashboard.icon);
      button.createSpan({text:dashboard.label,cls:'eh-navigation-label'});
      button.addEventListener('click',event=>this.openDashboard(dashboard.viewType,opensDashboardInNewTab(event)));
      button.addEventListener('auxclick',event=>{if(event.button===1){event.preventDefault();this.openDashboard(dashboard.viewType,true);}});
      this.dashboardButtons.set(dashboard.viewType,button);
      const newTab=row.createEl('button',{cls:'eh-navigation-new-tab',attr:{'aria-label':`Open ${dashboard.label} in a new tab`}});
      setIcon(newTab,'arrow-up-right');newTab.addEventListener('click',()=>this.openDashboard(dashboard.viewType,true));
    }
    this.updateActiveDashboard();
  }
  private updateActiveDashboard():void{
    const type=this.app.workspace.getMostRecentLeaf()?.getViewState().type;
    for(const [viewType,button] of this.dashboardButtons){
      if(viewType===type){button.addClass('is-active');button.setAttribute('aria-current','page');}
      else{button.removeClass('is-active');button.removeAttribute('aria-current');}
    }
  }
  private openDashboard(type:typeof DASHBOARDS[number]['viewType'],newTab:boolean):void{
    void this.plugin.openDashboard(type,newTab).catch(error=>new Notice(String(error)));
  }
}
