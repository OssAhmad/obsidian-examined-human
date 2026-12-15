import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarWindowShift, WINDOW_DAYS, WINDOW_STEP} from './calendar-window.ts';

test('calendar shifts toward either horizontal edge and leaves interior alone',()=>{
  const day=160, viewport=390, width=48+WINDOW_DAYS*day;
  const direction=left=>calendarWindowShift(left,width,viewport,day);
  assert.equal(direction(0),-1);
  assert.equal(direction(day*3+1),0);
  assert.equal(direction(day*10),0);
  assert.equal(direction(width-viewport),1);
  assert.equal(direction(WINDOW_STEP*day),0);
  assert.equal(direction(width-viewport-WINDOW_STEP*day),0);
  assert.equal(calendarWindowShift(0,viewport,viewport,day),0);
});
