import '../../test-support/plugin-module-hooks.mjs';
import { SQL } from '../../test-support/database.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { queryEngagementDashboard } from './engagement.ts';
const { renderSessions, renderTransactions } = await import('../engagements/engagement-panels.ts');
const { EngagementDashboardView } = await import('../engagements/EngagementDashboardView.ts');


function fixture() {
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE engagement_types (id INTEGER PRIMARY KEY, code TEXT NOT NULL);
    CREATE TABLE engagement_statuses (id INTEGER PRIMARY KEY, code TEXT NOT NULL);
    CREATE TABLE session_types (id INTEGER PRIMARY KEY, code TEXT NOT NULL);
    CREATE TABLE engagements (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      type_id INTEGER NOT NULL,
      status_id INTEGER,
      start_date TEXT,
      target_date TEXT,
      completion_date TEXT,
      notes TEXT
    );
    CREATE TABLE engagement_aliases (
      id INTEGER PRIMARY KEY,
      engagement_id INTEGER NOT NULL,
      alias TEXT NOT NULL
    );
    CREATE TABLE sessions (
      id INTEGER PRIMARY KEY,
      engagement_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      start_time TEXT,
      end_time TEXT,
      duration_minutes INTEGER,
      session_type_id INTEGER NOT NULL,
      notes TEXT
    );
    CREATE TABLE engagement_milestones (
      id INTEGER PRIMARY KEY,
      engagement_id INTEGER NOT NULL,
      session_id INTEGER,
      name TEXT NOT NULL,
      date TEXT,
      notes TEXT
    );
    CREATE TABLE engagement_measurements (
      id INTEGER PRIMARY KEY,
      milestone_id INTEGER NOT NULL,
      metric_name TEXT NOT NULL,
      metric_value TEXT NOT NULL,
      measurement_date TEXT,
      notes TEXT
    );
    CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL, currency TEXT);
    CREATE TABLE transactions (
      id INTEGER PRIMARY KEY,
      account_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      amount REAL NOT NULL,
      category TEXT,
      description TEXT
    );

    INSERT INTO engagement_types VALUES (1, 'course'), (2, 'fitness');
    INSERT INTO engagement_statuses VALUES (1, 'active'), (2, 'completed');
    INSERT INTO session_types VALUES (1, 'study'), (2, 'exercise');
    INSERT INTO engagements VALUES
      (1, 'Course Alpha', 1, 1, '2026-06-01', '2026-09-01', NULL, 'Primary notes'),
      (2, 'Fitness Beta', 2, 2, '2026-06-01', NULL, '2026-07-10', NULL);
    INSERT INTO engagement_aliases VALUES
      (1, 1, 'Alpha Course'),
      (2, 1, 'Study Alpha'),
      (3, 2, 'Gym');
    INSERT INTO sessions VALUES
      (1, 1, '2026-06-15', '09:00', '10:00', 60, 1, 'Outside range'),
      (2, 1, '2026-07-01', '09:00', '10:30', 90, 1, 'Lesson'),
      (3, 1, '2026-07-02', '07:00', '07:30', 30, 2, NULL),
      (4, 2, '2026-07-02', '08:00', '08:45', 45, 2, NULL);
    INSERT INTO engagement_milestones VALUES
      (1, 1, 2, 'First module', '2026-07-01', 'Finished'),
      (2, 1, NULL, 'Legacy milestone', '2026-06-20', NULL);
    INSERT INTO engagement_measurements VALUES
      (1, 1, 'score', '95', '2026-07-01', NULL);
    INSERT INTO accounts VALUES (1, 'Card', 'USD'), (2, 'Cash', 'EUR');
    INSERT INTO transactions VALUES
      (1, 1, '2026-07-03', -20, '1', 'Book'),
      (2, 1, '2026-07-04', 100, '1', 'Refund'),
      (3, 2, '2026-07-04', -10, '1', NULL),
      (4, 1, '2026-07-04', -5, 'legacy category', 'Legacy'),
      (5, 1, '2026-06-15', -50, '1', 'Old purchase');
  `);
  return db;
}

test('engagement dashboard keeps period metrics and lifetime milestones distinct', () => {
  const db = fixture();
  try {
    const result = queryEngagementDashboard(db, 1, '2026-07-01', '2026-07-31');
    assert.equal(result.selectedEngagement?.name, 'Course Alpha');
    assert.deepEqual(result.selectedEngagement?.aliases, ['Alpha Course', 'Study Alpha']);
    assert.deepEqual(
      result.engagements.map((engagement) => [engagement.id, engagement.sessionCount, engagement.totalMinutes]),
      [[1, 2, 120], [2, 1, 45]],
    );
    assert.equal(result.selectedEngagement?.milestoneCount, 2);
    assert.deepEqual(result.dailyActivity, [
      { date: '2026-07-01', sessionCount: 1, totalMinutes: 90 },
      { date: '2026-07-02', sessionCount: 1, totalMinutes: 30 },
    ]);
    assert.deepEqual(result.sessionTypes, [
      { sessionType: 'study', sessionCount: 1, totalMinutes: 90 },
      { sessionType: 'exercise', sessionCount: 1, totalMinutes: 30 },
    ]);
    assert.equal(result.milestones.length, 2);
    assert.equal(result.milestones[0].ownerSessionId, 2);
    assert.deepEqual(result.milestones[0].measurements, [{
      id: 1,
      metricName: 'score',
      metricValue: '95',
      measurementDate: '2026-07-01',
      notes: null,
    }]);
    assert.equal(result.milestones[1].ownerSessionId, null);
    assert.deepEqual(result.transactionTotals, [
      { currency: 'EUR', transactionCount: 1, inflow: 0, outflow: 10, net: -10 },
      { currency: 'USD', transactionCount: 2, inflow: 100, outflow: 20, net: 80 },
    ]);
    assert.deepEqual(result.transactions, [
      { id: 3, date: '2026-07-04', amount: -10, currency: 'EUR', accountName: 'Cash', description: null },
      { id: 2, date: '2026-07-04', amount: 100, currency: 'USD', accountName: 'Card', description: 'Refund' },
      { id: 1, date: '2026-07-03', amount: -20, currency: 'USD', accountName: 'Card', description: 'Book' },
    ]);
    assert.equal(result.unassignedTransactionCount, 1);
    assert.deepEqual(result.sessions.map((session) => session.id), [2, 3]);
    assert.deepEqual(result.sessions.map((session) => session.id), [2, 3]);
    assert.deepEqual(result.netFlow, { value: 80, unit: 'USD', missingCount: 1 });
  } finally {
    db.close();
  }
});

test('net flow converts at the most recent rate on or before each transaction', () => {
  const db = fixture();
  try {
    db.run(`
      CREATE TABLE valuation_rate_sets (id INTEGER PRIMARY KEY, rate_date TEXT);
      CREATE TABLE valuation_rates (id INTEGER PRIMARY KEY, rate_set_id INTEGER, unit_key TEXT, value REAL);
      INSERT INTO valuation_rate_sets VALUES (1, '2026-07-01'), (2, '2026-07-05');
      INSERT INTO valuation_rates VALUES (1, 1, 'EUR', 1.2), (2, 2, 'EUR', 1.6);
    `);
    const result = queryEngagementDashboard(db, 1, '2026-07-01', '2026-07-31');
    assert.deepEqual(result.netFlow, { value: 68, unit: 'USD', missingCount: 0 });
    assert.deepEqual(result.transactionTotals.map(record => record.net), [-10, 80]);
  } finally { db.close(); }
});

test('engagement dashboard falls back to the highest-priority engagement', () => {
  const db = fixture();
  try {
    const result = queryEngagementDashboard(db, 999, null, '2026-07-31');
    assert.equal(result.selectedEngagement?.id, 1);
    assert.equal(result.selectedEngagement?.totalMinutes, 180);
  } finally {
    db.close();
  }
});

test('Engagement Dashboard paginates large life-wide session and transaction tables and shares one read snapshot', async () => {
  const host = new TestElement();
  const manySessions = Array.from({ length: 240 }, (_, i) => ({
    id: i + 1,
    engagementName: 'My life as a whole',
    date: '2026-07-01',
    startTime: '09:00',
    endTime: '10:00',
    durationMinutes: i + 1,
    sessionType: 'study',
    notes: null,
  }));
  renderSessions(host, manySessions);
  assert.equal(host.all().filter(el => el.tag === 'tr' && el.children.some(td => td.tag === 'td')).length, 100);
  assert.match(host.text(), /Showing 100 of 240 sessions/);
  assert.ok(host.all().some(el => el.tag === 'button' && el.textContent === 'Show all (240)'));
  host.all().find(el => el.tag === 'button' && el.textContent === 'Show 100 more').trigger('click');
  assert.equal(host.all().filter(el => el.tag === 'tr' && el.children.some(td => td.tag === 'td')).length, 200);
  host.all().find(el => el.tag === 'button' && el.textContent === 'Show 40 more').trigger('click');
  assert.equal(host.all().filter(el => el.tag === 'tr' && el.children.some(td => td.tag === 'td')).length, 240);

  const txHost = new TestElement();
  const manyTx = Array.from({ length: 130 }, (_, i) => ({
    id: i + 1,
    date: '2026-07-01',
    amount: -10,
    currency: 'USD',
    accountName: 'Cash',
    description: `Item ${i + 1}`,
  }));
  renderTransactions(txHost, {
    startDate: null,
    endDate: '2026-07-31',
    engagements: [],
    selectedEngagement: null,
    dailyActivity: [],
    sessionTypes: [],
    milestones: [],
    transactionTotals: [{ currency: 'USD', transactionCount: 130, inflow: 0, outflow: 1300, net: -1300 }],
    transactions: manyTx,
    sessions: [],
    netFlow: { value: -1300, unit: 'USD', missingCount: 0 },
    unassignedTransactionCount: 0,
  });
  assert.equal(txHost.all().filter(el => el.tag === 'tr' && el.children.some(td => td.tag === 'td')).length, 100);
  assert.match(txHost.text(), /Showing 100 of 130 transactions/);

  // Verify EngagementDashboardView wraps dashboard, heatmap, and commitments in one snapshot without 10-year commitment lookback.
  const prevCreateEl = globalThis.createEl;
  const prevCreateSpan = globalThis.createSpan;
  const prevWindow = globalThis.window;
  globalThis.createEl = (tag, options) => new TestElement(tag, options);
  globalThis.createSpan = (options) => new TestElement('span', options);
  globalThis.window = { requestAnimationFrame: () => 0 };
  try {
    let snapshotOpens = 0;
    let inSnapshot = false;
    let portfolioFrom = '';
    const app = { loadLocalStorage: () => 'all-time', saveLocalStorage() {} };
    const plugin = {
      app,
      settings: {
        databasePath: 'EH.db',
        firstDayOfWeek: 6,
        defaultDashboardDays: 30,
        valuationReferenceUnit: 'USD',
        sessionColors: {},
        milestoneLineColor: '',
        dismissedWarningKeys: [],
      },
      knownForms: () => [],
      watchSourceUpdates: () => () => {},
      async refreshViews() {},
      database: {
        async withReadSnapshot(_path, work) {
          snapshotOpens++;
          inSnapshot = true;
          try { return await work(); } finally { inSnapshot = false; }
        },
        async engagementDashboard() {
          assert.equal(inSnapshot, true);
          return {
            startDate: null,
            endDate: '2026-08-22',
            engagements: [{
              id: 1, name: 'My life as a whole', aliases: [], type: 'life', status: 'active',
              startDate: null, targetDate: null, completionDate: null, notes: null,
              sessionCount: 0, totalMinutes: 0, firstSessionDate: null, lastSessionDate: null, milestoneCount: 0,
            }],
            selectedEngagement: {
              id: 1, name: 'My life as a whole', aliases: [], type: 'life', status: 'active',
              startDate: null, targetDate: null, completionDate: null, notes: null,
              sessionCount: 0, totalMinutes: 0, firstSessionDate: null, lastSessionDate: null, milestoneCount: 0,
            },
            dailyActivity: [],
            sessionTypes: [],
            milestones: [],
            transactionTotals: [],
            transactions: [],
            sessions: [],
            netFlow: { value: 0, unit: 'USD', missingCount: 0 },
            unassignedTransactionCount: 0,
          };
        },
        async engagementHeatmap() {
          assert.equal(inSnapshot, true);
          return { years: [2026], values: [] };
        },
        async commitmentPortfolio(_path, from) {
          assert.equal(inSnapshot, true);
          portfolioFrom = from;
          return [];
        },
      },
    };
    const view = new EngagementDashboardView({ app, containerEl: new TestElement() }, plugin);
    view.app = app;
    view.contentEl = new TestElement();
    await view.onOpen();
    assert.equal(snapshotOpens, 1);
    assert.equal(portfolioFrom, '2025-08-03', 'all-time bounds initial commitment lookback to 384 days');
  } finally {
    globalThis.createEl = prevCreateEl;
    globalThis.createSpan = prevCreateSpan;
    if (prevWindow) globalThis.window = prevWindow; else delete globalThis.window;
  }
});
