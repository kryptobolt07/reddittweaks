const { stylePage } = require('../helpers/computed-style-pages.cjs');
const { bundleInputs } = require('../helpers/bundle-inputs.cjs');
const { withRuntime } = require('../helpers/runtime.cjs');
const { compactCss } = require('../helpers/css.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { installClock } = require('../helpers/clock.cjs');
const { raw, setup, comment, deletedPage, bannedPage } = require('../helpers/post-discovery.cjs');

test('profile discovery is explicit, deduplicates native posts and stays inline', async (t) => {
  const { W, d, calls } = setup(t);
  await d.ready;
  assert.equal(calls.length, 0);
  assert.equal(d.host.nextElementSibling, d.feed);
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 1);
  assert.equal((d.feed || d.results).querySelectorAll('.rt-native-card:not([hidden])').length, 1);
  assert.match(d.status.textContent, /1 additional post/);
  assert.ok(d.nodes.get('abc12').querySelector('shreddit-post'));
  assert.match((d.feed || d.results).querySelector('[role=img]').title, /public Reddit search/);
  const native = W.document.createElement('shreddit-post');
  native.id = 't3_abc12';
  W.document.querySelector('shreddit-feed').append(native);
  d.scan();
  assert.equal(d.nodes.get('abc12').hidden, true);
  assert.equal(W.document.querySelectorAll('shreddit-post[id="t3_abc12"]').length, 2);
  assert.equal(d.nodes.get('abc12').dataset.rtNativeState, 'ready');
  assert.ok(d.nodes.get('abc12').querySelector('shreddit-post'));
});
test('pagination uses Reddit cursors while refresh starts at the newest page', async (t) => {
  const { d, calls } = setup(t, {
    reddit: async () => ({ posts: [raw()], after: 't3_abc12', hasMore: true })
  });
  await d.ready;
  await d.loadReddit();
  await d.loadMore();
  await d.loadReddit();
  assert.equal(calls[0].after, undefined);
  assert.equal(calls[1].after, 't3_abc12');
  assert.equal(calls[2].after, undefined);
  assert.equal(d.moreReddit, true);
});
test('stable profile reconciliation never moves published cards around its own loading sentinel', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get('abc12'),
    content = card.querySelector('shreddit-post'),
    observer = new W.MutationObserver(() => {});
  observer.observe(d.feed, { childList: true });
  d.deduplicate();
  d.deduplicate();
  assert.equal(
    observer.takeRecords().length,
    0,
    'unchanged scans must not remove/reinsert cards or the tail'
  );
  const slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  d.feed.replaceChild(slot, card);
  d.trackVirtualization([{ target: d.feed, addedNodes: [slot], removedNodes: [card] }]);
  observer.takeRecords();
  d.deduplicate();
  assert.equal(observer.takeRecords().length, 0);
  d.feed.replaceChild(card, slot);
  d.trackVirtualization([{ target: d.feed, addedNodes: [card], removedNodes: [slot] }]);
  observer.takeRecords();
  d.deduplicate();
  assert.equal(
    observer.takeRecords().length,
    0,
    'reverse scrolling restores the same card without another move'
  );
  assert.equal(card.querySelector('shreddit-post'), content);
  assert.equal(d.feed.lastElementChild, d.loading);
  observer.disconnect();
});

test('discarding a native placeholder forgets its card while nested swaps and a parked feed retain valid slots', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const feed = d.feed,
    native = feed.querySelector('shreddit-post');
  const placeholder = () =>
    Object.assign(W.document.createElement('div'), { className: 'virtualized-placeholder' });
  const inner = placeholder(),
    outer = placeholder(),
    watcher = new W.MutationObserver(() => {});
  watcher.observe(feed, { childList: true });
  t.after(() => watcher.disconnect());
  native.replaceWith(inner);
  inner.replaceWith(outer);
  d.trackVirtualization(watcher.takeRecords());
  assert.equal(d.feedSlot(native), outer);
  assert.equal(d.virtualOriginal(outer), native);
  assert.equal(d.visibleIds().has(native.id), true);
  outer.replaceWith(inner);
  const restore = watcher.takeRecords();
  d.trackVirtualization(restore);
  d.trackVirtualization(restore);
  assert.equal(d.feedSlot(native), inner);
  const container = feed.parentElement;
  feed.remove();
  d.pruneVirtualSlots(d.virtualNodes.keys());
  assert.equal(d.virtualNodes.get(inner), native, 'the same feed can still restore its slot while parked');
  container.append(feed);
  inner.replaceWith(outer);
  d.trackVirtualization(watcher.takeRecords());
  outer.remove();
  d.trackVirtualization(watcher.takeRecords());
  assert.equal(d.virtualNodes.size, 0);
  assert.equal(d.feedSlot(native), native);
});

