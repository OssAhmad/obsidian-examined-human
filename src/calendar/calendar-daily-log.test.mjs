import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { TFile, moment, Modal, Platform } from '../../test-support/obsidian-stub.mjs';
const { DailyAssessmentView, DAILY_LOG_VIEW_TYPE } = await import('../daily/DailyAssessmentView.ts');
const { TimelineView } = await import('./TimelineView.ts');
const { bindRefreshButton } = await import('../refresh/refresh-button.ts');
const { DailyLogModal } = await import('../daily/DailyLogModal.ts');
const { projectCommitments } = await import('../commitments/projection.ts');
const { parseCondition } = await import('../commitments/conditions.ts');
const { addIsoDays } = await import('../domain/date.ts');
const { applyDailyRowEdit, minimalDailyForm } = await import('../logger/daily-row-edit.ts');
const { Notice } = await import('../../test-support/obsidian-stub.mjs');
const { default: ExaminedHumanPlugin } = await import('../main.ts');

globalThis.window = { requestAnimationFrame: callback => callback() };
globalThis.createEl = (tag, options) => new TestElement(tag, options);
globalThis.createSpan = options => new TestElement('span', options);

function fixture(pending = false, blocked = false, readOnly = true) {
  const requested = [];
  const listeners = new Set();
  const file = new TFile('Journal/2001-10-24.md');
  const health = { medicationState: 'none', symptomsState: 'recorded', intakes: [],
    occurrences: [{ time: '10:30', name: 'Headache', notes: 'Daily symptom', symptomId: 1 }] };
  const inspection = { date: '2001-10-24', imported: false, ready: !blocked,
    errors: blocked ? ['Unknown symptom: Example', 'Invalid session time on line 42'] : [], warnings: [],
    preview: { daily_metrics: { notes: 'Pending daily note' }, sessions: [], meals: [], transactions: [], exercises: [], health } };
  const services = {
    settings: { databasePath: 'EH.db', sessionColors: {}, dayColumnWidth: 180, initialScrollHour: 7, valuationUnitLabel: 'USD' },
    knownForms: () => pending ? [{ kind: 'daily', date: '2001-10-24', filePath: file.path, fileName: '2001-10-24.md' }] : [],
    watchSourceUpdates: listener => { listeners.add(listener); return () => listeners.delete(listener); }, async refreshViews() {},
    database: {
      async reviewDaily() { return inspection; },
      async dailyNoteIndex() { return { importedNotes: [], noteSources: [] }; },
      async dailyAssessment(_path, date) {
        requested.push(date);
        return { imported: !pending, sessionResult: { events: [], issues: [] }, metrics: { notes: 'Canonical daily note' },
          meals: [], transactions: [], health, mealImport: null };
      },
    },
    logger: new Proxy({}, { get(_object, name) {
      if (name === 'inspectDaily') return async () => inspection;
      if (!readOnly && name === 'readDailySidebarDates') return async () => ({validated:[],futureDrafts:[]});
      throw new Error(`Read-only log accessed mutation service: ${String(name)}`);
    } }),
  };
  const app = { vault: { getAbstractFileByPath: path => pending && path === file.path ? file : null, async read() { return 'source'; } } };
  const view = new DailyAssessmentView({ app }, services, readOnly);
  return { view, requested, services, app, listeners, inspection };
}

test('Daily Assessment uses one full inspection and exposes no separate Meals import', async () => {
  const { view } = fixture(true, false, false);
  // Only inspection and the date index are allowed. A separate component
  // read/write must never be invoked during the full assessment.
  await view.setState({ date: '2001-10-24' });
  assert.match(view.contentEl.text(), /Import readiness/);
  assert.match(view.contentEl.text(), /Pending daily note/);
  assert.doesNotMatch(view.contentEl.text(), /Native Meals|Import Meals|Replace Meals/);
});

