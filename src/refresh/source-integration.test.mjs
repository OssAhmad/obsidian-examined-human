import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { saveDailyDraft } from '../logger/daily-direct.ts';
const { default: ExaminedHumanPlugin } = await import('../main.ts');
const { ExaminedHumanDatabase } = await import('../examined-human-database.ts');
const { DailyAssessmentView } = await import('../daily/DailyAssessmentView.ts');
const { loadDailyReport } = await import('../reports/assessment-loaders.ts');
const { loadCommitmentPortfolio } = await import('../commitments/presentation.ts');
const { createCommitment, evaluateClosingCommitments } = await import('../commitments/domain.ts');
const { applyDailyRowEdit } = await import('../logger/daily-row-edit.ts');
const { TFile } = await import('../../test-support/obsidian-stub.mjs');
const { minimalDailyForm } = await import('../logger/daily-row-edit.ts');

test('real plugin timers and file events detect changes without refreshing the reader', async () => {
  const timers = [];
  const events = new Map();
  const timeouts = new Map();
  globalThis.window = {
    requestAnimationFrame: (callback) => callback(),
    setInterval(callback, interval) { timers.push({ callback, interval }); return timers.length; },
    setTimeout(callback) { const id = timeouts.size + 1; timeouts.set(id, callback); return id; },
    clearTimeout(id) { timeouts.delete(id); },
  };
  const state = { bytes: new Uint8Array([1, 2, 3]), mtime: 1 };
  const leaves = [];
  const app = {
    workspace: { getLeavesOfType: (type) => type === 'examined-human-daily-assessment' ? leaves : [] },
    vault: {
      on(event, callback) { events.set(event, callback); return {}; },
      adapter: {
        async stat(path) { return path.endsWith('-wal') ? null : { size: state.bytes.length, mtime: state.mtime }; },
        async readBinary() { return state.bytes.slice().buffer; },
      },
    },
  };
  const plugin = new ExaminedHumanPlugin(app);
  plugin.manifest = { version: 'test' };
  plugin.loadSettings = async () => {};
  for (const method of ['registerView', 'addRibbonIcon', 'addCommand', 'addSettingTab', 'registerInterval', 'registerEvent', 'register']) plugin[method] = () => {};
  await plugin.onload();
  await plugin.sourceMonitor.check(true);
  const view = new DailyAssessmentView({ app }, plugin);
  view.selectedItem = { filePath: 'Journal/today.md' };
  view.startReadingUpdates();
  let renders = 0;
  view.refreshContent = async () => { renders++; view.contentEl.empty(); view.contentEl.createDiv({ text: 'report' }); };
  await view.refresh(); leaves.push({ view });
  const report = view.contentEl.children[0];
  const poll = timers.find(({ interval }) => interval === 10_000);
  const authoritative = timers.find(({ interval }) => interval === 600_000);
  assert.ok(poll); assert.ok(authoritative);
  poll.callback(); authoritative.callback();
  await plugin.sourceMonitor.check(true);
  assert.equal(renders, 1);
  assert.equal(view.containerEl.all().some((element) => element.className === 'examined-human-update-notice'), false);
  state.bytes = new Uint8Array([1, 2, 4]); state.mtime++;
  events.get('modify')({ path: plugin.settings.databasePath });
  for (const callback of timeouts.values()) callback(); timeouts.clear();
  poll.callback();
  await plugin.sourceMonitor.check();
  assert.equal(renders, 1, 'neither an event nor a poll may redraw');
  assert.equal(view.contentEl.children[0], report);
  assert.equal(view.containerEl.all().filter((element) => element.className === 'examined-human-update-notice').length, 1);
  await plugin.refreshViews();
  assert.equal(renders, 2, 'manual global refresh still redraws');
  await plugin.sourceMonitor.check(true);
  assert.equal(view.containerEl.all().some((element) => element.className === 'examined-human-update-notice'), false);
  events.get('modify')({ path: 'Journal/today.md' });
  assert.equal(renders, 2, 'editing the selected note preserves the report');
  assert.match(view.containerEl.text(), /Source note updated/);
});

