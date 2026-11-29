import { MarkdownRenderChild } from 'obsidian';
import { captureScrollState, restoreScrollState } from './scroll-state.ts';
import type { ReadingServices } from './reading-view.ts';

export type InlineReadingServices = ReadingServices & {
  registerInlineRefresh?: (refresh: () => Promise<void>) => () => void;
};

/** Keep the surrounding Markdown and editor selection untouched. Only this
 * block's content is replaced, after its data has finished loading. */
export abstract class InlineReading extends MarkdownRenderChild {
  protected generation = 0;
  protected title!: HTMLElement;
  protected content!: HTMLElement;
  private status!: HTMLElement;
  private refreshButton!: HTMLButtonElement;
  private unsubscribe: Array<() => void> = [];
  private dispose: (() => void) | undefined;
  private updates = 0;

  constructor(container: HTMLElement, protected services: InlineReadingServices) { super(container); }
  protected abstract render(): Promise<void>;
  protected sourcePaths(): string | readonly string[] | null { return null; }

  onload(): void {
    this.mount();
    const refresh = this.services.registerInlineRefresh?.(() => this.render());
    if (refresh) this.unsubscribe.push(refresh);
    this.unsubscribe.push(this.services.watchSourceUpdates(message => {
      this.updates++;
        this.status.setText(message ? `${message} — Refresh` : 'Updated data available — Refresh');
    }, () => this.sourcePaths()));
    void this.render();
  }

  onunload(): void {
    this.generation++;
    for (const release of this.unsubscribe.splice(0)) release();
    this.dispose?.();
  }

  protected mount(): void {
    if (this.content) return;
    const root = this.containerEl;
    root.empty();
    root.addClass('eh-inline-assessment');
    const header = root.createDiv({ cls: 'eh-check-heading' });
    this.title = header.createEl('h3');
    this.refreshButton = header.createEl('button', { text: 'Refresh' });
    this.status = root.createDiv({ cls: 'eh-inline-status', attr: { role: 'status' } });
    this.content = root.createDiv({ cls: 'eh-inline-content' });
    this.refreshButton.addEventListener('click', () => {
      this.refreshButton.disabled = true;
      void this.services.refreshViews().then(async () => {
        if (!this.services.registerInlineRefresh) await this.render();
      }).catch(error => this.status.setText(String(error))).finally(() => { this.refreshButton.disabled = false; });
    });
  }

  protected async loadContent(draw: () => Promise<() => void | (() => void)>): Promise<void> {
    this.mount();
    const generation = ++this.generation, version = this.updates;
    this.status.setText('Loading…');
    let render: () => void | (() => void);
    try {
      render = await draw();
    } catch (error) {
      if (generation === this.generation) this.status.setText(error instanceof Error ? error.message : String(error));
      return;
    }
    if (generation !== this.generation) return;
    const positions = captureScrollState(this.content);
    const ancestors: Array<{ el: HTMLElement; top: number; left: number }> = [];
    for (let el = this.containerEl.parentElement; el; el = el.parentElement) {
      if (el.scrollTop || el.scrollLeft || el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth) {
        ancestors.push({ el, top: el.scrollTop, left: el.scrollLeft });
      }
    }
    try {
      this.dispose?.();
      this.dispose = undefined;
      this.content.empty();
      this.dispose = render() || undefined;
      if (version === this.updates) this.status.setText('');
    } catch (error) {
      this.content.empty();
      this.status.setText(error instanceof Error ? error.message : String(error));
    } finally {
      restoreScrollState(this.content, positions);
      for (const { el, top, left } of ancestors) { el.scrollTop = top; el.scrollLeft = left; }
      // Native daily timelines initialize their viewport on the next frame.
      if (positions.length) window.requestAnimationFrame(() => {
        if (generation === this.generation) restoreScrollState(this.content, positions);
      });
    }
  }
}
