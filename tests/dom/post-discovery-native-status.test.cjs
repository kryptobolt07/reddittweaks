const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {
  parkedState,
  nativeControls,
  raw,
  setup,
  comment,
  deletedPage,
  nativeProfileTabs,
  profileWithoutNativeCards,
  filtered,
  tick
} = require('../helpers/post-discovery.cjs');

test('Deleted activity waits for status evidence without a hidden card, then renders the verified deletion', async (t) => {
  let release;
  const requests = [],
    rendered = [];
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    settings: { archiveDiscovery: true, restoreDeletedContent: true },
    reddit: (input) =>
      input.action === 'status'
        ? new Promise((resolve) => (release = resolve))
        : Promise.resolve({ posts: [], hasMore: false }),
    archive: async (input) => {
      requests.push(input);
      return { posts: [{ ...comment(), body: 'Archived original' }], hasMore: false };
    },
    nativeRender: async (post, node) => {
      rendered.push(post.fullname);
      node.innerHTML =
        '<shreddit-profile-comment comment-id="' +
        post.fullname +
        '"><p class="md">[deleted]</p></shreddit-profile-comment>';
    }
  });
  await d.ready;
  await d.loadReddit();
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].kind, 'comment');
  assert.equal(d.loading.hidden, false);
  assert.equal(d.nodes.size, 0);
  assert.equal(d.results.childElementCount, 0);
  assert.deepEqual(rendered, []);
  release({ statuses: [{ fullname: comment().fullname, status: 'deleted' }] });
  await new Promise((r) => setImmediate(r));
  const node = d.nodes.get(comment().fullname);
  assert.equal(node.hidden, false);
  assert.match(node.textContent, /Archived original/);
  assert.equal(d.loading.hidden, true);
  assert.equal(d.postStatuses.get(comment().fullname), 'deleted');
  d.activityMenu.querySelector('[data-rt-activity-filter="all"]').click();
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 1);
});
test('Deleted overlaps an in-flight Reddit page, respects archive opt-out and does not treat live archive entries as deleted', async (t) => {
  let finish;
  const requests = [];
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    settings: { archiveDiscovery: true },
    reddit: (input) =>
      input.action === 'profile'
        ? new Promise((r) => (finish = r))
        : Promise.resolve({ posts: [], hasMore: false }),
    archive: async (input) => {
      requests.push(input);
      return { posts: [comment()], hasMore: false };
    }
  });
  await d.ready;
  const page = d.loadReddit();
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  assert.equal(requests.length, 1);
  finish({ posts: [], hasMore: false });
  await page;
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 1);
  assert.equal(d.nodes.has(comment().fullname), false);
  const other = setup(t, {
    settings: { archiveDiscovery: false },
    archive: async () => {
      throw Error('must not query');
    }
  });
  await other.d.ready;
  other.d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  assert.equal(other.d.archiveLoaded, false);
});
test('Overview stages both comment and post hydration behind a single native halo', async (t) => {
  const releases = [];
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    reddit: async (input) => ({ posts: input.kind === 'comment' ? [comment()] : [raw()], hasMore: false }),
    nativeRender: async (post, node) => {
      await new Promise((r) => releases.push(r));
      node.innerHTML =
        post.kind === 'comment'
          ? '<shreddit-profile-comment comment-id="' + post.fullname + '"></shreddit-profile-comment>'
          : '<shreddit-post id="' + post.fullname + '"></shreddit-post>';
    }
  });
  await d.ready;
  await d.loadReddit();
  assert.equal(releases.length, 2);
  assert.equal(d.feed.querySelector('.rt-native-placeholder,faceplate-shimmer'), null);
  assert.equal(d.feed.querySelectorAll('shreddit-feed-page-loading').length, 1);
  assert.equal(d.loading.hidden, false);
  releases[0]();
  await new Promise((r) => setImmediate(r));
  assert.equal(releases.length, 2);
  assert.equal(d.loading.hidden, false);
  assert.equal(d.feed.lastElementChild, d.loading);
  releases[1]();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.loading.hidden, true);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 2);
});
test('dormant and hidden native loaders release the shared halo while offscreen continuation keeps ownership', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  d.busy = true;
  const loader = W.document.createElement('shreddit-feed-page-loading');
  loader.attachShadow({ mode: 'open' });
  d.feed.append(loader);
  d.updateProfileLoading();
  assert.equal(d.loading.hidden, false);
  loader.shadowRoot.innerHTML = '<shreddit-loading></shreddit-loading>';
  loader.style.display = 'none';
  d.updateProfileLoading();
  assert.equal(d.loading.hidden, false);
  loader.style.display = 'block';
  loader.getBoundingClientRect = () => ({ top: -300, bottom: -100, width: 100, height: 200 });
  d.updateProfileLoading();
  assert.equal(d.loading.querySelector('.rt-native-loading').hidden, true);
  assert.equal(d.loading.hidden, false);
  loader.getBoundingClientRect = () => ({ top: 100, bottom: 300, width: 100, height: 200 });
  d.updateProfileLoading();
  assert.equal(d.loading.hidden, false);
  assert.equal(d.loading.querySelector('.rt-native-loading').hidden, true);
  loader.remove();
  d.updateProfileLoading();
  assert.equal(d.loading.hidden, false);
  d.loading.remove();
  d.updateProfileLoading();
  assert.equal(d.feed.lastElementChild, d.loading);
});
test('Comments places one combined native menu at the existing sort position and restores the original on opt-out', async (t) => {
  const { W, d } = setup(t, { url: 'https://www.reddit.com/user/Example/comments/' });
  await d.ready;
  d.reset();
  W.document.querySelector('main rpl-dropdown').closest('shreddit-layout-event-setter').remove();
  const row = W.document.createElement('div'),
    sort = W.document.createElement('shreddit-sort-dropdown');
  sort.innerHTML = '<div slot="selected-item">New</div>';
  row.append(sort);
  W.document.querySelector('shreddit-feed').before(row);
  d.autoDiscover = true;
  d.scan();
  assert.equal(sort.hidden, false);
  await new Promise((r) => setImmediate(r));
  assert.equal(sort.hidden, true);
  assert.equal(d.controlsTarget.nextElementSibling, sort);
  assert.equal(d.controlsTarget.querySelectorAll('rpl-dropdown').length, 1);
  assert.ok(d.controlsTarget.querySelector('[data-rt-activity]'));
  const replacement = W.document.createElement('shreddit-sort-dropdown');
  sort.replaceWith(replacement);
  d.scan();
  assert.equal(sort.hidden, false);
  assert.equal(replacement.hidden, true);
  d.reset();
  assert.equal(replacement.hidden, false);
  assert.equal(replacement.hasAttribute('data-rt-comment-sort-suppressed'), false);
});

