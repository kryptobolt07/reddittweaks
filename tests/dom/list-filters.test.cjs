const { withRuntime } = require('../helpers/runtime.cjs');
// Filters on your own lists (docs/feed-controls-ux-plan.md §18): Reddit's Saved / Hidden / Upvoted / Downvoted / History,
// and our Removed and viewed-posts History sections. Synthetic pages only.
const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  { JSDOM } = require('jsdom');
const read = (f) => fs.readFileSync('extension/' + f, 'utf8'),
  flush = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  };
const tabs = ['', 'submitted/', 'comments/', 'saved/', 'history/', 'hidden/', 'upvoted/', 'downvoted/'];
const strip = (selected) =>
  '<faceplate-tabgroup id="profile-feed-tabgroup">' +
  tabs
    .map(
      (p, i) =>
        '<a slot="page-' +
        (i + 1) +
        '" href="/user/Example/' +
        p +
        '" class="button button-plain' +
        (p === selected ? ' tab-selected' : '') +
        '">' +
        (p || 'Overview') +
        '</a>'
    )
    .join('') +
  '</faceplate-tabgroup>';
// Reddit's View row on its lists (measured on Saved 2026-12-03).
const viewRow =
  '<div class="my-xs"><shreddit-async-loader bundlename="shreddit_sort_dropdown"><div class="flex h-xl"><shreddit-layout-event-setter><shreddit-sort-dropdown sort-event="layout-view-change" header-text="View"><div slot="dropdown-items"><data value="cardView"><li><a href="?feedViewType=cardView">Card</a></li></data><data value="compactView"><li><a href="?feedViewType=compactView">Compact</a></li></data></div></shreddit-sort-dropdown></shreddit-layout-event-setter></div></shreddit-async-loader></div>';
const day = 86400,
  now = Math.floor(Date.now() / 1000),
  iso = (s) => new Date(s * 1000).toISOString();
const post = (id, { sub = 'Alpha', type = 'text', age = day } = {}) =>
  '<article><shreddit-post id="t3_' +
  id +
  '" post-type="' +
  type +
  '" subreddit-prefixed-name="r/' +
  sub +
  '" created-timestamp="' +
  iso(now - age) +
  '"></shreddit-post></article><hr class="border-0 border-b-sm border-solid border-b-neutral-border-weak">';
const comment = (id, { sub = 'Beta', age = day } = {}) =>
  '<shreddit-profile-comment comment-id="t1_' +
  id +
  '"><a href="/r/' +
  sub +
  '/comments/p/x/">r/' +
  sub +
  '</a><faceplate-timeago ts="' +
  iso(now - age) +
  '"></faceplate-timeago></shreddit-profile-comment><hr>';
const batch = (items) => '<faceplate-batch>' + items.join('') + '</faceplate-batch>';
const pager =
  '<faceplate-partial slot="load-after" loading="lazy" src="/svc/shreddit/profiles/next"></faceplate-partial>';
const listMain = (list, cards) =>
  strip(list + '/') + viewRow + '<shreddit-feed id="list-feed">' + cards + pager + '</shreddit-feed>';
const firstPage = () =>
  post('a1', { sub: 'Alpha', type: 'image' }) +
  post('b1', { sub: 'Beta', type: 'text', age: 30 * day }) +
  comment('c1', { sub: 'Beta' }) +
  batch([
    post('a2', { sub: 'Alpha', type: 'link' }),
    post('b2', { sub: 'Beta', type: 'image' }),
    comment('c2', { sub: 'Alpha' })
  ]);
const identity =
  '<shreddit-app user-logged-in="true" logged-in-user-id="t2_self"></shreddit-app><div id="user-drawer-content"><faceplate-partial src="/svc/shreddit/partial/X/user-drawer-menu?params=username%3DExample"></faceplate-partial></div><reddit-page-data data="{&quot;profile&quot;:{&quot;id&quot;:&quot;t2_self&quot;,&quot;name&quot;:&quot;Example&quot;}}"></reddit-page-data>';
const scripts = [
  'search-core.js',
  'post-model.js',
  'native-removal.js',
  'removal-model.js',
  'feed-filters.js',
  'feed-sheet.js',
  'list-filters.js',
  'post-discovery.js'
];

