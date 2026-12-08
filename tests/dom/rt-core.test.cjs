const { withRuntime } = require('../helpers/runtime.cjs');
const { compactCss } = require('../helpers/css.cjs');
const { stylePage } = require('../helpers/computed-style.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { installClock } = require('../helpers/clock.cjs');

const coreSource = fs.readFileSync(path.join(__dirname, '../../extension/rt-core.js'), 'utf8');
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setupCore(
  t,
  {
    url = 'https://www.reddit.com/',
    localBoot = null,
    settingsResponse = { ok: true, settings: { smoothFeeds: true, commentThreadlines: 'classic' } },
    sendMessageImpl,
    virtual = false
  } = {}
) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><main></main></body></html>', {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const W = dom.window;
  t.after(() => W.close());
  const clock = virtual ? installClock(t, W) : null; // core timers on virtual time when a test ticks them

  if (localBoot !== null) {
    W.localStorage.setItem(
      'rt-boot-cfg-v1',
      typeof localBoot === 'string' ? localBoot : JSON.stringify(localBoot)
    );
  }

  const frames = [];
  W.requestAnimationFrame = (fn) => {
    frames.push(fn);
    return frames.length;
  };

  const ipcs = [];
  const runtimeListeners = [];
  const storageListeners = [];
  W.chrome = {
    runtime: {
      id: 'ext-own',
      async sendMessage(msg) {
        ipcs.push(msg);
        if (sendMessageImpl) return sendMessageImpl(msg);
        return settingsResponse;
      },
      onMessage: {
        addListener(fn) {
          runtimeListeners.push(fn);
        }
      }
    },
    storage: {
      onChanged: {
        addListener(fn) {
          storageListeners.push(fn);
        }
      }
    }
  };

  W.eval(withRuntime(coreSource));
  return {
    W,
    clock,
    D: W.document,
    core: W.RTCore,
    ipcs,
    flushRaf() {
      while (frames.length) frames.shift()();
    },
    emitRuntime(msg, sender = { id: 'ext-own' }) {
      for (const fn of runtimeListeners) fn(msg, sender);
    },
    emitStorage(changes, area = 'local') {
      for (const fn of storageListeners) fn(changes, area);
    }
  };
}

test('shared runtime verifies the current owner and leaves parsed custom elements inert until insertion', (t) => {
  const dom = new JSDOM('<shreddit-app logged-in-user-id="T2_First"></shreddit-app>', {
    runScripts: 'outside-only',
    url: 'https://www.reddit.com/'
  });
  const W = dom.window;
  const { document } = W;
  t.after(() => W.close());
  W.eval(withRuntime(coreSource));

  const app = document.querySelector('shreddit-app');
  assert.equal(W.RTCore.account(document), '', 'the app has not confirmed a sign-in');
  app.setAttribute('user-logged-in', 'true');
  assert.equal(W.RTCore.account(document), 't2_first');
  app.setAttribute('logged-in-user-id', 'T2_Second');
  assert.equal(W.RTCore.account(document), 't2_second');
  app.setAttribute('logged-in-user-id', 'not-a-fullname');
  assert.equal(W.RTCore.account(document), '');
  app.setAttribute('logged-in-user-id', 'T2_First');
  app.setAttribute('user-logged-in', 'false');
  assert.equal(W.RTCore.account(document), '');

  let constructed = 0;
  W.customElements.define(
    'rt-parser-probe',
    class extends W.HTMLElement {
      constructor() {
        super();
        constructed++;
      }
    }
  );
  const element = W.RTCore.parseElement(document, '<rt-parser-probe></rt-parser-probe>');
  assert.notEqual(element.ownerDocument, document);
  assert.equal(constructed, 0);
  document.body.append(document.adoptNode(element));
  assert.equal(constructed, 1);
});

