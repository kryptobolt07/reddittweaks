'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');

const EXT_DIR = path.join(__dirname, '../..', 'extension');
const readExt = (file) => fs.readFileSync(path.join(EXT_DIR, file), 'utf8');

function createStorageArea(initial = {}) {
  const data = { ...initial };
  return {
    data,
    setAccessLevel() {},
    async get(keys) {
      if (keys == null) return structuredClone(data);
      const list = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys);
      const out = {};
      for (const k of list) {
        if (k in data) out[k] = structuredClone(data[k]);
        else if (keys && typeof keys === 'object' && !Array.isArray(keys)) out[k] = keys[k];
      }
      return out;
    },
    async set(values) {
      Object.assign(data, structuredClone(values));
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    },
    async clear() {
      for (const k of Object.keys(data)) delete data[k];
    }
  };
}

function bootWorker({ runtimeId = 'test-ext-id', initialLocal = {} } = {}) {
  const onMessageListeners = [];
  const importedFiles = [];
  const local = createStorageArea(initialLocal);
  const session = createStorageArea();
  const chrome = {
    runtime: {
      id: runtimeId,
      getURL: (p) => `chrome-extension://${runtimeId}/${p}`,
      getPlatformInfo: (cb) => cb?.({ os: 'linux' }),
      onMessage: {
        addListener(fn) {
          onMessageListeners.push(fn);
        }
      },
      onConnect: { addListener() {} },
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} }
    },
    storage: {
      local,
      session,
      onChanged: { addListener() {} }
    },
    tabs: {
      async query() {
        return [];
      },
      async sendMessage() {},
      async create() {
        return { id: 99 };
      },
      onRemoved: { addListener() {} }
    },
    permissions: {
      async contains() {
        return true;
      },
      onAdded: { addListener() {} },
      onRemoved: { addListener() {} }
    },
    scripting: {
      async getRegisteredContentScripts() {
        return [];
      },
      async registerContentScripts() {},
      async unregisterContentScripts() {}
    },
    cookies: {
      async getAll() {
        return [];
      },
      async set() {},
      async remove() {}
    },
    downloads: {
      async download() {
        return 1;
      }
    },
    contextMenus: {
      create() {},
      removeAll(cb) {
        cb?.();
      },
      onClicked: { addListener() {} }
    },
    action: {
      setBadgeText() {},
      setBadgeBackgroundColor() {},
      setTitle() {}
    }
  };

  const context = vm.createContext({
    chrome,
    crypto: crypto.webcrypto,
    indexedDB: new IDBFactory(),
    IDBKeyRange,
    URL,
    URLSearchParams,
    AbortController,
    Headers,
    Response,
    FormData,
    Blob,
    TextEncoder,
    TextDecoder,
    Date,
    Map,
    Set,
    Promise,
    console,
    setTimeout,
    clearTimeout,
    atob,
    btoa,
    fetch: async () => new Response('', { status: 204 })
  });
  context.globalThis = context;
  context.importScripts = (...files) => {
    for (const file of files) {
      importedFiles.push(file);
      vm.runInContext(readExt(file), context, { filename: `extension/${file}` });
    }
  };

  vm.runInContext(readExt('background.js'), context, { filename: 'extension/background.js' });

  const send = (message, sender) =>
    new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (!settled) {
          settled = true;
          resolve({ responded: true, value: val });
        }
      };
      const keepOpen = onMessageListeners[0](message, sender, done);
      if (!keepOpen && !settled) {
        settled = true;
        resolve({ responded: false, keepOpen, value: undefined });
      }
    });

  return { context, chrome, onMessageListeners, importedFiles, local, session, send };
}

