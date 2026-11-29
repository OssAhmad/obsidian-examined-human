import assert from 'node:assert/strict';
import test from 'node:test';
import {yearRange,lifeRange,heatmapGrid,containsDate,intersectsRange} from './calendar.ts';
import {startOfWeek,weekday} from '../commitments/schedule.ts';

test('calendar years contain every day, including leap days, and place the configured weekday at the top',()=>{
  for(const [year,count] of [[2024,366],[2026,365]]){
    for(const firstDay of [0,1,6]){
      const grid=heatmapGrid(yearRange(year),firstDay);
      assert.equal(grid.rows,7);assert.equal(grid.cells.length,count);
      assert.equal(grid.cells[0].start,`${year}-01-01`);
      assert.equal(grid.cells.at(-1).end,`${year}-12-31`);
      for(const cell of grid.cells)assert.equal(cell.row,(weekday(cell.start)-firstDay+7)%7);
    }
  }
});
test('lifetime heatmap has exactly 100 rows of 52 consecutive weeks, with and without a birthday',()=>{
  const today='2026-11-29';
  const rolling=heatmapGrid(lifeRange(today,6),6);
  assert.equal(rolling.rows,100);assert.equal(rolling.columns,52);assert.equal(rolling.cells.length,5200);
  assert.equal(rolling.cells.at(-1).start,startOfWeek(today,6));
  assert.equal(rolling.cells.at(-1).row,99);assert.equal(rolling.cells.at(-1).column,51);
  const personal=heatmapGrid(lifeRange(today,6,'2000-10-15'),6);
  assert.equal(personal.cells[0].start,startOfWeek('2000-10-15',6));
  assert.equal(personal.cells.filter(c=>containsDate(c,today)).length,1);
  for(let i=1;i<personal.cells.length;i++)assert.equal(Date.parse(personal.cells[i].start)-Date.parse(personal.cells[i-1].start),7*86400000);
  assert.equal(intersectsRange(personal.cells[0],today,today),false);
  assert.equal(intersectsRange(personal.cells.find(c=>containsDate(c,today)),today,today),true);
});
