const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PKJS = path.join(__dirname, '..', 'src', 'pkjs');

// Runs the phone-side app against stand-ins for the phone's APIs
function startApp(stored = {}) {
  const app = { stored: { ...stored }, sent: [], requests: [], logs: [], urls: [], failSends: 0, listeners: {}, timers: new Map() };
  let nextTimer = 1;

  class XMLHttpRequest {
    constructor() { this.headers = {}; }
    open(method, url) { this.url = url; }
    setRequestHeader(name, value) { this.headers[name] = value; }
    getResponseHeader(name) { return (this.responseHeaders || {})[name] || null; }
    send(body) { this.body = JSON.parse(body); app.requests.push(this); }
    abort() { this.aborted = true; }
    respond(status, body, headers) {
      this.responseHeaders = headers;
      this.status = status;
      this.responseText = typeof body === 'string' ? body : JSON.stringify(body);
      this.onload();
    }
  }

  const context = vm.createContext({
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
      addEventListener: (name, listener) => { app.listeners[name] = listener; },
      openURL: (url) => app.urls.push(url),
      sendAppMessage: (message, onSuccess, onFailure) => {
        app.sent.push(message);
        if (app.failSends > 0) {
          app.failSends--;
          onFailure();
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

module.exports = { startApp, reply, plain };
