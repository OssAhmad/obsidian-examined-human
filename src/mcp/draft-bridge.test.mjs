import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { SQL } from '../../test-support/database.mjs';
import { persistenceVault } from '../../test-support/persistence-vault.mjs';
import { replacementDatabase } from '../../test-support/daily-reimport.mjs';
import { applyDailyRowEdit, minimalDailyForm } from '../logger/daily-row-edit.ts';
import { saveDailyMarkdownDraft } from '../logger/daily-direct.ts';
const { LoggerService } = await import('../logger/service.ts');
const { McpDraftBridge, generateMcpToken } = await import('./draft-bridge.ts');
const { moment } = await import('../../test-support/obsidian-stub.mjs');

const thresholds = { mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 0, minimumProteinG: 0 };

async function postJson(port, path, headers, body) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

test('MCP draft bridge enforces loopback Origin/Host/Bearer auth and performs read, preview, targeted replace/delete, and Bulk save', async () => {
  const date = moment().format('YYYY-MM-DD');
  const db = replacementDatabase();
  db.run("INSERT OR IGNORE INTO accounts(name, currency) VALUES('Cash', 'USD')");
  const initialDraft = applyDailyRowEdit(
    applyDailyRowEdit(minimalDailyForm(date), date, { section: 'Sessions', line: '09:00-10:00 | Practice | original call' }),
    date,
    { section: 'Lunch', line: 'Missing Food | 150' },
  );
  saveDailyMarkdownDraft(db, date, initialDraft);
  const original = db.export();
  db.close();

  const { app, state } = persistenceVault({ original, filePath: 'unused.md', text: '' });
  const logger = new LoggerService(app, 'test');
  const token = generateMcpToken();
  assert.equal(token.length, 48);

  const refreshes = [];
  const bridge = new McpDraftBridge({
    today: () => date,
    version: '0.10.3',
    readDraft: targetDate => logger.readMcpDailyDraft('EH.db', targetDate, date, thresholds),
    previewDraft: (targetDate, rev, input) => logger.previewMcpDailyDraft('EH.db', rev, targetDate, date, input, thresholds),
    saveDraft: async (targetDate, rev, input) => {
      const { databaseChecksum, ...saved } = await logger.saveMcpDailyDraft('EH.db', rev, targetDate, date, input, thresholds);
      if (saved.saved > 0) refreshes.push({ targetDate, databaseChecksum });
      return saved;
    },
  }, () => http);

  const port = await bridge.start(0, token);
  try {
    // 1. Auth & transport security checks
    const noAuth = await postJson(port, '/mcp', {}, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(noAuth.status, 401);

    const badAuth = await postJson(port, '/mcp', { Authorization: 'Bearer wrong' }, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(badAuth.status, 401);

    const browserOrigin = await postJson(port, '/mcp', { Authorization: `Bearer ${token}`, Origin: 'https://evil.example' }, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(browserOrigin.status, 403);

    const getRes = await fetch(`http://127.0.0.1:${port}/mcp`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(getRes.status, 405);

    const authHeaders = { Authorization: `Bearer ${token}` };

    // 2. initialize + tools/list
    const init = await postJson(port, '/mcp', authHeaders, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.equal(init.status, 200);
    assert.equal(init.json.result.serverInfo.name, 'examined-human-drafts');

    const listed = await postJson(port, '/mcp', authHeaders, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.deepEqual(listed.json.result.tools.map(t => t.name), ['read_daily_draft', 'save_daily_draft']);

    // 3. read_daily_draft
    const readRes = await postJson(port, '/mcp', authHeaders, {
      jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read_daily_draft', arguments: { date } },
    });
    assert.equal(readRes.json.result.isError, undefined);
    const readData = readRes.json.result.structuredContent;
    assert.equal(readData.issues.length, 1);
    const sessionRef = readData.rows.find(r => r.section === 'Sessions').ref;
    const foodRef = readData.rows.find(r => r.section === 'Lunch').ref;

    // 4. Preview adding 7 transactions + moving session + deleting unresolved food
    const sevenTx = Array.from({ length: 7 }, (_, i) => `-${10 + i} | Cash | Practice | Test tx ${i + 1}`).join('\n');
    const editedMarkdown = readData.markdown
      .replace('09:00-10:00 | Practice | original call', '09:30-10:30 | Practice | moved call')
      .replace('Missing Food | 150\n', '')
      .replace('###### Transactions\nENTRIES:\n', `###### Transactions\nENTRIES:\n${sevenTx}\n`);

    const previewRes = await postJson(port, '/mcp', authHeaders, {
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: {
        name: 'save_daily_draft',
        arguments: {
          date,
          revision: readData.revision,
          preview: true,
          markdown: editedMarkdown,
          replace: [{ ref: sessionRef, line: '09:30-10:30 | Practice | moved call' }],
          delete: [{ ref: foodRef }],
        },
      },
    });
    const previewData = previewRes.json.result.structuredContent;
    assert.equal(previewData.preview, true);
    assert.equal(state.writes, 0);
    assert.equal(previewData.issues.length, 0);
    assert.equal(previewData.rows.filter(r => r.section === 'Transactions').length, 7);

    // 5. Commit with preview=false
    const saveRes = await postJson(port, '/mcp', authHeaders, {
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: {
        name: 'save_daily_draft',
        arguments: {
          date,
          revision: readData.revision,
          preview: false,
          markdown: editedMarkdown,
          replace: [{ ref: sessionRef, line: '09:30-10:30 | Practice | moved call' }],
          delete: [{ ref: foodRef }],
        },
      },
    });
    const saveData = saveRes.json.result.structuredContent;
    assert.equal(saveData.preview, false);
    assert.equal(state.writes, 1);
    assert.equal(refreshes.length, 1);
    assert.equal(saveData.rows.filter(r => r.section === 'Sessions').length, 1);
    assert.equal(saveData.rows.filter(r => r.section === 'Transactions').length, 7);

    // 6. Stale revision conflict rejects without mutating DB
    const conflictRes = await postJson(port, '/mcp', authHeaders, {
      jsonrpc: '2.0', id: 6, method: 'tools/call',
      params: { name: 'save_daily_draft', arguments: { date, revision: readData.revision, markdown: editedMarkdown } },
    });
    assert.equal(conflictRes.json.result.isError, true);
    assert.match(conflictRes.json.result.content[0].text, /changed since reading the draft/);
    assert.equal(state.writes, 1);

    // Saving unchanged text skips both persistence and refresh.
    const readsBeforeUnchangedSave = state.reads;
    const unchangedRes = await postJson(port, '/mcp', authHeaders, {
      jsonrpc: '2.0', id: 7, method: 'tools/call',
      params: { name: 'save_daily_draft', arguments: { date, revision: saveData.revision, markdown: saveData.markdown } },
    });
    const unchanged = unchangedRes.json.result;
    assert.match(unchanged.content[0].text, /No draft changes/);
    assert.equal(unchanged.structuredContent.saved, 0);
    assert.equal(unchanged.structuredContent.revision, saveData.revision);
    assert.equal(state.reads, readsBeforeUnchangedSave + 1);
    assert.equal(state.writes, 1);
    assert.equal(refreshes.length, 1);
  } finally {
    await bridge.stop();
  }
});

test('MCP draft bridge rejects start cleanly when Node http is unavailable (mobile runtime)', async () => {
  const bridge = new McpDraftBridge({
    today: () => '2026-12-10',
    version: '0.10.3',
    readDraft: async () => { throw new Error('unused'); },
    previewDraft: async () => { throw new Error('unused'); },
    saveDraft: async () => { throw new Error('unused'); },
  }, () => null);
  await assert.rejects(bridge.start(3847, 'abc'), /Obsidian Desktop/);
  assert.equal(bridge.running, false);

  const source = readFileSync(new URL('./draft-bridge.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /import\s+(?!type\b).*from\s+['"]node:http['"]\s*;/, 'must only type-import node:http so runtime bundle stays mobile-safe');
});

test('disabling and changing ports during MCP startup always close superseded listeners', async () => {
  const lifecycle = new EventEmitter();
  const listeners = new Set();
  class DelayedServer extends EventEmitter {
    listen(port, _host, ready) {
      this.port = port;
      this.finish = () => {
        listeners.add(port);
        ready();
      };
      lifecycle.emit('starting', this);
    }

    address() { return { port: this.port }; }

    close(closed) {
      listeners.delete(this.port);
      closed();
    }
  }
  const unused = () => { throw new Error('No requests expected.'); };
  const bridge = new McpDraftBridge({
    today: () => '2026-12-10', version: 'test',
    readDraft: unused, previewDraft: unused, saveDraft: unused,
  }, () => ({ createServer: () => new DelayedServer() }));

  const first = bridge.start(3847, generateMcpToken());
  const [starting] = await once(lifecycle, 'starting');
  const stop = bridge.stop();
  starting.finish();
  assert.equal(await first, null);
  await stop;
  assert.equal(bridge.running, false);
  assert.deepEqual([...listeners], []);

  const oldPort = bridge.start(3847, generateMcpToken());
  const [oldServer] = await once(lifecycle, 'starting');
  const newPort = bridge.start(3848, generateMcpToken());
  const waitingForNewServer = once(lifecycle, 'starting');
  oldServer.finish();
  const [newServer] = await waitingForNewServer;
  assert.equal(await oldPort, null);
  assert.deepEqual([...listeners], []);
  newServer.finish();
  assert.equal(await newPort, 3848);
  assert.deepEqual([...listeners], [3848]);
  await bridge.stop();
  assert.deepEqual([...listeners], []);
});

test('malformed MCP arguments never reach draft handlers', async () => {
  let handlerCalls = 0;
  const unexpected = () => {
    handlerCalls++;
    throw new Error('Invalid inputs must be rejected before reaching a handler.');
  };
  const date = '2026-12-10';
  const bridge = new McpDraftBridge({
    today: () => date, version: 'test',
    readDraft: unexpected, previewDraft: unexpected, saveDraft: unexpected,
  }, () => http);
  const token = generateMcpToken();
  const port = await bridge.start(0, token);
  try {
    const revision = 'test-revision';
    const invalid = [
      ['read_daily_draft', { date: '2026-02-30' }, /valid calendar date/],
      ['read_daily_draft', { date: null }, /Pass the date/],
      ['save_daily_draft', { revision }, /Pass the date/],
      ['save_daily_draft', { date }, /Revision must be/],
      ['save_daily_draft', { date, revision, preview: 'false' }, /Preview must be a boolean/],
      ['save_daily_draft', { date, revision, markdown: false }, /Markdown must be a string/],
      ['save_daily_draft', { date, revision, replace: [{ ref: 'Sessions:markdown:1', line: null }] }, /line must be a nonempty string/],
      ['save_daily_draft', { date, revision, delete: [{ ref: '1', section: 'Unsupported' }] }, /section must name a supported Daily section/],
      ['save_daily_draft', { date, revision, delete: [{ ref: '1', unexpected: true }] }, /Unknown field/],
      ['save_daily_draft', { date, revision, delete: '1' }, /delete must be an array/],
    ];
    for (const [name, args, expected] of invalid) {
      const { json } = await postJson(port, '/mcp', { Authorization: `Bearer ${token}` }, {
        jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
      });
      assert.equal(json.result.isError, true);
      assert.match(json.result.content[0].text, expected);
    }
    assert.equal(handlerCalls, 0);
  } finally { await bridge.stop(); }
});

test('MCP preferences require local opt-in and are excluded from synced plugin settings', async () => {
  const { default: ExaminedHumanPlugin } = await import('../main.ts');
  let synced = {
    journalFolder: 'Journal',
    mcpDraftBridgeEnabled: true,
    mcpDraftBridgePort: 4800,
    mcpDraftBridgeToken: 'a'.repeat(48),
  };
  const stateOnFirstDevice = new Map();
  function pluginWithStorage(local) {
    const plugin = new ExaminedHumanPlugin({
      loadLocalStorage: key => local.get(key),
      saveLocalStorage: (key, value) => local.set(key, structuredClone(value)),
    });
    plugin.loadData = async () => structuredClone(synced);
    plugin.saveData = async data => { synced = structuredClone(data); };
    plugin.mcpBridge = { start: async () => {}, stop: async () => {} };
    return plugin;
  }
  const plugin = pluginWithStorage(stateOnFirstDevice);
  await plugin.loadSettings();
  assert.equal(plugin.mcpBridgeSettings.enabled, false);
  assert.equal(plugin.mcpBridgeSettings.token, '');
  assert.equal(plugin.settings.journalFolder, 'Journal');
  assert.equal(stateOnFirstDevice.size, 0);
  assert.equal(Object.keys(synced).some(key => key.startsWith('mcpDraftBridge')), false);

  await plugin.configureMcpBridge({ enabled: true, port: 4700 });
  assert.match(plugin.mcpBridgeSettings.token, /^[a-f0-9]{48}$/);
  assert.notEqual(plugin.mcpBridgeSettings.token, 'a'.repeat(48));
  await plugin.saveSettings();
  assert.equal(Object.keys(synced).some(key => key.startsWith('mcpDraftBridge')), false);
  assert.doesNotMatch(JSON.stringify(synced), new RegExp(plugin.mcpBridgeSettings.token));

  const reopened = pluginWithStorage(stateOnFirstDevice);
  await reopened.loadSettings();
  assert.deepEqual(reopened.mcpBridgeSettings, plugin.mcpBridgeSettings);
  const otherDesktop = pluginWithStorage(new Map());
  await otherDesktop.loadSettings();
  assert.equal(otherDesktop.mcpBridgeSettings.enabled, false);
  assert.equal(otherDesktop.mcpBridgeSettings.token, '');
});