test('calendar Daily Log keeps the requested old date and shared report, including health, without mutation controls', async () => {
  for (const pending of [false, true]) {
    const { view, requested } = fixture(pending);
    await view.setState({ date: '2001-10-24' });
    assert.deepEqual(requested, ['2001-10-24']);
    assert.equal(view.getViewType(), DAILY_LOG_VIEW_TYPE);
    assert.deepEqual(view.getState(), { date: '2001-10-24' });
    assert.match(view.contentEl.text(), /Medication: none; Symptoms: recorded/);
    assert.match(view.contentEl.text(), /Headache.*Daily symptom/);
    assert.match(view.contentEl.text(), pending ? /Pending daily note/ : /Canonical daily note/);
    assert.match(view.contentEl.text(), /Import Daily Form from Current Note/);
    assert.doesNotMatch(view.contentEl.text(), /Import readiness|Native Meals|complete replacement/);
    const buttons = view.contentEl.all().filter(el => el.tag === 'button').map(el => el.textContent);
    assert.ok(!buttons.some(label => /import|replace|resolve|discover/i.test(label)));
    const original = view.contentEl.children[0];
    view.markDataUpdated(); assert.equal(view.contentEl.children[0], original);
    await view.onClose();
  }
});

test('blocked pending calendar logs show a partial review and every strict row error', async () => {
  const { view } = fixture(true, true);
  await view.setState({ date: '2001-10-24' });
  assert.match(view.contentEl.text(), /Partial review.*unimported Daily Form/);
  assert.match(view.contentEl.text(), /Pending daily note/);
  assert.match(view.contentEl.text(), /Unknown symptom: Example/);
  assert.match(view.contentEl.text(), /Invalid session time on line 42/);
  assert.equal(view.contentEl.all().filter(el => el.tag === 'ol' && el.className.includes('eh-daily-error-list')).length, 1);
  assert.match(view.contentEl.text(), /Import Daily Form from Current Note/);
  assert.ok(!view.contentEl.all().some(el => el.tag === 'button' && /import|resolve/i.test(el.textContent)));
});

test('calendar date headings are accessible buttons that open the exact date', async () => {
  const opened = [];
  const view = new TimelineView({ app: {} }, { settings: { dayColumnWidth: 180 }, async openDailyLog(date) { opened.push(date); } });
  view.rangeStart = moment('2001-10-24'); view.rangeEnd = moment('2001-10-24');
  view.renderGrid(new Map(), {});
  const header = view.contentEl.all().find(el => el.className.includes('examined-human-day-header'));
  assert.equal(header.tag, 'button');
  assert.equal(header.attributes['aria-label'], 'Open daily log for 2001-10-24');
  header.trigger('click');
  assert.deepEqual(opened, ['2001-10-24']);
});

test('calendar Daily Log opens a pop-up without accessing workspace tabs', async () => {
  const { app, services, requested } = fixture();
  app.workspace = new Proxy({}, { get() { throw new Error('Opening a Daily Log must not access tabs'); } });
  const plugin = new ExaminedHumanPlugin(app);
  Object.assign(plugin, services);
  await plugin.openDailyLog('2001-10-24');
  const first = Modal.opened;
  assert.ok(first instanceof DailyLogModal);
  assert.match(first.contentEl.text(), /Daily Log.*2001-10-24/);
  assert.match(first.contentEl.text(), /Headache/);
  await plugin.openDailyLog('2001-10-25');
  assert.notEqual(Modal.opened, first);
  assert.equal(first.contentEl.children.length, 0);
  assert.deepEqual(requested, ['2001-10-24', '2001-10-25']);
  plugin.onunload();
  assert.equal(Modal.opened.contentEl.children.length, 0);
});

test('Daily Log pop-ups use pending previews and guidance without import or correction controls', async () => {
  for (const blocked of [false, true]) {
    const { app, services, listeners } = fixture(true, blocked);
    const modal = new DailyLogModal(app, services, '2001-10-24');
    modal.open(); await modal.refresh();
    assert.match(modal.contentEl.text(), /Pending daily note/);
    if (blocked) assert.match(modal.contentEl.text(), /Partial review.*unimported Daily Form/);
    if (blocked) {
      assert.match(modal.contentEl.text(), /Unknown symptom: Example/);
      assert.match(modal.contentEl.text(), /Invalid session time on line 42/);
    } else assert.match(modal.contentEl.text(), /No validation errors/);
    assert.match(modal.contentEl.text(), /Import Daily Form from Current Note/);
    assert.ok(!modal.contentEl.all().some(el => el.tag === 'button' && /import|replace|resolve|discover/i.test(el.textContent)));
    assert.equal(listeners.size, 1);
    modal.close(); assert.equal(listeners.size, 0);
  }
});

