import { TFile, type App } from 'obsidian';
import { reportFromAssessment, reportFromInspection } from './DailyAssessmentReport.ts';
import type { FormWorkflowServices } from './plugin-services.ts';
import { readPendingDailySources } from './pending-daily-sources.ts';
import type { WeeklyNoteListItem } from './weekly-note-index.ts';

export async function loadDailyReport(app: App, plugin: FormWorkflowServices, date: string, today: string) {
  const settings = plugin.settings;
  const assessment = await plugin.database.dailyAssessment(settings.databasePath, date, today,
    { label: settings.valuationUnitLabel, referenceUnit: settings.valuationReferenceUnit }, settings.sleepDayBoundaryHour);
  const sources = plugin.knownForms().filter(form => form.kind === 'daily' && form.date === date);
  const sourcePath = sources.length === 1 ? sources[0].filePath : null;
  let report = reportFromAssessment(date, assessment);
  if (!assessment.imported) {
    if (sources.length > 1) throw new Error(`Two EH Daily Forms declare ${date}.`);
    const file = sourcePath ? app.vault.getAbstractFileByPath(sourcePath) : null;
    if (file instanceof TFile) {
      const request = {
        databasePath: settings.databasePath, noteDate: date, todayDate: today,
        fileName: file.name, filePath: file.path, sourceText: await app.vault.read(file),
        nutritionThresholds: { mealCalorieLimitKcal: settings.mealCalorieLimitKcal,
          dailyCalorieLimitKcal: settings.dailyCalorieLimitKcal, minimumProteinG: settings.minimumProteinG },
        valuationLabel: settings.valuationUnitLabel, valuationReferenceUnit: settings.valuationReferenceUnit,
        sleepDayBoundaryHour: settings.sleepDayBoundaryHour,
      };
      const inspection = await plugin.logger.inspectDaily(request).catch(() => null);
      const preview = inspection?.ready ? inspection : await plugin.database.reviewDaily(request);
      if (preview) {
        report = reportFromInspection(preview);
        report.errors = [];
        if (!inspection?.ready) {
          report.warnings = ['Partial review of an unimported Daily Form. Open Daily Assessment for import errors.'];
          for (const event of report.events) event.pendingReview = true;
        }
      } else report.warnings = ['No pending rows could be reviewed. Open Daily Assessment for import errors.'];
    }
  }
  return { report, sourcePath };
}

export async function loadWeeklyReport(
  app: App, plugin: FormWorkflowServices, start: string, end: string, today: string, item?: WeeklyNoteListItem,
) {
  const file = item?.status === 'pending' ? app.vault.getAbstractFileByPath(item.filePath) : null;
  const pendingPlan = file instanceof TFile ? { text: await app.vault.cachedRead(file), fileName: file.name } : undefined;
  const pendingDays = await readPendingDailySources(app, plugin.knownForms(), start, end < today ? end : today);
  const settings = plugin.settings;
  const report = await plugin.database.weeklyReview(settings.databasePath, {
    weekStartDate: start, weekEndDate: end, today, pendingDays, pendingPlan,
  });
  const finance = report ? await plugin.database.financialDashboard(settings.databasePath, start, end,
    { label: settings.valuationUnitLabel, referenceUnit: settings.valuationReferenceUnit }).catch(() => null) : null;
  return { report, finance };
}