test('RTCore.settings shares one get-settings IPC, mirrors allowlisted primitives cleanly, and ignores foreign senders', async (t) => {
  const { W, core, ipcs, emitRuntime, emitStorage } = setupCore(t, {
    localBoot: {
      commentThreadlines: 'muted',
      evilCookie: 'secret',
      badArr: [1, 2],
      longStr: 'x'.repeat(100)
    },
    settingsResponse: {
      ok: true,
      settings: { commentThreadlines: 'autumn', backToTop: true, stolenToken: 'abc' }
    }
  });

  // Sync mirror reads only allowlisted UI primitives.
  assert.deepEqual(JSON.parse(JSON.stringify(core.settings.readSync())), { commentThreadlines: 'muted' });

  const events = [];
  const unsub1 = core.settings.subscribe((s, meta) => events.push(['s1', s, meta]));
  const unsub2 = core.settings.subscribe((s, meta) => events.push(['s2', s, meta]));

  // Both subscribers got immediate sync delivery from mirror before IPC finished.
  assert.equal(events[0][0], 's1');
  assert.deepEqual(JSON.parse(JSON.stringify(events[0][1])), { commentThreadlines: 'muted' });
  assert.equal(events[0][2].sync, true);
  assert.equal(events[1][0], 's2');
  assert.equal(events[1][2].sync, true);
  assert.equal(ipcs.length, 1, 'multiple callers coalesce into a single get-settings IPC');

  // Extra getResponse/get reuses memoized promise.
  const [rA, rB] = await Promise.all([core.settings.getResponse(), core.settings.get()]);
  assert.equal(rA.ok, true);
  assert.equal(rB.commentThreadlines, 'autumn');
  assert.equal(ipcs.length, 1);

  await settle();
  const mirrorAfterWorker = JSON.parse(W.localStorage.getItem('rt-boot-cfg-v1'));
  assert.deepEqual(mirrorAfterWorker, { commentThreadlines: 'autumn', backToTop: true });
  assert.equal('stolenToken' in mirrorAfterWorker, false, 'non-allowlisted keys never enter rt-boot-cfg-v1');

  // Foreign extension sender is ignored.
  const countBefore = events.length;
  emitRuntime(
    { scope: 'rt-posts', action: 'settings-changed', settings: { backToTop: false } },
    { id: 'foreign-ext' }
  );
  assert.equal(events.length, countBefore);

  // Valid runtime settings-changed pushes live update and updates boot mirror.
  emitRuntime({
    scope: 'rt-posts',
    action: 'settings-changed',
    settings: { commentThreadlines: 'classic', backToTop: false }
  });
  assert.equal(events.at(-1)[1].commentThreadlines, 'classic');
  assert.equal(JSON.parse(W.localStorage.getItem('rt-boot-cfg-v1')).commentThreadlines, 'classic');

  unsub1();
  emitStorage({ 'rt-settings-v1': { newValue: { commentThreadlines: 'off', backToTop: true } } });
  assert.equal(events.filter((e) => e[0] === 's2').at(-1)[1].backToTop, true);
  unsub2();
});

test('RTCore ignores duplicate live settings and a stale initial reply cannot replace the current read', async (t) => {
  let resolveInitial;
  const { core, emitRuntime, emitStorage, ipcs } = setupCore(t, {
    sendMessageImpl: () =>
      new Promise((resolve) => {
        resolveInitial = resolve;
      })
  });
  const events = [];
  const unsubscribe = core.settings.subscribe((settings, meta) =>
    events.push([settings?.backToTop, meta.source])
  );
  const initial = core.settings.get();
  emitStorage({ 'rt-settings-v1': { newValue: { backToTop: false, extra: ['a'] } } });
  emitRuntime({
    scope: 'rt-posts',
    action: 'settings-changed',
    settings: { extra: ['a'], backToTop: false }
  });
  resolveInitial({ ok: true, settings: { backToTop: true } });
  assert.equal((await initial).backToTop, false);
  assert.equal((await core.settings.get()).backToTop, false);
  assert.deepEqual(events, [[false, 'change']]);
  assert.equal(ipcs.length, 1);
  unsubscribe();
});

