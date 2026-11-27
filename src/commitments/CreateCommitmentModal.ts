import { Modal, Notice, normalizePath, stringifyYaml, type App, type TFile } from 'obsidian';
import { parseCommitment, WEEKDAYS } from './rules.ts';

const COMMITMENTS_FOLDER = 'EH Commitments';

export class CreateCommitmentModal extends Modal {
  constructor(app: App, private today: string, private created: () => void) { super(app); }

  onOpen(): void {
    this.setTitle('New commitment');
    const form = this.contentEl.createEl('form', { cls: 'eh-commitment-form' });
    const field = (label: string) => {
      const row = form.createEl('label');
      row.createSpan({ text: label });
      return row;
    };
    const title = field('Name').createEl('input', { type: 'text', attr: { required: 'true' } });
    const schedule = field('Schedule').createEl('select');
    for (const [value, label] of [['daily', 'Daily'], ['weekly', 'Weekly (Saturday to Friday)']]) {
      schedule.createEl('option', { text: label, value });
    }
    const start = field('Start date').createEl('input', {
      type: 'date', value: this.today, attr: { required: 'true' },
    });
    const endField = field('End date (optional)');
    const end = endField.createEl('input', { type: 'date' });
    const days = form.createEl('fieldset');
    days.createEl('legend', { text: 'Days of the week (leave blank for every day)' });
    const weekdays = WEEKDAYS.map(day => {
      const label = days.createEl('label');
      const input = label.createEl('input', { type: 'checkbox', value: day });
      label.createSpan({ text: day[0].toUpperCase() + day.slice(1) });
      return input;
    });
    const mode = field('Completion').createEl('select');
    mode.createEl('option', { text: 'Manual checkoff', value: 'manual' });
    mode.createEl('option', { text: 'Time logged across engagements', value: 'time' });
    const target = field('Target in minutes');
    const minutes = target.createEl('input', { type: 'number', value: '30', attr: { min: '1', step: '1' } });
    const linked = field('Engagement names or aliases (one per line)');
    const engagements = linked.createEl('textarea', { attr: { rows: '3' } });
    const updateFields = () => {
      days.hidden = schedule.value !== 'daily';
      target.hidden = linked.hidden = mode.value !== 'time';
      minutes.required = engagements.required = mode.value === 'time';
    };
    schedule.addEventListener('change', updateFields);
    mode.addEventListener('change', updateFields);
    updateFields();
    const problem = form.createDiv({ cls: 'eh-commitment-form-error', attr: { role: 'alert' } });
    const save = form.createEl('button', { text: 'Create commitment', type: 'submit', cls: 'mod-cta' });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const properties: Record<string, unknown> = {
        'EH Form': 'Commitment',
        commitment_schedule: schedule.value,
        commitment_start: start.value,
        commitment_mode: mode.value,
      };
      if (end.value) properties.commitment_end = end.value;
      if (schedule.value === 'daily') {
        const selected = weekdays.filter(input => input.checked).map(input => input.value);
        if (selected.length) properties.commitment_weekdays = selected;
      }
      if (mode.value === 'time') {
        properties.commitment_minutes = Number(minutes.value);
        properties.commitment_engagements = engagements.value.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
      }
      problem.empty();
      save.disabled = true;
      void this.createNote(title.value, properties).then(() => {
        this.close();
        this.created();
        new Notice('Commitment created.');
      }).catch(error => {
        problem.setText(error instanceof Error ? error.message : String(error));
      }).finally(() => { save.disabled = false; });
    });
    title.focus();
  }

  onClose(): void { this.contentEl.empty(); }

  private async createNote(input: string, properties: Record<string, unknown>): Promise<void> {
    const title = input.trim();
    if (!title || title === '.' || title === '..' || /[<>:"/\\|?*#[\]^]/.test(title)) {
      throw new Error('Use a name that is valid as an Obsidian note filename.');
    }
    const { vault, metadataCache } = this.app;
    const path = normalizePath(`${COMMITMENTS_FOLDER}/${title}.md`);
    parseCommitment(properties, path, title);
    if (vault.getAbstractFileByPath(path)) throw new Error('A commitment note with that name already exists.');
    if (!vault.getAbstractFileByPath(COMMITMENTS_FOLDER)) {
      try {
        await vault.createFolder(COMMITMENTS_FOLDER);
      } catch (error) {
        if (!vault.getAbstractFileByPath(COMMITMENTS_FOLDER)) throw error;
      }
    }
    const file = await vault.create(path, `---\n${stringifyYaml(properties).trimEnd()}\n---\n\n`);
    if (metadataCache.getFileCache(file)?.frontmatter) return;
    await new Promise<void>(resolve => {
      const release = () => {
        window.clearTimeout(timeout);
        metadataCache.offref(listener);
        resolve();
      };
      const listener = metadataCache.on('changed', (changed: TFile) => { if (changed === file) release(); });
      const timeout = window.setTimeout(release, 1500);
    });
  }
}
