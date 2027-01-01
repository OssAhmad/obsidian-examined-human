import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Modal, TFile, Notice } from '../../test-support/obsidian-stub.mjs';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { replacementDatabase, replacementInput } from '../../test-support/daily-reimport.mjs';
import { inspectDailyNote, writeHistoricalDailyNote } from '../logger/daily-note.ts';
import { saveDailyDraft, saveDailyMarkdownDraft } from '../logger/daily-direct.ts';
import { applyDailyRowEdit, minimalDailyForm } from '../logger/daily-row-edit.ts';

globalThis.createEl = (tag, options) => new TestElement(tag, options);
globalThis.createSpan = (options) => new TestElement('span', options);
globalThis.window = { requestAnimationFrame: (callback) => callback() };

const { default: ExaminedHumanPlugin } = await import('../main.ts');
const { DailyAssessmentView } = await import('./DailyAssessmentView.ts');
const { confirmDailyImport } = await import('./DailyImportConfirmationModal.ts');
const { LoggerService } = await import('../logger/service.ts');
const { ExaminedHumanDatabase } = await import('../examined-human-database.ts');
const { InlineAssessment } = await import('../reports/inline-assessment.ts');
const { buildDailyNoteList } = await import('./daily-note-index.ts');

function preview() {
  const db = replacementDatabase();
  const input = replacementInput();
  try {
    writeHistoricalDailyNote(db, input);
    return { ...inspectDailyNote(db, { ...input, replaceExisting: true }), databaseChecksum: 'reviewed-snapshot' };
  } finally { db.close(); }
}

