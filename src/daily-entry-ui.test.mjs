import '../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
const {encodeExerciseSets}=await import('./daily-entry-ui.ts');
import {parseExerciseSets} from './logger/daily-note.ts';

test('individual graphical exercise sets encode to the existing strict row grammar',()=>{
  const encoded=encodeExerciseSets([['20','6','',''],['','8','',''],['','','30','5'],['','','','']]);
  assert.equal(encoded,'[20x6, BWx8, 30min, 5km]');
  assert.deepEqual(parseExerciseSets(encoded).map(s=>[s.weight,s.reps,s.duration_minutes,s.distance]),[[20,6,null,null],[null,8,null,null],[null,null,30,5]]);
  assert.throws(()=>encodeExerciseSets([['20','6','30','']]),/not both/);
  assert.throws(()=>encodeExerciseSets([['','','10',''],['','','','5']]),/cannot be expressed separately/);
});
