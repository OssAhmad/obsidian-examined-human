import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutOverlappingEvents } from './overlap.ts';
import { layoutVisualStack } from './visual-stack.ts';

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

test('close short sessions form a readable stack within ten minutes of real endpoints', () => {
  const events = [event('anki', 1208, 1220), event('duo-1', 1220, 1225), event('duo-2', 1225, 1230)];
  const positions = layoutVisualStack(events, 1.15);
  let previousEnd = -1;

  for (const item of events) {
    const position = positions.get(item.id);
    assert.equal(position.stacked, true);
    assert.ok(Math.abs(position.startMinutes - item.startMinutes) <= 10);
    assert.ok(Math.abs(position.startMinutes + position.durationMinutes - item.endMinutes) <= 10);
    assert.ok(position.startMinutes > previousEnd);
    previousEnd = position.startMinutes + position.durationMinutes;
  }
});

test('an impossibly dense cluster falls back to exact top positions', () => {
  const events = Array.from({ length: 8 }, (_, index) => event(String(index), 600 + index * 5, 605 + index * 5));
  const positions = layoutVisualStack(events, 1.15);

  for (const item of events) {
    const position = positions.get(item.id);
    assert.equal(position.stacked, false);
    assert.equal(position.startMinutes, item.startMinutes);
  }
});

test('ordinary sessions retain exact vertical positioning', () => {
  const events = [event('a', 540, 600), event('b', 630, 690)];
  const positions = layoutVisualStack(events, 1.15);

  assert.deepEqual([...positions.values()], [
    { startMinutes: 540, durationMinutes: 60, stacked: false },
    { startMinutes: 630, durationMinutes: 60, stacked: false },
  ]);
});

test('real temporal overlaps keep the existing exact-top fallback', () => {
  const events = [event('a', 540, 600), event('b', 570, 575)];
  const positions = layoutVisualStack(events, 1.15);

  assert.equal(positions.get('a').stacked, false);
  assert.equal(positions.get('b').stacked, false);
  assert.equal(positions.get('b').startMinutes, 570);
  assert.equal(positions.get('b').durationMinutes, 5);
});

test('the visual minimum for a preceding short card stops at the overlap boundary', () => {
  const events = [event('short', 535, 540), event('a', 540, 600), event('b', 570, 575)];
  const positions = layoutVisualStack(events, 0.6);
  assert.equal(positions.get('short').durationMinutes, 5);
});
