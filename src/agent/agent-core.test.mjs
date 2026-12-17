import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
const { parseLooseJson, findJsonValues, unwrapEncoded } = await import('./loose-json.ts');
const { extractToolCalls, hasToolMarkup, normalizeToolName, suggestToolName } = await import('./tool-text.ts');
const { buildRequest, defaultConfig, strictSchema, Accumulator, endpoint } = await import('./providers.ts');
const { coerceObject, closest } = await import('./schema.ts');
const { resolveDate, resolveTime, resolveSpan, resolveDuration } = await import('./when.ts');
const { resolveName, rankNames } = await import('./match.ts');
const { McpServer, text } = await import('./mcp.ts');

test('loose JSON accepts what cheap models write', () => {
  assert.deepEqual(parseLooseJson("{'a': 1, b: True, c: None,}"), { a: 1, b: true, c: null });
  assert.deepEqual(parseLooseJson('```json\n{"x": "he said "hi" today"}\n```'), { x: 'he said "hi" today' });
  assert.deepEqual(parseLooseJson("{\"note\": 'don't stop'}"), { note: "don't stop" });
  assert.deepEqual(parseLooseJson('{"a": [1, 2,'), { a: [1, 2] });
  assert.deepEqual(parseLooseJson('{"start": 11:00, "end": 3pm, "n": -5.5e1}'), { start: '11:00', end: '3pm', n: -55 });
  assert.deepEqual(parseLooseJson('{a: 1 /* why */, // note\n b: 2}'), { a: 1, b: 2 });
  assert.deepEqual(parseLooseJson('{“a”: “b”}'), { a: 'b' });
  assert.deepEqual(parseLooseJson('Sure! Here: {"a": {"b": [true, false]}} done'), { a: { b: [true, false] } });
  assert.deepEqual(unwrapEncoded('{"a":1}'), { a: 1 });
  assert.deepEqual(findJsonValues('x {"a":1} y [2] z').map(item => item.value), [{ a: 1 }, [2]]);
  assert.equal(parseLooseJson('no json here'), 'no json here');
  assert.throws(() => parseLooseJson('   '));
});

const TOOLS = ['log_session', 'open_screen', 'find'];

test('tool calls leaked into reply text are recovered', () => {
  const v31 = '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>log_session<｜tool▁sep｜>{"engagement":"Acme","start":"11:00"}<｜tool▁call▁end｜><｜tool▁call▁begin｜>open_screen<｜tool▁sep｜>{"screen":"daily"}<｜tool▁call▁end｜><｜tool▁calls▁end｜>';
  assert.deepEqual(extractToolCalls(v31, TOOLS), {
    calls: [{ name: 'log_session', args: { engagement: 'Acme', start: '11:00' } }, { name: 'open_screen', args: { screen: 'daily' } }], text: '',
  });
  const v3 = 'Done.<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>log_session\n```json\n{"engagement": "Acme"}\n```<｜tool▁call▁end｜><｜tool▁calls▁end｜>';
  assert.deepEqual(extractToolCalls(v3, TOOLS), { calls: [{ name: 'log_session', args: { engagement: 'Acme' } }], text: 'Done.' });
  assert.deepEqual(extractToolCalls('Sure.<tool_call>\n{"name": "open_screen", "arguments": {"screen": "calendar"}}\n</tool_call>', TOOLS),
    { calls: [{ name: 'open_screen', args: { screen: 'calendar' } }], text: 'Sure.' });
  assert.deepEqual(extractToolCalls('<tool_call>\n<function=log_session>\n<parameter=engagement>\nAcme Corp\n</parameter>\n<parameter=minutes>\n90\n</parameter>\n</function>\n</tool_call>', TOOLS),
    { calls: [{ name: 'log_session', args: { engagement: 'Acme Corp', minutes: 90 } }], text: '' });
  assert.deepEqual(extractToolCalls('[TOOL_CALLS][{"name":"open_screen","arguments":{"screen":"finance"}}]', TOOLS).calls,
    [{ name: 'open_screen', args: { screen: 'finance' } }]);
  assert.deepEqual(extractToolCalls('[TOOL_CALLS]open_screen[ARGS]{"screen":"finance"}', TOOLS).calls, [{ name: 'open_screen', args: { screen: 'finance' } }]);
  assert.deepEqual(extractToolCalls('I will: {"name": "functions.open_screen", "arguments": {"screen": "finance"}}', TOOLS),
    { calls: [{ name: 'open_screen', args: { screen: 'finance' } }], text: 'I will:' });
  assert.deepEqual(extractToolCalls('Your data: {"name": "Acme", "hours": 4}', TOOLS).calls, []);
  assert.deepEqual(extractToolCalls('<think>plan it</think>Hello there', TOOLS), { calls: [], text: 'Hello there' });
  // DeepSeek V3.2 and V4 DSML, including the degraded <||DSML||…> spelling.
  const dsml = 'OK <｜DSML｜tool_calls>\n<｜DSML｜invoke name="log_session">\n<｜DSML｜parameter name="engagement" string="true">Acme 12</｜DSML｜parameter>\n<｜DSML｜parameter name="minutes" string="false">90</｜DSML｜parameter>\n</｜DSML｜invoke>\n<｜DSML｜invoke name="open_screen">\n<｜DSML｜parameter name="screen" string="true">daily</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜tool_calls>';
  assert.deepEqual(extractToolCalls(dsml, TOOLS), {
    calls: [{ name: 'log_session', args: { engagement: 'Acme 12', minutes: 90 } }, { name: 'open_screen', args: { screen: 'daily' } }], text: 'OK',
  });
  assert.deepEqual(extractToolCalls('<||DSML||function_calls><||DSML||invoke name="find"><||DSML||parameter name="q">x</||DSML||parameter></||DSML||invoke></||DSML||function_calls>', TOOLS).calls,
    [{ name: 'find', args: { q: 'x' } }]);
  assert.equal(hasToolMarkup('<｜DSML｜tool_calls> broken'), true);
  assert.equal(hasToolMarkup('Logged 4 hours.'), false);
  assert.equal(normalizeToolName('LogSessionTool', TOOLS), 'log_session');
  assert.equal(normalizeToolName('log-session"', TOOLS), 'log_session');
  assert.equal(suggestToolName('session_log', TOOLS), 'log_session');
  assert.equal(suggestToolName('remove_everything', TOOLS), undefined);
});