test('one tail intersection continues through twelve six-comment pages without losing the halo or restarting cards', async (t) => {
  let observer;
  const pending = [],
    requests = [];
  const { W, d, clock } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: (input) => {
      requests.push(input);
      return new Promise((r) => pending.push(r));
    }
  });
  await d.ready;
  d.reset();
  W.IntersectionObserver = class {
    constructor(callback) {
      observer = callback;
    }
    observe() {}
    disconnect() {}
  };
  d.scan();
  d.loading.getBoundingClientRect = () => ({ top: 100, bottom: 292 });
  const initial = d.loadReddit();
  observer([{ target: d.loading, isIntersecting: true }]);
  let first;
  for (let page = 0; page < 12; page++) {
    assert.equal(pending.length, 1);
    assert.equal(d.loading.hidden, false);
    assert.equal(d.feed.lastElementChild, d.loading);
    pending.shift()({
      posts: Array.from({ length: 6 }, (_, i) => ({
        ...comment(),
        id: 'p' + page + 'c' + i,
        fullname: 't1_p' + page + 'c' + i,
        created_utc: 1700000000 - page * 6 - i
      })),
      after: 'next' + page,
      hasMore: page < 11
    });
    for (let wait = 0; wait < 100 && (page < 11 ? !pending.length : d.busy || d.activeProfileBatch); wait++)
      // Real time on purpose: this card-heavy test runs ~2x slower under the fake clock than its <=120 ms of polling costs.
      await new Promise((r) => setTimeout(r, 10));
    if (!page) first = d.nodes.get('t1_p0c0');
  }
  await initial;
  assert.equal(requests.length, 12);
  assert.equal(requests.at(-1).after, 'next10');
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 72);
  assert.equal(d.loading.hidden, true);
  assert.equal(d.feed.lastElementChild, d.loading);
  assert.equal(d.nodes.get('t1_p0c0'), first);
});

test('Deleted archive candidates are not stranded behind the unfiltered native feed date horizon', async (t) => {
  const { W, d } = setup(t, {
    settings: { archiveDiscovery: true },
    reddit: async (input) =>
      input.action === 'status'
        ? { statuses: [{ fullname: 't3_oldergone', status: 'deleted' }] }
        : { posts: [raw('oldergone', { selftext: '[deleted]' })], hasMore: false },
    archive: async () => ({ posts: [raw('oldergone', { selftext: 'Archived older body' })], hasMore: false }),
    nativeRender: async (post, node) => {
      node.innerHTML =
        '<shreddit-post id="' +
        post.fullname +
        '" deleted><span slot="credit-bar"></span><p slot="text-body">[deleted]</p></shreddit-post>';
    }
  });
  await d.ready;
  d.feed.innerHTML =
    '<article><shreddit-post id="t3_native" created-timestamp="2026-10-24T10:00:00Z"></shreddit-post></article><shreddit-feed-load-more-observer cursor="next"></shreddit-feed-load-more-observer>';
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  await new Promise((r) => setImmediate(r));
  const node = d.nodes.get('oldergone');
  assert.equal(node.dataset.deferred, '');
  assert.equal(node.hidden, false);
  assert.match(node.textContent, /Archived older body/);
  assert.equal(node.parentElement, d.feed);
  assert.equal(d.feed.lastElementChild, d.loading);
});

test('native page-loader shadow completion releases the extension halo without requiring another scroll', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  d.busy = true;
  const native = W.document.createElement('shreddit-feed-page-loading');
  native.attachShadow({ mode: 'open' }).innerHTML = '<shreddit-loading></shreddit-loading>';
  d.feed.append(native);
  d.observeNativeLoading();
  d.updateProfileLoading();
  assert.equal(d.loading.hidden, false);
  assert.equal(d.loading.querySelector('.rt-native-loading').hidden, true);
  native.shadowRoot.replaceChildren();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.loading.hidden, false);
  native.shadowRoot.innerHTML = '<shreddit-loading></shreddit-loading>';
  await new Promise((r) => setImmediate(r));
  assert.equal(d.loading.hidden, false);
  assert.equal(d.loading.querySelector('.rt-native-loading').hidden, true);
  native.hidden = true;
  await new Promise((r) => setImmediate(r));
  assert.equal(d.loading.hidden, false);
});

test('active filter CSS gates newly inserted native cards before mutation observers run and keeps them in the feed', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const style = W.document.createElement('style');
  style.textContent = W.document.defaultView ? fs.readFileSync('extension/post-discovery.css', 'utf8') : '';
  W.document.head.append(style);
  d.activityMenu.querySelector('[data-rt-activity-filter="hidden"]').click();
  const row = W.document.createElement('article');
  row.innerHTML =
    '<shreddit-post id="t3_arriving"><span slot="text-body">New native card</span></shreddit-post>';
  d.feed.insertBefore(row, d.loading);
  assert.equal(W.getComputedStyle(row).display, 'none');
  assert.equal(row.parentElement, d.feed);
  await new Promise((r) => setImmediate(r));
  assert.equal(row.hidden, true);
  assert.equal(row.parentElement, d.feed);
  d.activityMenu.querySelector('[data-rt-activity-filter="all"]').click();
  assert.equal(row.hidden, false);
  assert.notEqual(W.getComputedStyle(row).display, 'none');
  assert.equal(row.parentElement, d.feed);
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  const gone = W.document.createElement('article');
  gone.innerHTML =
    '<shreddit-post id="t3_gone" deleted><span slot="text-body">[deleted]</span></shreddit-post>';
  d.feed.insertBefore(gone, d.loading);
  assert.equal(W.getComputedStyle(gone).display, 'none');
  await new Promise((r) => setImmediate(r));
  assert.equal(gone.hidden, false);
  assert.equal(gone.hasAttribute('data-rt-activity-match'), true);
  assert.notEqual(W.getComputedStyle(gone).display, 'none');
  assert.equal(row.hidden, true);
  d.reset();
  assert.equal(d.feed, null);
  assert.equal(row.hidden, false);
  assert.equal(gone.hasAttribute('data-rt-activity-match'), false);
});
test('native filter changes during hydration are applied before the next paint', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  const row = W.document.createElement('article');
  row.innerHTML = '<shreddit-post id="t3_hydrating"><span slot="text-body">Current</span></shreddit-post>';
  d.feed.insertBefore(row, d.loading);
  await new Promise((r) => setImmediate(r));
  assert.equal(row.hidden, true);
  row.querySelector('shreddit-post').setAttribute('item-state', 'DELETED');
  await new Promise((r) => setImmediate(r));
  assert.equal(row.hidden, false);
  assert.equal(d.postStatuses.get('t3_hydrating'), 'deleted');
});
test('ready duplicate cards stay populated inside the native virtualization stack through filter changes and scroll restoration', async (t) => {
  let renders = 0;
  const { W, d } = setup(t, {
    nativeRender: async (post, node) => {
      renders++;
      node.innerHTML =
        '<shreddit-post id="' +
        post.fullname +
        '"><span slot="credit-bar"></span><p slot="text-body">Retained card body</p></shreddit-post>';
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get('abc12'),
    content = card.querySelector('shreddit-post'),
    slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  d.feed.replaceChild(slot, card);
  d.trackVirtualization([{ target: d.feed, addedNodes: [slot], removedNodes: [card] }]);
  const stack = [{ node: card, placeholder: slot, height: 250 }],
    native = W.document.createElement('article');
  native.innerHTML = '<shreddit-post id="t3_abc12"><p slot="text-body">Native duplicate</p></shreddit-post>';
  d.feed.insertBefore(native, d.loading);
  d.scan();
  assert.equal(card.dataset.rtNativeState, 'ready');
  assert.equal(card.querySelector('shreddit-post'), content);
  assert.equal(stack[0].node, card);
  assert.equal(slot.hidden, true);
  d.activityMenu.querySelector('[data-rt-activity-filter="hidden"]').click();
  assert.equal(card.parentElement, null);
  assert.equal(card.querySelector('shreddit-post'), content);
  const entry = stack.pop();
  d.feed.replaceChild(entry.node, entry.placeholder);
  d.trackVirtualization([{ target: d.feed, addedNodes: [card], removedNodes: [slot] }]);
  d.scan();
  assert.equal(card.querySelector('shreddit-post'), content);
  assert.equal(card.parentElement, d.feed);
  assert.equal(card.hidden, true);
  assert.equal(renders, 1);
  d.activityMenu.querySelector('[data-rt-activity-filter="all"]').click();
  assert.equal(native.hidden, false);
  assert.equal(card.hidden, true);
  assert.equal(card.querySelector('shreddit-post'), content);
});
test('archive status checks use native evidence while keeping archive text provenance and unknown status quiet', async (t) => {
  const calls = [];
  const { d } = setup(t, {
    settings: { archiveDiscovery: true },
    reddit: async (input) => {
      calls.push(input);
      if (input.action === 'status')
        return {
          statuses: [{ fullname: 't3_old12', status: 'deleted', author: '[deleted]' }],
          unknownIds: []
        };
      return { posts: [] };
    }
  });
  await d.ready;
  d.activityFilter = 'hidden'; // status is checked up front only in filtered views
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls[0].action, 'status');
  assert.equal(calls[0].username, 'Example');
  assert.equal(d.live.size, 0);
  assert.equal(d.postStatuses.get('t3_old12'), 'deleted');
  assert.equal(d.renderedPosts[0].source, 'arctic-shift');
  assert.match(d.nodes.get('old12').querySelector('[data-rt-source]').title, /Deleted/);
  d.reddit = async () => ({ statuses: [], unknownIds: ['t3_old12'], incomplete: true });
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.status.dataset.error, 'false');
  assert.match(d.status.title, /unverified current Reddit status/);
  assert.equal(d.loading.hidden, true);
});

test('native virtualization transfers filter state without turning a temporary hidden flag into the original state', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const native = d.feed.querySelector('shreddit-post'),
    original = native.parentElement === d.feed ? native : native.parentElement;
  d.activityMenu.querySelector('[data-rt-activity-filter="hidden"]').click();
  assert.equal(original.hidden, true);
  const slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  d.feed.replaceChild(slot, original);
  d.trackVirtualization([{ target: d.feed, addedNodes: [slot], removedNodes: [original] }]);
  d.scan();
  assert.equal(slot.hidden, true);
  assert.equal(d.filteredNative.get(slot), false);
  d.activityMenu.querySelector('[data-rt-activity-filter="all"]').click();
  assert.equal(slot.hidden, false);
  d.feed.replaceChild(original, slot);
  d.trackVirtualization([{ target: d.feed, addedNodes: [original], removedNodes: [slot] }]);
  d.scan();
  assert.equal(original.hidden, false);
  assert.equal(original.hasAttribute('data-rt-filter-hidden'), false);
  d.activityMenu.querySelector('[data-rt-activity-filter="hidden"]').click();
  assert.equal(original.hidden, true);
  d.feed.replaceChild(slot, original);
  d.trackVirtualization([{ target: d.feed, addedNodes: [slot], removedNodes: [original] }]);
  d.scan();
  d.feed.replaceChild(original, slot);
  d.trackVirtualization([{ target: d.feed, addedNodes: [original], removedNodes: [slot] }]);
  d.scan();
  d.activityMenu.querySelector('[data-rt-activity-filter="all"]').click();
  assert.equal(original.hidden, false);
  assert.equal(original.parentElement, d.feed);
});

