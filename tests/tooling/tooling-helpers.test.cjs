'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const helpers = require('../helpers/index.cjs');
const {
  flushMicrotasks,
  flushAnimationFrames,
  tick,
  readExt,
  createPage,
  createStorageArea,
  createChromeMock,
  createWorkerEnv
} = helpers;

test('helpers/index.cjs re-exports every helper module', () => {
  for (const name of [
    'flushMicrotasks',
    'flushAnimationFrames',
    'tick',
    'readExt',
    'createPage',
    'createStorageArea',
    'createChromeMock',
    'createWorkerEnv',
    'installClock',
    'clockFor'
  ]) {
    assert.equal(typeof helpers[name], 'function', name + ' is exported');
  }
});

test('flushMicrotasks drains microtask chains deterministically', async () => {
  const steps = [];
  Promise.resolve()
    .then(() => {
      steps.push(1);
      return Promise.resolve();
    })
    .then(() => {
      steps.push(2);
      return Promise.resolve();
    })
    .then(() => {
      steps.push(3);
      queueMicrotask(() => steps.push(4));
    });
  assert.deepEqual(steps, []);
  await flushMicrotasks(1);
  assert.deepEqual(steps, [1, 2, 3, 4]);

  // Multi-turn immediate + microtask bounces drain when given matching turns.
  const turns = [];
  setImmediate(() => {
    turns.push('a');
    setImmediate(() => {
      turns.push('b');
      Promise.resolve().then(() => turns.push('c'));
    });
  });
  await flushMicrotasks(3);
  assert.deepEqual(turns, ['a', 'b', 'c']);
});

test('flushAnimationFrames runs visual frames + microtasks and falls back without rAF', async (t) => {
  const { win } = createPage(t, { pretendToBeVisual: true });
  const events = [];
  win.requestAnimationFrame(() => {
    events.push('frame1');
    Promise.resolve().then(() => events.push('micro1'));
  });
  await flushAnimationFrames(win, 1);
  assert.deepEqual(events, ['frame1', 'micro1']);
  // Schedule the next frame only after the first flush: a nested request can fire before the
  // assertion when a loaded runner lets 16 ms of real time pass between microtask turns.
  win.requestAnimationFrame(() => {
    events.push('frame2');
  });
  await flushAnimationFrames(win, 1);
  assert.deepEqual(events, ['frame1', 'micro1', 'frame2']);

  let fallbackRan = false;
  setTimeout(() => {
    fallbackRan = true;
  }, 0);
  await flushAnimationFrames({}, 1);
  assert.equal(fallbackRan, true);

  let ticked = false;
  setTimeout(() => {
    ticked = true;
  }, 1);
  await tick(5);
  assert.equal(ticked, true);
});

test('createPage loads extension scripts after beforeEval and registers t.after cleanup', () => {
  const cleanups = [];
  const fakeT = { after: (fn) => cleanups.push(fn) };
  let sawBeforeEval = false;
  const { dom, win, doc, evalExt, onCleanup } = createPage(fakeT, {
    html: '<main><p id="greeting">hello</p></main>',
    url: 'https://www.reddit.com/r/test/',
    beforeEval: (w, d) => {
      sawBeforeEval = d.getElementById('greeting').textContent === 'hello';
      w.__flag = 42;
    },
    scripts: ['post-model.js']
  });

  assert.equal(sawBeforeEval, true);
  assert.equal(win.location.href, 'https://www.reddit.com/r/test/');
  assert.equal(win.__flag, 42);
  assert.equal(typeof win.RTPostModel?.normalizeSettings, 'function');
  assert.equal(doc, dom.window.document);
  assert.equal(typeof evalExt, 'function');
  // structural: precondition that the file under evaluation is the expected module; evaluated behaviour is asserted around it.
  assert.ok(readExt('post-model.js').includes('RTPostModel'));

  const order = [];
  onCleanup(() => order.push('first'));
  onCleanup(() => order.push('second'));
  const origClose = win.close.bind(win);
  win.close = () => {
    order.push('close');
    origClose();
  };
  assert.equal(cleanups.length, 1);
  cleanups[0]();
  assert.deepEqual(order, ['second', 'first', 'close']);
});