test('RTCore.observer pools a single MutationObserver lazily, batches per frame, and watchSelector cleans up on unsubscribe', async (t) => {
  const { W, D, core, flushRaf } = setupCore(t);
  let observerConstructions = 0;
  let disconnects = 0;
  const OrigMO = W.MutationObserver;
  W.MutationObserver = class extends OrigMO {
    constructor(cb) {
      super(cb);
      observerConstructions++;
    }
    disconnect() {
      disconnects++;
      return super.disconnect();
    }
  };

  D.body.innerHTML = '<div class="item" id="i0"></div>';
  const addedIds = [];
  const removedIds = [];
  const off1 = core.observer.watchSelector('.item', {
    onAdd: (el) => addedIds.push(el.id),
    onRemove: (el) => removedIds.push(el.id)
  });
  assert.deepEqual(addedIds, ['i0'], 'existing elements delivered synchronously');
  const nativeRecords = [];
  const offRecords = core.observer.subscribeRecords((records) => nativeRecords.push(...records));

  const n1 = D.createElement('div');
  n1.className = 'wrap';
  n1.innerHTML = '<div class="item" id="i1"></div>';
  D.body.append(n1);
  await settle();
  assert.ok(nativeRecords.some((record) => record.target === D.body && record.addedNodes[0] === n1));
  assert.deepEqual(addedIds, ['i0'], 'frame subscriber has not flushed yet');
  flushRaf();
  assert.deepEqual(addedIds, ['i0', 'i1']);

  n1.remove();
  await settle();
  flushRaf();
  assert.deepEqual(removedIds, ['i1']);

  // Re-adding triggers onAdd again because seen WeakSet dropped removed element.
  D.body.append(n1);
  await settle();
  flushRaf();
  assert.deepEqual(addedIds, ['i0', 'i1', 'i1']);

  off1();
  assert.equal(disconnects, 0, 'native delivery still owns the shared observer');
  offRecords();
  const n2 = D.createElement('div');
  n2.className = 'item';
  n2.id = 'i2';
  D.body.append(n2);
  await settle();
  flushRaf();
  assert.deepEqual(addedIds, ['i0', 'i1', 'i1'], 'no notifications after unsubscribe');
  assert.equal(observerConstructions, 1, 'lazy observer created once on first subscription');
  assert.equal(disconnects, 1, 'unsubscribing the sole watcher disconnects the pooled observer');
});

test('the shared native observer isolates attribute subscriptions and removes their filters on unsubscribe', async (t) => {
  const { W, D, core } = setupCore(t);
  const configs = [];
  const Observer = W.MutationObserver;
  let creates = 0;
  W.MutationObserver = class extends Observer {
    constructor(callback) {
      super(callback);
      creates++;
    }
    observe(target, config) {
      configs.push(config);
      return super.observe(target, config);
    }
  };
  const children = [],
    name = [],
    state = [];
  const offChildren = core.observer.subscribeRecords((records) => children.push(...records));
  const offName = core.observer.subscribeRecords((records) => name.push(...records), ['aria-label']);
  const offState = core.observer.subscribeRecords((records) => state.push(...records), ['hidden']);
  assert.equal(creates, 1);
  assert.deepEqual([...configs.at(-1).attributeFilter], ['aria-label', 'hidden']);

  D.body.append(D.createElement('main'));
  D.body.setAttribute('aria-label', 'Subreddit');
  D.body.setAttribute('hidden', '');
  await settle();
  assert.deepEqual(
    children.map((record) => record.type),
    ['childList']
  );
  assert.deepEqual(
    name.map((record) => record.attributeName),
    [null, 'aria-label']
  );
  assert.deepEqual(
    state.map((record) => record.attributeName),
    [null, 'hidden']
  );

  offName();
  assert.deepEqual([...configs.at(-1).attributeFilter], ['hidden']);
  offState();
  assert.equal(configs.at(-1).attributeFilter, undefined);
  offChildren();
});

