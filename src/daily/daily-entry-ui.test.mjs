import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
const {encodeExerciseSets,recordManualConfirmation,openDailyEntryEditor,openDailyMetricsEditor,createDailyForm}=await import('./daily-entry-ui.ts');
const {TFile,TFolder,Modal,Notice}=await import('../../test-support/obsidian-stub.mjs');
import {parseExerciseSets} from '../logger/daily-note.ts';
import {applyDailyMetricsEdit,applyDailyRowEdit,minimalDailyForm,readStagedDailyMetrics,stagedDailyRows} from '../logger/daily-row-edit.ts';
import {parseCondition} from '../commitments/conditions.ts';
import {manualTimeAllowed} from '../commitments/manual-interaction.ts';

test('individual graphical exercise sets encode to the existing strict row grammar',()=>{
  const encoded=encodeExerciseSets([['20','6','',''],['','8','',''],['','','30','5'],['','','','']]);
  assert.equal(encoded,'[20x6, BWx8, 30min, 5km]');
  assert.deepEqual(parseExerciseSets(encoded).map(s=>[s.weight,s.reps,s.duration_minutes,s.distance]),[[20,6,null,null],[null,8,null,null],[null,null,30,5]]);
  assert.throws(()=>encodeExerciseSets([['20','6','30','']]),/not both/);
  assert.throws(()=>encodeExerciseSets([['','','10',''],['','','','5']]),/cannot be expressed separately/);
});

test('same-day manual confirmation toggles the exact Markdown row with draft-only refresh',async()=>{
  const date='2026-08-22',file=new TFile('Journal/'+date+'.md');
  let source=minimalDailyForm(date),refreshes=0;
  const plugin={app:{vault:{getAbstractFileByPath:()=>file,read:async()=>source}},
    knownForms:()=>[{kind:'daily',date,filePath:file.path}],
    settings:{databasePath:'EH.db'},
    logger:{async stageDailyRow(request){
      assert.equal(request.sourceText,source);
      assert.equal(request.noteDate,date);
      source=applyDailyRowEdit(request.sourceText,date,request.edit);
    }},
    async refreshDraftViews(change){assert.deepEqual(change,{date,sourcePath:file.path,commitmentId:7});refreshes++;},
    async refreshViews(){assert.fail('Manual checkbox must not invoke the planning sync path');}};
  await recordManualConfirmation(plugin,date,7,'Manual demo',undefined,undefined,parseCondition('manual'));
  assert.deepEqual(stagedDailyRows(source,date,'Commitments').map(row=>row.text),['#7 | 00:00']);
  await recordManualConfirmation(plugin,date,7,'Manual demo',undefined,undefined,parseCondition('manual'));
  assert.deepEqual(stagedDailyRows(source,date,'Commitments'),[]);
  assert.equal(refreshes,2);
});

test('manual time windows are half-open and mixed conditions do not change them',()=>{
  const condition=parseCondition('manual @ 06:00-09:00 AND sessions.duration >= 20m');
  assert.equal(manualTimeAllowed(condition,'06:00'),true);
  assert.equal(manualTimeAllowed(condition,'08:59'),true);
  assert.equal(manualTimeAllowed(condition,'09:00'),false);
  assert.equal(manualTimeAllowed(condition,'12:00'),false);
  assert.equal(manualTimeAllowed(parseCondition('manual'),'12:00'),true);
});

test('ordinary row editor stages only the draft and does not refresh all dashboards', async () => {
  const date='2026-08-22',file=new TFile('Journal/'+date+'.md');
  let source=minimalDailyForm(date),change,done=0,globalRefreshes=0;
  const plugin={app:{vault:{getAbstractFileByPath:()=>file,read:async()=>source}},
    knownForms:()=>[{kind:'daily',date,filePath:file.path}],settings:{databasePath:'EH.db'},
    database:{async commandCatalog(){return {engagements:[],accounts:[],exercises:[],health:{entries:{medication:[],symptom:[]}}};},async foodLibrary(){return [];}},
    logger:{async stageDailyRow(request){assert.equal(request.sourceText,source);source=applyDailyRowEdit(source,date,request.edit);}},
    async refreshDraftViews(value){change=value;},async refreshViews(){globalRefreshes++;}};
  await openDailyEntryEditor(plugin,date,'Transactions',{expectedSource:source,onSaved:()=>{done++;}});
  const modal=Modal.opened;assert.ok(modal);modal.onClose=()=>{};
  modal.contentEl.all().find(el=>el.type==='checkbox').checked=true;
  modal.contentEl.all().find(el=>el.tag==='textarea').value='-12 | Cash | Demo | Item';
  modal.contentEl.all().find(el=>el.tag==='button'&&el.textContent==='Stage').trigger('click');
  for(let attempt=0;!done&&attempt<20;attempt++)await new Promise(setImmediate);
  assert.equal(done,1);
  assert.deepEqual(change,{date,sourcePath:file.path,section:'Transactions',commitmentId:undefined});
  assert.equal(globalRefreshes,0);
  assert.deepEqual(stagedDailyRows(source,date,'Transactions').map(row=>row.text),['-12 | Cash | Demo | Item']);
});