async function nativeList(
  t,
  { path = '/user/Example/saved/', list = 'saved', cards = firstPage(), phone = false, settings = {} } = {}
) {
  const dom = new JSDOM(identity + '<main>' + listMain(list, cards) + '</main>', {
      url: 'https://www.reddit.com' + path,
      runScripts: 'outside-only',
      pretendToBeVisual: true
    }),
    W = dom.window,
    D = W.document,
    calls = [],
    archive = [];
  let d;
  t.after(() => {
    d?.destroy();
    W.close();
  });
  W.matchMedia = (query) => ({
    matches: phone && /max-width/.test(query),
    addEventListener() {},
    removeEventListener() {}
  });
  for (const f of scripts) W.eval(withRuntime(read(f)));
  W.RTArchiveQuery = {
    async *search() {
      archive.push('search');
    },
    async aggregate() {
      archive.push('aggregate');
      return { ok: false };
    }
  };
  d = new W.RTPostDiscovery.Discovery({
    observe: false,
    autoDiscover: true,
    readSettings: async () => ({
      'rt-settings-v1': { postDiscovery: true, archiveDiscovery: true, historyLimit: 20, ...settings }
    }),
    reddit: async (args) => {
      calls.push(args);
      if (args.action === 'own-list-identity') return { username: 'Example' };
      return { posts: [], after: null, hasMore: false };
    },
    archive: async (args) => {
      archive.push(args);
      return { posts: [] };
    },
    removalCache: async () => ({ ok: true, proofs: {} }),
    viewedHistory: async () => ({ ok: true, items: [] })
  });
  await d.ready;
  await flush();
  d.scan();
  await flush();
  const feed = () => D.querySelector('#list-feed'),
    hidden = () =>
      [...feed().querySelectorAll('[data-rt-list-filtered]')].map(
        (n) =>
          (n.matches('shreddit-post,shreddit-profile-comment')
            ? n
            : n.querySelector('shreddit-post,shreddit-profile-comment')
          ).getAttribute('comment-id') || n.querySelector('shreddit-post').id
      );
  const visible = () =>
    [...feed().querySelectorAll('shreddit-post,shreddit-profile-comment')]
      .filter((n) => !n.closest('[data-rt-list-filtered]'))
      .map((n) => n.id || n.getAttribute('comment-id'));
  const pill = () => D.querySelector('[data-rt-ui="list-filters"] [data-rt-list-filter]'),
    menu = () => D.querySelector('[data-rt-ui="list-filter-menu"]');
  const group = (name) =>
    [...menu().querySelectorAll('[data-rt-filter-group]')].find((n) => n.dataset.rtFilterGroup === name);
  const network = () => calls.filter((c) => c.action !== 'own-list-identity').length + archive.length;
  return { W, D, d, calls, archive, feed, hidden, visible, pill, menu, group, network };
}

test('Saved: a Filter pill beside Reddit’s View pill; Community judges every card, batches included, with chips and address', async (t) => {
  const s = await nativeList(t);
  const row = s.D.querySelector('shreddit-async-loader>div.flex.h-xl');
  assert.ok(s.pill(), 'Filter pill');
  assert.equal(s.pill().closest('[data-rt-ui="list-filters"]').parentElement, row, 'in Reddit’s View row');
  assert.equal(
    row.firstElementChild.localName,
    'shreddit-layout-event-setter',
    'Reddit’s View pill keeps its place'
  );
  assert.equal(s.pill().getAttribute('aria-label'), 'Filter');
  assert.deepEqual(s.hidden(), []);
  assert.equal(
    s.D.querySelector('[data-rt-ui="list-filters"] [data-rt-ui="list-filter-chips"]').hidden,
    true
  );
  s.pill().click();
  assert.ok(s.menu(), 'menu opens');
  assert.deepEqual(
    [...s.menu().querySelectorAll('[data-rt-filter-group]')].map((n) => n.dataset.rtFilterGroup),
    ['Date', 'Post type', 'Community']
  );
  s.group('Community').click();
  const rows = () => [...s.menu().querySelectorAll('[data-rt-sub-row]')];
  assert.deepEqual(
    rows()
      .map((r) => r.dataset.rtSubRow)
      .sort(),
    ['Alpha', 'Beta'],
    'communities of this list'
  );
  assert.match(rows().find((r) => r.dataset.rtSubRow === 'Alpha').textContent, /3/);
  rows()
    .find((r) => r.dataset.rtSubRow === 'Beta')
    .click();
  await flush();
  assert.equal(new URL(s.W.location.href).searchParams.get('rt_sub'), 'Beta');
  assert.deepEqual(s.visible(), ['t3_b1', 't1_c1', 't3_b2']);
  assert.deepEqual(s.hidden().sort(), ['t1_c2', 't3_a1', 't3_a2']);
  assert.ok(s.menu(), 'multi-select stays open');
  assert.equal(
    rows()
      .find((r) => r.dataset.rtSubRow === 'Beta')
      .getAttribute('aria-checked'),
    'true'
  );
  const chips = s.D.querySelector('[data-rt-ui="list-filters"] [data-rt-ui="list-filter-chips"]');
  assert.equal(chips.hidden, false);
  assert.ok(chips.querySelector('[data-rt-chip="sub:beta"]'));
  assert.equal(s.pill().getAttribute('data-rt-filter-count'), '1');
  for (const a of s.D.querySelectorAll('shreddit-sort-dropdown a[href]'))
    assert.equal(
      new URL(a.getAttribute('href'), s.W.location.href).searchParams.get('rt_sub'),
      'Beta',
      'View keeps the filter'
    );
  chips.querySelector('[data-rt-filter-clear]').click();
  await flush();
  assert.deepEqual(s.hidden(), []);
  assert.equal(s.W.location.search, '');
  for (const a of s.D.querySelectorAll('shreddit-sort-dropdown a[href]'))
    assert.equal(new URL(a.getAttribute('href'), s.W.location.href).searchParams.has('rt_sub'), false);
  assert.equal(s.network(), 0, 'no request of ours on Reddit’s own list');
  assert.ok(!s.d.context, 'no profile discovery mounted');
});