test('profile merging still finds the first matching native card when native timestamps are not ordered', async (t) => {
  const { W, d } = setup(t, {
    reddit: async () => ({
      posts: [raw('equal', { created_utc: 1700000040 }), raw('between', { created_utc: 1700000030 })],
      hasMore: false
    })
  });
  await d.ready;
  const feed = d.feed,
    first = feed.querySelector('shreddit-post');
  first.setAttribute('created-timestamp', new Date(1700000040 * 1000).toISOString());
  for (const [id, created] of [
    ['older', 1700000010],
    ['middle', 1700000030]
  ]) {
    const native = W.document.createElement('shreddit-post');
    native.id = 't3_' + id;
    native.setAttribute('created-timestamp', new Date(created * 1000).toISOString());
    feed.insertBefore(native, d.loading);
  }
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nodes.get('equal').nextElementSibling, first, 'equal dates insert before the native card');
  assert.equal(
    d.nodes.get('between').nextElementSibling.id,
    't3_older',
    'the first native match wins, even over a closer timestamp'
  );
});
test('archived text and current deletion status remain separately attributed', async (t) => {
  const { d } = setup(t, {
    settings: { archiveDiscovery: true },
    nativeRender: async (post, node) => {
      node.innerHTML =
        '<shreddit-post><span slot="credit-bar"></span><p slot="text-body">[removed]</p></shreddit-post>';
    },
    reddit: async () => ({ posts: [raw('old12', { selftext: '[removed]' })] })
  });
  await d.ready;
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.match((d.feed || d.results).textContent, /Public text/);
  assert.equal((d.feed || d.results).querySelector('details'), null);
  assert.match((d.feed || d.results).querySelector('[role=img]').title, /Removed on Reddit/);
  assert.match(
    (d.feed || d.results).querySelector('[data-rt-source]').title,
    /Text recovered from Arctic Shift/
  );
});
test('programmatic native pagination defers unpublished older discoveries until the matching native page arrives', async (t) => {
  const { W, d } = setup(t, {
    reddit: async () => ({
      posts: [raw('middle', { created_utc: 1700000020 }), raw('older', { created_utc: 1700000000 })],
      hasMore: false
    })
  });
  await d.ready;
  const native = d.feed.querySelector('shreddit-post');
  native.setAttribute('created-timestamp', new Date(1700000010 * 1000).toISOString());
  const pager = W.document.createElement('faceplate-partial');
  pager.slot = 'load-after';
  pager.setAttribute('loading', 'programmatic');
  pager.setAttribute('src', '/svc/shreddit/profiles/profile_posts-more-posts/new/?after=opaque');
  d.feed.append(pager);
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nodes.get('middle').hidden, false);
  assert.equal(d.nodes.get('older').hidden, true);
  assert.equal(d.nodes.get('older').dataset.deferred, 'older');
  const next = W.document.createElement('shreddit-post');
  next.id = 't3_next';
  next.setAttribute('created-timestamp', new Date(1699999990 * 1000).toISOString());
  d.feed.insertBefore(next, pager);
  d.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nodes.get('older').hidden, false);
  assert.equal(d.nodes.get('older').nextElementSibling, next);
  assert.equal(pager.parentElement, d.feed);
});
test('published cards do not disappear when Reddit replaces its pagination marker', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get('abc12'),
    body = card.firstElementChild;
  d.feed
    .querySelector('shreddit-post')
    .setAttribute('created-timestamp', new Date(1700000010 * 1000).toISOString());
  const pager = W.document.createElement('faceplate-partial');
  pager.slot = 'load-after';
  pager.setAttribute('loading', 'programmatic');
  pager.setAttribute('src', '/svc/shreddit/profiles/profile_posts-more-posts/new/?after=opaque');
  d.feed.append(pager);
  d.scan();
  assert.equal(card.hidden, false);
  assert.equal(card.dataset.deferred, '');
  assert.equal(card.firstElementChild, body);
  assert.equal(card.nextElementSibling, pager);
});
test('a dormant native continuation halo does not block prefetching the next discovery page', async (t) => {
  let observer;
  const requests = [];
  const { W, d } = setup(t, {
    reddit: async (input) => {
      requests.push(input);
      return {
        posts: [raw(input.after ? 'next' : 'first')],
        after: input.after ? null : 'next',
        hasMore: !input.after
      };
    }
  });
  await d.ready;
  d.reset();
  W.IntersectionObserver = class {
    constructor(callback, options) {
      observer = callback;
      assert.equal(options.rootMargin, W.innerHeight * 2 + 'px');
    }
    observe() {}
    disconnect() {}
  };
  d.scan();
  const pager = W.document.createElement('faceplate-partial');
  pager.slot = 'load-after';
  pager.setAttribute('loading', 'programmatic');
  pager.setAttribute('src', '/svc/shreddit/profiles/profile_posts-more-posts/new/?after=opaque');
  pager.innerHTML = '<shreddit-feed-page-loading></shreddit-feed-page-loading>';
  d.feed.append(pager);
  d.feed
    .querySelector('shreddit-post')
    .setAttribute('created-timestamp', new Date(1600000000 * 1000).toISOString()); // the native page reaches back past the discoveries (Hidden defers anything older)
  d.activityMenu.querySelector('[data-rt-activity-filter="hidden"]').click();
  await new Promise((r) => setImmediate(r));
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nativeFeedLoading(), true);
  assert.equal(requests.length, 1);
  d.loading.getBoundingClientRect = () => ({ top: W.innerHeight * 2, bottom: W.innerHeight * 2 + 192 });
  observer([{ target: d.loading, isIntersecting: true }]);
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 2);
  assert.equal(requests[1].after, 'next');
  assert.equal(d.nodes.get('first').hidden, false);
  assert.equal(d.nodes.get('next').hidden, false);
  assert.equal(d.moreReddit, false);
  assert.equal(pager.parentElement, d.feed);
});
test('metadata-only search results restore archived text only after native deletion proof', async (t) => {
  const { d } = setup(t, {
    settings: { postDiscovery: true, archiveDiscovery: true },
    reddit: async () => ({ posts: [raw('old12', { selftext: '', status: 'unknown' })], hasMore: false }),
    nativeRender: async (post, node) => {
      node.innerHTML =
        '<shreddit-post><span slot="credit-bar"></span><p slot="text-body">[deleted]</p></shreddit-post>';
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  const node = d.nodes.get('old12');
  assert.match(node.querySelector('[slot="text-body"]').textContent, /Public text/);
  assert.match(
    node.querySelector('[data-rt-source]').title,
    /Deleted on Reddit.*Text recovered from Arctic Shift/
  );
});
test('unknown search metadata cannot replace available text or import another author’s archive body', async (t) => {
  for (const [body, author] of [
    ['Live native text', 'Example'],
    ['[deleted]', 'Other']
  ]) {
    const { d } = setup(t, {
      settings: { postDiscovery: true, archiveDiscovery: true },
      reddit: async () => ({ posts: [raw('old12', { selftext: '', status: 'unknown' })], hasMore: false }),
      archive: async () => ({
        posts: [raw('old12', { author, selftext: 'Archived candidate' })],
        hasMore: false
      }),
      nativeRender: async (post, node) => {
        node.innerHTML =
          '<shreddit-post><span slot="credit-bar"></span><p slot="text-body">' +
          body +
          '</p></shreddit-post>';
      }
    });
    await d.ready;
    await d.loadReddit();
    await new Promise((r) => setImmediate(r));
    await d.loadArchive();
    await new Promise((r) => setImmediate(r));
    assert.equal(d.nodes.get('old12').querySelector('[slot="text-body"]').textContent, body);
  }
});
test('archive failures preserve visible public results and expose a retryable error', async (t) => {
  const { d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async () => {
      throw Error('Archive is unavailable.');
    }
  });
  await d.ready;
  await d.loadReddit();
  await d.loadArchive();
  assert.equal(d.nodes.get('abc12').isConnected, true);
  assert.equal(d.status.dataset.error, 'true');
  assert.match(d.status.textContent, /unavailable/);
  assert.equal(d.discover.disabled, false);
});
test('SPA navigation rejects stale results and disabling discovery removes the interface', async (t) => {
  let resolve;
  const gate = new Promise((r) => (resolve = r));
  const { W, d } = setup(t, { reddit: () => gate });
  await d.ready;
  const load = d.loadReddit();
  W.history.pushState({}, '', '/user/Other/');
  d.scan();
  resolve({ posts: [raw()] });
  await load;
  assert.equal(d.context.username, 'Other');
  assert.equal(d.nodes.size, 0);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(W.document.querySelector('[data-rt-ui]'), null);
});
test('a late initial settings read cannot undo a newer opt-out', async (t) => {
  let resolve;
  const { d } = setup(t, { readSettings: () => new Promise((r) => (resolve = r)) });
  await Promise.resolve();
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  resolve({ 'rt-settings-v1': { postDiscovery: true } });
  await d.ready;
  assert.equal(d.settings.postDiscovery, false);
  assert.equal(d.host, null);
});
test('post text is inert and spoiler or NSFW snapshots do not leak previews', async (t) => {
  const { d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async () => ({
      posts: [raw('old12', { title: '<img onerror=bad()>', selftext: 'secret NSFW text', over_18: true })]
    }),
    reddit: async () => ({ posts: [] })
  });
  await d.ready;
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.equal((d.feed || d.results).querySelector('img'), null);
  assert.equal((d.feed || d.results).textContent.includes('secret NSFW text'), false);
  assert.match((d.feed || d.results).textContent, /<img onerror=bad\(\)>/);
});
test('cursor pagination continues beyond eight pages without a lifetime request stop', async (t) => {
  let count = 0;
  const { d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async () => {
      count++;
      return { posts: [], before: 1700000000 - count, hasMore: true };
    }
  });
  await d.ready;
  await d.loadArchive();
  for (let i = 0; i < 12; i++) await d.loadArchive({ more: true });
  assert.equal(count, 13);
  assert.equal(d.pages, 13);
  assert.equal(d.moreArchive, true);
});
test('post detail adds a separate archive snapshot and leaves the native post intact', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/r/example/comments/abc12/title/',
    settings: { archiveDiscovery: true },
    archive: async () => ({ posts: [raw('abc12', { selftext: 'Original archived text' })] }),
    reddit: async () => ({ posts: [raw('abc12', { selftext: '[deleted]' })] })
  });
  await d.ready;
  const native = W.document.querySelector('shreddit-post');
  native.append(W.document.createTextNode('Native deleted placeholder'));
  await d.loadDetail();
  assert.match(native.textContent, /Native deleted placeholder/);
  assert.equal(d.host.previousElementSibling, native);
  assert.equal(native.contains(d.host), false);
  assert.match((d.feed || d.results).textContent, /Original archived text/);
  assert.match(d.status.textContent, /Deleted on Reddit/);
});
test('unsupported profile tabs and old Reddit are not modified', async (t) => {
  const { d } = setup(t, { url: 'https://www.reddit.com/user/Example/saved/' });
  await d.ready;
  assert.equal(d.host, null);
  assert.equal(d.settings.archiveDiscovery, false);
});

