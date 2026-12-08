const { withRuntime } = require('../helpers/runtime.cjs');
const { installClock } = require('../helpers/clock.cjs');
// A menu belongs to the page it was made for: never on the page still on screen while another one loads.
const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  { JSDOM } = require('jsdom');
const read = (f) => fs.readFileSync('extension/' + f, 'utf8'),
  flush = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  };
const tabs = ['', 'submitted/', 'comments/', 'saved/', 'history/', 'hidden/', 'upvoted/', 'downvoted/'];
const strip = (u) =>
  '<faceplate-tabgroup id="profile-feed-tabgroup">' +
  tabs
    .map(
      (p, i) =>
        '<a slot="page-' + (i + 1) + '" href="/user/' + u + '/' + p + '">' + (p || 'overview') + '</a>'
    )
    .join('') +
  '</faceplate-tabgroup>';
const card = (id) =>
    '<article><shreddit-post id="t3_' +
    id +
    '" post-type="text" author="Writer" subreddit-prefixed-name="r/Alpha"></shreddit-post></article>',
  feed = (id, attrs = '') => '<shreddit-feed ' + attrs + '>' + card(id) + '</shreddit-feed>';
const dropdown =
    '<rpl-dropdown><button aria-label="Feed options">Sort</button><div><rpl-menu class="main-menu-container"></rpl-menu></div></rpl-dropdown>',
  sort = '<shreddit-sort-dropdown sort-event="feed-sort-change"></shreddit-sort-dropdown>';
// Pages without the menu.
const from = {
  saved: ['/user/Example/saved/', strip('Example') + dropdown + sort + feed('s1')],
  removed: ['/user/Example/hidden/?rt_view=removed', strip('Example') + dropdown + feed('r1')],
  history: ['/user/Example/history/', strip('Example') + dropdown + feed('h1'), { historyLimit: 500 }],
  post: [
    '/r/Alpha/comments/aaa/x/',
    '<shreddit-post id="t3_aaa" view-context="CommentsPage"></shreddit-post>' + feed('rel')
  ],
  explore: ['/explore/', sort + feed('e1')],
  search: ['/search/?q=x', '<div data-testid="search-sdui-post"></div>']
};
// Where they can lead, and what Reddit draws there.
const to = {
  overview: ['/user/Example/', strip('Example') + dropdown + feed('o1'), '[data-rt-feed-trigger]'],
  other: ['/user/Other/', strip('Other') + dropdown + feed('p1'), '[data-rt-feed-trigger]'],
  sub: [
    '/r/Beta/',
    sort + feed('b1', 'reload-url="/svc/shreddit/community-more-posts/hot/?name=Beta"'),
    '[data-rt-ui="community-filters"]'
  ],
  home: [
    '/',
    sort + feed('m1', 'reload-url="/svc/shreddit/feeds/home-feed"'),
    '[data-rt-ui="community-filters"]'
  ],
  custom: [
    '/user/Example/m/multi/',
    sort + feed('c1', 'reload-url="/svc/shreddit/custom-feed?curator=Example&amp;feedName=multi"'),
    '[data-rt-ui="community-filters"]'
  ]
};
async function page(t, [path, main, extra = {}]) {
  const dom = new JSDOM(
      '<shreddit-app user-logged-in="true" logged-in-user-id="t2_self"></shreddit-app><div id="user-drawer-content"><faceplate-partial src="/svc/shreddit/partial/X/user-drawer-menu?params=username%3DExample"></faceplate-partial></div><reddit-page-data data="{&quot;profile&quot;:{&quot;id&quot;:&quot;t2_self&quot;,&quot;name&quot;:&quot;Example&quot;}}"></reddit-page-data><main>' +
        main +
        '</main>',
      { url: 'https://www.reddit.com' + path, runScripts: 'outside-only', pretendToBeVisual: true }
    ),
    W = dom.window,
    D = W.document;
  const clock = installClock(t, W);
  W.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  for (const f of [
    'search-core.js',
    'post-model.js',
    'native-removal.js',
    'removal-model.js',
    'page-arrival.js',
    'feed-filters.js',
    'feed-sheet.js',
    'profile-notice.js',
    'live-subreddit-filters.js',
    'list-filters.js',
    'post-discovery.js'
  ])
    W.eval(withRuntime(read(f)));
  W.RTThreadRestore = {};
  const d = new W.RTPostDiscovery.Discovery({
    observe: true,
    autoDiscover: true,
    readSettings: async () => ({
      'rt-settings-v1': { postDiscovery: true, archiveDiscovery: false, historyLimit: 20, ...extra }
    }),
    reddit: async (a) =>
      a.action === 'own-list-identity'
        ? { username: 'Example' }
        : a.action === 'own-list'
          ? { posts: [], scanned: 0, hasMore: false, after: null }
          : a.action === 'render-controls'
            ? ((D.getElementById(a.target).innerHTML = dropdown), { rendered: true })
            : { posts: [], after: null, hasMore: false },
    viewedHistory: async () => ({ ok: true, items: [] }),
    removalCache: async () => ({ ok: true, proofs: {} }),
    archive: async () => ({ posts: [] })
  });
  const live = new W.RTLiveSubredditFilters.Controller({ enabled: true });
  t.after(() => {
    d.destroy();
    live.destroy();
    W.close();
  });
  const wait = async (ms = 80) => {
    await flush();
    await clock.tickAsync(ms);
    await flush();
  };
  await d.ready;
  await wait();
  const menus = () =>
    [
      ...D.querySelectorAll(
        'main [data-rt-ui="community-filters"],main [data-rt-ui="profile-controls"],main [data-rt-feed-trigger],main [data-rt-ui="filter-chips"]'
      )
    ].filter((n) => !n.closest('[hidden]'));
  const go = (url) => {
    D.querySelector('main').dispatchEvent(new W.MouseEvent('click', { bubbles: true }));
    W.history.pushState({}, '', url);
    D.dispatchEvent(new W.Event('reddit:route'));
  };
  const swap = (html) => {
    const next = D.createElement('main');
    next.innerHTML = html;
    const old = D.querySelector('main');
    old.replaceWith(next);
    return old;
  };
  return { W, D, d, live, wait, menus, go, swap };
}
for (const [name, source] of Object.entries(from))
  test(
    'from ' +
      name +
      ', a page without the menu: none appears before the new page, and it is there with the new page',
    async (t) => {
      for (const [dest, [url, main, menu]] of Object.entries(to)) {
        const s = await page(t, source);
        assert.equal(s.menus().length, 0, name + ' has no menu');
        const feeds = [...s.D.querySelectorAll('main shreddit-feed')].map((f) => f.hidden),
          drop = s.D.querySelector('main rpl-dropdown')?.hidden;
        s.go(url);
        await s.wait();
        s.D.querySelector('main').append(s.D.createElement('i'));
        await s.wait();
        assert.deepEqual(
          s.menus().map((n) => n.dataset.rtUi || n.textContent),
          [],
          name + ' → ' + dest + ' before the page'
        );
        assert.deepEqual(
          [...s.D.querySelectorAll('main shreddit-feed')].map((f) => f.hidden),
          feeds,
          'nothing else of the old page changes'
        );
        assert.equal(s.D.querySelector('main rpl-dropdown')?.hidden, drop);
        assert.equal(
          s.D.documentElement.hasAttribute('data-rt-community-sort-boot'),
          false,
          'Reddit’s own sort stays on the old page'
        );
        s.swap(main);
        await s.wait();
        assert.ok(s.D.querySelector('main ' + menu), name + ' → ' + dest + ' once the page is there');
      }
    }
  );