test('createStorageArea supports Chrome get/set/remove/clear with structuredClone isolation', async () => {
  const seed = { nested: { count: 1 }, keep: 'yes' };
  const area = createStorageArea(seed);
  seed.nested.count = 999;

  assert.deepEqual(await area.get(null), { nested: { count: 1 }, keep: 'yes' });
  assert.deepEqual(await area.get('nested'), { nested: { count: 1 } });
  assert.deepEqual(await area.get('missing'), {});
  assert.deepEqual(await area.get(['keep', 'missing']), { keep: 'yes' });
  assert.deepEqual(await area.get({ keep: 'fallback', missing: { a: 2 } }), {
    keep: 'yes',
    missing: { a: 2 }
  });

  const got = await area.get('nested');
  got.nested.count = 555;
  assert.equal((await area.get('nested')).nested.count, 1, 'mutating returned object does not corrupt store');

  const input = { list: [1, 2] };
  await area.set({ arr: input });
  input.list.push(3);
  assert.deepEqual((await area.get('arr')).arr, { list: [1, 2] }, 'mutating input does not corrupt store');

  const cbResult = await new Promise((resolve) => area.get('keep', resolve));
  assert.deepEqual(cbResult, { keep: 'yes' });

  await area.remove(['keep', 'missing']);
  assert.deepEqual(await area.get('keep'), {});
  await area.clear();
  assert.deepEqual(await area.get(null), {});
});

test('createChromeMock dispatches storage.onChanged, runtime.onMessage, and permissions events', async () => {
  const chrome = createChromeMock({
    id: 'ext-test',
    local: { theme: 'dark' },
    session: { token: 'abc' },
    permissions: { permissions: ['storage'], origins: ['https://www.reddit.com/*'] }
  });

  assert.equal(chrome.runtime.id, 'ext-test');
  assert.equal(chrome.runtime.getURL('popup.html'), 'chrome-extension://ext-test/popup.html');
  assert.equal(chrome.windows, undefined, 'optional APIs like windows are omitted unless passed');

  const storageEvents = [];
  chrome.storage.onChanged.addListener(async (changes, areaName) => {
    await Promise.resolve();
    storageEvents.push({ areaName, changes });
  });

  await chrome.storage.local.set({ theme: 'light', extra: 1 });
  await chrome.storage.session.remove('token');
  assert.deepEqual(storageEvents, [
    {
      areaName: 'local',
      changes: {
        theme: { oldValue: 'dark', newValue: 'light' },
        extra: { newValue: 1 }
      }
    },
    {
      areaName: 'session',
      changes: {
        token: { oldValue: 'abc' }
      }
    }
  ]);

  // runtime.onMessage supports async sendResponse (return true) and Promise return values.
  const onMsg = (msg, sender, sendResponse) => {
    if (msg.action === 'async') {
      Promise.resolve().then(() => sendResponse({ ok: true, from: sender.id }));
      return true;
    }
    if (msg.action === 'promise') {
      return Promise.resolve({ ok: true, kind: 'promise' });
    }
  };
  chrome.runtime.onMessage.addListener(onMsg);
  assert.equal(chrome.runtime.onMessage.hasListener(onMsg), true);

  assert.deepEqual(await chrome.runtime.onMessage.dispatch({ action: 'async' }, { id: 'ext-test' }), {
    ok: true,
    from: 'ext-test'
  });
  assert.deepEqual(await chrome.runtime.onMessage.dispatch({ action: 'promise' }), {
    ok: true,
    kind: 'promise'
  });
  assert.equal(await chrome.runtime.onMessage.dispatch({ action: 'ignored' }), undefined);

  // Permissions state & events.
  assert.equal(await chrome.permissions.contains({ permissions: ['storage'] }), true);
  assert.equal(await chrome.permissions.contains({ origins: ['https://i.redd.it/*'] }), false);
  const added = [];
  chrome.permissions.onAdded.addListener((p) => added.push(p));
  await chrome.permissions.request({ origins: ['https://i.redd.it/*'] });
  assert.equal(await chrome.permissions.contains({ origins: ['https://i.redd.it/*'] }), true);
  assert.deepEqual(added, [{ permissions: [], origins: ['https://i.redd.it/*'] }]);
  await chrome.permissions.remove({ origins: ['https://i.redd.it/*'] });
  assert.equal(await chrome.permissions.contains({ origins: ['https://i.redd.it/*'] }), false);
});