test('current live restrictions also protect older unmarked detail snapshots', async (t) => {
  const { d } = setup(t, {
    url: 'https://www.reddit.com/comments/abc12/title/',
    settings: { archiveDiscovery: true },
    archive: async () => ({ posts: [raw('abc12', { selftext: 'Restricted original' })] }),
    reddit: async () => ({ posts: [raw('abc12', { selftext: '[removed]', over_18: true })] })
  });
  await d.ready;
  await d.loadDetail();
  const box = (d.feed || d.results).querySelector('.rt-sensitive');
  assert.ok(box.querySelector('.rt-sensitive-content').textContent.includes('Restricted original'));
  assert.equal(box.querySelector('.rt-sensitive-reveal').textContent, 'View NSFW content');
});
test('comments tab discovers and displays comments with stable source identity', async (t) => {
  const { d, calls } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({ posts: [comment()], hasMore: false })
  });
  await d.ready;
  await d.loadReddit();
  assert.equal(calls[0].kind, 'comment');
  assert.match((d.feed || d.results).textContent, /A discovered public comment/);
  assert.match(d.status.textContent, /1 additional comment/);
  assert.ok(d.nodes.has('t1_19rktoupyflj9'));
});
test('overview retains successful comments if public post search fails', async (t) => {
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    reddit: async (request) => {
      if (request.kind === 'post') throw Error('HTTP 403');
      return { posts: [comment()], hasMore: false };
    }
  });
  await d.ready;
  await d.loadReddit();
  assert.match((d.feed || d.results).textContent, /discovered public comment/);
  assert.match(d.status.textContent, /Posts:.*403/);
});
test('settings use worker messaging without accessing trusted-only content-script storage', async (t) => {
  const { JSDOM } = require('jsdom'),
    dom = new JSDOM('<main id="main-content"><shreddit-feed></shreddit-feed></main>', {
      url: 'https://www.reddit.com/user/Example/submitted/',
      runScripts: 'outside-only'
    }),
    w = dom.window;
  let reads = 0,
    request;
  w.chrome = {
    runtime: {
      sendMessage: async (message) => {
        request = message;
        return { ok: true, settings: { postDiscovery: true, archiveDiscovery: false } };
      }
    },
    storage: {
      local: {
        get() {
          reads++;
          throw Error('Access to storage is not allowed from this context.');
        }
      }
    }
  };
  for (const file of ['post-model.js', 'post-discovery.js'])
    w.eval(withRuntime(fs.readFileSync('extension/' + file, 'utf8')));
  const d = new w.RTPostDiscovery.Discovery({ observe: false });
  t.after(() => {
    d.destroy();
    w.close();
  });
  await d.ready;
  assert.equal(reads, 0);
  assert.equal(request.action, 'get-settings');
  assert.equal(d.host.isConnected, true);
});
test('settings failure is visible and retry replaces the error interface', async (t) => {
  let fail = true;
  const { d } = setup(t, {
    readSettings: async () => {
      if (fail) throw Error('worker unavailable');
      return { 'rt-settings-v1': { postDiscovery: true } };
    }
  });
  await d.ready;
  assert.match(d.status.textContent, /settings could not be loaded/);
  assert.equal(d.discover.getAttribute('aria-label'), 'Retry discovery');
  fail = false;
  await d.retrySettings();
  assert.equal(d.settingsError, false);
  assert.notEqual(d.discover.getAttribute('aria-label'), 'Retry discovery');
});
test('automatic discovery is bounded and hides only the native empty placeholder while results exist', async (t) => {
  const { W, d, calls } = setup(t);
  await d.ready;
  d.reset();
  const placeholder = W.document.createElement('div');
  placeholder.id = 'empty-feed-content';
  W.document.querySelector('main').append(placeholder);
  d.autoDiscover = true;
  d.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 1);
  assert.equal(placeholder.hidden, true);
  d.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 1);
  d.reset();
  assert.equal(placeholder.hidden, false);
});

test('native comments deduplicate by comment-id and discoveries merge between date anchors', async (t) => {
  const { W, d } = setup(t, { url: 'https://www.reddit.com/user/Example/' });
  await d.ready;
  d.reset();
  const feed = W.document.querySelector('shreddit-feed');
  feed.innerHTML = `<article id="pin"><shreddit-post id="t3_pin" stickied created-timestamp="2020-01-01T00:00:00Z"></shreddit-post></article><article id="recent"><shreddit-profile-comment comment-id="t1_newcomment"><faceplate-timeago ts="2026-10-24T10:00:00Z"></faceplate-timeago></shreddit-profile-comment></article><article id="older"><shreddit-post id="t3_native" created-timestamp="2026-10-23T10:00:00Z"></shreddit-post></article><shreddit-feed-load-more-observer cursor="opaque"></shreddit-feed-load-more-observer>`;
  d.scan();
  const native = [...feed.children].filter((n) => !n.dataset.rtUi);
  d.live.set('duplicate', {
    ...comment(),
    id: 'newcomment',
    fullname: 't1_newcomment',
    created_utc: 1792836000
  });
  d.live.set('middle', raw('middle', { created_utc: Date.parse('2026-10-24T00:00:00Z') / 1000 }));
  d.live.set('past', raw('past', { created_utc: Date.parse('2026-10-22T00:00:00Z') / 1000 }));
  d.render();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nodes.get('t1_newcomment').hidden, true);
  assert.equal(d.nodes.get('past').hidden, true);
  assert.equal(d.nodes.get('middle').parentElement, feed);
  assert.equal(feed.querySelector('#recent').nextElementSibling, d.nodes.get('middle'));
  assert.equal(d.nodes.get('middle').nextElementSibling.id, 'older');
  assert.equal(feed.firstElementChild.id, 'pin');
  assert.equal(d.summaryCounts.count, 1);
  assert.equal(d.summaryCounts.deferred, 1);
  const next = W.document.createElement('article');
  next.innerHTML = '<shreddit-post id="t3_last" created-timestamp="2026-10-21T00:00:00Z"></shreddit-post>';
  feed.insertBefore(next, feed.lastElementChild);
  d.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nodes.get('past').hidden, false);
  assert.equal(d.nodes.get('past').nextElementSibling, next);
  d.reset();
  assert.ok(native.every((n) => n.parentElement === feed));
  assert.equal(feed.querySelectorAll('[data-rt-ui]').length, 0);
});

test('replacing the native feed remounts controls and restores loaded discoveries', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  await d.loadReddit();
  const oldFeed = d.feed,
    oldCard = d.nodes.get('abc12');
  const replacement = W.document.createElement('shreddit-feed');
  oldFeed.replaceWith(replacement);
  d.scan();
  assert.equal(d.feed, replacement);
  assert.equal(d.nodes.get('abc12'), oldCard, 'the same rendered card returns, without re-rendering a copy');
  assert.equal(oldCard.parentElement, replacement);
  assert.equal(d.nodes.size, 2);
  assert.equal(d.host.nextElementSibling, replacement);
  assert.equal(W.document.querySelectorAll('[data-rt-ui=posts]').length, 1);
});

