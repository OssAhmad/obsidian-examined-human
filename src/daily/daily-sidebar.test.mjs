import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
const { DailyAssessmentView, dailySidebarPage, dailySidebarState } = await import('./DailyAssessmentView.ts');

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
