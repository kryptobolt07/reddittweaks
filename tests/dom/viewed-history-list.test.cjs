const { withRuntime } = require('../helpers/runtime.cjs');
// Viewed-posts History in the profile's History tab and in List → History search (docs/viewed-history-spec.md).
const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  { JSDOM } = require('jsdom');
const read = (f) => fs.readFileSync('extension/' + f, 'utf8'),
  flush = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  };
const tabs = ['', 'submitted/', 'comments/', 'saved/', 'history/', 'hidden/', 'upvoted/', 'downvoted/'];
const shell = () =>
  '<shreddit-app user-logged-in="true" logged-in-user-id="t2_self"></shreddit-app><div id="user-drawer-content"><faceplate-partial src="/svc/shreddit/partial/X/user-drawer-menu?params=username%3DExample"></faceplate-partial></div><reddit-page-data data="{&quot;profile&quot;:{&quot;id&quot;:&quot;t2_self&quot;,&quot;name&quot;:&quot;Example&quot;}}"></reddit-page-data><main><faceplate-tabgroup id="profile-feed-tabgroup">' +
  tabs
    .map(
      (p, i) =>
        '<a slot="page-' +
        (i + 1) +
        '" href="/user/Example/' +
        p +
        '" class="button button-plain' +
        (p === 'history/' ? ' tab-selected bg-secondary-background-selected' : '') +
        '"' +
        (p === 'history/' ? ' aria-current="page"' : '') +
        '>' +
        (p || 'Overview') +
        '</a>'
    )
    .join('') +
  '</faceplate-tabgroup><faceplate-tabgroup id="search-results-page-tabgroup"><a id="search-results-page-tab-posts" href="?type=posts">Posts</a><a id="search-results-page-tab-comments" href="?type=comments">Comments</a><a id="search-results-page-tab-media" href="?type=media">Media</a></faceplate-tabgroup><shreddit-feed id="original-feed"><shreddit-post id="t3_native">Reddit history card</shreddit-post></shreddit-feed></main>';
const raw = (id, extra = {}) => ({
  id,
  author: 'Writer',
  title: 'Seen ' + id,
  selftext: '',
  subreddit: 'Alpha',
  created_utc: 1790000000,
  is_self: true,
  ...extra
});
const viewed = (id, n, extra = {}) => ({
  fullname: 't3_' + id,
  id,
  title: 'Viewed ' + id,
  subreddit: 'Beta',
  author: 'Writer',
  permalink: '/r/Beta/comments/' + id + '/v/',
  created: 1780000000,
  postType: 'text',
  score: 3,
  comments: 1,
  over18: false,
  spoiler: false,
  viewedAt: 1800000000000 - n,
  ...extra
});
async function setup(
  t,
  {
    path = '/user/Example/search/?rt_list=history',
    limit = 1000,
    historyNsfw,
    reddit = ['h1', 'h2'],
    local = [],
    autoDiscover = false,
    historyRead
  } = {}
) {
  const dom = new JSDOM(shell(), {
      url: 'https://www.reddit.com' + path,
      runScripts: 'outside-only',
      pretendToBeVisual: true
    }),
    W = dom.window,
    calls = [],
    loads = [],
    renders = [];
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
  for (const f of [
    'search-core.js',
    'post-model.js',
    'native-removal.js',
    'removal-model.js',
    'feed-filters.js',
    'post-discovery.js'
  ])
    W.eval(withRuntime(read(f)));
  W.RTArchiveQuery = {
    async *search() {
      throw Error('History never reaches the archive');
    },
    async aggregate() {
      throw Error('no');
    }
  };
  const settings = {
    postDiscovery: true,
    archiveDiscovery: false,
    historyLimit: limit,
    ...(historyNsfw === undefined ? {} : { historyNsfw })
  };
  d = new W.RTPostDiscovery.Discovery({
    observe: false,
    autoDiscover,
    readSettings: async () => ({ 'rt-settings-v1': settings }),
    reddit: async (args) => {
      calls.push(args);
      if (args.action === 'own-list-identity') return { username: 'Example' };
      if (args.action === 'own-list') {
        assert.equal(args.list, 'history');
        return {
          posts: reddit.map((id) => W.RTPostModel.normalizePost(raw(id))),
          scanned: reddit.length,
          hasMore: false,
          after: null
        };
      }
      if (args.action === 'render-controls') {
        return { rendered: true };
      }
      if (args.action === 'render-search-empty') {
        W.document.getElementById(args.target).innerHTML =
          '<div data-testid="search-error-message"><div>Hm...we couldn’t find any results</div><div>Hint</div></div>';
        return { rendered: true };
      }
      throw Error('Unexpected ' + args.action);
    },
    viewedHistory: async (message) => {
      loads.push(message);
      if (historyRead) return historyRead(message);
      if (message.action !== 'page') return { ok: true, items: local, limit };
      const native = new Set(message.nativeIds),
        match = W.RTFeedFilters.predicate(W.RTFeedFilters.parse(message.params));
      const current = d.settings.historyLimit;
      const matches = local
        .filter((row) => !native.has(row.fullname))
        .slice(0, current && current !== 20 ? current - native.size : undefined)
        .filter(match);
      const start = message.before
          ? matches.findIndex((row) => row.fullname === message.before.fullname) + 1
          : 0,
        items = matches.slice(start, start + 25),
        last = items.at(-1);
      return {
        ok: true,
        items,
        limit,
        opened: Object.fromEntries(
          local.filter((row) => native.has(row.fullname)).map((row) => [row.fullname, row.viewedAt])
        ),
        next: start + items.length < matches.length ? { fullname: last.fullname, at: last.viewedAt } : null
      };
    },
    nativeRenderer: async (post, node) => {
      renders.push(post.fullname);
      node.innerHTML =
        '<shreddit-post id="' +
        post.fullname +
        '"><span slot="credit-bar"></span><p>Card</p></shreddit-post>';
    },
    removalCache: async () => ({ ok: true, proofs: {} }),
    archive: async () => {
      throw Error('no archive');
    }
  });
  await d.ready;
  await flush();
  return { W, d, calls, loads, renders };
}
const shown = (s) =>
  [...s.d.nodes.values()]
    .filter((n) => !n.hidden)
    .sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1))
    .map((n) => n.dataset.fullname);

