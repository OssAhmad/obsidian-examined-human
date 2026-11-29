import { moment, Notice, TFile, WorkspaceLeaf } from 'obsidian';
import { loadWeeklyReport } from './assessment-loaders.ts';
import { startOfWeek } from './commitments/schedule.ts';
import { addIsoDays, isIsoDate } from './domain/date.ts';
import { formatMinutesAsClock } from './events.ts';
import { backupMutationOutput } from './logger/service.ts';
import type { FormWorkflowServices } from './plugin-services.ts';
import { ReadingView } from './refresh/reading-view.ts';
import { formatWeekRange, renderWeeklyAssessment } from './WeeklyAssessmentReport.ts';
import { confirmWeeklyAction } from './WeeklyActionConfirmationModal.ts';
import { buildWeeklyNoteList, type WeeklyNoteListItem } from './weekly-note-index.ts';

export const EXAMINED_HUMAN_WEEKLY_ASSESSMENT_VIEW_TYPE = 'examined-human-weekly-assessment';

export class WeeklyAssessmentView extends ReadingView {
  private chosenDate = '';
  private paths: string[] = [];
  private generation = 0;
  private output = '';

  constructor(leaf: WorkspaceLeaf, private plugin: FormWorkflowServices) { super(leaf, plugin); }
  getViewType(): string { return EXAMINED_HUMAN_WEEKLY_ASSESSMENT_VIEW_TYPE; }
  getDisplayText(): string { return 'Examined Human — Weekly Assessment'; }
  getIcon(): string { return 'chart-column'; }
  protected scrollContext(): string { return this.chosenDate; }
  protected sourceNotePath(): string[] { return this.paths; }
  async onOpen(): Promise<void> { this.startReadingUpdates(); await this.refresh(); }
  async onClose(): Promise<void> { this.generation++; this.stopReadingUpdates(); this.contentEl.empty(); }

  protected async refreshContent(): Promise<void> {
    const generation = ++this.generation;
    const today = moment().format('YYYY-MM-DD');
    const date = this.chosenDate || today;
    this.contentEl.empty();
    this.contentEl.addClass('examined-human-weekly-view');
    const header = this.contentEl.createDiv({ cls: 'examined-human-toolbar examined-human-weekly-toolbar' });
    const title = header.createDiv();
    title.createEl('h2', { text: 'Examined Human — Weekly Assessment' });
    const caption = title.createDiv({ cls: 'examined-human-toolbar-status' });
    const controls = header.createEl('form', { cls: 'examined-human-weekly-controls' });
    const input = controls.createEl('input', { type: 'date', value: date, attr: { 'aria-label': 'Date within the week' } });
    controls.createEl('button', { text: 'Go', type: 'submit' });
    const select = (value: string) => {
      if (!isIsoDate(value)) { new Notice('Choose a valid date.'); return; }
      this.chosenDate = value;
      this.output = '';
      void this.refresh();
    };
    controls.addEventListener('submit', event => { event.preventDefault(); select(input.value); });
    controls.createEl('button', { text: 'This week', type: 'button' }).addEventListener('click', () => select(today));
    controls.createEl('button', { text: 'Discover forms', type: 'button' }).addEventListener('click', () => { void this.plugin.discoverFormsWithNotice(); });
    controls.createEl('button', { text: 'Refresh', type: 'button' }).addEventListener('click', () => { void this.plugin.refreshViews(); });
    const layout = this.contentEl.createDiv({ cls: 'examined-human-weekly-layout' });
    const sidebar = layout.createEl('aside', { cls: 'examined-human-daily-sidebar examined-human-weekly-sidebar', attr: { 'aria-label': 'Weekly Forms' } });
    const body = layout.createEl('main', { cls: 'examined-human-weekly-main' });
    const status = body.createDiv({ text: 'Loading Weekly Assessment…' });
    try {
      const index = await this.plugin.database.weeklyPlanIndex(this.plugin.settings.databasePath);
      const forms = this.plugin.knownForms();
      const items = await buildWeeklyNoteList(this.app, index, today, forms);
      if (generation !== this.generation) return;
      const item = items.find(candidate => candidate.weekStartDate <= date && date <= candidate.weekEndDate);
      const start = item?.weekStartDate ?? startOfWeek(date,this.plugin.settings.firstDayOfWeek);
      const end = item?.weekEndDate ?? addIsoDays(start, 6);
      caption.setText(formatWeekRange(start, end));
      this.paths = [...(item ? [item.filePath] : []), ...forms.filter(form => form.kind === 'daily' && form.date
        && form.date >= start && form.date <= end).map(form => form.filePath)];
      for (const candidate of items) {
        const button = sidebar.createEl('button', {
          cls: `examined-human-daily-date-button${candidate === item ? ' is-selected' : ''}`,
          text: candidate.weekLabel,
          attr: { title: `${formatWeekRange(candidate.weekStartDate, candidate.weekEndDate)} · ${candidate.status}` },
        });
        button.addEventListener('click', () => select(candidate.weekStartDate));
      }
      sidebar.hidden = !items.length;
      if (item?.status === 'pending') {
        const button = controls.createEl('button', { cls: 'mod-cta', text: 'Import week', type: 'button' });
        button.addEventListener('click', () => {
          button.disabled = true;
          void this.importWeek(item).catch(error => { this.output = String(error); void this.refresh(); })
            .finally(() => { button.disabled = false; });
        });
      }
      const { report, finance } = await loadWeeklyReport(this.app, this.plugin, start, end, today, item);
      if (generation !== this.generation) return;
      status.remove();
      if (this.output) body.createEl('pre', { cls: 'examined-human-daily-output', text: this.output });
      if (report) renderWeeklyAssessment(body, report, finance);
      else body.createDiv({ cls: 'examined-human-weekly-empty', text: 'No valid Weekly Form was found for this period.' });
    } catch (error) {
      if (generation === this.generation) status.setText(error instanceof Error ? error.message : String(error));
    }
  }

  private async importWeek(item: WeeklyNoteListItem): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(item.filePath);
    if (!(file instanceof TFile)) throw new Error(`Weekly note not found: ${item.filePath}`);
    const request = { databasePath: this.plugin.settings.databasePath, weekStartDate: item.weekStartDate,
      fileName: file.name, filePath: file.path, sourceText: await this.app.vault.read(file) };
    const preview = await this.plugin.logger.inspectWeekly(request);
    const summary = `${preview.commitmentCount} entries · ${formatMinutesAsClock(preview.plannedMinutes)} expected`;
    const confirmed = await confirmWeeklyAction(this.app, {
      title: `Import ${item.weekLabel}`, explanation: 'Save the weekly direction and expected time per engagement.',
      confirmLabel: 'Import week', dryRunOutput: summary,
      warning: this.plugin.settings.removeFormAfterWeeklyImport
        ? 'The imported Weekly Form block will be removed from its source note.' : '',
    });
    if (!confirmed) return;
    const saved = await this.plugin.logger.importWeekly(request);
    await this.plugin.markImportedEhFormFileIfComplete(file);
    const cleanup = await this.plugin.removeImportedFormAfterImport(file, 'weekly', request.sourceText);
    this.output = [summary, cleanup === 'removed' ? 'Source Weekly Form removed.' : '', ...backupMutationOutput(saved)].filter(Boolean).join('\n');
    await this.plugin.refreshViews();
  }
}
