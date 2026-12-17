import Chart from 'chart.js/auto';
import { MatrixController, MatrixElement } from 'chartjs-chart-matrix';
import cytoscape from 'cytoscape';
import { formatMinutesAsClock } from '../events.ts';
import { renderHierarchyTree } from '../ui/hierarchy-tree.ts';
import { createRecordTable } from '../ui/record-table.ts';
import { appendElement } from '../ui/portable-dom.ts';
import type { AnalysisResult, AnalysisValue } from './types.ts';
import type { AnalysisSpec } from './spec.ts';
import { categoricalData, columnIndex, hierarchyData, matrixData, metricColumns, numeric } from './data-model.ts';
import { colorKeys, hexAlpha, mappedColor, rowColorResolver } from './appearance.ts';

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
  const rowColor=rowColorResolver(result,spec);
  const pageSize = 100;
  let page = 0;
  const controls = appendElement(parent, 'div', { cls: 'eh-analysis-table-controls' });
  const previous = appendElement(controls, 'button', { text: 'Previous' });
  const status = appendElement(controls, 'span');
  const next = appendElement(controls, 'button', { text: 'Next' });
  const wrapper = appendElement(parent, 'div', { cls: 'eh-analysis-table-scroll', attr: { 'data-eh-scroll-key': 'analysis-table' } });
  const draw = () => {
    wrapper.replaceChildren();
    const tableEl = createRecordTable(wrapper, result.columns, { cls: 'eh-analysis-table' });
    const body = appendElement(tableEl, 'tbody');
    for (const row of result.rows.slice(page * pageSize, (page + 1) * pageSize)) {
      const tr = appendElement(body, 'tr');
      const color=rowColor(row,colorKeys(row,result,spec));
      if(color){tr.classList.add('eh-analysis-colored-row');tr.style.setProperty('--eh-analysis-row-color',color);}
      for (const value of row) appendElement(tr, 'td', { text: formatValue(value, spec) });
    }
    status.textContent = `${Math.min(result.rows.length, page * pageSize + 1)}–${Math.min(result.rows.length, (page + 1) * pageSize)} of ${result.rows.length}`;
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
  const inferred=spec.render==='metric'?metricColumns(result,spec):null;
  const metric = inferred?.value??(isCommitments && !spec.value ? null : columnIndex(result, spec.value, spec.label ? 1 : 0, 'value'));
  const label = inferred?inferred.label:spec.label || isCommitments ? columnIndex(result, spec.label, 0, 'label') : null;
  const target = spec.target ? columnIndex(result, spec.target, 1, 'target') : spec.render === 'progress'
    ? columnIndex(result, undefined, 1, 'target') : null;
  const status = spec.status || isCommitments ? columnIndex(result, spec.status, 1, 'status') : null;
  if (target !== null && metric === null) throw new Error('Progress requires a value column.');
  const list = appendElement(parent, 'div', { cls: 'eh-analysis-cards' });
  const rowColor=rowColorResolver(result,spec);
  for (const row of result.rows) {
    const card = appendElement(list, 'div', { cls: 'eh-analysis-card' });
    const caption=label === null ? result.columns[metric!] : String(row[label] ?? '—');
    const statusValue=status===null?'':String(row[status]??'');
    const color=rowColor(row,[statusValue,caption])??(isCommitments?statusValue.toLowerCase()==='passed'?'#22C55E':statusValue.toLowerCase()==='failed'?'#EF4444':undefined:undefined);
    if(color){card.classList.add('eh-analysis-colored-card');card.style.setProperty('--eh-analysis-card-color',color);}
    appendElement(card, 'div', { cls: 'eh-analysis-card-label', text: caption });
    if (metric !== null) appendElement(card, 'strong', { text: formatValue(row[metric], spec) });
    if (status !== null) appendElement(card, 'span', { cls: 'eh-analysis-status', text: String(row[status] ?? '—') });
    if (target !== null && metric !== null) {
      const value = numeric(row[metric], 'Progress value'), maximum = numeric(row[target], 'Progress target');
      if (value === null || maximum === null || maximum <= 0) {
        appendElement(card, 'div', { text: 'Progress unavailable.' });
      } else {
        const progress = appendElement(card, 'progress', { attr: { max: String(maximum), value: String(Math.max(0, Math.min(value, maximum))) } });
        progress.setAttribute('aria-label', `${formatValue(value, spec)} of ${formatValue(maximum, spec)}`);
        appendElement(card, 'div', { text: `${formatValue(value, spec)} / ${formatValue(maximum, spec)}` });
      }
    }
  }
}

