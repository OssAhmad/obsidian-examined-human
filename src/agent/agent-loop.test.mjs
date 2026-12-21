// The coach end to end: a scripted model, the real loop and tools, and a host that saves through the
// app's own Daily draft writer, so every row the coach writes is checked by Validate Day.
import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TODAY, YESTERDAY, thresholds, seed, sqliteHost } from '../../test-support/agent-fixture.mjs';
import { queryRows } from '../read-models/sql.ts';
import { readDirectDaily, saveDailySnippetBatch, validateDailyDraft } from '../logger/daily-direct.ts';
import { Agent, HttpError } from './loop.ts';
import { defaultConfig } from './providers.ts';
import { matchLocal } from './local.ts';
import { doseIn } from './rows.ts';

/** A model that answers from a script: each step returns text and/or tool calls, as an OpenAI-style stream. */
function scriptedTransport(steps, { dialect = 'openai' } = {}) {
  const requests = [];
  const transport = {
    async send(request, onData) {
      requests.push(JSON.parse(request.body));
      const step = steps.shift();
      if (!step) throw new Error('The script has no more replies.');
      if (step.http) throw new HttpError(step.http, step.body ?? '{"error":{"message":"busy"}}');
      if (step.network) throw new Error('socket hang up');
      const payloads = dialect === 'anthropic' ? anthropicPayloads(step) : openAiPayloads(step);
      for (const payload of payloads) onData(payload);
    },
  };
  return { transport, requests, steps };
}
function openAiPayloads({ text = '', calls = [], finish }) {
  const out = [];
  if (text) for (const piece of text.match(/.{1,12}/gs)) out.push(JSON.stringify({ choices: [{ index: 0, delta: { content: piece } }] }));
  calls.forEach((call, index) => {
    const args = typeof call.args === 'string' ? call.args : JSON.stringify(call.args);
    out.push(JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index, id: `call_${index}`, type: 'function', function: { name: call.name, arguments: '' } }] } }] }));
    for (const piece of args.match(/.{1,16}/gs) ?? []) out.push(JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index, function: { arguments: piece } }] } }] }));
  });
  out.push(JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: finish ?? (calls.length ? 'tool_calls' : 'stop') }], usage: { prompt_tokens: 900, completion_tokens: 40, prompt_cache_hit_tokens: 800 } }));
  out.push('[DONE]');
  return out;
}
function anthropicPayloads({ text = '', calls = [] }) {
  const out = [JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 900, cache_read_input_tokens: 700, output_tokens: 1 } } })];
  let index = 0;
  out.push(JSON.stringify({ type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '' } }));
  out.push(JSON.stringify({ type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: 'sig-1' } }));
  out.push(JSON.stringify({ type: 'content_block_stop', index }));
  if (text) {
    index++;
    out.push(JSON.stringify({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } }));
    out.push(JSON.stringify({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } }));
    out.push(JSON.stringify({ type: 'content_block_stop', index }));
  }
  for (const call of calls) {
    index++;
    out.push(JSON.stringify({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: `toolu_${index}`, name: call.name, input: {} } }));
    out.push(JSON.stringify({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.args) } }));
    out.push(JSON.stringify({ type: 'content_block_stop', index }));
  }
  out.push(JSON.stringify({ type: 'message_delta', delta: { stop_reason: calls.length ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 50 } }));
  out.push(JSON.stringify({ type: 'message_stop' }));
  return out;
}

function setup(steps, options = {}) {
  const db = seed();
  options.prepare?.(db);
  const { host, log } = sqliteHost(db, options);
  if (options.screens) host.screens = options.screens;
  if (options.noSql) delete host.sql;
  if (options.noDashboards) delete host.showDashboard;
  if (options.noAdmin) delete host.admin;
  const { transport, requests } = scriptedTransport(steps, options);
  const agent = new Agent({
    config: defaultConfig(options.dialect === 'anthropic' ? 'anthropic' : 'deepseek'), transport, host,
    askData: options.askData ?? true, shareNames: true, dashboards: true,
  });
  return { db, agent, host, log, requests, steps };
}
const rows = (db, date, section) => readDirectDaily(db, date).sections[section].map(row => row.text);
const validate = (db, date = TODAY) => validateDailyDraft(db, date, TODAY, thresholds);

