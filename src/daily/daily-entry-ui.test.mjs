import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {TestElement} from '../../test-support/obsidian-dom.mjs';
const {encodeExerciseSets,recordManualConfirmation,openDailyEntryEditor,openDailyMetricsEditor,createDailyForm}=await import('./daily-entry-ui.ts');
const {effectiveDayColumnWidth,renderDailyAssessmentReport}=await import('./DailyAssessmentReport.ts');
const {TFile,TFolder,Modal,Notice,Platform}=await import('../../test-support/obsidian-stub.mjs');
import {parseExerciseSets} from '../logger/daily-note.ts';
import {applyDailyMetricsEdit,applyDailyRowEdit,minimalDailyForm,readStagedDailyMetrics,stagedDailyRows} from '../logger/daily-row-edit.ts';
import {parseCondition} from '../commitments/conditions.ts';
import {manualTimeAllowed} from '../commitments/manual-interaction.ts';

test('individual graphical exercise sets encode to the existing strict row grammar',()=>{
  const encoded=encodeExerciseSets([['20','6','',''],['','8','',''],['','','30','5'],['','','','']]);
  assert.equal(encoded,'[20x6, BWx8, 30min, 5km]');
  assert.deepEqual(parseExerciseSets(encoded).map(s=>[s.weight,s.reps,s.duration_minutes,s.distance]),[[20,6,null,null],[null,8,null,null],[null,null,30,5]]);
  assert.equal(encodeExerciseSets([['20','6','0.75',''],['','8','1',''],['','','30','5']]),'[20x6@0.75min, BWx8@1min, 30min, 5km]');
  assert.deepEqual(parseExerciseSets('[20x6@45s, BWx8@1min, 30min, 5km]').map(s=>[s.weight,s.reps,s.duration_minutes,s.distance]),
    [[20,6,0.75,null],[null,8,1,null],[null,null,30,5]]);
  assert.throws(()=>encodeExerciseSets([['20','6','0.75','2']]),/not both/);
  assert.throws(()=>encodeExerciseSets([['','','10',''],['','','','5']]),/cannot be expressed separately/);
});

test('exercise entry switches visible set fields without saving hidden measurements',async()=>{
  const date='2026-08-22';
  let saved;
  const plugin={
    app:{},
    settings:{databasePath:'EH.db'},
    database:{async commandCatalog(){return {engagements:[],accounts:[],exercises:[{name:'Example'}],health:{entries:{medication:[],symptom:[]}}};}},
    logger:{
      async readDailyEditor(){return {checksum:'checked',sections:{Sessions:[{key:'1',text:'09:00-10:00 | exercise | Gym |'}],'Exercise Details':[]},sessions:[{id:1,isExercise:true}]};},
      async saveDailyEntry(_path,_checksum,entry){saved=entry;},
    },
    async refreshViews(){},
  };
  await openDailyEntryEditor(plugin,date,'Exercise Details',{prefill:['Example','[18x8@0.75min, 30min, 5km]','','session: #1']});
  const modal=Modal.opened;
  const rows=modal.contentEl.all().filter(el=>el.className==='eh-entry-set-row');
  const field=(row,name)=>row.all().find(el=>el.getAttribute('aria-label')===name);
  assert.equal(field(rows[0],'Distance (km)').parent.hidden,true);
  assert.equal(field(rows[0],'Duration (min)').value,'0.75');
  assert.equal(field(rows[1],'Reps').parent.hidden,true);
  assert.equal(field(rows[1],'Distance (km)').parent.hidden,false);
  const selector=field(rows[0],'Set type');
  selector.value='endurance'; selector.trigger('change');
  assert.equal(field(rows[0],'Reps').parent.hidden,true);
  assert.equal(field(rows[0],'Distance (km)').parent.hidden,false);
  selector.value='resistance'; selector.trigger('change');
  modal.contentEl.all().find(el=>el.tag==='button'&&el.textContent==='Save').click();
  await new Promise(setImmediate);
  assert.match(saved.line,/18x8@0\.75min, 30min, 5km/);
});