test('RTCore.observer tears down its MutationObserver when the last subscriber leaves and restarts on next subscribe', async (t) => {
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'https://www.reddit.com/',
    runScripts: 'outside-only'
  });
  const W = dom.window;
  t.after(() => W.close());
  let observes = 0;
  let disconnects = 0;
  const OrigMO = W.MutationObserver;
  W.MutationObserver = class extends OrigMO {
    observe(target, opts) {
      observes++;
      return super.observe(target, opts);
    }
    disconnect() {
      disconnects++;
      return super.disconnect();
    }
  };
  W.eval(withRuntime(coreSource));
  assert.equal(observes, 0, 'idle RTCore does not start MutationObserver until first subscriber');

  const u1 = W.RTCore.observer.subscribe(() => {});
  const u2 = W.RTCore.observer.subscribe(() => {});
  assert.equal(observes, 1, 'multiple subscribers share one MutationObserver');
  u1();
  assert.equal(disconnects, 0);
  u2();
  assert.equal(disconnects, 1, 'last unsubscribe disconnects shared observer');
});

test('RTCore.routes fires on navigation API, popstate, reddit:route, and deduplicates identical URLs', (t) => {
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'https://www.reddit.com/r/pics/',
    runScripts: 'outside-only'
  });
  const W = dom.window;
  t.after(() => W.close());
  const navBus = new W.EventTarget();
  W.navigation = navBus;
  W.eval(withRuntime(coreSource));

  const seen = [];
  const off = W.RTCore.routes.subscribe((info) => seen.push([info.pathname, info.navType]));

  W.history.pushState({}, '', '/r/pics/comments/abc12/post/');
  const navEv = new W.Event('currententrychange');
  navEv.navigationType = 'push';
  navBus.dispatchEvent(navEv);
  assert.deepEqual(seen, [['/r/pics/comments/abc12/post/', 'push']]);

  // Duplicate URL via popstate or non-persisted initial pageshow without URL change is deduplicated.
  W.dispatchEvent(new W.PopStateEvent('popstate'));
  const psInitial = new W.Event('pageshow');
  psInitial.persisted = false;
  W.dispatchEvent(psInitial);
  assert.equal(seen.length, 1);

  // Persisted bfcache pageshow still notifies even on the same URL.
  const psBfcache = new W.Event('pageshow');
  psBfcache.persisted = true;
  W.dispatchEvent(psBfcache);
  assert.equal(seen.length, 2);
  assert.equal(seen[1][1], 'pageshow');

  // Forced reddit:route delivers current route even if href matched.
  W.document.dispatchEvent(new W.CustomEvent('reddit:route'));
  assert.equal(seen.length, 3);
  assert.equal(seen[2][1], 'reddit');

  off();
});

test('RTCore.adoptStyles manages <style> fallback cleanly when CSSStyleSheet is unavailable and removes empty styles', (t) => {
  const { W, D, core } = setupCore(t);
  // Test fallback in jsdom (or force fallback check).
  const el1 = core.adoptStyles(D, 'rt-test', 'body { color: red; }');
  assert.ok(el1);
  assert.equal(D.querySelectorAll('[data-rt-sheet="rt-test"]').length <= 1, true);

  core.adoptStyles(D, 'rt-test', 'body { color: blue; }');
  const styleEl = D.querySelector('[data-rt-sheet="rt-test"]');
  if (styleEl) {
    assert.equal(styleEl.textContent, 'body { color: blue; }');
  } else {
    assert.ok(D.adoptedStyleSheets.includes(el1));
  }

  core.adoptStyles(D, 'rt-test', '');
  assert.equal(D.querySelector('[data-rt-sheet="rt-test"]'), null);
});