test('History search shows Reddit’s recent views first, then older recorded views, without repeats', async (t) => {
  const s = await setup(t, { local: [viewed('h2', 0), viewed('v3', 1), viewed('v4', 2)] });
  await s.d.refreshActivity();
  await flush();
  assert.deepEqual(shown(s), ['t3_h1', 't3_h2', 't3_v3', 't3_v4']);
  assert.equal(s.loads.length, 2);
  assert.equal(s.loads[0].action, 'seed');
  assert.deepEqual(
    Array.from(s.loads[0].items, (p) => p.id),
    ['h1', 'h2']
  );
  assert.equal(s.loads[1].action, 'load');
  assert.equal(s.loads[1].owner, 't2_self');
  assert.equal(s.loads[1].username, 'Example');
  assert.match(s.d.feed.textContent, /Viewed v3/);
  assert.doesNotMatch(s.d.notice.textContent + s.d.notice.title, /~20 most recently viewed/);
});
test('the History limit caps Reddit’s and recorded views together', async (t) => {
  const s = await setup(t, { limit: 100, local: Array.from({ length: 100 }, (_, i) => viewed('x' + i, i)) });
  await s.d.refreshActivity();
  await flush();
  const list = shown(s);
  assert.equal(list.length, 100);
  assert.deepEqual(list.slice(0, 3), ['t3_h1', 't3_h2', 't3_x0']);
});
test('History search matches recorded views by title like Reddit’s own items', async (t) => {
  const s = await setup(t, {
    path: '/user/Example/search/?rt_list=history&q=needle',
    local: [viewed('v3', 1, { title: 'A needle in history' }), viewed('v4', 2)]
  });
  await s.d.refreshActivity();
  await flush();
  assert.deepEqual(shown(s), ['t3_v3']);
});
test('at Reddit’s 20 nothing recorded is read and History stays Reddit’s own', async (t) => {
  const s = await setup(t, { limit: 20, local: [viewed('v3', 1)] });
  await s.d.refreshActivity();
  await flush();
  assert.equal(s.loads.length, 0);
  assert.deepEqual(shown(s), ['t3_h1', 't3_h2']);
  assert.match(s.d.notice.textContent + s.d.notice.title, /20 most recently viewed/);
});
test('above Reddit’s 20 the profile History tab shows the full list; at 20 it stays Reddit’s page', async (t) => {
  const s = await setup(t, { path: '/user/Example/history/', local: [viewed('v3', 1)] });
  const route = s.W.RTPostDiscovery.pageRoute('/user/Example/history/', '', 'Example');
  assert.equal(route.section, true);
  assert.equal(route.list, 'history');
  assert.equal(s.d.context?.list, 'history');
  await s.d.refreshActivity();
  await flush();
  assert.deepEqual(shown(s), ['t3_h1', 't3_h2', 't3_v3']);
  assert.equal(
    s.W.document.querySelector('#original-feed').hidden,
    true,
    'Reddit’s 20-card feed is replaced'
  );
  assert.equal(s.d.host.getAttribute('aria-label'), 'Viewed posts');
  const removedTab = s.W.document.querySelector('[data-rt-ui="removed-tab"]');
  if (removedTab)
    assert.equal(removedTab.hasAttribute('aria-current'), false, 'Removed is not the selected tab');
  s.d.applySettings({ postDiscovery: true, archiveDiscovery: false, historyLimit: 20 });
  assert.equal(s.W.RTPostDiscovery.pageRoute('/user/Example/history/', '', 'Example').view, 'list-tab');
  assert.equal(s.W.document.querySelector('#original-feed').hidden, false, 'Reddit’s own History returns');
});
test('the History tab draws cards 25 at a time as you scroll, not all at once', async (t) => {
  const s = await setup(t, {
    path: '/user/Example/history/',
    reddit: [],
    local: Array.from({ length: 60 }, (_, i) => viewed('y' + i, i))
  });
  await s.d.refreshActivity();
  await flush();
  assert.equal(shown(s).length, 25);
  assert.ok(s.renders.length <= 25, 'cards are fetched only for the drawn window');
  s.d.revealMoreHistory();
  await flush();
  assert.equal(shown(s).length, 50);
  s.d.revealMoreHistory();
  await flush();
  assert.equal(shown(s).length, 60);
});