test('one model call logs a session with notes, and Validate Day accepts it', async () => {
  const { db, agent, requests, log } = setup([
    { calls: [{ name: 'log_session', args: { engagement: 'my acme job', start: '11 a.m.', end: '3 p.m.', notes: 'Wrote the onboarding docs' } }] },
  ]);
  const reply = await agent.send('enter a session between 11 a.m. and 3 p.m. for my acme job, wrote the onboarding docs');
  assert.equal(reply.error, undefined);
  assert.equal(requests.length, 1, 'no second model call after a clean save');
  assert.equal(log.appends, 1);
  assert.deepEqual(rows(db, TODAY, 'Sessions'), ['11:00-15:00 | Acme Consulting | Wrote the onboarding docs']);
  assert.match(reply.saved.summary[0], /Session 11:00-15:00 \(04:00\) · Acme Consulting · “Wrote the onboarding docs”/);
  assert.equal(reply.stats.steps, 1);
  assert.equal(reply.stats.usage.cached, 800);
  // The request: tools, a cacheable system prompt with the catalog, and the context line before the person's words.
  const body = requests[0];
  assert.equal(body.model, 'deepseek-flash');
  assert.equal(body.messages[0].role, 'system');
  assert.match(body.messages[0].content, /Acme Consulting \(also acme\)/);
  assert.doesNotMatch(body.messages[0].content, /2026-12-17/, 'the system prompt does not change with the clock');
  assert.match(body.messages[1].content, /^\[Now: Thursday 2026-12-17 16:20\. Day in focus: today\.\]\nenter a session/);
  assert.ok(body.tools.some(tool => tool.function.name === 'log_session'));
  validate(db);
  const [session] = queryRows(db, "SELECT s.start_time, s.end_time, s.duration_minutes, s.notes, e.name FROM sessions s JOIN engagements e ON e.id=s.engagement_id");
  assert.deepEqual({ ...session }, { start_time: '11:00', end_time: '15:00', duration_minutes: 240, notes: 'Wrote the onboarding docs', name: 'Acme Consulting' });
});

test('a workout and its exercises save together, sessions first, and the sets attach on validation', async () => {
  const { db, agent, requests } = setup([
    { calls: [
      { name: 'log_exercise', args: { exercise: 'squats', sets: 3, reps: 5, weight: 100 } },
      { name: 'log_session', args: { engagement: 'gym', start: '7am', end: '8am', type: 'exercise' } },
      { name: 'log_exercise', args: { exercise: 'bike', minutes: 20, distance_km: 8.5 } },
      { name: 'log_exercise', args: { exercise: 'plank', sets: 2, hold_seconds: 60 } },
    ] },
  ]);
  const reply = await agent.send('gym 7 to 8am: squats 3x5 at 100kg, 20 min on the bike for 8.5 km, two 60 second planks');
  assert.equal(reply.error, undefined);
  assert.equal(requests.length, 1);
  assert.deepEqual(rows(db, TODAY, 'Sessions'), ['07:00-08:00 | exercise | Gym |']);
  assert.deepEqual(rows(db, TODAY, 'Exercise Details'), [
    'Back Squat | [100x5, 100x5, 100x5] | | session: #1',
    'Stationary Bike | [20min, 8.5km] | | session: #1',
    'Plank | [BWx1@60s, BWx1@60s] | | session: #1',
  ]);
  validate(db);
  const sets = queryRows(db, `SELECT ex.name, s.start_time, es.weight, es.reps, es.duration_minutes, es.duration_seconds, es.distance FROM exercise_sets es
    JOIN session_exercises se ON se.id=es.session_exercise_id JOIN exercises ex ON ex.id=se.exercise_id JOIN sessions s ON s.id=se.session_id ORDER BY es.id`);
  assert.equal(sets.length, 6);
  assert.ok(sets.every(set => set.start_time === '07:00'));
  assert.deepEqual([sets[0].weight, sets[0].reps], [100, 5]);
  assert.deepEqual([sets[3].duration_minutes, sets[3].distance], [20, 8.5]);
  assert.equal(sets[4].duration_minutes, 1, 'holds are stored in minutes, as the Daily parser does');
});