test('Post type and Date filters on a native list, from the menu and from the address', async (t) => {
  const s = await nativeList(t, { path: '/user/Example/upvoted/?rt_type=image', list: 'upvoted' });
  assert.deepEqual(s.visible(), ['t3_a1', 't3_b2'], 'images only; comments have no post type');
  s.pill().click();
  s.group('Date').click();
  s.menu().querySelector('[data-rt-option="week"]').click();
  await flush();
  assert.equal(s.menu(), null, 'a single choice closes the menu');
  assert.equal(new URL(s.W.location.href).searchParams.get('rt_date'), 'week');
  assert.deepEqual(s.visible(), ['t3_a1', 't3_b2']);
  s.pill().click();
  s.group('Post type').click();
  s.menu().querySelector('[data-rt-option="all"]').click();
  await flush();
  assert.deepEqual(
    s.visible(),
    ['t3_a1', 't1_c1', 't3_a2', 't3_b2', 't1_c2'],
    'the 30-day-old post stays out of Past week'
  );
  assert.equal(s.network(), 0);
});

test('a filtered native list paces Reddit’s pager, keeps at most 15 filtered-out cards, and reloads once after a release', async (t) => {
  const s = await nativeList(t, { path: '/user/Example/saved/?rt_sub=Beta' });
  let reloads = 0;
  s.d.reloadPage = () => {
    reloads++;
  };
  assert.deepEqual(s.hidden().sort(), ['t1_c2', 't3_a1', 't3_a2']);
  assert.equal(s.feed().hasAttribute('data-rt-filter-paced'), false, 'budget left');
  const more = (from, n) => {
    const holder = s.D.createElement('div');
    holder.innerHTML = batch(Array.from({ length: n }, (_, i) => post('x' + (from + i), { sub: 'Alpha' })));
    s.feed().querySelector('faceplate-partial').before(holder.firstElementChild);
  };
  more(0, 10);
  await flush();
  more(10, 10);
  await flush();
  assert.equal(
    s.feed().hasAttribute('data-rt-filter-paced'),
    true,
    'two pages that showed nothing use the budget: the pager waits for the reader'
  );
  assert.equal(
    s.feed().querySelectorAll('[data-rt-list-filtered]').length,
    15,
    'only the newest 15 filtered-out cards stay'
  );
  assert.equal(s.feed().querySelector('#t3_a1'), null, 'the oldest left the page');
  assert.ok(s.feed().querySelector('#t3_x19'));
  assert.deepEqual(s.visible(), ['t3_b1', 't1_c1', 't3_b2'], 'matching cards stay');
  assert.equal(
    [...s.feed().querySelectorAll(':scope>hr,faceplate-batch>hr')].length,
    [...s.feed().querySelectorAll('article,shreddit-profile-comment')].length,
    'a released card takes its rule along'
  );
  s.d.listFilters.controls.chips.querySelector('[data-rt-filter-clear]').click();
  assert.equal(reloads, 1, 'released cards come back only with Reddit’s page');
  assert.equal(s.W.location.search, '');
  assert.equal(s.network(), 0);
});