test('provider requests and streamed replies', () => {
  const tools = [{ name: 'log_session', description: 'Log', parameters: { type: 'object', properties: { engagement: { type: 'string' }, note: { type: 'string' } }, required: ['engagement'] } }];
  const turns = [
    { role: 'user', text: 'work 11-3' },
    { role: 'assistant', text: '', calls: [{ id: 'a', name: 'log_session', args: '{"engagement":"Acme"}' }], raw: { role: 'assistant', content: null, reasoning_content: 'hmm', tool_calls: [{ id: 'a', type: 'function', function: { name: 'log_session', arguments: '{"engagement":"Acme"}' } }] }, dialect: 'openai' },
    { role: 'tool', callId: 'a', text: 'Logged.' },
  ];
  const deepseek = JSON.parse(buildRequest(defaultConfig('deepseek'), { system: 'S', turns, tools, maxTokens: 900, stream: true }).body);
  assert.equal(endpoint(defaultConfig('deepseek')), 'https://api.deepseek.com/chat/completions');
  assert.deepEqual(deepseek.thinking, { type: 'disabled' });
  assert.equal(deepseek.messages[0].role, 'system');
  assert.equal(deepseek.messages[2].reasoning_content, 'hmm');
  assert.equal(deepseek.temperature, 0);
  assert.deepEqual(deepseek.stream_options, { include_usage: true });
  const openai = JSON.parse(buildRequest(defaultConfig('openai'), { system: 'S', turns, tools, maxTokens: 900, stream: false }).body);
  assert.equal(openai.messages[2].reasoning_content, undefined, 'reasoning is only echoed where required');
  assert.equal(openai.max_completion_tokens, 900);
  assert.equal(openai.temperature, undefined);
  assert.equal(buildRequest({ ...defaultConfig('deepseek'), strict: true }, { system: 'S', turns, tools, maxTokens: 900, stream: false }).url, 'https://api.deepseek.com/beta/chat/completions');
  assert.deepEqual(strictSchema(tools[0].parameters), {
    type: 'object', additionalProperties: false, required: ['engagement', 'note'],
    properties: { engagement: { type: 'string' }, note: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
  });
  const claude = buildRequest(defaultConfig('anthropic'), { system: 'S', turns, tools, maxTokens: 900, stream: true });
  const body = JSON.parse(claude.body);
  assert.equal(claude.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(body.temperature, undefined);
  assert.deepEqual(body.output_config, { effort: 'low' });
  assert.equal(body.system[0].cache_control.type, 'ephemeral');
  assert.deepEqual(body.messages[1].content, [{ type: 'tool_use', id: 'a', name: 'log_session', input: { engagement: 'Acme' } }]);
  assert.deepEqual(body.messages[2], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'Logged.' }] });

  // OpenAI-style deltas, including a server that reuses index 0 for a second parallel call.
  const openStream = new Accumulator('openai');
  for (const chunk of [
    { choices: [{ delta: { content: 'On it' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'log_session', arguments: '{"engage' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ment":"A"}' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c2', function: { name: 'open_screen', arguments: '{}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 64 } },
  ]) openStream.push(JSON.stringify(chunk));
  openStream.push('[DONE]');
  const done = openStream.result();
  assert.deepEqual(done.calls.map(call => [call.id, call.name, call.args]), [['c1', 'log_session', '{"engagement":"A"}'], ['c2', 'open_screen', '{}']]);
  assert.deepEqual([done.text, done.finish, done.usage.cached], ['On it', 'tool_calls', 64]);

  // Anthropic events; thinking blocks are kept for the next request.
  const claudeStream = new Accumulator('anthropic');
  for (const event of [
    { type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't1', name: 'log_session', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"engagement":' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"B"}' } },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 12 } },
  ]) claudeStream.push(JSON.stringify(event));
  const message = claudeStream.result();
  assert.deepEqual(message.calls, [{ id: 't1', name: 'log_session', args: '{"engagement":"B"}' }]);
  assert.deepEqual(message.raw, [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'tool_use', id: 't1', name: 'log_session', input: { engagement: 'B' } }]);
  assert.deepEqual([message.finish, message.usage.input, message.usage.cached, message.usage.output], ['tool_use', 100, 90, 12]);
});