test('default discovery and native rendering communicate end to end without transport-id collisions', async (t) => {
  const dom = new JSDOM('<main><shreddit-feed></shreddit-feed></main>', {
      url: 'https://www.reddit.com/user/Example/submitted/',
      runScripts: 'outside-only'
    }),
    w = dom.window,
    calls = [];
  t.after(() => dom.window.close());
  const clock = installClock(t, w);
  w.AbortController = AbortController;
  w.customElements.define(
    'faceplate-partial',
    class extends w.HTMLElement {
      _renderContent(text) {
        this.innerHTML = text;
      }
    }
  );
  w.customElements.define('shreddit-post', class extends w.HTMLElement {});
  w.fetch = async (url) => {
    calls.push(new URL(url));
    return {
      ok: true,
      status: 200,
      headers: new Headers({
        'content-type': url.includes('partial-feed-post')
          ? 'text/vnd.reddit.partial+html'
          : 'application/json'
      }),
      text: async () =>
        url.includes('partial-feed-post')
          ? '<article><shreddit-post id="t3_abc12"><span slot="credit-bar">Native</span><button aria-label="Upvote">Upvote</button><button>Share</button></shreddit-post></article>'
          : `<search-telemetry-tracker view-events="search/view/post" data-faceplate-tracking-context='{"post":{"id":"t3_abc12","title":"Public"},"profile":{"name":"Example"},"subreddit":{"name":"example"}}'><div data-testid="search-post-unit"><a data-testid="post-title" href="/r/example/comments/abc12/public/">Public</a><faceplate-timeago ts="2026-08-07T20:51:48Z"></faceplate-timeago><div data-testid="search-counter-row"><faceplate-number number="7"></faceplate-number><faceplate-number number="2"></faceplate-number></div></div></search-telemetry-tracker>`
    };
  };
  for (const file of ['post-model.js', 'post-page-bridge.js', 'post-discovery.js'])
    w.eval(withRuntime(fs.readFileSync('extension/' + file, 'utf8')));
  const d = new w.RTPostDiscovery.Discovery({
    observe: false,
    readSettings: async () => ({ 'rt-settings-v1': { postDiscovery: true } })
  });
  await d.ready;
  await d.loadReddit();
  await clock.tickAsync(10);
  const node = d.nodes.get('abc12');
  assert.equal(node.dataset.rtNativeState, 'ready');
  assert.ok(node.querySelector('[aria-label=Upvote]'));
  assert.ok(node.querySelector('[data-rt-source]'));
  assert.equal(node.parentElement, d.feed);
  assert.deepEqual(
    calls.map((u) => u.pathname),
    ['/svc/shreddit/search/', '/svc/shreddit/partial-feed-post/t3_abc12']
  );
  d.destroy();
});
test('native hydration keeps a two-request bound and never publishes unfinished cards or restarts ready cards', async (t) => {
  const releases = [],
    order = [];
  let active = 0,
    peak = 0;
  const { W, d } = setup(t, {
    reddit: async () => ({
      posts: Array.from({ length: 5 }, (_, i) => raw('item' + i, { created_utc: 1700000000 - i })),
      hasMore: false
    }),
    nativeRender: async (post, node) => {
      order.push(post.id);
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => releases.push(r));
      active--;
      const native = node.ownerDocument.createElement('shreddit-post');
      native.id = post.fullname;
      node.replaceChildren(native);
    }
  });
  await d.ready;
  d.nativeObserver = { observe() {}, unobserve() {}, disconnect() {} };
  await d.loadReddit();
  // Visibility notifications may arrive in reverse order. Queue the entire batch
  // before draining, and prefer document order over observer delivery order.
  [...d.nodes.values()].reverse().forEach((node) => d.queueNative(node));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(order, ['item0', 'item1']);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 0);
  for (let i = 0; i < 5; i++) {
    assert.ok(releases.length <= 2);
    releases.shift()();
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(peak, 2);
  assert.deepEqual(order, ['item0', 'item1', 'item2', 'item3', 'item4']);
  d.scan();
  assert.equal(order.length, 5);
  assert.equal(W.document.querySelectorAll('shreddit-post[id^=t3_item]').length, 5);
});

test('native hydration keeps a bounded reverse-order burst and drains every remaining connected card', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const started = [];
  let finishFirst,
    peak = 0;
  d.batchedProfile = false;
  d.reconcileFeed = () => {};
  d.updateProfileLoading = () => {};
  d.nativeRenderer = async (post, node) => {
    started.push(post.id);
    peak = Math.max(peak, d.nativeBatch.queue.length);
    if (started.length === 1) await new Promise((resolve) => (finishFirst = resolve));
    node.replaceChildren(W.document.createElement('shreddit-post'));
  };
  const cards = Array.from({ length: 500 }, (_, i) => {
    const post = W.RTPostModel.normalizePost(raw('burst' + i)),
      node = d.card(post, { staged: true });
    d.nodes.set(post.id, node);
    d.postMetadata.set(post.id, post);
    return node;
  });
  d.feed.append(...cards);
  for (const node of [...cards].reverse()) d.queueNative(node);
  assert.equal(d.nativeBatch.queue.length, 64);
  d.dropCard('burst4');
  cards[90].hidden = true;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ['burst0']);
  finishFirst();
  await new Promise((r) => setImmediate(r));
  assert.equal(started.length, 498);
  assert.equal(new Set(started).size, 498);
  assert.ok(peak <= 64);
  assert.equal(started.includes('burst4') || started.includes('burst90'), false);
  assert.equal(d.nativeBatch.queue.length, 0);
  assert.equal(d.nativeBatch.requests.size, 0);
  assert.equal(d.nativeBatch.overflow, false);
});

test('dropping a published card releases pending work and the same key can publish again', async (t) => {
  const { d } = setup(t);
  await d.ready;
  let finish;
  d.nativeRenderer = async () => new Promise((resolve) => (finish = resolve));
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get('abc12'),
    controller = d.nativeBatch.requests.get(card);
  d.publishedCards.add('abc12');
  d.dropCard('abc12');
  assert.equal(controller.signal.aborted, true);
  assert.equal(card.isConnected, false);
  assert.equal(d.nodes.has('abc12') || d.postMetadata.has('abc12') || d.publishedCards.has('abc12'), false);
  d.nativeRenderer = async (post, node) => {
    node.innerHTML = '<shreddit-post></shreddit-post>';
  };
  finish({ status: 'removed', fullname: 't3_abc12' });
  await new Promise((r) => setImmediate(r));
  assert.equal(d.postStatuses.has('t3_abc12'), false, 'the retired request cannot publish evidence');
  d.activeProfileBatch = null;
  d.render();
  await new Promise((r) => setImmediate(r));
  assert.notEqual(d.nodes.get('abc12'), card);
  assert.equal(d.publishedCards.has('abc12'), true);
});

