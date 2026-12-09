import { Modal, setIcon, type App } from 'obsidian';
import { isIsoDate } from '../domain/date.ts';
import { DAILY_EDIT_SECTIONS, type DailyEditSection } from '../logger/daily-row-edit.ts';
import { readDailySnippets, SNIPPET_FORMATS, snippetKey, snippetPrefill, validateSnippet, type DailySnippet } from './snippets.ts';

export class SnippetSettingsModal extends Modal {
  private snippets: DailySnippet[];
  constructor(app: App, value: unknown, private saveSettings: (next: DailySnippet[]) => Promise<void>) {
    super(app);
    this.snippets = readDailySnippets(value);
  }
  override onOpen(): void { this.render(); }

  private render(): void {
    this.contentEl.empty();
    this.setTitle('Daily snippets');
    this.contentEl.createEl('p', { text: 'Snippets prefill a normal Daily Assessment editor. Leave any fields you want to enter later blank.' });
    for (const [index, snippet] of this.snippets.entries()) {
      const row = this.contentEl.createDiv({ cls: 'setting-item' });
      row.createDiv({ cls: 'setting-item-name', text: snippet.name + ' · ' + snippet.section });
      const actions = row.createDiv({ cls: 'setting-item-control' });
      actions.createEl('button', { text: 'Edit', attr: { 'aria-label': 'Edit ' + snippet.name } })
        .addEventListener('click', () => this.edit(index));
    }
    this.contentEl.createEl('button', { text: 'New snippet', cls: 'mod-cta' }).addEventListener('click', () => this.edit());
  }

  private edit(index?: number): void {
    const selected = index === undefined ? undefined : this.snippets[index];
    this.contentEl.empty();
    this.setTitle(selected ? 'Edit snippet' : 'New snippet');
    const fields = this.contentEl.createDiv({ cls: 'eh-entry-fields' });
    const nameLabel = fields.createEl('label', { cls: 'eh-entry-field', text: 'Snippet name' });
    const name = nameLabel.createEl('input', { type: 'text', value: selected?.name ?? '', placeholder: 'morning meeting' });
    const sectionLabel = fields.createEl('label', { cls: 'eh-entry-field', text: 'Entry type' });
    const section = sectionLabel.createEl('select');
    for (const choice of DAILY_EDIT_SECTIONS) section.createEl('option', { value: choice, text: choice });
    section.value = selected?.section ?? 'Sessions';
    const templateLabel = this.contentEl.createEl('label', { cls: 'eh-entry-field', text: 'Markdown row template' });
    const template = templateLabel.createEl('input', { type: 'text', value: selected?.template ?? '' });
    const hint = this.contentEl.createDiv({ cls: 'eh-commitment-muted' });
    const updateHint = () => {
      const format = SNIPPET_FORMATS[section.value as DailyEditSection];
      template.placeholder = format;
      hint.setText(section.value === 'Sessions'
        ? format + ' (or start-end | engagement | notes without a type).'
        : format);
    };
    section.addEventListener('change', updateHint);
    updateHint();
    const error = this.contentEl.createDiv({ cls: 'eh-inline-status', attr: { role: 'alert' } });
    const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
    const save = buttons.createEl('button', { text: 'Save snippet', cls: 'mod-cta' });
    const cancel = buttons.createEl('button', { text: 'Cancel' });
    const remove = selected ? buttons.createEl('button', { text: 'Delete snippet', cls: 'mod-warning' }) : null;
    const persist = async (next: DailySnippet[]) => {
      save.disabled = cancel.disabled = true;
      if (remove) remove.disabled = true;
      try {
        await this.saveSettings(next);
        this.snippets = next;
        this.render();
      } catch (reason) {
        error.setText(String(reason));
        save.disabled = cancel.disabled = false;
        if (remove) remove.disabled = false;
      }
    };
    save.addEventListener('click', () => {
      const next = this.snippets.filter((_, position) => position !== index);
      try {
        const definition = validateSnippet({ name: name.value, section: section.value as DailyEditSection, template: template.value }, next);
        next.splice(index ?? next.length, 0, definition);
        void persist(next);
      } catch (reason) { error.setText(reason instanceof Error ? reason.message : String(reason)); }
    });
    remove?.addEventListener('click', () => { void persist(this.snippets.filter((_, position) => position !== index)); });
    cancel.addEventListener('click', () => this.render());
    name.focus();
  }
}

class AddSnippetModal extends Modal {
  constructor(app: App, private snippets: DailySnippet[], private expand: (section: DailyEditSection, prefill: string[]) => void) { super(app); }
  override onOpen(): void {
    this.setTitle('Add Snippet');
    const label = this.contentEl.createEl('label', { cls: 'eh-entry-field', text: 'Snippet' });
    const input = label.createEl('input', { type: 'text' });
    const error = this.contentEl.createDiv({ cls: 'eh-inline-status', attr: { role: 'status' } });
    if (!this.snippets.length) error.setText('No snippets configured. Add one in Examined Human settings.');
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      const found = this.snippets.find(snippet => snippetKey(snippet.name) === snippetKey(input.value));
      if (!found) { error.setText('No snippet with that name.'); return; }
      this.close();
      this.expand(found.section, snippetPrefill(found.section, found.template));
    });
    input.focus();
  }
}

class DateJumpModal extends Modal {
  constructor(app: App, private date: string, private changeDate: (date: string) => void) { super(app); }
  override onOpen(): void {
    this.setTitle('Jump to date');
    const form = this.contentEl.createEl('form');
    const label = form.createEl('label', { cls: 'eh-entry-field', text: 'Daily Assessment date' });
    const input = label.createEl('input', { type: 'date', value: this.date, attr: { required: 'true' } });
    form.createDiv({ cls: 'modal-button-container' }).createEl('button', { text: 'Go to date', cls: 'mod-cta', attr: { type: 'submit' } });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!isIsoDate(input.value)) return;
      this.close();
      this.changeDate(input.value);
    });
    input.focus();
  }
}

export function renderSnippetDateControls(host: HTMLElement, options: {
  app: App;
  date: string;
  snippets: () => unknown;
  onDate: (date: string) => void;
  onOpen?: (section: DailyEditSection, prefill: string[]) => void;
}): void {
  const button = host.createEl('button', {
    cls: 'examined-human-toolbar-button clickable-icon',
    attr: { 'aria-label': 'Jump to date', title: 'Jump to date' },
  });
  setIcon(button, 'calendar');
  button.addEventListener('click', () => new DateJumpModal(options.app, options.date, options.onDate).open());
  const open = options.onOpen;
  if (open) host.createEl('button', { cls: 'examined-human-toolbar-button', text: 'Add Snippet' })
    .addEventListener('click', () => new AddSnippetModal(options.app, readDailySnippets(options.snippets()), open).open());
}