test('changing History length reloads available recorded entries immediately in the profile tab', async (t) => {
  const s = await setup(t, {
    path: '/user/Example/history/',
    limit: 100,
    autoDiscover: true,
    local: Array.from({ length: 130 }, (_, i) => viewed('z' + i, i))
  });
  await s.d.refreshActivity();
  await flush();
  assert.equal(s.d.listState.items.size, 27);
  s.d.applySettings({ postDiscovery: true, archiveDiscovery: false, historyLimit: 500 });
  await flush();
  assert.equal(s.d.listState.items.size, 27);
  for (let i = 0; i < 8 && (s.d.listState.hiddenHistory || s.d.listState.localPage.next); i++) {
    s.d.revealMoreHistory();
    await flush();
  }
  assert.equal(shown(s).length, 132);
});

test('History reports the number actually available separately from the configured capacity', async (t) => {
  const s = await setup(t, { limit: 500, local: [viewed('v3', 1)] });
  await s.d.refreshActivity();
  await flush();
  assert.match(s.d.status.textContent, /3.*History/i);
  assert.match(s.d.notice.textContent, /500/);
  assert.match(s.d.notice.textContent, /as you browse|future visits/i);
});

test('returning to a parked completed History reloads its recent views without a document reload', async (t) => {
  const s = await setup(t, { path: '/user/Example/history/', autoDiscover: true, local: [viewed('v3', 1)] });
  await flush();
  const before = s.calls.filter((a) => a.action === 'own-list').length;
  s.d.resumeWork(s.d.generation, new Set(), new Map(), false);
  await flush();
  assert.ok(s.calls.filter((a) => a.action === 'own-list').length > before);
  assert.equal(s.d.listState.done, true);
});

test('enabling longer History while the native History is open seeds its existing recent entries', async (t) => {
  const s = await setup(t, { path: '/user/Example/history/', limit: 20, autoDiscover: true });
  assert.equal(s.loads.length, 0);
  s.d.applySettings({ postDiscovery: true, archiveDiscovery: false, historyLimit: 100 });
  await flush();
  assert.equal(s.d.context.list, 'history');
  const seeded = s.loads.find((m) => m.action === 'seed');
  assert.deepEqual(
    Array.from(seeded.items, (p) => p.id),
    ['h1', 'h2']
  );
});