test('read-only content signatures never read main-file bytes while the WAL has frames', async () => {
  let reads = 0;
  const db = new ExaminedHumanDatabase({ vault: { adapter: {
    stat: async () => ({ size: 100 }),
    readBinary: async () => { reads++; return new Uint8Array([1]).buffer; },
  } } });
  await assert.rejects(db.contentSignature('EH.db'), /WAL|checkpoint/);
  await assert.rejects(db.analysisSnapshot('EH.db'), /WAL|checkpoint/);
  assert.equal(reads, 0);
});

test('analytical snapshots reject a source that changes during the read', async () => {
  let mtime = 1;
  const db = new ExaminedHumanDatabase({ vault: { adapter: {
    stat: async path => path.endsWith('-wal') ? null : { size: 100, mtime },
    readBinary: async () => { mtime++; return new Uint8Array([1]).buffer; },
  } } });
  await assert.rejects(db.analysisSnapshot('EH.db'), /changed while taking/);
});

test('refresh readers and the source signature share one snapshot until the next refresh', async () => {
  const db = createSchemaV1Database();
  const date = '2026-07-14';
  const empty = db.export();
  db.run('INSERT INTO daily_metrics(date, mood) VALUES (?, ?)', [date, 4]);
  const changed = db.export();
  db.close();
  let bytes = empty;
  let reads = 0;
  const reader = new ExaminedHumanDatabase({ vault: { adapter: {
    stat: async () => null,
    readBinary: async () => { reads++; return bytes.slice().buffer; },
  } } });
  await reader.withRefreshSnapshot('EH.db', async () => {
    const displayed = await reader.contentSignature('./EH.db', true);
    bytes = changed;
    assert.notEqual(await reader.contentSignature('EH.db'), displayed, 'background checks must read the current file');
    const [, assessment] = await Promise.all([
      reader.dailyNoteIndex('EH.db'),
      reader.dailyAssessment('EH.db', date, date),
      reader.commitmentPortfolio('EH.db', date, date, date),
    ]);
    assert.equal(assessment.metrics?.mood, null);
  });
  assert.equal(reads, 2);
  await reader.withRefreshSnapshot('EH.db', async () => {
    const assessment = await reader.dailyAssessment('EH.db', date, date);
    assert.equal(assessment.metrics?.mood, 4);
  });
  assert.equal(reads, 3);
});

test('Calendar with no applicable projections loads only the visible notes', async () => {
  const db = createSchemaV1Database();
  const bytes = db.export();
  db.close();
  const date = '2026-07-14';
  const through = '2026-07-20';
  const ranges = [];
  const reader = new ExaminedHumanDatabase({ vault: { adapter: {
    stat: async () => null,
    readBinary: async () => bytes.slice().buffer,
  } } });
  const result = await reader.sessionsBetween('EH.db', date, through, date, true, async (from, end) => {
    ranges.push([from, end]);
    return new Map();
  }, { now: 480, earliest: 480, latest: 1080 });
  assert.deepEqual(ranges, [[date, through]]);
  assert.deepEqual(result.events, []);
  assert.equal(result.projection, undefined);
});

test('Calendar uses the next day’s saved draft to avoid an overlapping overnight projection',async()=>{
  const date='2026-07-14',next='2026-07-15';
  const db=createSchemaV1Database();
  db.run("INSERT INTO engagements(id,name,type_id) SELECT 900,'Example',id FROM engagement_types WHERE code='course'");
  createCommitment(db,['Overnight',date+'..','Example','once','manual','planned_start=23:00','planned_end=06:00']);
  saveDailyDraft(db,{date:next,today:date,section:'Sessions',line:'02:00-05:00 | Example | saved draft',
    thresholds:{mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0}});
  const bytes=db.export();
  db.close();
  const reader=new ExaminedHumanDatabase({vault:{adapter:{
    stat:async()=>null,readBinary:async()=>bytes.slice().buffer,
  }}});
  const result=await reader.sessionsBetween('EH.db',date,next,date,true,undefined,{now:480,earliest:480,latest:1380});
  assert.deepEqual(result.events.map(event=>event.date),[next]);
  assert.deepEqual(result.projection.events.map(event=>event.date),[date]);
});