test('leaving a native list keeps nothing of it; Back finds its filtered page; turning the feature off undoes it in place', async (t) => {
  const s = await nativeList(t, { path: '/user/Example/saved/?rt_sub=Beta' }),
    oldMain = s.D.querySelector('main'),
    bar = s.D.querySelector('[data-rt-ui="list-filters"]');
  s.W.history.pushState({}, '', '/user/Example/');
  const next = s.D.createElement('main');
  next.innerHTML = strip('') + '<shreddit-feed>' + post('o1') + '</shreddit-feed>';
  oldMain.replaceWith(next);
  s.d.scan();
  await flush();
  assert.equal(s.d.listFilters.feed, null);
  assert.equal(s.d.listFilters.controls, null);
  assert.equal(s.d.listFilters.hidden, null, 'no card is held');
  assert.equal(s.D.querySelector('[data-rt-list-filtered]'), null);
  assert.equal(s.D.querySelector('main [data-rt-ui="list-filters"]'), null, 'no Filter pill on Overview');
  assert.equal(
    oldMain.querySelector('#list-feed').hasAttribute('data-rt-filter-paced'),
    false,
    'nothing was paced on this short list'
  );
  // Back: Reddit puts the kept page back, filtered as it was, with its own pill.
  s.W.history.pushState({}, '', '/user/Example/saved/?rt_sub=Beta');
  s.D.querySelector('main').replaceWith(oldMain);
  s.d.scan();
  await flush();
  assert.equal(s.D.querySelector('[data-rt-ui="list-filters"]'), bar, 'the same pill, no flash of a new one');
  assert.deepEqual(s.visible(), ['t3_b1', 't1_c1', 't3_b2']);
  s.d.applySettings({ postDiscovery: false, archiveDiscovery: true, historyLimit: 20 });
  await flush();
  assert.equal(s.D.querySelector('[data-rt-list-filtered]'), null);
  assert.equal(s.D.querySelector('[data-rt-ui="list-filters"]'), null);
  for (const a of s.D.querySelectorAll('shreddit-sort-dropdown a[href]'))
    assert.equal(new URL(a.getAttribute('href'), s.W.location.href).searchParams.has('rt_sub'), false);
  assert.equal(s.feed().hasAttribute('data-rt-filter-paced'), false);
});

test('between Reddit’s own lists the outgoing list keeps its filter until the next one arrives', async (t) => {
  const s = await nativeList(t, { path: '/user/Example/saved/?rt_sub=Beta' });
  s.W.history.pushState({}, '', '/user/Example/upvoted/');
  s.d.scan();
  await flush();
  assert.deepEqual(
    s.hidden().sort(),
    ['t1_c2', 't3_a1', 't3_a2'],
    'Saved is still on screen: nothing pops in'
  );
  s.d.listFilters.holdMs = 0;
  s.d.scan();
  await flush();
  assert.deepEqual(s.hidden(), [], 'the same feed, now Upvoted, unfiltered');
});

test('phones: Filter opens Reddit’s bottom sheet with Date, Post type and Community', async (t) => {
  const s = await nativeList(t, { phone: true });
  s.pill().click();
  const sheet = s.D.querySelector('[data-rt-ui="feed-sheet"]');
  assert.ok(sheet);
  assert.equal(s.menu(), null);
  const labels = [...sheet.querySelectorAll('.rt-fsheet-label')].map((n) => n.textContent);
  assert.deepEqual(labels, ['Date', 'Post type', 'Community']);
  [...sheet.querySelectorAll('.rt-fsheet-row')].find((r) => /Community/.test(r.textContent)).click();
  await flush();
  const row = s.D.querySelector('[data-rt-ui="feed-sheet"] [data-rt-sub-row="Alpha"]');
  assert.ok(row);
  row.click();
  await flush();
  assert.equal(new URL(s.W.location.href).searchParams.get('rt_sub'), 'Alpha');
  assert.deepEqual(s.visible(), ['t3_a1', 't3_a2', 't1_c2']);
});

