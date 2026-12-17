// The coach inside Obsidian: where keys are kept, what goes over the network, and how the host turns
// the coach's actions into the plugin's own guarded saves and views.
import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { answerRequestUrl, requestUrlCalls } from '../../test-support/obsidian-stub.mjs';
import { CoachKeys, loadCoachSettings, saveCoachSettings } from './coach-store.ts';
import { keyOrigin, keyProblem, readCoachSettings } from '../agent/settings.ts';
import { HttpError } from '../agent/loop.ts';
import { defaultConfig } from '../agent/providers.ts';
// These import Obsidian, which the test hooks replace once they are registered.
const { obsidianTransport } = await import('./coach-transport.ts');
const { obsidianHost } = await import('./coach-host.ts');

function fakeApp({ keychain = false } = {}) {
  const local = new Map();
  const secrets = new Map();
  const app = {
    loadLocalStorage: key => local.has(key) ? local.get(key) : null,
    saveLocalStorage: (key, value) => { if (value === null) local.delete(key); else local.set(key, value); },
  };
  if (keychain) {
    app.secretStorage = {
      setSecret(id, secret) { if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Invalid id'); secrets.set(id, secret); },
      getSecret: id => secrets.get(id) ?? null,
      listSecrets: () => [...secrets.keys()],
    };
  }
  return { app, local, secrets };
}

test('keys live in Obsidian’s keychain when it exists, else on this device, and only answer their own address', () => {
  const { app, local, secrets } = fakeApp({ keychain: true });
  const keys = new CoachKeys(app);
  keys.set('https://api.deepseek.com', 'sk-test-0001');
  assert.equal(keys.get('https://api.deepseek.com'), 'sk-test-0001');
  assert.deepEqual([...secrets.keys()], ['examined-human-coach-api-deepseek-com']);
  assert.equal(local.size, 0, 'nothing in local storage while the keychain is available');
  // An address whose keychain id collides never reads another address's key.
  assert.equal(keys.get('https://api-deepseek.com'), null);
  assert.equal(keys.get(''), null);
  keys.remove('https://api.deepseek.com');
  assert.equal(keys.get('https://api.deepseek.com'), null);

  const older = fakeApp();
  const deviceKeys = new CoachKeys(older.app);
  deviceKeys.set('https://api.deepseek.com', 'sk-test-0002');
  assert.equal(deviceKeys.get('https://api.deepseek.com'), 'sk-test-0002');
  assert.deepEqual([...older.local.keys()], ['eh-coach-key:https://api.deepseek.com']);
  assert.match(deviceKeys.location, /this device/);
  deviceKeys.remove('https://api.deepseek.com');
  assert.equal(older.local.size, 0);
});

test('preferences keep only well-typed fields and never hold a key', () => {
  const junk = readCoachSettings({ config: { preset: 'nope', model: 42, baseUrl: ['x'], fast: 'yes', extra: { a: 1 } }, askData: 'no', shareNames: false });
  assert.deepEqual(junk.config, defaultConfig());
  assert.equal(junk.askData, true);
  assert.equal(junk.shareNames, false);
  const { app, local } = fakeApp();
  saveCoachSettings(app, { ...readCoachSettings(null), askData: false, dashboards: true });
  assert.deepEqual(Object.keys(local.get('eh-coach-settings')).sort(), ['askData', 'config', 'shareNames']);
  const loaded = loadCoachSettings(app);
  assert.equal(loaded.askData, false);
  assert.equal(loaded.dashboards, false, 'Obsidian has no Custom dashboards screen');
  assert.equal(keyOrigin({ ...defaultConfig(), baseUrl: 'http://api.deepseek.com' }), '');
  assert.equal(keyOrigin({ ...defaultConfig(), baseUrl: 'https://user:pass@api.deepseek.com' }), '');
  assert.equal(keyOrigin({ ...defaultConfig(), strict: true }), 'https://api.deepseek.com');
  assert.equal(keyProblem('short'), 'That key is too short.');
  assert.match(keyProblem('sk-abc def-123456'), /no spaces/);
  assert.equal(keyProblem('sk-abcdef123456'), undefined);
});

test('requests carry the key only to its own https address, in the dialect’s header', async () => {
  requestUrlCalls.length = 0;
  const saved = { 'https://api.deepseek.com': 'sk-deep-1234', 'https://api.anthropic.com': 'sk-ant-5678' };
  const transport = obsidianTransport(origin => saved[origin] ?? null);
  answerRequestUrl(async () => ({ status: 200, text: '{"choices":[]}', headers: {} }));
  const received = [];
  await transport.send({ url: 'https://api.deepseek.com/chat/completions', body: '{"a":1}', dialect: 'openai', stream: false }, data => received.push(data));
  assert.deepEqual(received, ['{"choices":[]}']);
  assert.equal(requestUrlCalls[0].headers.authorization, 'Bearer sk-deep-1234');
  assert.equal(requestUrlCalls[0].contentType, 'application/json');
  assert.equal(requestUrlCalls[0].method, 'POST');
  assert.equal(requestUrlCalls[0].throw, false);
  await transport.send({ url: 'https://api.anthropic.com/v1/messages', body: '{}', dialect: 'anthropic', stream: false }, () => {});
  assert.equal(requestUrlCalls[1].headers['x-api-key'], 'sk-ant-5678');
  assert.match(requestUrlCalls[1].headers['anthropic-version'], /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(requestUrlCalls[1].headers.authorization, undefined);

  const refuse = async (url, pattern) => {
    await assert.rejects(transport.send({ url, body: '{}', dialect: 'openai', stream: false }, () => {}), pattern);
  };
  await refuse('http://api.deepseek.com/chat/completions', /only sends keys over https/);
  await refuse('https://user:pw@api.deepseek.com/chat/completions', /only sends keys over https/);
  await refuse('https://api.deepseek.com/v1/files', /not a chat address/);
  await refuse('https://evil.example/chat/completions', /No API key for evil\.example/);
  assert.equal(requestUrlCalls.length, 2, 'refused requests never left');

  answerRequestUrl(async () => ({ status: 429, text: '{"error":"busy"}', headers: {} }));
  await assert.rejects(transport.send({ url: 'https://api.deepseek.com/chat/completions', body: '{}', dialect: 'openai', stream: false }, () => {}),
    error => error instanceof HttpError && error.status === 429 && error.body === '{"error":"busy"}');

  let release;
  answerRequestUrl(() => new Promise(resolve => { release = resolve; }));
  const controller = new AbortController();
  const pending = transport.send({ url: 'https://api.deepseek.com/chat/completions', body: '{}', dialect: 'openai', stream: false }, () => {}, controller.signal);
  controller.abort();
  await assert.rejects(pending, /Stopped/);
  release({ status: 200, text: '', headers: {} });
});

function fakeServices() {
  const calls = [];
  const leaves = [];
  const views = {
    'examined-human-financial-dashboard': { getViewType: () => 'examined-human-financial-dashboard', showPeriod: async period => calls.push(['showPeriod', period]) },
    'examined-human-engagement-dashboard': { getViewType: () => 'examined-human-engagement-dashboard', showSelection: async selection => calls.push(['showSelection', selection]) },
    'examined-human': { getViewType: () => 'examined-human', goToDate: async date => calls.push(['goToDate', date]) },
    'examined-human-daily-assessment': { getViewType: () => 'examined-human-daily-assessment', getState: () => ({ date: '2026-12-15' }) },
    'examined-human-commitments': { getViewType: () => 'examined-human-commitments' },
  };
  const rootSplit = {};
  const leafFor = type => ({
    view: views[type], getRoot: () => rootSplit, loadIfDeferred: async () => {},
    setViewState: async state => calls.push(['setViewState', state]),
  });
  const workspace = {
    rootSplit,
    getLeavesOfType: type => leaves.filter(leaf => leaf.view.getViewType() === type),
    getMostRecentLeaf: () => leaves.at(-1) ?? null,
    revealLeaf: async () => calls.push(['reveal']),
  };
  const services = {
    app: { workspace },
    settings: { databasePath: 'EH.db', mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 0, minimumProteinG: 0 },
    database: {
      readDailyEditor: async (path, date) => ({ checksum: `sum-${date}` }),
      agentCatalog: async () => ({ engagements: [] }),
      agentDay: async () => ({ metrics: { mood: '1', energy: '', stress: '-1', weight_kg: '', notes: 'calm' } }),
    },
    logger: {
      saveDailySnippetEntries: async (...args) => { calls.push(['snippet', ...args]); return { databaseChecksum: 'after' }; },
      saveDailyEntry: async (...args) => { calls.push(['entry', ...args]); return { databaseChecksum: 'after' }; },
      saveDailyMetrics: async (...args) => { calls.push(['metrics', ...args]); return { databaseChecksum: 'after' }; },
      previewAdminCommands: async (path, commands, date) => ({ path, commands, date }),
      applyConfirmedAdminCommands: async preview => { calls.push(['admin', preview.commands]); },
    },
    refreshDraftViews: async change => { calls.push(['refreshDraft', change]); },
    refreshViews: async () => { calls.push(['refreshViews']); },
    runAnalysis: async query => { calls.push(['sql', query]); return { columns: ['n'], rows: [[1]], truncated: false }; },
    watchSourceUpdates: () => () => {},
    openDashboard: async type => { calls.push(['openDashboard', type]); leaves.push(leafFor(type)); },
    activateDashboardSidebar: async () => { calls.push(['sidebar']); },
    openPluginSettings: () => { calls.push(['settings']); return true; },
  };
  return { services, calls, leaves };
}

test('the Obsidian host saves through the guarded writer with the day’s checksum and refreshes open views', async () => {
  const { services, calls } = fakeServices();
  const host = obsidianHost(services);
  await host.append('2026-12-16', [{ section: 'Sessions', lines: ['11:00-15:00 | Acme | docs'] }]);
  assert.deepEqual(calls.shift(), ['snippet', 'EH.db', 'sum-2026-12-16', '2026-12-16', host.today(), [{ section: 'Sessions', lines: ['11:00-15:00 | Acme | docs'] }]]);
  assert.deepEqual(calls.shift(), ['refreshDraft', { date: '2026-12-16', databaseChecksum: 'after' }]);
  await host.removeRow('2026-12-16', 'Sessions', 'Sessions:1');
  const [kind, path, checksum, edit] = calls.shift();
  assert.deepEqual([kind, path, checksum, edit.section, edit.key, edit.line, edit.date], ['entry', 'EH.db', 'sum-2026-12-16', 'Sessions', 'Sessions:1', null, '2026-12-16']);
  calls.length = 0;
  await host.setMetrics('2026-12-16', { energy: '2' });
  assert.deepEqual(calls[0][5], { mood: '1', energy: '2', stress: '-1', weight_kg: '', notes: 'calm' }, 'other metrics are kept');
  calls.length = 0;
  const result = await host.sql('SELECT 1 AS n');
  assert.deepEqual(result, { columns: ['n'], rows: [[1]], truncated: false });
  assert.deepEqual(calls[0], ['sql', { sql: 'SELECT 1 AS n', params: {}, rowLimit: 200 }]);
  calls.length = 0;
  await host.admin(['ENGAGEMENT_ALIAS_ADD | Acme | acme job']);
  assert.deepEqual(calls, [['admin', ['ENGAGEMENT_ALIAS_ADD | Acme | acme job']], ['refreshViews']]);
});

test('the Obsidian host opens the plugin’s own views and shows the asked-for day or period', async () => {
  const { services, calls } = fakeServices();
  const host = obsidianHost(services);
  await host.open({ screen: 'finance', range: 'last-month' });
  assert.deepEqual(calls.splice(0), [['openDashboard', 'examined-human-financial-dashboard'], ['showPeriod', 'last-month']]);
  await host.open({ screen: 'finance' });
  assert.deepEqual(calls.splice(0), [['reveal']], 'an open view is brought forward, not opened twice');
  await host.open({ screen: 'engagements', range: 'this-month', engagementId: 4 });
  assert.deepEqual(calls.splice(0)[1], ['showSelection', { period: 'this-month', engagementId: 4 }]);
  await host.open({ screen: 'calendar', date: '2026-12-14' });
  assert.deepEqual(calls.splice(0)[1], ['goToDate', '2026-12-14']);
  await host.open({ screen: 'daily', date: '2026-12-15' });
  assert.deepEqual(calls.splice(0)[1], ['setViewState', { type: 'examined-human-daily-assessment', active: true, state: { date: '2026-12-15' } }]);
  assert.equal(host.focusDay(), '2026-12-15');
  assert.equal(host.screen(), 'Daily Assessment for 2026-12-15');
  await host.open({ screen: 'dashboards' });
  await host.open({ screen: 'settings' });
  assert.deepEqual(calls.splice(0), [['sidebar'], ['settings']]);
  await assert.rejects(host.open({ screen: 'practice' }), /Practice is not in Obsidian/);
  assert.ok(!('practice' in host.screens) && !('custom' in host.screens) && !('imports' in host.screens));
  assert.equal(host.showDashboard, undefined);
});
