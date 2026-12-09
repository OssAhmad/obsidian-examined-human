import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { Notice } from '../../test-support/obsidian-stub.mjs';
const { mealCaptureActions, renderDashboardCapture } = await import('./contextual-capture.ts');

test('EH-0124 date and meal controls let the user act on a different day from the dashboard range', () => {
  const toolbar = new TestElement();
  renderDashboardCapture(toolbar, {}, {}, { noun:'food', actions:mealCaptureActions, edit:true });
  const date = toolbar.all().find(el => el.tag === 'input');
  assert.equal(date.type, 'date');
  assert.equal(date.value, date.attributes.max);
  const sections = toolbar.all().filter(el => el.tag === 'option');
  assert.deepEqual(sections.map(el => el.value), ['Breakfast','Lunch','Dinner','Snacks']);
  assert.match(toolbar.text(), /Add food/);
  assert.match(toolbar.text(), /Edit food/);
});

test('EH-0124 row context stays bound to its own date and shows edit only', () => {
  const row = new TestElement();
  renderDashboardCapture(row, {}, {}, { noun:'food', actions:mealCaptureActions, fixedDate:'2026-12-08', add:false, edit:true });
  assert.equal(row.all().some(el => el.tag === 'input'), false);
  assert.deepEqual(row.all().filter(el => el.tag === 'button').map(el => el.textContent), ['Edit food']);
});

test('EH-0124 future date prevents opening the actual-entry editor', () => {
  const toolbar = new TestElement();
  renderDashboardCapture(toolbar, {}, {}, { noun:'transaction', actions:[{ section:'Transactions', label:'Transaction' }] });
  toolbar.all().find(el => el.tag === 'input').value = '2999-01-01';
  toolbar.all().find(el => el.tag === 'button').click();
  assert.match(Notice.messages.at(-1), /no later than today/);
});