async function openModal(action) {
  Modal.opened = null;
  const pending = action();
  for (let attempt = 0; !Modal.opened && attempt < 50; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(Modal.opened, 'import surface must open a confirmation dialog. Last notice: ' + Notice.messages.at(-1));
  return { pending, modal: Modal.opened };
}

function confirmReplacement(modal) {
  const elements = modal.contentEl.all();
  const warning = elements.find((element) => element.className.includes('daily-replacement-warning'));
  assert.equal(warning.attributes.role, 'alert');
  assert.match(warning.text(), /2026-08-20 has already been imported/);
  assert.match(warning.text(), /complete replacement, not a merge/);
  assert.match(warning.text(), /Anything missing from this form will be removed/);
  assert.match(warning.text(), /another tool/);
  assert.match(warning.text(), /Sessions: 2/);
  const button = elements.find((element) => element.tag === 'button' && element.textContent === 'Delete and reimport 2026-08-20');
  assert.ok(button);
  assert.equal(button.disabled, true);
  button.trigger('click'); // Even a synthetic click cannot bypass acknowledgement.
  const checkbox = elements.find((element) => element.tag === 'input' && element.type === 'checkbox');
  checkbox.checked = true;
  checkbox.trigger('change');
  assert.equal(button.disabled, false);
  button.trigger('click');
}

test('Import Daily Form previews exact replacement rows and only merges after confirmation', async () => {
  const inspection = preview();
  const input = replacementInput();
  const file = new TFile(input.filePath);
  file.extension = 'md';
  const app = {
    workspace: { getActiveFile: () => file },
    vault: {
      getMarkdownFiles: () => assert.fail('must not enumerate unrelated files'),
      read: async candidate => { assert.equal(candidate, file); return input.sourceText; },
    },
  };
  const plugin = new ExaminedHumanPlugin(app);
  let writes = 0;
  plugin.logger = {
    async inspectDailyDraftImport(request) {
      assert.equal(request.activeMarkdownOnly,true);
      return {inspection,databaseChecksum:inspection.databaseChecksum,partial:null,plan:{metrics:[],blockers:[],unchangedOnMerge:[],wholeNewDraft:false,
        rows:[{id:'Sessions:1',section:'Sessions',line:'07:00-08:00 | Practice | changed',candidates:[{key:'17',text:'07:00-08:00 | Practice | original'}]}]}};
    },
    async importHistoricalDaily() { assert.fail('preview must not change canonical data'); },
    async importDailyFormDraft(request,choices) {
      assert.deepEqual(choices,{'Sessions:1':'17'});
      assert.equal(request.expectedDatabaseChecksum, inspection.databaseChecksum);
      assert.equal(request.replaceExisting, true);
      assert.equal(request.activeMarkdownOnly, true);
      writes++;
      return { replaced: true };
    },
  };
  plugin.markImportedEhFormFileIfComplete = async () => assert.fail('must not modify the source note');
  plugin.removeImportedFormAfterImport = async () => assert.fail('must not remove the source note');
  plugin.refreshViews = async () => {};
  const action = () => plugin.importDailyFromActiveNote();
  let opened = await openModal(action);
  assert.equal(writes, 0, 'preview cannot write');
  opened.modal.close();
  await opened.pending;
  assert.equal(writes, 0, 'closing cannot write');
  opened = await openModal(action);
  assert.match(opened.modal.contentEl.text(),/Current:.*original/);
  assert.match(opened.modal.contentEl.text(),/From this form:.*changed/);
  const confirm = opened.modal.contentEl.all().find(el=>el.tag==='button'&&el.textContent==='Import into draft');
  assert.ok(confirm);
  assert.equal(writes,0,'opening the preview does not save');
  confirm.trigger('click');
  await opened.pending;
  assert.equal(writes, 1);
  assert.ok(Notice.messages.includes('Saved as a database draft. Validate the day when ready.'));
});

test('stored Daily Assessment keeps future draft cards pinned while switching to a validated note-backed date', async () => {
  const db = replacementDatabase();
  const input = replacementInput();
  writeHistoricalDailyNote(db, input);
  const future='2026-08-24';
  saveDailyDraft(db,{date:future,today:input.todayDate,section:'Sessions',
    line:'09:00-10:00 | Practice | future',thresholds:input.nutritionThresholds});
  const bytes = db.export();
  db.close();
  const file = new TFile(input.filePath);
  const databaseFile = new TFile('EH.db');
  const app = {
    vault: {
      getAbstractFileByPath: path => path === input.filePath ? file : path === 'EH.db' ? databaseFile : null,
      read: async () => input.sourceText,
      cachedRead: async () => input.sourceText,
      readBinary: async () => bytes.slice().buffer,
      adapter: { stat: async () => null, readBinary: async () => bytes.slice().buffer },
    },
  };
  const plugin = new ExaminedHumanPlugin(app);
  plugin.settings = { ...plugin.settings, databasePath: 'EH.db' };
  plugin.database = new ExaminedHumanDatabase(app);
  plugin.logger = new LoggerService(app, 'test');
  plugin.knownForms = () => [{ kind: 'daily', date: input.noteDate, filePath: input.filePath, fileName: input.fileName }];
  const view = new DailyAssessmentView({ app }, plugin);
  const firstSidebarDate=()=>view.contentEl.all().find(el=>el.className.includes('examined-human-daily-date-button'));
  await view.setState({ date:input.todayDate });
  assert.equal(firstSidebarDate().getAttribute('aria-label'),future+', Future date, saved draft');
  await view.setState({ date: input.noteDate });
  assert.match(view.contentEl.text(), /Validated/i);
  assert.equal(firstSidebarDate().getAttribute('aria-label'),future+', Future date, saved draft');
  assert.match(firstSidebarDate().className,/is-future-draft/);
  assert.match(view.contentEl.text(), /Bulk Edit/);
  assert.ok(view.contentEl.all().some(el => el.className.includes('eh-row-edit-button')));
  assert.equal(
    view.contentEl.all().some(el => el.className.includes('daily-replacement-warning')),
    false,
    'the direct editor must not display a full-day replacement warning',
  );
});

test('Bulk Edit replaces pasted Markdown in place, warns about omissions, and rejects stale edits', async () => {
  const db=replacementDatabase();
  const input=replacementInput();
  writeHistoricalDailyNote(db,input);
  let bytes=db.export();
  db.close();
  const databaseFile=new TFile('EH.db');
  let writes=0,refreshes=0;
  const app={vault:{
    getAbstractFileByPath:path=>path==='EH.db'?databaseFile:null,
    readBinary:async()=>bytes.slice().buffer,
    modifyBinary:async(file,data)=>{assert.equal(file,databaseFile);bytes=new Uint8Array(data);writes++;},
    adapter:{stat:async()=>null,readBinary:async()=>bytes.slice().buffer},
  }};
  const plugin=new ExaminedHumanPlugin(app);
  plugin.settings={...plugin.settings,databasePath:'EH.db'};
  plugin.database=new ExaminedHumanDatabase(app);
  plugin.logger=new LoggerService(app,'test');
  plugin.knownForms=()=>[];
  plugin.refreshDraftViews=async(change)=>{refreshes++;assert.equal(change.date,input.noteDate);assert.ok(change.databaseChecksum);};
  plugin.refreshViews=async()=>{assert.fail('Bulk Edit must use seamless refreshDraftViews instead of full refreshViews');};
  const view=new DailyAssessmentView({app},plugin);
  await view.setState({date:input.noteDate});
  const button=(root,label)=>root.all().find(el=>el.tag==='button'&&el.textContent===label);
  const notices=Notice.messages.length;
  // Match Obsidian: createEl does not take a live value for this textarea.
  const createEl=TestElement.prototype.createEl;
  TestElement.prototype.createEl=function(tag,options){
    return createEl.call(this,tag,options?.cls==='eh-bulk-edit-source'?{...options,value:undefined}:options);
  };
  let modal;
  try {
    const opened=await openModal(()=>button(view.contentEl,'Bulk Edit').trigger('click'));
    await opened.pending;
    modal=opened.modal;
  } finally { TestElement.prototype.createEl=createEl; }
  const editor=modal.contentEl.all().find(el=>el.tag==='textarea');
  assert.match(editor.value,/original study/);
  assert.match(editor.value,/For the LLM/);
  assert.ok(editor.value.indexOf('For the LLM')<editor.value.indexOf('\n#### EH Daily Form\n'));
  const apply=button(modal.contentEl,'Apply');
  assert.match(modal.contentEl.text(),/Entries you omit are removed/);
  editor.value=editor.value.replace('original study','corrected study');
  apply.trigger('click');
  for(let i=0;apply.disabled&&i<80;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(writes,1);
  assert.equal(refreshes,1);
  assert.equal(modal.closed,true,'Bulk Edit must close automatically after Apply succeeds');
  assert.equal(Notice.messages.length,notices+1);
  assert.match(Notice.messages.at(-1),/Draft replaced/);
  const reopened=await plugin.logger.readBulkDailyDraft('EH.db',input.noteDate);
  assert.match(reopened.text,/corrected study/);
  assert.match(reopened.text,/original workout/);
  assert.match(reopened.text,/original money/);
  const openSecond=await openModal(()=>button(view.contentEl,'Bulk Edit').trigger('click'));
  await openSecond.pending;
  modal=openSecond.modal;
  const secondEditor=modal.contentEl.all().find(el=>el.tag==='textarea');
  const secondApply=button(modal.contentEl,'Apply');
  const secondStatus=modal.contentEl.all().find(el=>el.className.includes('eh-bulk-edit-status'));
  secondEditor.value=secondEditor.value.replace('corrected study','second edit');
  secondApply.trigger('click');
  for(let i=0;secondApply.disabled&&i<80;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(writes,2);
  assert.equal(modal.closed,true,'Second successful Apply also closes Bulk Edit');
  const openConflict=await openModal(()=>button(view.contentEl,'Bulk Edit').trigger('click'));
  await openConflict.pending;
  modal=openConflict.modal;
  const external=await plugin.logger.readBulkDailyDraft('EH.db',input.noteDate);
  await plugin.logger.saveBulkDailyDraft('EH.db',external.checksum,input.noteDate,input.todayDate,external.text.replace('second edit','other editor'),input.nutritionThresholds);
  const conflictEditor=modal.contentEl.all().find(el=>el.tag==='textarea');
  const conflictApply=button(modal.contentEl,'Apply');
  const conflictStatus=modal.contentEl.all().find(el=>el.className.includes('eh-bulk-edit-status'));
  conflictEditor.value=conflictEditor.value.replace('second edit','stale edit');
  conflictApply.trigger('click');
  for(let i=0;conflictApply.disabled&&i<80;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(writes,3,conflictStatus.textContent);
  assert.equal(modal.closed,false,'Bulk Edit must stay open on conflict so text is preserved');
  assert.match(conflictStatus.textContent,/Nothing was saved/);
  assert.match(conflictEditor.value,/stale edit/);
  assert.ok(modal.contentEl.children.indexOf(conflictStatus)<modal.contentEl.children.findIndex(el=>el.className.includes('modal-button-container')));
  modal.close();
});

test('Bulk Edit prefills row-based drafts and imported Markdown drafts without validating either day', async () => {
  const db=replacementDatabase();
  const input=replacementInput();
  const rowDay='2026-08-21', formDay='2026-08-22';
  saveDailyDraft(db,{date:rowDay,today:input.todayDate,section:'Sessions',
    line:'09:00-10:00 | Practice | stored row draft',thresholds:input.nutritionThresholds});
  saveDailyDraft(db,{date:rowDay,today:input.todayDate,section:'Sessions',
    line:' | Unknown | incomplete saved draft',thresholds:input.nutritionThresholds});
  const form=applyDailyRowEdit(minimalDailyForm(formDay),formDay,{section:'Sessions',
    line:'10:00-11:00 | Practice | stored form draft'});
  saveDailyMarkdownDraft(db,formDay,form);
  const bytes=db.export();
  db.close();
  const databaseFile=new TFile('EH.db');
  const app={vault:{
    getAbstractFileByPath:path=>path==='EH.db'?databaseFile:null,
    readBinary:async()=>bytes.slice().buffer,
    modifyBinary:async()=>assert.fail('Opening or closing Bulk Edit cannot write to the database'),
    adapter:{stat:async()=>null,readBinary:async()=>bytes.slice().buffer},
  }};
  const plugin=new ExaminedHumanPlugin(app);
  plugin.settings={...plugin.settings,databasePath:'EH.db'};
  plugin.database=new ExaminedHumanDatabase(app);
  plugin.logger=new LoggerService(app,'test');
  plugin.knownForms=()=>[];
  const view=new DailyAssessmentView({app},plugin);
  for(const [date,expected] of [[rowDay,/stored row draft/],[formDay,/stored form draft/]]){
    await view.setState({date});
    const bulk=view.contentEl.all().find(el=>el.tag==='button'&&el.textContent==='Bulk Edit');
    const {pending,modal}=await openModal(()=>bulk.trigger('click'));
    await pending;
    const value=modal.contentEl.all().find(el=>el.tag==='textarea').value;
    assert.ok(value.includes('date: '+date));
    assert.match(value,expected);
    if(date===rowDay)assert.match(value,/incomplete saved draft/);
    modal.close();
  }
});

test('invalid or future assessments cannot expose a destructive confirmation button', async () => {
  for (const blocked of ['invalid', 'future']) {
    const inspection = preview();
    if (blocked === 'invalid') { inspection.ready = false; inspection.errors = ['Invalid transaction', 'Invalid exercise row']; }
    const { pending, modal } = await openModal(() => confirmDailyImport({}, {
      title: 'Review day', explanation: 'Review', confirmLabel: 'Import', inspection,
      sessionColors: {}, initialScrollHour: 8, valuationLabel: 'USD',
      canConfirm: blocked !== 'future', blockedReason: blocked === 'future' ? 'Future date' : undefined,
    }));
    assert.equal(modal.contentEl.all().some((element) => element.tag === 'button' && element.textContent.startsWith('Delete and reimport')), false);
    if (blocked === 'invalid') {
      const list = modal.contentEl.all().filter(el => el.tag === 'ol' && el.className.includes('eh-daily-error-list'));
      assert.equal(list.length, 1);
      assert.deepEqual(list[0].children.map(el => el.textContent), inspection.errors);
    }
    modal.close();
    assert.equal(await pending, false);
  }
});

test('Daily Assessment resolves a rediscovered replacement source and rejects ambiguous choices', async () => {
  const importedNotes = [{ date: '2026-08-20', fileName: 'old.md', filePath: 'old.md', importedAt: 'then' }];
  const descriptor = { kind: 'daily', date: '2026-08-20', fileName: 'new.md', filePath: 'Journal/new.md' };
  const items = await buildDailyNoteList({}, { importedNotes, noteSources: [] }, '2026-08-22', [descriptor]);
  assert.equal(items[0].status, 'imported');
  assert.equal(items[0].filePath, descriptor.filePath);
  await assert.rejects(buildDailyNoteList({}, { importedNotes, noteSources: [] }, '2026-08-22', [descriptor, { ...descriptor, filePath: 'duplicate.md' }]), /Two EH Daily Forms/);
});

test('three Daily surfaces retain valid rows and strict diagnostics for the same malformed form', async () => {
  const db = replacementDatabase();
  const bytes = db.export();
  db.close();
  const input = replacementInput();
  const file = new TFile(input.filePath);
  const sourceText = input.sourceText.replace('Practice | original study', 'No Such Engagement | invalid session');
  let writes = 0;
  const app = {
    vault: {
      getAbstractFileByPath: path => path === input.filePath ? file : path === 'EH.db' ? databaseFile : null,
      read: async () => sourceText,
      cachedRead: async () => sourceText,
      readBinary: async () => bytes.slice().buffer,
      modifyBinary: async () => { writes++; },
      adapter: { stat: async () => null, readBinary: async () => bytes.slice().buffer },
    },
  };
  const databaseFile = new TFile('EH.db');
  const plugin = new ExaminedHumanPlugin(app);
  plugin.settings = { ...plugin.settings, databasePath: 'EH.db' };
  plugin.database = new ExaminedHumanDatabase(app);
  plugin.logger = new LoggerService(app, 'test');
  plugin.knownForms = () => [{ kind: 'daily', date: input.noteDate, filePath: input.filePath, fileName: input.fileName }];
  plugin.activeForm = async () => ({ file, sourceText, form: { date: input.noteDate } });
  const assessment = new DailyAssessmentView({ app }, plugin);
  await assessment.setState({ date: input.noteDate });
  const embedded = new TestElement();
  await new InlineAssessment(embedded, plugin, 'daily ' + input.noteDate).render();
  const { pending, modal } = await openModal(() => plugin.importActiveForm('daily'));
  const roots = [assessment.contentEl, modal.contentEl, embedded];
  try {
    const errors = roots.map(root => root.all().find(el => el.tag === 'ol' && el.className.includes('eh-daily-error-list'))
      ?.children.map(el => el.textContent));
    assert.match(errors[0]?.join(' '), /No Such Engagement/);
    assert.deepEqual(errors[1], errors[0]);
    assert.deepEqual(errors[2], errors[0]);
    for (const root of roots) {
      const sessionCards = root.all().filter(el => el.className.split(' ').includes('examined-human-event'));
      assert.equal(sessionCards.length, 1);
      assert.match(sessionCards[0].text(), /Practice/);
      assert.ok(!root.all().some(el => el.tag === 'button' && /^import daily/i.test(el.textContent) && el.textContent!=='Import Daily Form' && !el.disabled));
    }
  } finally {
    modal.close();
    await pending;
  }
  assert.equal(writes, 0);
});