// The Back/Forward bar: Reddit's navigation-indicator rule is a 150 ms timer, so nothing is added before it fires.
function barPage(
  t,
  { url = 'https://www.reddit.com/r/pics/comments/abc12/post/', html, navigation = true, settings } = {}
) {
  const dom = new JSDOM(
    html || '<!doctype html><main><shreddit-comment-tree></shreddit-comment-tree></main>',
    { url, runScripts: 'outside-only' }
  );
  const W = dom.window;
  t.after(() => W.close());
  const clock = installClock(t, W); // the bar's reveal and settle timers run on virtual time
  if (settings) W.localStorage.setItem('rt-boot-cfg-v1', JSON.stringify(settings));
  const runtimeListeners = [];
  W.chrome = {
    runtime: {
      id: 'ext-own',
      sendMessage: () => new Promise(() => {}),
      onMessage: { addListener: (fn) => runtimeListeners.push(fn), removeListener() {} }
    },
    storage: { onChanged: { addListener() {}, removeListener() {} } }
  };
  const pushSettings = (next) => {
    for (const fn of runtimeListeners)
      fn({ scope: 'rt-posts', action: 'settings-changed', settings: next }, { id: 'ext-own' });
  };
  let nav = null;
  if (navigation) {
    nav = new W.EventTarget();
    nav.currentEntry = { index: 3, url };
    nav.transition = null;
    W.navigation = nav;
  }
  W.eval(withRuntime(coreSource));
  const bar = () => W.document.querySelector('[data-rt-ui="nav-progress"]');
  const traverse = (to, index) => {
    const event = new W.Event('navigate');
    event.navigationType = 'traverse';
    event.destination = { url: 'https://www.reddit.com' + to, index };
    nav.dispatchEvent(event);
  };
  const settleTraverse = (to, index) => {
    W.history.pushState({}, '', to);
    nav.currentEntry = { index, url: W.location.href };
    nav.transition = { navigationType: 'traverse' };
    nav.dispatchEvent(new W.Event('navigatesuccess'));
    nav.transition = null;
    W.dispatchEvent(new W.PopStateEvent('popstate'));
  };
  return { W, clock, nav, bar, traverse, settleTraverse, pushSettings };
}

test('Back shows nothing for 150 ms, then sweeps until Reddit replaces the page, then slides up', async (t) => {
  const { W, clock, nav, bar, traverse } = barPage(t, { settings: { loadingBar: 'back' } });
  const off = W.RTCore.routes.subscribe(() => {});
  traverse('/r/pics/', 2);
  assert.equal(bar(), null, 'nothing is added before Reddit’s 150 ms timer');
  await clock.tickAsync(149);
  assert.equal(bar(), null);
  await clock.tickAsync(1);
  const shown = bar();
  assert.ok(shown, 'the timer reveals the sweep');
  assert.equal(shown.classList.contains('is-animating'), true);

  W.history.pushState({}, '', '/r/pics/');
  const commit = new W.Event('currententrychange');
  commit.navigationType = 'traverse';
  commit.from = { index: 3, url: 'https://www.reddit.com/r/pics/comments/abc12/post/' };
  nav.currentEntry = { index: 2, url: W.location.href };
  nav.dispatchEvent(commit);
  W.dispatchEvent(new W.PopStateEvent('popstate'));
  assert.equal(bar(), shown, 'commit and popstate share the bar');
  // A success without a traversal in progress (nobody took the navigation over) is no end.
  nav.dispatchEvent(new W.Event('navigatesuccess'));
  assert.equal(shown.classList.contains('is-finishing'), false);

  const main = W.document.querySelector('main');
  main.querySelector('shreddit-comment-tree').append(W.document.createElement('shreddit-post'));
  await clock.tickAsync(40);
  assert.equal(
    shown.classList.contains('is-finishing'),
    false,
    'changes in the outgoing page do not settle it'
  );
  main.replaceChildren(W.document.createElement('shreddit-feed'));
  await clock.tickAsync(40);
  assert.equal(shown.classList.contains('is-finishing'), true);
  await clock.tickAsync(250);
  assert.equal(bar(), null, 'gone after the 250 ms slide-up');
  off();
});

