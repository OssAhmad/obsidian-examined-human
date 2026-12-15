import { appendElement } from '../ui/portable-dom.ts';

/** The full 100-row layout stays scrollable; only nearby rows own cell buttons. */
export interface WindowedHeatmapRows {
  rows: HTMLElement[];
  mount(row: number): void;
  dispose(): void;
}

export function mountWindowedHeatmapRows(
  grid: HTMLElement,
  root: HTMLElement,
  rowCount: number,
  renderRow: (row: HTMLElement, index: number) => void,
  onUnmount?: (row: HTMLElement, index: number) => void,
): WindowedHeatmapRows {
  const rows = Array.from({ length: rowCount }, () => appendElement(grid, 'div', { cls: 'eh-life-row' }));
  const indices = new Map<Element, number>(rows.map((row, index) => [row, index]));
  const mounted = new Set<number>();
  const visible = new Set<number>();
  let disposed = false;
  const mount = (index: number) => {
    if (disposed || index < 0 || index >= rowCount || mounted.has(index)) return;
    mounted.add(index);
    renderRow(rows[index], index);
  };
  const unmount = (index: number, focusMoved = false) => {
    const row = rows[index];
    const active = row.ownerDocument?.activeElement ?? null;
    // Keep a keyboard user's focused cell alive while it is offscreen.
    if (!focusMoved && active && row.contains(active)) return;
    if (mounted.delete(index)) {
      onUnmount?.(row, index);
      row.replaceChildren();
    }
  };
  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    if (disposed) return;
    for (const entry of entries) {
      const index = indices.get(entry.target);
      if (index === undefined) continue;
      if (entry.isIntersecting) { visible.add(index); mount(index); }
      else { visible.delete(index); unmount(index); }
    }
  }, { root, rootMargin: '48px 0px' });
  if (observer) for (const [index, row] of rows.entries()) {
    observer.observe(row);
    row.addEventListener('focusout', event => {
      if (disposed || visible.has(index)) return;
      if (typeof Node !== 'undefined' && event.relatedTarget instanceof Node && row.contains(event.relatedTarget)) return;
      unmount(index, true);
    });
  }
  // Older webviews still have a fully functional grid.
  else for (let i = 0; i < rowCount; i++) mount(i);
  return {
    rows, mount,
    dispose() {
      disposed = true;
      observer?.disconnect();
      for (const index of mounted) onUnmount?.(rows[index], index);
      mounted.clear();
      visible.clear();
    },
  };
}
