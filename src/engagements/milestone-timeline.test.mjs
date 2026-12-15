import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
const { renderMilestoneTimeline } = await import('./portable-report.ts');

test('milestone groups alternate above and below the same timeline and retain every dated tag', () => {
  const parent = new TestElement();
  const records = [
    { id: 4, name: 'Last', date: '2026-08-05', measurements: [] },
    { id: 3, name: 'Same date second', date: '2026-07-01', measurements: [] },
    { id: 2, name: 'Same date first', date: '2026-07-01', measurements: [] },
    { id: 1, name: 'First', date: '2026-06-01', measurements: [] },
    { id: 5, name: 'Out of range', date: '2026-05-01', measurements: [] },
  ];
  renderMilestoneTimeline(parent, { startDate: '2026-06-01', endDate: '2026-08-10', milestones: records }, () => {}, '#123456');
  const nodes = parent.all().filter(el=>el.className.includes('eh-milestone-node'));
  assert.equal(nodes.length,3);
  assert.match(nodes[0].className,/is-above/);
  assert.match(nodes[1].className,/is-below/);
  assert.match(nodes[2].className,/is-above/);
  assert.match(nodes[1].text(),/Same date first.*\n.*Same date second/);
  assert.doesNotMatch(parent.text(),/Out of range/);
  assert.equal(parent.all().filter(el=>el.className.includes('eh-milestone-tag')).length,4);
  assert.equal(parent.all().filter(el=>el.className.includes('eh-milestone-connector')).length,3);
});
