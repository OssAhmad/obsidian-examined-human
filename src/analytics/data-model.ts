import type { AnalysisResult, AnalysisValue } from './types.ts';
import type { AnalysisSpec } from './spec.ts';

export function columnIndex(result: AnalysisResult, name: string | undefined, fallback: number, role: string): number {
  if (name === undefined && fallback < result.columns.length) return fallback;
  const index = name === undefined ? -1 : result.columns.indexOf(name);
  if (index < 0) throw new Error(`Choose a valid ${role} column. Available: ${result.columns.join(', ')}.`);
  return index;
}

export function numeric(value: AnalysisValue, role: string): number | null {
  if (value == null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${role} must contain numeric SQL values or NULL.`);
  return value;
}

/** An obvious label + metric pair should not render the label as the value.
 * Explicit column roles always win; ambiguous results keep the old first
 * column behavior instead of guessing what a power user meant. */
export function metricColumns(result:AnalysisResult,spec:Pick<AnalysisSpec,'label'|'value'>):{label:number|null;value:number}{
  const isText=(i:number)=>result.rows.some(row=>typeof row[i]==='string')&&result.rows.every(row=>row[i]==null||typeof row[i]==='string');
  const isNumber=(i:number)=>result.rows.every(row=>row[i]==null||typeof row[i]==='number');
  if(spec.label!==undefined){
    const label=columnIndex(result,spec.label,0,'label');
    if(spec.value!==undefined)return {label,value:columnIndex(result,spec.value,0,'value')};
    const others=result.columns.map((_,i)=>i).filter(i=>i!==label);
    const numeric=others.filter(isNumber);
    return {label,value:columnIndex(result,undefined,numeric.length===1?numeric[0]:others[0]??result.columns.length,'value')};
  }
  const value=spec.value!==undefined?columnIndex(result,spec.value,0,'value'):
    result.columns.length===2&&isText(0)&&isNumber(1)?1:columnIndex(result,undefined,0,'value');
  return {label:result.columns.length===2&&value===1&&isText(0)?0:null,value};
}

export function categoricalData(result: AnalysisResult, spec: AnalysisSpec) {
  const x = columnIndex(result, spec.x, 0, 'x');
  const y = columnIndex(result, spec.y, 1, 'y');
  const series = spec.series ? columnIndex(result, spec.series, -1, 'series') : null;
  const categories: string[] = [];
  const datasets = new Map<string, Map<string, number | null>>();
  for (const row of result.rows) {
    if (row[x] == null) throw new Error('Chart x values cannot be NULL.');
    const label = String(row[x]);
    if (!categories.includes(label)) categories.push(label);
    const name = series == null ? result.columns[y] : String(row[series] ?? 'Unspecified');
    const values = datasets.get(name) ?? new Map<string, number | null>();
    if (values.has(label)) throw new Error('Multiple values for one x/series combination. Group or aggregate them in SQL.');
    values.set(label, numeric(row[y], 'Chart y'));
    datasets.set(name, values);
  }
  if (categories.length > 1_000 || datasets.size > 36) throw new Error('Chart has too many points or series. Narrow or aggregate the result.');
  return { categories, series: [...datasets].map(([label, values]) => ({ label, values: categories.map(x => values.get(x) ?? null) })) };
}

export function matrixData(result: AnalysisResult, spec: AnalysisSpec) {
  const x = columnIndex(result, spec.x, 0, 'x'), y = columnIndex(result, spec.y, 1, 'y');
  const value = columnIndex(result, spec.value, 2, 'value');
  const xs: string[] = [], ys: string[] = [];
  const seen = new Set<string>();
  const points: Array<{ x: number; y: number; value: number | null }> = [];
  for (const row of result.rows) {
    if (row[x] == null || row[y] == null) throw new Error('Heatmap coordinates cannot be NULL.');
    const a = String(row[x]), b = String(row[y]);
    if (!xs.includes(a)) xs.push(a);
    if (!ys.includes(b)) ys.push(b);
    const xi = xs.indexOf(a), yi = ys.indexOf(b), key = `${xi}:${yi}`;
    if (seen.has(key)) throw new Error('Duplicate heatmap coordinates. Aggregate them in SQL.');
    seen.add(key);
    points.push({ x: xi, y: yi, value: numeric(row[value], 'Heatmap value') });
  }
  if (xs.length * ys.length > 5_000) throw new Error('Heatmap has more than 5,000 possible cells.');
  return { xs, ys, points };
}

export function hierarchyData(result: AnalysisResult, spec: AnalysisSpec) {
  const id = columnIndex(result, spec.id ?? 'id', 0, 'id');
  const parent = columnIndex(result, spec.parent ?? 'parent_id', 1, 'parent');
  const label = columnIndex(result, spec.label ?? (result.columns.includes('name') ? 'name' : result.columns[id]), id, 'label');
  const nodes = new Map<string, string>(), edges = new Map<string, { source: string; target: string }>();
  const parents = new Map<string, string>();
  for (const row of result.rows) {
    if (row[id] == null) throw new Error('Hierarchy node IDs cannot be NULL.');
    const key = String(row[id]);
    if (row[label] != null) nodes.set(key, String(row[label]));
    else if (!nodes.has(key)) nodes.set(key, key);
    if (row[parent] == null) continue;
    const p = String(row[parent]);
    if (spec.render === 'tree' && parents.has(key) && parents.get(key) !== p) throw new Error('A tree node cannot have several parents.');
    parents.set(key, p);
    edges.set(JSON.stringify([p, key]), { source: p, target: key });
  }
  if (spec.render === 'tree') {
    for (const key of nodes.keys()) {
      const visited = new Set<string>();
      for (let current: string | undefined = key; current !== undefined; current = parents.get(current)) {
        if (visited.has(current)) throw new Error('Tree data contains a cycle.');
        visited.add(current);
      }
    }
  }
  if (nodes.size > 300) throw new Error('Graph has over 300 nodes. Filter your SQL query.');
  return { nodes: [...nodes].map(([id, label]) => ({ id, label })),
    edges: [...edges.values()].filter(edge => nodes.has(edge.source) && nodes.has(edge.target)) };
}