test('an unavailable recorded History read is reported instead of claiming the native recent list is complete', async (t) => {
  const s = await setup(t, {
    limit: 500,
    historyRead: async () => ({ ok: false, error: 'Worker unavailable' })
  });
  await s.d.refreshActivity();
  await flush();
  assert.match(s.d.listState.error, /Worker unavailable/);
  assert.match(s.d.notice.textContent, /incomplete/);
  assert.deepEqual(shown(s), ['t3_h1', 't3_h2']);
});

test('NSFW posts Reddit leaves out sit among its recent views by when they were opened, also at Reddit’s 20', async (t) => {
  const local = [
    viewed('n1', 0, { over18: true }),
    viewed('h1', 1),
    viewed('n2', 2, { over18: true }),
    viewed('h2', 3),
    viewed('v9', 4),
    viewed('n3', 5, { over18: true })
  ];
  const long = await setup(t, { path: '/user/Example/history/', limit: 100, local });
  await long.d.refreshActivity();
  await flush();
  assert.deepEqual(shown(long), ['t3_n1', 't3_h1', 't3_n2', 't3_h2', 't3_v9', 't3_n3']);
  const own = await setup(t, {
    path: '/user/Example/history/',
    limit: 20,
    historyNsfw: true,
    local: local.filter((item) => item.over18)
  });
  assert.equal(
    own.W.RTPostDiscovery.pageRoute('/user/Example/history/', '', 'Example').section,
    true,
    'History is ours while NSFW posts are kept'
  );
  await own.d.refreshActivity();
  await flush();
  assert.deepEqual([...shown(own)].sort(), ['t3_h1', 't3_h2', 't3_n1', 't3_n2', 't3_n3']);
  own.d.applySettings({ postDiscovery: true, archiveDiscovery: false, historyLimit: 20, historyNsfw: false });
  assert.equal(own.W.RTPostDiscovery.pageRoute('/user/Example/history/', '', 'Example').view, 'list-tab');
});