test('pop-up updates do not redraw the report; explicit refresh preserves nested and outer scroll', async () => {
  const { app, services, listeners, requested } = fixture();
  const modal = new DailyLogModal(app, services, '2001-10-24');
  services.refreshViews = async () => modal.refresh();
  modal.open(); await modal.refresh();
  const report = modal.contentEl.all().find(el => el.className === 'examined-human-daily-report-layout');
  const foods = modal.contentEl.all().find(el => el.className === 'examined-human-daily-report-full-width');
  modal.contentEl.scrollTop = 600; foods.scrollLeft = 50;
  for (const listener of listeners) listener('Updated data available');
  assert.ok(modal.contentEl.all().includes(report));
  assert.match(modal.contentEl.text(), /Updated data available/);
  modal.contentEl.all().find(el => el.tag === 'button' && el.textContent === 'Refresh').trigger('click');
  await modal.refresh();
  assert.equal(requested.length, 2);
  assert.equal(modal.contentEl.scrollTop, 600);
  assert.equal(modal.contentEl.all().find(el => el.className === 'examined-human-daily-report-full-width').scrollLeft, 50);
  assert.doesNotMatch(modal.contentEl.text(), /Updated data available/);
  modal.close();
});

test('closing a loading pop-up releases its watcher and prevents a late render', async () => {
  const { app, services, listeners } = fixture();
  const read = services.database.dailyAssessment;
  let release;
  services.database.dailyAssessment = async (...args) => {
    await new Promise(resolve => { release = resolve; });
    return read(...args);
  };
  const modal = new DailyLogModal(app, services, '2001-10-24');
  modal.open(); const pending = modal.refresh();
  modal.close(); release(); await pending;
  assert.equal(listeners.size, 0);
  assert.equal(modal.contentEl.children.length, 0);
});

test('staged rows revalidate just the mounted Daily report, retain navigation and preserve scroll', async () => {
  const { view, inspection, requested, app } = fixture(true, false, false);
  await view.setState({ date: '2001-10-24' });
  const header = view.contentEl.children[0];
  const layout = view.contentEl.children[1];
  const sidebar = layout.children[0];
  const main = layout.children[1];
  const oldReport = main.children[0];
  main.scrollTop = 320;
  sidebar.scrollTop = 45;
  app.vault.read = async () => 'newly staged source';
  inspection.preview.daily_metrics.notes = 'Fresh staged note';
  view.markDataUpdated('Source note updated');
  assert.equal(await view.refreshStagedReport({ date: '2001-10-24', sourcePath: 'Journal/2001-10-24.md', section: 'Transactions' }, []), true);
  assert.equal(view.contentEl.children[0], header);
  assert.equal(layout.children[0], sidebar);
  assert.equal(layout.children[1], main);
  assert.notEqual(main.children[0], oldReport);
  assert.equal(main.scrollTop, 320);
  assert.equal(sidebar.scrollTop, 45);
  assert.match(main.text(), /Fresh staged note/);
  assert.deepEqual(requested, ['2001-10-24'], 'no global/index reload or canonical assessment query');
  view.markDataUpdated('Updated data available');
  view.markDataUpdated('Source note updated');
  assert.equal(await view.refreshStagedReport({ date: '2001-10-24', sourcePath: 'Journal/2001-10-24.md', section: 'Sessions' }, []), true);
  assert.match(view.containerEl.text(), /Updated data available/, 'a draft refresh must not acknowledge a pending database update');
  assert.equal(await view.refreshStagedReport({ date: '2001-10-23', sourcePath: 'different.md', section: 'Sessions' }, []), false);
  assert.equal(view.contentEl.children[0], header);
});