test('tool arguments are repaired or reported in one message', () => {
  const schema = {
    type: 'object', additionalProperties: false, required: ['screen'],
    properties: {
      screen: { type: 'string', enum: ['daily', 'calendar', 'engagements', 'finance'], description: 'Which screen' },
      count: { type: 'integer' }, flag: { type: 'boolean' }, tags: { type: 'array', items: { type: 'string' } },
    },
  };
  assert.deepEqual(coerceObject(schema, { Screen: 'Engagement', count: '3', flag: 'yes', tags: 'a, b' }).value,
    { screen: 'engagements', count: 3, flag: true, tags: ['a', 'b'] });
  assert.deepEqual(coerceObject(schema, '{"arguments": {"screen": "calender"}}').value, { screen: 'calendar' });
  assert.deepEqual(coerceObject(schema, { scren: 'finance' }).value, { screen: 'finance' });
  const bad = coerceObject(schema, { screen: 'nowhere', extra: 1, count: 'many' });
  assert.equal(bad.problems.length, 3);
  assert.match(bad.problems.join(' '), /one of "daily"/);
  assert.match(coerceObject(schema, {}).problems[0], /Missing "screen" \(Which screen\)/);
  assert.equal(closest('Fin', ['daily', 'finance']), 'finance');
  assert.equal(closest('xyz', ['daily', 'finance']), undefined);
});

test('dates, times and spans are resolved without the model', () => {
  const today = '2026-12-17'; // a Thursday
  const date = phrase => resolveDate(phrase, today).value;
  assert.equal(date('yesterday'), '2026-12-16');
  assert.equal(date('Tuesday'), '2026-12-15');
  assert.equal(date('last tuesday'), '2026-12-15');
  assert.equal(date('thursday'), '2026-12-17');
  assert.equal(date('last thursday'), '2026-12-10');
  assert.equal(date('next monday'), '2026-12-21');
  assert.equal(date('15 Dec'), '2026-12-15');
  assert.equal(date('December 15th'), '2026-12-15');
  assert.equal(date('jan 5'), '2026-01-05');
  assert.equal(date('3 days ago'), '2026-12-14');
  assert.equal(date('a week ago'), '2026-12-10');
  assert.equal(date('2026-02-30'), undefined);
  assert.equal(date('۲۰۲۶-۱۲-۰۱'), '2026-12-01');
  assert.equal(resolveTime('3 p.m.').value.minutes, 900);
  assert.equal(resolveTime('noon').value.minutes, 720);
  assert.equal(resolveTime('half past 3pm').value.minutes, 930);
  assert.equal(resolveDuration('1h30').value, 90);
  assert.equal(resolveDuration('an hour and a half').value, 90);
  assert.equal(resolveDuration('45 mins').value, 45);
  const span = input => { const r = resolveSpan(input); return r.value ? `${r.value.start}-${r.value.end}` : r.error; };
  assert.equal(span({ start: '11 a.m.', end: '3 p.m.' }), '11:00-15:00');
  assert.equal(span({ start: '11', end: '3' }), '11:00-15:00');
  assert.equal(span({ start: '2', end: '4' }), '14:00-16:00');
  assert.equal(span({ start: '9', duration: '2h' }), '09:00-11:00');
  assert.equal(span({ start: '3', duration: '1 hour' }), '15:00-16:00');
  assert.equal(span({ end: '5pm', duration: '90 min' }), '15:30-17:00');
  assert.equal(span({ start: '10', end: '2' }), '10:00-14:00');
  assert.equal(span({ start: '8pm', end: '10' }), '20:00-22:00');
  assert.equal(span({ start: '22:00', end: 'midnight' }), '22:00-23:59');
  assert.equal(span({ start: '2am', end: '4am' }), '02:00-04:00');
  assert.match(span({ start: '23:00', end: '01:00' }), /cross midnight/);
  assert.match(span({ start: '11:00' }), /Give a start and an end/);
});

