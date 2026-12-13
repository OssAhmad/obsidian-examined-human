import { TFile, type App } from 'obsidian';
import { reportFromAssessment, reportFromInspection, reportWithDailyDiagnostics } from '../daily/DailyAssessmentReport.ts';
import type { FormWorkflowServices } from '../plugin-services.ts';
import { readPendingDailySources } from '../forms/pending-daily-sources.ts';
import type { WeeklyNoteListItem } from './weekly-note-index.ts';
import { loadCommitmentPortfolio } from '../commitments/presentation.ts';
import type { DailyRequest } from '../logger/service.ts';
import { dailyRequest } from '../daily/request.ts';

export async function loadDailyPreview(plugin: Pick<FormWorkflowServices, 'database' | 'logger'>, request: DailyRequest) {
  let failure: string | undefined;
  const inspection = await plugin.logger.inspectDaily(request).catch((error: unknown) => {
    failure = error instanceof Error ? error.message : String(error);
    return null;
  });
  const partial = inspection?.ready ? null : await plugin.database.reviewDaily(request).catch(() => null);
  return { sourceText: request.sourceText, inspection, partial, failure };
}

export function loadDailyCommitments(app: App, plugin: Pick<FormWorkflowServices, 'database' | 'settings' | 'knownForms'>, date: string, today: string) {
  return loadCommitmentPortfolio(app, plugin, date, date, today).catch(() => undefined);
}

export async function loadDailyReport(app: App, plugin: FormWorkflowServices, date: string, today: string) {
  const settings = { ...plugin.settings };
  const database = plugin.database;
  const services = { database, settings, logger: plugin.logger, knownForms: () => plugin.knownForms() };
  const run = async () => {
    const assessment = await database.dailyAssessment(settings.databasePath, date, today,
      { label: settings.valuationUnitLabel, referenceUnit: settings.valuationReferenceUnit }, settings.sleepDayBoundaryHour);
    const sources = plugin.knownForms().filter(form => form.kind === 'daily' && form.date === date);
    const sourcePath = sources.length === 1 ? sources[0].filePath : null;
    let report = reportFromAssessment(date, assessment);
    let displayedSource: string | undefined;
    let parsedPreview = false;
    if (!assessment.imported) {
      if (sources.length > 1) throw new Error(`Two EH Daily Forms declare ${date}.`);
      const file = sourcePath ? app.vault.getAbstractFileByPath(sourcePath) : null;
      if (file instanceof TFile) {
        const request = dailyRequest(settings, {
          noteDate: date, todayDate: today,
          fileName: file.name, filePath: file.path, sourceText: await app.vault.read(file),
        });
        const { sourceText, inspection, partial, failure } = await loadDailyPreview(services, request);
        displayedSource = sourceText;
        const preview = inspection?.ready ? inspection : partial;
        if (preview) {
          parsedPreview=true;
          report = reportFromInspection(preview);
          if (!inspection?.ready) {
            for (const event of report.events) event.pendingReview = true;
          }
        }
        report = reportWithDailyDiagnostics(report, inspection, Boolean(preview && !inspection?.ready), failure);
      }
    }
    type LoadedEditor = Awaited<ReturnType<import('../examined-human-database.ts').ExaminedHumanDatabase['readDailyEditor']>>;
    const dbReader = (database as Partial<{ readDailyEditor: (path: string, d: string, request?: Parameters<import('../examined-human-database.ts').ExaminedHumanDatabase['readDailyEditor']>[2]) => Promise<LoadedEditor> }>).readDailyEditor;
    const draftReq = dailyRequest(settings, { noteDate: date, todayDate: today, fileName: date, filePath: '@eh/days/' + date, sourceText: '' });
    const editor = !parsedPreview && typeof dbReader === 'function'
      ? await dbReader.call(database, settings.databasePath, date, draftReq).catch(() => null)
      : null;
    if (editor?.display) {
      const renderedInspection = editor.display.inspection;
      const overlaid = renderedInspection
        ? reportFromInspection(renderedInspection)
        : reportFromAssessment(date, editor.display.assessment ?? assessment);
      report = {
        ...overlaid,
        errors: [],
        warnings: [],
        validationChecked: false,
        imported: false,
        commitmentResults: undefined,
        draftConfirmations: editor.display.confirmations,
      };
      for (const event of report.events) {
        const key = editor.display.keys.Sessions?.[event.id];
        if (editor.display.inspection || key) event.pendingReview = true;
      }
    }
    report.commitmentRecords = await loadDailyCommitments(app, services, date, today);
    return { report, imported: assessment.imported, sourcePath, displayedSource, parsedPreview, editor };
  };
  return typeof database.withReadSnapshot === 'function' ? database.withReadSnapshot(settings.databasePath, run) : run();
}

export async function loadWeeklyReport(
  app: App, plugin: FormWorkflowServices, start: string, end: string, today: string, item?: WeeklyNoteListItem, historicalOnly=false,
) {
  const file = !historicalOnly&&item?.status === 'pending' ? app.vault.getAbstractFileByPath(item.filePath) : null;
  const pendingPlan = file instanceof TFile ? { text: await app.vault.cachedRead(file), fileName: file.name } : undefined;
  const pendingDays = historicalOnly?new Map():await readPendingDailySources(app, plugin.knownForms(), start, end < today ? end : today);
  const settings = plugin.settings;
  const report = await plugin.database.weeklyReview(settings.databasePath, {
    weekStartDate: start, weekEndDate: end, today, pendingDays, pendingPlan,
  });
  const finance = report ? await plugin.database.financialDashboard(settings.databasePath, start, end,
    { label: settings.valuationUnitLabel, referenceUnit: settings.valuationReferenceUnit }).catch(() => null) : null;
  return { report, finance };
}