const EXPECTED_SCOPES = [
  'rcs-directory',
  'rcs-cache-health',
  'rcs-messages',
  'rt-removal',
  'rt-posts',
  'rt-viewed',
  'rt-raffler',
  'rt-download',
  'rt-accounts',
  'rt-embed-posters',
  'rt-visual-search',
  'rt-thread-visits',
  'rt-mutes',
  'rt-access',
  'rt-embed-direct',
  'rt-embed-player',
  'rt-page-tools'
];

test('background.js registers exactly one chrome.runtime.onMessage listener and all 17 broker scopes', () => {
  const worker = bootWorker();
  assert.equal(
    worker.onMessageListeners.length,
    1,
    'entire worker must register exactly 1 onMessage listener'
  );
  assert.ok(Object.isFrozen(worker.context.RTBackground), 'RTBackground API must be frozen');

  const scopes = worker.context.RTBackground.registeredScopes();
  for (const scope of EXPECTED_SCOPES) {
    assert.ok(scopes.includes(scope), `expected scope ${scope} to be registered`);
  }
  assert.equal(scopes.length, EXPECTED_SCOPES.length, 'no unexpected duplicate or missing scopes');

  // Manifest points to background.js and cache-broker.js no longer imports unrelated brokers.
  const manifest = JSON.parse(readExt('manifest.json'));
  assert.equal(manifest.background.service_worker, 'background.js');
  // structural: built background bundle must not call importScripts (service-worker/module-load constraint).
  assert.doesNotMatch(readExt('cache-broker.js'), /\bimportScripts\s*\(/);
});

test('messages for every registered scope dispatch to their owning broker', async () => {
  const worker = bootWorker();
  const id = 'test-ext-id';
  const redditSender = {
    id,
    frameId: 0,
    url: 'https://www.reddit.com/r/test/',
    tab: { id: 1, url: 'https://www.reddit.com/r/test/' }
  };
  const chatSender = {
    id,
    frameId: 0,
    documentId: 'doc-1',
    url: 'https://www.reddit.com/chat/',
    tab: { id: 1, url: 'https://www.reddit.com/chat/' }
  };
  const popupSender = { id, frameId: 0, url: `chrome-extension://${id}/popup.html` };
  const playerSender = {
    id,
    frameId: 2,
    url: 'https://www.redgifs.com/ifr/demo',
    tab: { id: 1, url: 'https://www.reddit.com/r/test/' }
  };

  // 1. rcs-cache-health (sync response)
  const health = await worker.send({ scope: 'rcs-cache-health' }, chatSender);
  assert.equal(health.responded, true);
  assert.deepEqual(JSON.parse(JSON.stringify(health.value)), { ok: true });

  // 2. rcs-directory
  const dir = await worker.send(
    { scope: 'rcs-directory', action: 'read', owner: '@t2_alice:reddit.com' },
    chatSender
  );
  assert.equal(dir.responded, true);
  assert.equal(dir.value.ok, true);

  // 3. rcs-messages
  const msgs = await worker.send({ scope: 'rcs-messages', action: 'stats' }, popupSender);
  assert.equal(msgs.responded, true);
  assert.equal(msgs.value.ok, true);

  // 4. rt-posts
  const posts = await worker.send({ scope: 'rt-posts', action: 'get-settings' }, redditSender);
  assert.equal(posts.responded, true);
  assert.equal(posts.value.ok, true);

  // 5. rt-accounts
  const accounts = await worker.send({ scope: 'rt-accounts', action: 'list' }, redditSender);
  assert.equal(accounts.responded, true);
  assert.equal(accounts.value.ok, true);

  // 6. rt-viewed
  const viewed = await worker.send({ scope: 'rt-viewed', action: 'unknown-op' }, redditSender);
  assert.equal(viewed.responded, true);
  assert.equal(viewed.value.ok, false);

  // 7. rt-removal (active action routed; broadcast-only 'context'/'cleared' declined)
  const removal = await worker.send({ scope: 'rt-removal', action: 'unknown-op' }, redditSender);
  assert.equal(removal.responded, true);
  assert.equal(removal.value.ok, false);
  const removalDeclined = await worker.send({ scope: 'rt-removal', action: 'context' }, redditSender);
  assert.equal(removalDeclined.responded, false);

  // 8. rt-thread-visits
  const visits = await worker.send({ scope: 'rt-thread-visits', action: 'stats' }, popupSender);
  assert.equal(visits.responded, true);
  assert.equal(visits.value.ok, true);

  // 9. rt-mutes
  const mutes = await worker.send({ scope: 'rt-mutes', action: 'get' }, redditSender);
  assert.equal(mutes.responded, true);
  assert.equal(mutes.value.ok, true);

  // 10. rt-download
  const dl = await worker.send({ scope: 'rt-download', files: [] }, redditSender);
  assert.equal(dl.responded, true);
  assert.equal(dl.value.ok, false);

  // 11. rt-embed-posters
  const posters = await worker.send({ scope: 'rt-embed-posters', items: [] }, redditSender);
  assert.equal(posters.responded, true);
  assert.deepEqual(JSON.parse(JSON.stringify(posters.value)), {});

  // 12. rt-raffler
  const raffler = await worker.send({ scope: 'rt-raffler', action: 'unknown-op' }, redditSender);
  assert.equal(raffler.responded, true);
  assert.equal(raffler.value.ok, false);

  // 13. rt-visual-search
  const visual = await worker.send({ scope: 'rt-visual-search', action: 'clear-cache' }, redditSender);
  assert.equal(visual.responded, true);
  assert.equal(visual.value.ok, true);

  // 14. rt-access
  const access = await worker.send({ scope: 'rt-access', action: 'sync' }, popupSender);
  assert.equal(access.responded, true);
  assert.equal(access.value.ok, true);

  // 15. rt-embed-direct
  const direct = await worker.send({ scope: 'rt-embed-direct' }, redditSender);
  assert.equal(direct.responded, true);
  assert.equal(typeof direct.value, 'object');

  // 16. rt-embed-player
  const player = await worker.send({ scope: 'rt-embed-player' }, playerSender);
  assert.equal(player.responded, true);
  assert.equal(player.value.authorized, true);
});

test('the page-tools broker gates on-demand injection by browser sender, settings and route', async () => {
  const worker = bootWorker();
  const requests = [];
  worker.chrome.scripting.executeScript = async (details) =>
    requests.push(JSON.parse(JSON.stringify(details)));
  const url = 'https://www.reddit.com/r/Test/';
  const sender = { id: 'test-ext-id', frameId: 0, url, origin: new URL(url).origin, tab: { id: 2, url } };
  const load = (feature, source = sender) =>
    worker.send({ scope: 'rt-page-tools', feature, files: ['caller.js'], tabId: 5 }, source);

  assert.equal((await load('redaction')).value.ok, true);
  assert.equal((await load('raffle')).value.ok, false);
  assert.equal((await load('moderation')).value.ok, true);
  for (const source of [
    { ...sender, frameId: 3 },
    { ...sender, origin: 'null' },
    { ...sender, url: 'https://old.reddit.com/' }
  ]) {
    assert.equal((await load('redaction', source)).value.ok, false);
  }
  assert.equal((await load('moderation', { ...sender, url: url + 'search/' })).value.ok, false);
  assert.equal((await load('unlisted')).value.ok, false);
  assert.deepEqual(requests, [
    { target: { tabId: 2, frameIds: [0] }, files: ['bundles/redaction.js'] },
    { target: { tabId: 2, frameIds: [0] }, files: ['bundles/moderation.js'] }
  ]);
});

test('foreign sender.id is blocked centrally before reaching any scoped or fallback handler', () => {
  const worker = bootWorker({ runtimeId: 'own-ext' });
  const { RTBackground } = worker.context;
  let scopedCalls = 0;
  let fallbackCalls = 0;
  let replyCalls = 0;

  RTBackground.register('test-scope', (_msg, _sender, respond) => {
    scopedCalls++;
    respond({ ok: true });
  });
  RTBackground.registerFallback((_msg, _sender, respond) => {
    fallbackCalls++;
    respond({ ok: true });
  });

  assert.equal(RTBackground.isOwnSender({ id: 'own-ext' }), true);
  assert.equal(RTBackground.isOwnSender({ id: 'foreign-ext' }), false);
  assert.equal(RTBackground.isOwnSender({}), true);

  const foreignSender = { id: 'foreign-ext', url: 'https://www.reddit.com/' };
  const listener = worker.onMessageListeners[0];
  const r1 = listener({ scope: 'test-scope' }, foreignSender, () => replyCalls++);
  const r2 = listener({ scope: 'rt-posts', action: 'get-settings' }, foreignSender, () => replyCalls++);
  const r3 = listener({ scope: 'rcs-cache-health' }, foreignSender, () => replyCalls++);
  const r4 = listener({ action: 'unscoped' }, foreignSender, () => replyCalls++);

  assert.equal(r1, false);
  assert.equal(r2, false);
  assert.equal(r3, false);
  assert.equal(r4, false);
  assert.equal(scopedCalls, 0);
  assert.equal(fallbackCalls, 0);
  assert.equal(replyCalls, 0);
});

test('unknown scopes and malformed messages return false cleanly without throwing', () => {
  const worker = bootWorker();
  const listener = worker.onMessageListeners[0];
  const ownSender = { id: 'test-ext-id', url: 'https://www.reddit.com/' };
  let replied = false;
  const respond = () => {
    replied = true;
  };

  for (const msg of [{ scope: 'rt-does-not-exist' }, {}, null, undefined, 'string', 42]) {
    const result = listener(msg, ownSender, respond);
    assert.equal(result, false);
  }
  assert.equal(replied, false);
});

test('registerFallback handles unscoped messages and is skipped when a scoped handler replies synchronously', async () => {
  const worker = bootWorker();
  const { RTBackground } = worker.context;
  const ownSender = { id: 'test-ext-id', url: 'https://www.reddit.com/' };
  let fallbackCalls = 0;

  RTBackground.register('sync-scope', (_msg, _sender, respond) => {
    respond({ ok: true, from: 'sync' });
    respond({ ok: false, duplicate: true }); // ignored
  });
  RTBackground.registerFallback((msg, _sender, respond) => {
    fallbackCalls++;
    if (msg?.action === 'ping-sync') {
      respond({ pong: 'sync' });
      return;
    }
    if (msg?.action === 'ping-async') {
      Promise.resolve().then(() => respond({ pong: 'async' }));
      return true;
    }
  });

  // Sync scoped reply must not fall through to fallback and must only invoke respond once.
  const replies = [];
  const keepOpen = worker.onMessageListeners[0]({ scope: 'sync-scope' }, ownSender, (val) =>
    replies.push(val)
  );
  assert.equal(keepOpen, false);
  assert.deepEqual(replies, [{ ok: true, from: 'sync' }]);
  assert.equal(fallbackCalls, 0);

  // Sync fallback
  const syncFb = await worker.send({ action: 'ping-sync' }, ownSender);
  assert.equal(syncFb.responded, true);
  assert.deepEqual(syncFb.value, { pong: 'sync' });

  // Async fallback
  const asyncFb = await worker.send({ action: 'ping-async' }, ownSender);
  assert.equal(asyncFb.responded, true);
  assert.deepEqual(asyncFb.value, { pong: 'async' });

  // Validation errors on bad register / registerFallback calls
  assert.throws(() => RTBackground.register('', () => {}), { name: 'TypeError' });
  assert.throws(() => RTBackground.register('valid', null), { name: 'TypeError' });
  assert.throws(() => RTBackground.registerFallback('not-a-fn'), { name: 'TypeError' });
});