test('EH-0185: mid-refresh debounced DB/WAL events are not dropped, WAL checkpoint clears on refresh, and a failed view does not block other views', async () => {
  const timers = [];
  const events = new Map();
  const timeouts = new Map();
  globalThis.window = {
    requestAnimationFrame: (callback) => callback(),
    setInterval(callback, interval) { timers.push({ callback, interval }); return timers.length; },
    setTimeout(callback) { const id = timeouts.size + 1; timeouts.set(id, callback); return id; },
    clearTimeout(id) { timeouts.delete(id); },
  };
  const db = createSchemaV1Database();
  const empty = db.export();
  db.run('INSERT INTO daily_metrics(date, mood) VALUES (?, ?)', ['2026-07-14', 5]);
  const updated = db.export();
  db.close();
  const state = { bytes: empty, mtime: 1, walSize: 0 };
  const leavesByType = new Map();
  const app = {
    workspace: { getLeavesOfType: (type) => leavesByType.get(type) ?? [] },
    vault: {
      on(event, callback) { events.set(event, callback); return {}; },
      adapter: {
        async stat(path) {
          if (path.endsWith('-wal')) return state.walSize > 0 ? { size: state.walSize, mtime: state.mtime } : null;
          return { size: state.bytes.length, mtime: state.mtime };
        },
        async readBinary() { return state.bytes.slice().buffer; },
      },
    },
  };
  const plugin = new ExaminedHumanPlugin(app);
  plugin.manifest = { version: 'test' };
  plugin.loadSettings = async () => {};
  for (const method of ['registerView', 'addRibbonIcon', 'addCommand', 'addSettingTab', 'registerInterval', 'registerEvent', 'register']) plugin[method] = () => {};
  await plugin.onload();
  await plugin.sourceMonitor.check(true);

  const healthy = new DailyAssessmentView({ app }, plugin);
  healthy.startReadingUpdates();
  let releaseHealthy;
  let notifyHealthyStarted;
  const healthyStarted = new Promise(resolve => { notifyHealthyStarted = resolve; });
  let healthyRenders = 0;
  healthy.refreshContent = async () => {
    healthyRenders++;
    if (healthyRenders === 1) {
      await new Promise(resolve => { releaseHealthy = resolve; notifyHealthyStarted(); });
    }
    healthy.contentEl.empty();
  };
  const failing = new DailyAssessmentView({ app }, plugin);
  failing.startReadingUpdates();
  let failRender = false;
  failing.refreshContent = async () => { if (failRender) throw new Error('view failed'); };
  leavesByType.set('examined-human-daily-assessment', [{ view: healthy }, { view: failing }]);

  // 1. Debounced WAL/DB event firing during an active refresh must run right after refresh completes.
  const firstRefresh = plugin.refreshViews();
  await healthyStarted;
  state.bytes = updated; state.mtime++;
  events.get('modify')({ path: plugin.settings.databasePath });
  for (const callback of timeouts.values()) callback(); timeouts.clear();
  releaseHealthy();
  await firstRefresh;
  await plugin.sourceMonitor.check();
  assert.match(healthy.containerEl.text(), /Updated data available/);

  // 2. One failing view rejects refreshViews(), yet healthy views still clear their notice.
  failRender = true;
  await assert.rejects(plugin.refreshViews(), /view failed/);
  assert.equal(healthy.containerEl.all().some(el => el.className === 'examined-human-update-notice'), false);
  assert.equal(failing.containerEl.all().some(el => el.className === 'examined-human-update-notice'), true);

  // 3. WAL frame blocks detection -> checkpoint clears and notifies -> refresh clears all notices.
  failRender = false;
  state.walSize = 128; state.mtime++;
  await plugin.sourceMonitor.check(true);
  assert.match(healthy.containerEl.text(), /WAL checkpoint/);
  state.walSize = 0; state.mtime++;
  events.get('modify')({ path: `${plugin.settings.databasePath}-wal` });
  for (const callback of timeouts.values()) callback(); timeouts.clear();
  await plugin.sourceMonitor.check();
  assert.match(healthy.containerEl.text(), /Updated data available/);
  await plugin.refreshViews();
  assert.equal(healthy.containerEl.all().some(el => el.className === 'examined-human-update-notice'), false);
  assert.equal(failing.containerEl.all().some(el => el.className === 'examined-human-update-notice'), false);
});