// ---- Between your own tabs (F1: the address changes first, the old tab stays until Reddit replaces it) ----
const overview = (W) => W.document.querySelector('main').outerHTML;
const swap = (s, main) => {
  s.W.document.querySelector('main').replaceWith(main);
  s.d.scan();
};
const tabMain = (s, selected) => {
  const main = s.W.document.createElement('main');
  main.innerHTML = shell().match(/<main>([\s\S]*)<\/main>/)[1];
  for (const a of main.querySelectorAll('#profile-feed-tabgroup>a')) {
    a.classList.remove('tab-selected');
    if (a.getAttribute('href') === '/user/Example/' + selected) a.classList.add('tab-selected');
  }
  return main;
};
test('Overview → History → Back: each tab stays until Reddit replaces it, and Overview comes back with its feed', async (t) => {
  const s = await setup(t, { path: '/user/Example/', local: [viewed('v3', 1)] }),
    D = s.W.document;
  assert.equal(s.d.context?.view, 'overview');
  const first = D.querySelector('main'),
    native = first.querySelector('#original-feed');
  s.W.history.pushState({}, '', '/user/Example/history/');
  s.d.scan();
  assert.equal(native.hidden, false, 'Overview is not emptied while History loads');
  assert.equal(first.querySelector('[data-rt-ui="removed-feed"]'), null);
  assert.equal(s.d.context.view, 'overview');
  swap(s, tabMain(s, 'history/'));
  await s.d.refreshActivity();
  await flush();
  assert.equal(s.d.context.list, 'history');
  assert.deepEqual(shown(s), ['t3_h1', 't3_h2', 't3_v3']);
  assert.equal(native.hidden, false);
  assert.equal(native.hasAttribute('data-rt-search-hidden'), false);
  const history = D.querySelector('main'),
    feed = s.d.feed;
  s.W.history.pushState({}, '', '/user/Example/');
  s.d.scan();
  assert.equal(feed.isConnected, true, 'History stays until Overview is there');
  assert.equal(
    history.querySelector('#original-feed').hidden,
    true,
    'and Reddit’s short list never shows through'
  );
  swap(s, first);
  assert.equal(D.querySelector('main'), first);
  assert.equal(native.hidden, false, 'Overview shows at once');
  assert.equal(D.querySelector('main [data-rt-search-hidden]'), null);
  assert.equal(s.d.context.view, 'overview');
  assert.equal(s.d.feed, native);
  s.W.history.pushState({}, '', '/user/Example/history/');
  s.d.scan();
  swap(s, history);
  await flush();
  assert.equal(s.d.feed, feed, 'Forward shows the kept History');
  assert.equal(history.querySelector('#original-feed').hidden, true);
});
test('History → a tab Reddit draws itself: History stays until then, and nothing of ours is left in either page', async (t) => {
  const s = await setup(t, { path: '/user/Example/history/' }),
    D = s.W.document;
  await s.d.refreshActivity();
  await flush();
  const feed = s.d.feed;
  s.W.history.pushState({}, '', '/user/Example/downvoted/');
  s.d.scan();
  assert.equal(feed.isConnected, true);
  assert.equal(D.querySelector('#original-feed').hidden, true);
  const next = tabMain(s, 'downvoted/');
  swap(s, next);
  assert.equal(next.querySelector('#original-feed').hidden, false);
  assert.equal(next.querySelector('[data-rt-ui="removed-feed"]'), null);
  assert.equal(s.d.context, null);
});
test('a click that leads nowhere does not hold a tab for ever; coming back first carries on', async (t) => {
  const s = await setup(t, { path: '/user/Example/history/' }),
    { W, d } = s;
  d.outgoingHoldMs = 40;
  await s.d.refreshActivity();
  await flush();
  const timers = new Map(),
    setTimer = W.setTimeout.bind(W),
    clearTimer = W.clearTimeout.bind(W),
    wall = W.Date.now();
  let now = 0,
    id = 100000;
  W.performance.now = () => now;
  W.Date.now = () => wall + now;
  W.setTimeout = (fn, delay, ...args) => {
    if (delay !== 40 && delay !== 1) return setTimer(fn, delay, ...args);
    timers.set(++id, () => fn(...args));
    return id;
  };
  W.clearTimeout = (handle) => {
    if (!timers.delete(handle)) clearTimer(handle);
  };
  const fireHold = () => {
    const handle = d.holdTimer,
      fn = timers.get(handle);
    assert.ok(fn, 'a rescan is scheduled');
    timers.delete(handle);
    fn();
  };
  s.W.history.pushState({}, '', '/user/Example/');
  s.d.scan();
  assert.equal(s.d.context.list, 'history');
  s.W.history.pushState({}, '', '/user/Example/history/');
  s.d.scan();
  assert.equal(d.holdTimer, null);
  assert.equal(s.d.context.list, 'history');
  assert.deepEqual(shown(s), ['t3_h1', 't3_h2']);
  s.W.history.pushState({}, '', '/user/Example/');
  s.d.scan();
  now = 39;
  fireHold();
  assert.equal(d.context?.list, 'history', 'an early wake keeps the last painted page');
  now = 40;
  fireHold();
  assert.equal(d.context?.view, 'overview', 'the deadline still releases the page');
});
test('History shows Reddit’s loader until its first card is drawn, not only while the list is read', async (t) => {
  const s = await setup(t, { path: '/user/Example/history/' }),
    waiting = [];
  s.d.nativeRenderer = (post, node) =>
    new Promise((resolve) =>
      waiting.push(() => {
        node.innerHTML =
          '<shreddit-post id="' + post.fullname + '"><span slot="credit-bar"></span></shreddit-post>';
        resolve();
      })
    );
  await s.d.refreshActivity();
  await flush();
  assert.equal(s.d.listState.loading, false);
  assert.equal(s.d.loading.hidden, false, 'cards are still undrawn: the page is loading');
  for (const draw of waiting.splice(0)) draw();
  await flush();
  assert.equal(s.d.loading.hidden, true);
  const none = await setup(t, { path: '/user/Example/history/', reddit: [] });
  await none.d.refreshActivity();
  await flush();
  assert.equal(none.d.loading.hidden, true, 'an empty History is not loading');
});
