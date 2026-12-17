/* Android-only finishing for the plugin's dashboard renderers (see dashboards.css).
   It never changes data or behaviour: it labels unlabeled controls, mirrors a commitment's state onto
   its card, and on a fresh visit lets cards settle in, numbers count up and bars grow. */

const LABELS: Record<string, string> = {
  'Commitment status': 'Status', 'Commitment cadence': 'Cadence', 'Evidence domain': 'Evidence',
  'Engagement report scope': 'Scope', 'Financial account': 'Account', 'Financial amount display unit': 'Show amounts in',
  'Heatmap time grouping': 'Group by', 'Heatmap year': 'Year',
};
const LABELLED = '.eh-portfolio-filters>select,.eh-engagement-toolbar>select,.examined-human-domain-toolbar-controls>select';
const CARDS = [
  '.examined-human-toolbar', '.eh-range-period', '.examined-human-domain-metric', '.examined-human-domain-panel',
  '.examined-human-engagement-panel', '.examined-human-daily-panel', '.eh-portfolio-card', '.eh-exercise-detail',
  '.examined-human-medical-layout', '.eh-android-capture', '.eh-exercise-nav',
].join(',');

export function reducedMotion() { return matchMedia('(prefers-reduced-motion: reduce)').matches; }

function label(root: ParentNode) {
  root.querySelectorAll<HTMLSelectElement>(LABELLED).forEach(control => {
    if (control.parentElement?.classList.contains('eh-labeled')) return;
    const name = control.getAttribute('aria-label') ?? '';
    const wrap = document.createElement('label');
    wrap.className = 'eh-labeled';
    const text = document.createElement('span');
    text.textContent = LABELS[name] ?? name;
    control.replaceWith(wrap);
    wrap.append(text, control);
  });
}

function states(root: ParentNode) {
  root.querySelectorAll<HTMLDetailsElement>('details.eh-portfolio-card').forEach(card => {
    const row = card.querySelector('.eh-commitment-row');
    if (!row) return;
    const c = row.classList;
    card.dataset.state = c.contains('is-passed') ? 'passed' : c.contains('is-failed') ? 'failed' : c.contains('is-in-progress') ? 'progress'
      : c.contains('is-rest') || c.contains('is-upcoming') ? 'rest' : 'open';
  });
}

/** Counts a plain number up to its value, keeping its unit and decimals. Durations (hh:mm) stay as they are. */
function countUp(el: HTMLElement, delay: number) {
  const text = el.textContent?.trim() ?? '';
  const match = /^(-?)([\d,]*\d(?:\.\d+)?)(\s*[^\d:][^:]*)?$/.exec(text);
  if (!match) return;
  const target = Number(match[2].replace(/,/g, ''));
  if (!Number.isFinite(target) || target === 0) return;
  const decimals = match[2].split('.')[1]?.length ?? 0;
  const grouped = match[2].includes(',');
  const format = (n: number) => match[1] + (grouped ? n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : n.toFixed(decimals)) + (match[3] ?? '');
  const duration = 700, started = performance.now() + delay;
  el.setAttribute('aria-label', text);
  const tick = (now: number) => {
    const t = Math.min(1, Math.max(0, (now - started) / duration));
    el.textContent = format(target * (1 - Math.pow(1 - t, 3)));
    if (t < 1) requestAnimationFrame(tick); else { el.textContent = text; el.removeAttribute('aria-label'); }
  };
  el.textContent = format(0);
  requestAnimationFrame(tick);
}

function animate(root: HTMLElement) {
  // Only outermost cards settle in (document order puts ancestors first), and only the first screenful.
  let entered = 0;
  root.querySelectorAll<HTMLElement>(CARDS).forEach(card => {
    if (entered >= 14 || card.closest('table') || card.parentElement?.closest('.eh-enter')) return;
    card.classList.add('eh-enter'); card.style.setProperty('--i', String(entered++));
  });
  root.querySelectorAll<HTMLElement>('.examined-human-domain-trend-value').forEach((bar, i) => bar.style.setProperty('--j', String(i % 24)));
  root.querySelectorAll<HTMLElement>('.eh-commitment-progress-fill,.examined-human-daily-engagement-bar,.examined-human-domain-bar-fill,.examined-human-finance-flow-fill')
    .forEach((bar, i) => bar.style.setProperty('--j', String(i % 12)));
  root.querySelectorAll<HTMLElement>('.eh-shared-heatmap-body').forEach(body =>
    body.querySelectorAll<HTMLElement>('.eh-shared-heatmap-cell').forEach((cell, i) => cell.style.setProperty('--c', String(Math.floor(i / 7)))));
  root.classList.add('eh-animate');
  root.querySelectorAll<HTMLElement>('.examined-human-domain-metric-value,.examined-human-daily-metric-value').forEach((value, i) => countUp(value, 120 + i * 40));
  // Animations are one-shot: drop the hooks so later re-renders inside the view stay instant.
  setTimeout(() => {
    root.classList.remove('eh-animate');
    root.querySelectorAll('.eh-enter').forEach(card => card.classList.remove('eh-enter'));
  }, 2200);
}

/** The plugin scrolls the day timeline to an hour; leave a little headroom so the first session's label shows. */
function timelineHeadroom(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('.examined-human-daily-timeline-scroll').forEach(scroll => {
    if (scroll.scrollTop > 0) scroll.scrollTop = Math.max(0, scroll.scrollTop - 28);
  });
}

/** Polish a freshly drawn dashboard. Returns a disposer for the observer that keeps re-rendered parts labelled. */
export function polishDashboard(root: HTMLElement, fresh: boolean): () => void {
  label(root); states(root);
  requestAnimationFrame(() => timelineHeadroom(root));
  if (fresh && !reducedMotion()) animate(root);
  let queued = false;
  const observer = new MutationObserver(records => {
    // Count-up only swaps text; react to new elements (re-rendered lists, filters, pages).
    if (queued || !records.some(r => Array.from(r.addedNodes).some(n => n.nodeType === Node.ELEMENT_NODE))) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; label(root); states(root); });
  });
  observer.observe(root, { childList: true, subtree: true });
  return () => observer.disconnect();
}