test('clearing Deleted restores native cards at the filter row even during scroll-idle deferral', async (t) => {
  const { W, d } = setup(t, { pre: ['feed-filters.js'] });
  await d.ready;
  const doc = W.document,
    header = doc.createElement('reddit-header-small');
  doc.body.prepend(header);
  header.getBoundingClientRect = () => ({ bottom: 56 });
  const trigger = d.activityDropdown.querySelector('[data-rt-feed-trigger]'),
    native = d.feed.querySelector('shreddit-post');
  const removed = doc.createElement('shreddit-post');
  removed.id = 't3_removed';
  removed.setAttribute('item-state', 'removed');
  native.after(removed);
  let y = 0;
  Object.defineProperty(W, 'scrollY', { configurable: true, get: () => y });
  W.scrollBy = ({ top }) => {
    y = Math.max(0, y + top);
  };
  const rect = (top, height) => ({ top, bottom: top + height, width: 400, height });
  trigger.getBoundingClientRect = () => rect(300 - y, 40);
  d.feed.getBoundingClientRect = () => rect(360 - y, 1200);
  native.getBoundingClientRect = () => rect(360 - y, native.hidden ? 0 : 1000);
  removed.getBoundingClientRect = () => rect((native.hidden ? 360 : 1360) - y, 200);
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  assert.equal(native.hidden, true);
  assert.equal(removed.hidden, false);
  y = 350;
  W.dispatchEvent(new W.Event('scroll'));
  d.activityMenu.querySelector('[data-rt-activity-filter="all"]').click();
  assert.equal(native.hidden, false, 'all activity is applied in the same turn');
  assert.equal(
    trigger.getBoundingClientRect().top,
    64,
    'the row stays under the header even when 1000px of cards reappear'
  );
  d.flushScrollDeferred();
  assert.equal(y, 236, 'deferred feed work does not return to the old card');
});

