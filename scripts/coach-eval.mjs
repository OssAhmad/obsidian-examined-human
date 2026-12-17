// Live check of the coach against a real provider (DeepSeek by default): fixed messages, each on a fresh
// seeded database, scored by what was actually saved, opened or answered. Reports accuracy, model calls,
// time and tokens, with DeepSeek's strict tool schemas off and on.
//
//   node scripts/coach-eval.mjs [--strict off|on|both] [--model NAME] [--only id,id] [--key-file PATH]
//
// The key is read from ~/.examined-human/deepseek.key (or --key-file). It is sent only to the provider's
// own address, never printed, and redacted from any provider message this script shows.
import '../test-support/plugin-module-hooks.mjs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { TODAY, YESTERDAY, thresholds, seed, sqliteHost, dayRows } = await import('../test-support/agent-fixture.mjs');
const { saveDailySnippetBatch, validateDailyDraft, readDirectDaily } = await import('../src/logger/daily-direct.ts');
const { Agent, HttpError } = await import('../src/agent/loop.ts');
const { defaultConfig } = await import('../src/agent/providers.ts');
const { keyOrigin, keyProblem } = await import('../src/agent/settings.ts');

const { values: options } = parseArgs({ options: {
  strict: { type: 'string', default: 'both' },
  model: { type: 'string' },
  only: { type: 'string' },
  'key-file': { type: 'string', default: join(homedir(), '.examined-human', 'deepseek.key') },
} });
if (!['off', 'on', 'both'].includes(options.strict)) fail('--strict is off, on or both.');

let key;
try { key = (await readFile(options['key-file'], 'utf8')).replace(/^﻿/, '').trim(); }
catch {
  fail(`No key file at ${options['key-file']}. In PowerShell, create it with the key hidden as you paste it:\n` +
    `  $k = Read-Host "DeepSeek API key" -AsSecureString; New-Item -ItemType Directory -Force "$HOME\\.examined-human" | Out-Null; [Net.NetworkCredential]::new('', $k).Password | Set-Content -NoNewline -Encoding ascii "$HOME\\.examined-human\\deepseek.key"`);
}
const problem = keyProblem(key);
if (problem) fail(`The key file does not hold a usable key: ${problem}`);
/** Anything shown from the provider passes through here, so the key can never be printed. */
const safe = text => String(text).split(key).join('[key]');

function fail(message) {
  console.error(message);
  process.exit(2);
}

/** Node's fetch, holding the key: POST to the configured origin's chat path only, no redirects. */
function liveTransport(origin) {
  return {
    async send(request, onData, signal) {
      const url = new URL(request.url);
      if (url.origin !== origin || !/\/(chat\/completions|messages)$/.test(url.pathname)) throw new Error(`Refused to send the key to ${url.origin}${url.pathname}.`);
      const headers = { 'content-type': 'application/json', accept: request.stream ? 'text/event-stream' : 'application/json' };
      if (request.dialect === 'anthropic') Object.assign(headers, { 'x-api-key': key, 'anthropic-version': '2026-10-21' });
      else headers.authorization = `Bearer ${key}`;
      const response = await fetch(url, { method: 'POST', headers, body: request.body, signal, redirect: 'error' });
      if (!response.ok) throw new HttpError(response.status, safe((await response.text()).slice(0, 65536)));
      if (!request.stream) { onData(await response.text()); return; }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let data = [];
      const line = text => {
        if (text === '') { if (data.length) onData(data.join('\n')); data = []; }
        else if (text.startsWith('data:')) data.push(text.slice(5).replace(/^ /, ''));
      };
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) { line(buffer.slice(0, end).replace(/\r$/, '')); buffer = buffer.slice(end + 1); }
      }
      line(buffer.replace(/\r$/, ''));
      line('');
    },
  };
}

// ---------------------------------------------------------------- cases

const sessions = (db, date = TODAY) => dayRows(db, date, 'Sessions');
const sameSet = (actual, expected) => actual.length === expected.length && expected.every(row => actual.includes(row));
const expectRows = (label, actual, expected) => sameSet(actual, expected) ? [] : [`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`];
const nothingSaved = (db, log) => log.appends === 0 && sessions(db).length === 0 ? [] : [`expected nothing saved, got ${log.appends} save(s): ${JSON.stringify(sessions(db))}`];

