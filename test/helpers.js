const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PKJS = path.join(__dirname, '..', 'src', 'pkjs');

// Runs the phone-side app against stand-ins for the phone's APIs
function startApp(stored = {}, globals = {}) {
  const app = { stored: { ...stored }, sent: [], requests: [], logs: [], urls: [], failSends: 0, listeners: {}, timers: new Map() };
  let nextTimer = 1;

  class XMLHttpRequest {
    constructor() { this.headers = {}; }
    open(method, url) { this.url = url; }
    setRequestHeader(name, value) { this.headers[name] = value; }
    getResponseHeader(name) { return (this.responseHeaders || {})[name] || null; }
    send(body) { this.body = JSON.parse(body); app.requests.push(this); }
    abort() { this.aborted = true; }
    receive(text) {
      this.status = 200;
      this.responseText = (this.responseText || '') + text;
      this.readyState = 3;
      this.onreadystatechange();
    }
    respond(status, body, headers) {
      this.responseHeaders = headers;
      this.status = status;
      this.responseText = typeof body === 'string' ? body : JSON.stringify(body);
      this.onload();
    }
  }

  const context = vm.createContext({
    ...globals,
    XMLHttpRequest,
    setTimeout: (callback, delay) => { app.timers.set(nextTimer, { callback, delay }); return nextTimer++; },
    clearTimeout: (timer) => { app.timers.delete(timer); },
    console: { log: (message) => app.logs.push(String(message)) },
    localStorage: {
      getItem: (key) => (key in app.stored ? app.stored[key] : null),
      setItem: (key, value) => { app.stored[key] = String(value); },
      removeItem: (key) => { delete app.stored[key]; },
    },
    Pebble: {
      permissions: globals.permissions,
      addEventListener: (name, listener) => { app.listeners[name] = listener; },
      openURL: (url) => app.urls.push(url),
      sendAppMessage: (message, onSuccess, onFailure) => {
        app.sent.push(message);
        if (app.failSends > 0) {
          app.failSends--;
          onFailure();
        } else if (app.holdSends) {
          app.confirmSend = onSuccess;
        } else if (onSuccess) {
          onSuccess();
        }
      },
    },
  });

  const modules = {};
  const load = (name) => {
    const file = path.join(PKJS, name.endsWith('.json') ? name : `${name}.js`);
    if (!modules[file]) {
      const source = fs.readFileSync(file, 'utf8');
      const module = { exports: {} };
      if (file.endsWith('.json')) {
        module.exports = JSON.parse(source);
      } else {
        vm.runInContext(`(function (require, module) {${source}\n})`, context, { filename: file })(load, module);
      }
      modules[file] = module;
    }
    return modules[file].exports;
  };
  load('./index');

  let id = 100;
  app.ask = (question, isNewChat = false) => {
    app.listeners.appmessage({ payload: { REQUEST_CHAT: question, REQUEST_ID: ++id, NEW_CHAT: isNewChat ? 1 : 0 } });
    return app.requests[app.requests.length - 1];
  };
  app.lastSent = () => app.sent[app.sent.length - 1];
  return app;
}

const reply = (text, extra) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }], ...extra });
// Objects made in the vm have other prototypes, which deepEqual minds
const plain = (value) => JSON.parse(JSON.stringify(value));


// The events of a streamed response, with everything but tool results in pieces
const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const streamBlock = (block, index) => {
  const { text, thinking, signature, input, ...start } = block;
  const deltas = [];
  if (text !== undefined) { start.text = ''; deltas.push(...(text.match(/.{1,3}/g) || []).map((t) => ({ type: 'text_delta', text: t }))); }
  if (thinking !== undefined) { start.thinking = ''; deltas.push({ type: 'thinking_delta', thinking }); }
  if (signature) { start.signature = ''; deltas.push({ type: 'signature_delta', signature }); }
  if (input) { start.input = {}; deltas.push(...JSON.stringify(input).match(/.{1,5}/g).map((j) => ({ type: 'input_json_delta', partial_json: j }))); }
  return sse([
    { type: 'content_block_start', index, content_block: start },
    ...deltas.map((delta) => ({ type: 'content_block_delta', index, delta })),
    { type: 'content_block_stop', index },
  ]);
};
const streamStart = sse([{ type: 'message_start', message: { content: [] } }, { type: 'ping' }]);
const streamEnd = (stop_reason) => sse([{ type: 'message_delta', delta: { stop_reason } }, { type: 'message_stop' }]);

module.exports = { startApp, reply, plain, sse, streamBlock, streamStart, streamEnd };
