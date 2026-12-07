import { moment, Platform } from 'obsidian';
import { addIsoDays, requireIsoDate } from '../domain/date.ts';
import { startOfWeek } from '../commitments/schedule.ts';
import { loadDailyReport, loadWeeklyReport } from './assessment-loaders.ts';
import { disposeHeatmaps } from '../heatmap/render.ts';
import { effectiveDayColumnWidth, renderDailyAssessmentReport } from '../daily/DailyAssessmentReport.ts';
import { formatWeekRange, renderWeeklyAssessment } from './WeeklyAssessmentReport.ts';
import { buildWeeklyNoteList } from './weekly-note-index.ts';
import type { FormWorkflowServices } from '../plugin-services.ts';
import { InlineReading, type InlineReadingServices } from '../refresh/inline-reading.ts';
import { resolveDateRange } from '../analytics/spec.ts';
import { renderCalendarGrid } from '../calendar/calendar-grid.ts';
import { readPendingDailySources } from '../forms/pending-daily-sources.ts';
import type { CalendarEvent } from '../events.ts';
import { renderEngagementReport } from '../engagements/engagement-panels.ts';

type ReportSpec = { kind: 'daily'; date: string } | { kind: 'weekly'; date: string }
  | { kind: 'calendar'; date: string; end: string }
  | { kind: 'commitments'; date: string; end: string }
  | { kind: 'engagement'; id: number; date: string | null; end: string };

