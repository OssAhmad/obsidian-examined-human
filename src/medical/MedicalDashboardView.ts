import { moment, WorkspaceLeaf } from 'obsidian';
import { ReadingView } from '../refresh/reading-view.ts';
import { bindRefreshButton } from '../refresh/refresh-button.ts';
import type { MedicalDashboardItem } from '../read-models/medical.ts';
import { renderMedicalDashboard } from './medical-render.ts';
import { renderPeriodControl } from '../dashboards/dashboard-range.ts';
import { renderDashboardCapture, type ContextualDashboardServices } from '../dashboards/contextual-capture.ts';
import { resolveDateRange } from '../analytics/spec.ts';

// Keep the saved workspace type so an existing records tab upgrades in place.
export const MEDICAL_DASHBOARD_VIEW_TYPE = 'examined-human-records';

export class MedicalDashboardView extends ReadingView {
  private page = 0;
  private selectedKey: string | null = null;
  private selectedItem: MedicalDashboardItem | null = null;
  private generation = 0;
  private range='all-time';

  constructor(leaf: WorkspaceLeaf, private plugin: ContextualDashboardServices) { super(leaf, plugin); }
  getViewType(): string { return MEDICAL_DASHBOARD_VIEW_TYPE; }
  getDisplayText(): string { return 'Medical Dashboard'; }
  getIcon(): string { return 'clipboard-list'; }
  protected scrollContext(): string { return `${this.page}:${this.selectedKey ?? ''}`; }
  protected sourceNotePath(): string | null { return this.selectedItem?.sourcePath ?? null; }
  async onOpen(): Promise<void> {
    this.startReadingUpdates();
    this.contentEl.addClass('examined-human-medical-view');
    await this.refresh();
  }
  async onClose(): Promise<void> { this.generation++; this.stopReadingUpdates(); this.contentEl.empty(); }

  protected async refreshContent(): Promise<void> {
    const generation = ++this.generation;
    try {
      const today=moment().format('YYYY-MM-DD');
      const saved:unknown=this.app.loadLocalStorage?.('eh-dashboard-range:medical');
      if(typeof saved==='string')this.range=saved;
      const scope=resolveDateRange(this.range,today,this.plugin.settings.firstDayOfWeek);
      const from=scope?.from??null,through=scope?.to??today;
      let index = await this.plugin.database.medicalDashboardPage(this.plugin.settings.databasePath, this.page,from,scope?.to);
      if (generation !== this.generation) return;
      if (!index.items.length && this.page > 0 && index.total > 0) {
        this.page = Math.floor((index.total - 1) / 50);
        index = await this.plugin.database.medicalDashboardPage(this.plugin.settings.databasePath, this.page,from,scope?.to);
        if (generation !== this.generation) return;
      }
      this.selectedItem = index.items.find(item => item.key === this.selectedKey) ?? index.items[0] ?? null;
      this.selectedKey = this.selectedItem?.key ?? null;
      const item = this.selectedItem;
      const report = item?.kind === 'report' && item.reportId != null
        ? await this.plugin.database.medicalReport(this.plugin.settings.databasePath, item.reportId) : null;
      if (generation !== this.generation || (item?.key ?? null) !== this.selectedKey) return;

      this.contentEl.empty();
      const toolbar = this.contentEl.createDiv({ cls: 'examined-human-medical-toolbar' });
      toolbar.createEl('h2', { text: 'Medical Dashboard' });
      this.range=renderPeriodControl(toolbar,this.app,'medical',this.range,value=>{this.range=value;this.page=0;this.selectedKey=null;void this.refresh();});
      bindRefreshButton(toolbar.createEl('button', { text: 'Refresh', cls: 'examined-human-toolbar-button' }), () => this.plugin.refreshViews());
      if (index.needsMigration) {
        this.contentEl.createEl('p', { text: 'Enable medical records in Settings → Examined Human → General → Tools and maintenance → Update to schema v1.' });
        return;
      }
      renderDashboardCapture(toolbar, this.app, this.plugin, {
        noun: 'daily observation', edit: true,
        actions: [{ section: 'Medication', label: 'Medication intake' }, { section: 'Symptoms', label: 'Symptom' }],
      });
      const observations=await this.plugin.database.healthObservations(this.plugin.settings.databasePath,from,through).catch(()=>null);
      if(generation!==this.generation)return;
      renderMedicalDashboard(this.contentEl,index,observations,item,report,this.page,{
        openSource:path=>this.app.workspace.openLinkText(path,''),
        select:key=>{this.selectedKey=key;void this.refresh();},
        turnPage:page=>{this.page=page;this.selectedKey=null;void this.refresh();},
      });
    } catch (error) {
      if (generation !== this.generation) return;
      this.contentEl.empty(); this.contentEl.createEl('p', { text: error instanceof Error ? error.message : String(error) });
    }
  }
}
