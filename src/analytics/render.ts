import Chart from 'chart.js/auto';
import { MatrixController, MatrixElement } from 'chartjs-chart-matrix';
import cytoscape from 'cytoscape';
import { formatMinutesAsClock } from '../events.ts';
import type { AnalysisResult, AnalysisValue } from './types.ts';
import type { AnalysisSpec } from './spec.ts';
import { categoricalData, columnIndex, hierarchyData, matrixData, numeric } from './data-model.ts';

Chart.register(MatrixController, MatrixElement);
const PALETTE = ['#60a5fa','#34d399','#f59e0b','#a78bfa','#f472b6','#22d3ee','#fb7185','#86efac'];
export type DisposeRenderer = () => void;
const noop = () => {};

export function formatValue(value: AnalysisValue, spec: Pick<AnalysisSpec, 'format' | 'unit'>): string {
  if (value === null) return '—';
  if (typeof value === 'number' && spec.format === 'duration') return (value < 0 ? '-' : '') + formatMinutesAsClock(Math.abs(value));
  const text = typeof value === 'number' && spec.format !== 'text'
    ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(value) : String(value);
  return spec.unit && typeof value === 'number' ? `${text} ${spec.unit}` : text;
}

function table(parent: HTMLElement, result: AnalysisResult, spec: AnalysisSpec): void {
  const pageSize = 100;
  let page = 0;
  const controls = parent.createDiv({ cls: 'eh-analysis-table-controls' });
  const previous = controls.createEl('button', { text: 'Previous' });
  const status = controls.createSpan();
  const next = controls.createEl('button', { text: 'Next' });
  const wrapper = parent.createDiv({ cls: 'eh-analysis-table-scroll', attr: { 'data-eh-scroll-key': 'analysis-table' } });
  const draw = () => {
    wrapper.empty();
    const tableEl = wrapper.createEl('table', { cls: 'eh-analysis-table' });
    const head = tableEl.createEl('thead').createEl('tr');
    for (const col of result.columns) head.createEl('th', { text: col, attr: { scope: 'col' } });
    const body = tableEl.createEl('tbody');
    for (const row of result.rows.slice(page * pageSize, (page + 1) * pageSize)) {
      const tr = body.createEl('tr');
      for (const value of row) tr.createEl('td', { text: formatValue(value, spec) });
    }
    status.setText(`${Math.min(result.rows.length, page * pageSize + 1)}–${Math.min(result.rows.length, (page + 1) * pageSize)} of ${result.rows.length}`);
    previous.disabled = page === 0;
    next.disabled = (page + 1) * pageSize >= result.rows.length;
    controls.hidden = result.rows.length <= pageSize;
  };
  previous.addEventListener('click', () => { if (page > 0) { page--; draw(); } });
  next.addEventListener('click', () => { if ((page + 1) * pageSize < result.rows.length) { page++; draw(); } });
  draw();
}

function cards(parent: HTMLElement, result: AnalysisResult, spec: AnalysisSpec): void {
  if (result.rows.length > 100) throw new Error('Metric, progress and commitment lists accept at most 100 rows.');
  const isCommitments = spec.render === 'commitments';
  const metric = isCommitments && !spec.value ? null : columnIndex(result, spec.value, spec.label ? 1 : 0, 'value');
  const label = spec.label || isCommitments ? columnIndex(result, spec.label, 0, 'label') : null;
  const target = spec.target ? columnIndex(result, spec.target, 1, 'target') : spec.render === 'progress'
    ? columnIndex(result, undefined, 1, 'target') : null;
  const status = spec.status || isCommitments ? columnIndex(result, spec.status, 1, 'status') : null;
  if (target !== null && metric === null) throw new Error('Progress requires a value column.');
  const list = parent.createDiv({ cls: 'eh-analysis-cards' });
  for (const row of result.rows) {
    const card = list.createDiv({ cls: 'eh-analysis-card' });
    card.createDiv({ cls: 'eh-analysis-card-label', text: label === null ? result.columns[metric!] : String(row[label] ?? '—') });
    if (metric !== null) card.createEl('strong', { text: formatValue(row[metric], spec) });
    if (status !== null) card.createSpan({ cls: 'eh-analysis-status', text: String(row[status] ?? '—') });
    if (target !== null && metric !== null) {
      const value = numeric(row[metric], 'Progress value'), maximum = numeric(row[target], 'Progress target');
      if (value === null || maximum === null || maximum <= 0) {
        card.createDiv({ text: 'Progress unavailable.' });
      } else {
        const progress = card.createEl('progress', { attr: { max: String(maximum), value: String(Math.max(0, Math.min(value, maximum))) } });
        progress.setAttribute('aria-label', `${formatValue(value, spec)} of ${formatValue(maximum, spec)}`);
        card.createDiv({ text: `${formatValue(value, spec)} / ${formatValue(maximum, spec)}` });
      }
    }
  }
}

function chartHost(parent: HTMLElement, spec: AnalysisSpec): HTMLCanvasElement {
  const host = parent.createDiv({ cls: 'eh-analysis-chart' });
  host.style.height = `${spec.height}px`;
  return host.createEl('canvas', { attr: { role: 'img', 'aria-label': spec.title ?? `${spec.render} chart` } });
}

