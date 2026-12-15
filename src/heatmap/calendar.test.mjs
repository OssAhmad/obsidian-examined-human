import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {yearRange,lifeRange,heatmapGrid,containsDate,intersectsRange} from './calendar.ts';
import {startOfWeek,weekday} from '../commitments/schedule.ts';
const {renderSharedHeatmap,retainedHeatmapCellCount,disposeHeatmaps}=await import('./render.ts');
const {TestElement}=await import('../../test-support/obsidian-dom.mjs');

test('calendar years contain every day, including leap days, and place the configured weekday at the top',()=>{
  for(const [year,count] of [[2024,366],[2026,365]]){
    for(const firstDay of [0,1,6]){
      const grid=heatmapGrid(yearRange(year),firstDay);
      assert.equal(grid.rows,7);assert.equal(grid.cells.length,count);
      assert.equal(grid.cells[0].start,`${year}-01-01`);
      assert.equal(grid.cells.at(-1).end,`${year}-12-31`);
      for(const cell of grid.cells)assert.equal(cell.row,(weekday(cell.start)-firstDay+7)%7);
    }
  }
});
test('lifetime heatmap has exactly 100 rows of 52 consecutive weeks, with and without a birthday',()=>{
  const today='2026-11-29';
  const rolling=heatmapGrid(lifeRange(today,6),6);
  assert.equal(rolling.rows,100);assert.equal(rolling.columns,52);assert.equal(rolling.cells.length,5200);
  assert.equal(rolling.cells.at(-1).start,startOfWeek(today,6));
  assert.equal(rolling.cells.at(-1).row,99);assert.equal(rolling.cells.at(-1).column,51);
  const personal=heatmapGrid(lifeRange(today,6,'2000-10-15'),6);
  assert.equal(personal.cells[0].start,startOfWeek('2000-10-15',6));
  assert.equal(personal.cells.filter(c=>containsDate(c,today)).length,1);
  for(let i=1;i<personal.cells.length;i++)assert.equal(Date.parse(personal.cells[i].start)-Date.parse(personal.cells[i-1].start),7*86400000);
  assert.equal(intersectsRange(personal.cells[0],today,today),false);
  assert.equal(intersectsRange(personal.cells.find(c=>containsDate(c,today)),today,today),true);
});

test('EH-0179: arrow keys move across daily and weekly heatmap cells and update inspection details', async () => {
  const priorObserver = globalThis.IntersectionObserver;
  const priorWindow = globalThis.window;
  globalThis.window = { requestAnimationFrame: () => 0 };
  let observer;
  globalThis.IntersectionObserver = class {
    constructor(cb) { this.cb = cb; this.observed = []; observer = this; }
    observe(row) { this.observed.push(row); }
    disconnect() {}
    mountAll() { this.cb(this.observed.map(target => ({ target, isIntersecting: true }))); }
  };
  try {
    const store = {};
    const app = { loadLocalStorage: (k) => store[k], saveLocalStorage: (k, v) => { store[k] = v; } };
    const host = new TestElement();
    renderSharedHeatmap(host, {
      app, key: 'k', today: '2026-01-15', from: '2026-01-01', through: '2026-01-15', firstDay: 1,
      load: async (range) => {
        const g = heatmapGrid(range, 1);
        return { years: [2026], values: g.cells.map((c, i) => ({ observed: i < 20, minutes: (i + 1) * 15 })) };
      },
    });
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);
    const grid = host.all().find(el => el.className.includes('eh-shared-heatmap is-year'));
    const details = host.all().find(el => el.className.includes('eh-heatmap-details'));
    const cells = host.all().filter(el => el.className.includes('eh-shared-heatmap-cell'));
    assert.ok(cells.length >= 365);
    let prevented = false;
    grid.trigger('keydown', { key: 'ArrowDown', target: cells[0], preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
    assert.ok(cells[1].className.includes('is-inspected'));
    assert.match(details.textContent, /(?:Jan 2, 2026|2026-01-02).*00:30/);
    grid.trigger('keydown', { key: 'ArrowRight', target: cells[1], preventDefault() {} });
    assert.ok(cells[8].className.includes('is-inspected'));
    assert.match(details.textContent, /(?:Jan 9, 2026|2026-01-09).*02:15/);

    const modeSelect = host.all().find(el => el.tag === 'select' && el.attributes['aria-label'] === 'Heatmap time grouping');
    modeSelect.value = 'week';
    modeSelect.trigger('change');
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);
    observer.mountAll();
    const weekGrid = host.all().find(el => el.className.includes('eh-shared-heatmap is-life'));
    const weekCells = host.all().filter(el => el.className.includes('eh-shared-heatmap-cell'));
    weekGrid.trigger('keydown', { key: 'ArrowDown', target: weekCells[0], preventDefault() {} });
    assert.ok(weekCells[52].className.includes('is-inspected'));
    assert.match(details.textContent, /No records for this week|logged/);
  } finally {
    if (priorObserver) globalThis.IntersectionObserver = priorObserver; else delete globalThis.IntersectionObserver;
    if (priorWindow) globalThis.window = priorWindow; else delete globalThis.window;
  }
});

