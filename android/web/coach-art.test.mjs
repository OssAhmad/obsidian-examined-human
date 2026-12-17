import assert from 'node:assert/strict';
import test from 'node:test';
import { COACH_IDS, COACH_LAYERS, LAMP_LAYERS, MOODS, coachShapes, lampShapes, stacked } from './coach-art.ts';

const drawings = [
  ...COACH_IDS.flatMap(id => MOODS.map(mood => ({ name: `${id}/${mood}`, shapes: coachShapes(id, mood), layers: COACH_LAYERS }))),
  ...['lit', 'ember', 'out'].map(state => ({ name: `lamp/${state}`, shapes: lampShapes(state), layers: LAMP_LAYERS })),
];

// Android's widget drawables paint shapes in the order given, so it must be the order the page layers its parts.
test('coach and lamp art comes back to front, in the order the page layers its parts', () => {
  for (const { name, shapes, layers } of drawings) {
    const depth = shapes.map(shape => layers.indexOf(shape.part));
    assert.ok(depth.every(d => d >= 0), name + ' has a shape with no layer');
    assert.ok(depth.every((d, i) => i === 0 || d >= depth[i - 1]), name + ' is not back to front');
  }
});

test('stacking keeps every shape and the order within each part', () => {
  const shape = (part, d) => ({ part, d });
  const listed = [shape('head', 'a'), shape('body', 'b'), shape('eyes', 'c'), shape('prop', 'd'), shape('head', 'e'), shape('body', 'f')];
  assert.deepEqual(stacked(listed, COACH_LAYERS).map(s => s.d), ['d', 'b', 'f', 'a', 'e', 'c']);
  for (const { name, shapes, layers } of drawings) assert.deepEqual(stacked(shapes, layers), shapes, name + ' stacks the same twice');
});

test('a shape whose part has no layer is refused, not dropped', () => {
  assert.throws(() => stacked([{ part: 'hat', d: 'M0 0Z' }], COACH_LAYERS), /"hat" has no layer/);
});
