// Animated coach, lamp and celebration rendering for the WebView. Motion lives in practice.css;
// everything here also works with prefers-reduced-motion (animations collapse to final states).
import { COACHES, coachShapes, FACE_PARTS, lampShapes, LAMP_LAYERS, LAMP_VIEWBOX, leaf, type CoachId, type LampState, type Mood } from './coach-art.ts';

const NS = 'http://www.w3.org/2000/svg';
const svgEl = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
};
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const MOOD_WORDS: Record<Mood, string> = { calm: 'smiling', cheer: 'beaming', worried: 'concerned', stern: 'giving you a look', sleepy: 'dozing' };

function paint(group: SVGGElement, shapes: Array<{ d: string; fill?: string; stroke?: string; width?: number; alpha?: number }>) {
  for (const s of shapes) {
    const path = svgEl('path', { d: s.d, fill: s.fill ?? 'none' });
    if (s.stroke) { path.setAttribute('stroke', s.stroke); path.setAttribute('stroke-width', String(s.width ?? 2)); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round'); }
    if (s.alpha != null) path.setAttribute('opacity', String(s.alpha));
    group.append(path);
  }
}

export interface CoachHandle {
  node: SVGSVGElement;
  setMood(mood: Mood): void;
  react(kind?: 'hop' | 'nod' | 'shake'): void;
  talk(ms: number): void;
}
/** Layered SVG: prop / figure(body, head(face parts)) so CSS can breathe, sway, blink and talk.
 *  COACH_LAYERS in coach-art.ts records this order for native art; change both together. */
export function coachFigure(id: CoachId, mood: Mood, size = 120): CoachHandle {
  const node = svgEl('svg', { viewBox: '0 0 200 200', width: size, height: size, role: 'img', class: `coach coach-${id} mood-${mood}` });
  const parts = { prop: svgEl('g', { class: 'c-prop' }), figure: svgEl('g', { class: 'c-figure' }), body: svgEl('g', { class: 'c-body' }),
    head: svgEl('g', { class: 'c-head' }), face: svgEl('g', { class: 'c-face' }) };
  parts.figure.append(parts.body, parts.head);
  node.append(parts.prop, parts.figure);
  const draw = (m: Mood) => {
    const shapes = coachShapes(id, m);
    for (const g of [parts.prop, parts.body, parts.head, parts.face]) g.replaceChildren();
    const groups: Record<string, SVGGElement> = {};
    for (const key of FACE_PARTS) groups[key] = svgEl('g', { class: 'c-' + key });
    paint(parts.prop, shapes.filter(s => s.part === 'prop'));
    paint(parts.body, shapes.filter(s => s.part === 'body'));
    paint(parts.head, shapes.filter(s => s.part === 'head'));
    for (const key of Object.keys(groups)) { paint(groups[key], shapes.filter(s => s.part === key)); parts.face.append(groups[key]); }
    parts.head.append(parts.face);
    node.setAttribute('class', `coach coach-${id} mood-${m}`);
    node.setAttribute('aria-label', `${COACHES[id].name}, ${MOOD_WORDS[m]}`);
  };
  draw(mood);
  let current = mood;
  const pulse = (cls: string, ms: number) => {
    node.classList.remove(cls); void node.getBoundingClientRect(); node.classList.add(cls);
    setTimeout(() => node.classList.remove(cls), ms);
  };
  return {
    node,
    setMood(next) {
      if (next === current) return;
      current = next;
      parts.face.classList.add('swap');
      setTimeout(() => { draw(next); parts.face.classList.remove('swap'); }, reducedMotion() ? 0 : 120);
    },
    react(kind = 'hop') { if (!reducedMotion()) pulse('react-' + kind, 700); },
    talk(ms) { if (!reducedMotion() && current !== 'sleepy' && current !== 'cheer') pulse('talking', ms); },
  };
}

/** Sets --coach-accent and its alpha/dark variants (hex8, so older WebViews without color-mix work). */
export function coachColors(target: HTMLElement | SVGElement, id: CoachId) {
  const { accent, tint } = COACHES[id];
  const style = (target as HTMLElement).style;
  style.setProperty('--coach-accent', accent); style.setProperty('--coach-tint', tint);
  for (const [name, alpha] of [['a16', '29'], ['a22', '38'], ['a35', '59'], ['a40', '66'], ['a45', '73'], ['a55', '8c']]) style.setProperty('--coach-' + name, accent + alpha);
  const dark = accent.slice(1).match(/../g)!.map(h => Math.round(parseInt(h, 16) * 0.55).toString(16).padStart(2, '0')).join('');
  style.setProperty('--coach-dark', '#' + dark);
}
/** The coach inside a glowing medallion ring. */
export function medallion(id: CoachId, mood: Mood, size = 132): { node: HTMLElement; coach: CoachHandle } {
  const coach = coachFigure(id, mood, size);
  const wrap = document.createElement('div');
  wrap.className = 'medallion';
  coachColors(wrap, id);
  wrap.style.width = wrap.style.height = size + 'px';
  const ring = svgEl('svg', { viewBox: '0 0 200 200', class: 'medallion-ring', 'aria-hidden': 'true' });
  // A slow-turning laurel ring around the portrait.
  const laurel = svgEl('g', { class: 'laurel' });
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const x = 100 + Math.cos(a) * 93, y = 100 + Math.sin(a) * 93;
    laurel.append(svgEl('path', { d: leaf(x, y, (a * 180) / Math.PI + 100, 10, 3), fill: 'currentColor', opacity: i % 2 ? 0.55 : 0.85 }));
  }
  ring.append(laurel);
  wrap.append(ring, coach.node);
  return { node: wrap, coach };
}