function chart(parent: HTMLElement, result: AnalysisResult, spec: AnalysisSpec): DisposeRenderer {
  const canvas = chartHost(parent, spec);
  const color = getComputedStyle(parent).getPropertyValue('--text-normal').trim() || '#888';
  const format = (value: number | string) => formatValue(typeof value === 'number' ? value : String(value), spec);
  if (spec.render === 'scatter') {
    const x = columnIndex(result, spec.x, 0, 'x'), y = columnIndex(result, spec.y, 1, 'y');
    const data = result.rows.flatMap(row => {
      const a = numeric(row[x], 'Scatter x'), b = numeric(row[y], 'Scatter y');
      return a === null || b === null ? [] : [{ x: a, y: b }];
    });
    const instance = new Chart(canvas, { type: 'scatter', data: { datasets: [{ label: result.columns[y], data, backgroundColor: PALETTE[0] }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, color,
        scales: { x: { title: { display: true, text: result.columns[x] }, ticks: { color } },
          y: { title: { display: true, text: result.columns[y] }, ticks: { color, callback: format } } } } });
    return () => instance.destroy();
  }
  if (spec.render === 'heatmap') {
    const { xs, ys, points } = matrixData(result, spec);
    const present = points.flatMap(point => point.value === null ? [] : [point.value]);
    const min = present.length ? Math.min(...present) : 0, max = present.length ? Math.max(...present) : 1;
    const colors = points.map(point => point.value == null ? 'rgba(128,128,128,0.12)' :
      `rgba(59,130,246,${0.2 + 0.8 * (max === min ? 1 : (point.value - min) / (max - min))})`);
    const instance = new Chart(canvas, { type: 'matrix', data: { datasets: [{ label: spec.title ?? 'Value',
      data: points, backgroundColor: colors, borderColor: 'rgba(128,128,128,0.2)', borderWidth: 1,
      width: context => (context.chart.chartArea?.width ?? 0) / Math.max(1, xs.length),
      height: context => (context.chart.chartArea?.height ?? 0) / Math.max(1, ys.length) }] },
      options: { responsive: true, animation: false, maintainAspectRatio: false, color,
        scales: { x: { type: 'linear', min: -0.5, max: xs.length - 0.5, ticks: { color, stepSize: 1, callback: value => xs[Number(value)] ?? '' } },
          y: { type: 'linear', min: -0.5, max: ys.length - 0.5, reverse: true, ticks: { color, stepSize: 1, callback: value => ys[Number(value)] ?? '' } } },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: context => {
          const point = points[context.dataIndex];
          return `${xs[point.x]} · ${ys[point.y]}: ${formatValue(point.value, spec)}`;
        } } } } } });
    return () => instance.destroy();
  }
  const data = categoricalData(result, spec);
  const stacked = spec.render === 'stacked';
  const instance = new Chart(canvas, { type: spec.render === 'line' ? 'line' : 'bar',
    data: { labels: data.categories, datasets: data.series.map((s, i) => ({ label: s.label, data: s.values,
      backgroundColor: PALETTE[i % PALETTE.length], borderColor: PALETTE[i % PALETTE.length], pointRadius: 2 })) },
    options: { responsive: true, maintainAspectRatio: false, animation: false, color,
      scales: { x: { stacked, ticks: { color } }, y: { stacked, ticks: { color, callback: format } } },
      plugins: { tooltip: { callbacks: { label: item => `${item.dataset.label ?? ''}: ${formatValue(item.parsed.y, spec)}` } } } } });
  return () => instance.destroy();
}

function graph(parent: HTMLElement, result: AnalysisResult, spec: AnalysisSpec): DisposeRenderer {
  const { nodes, edges } = hierarchyData(result, spec);
  const host = parent.createDiv({ cls: 'eh-analysis-graph', attr: { role: 'img', 'aria-label': spec.title ?? 'Engagement relationships' } });
  host.style.height = `${spec.height}px`;
  const color = getComputedStyle(parent).getPropertyValue('--text-normal').trim() || '#888';
  const instance = cytoscape({ container: host,
    elements: [
      ...nodes.map(node => ({ data: { id: 'n:' + node.id, label: node.label } })),
      ...edges.map((edge, index) => ({ data: { id: 'e:' + index, source: 'n:' + edge.source, target: 'n:' + edge.target } })),
    ],
    layout: spec.render === 'tree' ? { name: 'breadthfirst', directed: true, animate: false, padding: 24 }
      : { name: 'cose', animate: false, padding: 24 },
    style: [
      { selector: 'node', style: { 'background-color': PALETTE[0], label: 'data(label)', color, 'font-size': 11, 'text-wrap': 'wrap', 'text-max-width': '110px' } },
      { selector: 'edge', style: { width: 1, 'line-color': '#888', 'target-arrow-color': '#888', 'target-arrow-shape': 'triangle', 'curve-style': 'bezier' } },
    ], minZoom: 0.1, maxZoom: 4,
  });
  return () => instance.destroy();
}

/** Rendering has no SQL access. A bounded table alternative remains available
 * to keyboard/screen-reader users for graphical outputs. */
export function renderAnalysis(parent: HTMLElement, result: AnalysisResult, spec: AnalysisSpec): DisposeRenderer {
  if (!result.rows.length) {
    parent.createDiv({ cls: 'eh-analysis-empty', text: 'No rows returned.' });
    return noop;
  }
  if (result.truncated) parent.createDiv({ cls: 'eh-analysis-notice', text: 'Showing the first 5,000 rows. Narrow the query for complete results.' });
  if (spec.render === 'table') { table(parent, result, spec); return noop; }
  if (['metric', 'progress', 'commitments'].includes(spec.render)) { cards(parent, result, spec); return noop; }
  const dispose = spec.render === 'tree' || spec.render === 'graph' ? graph(parent, result, spec) : chart(parent, result, spec);
  const details = parent.createEl('details', { cls: 'eh-analysis-raw-results' });
  details.createEl('summary', { text: 'View result table' });
  const listener = () => { if (details.open && !details.querySelector('table')) table(details, result, spec); };
  details.addEventListener('toggle', listener);
  return () => { details.removeEventListener('toggle', listener); dispose(); };
}
