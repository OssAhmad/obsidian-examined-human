import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { renderPortableCalendarGrid } from './grid-renderer.ts';

test('standalone calendar renders shared day buttons, projection cards, reminders and the current time without Obsidian globals', () => {
  const parent = new TestElement();
  const day = '2026-12-15';
  const event = {id:'p:1',kind:'timed',date:day,title:'Study',startMinutes:480,endMinutes:540,durationMinutes:60,
    sessionType:'study',engagementType:'study',sourceKind:'planned',planningSource:'commitment'};
  const opened = [];
  const grid = renderPortableCalendarGrid(parent, tag => parent.ownerDocument.createElement(tag),
    [{date:day,label:'Dec 15',weekday:'Tue'}], new Map([[day,[event]]]), {}, 160, 0.78, {},
    async date => { opened.push(date); }, selected => opened.push(selected.id), day, 480, true,
    {[day]:['Study reminder']}, 48);
  const elements=parent.all();
  const header=elements.find(element=>element.className.includes('examined-human-day-header--today'));
  const card=elements.find(element=>element.className.includes('examined-human-event--projection'));
  const now=elements.find(element=>element.className==='examined-human-now-line');
  assert.match(header.text(),/Study reminder/);
  assert.match(card.text(),/Study/);
  assert.equal(card.style.top,now.style.top);
  header.click(); card.click();
  assert.deepEqual(opened,[day,'p:1']);
  grid.dispose();
  assert.equal(parent.querySelector('.examined-human-grid'),null);
});