// Sections we draw: Removed and viewed-posts History.
const raw = (id, extra = {}) => ({
  id,
  author: 'Example',
  title: 'Post ' + id,
  selftext: '',
  subreddit: 'Alpha',
  created_utc: now - day,
  is_self: true,
  ...extra
});
async function section(t, { path, items, settings = {} }) {
  const dom = new JSDOM(
      identity +
        '<main>' +
        strip(path.includes('history') ? 'history/' : 'hidden/') +
        viewRow +
        '<shreddit-feed id="original-feed">' +
        post('native') +
        '</shreddit-feed></main>',
      { url: 'https://www.reddit.com' + path, runScripts: 'outside-only', pretendToBeVisual: true }
    ),
    W = dom.window,
    D = W.document,
    calls = [];
  let d;
  t.after(() => {
    d?.destroy();
    W.close();
  });
  W.customElements.define(
    'faceplate-tabgroup',
    class extends W.HTMLElement {
      get pages() {
        return Number(this.getAttribute('pages')) || undefined;
      }
      set pages(v) {
        this.setAttribute('pages', String(v));
      }
      get pageIndex() {
        return Number(this.getAttribute('pageindex')) || 1;
      }
      set pageIndex(v) {
        this.setAttribute('pageindex', String(v));
      }
    }
  );
  for (const f of scripts) W.eval(withRuntime(read(f)));
  const M = W.RTPostModel,
    posts = items(M);
  d = new W.RTPostDiscovery.Discovery({
    observe: false,
    autoDiscover: false,
    readSettings: async () => ({
      'rt-settings-v1': { postDiscovery: true, archiveDiscovery: false, ...settings }
    }),
    reddit: async (args) => {
      calls.push(args);
      if (args.action === 'own-list-identity') return { username: 'Example' };
      if (args.action === 'own-list')
        return { posts, scanned: posts.length, hasMore: false, after: null, transport: 'native' };
      if (args.action === 'removal-public-profile') return { items: [], after: null };
      if (args.action === 'removal-public')
        return { proof: { fullname: args.fullname, status: 'unknown', verified: false } };
      throw Error(args.action);
    },
    nativeRenderer: async (item, node) => {
      node.innerHTML =
        item.kind === 'comment'
          ? '<shreddit-profile-comment comment-id="' + item.fullname + '"></shreddit-profile-comment>'
          : '<shreddit-post id="' + item.fullname + '"></shreddit-post>';
    },
    // Removed opens from the stored results (spec §35): the items with a removal category are stored as removed.
    removalCache: async (m) => {
      if (m.action !== 'list-page') return { ok: true, proofs: {} };
      const filter = W.RTFeedFilters.predicate(W.RTFeedFilters.parse(m.params));
      const removed = posts.filter((post) => post.moderation?.category);
      const page = removed.filter(filter).map((post) => ({
        verdict: {
          fullname: post.fullname,
          kind: 'post',
          sub: post.subreddit,
          created: post.created,
          permalink: post.permalink,
          state: 'removed-mod',
          confidence: 'verified',
          why: '',
          flags: [],
          checkedAt: Date.now()
        }
      }));
      return {
        ok: true,
        since: 1,
        total: page.length,
        items: page,
        communities: W.RTFeedFilters.countSubreddits(removed)
      };
    },
    viewedHistory: async () => ({ ok: true, items: [] })
  });
  await d.ready;
  await flush();
  await d.refreshActivity();
  await flush();
  const shown = () =>
    [...d.nodes.values()]
      .filter((n) => !n.hidden)
      .sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1))
      .map((n) => n.dataset.fullname);
  const pill = () => D.querySelector('[data-rt-ui="list-filters"] [data-rt-list-filter]'),
    menu = () => D.querySelector('[data-rt-ui="list-filter-menu"]');
  return {
    W,
    D,
    d,
    calls,
    shown,
    pill,
    menu,
    reads: () => calls.filter((c) => c.action === 'own-list').length
  };
}