test('an in-flight duplicate cannot expose an empty published card if the native duplicate later disappears', async (t) => {
  let finish,
    calls = 0;
  const { W, d } = setup(t, {
    nativeRender: async (post, node) => {
      calls++;
      if (calls === 1) return new Promise((r) => (finish = r));
      node.innerHTML =
        '<shreddit-post id="' +
        post.fullname +
        '"><span slot="credit-bar"></span><p slot="text-body">Ready again</p></shreddit-post>';
    }
  });
  await d.ready;
  await d.loadReddit();
  const node = d.nodes.get('abc12'),
    native = W.document.createElement('article');
  native.innerHTML = '<shreddit-post id="t3_abc12"></shreddit-post>';
  d.feed.insertBefore(native, d.loading);
  finish({ duplicate: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(node.hidden, true);
  assert.equal(node.dataset.rtNativeState, 'idle');
  native.remove();
  d.scan();
  assert.equal(node.hidden, true);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls, 2);
  assert.equal(node.dataset.rtNativeState, 'ready');
  assert.equal(node.hidden, false);
  assert.match(node.textContent, /Ready again/);
});

test('verified available archive cards qualify for Hidden without labeling historical text as current Reddit content', async (t) => {
  const { d } = setup(t, {
    settings: { archiveDiscovery: true },
    reddit: async (input) =>
      input.action === 'status'
        ? { statuses: [{ fullname: 't3_old12', status: 'available', author: 'Example' }], unknownIds: [] }
        : { posts: [] }
  });
  await d.ready;
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  d.activityMenu.querySelector('[data-rt-activity-filter="hidden"]').click();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  const node = d.nodes.get('old12');
  assert.equal(node.hidden, false);
  assert.equal(d.renderedPosts[0].source, 'arctic-shift');
  assert.equal(d.live.size, 0);
  assert.match(node.querySelector('[data-rt-source]').title, /Available on Reddit.*Arctic Shift snapshot/);
  assert.equal(node.querySelector('[data-rt-source] svg').dataset.icon, 'hidden');
});
test('opening a post retains the mixed profile feed after Reddit removes the profile tabs', async (t) => {
  const { W, d, calls } = setup(t, {
    settings: { archiveDiscovery: true },
    reddit: async (input) =>
      input.action === 'status'
        ? { statuses: [{ fullname: 't3_old12', status: 'deleted' }], unknownIds: [] }
        : { posts: [raw('found')], hasMore: false }
  });
  await d.ready;
  const tabs = nativeProfileTabs(W);
  await d.loadReddit();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  const feed = d.feed,
    host = d.host,
    found = d.nodes.get('found'),
    archived = d.nodes.get('old12'),
    content = found.firstElementChild,
    generation = d.generation,
    before = calls.length;
  tabs.remove();
  W.history.pushState({}, '', '/r/example/comments/found/title/');
  const observer = new W.MutationObserver(() => {});
  observer.observe(feed, { childList: true, subtree: true });
  for (let i = 0; i < 4; i++) d.scan();
  assert.equal(d.context.kind, 'profile');
  assert.equal(d.profileOverlay, true);
  assert.equal(d.feed, feed);
  assert.equal(d.host, host);
  assert.equal(d.generation, generation);
  assert.equal(found.parentElement, feed);
  assert.equal(archived.parentElement, feed);
  assert.equal(found.firstElementChild, content);
  assert.equal(calls.length, before);
  assert.equal(observer.takeRecords().length, 0);
  observer.disconnect();
  const detail = W.document.createElement('shreddit-post');
  detail.id = 't3_found';
  feed.replaceWith(detail);
  d.scan();
  assert.equal(d.context?.kind, 'post');
  assert.notEqual(d.generation, generation);
  assert.equal(d.feed, null);
  assert.equal(found.isConnected, false);
  assert.equal(found.parentElement, feed, 'kept in the parked feed');
  assert.ok(parkedState(d, 'profile:example:posts:new:all:'));
  assert.equal(host.isConnected, false);
});
test('post handoff follows the outgoing native objects even when Reddit reuses its feed container', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  nativeProfileTabs(W);
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const feed = d.feed,
    generation = d.generation;
  W.history.pushState({}, '', '/r/example/comments/abc12/title/');
  d.scan();
  assert.equal(d.profileOverlay, true);
  // Same ID and still-present tabs do not make a new detail card the old feed.
  feed.replaceChildren();
  const detail = W.document.createElement('shreddit-post');
  detail.id = 't3_native';
  feed.append(detail);
  await new Promise((r) => setImmediate(r));
  assert.equal(d.context.kind, 'post');
  assert.equal(d.generation, generation + 1);
  assert.equal(d.feed, null);
  assert.equal(d.nodes.size, 0);
});
test('cancelling post navigation keeps the original virtualized feed, cards and activity filter', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const feed = d.feed,
    native = feed.querySelector('shreddit-post'),
    card = d.nodes.get('abc12'),
    generation = d.generation,
    slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  feed.replaceChild(slot, native);
  d.trackVirtualization([{ target: feed, addedNodes: [slot], removedNodes: [native] }]);
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  W.history.pushState({}, '', '/r/example/comments/abc12/title/');
  d.scan();
  assert.equal(d.profileOverlay, true);
  W.history.pushState({}, '', '/user/Example/submitted/');
  d.scan();
  assert.equal(d.profileOverlay, false);
  assert.equal(d.feed, feed);
  assert.equal(d.nodes.get('abc12'), card);
  assert.equal(d.generation, generation);
  assert.equal(d.activityFilter, 'deleted');
  assert.equal(d.virtualNodes.get(slot), native);
});
test('post transitions never delay discovery opt-out or accept a late outgoing profile read', async (t) => {
  let finish;
  const { W, d } = setup(t, { reddit: () => new Promise((r) => (finish = r)) });
  await d.ready;
  const pending = d.loadReddit(),
    feed = d.feed;
  W.history.pushState({}, '', '/r/example/comments/abc12/title/');
  d.scan();
  assert.equal(d.profileOverlay, true);
  const detail = W.document.createElement('shreddit-post');
  detail.id = 't3_abc12';
  feed.replaceWith(detail);
  d.scan();
  finish({ posts: [raw('late')], hasMore: false });
  await pending;
  assert.equal(d.context.kind, 'post');
  assert.equal(d.nodes.size, 0);
  W.history.pushState({}, '', '/user/Example/submitted/');
  const newFeed = W.document.createElement('shreddit-feed');
  detail.replaceWith(newFeed);
  d.scan();
  W.history.pushState({}, '', '/r/example/comments/abc12/title/');
  d.scan();
  assert.equal(d.profileOverlay, true);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(d.host, null);
  assert.equal(d.profileOverlay, false);
  assert.equal(W.document.querySelector('[data-rt-ui]'), null);
});
test('native Posts stay enriched until Reddit replaces the outgoing feed during a Comments transition', async (t) => {
  const { W, d, calls } = setup(t, {
    settings: { archiveDiscovery: true },
    reddit: async (input) =>
      input.action === 'status'
        ? { statuses: [{ fullname: 't3_old12', status: 'deleted' }], unknownIds: [] }
        : { posts: [raw('found')], hasMore: false }
  });
  await d.ready;
  const tabs = nativeProfileTabs(W);
  await d.loadReddit();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  const feed = d.feed,
    host = d.host,
    ready = d.nodes.get('found'),
    archived = d.nodes.get('old12'),
    body = ready.querySelector('shreddit-post'),
    generation = d.generation;
  d.activityMenu.querySelector('[data-rt-activity-filter="hidden"]').click();
  const before = calls.length;
  tabs.lastElementChild.setAttribute('faceplate-tab-selected', '');
  tabs.firstElementChild.removeAttribute('faceplate-tab-selected');
  W.history.pushState({}, '', '/user/Example/comments/');
  for (let i = 0; i < 4; i++) d.scan();
  assert.equal(d.feed, feed);
  assert.equal(d.host, host);
  assert.equal(d.context.view, 'posts');
  assert.equal(d.generation, generation);
  assert.equal(ready.querySelector('shreddit-post'), body);
  assert.equal(ready.parentElement, feed);
  assert.equal(archived.parentElement, feed);
  assert.equal(feed.dataset.rtActivity, 'hidden');
  assert.equal(calls.length, before);
  const incoming = W.document.createElement('shreddit-feed');
  incoming.innerHTML = '<shreddit-profile-comment comment-id="t1_incoming"></shreddit-profile-comment>';
  feed.replaceWith(incoming);
  d.scan();
  assert.equal(d.context.view, 'comments');
  assert.equal(d.feed, incoming);
  assert.notEqual(d.generation, generation);
  assert.equal(d.nodes.size, 0);
  assert.notEqual(d.host, host);
  assert.equal(host.isConnected, false, 'the outgoing header leaves with its feed');
  assert.equal(incoming.querySelector('shreddit-post'), null);
  assert.ok(parkedState(d, 'profile:example:posts:new:all:'));
});
test('an aborted native tab switch keeps the same ready cards and original filter', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  nativeProfileTabs(W);
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get('abc12'),
    body = card.firstElementChild,
    generation = d.generation;
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  W.history.pushState({}, '', '/user/Example/comments/');
  d.scan();
  assert.equal(d.profileTransition, true);
  W.history.pushState({}, '', '/user/Example/submitted/');
  d.scan();
  assert.equal(d.context.view, 'posts');
  assert.equal(d.profileTransition, false);
  assert.equal(d.nodes.get('abc12'), card);
  assert.equal(card.firstElementChild, body);
  assert.equal(d.generation, generation);
  assert.equal(d.activityFilter, 'deleted');
});
test('an in-place native feed replacement finishes the handoff when outgoing native objects disappear', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  nativeProfileTabs(W);
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const feed = d.feed,
    generation = d.generation;
  W.history.pushState({}, '', '/user/Example/comments/');
  d.scan();
  assert.equal(d.context.view, 'posts');
  feed.replaceChildren();
  const row = W.document.createElement('article');
  row.innerHTML = '<shreddit-profile-comment comment-id="t1_new"></shreddit-profile-comment>';
  feed.append(row);
  await new Promise((r) => setImmediate(r));
  assert.equal(d.context.view, 'comments');
  assert.equal(d.feed, feed);
  assert.equal(d.generation, generation + 1);
  assert.equal(d.nodes.size, 0);
});
test('a pending native Comments-to-Overview transition preserves comments including virtualized originals', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({ posts: [comment()], hasMore: false })
  });
  await d.ready;
  nativeProfileTabs(W);
  d.feed
    .querySelector('shreddit-post')
    .replaceWith(Object.assign(W.document.createElement('shreddit-profile-comment'), {}));
  const native = d.feed.querySelector('shreddit-profile-comment');
  native.setAttribute('comment-id', 't1_native');
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get(comment().fullname),
    slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  d.feed.replaceChild(slot, native);
  d.trackVirtualization([{ target: d.feed, addedNodes: [slot], removedNodes: [native] }]);
  W.history.pushState({}, '', '/user/Example/');
  d.scan();
  assert.equal(d.context.view, 'comments');
  assert.equal(card.parentElement, d.feed);
  assert.equal(d.virtualNodes.get(slot), native);
});
test('opening another user waits for Reddit to swap feeds, then parks the outgoing profile with its cards', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  nativeProfileTabs(W);
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const feed = d.feed,
    host = d.host,
    card = d.nodes.get('abc12'),
    profile = W.document.querySelector('main');
  W.history.pushState({}, '', '/user/Other/');
  d.scan();
  assert.equal(d.context.username, 'Example', 'the outgoing feed is still on screen');
  assert.equal(card.parentElement, feed);
  assert.equal(feed.hasAttribute('data-rt-loading-owner'), true);
  W.document.body.innerHTML =
    '<main id="main-content">' +
    nativeControls +
    '<shreddit-feed><shreddit-post id="t3_other"></shreddit-post></shreddit-feed></main>';
  d.scan();
  assert.equal(d.context.username, 'Other');
  assert.equal(card.parentElement, feed, 'parked with its feed, not torn down');
  assert.ok(parkedState(d, 'profile:example:posts:new:all:'));
  W.history.back();
  await new Promise((r) => setTimeout(r, 0));
  W.history.replaceState({}, '', '/user/Example/submitted/');
  W.document.body.replaceChildren(profile);
  d.scan();
  assert.equal(d.feed, feed);
  assert.equal(d.host, host);
  assert.equal(d.nodes.get('abc12'), card);
  assert.equal(W.document.querySelectorAll('[data-rt-ui=posts]').length, 1);
});
test('profiles populated by discovery stay visible while Reddit switches to a different profile', async (t) => {
  const { W, d, calls } = setup(t);
  await d.ready;
  const tabs = nativeProfileTabs(W);
  d.feed.querySelector('shreddit-post').remove();
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const feed = d.feed,
    card = d.nodes.get('abc12'),
    body = card.firstElementChild,
    requests = calls.length;
  W.history.pushState({}, '', '/user/Other/comments/');
  tabs.remove();
  const loader = W.document.createElement('shreddit-feed-page-loading');
  feed.append(loader);
  d.scan();
  d.scan();
  assert.equal(d.context.username, 'Example');
  assert.equal(d.feed, feed);
  assert.equal(card.parentElement, feed);
  assert.equal(card.firstElementChild, body);
  assert.equal(card.hidden, false);
  assert.equal(calls.length, requests);
  loader.remove();
  const empty = W.document.createElement('div');
  empty.id = 'empty-feed-content';
  feed.append(empty);
  d.scan();
  assert.equal(d.context.username, 'Other');
  assert.equal(d.feed, feed);
  assert.equal(feed.contains(card), false, 'an explicit empty destination releases the outgoing cards');
});
test('cancelling a cross-profile transition keeps the same discovery card and feed', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  nativeProfileTabs(W);
  d.feed.querySelector('shreddit-post').remove();
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const feed = d.feed,
    card = d.nodes.get('abc12'),
    generation = d.generation;
  W.history.pushState({}, '', '/user/Other/');
  d.scan();
  assert.equal(d.profileTransition, true);
  W.history.replaceState({}, '', '/user/Example/submitted/');
  d.scan();
  assert.equal(d.profileTransition, false);
  assert.equal(d.feed, feed);
  assert.equal(d.nodes.get('abc12'), card);
  assert.equal(d.generation, generation);
});
test('the destination stays behind the outgoing profile until its initial card batch is ready', async (t) => {
  let finishLast;
  const { W, d, main, feed, card, next } = await profileWithoutNativeCards(t, {
    nativeRender: async (post, node) => {
      if (post.fullname === 't3_second')
        await new Promise((resolve) => {
          finishLast = resolve;
        });
      const native = node.ownerDocument.createElement('shreddit-post');
      native.id = post.fullname;
      node.append(native);
    }
  });
  const stage = W.document.querySelector('[data-rt-profile-handoff]');
  assert.equal(d.context.username, 'Other');
  assert.equal(d.feed, next.querySelector('shreddit-feed'));
  assert.ok(stage?.hasAttribute('inert'));
  assert.equal(stage.getAttribute('aria-hidden'), 'true');
  assert.equal(stage.firstElementChild, main);
  assert.equal(card.parentElement, feed);
  assert.equal(stage.style.left, '120px');
  assert.equal(stage.style.getPropertyValue('--rt-profile-offset'), '-42px');
  assert.equal(next.hasAttribute('data-rt-profile-incoming'), true);
  assert.ok(parkedState(d, 'profile:example:posts:new:all:'));
  d.reddit = async () => ({
    posts: ['first', 'second'].map((id) => raw(id, { author: 'Other' })),
    hasMore: false
  });
  await d.loadReddit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(d.feed.querySelectorAll('[data-rt-ui="activity-item"]:not([hidden])').length, 1);
  assert.equal(stage.isConnected, true);
  assert.equal(next.hasAttribute('data-rt-profile-incoming'), true);
  finishLast();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stage.isConnected, false);
  assert.equal(next.hasAttribute('data-rt-profile-incoming'), false);
  assert.equal(d.feed.querySelectorAll('[data-rt-ui="activity-item"]:not([hidden])').length, 2);
  assert.equal(main.contains(card), true);
  assert.equal(d.feed.contains(card), false);
});
test('Back during destination loading releases the layer before reusing the original profile', async (t) => {
  const { W, d, main, feed, card, next } = await profileWithoutNativeCards(t);
  assert.ok(W.document.querySelector('[data-rt-profile-handoff]'));
  W.history.replaceState({}, '', '/user/Example/submitted/');
  d.onRoute(new W.PopStateEvent('popstate'));
  assert.ok(
    W.document.querySelector('[data-rt-profile-handoff]'),
    'the original cards stay visible until the browser swaps the view back'
  );
  next.replaceWith(main);
  d.scan();
  assert.equal(W.document.querySelector('[data-rt-profile-handoff]'), null);
  assert.equal(d.context.username, 'Example');
  assert.equal(d.feed, feed);
  assert.equal(d.nodes.get('abc12'), card);
  assert.equal(next.hasAttribute('data-rt-profile-incoming'), false);
});
test('a completed empty destination replaces the outgoing profile with its own empty state', async (t) => {
  const { W, d, next } = await profileWithoutNativeCards(t);
  assert.ok(W.document.querySelector('[data-rt-profile-handoff]'));
  d.reddit = async () => ({ posts: [], hasMore: false });
  await d.loadReddit();
  assert.equal(W.document.querySelector('[data-rt-profile-handoff]'), null);
  assert.equal(next.hasAttribute('data-rt-profile-incoming'), false);
  assert.equal(d.feed.querySelector('[data-rt-ui="activity-item"]'), null);
});
test('Back restores the same profile feed and scroll even if Reddit builds a fresh main', async (t) => {
  const { W, d, feed, card, next, calls } = await profileWithoutNativeCards(t);
  d.reddit = async () => ({ posts: [], hasMore: false });
  await d.loadReddit();
  const requests = calls.length;
  W.scrollY = 0;
  W.history.replaceState({}, '', '/user/Example/submitted/');
  d.onRoute(new W.PopStateEvent('popstate'));
  assert.equal(d.context.username, 'Other', 'wait for Reddit to mount the returning profile');
  const returned = W.document.createElement('main');
  returned.append(W.document.createElement('shreddit-feed'));
  next.replaceWith(returned);
  d.scan();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(d.feed, feed);
  assert.equal(returned.querySelector('shreddit-feed'), feed);
  assert.equal(d.nodes.get('abc12'), card);
  assert.equal(W.scrollY, 420);
  assert.equal(calls.length, requests);
  assert.equal(W.document.querySelector('[data-rt-profile-handoff]'), null);
});
test('initial profile pagination waits for the atomic swap, then resumes normally', async (t) => {
  let finishCard;
  const requests = [];
  const { d } = await profileWithoutNativeCards(t, {
    nativeRender: async (post, node) => {
      if (post.fullname === 't3_delayed')
        await new Promise((resolve) => {
          finishCard = resolve;
        });
      const native = node.ownerDocument.createElement('shreddit-post');
      native.id = post.fullname;
      node.append(native);
    }
  });
  d.reddit = async (input) => {
    requests.push(input);
    return input.after
      ? { posts: [], hasMore: false }
      : { posts: [raw('delayed', { author: 'Other' })], hasMore: true, after: 'next' };
  };
  await d.loadReddit();
  await new Promise((resolve) => setImmediate(resolve));
  d.batchObserver = { disconnect() {} };
  d.batchInView = true;
  d.loading.getBoundingClientRect = () => ({ top: 100, bottom: 200, height: 100 });
  d.continueProfile();
  assert.ok(
    requests.every((input) => !input.after),
    'no continuation cursor is requested while staging'
  );
  finishCard();
  await new Promise((resolve) => setImmediate(resolve));
  d.continueProfile();
  assert.ok(requests.some((input) => input.after === 'next'));
});
test('the first full destination batch swaps in even when more candidates are buffered', async (t) => {
  const { d, next } = await profileWithoutNativeCards(t);
  d.reddit = async (input) => ({
    posts:
      input.kind === 'post'
        ? Array.from({ length: 31 }, (_, i) =>
            raw('item' + i, { author: 'Other', created_utc: 1700000000 - i })
          )
        : [],
    hasMore: false
  });
  await d.loadReddit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(d.shownPublished(), 25);
  assert.equal(next.hasAttribute('data-rt-profile-incoming'), false);
  assert.equal(d.pendingProfilePosts().length, 6);
});
test('disabling discovery during a profile handoff reveals Reddit and discards the retained feed', async (t) => {
  const { W, d, next } = await profileWithoutNativeCards(t);
  assert.ok(W.document.querySelector('[data-rt-profile-handoff]'));
  d.applySettings({ postDiscovery: false, archiveDiscovery: false });
  assert.equal(next.hasAttribute('data-rt-profile-incoming'), false);
  assert.equal(W.document.querySelector('[data-rt-profile-handoff]'), null);
  assert.equal(d.parked.size, 0);
  assert.equal(d.host, null);
});
test('a new visit to the same profile starts from the new feed without restoring a previous scroll position', async (t) => {
  const { W, d, feed, next } = await profileWithoutNativeCards(t);
  d.reddit = async () => ({ posts: [], hasMore: false });
  await d.loadReddit();
  W.scrollY = 0;
  W.history.pushState({}, '', '/user/Example/submitted/');
  const main = W.document.createElement('main'),
    fresh = W.document.createElement('shreddit-feed');
  main.append(fresh);
  next.replaceWith(main);
  d.scan();
  assert.equal(d.feed, fresh);
  assert.notEqual(d.feed, feed);
  assert.equal(W.scrollY, 0);
});

