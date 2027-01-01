import { App, Modal } from 'obsidian';

// Change this ID when publishing a new set of notes.
export const RELEASE_NOTES_ID = '0.10.5';
export const RELEASE_NOTES = [
  'Press Enter in a daily row editor to save or stage the row. When a suggestion is selected, Enter chooses it first; multiline exercise notes can use Ctrl+Enter to save.',
  'Log without a Markdown note. Daily Assessment, Calendar’s Daily Log, and the EH Sidebar share one saved draft. Valid entries appear in the report immediately; unfinished entries stay editable. Use Validate Day to finalize a past or current day.',
  'Open a date from Calendar to add entries, apply a snippet, use Bulk Edit, or validate the day. The Sidebar also has an Add Draft shortcut. Existing daily notes no longer hide a saved Calendar draft.',
  'Bulk Edit opens the current draft as editable Markdown. Apply replaces the whole draft, including removing omitted entries, and closes on success. Add or edit milestones directly in the Daily Assessment. Import Daily Form previews changes and merges into the draft without validating it.',
  'One snippet can stage several lines across sections, such as a workout session and its sets. Exercise details stay attached to their intended session. The plugin blocks full-form conversions that would lose recorded details.',
  'Manual checkoffs and valid draft progress update in place. Open commitments distinguish partial progress from failure; SQL rules do not count incomplete replacements as reliable evidence.',
  'Daily draft editors are more compact on mobile. Draft views refresh without unnecessary redraws or false database-change banners, while real external changes are still detected.',
  'On desktop, enable Agent Draft Bridge in Settings to let a local MCP client read, preview, or edit drafts. It is off by default, uses a device-local credential, and rejects stale edits. Validate Day remains a separate action in Obsidian.',
  'Settings opens directly to Storage, Assessment defaults, and the other controls. Styling has its own section on the same screen. Open Medical Dashboard, Command Center, What’s New, and the schema update under Tools and maintenance.',
];

export class ReleaseNotesModal extends Modal {
  constructor(app: App, private dismissed?: () => void) { super(app); }
  onOpen(): void {
    this.modalEl.addClass('examined-human-release-notes-modal');
    this.contentEl.empty();
    this.contentEl.createEl('h2', { text: 'What’s new in Examined Human' });
    this.contentEl.createEl('p', { text: 'Daily drafts, faster editing, and desktop AI entry' });
    const list = this.contentEl.createEl('ul');
    RELEASE_NOTES.forEach(text => { list.createEl('li', { text }); });
    this.contentEl.createDiv({ cls: 'examined-human-modal-actions' }).createEl('button', { text: 'Close', cls: 'mod-cta' }).addEventListener('click', () => this.close());
  }
  onClose(): void { this.contentEl.empty(); this.dismissed?.(); }
}