test('EH-0158: loadDailyReport shares one read-only snapshot on imported and draft days and reuses global refresh snapshot', async () => {
  const db = createSchemaV1Database();
  const importedDate = '2026-07-13';
  const draftDate = '2026-07-14';
  db.run('INSERT INTO imported_notes(note_date, file_name, file_path, imported_at) VALUES (?, ?, ?, ?)', [importedDate, `${importedDate}.md`, `Journal/${importedDate}.md`, '2026-07-14T00:00:00Z']);
  const bytes = db.export();
  db.close();
  let reads = 0;
  let inspectReads = 0;
  const draftFile = new TFile(`Journal/${draftDate}.md`);
  const draftText = minimalDailyForm(draftDate);
  const app = {
    vault: {
      getAbstractFileByPath: (path) => path === draftFile.path ? draftFile : null,
      read: async () => draftText,
      cachedRead: async () => draftText,
      adapter: {
        stat: async () => null,
        readBinary: async () => { reads++; return bytes.slice().buffer; },
      },
    },
  };
  const database = new ExaminedHumanDatabase(app);
  const plugin = {
    settings: {
      databasePath: 'EH.db',
      valuationUnitLabel: 'USD',
      valuationReferenceUnit: 'USD',
      sleepDayBoundaryHour: 21,
      mealCalorieLimitKcal: 0,
      dailyCalorieLimitKcal: 0,
      minimumProteinG: 0,
    },
    database,
    knownForms: () => [{ kind: 'daily', date: draftDate, filePath: draftFile.path, fileName: draftFile.name }],
    logger: {
      inspectDaily: async () => {
        inspectReads++;
        return {
          date: draftDate, imported: false, ready: true, errors: [], warnings: [], completeness: null,
          preview: { daily_metrics: {}, sessions: [], meals: [], transactions: [], exercises: [], health: undefined },
          databaseChecksum: 'chk',
        };
      },
    },
  };

  await loadDailyReport(app, plugin, importedDate, draftDate);
  assert.equal(reads, 1, 'imported day shares one read-only snapshot across assessment and commitments');
  assert.equal(inspectReads, 0);

  reads = 0;
  await loadDailyReport(app, plugin, draftDate, draftDate);
  assert.equal(reads, 1, 'draft day shares one read-only snapshot across assessment, partial review, and commitments');
  assert.equal(inspectReads, 1, 'strict inspection still runs on its isolated clone');

  reads = 0;
  await database.withRefreshSnapshot('EH.db', async () => {
    await loadDailyReport(app, plugin, importedDate, draftDate);
    await loadDailyReport(app, plugin, draftDate, draftDate);
  });
  assert.equal(reads, 1, 'reports inside an active global refresh share the single refresh snapshot');
});