export function lamp(state: LampState, size = 64): SVGSVGElement {
  const node = svgEl('svg', { viewBox: LAMP_VIEWBOX, width: size, height: Math.round(size * 104 / 120), class: `lamp lamp-${state}`, 'aria-hidden': 'true' });
  const groups: Record<string, SVGGElement> = { glow: svgEl('g', { class: 'l-glow' }), body: svgEl('g', { class: 'l-body' }), flame: svgEl('g', { class: 'l-flame' }), smoke: svgEl('g', { class: 'l-smoke' }) };
  const shapes = lampShapes(state);
  for (const key of LAMP_LAYERS) { paint(groups[key], shapes.filter(s => s.part === key)); node.append(groups[key]); }
  return node;
}

/** Typewriter reveal for speech bubbles; keeps the full text available to screen readers. */
export function typewrite(target: HTMLElement, text: string, onTick?: () => void): number {
  target.setAttribute('aria-label', text);
  if (reducedMotion()) { target.textContent = text; return 0; }
  const visible = document.createElement('span'), rest = document.createElement('span');
  visible.setAttribute('aria-hidden', 'true'); rest.setAttribute('aria-hidden', 'true'); rest.className = 'ghost';
  rest.textContent = text; target.replaceChildren(visible, rest);
  let i = 0;
  const step = () => {
    if (!target.isConnected) return;
    i = Math.min(text.length, i + (text[i] === ' ' ? 2 : 1));
    visible.textContent = text.slice(0, i); rest.textContent = text.slice(i);
    onTick?.();
    if (i < text.length) setTimeout(step, /[.,!?]/.test(text[i - 1]) ? 140 : 24);
  };
  setTimeout(step, 260);
  return 260 + text.length * 26;
}

export function countUp(target: HTMLElement, value: number, from = 0, ms = 900) {
  if (reducedMotion() || value === from) { target.textContent = String(value); return; }
  const start = performance.now();
  const frame = (now: number) => {
    const t = Math.min(1, (now - start) / ms), eased = 1 - Math.pow(1 - t, 3);
    target.textContent = String(Math.round(from + (value - from) * eased));
    if (t < 1 && target.isConnected) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** Full-screen laurel burst for finishing a day or hitting a milestone. Tap anywhere to close. */
export function celebrate(options: { coach: CoachId; title: string; line: string; from: number; to: number; milestone: boolean }): Promise<void> {
  return new Promise(resolve => {
    const layer = document.createElement('div');
    layer.className = 'celebration' + (options.milestone ? ' is-milestone' : '');
    layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-modal', 'true'); layer.setAttribute('aria-label', options.title);
    coachColors(layer, options.coach);
    const burst = document.createElement('div'); burst.className = 'burst'; burst.setAttribute('aria-hidden', 'true');
    const colors = ['#98BD5A', '#7FA34A', '#E8B84A', '#FFE066', COACHES[options.coach].accent];
    for (let i = 0; i < 46; i++) {
      const bit = svgEl('svg', { viewBox: '0 0 20 20', class: 'leafbit' });
      bit.append(svgEl('path', { d: i % 5 === 4 ? 'M10 2L12 8 18 10 12 12 10 18 8 12 2 10 8 8Z' : leaf(2, 10, 0, 16, 5), fill: colors[i % colors.length] }));
      const angle = (i / 46) * Math.PI * 2 + Math.random() * 0.3, dist = 120 + Math.random() * 180;
      bit.style.setProperty('--dx', Math.cos(angle) * dist + 'px');
      bit.style.setProperty('--dy', Math.sin(angle) * dist - 80 + 'px');
      bit.style.setProperty('--rot', Math.round(Math.random() * 720 - 360) + 'deg');
      bit.style.setProperty('--delay', Math.round(Math.random() * 160) + 'ms');
      burst.append(bit);
    }
    const { node: portrait, coach } = medallion(options.coach, 'cheer', 150);
    const number = document.createElement('div'); number.className = 'celebration-number';
    const label = document.createElement('div'); label.className = 'celebration-title'; label.textContent = options.title;
    const line = document.createElement('p'); line.className = 'celebration-line';
    const tap = document.createElement('small'); tap.className = 'celebration-tap'; tap.textContent = 'Tap to continue';
    const flame = lamp('lit', 92);
    const card = document.createElement('div'); card.className = 'celebration-card';
    card.append(portrait, flame, number, label, line, tap);
    layer.append(burst, card);
    document.body.append(layer);
    countUp(number, options.to, options.from, 1100);
    setTimeout(() => { coach.react('hop'); typewrite(line, options.line); }, reducedMotion() ? 0 : 450);
    let closed = false;
    const close = () => {
      if (closed) return; closed = true;
      layer.classList.add('leaving');
      setTimeout(() => { layer.remove(); resolve(); }, reducedMotion() ? 0 : 300);
    };
    layer.addEventListener('click', close);
    layer.addEventListener('keydown', e => { if (e.key === 'Escape' || e.key === 'Enter') close(); });
    layer.tabIndex = -1; layer.focus();
    setTimeout(close, 6500);
  });
}
