import { App, Modal } from 'obsidian';

// A versioned ID shows these notes once for this release.
export const RELEASE_NOTES_ID = '0.9.9';
export const RELEASE_NOTES = [
  'Examined Human 0.9.9 retires Weekly Assessment and active Weekly/Budget Form imports. Your historical plans, notes and database tables are retained; use Commitments and read-only inline analytics instead.',
  'Commitments now have a portfolio, foldable default sidebar agenda, provisional progress (with red crosses for unfulfilled non-manual rules, ticks when satisfied, and open/filled circles for checkable commitments), and stored closing-date outcomes. Annual anniversaries are distinct from annual aggregate targets.',
  'The Calendar can display valid draft sessions (including future planned-session notes/instructions on cards, tooltips, and day logs) and optional dashed virtual commitment projections. Projections never become recorded sessions or evidence; infeasible workload is indicated explicitly.',
  'Edit unimported daily sessions, foods, transactions, exercise details and health entries through the shared Daily assessment staging controls. These write reviewable Markdown only; historical imports still need explicit confirmation.',
  'Finance and Nutrition show general recorded facts rather than prescribed budget and diet workflows. The Medical Dashboard adds a common period selector and recorded observation counts.',
  'Use Settings to configure projection hours, the first weekday, or advanced YAML sidebar sections. Update the database to schema v1 only through the reviewed, backup-protected Settings action.',
  'Click a Calendar date heading to open its Daily Log in a pop-up over the Calendar, including medication and symptoms, using the shared assessment report. Import controls stay in Daily Assessment.',
  'Fixed medical updates for older report tables with a separate person_id foreign key. Reports and linked measurements are preserved.',
  'Daily Assessment puts only the scrollable time summary beside the day timeline; food, finance, medical entries, and notes are full width below.',
  'The Stoic portico icon opens the EH sidebar with simple Lucide icons, colored selection accents, and a compact activity summary. Select a dashboard to switch in place; Ctrl/Cmd-click or use ↗ to open another tab, including on mobile.',
  'Medical Dashboard now lists only imported EH Medical Forms in a left navigator with wrapping names and vertical-only scrolling. Entries retain their imported order.',
  'Medical Forms support measurements, written findings, procedures, and confirmed report replacement with backups.',
  'Daily Forms now group Medication and Symptoms under Medical, and Transactions and Valuation Rates under Financial. Older flat forms remain supported.',
  'All database updates, including medical updates, use Settings → Examined Human → General → Tools and maintenance → Update to schema v1. The button shows Already updated when no updates remain.',
  'Command Center → Health lists measurements, symptoms, medications, procedures, units, value types, and aliases. Add or edit a record there to stage Daily Admin Events; the confirmed Daily import applies them.',
  'Each vault represents one owner. Medical Forms no longer need a People catalog or a person field. Existing review databases use the same Settings schema update.',
];

export class ReleaseNotesModal extends Modal {
  constructor(app: App, private dismissed?: () => void) { super(app); }
  onOpen(): void {
    this.modalEl.addClass('examined-human-release-notes-modal');
    this.contentEl.empty();
    this.contentEl.createEl('h2', { text: 'What’s new in Examined Human' });
    this.contentEl.createEl('p', { text: '0.9.9 development preview — native dashboards and commitments' });
    const list = this.contentEl.createEl('ul');
    RELEASE_NOTES.forEach(text => { list.createEl('li', { text }); });
    this.contentEl.createDiv({ cls: 'examined-human-modal-actions' }).createEl('button', { text: 'Close', cls: 'mod-cta' }).addEventListener('click', () => this.close());
  }
  onClose(): void { this.contentEl.empty(); this.dismissed?.(); }
}
