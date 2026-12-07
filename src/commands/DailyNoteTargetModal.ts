import { App, Modal } from 'obsidian';
import type { DailyNoteListItem } from '../daily/daily-note-index.ts';

export function chooseDailyNoteTarget(
  app: App,
  targets: DailyNoteListItem[],
): Promise<DailyNoteListItem | null> {
  return new Promise((resolve) => new DailyNoteTargetModal(app, targets, resolve).open());
}

class DailyNoteTargetModal extends Modal {
  constructor(
    app: App,
    private targets: DailyNoteListItem[],
    private resolve: (target: DailyNoteListItem | null) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('examined-human-daily-confirm-modal');
    this.contentEl.createEl('h2', { text: 'Choose an unimported Daily Note' });
    this.contentEl.createEl('p', {
      text: 'The selected note will receive the dated valuation observations.',
    });
    const select = this.contentEl.createEl('select');
    for (const target of this.targets) {
      select.createEl('option', {
        value: target.filePath,
        text: `${target.date} · ${target.fileName} · ${target.temporalState}`,
      });
    }
    const actions = this.contentEl.createDiv({ cls: 'examined-human-modal-actions' });
    const cancel = actions.createEl('button', { text: 'Cancel' });
    cancel.addEventListener('click', () => {
      this.resolve(null);
      this.close();
    });
    const next = actions.createEl('button', { cls: 'mod-cta', text: 'Continue' });
    next.addEventListener('click', () => {
      this.resolve(this.targets.find((target) => target.filePath === select.value) ?? null);
      this.close();
    });
  }

  onClose(): void {
    this.contentEl.empty();
    this.resolve(null);
  }
}