test('EH-0183 & EH-0173: suggestion list uses vertical rows with ArrowUp/ArrowDown and Daily Metrics modal stages draft metrics', async () => {
  const date='2026-08-22',file=new TFile('Journal/'+date+'.md');
  let source=minimalDailyForm(date),saved=0,change;
  Notice.messages=[];
  const plugin={app:{vault:{getAbstractFileByPath:()=>file,read:async()=>source}},
    knownForms:()=>[{kind:'daily',date,filePath:file.path}],settings:{databasePath:'EH.db'},
    database:{async commandCatalog(){return {engagements:[],accounts:[],exercises:[],health:{entries:{medication:[],symptom:[]}}};},
      async foodLibrary(){return [{name:'Oats',aliases:['Oatmeal']},{name:'Olive Oil',aliases:[]}];}},
    logger:{
      async stageDailyRow(request){source=applyDailyRowEdit(source,date,request.edit);},
      async stageDailyMetrics(request){assert.equal(request.sourceText,source);source=applyDailyMetricsEdit(source,date,request.values);},
    },
    async refreshDraftViews(value){change=value;},async refreshViews(){assert.fail('must not globally refresh');}};
  await openDailyEntryEditor(plugin,date,'Breakfast');
  const modal=Modal.opened;
  const foodInput=modal.contentEl.all().find(el=>el.tag==='input'&&el.attributes['aria-label']==='Food');
  foodInput.value='oa';
  foodInput.trigger('input');
  const options=modal.contentEl.all().filter(el=>el.className.includes('eh-entry-suggestion-row'));
  assert.equal(options.length,1);
  assert.equal(options[0].attributes.role,'option');

  await openDailyMetricsEditor(plugin,date,{expectedSource:source,onSaved:()=>{saved++;}});
  const metricsModal=Modal.opened;
  metricsModal.onClose=()=>{};
  metricsModal.contentEl.all().find(el=>el.tag==='input'&&el.attributes['aria-label']==='Mood').value='9';
  metricsModal.contentEl.all().find(el=>el.tag==='input'&&el.attributes['aria-label']==='Daily notes').value='Felt sharp';
  metricsModal.contentEl.all().find(el=>el.tag==='button'&&el.textContent==='Stage').trigger('click');
  for(let attempt=0;!saved&&attempt<20;attempt++)await new Promise(setImmediate);
  assert.equal(saved,1);
  assert.deepEqual(change,{date,sourcePath:file.path,section:'Daily Metrics'});
  assert.equal(readStagedDailyMetrics(source,date).mood,'9');
  assert.equal(readStagedDailyMetrics(source,date).notes,'Felt sharp');
  assert.match(Notice.messages.at(-1),/draft.*not yet imported/i);
});

test('EH-0038: createDailyForm uses configured daily note naming convention and creates subfolders', async () => {
  const createdFolders=[],createdFiles=[];
  const vaultEntries={'Journal':new TFolder('Journal')};
  const plugin={
    app:{vault:{
      getAbstractFileByPath:(p)=>vaultEntries[p]??null,
      createFolder:async(p)=>{createdFolders.push(p);vaultEntries[p]=new TFolder(p);},
      create:async(p,content)=>{createdFiles.push({p,content});vaultEntries[p]=new TFile(p);},
    }},
    database:{async dailyNoteIndex(){return {importedNotes:[],noteSources:[]};}},
    knownForms:()=>[],
    settings:{databasePath:'EH.db',journalFolder:'Journal',dailyNoteNameFormat:'YYYY/MM/YYYY-MM-DD [Log]'},
    async discoverFormsWithNotice(){},
    async refreshViews(){},
  };
  await createDailyForm(plugin,'2026-12-06');
  assert.deepEqual(createdFolders,['Journal/2026','Journal/2026/12']);
  assert.equal(createdFiles[0].p,'Journal/2026/12/2026-12-06 Log.md');
});
