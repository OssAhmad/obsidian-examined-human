import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {yearRange,lifeRange,heatmapGrid,containsDate,intersectsRange} from './calendar.ts';
import {startOfWeek,weekday} from '../commitments/schedule.ts';
const {renderSharedHeatmap}=await import('./render.ts');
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