test('a Back that lands inside one busy task completes with a short sweep once the page is back', async (t) => {
  // Measured in Firefox 161 and Brave: Reddit restores a cached Back in one 110-300 ms task with no frame. The old bar
  // was then first seen already full, sliding away; now it sweeps to full in 180 ms and slides up over 250 ms.
  const { W, clock, bar, traverse, settleTraverse } = barPage(t, { settings: { loadingBar: 'back' } });
  const off = W.RTCore.routes.subscribe(() => {});
  const added = [];
  new W.MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) added.push(node.className);
  }).observe(W.document.documentElement, { childList: true });
  traverse('/r/pics/', 2);
  W.document.querySelector('main').replaceChildren(W.document.createElement('shreddit-feed'));
  settleTraverse('/r/pics/', 2); // the same task: no timer has run
  await clock.tickAsync(0);
  assert.deepEqual(added, ['rt-nav-progress is-completing'], 'one bar, sweeping, never the 15 s sweep');
  await clock.tickAsync(180);
  assert.equal(bar().className, 'rt-nav-progress is-finishing');
  await clock.tickAsync(250);
  assert.equal(bar(), null);
  off();
});

test('a reveal that runs late, after the destination replaced the page, completes instead of starting a sweep', async (t) => {
  const { W, clock, bar } = barPage(t, {
    navigation: false,
    settings: { loadingBar: 'back' }
  });
  const off = W.RTCore.routes.subscribe(() => {});
  W.history.pushState({}, '', '/r/pics/');
  W.dispatchEvent(new W.PopStateEvent('popstate'));
  // The page swaps before the timer runs, with no frame in between for the observer.
  W.document.querySelector('main').replaceChildren(W.document.createElement('shreddit-feed'));
  await clock.tickAsync(150);
  assert.equal(bar()?.className, 'rt-nav-progress is-completing');
  await clock.tickAsync(180 + 250);
  assert.equal(bar(), null);
  off();
});

test('the loading bar choice: Reddit’s own by default, ours only on Back, Off hides Reddit’s too', async (t) => {
  const run = async (settings, index) => {
    const { W, clock, bar, traverse } = barPage(t, { settings });
    const off = W.RTCore.routes.subscribe(() => {});
    traverse('/r/pics/', index);
    await clock.tickAsync(160);
    const result = [Boolean(bar()), W.document.documentElement.hasAttribute('data-rt-no-loading-bar')];
    off();
    return result;
  };
  assert.deepEqual(await run(undefined, 2), [false, false], 'On (default): nothing of ours on Back');
  assert.deepEqual(await run(undefined, 4), [false, false], 'Forward is Reddit’s own');
  assert.deepEqual(await run({ loadingBar: 'back' }, 2), [true, false], 'On + Back: Back shows ours');
  assert.deepEqual(await run({ loadingBar: 'back' }, 4), [false, false], 'and Forward still is Reddit’s');
  assert.deepEqual(
    await run({ loadingBar: 'off' }, 2),
    [false, true],
    'Off: none of ours and Reddit’s hidden'
  );
});

test('Off hides Reddit’s navigation-indicator and only then', (t) => {
  const raw = fs.readFileSync(path.join(__dirname, '../../extension/post-discovery.css'), 'utf8');
  const page = stylePage(t, raw, '<navigation-indicator></navigation-indicator>');
  assert.notEqual(page.style('navigation-indicator').display, 'none');
  page.doc.documentElement.setAttribute('data-rt-no-loading-bar', '');
  assert.equal(page.style('navigation-indicator').display, 'none');
});