test('EH-0182 & EH-0175: Calendar hides inline errors, exposes bottom-right Errors button only when present, and opens expandable summary', async () => {
  const view = new TimelineView({ app: {} }, {
    settings: { dayColumnWidth: 180, dismissedWarningKeys: [], databasePath: 'EH.db' },
    async openDailyLog() {},
  });
  view.renderErrorsButton({ issues: [], overflowMinutes: 0, warningGroups: [], warnings: [] });
  assert.equal(view.contentEl.all().some(el => el.className.includes('eh-calendar-errors-button')), false);

  view.renderErrorsButton({
    issues: ['Session 1 uses unknown type "chor".'],
    overflowMinutes: 90,
    warningGroups: [{
      commitmentId: 1,
      commitmentName: 'Wake up before 6 a.m.',
      reason: 'Schedule window 05:00–07:00 does not overlap projection hours 07:00–22:00.',
      dates: ['2026-12-01', '2026-12-02'],
      count: 2,
    }],
    warnings: ['Wake up before 6 a.m. (2 dates, 2026-12-01–2026-12-02): Schedule window 05:00–07:00 does not overlap projection hours 07:00–22:00.'],
  });
  const btn = view.contentEl.all().find(el => el.className.includes('eh-calendar-errors-button'));
  assert.ok(btn);
  assert.equal(btn.textContent, 'Errors');
  assert.equal(btn.dataset.errorCount, '2');
  assert.ok(!view.contentEl.text().includes('Schedule window'), 'no inline projection error text in Calendar view');

  btn.trigger('click');
  const modal = Modal.opened;
  assert.ok(modal);
  assert.match(modal.contentEl.text(), /Calendar errors and warnings/);
  assert.match(modal.contentEl.text(), /01:30 overlapping projected workload/);
  assert.match(modal.contentEl.text(), /Wake up before 6 a.m\..*2 dates/);
  assert.match(modal.contentEl.text(), /05:00–07:00.*07:00–22:00/);
  assert.match(modal.contentEl.text(), /unknown type "chor"/);
});

test('EH-0185: bindRefreshButton responds to touch taps cleanly, prevents double trigger, and restores Refresh label', async () => {
  const button = new TestElement('button', { text: 'Refresh' });
  let calls = 0;
  let finishRefresh;
  bindRefreshButton(button, () => new Promise(resolve => { calls++; finishRefresh = resolve; }));
  button.trigger('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 10, clientY: 10 });
  button.trigger('pointerup', { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 18, clientY: 14 });
  button.trigger('click');
  assert.equal(calls, 1);
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, 'Refreshing…');
  finishRefresh();
  await new Promise(setImmediate);
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'Refresh');
});

test('EH-0185: bindRefreshButton recovers from synchronous throws and supports iconOnly sidebar buttons', async () => {
  const button = new TestElement('button', { text: 'Refresh' });
  const errors = [];
  bindRefreshButton(button, () => { throw new Error('sync boom'); }, { onError: (error) => errors.push(error.message) });
  button.trigger('click');
  assert.equal(button.disabled, true);
  await new Promise(setImmediate);
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'Refresh');
  assert.deepEqual(errors, ['sync boom']);

  const iconBtn = new TestElement('button', { cls: 'clickable-icon eh-navigation-refresh' });
  let release;
  bindRefreshButton(iconBtn, () => new Promise(resolve => { release = resolve; }), { iconOnly: true });
  iconBtn.trigger('click');
  assert.equal(iconBtn.disabled, true);
  assert.equal(iconBtn.textContent, '');
  assert.ok(iconBtn.className.includes('is-refreshing'));
  release();
  await new Promise(setImmediate);
  assert.equal(iconBtn.disabled, false);
  assert.equal(iconBtn.textContent, '');
  assert.ok(!iconBtn.className.includes('is-refreshing'));
});

test('EH-0158: DailyLogModal renders stable header and Close button immediately and discards stale rapid date loads', async () => {
  const { app, services } = fixture();
  const pendingResolvers = new Map();
  const baseAssessment = services.database.dailyAssessment;
  services.database.dailyAssessment = async (path, date) => {
    await new Promise(resolve => { pendingResolvers.set(date, resolve); });
    const result = await baseAssessment(path, date);
    return { ...result, metrics: { notes: `Notes for ${date}` } };
  };
  const modal = new DailyLogModal(app, services, '2001-10-24');
  modal.open();
  assert.match(modal.contentEl.text(), /Daily Log — 2001-10-24/);
  assert.match(modal.contentEl.text(), /Loading Daily Log…/);
  assert.ok(modal.contentEl.all().some(el => el.tag === 'button' && el.textContent === 'Close'));
  assert.ok(modal.contentEl.all().some(el => el.tag === 'button' && el.textContent === 'Refresh'));

  while (!pendingResolvers.has('2001-10-24')) await new Promise(setImmediate);
  const secondLoad = modal.setDate('2001-10-25');
  assert.match(modal.contentEl.text(), /Daily Log — 2001-10-25/);
  pendingResolvers.get('2001-10-24')();
  while (!pendingResolvers.has('2001-10-25')) await new Promise(setImmediate);
  pendingResolvers.get('2001-10-25')();
  await secondLoad;
  assert.match(modal.contentEl.text(), /Notes for 2001-10-25/);
  assert.doesNotMatch(modal.contentEl.text(), /Notes for 2001-10-24/);
  modal.close();
});

