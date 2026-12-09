import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
const { DailyAssessmentView, dailySidebarPage, dailySidebarState } = await import('./DailyAssessmentView.ts');
globalThis.createEl=(tag,options)=>new TestElement(tag,options);
globalThis.createSpan=(options)=>new TestElement('span',options);
globalThis.window={requestAnimationFrame:callback=>callback()};

test('daily history pages include unlogged dates across leap days and can page indefinitely', () => {
  const page = dailySidebarPage('2024-03-02');
  assert.equal(page.length, 35);
  assert.deepEqual(page.slice(0, 5), ['2024-03-02', '2024-03-01', '2024-02-29', '2024-02-28', '2024-02-27']);
  assert.deepEqual(dailySidebarPage('0001-01-03'), ['0001-01-03', '0001-01-02', '0001-01-01']);
});

test('today is blue until validation, past unvalidated days red, and future is never validated in the sidebar', () => {
  assert.equal(dailySidebarState('2026-08-22', '2026-08-22', false), 'current');
  assert.equal(dailySidebarState('2026-08-21', '2026-08-22', false), 'overdue');
  assert.equal(dailySidebarState('2026-08-22', '2026-08-22', true), 'imported');
  assert.equal(dailySidebarState('2026-08-23', '2026-08-22', true), 'future');
});

test('calendar selection temporarily adds just the selected future day, while history can page earlier', () => {
  const view = new DailyAssessmentView({ app: {} }, {});
  const root = new TestElement();
  view.selectedDate = '2026-08-24';
  view.validatedDates = new Set(['2026-08-21']);
  view.renderSidebar(root);
  const buttons = () => root.all().filter(el => el.className.includes('examined-human-daily-date-button'));
  assert.equal(buttons()[0].getAttribute('aria-label'), '2026-08-24, Future date, draft only');
  assert.match(buttons()[1].className, /is-current/);
  assert.match(buttons()[2].className, /is-imported/);
  assert.match(buttons()[3].className, /is-overdue/);
  const older = root.all().find(el => el.textContent === 'Earlier dates');
  older.click();
  assert.equal(buttons().length, 71);
  view.selectedDate = '2026-08-22';
  root.empty();
  view.renderSidebar(root);
  assert.equal(buttons().length, 35);
  assert.ok(buttons().every(el => !el.className.includes('is-future')));
});

test('normal Daily Assessment sections render good drafts, and only failures appear above metrics', () => {
  const view=new DailyAssessmentView({app:{}},{settings:{sessionColors:{},initialScrollHour:7,valuationUnitLabel:'USD'}});
  const date='2026-08-22';
  const event={id:'1',date,title:'Valid session',engagementName:'Valid session',engagementType:'study',sessionType:'',
    kind:'timed',startMinutes:540,endMinutes:600,durationMinutes:60,notes:null,sourceKind:'actual'};
  const root=new TestElement();
  const assessment={metrics:null,sessionResult:{events:[event],issues:[]},meals:[],transactions:[],imported:false};
  const empty={...assessment,sessionResult:{events:[],issues:[]}};
  view.selectedItem={date};
  view.assessment=empty;
  view.editor={hasDrafts:true,display:{assessment,keys:{Sessions:{1:'draft:1'}},confirmations:[],
    issues:[{section:'Sessions',key:'draft:2',text:'Session missing time',message:'Enter both times.'}]}};
  view.renderReport(root);
  assert.match(root.children[0].text(),/Needs attention[\s\S]*Session missing time[\s\S]*Enter both times/);
  assert.doesNotMatch(root.children[0].text(),/Valid session/);
  assert.ok(root.all().some(el=>el.className.includes('examined-human-event')&&el.text().includes('Valid session')));
  view.editor.display.issues=[];
  root.empty();
  view.renderReport(root);
  assert.match(root.children[0].text(),/^\s*Daily metrics/i);
  assert.doesNotMatch(root.text(),/Needs attention/);
});

test('saved future drafts stay green above today after changing selection', () => {
  const view=new DailyAssessmentView({app:{}},{});
  const root=new TestElement();
  view.futureDraftDates=['2026-08-23','2026-08-26'];
  const labels=()=>root.all().filter(el=>el.className.includes('examined-human-daily-date-button'))
    .slice(0,3).map(el=>el.getAttribute('aria-label'));
  for(const date of ['2026-08-23','2026-08-21','2026-06-01']){
    view.selectedDate=date;
    root.empty();
    view.renderSidebar(root);
    assert.deepEqual(labels(),['2026-08-23, Future date, saved draft','2026-08-26, Future date, saved draft','2026-08-22, Today, not validated']);
    assert.equal(root.all().filter(el=>el.className.includes('is-future-draft')).length,2);
  }
});