test('History (ours): the Filter pill in Reddit’s View row filters the list it read, without reading it again', async (t) => {
  const s = await section(t, {
    path: '/user/Example/history/',
    settings: { historyLimit: 500 },
    items: (M) => [
      M.normalizePost(raw('h1', { subreddit: 'Alpha' })),
      M.normalizePost(raw('h2', { subreddit: 'Beta', created_utc: now - 60 * day })),
      M.normalizePost(
        raw('h3', { subreddit: 'Beta', is_self: false, url: 'https://i.redd.it/x.jpg', post_hint: 'image' })
      )
    ]
  });
  assert.equal(s.d.context?.list, 'history');
  assert.equal(s.d.context.section, true);
  assert.equal(
    s.pill().closest('[data-rt-ui="list-filters"]').parentElement,
    s.D.querySelector('shreddit-async-loader>div.flex.h-xl'),
    'beside Reddit’s View pill'
  );
  assert.deepEqual(s.shown(), ['t3_h1', 't3_h2', 't3_h3']);
  const reads = s.reads();
  s.pill().click();
  [...s.menu().querySelectorAll('[data-rt-filter-group]')]
    .find((n) => n.dataset.rtFilterGroup === 'Community')
    .click();
  const rows = [...s.menu().querySelectorAll('[data-rt-sub-row]')];
  assert.deepEqual(
    rows.map((r) => r.dataset.rtSubRow),
    ['Beta', 'Alpha'],
    'communities of the list, most items first'
  );
  rows[0].click();
  await flush();
  assert.deepEqual(s.shown(), ['t3_h2', 't3_h3']);
  assert.equal(new URL(s.W.location.href).searchParams.get('rt_sub'), 'Beta');
  s.d.setFilters({ ...s.d.rtFilters, date: { preset: 'month' } });
  await flush();
  assert.deepEqual(s.shown(), ['t3_h3']);
  assert.equal(s.reads(), reads, 'a date never reads History again');
  assert.equal(s.D.querySelectorAll('[data-rt-ui="list-filter-chips"] .rt-filter-chip').length, 2);
  // Reload keeps them: a fresh view reads the address.
  assert.equal(
    JSON.stringify(s.W.RTFeedFilters.serialize(s.d.readFilters())),
    JSON.stringify({ rt_date: 'month', rt_sub: 'Beta' })
  );
  s.D.querySelector('[data-rt-ui="list-filter-chips"] [data-rt-filter-clear]').click();
  await flush();
  assert.deepEqual(s.shown(), ['t3_h1', 't3_h2', 't3_h3']);
});

test('Removed: Filter sits beside the View pill; its communities are the removed items’, and a date never reads the profile', async (t) => {
  const s = await section(t, {
    path: '/user/Example/hidden/?rt_view=removed',
    items: (M) => {
      const list = [
        M.normalizePost(raw('gone', { subreddit: 'Alpha' })),
        M.normalizePost(raw('gone2', { subreddit: 'Gamma', created_utc: now - 400 * day })),
        M.normalizePost(raw('kept', { subreddit: 'Delta' }))
      ];
      for (const p of list.slice(0, 2))
        p.moderation = { native: true, category: 'moderator', authorBody: p.body };
      return list;
    }
  });
  assert.equal(s.d.context?.list, 'removed');
  assert.deepEqual(s.shown(), ['t3_gone', 't3_gone2']);
  const reads = s.reads();
  assert.equal(
    s.pill().closest('[data-rt-ui="list-filters"]').parentElement,
    s.D.querySelector('shreddit-async-loader>div.flex.h-xl')
  );
  assert.deepEqual(
    [...s.d.subredditCounts().entries.map((e) => e.key)].sort(),
    ['Alpha', 'Gamma'],
    'only communities with removals'
  );
  s.pill().click();
  [...s.menu().querySelectorAll('[data-rt-filter-group]')]
    .find((n) => n.dataset.rtFilterGroup === 'Date')
    .click();
  s.menu().querySelector('[data-rt-option="year"]').click();
  await flush();
  assert.deepEqual(s.shown(), ['t3_gone']);
  assert.equal(s.reads(), reads, 'no new profile walk');
  assert.match(s.d.status.textContent, /in this view/);
  for (const a of s.D.querySelectorAll('shreddit-sort-dropdown a[href]')) {
    const url = new URL(a.getAttribute('href'), s.W.location.href);
    assert.equal(url.searchParams.get('rt_view'), 'removed');
    assert.equal(url.searchParams.get('rt_date'), 'year');
  }
  // Leaving the section takes its pill with it once the view is torn down.
  s.d.applySettings({ postDiscovery: false, archiveDiscovery: false });
  await flush();
  assert.equal(s.D.querySelector('[data-rt-ui="list-filters"]'), null);
});

test('a section page left by Reddit’s own list keeps only the section’s pill', async (t) => {
  const s = await section(t, {
    path: '/user/Example/history/',
    settings: { historyLimit: 500 },
    items: (M) => [M.normalizePost(raw('h1'))]
  });
  const stale = s.D.createElement('span');
  stale.dataset.rtUi = 'list-filters';
  s.D.querySelector('shreddit-async-loader>div.flex.h-xl').prepend(stale);
  s.d.ensureActivityMenu();
  assert.equal(stale.isConnected, false);
  assert.equal(s.D.querySelectorAll('[data-rt-ui="list-filters"]').length, 1);
});
