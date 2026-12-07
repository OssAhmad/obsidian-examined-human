import { moment, WorkspaceLeaf } from 'obsidian';
import { disposeHeatmaps } from '../heatmap/render.ts';
import { addIsoDays } from '../domain/date.ts';
import { resolveDateRange } from '../analytics/spec.ts';
import { renderPeriodControl } from '../dashboards/dashboard-range.ts';
import { loadCommitmentPortfolio,renderOutcome,renderCommitmentDetails } from '../commitments/presentation.ts';
import type { CommitmentRecord } from '../read-models/commitment-progress.ts';
import { engagementMatchesSearch } from './engagement-search.ts';
import { renderEngagementReport } from './engagement-panels.ts';
import type { CommandServices } from '../plugin-services.ts';
import type { EngagementDashboardQueryResult, EngagementDashboardSummaryRecord } from '../read-models/engagement.ts';
import { ReadingView } from '../refresh/reading-view.ts';
import { bindRefreshButton } from '../refresh/refresh-button.ts';
import { hasManualCondition } from '../commitments/definitions.ts';
import { recordManualConfirmation } from '../daily/daily-entry-ui.ts';

export const EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE = 'examined-human-engagement-dashboard';

export class EngagementDashboardView extends ReadingView {
  private engagements: EngagementDashboardSummaryRecord[] = [];
  private selectedId: number | null = null;
  private range='past-30-days';
  private recursive=true;
  private expandedCommitments=new Set<number>();
  private generation = 0;
  private panel: HTMLElement | null = null;
  private search: HTMLInputElement | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: CommandServices) {
    super(leaf, plugin);
    this.range='past-'+(plugin.settings?.defaultDashboardDays??30)+'-days';
  }

  getViewType(): string { return EXAMINED_HUMAN_ENGAGEMENT_DASHBOARD_VIEW_TYPE; }
  getDisplayText(): string { return 'Examined Human — Engagements'; }
  getIcon(): string { return 'target'; }
  protected scrollContext(): string { return `${this.selectedId}:${this.range}:${this.recursive}`; }

  async onOpen(): Promise<void> {
    this.startReadingUpdates();
    await this.refresh();
  }

  async onClose(): Promise<void> {
    this.generation++;
    this.stopReadingUpdates();
    disposeHeatmaps(this.contentEl);this.contentEl.empty();
    this.panel = null;
  }

  protected async refreshContent(): Promise<void> {
    if (!this.panel) this.mount();
    const panel = this.panel!;
    const generation = ++this.generation;
    const today = moment().format('YYYY-MM-DD');
    let range:ReturnType<typeof resolveDateRange>;try{range=resolveDateRange(this.range,today,this.plugin.settings.firstDayOfWeek);}catch{range=resolveDateRange('past-30-days',today,this.plugin.settings.firstDayOfWeek);}
    const start=range?.from??null;
    const end=range?.to??today;
    panel.setAttribute('aria-busy', 'true');
    if (!panel.children.length) panel.createDiv({ cls: 'examined-human-loading', text: 'Loading engagement…' });
    let report!: EngagementDashboardQueryResult;
    let replacement: HTMLElement | null = null;
    const discardReplacement = () => {
      if (!replacement) return;
      disposeHeatmaps(replacement);
      replacement.remove();
      replacement = null;
    };
    try {
      const dbPath = this.plugin.settings.databasePath;
      const runWithSnapshot = async <T>(work: () => Promise<T>): Promise<T> =>
        typeof this.plugin.database.withReadSnapshot === 'function'
          ? this.plugin.database.withReadSnapshot(dbPath, work)
          : work();

      await runWithSnapshot(async () => {
        report = await this.plugin.database.engagementDashboard(dbPath, this.selectedId, start, end, {
          allTime: start === null, recursive: this.recursive,
          referenceUnit: this.plugin.settings.valuationReferenceUnit,
        });
        if (generation !== this.generation) return;
        this.engagements = report.engagements;
        this.selectedId = report.selectedEngagement?.id ?? null;
        const engagement = report.selectedEngagement;
        this.search?.setAttribute('placeholder', engagement ? `Search engagements · ${engagement.name}` : 'Search engagements or aliases');
        replacement = panel.createDiv({ cls: 'examined-human-engagement-report' });
        if (engagement) {
          this.renderHierarchy(replacement, engagement);
          const initialHeatmapLoad: { promise?: Promise<unknown> } = {};
          const trackedDatabase = Object.create(this.plugin.database) as typeof this.plugin.database;
          trackedDatabase.engagementHeatmap = (...args) => {
            const p = this.plugin.database.engagementHeatmap(...args);
            initialHeatmapLoad.promise ??= p.catch(() => null);
            return p;
          };
          const trackedPlugin = { ...this.plugin, database: trackedDatabase };
          this.renderReport(replacement, report, engagement, today, trackedPlugin);
          const commitmentPromise = loadCommitmentPortfolio(
            this.app,
            this.plugin,
            start ?? addIsoDays(today, -384),
            end,
            today,
            true,
          ).then((records) => {
            if (generation !== this.generation || !replacement) return;
            this.renderContextualCommitments(replacement, records, engagement, today, start, end);
          }).catch((error) => {
            if (generation === this.generation && replacement) {
              replacement.createDiv({ cls: 'eh-commitment-muted', text: 'Commitments unavailable: ' + String(error) });
            }
          });
          await Promise.all([commitmentPromise, initialHeatmapLoad.promise ?? Promise.resolve()]);
        } else {
          replacement.createDiv({ cls: 'examined-human-engagement-empty-inline', text: 'No engagements found.' });
        }
      });
    } catch (error) {
      if (generation !== this.generation) return;
      discardReplacement();
      disposeHeatmaps(panel); panel.empty();
      panel.setAttribute('aria-busy', 'false');
      panel.createDiv({ cls: 'examined-human-error', text: error instanceof Error ? error.message : String(error) });
      return;
    }
    if (generation !== this.generation) {
      discardReplacement();
      return;
    }
    for (const child of Array.from(panel.children)) if (child !== replacement) { disposeHeatmaps(child); child.remove(); }
    panel.setAttribute('aria-busy', 'false');
  }

  private mount(): void {
    this.contentEl.addClass('examined-human-engagement-view');
    const header = this.contentEl.createDiv({ cls: 'examined-human-toolbar eh-engagement-toolbar' });
    header.createEl('h2', { text: 'Engagements' });
    this.mountSearch(header);
    this.mountRange(header);
    bindRefreshButton(header.createEl('button', { text: 'Refresh' }), () => this.plugin.refreshViews());
    this.panel = this.contentEl.createEl('main', { cls: 'eh-engagement-content' });
  }

  private mountSearch(header: HTMLElement): void {
    const chooser = header.createDiv({ cls: 'eh-engagement-chooser' });
    const input = chooser.createEl('input', {
      type: 'search', attr: { 'aria-label': 'Search engagements and aliases', placeholder: 'Search engagements or aliases', 'aria-expanded': 'false' },
    });
    this.search = input;
    const list = chooser.createDiv({ cls: 'eh-engagement-options' });
    list.hidden = true;
    const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); };
    const select = (id: number) => {
      this.selectedId = id;
      input.value = '';
      input.focus();
      close();
      void this.refreshContent();
    };
    const open = () => {
      list.empty();
      const matches = this.engagements.filter(engagement => engagementMatchesSearch(engagement.name, engagement.aliases, input.value)).slice(0, 30);
      for (const match of matches) {
        const option = list.createEl('button', { text: match.name, attr: { type: 'button' } });
        option.addEventListener('click', () => select(match.id));
      }
      if (!matches.length) list.createDiv({ text: 'No matching engagements.' });
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    };
    input.addEventListener('focus', open);
    input.addEventListener('click', open);
    input.addEventListener('input', open);
    chooser.addEventListener('focusout', event => {
      if (!(event.relatedTarget instanceof Node) || !chooser.contains(event.relatedTarget)) close();
    });
    chooser.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        input.focus();
        close();
      }
      if (event.target === input && (event.key === 'ArrowDown' || event.key === 'Enter')) {
        event.preventDefault();
        open();
        const first = list.querySelector('button');
        if (event.key === 'Enter') first?.click();
        else first?.focus();
      }
    });
  }

  private mountRange(header:HTMLElement):void{
    this.range=renderPeriodControl(header,this.app,'engagement',this.range,value=>{this.range=value;void this.refreshContent();});
    const scope=header.createEl('select',{attr:{'aria-label':'Engagement report scope'}});
    scope.createEl('option',{value:'recursive',text:'Recursive'});scope.createEl('option',{value:'direct',text:'Direct'});
    scope.value=this.recursive?'recursive':'direct';
    scope.addEventListener('change',()=>{this.recursive=scope.value==='recursive';void this.refreshContent();});
  }
  private renderHierarchy(parent:HTMLElement,selected:EngagementDashboardSummaryRecord):void{
    const panel=parent.createEl('section',{cls:'examined-human-engagement-panel eh-local-tree'});
    panel.createEl('h3',{text:'Engagement hierarchy'});
    const ancestors:EngagementDashboardSummaryRecord[]=[];
    const visited=new Set<number>([selected.id]);
    let current=selected;
    while(current.parentId!=null){
      const p=this.engagements.find(e=>e.id===current.parentId);if(!p||visited.has(p.id))break;
      ancestors.unshift(p);visited.add(p.id);current=p;
    }
    const navigate=(el:HTMLElement,e:EngagementDashboardSummaryRecord)=>{
      const button=el.createEl('button',{cls:'eh-text-control eh-hierarchy-link',text:[e.emoji,e.name].filter(Boolean).join(' ')});
      if(e.color)button.style.setProperty('color',e.color);
      button.addEventListener('click',()=>{this.selectedId=e.id;void this.refreshContent();});
    };
    const trail=panel.createDiv({cls:'eh-hierarchy-trail'});
    for(const ancestor of ancestors){navigate(trail,ancestor);trail.createSpan({text:'›'});}
    trail.createEl('strong',{text:[selected.emoji,selected.name].filter(Boolean).join(' ')});
    if(selected.linkedNotePath)panel.createEl('button',{cls:'eh-text-control eh-hierarchy-link',text:'Open linked workspace note'}).addEventListener('click',()=>{
      void this.app.workspace.openLinkText(selected.linkedNotePath!,'',false);
    });
    const children=(node:EngagementDashboardSummaryRecord,host:HTMLElement,seen:Set<number>,depth:number)=>{
      if(depth>30)return;
      for(const child of this.engagements.filter(e=>e.parentId===node.id&&!seen.has(e.id))){
        const branch=host.createEl('details',{cls:'eh-tree-branch'});
        const summary=branch.createEl('summary');navigate(summary,child);
        branch.addEventListener('toggle',()=>{if(branch.open&&!branch.dataset.loaded){branch.dataset.loaded='yes';children(child,branch,new Set([...seen,child.id]),depth+1);}});
      }
    };
    children(selected,panel,new Set([selected.id]),0);
  }
  private renderContextualCommitments(parent:HTMLElement,records:CommitmentRecord[],selected:EngagementDashboardSummaryRecord,today:string,from:string|null,through:string):void{
    const scope=new Set([selected.id]);
    if(this.recursive){let changed=true;while(changed){changed=false;for(const e of this.engagements)if(e.parentId!=null&&scope.has(e.parentId)&&!scope.has(e.id)){scope.add(e.id);changed=true;}}}
    const relevant=records.filter(record=>record.scopeIds.some(id=>scope.has(id)));
    const panel=parent.createEl('section',{cls:'examined-human-engagement-panel'});
    panel.createEl('h3',{text:'Commitments'});
    if(!relevant.length)panel.createDiv({text:'No commitments in this scope.'});
    for(const record of relevant){
      const details=panel.createEl('details',{cls:'eh-portfolio-card'});
      details.createEl('summary',{text:record.name+' · '+record.lifecycle});
      const ongoing=record.outcomes.find(o=>o.state==='open');if(ongoing)renderOutcome(details,record,ongoing,{manualDate:today,onManual:today>=record.start&&hasManualCondition(record.condition)?
        ()=>recordManualConfirmation(this.plugin,today,record.id,record.name,undefined,undefined,record.condition):undefined});
      let detailsHost:HTMLElement|null=null;
      const mountDetails=()=>{
        if(details.open&&!detailsHost){
          detailsHost=details.createDiv();
          renderCommitmentDetails(detailsHost,record,{app:this.app,services:this.plugin,today,from,through});
        } else if(!details.open&&detailsHost){disposeHeatmaps(detailsHost);detailsHost.remove();detailsHost=null;}
      };
      details.open=this.expandedCommitments.has(record.id);mountDetails();
      details.addEventListener('toggle',()=>{if(details.open)this.expandedCommitments.add(record.id);else this.expandedCommitments.delete(record.id);mountDetails();});
    }
  }
  private renderReport(parent: HTMLElement, report: EngagementDashboardQueryResult, engagement: EngagementDashboardSummaryRecord, today: string, services: CommandServices = this.plugin): void {
    renderEngagementReport(this.app, parent, report, engagement, today, services, this.recursive);
  }
}
