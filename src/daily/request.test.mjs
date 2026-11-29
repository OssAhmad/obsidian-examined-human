import assert from 'node:assert/strict';
import test from 'node:test';
import { dailyRequest } from './request.ts';

test('Daily request captures settings once for consistent preview and confirmed import', () => {
  const settings = {
    databasePath: 'EH.db', mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 0, minimumProteinG: 0,
    valuationUnitLabel: 'USD', valuationReferenceUnit: 'USD', sleepDayBoundaryHour: 21, firstDayOfWeek: 6,
  };
  const request = dailyRequest(settings, {
    noteDate: '2026-11-28', todayDate: '2026-11-29', fileName: 'day.md', filePath: 'Journal/day.md',
    sourceText: 'source', replaceExisting: true,
  });
  settings.firstDayOfWeek = 1;
  settings.databasePath = 'different.db';
  assert.equal(request.firstDayOfWeek, 6);
  assert.equal(request.databasePath, 'EH.db');
  assert.equal(request.replaceExisting, true);
  assert.equal(request.sourceText, 'source');
});
