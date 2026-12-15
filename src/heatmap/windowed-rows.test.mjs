import assert from 'node:assert/strict';
import test from 'node:test';
import { mountWindowedHeatmapRows } from './windowed-rows.ts';

test('100-year grid mounts only nearby rows, evicts them, preserves focus and disconnects', () => {
  const document = { activeElement: null, createElement: () => make() };
  const make = () => {
    const el = { children: [], ownerDocument: document,
      createDiv() { const child = make(); this.children.push(child); return child; },
      appendChild(child) { this.children.push(child); return child; },
      replaceChildren() { this.children = []; },
      contains(target) { return this.children.includes(target); },
      addEventListener() {},
    };
    return el;
  };
  const grid = make(), scroll = make();
  let observer;
  const prior = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    constructor(callback, options) { this.callback = callback; this.options = options; this.observed = []; observer = this; }
    observe(row) { this.observed.push(row); }
    disconnect() { this.disconnected = true; }
    update(visible) { this.callback(this.observed.map((target, index) => ({ target, isIntersecting: visible.includes(index) }))); }
  };
  try {
    const view = mountWindowedHeatmapRows(grid, scroll, 100, row => {
      for (let i = 0; i < 52; i++) row.createDiv();
    });
    assert.equal(view.rows.length, 100);
    assert.equal(observer.options.root, scroll);
    const count = () => view.rows.reduce((total, row) => total + row.children.length, 0);
    assert.equal(count(), 0);
    observer.update([0,1,2,3,4]);
    assert.equal(count(), 260);
    document.activeElement = view.rows[0].children[0];
    observer.update([50,51,52]);
    assert.equal(count(), 208, 'three visible rows plus one focused row');
    document.activeElement = null;
    observer.update([50,51,52]);
    assert.equal(count(), 156);
    view.mount(53);
    assert.equal(count(), 208, 'keyboard navigation can materialize adjacent row');
    view.dispose();
    assert.equal(observer.disconnected, true);
    observer.update([99]);
    assert.equal(view.rows[99].children.length, 0, 'late callbacks cannot remount a disposed grid');
  } finally { if (prior) globalThis.IntersectionObserver = prior; else delete globalThis.IntersectionObserver; }
});