test('an outgoing transition does not delay opt-out and never leaks late Posts reads into Comments', async (t) => {
  let finish;
  const { W, d } = setup(t, { reddit: () => new Promise((r) => (finish = r)) });
  await d.ready;
  nativeProfileTabs(W);
  const pending = d.loadReddit();
  const outgoing = d.feed;
  W.history.pushState({}, '', '/user/Example/comments/');
  d.scan();
  assert.equal(d.context.view, 'posts');
  const incoming = W.document.createElement('shreddit-feed');
  outgoing.replaceWith(incoming);
  d.scan();
  finish({ posts: [raw('late')], hasMore: false });
  await pending;
  assert.equal(d.context.view, 'comments');
  assert.equal(d.nodes.size, 0);
  assert.equal(incoming.querySelector('shreddit-post'), null);
  W.history.pushState({}, '', '/user/Example/submitted/');
  d.scan();
  assert.equal(d.profileTransition, true);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(d.host, null);
  assert.equal(d.profileTransition, false);
  assert.equal(W.document.querySelector('[data-rt-ui]'), null);
});

test('archive status verification publishes each native pair before a slower later pair finishes', async (t) => {
  let release;
  const checks = [];
  const { d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async () => ({ posts: ['one', 'two', 'three', 'four'].map((id) => raw(id)), hasMore: false }),
    reddit: async (input) => {
      if (input.action !== 'status') return { posts: [] };
      checks.push(input.ids);
      if (checks.length === 2) await new Promise((r) => (release = r));
      return {
        statuses: input.ids.map((id) => ({
          fullname: 't3_' + id,
          status: id === 'one' ? 'deleted' : 'available'
        })),
        unknownIds: [],
        via: 'native'
      };
    }
  });
  await d.ready;
  d.activityFilter = 'hidden'; // status is checked up front only in filtered views
  d.statusBatch = 2;
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(
    checks.map((ids) => Array.from(ids)),
    [
      ['one', 'two'],
      ['three', 'four']
    ]
  );
  assert.equal(d.postStatuses.get('t3_one'), 'deleted');
  assert.equal(d.postStatuses.has('t3_three'), false);
  assert.equal(d.metadataPending, 1);
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.postStatuses.get('t3_three'), 'available');
  assert.equal(d.metadataPending, 0);
});
test('Deleted card candidates exclude verified available and unverified search results', async (t) => {
  const { d } = setup(t);
  await d.ready;
  d.activityFilter = 'deleted';
  const available = { ...raw('live'), fullname: 't3_live', source: 'reddit', status: 'available' },
    unknown = { ...available, status: 'unknown' },
    archived = { ...unknown, source: 'arctic-shift' };
  assert.equal(d.eligibleProfilePost(available), false);
  assert.equal(d.eligibleProfilePost(unknown), false);
  assert.equal(d.eligibleProfilePost(archived), false);
  d.postStatuses.set('t3_live', 'available');
  assert.equal(d.eligibleProfilePost(archived), false);
  d.postStatuses.set('t3_live', 'removed');
  assert.equal(d.eligibleProfilePost(archived), true);
});