test('EH-0035, EH-0182 & EH-0175: Calendar keeps Today/Refresh reachable across zooms, clears mobile controls, restores focus, and groups 91-day warnings', async () => {
  const { app, services } = fixture();
  const today = moment().format('YYYY-MM-DD');
  const through = addIsoDays(today, 90);
  const outcomes = Array.from({ length: 91 }, (_, offset) => {
    const date = addIsoDays(today, offset);
    return { start: date, end: date, state: 'open' };
  });
  const wakeCondition = parseCondition('sessions.duration >= 15m @ 05:00-06:00');
  const projection = projectCommitments(
    [{
      id: 9,
      name: 'Wake up before 6 a.m.',
      engagementId: 1,
      recursive: false,
      schedule: { kind: 'daily' },
      start: today,
      end: through,
      condition: wakeCondition,
      conditionText: 'sessions.duration >= 15m @ 05:00-06:00',
      scopeIds: [1],
      outcomes,
    }],
    [{ id: 1, name: 'Morning', type: 'chore', color: '#4c8bf5' }],
    [],
    { from: today, through, today, now: 7 * 60, earliest: 7 * 60, latest: 22 * 60 },
  );
  assert.equal(projection.warningGroups.length, 1);
  assert.equal(projection.warningGroups[0].count, 91);

  services.syncTodayPlanningFromDailyForm = async () => {};
  services.database.sessionsBetween = async () => ({
    events: [{
      id: '1',
      date: today,
      startMinutes: 9 * 60,
      endMinutes: 10 * 60,
      engagementId: 1,
      engagementName: 'Focus',
      engagementType: 'work',
      sessionType: null,
      notes: null,
      sourceKind: 'canonical',
      colorHex: '#4c8bf5',
    }],
    issues: [],
    dayStates: {},
    projection,
  });

  services.settings = { ...services.settings, mobileDayColumnWidth: 140 };
  const prevMobile = Platform.isMobile;
  Platform.isMobile = true;
  try {
    const view = new TimelineView({ app, containerEl: new TestElement() }, services);
    view.app = app;
    view.contentEl = new TestElement();
    view.containerEl = new TestElement();
    view.registerDomEvent = () => {};
    await view.onOpen();

    const scroll = view.contentEl.all().find(el => el.className.includes('examined-human-timeline-scroll'));
    assert.ok(scroll);
    const toolbar = scroll.all().find(el => el.className === 'examined-human-toolbar');
    assert.ok(toolbar, 'the toolbar belongs to the scrolling Calendar');
    assert.ok(view.contentEl.all().some(el => el.className.includes('examined-human-day-header')));
    assert.ok(view.contentEl.all().some(el => el.className.includes('examined-human-grid')));
    assert.ok(!view.contentEl.text().includes('Wake up before 6 a.m.'), 'timeline must not render inline 91-day warning banners');

    const findToolbarButton = (label) => view.contentEl.all().find(el => el.tag === 'button' && (el.textContent === label || el.attributes['aria-label'] === label));
    for (const steps of [-1, -1, 1, 1, 1, 1, 1]) {
      const btn = findToolbarButton(steps < 0 ? 'Zoom out' : 'Zoom in');
      assert.ok(btn, 'zoom button stays mounted');
      btn.trigger('click');
      await new Promise(setImmediate);
      const todayBtn = findToolbarButton('Today');
      const refreshBtn = findToolbarButton('Refresh');
      assert.ok(todayBtn && !todayBtn.disabled, 'Today stays reachable at every zoom level');
      assert.ok(refreshBtn && !refreshBtn.disabled, 'Refresh stays reachable at every zoom level');
      assert.ok(toolbar.contains(todayBtn) && toolbar.contains(refreshBtn), 'zoom keeps the toolbar mounted');
    }

    const errorsBtn = view.contentEl.all().find(el => el.className.includes('eh-calendar-errors-button'));
    assert.ok(errorsBtn);
    assert.equal(errorsBtn.dataset.errorCount, '1');
    let focused = 0;
    errorsBtn.focus = () => { focused++; };
    errorsBtn.trigger('click');
    const errorsModal = Modal.opened;
    assert.ok(errorsModal);
    assert.match(errorsModal.contentEl.text(), /Wake up before 6 a\.m\..*91 dates/);
    errorsModal.close();
    assert.equal(focused, 1, 'closing CalendarErrorsModal returns focus to the Errors trigger');

    const css = readFileSync(new URL('../../styles.css', import.meta.url), 'utf8');
    assert.match(css, /\.is-mobile \.eh-calendar-errors-button\s*\{[^}]*bottom:\s*calc\(64px\s*\+\s*env\(safe-area-inset-bottom/s);
    assert.match(css, /@container eh-calendar \(max-width:\s*720px\)/);
  } finally {
    Platform.isMobile = prevMobile;
  }
});

test('Calendar adds and edits canonical sessions without a note, keeping projections read-only', async () => {
  const { app, services } = fixture();
  const today = moment().format('YYYY-MM-DD');
  const actualDate = addIsoDays(today, -1), projectionDate = addIsoDays(today, 1);
  let rows = [{ key: '17', text: '07:00-09:00 | Focus | Initial note' }];
  let refreshes = 0;
  app.vault.read = async () => assert.fail('Calendar edits must not read a source note');
  services.knownForms = () => [];
  services.syncTodayPlanningFromDailyForm = async () => {};
  services.refreshViews = async () => assert.fail('Calendar direct draft save must use refreshDraftViews instead of full refreshViews');
  services.logger = {
    async readDailyEditor(path, date) {
      assert.equal(path, services.settings.databasePath);
      assert.equal(date, actualDate);
      return { checksum: 'checked before edit', sessions: [], sections: { Sessions: rows } };
    },
    async saveDailyEntry(path, checksum, { date, section, key, line }) {
      assert.equal(path, services.settings.databasePath);
      assert.equal(checksum, 'checked before edit'); assert.equal(date, actualDate);
      assert.equal(section, 'Sessions');
      if (key) rows = rows.map(row => row.key === key ? { key, text: line } : row);
      else rows.push({ key: '18', text: line });
    },
  };
  services.database.commandCatalog = async () => ({
    engagements: [{ id: 1, name: 'Focus', aliases: [], type: 'work' }],
    sessionTypes: ['deep'], accounts: [], exercises: [], health: { entries: { medication: [], symptom: [] } },
  });
  const calendarEvent = (id, date, startMinutes, endMinutes, notes, sourceKind) => ({
    id, date, startMinutes, endMinutes, durationMinutes: endMinutes-startMinutes,
    engagementName: 'Focus', engagementType: 'work', title: 'Focus', sessionType: '',
    notes, sourceKind, kind: 'timed',
  });
  services.database.sessionsBetween = async () => ({
    events: rows.map((row, i) => calendarEvent(row.key, actualDate, i ? 540 : 420, i ? 600 : 540, row.text.split(' | ').at(-1), 'actual')),
    importedDates: [actualDate], issues: [], dayStates: {},
    projection: { events: [{...calendarEvent('commitment:1', projectionDate, 600, 660, 'A projected session', 'planned'),
      planningSource: 'commitment'}], reminders: {}, overflowMinutes: 0, warnings: [], warningGroups: [] },
  });
  const view = new TimelineView({ app, containerEl: new TestElement() }, services);
  view.app = app; view.contentEl = new TestElement(); view.containerEl = new TestElement(); view.registerDomEvent = () => {};
  services.refreshDraftViews = async (change) => {
    refreshes++;
    assert.equal(change.sourcePath, undefined);
    assert.equal(change.section, 'Sessions');
    await view.refreshStagedCalendar(change.date);
  };
  await view.onOpen();
  const card = notes => view.contentEl.all().find(el => el.className.includes('examined-human-event') && ((el.attributes['aria-label'] ?? '').includes(notes) || el.text().includes(notes)));
  const addButton = date => view.contentEl.all().find(el => el.tag === 'button' && el.attributes['aria-label'] === 'Add session for ' + date);
  const modalButton = text => Modal.opened?.contentEl.all().find(el => el.tag === 'button' && el.textContent === text);
  const field = label => Modal.opened?.contentEl.all().find(el => el.tag === 'input' && el.attributes['aria-label'] === label);
  const waitUntil = async ready => { for (let i = 0; i < 30 && !ready(); i++) await new Promise(setImmediate); };

  assert.ok(addButton(actualDate), 'saved dates remain editable');
  assert.equal(addButton(projectionDate), undefined, 'cannot turn a future projection into actual evidence');
  card('A projected session').trigger('click');
  assert.equal(modalButton('Edit session'), undefined);
  Modal.opened.close();

  card('Initial note').trigger('click');
  modalButton('Edit session').trigger('click');
  await waitUntil(() => Boolean(field('Notes')));
  assert.equal(field('Notes').value, 'Initial note');
  field('Notes').value = 'Edited note';
  modalButton('Save').trigger('click');
  await waitUntil(() => Boolean(card('Edited note')));
  assert.match(rows[0].text, /Edited note/);
  assert.ok(card('Edited note'));

  Modal.opened = null;
  addButton(actualDate).trigger('click');
  await waitUntil(() => Boolean(field('Start (HH:mm)')));
  assert.equal(field('Start (HH:mm)').value, '09:00');
  assert.ok(field('End (HH:mm)').value > '09:00');
  field('End (HH:mm)').value = '10:00';
  field('Engagement').value = 'Focus';
  field('Notes').value = 'Gap session';
  modalButton('Save').trigger('click');
  await waitUntil(() => Boolean(card('Gap session')));
  assert.match(rows[1].text, /^09:00-10:00/);
  assert.ok(card('Gap session'));
  assert.equal(refreshes, 2);
});

test('Calendar compact sticky date header shows only clicked date at half height when scrolled down, and CSS fills reminder row gap', async () => {
  const { app, services } = fixture();
  const opened = [];
  services.openDailyLog = async (date) => { opened.push(date); };
  services.syncTodayPlanningFromDailyForm = async () => {};
  services.database.sessionsBetween = async () => ({ events: [], issues: [], dayStates: {} });

  const view = new TimelineView({ app, containerEl: new TestElement() }, services);
  view.app = app;
  view.contentEl = new TestElement();
  view.containerEl = new TestElement();
  view.registerDomEvent = () => {};
  await view.onOpen();

  const strip = view.contentEl.all().find(el => el.className.includes('eh-calendar-compact-strip'));
  assert.ok(strip, 'TimelineView renders compact sticky date strip');
  const compactButtons = strip.all().filter(el => el.tag === 'button' && el.className.includes('eh-calendar-compact-day'));
  assert.ok(compactButtons.length > 0);
  assert.ok(!strip.text().includes('Unimported'), 'compact bar omits status/weekday/add badges');
  assert.ok(!strip.all().some(el => el.className.includes('eh-calendar-add-session')));

  const scroll = view.contentEl.all().find(el => el.className.includes('examined-human-timeline-scroll'));
  const gutter = view.contentEl.all().find(el => el.className.includes('examined-human-hour-gutter'));
  gutter.offsetTop = 116;

  // At top: normal date headers are visible, compact bar stays hidden.
  scroll.scrollTop = 20;
  scroll.trigger('scroll');
  assert.ok(!strip.className.includes('is-visible'));
  assert.equal(strip.attributes['aria-hidden'], 'true');

  // Scrolled far down: compact bar becomes visible and opens exact daily log on click.
  scroll.scrollTop = 420;
  scroll.trigger('scroll');
  assert.ok(strip.className.includes('is-visible'));
  assert.equal(strip.attributes['aria-hidden'], 'false');
  const targetBtn = compactButtons.find(el => el.attributes['aria-label'] === 'Open daily log for 2026-08-22');
  assert.ok(targetBtn);
  targetBtn.trigger('click');
  assert.deepEqual(opened, ['2026-08-22']);

  const css = readFileSync(new URL('../../styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.examined-human-grid-corner,\s*\.examined-human-day-header\s*\{[^}]*height:\s*100%/s);
  assert.match(css, /\.eh-calendar-compact-strip\s*\{[^}]*height:\s*calc\(var\(--examined-human-header-height,\s*58px\)\s*\/\s*2\)/s);
});
