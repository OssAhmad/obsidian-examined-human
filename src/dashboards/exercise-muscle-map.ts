import type { WorkloadSummary } from '../read-models/exercise-workload.ts';

const NS = 'http://www.w3.org/2000/svg';
type Region = [key: string, path: string, paired?: boolean];
const silhouette = 'M80 10C65 10 60 21 63 42L67 54 65 64C55 70 40 66 29 78 22 87 20 110 18 126L13 152 6 172 4 191 8 198 13 193 18 191 22 180 25 162 33 140 39 115 45 105C49 121 51 142 47 158 40 180 44 198 46 214L51 236 49 259 54 280 56 298 48 307 49 312 68 312 72 306 72 281 75 250 76 231 75 212 80 189 85 212 84 231 85 250 88 281 88 306 92 312 111 312 112 307 104 298 106 280 111 259 109 236 114 214C116 198 120 180 113 158 109 142 111 121 115 105L121 115 127 140 135 162 138 180 142 191 147 193 152 198 156 191 154 172 147 152 142 126C140 110 138 87 131 78 120 66 105 70 95 64L93 54 97 42C100 21 95 10 80 10Z';
const common: Region[] = [
  ['neck', 'M68 55Q71 62 77 63L77 74 66 65Z', true],
  ['forearms', 'M18 146Q23 148 28 143L22 171 18 183 12 183 16 168Z', true],
];
const front: Region[] = [
  ...common,
  ['deltoids', 'M66 70Q53 74 46 91L41 108Q29 107 27 100 29 75 46 74Z', true],
  ['chest', 'M77 77 77 105Q63 115 46 102 49 91 56 82 66 78 77 77Z', true],
  ['biceps', 'M42 110Q38 121 33 142L21 146 24 126 27 105Q32 109 42 110Z', true],
  ['abdominals', 'M77 109 77 148 73 154 64 144 64 113Q70 115 77 109Z', true],
  ['obliques', 'M61 113 61 141 72 159 62 165 49 155Q53 135 48 108Z', true],
  ['adductors', 'M79 172 73 204 66 223 62 200 65 183 72 167Z', true],
  ['quads', 'M49 159 61 170 69 162 64 181 59 203 63 221 55 232 50 218Q43 190 49 159Z', true],
  ['calves', 'M54 239 62 238 69 244 66 279 59 296 56 271 53 255Z', true],
];
const back: Region[] = [
  ...common,
  ['traps', 'M70 64 78 71 78 117 72 110 61 91 47 78 57 73Z', true],
  ['deltoids', 'M48 78Q36 74 29 90L26 104 40 106 49 99 59 90Z', true],
  ['triceps', 'M26 109 41 110 35 128 31 143 21 146Q21 129 26 109Z', true],
  ['upper-back', 'M60 92 70 108 77 123 67 120 49 108Z', true],
  ['lats', 'M49 112 66 123 76 126 72 141 66 153 53 149Z', true],
  ['lower-back', 'M77 131 77 160 68 155 73 145Z', true],
  ['glutes', 'M53 152 66 157 78 163 77 179 69 185Q53 189 46 176Z', true],
  ['hamstrings', 'M47 181Q58 192 75 184L69 209 66 230 55 233 50 221Z', true],
  ['calves', 'M54 239 62 235 70 241 69 263 64 278 60 297 56 281 53 262Z', true],
];

const aliases: Record<string, string> = {
  neck: 'neck', deltoid: 'deltoids', deltoids: 'deltoids', shoulder: 'deltoids', shoulders: 'deltoids',
  'anterior deltoid': 'deltoids', 'lateral deltoid': 'deltoids', 'posterior deltoid': 'deltoids',
  'front deltoids': 'deltoids', 'side deltoids': 'deltoids', 'rear deltoids': 'deltoids',
  chest: 'chest', pecs: 'chest', pectorals: 'chest', 'pectoralis major': 'chest',
  biceps: 'biceps', 'biceps brachii': 'biceps', triceps: 'triceps', 'triceps brachii': 'triceps',
  forearms: 'forearms', forearm: 'forearms', grip: 'forearms', obliques: 'obliques', abs: 'abdominals',
  abdominals: 'abdominals', 'rectus abdominis': 'abdominals', core: 'abdominals', abdominal: 'abdominals',
  'hip adductors': 'adductors', adductors: 'adductors', quadriceps: 'quads', quads: 'quads',
  glutes: 'glutes', gluteals: 'glutes', 'gluteus maximus': 'glutes', 'gluteus medius': 'glutes', 'gluteus minimus': 'glutes',
  hamstrings: 'hamstrings', calves: 'calves', calf: 'calves', gastrocnemius: 'calves', soleus: 'calves',
  traps: 'traps', trapezius: 'traps', 'upper trapezius': 'traps', 'upper back': 'upper-back', rhomboids: 'upper-back',
  'lower back': 'lower-back', 'erector spinae': 'lower-back', 'spinal erectors': 'lower-back',
  lats: 'lats', 'latissimus dorsi': 'lats',
};
const labels: Record<string, string> = { 'upper-back': 'Upper back', 'lower-back': 'Lower back', quads: 'Quadriceps', lats: 'Lats', traps: 'Trapezius' };

