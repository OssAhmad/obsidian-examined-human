import { MarkdownRenderChild, moment } from 'obsidian';
import { addIsoDays, requireIsoDate } from './domain/date.ts';
import { startOfWeek } from './commitments/schedule.ts';
import { loadDailyReport, loadWeeklyReport } from './assessment-loaders.ts';
import { renderDailyAssessmentReport } from './DailyAssessmentReport.ts';
import { formatWeekRange, renderWeeklyAssessment } from './WeeklyAssessmentReport.ts';
import { buildWeeklyNoteList } from './weekly-note-index.ts';
import type { FormWorkflowServices } from './plugin-services.ts';

export function parseInlineAssessment(source: string, firstDayOfWeek = 1): { kind: 'daily' | 'weekly'; date: string } {
  const match = /^(daily|weekly)\s+(\d{4}-(?:\d{2}-\d{2}|W\d{2}))$/i.exec(source.trim());
  if (!match) throw new Error('Use daily YYYY-MM-DD or weekly YYYY-MM-DD / YYYY-Www.');
  const kind = match[1].toLowerCase() === 'daily' ? 'daily' : 'weekly';
  let date = match[2].toUpperCase();
  const week = /^(\d{4})-W(\d\d)$/.exec(date);
  if (kind === 'weekly' && week) {
    const january = `${week[1]}-01-04`;
    const offset = (new Date(`${january}T00:00:00Z`).getUTCDay() + 6) % 7;
    const monday = addIsoDays(january, -offset + 7 * (Number(week[2]) - 1));
    if (Number(week[2]) < 1 || addIsoDays(monday, 3).slice(0, 4) !== week[1]) throw new Error('That ISO week does not exist.');
    date = addIsoDays(monday, (firstDayOfWeek + 6) % 7);
  }
  requireIsoDate(date, 'Report date');
  return { kind, date };
}

export class InlineAssessment extends MarkdownRenderChild {
  private generation = 0;

  constructor(container: HTMLElement, private plugin: FormWorkflowServices, private source: string) { super(container); }

  onload(): void { void this.render(); }
  onunload(): void { this.generation++; }

  private async render(): Promise<void> {
    const generation = ++this.generation;
    const root = this.containerEl;
    root.empty();
    root.addClass('eh-inline-assessment');
    const header = root.createDiv({ cls: 'eh-check-heading' });
    const title = header.createEl('h3');
    const refresh = header.createEl('button', { text: 'Refresh' });
    refresh.addEventListener('click', () => {
      refresh.disabled = true;
      void this.plugin.refreshViews().then(() => this.render()).catch(error => {
        if (generation === this.generation) root.createEl('p', { text: String(error) });
      }).finally(() => { refresh.disabled = false; });
    });
    const content = root.createDiv();
    try {
      const { kind, date } = parseInlineAssessment(this.source,this.plugin.settings.firstDayOfWeek);
      const today = moment().format('YYYY-MM-DD');
      const { app, settings } = this.plugin;
      title.setText(kind === 'daily' ? `Daily Assessment · ${date}` : 'Weekly Assessment');
      if (kind === 'daily') {
        const { report } = await loadDailyReport(app, this.plugin, date, today);
        if (generation !== this.generation) return;
        renderDailyAssessmentReport(app, content, report, {
          dayColumnWidth: settings.dayColumnWidth, sessionColors: settings.sessionColors,
          initialScrollHour: settings.initialScrollHour, valuationLabel: settings.valuationUnitLabel,
        });
      } else {
        const index = await this.plugin.database.weeklyPlanIndex(settings.databasePath);
        const items = await buildWeeklyNoteList(app, index, today, this.plugin.knownForms());
        const item = items.find(candidate => candidate.weekStartDate <= date && date <= candidate.weekEndDate);
        const start = item?.weekStartDate ?? startOfWeek(date,settings.firstDayOfWeek);
        const end = item?.weekEndDate ?? addIsoDays(start, 6);
        const { report, finance } = await loadWeeklyReport(app, this.plugin, start, end, today, item);
        if (generation !== this.generation) return;
        title.setText(`Weekly Assessment · ${formatWeekRange(start, end)}`);
        if (report) renderWeeklyAssessment(content, report, finance);
        else content.createEl('p', { text: 'No valid Weekly Form was found for this period.' });
      }
    } catch (error) {
      if (generation === this.generation) content.createEl('p', { text: error instanceof Error ? error.message : String(error) });
    }
  }
}