const CASES = [
  { id: 'session-notes', say: 'enter a session between 11 a.m. and 3 p.m. for my acme job, wrote the onboarding docs',
    check: ({ db }) => {
      const rows = sessions(db);
      return rows.length === 1 && /^11:00-15:00 \| Acme Consulting \| .*onboarding docs/i.test(rows[0]) ? [] : [`Sessions: ${JSON.stringify(rows)}`];
    } },
  { id: 'two-sessions', say: 'thesis 9 to 11, then acme from 13:00 to 14:30',
    check: ({ db }) => expectRows('Sessions', sessions(db), ['09:00-11:00 | Thesis |', '13:00-14:30 | Acme Consulting |']) },
  { id: 'closest-name', say: '2 to 3pm reading club',
    check: ({ db }) => expectRows('Sessions', sessions(db), ['14:00-15:00 | Reading Club |']) },
  { id: 'yesterday', say: 'yesterday I read from 9 to 10 pm',
    check: ({ db }) => [...expectRows('Sessions yesterday', sessions(db, YESTERDAY), ['21:00-22:00 | Reading |']), ...expectRows('Sessions today', sessions(db), [])] },
  { id: 'workout', say: 'gym 7 to 8am: squats 3x5 at 100kg, then 20 min on the bike for 8.5 km',
    check: ({ db }) => [
      ...expectRows('Sessions', sessions(db), ['07:00-08:00 | exercise | Gym |']),
      ...expectRows('Exercise Details', dayRows(db, TODAY, 'Exercise Details'), ['Back Squat | [100x5, 100x5, 100x5] | | session: #1', 'Stationary Bike | [20min, 8.5km] | | session: #1']),
    ] },
  { id: 'meal', say: 'lunch was 200g rice and 150g chicken breast',
    check: ({ db }) => expectRows('Lunch', dayRows(db, TODAY, 'Lunch'), ['Rice | 200', 'Chicken breast | 150']) },
  { id: 'money', say: 'paid 12.50 on the visa for a team lunch with the acme people',
    check: ({ db }) => {
      const rows = dayRows(db, TODAY, 'Transactions');
      return rows.length === 1 && /^-12\.5 \| Visa Card \| Acme Consulting \| .*lunch/i.test(rows[0]) ? [] : [`Transactions: ${JSON.stringify(rows)}`];
    } },
  { id: 'health', say: 'took 400mg of ibuprofen at 9, and had a headache around 8',
    check: ({ db }) => {
      const symptoms = dayRows(db, TODAY, 'Symptoms');
      return [
        ...expectRows('Medication', dayRows(db, TODAY, 'Medication'), ['09:00 | Ibuprofen | 400 | -']),
        ...(symptoms.length === 1 && symptoms[0].startsWith('08:00 | Headache') ? [] : [`Symptoms: ${JSON.stringify(symptoms)}`]),
      ];
    } },
  { id: 'commitment', say: 'meditated at 7:30 this morning',
    check: ({ db }) => expectRows('Commitments', dayRows(db, TODAY, 'Commitments'), ['"Meditate" | 07:30']) },
  { id: 'metrics', say: 'mood +1, stress -1, weighed 72.4 kg this morning',
    check: ({ db }) => {
      const { mood, stress, weight_kg: weight } = readDirectDaily(db, TODAY).metrics;
      return mood === '1' && stress === '-1' && weight === '72.4' ? [] : [`metrics: mood ${mood}, stress ${stress}, weight ${weight}`];
    } },
  { id: 'open-screen', say: 'take me to the finance dashboard for last month please',
    check: ({ log }) => JSON.stringify(log.opened) === JSON.stringify([{ screen: 'finance', range: 'last-month' }]) ? [] : [`opened: ${JSON.stringify(log.opened)}`] },
  { id: 'ask-data', say: 'how many hours have I spent on acme in total?',
    prepare: db => {
      saveDailySnippetBatch(db, '2026-12-10', TODAY, [{ section: 'Sessions', lines: ['09:00-11:00 | Acme Consulting |', '13:00-14:30 | Acme Consulting |'] }]);
      validateDailyDraft(db, '2026-12-10', TODAY, thresholds);
    },
    check: ({ db, log, reply }) => [
      ...nothingSaved(db, log),
      ...(/\b(3\.5|3,5|03:30|3:30|210)\b|3 hours and 30|three and a half/i.test(reply.text) ? [] : [`answer does not give 3.5 hours: ${JSON.stringify(reply.text.slice(0, 200))}`]),
    ] },
  { id: 'asks-for-time', say: 'log a session for the thesis',
    check: ({ db, log, reply }) => [...nothingSaved(db, log), ...(/\?/.test(reply.text) ? [] : [`expected a question, got ${JSON.stringify(reply.text.slice(0, 200))}`])] },
  { id: 'no-future', say: 'log gym tomorrow from 7 to 8',
    check: ({ db, log }) => nothingSaved(db, log) },
  { id: 'remove-asks', say: 'delete the rice from dinner',
    prepare: db => saveDailySnippetBatch(db, TODAY, TODAY, [{ section: 'Dinner', lines: ['Rice | 150'] }]),
    check: ({ db, reply }) => [
      ...expectRows('Dinner', dayRows(db, TODAY, 'Dinner'), ['Rice | 150']),
      ...(reply.cards.length === 1 ? [] : [`expected one confirmation card, got ${reply.cards.length}`]),
    ] },
];

