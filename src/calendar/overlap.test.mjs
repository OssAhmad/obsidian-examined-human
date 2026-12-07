import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutOverlappingEvents } from './overlap.ts';

const event = (id, startMinutes, endMinutes) => ({
  id,
  date: '2026-07-20',
  sessionType: 'study',
  engagementName: id,
  engagementType: 'academic',
  title: id,
  kind: 'timed',
  startMinutes,
  endMinutes,
  durationMinutes: endMinutes - startMinutes,
  notes: null,
});

const span = (startMinutes, endMinutes, column, columnCount) => ({ startMinutes, endMinutes, column, columnCount });

test('sessions narrow only for the minutes they share and fill the column when alone', () => {
  const [work, friendships] = layoutOverlappingEvents([event('Friendships', 570, 690), event('Examined Human', 540, 660)]);
  assert.deepEqual(work.spans, [span(540, 570, 0, 1), span(570, 660, 0, 2)]);
  assert.deepEqual(friendships.spans, [span(570, 660, 1, 2), span(660, 690, 0, 1)]);
});

test('sessions touching at an endpoint do not overlap', () => {
  const placed = layoutOverlappingEvents([event('a', 540, 600), event('b', 600, 660)]);
  assert.deepEqual(placed.map(item => item.spans), [[span(540, 600, 0, 1)], [span(600, 660, 0, 1)]]);
});

test('three concurrent sessions use thirds only while all three are active', () => {
  const placed = layoutOverlappingEvents([
    event('a', 540, 720), event('b', 570, 630), event('c', 600, 660),
  ]);
  assert.deepEqual(placed.map(item => item.spans), [
    [span(540, 570, 0, 1), span(570, 600, 0, 2), span(600, 630, 0, 3), span(630, 660, 0, 2), span(660, 720, 0, 1)],
    [span(570, 600, 1, 2), span(600, 630, 1, 3)],
    [span(600, 630, 2, 3), span(630, 660, 1, 2)],
  ]);
});

test('unchanged pieces stay joined across a handoff and a true gap stays empty', () => {
  const placed = layoutOverlappingEvents([
    event('anchor', 540, 600), event('first', 540, 555), event('next', 555, 600),
    event('later', 615, 660), { ...event('untimed', 600, 615), kind: 'untimed' }, event('empty', 605, 605),
  ]);
  assert.deepEqual(placed.map(item => item.spans), [
    [span(540, 600, 0, 2)], [span(540, 555, 1, 2)], [span(555, 600, 1, 2)], [span(615, 660, 0, 1)],
  ]);
});
