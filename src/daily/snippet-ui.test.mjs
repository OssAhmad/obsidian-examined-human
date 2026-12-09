import '../../test-support/plugin-module-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { searchDailySnippets } from './snippets.ts';
const { renderSnippetDateControls } = await import('./snippet-ui.ts');

const snippets=[
  {name:'Study break',section:'Sessions',template:'07:00-07:10 | Break | reading'},
  {name:'Morning meeting',section:'Sessions',template:'07:00- | Work | Project |'},
  {name:'Café lunch',section:'Lunch',template:'Rice | 100'},
  {name:'Morning',section:'Sessions',template:'06:00-07:00 | Morning |'},
];

test('snippet fuzzy search prioritizes literal matches and supports initials and skipped letters',()=>{
  const results=query=>searchDailySnippets(snippets,query).map(({name})=>name);
  assert.deepEqual(results(''),snippets.map(({name})=>name));
  assert.deepEqual(results('morning'),['Morning','Morning meeting']);
  assert.deepEqual(results('mm'),['Morning meeting']);
  assert.deepEqual(results('std brk'),['Study break']);
  assert.deepEqual(results('CAFE'),['Café lunch']);
  assert.deepEqual(results('no such snippet'),[]);
});

test('Daily Assessment button reveals the catalogue, then filters and opens the selected snippet',()=>{
  const host=new TestElement();
  let open;
  renderSnippetDateControls(host,{app:{},date:'2026-12-09',snippets:()=>snippets,onDate:()=>{},onOpen:(...args)=>{open=args;}});
  const trigger=host.all().find(el=>el.textContent==='Add Snippet');
  assert.equal(trigger.getAttribute('aria-expanded'),'false');
  trigger.click();
  const box=host.all().find(el=>el.className==='eh-snippet-picker');
  const input=host.all().find(el=>el.getAttribute('role')==='combobox');
  const rows=()=>host.all().filter(el=>el.getAttribute('role')==='option');
  assert.equal(rows().length,4);
  assert.equal(trigger.getAttribute('aria-expanded'),'true');
  input.value='morning';
  input.trigger('input');
  assert.equal(rows().length,2);
  assert.match(rows()[0].text(),/^Morning\nSessions$|\nMorning\nSessions$/);
  box.trigger('keydown',{target:input,key:'ArrowDown'});
  assert.equal(rows()[1].getAttribute('aria-selected'),'true');
  box.trigger('keydown',{target:input,key:'Enter'});
  assert.deepEqual(open,['Sessions',['07:00','','Work','Project','']]);
  assert.equal(trigger.getAttribute('aria-expanded'),'false');

  trigger.click();
  input.value='not a snippet';
  input.trigger('input');
  assert.equal(rows().length,0);
  assert.match(host.text(),/No matching snippets/);
  box.trigger('keydown',{target:input,key:'Escape'});
  assert.equal(trigger.getAttribute('aria-expanded'),'false');

  trigger.click();
  input.value='cafe';
  input.trigger('input');
  rows()[0].click();
  assert.deepEqual(open,['Lunch',['Rice','100']]);
});
