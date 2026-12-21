import type { Page } from './app.ts';
import { appendElement as el } from '../../src/ui/portable-dom.ts';
import { disposeHeatmaps, renderSharedHeatmap } from '../../src/heatmap/render.ts';
import {
  renderEngagementHierarchy, renderEngagementSearch, renderMilestoneDetails, renderPortableEngagementReport,
} from '../../src/engagements/portable-report.ts';
import type { EngagementDashboardSummaryRecord } from '../../src/read-models/engagement.ts';
import type { CommitmentRecord } from '../../src/read-models/commitment-progress.ts';
import { hasManualCondition } from '../../src/commitments/definitions.ts';
import { renderOutcome } from '../../src/commitments/outcome-render.ts';
import { openAndroidManualCommitment, renderAndroidCommitmentDetails } from './dashboard-commitments.ts';
import { report as reportError, sheet } from './ui.ts';

interface EngagementViewState {
  selected: number | null;
  recursive: boolean;
  expandedCommitments: Set<number>;
}
let activeDatabase: string | null = null;
let viewState: EngagementViewState = { selected:null, recursive:true, expandedCommitments:new Set() };

const heatmapPreferences = {
  loadLocalStorage(key: string): unknown {
    try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
  },
  saveLocalStorage(key: string, value: string | number): void {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {/* Preferences are optional. */}
  },
};

/** The coach opens one engagement: it is selected the next time the dashboard draws. */
export function selectEngagement(database: string, id: number) {
  if (activeDatabase !== database) {
    activeDatabase = database;
    viewState = { selected:null, recursive:true, expandedCommitments:new Set() };
  }
  viewState.selected = id;
}

export async function engagementDashboard(page: Page): Promise<HTMLElement> {
  const {start,end,today,settings} = page.ctx();
  if (activeDatabase !== page.db.name) {
    activeDatabase = page.db.name;
    viewState = { selected:null, recursive:true, expandedCommitments:new Set() };
  }
  const state = viewState;
  const host = document.createElement('section');
  host.className = 'examined-human-domain-view examined-human-engagement-view';
  const toolbar = el(host, 'div', {cls:'examined-human-toolbar eh-engagement-toolbar'});
  let engagements: EngagementDashboardSummaryRecord[] = [];
  let drawn = 0;
  let coverageDismissed = false;
  const select = (id: number) => { state.selected = id; void load().catch(reportError); };
  const search = renderEngagementSearch(toolbar, () => engagements, select);
  const scope = el(toolbar, 'select', {attr:{'aria-label':'Engagement report scope'}});
  el(scope, 'option', {value:'recursive', text:'Recursive'});
  el(scope, 'option', {value:'direct', text:'Direct'});
  scope.value = state.recursive ? 'recursive' : 'direct';
  scope.addEventListener('change', () => { state.recursive = scope.value === 'recursive'; void load().catch(reportError); });
  const result = el(host, 'div', {cls:'eh-engagement-content'});
  let portfolio: Promise<CommitmentRecord[]> | undefined;

  async function load(): Promise<void> {
    const revision = ++drawn;
    const recursive = state.recursive;
    result.setAttribute('aria-busy','true');
    try {
      const data = await page.db.query('engagements', state.selected, recursive);
      if (revision !== drawn) return;
      disposeHeatmaps(result);
      result.replaceChildren();
      const panel = el(result, 'div', {cls:'examined-human-engagement-report'});
      engagements = data.engagements;
      const selected = data.selectedEngagement;
      state.selected = selected?.id ?? null;
      search.placeholder = selected ? 'Search engagements · ' + selected.name : 'Search engagements or aliases';
      if (!selected) {
        el(panel, 'div', {cls:'examined-human-engagement-empty-inline', text:'No engagements found.'});
        el(panel, 'button', {type:'button',text:'Open Command Center'}).addEventListener('click',()=>page.navigate('catalog'));
        return;
      }
      renderEngagementHierarchy(panel, selected, engagements, select);
      renderPortableEngagementReport(panel, data, selected, {
        renderHeatmap: target => requestAnimationFrame(() => {
          if (!target.isConnected || revision !== drawn) return;
          renderSharedHeatmap(target, {
            app:heatmapPreferences,key:'engagement:'+selected.id,today,
            from:data.startDate ?? selected.startDate ?? selected.firstSessionDate,through:data.endDate,firstDay:settings.firstDay,
            color:selected.color ?? undefined,markers:{start:selected.startDate,target:selected.targetDate,complete:selected.completionDate},
            load:range=>page.db.query('engagementHeatmap',selected.id,recursive,range,settings.firstDay),
          });
        }),
        openMilestone: milestone => renderMilestoneDetails(sheet(milestone.name), milestone),
        openSessionDay: day => { void page.navigate('daily', day); },
        renderCoverageWarning: (parent, text) => {
          if (coverageDismissed) return;
          const warning = el(parent, 'div', {cls:'examined-human-engagement-coverage-warning warn',text});
          el(warning, 'button', {type:'button',text:'Dismiss'}).addEventListener('click',()=>{
            coverageDismissed=true; warning.remove();
          });
        },
      });
      const commitments = el(panel, 'section', {cls:'examined-human-engagement-panel'});
      el(commitments, 'h3', {text:'Commitments'});
      const loading = el(commitments, 'div', {cls:'eh-commitment-muted',text:'Loading commitments…'});
      portfolio ??= page.db.query('commitments',start,end,true) as Promise<CommitmentRecord[]>;
      void portfolio.then(records => {
        if (revision !== drawn) return;
        loading.remove();
        const ids = new Set([selected.id]);
        if (recursive) {
          const children = new Map<number, number[]>();
          for (const e of engagements) if (e.parentId != null) {
            const branch = children.get(e.parentId) ?? [];
            branch.push(e.id); children.set(e.parentId, branch);
          }
          for (const id of ids) for (const child of children.get(id) ?? []) ids.add(child);
        }
        const relevant = records.filter(record => record.scopeIds.some(id=>ids.has(id)));
        if (!relevant.length) el(commitments, 'div', {text:'No commitments in this scope.'});
        for (const record of relevant) {
          const details = el(commitments, 'details', {cls:'eh-portfolio-card'});
          el(details, 'summary', {text:record.name+' · '+record.lifecycle});
          const ongoing = record.outcomes.find(outcome=>outcome.state==='open');
          if (ongoing) renderOutcome(details, record, ongoing, {
            manualDate:today,onError:reportError,
            onManual:today>=record.start&&hasManualCondition(record.condition)
              ? ()=>openAndroidManualCommitment(page,record,today,()=>host.isConnected)
              : undefined,
          });
          let section: HTMLElement | null = null;
          const sync = () => {
            if (details.open && details.isConnected && !section) {
              section = el(details, 'div');
              renderAndroidCommitmentDetails(section,record,page);
            } else if (!details.open && section) {
              disposeHeatmaps(section); section.remove(); section = null;
            }
          };
          details.open = state.expandedCommitments.has(record.id);
          details.addEventListener('toggle',()=>{
            if (details.open) state.expandedCommitments.add(record.id);
            else state.expandedCommitments.delete(record.id);
            sync();
          });
          if (details.open) requestAnimationFrame(sync);
        }
      }, error => {
        portfolio=undefined;
        if (revision === drawn) loading.textContent='Commitments unavailable: '+String(error);
      });
    } finally { if (revision === drawn) result.setAttribute('aria-busy','false'); }
  }

  await load();
  return host;
}
