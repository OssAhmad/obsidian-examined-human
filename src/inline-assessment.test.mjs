import '../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../test-support/obsidian-dom.mjs';
const { InlineAssessment, parseInlineAssessment } = await import('./inline-assessment.ts');

test('inline reports accept exact dates and use the configured first day of an ISO week', () => {
  assert.deepEqual(parseInlineAssessment(' daily 2026-11-24\n'), { kind: 'daily', date: '2026-11-24' });
  assert.deepEqual(parseInlineAssessment('weekly 2026-W36'), { kind: 'weekly', date: '2026-08-31' });
  assert.deepEqual(parseInlineAssessment('weekly 2026-W36',6), { kind: 'weekly', date: '2026-09-05' });
  assert.deepEqual(parseInlineAssessment('weekly 2020-W53',6), { kind: 'weekly', date: '2021-01-02' });
  assert.throws(() => parseInlineAssessment('weekly 2025-W53'), /does not exist/);
  assert.throws(() => parseInlineAssessment('daily 2026-02-30'), /calendar date/);
  assert.throws(() => parseInlineAssessment('daily 2026-11-24\nweekly 2026-W36'), /Use daily/);
});

test('inline blocks render the shared reports with read-only services', async () => {
  globalThis.window = { requestAnimationFrame: callback => callback() };
  const requests = [];
  const plugin = {
    app: {},
    settings: { databasePath: 'EH.db', sessionColors: {}, firstDayOfWeek:6 },
    knownForms: () => [],
    database: {
      async dailyAssessment(_path, date) {
        requests.push(['daily', date]);
        return { imported: true, sessionResult: { events: [], issues: [] }, metrics: { notes: 'A recorded day' },
          meals: [], transactions: [] };
      },
      async weeklyPlanIndex() { return { importedPlans: [] }; },
      async weeklyReview(_path, input) {
        requests.push(['weekly', input.weekStartDate, input.weekEndDate]);
        return { ...input, mainOutcome: 'A recorded week', commitments: [] };
      },
      async financialDashboard() { return null; },
    },
  };
  const daily = new TestElement();
  const weekly = new TestElement();
  await new InlineAssessment(daily, plugin, 'daily 2026-08-12').render();
  await new InlineAssessment(weekly, plugin, 'weekly 2026-W33').render();
  assert.deepEqual(requests, [['daily', '2026-08-12'], ['weekly', '2026-08-15', '2026-08-21']]);
  assert.match(daily.text(), /A recorded day/);
  assert.match(weekly.text(), /A recorded week/);
  assert.match(weekly.text(), /Expected time per engagement/);
  for (const root of [daily, weekly]) {
    assert.doesNotMatch(root.text(), /Import week|Sync week|Link commitment/);
  }
});
