const { withRuntime } = require('./runtime.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { setDateSegments } = require('../date-segments-helper.cjs');
const settle = async () => {
  for (let i = 0; i < 35; i++) await Promise.resolve();
};
const sources = new Map();
// Each extension script is read and runtime-prefixed once per file; every test still evaluates it in a fresh window.
const source = (file) => {
  if (!sources.has(file))
    sources.set(file, withRuntime(fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8')));
  return sources.get(file);
};
async function setup(t, { large = false, deferSearch = false, scope = 'all', nativeFonts = false } = {}) {
  const dom = new JSDOM('<!doctype html><body></body>', {
      url: 'https://www.reddit.com/chat',
      runScripts: 'outside-only'
    }),
    w = dom.window;
  if (nativeFonts) Object.defineProperty(w.document, 'fonts', { value: new w.EventTarget() });
  w.TextEncoder = TextEncoder;
  w.HTMLElement.prototype.scrollIntoView = function () {};
  let clock = 0,
    id = 0;
  const timers = new Map();
  w.setTimeout = (fn, ms = 0) => {
    timers.set(++id, { fn, at: clock + ms });
    return id;
  };
  w.clearTimeout = (value) => timers.delete(value);
  w.requestAnimationFrame = (fn) => w.setTimeout(fn, 0);
  w.cancelAnimationFrame = w.clearTimeout;
  const tick = async (ms) => {
    const end = clock + ms;
    for (;;) {
      const next = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      clock = next[1].at;
      timers.delete(next[0]);
      next[1].fn();
      await settle();
    }
    clock = end;
    await settle();
  };
  const load = (file) => w.eval(source(file));
  load('extension/search-core.js');
  load('extension/adapter.js');
  load('extension/date-picker.js');
  load('extension/message-store-shared.js');
  load('extension/message-store.js');
  load('demo/fixture.js');
  const fixture = w.ChatFixture.build(w.document.body),
    cache = new Map(
      w.ChatFixture.conversations.map((record, index) => [
        record.id,
        {
          id: record.id,
          name: record.name,
          type: index === 1 ? 'group' : 'direct',
          membership: index === 2 ? 'invite' : 'join',
          timestamp: 1791432000000,
          unreadCount: index === 0 ? 3 : 0,
          avatar: 'https://example.invalid/avatar/' + record.id + '.png'
        }
      ])
    );
  const store = new w.RCSMessageStore.Store({ indexedDB: null });
  let owner = '@t2_me:reddit.com';
  for (const [roomId, events] of fixture.remoteMessages)
    await store.ingest({
      owner,
      roomId,
      events,
      identities: [{ id: '@t2_' + roomId + ':reddit.com', name: cache.get(roomId)?.name || roomId }]
    });
  if (large) {
    for (let start = 0; start < 1400; start += 700)
      await store.ingest({
        owner,
        roomId: 'alex',
        events: Array.from({ length: 700 }, (_, i) => ({
          event_id: 'large-' + (start + i),
          room_id: 'alex',
          type: 'm.room.message',
          sender: i % 2 ? '@t2_me:reddit.com' : '@t2_alex:reddit.com',
          origin_server_ts: 1791432000000 + (start + i) * 1000,
          content: { body: 'Coffee tomorrow with the team ' + (start + i) }
        }))
      });
  }
  const storage = {},
    requests = [],
    searches = [],
    listeners = new Set(),
    pending = [];
  w.chrome = {
    storage: {
      local: {
        get: async (key) => ({ [key]: storage[key] }),
        set: async (value) => Object.assign(storage, value)
      }
    }
  };
  let loadError = false;
  w.RCSDirectory = {
    getStartup: () => ({ pending: false, entry: { directoryComplete: true } }),
    getOwner: () => owner,
    load: (force, progress) => {
      requests.push({ method: 'directory', force });
      progress({ records: [] });
      return {
        promise: loadError ? Promise.reject(Error('offline')) : Promise.resolve([...cache.values()]),
        cancel: () => requests.push({ method: 'cancel' })
      };
    }
  };
  w.RCSData = {
    request: (method, parameters) => {
      requests.push({ method, ...parameters });
      if (method === 'open' || method === 'jump') fixture.select(parameters.roomId);
      return { promise: Promise.resolve({}) };
    }
  };
  w.RCSMessages = {
    search: async (parameters) => {
      searches.push({ ...parameters });
      if (deferSearch) await new Promise((resolve) => pending.push(resolve));
      return store.search(owner, parameters);
    },
    room: (roomId) => store.room(owner, roomId),
    summaries: () => store.summaries(owner),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
  load('extension/global-search-model.js');
  load('extension/media-preview.js');
  load('extension/unified-search-styles.js');
  load('extension/unified-search.js');
  const control = new w.RCSUnifiedSearch(fixture.nav, { cache, adapter: w.RCSAdapter, version: 'test' });
  control.setScope(scope);
  t.after(() => {
    control.destroy();
    dom.window.close();
  });
  await settle();
  const find = (selector) => {
    const value = control.shadow.querySelector(selector);
    assert.ok(value, 'Missing ' + selector);
    return value;
  };
  const click = async (selector) => {
    if (!control.shadow.querySelector(selector)) {
      const value = selector.match(/^\[data-value="([^"]+)"\]$/)?.[1],
        section = ['direct', 'groups'].includes(value)
          ? 'chatType'
          : ['unread', 'requests', 'unavailable'].includes(value)
            ? 'status'
            : ['newest', 'oldest', 'relevant', 'alphabetical'].includes(value)
              ? 'sort'
              : null;
      if (section) control.popover.querySelector('[data-value="' + section + '"]')?.click();
    }
    find(selector).click();
    await settle();
  };
  const type = (query) => {
    control.input.value = query;
    control.input.dispatchEvent(new w.Event('input', { bubbles: true }));
  };
  // Search scenarios that assert applied chips explicitly commit simple fields.
  const search = async (query) => {
    control.queryState.clear();
    type(query);
    if (control.queryState.ingestDraft(query, { commit: true }) !== query) {
      control.closeSuggestions();
      await key('Enter');
    }
    await tick(180);
  };
  const key = async (name, target = control.input) => {
    target.dispatchEvent(
      new w.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, composed: true })
    );
    await settle();
  };
  return {
    w,
    control,
    fixture,
    cache,
    store,
    storage,
    requests,
    searches,
    pending,
    find,
    click,
    type,
    search,
    tick,
    key,
    emit: (value) => listeners.forEach((listener) => listener(value)),
    setOwner: (value) => {
      owner = value;
    },
    setOffline: () => {
      loadError = true;
    }
  };
}

module.exports = { settle, setup };