test('createWorkerEnv provides controllable clock, isolated fake-indexeddb, and cross-realm send()', async () => {
  const envA = createWorkerEnv({
    scripts: ['post-model.js', 'viewed-store.js'],
    clockNow: 1700000000000,
    globals: { CUSTOM_FLAG: 'worker-a' }
  });
  const envB = createWorkerEnv({
    scripts: ['post-model.js', 'viewed-store.js'],
    clockNow: 1700000005000
  });

  // Clock control inside VM context.
  assert.equal(vm.runInContext('Date.now()', envA.ctx), 1700000000000);
  assert.equal(vm.runInContext('new Date().getTime()', envA.ctx), 1700000000000);
  envA.clock.advance(2500);
  assert.equal(vm.runInContext('Date.now()', envA.ctx), 1700000002500);
  envA.clock.set(1700000010000);
  assert.equal(vm.runInContext('Date.now()', envA.ctx), 1700000010000);
  assert.equal(vm.runInContext('Date.now()', envB.ctx), 1700000005000, 'clocks are independent');
  assert.equal(vm.runInContext('CUSTOM_FLAG', envA.ctx), 'worker-a');

  // IndexedDB isolation between worker environments.
  const storeA = envA.ctx.RTViewedStore.create({
    indexedDB: envA.indexedDB,
    now: () => envA.clock.now
  });
  const storeB = envB.ctx.RTViewedStore.create({
    indexedDB: envB.indexedDB,
    now: () => envB.clock.now
  });
  await storeA.record({
    owner: 't2_self',
    limit: 0,
    item: {
      fullname: 't3_abc',
      id: 'abc',
      title: 'Isolated post',
      subreddit: 'Test',
      author: 'User',
      permalink: '/r/Test/comments/abc/isolated/',
      created: 1700000000
    }
  });
  assert.equal((await storeA.load({ owner: 't2_self', limit: 0 })).length, 1);
  assert.equal((await storeB.load({ owner: 't2_self', limit: 0 })).length, 0, 'IDB is isolated per env');

  // Cross-realm send() produces host-realm objects/arrays so assert.deepEqual works without JSON roundtrip.
  vm.runInContext(
    `chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      Promise.resolve().then(() => reply({ ok: true, echo: [msg.value], url: sender.url }));
      return true;
    });`,
    envA.ctx
  );
  const res = await envA.send({ value: 'ping' });
  assert.equal(Array.isArray(res.echo), true);
  assert.deepEqual(res, { ok: true, echo: ['ping'], url: 'https://www.reddit.com/' });
});