test('sets logged later join the day\'s workout, and sessions added before them keep their numbers', async () => {
  const { db, agent } = setup([
    { calls: [{ name: 'log_session', args: { engagement: 'gym', start: '07:00', end: '08:00', type: 'exercise' } }] },
    { calls: [
      { name: 'log_session', args: { engagement: 'thesis', start: '9', end: '11' } },
      { name: 'log_exercise', args: { exercise: 'pushups', sets: 3, reps: 12 } },
    ] },
  ]);
  await agent.send('gym 7 to 8');
  const reply = await agent.send('thesis 9 to 11, and I also did 3x12 pushups at the gym');
  assert.equal(reply.error, undefined, reply.error);
  assert.deepEqual(rows(db, TODAY, 'Sessions'), ['07:00-08:00 | exercise | Gym |', '09:00-11:00 | Thesis |']);
  assert.deepEqual(rows(db, TODAY, 'Exercise Details'), ['Push-up | [BWx12, BWx12, BWx12] | | session: #1']);
  validate(db);
  assert.equal(queryRows(db, 'SELECT s.start_time FROM session_exercises se JOIN sessions s ON s.id=se.session_id')[0].start_time, '07:00');
});

test('a guessed name waits on a card; picking it saves without the model and can remember the word', async () => {
  const { db, agent, requests, log } = setup([
    { calls: [{ name: 'log_session', args: { engagement: 'acne', start: '13:00', end: '14:00' } }] },
    { calls: [{ name: 'log_session', args: { engagement: 'acne', start: '14:00', end: '15:00' } }] },
  ]);
  const first = await agent.send('acne 1 to 2');
  assert.equal(first.saved, undefined);
  assert.equal(first.cards.length, 1);
  assert.equal(rows(db, TODAY, 'Sessions').length, 0, 'nothing is written before the person confirms');
  const [card] = first.cards;
  assert.match(card.title, /"acne" means Acme Consulting\?/);
  assert.match(card.detail, /Session 13:00-14:00/);
  const yes = card.options.find(option => option.primary);
  const chosen = await agent.choose(card, yes, { remember: true });
  assert.equal(chosen.error, undefined, chosen.error);
  assert.deepEqual(rows(db, TODAY, 'Sessions'), ['13:00-14:00 | Acme Consulting |']);
  assert.deepEqual(log.admin, ['ENGAGEMENT_ALIAS_ADD | Acme Consulting | acne']);
  assert.equal(requests.length, 1, 'answering a card needs no model call');
  // The catalog was reloaded with the alias, so the same word is now sure.
  const second = await agent.send('acne 2 to 3');
  assert.equal(second.cards.length, 0);
  assert.deepEqual(rows(db, TODAY, 'Sessions'), ['13:00-14:00 | Acme Consulting |', '14:00-15:00 | Acme Consulting |']);
  // The history tells the model what the person chose.
  const history = requests[1].messages.map(message => message.content ?? '').join('\n');
  assert.match(history, /The person chose "Yes, Acme Consulting"/);
});

test('sets for a workout that waits on a card are logged when the person confirms it', async () => {
  const { db, agent } = setup([
    { calls: [
      { name: 'log_session', args: { engagement: 'jim', start: '6am', end: '7am', type: 'exercise' } },
      { name: 'log_exercise', args: { exercise: 'squats', sets: 1, reps: 5, weight: 60 } },
    ] },
  ]);
  const reply = await agent.send('jim 6 to 7am, squats 1x5 at 60');
  assert.equal(reply.cards.length, 1);
  const option = reply.cards[0].options.find(item => item.label.includes('Gym'));
  assert.ok(option, JSON.stringify(reply.cards[0]));
  assert.equal(option.then?.length, 1);
  await agent.choose(reply.cards[0], option);
  assert.deepEqual(rows(db, TODAY, 'Sessions'), ['06:00-07:00 | exercise | Gym |']);
  assert.deepEqual(rows(db, TODAY, 'Exercise Details'), ['Back Squat | [60x5] | | session: #1']);
  validate(db);
});

