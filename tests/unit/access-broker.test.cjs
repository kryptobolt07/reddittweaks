const { withRuntime } = require('../helpers/runtime.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

// The background alone, with a browser that grants, revokes and tells like a real one.
function worker({ granted = [], settings = {}, tabs = [{ id: 1 }, { id: 2 }] } = {}) {
  const on = { added: [], removed: [], message: [], installed: [], startup: [] },
    local = { 'rt-settings-v1': settings },
    session = {},
    registered = new Map(),
    sent = [],
    log = [];
  const access = new Set(granted);
  let time = 1000000,
    active = 0,
    overlap = false;
  const area = (store) => ({
    get: async (key) => ({ [key]: store[key] }),
    set: async (values) => Object.assign(store, structuredClone(values)),
    remove: async (key) => {
      delete store[key];
    }
  });
  const context = vm.createContext({
    URL,
    Promise,
    console,
    Date: class extends Date {
      static now() {
        return time;
      }
    },
    chrome: {
      runtime: {
        id: 'own',
        getURL: (path) => 'chrome-extension://own/' + path,
        onMessage: { addListener: (fn) => on.message.push(fn) },
        onInstalled: { addListener: (fn) => on.installed.push(fn) },
        onStartup: { addListener: (fn) => on.startup.push(fn) }
      },
      permissions: {
        contains: async ({ origins }) => origins.every((origin) => access.has(origin)),
        onAdded: { addListener: (fn) => on.added.push(fn) },
        onRemoved: { addListener: (fn) => on.removed.push(fn) }
      },
      scripting: {
        getRegisteredContentScripts: async () => [...registered.values()],
        registerContentScripts: async (scripts) => {
          active++;
          if (active > 1) overlap = true;
          await settle(5);
          for (const s of scripts) {
            if (registered.has(s.id)) {
              active--;
              throw Error('Duplicate');
            }
            registered.set(s.id, { ...s });
            log.push('+' + s.id);
          }
          active--;
        },
        updateContentScripts: async (scripts) => {
          for (const s of scripts) registered.get(s.id).matches = s.matches;
        },
        unregisterContentScripts: async ({ ids }) => {
          for (const id of ids) {
            if (!registered.delete(id)) throw Error('Nonexistent');
            log.push('-' + id);
          }
        }
      },
      storage: { local: area(local), session: area(session) },
      tabs: {
        query: async () => tabs,
        sendMessage: async (id, message) => {
          sent.push({ id, ...structuredClone(message) });
        }
      }
    }
  });
  for (const file of ['post-model.js', 'embed-player-hosts.js', 'access-broker.js'])
    vm.runInContext(withRuntime(fs.readFileSync('extension/' + file, 'utf8')), context);
  const H = context.RTEmbedHosts,
    send = (message, sender) =>
      new Promise((resolve) => {
        let kept = false;
        for (const fn of on.message)
          if (
            fn(message, sender, (value) =>
              resolve(value === undefined ? value : JSON.parse(JSON.stringify(value)))
            ) === true
          )
            kept = true;
        if (!kept) setTimeout(() => resolve(undefined), 1);
      });
  return {
    H,
    access,
    registered,
    sent,
    local,
    session,
    log,
    send,
    overlapped: () => overlap,
    pass: (ms) => {
      time += ms;
    },
    add: (origins) => {
      for (const o of origins) access.add(o);
      for (const fn of on.added) fn({ origins: [...origins], permissions: [] });
    },
    remove: (origins) => {
      for (const o of origins) access.delete(o);
      for (const fn of on.removed) fn({ origins: [...origins], permissions: [] });
    },
    start: () => {
      for (const fn of [...on.installed, ...on.startup]) fn();
    }
  };
}
const popup = { id: 'own', url: 'chrome-extension://own/popup.html' },
  page = { id: 'own', frameId: 0, url: 'https://www.reddit.com/r/a/' };
const visual = [
  'https://infini.wtf/*',
  'https://video.infini.wtf/*',
  'https://i.redd.it/*',
  'https://preview.redd.it/*',
  'https://cf.preview.redd.it/*',
  'https://external-preview.redd.it/*',
  'https://i.ytimg.com/*'
];

test('access allowed after the popup is gone: scripts are registered and every Reddit tab is told', async () => {
  const w = worker();
  w.add(w.H.allOrigins);
  await settle();
  await settle();
  assert.deepEqual([...w.registered.keys()], ['rt-embed-player', 'rt-embed-player-main']);
  assert.deepEqual(
    w.sent.map((m) => [m.id, m.scope, m.action, m.core]),
    [
      [1, 'rt-embed-direct', 'changed', true],
      [2, 'rt-embed-direct', 'changed', true]
    ]
  );
  assert.ok(w.sent[0].origins.includes('https://www.youtube.com'));
});
test('allow, remove, allow again, quickly: one change at a time, ending as the browser says', async () => {
  const w = worker();
  for (let i = 0; i < 4; i++) {
    w.add(w.H.allOrigins);
    w.remove(w.H.allOrigins);
  }
  w.add(w.H.allOrigins);
  // real-time: the worker sandbox exposes no clock, and the queued permission changes only drain over Node timer turns
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(w.registered.size, 2);
  assert.equal(w.sent.at(-1).core, true);
  assert.equal(w.overlapped(), false);
  w.remove(w.H.allOrigins);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(w.registered.size, 0);
  assert.equal(w.sent.at(-1).core, false);
  assert.deepEqual(w.sent.at(-1).origins, []);
});
test('the popup asks the background to settle access; both hear the same answer, with the scripts registered once', async () => {
  const w = worker();
  for (const o of w.H.allOrigins) w.access.add(o);
  const asked = w.send({ scope: 'rt-access', action: 'sync' }, popup);
  w.add(w.H.allOrigins);
  const answer = await asked;
  await settle();
  assert.equal(answer.ok, true);
  assert.equal(answer.core, true);
  assert.deepEqual(w.log, ['+rt-embed-player', '+rt-embed-player-main']);
  assert.equal(w.overlapped(), false);
  assert.equal(w.sent.at(-1).core, true);
  assert.deepEqual(await w.send({ scope: 'rt-access', action: 'sync' }, page), { ok: false });
});
test('access changed in the browser’s own settings counts the same; access to other sites is not embed access', async () => {
  const w = worker({ granted: [] });
  w.add(w.H.allOrigins);
  await settle();
  await settle();
  w.sent.length = 0;
  w.remove([w.H.origins[0]]);
  await settle();
  assert.equal(w.registered.size, 0, 'the original players are one grant');
  assert.equal(w.sent[0].core, false);
  w.sent.length = 0;
  w.add(['https://i.redd.it/*']);
  await settle();
  assert.deepEqual(w.sent, []);
});
test('an update or browser start restores scripts only for access still granted, and clears leftovers', async () => {
  const w = worker();
  w.registered.set('rt-embed-player', { id: 'rt-embed-player', matches: [] });
  w.start();
  await settle();
  assert.equal(w.registered.size, 0);
  const on = worker();
  for (const o of on.H.origins) on.access.add(o);
  on.start();
  await settle();
  await settle();
  assert.equal(on.registered.size, 2);
});
test('a Reddit page is told what it may control; other senders are not; a failure is unknown, not revoked', async () => {
  const w = worker();
  for (const o of w.H.origins) w.access.add(o);
  assert.deepEqual(await w.send({ scope: 'rt-embed-direct' }, page), { core: true, origins: [] });
  assert.equal(await w.send({ scope: 'rt-embed-direct' }, { ...page, url: 'https://evil.test/' }), false);
  assert.equal(await w.send({ scope: 'rt-embed-direct' }, { ...page, frameId: 3 }), false);
  w.access.has = () => {
    throw Error('browser is shutting down');
  };
  assert.deepEqual(
    await w.send({ scope: 'rt-embed-direct' }, page),
    { core: true, origins: [] },
    'a page reuses settled grants'
  );
  assert.deepEqual(
    await w.send({ scope: 'rt-access', action: 'sync' }, popup),
    { ok: false },
    'explicit refresh discovers the failure'
  );
  assert.equal(await w.send({ scope: 'rt-embed-direct' }, page), null);
});
test('a player’s script may act only while its own site is granted', async () => {
  const w = worker({ settings: { embedStart: 'play' } }),
    frame = {
      id: 'own',
      frameId: 4,
      url: 'https://www.youtube.com/embed/x',
      tab: { url: 'https://www.reddit.com/' }
    };
  for (const o of w.H.origins) w.access.add(o);
  assert.deepEqual(await w.send({ scope: 'rt-embed-player' }, frame), { authorized: false, holdFeed: false });
  w.access.add('https://www.youtube.com/*');
  assert.deepEqual(await w.send({ scope: 'rt-embed-player' }, frame), { authorized: true, holdFeed: true });
  w.access.delete('https://www.youtube.com/*');
  assert.deepEqual(await w.send({ scope: 'rt-embed-player' }, frame), { authorized: false, holdFeed: false });
});
test('Visual search turns on when its access is allowed after the popup closed, keeping every other setting', async () => {
  const w = worker({ settings: { raffles: true, embedStart: 'play' } });
  await w.send({ scope: 'rt-access', action: 'want', setting: 'visualSearch' }, popup);
  w.add(visual.slice(0, 3));
  await settle();
  assert.equal(w.local['rt-settings-v1'].visualSearch, undefined, 'all of it is needed');
  w.add(visual.slice(3));
  await settle();
  assert.deepEqual(w.local['rt-settings-v1'], { raffles: true, embedStart: 'play', visualSearch: true });
  assert.deepEqual(w.session, {});
});
test('nothing is turned on that nobody is waiting for: no request, a cancelled one, an old one, another page or another setting', async () => {
  const tries = {
    none: async () => {},
    cancelled: async (w) => {
      await w.send({ scope: 'rt-access', action: 'want', setting: 'visualSearch' }, popup);
      await w.send({ scope: 'rt-access', action: 'cancel' }, popup);
    },
    old: async (w) => {
      await w.send({ scope: 'rt-access', action: 'want', setting: 'visualSearch' }, popup);
      w.pass(120001);
    },
    page: async (w) =>
      assert.deepEqual(await w.send({ scope: 'rt-access', action: 'want', setting: 'visualSearch' }, page), {
        ok: false
      }),
    other: async (w) =>
      assert.deepEqual(
        await w.send({ scope: 'rt-access', action: 'want', setting: 'archiveDiscovery' }, popup),
        { ok: false }
      ),
    proto: async (w) =>
      assert.deepEqual(await w.send({ scope: 'rt-access', action: 'want', setting: 'constructor' }, popup), {
        ok: false
      })
  };
  for (const [name, prepare] of Object.entries(tries)) {
    const w = worker();
    await prepare(w);
    w.add(visual);
    await settle();
    assert.deepEqual(w.local['rt-settings-v1'], {}, name);
  }
});
test('asking when everything is already allowed turns Visual search on without an answer from the browser', async () => {
  const w = worker({ granted: visual });
  assert.deepEqual(await w.send({ scope: 'rt-access', action: 'want', setting: 'visualSearch' }, popup), {
    ok: true
  });
  assert.equal(w.local['rt-settings-v1'].visualSearch, true);
});