function chartHost(parent: HTMLElement, spec: AnalysisSpec): HTMLCanvasElement {
  const host = appendElement(parent, 'div', { cls: 'eh-analysis-chart' });
  host.style.height = `${spec.height}px`;
  return appendElement(host, 'canvas', { attr: { role: 'img', 'aria-label': spec.title ?? `${spec.render} chart` } });
}

function chart(parent: HTMLElement, result: AnalysisResult, spec: AnalysisSpec): DisposeRenderer {
  const canvas = chartHost(parent, spec);
  const color = spec.text_color??(getComputedStyle(parent).getPropertyValue('--text-normal').trim() || '#888');
  const rowColor=rowColorResolver(result,spec);
  const format = (value: number | string) => formatValue(typeof value === 'number' ? value : String(value), spec);
  if (spec.render === 'scatter') {
    const x = columnIndex(result, spec.x, 0, 'x'), y = columnIndex(result, spec.y, 1, 'y');
    const points = result.rows.flatMap(row => {
      const a = numeric(row[x], 'Scatter x'), b = numeric(row[y], 'Scatter y');
      return a === null || b === null ? [] : [{ x: a, y: b,color:rowColor(row,colorKeys(row,result,spec))??PALETTE[0] }];
    });
    const instance = new Chart(canvas, { type: 'scatter', data: { datasets: [{ label: result.columns[y], data:points.map(({x,y})=>({x,y})), backgroundColor: points.map(p=>p.color) }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, color,
        scales: { x: { title: { display: true, text: result.columns[x] }, ticks: { color } },
          y: { title: { display: true, text: result.columns[y] }, ticks: { color, callback: format } } } } });
    return () => instance.destroy();
  }
  if (spec.render === 'heatmap') {
    const { xs, ys, points } = matrixData(result, spec);
    const present = points.flatMap(point => point.value === null ? [] : [point.value]);
    const min = present.length ? Math.min(...present) : 0, max = present.length ? Math.max(...present) : 1;
    const colors = points.map((point,index) => point.value == null ? 'rgba(128,128,128,0.12)' :
      hexAlpha(rowColor(result.rows[index],[xs[point.x],ys[point.y]])??'#3B82F6',0.2+0.8*(max===min?1:(point.value-min)/(max-min))));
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
  const x=columnIndex(result,spec.x,0,'x'),y=columnIndex(result,spec.y,1,'y');
  const series=spec.series?columnIndex(result,spec.series,0,'series'):null;
  const colorsByPoint=new Map<string,string>();
  for(const row of result.rows){
    const category=String(row[x]),label=series===null?result.columns[y]:String(row[series]??'Unspecified');
    const point=rowColor(row,[category,label]);
    if(point)colorsByPoint.set(JSON.stringify([label,category]),point);
  }
  const instance = new Chart(canvas, { type: spec.render === 'line' ? 'line' : 'bar',
    data: { labels: data.categories, datasets: data.series.map((s, i) => {
      const base=mappedColor(spec,[s.label])??spec.color??PALETTE[i%PALETTE.length];
      const pointColors=data.categories.map(category=>colorsByPoint.get(JSON.stringify([s.label,category]))??base);
      return {label:s.label,data:s.values,backgroundColor:pointColors,borderColor:base,pointBackgroundColor:pointColors,pointRadius:2};
    }) },
    options: { responsive: true, maintainAspectRatio: false, animation: false, color,
      scales: { x: { stacked, ticks: { color } }, y: { stacked, ticks: { color, callback: format } } },
      plugins: { tooltip: { callbacks: { label: item => `${item.dataset.label ?? ''}: ${formatValue(item.parsed.y, spec)}` } } } } });
  return () => instance.destroy();
}

function graph(parent: HTMLElement, result: AnalysisResult, spec: AnalysisSpec): DisposeRenderer {
  const { nodes, edges } = hierarchyData(result, spec);
  const host = appendElement(parent, 'div', { cls: 'eh-analysis-graph', attr: { role: 'img', 'aria-label': spec.title ?? 'Engagement relationships' } });
  host.style.height = `${spec.height}px`;
  const color = spec.text_color??(getComputedStyle(parent).getPropertyValue('--text-normal').trim() || '#888');
  const rowColor=rowColorResolver(result,spec);
  const idColumn=columnIndex(result,spec.id??'id',0,'id');
  const byId=new Map<string,AnalysisValue[]>();
  for(const row of result.rows){const id=String(row[idColumn]);if(!byId.has(id))byId.set(id,row);}
  const instance = cytoscape({ container: host,
    elements: [
      ...nodes.map(node => ({ data: { id: 'n:' + node.id, label: node.label, color:rowColor(byId.get(node.id),[node.id,node.label])??PALETTE[0] } })),
      ...edges.map((edge, index) => ({ data: { id: 'e:' + index, source: 'n:' + edge.source, target: 'n:' + edge.target } })),
    ],
    layout: spec.render === 'tree' ? { name: 'breadthfirst', directed: true, animate: false, padding: 24 }
      : { name: 'cose', animate: false, padding: 24 },
    style: [
      { selector: 'node', style: { 'background-color': 'data(color)', label: 'data(label)', color, 'font-size': 11, 'text-wrap': 'wrap', 'text-max-width': '110px' } },
      { selector: 'edge', style: { width: 1, 'line-color': '#888', 'target-arrow-color': '#888', 'target-arrow-shape': 'triangle', 'curve-style': 'bezier' } },
    ], minZoom: 0.1, maxZoom: 4,
  });
  return () => instance.destroy();
}

/** Rendering has no SQL access. A bounded table alternative remains available
 * to keyboard/screen-reader users for graphical outputs. */
export function renderAnalysis(parent: HTMLElement, result: AnalysisResult, spec: AnalysisSpec): DisposeRenderer {
  parent.style.setProperty('--eh-analysis-accent',spec.color??'');
  parent.style.setProperty('--eh-analysis-background',spec.background??'');
  parent.style.setProperty('--eh-analysis-text',spec.text_color??'');
  if (!result.rows.length) {
    appendElement(parent, 'div', { cls: 'eh-analysis-empty', text: 'No rows returned.' });
    return noop;
  }
  if (result.truncated) appendElement(parent, 'div', { cls: 'eh-analysis-notice', text: 'Showing the first 5,000 rows. Narrow the query for complete results.' });
  if (spec.render === 'table') { table(parent, result, spec); return noop; }
  if (['metric', 'progress', 'commitments'].includes(spec.render)) { cards(parent, result, spec); return noop; }
  const dispose = spec.render === 'tree' || spec.render === 'graph' ? graph(parent, result, spec) : chart(parent, result, spec);
  if (spec.render === 'tree') {
    const { nodes, edges } = hierarchyData(result, spec);
    const parents = new Map(edges.map(edge => [edge.target, edge.source]));
    const tree = appendElement(parent, 'details', { cls: 'eh-analysis-raw-results' });
    appendElement(tree, 'summary', { text: 'Browse expandable hierarchy' });
    tree.addEventListener('toggle', () => {
      if (!tree.open || tree.dataset.loaded) return;
      renderHierarchyTree(tree, nodes.map(node => ({ ...node, parentId: parents.get(node.id) ?? null })));
      tree.dataset.loaded = 'true';
    });
  }
  const details = appendElement(parent, 'details', { cls: 'eh-analysis-raw-results' });
  appendElement(details, 'summary', { text: 'View result table' });
  const listener = () => { if (details.open && !details.querySelector('table')) table(details, result, spec); };
  details.addEventListener('toggle', listener);
  return () => { details.removeEventListener('toggle', listener); dispose(); };
}