test('Overview paginates the shallowest source before publishing older mixed activity', async (t) => {
  const requests = [],
    base = 1700000000,
    post = (id, time) => raw(id, { created_utc: base + time }),
    reply = (id, time) => ({ ...comment(), id, fullname: 't1_' + id, created_utc: base + time });
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    reddit: async (input) => {
      requests.push(input);
      if (input.kind === 'post')
        return input.after
          ? { posts: [post('p80', 80)], hasMore: false }
          : { posts: [post('p300', 300), post('p100', 100)], after: 'posts-next', hasMore: true };
      if (!input.after)
        return { posts: [reply('c250', 250), reply('c240', 240)], after: 'comments-next', hasMore: true };
      if (input.after === 'comments-next')
        return { posts: [reply('c220', 220), reply('c200', 200)], after: 'comments-last', hasMore: true };
      return { posts: [reply('c150', 150), reply('c90', 90)], hasMore: false };
    }
  });
  await d.ready;
  const visible = () =>
      Array.from(d.feed.querySelectorAll('.rt-native-card:not([hidden])'), (n) => n.dataset.fullname),
    tick = () => new Promise((r) => setImmediate(r));
  await d.loadReddit();
  await tick();
  assert.deepEqual(visible(), ['t3_p300', 't1_c250', 't1_c240']);
  const first = d.nodes.get('p300'),
    native = first.firstElementChild;
  await d.loadMore();
  await tick();
  assert.equal(requests.at(-1).after, 'comments-next');
  assert.deepEqual(visible(), ['t3_p300', 't1_c250', 't1_c240', 't1_c220', 't1_c200']);
  await d.loadMore();
  await tick();
  assert.equal(requests.at(-1).after, 'comments-last');
  assert.deepEqual(visible(), ['t3_p300', 't1_c250', 't1_c240', 't1_c220', 't1_c200', 't1_c150', 't3_p100']);
  await d.loadMore();
  await tick();
  assert.equal(requests.at(-1).after, 'posts-next');
  assert.deepEqual(visible(), [
    't3_p300',
    't1_c250',
    't1_c240',
    't1_c220',
    't1_c200',
    't1_c150',
    't3_p100',
    't1_c90',
    't3_p80'
  ]);
  assert.equal(d.nodes.get('p300'), first);
  assert.equal(first.firstElementChild, native);
  assert.equal(d.loading.hidden, true);
});