test('each extension card keeps exactly one native-style separator through hydration, filtering and virtualization', async (t) => {
  let release;
  const { W, d } = setup(t, {
    reddit: async () => ({ posts: [raw('good'), raw('bad')], hasMore: false }),
    nativeRender: async (post, node) => {
      if (post.id === 'bad') throw Error('Reddit returned no matching native card');
      await new Promise((r) => (release = r));
      node.innerHTML =
        '<faceplate-partial><article><shreddit-post id="t3_good"><span slot="credit-bar"></span></shreddit-post></article><hr class="border-0 border-b-sm border-solid border-b-neutral-border-weak"></faceplate-partial>';
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get('good'),
    failed = d.nodes.get('bad');
  assert.equal(card.dataset.rtNativeState, 'loading');
  assert.equal(card.querySelector('hr'), null, 'pending card adds no rule');
  assert.equal(failed.dataset.rtNativeState, 'failed');
  assert.equal(failed.querySelectorAll('hr').length, 1, 'a fallback row is separated like a native card');
  assert.equal(
    failed.lastElementChild.className,
    'border-0 border-b-sm border-solid border-b-neutral-border-weak'
  );
  release();
  await new Promise((r) => setImmediate(r));
  const rule = card.querySelector('hr');
  assert.ok(rule);
  assert.equal(
    card.querySelectorAll('hr').length,
    1,
    'a fragment that brings its own rule gets no second one'
  );
  assert.equal(rule.hasAttribute('data-rt-card-rule'), false);
  d.render();
  assert.equal(card.querySelector('hr'), rule);
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  assert.equal(card.hidden, true);
  assert.equal(card.querySelector('hr'), rule);
  d.activityMenu.querySelector('[data-rt-activity-filter="all"]').click();
  assert.equal(card.hidden, false);
  const slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  card.replaceWith(slot);
  d.trackVirtualization([{ target: d.feed, addedNodes: [slot], removedNodes: [card] }]);
  assert.equal(card.querySelector('hr'), rule);
  slot.replaceWith(card);
  d.trackVirtualization([{ target: d.feed, addedNodes: [card], removedNodes: [slot] }]);
  d.render();
  assert.equal(card.querySelector('hr'), rule);
  assert.equal(card.querySelectorAll('hr').length, 1);
  await new Promise((r) => setImmediate(r));
});

test('Reddit virtualization retains loaded cards and native date anchors without reinsertion or refetch', async (t) => {
  let renders = 0;
  const { W, d, calls } = setup(t, {
    reddit: async () => ({
      posts: [raw('middle', { created_utc: 1700000020 }), raw('past', { created_utc: 1700000005 })],
      hasMore: false
    }),
    nativeRender: async (post, node) => {
      renders++;
      node.innerHTML = `<shreddit-post id="${post.fullname}"><span slot="credit-bar"></span></shreddit-post>`;
    }
  });
  await d.ready;
  d.feed.innerHTML =
    '<article><shreddit-post id="t3_native" created-timestamp="2023-11-14T22:13:30Z"></shreddit-post></article><shreddit-feed-load-more-observer cursor="opaque"></shreddit-feed-load-more-observer>';
  const observer = new W.MutationObserver((records) => {
    d.trackVirtualization(records);
    d.scan();
  });
  observer.observe(d.feed, { childList: true });
  t.after(() => observer.disconnect());
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get('middle'),
    content = card.firstElementChild,
    native = card.nextElementSibling;
  const cardSlot = W.document.createElement('div');
  cardSlot.className = 'virtualized-placeholder';
  cardSlot.style.height = '600px';
  const nativeSlot = W.document.createElement('div');
  nativeSlot.className = 'virtualized-placeholder';
  nativeSlot.style.height = '300px';
  d.feed.replaceChild(cardSlot, card);
  d.feed.replaceChild(nativeSlot, native);
  await new Promise((r) => setImmediate(r));
  assert.equal(card.isConnected, false);
  assert.equal(cardSlot.parentElement, d.feed);
  assert.equal(d.nodes.get('past').hidden, true);
  assert.equal(d.visibleIds().has('t3_native'), true);
  for (let i = 0; i < 5; i++) d.scan();
  assert.equal(cardSlot.nextElementSibling, nativeSlot);
  assert.equal(renders, 1);
  assert.equal(calls.length, 1);
  assert.equal(d.nodes.get('middle'), card);
  d.feed.replaceChild(native, nativeSlot);
  d.feed.replaceChild(card, cardSlot);
  await new Promise((r) => setImmediate(r));
  assert.equal(card.firstElementChild, content);
  assert.equal(card.dataset.rtNativeState, 'ready');
  assert.equal(renders, 1);
  assert.equal(d.virtualNodes.size, 0);
  assert.equal(d.feed.querySelectorAll('.virtualized-placeholder').length, 0);
  observer.disconnect();
});
test('synchronous reconciliation cannot steal a populated card from a native placeholder before observers deliver', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get('abc12'),
    body = card.firstElementChild,
    slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  slot.style.height = '600px';
  const stack = [{ node: card, placeholder: slot, height: 600 }];
  card.replaceWith(slot);
  // A source completion can run before the queued MutationObserver callback.
  d.deduplicate();
  assert.equal(card.isConnected, false);
  assert.equal(slot.parentElement, d.feed);
  assert.equal(d.feedSlot(card), slot);
  assert.equal(stack[0].node, card);
  assert.equal(card.firstElementChild, body);
  slot.replaceWith(card);
  d.deduplicate();
  assert.equal(d.feedSlot(card), card);
  assert.equal(card.firstElementChild, body);
  await new Promise((r) => setImmediate(r));
  assert.equal(d.virtualNodes.size, 0);
  assert.equal(d.nodes.get('abc12'), card);
  assert.equal(card.dataset.rtNativeState, 'ready');
});

test('opt-out retires virtualized content without invalidating Reddit-owned replacement slots', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get('abc12'),
    slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  d.feed.replaceChild(slot, card);
  d.trackVirtualization([{ target: d.feed, addedNodes: [slot], removedNodes: [card] }]);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(slot.isConnected, true);
  assert.equal(slot.dataset.rtRetired, 'true');
  assert.equal(card.hidden, true);
  assert.equal(card.children.length, 0);
  assert.doesNotThrow(() => slot.replaceWith(card));
  assert.equal(card.dataset.rtRetired, 'true');
  assert.equal(card.querySelector('shreddit-post'), null);
});

test('source indicators precede native Join and overflow controls with distinct availability symbols', async (t) => {
  const { d } = setup(t, {
    nativeRender: async (post, node) => {
      node.innerHTML = `<shreddit-post id="${post.fullname}"><span slot="credit-bar"><span>Community · Date</span><span data-actions><button>Join</button><span><shreddit-post-overflow-menu><button>Menu</button></shreddit-post-overflow-menu></span></span></span><div slot="post-media-container"><img width="640" height="480"></div></shreddit-post>`;
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const node = d.nodes.get('abc12'),
    native = node.querySelector('shreddit-post'),
    media = node.querySelector('[slot=post-media-container]'),
    post = d.postMetadata.get('abc12');
  let badge = node.querySelector('[data-rt-source]');
  assert.equal(badge.parentElement.hasAttribute('data-actions'), true);
  assert.equal(badge.nextElementSibling.textContent, 'Join');
  assert.equal(badge.querySelector('svg').dataset.icon, 'hidden');
  d.decorateNative({ ...post, status: 'deleted' }, node);
  badge = node.querySelector('[data-rt-source]');
  assert.equal(badge.querySelector('svg').dataset.icon, 'deleted');
  assert.match(badge.title, /Deleted/);
  d.decorateNative({ ...post, status: 'removed' }, node);
  assert.equal(node.querySelector('[data-rt-source] svg').dataset.icon, 'removed');
  assert.equal(node.querySelectorAll('[data-rt-source]').length, 1);
  assert.equal(native.querySelector('[slot=post-media-container]'), media);
  d.decorateNative({ ...post, source: 'arctic-shift', status: 'unknown' }, node);
  assert.equal(
    node.querySelector('[data-rt-source] svg').dataset.icon,
    'archive',
    'archive-only items with unknown status use the archive icon, not the trash icon'
  );
  assert.match(node.querySelector('[data-rt-source]').title, /status unknown/);
});

test('unfinished cards stay outside the native virtualization tree until hydrated', async (t) => {
  let release;
  const { d } = setup(t, {
    nativeRender: async (post, node) => {
      await new Promise((r) => (release = r));
      node.innerHTML = `<shreddit-post id="${post.fullname}"><span slot="credit-bar"></span></shreddit-post>`;
    }
  });
  await d.ready;
  await d.loadReddit();
  const card = d.nodes.get('abc12');
  assert.equal(card.parentElement, d.results);
  assert.equal(d.feed.contains(card), false);
  assert.equal(d.loading.hidden, false);
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(card.dataset.rtNativeState, 'ready');
  assert.equal(card.parentElement, d.feed);
  assert.equal(d.feed.lastElementChild, d.loading);
  d.scan();
  assert.equal(card.parentElement, d.feed);
});

test('hidden-profile Welcome panels are suppressed before settings/results and after native replacement', async (t) => {
  let resolveSettings, resolveSearch;
  const { W, d } = setup(t, {
    readSettings: () => new Promise((resolve) => (resolveSettings = resolve)),
    reddit: () => new Promise((resolve) => (resolveSearch = resolve))
  });
  const style = W.document.createElement('style');
  style.textContent = fs.readFileSync('extension/post-discovery.css', 'utf8');
  W.document.head.append(style);
  const panel = () => {
    const e = W.document.createElement('div');
    e.id = 'empty-feed-content';
    e.innerHTML =
      '<img src="https://www.redditstatic.com/shreddit/assets/snoo_wave.png"><h2>Welcome!</h2><p>This profile keeps posts hidden.</p>';
    return e;
  };
  let notice = panel();
  W.document.querySelector('shreddit-feed').append(notice);
  assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-discovery'), true);
  assert.equal(W.getComputedStyle(notice).display, 'none');
  resolveSettings({ 'rt-settings-v1': { postDiscovery: true } });
  await d.ready;
  const search = d.loadReddit();
  assert.equal(W.getComputedStyle(notice).display, 'none');
  const replacement = panel();
  notice.replaceWith(replacement);
  notice = replacement;
  // No scan or provider completion is needed for replacement markup.
  assert.equal(W.getComputedStyle(notice).display, 'none');
  resolveSearch({ posts: [], hasMore: false });
  await search;
  assert.equal(W.getComputedStyle(notice).display, 'none');
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-discovery'), false);
  assert.notEqual(W.getComputedStyle(notice).display, 'none');
});

test('notice guard leaves other empty states and unsupported routes unchanged', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const style = W.document.createElement('style');
  style.textContent = fs.readFileSync('extension/post-discovery.css', 'utf8');
  W.document.head.append(style);
  const notice = W.document.createElement('div');
  notice.id = 'empty-feed-content';
  notice.innerHTML = '<h2>No activity yet</h2>';
  W.document.querySelector('main').append(notice);
  assert.notEqual(W.getComputedStyle(notice).display, 'none');
  notice.innerHTML =
    '<img src="https://www.redditstatic.com/shreddit/assets/snoo_wave.png"><h2>Welcome!</h2>';
  assert.equal(W.getComputedStyle(notice).display, 'none');
  W.history.pushState({}, '', '/user/Example/saved/');
  d.onRoute();
  assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-discovery'), false);
  assert.notEqual(W.getComputedStyle(notice).display, 'none');
  W.history.pushState({}, '', '/user/Other/comments/');
  d.onRoute();
  assert.equal(W.getComputedStyle(notice).display, 'none');
  d.destroy();
  assert.notEqual(W.getComputedStyle(notice).display, 'none');
  const blocks = JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8')).content_scripts;
  const discovery = blocks.find((block) => block.js.flatMap(bundleInputs).includes('post-discovery.js')),
    guard = blocks.find((block) => block.js.flatMap(bundleInputs).includes('profile-notice.js')),
    bridge = blocks.find((block) => block.js.flatMap(bundleInputs).includes('post-page-bridge.js'));
  assert.equal(guard.run_at, 'document_start');
  assert.equal(discovery.run_at, 'document_idle');
  assert.equal(bridge.world, 'MAIN');
  assert.equal(bridge.run_at, 'document_start');
  assert.notEqual(discovery.js[0], bridge.js[0]);
  // structural: manifest content-script wiring is build metadata
  assert.ok(guard.css.includes('post-discovery.css'));
});

test('early guard runs without the shared model, including before the document root exists', async (t) => {
  const dom = new JSDOM('', {
      url: 'https://www.reddit.com/user/Example/submitted/',
      runScripts: 'outside-only'
    }),
    W = dom.window;
  t.after(() => W.close());
  let resolve;
  W.chrome = { runtime: { id: 'fixture', sendMessage: () => new Promise((r) => (resolve = r)) } };
  W.document.documentElement.remove();
  assert.doesNotThrow(() => W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8'))));
  assert.equal(W.RTPostModel, undefined);
  const root = W.document.createElement('html');
  W.document.append(root);
  await new Promise((r) => setImmediate(r));
  assert.equal(root.hasAttribute('data-rt-profile-discovery'), true);
  resolve({ ok: true, settings: { postDiscovery: true } });
  await new Promise((r) => setImmediate(r));
  assert.equal(root.hasAttribute('data-rt-profile-discovery'), true);
  W.RTProfileNoticeGuard.setEnabled(false);
  assert.equal(root.hasAttribute('data-rt-profile-discovery'), false);
});

test('early guard respects newer opt-out and profile SPA route changes independently of discovery', async (t) => {
  const dom = new JSDOM('', { url: 'https://www.reddit.com/user/Example/', runScripts: 'outside-only' }),
    W = dom.window;
  t.after(() => W.close());
  let resolve;
  W.chrome = { runtime: { id: 'fixture', sendMessage: () => new Promise((r) => (resolve = r)) } };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  W.RTProfileNoticeGuard.setEnabled(false);
  resolve({ ok: true, settings: { postDiscovery: true } });
  await new Promise((r) => setImmediate(r));
  assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-discovery'), false);
  W.RTProfileNoticeGuard.setEnabled(true);
  W.history.pushState({}, '', '/user/Example/saved/');
  W.document.dispatchEvent(new W.CustomEvent('reddit:route'));
  assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-discovery'), false);
  W.history.pushState({}, '', '/user/Example/comments/');
  W.document.dispatchEvent(new W.CustomEvent('reddit:route'));
  assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-discovery'), true);
  // Comments tab: Reddit's sort button stays invisible until Feed options replaces it, with a timed reveal as a fallback.
  assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-comments'), true);
  const sortPage = stylePage(
    t,
    fs.readFileSync('extension/post-discovery.css', 'utf8'),
    '<main><shreddit-sort-dropdown></shreddit-sort-dropdown><div data-rt-ui><shreddit-sort-dropdown id="own"></shreddit-sort-dropdown></div></main>'
  );
  sortPage.doc.documentElement.setAttribute('data-rt-profile-comments', '');
  const nativeSort = sortPage.style('main > shreddit-sort-dropdown');
  assert.equal(nativeSort.visibility, 'hidden');
  assert.equal(nativeSort.animation, 'rt-menu-reveal 0s 2.5s forwards');
  assert.notEqual(sortPage.style('#own').visibility, 'hidden', 'our own dropdown is not hidden');
  W.history.pushState({}, '', '/user/Example/submitted/');
  W.document.dispatchEvent(new W.CustomEvent('reddit:route'));
  assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-comments'), false);
});

test('sort, range and layout changes reset scope and cancel an obsolete profile search', async (t) => {
  let resolve;
  const { W, d, calls } = setup(t, { reddit: () => new Promise((r) => (resolve = r)) });
  await d.ready;
  const old = d.loadReddit(),
    oldKey = d.context.key;
  W.history.pushState({}, '', '?sort=top&t=year&feedViewType=compactView');
  d.scan();
  assert.notEqual(d.context.key, oldKey);
  assert.equal(d.context.sort, 'top');
  assert.equal(d.context.range, 'year');
  assert.equal(d.nodes.size, 0);
  resolve({ posts: [raw()], hasMore: false });
  await old;
  assert.equal(d.nodes.size, 0);
  assert.equal(calls[0].sort, 'new');
  const current = d.loadReddit();
  assert.equal(calls[1].sort, 'top');
  assert.equal(calls[1].range, 'year');
  resolve({ posts: [], hasMore: false });
  await current;
});

test('Top merges by native score anchors while Hot keeps Reddit search order', async (t) => {
  const { W, d } = setup(t, { url: 'https://www.reddit.com/user/Example/submitted/?sort=top' });
  await d.ready;
  d.feed.innerHTML =
    '<article id="higher"><shreddit-post id="t3_high" score="100" created-timestamp="2023-01-01"></shreddit-post></article><article id="lower"><shreddit-profile-comment comment-id="t1_low"><shreddit-comment-action-row score="10"></shreddit-comment-action-row></shreddit-profile-comment></article>';
  d.live.set('middle', raw('middle', { score: 50, created_utc: 1700000000 }));
  d.render();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nodes.get('middle').previousElementSibling.id, 'higher');
  assert.equal(d.nodes.get('middle').nextElementSibling.id, 'lower');
  W.history.pushState({}, '', '?sort=hot');
  d.scan();
  d.live.set('first', raw('first', { created_utc: 1700000000 }));
  d.live.set('second', raw('second', { created_utc: 1700000010 }));
  d.render();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nodes.get('first').nextElementSibling, d.nodes.get('second'));
});

test('local card backpressure keeps native placeholders and resumes without Retry rows', async (t) => {
  let attempts = 0;
  const { d, clock } = setup(t, {
    clock: true,
    nativeRender: async (post, node) => {
      attempts++;
      if (attempts === 1) return { deferred: true, retryAfterMs: 100 };
      node.innerHTML = `<shreddit-post id="${post.fullname}"></shreddit-post>`;
      return { rendered: true };
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const node = d.nodes.get('abc12');
  assert.equal(node.dataset.rtNativeState, 'queued');
  assert.ok(node.querySelector('.rt-native-placeholder'));
  assert.equal(node.querySelector('button'), null);
  await clock.tickAsync(130);
  assert.equal(node.dataset.rtNativeState, 'ready');
  assert.equal(attempts, 2);
  assert.equal(d.loading.querySelector('faceplate-progress'), null);
  assert.equal(d.loading.querySelectorAll('shreddit-feed-page-loading').length, 1);
  assert.equal(d.loading.querySelector('.rt-native-placeholder'), null);
});

test('scope changes cancel paused metadata without stale requests', async (t) => {
  const { W, d, calls } = setup(t, { reddit: async () => ({ deferred: true, retryAfterMs: 30000 }) });
  await d.ready;
  const pending = d.loadReddit();
  await new Promise((r) => setImmediate(r));
  W.history.pushState({}, '', '?sort=top');
  d.scan();
  await pending;
  assert.equal(calls.length, 1);
  assert.equal(d.nodes.size, 0);
  assert.equal(d.busy, false);
});
test('scope changes discard a paused native-card queue', async (t) => {
  let attempts = 0;
  const { W, d, clock } = setup(t, {
    clock: true,
    nativeRender: async () => {
      attempts++;
      return { deferred: true, retryAfterMs: 100 };
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(attempts, 1);
  W.history.pushState({}, '', '?sort=hot');
  d.scan();
  await clock.tickAsync(130);
  assert.equal(attempts, 1);
  assert.equal(d.nodes.size, 0);
});
test('Hot refresh replaces the provider order without reverting to chronology', async (t) => {
  let reverse = false;
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/submitted/?sort=hot',
    reddit: async () => ({
      posts: reverse ? [raw('second'), raw('first')] : [raw('first'), raw('second')],
      hasMore: false
    })
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.renderedPosts[0].id, 'first');
  reverse = true;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.renderedPosts[0].id, 'second');
  assert.equal(d.nodes.get('second').nextElementSibling, d.nodes.get('first'));
});
test('repeated server rate limits pause with one explanation rather than retrying forever', async (t) => {
  let attempts = 0;
  const { d, clock } = setup(t, {
    clock: true,
    nativeRender: async () => {
      attempts++;
      return { deferred: true, reason: 'rate-limit', retryAfterMs: 100 };
    }
  });
  await d.ready;
  await d.loadReddit();
  await clock.tickAsync(250);
  assert.equal(attempts, 2);
  assert.equal(d.nativeBatch.blocked, true);
  assert.equal(d.status.dataset.error, 'true');
  assert.match(d.status.textContent, /Refresh activity/);
  assert.equal(d.feed.querySelectorAll('.rt-native-unavailable').length, 0);
});
test('deleted profiles use archive discovery with native tabs and native card hydration', async (t) => {
  const requests = [];
  let nativeRenders = 0;
  const { W, d, calls } = setup(t, {
    settings: { postDiscovery: true, archiveDiscovery: true },
    archive: async (input) => {
      requests.push(input);
      return { posts: input.kind === 'comment' ? [comment()] : [raw()], hasMore: false };
    },
    nativeRender: async (post, node) => {
      nativeRenders++;
      node.innerHTML = '<shreddit-post><span slot="credit-bar"></span><button>Share</button></shreddit-post>';
    }
  });
  await d.ready;
  d.reset();
  const notice = deletedPage(W);
  d.autoDiscover = true;
  d.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.archiveOnly, true);
  assert.equal(d.archiveMain.tagName, 'MAIN');
  assert.equal(notice.dataset.rtArchiveNotice, 'true');
  assert.equal(d.archiveShell.querySelector('h1').textContent, 'Example');
  assert.deepEqual(
    requests.map((r) => r.kind),
    ['post']
  ); // The current route is Posts.
  await new Promise((r) => setImmediate(r));
  assert.ok(calls.every((call) => ['render-navigation', 'render-controls'].includes(call.action)));
  assert.equal(nativeRenders, 1);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 1);
  assert.ok(d.archiveShell.querySelector('faceplate-tabgroup[for="profile-feed-tabs"]'));
  assert.equal(d.feed.tagName, 'SHREDDIT-FEED');
  assert.equal(d.feed.querySelector('details'), null);
  assert.ok(d.feed.querySelector('shreddit-post button'));
  assert.match(d.feed.querySelector('[data-rt-source]').title, /Current Reddit status unknown/);
  assert.equal(d.feed.querySelector('.rt-archive-card'), null);
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.ok(calls.every((call) => ['render-navigation', 'render-controls'].includes(call.action)));
  assert.equal(nativeRenders, 1);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 1);
  assert.ok(d.archiveShell.querySelector('faceplate-tabgroup[for="profile-feed-tabs"]'));
  assert.equal(d.feed.tagName, 'SHREDDIT-FEED');
  d.reset();
  assert.equal(notice.hasAttribute('data-rt-archive-notice'), false);
  assert.equal(W.document.querySelector('[data-rt-ui="archive-profile"]'), null);
});
test('a deleted profile keeps the reader’s collapsed navigation and shows Reddit’s empty navigation column, not placeholder rows, while it loads', async (t) => {
  const { W, d } = setup(t, {
    settings: { postDiscovery: true, archiveDiscovery: true },
    archive: async () => ({ posts: [], hasMore: false })
  });
  W.document.cookie = 'hui_flex_nav_expanded_state=0; path=/';
  await d.ready;
  d.reset();
  deletedPage(W);
  d.autoDiscover = true;
  d.scan();
  const reserve = W.document.querySelector('[data-rt-ui="profile-navigation"] .left-sidebar');
  assert.ok(
    reserve?.querySelector('.rt-nav-reserve.s\\:border-e-sm'),
    'the navigation column keeps its border while the navigation is requested'
  );
  assert.equal(
    reserve.querySelector('.rt-skeleton-line,faceplate-shimmer'),
    null,
    'no placeholder rows: native navigation never shows them'
  );
  await new Promise((r) => setImmediate(r));
  const shell = W.document.querySelector('[data-rt-ui="archive-profile"]');
  assert.equal(shell.classList.contains('flex-nav-collapsed'), true);
  assert.equal(shell.classList.contains('flex-nav-expanded'), false);
});
test('deleted-account Overview combines archived posts/comments and empty/error states stay explicit', async (t) => {
  let fail = false,
    empty = false;
  const requests = [];
  const { W, d, calls } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    settings: { archiveDiscovery: true },
    archive: async (input) => {
      requests.push(input);
      if (fail) throw Error('Archive unavailable');
      return { posts: empty ? [] : input.kind === 'comment' ? [comment()] : [raw()], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  d.scan();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(
    requests.map((r) => r.kind),
    ['post', 'comment']
  );
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 2);
  assert.match(d.feed.textContent, /Current native text/);
  assert.equal(d.feed.querySelector('details'), null);
  assert.equal(calls.length, 0);
  assert.equal(d.archiveEmpty.hidden, true);
  fail = true;
  await d.loadArchive();
  assert.match(d.status.textContent, /Archive unavailable/);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 2);
  fail = false;
  empty = true;
  d.reset();
  d.scan();
  await d.loadArchive();
  assert.equal(d.archiveEmpty.hidden, false);
  assert.match(d.archiveEmpty.textContent, /No archived activity found/);
  assert.match(d.archiveEmpty.textContent, /incomplete/);
});
test('deleted-profile archive opt-out, route changes and replaced native notices clean up safely', async (t) => {
  let resolve;
  const { W, d, calls } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: () => new Promise((r) => (resolve = r))
  });
  await d.ready;
  d.reset();
  let notice = deletedPage(W);
  d.scan();
  const load = d.loadArchive();
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false, archiveDiscovery: true } } }, 'local');
  resolve({ posts: [raw()], hasMore: false });
  await load;
  assert.equal(W.document.querySelector('[data-rt-ui="archive-profile"]'), null);
  assert.equal(notice.hasAttribute('data-rt-archive-notice'), false);
  assert.equal(calls.length, 0);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: true, archiveDiscovery: false } } }, 'local');
  assert.equal(d.discover.disabled, true);
  assert.match(d.archiveEmpty.textContent, /Enable/);
  assert.equal(d.archiveEmpty.hidden, false);
  const oldShell = d.archiveShell;
  notice = deletedPage(W);
  d.scan();
  assert.notEqual(d.archiveShell, oldShell);
  assert.equal(oldShell.isConnected, false);
  W.history.pushState({}, '', '/user/Other/saved/');
  d.scan();
  assert.equal(d.archiveShell, null);
  assert.equal(notice.hasAttribute('data-rt-archive-notice'), false);
});
test('generic error pages are untouched and archive snapshots remain inert and restricted', async (t) => {
  const { W, d } = setup(t, { settings: { archiveDiscovery: true } });
  await d.ready;
  d.reset();
  const notice = deletedPage(W, { marker: 'Page not found' });
  d.scan();
  assert.equal(d.host, null);
  assert.equal(notice.hasAttribute('data-rt-archive-notice'), false);
  notice.querySelector('img').alt = 'Deleted user';
  d.scan();
  const p = W.RTPostModel.normalizePost(
    raw('unsafe', { title: '<img onerror=bad()>', selftext: '<script>bad()</script>' }),
    { source: 'arctic-shift' }
  );
  const card = d.card(p);
  d.renderArchivedNative(p, card);
  assert.equal(card.querySelector('img,script'), null);
  assert.match(card.textContent, /<script>/);
  assert.match(card.textContent, /<img onerror/);
  for (const flag of ['over18', 'spoiler']) {
    const restricted = d.card(p);
    d.renderArchivedNative({ ...p, [flag]: true, body: 'secret snapshot' }, restricted);
    const box = restricted.querySelector('.rt-sensitive');
    assert.ok(box?.querySelector('.rt-sensitive-content')?.textContent.includes('secret snapshot'));
    assert.equal(
      box.querySelector('.rt-sensitive-reveal').textContent,
      flag === 'over18' ? 'View NSFW content' : 'View spoiler'
    );
    assert.doesNotMatch(restricted.textContent, /NSFW or spoiler/);
    box.click();
    assert.ok(box.classList.contains('rt-revealed'));
  }
});

