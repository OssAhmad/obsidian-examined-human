import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { backMuscleShapes, frontMuscleShapes } from './exercise-muscle-art.ts';
import { muscleGroupForShape, muscleGroupsForName, renderExerciseMuscles } from './exercise-muscle-map.ts';

test('front and back artwork retains separate shoulder, back and leg groups',()=>{
  for(const geometry of [frontMuscleShapes,backMuscleShapes]){
    assert.ok(geometry.length>=50);
    assert.equal(new Set(geometry.map(([id])=>id)).size,geometry.length);
    assert.ok(geometry.every(([,path])=>/[cq]/i.test(path)));
  }
  assert.equal(muscleGroupForShape('lats-left-1'),'lats');
  assert.equal(muscleGroupForShape('upper-back-left-0'),'upper-back');
  assert.equal(muscleGroupForShape('head'),undefined);
  assert.deepEqual(muscleGroupsForName('Front-deltoids'),['front-delts']);
  assert.deepEqual(muscleGroupsForName('Deltoids'),['front-delts','rear-delts']);
  assert.deepEqual(muscleGroupsForName('latissimus dorsi'),['lats']);
  for (const name of ['Chest','Upper Chest','Lower Chest']) assert.deepEqual(muscleGroupsForName(name),['chest']);
  assert.deepEqual(muscleGroupsForName('Transverse Abdominis'),['abs']);
  assert.deepEqual(muscleGroupsForName('Brachialis'),[]);
  assert.deepEqual(muscleGroupsForName('Abductors'),[]);
  assert.deepEqual(muscleGroupsForName('Hip flexors'),[],'groups absent from the artwork stay in the undrawn list');
});

test('hover identifies a muscle, highlights both sides, and restores a tapped selection',()=>{
  const doc = { createElement: tag => {
    const node=new TestElement(tag);
    Object.defineProperty(node,'ownerDocument',{value:doc});
    node.classList={toggle:(name,on)=>{ if(on)node.addClass(name);else node.removeClass(name); }};
    return node;
  }, createElementNS: (_namespace,tag) => doc.createElement(tag) };
  const root=doc.createElement('div');
  renderExerciseMuscles(root,{muscles:[{muscleName:'latissimus dorsi',bodyRegion:'back',ratio:1.23}],unmappedExercises:[]});
  const group=(id)=>root.all().filter(node=>node.getAttribute('data-muscle-group')===id);
  const inspector=root.all().find(node=>node.getAttribute('role')==='status');
  const [lats]=group('lats');
  assert.equal(lats.getAttribute('tabindex'),'0');
  assert.match(lats.getAttribute('aria-label'),/123% of recent baseline/);
  assert.ok(lats.children.length>=4);
  lats.trigger('pointerenter',{pointerType:'mouse'});
  assert.match(inspector.text(),/Lats/);
  assert.match(lats.className,/is-highlighted/);
  lats.trigger('pointerleave');
  assert.match(inspector.text(),/Explore the muscle map/);
  lats.trigger('click');
  assert.equal(lats.getAttribute('aria-pressed'),'true');
  const forearms=group('forearms');
  assert.equal(forearms.length,2);
  forearms[0].trigger('focus');
  assert.match(inspector.text(),/Forearms/);
  assert.ok(forearms.every(node=>node.className.includes('is-highlighted')));
  forearms[0].trigger('blur');
  assert.match(inspector.text(),/Lats/);
  lats.trigger('keydown',{key:'Escape'});
  assert.equal(lats.getAttribute('aria-pressed'),'false');
  assert.match(inspector.text(),/Explore the muscle map/);
});
