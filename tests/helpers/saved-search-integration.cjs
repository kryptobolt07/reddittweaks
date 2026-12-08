const fs = require('node:fs'),
  vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const source = (file) => fs.readFileSync(file, 'utf8');
const { installClock } = require('./clock.cjs');
const clocks = new Set();
const turn = () => new Promise((resolve) => setImmediate(resolve));
// Virtual time for every page window; IndexedDB and worker work stay on real turns.
const wait = async (ms) => {
  for (const clock of clocks) await clock.tickAsync(ms);
  await turn();
};
// Await a page promise while advancing virtual time so extension timers (chunk yields, debounces) fire.
async function drive(promise) {
  let done = false,
    value,
    error;
  promise.then(
    (v) => ((done = true), (value = v)),
    (e) => ((done = true), (error = e))
  );
  for (let i = 0; !done; i++) {
    if (i > 100000) throw Error('Timed out driving page promise');
    await wait(10);
  }
  if (error) throw error;
  return value;
}
// RCSMessages with every returned promise driven on virtual time.
const msgs = (W) =>
  new Proxy(
    {},
    {
      get: (_, key) => {
        const target = W.RCSMessages;
        return typeof target[key] === 'function'
          ? (...args) => {
              const value = target[key](...args);
              return value && typeof value.then === 'function' ? drive(value) : value;
            }
          : target[key];
      }
    }
  );
async function until(predicate) {
  let waited = 0;
  while (!predicate()) {
    if (waited > 3000) throw Error('Timed out waiting for saved search results');
    await wait(10);
    waited += 10;
  }
}
function worker(t, idb = new IDBFactory()) {
  const listeners = [],
    tabs = new Map();
  const context = vm.createContext({
    indexedDB: idb,
    IDBKeyRange,
    TextEncoder,
    crypto,
    URL,
    setTimeout,
    clearTimeout
  });
  const local = { get: async () => ({}), set: async () => {}, remove: async () => {}, setAccessLevel() {} };
  context.chrome = {
    runtime: {
      id: 'test-extension',
      getURL: (path) => 'chrome-extension://test-extension/' + path,
      onMessage: { addListener: (fn) => listeners.push(fn) }
    },
    storage: { local, session: local },
    tabs: {
      query: async () => [...tabs.keys()].map((id) => ({ id })),
      sendMessage: async (id, message) => tabs.get(id)?.(message)
    }
  };
  for (const file of [
    'rt-runtime.js',
    'directory-model.js',
    'post-model.js',
    'worker-settings.js',
    'search-core.js',
    'message-store-shared.js',
    'message-store.js',
    'message-accounts.js',
    'cache-broker.js'
  ]) {
    if (file === 'cache-broker.js') {
      vm.runInContext(
        '(() => { const Orig = RCSMessageAccounts.Accounts; globalThis.RCSMessageAccounts = Object.freeze({ ...RCSMessageAccounts, Accounts: function Accounts(opts) { return (globalThis.messages = new Orig(opts)); } }); })();',
        context
      );
    }
    vm.runInContext(source('extension/' + file), context);
  }
  t.after(() => vm.runInContext('messages.close()', context));
  const send = (message, sender) =>
    new Promise((resolve) => {
      for (const listener of listeners) listener(message, sender, resolve);
    });
  return { tabs, send, store: vm.runInContext('messages', context) };
}
function page(
  t,
  broker,
  id,
  owner = '@t2_me:reddit.com',
  configure = () => {},
  { deferConsumer = false } = {}
) {
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'https://www.reddit.com/chat/',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  t.after(() => dom.window.close());
  const W = dom.window;
  const clock = installClock(t, W);
  clocks.add(clock);
  t.after(() => clocks.delete(clock));
  const close = W.close.bind(W);
  W.close = () => (clocks.delete(clock), close()); // a closed window's clock cannot tick
  W.TextEncoder = TextEncoder;
  W.matchMedia = () => ({ matches: true });
  W.chrome = {
    runtime: {
      sendMessage: (message) =>
        broker.send(message, { id: 'test-extension', url: W.location.href, tab: { id } }),
      onMessage: { addListener: (fn) => broker.tabs.set(id, fn) }
    }
  };
  for (const file of [
    'demo/fixture.js',
    'extension/directory-model.js',
    'extension/history-store.js',
    'extension/native-identities.js',
    'extension/search-core.js'
  ])
    W.eval(source(file));
  const api = W.ChatFixture.build(W.document.body),
    client = api.app.querySelector('rs-matrix-client').client;
  client.getUserId = () => owner;
  configure(client, W, api);
  const handlers = new Map();
  client.on = (type, fn) => {
    if (!handlers.has(type)) handlers.set(type, new Set());
    handlers.get(type).add(fn);
  };
  client.off = (type, fn) => handlers.get(type)?.delete(fn);
  const emit = (event) => {
    for (const fn of handlers.get('event') || []) fn({ event });
  };
  client.emitSync = () => {
    for (const fn of handlers.get('sync') || []) fn();
  };
  // Register the isolated listener before native watchers start, as document_start does.
  for (const file of [
    'extension/data-client.js',
    'extension/message-store-shared.js',
    'extension/message-store.js'
  ])
    W.eval(source(file));
  const attachConsumer = () => W.eval(source('extension/message-cache-client.js'));
  if (!deferConsumer) attachConsumer();
  W.eval(source('extension/page-bridge.js'));
  return { W, api, client, emit, attachConsumer };
}
const event = (id, body, extras = {}) => ({
  event_id: id,
  room_id: 'alex',
  type: 'm.room.message',
  sender: '@t2_me:reddit.com',
  origin_server_ts: 1791432000000,
  content: { body },
  ...extras
});
module.exports = {
  IDBFactory,
  IDBKeyRange,
  JSDOM,
  source,
  turn,
  wait,
  drive,
  msgs,
  until,
  worker,
  page,
  event
};