test('choosing On or Off removes a Back bar at once, timers included', async (t) => {
  const { W, clock, bar, traverse, pushSettings } = barPage(t, { settings: { loadingBar: 'back' } });
  const off = W.RTCore.routes.subscribe(() => {});
  const offSettings = W.RTCore.settings.subscribe(() => {});
  traverse('/r/pics/', 2);
  await clock.tickAsync(160);
  assert.ok(bar());
  pushSettings({ loadingBar: 'on' });
  assert.equal(bar(), null);
  await clock.tickAsync(6000);
  assert.equal(bar(), null);
  pushSettings({ loadingBar: 'off' });
  assert.equal(W.document.documentElement.hasAttribute('data-rt-no-loading-bar'), true);
  pushSettings({ loadingBar: 'back' });
  assert.equal(W.document.documentElement.hasAttribute('data-rt-no-loading-bar'), false);
  offSettings();
  off();
});

test('without the Navigation API, Back and Forward are told apart by the addresses this tab visited', async (t) => {
  const { W, clock, bar } = barPage(t, {
    url: 'https://www.reddit.com/r/pics/',
    html: '<main><shreddit-feed></shreddit-feed></main>',
    navigation: false,
    settings: { loadingBar: 'back' }
  });
  const off = W.RTCore.routes.subscribe(() => {});
  const go = async (to, popstate) => {
    W.history.pushState({}, '', to);
    if (popstate) W.dispatchEvent(new W.PopStateEvent('popstate'));
    else W.document.dispatchEvent(new W.Event('reddit:route'));
    await clock.tickAsync(160);
    const shown = Boolean(bar());
    W.dispatchEvent(new W.PageTransitionEvent('pagehide')); // leaves no bar or timer behind
    return shown;
  };
  assert.equal(await go('/r/pics/comments/abc12/post/', false), false, 'a new page is Reddit’s own');
  assert.equal(await go('/r/pics/', true), true, 'Back shows ours');
  assert.equal(await go('/r/pics/comments/abc12/post/', true), false, 'Forward is Reddit’s own');
  off();
});

test('hash changes are ignored, a new traversal restarts the bar, and leaving the page removes it', async (t) => {
  const { W, clock, bar } = barPage(t, {
    url: 'https://www.reddit.com/r/pics/',
    html: '<main><shreddit-feed></shreddit-feed></main>',
    navigation: false,
    settings: { loadingBar: 'back' }
  });
  const off = W.RTCore.routes.subscribe(() => {});
  W.history.pushState({}, '', '/r/pics/#comments');
  W.dispatchEvent(new W.PopStateEvent('popstate'));
  await clock.tickAsync(160);
  assert.equal(bar(), null, 'hash-only changes are ignored');
  W.history.pushState({}, '', '/r/pics/new/');
  W.dispatchEvent(new W.PopStateEvent('popstate'));
  await clock.tickAsync(160);
  const first = bar();
  assert.ok(first);
  W.history.pushState({}, '', '/r/pics/top/');
  W.dispatchEvent(new W.PopStateEvent('popstate'));
  assert.equal(bar(), null, 'the next traversal waits for its own timer');
  await clock.tickAsync(160);
  assert.ok(bar());
  assert.notEqual(bar(), first, 'rapid traversals get a new animation');
  assert.equal(W.document.querySelectorAll('[data-rt-ui="nav-progress"]').length, 1);
  W.dispatchEvent(new W.PageTransitionEvent('pagehide', { persisted: true }));
  assert.equal(bar(), null);
  off();
});