export function parseInlineAssessment(source: string, firstDayOfWeek = 1, today = moment().format('YYYY-MM-DD')): ReportSpec {
  const calendar = /^calendar\s+([^\r\n]+)$/i.exec(source.trim());
  const commitments = /^commitments\s+([^\r\n]+)$/i.exec(source.trim());
  const engagement = /^engagement\s+#?(\d+)(?:\s+([^\r\n]+))?$/i.exec(source.trim());
  if (calendar || commitments || engagement) {
    const range = (calendar?.[1] ?? commitments?.[1] ?? engagement?.[2] ?? 'all-time').trim();
    const absolute = /^(\d{4}-\d{2}-\d{2})(?:\s*(?:\.\.|\s)\s*(\d{4}-\d{2}-\d{2}))?$/.exec(range);
    const dates = absolute ? { from: absolute[1], to: absolute[2] ?? absolute[1] }
      : resolveDateRange(range, today, firstDayOfWeek);
    if (dates) {
      requireIsoDate(dates.from, 'Report start');
      requireIsoDate(dates.to, 'Report end');
      if (dates.from > dates.to) throw new Error('Report start must precede end.');
    }
    if (calendar) {
      if (!dates || Date.parse(dates.to) - Date.parse(dates.from) > 365 * 86400000)
        throw new Error('Calendar reports require a bounded range of at most 366 days.');
      return { kind: 'calendar', date: dates.from, end: dates.to };
    }
    if (commitments) {
      if (!dates || Date.parse(dates.to) - Date.parse(dates.from) > 3660 * 86400000)
        throw new Error('Commitment reports require a bounded range of at most ten years.');
      return { kind: 'commitments', date: dates.from, end: dates.to };
    }
    const id = Number(engagement![1]);
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('Use a positive engagement ID.');
    return { kind: 'engagement', id, date: dates?.from ?? null, end: dates?.to ?? today };
  }
  const match = /^(daily|weekly)\s+(\d{4}-(?:\d{2}-\d{2}|W\d{2}))$/i.exec(source.trim());
  if (!match) throw new Error('Use daily YYYY-MM-DD, weekly YYYY-MM-DD / YYYY-Www, calendar DATE..DATE, or engagement ID [RANGE].');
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

type InlineReportServices = FormWorkflowServices & InlineReadingServices & { openDailyLog?: (date: string) => Promise<void> };

export class InlineAssessment extends InlineReading {
  private paths: string[] = [];
  constructor(container: HTMLElement, private plugin: InlineReportServices, private source: string) { super(container, plugin); }

  protected sourcePaths(): string[] { return this.paths; }

  protected render(): Promise<void> {
    return this.loadContent(async () => {
      const today = moment().format('YYYY-MM-DD');
      const { app, settings } = this.plugin;
      const spec = parseInlineAssessment(this.source, settings.firstDayOfWeek, today);
      const paths = (start: string, end: string) => this.plugin.knownForms().filter(form =>
        (form.kind === 'daily' && form.date && form.date >= start && form.date <= end) || form.kind === 'weekly').map(form => form.filePath);
      if (spec.kind === 'daily') {
        this.paths = paths(spec.date, spec.date);
        const { report } = await loadDailyReport(app, this.plugin, spec.date, today);
        return () => {
          this.title.setText(`Daily Assessment · ${spec.date}`);
          renderDailyAssessmentReport(app, this.content, report, {
            dayColumnWidth: effectiveDayColumnWidth(settings), sessionColors: settings.sessionColors,
            initialScrollHour: settings.initialScrollHour, valuationLabel: settings.valuationUnitLabel,
          });
        };
      }
      if (spec.kind === 'weekly') {
        const date = spec.date;
        const index = await this.plugin.database.weeklyPlanIndex(settings.databasePath);
        const items = await buildWeeklyNoteList(app, index, today, []);
        const item = items.find(candidate => candidate.weekStartDate <= date && date <= candidate.weekEndDate);
        const start = item?.weekStartDate ?? startOfWeek(date,settings.firstDayOfWeek);
        const end = item?.weekEndDate ?? addIsoDays(start, 6);
        this.paths = paths(start, end);
        const { report, finance } = await loadWeeklyReport(app, this.plugin, start, end, today, item,true);
        return () => {
          this.title.setText(`Weekly Assessment · ${formatWeekRange(start, end)}`);
          if (report) renderWeeklyAssessment(this.content, report, finance);
          else this.content.createEl('p', { text: 'No previously imported Weekly report was found. Use Commitments or eh-analysis for new reports.' });
        };
      }
      if (spec.kind === 'calendar') {
        this.paths = paths(spec.date, spec.end);
        const pending = await readPendingDailySources(app, this.plugin.knownForms(), spec.date, spec.end);
        const result = await this.plugin.database.sessionsBetween(settings.databasePath, spec.date, spec.end, today, true, pending);
        return () => {
          this.title.setText(`Calendar · ${spec.date} – ${spec.end}`);
          for (const issue of result.issues) this.content.createDiv({ cls: 'eh-inline-status', text: issue.message });
          const host = this.content.createDiv({ cls: 'eh-inline-calendar' });
          const days = new Map<string, CalendarEvent[]>();
          for (const event of result.events) {
            const events = days.get(event.date) ?? [];
            events.push(event);
            days.set(event.date, events);
          }
          const { scroll, dispose } = renderCalendarGrid(host, app, moment(spec.date, 'YYYY-MM-DD', true), moment(spec.end, 'YYYY-MM-DD', true),
            days, result.dayStates, Platform.isMobile ? settings.mobileDayColumnWidth : settings.dayColumnWidth, 1.15,
            settings.sessionColors, date => this.plugin.openDailyLog?.(date) ?? Promise.resolve());
          scroll.dataset.ehScrollKey = 'inline-calendar';
          scroll.scrollTop = settings.initialScrollHour * 60 * 1.15;
          return dispose;
        };
      }
      if (spec.kind === 'commitments') {
        this.paths = [];
        const records = await this.plugin.database.commitments(settings.databasePath, spec.date, spec.end, today);
        return () => {
          this.title.setText(`Commitments · ${spec.date} – ${spec.end}`);
          for (const record of records.filter(record => record.outcomes.length)) {
            const section = this.content.createEl('section', { cls: 'eh-analysis-card' });
            section.createEl('h4', { text: `${record.emoji ? record.emoji + ' ' : ''}${record.name}` });
            section.createDiv({ cls: 'eh-commitment-muted', text: `${record.domains.join(', ')} · ${record.lifecycle}` });
            if (record.streakEligible) section.createDiv({ text: `Current streak: ${record.streak.continuous} · Longest: ${record.streak.longest}` });
            const details = section.createEl('details');
            details.createEl('summary', { text: `${record.outcomes.length} occurrences` });
            const controls = details.createDiv({ cls: 'eh-analysis-table-controls' });
            const previous = controls.createEl('button', { text: 'Previous' });
            const caption = controls.createSpan();
            const next = controls.createEl('button', { text: 'Next' });
            const list = details.createDiv({ cls: 'eh-analysis-table-scroll' });
            let page = 0;
            const draw = () => {
              list.empty();
              const first = 100 * page, end = Math.min(first + 100, record.outcomes.length);
              for (const outcome of record.outcomes.slice(first, end)) list.createDiv({ text: `${outcome.start === outcome.end ? outcome.end : `${outcome.start} – ${outcome.end}`} · ${outcome.state}${outcome.recorded ? '' : ' (not recorded)'}` });
              caption.setText(`${first + 1}–${end} of ${record.outcomes.length}`);
              previous.disabled = page === 0;
              next.disabled = end >= record.outcomes.length;
            };
            previous.addEventListener('click', () => { if (page > 0) { page--; draw(); } });
            next.addEventListener('click', () => { if ((page + 1) * 100 < record.outcomes.length) { page++; draw(); } });
            details.addEventListener('toggle', () => { if (details.open && !list.children.length) draw(); });
          }
          if (!records.some(record => record.outcomes.length)) this.content.createDiv({ text: 'No commitment occurrences in this period.' });
        };
      }
      this.paths = [];
      const report = await this.plugin.database.engagementDashboard(settings.databasePath, spec.id, spec.date, spec.end, {
        allTime: spec.date == null, referenceUnit: settings.valuationReferenceUnit,
      });
      const selected = report.selectedEngagement;
      if (!selected || selected.id !== spec.id) throw new Error(`Unknown engagement #${spec.id}.`);
      return () => {
        this.title.setText('Engagement report');
        const host = this.content.createDiv({ cls: 'examined-human-engagement-report' });
        renderEngagementReport(app, host, report, selected, today, this.plugin);
        return () => disposeHeatmaps(host);
      };
    });
  }
}
