import test from 'node:test';
import assert from 'node:assert/strict';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { mountSidebar } from './render.ts';

test('folds that change immediately before close or background survive the next mount', async () => {
  const values = new Map();
  const options = {
    configuration: 'version: 1\nsections:\n  - id: today\n    title: Today\n    collapsed: false\n    blocks:\n      - type: lifetime',
    today: '2026-12-15', firstDay: 1,
    icon() {}, active() {}, navigate() {}, refresh() {},
    loadFold: key => values.get(key),
    saveFold: (key, open) => values.set(key, open),
    async renderBlock() {},
  };
  const host = new TestElement();
  const first = mountSidebar(host, options);
  await first.ready;
  const [today, dashboards] = host.all().filter(node => node.tag === 'details');
  assert.equal(today.open, true);
  assert.equal(dashboards.open, false);
  assert.equal(values.size, 0, 'mounting defaults does not persist them');
  today.open = false;
  dashboards.open = true;
  // Browser toggle is asynchronous; close without dispatching it.
  first.dispose();
  const second = mountSidebar(host, options);
  const [reopenedToday, reopenedDashboards] = host.all().filter(node => node.tag === 'details');
  assert.equal(reopenedToday.open, false);
  assert.equal(reopenedDashboards.open, true);
  today.open = true;
  today.trigger('toggle');
  assert.equal(values.get('eh-sidebar-fold:today'), false, 'a stale queued event cannot overwrite the stored fold');
  reopenedToday.open = true;
  second.saveFoldState();
  assert.equal(values.get('eh-sidebar-fold:today'), true, 'backgrounding can flush before toggle dispatch');
  second.dispose();
});