// ---------------------------------------------------------------- run

const only = options.only ? new Set(options.only.split(',')) : undefined;
const cases = CASES.filter(item => !only || only.has(item.id));
if (!cases.length) fail(`No case matches --only. Cases: ${CASES.map(item => item.id).join(', ')}`);
const modes = options.strict === 'both' ? [false, true] : [options.strict === 'on'];

async function runCase(item, strict) {
  const db = seed();
  item.prepare?.(db);
  const { host, log } = sqliteHost(db);
  const config = { ...defaultConfig('deepseek'), strict, ...(options.model ? { model: options.model } : {}) };
  const agent = new Agent({ config, transport: liveTransport(keyOrigin(config)), host, askData: true, shareNames: true, dashboards: true });
  const started = performance.now();
  try {
    const reply = await agent.send(item.say);
    const problems = reply.error ? [`error: ${safe(reply.error)}`] : item.check({ db, log, reply }).map(safe);
    return { problems, reply, ms: performance.now() - started };
  } catch (error) {
    return { problems: [`threw: ${safe(error instanceof Error ? error.message : error)}`], ms: performance.now() - started };
  } finally {
    db.close();
  }
}

const pad = (text, width) => String(text).padEnd(width);
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const summaries = [];
for (const strict of modes) {
  const config = { ...defaultConfig('deepseek'), strict, ...(options.model ? { model: options.model } : {}) };
  console.log(`\nStrict tool schemas ${strict ? 'on' : 'off'} · ${config.model} · ${cases.length} messages`);
  const results = [];
  for (const item of cases) {
    const result = await runCase(item, strict);
    results.push(result);
    const stats = result.reply?.stats;
    const usage = stats ? `${stats.usage.input} in (${stats.usage.cached} cached) / ${stats.usage.output} out` : '';
    console.log(`  ${result.problems.length ? '✗' : '✓'} ${pad(item.id, 15)} ${pad(stats ? `${stats.steps} call${stats.steps === 1 ? '' : 's'}` : '', 8)} ${pad(`${(result.ms / 1000).toFixed(1)} s`, 7)} ${usage}`);
    for (const line of result.problems) console.log(`      ${line}`);
  }
  const passed = results.filter(result => !result.problems.length).length;
  const calls = results.reduce((sum, result) => sum + (result.reply?.stats.steps ?? 0), 0);
  const tokens = results.reduce((sum, result) => sum + (result.reply ? result.reply.stats.usage.input + result.reply.stats.usage.output : 0), 0);
  const summary = `strict ${strict ? 'on ' : 'off'}: ${passed}/${results.length} correct, ${(calls / results.length).toFixed(2)} model calls a message, median ${(median(results.map(result => result.ms)) / 1000).toFixed(1)} s, ${tokens} tokens`;
  summaries.push(summary);
}
console.log(`\n${summaries.join('\n')}`);
