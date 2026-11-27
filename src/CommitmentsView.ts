import { Notice, WorkspaceLeaf } from 'obsidian';
import { COMMITMENTS_VIEW_TYPE } from './dashboard-navigation.ts';
import type { CommandServices } from './plugin-services.ts';
import { ReadingView } from './refresh/reading-view.ts';
import type { CheckCard } from './checks/model.ts';
import { CheckSourceModal, checkClock, loadChecks, renderCheckHistory } from './checks/views.ts';
import { confirmWeeklyAction } from './WeeklyActionConfirmationModal.ts';

export class CommitmentsView extends ReadingView {
  private paths: string[] = [];
  private generation = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: CommandServices) { super(leaf, plugin); }
  getViewType(): string { return COMMITMENTS_VIEW_TYPE; }
  getDisplayText(): string { return 'Examined Human — Commitments'; }
  getIcon(): string { return 'list-checks'; }
  protected sourceNotePath(): string[] { return this.paths; }

  async onOpen(): Promise<void> { this.startReadingUpdates(); await this.refresh(); }
  async onClose(): Promise<void> { this.generation++; this.stopReadingUpdates(); this.contentEl.empty(); }

  protected async refreshContent(): Promise<void> {
    const generation = ++this.generation;
    const clock = checkClock();
    this.contentEl.empty();
    this.contentEl.addClass('examined-human-commitments-view');
    const heading = this.contentEl.createDiv({ cls: 'examined-human-toolbar' });
    heading.createEl('h2', { text: 'Commitments' });
    const controls = heading.createDiv({ cls: 'eh-commitment-controls' });
    const saved = () => this.plugin.refreshViews();
    const add = controls.createEl('button', { text: 'Link commitment note', cls: 'mod-cta' });
    add.addEventListener('click', () => new CheckSourceModal(this.app, this.plugin, saved).open());
    controls.createEl('button', { text: 'Refresh' }).addEventListener('click', () => {
      void this.plugin.refreshViews().catch(error => new Notice(String(error)));
    });
    const body = this.contentEl.createDiv({ cls: 'eh-commitment-dashboard' });
    const loading = body.createDiv({ text: 'Loading commitments…' });
    try {
      const report = await loadChecks(this.app, this.plugin, clock, null, clock.date);
      if (generation !== this.generation) return;
      loading.remove();
      this.paths = [...new Set([...report.cards.map(check => check.path), ...this.plugin.knownForms()
        .filter(form => form.kind === 'daily' && form.date && form.date <= clock.date).map(form => form.filePath)])];
      add.disabled = !report.available;
      if (!report.cards.length) {
        body.createEl('p', { text: report.available ? 'Link a note with an EH Checks section to add a commitment.'
          : 'Enable commitments with Update to schema v1 in Examined Human settings.' });
        return;
      }
      const record = controls.createEl('button', { text: 'Record results' });
      record.addEventListener('click', () => {
        record.disabled = true;
        void this.recordResults().catch(error => new Notice(String(error))).finally(() => { record.disabled = false; });
      });
      const groups = new Map<number, CheckCard[]>();
      for (const card of report.cards) {
        const group = groups.get(card.commitmentId) ?? [];
        group.push(card);
        groups.set(card.commitmentId, group);
      }
      for (const cards of groups.values()) {
        const commitment = cards[0];
        const group = body.createEl('section', { cls: 'eh-check-group' });
        const header = group.createDiv({ cls: 'examined-human-engagement-panel' });
        header.createEl('h3', { text: commitment.commitment });
        header.createDiv({ cls: 'eh-commitment-muted', text: commitment.engagementNames.join(', ') });
        const actions = header.createDiv({ cls: 'eh-commitment-controls' });
        actions.createEl('button', { text: 'Open source note' }).addEventListener('click', () => {
          void this.app.workspace.openLinkText(commitment.path, '', 'tab').catch(error => new Notice(String(error)));
        });
        actions.createEl('button', { text: 'Update rules' }).addEventListener('click', () => {
          new CheckSourceModal(this.app, this.plugin, saved, commitment).open();
        });
        for (const card of cards) renderCheckHistory(group, card, clock, this.plugin);
      }
    } catch (error) {
      if (generation !== this.generation) return;
      loading.setText(String(error));
    }
  }

  private async recordResults(): Promise<void> {
    const clock = checkClock();
    const path = this.plugin.settings.databasePath;
    const preview = await this.plugin.logger.previewCheckResults(path, clock);
    if (!preview.count) { new Notice('There are no new results from imported records to save.'); return; }
    if (!await confirmWeeklyAction(this.app, {
      title: 'Record check results', confirmLabel: 'Record results',
      explanation: 'Save eligible check results from imported records.',
      dryRunOutput: `${preview.count} results`, warning: '',
    })) return;
    await this.plugin.logger.saveCheckResults(path, clock, preview.checksum);
    await this.plugin.refreshViews();
  }
}
