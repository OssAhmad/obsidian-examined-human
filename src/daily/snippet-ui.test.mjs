import '../../test-support/plugin-module-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { persistenceVault } from '../../test-support/persistence-vault.mjs';
import { replacementDatabase } from '../../test-support/daily-reimport.mjs';
import { Modal, Notice, moment } from '../../test-support/obsidian-stub.mjs';
import { searchDailySnippets } from './snippets.ts';
const { LoggerService } = await import('../logger/service.ts');
const { ApplySnippetModal, SnippetSettingsModal, renderSnippetDateControls } = await import('./snippet-ui.ts');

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

test('SnippetSettingsModal uses Entry rows: and Add another entry type for multi-line multi-type snippets', async () => {
  let saved = null;
  const modal = new SnippetSettingsModal({}, [], async (next) => { saved = next; });
  modal.open();
  modal.contentEl.all().find(el => el.tag === 'button' && el.textContent === 'New snippet').click();

  const labels = modal.contentEl.all().filter(el => el.tag === 'label').map(el => el.textContent);
  assert.ok(labels.includes('Entry rows:'), 'line above textarea must be exact "Entry rows:"');
  assert.ok(!labels.some(l => l.includes('Markdown row template')));

  const nameInput = modal.contentEl.all().find(el => el.tag === 'input');
  nameInput.value = 'Leg day';
  const select0 = modal.contentEl.all().find(el => el.tag === 'select');
  select0.value = 'Transactions';
  select0.trigger('change');
  const textarea0 = modal.contentEl.all().find(el => el.tag === 'textarea');
  textarea0.value = '-10 | Cash | Fitness | Pass\n-5 | Cash | Nutrition | Drink';

  const addType = modal.contentEl.all().find(el => el.tag === 'button' && el.textContent === 'Add another entry type');
  assert.ok(addType, 'must expose small Add another entry type button');
  addType.click();

  const selects = modal.contentEl.all().filter(el => el.tag === 'select');
  const textareas = modal.contentEl.all().filter(el => el.tag === 'textarea');
  assert.equal(selects.length, 2);
  assert.equal(textareas.length, 2);
  selects[1].value = 'Exercise Details';
  selects[1].trigger('change');
  textareas[1].value = 'Squat | [100x5, 100x5]\nLunge | [40x10]';

  modal.contentEl.all().find(el => el.tag === 'button' && el.textContent === 'Save snippet').click();
  for (let i = 0; !saved && i < 20; i++) await new Promise(setImmediate);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, 'Leg day');
  assert.deepEqual(saved[0].entries, [
    { section: 'Transactions', template: '-10 | Cash | Fitness | Pass\n-5 | Cash | Nutrition | Drink' },
    { section: 'Exercise Details', template: 'Squat | [100x5, 100x5]\nLunge | [40x10]' },
  ]);
});

test('ApplySnippetModal saves multi-line and multi-entry-type snippets into the DB draft and refreshes in place', async () => {
  Notice.messages = [];
  const date = moment().format('YYYY-MM-DD');
  const db = replacementDatabase();
  const { app } = persistenceVault({ original: db.export(), filePath: 'unused.md', text: '' });
  db.close();
  const logger = new LoggerService(app, 'test');
  const refreshed = [];
  const plugin = {
    app,
    settings: { databasePath: 'EH.db', mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 0, minimumProteinG: 0 },
    logger,
    async refreshDraftViews(change) { refreshed.push(change); },
    async refreshViews() { assert.fail('ApplySnippetModal must refresh seamlessly via refreshDraftViews'); },
  };
  const snippet = {
    name: 'Leg day + fees',
    section: 'Transactions',
    template: '-10 | Cash | Practice | Drop-in\n-5 | Cash | Practice | Water',
    entries: [
      { section: 'Transactions', template: '-10 | Cash | Practice | Drop-in\n-5 | Cash | Practice | Water' },
      { section: 'Exercise Details', template: 'Squat | [100x5]\nDeadlift | [120x5]\nLeg Press | [160x8]' },
    ],
  };

  let applied = null;
  const host = new TestElement();
  renderSnippetDateControls(host, {
    app,
    date,
    snippets: () => [snippet],
    onDate: () => {},
    onOpen: () => assert.fail('multi-entry snippet should use onApplySnippet'),
    onApplySnippet: (picked) => { applied = picked; new ApplySnippetModal(app, plugin, date, picked).open(); },
  });
  host.all().find(el => el.textContent === 'Add Snippet').click();
  host.all().find(el => el.getAttribute('role') === 'option').click();
  assert.equal(applied.name, 'Leg day + fees');

  const modal = Modal.opened;
  assert.ok(modal);
  modal.contentEl.all().find(el => el.tag === 'button' && el.textContent === 'Add to draft').click();
  for (let i = 0; !refreshed.length && i < 60; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(refreshed.length, 1);
  assert.equal(refreshed[0].date, date);
  assert.ok(typeof refreshed[0].databaseChecksum === 'string' && refreshed[0].databaseChecksum.length > 0);
  const editor = await logger.readDailyEditor('EH.db', date);
  assert.equal(editor.sections.Transactions.length, 2);
  assert.equal(editor.sections['Exercise Details'].length, 3);
});