test('money, meals, health, commitments and metrics write rows the validator accepts', async () => {
  const { db, agent } = setup([
    { calls: [
      { name: 'log_transaction', args: { amount: 12.5, direction: 'spent', engagement: 'acme', description: 'team lunch', account: 'visa' } },
      { name: 'log_meal', args: { food: 'rice', grams: 200 } },
      { name: 'log_meal', args: { food: 'chicken breast', grams: 150, meal: 'lunch' } },
      { name: 'log_health', args: { name: 'ibuprofen', amount: '0.4 g', time: '9am' } },
      { name: 'log_health', args: { kind: 'symptom', name: 'headache', time: '8', notes: 'behind the eyes' } },
      { name: 'check_commitment', args: { commitment: 'meditate', time: '7:30' } },
      { name: 'set_day_metrics', args: { mood: 1, stress: -1, weight: 160, unit: 'lb', note: 'Good focus' } },
    ] },
  ], { now: '13:10' });
  const reply = await agent.send('lots of things');
  assert.equal(reply.error, undefined, reply.error);
  assert.equal(reply.cards.length, 0, JSON.stringify(reply.cards));
  assert.deepEqual(rows(db, TODAY, 'Transactions'), ['-12.5 | Visa Card | Acme Consulting | team lunch']);
  assert.deepEqual(rows(db, TODAY, 'Lunch'), ['Rice | 200', 'Chicken breast | 150']);
  assert.deepEqual(rows(db, TODAY, 'Medication'), ['09:00 | Ibuprofen | 400 | -']);
  assert.deepEqual(rows(db, TODAY, 'Symptoms'), ['08:00 | Headache | behind the eyes']);
  assert.deepEqual(rows(db, TODAY, 'Commitments'), ['"Meditate" | 07:30']);
  const metrics = readDirectDaily(db, TODAY).metrics;
  assert.deepEqual([metrics.mood, metrics.stress, metrics.weight_kg, metrics.notes], ['1', '-1', '72.6', 'Good focus']);
  validate(db);
  assert.equal(queryRows(db, 'SELECT amount, category FROM transactions')[0].amount, -12.5);
  assert.equal(queryRows(db, 'SELECT category FROM transactions')[0].category, '1');
  assert.deepEqual({ ...queryRows(db, 'SELECT amount, unit_at_time, notes FROM medication_intakes')[0] }, { amount: 400, unit_at_time: 'mg', notes: '-' });
  assert.equal(queryRows(db, 'SELECT COUNT(*) AS n FROM commitment_confirmations')[0].n, 1);
});

test('an account the person did not name is asked about unless one account carries the history', async () => {
  const { db, agent } = setup([
    { calls: [{ name: 'log_transaction', args: { amount: 40, direction: 'received', engagement: 'acme', description: 'invoice' } }] },
  ]);
  const reply = await agent.send('got 40 from acme for the invoice');
  assert.equal(reply.cards.length, 1);
  assert.match(reply.cards[0].title, /Which account\?/);
  await agent.choose(reply.cards[0], reply.cards[0].options.find(option => option.label.startsWith('Checking')));
  assert.deepEqual(rows(db, TODAY, 'Transactions'), ['40 | Checking | Acme Consulting | invoice']);
});