test('a container Reddit reuses in place counts as the new page as soon as its posts are the new ones', async (t) => {
  const s = await page(t, from.explore);
  s.go(to.sub[0]);
  await s.wait();
  assert.equal(s.menus().length, 0);
  const f = s.D.querySelector('main shreddit-feed');
  f.setAttribute('reload-url', '/svc/shreddit/community-more-posts/hot/?name=Beta');
  f.innerHTML = card('b1');
  await s.wait();
  assert.ok(s.D.querySelector('[data-rt-ui="community-filters"]'));
});
test('Back to a page Reddit kept: its menu is there at once, and the page being left gets none', async (t) => {
  const s = await page(t, ['/r/Beta/', to.sub[1]]);
  assert.equal(s.menus().length > 0, true);
  s.go('/r/Beta/comments/b1/x/');
  const kept = s.swap(from.post[1]);
  await s.wait();
  assert.equal(s.menus().length, 0);
  s.W.history.pushState({}, '', '/r/Beta/');
  s.W.dispatchEvent(new s.W.Event('popstate'));
  await s.wait();
  assert.equal(s.menus().length, 0, 'the post is still on screen');
  s.D.querySelector('main').replaceWith(kept);
  await s.wait();
  assert.ok(s.D.querySelector('[data-rt-ui="community-filters"]'));
});
test('changing sort or filter on the same page never takes its menu away', async (t) => {
  const s = await page(t, ['/r/Beta/', to.sub[1]]),
    bar = s.D.querySelector('[data-rt-ui="community-filters"]');
  assert.ok(bar);
  s.go('/r/Beta/new/');
  await s.wait();
  assert.equal(bar.isConnected, true);
  s.go('/r/Beta/?f=flair_name%3A%22X%22');
  await s.wait();
  assert.equal(s.D.querySelectorAll('[data-rt-ui="community-filters"]').length, 1);
});
test('the record is of the page on screen, ends on its own, and keeps nothing of old pages', async (t) => {
  const dom = new JSDOM('<main>' + feed('a1') + '</main>', {
      url: 'https://www.reddit.com/explore/',
      runScripts: 'outside-only',
      pretendToBeVisual: true
    }),
    W = dom.window,
    D = W.document;
  t.after(() => W.close());
  const timers = [],
    real = W.setTimeout.bind(W);
  W.setTimeout = (fn, ms) => (ms >= 6000 ? timers.push(fn) : real(fn, ms));
  W.clearTimeout = () => {};
  W.eval(read('page-arrival.js'));
  const A = W.RTPageArrival;
  A.note();
  assert.equal(A.leaving(), false, 'the same address');
  W.history.pushState({}, '', '/explore/?x=1');
  assert.equal(A.leaving(), false, 'a query is the same page');
  W.history.pushState({}, '', '/r/Beta/');
  let again = 0;
  assert.equal(
    A.leaving(() => {
      again++;
    }),
    true
  );
  assert.equal(A.leaving(), true);
  timers.at(-1)();
  assert.equal(again, 1, 'asked again when the page never came');
  assert.equal(A.leaving(), false);
  W.history.pushState({}, '', '/explore/');
  A.leaving();
  W.history.pushState({}, '', '/r/Gamma/');
  const handed = D.createElement('div');
  handed.dataset.rtProfileHandoff = '';
  handed.append(D.querySelector('main'));
  D.body.append(handed);
  assert.equal(A.leaving(), false, 'a page kept as a picture over the new one is not the page');
  // structural: a weak (non-retaining) reference to a page unit is not observable without GC.
  assert.match(read('page-arrival.js'), /new WeakRef\(unit\)/);
});