test('installClock and createPage({ clock }) run window timers, Date, performance and rAF on virtual time', async (t) => {
  const { win, clock } = createPage(t, { pretendToBeVisual: true, clock: { now: 1_700_000_000_000 } });
  assert.equal(helpers.clockFor(win), clock);
  win.eval(`window.log = [];
    setTimeout(() => {
      log.push(['timeout', Date.now(), performance.now()]);
      Promise.resolve().then(() => setTimeout(() => log.push('chained'), 100));
    }, 250);
    requestAnimationFrame(() => log.push('frame'));`);
  const started = Date.now();
  await clock.tickAsync(200);
  assert.deepEqual([...win.log], ['frame']);
  await clock.tickAsync(200);
  assert.deepEqual(JSON.parse(JSON.stringify(win.log)), [
    'frame',
    ['timeout', 1_700_000_000_250, 250],
    'chained'
  ]);
  assert.ok(Date.now() - started < 200, 'virtual time does not wait on the wall clock');
  await flushAnimationFrames(win, 2);

  const sandbox = vm.createContext({ setTimeout, clearTimeout, Date });
  const vmClock = helpers.installClock(t, sandbox, { now: 5 });
  vm.runInContext('globalThis.hit = 0; setTimeout(() => { globalThis.hit = Date.now(); }, 1000);', sandbox);
  await vmClock.tickAsync(1000);
  assert.equal(sandbox.hit, 1005);
});

test('createClocks ticks every open window, drops a closed window and uninstalls in t.after', async (t) => {
  const { JSDOM } = require('jsdom');
  const hits = [];
  await t.test('tracked windows', async (sub) => {
    const clocks = helpers.createClocks(sub, { turns: 1 });
    const a = new JSDOM('<!doctype html>', { runScripts: 'outside-only' }).window;
    const b = new JSDOM('<!doctype html>', { runScripts: 'outside-only' }).window;
    sub.after(() => b.close());
    clocks.install(a);
    clocks.install(b);
    assert.equal(clocks.all.length, 2);
    a.setTimeout(() => hits.push('a'), 100);
    b.setTimeout(() => hits.push('b'), 100);
    await clocks.tick(99);
    assert.deepEqual(hits, []);
    await clocks.tick(1);
    assert.deepEqual(hits.sort(), ['a', 'b']);

    // A closed window leaves the set (ticking its clock would hang) and its clock is uninstalled.
    a.close();
    assert.equal(clocks.all.length, 1);
    await clocks.tick(10);

    // until() pumps virtual time until a page promise settles, and rejects when it never does.
    const done = new Promise((resolve) => b.setTimeout(() => resolve('late'), 1000));
    assert.equal(await clocks.until(done, { step: 100 }), 'late');
    const never = new Promise(() => {});
    await assert.rejects(clocks.until(never, { step: 10, limit: 3 }), /Timed out/);

    // reset() forgets windows without uninstalling.
    clocks.reset();
    assert.equal(clocks.all.length, 0);
  });

  const outer = helpers.createClocks();
  const win = new JSDOM('<!doctype html>', { runScripts: 'outside-only' }).window;
  const original = win.setTimeout;
  outer.install(win);
  assert.notEqual(win.setTimeout, original, 'install fakes the window timers');
  outer.dispose();
  assert.equal(win.setTimeout, original, 'dispose uninstalls without a t');
  assert.equal(outer.all.length, 0);
  win.close();
});

test('installClock without a test context ends with its window, and uninstall is idempotent', () => {
  const { JSDOM } = require('jsdom');
  const win = new JSDOM('<!doctype html>', { runScripts: 'outside-only' }).window;
  const original = win.setTimeout;
  const clock = helpers.installClock(null, win);
  assert.notEqual(win.setTimeout, original, 'install fakes the window timers');
  assert.equal(helpers.clockFor(win), clock);
  win.close();
  assert.equal(win.setTimeout, original, 'closing the window uninstalls its clock');
  assert.equal(helpers.clockFor(win), null);
  assert.deepEqual(clock.uninstall(), [], 'a second uninstall is a no-op');

  // Uninstalling early (a suite's own cleanup) leaves the later window close safe.
  const early = new JSDOM('<!doctype html>', { runScripts: 'outside-only' }).window;
  const earlyOriginal = early.setTimeout;
  helpers.installClock(null, early).uninstall();
  assert.equal(early.setTimeout, earlyOriginal);
  assert.equal(helpers.clockFor(early), null);
  assert.doesNotThrow(() => early.close());
});
