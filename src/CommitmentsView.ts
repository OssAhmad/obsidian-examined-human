import { WorkspaceLeaf } from 'obsidian';
import { COMMITMENTS_VIEW_TYPE } from './dashboard-navigation.ts';
import type { CommandServices } from './plugin-services.ts';
import { ReadingView } from './refresh/reading-view.ts';

/** Compatibility surface for previously restored leaves. The new commitment
 * engine is deliberately not coupled to a dashboard until the UI pass. */
export class CommitmentsView extends ReadingView {
  constructor(leaf: WorkspaceLeaf, plugin: CommandServices) { super(leaf, plugin); }
  getViewType(): string { return COMMITMENTS_VIEW_TYPE; }
  getDisplayText(): string { return 'Examined Human — Commitments'; }
  getIcon(): string { return 'list-checks'; }
  async onOpen(): Promise<void> { this.startReadingUpdates(); await this.refresh(); }
  async onClose(): Promise<void> { this.stopReadingUpdates(); this.contentEl.empty(); }
  protected refreshContent(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.createEl('p', { text: 'Commitments are now managed through Daily Form Admin Events. The new dashboard presentation will follow in a later update.' });
    return Promise.resolve();
  }
}
