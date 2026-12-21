// Custom dashboards: paste eh-analysis code, the same blocks the Obsidian plugin renders, and see it as a
// dashboard. The code lives only while the app is open (it survives switching screens, not closing the app).
// Edit it at any time, ask the coach to change it, or save it as a Markdown note to keep it.
import type { Page } from './app.ts';
import type { DashboardResult } from '../../src/agent/host.ts';
import { parseAnalysis, type AnalysisSpec } from '../../src/analytics/spec.ts';
import type { DisposeRenderer } from '../../src/analytics/render.ts';
import type { AnalysisResult } from '../../src/analytics/types.ts';
import { host } from './bridge.ts';
import { area, box, button, card, dismiss, el, field, input, muted, sheet, small, title, toast, warn } from './ui.ts';

interface Renderer { renderAnalysis(parent: HTMLElement, result: AnalysisResult, spec: AnalysisSpec): DisposeRenderer }
export type AnalysisOutcome = { ok: true; result: AnalysisResult } | { ok: false; error: string };

const STORE = 'eh.custom.dashboard';
const MAX_BLOCKS = 12;
let code = stored();
let last: Promise<DashboardResult> = Promise.resolve({ ok: false, error: 'Nothing is shown yet.' });

function stored() { try { return sessionStorage.getItem(STORE) ?? ''; } catch { return ''; } }
function keep(value: string) {
  code = value;
  try { if (value.trim()) sessionStorage.setItem(STORE, value); else sessionStorage.removeItem(STORE); } catch { /* kept in memory */ }
}
/** The coach replaces the code; the screen shows it when it opens. */
export function setCustomDashboard(value: string) { keep(value); }
/** How the latest render went, for the coach. */
export function customDashboardResult() { return last; }

/** Fenced ```eh-analysis blocks from a pasted note, or the whole text as one block. */
export function analysisBlocks(text: string): string[] {
  const fenced = [...text.matchAll(/^(`{3,}|~{3,})[ \t]*eh-analysis[^\n]*\n([\s\S]*?)^\1[ \t]*$/gm)].map(match => match[2].trim());
  if (fenced.length) return fenced.filter(Boolean);
  const body = text.trim().replace(/^(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\1\s*$/, '$2').trim();
  return body ? [body] : [];
}
/** The code as a note: pasted notes stay as they are; a bare block gets an eh-analysis fence. */
export function toMarkdown(text: string): string {
  const body = text.trim();
  if (/^(`{3,}|~{3,})[ \t]*eh-analysis/m.test(body)) return body + '\n';
  const longest = Math.max(2, ...[...body.matchAll(/`+/g)].map(match => match[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}eh-analysis\n${body}\n${fence}\n`;
}

// Charts (chart.js, cytoscape) load only when a dashboard is first shown, so the app still starts fast.
let renderer: Promise<Renderer> | undefined;
function loadRenderer(): Promise<Renderer> {
  renderer ??= new Promise<Renderer>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'analysis.js';
    script.onload = () => {
      const loaded = (window as unknown as { ehAnalysisRenderer?: Renderer }).ehAnalysisRenderer;
      if (loaded) resolve(loaded); else reject(new Error('Charts could not load. Refresh and try again.'));
    };
    script.onerror = () => reject(new Error('Charts could not load. Refresh and try again.'));
    document.head.append(script);
  });
  renderer.catch(() => { renderer = undefined; });
  return renderer;
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function customDashboards(page: Page, folder: string): HTMLElement {
  const editor = area(code, 8);
  editor.classList.add('eh-custom-code');
  editor.addEventListener('input', () => keep(editor.value));
  const output = box();
  output.setAttribute('aria-live', 'polite');
  const disposers: DisposeRenderer[] = [];
  const clearCharts = () => { for (const dispose of disposers.splice(0)) { try { dispose(); } catch { /* the next render replaces it */ } } };
  page.onDispose(clearCharts);

  async function render(): Promise<DashboardResult> {
    clearCharts();
    const blocks = analysisBlocks(code);
    if (!blocks.length) {
      output.replaceChildren(muted('Paste an eh-analysis block above, or ask the coach for a chart.'));
      return { ok: false, error: 'There is no eh-analysis code to show.' };
    }
    if (blocks.length > MAX_BLOCKS) {
      output.replaceChildren(warn(`Show at most ${MAX_BLOCKS} blocks at a time.`));
      return { ok: false, error: `Show at most ${MAX_BLOCKS} blocks at a time.` };
    }
    output.replaceChildren(muted('Loading…'));
    const { today, settings } = page.ctx();
    const parsed = blocks.map(source => {
      try { return { spec: parseAnalysis(source, today, settings.firstDay) }; } catch (error) { return { error: message(error) }; }
    });
    const specs = parsed.flatMap(item => item.spec ? [item.spec] : []);
    const [charts, results] = await Promise.all([
      loadRenderer(),
      specs.length ? page.db.query('customAnalysis', specs.map(spec => ({ sql: spec.sql, params: spec.params, rowLimit: spec.rowLimit }))) : Promise.resolve([]),
    ]);
    if (!page.isCurrent()) return { ok: false, error: 'The screen changed before the dashboard was shown.' };
    output.replaceChildren();
    const errors: string[] = [];
    let rows = 0, next = 0;
    parsed.forEach((item, index) => {
      const section = card();
      section.classList.add('eh-custom-block');
      output.append(section);
      const label = blocks.length > 1 ? `Block ${index + 1}: ` : '';
      if (!item.spec) { errors.push(label + item.error); section.append(warn(item.error ?? 'Check this block.')); return; }
      const spec = item.spec, outcome = results[next++];
      section.append(title(spec.title ?? 'EH Analysis'));
      if (!outcome.ok) { errors.push(label + outcome.error); section.append(warn(outcome.error)); return; }
      const content = el('div', 'eh-analysis-content');
      section.append(content);
      try {
        disposers.push(charts.renderAnalysis(content, outcome.result, spec));
        rows += outcome.result.rows.length;
      } catch (error) {
        errors.push(label + message(error));
        content.replaceChildren(warn(message(error)));
      }
    });
    return errors.length ? { ok: false, error: errors.join(' '), rows } : { ok: true, rows };
  }
  const show = () => {
    last = render().catch(error => {
      if (page.isCurrent()) output.replaceChildren(warn(message(error)));
      return { ok: false, error: message(error) };
    });
    return last;
  };

  const save = () => {
    if (!code.trim()) throw new Error('Paste a dashboard or ask the coach for one first.');
    const name = input('EH Dashboard ' + page.ctx().today);
    const text = toMarkdown(code);
    const done = (saved: { name: string }, where: string) => { dismiss(); toast(`Saved ${saved.name}${where}`, 'done'); };
    sheet('Save as a Markdown note', field('File name', name),
      button('Save next to the database', async () => done(await host<{ name: string }>('note-save', { fileName: name.value, text }), ' next to the database'), 'primary'),
      small(folder),
      button('Choose a location…', async () => done(await host<{ name: string }>('note-save-as', { fileName: name.value, text }), '')));
  };

  const view = box(
    card(muted('Paste eh-analysis code, the same blocks the Obsidian plugin shows, or a note with several. It stays here while the app is open: edit it any time, ask the coach to change it, or save it as a note.'),
      field('Dashboard code', editor),
      el('div', 'eh-custom-actions', button('Show dashboard', show, 'primary'), button('Save as note…', save),
        button('Clear', () => { editor.value = ''; keep(''); clearCharts(); output.replaceChildren(); }, 'quiet'))),
    output);
  if (code.trim()) void show();
  else output.append(muted('Nothing to show yet.'));
  return view;
}