test('EH-0186 & EH-0179: year grid keeps one Tab stop, navigates leap-year padding with Saturday start, and pans to today/saved scroll', async () => {
  const priorWindow = globalThis.window;
  const frames = [];
  globalThis.window = { requestAnimationFrame: (cb) => { frames.push(cb); return frames.length; } };
  try {
    const store = {};
    const app = { loadLocalStorage: (k) => store[k], saveLocalStorage: (k, v) => { store[k] = v; } };
    const host = new TestElement();
    renderSharedHeatmap(host, {
      app, key: 'leap', today: '2024-12-01', from: '2024-01-01', through: '2024-12-01', firstDay: 6,
      load: async (range) => {
        const g = heatmapGrid(range, 6);
        return { years: [2024, 2025], values: g.cells.map(() => ({ observed: false, minutes: 0 })) };
      },
    });
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);

    const scroller = host.all().find(el => el.className.includes('eh-shared-heatmap-scroll'));
    scroller.clientWidth = 300;
    scroller.scrollWidth = 750;
    frames.splice(0).forEach(cb => cb());
    assert.ok(scroller.scrollLeft > 200, 'first narrow render of current year scrolls to reveal today');

    // User pans manually and revisits/refreshes: pan position is preserved.
    scroller.scrollLeft = 140;
    scroller.trigger('scroll');
    const yearSelect = host.all().find(el => el.tag === 'select' && el.attributes['aria-label'] === 'Heatmap year');
    yearSelect.value = '2025'; yearSelect.trigger('change');
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);
    frames.splice(0).forEach(cb => cb());
    yearSelect.value = '2024'; yearSelect.trigger('change');
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);
    const scroller2 = host.all().find(el => el.className.includes('eh-shared-heatmap-scroll'));
    scroller2.clientWidth = 300; scroller2.scrollWidth = 750;
    frames.splice(0).forEach(cb => cb());
    assert.equal(scroller2.scrollLeft, 140, 'saved pan position survives year switch and refresh');

    const grid = host.all().find(el => el.className.includes('eh-shared-heatmap is-year'));
    const cells = host.all().filter(el => el.className.includes('eh-shared-heatmap-cell'));
    assert.equal(cells.length, 366);
    assert.equal(cells.filter(c => c.attributes.tabindex === '0').length, 1, 'exactly one Tab stop in year grid');

    // Navigate to Jan 7 (row 1, col 1) -> ArrowLeft into Saturday/Sunday padding clamps to Jan 1 (index 0).
    grid.trigger('keydown', { key: 'Home', target: cells[10], preventDefault() {} });
    assert.equal(cells[0].attributes.tabindex, '0');
    assert.equal(cells.filter(c => c.attributes.tabindex === '0').length, 1);
    grid.trigger('keydown', { key: 'ArrowRight', target: cells[0], preventDefault() {} });
    // cells[0] is row 2 col 0 (Mon Jan 1) -> ArrowRight is row 2 col 1 (Mon Jan 8 = index 7).
    assert.equal(cells[7].attributes.tabindex, '0');
    grid.trigger('keydown', { key: 'ArrowUp', target: cells[7], preventDefault() {} });
    // Index 6 is Sun Jan 7 (row 1, col 1); ArrowLeft into col 0 padding moves cleanly to Jan 1 (index 0).
    assert.equal(cells[6].attributes.tabindex, '0');
    grid.trigger('keydown', { key: 'ArrowLeft', target: cells[6], preventDefault() {} });
    assert.equal(cells[0].attributes.tabindex, '0');

    // End jumps to Dec 31 (index 365); CSS shares --eh-year-cell/--eh-year-gap and sticky labels.
    grid.trigger('keydown', { key: 'End', target: cells[0], preventDefault() {} });
    assert.equal(cells[365].attributes.tabindex, '0');
    const css = readFileSync(new URL('../../styles.css', import.meta.url), 'utf8');
    assert.match(css, /\.eh-heatmap-day-labels\s*\{[^}]*position:\s*sticky;[^}]*left:\s*0;[^}]*grid-template-rows:\s*repeat\(7,\s*var\(--eh-year-cell\)\)/s);
    assert.match(css, /\.eh-shared-heatmap\.is-year\s*\{[^}]*grid-template-rows:\s*repeat\(7,\s*var\(--eh-year-cell\)\)/s);
  } finally {
    if (priorWindow) globalThis.window = priorWindow; else delete globalThis.window;
  }
});