test('mixed exercise sets have separate resistance and endurance columns in the report',async()=>{
  const {renderExerciseSetTables}=await import('../ui/exercise-set-tables.ts');
  const root=new TestElement();
  renderExerciseSetTables(root,[
    {setNumber:null,weight:18,reps:8,durationMinutes:0.75,distance:null,notes:'Warmup'},
    {setNumber:null,weight:null,reps:null,durationMinutes:30,distance:5,notes:null},
    {setNumber:null,weight:null,reps:9,durationMinutes:null,distance:null,notes:null},
  ]);
  const tables=root.all().filter(el=>el.tag==='table');
  assert.deepEqual(tables.map(table=>table.getAttribute('aria-label')),['Resistance sets','Endurance sets','Resistance sets']);
  assert.deepEqual(tables.map(table=>table.all().filter(el=>el.tag==='th').map(el=>el.textContent)),[
    ['Set','Weight','Reps','Duration','Notes'],['Set','Distance','Duration'],['Set','Weight','Reps','Duration'],
  ]);
  assert.match(tables[0].text(),/45 sec/);
  assert.deepEqual(tables.map(table=>table.all().find(el=>el.tag==='td').textContent),['1','2','3']);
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
  await recordManualConfirmation(plugin,date,7,'Manual demo',file.path,undefined,parseCondition('manual'));
  assert.deepEqual(stagedDailyRows(source,date,'Commitments').map(row=>row.text),['#7 | 00:00']);
  await recordManualConfirmation(plugin,date,7,'Manual demo',file.path,undefined,parseCondition('manual'));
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

test('ordinary row editor writes a single database entry cleanly with seamless draft refresh', async () => {
  const date = '2026-08-22';
  let edit, done = 0, draftRefreshes = 0;
  const plugin = {
    app: { vault: { read() { assert.fail('must not read or write a source note'); } } },
    settings: { databasePath: 'EH.db' },
    database: { async commandCatalog() { return { engagements: [], accounts: [], exercises: [], health: { entries: { medication: [], symptom: [] } } }; } },
    logger: {
      async readDailyEditor(path, selectedDate) {
        assert.equal(path, 'EH.db'); assert.equal(selectedDate, date);
        return { checksum: 'checked', sections: { Transactions: [] }, sessions: [] };
      },
      async saveDailyEntry(path, checksum, value) {
        assert.equal(path, 'EH.db'); assert.equal(checksum, 'checked'); edit = value;
        return { databaseChecksum: 'after-save' };
      },
    },
    async refreshDraftViews(change) {
      assert.deepEqual(change, { date, section: 'Transactions', commitmentId: undefined, databaseChecksum: 'after-save' });
      draftRefreshes++;
    },
    async refreshViews() { assert.fail('ordinary draft save must use seamless refreshDraftViews instead of full refreshViews'); },
  };
  await openDailyEntryEditor(plugin, date, 'Transactions', {
    prefill: ['-12', 'Cash', 'Demo', 'Item'], onSaved: () => { done++; },
  });
  const modal = Modal.opened; assert.ok(modal); modal.onClose = () => {};
  assert.equal(edit, undefined, 'opening a prefilled editor must not write');
  const save = modal.contentEl.all().find(el => el.tag === 'button' && el.textContent === 'Save');
  plugin.settings.databasePath = 'Other.db';
  save.trigger('click');
  assert.equal(edit, undefined);
  assert.match(modal.contentEl.text(), /database changed/);
  plugin.settings.databasePath = 'EH.db';
  const target=modal.contentEl.all().find(el=>el.tag==='input'&&el.getAttribute('aria-label')==='Description');
  assert.ok(target);
  let prevented=0;
  const enter={key:'Enter',target,preventDefault(){prevented++;}};
  modal.contentEl.trigger('keydown',{...enter,isComposing:true});
  modal.contentEl.trigger('keydown',{...enter,defaultPrevented:true});
  modal.contentEl.trigger('keydown',{...enter,repeat:true});
  modal.contentEl.trigger('keydown',{...enter,target:new TestElement('select')});
  modal.contentEl.trigger('keydown',{...enter,target:new TestElement('textarea')});
  assert.equal(prevented,0);assert.equal(edit,undefined);
  modal.contentEl.trigger('keydown',enter);
  modal.contentEl.trigger('keydown',enter);
  assert.equal(prevented,1);
  for (let attempt = 0; !done && attempt < 20; attempt++) await new Promise(setImmediate);
  assert.equal(done, 1); assert.equal(draftRefreshes, 1);
  assert.equal(edit.date, date); assert.equal(edit.section, 'Transactions');
  assert.equal(edit.line, '-12 | Cash | Demo | Item');
});

test('a session with missing times and an unknown engagement saves a draft without needing a note', async () => {
  let result;
  const plugin={
    app:{vault:{read:()=>assert.fail('must not read any note')}},
    settings:{databasePath:'EH.db',journalFolder:'Journal'},
    database:{async commandCatalog(){return {engagements:[],accounts:[],exercises:[],health:{entries:{medication:[],symptom:[]}}};}},
    logger:{
      async readDailyEditor(){return {checksum:'checked',sections:{Sessions:[]},sessions:[]};},
      async saveDailyEntry(_path,_checksum,edit){result=edit;},
    },
    async refreshViews(){},
  };
  await openDailyEntryEditor(plugin,'2026-08-22','Sessions',{prefill:['','','study','Half a name','notes']});
  const modal=Modal.opened;
  modal.onClose=()=>{};
  modal.contentEl.all().find(el=>el.tag==='button'&&el.textContent==='Save').trigger('click');
  await new Promise(setImmediate);
  assert.equal(result.line,'- | study | Half a name | notes');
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
  await openDailyEntryEditor(plugin,date,'Breakfast',{preferredPath:file.path});
  const modal=Modal.opened;
  const foodInput=modal.contentEl.all().find(el=>el.tag==='input'&&el.attributes['aria-label']==='Food');
  foodInput.value='Oatmeal';
  foodInput.trigger('input');
  const options=modal.contentEl.all().filter(el=>el.className.includes('eh-entry-suggestion-row'));
  assert.equal(options.length,1);
  assert.equal(options[0].attributes.role,'option');
  assert.match(options[0].text(),/alias:\s*Oatmeal/);
  foodInput.trigger('keydown',{key:'ArrowDown',preventDefault(){}});
  assert.equal(options[0].attributes['aria-selected'],'true');
  foodInput.trigger('keydown',{key:'Enter',preventDefault(){}});
  assert.equal(foodInput.value,'Oats');

  // Touch selection survives blur before click completes.
  foodInput.value='Oatmeal';
  foodInput.trigger('input');
  const touchOptions=modal.contentEl.all().filter(el=>el.className.includes('eh-entry-suggestion-row'));
  touchOptions[0].trigger('touchstart',{});
  foodInput.trigger('blur',{});
  touchOptions[0].trigger('click',{});
  assert.equal(foodInput.value,'Oats');

  // Unresolved custom values warn clearly without blocking input.
  foodInput.value='Mystery Soup';
  foodInput.trigger('input');
  assert.match(modal.contentEl.text(),/not in the database/i);

  // Non-food editors avoid loading foodLibrary.
  let foodLibraryCalls=0;
  const nonFoodPlugin={
    ...plugin,
    database:{
      async commandCatalog(){return {engagements:[{id:1,name:'Study',aliases:[],type:'work'}],accounts:[],exercises:[],health:{entries:{medication:[],symptom:[]}}};},
      async foodLibrary(){foodLibraryCalls++;return [];},
    },
  };
  await openDailyEntryEditor(nonFoodPlugin,date,'Transactions',{preferredPath:file.path});
  assert.equal(foodLibraryCalls,0);

  await openDailyMetricsEditor(plugin,date,{preferredPath:file.path,expectedSource:source,onSaved:()=>{saved++;}});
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
  assert.match(Notice.messages.at(-1),/Staged to Daily Form/i);
  assert.match(Notice.messages.at(-1),/draft.*not yet imported/i);
});

test('EH-0183: food, transaction, medication, and symptom rows expose Edit buttons only in editable reports', () => {
  const hostDraft = new TestElement();
  const opened = [];
  const report = {
    date: '2026-12-06',
    imported: false,
    ready: true,
    errors: [],
    warnings: [],
    completeness: null,
    metrics: null,
    events: [],
    foods: [{ mealType: 'Breakfast', food: 'Oats', amountG: 80, calories: 300, proteinG: 10, carbsG: 50, fatG: 5, saltG: 0, fiberG: 8, cholesterolMg: 0 }],
    transactions: [{ id: 3, accountName: 'Cash', amount: -12, currency: 'USD', valuationAmount: -12, engagement: 'Food', description: 'Coffee' }],
    exercises: [],
    health: {
      medicationState: 'recorded',
      symptomsState: 'recorded',
      intakes: [{ time: '08:00', name: 'Vitamin D', amount: 1, unit: 'cap', notes: '' }],
      occurrences: [{ time: '14:00', name: 'Fatigue', notes: 'mild' }],
    },
  };
  const prevWindow = globalThis.window;
  globalThis.window = { requestAnimationFrame: () => 0 };
  try {
    renderDailyAssessmentReport({}, hostDraft, report, {
      dayColumnWidth: 150,
      sessionColors: {},
      initialScrollHour: 7,
      valuationLabel: 'USD',
      entryActions: { open(section, opts) { opened.push({ section, opts }); }, openMetrics() {}, manual: async () => {}, create: async () => {} },
    });
    const editButtons = hostDraft.all().filter(el => el.className.includes('eh-row-edit-button'));
    assert.equal(editButtons.length, 4);
    for (const button of editButtons) button.trigger('click', { stopPropagation() {} });
    assert.deepEqual(opened, [
      { section: 'Breakfast', opts: { name: 'Oats', amount: 80 } },
      { section: 'Transactions', opts: { recordId: 3 } },
      { section: 'Medication', opts: { name: 'Vitamin D' } },
      { section: 'Symptoms', opts: { name: 'Fatigue' } },
    ]);

    const hostImported = new TestElement();
    renderDailyAssessmentReport({}, hostImported, { ...report, imported: true }, {
      dayColumnWidth: 150,
      sessionColors: {},
      initialScrollHour: 7,
      valuationLabel: 'USD',
    });
    assert.equal(hostImported.all().filter(el => el.className.includes('eh-row-edit-button')).length, 0);
  } finally {
    if (prevWindow) globalThis.window = prevWindow; else delete globalThis.window;
  }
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

test('EH-0181 & EH-0174: mobile day column width applies consistently and Daily action buttons use wrapping containers', () => {
  const prevMobile = Platform.isMobile;
  try {
    Platform.isMobile = false;
    assert.equal(effectiveDayColumnWidth({ dayColumnWidth: 220, mobileDayColumnWidth: 150 }), 220);
    Platform.isMobile = true;
    assert.equal(effectiveDayColumnWidth({ dayColumnWidth: 220, mobileDayColumnWidth: 150 }), 150);
  } finally {
    Platform.isMobile = prevMobile;
  }

  const host = new TestElement();
  const report = {
    date: '2026-12-06',
    imported: false,
    ready: true,
    errors: [],
    warnings: [],
    completeness: null,
    metrics: null,
    events: [],
    foods: [],
    transactions: [],
    exercises: [{ name: 'Squat', category: null, sets: [{ setNumber: 1, weight: 80, reps: 5, distance: null, durationMinutes: null, notes: null }], notes: null }],
    health: { medicationState: 'none', symptomsState: 'none', intakes: [], occurrences: [] },
  };
  const prevWindow = globalThis.window;
  globalThis.window = { requestAnimationFrame: () => 0 };
  try {
    renderDailyAssessmentReport({}, host, report, {
      dayColumnWidth: 150,
      sessionColors: {},
      initialScrollHour: 7,
      valuationLabel: 'USD',
      entryActions: { open() {}, openMetrics() {}, manual: async () => {}, create: async () => {} },
    });
  } finally {
    if (prevWindow) globalThis.window = prevWindow; else delete globalThis.window;
  }
  const actionGroups = host.all().filter(el => el.className.includes('examined-human-daily-section-actions'));
  assert.ok(actionGroups.length >= 3, 'foods, medication/symptoms, and inspect/repair actions must live in wrapping action groups');
  const foodActions = actionGroups.find(group => group.text().includes('Breakfast') && group.text().includes('Snacks'));
  assert.ok(foodActions, 'all four meal staging buttons share a wrapping action group');
  const exerciseWraps = host.all().filter(el => el.className.includes('examined-human-exercise-table-wrap'));
  assert.ok(exerciseWraps.some(wrap => wrap.children.some(child => child.tag === 'table')));

  const css = readFileSync(new URL('../../styles.css', import.meta.url), 'utf8');
  for (const name of ['eh-calendar', 'eh-daily', 'eh-domain', 'eh-engagement', 'eh-command', 'eh-medical']) {
    assert.match(css, new RegExp(`@container ${name}\\b`), `styles.css must include @container ${name}`);
  }
  assert.match(css, /\.examined-human-daily-section-heading\s*\{[^}]*flex-wrap:\s*wrap/s);
  const cssWithoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const importantRules=Array.from(cssWithoutComments.matchAll(/([^{}]+)\{([^{}]*!important[^{}]*)\}/g));
  assert.deepEqual(importantRules.map(match=>match[1].trim()),[
    '.modal-container .modal .modal-content .eh-entry-set-note > textarea',
    '.modal-container .modal .modal-content textarea.eh-entry-raw-editor',
  ], 'only scoped modal textarea sizing may override theme !important rules');
  for(const [, , declarations] of importantRules){
    for(const override of declarations.split(';').filter(part=>part.includes('!important')))
      assert.match(override.trim(),/^(?:min-)?height\s*:/);
  }
});

test('refreshDraftViews acknowledges own DB write checksum so SourceMonitor emits no spurious refresh notice', async () => {
  const { default: ExaminedHumanPlugin } = await import('../main.ts');
  const { SourceMonitor } = await import('../refresh/source-monitor.ts');
  const prevWindow = globalThis.window;
  globalThis.window = { clearTimeout: () => {}, setTimeout: () => 0, requestAnimationFrame: fn => fn() };
  try {
    let currentFp = 'fp-before';
    let currentSig = 'EH.db:sig-before';
    const app = {
      vault: {
        adapter: {
          readBinary: async () => new Uint8Array(),
          stat: async () => ({ size: 1, mtime: 1 }),
        },
      },
      workspace: { getLeavesOfType: () => [] },
    };
    const plugin = new ExaminedHumanPlugin(app);
    plugin.settings = { ...plugin.settings, databasePath: 'EH.db' };
    plugin.knownForms = () => [];
    const notices = [];
    const monitor = new SourceMonitor({
      fingerprint: async () => currentFp,
      signature: async () => currentSig,
      day: () => '2026-08-22',
      changed: (msg) => notices.push(msg),
    });
    await monitor.acknowledge();
    assert.equal(notices.length, 0);
    plugin.sourceMonitor = monitor;

    currentFp = 'fp-after';
    currentSig = 'EH.db:sig-after';
    await plugin.refreshDraftViews({
      date: '2026-08-22',
      section: 'Commitments',
      commitmentId: 1,
      databaseChecksum: 'sig-after',
    });
    await monitor.check(false);
    await monitor.check(true);
    assert.equal(notices.length, 0, 'no false refresh banner after acknowledging own DB write');
  } finally {
    if (prevWindow) globalThis.window = prevWindow; else delete globalThis.window;
  }
});


test('Milestones panel adds and edits a date-bound milestone through the familiar editor',async()=>{
  const {renderMilestones}=await import('./portable-extra-panels.ts');
  const date='2026-08-22'; let saved,opened;
  const plugin={app:{},settings:{databasePath:'EH.db'},database:{async commandCatalog(){return {engagements:[{name:'Math'}],accounts:[],exercises:[],health:{entries:{medication:[],symptom:[]}}};}},
    logger:{async readDailyEditor(){return {checksum:'checked',sections:{Sessions:[{key:'1',text:'09:00-10:00 | Math | study'}],Milestones:[]},sessions:[{id:1,isExercise:false}]};},async saveDailyEntry(_path,_checksum,entry){saved=entry;}},async refreshViews(){}};
  const root=new TestElement();
  renderMilestones(root,[{key:'123',text:'Math | First chapter | pages | 20 | 09:00-10:00'}],{open:(section,opts)=>{opened={section,opts};}});
  root.all().find(e=>e.getAttribute('aria-label')==='Edit milestone').click();
  assert.deepEqual(opened,{section:'Milestones',opts:{rowKey:'123'}});
  root.all().find(e=>e.getAttribute('aria-label')==='Add milestone').click();
  assert.equal(opened.section,'Milestones');
  await openDailyEntryEditor(plugin,date,'Milestones',{prefill:['Math','First chapter','pages','20','09:00-10:00']});
  Modal.opened.contentEl.all().find(e=>e.tag==='button'&&e.textContent==='Save').click();
  await new Promise(setImmediate);
  assert.equal(saved.section,'Milestones');
  assert.equal(saved.line,'Math | First chapter | pages | 20 | 09:00-10:00');
});