function svgNode<K extends keyof SVGElementTagNameMap>(parent: Element, tag: K, attrs: Record<string, string> = {}) {
  const node = parent.ownerDocument.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent.appendChild(node);
  return node;
}

function palette(ratio: number | null | undefined): string {
  if (ratio === undefined) return 'var(--eh-muscle-idle)';
  if (ratio === null) return 'var(--eh-muscle-target)';
  const level = Math.min(1, Math.max(0, ratio / 1.6));
  return `hsl(${Math.round(4 - level * 8)} 70% ${Math.round(81 - level * 56)}%)`;
}

export function renderExerciseMuscles(host: HTMLElement, summary: WorkloadSummary): void {
  const regions = new Map<string, number | null>();
  const extra: string[] = [];
  for (const muscle of summary.muscles) {
    const key = aliases[muscle.muscleName.toLowerCase().trim().replace(/[-_]+/g, ' ')];
    if (!key) { extra.push(muscle.muscleName); continue; }
    const previous = regions.get(key);
    regions.set(key, muscle.ratio == null ? previous ?? null : Math.max(previous ?? 0, muscle.ratio));
  }
  const figures = host.createDiv({ cls: 'eh-exercise-muscle-figures' });
  for (const [side, shapes] of [['Front', front], ['Back', back]] as const) {
    const figure = figures.createEl('figure');
    const svg = svgNode(figure, 'svg', { viewBox: '0 0 160 320', role: 'img', 'aria-label': side + ' body map' });
    svgNode(svg, 'path', { d: silhouette, class: 'eh-exercise-muscle-outline' });
    for (const [key, d, bilateral] of shapes) {
      const ratio = regions.get(key);
      const label = labels[key] ?? key[0].toUpperCase() + key.slice(1);
      const color = palette(ratio);
      const group = svgNode(svg, 'g', { fill: color, class: 'eh-exercise-muscle-shape' });
      svgNode(group, 'title').textContent = ratio === undefined ? label + ': no logged workload'
        : ratio === null ? label + ': targeted, not enough history for a score'
        : label + ': estimated logged workload';
      svgNode(group, 'path', { d });
      if (bilateral) svgNode(group, 'path', { d, transform: 'translate(160 0) scale(-1 1)' });
    }
    figure.createEl('figcaption', { text: side });
  }
  const legend = host.createDiv({ cls: 'eh-exercise-muscle-legend' });
  for (const [copy, cls] of [
    ['No logged workload', 'is-idle'], ['Targeted · no baseline', 'is-target'], ['Estimated workload · lower to higher', 'is-measured'],
  ]) {
    const item = legend.createSpan();
    item.createSpan({ cls: 'eh-exercise-muscle-key ' + cls });
    item.createSpan({ text: copy });
  }
  if (summary.muscles.length > 0) {
    host.createEl('p', { cls: 'eh-exercise-muted', text: 'Muscles targeted: ' + summary.muscles.map((m) => m.muscleName).join(', ') });
  }
  if (extra.length > 0) host.createEl('p', { cls: 'eh-exercise-muted', text: 'Mapped in your catalog but not drawn: ' + extra.join(', ') });
  if (summary.unmappedExercises.length > 0) {
    host.createEl('p', { cls: 'eh-exercise-muted', text: 'No muscle mapping for: ' + summary.unmappedExercises.join(', ') + '.' });
  }
}