test('EH-0158: scrolling across all 100 weekly heatmap rows releases offscreen cell references while keeping focused rows alive', async () => {
  const priorObserver = globalThis.IntersectionObserver;
  const priorWindow = globalThis.window;
  globalThis.window = { requestAnimationFrame: () => 0 };
  let observer;
  globalThis.IntersectionObserver = class {
    constructor(cb) { this.cb = cb; this.observed = []; observer = this; }
    observe(row) { this.observed.push(row); }
    disconnect() {}
    show(indices) {
      this.cb(this.observed.map((target, idx) => ({ target, isIntersecting: indices.includes(idx) })));
    }
  };
  try {
    const doc = { activeElement: null, createElement: tag => new TestElement(tag) };
    const store = { 'eh-heatmap-mode:life': 'week' };
    const app = { loadLocalStorage: (k) => store[k], saveLocalStorage: (k, v) => { store[k] = v; } };
    const host = new TestElement();
    renderSharedHeatmap(host, {
      app, key: 'life', today: '2026-11-29', from: '2026-11-01', through: '2026-11-29', firstDay: 1,
      load: async (range) => {
        const g = heatmapGrid(range, 1);
        return { years: [2026], values: g.cells.map(() => ({ observed: false, minutes: 0 })) };
      },
    });
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);

    for (const row of observer.observed) row.ownerDocument = doc;
    // Scroll window by window across all 100 rows (5,200 total cells).
    for (let start = 0; start < 100; start += 5) {
      observer.show([start, start + 1, start + 2, start + 3, start + 4]);
      assert.equal(retainedHeatmapCellCount(host), 260, `window at row ${start} must retain only 5 rows (260 cells)`);
      const visibleCells = host.all().filter(el => el.className.includes('eh-shared-heatmap-cell'));
      assert.equal(visibleCells.filter(el => el.attributes.tabindex === '0').length, 1);
    }

    // Keep focused offscreen row alive until focus moves away.
    const row95 = observer.observed[95];
    doc.activeElement = row95.children[0];
    observer.show([0, 1, 2, 3, 4]);
    assert.equal(retainedHeatmapCellCount(host), 312, 'focused offscreen row 95 remains retained alongside 5 visible rows');
    doc.activeElement = null;
    row95.trigger('focusout', { relatedTarget: null });
    assert.equal(retainedHeatmapCellCount(host), 260, 'focusout releases offscreen row cells immediately');

    disposeHeatmaps(host);
    assert.equal(retainedHeatmapCellCount(host), 0, 'dispose releases all retained cell references');
  } finally {
    if (priorObserver) globalThis.IntersectionObserver = priorObserver; else delete globalThis.IntersectionObserver;
    if (priorWindow) globalThis.window = priorWindow; else delete globalThis.window;
  }
});
