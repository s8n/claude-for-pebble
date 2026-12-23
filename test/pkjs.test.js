const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, reply, plain, sse, streamBlock, streamStart, streamEnd } = require('./helpers');

const KEY = { api_key: 'sk-secret', settings_version: '2' };

test('sends a question and returns the reply with its ID', () => {
  const app = startApp(KEY);
  const request = app.ask('Hi', true);
  assert.equal(request.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(request.body.model, 'claude-haiku-5-5');
  assert.deepEqual(request.body.output_config, { effort: 'low' });
  assert.equal(request.headers['anthropic-beta'], undefined);
  assert.equal(request.body.tools, undefined);
  request.respond(200, { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Hello' }] });
  assert.deepEqual(plain(app.sent), [{ REQUEST_ID: 101, RESPONSE_TEXT: 'Hello' }]);
});

test('long conversations start with the user and keep the newest question', () => {
  const app = startApp(KEY);
  for (let i = 0; i < 30; i++) {
    const { messages } = app.ask(`Question ${i}`, i === 0).body;
    assert.equal(messages[0].role, 'user');
    messages.forEach((message, j) => assert.equal(message.role, j % 2 ? 'assistant' : 'user'));
    assert.equal(messages.at(-1).content, `Question ${i}`);
    assert.ok(messages.length <= 21);
    app.requests.at(-1).respond(200, reply(`Answer ${i}`));
  }
});

test('text that looks like the old role markers is sent as is', () => {
  const app = startApp(KEY);
  assert.deepEqual(plain(app.ask('what does [A] mean', true).body.messages), [{ role: 'user', content: 'what does [A] mean' }]);
});

test('a new chat forgets the old one and cancels its request', () => {
  const app = startApp(KEY);
  app.ask('One', true).respond(200, reply('1'));
  const abandoned = app.ask('Two');
  const request = app.ask('Three', true);
  assert.ok(abandoned.aborted);
  assert.equal(request.body.messages.length, 1);
  abandoned.respond(200, reply('late'));
  assert.equal(app.sent.length, 1);
});

test('tells Claude about a question that failed, once', () => {
  const app = startApp(KEY);
  app.ask('One', true).respond(500, '<html>');
  assert.equal(app.lastSent().RESPONSE_TEXT, 'Error 500');
  const retry = app.ask('Try again');
  assert.equal(retry.body.messages.length, 1);
  assert.match(retry.body.messages[0].content, /^One\n\n\[App note: .*"Error 500"\]\n\nTry again$/);
  retry.respond(200, reply('1'));
  assert.equal(app.ask('Two').body.messages.at(-1).content, 'Two');
  assert.deepEqual(plain(app.ask('New', true).body.messages), [{ role: 'user', content: 'New' }]);
});

test('warns Claude when a failed question may have changed something', () => {
  const app = startApp({ ...KEY, ...TODONT });
  app.ask('Add milk', true).onerror();
  assert.match(app.ask('Try again').body.messages[0].content, /may already have made changes/);

  // Known to have run before the turn failed
  app.ask('Add milk', true).respond(200, { stop_reason: 'pause_turn', content: TOOL_TURN.slice(0, 5) });
  app.requests.at(-1).onerror();
  const { messages } = app.ask('Try again').body;
  assert.deepEqual(plain(messages.slice(0, 2)), [
    { role: 'user', content: 'Add milk' },
    { role: 'assistant', content: TOOL_TURN.slice(2, 5) },
  ]);
  assert.match(messages[2].content, /^\[App note: .*may already have made changes.*\n\nTry again$/);
  assert.equal(messages.length, 3);
});

test('forgets questions that the API rejects or refuses', () => {
  const app = startApp(KEY);
  app.ask('One', true).respond(200, reply('1'));
  app.ask('Bad').respond(400, '{}');
  app.ask('Worse').respond(200, { stop_reason: 'refusal', content: [] });
  assert.deepEqual(plain(app.ask('Two').body.messages.map((m) => m.content)), ['One', '1', 'Two']);
});

test('keeps starting with the user when a failure follows a long conversation', () => {
  const app = startApp(KEY);
  for (let i = 0; i < 10; i++) app.ask(`Q${i}`, i === 0).respond(200, reply(`A${i}`));
  app.ask('Fails').onerror();
  const { messages } = app.ask('Again').body;
  assert.ok(messages.length <= 21);
  messages.forEach((m, i) => assert.equal(m.role, i % 2 ? 'assistant' : 'user'));
});

test('tries again when the API is busy, unless tools may have run', () => {
  const app = startApp(KEY);
  app.ask('Hi', true).respond(529, '{}', { 'retry-after': '3' });
  assert.equal(app.sent.length, 0);
  let [timer] = app.timers.values();
  assert.equal(timer.delay, 3000);
  timer.callback();
  assert.equal(app.requests.length, 2);
  app.requests.at(-1).respond(200, reply('Hello'));
  assert.equal(app.lastSent().RESPONSE_TEXT, 'Hello');
  assert.equal(app.timers.size, 0);

  for (const headers of [{ 'retry-after': '60' }, { 'x-should-retry': 'false' }]) {
    app.ask('Hi', true).respond(429, '{}', headers);
    assert.match(app.lastSent().RESPONSE_TEXT, /Too many requests/);
  }

  const withTools = startApp({ ...KEY, ...TODONT });
  withTools.ask('Add milk', true).respond(529, '{}');
  assert.match(withTools.lastSent().RESPONSE_TEXT, /busy/);
  withTools.ask('Add milk', true).respond(429, '{}');
  assert.equal(withTools.timers.size, 1);
});

test('gives the date, and asks to look things up only if it can', () => {
  const custom = { ...KEY, system_message: 'Be nice.' };
  const today = `Be nice.\n\nToday is ${new Date().toDateString()}.`;
  assert.equal(startApp(custom).ask('Hi', true).body.system, today);
  const searching = startApp({ ...custom, web_search_enabled: 'true' }).ask('Hi', true).body.system;
  assert.ok(searching.startsWith(today) && /Search for anything/.test(searching));
});

test('caches prompts on the Claude API only', () => {
  assert.deepEqual(plain(startApp(KEY).ask('Hi', true).body.cache_control), { type: 'ephemeral' });
  assert.equal(startApp({ ...KEY, base_url: 'https://proxy.example/v1/messages' }).ask('Hi', true).body.cache_control, undefined);
});

test('sends back the tools a server listed', () => {
  const app = startApp({ ...KEY, ...TODONT });
  const content = [{ type: 'mcp_tool_listing', mcp_server_name: 'todont', tools: [] }, { type: 'text', text: 'Hi.' }];
  app.ask('Hi', true).respond(200, reply('', { content }));
  assert.equal(app.lastSent().RESPONSE_TEXT, 'Hi.');
  assert.deepEqual(plain(app.ask('Two').body.messages[1].content), content);
});

test('explains problems', () => {
  const app = startApp(KEY);
  const after = (respond) => { respond(app.ask('Hi', true)); return app.lastSent().RESPONSE_TEXT; };
  assert.match(after((r) => r.respond(401, '{}')), /API key was rejected/);
  assert.match(after((r) => r.respond(429, '{}', { 'x-should-retry': 'false' })), /Too many requests/);
  assert.match(after((r) => r.respond(529, '{}', { 'x-should-retry': 'false' })), /busy/);
  assert.equal(after((r) => r.respond(400, { error: { message: 'bad model' } })), 'Error 400: bad model');
  assert.match(after((r) => r.respond(200, 'nope')), /couldn't be read/);
  assert.match(after((r) => r.onerror()), /Network error/);
  assert.match(after((r) => r.respond(200, { stop_reason: 'refusal', content: [] })), /can't help/);
  assert.match(after((r) => r.respond(200, { stop_reason: 'max_tokens', content: [{ type: 'thinking' }] })), /ran out of room/);
  assert.equal(after((r) => r.respond(200, reply('Cut', { stop_reason: 'max_tokens' }))), 'Cut…');
});

test('gives up on stalled requests without relying on XMLHttpRequest timeouts', () => {
  for (const [extra, delay] of [[{}, 45000], [{ web_search_enabled: 'true' }, 120000]]) {
    const app = startApp({ ...KEY, ...extra });
    const request = app.ask('Hi', true);
    const [timer] = app.timers.values();
    assert.ok(timer.delay <= delay && timer.delay > delay - 1000);
    timer.callback();
    assert.match(app.lastSent().RESPONSE_TEXT, /too long/);
    assert.ok(request.aborted);
    request.respond(200, reply('late'));
    assert.equal(app.sent.length, 1);
  }
});

test('leaves no timer running after a reply, an error or a new chat', () => {
  const app = startApp(KEY);
  app.ask('One', true).respond(200, reply('1'));
  assert.equal(app.timers.size, 0);
  app.ask('Two').onerror();
  assert.equal(app.timers.size, 0);
  app.ask('Three');
  app.ask('Four', true);
  assert.equal(app.timers.size, 1);
  app.requests.at(-1).respond(200, { stop_reason: 'pause_turn', content: [] });
  assert.equal(app.timers.size, 1);
});

test('drops a pasted "Bearer" from MCP tokens', () => {
  for (const [token, sent] of [['Bearer abc', 'abc'], [' bearer  abc', 'abc'], ['abc', 'abc'], ['Bearerabc', 'Bearerabc']]) {
    const mcp_servers = JSON.stringify([{ type: 'url', url: 'https://a.example', name: 'a', authorization_token: token }]);
    assert.equal(startApp({ ...KEY, mcp_servers }).ask('Hi', true).body.mcp_servers[0].authorization_token, sent);
  }
});

test('asks for an API key when there is none', () => {
  const app = startApp();
  app.ask('Hi', true);
  assert.equal(app.requests.length, 0);
  assert.match(app.lastSent().RESPONSE_TEXT, /No API key/);
});

test('resumes paused turns and keeps the final answer', () => {
  const app = startApp({ ...KEY, web_search_enabled: 'true' });
  const paused = [{ type: 'text', text: 'Let me look.' }, { type: 'server_tool_use', id: 't', name: 'web_search' }];
  app.ask('Weather?', true).respond(200, { stop_reason: 'pause_turn', container: { id: 'c1' }, content: paused });
  const resumed = app.requests.at(-1);
  assert.equal(app.requests.length, 2);
  assert.deepEqual(plain(resumed.body.messages.at(-1)), { role: 'assistant', content: paused });
  assert.equal(resumed.body.container, 'c1');
  resumed.respond(200, reply('', { content: [{ type: 'web_search_tool_result' }, { type: 'text', text: 'Sunny, ' }, { type: 'text', text: '20°.' }] }));
  assert.equal(app.lastSent().RESPONSE_TEXT, 'Sunny, 20°.');
  assert.deepEqual(plain(app.ask('And tomorrow?').body.messages[1]), { role: 'assistant', content: 'Sunny, 20°.' });
});

const TOOL_TURN = [
  { type: 'thinking', thinking: '', signature: 's' },
  { type: 'text', text: '' },
  { type: 'text', text: 'Let me tick that off.' },
  { type: 'mcp_tool_use', id: 't1', name: 'complete_tasks', server_name: 'todont', input: { ids: ['1'] } },
  { type: 'mcp_tool_result', tool_use_id: 't1', is_error: false, content: [{ type: 'text', text: 'ok' }] },
  { type: 'text', text: 'Done.' },
];
const TODONT = { mcp_servers: JSON.stringify([{ type: 'url', url: 'https://a.example', name: 'todont' }]) };

test('remembers tool calls and their results, without thinking or empty text', () => {
  const app = startApp({ ...KEY, ...TODONT });
  app.ask('Tick off fries', true).respond(200, reply('', { content: TOOL_TURN }));
  assert.equal(app.lastSent().RESPONSE_TEXT, 'Done.');
  assert.deepEqual(plain(app.ask('Did you?').body.messages), [
    { role: 'user', content: 'Tick off fries' },
    { role: 'assistant', content: TOOL_TURN.slice(2) },
    { role: 'user', content: 'Did you?' },
  ]);
});

test('remembers tool calls made before and after a pause as one message', () => {
  const app = startApp({ ...KEY, ...TODONT });
  app.ask('Tick off fries', true).respond(200, { stop_reason: 'pause_turn', content: TOOL_TURN.slice(0, 4) });
  // Within the turn, everything goes back unchanged
  assert.deepEqual(plain(app.requests.at(-1).body.messages[1].content), TOOL_TURN.slice(0, 4));
  app.requests.at(-1).respond(200, { stop_reason: 'end_turn', content: TOOL_TURN.slice(4) });
  const { messages } = app.ask('Did you?').body;
  assert.equal(messages.length, 3);
  assert.deepEqual(plain(messages[1].content), TOOL_TURN.slice(2));
});

test('forgets a tool call that was cut off before its result', () => {
  const app = startApp({ ...KEY, ...TODONT });
  const cutOff = { type: 'mcp_tool_use', id: 't2', name: 'x', server_name: 'todont', input: {} };
  app.ask('One', true).respond(200, { stop_reason: 'max_tokens', content: [...TOOL_TURN, cutOff] });
  assert.deepEqual(plain(app.ask('Two').body.messages[1].content), TOOL_TURN.slice(2));
});

test('continues without old tool calls when the API refuses them', () => {
  const app = startApp({ ...KEY, ...TODONT });
  app.ask('Tick off fries', true).respond(200, reply('', { content: TOOL_TURN }));
  app.ask('Thanks').respond(400, { error: { message: 'unknown server' } });
  const retry = app.requests.at(-1);
  assert.equal(app.requests.length, 3);
  assert.deepEqual(plain(retry.body.messages[1]), { role: 'assistant', content: 'Done.' });
  retry.respond(400, { error: { message: 'still bad' } });
  assert.equal(app.requests.length, 3);
  assert.match(app.lastSent().RESPONSE_TEXT, /still bad/);
});

test('forgets the oldest questions when tool results get too long', () => {
  const app = startApp({ ...KEY, ...TODONT });
  const long = TOOL_TURN.map((b) => (b.tool_use_id ? { ...b, content: [{ type: 'text', text: 'x'.repeat(90000) }] } : b));
  for (const question of ['One', 'Two', 'Three']) {
    app.ask(question, question === 'One').respond(200, reply('', { content: long }));
  }
  const { messages } = app.ask('Four').body;
  assert.deepEqual(plain(messages.filter((m) => m.role === 'user').map((m) => m.content)), ['Two', 'Three', 'Four']);
});

test('stops resuming a turn that never ends', () => {
  const app = startApp(KEY);
  app.ask('Hi', true);
  for (let i = 0; i < 5; i++) {
    app.requests.at(-1).respond(200, { stop_reason: 'pause_turn', content: [] });
  }
  assert.equal(app.requests.length, 5);
  assert.match(app.lastSent().RESPONSE_TEXT, /too many steps/);
});

test('uses features the chosen model supports', () => {
  const bodyFor = (model) => startApp({ ...KEY, model, web_search_enabled: 'true' }).ask('Hi', true).body;
  for (const [model, tool, effort] of [
    ['claude-haiku-5-5', 'web_search_20260318', true],
    ['claude-opus-5-6', 'web_search_20260318', true],
    ['claude-sonnet-4-6', 'web_search_20260318', false],
    ['claude-haiku-4-5', 'web_search_20250305', false],
    ['claude-sonnet-4-20250514', 'web_search_20250305', false],
    ['my-model', 'web_search_20250305', false],
  ]) {
    const body = bodyFor(model);
    assert.equal(body.tools[0].type, tool, model);
    assert.equal('output_config' in body, effort, model);
  }
});

test('sends MCP servers with a toolset each', () => {
  const app = startApp({
    ...KEY,
    mcp_servers: JSON.stringify([
      { type: 'url', url: 'https://a.example/mcp', name: 'a', authorization_token: 't' },
      { type: 'url', url: 'https://b.example/mcp', name: 'b', tool_configuration: { enabled: true, allowed_tools: ['x'] } },
      { type: 'url', url: 'https://c.example/mcp', name: 'c', tool_configuration: { enabled: false } },
    ]),
  });
  const { body, headers } = app.ask('Hi', true);
  assert.equal(headers['anthropic-beta'], 'mcp-client-2026-09-15');
  assert.deepEqual(plain(body.mcp_servers), [
    { type: 'url', url: 'https://a.example/mcp', name: 'a', authorization_token: 't' },
    { type: 'url', url: 'https://b.example/mcp', name: 'b' },
  ]);
  assert.deepEqual(plain(body.tools), [
    { type: 'mcp_toolset', mcp_server_name: 'a' },
    { type: 'mcp_toolset', mcp_server_name: 'b', default_config: { enabled: false }, configs: { x: { enabled: true } } },
  ]);
});

test('shortens replies to what the watch can hold', () => {
  const app = startApp(KEY);
  for (const [text, shortened] of [['a'.repeat(1023), false], ['a'.repeat(1024), true], ['😀'.repeat(400), true], ['é'.repeat(511), false]]) {
    app.ask('Hi', true).respond(200, reply(text));
    const sent = app.lastSent().RESPONSE_TEXT;
    assert.ok(Buffer.byteLength(sent) <= 1023);
    assert.equal(sent !== text, shortened);
    assert.ok(!sent.includes('\uFFFD') && Buffer.from(sent).toString() === sent);
  }
});

test('retries when the watch misses a message', () => {
  const app = startApp(KEY);
  app.failSends = 2;
  app.ask('Hi', true).respond(200, reply('Hello'));
  assert.equal(app.sent.length, 3);
  app.sent.length = 0;
  app.failSends = 10;
  app.ask('Hi', true).respond(200, reply('Hello'));
  assert.equal(app.sent.length, 3);
});

test('moves old saved defaults to the new ones, once, and keeps choices', () => {
  const app = startApp({ api_key: 'k', model: 'claude-haiku-4-5', base_url: 'https://proxy.example' });
  app.listeners.ready();
  assert.deepEqual(app.stored, { api_key: 'k', base_url: 'https://proxy.example', settings_version: '2' });
  assert.deepEqual(plain(app.lastSent()), { READY_STATUS: 1, HIDE_DISCLAIMER: 0 });
  app.stored.model = 'claude-haiku-4-5';
  app.listeners.ready();
  assert.equal(app.stored.model, 'claude-haiku-4-5');
});

test('saves settings, and ignores unreadable ones', () => {
  const app = startApp(KEY);
  const values = { api_key: 'new', system_message: '100% short', model: '' };
  app.listeners.webviewclosed({ response: JSON.stringify(values) });
  assert.equal(app.stored.system_message, '100% short');
  app.listeners.webviewclosed({ response: encodeURIComponent(JSON.stringify(values)) });
  assert.equal(app.stored.api_key, 'new');
  for (const event of [undefined, {}, { response: '' }, { response: 'CANCELLED' }, { response: '%' }]) {
    app.listeners.webviewclosed(event);
  }
  assert.equal(app.stored.api_key, 'new');
});

test('never logs secrets or conversations, nor sends settings to a server', () => {
  const app = startApp(KEY);
  app.listeners.ready();
  app.listeners.showConfiguration();
  app.listeners.webviewclosed({ response: JSON.stringify({ api_key: 'sk-secret' }) });
  app.ask('private question', true).respond(400, { error: { message: 'x' } });
  assert.doesNotMatch(app.logs.join('\n'), /sk-secret|private question/);
  assert.match(app.urls[0], /^data:text\/html/);
});

const ACTIVITY = { ...KEY, ...TODONT, show_activity: 'true' };
const activityOf = (app) => app.sent.filter((m) => m.ACTIVITY).map((m) => m.ACTIVITY);

test('shows what Claude is doing while it answers', () => {
  const app = startApp(ACTIVITY);
  const request = app.ask('Tick off fries', true);
  assert.equal(request.body.stream, true);
  request.receive(streamStart);
  // Cut in the middle of lines, as the network does
  const blocks = TOOL_TURN.map(streamBlock).join('');
  for (let i = 0; i < blocks.length; i += 37) request.receive(blocks.slice(i, i + 37));
  const seen = activityOf(app);
  assert.deepEqual(seen, ['~Thinking…', '+Thought', '+Thought\n~complete tasks', '+Thought\n+complete tasks']);
  request.receive(streamEnd('end_turn'));
  request.onload();
  assert.equal(app.lastSent().RESPONSE_TEXT, 'Done.');
  assert.equal(app.lastSent().ACTIVITY, '+Thought\n+complete tasks');
  // Put together the same as without streaming
  assert.deepEqual(plain(app.ask('Did you?').body.messages[1].content), TOOL_TURN.slice(2));
});

test('works when a stream arrives all at once, or as plain JSON', () => {
  const app = startApp(ACTIVITY);
  app.ask('Hi', true).respond(200, streamStart + TOOL_TURN.map(streamBlock).join('') + streamEnd('end_turn'));
  assert.equal(app.lastSent().RESPONSE_TEXT, 'Done.');
  assert.match(app.lastSent().ACTIVITY, /\+complete tasks/);
  app.ask('Hi', true).respond(200, reply('Plain'));
  assert.equal(app.lastSent().RESPONSE_TEXT, 'Plain');
  assert.equal('ACTIVITY' in app.lastSent(), false);
});

test('remembers the tools that ran before a stream broke off', () => {
  for (const [breakOff, message] of [
    [(r) => r.onerror(), /Network error/],
    [(r) => r.onload(), /connection to Claude was lost/],
    [(r) => { r.receive(sse([{ type: 'error', error: { type: 'overloaded_error' } }])); r.onload(); }, /busy/],
  ]) {
    const app = startApp(ACTIVITY);
    const request = app.ask('Tick off fries', true);
    request.receive(streamStart + TOOL_TURN.slice(0, 5).map(streamBlock).join(''));
    breakOff(request);
    assert.match(app.lastSent().RESPONSE_TEXT, message);
    const { messages } = app.ask('Try again').body;
    assert.deepEqual(plain(messages[1].content), TOOL_TURN.slice(2, 5));
    assert.match(messages[2].content, /may already have made changes/);
  }
});

test('says when a tool failed, gave no result or ran more than once', () => {
  const call = (id, name) => ({ type: 'mcp_tool_use', id, name, server_name: 'todont', input: {} });
  const result = (id, is_error) => ({ type: 'mcp_tool_result', tool_use_id: id, is_error, content: [] });
  const search = { type: 'server_tool_use', id: 's', name: 'web_search', input: { query: 'x' } };
  const found = { type: 'web_search_tool_result', tool_use_id: 's', content: { type: 'web_search_tool_result_error' } };
  const app = startApp(ACTIVITY);
  const request = app.ask('Hi', true);
  request.receive(streamStart + [call('1', 'add'), result('1', false), call('2', 'add'), result('2', false),
    call('3', 'add'), result('3', true), search, found, call('4', 'slow')].map(streamBlock).join(''));
  assert.equal(activityOf(app).at(-1), '+add x2\n!add\n!Web search\n~slow');
  request.onerror();
  assert.equal(app.lastSent().ACTIVITY, '+add x2\n!add\n!Web search\n!slow: no result');
});

test('sends activity one at a time, and only the latest', () => {
  const app = startApp(ACTIVITY);
  app.holdSends = true;
  const request = app.ask('Hi', true);
  request.receive(streamStart + TOOL_TURN.slice(0, 5).map(streamBlock).join(''));
  assert.deepEqual(activityOf(app), ['~Thinking…']);
  app.confirmSend();
  assert.deepEqual(activityOf(app), ['~Thinking…', '+Thought\n+complete tasks']);
});

test('does not stream or send activity unless asked to', () => {
  const app = startApp({ ...KEY, ...TODONT });
  const request = app.ask('Hi', true);
  assert.equal(request.body.stream, undefined);
  request.respond(200, reply('', { content: TOOL_TURN }));
  assert.equal('ACTIVITY' in app.lastSent(), false);
});

// The app after it was closed and opened again
const reopen = (app) => {
  const next = startApp(app.stored);
  next.listeners.ready();
  return next;
};

test('continues a conversation after the app was closed', () => {
  const app = startApp({ ...KEY, ...TODONT });
  app.ask('Tick off fries', true).respond(200, reply('', { content: TOOL_TURN }));
  assert.deepEqual(plain(reopen(app).ask('Did you?').body.messages), [
    { role: 'user', content: 'Tick off fries' },
    { role: 'assistant', content: TOOL_TURN.slice(2) },
    { role: 'user', content: 'Did you?' },
  ]);
  assert.equal(reopen(app).ask('New', true).body.messages.length, 1);
});

test('tells Claude when the app was closed before the answer', () => {
  const app = startApp({ ...KEY, ...TODONT });
  app.ask('Add milk', true);
  const { messages } = reopen(app).ask('Add milk').body;
  assert.equal(messages.length, 1);
  assert.match(messages[0].content, /^Add milk\n\n\[App note: .*interrupted.*may already have made changes.*\]\n\nAdd milk$/);
});

test('deletes conversations that are old, unreadable or erased', () => {
  const app = startApp(KEY);
  app.ask('One', true).respond(200, reply('1'));
  const saved = JSON.parse(app.stored.conversation);
  for (const conversation of [JSON.stringify({ ...saved, time: Date.now() - 61 * 60 * 1000 }), '{oops']) {
    const next = reopen({ stored: { ...app.stored, conversation } });
    assert.equal(next.stored.conversation, undefined);
    assert.equal(next.ask('Two').body.messages.length, 1);
  }
  app.listeners.webviewclosed({ response: JSON.stringify({ api_key: '' }) });
  assert.equal(app.stored.conversation, undefined);
});

test('offers to retry only when that may help', () => {
  const app = startApp(KEY);
  const canRetry = (respond) => { respond(app.ask('Hi', true)); return app.lastSent().CAN_RETRY === 1; };
  assert.ok(canRetry((r) => r.onerror()));
  assert.ok(canRetry((r) => r.respond(500, '{}')));
  assert.ok(canRetry((r) => r.respond(429, '{}', { 'x-should-retry': 'false' })));
  assert.ok(!canRetry((r) => r.respond(200, reply('Hello'))));
  assert.ok(!canRetry((r) => r.respond(401, '{}')));
  assert.ok(!canRetry((r) => r.respond(400, '{}')));
  assert.ok(!canRetry((r) => r.respond(200, { stop_reason: 'refusal', content: [] })));
});

test('tells the watch whether to hide the disclaimer', () => {
  const app = startApp(KEY);
  app.listeners.ready();
  assert.deepEqual(plain(app.lastSent()), { READY_STATUS: 1, HIDE_DISCLAIMER: 0 });
  app.listeners.webviewclosed({ response: JSON.stringify({ ...KEY, hide_disclaimer: 'true' }) });
  assert.deepEqual(plain(app.lastSent()), { READY_STATUS: 1, HIDE_DISCLAIMER: 1 });
});

// fetch() as on Android, where "respond" gets a function that sends a part
const withFetch = (stored, respond) => {
  const calls = [];
  const fetch = (url, options) => {
    calls.push({ url, ...options, body: JSON.parse(options.body) });
    return respond(calls.length);
  };
  const app = startApp(stored, { fetch, Response, TextDecoder, AbortController });
  return { app, calls };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('streams with fetch where it exists', async () => {
  let stream;
  const { app, calls } = withFetch(ACTIVITY, async () =>
    new Response(new ReadableStream({ start: (controller) => { stream = controller; } })));
  const send = async (text) => { stream.enqueue(text); await settle(); };
  app.ask('Tick off fries', true);
  await settle();
  assert.equal(app.requests.length, 0);
  assert.equal(calls[0].headers['anthropic-dangerous-direct-browser-access'], 'true');

  await send(Buffer.from(streamStart + TOOL_TURN.slice(0, 2).map(streamBlock).join('')));
  assert.ok(activityOf(app).length > 0);
  assert.equal(app.lastSent().RESPONSE_TEXT, undefined);
  // Cut in the middle of a character
  const rest = Buffer.from(TOOL_TURN.slice(2, -1).map(streamBlock).join('') +
    streamBlock({ type: 'text', text: 'Café' }, 9) + streamEnd('end_turn'));
  const cut = rest.indexOf(0xc3) + 1;
  await send(rest.subarray(0, cut));
  await send(rest.subarray(cut));
  stream.close();
  await settle();
  assert.equal(app.lastSent().RESPONSE_TEXT, 'Café');
});

test('handles failures of fetch', async () => {
  const cors = { error: { message: 'CORS requests are not allowed for this Organization' } };
  const refused = withFetch(ACTIVITY, async () => new Response(JSON.stringify(cors), { status: 401 }));
  refused.app.ask('Hi', true);
  await settle();
  refused.app.requests[0].respond(200, reply('Hello'));
  assert.equal(refused.app.lastSent().RESPONSE_TEXT, 'Hello');

  const offline = withFetch(ACTIVITY, () => Promise.reject(new TypeError('Failed to fetch')));
  offline.app.ask('Hi', true);
  await settle();
  assert.match(offline.app.lastSent().RESPONSE_TEXT, /Network error/);
  // Not sent again by itself, as tools may have run
  assert.equal(offline.calls.length + offline.app.requests.length, 1);
});

test('does not use fetch with other services or without activity', () => {
  for (const stored of [{ ...ACTIVITY, base_url: 'https://other.example/v1/messages' }, KEY]) {
    const { app, calls } = withFetch(stored, () => assert.fail());
    app.ask('Hi', true);
    assert.equal(app.requests.length, 1);
    assert.equal(calls.length, 0);
  }
});

test('explains when the Pebble app blocks a request', async () => {
  const ask = async (stored, state, respond) => {
    const asked = [];
    const permissions = { query: (name) => { asked.push(name); return state ? Promise.resolve(state) : Promise.reject(new Error()); } };
    const app = startApp(stored, { permissions });
    respond(app.ask('Tick off fries', true));
    await settle();
    return { app, asked, text: app.lastSent().RESPONSE_TEXT };
  };
  const drop = (request) => request.onerror();

  const blocked = await ask({ ...KEY, ...TODONT }, 'prompt', drop);
  assert.deepEqual(blocked.asked, ['Internet/api.anthropic.com']);
  assert.match(blocked.text, /Not allowed to reach api\.anthropic\.com/);
  assert.equal(blocked.app.lastSent().CAN_RETRY, 1);
  // Nothing was sent, so there is nothing for Claude to check
  assert.doesNotMatch(JSON.stringify(blocked.app.ask('Again').body.messages), /may already have made changes/);

  assert.match((await ask(KEY, 'denied', (r) => r.respond(403, 'Forbidden'))).text, /Not allowed to reach/);
  assert.match((await ask(KEY, 'granted', drop)).text, /Network error/);
  assert.match((await ask(KEY, null, drop)).text, /Network error/);
  assert.match((await ask(KEY, 'granted', (r) => r.respond(403, '{"error":{"message":"No access"}}'))).text, /Error 403: No access/);

  const local = await ask({ ...KEY, base_url: 'http://192.168.1.5:8080/v1/messages' }, 'prompt', drop);
  assert.deepEqual(local.asked, ['LocalNetwork']);
});
