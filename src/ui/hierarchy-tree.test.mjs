import test from 'node:test';
import assert from 'node:assert/strict';
import { hierarchyForest } from './hierarchy-tree.ts';

const row = (id, parentId, label = id) => ({ id, parentId, label });
const ids = nodes => nodes.map(node => node.id);

test('hierarchy preserves forests, promotes nodes with filtered parents, and deduplicates IDs', () => {
  const forest = hierarchyForest([row('a', null), row('b', 'a'), row('c', 'filtered'), row('b', 'c'), row('d', 'b')]);
  assert.deepEqual(ids(forest.roots), ['a', 'c']);
  assert.deepEqual(ids(forest.children('a')), ['b']);
  assert.deepEqual(ids(forest.ancestors('d')), ['a', 'b']);
  assert.deepEqual(forest.children('c'), []);
});

test('hierarchy reduces cycles and self-edges without losing or repeating any node', () => {
  const forest = hierarchyForest([row('A','B'), row('B','A'), row('C','B'), row('D','D')]);
  const seen = [];
  const walk = nodes => { for (const node of nodes) { seen.push(node.id); walk(forest.children(node.id)); } };
  walk(forest.roots);
  assert.deepEqual(seen.sort(), ['A','B','C','D']);
  assert.equal(forest.ancestors('C').length, 2);
});