test('undo reverses the coach\'s last change without the model, rows and metrics alike', async () => {
  const { db, agent, requests } = setup([
    { calls: [{ name: 'log_session', args: { engagement: 'reading', start: '20:00', end: '21:00' } }, { name: 'set_day_metrics', args: { energy: 2 } }] },
  ], { now: '22:10' });
  await agent.send('read 8 to 9pm, energy +2');
  assert.equal(rows(db, TODAY, 'Sessions').length, 1);
  assert.equal(readDirectDaily(db, TODAY).metrics.energy, '2');
  const undo = await agent.send('undo');
  assert.equal(requests.length, 1);
  assert.equal(undo.stats.local, true);
  assert.match(undo.notes[0], /^Undid: Session 20:00-21:00/);
  assert.equal(rows(db, TODAY, 'Sessions').length, 0);
  assert.equal(readDirectDaily(db, TODAY).metrics.energy, '');
  const again = await agent.undo();
  assert.match(again.notes[0], /nothing of the coach's to undo/);
});

test('navigation runs locally when the words are plain, and through the model otherwise', async () => {
  const { agent, log, requests } = setup([
    { calls: [{ name: 'open_screen', args: { screen: 'finance', range: 'last-month' } }] },
  ]);
  const local = await agent.send('Open engagements');
  assert.equal(local.stats.local, true);
  await agent.send('show me the finance dashboard for last month');
  await agent.send('go to custom dashboards');
  assert.equal(requests.length, 0);
  assert.deepEqual(log.opened, [{ screen: 'engagements' }, { screen: 'finance', range: 'last-month' }, { screen: 'custom' }]);
  const reply = await agent.send('take me to where my spending is, last month');
  assert.equal(requests.length, 1, 'one call; the screen opens without a second one');
  assert.deepEqual(log.opened.at(-1), { screen: 'finance', range: 'last-month' });
  assert.match(reply.notes.join(' '), /Opened Finance \(last month\)/);
  assert.equal(matchLocal('open the gym session from yesterday please', TODAY), undefined);
  assert.deepEqual(matchLocal('show daily for yesterday', TODAY), { kind: 'open', request: { screen: 'daily', date: YESTERDAY } });
});

test('an app with fewer screens is offered only its own, and replies never claim more than opened', async () => {
  const screens = { daily: { date: true }, engagements: { range: true, engagement: true }, commitments: {}, finance: { range: true } };
  const { agent, log, requests } = setup([
    { calls: [{ name: 'open_screen', args: { screen: 'commitments', range: 'this-month' } }] },
    { calls: [{ name: 'open_screen', args: { screen: 'practice' } }] },
    { text: 'There is no practice screen here.' },
    { calls: [{ name: 'read_reference', args: { topic: 'screens' } }] },
    { text: 'Daily, engagements, commitments and finance.' },
  ], { prepare: () => {}, screens });
  // Local commands: a missing screen is said plainly, and a period the screen cannot show is left out.
  const missing = await agent.send('open practice');
  assert.deepEqual(missing.notes, ['Practice is not in this app.']);
  const trimmed = await agent.send('open commitments this month');
  assert.deepEqual(trimmed.notes, ['Opened Commitments.']);
  assert.deepEqual(log.opened.at(-1), { screen: 'commitments' });
  const daily = await agent.send('show daily for yesterday');
  assert.deepEqual(daily.notes, ['Opened Daily Assessment for Wednesday 2026-12-16.']);
  assert.equal(requests.length, 0);
  // The model's tool lists only these screens, and its calls are trimmed the same way.
  const viaModel = await agent.send('can you pull up my commitments for this month?');
  const tool = requests[0].tools.find(item => item.function.name === 'open_screen');
  assert.deepEqual(tool.function.parameters.properties.screen.enum, ['daily', 'engagements', 'commitments', 'finance']);
  assert.doesNotMatch(tool.function.description, /practice|custom|imports/);
  assert.match(viaModel.notes.join(' '), /^Opened Commitments\.$/);
  assert.deepEqual(log.opened.at(-1), { screen: 'commitments' });
  const refused = await agent.send('could you get me to the practice page?');
  assert.equal(refused.text, 'There is no practice screen here.');
  assert.match(JSON.stringify(requests[2].messages.at(-1)), /did NOT run.*must be one of .*daily.*engagements.*commitments.*finance.*got .*practice/);
  await agent.send('what screens are there?');
  const reference = JSON.stringify(requests[4].messages.at(-1));
  assert.match(reference, /finance: finance dashboard; takes range/);
  assert.doesNotMatch(reference, /practice|custom|calendar/);
});

test('tools the app cannot carry out are not offered', async () => {
  const { agent, requests } = setup([{ text: 'Hello.' }], { noSql: true, noDashboards: true, noAdmin: true });
  await agent.send('hi there coach');
  const names = requests[0].tools.map(item => item.function.name);
  for (const name of ['query_data', 'show_dashboard', 'remember_alias', 'create_item']) assert.ok(!names.includes(name), name);
  assert.ok(names.includes('log_session') && names.includes('open_screen'));
});

test('a missing fact goes back to the model, which asks the person', async () => {
  const { db, agent, requests } = setup([
    { calls: [{ name: 'log_session', args: { engagement: 'reading', duration: '45 min', date: 'yesterday' } }] },
    { text: 'When did you start reading yesterday?' },
  ]);
  const reply = await agent.send('read for 45 minutes yesterday');
  assert.equal(requests.length, 2);
  assert.equal(reply.text, 'When did you start reading yesterday?');
  assert.equal(rows(db, YESTERDAY, 'Sessions').length, 0);
  const toolMessage = requests[1].messages.find(message => message.role === 'tool');
  assert.match(toolMessage.content, /did NOT run: only a duration was given/);
});

test('calls written as text, DSML or JSON are recovered; leaked markup is retried once', async () => {
  const { db, agent, requests } = setup([
    { text: 'Sure! <tool_call>{"name": "log_meal", "arguments": {"food": "oats", "grams": 80, "meal": "breakfast"}}</tool_call>' },
    { text: '<｜DSML｜function_calls>\n<｜DSML｜invoke name="log_meal">\n<｜DSML｜parameter name="food" string="true">rice</｜DSML｜parameter>\n<｜DSML｜parameter name="grams" string="false">150</｜DSML｜parameter>\n<｜DSML｜parameter name="meal" string="true">dinner</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜function_calls>' },
    { text: '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>' },
    { calls: [{ name: 'log_meal', args: { food: 'chicken breast', grams: 100, meal: 'dinner' } }] },
  ]);
  await agent.send('80g oats for breakfast');
  await agent.send('150g rice for dinner');
  const third = await agent.send('100g chicken for dinner');
  assert.equal(third.error, undefined);
  assert.equal(requests.length, 4, 'the garbled reply was retried once');
  assert.deepEqual(rows(db, TODAY, 'Breakfast'), ['Oats | 80']);
  assert.deepEqual(rows(db, TODAY, 'Dinner'), ['Rice | 150', 'Chicken breast | 100']);
  // Calls recovered from text are kept as plain text in the history, not as unanswerable call ids.
  const history = requests[3].messages;
  assert.ok(history.every(message => message.role !== 'tool' || history.some(other => other.tool_calls?.some(call => call.id === message.tool_call_id))));
});

test('busy servers and dropped connections are retried; other errors are explained', async () => {
  const { agent, requests } = setup([
    { http: 503 }, { network: true },
    { calls: [{ name: 'open_screen', args: { screen: 'nutrition' } }] },
    { http: 401, body: '{"error":{"message":"Authentication Fails"}}' },
  ]);
  const ok = await agent.send('show what I ate');
  assert.equal(ok.error, undefined);
  assert.equal(requests.length, 3);
  const failed = await agent.send('show what I ate again');
  assert.match(failed.error, /key/i);
  assert.equal(agent.history.at(-1).role, 'assistant', 'a failed request leaves no dangling message');
});

test('repeated writes are refused within a reply and against the draft', async () => {
  const { db, agent } = setup([
    { calls: [{ name: 'log_meal', args: { food: 'oats', grams: 50, meal: 'breakfast' } }, { name: 'log_meal', args: { food: 'oats', grams: 50, meal: 'breakfast' } }] },
    { calls: [{ name: 'log_meal', args: { food: 'oats', grams: 50, meal: 'breakfast' } }] },
  ]);
  await agent.send('50g oats for breakfast');
  assert.deepEqual(rows(db, TODAY, 'Breakfast'), ['Oats | 50']);
  const again = await agent.send('50g oats for breakfast');
  assert.match(again.notes.join(' '), /Already logged/);
  assert.deepEqual(rows(db, TODAY, 'Breakfast'), ['Oats | 50']);
});

test('three steps of invalid calls end the reply; six steps is the ceiling', async () => {
  const bad = { calls: [{ name: 'delete_everything', args: {} }] };
  const { agent, requests } = setup([bad, bad, bad]);
  const reply = await agent.send('do something');
  assert.equal(requests.length, 3);
  assert.match(reply.error, /could not form a valid request/);
  const loop = { calls: [{ name: 'get_day', args: { date: 'today' } }] };
  const second = setup([loop, loop, loop, loop, loop, loop, loop]);
  const capped = await second.agent.send('look at today forever');
  assert.equal(second.requests.length, 6);
  assert.match(capped.notes.join(' '), /Stopped after 6 steps/);
});

test('removing an entry always asks first', async () => {
  const { db, agent } = setup([
    { calls: [{ name: 'log_meal', args: { food: 'rice', grams: 120, meal: 'dinner' } }] },
    { calls: [{ name: 'remove_entry', args: { section: 'meals', match: 'rice' } }] },
  ]);
  await agent.send('120g rice for dinner');
  const reply = await agent.send('remove the rice');
  assert.equal(rows(db, TODAY, 'Dinner').length, 1, 'nothing is removed before the person confirms');
  await agent.choose(reply.cards[0], reply.cards[0].options[0]);
  assert.equal(rows(db, TODAY, 'Dinner').length, 0);
});

test('asking the data runs one read-only query, then answers', async () => {
  const { db, agent, requests } = setup([
    { calls: [{ name: 'query_data', args: { sql: 'DELETE FROM sessions' } }] },
    { calls: [{ name: 'query_data', args: { sql: "SELECT COUNT(*) AS sessions FROM sessions WHERE date >= '2026-12-01'" } }] },
    { text: 'You logged 1 session this month.' },
  ], { prepare: db => {
    saveDailySnippetBatch(db, '2026-12-10', TODAY, [{ section: 'Sessions', lines: ['10:00-11:00 | Thesis |'] }]);
    validateDailyDraft(db, '2026-12-10', TODAY, thresholds);
  } });
  const reply = await agent.send('how many sessions this month?');
  assert.equal(reply.text, 'You logged 1 session this month.');
  assert.equal(requests.length, 3);
  assert.match(requests[1].messages.at(-1).content, /one SELECT/);
  assert.match(requests[2].messages.at(-1).content, /^sessions\n1\n\(1 rows\)$/);
  assert.equal(queryRows(db, 'SELECT COUNT(*) AS n FROM sessions')[0].n, 1);
});

test('custom dashboards render through the host and report errors back to the model', async () => {
  const { agent, log } = setup([
    { calls: [{ name: 'show_dashboard', args: { code: 'SELECT 1' } }] },
    { calls: [{ name: 'show_dashboard', args: { code: 'type: line\n---\nSELECT date, 1 AS value FROM sessions' } }] },
  ]);
  const reply = await agent.send('graph my sessions');
  assert.equal(log.dashboards.length, 2);
  assert.deepEqual(log.opened.at(-1), { screen: 'custom' });
  assert.match(reply.notes.join(' '), /Opened Custom dashboards/);
});

test('Claude-style streams round trip with thinking signatures and grouped tool results', async () => {
  const { db, agent, requests } = setup([
    { calls: [{ name: 'log_session', args: { engagement: 'thesis', start: '9', end: '10:30' } }, { name: 'log_meal', args: { food: 'oats', grams: 60, meal: 'breakfast' } }] },
    { text: 'Done.' },
  ], { dialect: 'anthropic' });
  await agent.send('thesis 9 to 10:30 and 60g oats');
  assert.deepEqual(rows(db, TODAY, 'Sessions'), ['09:00-10:30 | Thesis |']);
  await agent.send('thanks');
  const body = requests[1];
  assert.equal(body.temperature, undefined);
  const assistant = body.messages.find(message => message.role === 'assistant' && Array.isArray(message.content));
  assert.equal(assistant.content[0].type, 'thinking');
  assert.equal(assistant.content[0].signature, 'sig-1');
  const results = body.messages.find(message => message.role === 'user' && Array.isArray(message.content) && message.content[0]?.type === 'tool_result');
  assert.equal(results.content.length, 2, 'both results in one message');
  assert.match(results.content[0].content, /Saved to the draft/);
});

test('doses convert to the medication\'s unit, or ask', () => {
  assert.deepEqual(doseIn('mg', '400'), { value: 400 });
  assert.deepEqual(doseIn('mg', '400 mg'), { value: 400 });
  assert.deepEqual(doseIn('mg', '2 x 200mg'), { value: 400 });
  assert.deepEqual(doseIn('mg', '0.4 g'), { value: 400, said: '0.4 g' });
  assert.deepEqual(doseIn('tablet', 'two tablets'), { value: 2 });
  assert.deepEqual(doseIn('IU', '1000 iu'), { value: 1000 });
  assert.match(doseIn('mg', '2 tablets').error, /Ask the person for the dose in mg/);
  assert.match(doseIn('mg', 'some').error, /not a dose/);
});
