import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
const { ReadingView } = await import('./reading-view.ts');
const { TimelineView } = await import('../calendar/TimelineView.ts');
const { DailyAssessmentView } = await import('../daily/DailyAssessmentView.ts');
const { CommitmentsView } = await import('../commitments/CommitmentsView.ts');
const { DashboardSidebarView } = await import('../sidebar/DashboardSidebarView.ts');
const { EngagementDashboardView } = await import('../engagements/EngagementDashboardView.ts');
const { FinancialDashboardView } = await import('../dashboards/FinancialDashboardView.ts');
const { NutritionDashboardView } = await import('../dashboards/NutritionDashboardView.ts');
const { ExerciseDashboardView } = await import('../dashboards/ExerciseDashboardView.ts');
const { MedicalDashboardView } = await import('../medical/MedicalDashboardView.ts');
const { CommandCenterView } = await import('../commands/CommandCenterView.ts');

let frames = [];
globalThis.window = { requestAnimationFrame: (callback) => { frames.push(callback); } };
function flushFrames() { const pending = frames; frames = []; pending.forEach((callback) => callback()); }

function fixture(Type = ReadingView) {
  const listeners = new Set();
  let refreshes = 0;
  let view;
  const services = {
    settings: { dayColumnWidth: 180, initialScrollHour: 7 }, knownForms: () => [],
    watchSourceUpdates(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async refreshViews() { refreshes++; await view.refresh(); },
  };
  view = new Type({ app: {} }, services);
  view.context = 'same-day';
  view.scrollContext = () => view.context;
  let renders = 0;
  view.refreshContent = async () => {
    renders++;
    view.contentEl.empty();
    view.sidebar = view.contentEl.createDiv({ cls: 'sidebar' });
    view.main = view.contentEl.createDiv({ cls: 'main' });
    view.timeline = view.main.createDiv({ cls: 'timeline' });
    for (const element of [view.sidebar, view.main, view.timeline]) {
      element.scrollHeight = 2000; element.clientHeight = 400;
    }
    window.requestAnimationFrame(() => { view.timeline.scrollTop = 420; });
  };
  return { view, listeners, services, renders: () => renders, refreshes: () => refreshes };
}

test('all EH views retain their rendered page on background updates and preserve nested scroll on refresh', async () => {
  for (const Type of [DailyAssessmentView, CommitmentsView, DashboardSidebarView, EngagementDashboardView, FinancialDashboardView,
    NutritionDashboardView, ExerciseDashboardView, CommandCenterView, TimelineView, MedicalDashboardView]) {
    const { view, listeners, renders, refreshes } = fixture(Type);
    view.startReadingUpdates();
    await view.refresh(); flushFrames();
    view.contentEl.scrollTop = 75; view.main.scrollTop = 930; view.sidebar.scrollTop = 180;
    view.timeline.scrollTop = 0; view.timeline.scrollLeft = 63;
    const oldMain = view.main;
    const before = renders();
    for (const listener of listeners) { listener('Updated data available'); listener('Updated data available'); }
    assert.equal(renders(), before, Type.name);
    assert.equal(view.main, oldMain);
    assert.equal(view.main.scrollTop, 930);
    assert.equal(view.containerEl.all().filter((element) => element.className === 'examined-human-update-notice').length, 1);
    const button = view.containerEl.all().find((element) => element.tag === 'button');
    button.trigger('click');
    await view.refresh(); flushFrames();
    assert.equal(refreshes(), 1);
    assert.equal(view.contentEl.scrollTop, 75);
    assert.equal(view.main.scrollTop, 930);
    assert.equal(view.sidebar.scrollTop, 180);
    assert.equal(view.timeline.scrollTop, 0, 'midnight must survive the timeline initialization frame');
    assert.equal(view.timeline.scrollLeft, 63);
    assert.equal(view.containerEl.all().some((element) => element.className === 'examined-human-update-notice'), false);
    view.stopReadingUpdates();
    assert.equal(listeners.size, 0);
  }
});

test('overlapping identical redraws coalesce; navigating during a pending redraw renders the latest context', async () => {
  const { view } = fixture();
  view.getViewType = () => 'test';
  let release;
  let loads = 0;
  view.refreshContent = async () => { loads++; if (loads === 1) await new Promise((resolve) => { release = resolve; }); };
  const first = view.refresh();
  assert.equal(view.refresh(), first);
  view.context = 'different-day';
  assert.equal(view.refresh(), first);
  release();
  await first;
  assert.equal(loads, 2);
  flushFrames();
});

test('updates arriving during a redraw stay visible and late frames cannot move a different day', async () => {
  const { view } = fixture();
  view.getViewType = () => 'test';
  await view.refresh(); flushFrames();
  view.main.scrollTop = 900;
  const render = view.refreshContent;
  view.refreshContent = async () => { await render(); view.markDataUpdated(); };
  await view.refresh();
  assert.ok(view.containerEl.all().some((element) => element.className === 'examined-human-update-notice'));
  view.context = 'new-day';
  view.main.scrollTop = 12;
  flushFrames();
  assert.equal(view.main.scrollTop, 12);
});

test('Calendar restores fractional horizontal offsets and ignores obsolete animation frames', async () => {
  const services = {
    settings: { dayColumnWidth: 180, initialScrollHour: 7 },
    syncTodayPlanningFromDailyForm: async () => {}, knownForms: () => [],
    database: { sessionsBetween: async () => ({ events: [], dayStates: {}, issues: [] }) },
  };
  const view = new TimelineView({ app: {} }, services);
  view.renderHeader = () => {};
  view.renderWarnings = () => {};
  view.renderGrid = () => {
    view.scrollEl = view.contentEl.createDiv({ cls: 'examined-human-scroll' });
    view.scrollEl.clientWidth = 800;
    view.timeGutter = { offsetTop: 106 };
  };
  await view.renderCalendar(); flushFrames();
  view.scrollEl.scrollLeft = 1234.5;
  view.scrollEl.scrollTop = 513.25;
  const viewport = view.captureViewport();
  await view.renderCalendar({ viewport }); flushFrames();
  assert.ok(Math.abs(view.scrollEl.scrollLeft - 1234.5) < 0.001);
  assert.ok(Math.abs(view.scrollEl.scrollTop - 513.25) < 0.001);
  await view.renderCalendar({ viewport });
  view.rangeStart.subtract(28, 'days'); view.rangeEnd.subtract(28, 'days');
  await view.renderCalendar({ viewport });
  const [obsolete, current] = frames; frames = [];
  obsolete();
  assert.equal(view.scrollEl.scrollLeft, 0, 'old frame must not touch a newer grid');
  current();
  assert.ok(Math.abs(view.scrollEl.scrollLeft - (1234.5 + 28 * 180)) < 0.001);
  const minute = (view.scrollEl.scrollTop - 106) / view.pxPerMinute;
  view.changeZoom(1);
  view.changeZoom(1);
  flushFrames();
  assert.ok(Math.abs(view.scrollEl.scrollLeft - (1234.5 + 28 * 180)) < 0.001);
  assert.ok(Math.abs((view.scrollEl.scrollTop - 106) / view.pxPerMinute - minute) < 0.001);
  view.scrollEl.scrollTop = 5.5;
  view.changeZoom(-1);
  flushFrames();
  assert.equal(view.scrollEl.scrollTop, 5.5, 'zooming from the toolbar keeps the toolbar in view');
});

test('Calendar keeps the grid scrollable while loading an adjacent range and restores the latest viewport', async () => {
  const empty = { events: [], dayStates: {}, issues: [] };
  let release;
  let reads = 0;
  const services = {
    settings: { dayColumnWidth: 180, initialScrollHour: 7 }, knownForms: () => [],
    database: { async sessionsBetween() {
      if (++reads === 1) return empty;
      return new Promise(resolve => { release = () => resolve(empty); });
    } },
  };
  const view = new TimelineView({ app: {} }, services);
  view.renderHeader = () => {};
  view.renderGrid = () => {
    view.scrollEl = view.contentEl.createDiv({ cls: 'examined-human-scroll' });
    view.scrollEl.clientWidth = 800;
    view.scrollEl.scrollWidth = 16448;
  };

  await view.renderCalendar();
  flushFrames();
  const original = view.scrollEl;
  const start = view.rangeStart.format('YYYY-MM-DD');
  original.scrollLeft = 205;
  const shift = view.shiftWindowAtEdge();
  assert.equal(view.scrollEl, original);
  assert.equal(view.rangeStart.format('YYYY-MM-DD'), start);
  original.scrollLeft = 305.5;
  original.scrollTop = 513.25;
  release();
  await shift;
  flushFrames();
  assert.notEqual(view.scrollEl, original);
  assert.ok(Math.abs(view.scrollEl.scrollLeft - (305.5 + 28 * 180)) < 0.001);
  assert.ok(Math.abs(view.scrollEl.scrollTop - 513.25) < 0.001);
});

test('EH-0185: rapid second refresh after mid-refresh source update reruns and clears notice; failed render keeps notice', async () => {
  const { view } = fixture();
  view.getViewType = () => 'test';
  let release;
  let loads = 0;
  view.refreshContent = async () => {
    loads++;
    if (loads === 1) {
      await new Promise(resolve => { release = resolve; });
    }
  };
  const first = view.refresh();
  view.markDataUpdated('Updated data available');
  const second = view.refresh();
  assert.equal(second, first);
  release();
  await first;
  assert.equal(loads, 2);
  assert.equal(view.containerEl.all().some((el) => el.className === 'examined-human-update-notice'), false);

  view.markDataUpdated('Updated data available');
  view.refreshContent = async () => { throw new Error('boom'); };
  await assert.rejects(view.refresh(), /boom/);
  assert.equal(view.containerEl.all().some((el) => el.className === 'examined-human-update-notice'), true);
  flushFrames();
});