test('names resolve to one record, a short list, or suggestions', () => {
  const items = [
    { id: 1, name: 'Acme Corp', aliases: ['day job', 'work'] }, { id: 2, name: 'Reading', uses: 40 },
    { id: 3, name: 'Squat Program' }, { id: 4, name: 'Acme Side Project' }, { id: 5, name: 'Machine Learning Course' },
  ];
  const one = phrase => { const r = resolveName(phrase, items); return r.kind === 'one' ? r.match.item.id : r.kind; };
  assert.equal(one('my day job'), 1);
  assert.equal(one('Reading'), 2);
  assert.equal(one('readng'), 2);
  assert.equal(one('squats'), 3);
  assert.equal(one('acme'), 'ambiguous');
  assert.equal(one('acme corp job'), 1);
  assert.equal(one('ML course'), 5);
  assert.equal(one('gardening'), 'none');
  assert.equal(rankNames('acme', items)[0].via, 'prefix');
});

test('the in-process MCP server speaks JSON-RPC and repairs arguments', async () => {
  const server = new McpServer({ name: 'eh', version: '1' }, [{
    name: 'echo', title: 'Echo', description: 'Echoes', annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', additionalProperties: false, properties: { word: { type: 'string' } }, required: ['word'] },
    synonyms: { text: 'word' },
    run: args => ({ result: text(`said ${args.word}`) }),
  }], [{ uri: 'eh://guide', name: 'guide', mimeType: 'text/markdown', read: () => '# Guide' }]);
  const init = await server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, null);
  assert.equal(init.result.protocolVersion, '2025-11-25');
  assert.equal((await server.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, null)).result.tools[0].name, 'echo');
  assert.deepEqual((await server.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'echo', arguments: { Text: 'hi' } } }, null)).result,
    { content: [{ type: 'text', text: 'said hi' }] });
  assert.equal((await server.handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'echo', arguments: {} } }, null)).result.isError, true);
  assert.equal((await server.handle({ jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'eh://guide' } }, null)).result.contents[0].text, '# Guide');
  assert.equal(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, null), null);
  assert.match((await server.callTool('nope', {}, null)).result.content[0].text, /no tool named "nope".*Available tools: echo/);
  // Re-spellings run; near misses only get a hint.
  assert.equal((await server.callTool('functions.Echo_tool', { word: 'x' }, null)).name, 'echo');
  assert.match((await server.callTool('ecko', { word: 'x' }, null)).result.content[0].text, /Did you mean echo\?/);
  // MCP 2026-07-28: discovery, resultType and cache hints; unknown tools are protocol errors.
  const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' };
  const discover = await server.handle({ jsonrpc: '2.0', id: 6, method: 'server/discover', params: { _meta: meta } }, null);
  assert.deepEqual([discover.result.resultType, discover.result.supportedVersions[0], discover.result.cacheScope], ['complete', '2026-07-28', 'private']);
  const listed = await server.handle({ jsonrpc: '2.0', id: 7, method: 'tools/list', params: { _meta: meta } }, null);
  assert.equal(listed.result.resultType, 'complete');
  assert.equal(typeof listed.result.ttlMs, 'number');
  assert.equal((await server.handle({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { _meta: meta, name: 'nope' } }, null)).error.code, -32602);
  assert.equal((await server.handle({ jsonrpc: '2.0', id: 9, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '1999-01-01' } } }, null)).error.code, -32602);
});