test('Overview starts native hydration only after slower sources establish their first boundary', async (t) => {
  let finishComments;
  const renders = [],
    { d } = setup(t, {
      url: 'https://www.reddit.com/user/Example/',
      reddit: (input) =>
        input.kind === 'post'
          ? Promise.resolve({ posts: [raw('older', { created_utc: 1700000000 })], hasMore: false })
          : new Promise((r) => (finishComments = r)),
      nativeRender: async (post, node) => {
        renders.push(post.fullname);
        node.innerHTML =
          post.kind === 'comment'
            ? '<shreddit-profile-comment comment-id="' + post.fullname + '"></shreddit-profile-comment>'
            : '<shreddit-post id="' + post.fullname + '"></shreddit-post>';
      }
    });
  await d.ready;
  const load = d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(renders, []);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 0);
  assert.equal(d.loading.hidden, false);
  finishComments({ posts: [{ ...comment(), created_utc: 1700000001 }], hasMore: false });
  await load;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(renders, [comment().fullname, 't3_older']);
  assert.deepEqual(
    Array.from(d.feed.querySelectorAll('.rt-native-card'), (n) => n.dataset.fullname),
    [comment().fullname, 't3_older']
  );
});

test('ready active batches resume when a temporary source ordering boundary clears', async (t) => {
  let finish;
  const { d } = setup(t, {
    nativeRender: async (post, node) => {
      await new Promise((r) => (finish = r));
      node.innerHTML = '<shreddit-post id="' + post.fullname + '"></shreddit-post>';
    }
  });
  await d.ready;
  await d.loadReddit();
  d.sourcePending.add('archive-post');
  finish();
  await new Promise((r) => setImmediate(r));
  assert.ok(d.activeProfileBatch);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 0);
  d.noteSourcePage('archive-post', [], false);
  d.sourcePending.delete('archive-post');
  d.render();
  assert.equal(d.activeProfileBatch, null);
  assert.equal(d.nodes.get('abc12').hidden, false);
});

test('Deleted exhaustion ignores unrelated live continuation and shows an empty state without another search', async (t) => {
  const { d, calls } = setup(t, {
    settings: { archiveDiscovery: true },
    reddit: async (input) =>
      input.action === 'profile' ? { posts: [], after: 'live-next', hasMore: true } : { statuses: [] },
    archive: async () => ({ posts: [], hasMore: false })
  });
  await d.ready;
  await d.loadReddit();
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.moreReddit, true);
  assert.equal(d.moreArchive, false);
  assert.equal(d.loading.hidden, true);
  assert.equal(d.activityEmpty.hidden, false);
  const count = calls.length;
  await d.loadMore();
  assert.equal(calls.length, count);
});

test('Deleted switches discard unrelated queued live cards while retaining their saved content', async (t) => {
  const releases = [],
    rendered = [],
    { d } = setup(t, {
      settings: { archiveDiscovery: true },
      reddit: async () => ({
        posts: Array.from({ length: 6 }, (_, i) => raw('live' + i, { created_utc: 1700000000 - i })),
        hasMore: false
      }),
      archive: async () => ({ posts: [], hasMore: false }),
      nativeRender: async (post, node) => {
        rendered.push(post.id);
        await new Promise((r) => releases.push(r));
        node.innerHTML = '<shreddit-post id="' + post.fullname + '"></shreddit-post>';
      }
    });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nativeBatch.queue.length, 4);
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nativeBatch.queue.length, 0);
  assert.equal(d.live.size, 6);
  releases.splice(0).forEach((r) => r());
  await new Promise((r) => setImmediate(r));
  assert.equal(rendered.length, 2);
  assert.equal(d.activeProfileBatch, null);
  assert.equal(d.loading.hidden, true);
});

test('archive Overview continuation advances its shallowest chronological stream first', async (t) => {
  const requests = [],
    { W, d } = setup(t, {
      url: 'https://www.reddit.com/user/Example/',
      settings: { archiveDiscovery: true },
      archive: async (input) => {
        requests.push(input);
        return input.kind === 'post'
          ? { posts: [raw('older', { created_utc: 1700000100 })], before: 1700000100, hasMore: true }
          : { posts: [{ ...comment(), created_utc: 1700000200 }], before: 1700000200, hasMore: true };
      }
    });
  await d.ready;
  d.reset();
  deletedPage(W);
  d.scan();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nodes.get('older').hidden, true);
  await d.loadMore();
  assert.equal(requests.length, 3);
  assert.equal(requests.at(-1).kind, 'comment');
});

test('Top archive pages do not use a false score continuation boundary', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/?sort=top',
    settings: { archiveDiscovery: true },
    archive: async (input) => ({
      posts: input.kind === 'post' ? [raw('low', { score: 1 })] : [{ ...comment(), score: 200 }],
      before: 1699999999,
      hasMore: true
    })
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  d.scan();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.publicationFloor(), -Infinity);
  assert.equal(d.nodes.get('low').hidden, false);
  assert.equal(d.nodes.get(comment().fullname).hidden, false);
});

test('scroll anchoring compensates inserted content without overriding a user scroll', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const node = d.nodes.get('abc12'),
    moves = [];
  Object.defineProperty(W, 'scrollY', { value: 500, writable: true });
  node.getBoundingClientRect = () => ({ top: 80, bottom: 280, height: 200 });
  W.scrollBy = (options) => moves.push(options.top);
  const anchor = d.captureFeedViewport();
  assert.equal(anchor.node, node);
  node.getBoundingClientRect = () => ({ top: 180, bottom: 380, height: 200 });
  d.restoreFeedViewport(anchor);
  assert.deepEqual(moves, [100]);
  W.scrollY = 550;
  d.restoreFeedViewport(anchor);
  assert.deepEqual(moves, [100]);
  node.hidden = true;
  W.scrollY = 500;
  d.restoreFeedViewport(anchor);
  assert.deepEqual(moves, [100]);
});