test('EH-0158: loadCommitmentPortfolio skips note reads for closed-only days and reads only unimported open-period drafts', async () => {
  const db = createSchemaV1Database();
  db.run(`INSERT INTO engagements(id, name, type_id) SELECT 1, 'Math', id FROM engagement_types WHERE code='course';`);
  createCommitment(db, ['Weekly math', '2026-11-16..', 'Math', 'weekly', 'sessions.duration >= 1h'], 1);
  // Close prior week (2026-11-16..2026-11-22) with stored outcome.
  db.run('INSERT INTO imported_notes(note_date, file_name, file_path) VALUES (?, ?, ?)', ['2026-11-20', '2026-11-20.md', 'Journal/2026-11-20.md']);
  db.run('INSERT INTO imported_notes(note_date, file_name, file_path) VALUES (?, ?, ?)', ['2026-11-22', '2026-11-22.md', 'Journal/2026-11-22.md']);
  db.run(`INSERT INTO sessions(engagement_id, date, start_time, end_time, duration_minutes) VALUES (1, '2026-11-20', '09:00', '10:30', 90)`);
  evaluateClosingCommitments(db, '2026-11-22');
  // Also import 2026-11-24 inside current open week (2026-11-23..2026-11-29).
  db.run('INSERT INTO imported_notes(note_date, file_name, file_path) VALUES (?, ?, ?)', ['2026-11-24', '2026-11-24.md', 'Journal/2026-11-24.md']);
  const bytes = db.export();
  db.close();

  const noteFiles = new Map();
  const noteTexts = new Map();
  const makeNote = (path, date, sessionLine) => {
    const file = new TFile(path);
    noteFiles.set(path, file);
    let text = minimalDailyForm(date);
    if (sessionLine) text = applyDailyRowEdit(text, date, { section: 'Sessions', line: sessionLine });
    noteTexts.set(path, text);
  };
  makeNote('Journal/2026-11-20.md', '2026-11-20', '08:00-09:00 | study | Math | outside week');
  makeNote('Journal/2026-11-24.md', '2026-11-24', '08:00-09:00 | study | Math | already imported');
  makeNote('Journal/2026-11-25.md', '2026-11-25', '09:00-10:15 | study | Math | open week draft');
  makeNote('Journal/2026-11-26-a.md', '2026-11-26', '10:00-11:00 | study | Math | dup a');
  makeNote('Journal/2026-11-26-b.md', '2026-11-26', '11:00-12:00 | study | Math | dup b');
  makeNote('Journal/2026-11-29.md', '2026-11-29', null);

  const readPaths = [];
  const app = {
    vault: {
      getAbstractFileByPath: (path) => noteFiles.get(path) ?? null,
      cachedRead: async (file) => { readPaths.push(file.path); return noteTexts.get(file.path); },
      read: async (file) => { readPaths.push(file.path); return noteTexts.get(file.path); },
      adapter: {
        stat: async () => null,
        readBinary: async () => bytes.slice().buffer,
      },
    },
  };
  const plugin = {
    settings: { databasePath: 'EH.db', valuationReferenceUnit: 'USD' },
    database: new ExaminedHumanDatabase(app),
    knownForms: () => [
      { kind: 'daily', date: '2026-11-20', filePath: 'Journal/2026-11-20.md', fileName: '2026-11-20.md' },
      { kind: 'daily', date: '2026-11-24', filePath: 'Journal/2026-11-24.md', fileName: '2026-11-24.md' },
      { kind: 'daily', date: '2026-11-25', filePath: 'Journal/2026-11-25.md', fileName: '2026-11-25.md' },
      { kind: 'daily', date: '2026-11-26', filePath: 'Journal/2026-11-26-a.md', fileName: '2026-11-26-a.md' },
      { kind: 'daily', date: '2026-11-26', filePath: 'Journal/2026-11-26-b.md', fileName: '2026-11-26-b.md' },
      { kind: 'daily', date: '2026-11-29', filePath: 'Journal/2026-11-29.md', fileName: '2026-11-29.md' },
    ],
  };

  // Historical closed-only day: zero journal reads.
  const closed = await loadCommitmentPortfolio(app, plugin, '2026-11-20', '2026-11-20', '2026-11-29');
  assert.equal(readPaths.length, 0, 'closed historical range must skip all pending note reads');
  assert.equal(closed[0].outcomes[0].state, 'passed');

  // Open weekly period queried for today: reads only unimported unique drafts inside 2026-11-23..2026-11-29.
  const open = await loadCommitmentPortfolio(app, plugin, '2026-11-29', '2026-11-29', '2026-11-29');
  assert.deepEqual(readPaths.sort(), ['Journal/2026-11-25.md', 'Journal/2026-11-29.md']);
  assert.equal(open[0].outcomes[0].state, 'open');
  assert.equal(open[0].outcomes[0].progress?.evidence[0].value, 75, 'includes valid draft from earlier in the week and ignores duplicates');
  assert.equal(open[0].outcomes[0].progress?.passed, true);
});


test('the last overlapping report releases its read snapshot', async () => {
  const db = createSchemaV1Database();
  const bytes = db.export();
  db.close();
  let reads = 0;
  let finishSecond;
  const secondHeld = new Promise(resolve => { finishSecond = resolve; });
  const reader = new ExaminedHumanDatabase({ vault: { adapter: {
    stat: async () => null,
    readBinary: async () => { reads++; return bytes.slice().buffer; },
  } } });
  let second;
  await reader.withReadSnapshot('EH.db', async () => {
    await reader.dailyNoteIndex('EH.db');
    second = reader.withReadSnapshot('EH.db', async () => {
      await secondHeld;
      await reader.dailyNoteIndex('EH.db');
    });
  });
  finishSecond();
  await second;
  assert.equal(reads, 1);
  await reader.dailyNoteIndex('EH.db');
  assert.equal(reads, 2, 'independent reads must see a fresh database after all snapshot owners exit');
});
