import { formatDashboardDate } from './dashboard-render.ts';
import { ReadingView } from '../refresh/reading-view.ts';
import { bindRefreshButton } from '../refresh/refresh-button.ts';
import { moment, WorkspaceLeaf } from 'obsidian';
import type { DashboardServices } from '../plugin-services.ts';
import { renderPeriodControl } from './dashboard-range.ts';
import { resolveDateRange } from '../analytics/spec.ts';


export type DashboardRangeKey = 'days' | 'all';

export function dashboardRangeStart(range: DashboardRangeKey, endDate: string, days: number): string | null {
  const end = moment(endDate, 'YYYY-MM-DD', true);
  if (range === 'days') return end.clone().subtract(Math.max(1, days) - 1, 'days').format('YYYY-MM-DD');
  return null;
}

export * from './dashboard-render.ts';

export abstract class DashboardViewBase<T, TServices extends DashboardServices = DashboardServices> extends ReadingView {
  protected result: T | null = null;
  protected selectedRange: DashboardRangeKey = 'days';
  private period:string|null=null;
  protected startDate: string | null = null;
  protected endDate = '';
  /**
   * Most dashboards use today as their right-hand boundary. A dashboard that
   * presents historical "as of" facts can opt into a fixed boundary without
   * changing the shared range semantics.
   */
  protected endDateOverride: string | null = null;
  private renderGeneration = 0;

  constructor(leaf: WorkspaceLeaf, protected plugin: TServices) {
    super(leaf, plugin);
  }

  protected abstract dashboardTitle(): string;
  protected abstract loadDashboard(startDate: string | null, endDate: string): Promise<T>;
  protected abstract renderDashboard(result: T): void;

  protected scrollContext(): string { return `${this.period??this.selectedRange}:${this.endDateOverride}`; }

  async onOpen(): Promise<void> {
    this.startReadingUpdates();
    const stored:unknown=this.app.loadLocalStorage?.('eh-dashboard-range:'+this.dashboardTitle());
    if(typeof stored==='string')this.period=stored;
    this.contentEl.addClass('examined-human-domain-view');
    await this.refresh();
  }

  async onClose(): Promise<void> {
    this.stopReadingUpdates();
    this.contentEl.empty();
  }

  /** Shows another period, as if picked in the range control (the coach's "finance last month"). */
  async showPeriod(period: string): Promise<void> {
    this.app.saveLocalStorage?.('eh-dashboard-range:'+this.dashboardTitle(), period);
    this.period = period;
    this.endDateOverride = null;
    await this.refresh(true);
  }

  protected async refreshContent(): Promise<void> {
    const generation = ++this.renderGeneration;
    this.endDate = this.endDateOverride ?? moment().format('YYYY-MM-DD');
    this.startDate = dashboardRangeStart(this.selectedRange, this.endDate, this.plugin.settings.defaultDashboardDays);
    if(this.period){
      try{const dates=resolveDateRange(this.period,this.endDate,this.plugin.settings.firstDayOfWeek);this.startDate=dates?.from??null;this.endDate=dates?.to??this.endDate;}
      catch{this.period=null;}
    }
    this.contentEl.empty();
    this.contentEl.addClass('examined-human-domain-view');
    this.contentEl.createDiv({ cls: 'examined-human-loading', text: `Loading ${this.dashboardTitle()}…` });
    try {
      const result = await this.loadDashboard(this.startDate, this.endDate);
      if (generation !== this.renderGeneration) return;
      this.result = result;
      this.contentEl.empty();
      this.renderDashboard(result);
    } catch (error) {
      if (generation !== this.renderGeneration) return;
      this.result = null;
      this.contentEl.empty();
      this.renderToolbar('Source-backed personal analytics');
      const message = error instanceof Error ? error.message : String(error);
      const panel = this.contentEl.createDiv({ cls: 'examined-human-error' });
      panel.createEl('strong', { text: `${this.dashboardTitle()} could not load.` });
      panel.createDiv({ text: message });
      panel.createDiv({ text: `Configured database: ${this.plugin.settings.databasePath || '(not set)'}` });
    }
  }

  protected renderToolbar(subtitle: string, buildExtraControls?: (controls: HTMLElement) => void): void {
    const toolbar = this.contentEl.createDiv({ cls: 'examined-human-toolbar examined-human-domain-toolbar' });
    const identity = toolbar.createDiv({ cls: 'examined-human-toolbar-identity' });
    identity.createEl('h2', { text: `Examined Human — ${this.dashboardTitle()}` });
    identity.createDiv({ cls: 'examined-human-toolbar-status', text: subtitle });
    const controls = toolbar.createDiv({ cls: 'examined-human-domain-toolbar-controls' });
    this.period=renderPeriodControl(controls,this.app,this.dashboardTitle(),this.period??'past-'+this.plugin.settings.defaultDashboardDays+'-days',value=>{
      this.period=value;this.endDateOverride=null;void this.refresh();
    });
    buildExtraControls?.(controls);
    bindRefreshButton(controls.createEl('button', { cls: 'examined-human-toolbar-button', text: 'Refresh' }), () => this.plugin.refreshViews());
  }

  protected periodLabel(): string {
    if (this.startDate == null) return `All recorded history through ${formatDashboardDate(this.endDate)}`;
    return `${formatDashboardDate(this.startDate)} – ${formatDashboardDate(this.endDate)}`;
  }


}