test('empty signed-in cursor pages cannot block public discoveries alongside native profile cards', async (t) => {
  for (const view of ['comments/', '']) {
    const hidden = {
      ...comment(),
      id: 'publichidden',
      fullname: 't1_publichidden',
      created_utc: 1700000300,
      subreddit: 'hiddencommunity'
    };
    const { W, d } = setup(t, {
      url: 'https://www.reddit.com/user/Example/' + view,
      reddit: async (input) => ({
        posts: input.kind === 'post' ? [raw('native', { created_utc: 1700000200 })] : [],
        after: input.kind === 'comment' ? 'empty-signed-in-next' : null,
        hasMore: input.kind === 'comment'
      }),
      publicReddit: async () => ({ posts: [hidden], after: 'public-next', hasMore: true })
    });
    await d.ready;
    d.feed
      .querySelector('shreddit-post')
      .setAttribute('created-timestamp', new Date(1700000200 * 1000).toISOString());
    const pager = W.document.createElement('faceplate-partial');
    pager.slot = 'load-after';
    pager.setAttribute('loading', 'programmatic');
    pager.setAttribute('src', '/svc/shreddit/profiles/profile_comments-more-posts/new/?after=native-next');
    d.feed.append(pager);
    await d.loadReddit();
    await new Promise((r) => setImmediate(r));
    const card = d.nodes.get(hidden.fullname);
    assert.equal(card.hidden, false);
    assert.equal(card.parentElement, d.feed);
    assert.equal(card.nextElementSibling, d.feed.querySelector('shreddit-post'));
    assert.equal(d.redMore.comment, true, 'an empty page is still pageable, never falsely complete');
    assert.equal(d.afterByKind.comment, 'empty-signed-in-next');
    assert.equal(d.sourceFrontiers.get('comment').floor, -Infinity);
    assert.equal(d.status.dataset.error, 'false');
  }
});

test('initial automatic discovery primes one cursor round before the native feed tail is nearby', async (t) => {
  const requests = [];
  let finish;
  const { W, d } = setup(t, {
    reddit: (input) => {
      requests.push(input);
      return input.after
        ? new Promise((r) => (finish = r))
        : Promise.resolve({
            posts: Array.from({ length: 7 }, (_, i) => raw('first' + i, { created_utc: 1700000200 - i })),
            after: 'next-page',
            hasMore: true
          });
    }
  });
  await d.ready;
  d.reset();
  W.IntersectionObserver = class {
    observe() {}
    disconnect() {}
  };
  d.scan();
  d.autoDiscover = true;
  d.loading.getBoundingClientRect = () => ({ top: 10000, bottom: 10192 });
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 2);
  assert.equal(requests[1].after, 'next-page');
  assert.equal(d.initialPrefetchDone, true);
  finish({
    posts: Array.from({ length: 7 }, (_, i) => raw('second' + i, { created_utc: 1700000100 - i })),
    after: 'next-again',
    hasMore: true
  });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  for (let i = 0; i < 5; i++) d.updateProfileLoading();
  assert.equal(requests.length, 2, 'initial look-ahead cannot walk the whole history');
  assert.equal(d.nodes.size, 14);
  assert.ok(d.publishedCards.has('first0'));
});

test('predictive continuation works between completed batches and stops when the tail moves away', async (t) => {
  let observer, finish;
  const requests = [],
    { W, d } = setup(t, {
      reddit: (input) => {
        requests.push(input);
        return input.after
          ? new Promise((r) => (finish = r))
          : Promise.resolve({ posts: [raw('first')], after: 'next-page', hasMore: true });
      }
    });
  await d.ready;
  d.reset();
  W.IntersectionObserver = class {
    constructor(callback) {
      observer = callback;
    }
    observe() {}
    disconnect() {}
  };
  d.scan();
  d.loading.getBoundingClientRect = () => ({ top: 10000, bottom: 10192 });
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.activeProfileBatch, null);
  assert.equal(requests.length, 1);
  d.loading.getBoundingClientRect = () => ({ top: W.innerHeight * 2, bottom: W.innerHeight * 2 + 192 });
  observer([{ target: d.loading, isIntersecting: true }]);
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 2, 'prefetch must not require an active hydration batch');
  d.loading.getBoundingClientRect = () => ({ top: 10000, bottom: 10192 });
  observer([{ target: d.loading, isIntersecting: false }]);
  finish({ posts: [raw('second', { created_utc: 1699999900 })], after: 'next-again', hasMore: true });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 2);
  assert.equal(d.nodes.get('first').dataset.rtNativeState, 'ready');
});

test('one timed-out discovery read retries the same continuation without discarding populated cards', async (t) => {
  let failed = false;
  const { d, calls } = setup(t, {
    reddit: async (input) => {
      if (!input.after) return { posts: [raw('first')], after: 'same-cursor', hasMore: true };
      if (!failed) {
        failed = true;
        throw Error('Reddit request timed out. Try again.');
      }
      return { posts: [raw('second', { created_utc: 1699999900 })], hasMore: false };
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get('first'),
    native = card.firstElementChild;
  await d.loadMore();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(
    calls.filter((c) => c.action === 'profile').map((c) => c.after),
    [undefined, 'same-cursor', 'same-cursor']
  );
  assert.equal(d.nodes.get('first'), card);
  assert.equal(card.firstElementChild, native);
  assert.equal(d.nodes.get('second').hidden, false);
  assert.equal(d.status.dataset.error, 'false');
});

test('timeout recovery is bounded and does not retry rate limits or changed pages', async (t) => {
  // Immediate in-request retries stay bounded; transient failures then wait for a scheduled backoff retry instead of an error.
  for (const [message, count, transient] of [
    ['Reddit request timed out. Try again.', 2, true],
    ['Reddit rate limit reached. Try again later.', 1, true],
    ['Reddit returned an unrecognized comment search response.', 1, false]
  ]) {
    const { d, calls } = setup(t, {
      reddit: async () => {
        throw Error(message);
      }
    });
    await d.ready;
    await d.loadReddit();
    assert.equal(calls.length, count);
    assert.equal(d.status.dataset.error, String(!transient));
    if (transient) {
      assert.equal(d.sourceRetries.get('post').attempts, 1);
      assert.match(d.sourceRetries.get('post').note, /Retrying in/);
      d.clearSourceRetries();
    } else assert.match(d.status.textContent, /unrecognized/);
  }
  const { W, d, calls } = setup(t, {
    reddit: async () => {
      W.history.pushState({}, '', '/user/Other/submitted/');
      d.scan();
      throw Error('Reddit request timed out. Try again.');
    }
  });
  await d.ready;
  await d.loadReddit();
  assert.equal(calls.filter((c) => c.action === 'profile').length, 1);
  assert.equal(d.context.username, 'Other');
  assert.equal(d.nodes.size, 0);
});

test('a transient unrecognized continuation retries its cursor without pausing retained results', async (t) => {
  let failures = 0;
  const requests = [],
    { d } = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/',
      reddit: async () => ({ posts: [], hasMore: false }),
      publicReddit: async (input) => {
        requests.push(input.after);
        if (!input.after) return { posts: [comment()], after: 'public-next', hasMore: true };
        if (!failures++) throw Error('Reddit returned an unrecognized comment search response.');
        return {
          posts: [{ ...comment(), id: 'next', fullname: 't1_next', created_utc: 1699999900 }],
          hasMore: false
        };
      }
    });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const first = d.nodes.get(comment().fullname),
    content = first.firstElementChild;
  await d.loadMore();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(requests, [undefined, 'public-next', 'public-next']);
  assert.equal(d.nodes.get(comment().fullname), first);
  assert.equal(first.firstElementChild, content);
  assert.equal(d.nodes.get('t1_next').hidden, false);
  assert.equal(d.batchAutoPaused, false);
  assert.equal(d.status.dataset.error, 'false');
  assert.equal(d.loading.querySelector('[data-rt-continuation-note]'), null);
});