test('archive-only missing fragments use native components with inert historical actions', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    settings: { archiveDiscovery: true },
    archive: async (input) => ({ posts: input.kind === 'comment' ? [comment()] : [raw()], hasMore: false }),
    nativeRender: async () => {
      throw Error('Reddit returned no matching native card');
    }
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  d.scan();
  W.customElements.define(
    'shreddit-post',
    class extends W.HTMLElement {
      constructor() {
        super();
        this.attachShadow({ mode: 'open' }).append(W.document.createElement('rpl-action-bar'));
      }
    }
  );
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  const cards = [...d.feed.querySelectorAll('.rt-native-card')];
  assert.equal(
    cards.length,
    2,
    JSON.stringify(
      [...d.nodes].map(([key, n]) => ({
        key,
        connected: n.isConnected,
        parent: n.parentElement?.className,
        state: n.dataset.rtNativeState,
        hidden: n.hidden
      }))
    )
  );
  assert.ok(cards.every((n) => n.dataset.rtArchiveFallback === 'true'));
  const post = d.feed.querySelector('shreddit-post'),
    commentNode = d.feed.querySelector('shreddit-profile-comment');
  assert.ok(post);
  assert.ok(commentNode);
  assert.match(post.textContent, /Public text/);
  assert.match(commentNode.textContent, /A discovered public comment/);
  assert.equal(post.shadowRoot.querySelector('rpl-action-bar').hasAttribute('inert'), true);
  assert.equal(post.hasAttribute('inert'), false);
  assert.equal(commentNode.querySelector('shreddit-comment-action-row').hasAttribute('inert'), true);
  assert.equal(d.feed.querySelector('.rt-native-unavailable,.rt-archive-card'), null);
  assert.equal(d.feed.querySelectorAll('[data-rt-source]').length, 2);
  await d.loadArchive();
  assert.equal(d.feed.querySelectorAll('shreddit-post').length, 1);
  assert.equal(d.feed.querySelectorAll('shreddit-profile-comment').length, 1);
  assert.equal(d.feed.querySelectorAll('[data-rt-source]').length, 2);
});
test('deleted-profile tabs remount their native selected state and request the correct archived kind', async (t) => {
  const requests = [];
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    settings: { archiveDiscovery: true },
    archive: async (input) => {
      requests.push(input.kind);
      return { posts: [], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  const notice = deletedPage(W);
  d.scan();
  await d.loadArchive();
  for (const [path, kind, index] of [
    ['/user/Example/submitted/', 'post', '2'],
    ['/user/Example/comments/', 'comment', '3']
  ]) {
    W.history.pushState({}, '', path);
    d.scan();
    await d.loadArchive();
    assert.equal(requests.at(-1), kind);
    assert.equal(d.archiveShell.querySelector('faceplate-tabgroup').getAttribute('pageindex'), index);
    assert.equal(d.archiveShell.querySelector('faceplate-tabpanel').getAttribute('pageindex'), index);
    assert.equal(d.archiveShell.querySelectorAll('[faceplate-tab-selected]').length, 1);
    assert.equal(W.document.querySelectorAll('[data-rt-ui="archive-profile"]').length, 1);
    assert.equal(notice.dataset.rtArchiveNotice, 'true');
  }
});

test('early guard detaches native deletion notices, mounts from their anchors and restores on opt-out', async (t) => {
  const { W, d } = setup(t, { settings: { archiveDiscovery: true } });
  await d.ready;
  d.reset();
  const notice = deletedPage(W);
  W.chrome = {
    runtime: { id: 'fixture', sendMessage: async () => ({ ok: true, settings: { postDiscovery: true } }) }
  };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  assert.equal(notice.isConnected, false);
  assert.ok(W.RTProfileNoticeGuard.unavailableNotice().anchor.isConnected);
  d.scan();
  assert.ok(d.archiveShell.isConnected);
  assert.equal(W.document.querySelector('img[alt="Deleted user"]'), null);
  const replacement = W.document.createElement('div');
  replacement.innerHTML = '<img alt="Deleted user"><h3>Deleted account</h3>';
  W.document.querySelector('shreddit-app').append(replacement);
  await new Promise((r) => setImmediate(r));
  assert.equal(replacement.isConnected, false);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(notice.isConnected, true);
  assert.equal(replacement.isConnected, true);
});
test('hidden-profile notices stay detached under native post overlays and restore when leaving the profile', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const tabs = W.document.createElement('faceplate-tabgroup');
  tabs.id = 'profile-feed-tabgroup';
  W.document.querySelector('main').prepend(tabs);
  const notice = W.document.createElement('div');
  notice.id = 'empty-feed-content';
  notice.innerHTML =
    '<img src="https://www.redditstatic.com/shreddit/assets/snoo_wave.png"><h2>Welcome!</h2>';
  d.feed.append(notice);
  W.chrome = {
    runtime: { id: 'fixture', sendMessage: async () => ({ ok: true, settings: { postDiscovery: true } }) }
  };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  assert.equal(notice.isConnected, false);
  const host = d.host;
  W.history.pushState({}, '', '/r/example/comments/abc12/title/');
  W.document.dispatchEvent(new W.CustomEvent('reddit:route'));
  d.scan();
  assert.equal(d.host, host);
  assert.equal(notice.isConnected, false);
  assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-discovery'), true);
  W.history.pushState({}, '', '/user/Example/submitted/');
  d.scan();
  assert.equal(d.host, host);
  assert.equal(notice.isConnected, false);
  W.history.pushState({}, '', '/r/example/');
  W.RTProfileNoticeGuard.refresh();
  d.scan();
  assert.equal(notice.isConnected, false);
  assert.equal(d.host, host);
  W.document.body.replaceChildren(W.document.createElement('main'));
  W.RTProfileNoticeGuard.refresh();
  d.scan();
  assert.equal(d.host, null);
  assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-discovery'), false);
});
test('unavailable headers use the exact state-specific Reddit artwork and reject replacement photos', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  d.reset();
  deletedPage(W);
  d.scan();
  assert.equal(
    d.avatarPlaceholder.querySelector('img').src,
    'https://www.redditstatic.com/shreddit/assets/suspended-snoo.png'
  );
  assert.match(d.avatarPlaceholder.getAttribute('aria-label'), /Deleted account/);
  const line = d.archiveShell.querySelector('[data-testid="profile-account-state"]');
  assert.equal(line.dataset.state, 'deleted');
  assert.match(
    line.textContent,
    /^This user has deleted their account\. Showing archived public activity\.$/
  );
  assert.equal(d.avatarSlot.querySelectorAll('img').length, 1);
  d.reset();
  bannedPage(W);
  d.scan();
  assert.equal(
    d.avatarPlaceholder.querySelector('img').src,
    'https://www.redditstatic.com/shreddit/assets/suspended-snoo.png'
  );
  assert.equal(d.archiveShell.querySelector('[data-testid="profile-account-state"]').dataset.state, 'banned');
  assert.match(
    d.archiveShell.querySelector('[data-testid="profile-account-state"]').textContent,
    /^This account has been banned/
  );
  assert.ok(d.avatarSlot.parentElement.classList.contains('items-center'));
});
