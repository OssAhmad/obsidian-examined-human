import type { CommitmentRecord } from '../read-models/commitment-progress.ts';
import { TFile, type App } from 'obsidian';
import type { DashboardServices, ExaminedHumanPluginServices } from '../plugin-services.ts';
import { readPendingDailySources } from '../forms/pending-daily-sources.ts';
import { renderSharedHeatmap } from '../heatmap/render.ts';
import { dailyNutritionThresholds } from '../daily/request.ts';
import { renderPortableCommitmentDetails } from './outcome-render.ts';

export { captureCommitmentFeedback, commitmentScopeLabel, outcomeEvidence, patchRenderedCommitments,
  renderOutcome, restoreCommitmentFeedback, type CommitmentOutcome } from './outcome-render.ts';

export async function loadCommitmentPortfolio(app:App,plugin:Pick<ExaminedHumanPluginServices,'database'|'settings'|'knownForms'>,
  from:string,through:string,today:string,includeHistory=false,commitmentId?:number,fresh?:{date:string;sourcePath:string}):Promise<CommitmentRecord[]>{
  const forms=plugin.knownForms();
  return plugin.database.commitmentPortfolio(
    plugin.settings.databasePath,
    from,
    through,
    today,
    async (neededDates) => {
      const sorted = [...neededDates].sort();
      const pending = new Map(await readPendingDailySources(app, forms, sorted[0], sorted[sorted.length - 1], neededDates));
      if (fresh && neededDates.has(fresh.date)) {
        const file = app.vault.getAbstractFileByPath(fresh.sourcePath);
        const matches = forms.filter(form => form.kind === 'daily' && form.date === fresh.date);
        // A just-written note may not have reached Obsidian's cachedRead yet.
        // Retain duplicate-source protection and read the actual staged text.
        if (file instanceof TFile && matches.length <= 1 && (!matches.length || matches[0].filePath === fresh.sourcePath))
          pending.set(fresh.date, await app.vault.read(file));
        else pending.set(fresh.date, null);
      }
      return pending;
    },
    plugin.settings.valuationReferenceUnit,
    includeHistory,
    commitmentId,
    {thresholds:dailyNutritionThresholds(plugin.settings),sleepBoundary:plugin.settings.sleepDayBoundaryHour},
  );
}
export interface CommitmentHeatmapContext {app:App;services:DashboardServices;today:string;from:string|null;through:string}
export function renderCommitmentDetails(parent:HTMLElement,record:CommitmentRecord,context:CommitmentHeatmapContext):void{
  const {services, app, today, from, through}=context;
  const settings=services.settings;
  renderPortableCommitmentDetails(parent,record,{
    today,
    renderHeatmap:(host, current)=>renderSharedHeatmap(host,{app,key:'commitment:'+current.id,today,from:from??current.start,through,
      color:current.color??'var(--color-green)',firstDay:settings.firstDayOfWeek,birthday:settings.birthday,
      load:range=>services.database.commitmentHeatmap(settings.databasePath,current,range,settings.firstDayOfWeek,today)}),
  });
}