test('the Back/Forward bar styles keep Reddit navigation-indicator pacing', (t) => {
  const raw = fs.readFileSync(path.join(__dirname, '../../extension/post-discovery.css'), 'utf8');
  const css = compactCss(raw);
  const page = stylePage(
    t,
    raw,
    '<div class="rt-nav-progress is-animating"></div><div class="rt-nav-progress is-finishing"></div>'
  );
  // No CSS delay: the 150 ms is a timer that, like Reddit's, cannot run while the page is busy.
  assert.equal(
    page.style('.is-animating').animation,
    'rt-nav-progress-expand 15s cubic-bezier(0.21, 0.62, 0.15, 0.99) 1 forwards'
  );
  assert.equal(page.style('.is-finishing').animation, 'rt-nav-progress-hide 250ms ease-out 1 forwards');
  const completing = stylePage(t, raw, '<div class="rt-nav-progress is-completing"></div>');
  assert.equal(
    completing.style('.is-completing').animation,
    'rt-nav-progress-complete 180ms cubic-bezier(0.21, 0.62, 0.15, 0.99) 1 forwards'
  );
  // structural: @keyframes are not computed by jsdom
  assert.match(
    css,
    /@keyframes rt-nav-progress-expand\{from\{transform:scaleX\(0\)\}to\{transform:scaleX\(\.99\)\}\}/
  );
  assert.match(
    css,
    /@keyframes rt-nav-progress-hide\{from\{transform:translateY\(0\)\}to\{transform:translateY\(-100%\)\}\}/
  );
  assert.match(
    css,
    /@keyframes rt-nav-progress-complete\{from\{transform:scaleX\(0\)\}to\{transform:scaleX\(1\)\}\}/
  );
});

test('RTCore.observer delivers in a hidden tab, which runs no frames, instead of keeping every removed node', async (t) => {
  const { D, core, clock } = setupCore(t, { virtual: true });
  Object.defineProperty(D, 'hidden', { configurable: true, get: () => true });
  const batches = [];
  core.observer.subscribe((batch) => batches.push(batch));
  const el = D.createElement('p');
  D.body.append(el);
  await settle();
  el.remove();
  await clock.tickAsync(320);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].removed.length, 1);
});

test('RTCore.routes reports one settled event for an address, however often it is written again', (t) => {
  const dom = new JSDOM('<!doctype html><body></body>', {
      url: 'https://www.reddit.com/r/pics/',
      runScripts: 'outside-only'
    }),
    W = dom.window;
  t.after(() => W.close());
  W.navigation = new W.EventTarget();
  W.eval(withRuntime(coreSource));
  const seen = [],
    settled = () => W.navigation.dispatchEvent(new W.Event('navigatesuccess'));
  W.RTCore.routes.subscribe((d) => {
    if (d.navType === 'settled') seen.push(d.pathname);
  });
  settled();
  settled();
  settled();
  W.history.pushState({}, '', '/r/aww/');
  settled();
  settled();
  W.history.pushState({}, '', '/r/pics/');
  settled();
  assert.deepEqual(seen, ['/r/pics/', '/r/aww/', '/r/pics/']);
});

test('a post that finishes loading after the reader scrolled keeps them where they are', async (t) => {
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'https://www.reddit.com/',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const W = dom.window;
  t.after(() => W.close());
  const nav = new W.EventTarget();
  W.navigation = nav;
  let y = 0;
  Object.defineProperty(W, 'scrollY', { get: () => y, configurable: true });
  W.scrollTo = (o) => {
    y = o.top;
  };
  W.eval(withRuntime(coreSource));
  const off = W.RTCore.routes.subscribe(() => {});
  const start = (type) => {
    const e = new W.Event('navigate');
    e.navigationType = type;
    e.destination = { url: 'https://www.reddit.com/r/x/comments/abc/t/' };
    nav.dispatchEvent(e);
  };
  const scrollBy = (dy) => {
    W.dispatchEvent(new W.Event('wheel'));
    y += dy;
    W.dispatchEvent(new W.Event('scroll'));
  };
  start('push');
  scrollBy(300);
  scrollBy(250);
  y = 0; // the browser's reset as Reddit's loading ends
  nav.dispatchEvent(new W.Event('navigatesuccess'));
  assert.equal(y, 550, 'put back where the reader was');
  // Without the reader scrolling, the reset is the page's own and stays.
  start('push');
  y = 0;
  nav.dispatchEvent(new W.Event('navigatesuccess'));
  assert.equal(y, 0);
  // Back and Forward restore positions themselves: left alone.
  start('traverse');
  scrollBy(400);
  y = 0;
  nav.dispatchEvent(new W.Event('navigatesuccess'));
  assert.equal(y, 0);
  off();
});
