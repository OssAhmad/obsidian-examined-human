import assert from 'node:assert/strict';
import test from 'node:test';
import { buildEngagementHeatmap, engagementHeatmapStart } from './engagement-activity.ts';

test('long all-time heatmaps cap at 385 days and custom ranges keep their start', () => {
  const end = '2026-11-21';
  const start = engagementHeatmapStart(null, '2022-01-01', end);
  assert.equal(buildEngagementHeatmap([], start, end, false).length, 385);
  assert.equal(engagementHeatmapStart('2022-01-01', '2022-01-01', end), '2022-01-01');
});

test('weekly heatmap cells count only logged minutes inside the selected range', () => {
  const activity = [
    { date: '2026-11-15', totalMinutes: 80 },
    { date: '2026-11-20', totalMinutes: 30 },
    { date: '2026-11-21', totalMinutes: 90 },
  ];
  assert.deepEqual(buildEngagementHeatmap(activity, '2026-11-18', '2026-11-21', true, 6), [
    { date: '2026-11-14', start: '2026-11-18', end: '2026-11-20', minutes: 30 },
    { date: '2026-11-21', start: '2026-11-21', end: '2026-11-21', minutes: 90 },
  ]);
});
