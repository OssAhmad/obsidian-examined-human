import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
const { renderMilestoneTimeline, renderSessions } = await import('./portable-report.ts');

test('milestone groups alternate above and below the same timeline and retain every dated tag', () => {
  const parent = new TestElement();
  const records = [
    { id: 4, name: 'Last', date: '2026-08-05', measurements: [] },
    { id: 3, name: 'Same date second', date: '2026-07-01', measurements: [] },
    { id: 2, name: 'Same date first', date: '2026-07-01', measurements: [] },
    { id: 1, name: 'First', date: '2026-06-01', measurements: [] },
    { id: 5, name: 'Out of range', date: '2026-05-01', measurements: [] },
  ];
  let opened;
  renderMilestoneTimeline(parent, { startDate: '2026-06-01', endDate: '2026-08-10', milestones: records }, milestone => { opened = milestone.id; }, '#123456');
  const nodes = parent.all().filter(el=>el.className.includes('eh-milestone-node'));
  assert.equal(nodes.length,3);
  assert.match(nodes[0].className,/is-above/);
  assert.match(nodes[1].className,/is-below/);
  assert.match(nodes[2].className,/is-above/);
  assert.match(nodes[1].text(),/Same date first.*\n.*Same date second/);
  assert.doesNotMatch(parent.text(),/Out of range/);
  assert.equal(parent.all().filter(el=>el.className.includes('eh-milestone-tag')).length,4);
  assert.equal(parent.all().filter(el=>el.className.includes('eh-milestone-connector')).length,3);
  parent.all().find(el=>el.className.includes('eh-milestone-tag')&&el.textContent==='Same date second').click();
  assert.equal(opened, 3);
});

test('portable session report sorts and groups sessions, and opens an exact day when the host allows it', () => {
  const parent = new TestElement();
  const records = [
    { date:'2026-07-01', startTime:'09:00', endTime:'09:10', sessionType:'study', durationMinutes:10, notes:'Short notes' },
    { date:'2026-07-02', startTime:'10:00', endTime:'10:40', sessionType:'study', durationMinutes:40, notes:'Long notes' },
  ];
  let opened;
  renderSessions(parent, records, day=>{ opened=day; });
  const [sort, group] = parent.all().filter(el=>el.tag==='select');
  sort.value='long'; sort.trigger('change');
  assert.match(parent.text(), /Long notes[\s\S]*Short notes/);
  group.value='type'; group.trigger('change');
  assert.equal(parent.all().filter(el=>el.className==='eh-session-group').length,1);
  parent.all().find(el=>el.tag==='button'&&el.textContent==='Jul 2, 2026').click();
  assert.equal(opened,'2026-07-02');
});
