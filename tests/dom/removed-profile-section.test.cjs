const { withRuntime } = require('../helpers/runtime.cjs');
const { installClock } = require('../helpers/clock.cjs');
const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  { JSDOM } = require('jsdom');
const read = (f) => fs.readFileSync('extension/' + f, 'utf8'),
  controls = fs.readFileSync('tests/fixtures/native-profile-controls.html', 'utf8'),
  flush = async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
  };
const tabs = ['', 'submitted/', 'comments/', 'saved/', 'history/', 'hidden/', 'upvoted/', 'downvoted/'];
function shell() {
  return (
    '<header><a id="global-create" href="/submit">Create</a></header><shreddit-app user-logged-in="true" logged-in-user-id="t2_self"></shreddit-app><div id="user-drawer-content"><faceplate-partial src="/svc/shreddit/partial/X/user-drawer-menu?params=username%3DExample"></faceplate-partial></div><reddit-page-data data="{&quot;profile&quot;:{&quot;id&quot;:&quot;t2_self&quot;,&quot;name&quot;:&quot;Example&quot;}}"></reddit-page-data><main><faceplate-tabgroup id="profile-feed-tabgroup">' +
    tabs
      .map(
        (p, i) =>
          '<a slot="page-' +
          (i + 1) +
          '" href="/user/Example/' +
          p +
          '" class="button button-plain' +
          (i ? '' : ' tab-selected bg-secondary-background-selected') +
          '">' +
          (p || 'Overview') +
          '</a>'
      )
      .join('') +
    '</faceplate-tabgroup><div id="profile-tools"><create-post-entry-point-wrapper id="profile-create"><a href="/submit" aria-label="Create post">Create post</a></create-post-entry-point-wrapper>' +
    controls +
    '</div><aside id="right-sidebar-container"><a id="sidebar-create" href="/submit">Sidebar action</a></aside><shreddit-feed id="original-feed"><shreddit-post id="t3_original">Native overview content</shreddit-post></shreddit-feed></main>'
  );
}
async function setup(
  t,
  {
    path = '/user/Example/hidden/?rt_view=removed',
    username = 'Example',
    listError = '',
    stored = null,
    checker = null,
    settings = { ownRemoval: Boolean(checker) },
    withClock = false
  } = {}
) {
  const dom = new JSDOM(shell(), {
      url: 'https://www.reddit.com' + path,
      runScripts: 'outside-only',
      pretendToBeVisual: true
    }),
    W = dom.window,
    clock = withClock ? installClock(t, W) : null,
    calls = [],
    renders = [],
    urls = [];
  let d;
  t.after(() => {
    d?.destroy();
    W.close();
  });
  if (username !== 'Example') {
    W.document
      .querySelector('#user-drawer-content faceplate-partial')
      .setAttribute('src', '/svc/shreddit/partial/X/user-drawer-menu?params=username%3D' + username);
    W.document
      .querySelector('reddit-page-data')
      .setAttribute('data', JSON.stringify({ profile: { id: 't2_self', name: username } }));
  }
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
    'list-filters.js',
    'post-discovery.js'
  ])
    W.eval(withRuntime(read(f)));
  const M = W.RTPostModel,
    items = [
      M.normalizePost({
        id: 'gone',
        title: 'Removed post',
        selftext: 'My post',
        author: 'Example',
        subreddit: 'Alpha',
        created_utc: 1700000000,
        is_self: true
      }),
      M.normalizeComment({
        id: 'reply',
        body: 'My comment',
        author: 'Example',
        subreddit: 'Alpha',
        link_id: 't3_parent',
        created_utc: 1700000000
      })
    ];
  if (new URLSearchParams(W.location.search).get('type') === 'media') items[0].postType = 'image';
  for (const p of items) p.moderation = { native: true, category: 'moderator', authorBody: p.body };
  d = new W.RTPostDiscovery.Discovery({
    observe: false,
    autoDiscover: false,
    readSettings: async () => ({
      'rt-settings-v1': { postDiscovery: true, archiveDiscovery: false, ...settings }
    }),
    reddit: async (args) => {
      calls.push(args);
      if (args.action === 'own-list-identity') return { username };
      if (args.action === 'own-list') {
        if (listError) throw Error(listError);
        return { posts: items, scanned: 2, hasMore: false, after: null, transport: 'native' };
      }
      if (args.action === 'removal-public-profile') return { items: [], after: null };
      if (args.action === 'removal-public')
        return { proof: { fullname: args.fullname, status: 'unknown', verified: false } };
      if (args.action === 'render-controls') {
        W.document.getElementById(args.target).innerHTML = controls;
        return { rendered: true };
      }
      throw Error(args.action);
    },
    nativeRenderer: async (post, node) => {
      renders.push(post.fullname);
      node.innerHTML =
        post.kind === 'comment'
          ? '<shreddit-profile-comment comment-id="' +
            post.fullname +
            '"><span slot="commentMeta"></span><p>My comment</p></shreddit-profile-comment>'
          : '<shreddit-post id="' +
            post.fullname +
            '" view-type="' +
            (new URLSearchParams(W.location.search).get('feedViewType') || 'cardView') +
            '"><span slot="credit-bar"></span><p>My post</p></shreddit-post>';
    },
    removalCache: async (m) => {
      calls.push({ cache: m.action, after: m.after });
      const verdicts = stored || Object.fromEntries(items.map((p) => [p.fullname, storedEntry(p)]));
      if (m.action === 'lookup') return { ok: true, since: 1, items: verdicts };
      if (m.action === 'list-page') {
        const match = W.RTFeedFilters.predicate(W.RTFeedFilters.parse(m.params));
        const rows = Object.values(verdicts).filter((v) =>
          match({
            created: v.created,
            kind: v.kind,
            subreddit: v.sub,
            postType: v.kind === 'post' ? 'text' : ''
          })
        );
        const start = m.after ? rows.findIndex((v) => v.fullname === m.after.fullname) + 1 : 0;
        const page = rows.slice(start, start + 25),
          last = page.at(-1);
        return {
          ok: true,
          since: 1,
          total: rows.length,
          items: page.map((verdict) => ({ verdict })),
          next: start + page.length < rows.length ? { fullname: last.fullname, created: last.created } : null
        };
      }
      return { ok: true, proofs: {} };
    },
    removalChecker: () => checker
  });
  W.document.addEventListener(
    'click',
    (event) => {
      const a = event.target.closest?.('a');
      if (a) {
        event.preventDefault();
        urls.push(new URL(a.href));
      }
    },
    true
  );
  await d.ready;
  await flush();
  return { W, d, calls, renders, urls, items, clock };
}
for (const tab of ['saved', 'history', 'hidden', 'upvoted', 'downvoted'])
  test('Removed remains in the own profile tab bar on ' + tab + ' without fetching activity', async (t) => {
    const s = await setup(t, { path: '/user/Example/' + tab + '/' });
    const tabNode = s.W.document.querySelector('[data-rt-ui="removed-tab"]');
    assert.ok(tabNode);
    assert.equal(new URL(tabNode.href).searchParams.get('rt_view'), 'removed');
    assert.equal(new URL(tabNode.href).pathname, '/user/Example/hidden/');
    assert.equal(s.calls.filter((c) => c.action !== 'own-list-identity').length, 0);
  });
for (const type of ['all', 'posts', 'comments', 'media'])
  test('Removed profile section is unified even with obsolete type=' + type, async (t) => {
    const s = await setup(t, {
      path: '/user/Example/?rt_view=removed&type=' + type + '&feedViewType=compactView'
    });
    assert.equal(s.d.context?.section, true);
    assert.equal(s.d.isSearch(), false);
    assert.equal(s.d.isOwnList(), true);
    await s.d.refreshActivity();
    await flush();
    const shown = [...s.d.nodes.values()].filter((n) => !n.hidden);
    assert.deepEqual(
      shown.map((n) => n.dataset.fullname),
      ['t3_gone', 't1_reply']
    );
    assert.ok(shown.every((n) => n.querySelector('shreddit-post,shreddit-profile-comment')));
    for (const n of shown)
      if (n.querySelector('shreddit-post'))
        assert.equal(n.querySelector('shreddit-post').getAttribute('view-type'), 'compactView');
    assert.equal(
      s.d.feed.querySelector('[data-testid="search-post-unit"],[data-testid="search-comment-content"]'),
      null
    );
    assert.equal(s.W.document.querySelector('#original-feed').hidden, true);
    const removed = s.W.document.querySelector('[data-rt-ui="removed-tab"]');
    assert.equal(removed.getAttribute('aria-current'), 'page');
    assert.match(removed.className, /tab-selected/);
    assert.ok(shown.every((n) => n.querySelector('.rt-removal-pill')));
    assert.equal(
      s.W.document.querySelector('[data-rt-ui="own-list-tabs"]'),
      null,
      'the profile feed has no search content sub-tabs'
    );
    assert.equal(s.d.context.type, 'all');
    assert.equal(s.d.activityDropdown, null);
    assert.equal(s.W.document.querySelector('#profile-tools').hidden, true);
    assert.ok(
      s.W.document.querySelector('[data-rt-ui="list-filters"] [data-rt-list-filter]'),
      'the Filter pill, not Reddit’s Feed options'
    );
    assert.equal(s.d.rtChips.hidden, true, 'no filter applied');
    s.d.applySettings({ postDiscovery: false, archiveDiscovery: false });
    assert.equal(s.W.document.querySelector('#original-feed').hidden, false);
    assert.equal(s.W.document.querySelector('[data-rt-ui="removed-feed"]'), null);
    assert.equal(s.W.document.querySelector('[data-rt-ui="removed-tab"]'), null);
    assert.equal(s.W.document.querySelector('#profile-feed-tabgroup').pageIndex, 1);
  });
test('Removed section is own-only and its header Enter opens the scoped search view', async (t) => {
  const foreign = await setup(t, { username: 'Other' });
  assert.notEqual(foreign.d.context?.section, true);
  assert.equal(foreign.W.document.querySelector('[data-rt-ui="removed-tab"]'), null);
  const s = await setup(t, { path: '/user/Example/?rt_view=removed&type=comments&rt_sub=Other' }),
    host = s.W.document.createElement('reddit-search-large');
  host.setAttribute('scope', JSON.stringify({ type: 'profile', name: 'Example', path: '/user/Example/' }));
  s.W.document.body.prepend(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML =
    '<form><rpl-input-chip class="scoped-search-pill" slot="chips">u/Example</rpl-input-chip><input name="q"></form>';
  s.d.syncOwnListHeader();
  const e = new s.W.KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    composed: true,
    cancelable: true
  });
  root.querySelector('input').dispatchEvent(e);
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.urls.length, 1);
  assert.equal(s.urls[0].pathname, '/user/Example/search/');
  assert.equal(s.urls[0].searchParams.get('rt_list'), 'removed');
  assert.equal(s.urls[0].searchParams.get('type'), 'posts');
  assert.equal(s.urls[0].searchParams.has('rt_sub'), false);
});

test('Removed section survives hydration and Back without rescanning or losing native visibility restoration', async (t) => {
  const s = await setup(t);
  await s.d.refreshActivity();
  await flush();
  const feed = s.d.feed,
    cards = [...s.d.nodes.values()],
    reads = s.calls.filter((c) => c.action === 'own-list').length;
  feed.remove();
  s.d.scan();
  assert.equal(s.d.feed, feed);
  assert.equal(feed.isConnected, true);
  assert.equal(s.W.document.querySelectorAll('[data-rt-ui="removed-feed"]').length, 1);
  s.W.history.pushState({}, '', '/r/Alpha/comments/gone/');
  s.W.document.querySelector('main').innerHTML = '<shreddit-post id="t3_gone"></shreddit-post>';
  s.d.scan();
  s.W.history.pushState({}, '', '/user/Example/?rt_view=removed');
  s.W.document.querySelector('main').innerHTML = shell().match(/<main>([\s\S]*)<\/main>/)[1];
  s.d.scan();
  await flush();
  assert.equal(s.d.feed, feed);
  assert.deepEqual([...s.d.nodes.values()], cards);
  assert.equal(s.calls.filter((c) => c.action === 'own-list').length, reads);
  assert.equal(s.W.document.querySelector('#original-feed').hidden, true);
  s.d.applySettings({ postDiscovery: false, archiveDiscovery: false });
  assert.equal(s.W.document.querySelector('#original-feed').hidden, false);
});

test('Removed applies its address filters, ignores a sort, and asks Reddit for no controls', async (t) => {
  const s = await setup(t, {
    path: '/user/Example/hidden/?rt_view=removed&sort=old&rt_date=2020-01-01..2020-01-02&rt_sub=Other&rt_type=video&rt_sort=old'
  });
  await s.d.refreshActivity();
  await flush();
  const shown = () => [...s.d.nodes.values()].filter((n) => !n.hidden).map((n) => n.dataset.fullname),
    reads = s.calls.filter((c) => c.action === 'own-list').length;
  assert.equal(s.d.context?.section, true);
  assert.equal(s.d.effectiveSort(), 'list');
  assert.equal(s.d.rtFilters.sort, null);
  assert.deepEqual(shown(), [], '2023 items are outside a 2020 date filter');
  assert.equal(s.d.activityDropdown, null);
  assert.equal(s.d.rtMenu, null);
  assert.equal(s.W.document.querySelector('[data-rt-ui="list-filter-chips"]').hidden, false);
  assert.equal(s.calls.filter((c) => c.action === 'render-controls').length, 0);
  s.W.document.querySelector('[data-rt-ui="list-filter-chips"] [data-rt-filter-clear]').click();
  await flush();
  assert.deepEqual(shown(), ['t3_gone', 't1_reply']);
  assert.equal(/rt_(date|type|sub|sort)/.test(s.W.location.search), false);
  assert.equal(
    s.calls.filter((c) => c.action === 'own-list').length,
    reads,
    'filters never read the list again'
  );
  const route = s.W.RTPostDiscovery.pageRoute;
  assert.equal(s.d.context.key, route('/user/Example/hidden/', '?rt_view=removed').key);
  assert.equal(s.d.searchParkKey(), route('/user/Example/hidden/', '?rt_view=removed').key);
});
test('Removed restores its tab selection, original controls and own data on sign-out', async (t) => {
  const s = await setup(t);
  await s.d.refreshActivity();
  await flush();
  const group = s.W.document.querySelector('#profile-feed-tabgroup');
  assert.equal(group.pages, 9);
  s.W.document.querySelector('shreddit-app').setAttribute('user-logged-in', 'false');
  s.d.scan();
  assert.equal(s.d.context, null);
  assert.equal(s.W.document.querySelector('[data-rt-ui="removed-tab"]'), null);
  assert.equal(group.pages, 8);
  assert.match(group.querySelector('a').className, /tab-selected/);
  assert.equal(s.W.document.querySelector('#original-feed').hidden, false);
  for (const node of s.W.document.querySelectorAll('rpl-dropdown [href]'))
    assert.equal(new URL(node.getAttribute('href'), s.W.location.href).searchParams.has('rt_view'), false);
});

test('Removed selection preserves a linked native panel that contains the profile feed', async (t) => {
  const s = await setup(t);
  s.d.applySettings({ postDiscovery: false, archiveDiscovery: false });
  const main = s.W.document.querySelector('main'),
    group = main.querySelector('#profile-feed-tabgroup'),
    panel = s.W.document.createElement('faceplate-tabpanel');
  panel.id = 'profile-feed-tabs';
  group.setAttribute('for', panel.id);
  for (const n of [...main.children]) if (n !== group) panel.append(n);
  main.append(panel);
  s.d.applySettings({ postDiscovery: true, archiveDiscovery: false });
  assert.equal(group.pageIndex, 1, 'do not switch the linked native feed to a nonexistent ninth panel');
  assert.equal(s.W.document.querySelector('[data-rt-ui="removed-tab"]').getAttribute('aria-current'), 'page');
  assert.equal(s.d.feed.isConnected, true);
});

test('Removed profile content scopes do not split its navigation cache and layout links', async (t) => {
  const s = await setup(t),
    route = s.W.RTPostDiscovery.pageRoute,
    base = route('/user/Example/', '?rt_view=removed').key;
  for (const type of ['all', 'posts', 'comments', 'media'])
    assert.equal(route('/user/Example/', '?rt_view=removed&type=' + type).key, base);
  assert.equal(s.d.activityDropdown, null);
});

test('Removed hides only profile list chrome, reconciles replacements and restores exact native visibility', async (t) => {
  const s = await setup(t);
  await s.d.refreshActivity();
  await flush();
  const D = s.W.document,
    feed = s.d.feed,
    reads = s.calls.filter((c) => c.action === 'own-list').length;
  for (const id of ['profile-create', 'profile-tools']) assert.equal(D.getElementById(id).hidden, true);
  for (const id of ['global-create', 'sidebar-create']) assert.equal(D.getElementById(id).hidden, false);
  const replacement = D.createElement('div');
  replacement.innerHTML =
    '<create-post-entry-point-wrapper id="late-create"><a href="/submit">Create post</a></create-post-entry-point-wrapper>' +
    controls;
  D.getElementById('profile-tools').replaceWith(replacement);
  s.d.scan({ cheap: true });
  assert.equal(replacement.hidden, true);
  assert.equal(s.d.feed, feed);
  assert.equal(s.calls.filter((c) => c.action === 'own-list').length, reads);
  s.d.applySettings({ postDiscovery: false, archiveDiscovery: false });
  assert.equal(replacement.hidden, false);
  assert.equal(D.getElementById('late-create').hidden, false);
  assert.equal(D.querySelector('shreddit-layout-event-setter').hidden, false);
  assert.equal(D.getElementById('original-feed').hidden, false);
});
test('Removed scan failure says how to retry without a refresh button or filter menus', async (t) => {
  const s = await setup(t, { listError: 'Synthetic unavailable listing' });
  await s.d.refreshActivity();
  await flush();
  await s.d.checkEverything();
  await flush();
  assert.match(s.d.status.textContent, /Synthetic unavailable/);
  assert.equal(s.d.discover.hidden, true, 'Removed has no refresh button');
  assert.match(s.d.notice.title, /Reload the page to retry/);
  assert.equal(s.d.activityDropdown, null);
});
test('Removed historical deleted cards use archived text instead of requesting live placeholders', async (t) => {
  const s = await setup(t),
    M = s.W.RTPostModel;
  s.d.listState.done = true;
  for (const kind of ['post', 'comment']) {
    const raw = {
        id: 'past' + kind,
        author: 'Example',
        title: 'Archived post',
        body: 'Archived comment original',
        selftext: 'Archived post original',
        created_utc: 1600000000,
        subreddit: 'Alpha',
        link_id: 't3_parent'
      },
      p =
        kind === 'post'
          ? M.normalizePost(raw, { source: 'arctic-shift' })
          : M.normalizeComment(raw, { source: 'arctic-shift' });
    p.archiveDeletedLater = true;
    p.removal = {
      removed: true,
      state: 'removed-mod',
      confidence: 'verified',
      label: 'Removed by moderators',
      why: 'Archive captured removal and subsequent deletion',
      flags: ['deleted-later']
    };
    s.d.listState.items.set(kind === 'post' ? p.id : p.fullname, p);
  }
  s.d.renderOwnList();
  await flush();
  assert.equal(s.renders.length, 0);
  for (const node of s.d.nodes.values()) {
    assert.equal(node.dataset.rtArchiveFallback, 'true');
    assert.match(node.textContent, /Archived (?:post|comment) original/);
    assert.ok(node.querySelector('.rt-removal-pill'));
  }
});
test('Removed mounts independently when the native hidden list has no feed', async (t) => {
  const s = await setup(t);
  s.d.applySettings({ postDiscovery: false, archiveDiscovery: false });
  s.W.document.getElementById('original-feed').remove();
  const empty = s.W.document.createElement('div');
  empty.id = 'empty-feed-content';
  empty.textContent = 'No hidden items';
  s.W.document.querySelector('main').append(empty);
  s.d.applySettings({ postDiscovery: true, archiveDiscovery: false });
  assert.equal(s.d.context?.section, true);
  assert.ok(s.d.feed?.isConnected);
  assert.equal(empty.hidden, true);
  await s.d.refreshActivity();
  await flush();
  assert.equal([...s.d.nodes.values()].filter((n) => !n.hidden).length, 2);
  s.d.applySettings({ postDiscovery: false, archiveDiscovery: false });
  assert.equal(empty.hidden, false);
  assert.equal(s.W.document.querySelector('[data-rt-ui="removed-feed"]'), null);
});
test('archive recovery failures are reported in the plain Removed list without a refresh button', async (t) => {
  const s = await setup(t, { withClock: true });
  s.d.settings.archiveDiscovery = true;
  s.d.archive = async () => {
    throw Error('Synthetic archive failure');
  };
  // The archive walk retries with a 2 s pause between attempts; advance that on the virtual clock.
  const refreshing = s.d.refreshActivity();
  await s.clock.tickAsync(4000);
  await refreshing;
  await flush();
  let checked = false;
  const checking = s.d.checkEverything().finally(() => (checked = true));
  for (let waited = 0; !checked && waited < 20000; waited += 250) await s.clock.tickAsync(250);
  await checking;
  await flush();
  assert.match(s.d.notice.title, /Synthetic archive failure/);
  assert.equal(s.d.discover.hidden, true, 'Removed has no refresh button');
  assert.equal(s.d.activityDropdown, null);
});
test('Removed merges recovered archive cards into newest-first unified order', async (t) => {
  const s = await setup(t);
  await s.d.refreshActivity();
  const p = s.W.RTPostModel.normalizePost(
    {
      id: 'newpast',
      title: 'Recovered newest',
      selftext: 'Archived newest text',
      author: 'Example',
      subreddit: 'Alpha',
      created_utc: 1800000000
    },
    { source: 'arctic-shift' }
  );
  p.archiveDeletedLater = true;
  p.removal = {
    removed: true,
    state: 'removed-mod',
    confidence: 'verified',
    label: 'Removed by moderators',
    why: 'Archive captured removal',
    flags: ['deleted-later']
  };
  s.d.listState.items.set(p.id, p);
  s.d.renderOwnList();
  await flush();
  assert.deepEqual(
    [...s.d.feed.querySelectorAll(':scope > [data-rt-ui="activity-item"]')]
      .filter((n) => !n.hidden)
      .map((n) => n.dataset.fullname),
    ['t3_newpast', 't3_gone', 't1_reply']
  );
});
test("Removed takes Reddit's inline selected highlight from Hidden and keeps it after a native repaint", async (t) => {
  const s = await setup(t);
  s.d.applySettings({ postDiscovery: false, archiveDiscovery: false });
  const D = s.W.document,
    group = D.querySelector('#profile-feed-tabgroup'),
    sel = 'var(--color-secondary-background-selected)',
    bg = (n) => n.style.backgroundColor;
  const paint = (target) => {
      for (const n of group.querySelectorAll(':scope > a')) {
        const on = n === target;
        for (const c of ['tab-selected', 'bg-secondary-background-selected'])
          if (n.classList.contains(c) !== on) n.classList.toggle(c, on);
        n.toggleAttribute('faceplate-tab-selected', on);
        n.style.backgroundColor = on ? sel : 'transparent';
      }
    },
    hidden = group.querySelector('a[href$="/hidden/"]');
  paint(hidden);
  group.setAttribute('pageindex', '6');
  s.d.applySettings({ postDiscovery: true, archiveDiscovery: false });
  await flush();
  const removed = D.querySelector('[data-rt-ui="removed-tab"]');
  assert.equal(bg(removed), sel);
  assert.match(removed.className, /tab-selected/);
  assert.equal(bg(hidden), 'transparent');
  assert.doesNotMatch(hidden.className, /tab-selected/);
  assert.equal(hidden.hasAttribute('faceplate-tab-selected'), false);
  paint(hidden);
  await flush();
  assert.equal(bg(hidden), 'transparent', 'a native repaint does not move the highlight back to Hidden');
  assert.doesNotMatch(hidden.className, /tab-selected/);
  assert.equal(bg(removed), sel);
  assert.match(removed.className, /tab-selected/);
  s.d.applySettings({ postDiscovery: false, archiveDiscovery: false });
  await flush();
  assert.equal(bg(hidden), sel);
  assert.match(hidden.className, /tab-selected/);
  assert.equal(hidden.hasAttribute('faceplate-tab-selected'), true);
  assert.equal(D.querySelector('[data-rt-ui="removed-tab"]'), null);
});
test('Removed re-asserts the tab count when Reddit resets the drawn pages under an unchanged attribute', async (t) => {
  const s = await setup(t, { path: '/user/Example/' });
  const D = s.W.document,
    group = D.querySelector('#profile-feed-tabgroup'),
    root = group.attachShadow ? group.shadowRoot || group.attachShadow({ mode: 'open' }) : null,
    draw = (n) => {
      root.innerHTML =
        '<div class="tablist" role="tablist">' +
        Array.from(
          { length: n },
          (_, i) =>
            '<span role="tab" data-i="' + (i + 1) + '"><slot name="page-' + (i + 1) + '"></slot></span>'
        ).join('') +
        '</div>';
    };
  const changes = [];
  new s.W.MutationObserver((records) => {
    for (const r of records) if (r.attributeName === 'pages') changes.push(group.getAttribute('pages'));
  }).observe(group, { attributes: true });
  draw(9);
  s.d.scan();
  await flush();
  assert.equal(group.getAttribute('pages'), '9');
  changes.length = 0;
  draw(8);
  await flush();
  assert.ok(changes.length >= 1, 'the pages attribute is written again so the component redraws nine tabs');
  assert.equal(group.getAttribute('pages'), '9');
});
test('Removed cards are drawn even when they are hidden from the scroll watcher until ready', async (t) => {
  const s = await setup(t, { path: '/user/Example/hidden/?rt_view=removed&rt_noop=1' });
  s.W.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  s.d.applySettings({ postDiscovery: false, archiveDiscovery: false });
  s.d.applySettings({ postDiscovery: true, archiveDiscovery: false });
  await s.d.refreshActivity();
  await flush();
  assert.deepEqual([...s.renders].sort(), ['t1_reply', 't3_gone'], 'both the post and the comment are drawn');
});
test('a removal label appears once per card, inside the card’s credit line', async (t) => {
  const s = await setup(t);
  await s.d.refreshActivity();
  await flush();
  const node = [...s.d.nodes.values()].find((n) => n.dataset.fullname === 't3_gone'),
    post = s.d.postMetadata.get(node.dataset.key);
  s.d.decorateNative(post, node);
  s.d.decorateNative({ ...post, removal: { ...post.removal, label: 'Removed by Reddit' } }, node);
  assert.equal(node.querySelectorAll('.rt-removal-pill').length, 1);
  assert.match(node.querySelector('.rt-removal-pill').dataset.rtLabel, /Removed by Reddit/);
});
test('clicking a blurred NSFW or spoiler area reveals it and never opens the post; plain card space still opens it', async (t) => {
  const s = await setup(t, { withClock: true }),
    D = s.W.document,
    card = D.createElement('div');
  card.className = 'rt-native-card';
  card.innerHTML =
    '<shreddit-post><a slot="full-post-link" href="/r/Alpha/comments/abc/x/">Open</a><shreddit-blurred-container blurred><div id="blur">media</div></shreddit-blurred-container><div id="plain">text</div></shreddit-post>';
  D.body.append(card);
  const opened = [];
  card.querySelector('a').addEventListener('click', (event) => {
    event.preventDefault();
    opened.push('open');
  });
  D.getElementById('blur').click();
  await s.clock.tickAsync(5);
  assert.deepEqual(opened, [], 'a blur click never opens the post');
  D.getElementById('plain').click();
  await s.clock.tickAsync(5);
  assert.deepEqual(opened, ['open']);
});
test('selecting Removed scrolls Reddit’s tab strip to it and lets the strip update its arrows', async (t) => {
  const s = await setup(t, { path: '/user/Example/', withClock: true });
  const D = s.W.document,
    group = D.querySelector('#profile-feed-tabgroup'),
    root = group.attachShadow({ mode: 'open' });
  root.innerHTML = '<div class="container"><div class="tablist" role="tablist"></div></div>';
  const list = root.querySelector('.tablist');
  let scrolled = 0;
  list.addEventListener('scroll', () => scrolled++);
  s.d.applySettings({ postDiscovery: false, archiveDiscovery: false });
  s.W.history.pushState({}, '', '/user/Example/hidden/?rt_view=removed');
  s.d.applySettings({ postDiscovery: true, archiveDiscovery: false });
  await flush();
  await s.clock.tickAsync(40);
  assert.ok(scrolled >= 1, 'the strip is told it scrolled, so its fade arrow no longer covers Removed');
});
test('re-rendering Removed leaves cards Reddit swapped for placeholders where they are, and moves nothing when the order is unchanged', async (t) => {
  const s = await setup(t);
  await s.d.refreshActivity();
  await flush();
  const feed = s.d.feed,
    cards = [...s.d.nodes.values()].filter((n) => !n.hidden),
    first = cards[0];
  // Reddit's feed virtualization: an off-screen card is replaced by a same-height placeholder.
  const placeholder = s.W.document.createElement('div');
  placeholder.className = 'virtualized-placeholder';
  placeholder.style.height = '200px';
  first.replaceWith(placeholder);
  await flush();
  const moves = [];
  new s.W.MutationObserver((records) => {
    for (const r of records) if (r.type === 'childList') moves.push(r);
  }).observe(feed, { childList: true });
  s.d.renderOwnList();
  s.d.renderOwnList();
  await flush();
  assert.equal(first.isConnected, false, 'the virtualized card is not pulled back in');
  assert.equal(placeholder.isConnected, true);
  assert.equal(moves.length, 0, 'no card is moved when nothing changed');
  assert.deepEqual(
    [...feed.children]
      .filter((n) => n.matches('[data-rt-ui="activity-item"],.virtualized-placeholder'))
      .map((n) => (n === placeholder ? 'placeholder' : n.dataset.fullname)),
    ['placeholder', ...cards.slice(1).map((n) => n.dataset.fullname)]
  );
});
test('a card filtered out while swapped for a placeholder hides that placeholder too', async (t) => {
  const s = await setup(t);
  await s.d.refreshActivity();
  await flush();
  const card = [...s.d.nodes.values()].find((n) => n.dataset.fullname === 't1_reply'),
    placeholder = s.W.document.createElement('div');
  placeholder.className = 'virtualized-placeholder';
  card.replaceWith(placeholder);
  await flush();
  s.d.listState.items.get('t1_reply').removal = {
    ...s.d.listState.items.get('t1_reply').removal,
    removed: false,
    state: 'visible'
  };
  s.d.renderOwnList();
  assert.equal(placeholder.hidden, true, 'no blank box is left for a card that is no longer listed');
});

test('Removed → Downvoted: Downvoted is selected at once, as Reddit does; Hidden, whose address Removed uses, never lights up', async (t) => {
  const s = await setup(t),
    D = s.W.document;
  await s.d.refreshActivity();
  await flush();
  const group = D.querySelector('#profile-feed-tabgroup'),
    tab = (name) => group.querySelector('a[href="/user/Example/' + name + '"]'),
    lit = () =>
      [...group.querySelectorAll(':scope>a')]
        .filter((a) => a.classList.contains('tab-selected') || a.hasAttribute('faceplate-tab-selected'))
        .map((a) => a.dataset.rtUi || a.getAttribute('href'));
  assert.deepEqual(lit(), ['removed-tab']);
  tab('downvoted/').toggleAttribute('faceplate-tab-selected', true);
  await flush();
  s.W.history.pushState({}, '', '/user/Example/downvoted/');
  s.d.scan();
  await flush();
  assert.deepEqual(lit(), ['/user/Example/downvoted/']);
  assert.equal(group.getAttribute('pageindex'), '8', 'the strip is not sent to Hidden');
  assert.equal(s.d.feed.isConnected, true, 'Removed itself stays on screen until Downvoted is there');
  assert.equal(D.querySelector('#original-feed').hidden, true);
  const main = D.createElement('main');
  main.innerHTML = shell().match(/<main>([\s\S]*)<\/main>/)[1];
  D.querySelector('main').replaceWith(main);
  s.d.scan();
  await flush();
  assert.equal(D.querySelector('[data-rt-ui="removed-tab"]').classList.contains('tab-selected'), false);
  assert.equal(s.d.removedTabSelection, null);
  assert.equal(main.querySelector('#original-feed').hidden, false);
});
test('a tab strip that keeps answering back never keeps the page from drawing a frame', async (t) => {
  const s = await setup(t),
    D = s.W.document,
    group = D.querySelector('#profile-feed-tabgroup'),
    hidden = group.querySelector('a[href="/user/Example/hidden/"]');
  let answers = 0;
  const native = new s.W.MutationObserver(() => {
    if (!hidden.hasAttribute('faceplate-tab-selected') && answers < 5000) {
      answers++;
      hidden.toggleAttribute('faceplate-tab-selected', true);
    }
  });
  native.observe(hidden, { attributes: true });
  hidden.toggleAttribute('faceplate-tab-selected', true);
  let rounds = 0;
  for (let i = 0; i < 40; i++) await Promise.resolve();
  rounds = answers;
  native.disconnect();
  assert.ok(rounds < 40, 'rounds in one go: ' + rounds);
});
test('a list Reddit draws itself stays on screen until Removed’s page is there', async (t) => {
  const s = await setup(t, { path: '/user/Example/downvoted/' }),
    D = s.W.document;
  s.W.history.pushState({}, '', '/user/Example/hidden/?rt_view=removed');
  s.d.scan();
  assert.equal(D.querySelector('#original-feed').hidden, false);
  assert.ok(!s.d.context);
  const main = D.createElement('main');
  main.innerHTML = shell().match(/<main>([\s\S]*)<\/main>/)[1];
  D.querySelector('main').replaceWith(main);
  s.d.scan();
  assert.equal(s.d.context?.list, 'removed');
  assert.equal(main.querySelector('#original-feed').hidden, true);
  s.d.outgoingHoldMs = 30;
  const same = await setup(t, { path: '/user/Example/downvoted/', withClock: true });
  same.d.outgoingHoldMs = 30;
  same.W.history.pushState({}, '', '/user/Example/hidden/?rt_view=removed');
  same.d.scan();
  await same.clock.tickAsync(80);
  assert.equal(same.d.context?.list, 'removed', 'not for ever');
});
test('a new tab strip gets Removed and the old strip’s position before it is drawn', async (t) => {
  const s = await setup(t, { path: '/user/Example/downvoted/' }),
    D = s.W.document,
    fresh = () => {
      const main = D.createElement('main');
      main.innerHTML = shell().match(/<main>([\s\S]*)<\/main>/)[1];
      const group = main.querySelector('#profile-feed-tabgroup'),
        root = group.attachShadow({ mode: 'open' });
      root.innerHTML = '<div class="tablist"></div>';
      const list = root.firstChild;
      let at = 0;
      Object.defineProperty(list, 'scrollLeft', {
        get: () => at,
        set: (v) => {
          at = v;
        }
      });
      list.scrollTo = (o) => {
        at = o.left;
      };
      return { main, list };
    };
  const frame = () => new Promise((r) => s.W.requestAnimationFrame(() => s.W.requestAnimationFrame(r)));
  const a = fresh();
  D.querySelector('main').replaceWith(a.main);
  s.d.syncTabStrip();
  await frame();
  assert.ok(a.main.querySelector('[data-rt-ui="removed-tab"]'));
  a.list.scrollLeft = 309;
  a.list.dispatchEvent(new s.W.Event('scroll'));
  const b = fresh();
  D.querySelector('main').replaceWith(b.main);
  s.d.syncTabStrip();
  assert.ok(b.main.querySelector('[data-rt-ui="removed-tab"]'), 'in the same checkpoint');
  assert.equal(b.list.scrollLeft, 309, 'at once, before a frame');
  assert.equal(b.main.querySelector('#profile-feed-tabgroup').hasAttribute('data-rt-strip-placing'), false);
  await frame();
  assert.equal(b.list.scrollLeft, 309);
  // Reddit draws the strip's own part a little later: until then it is not shown at its start.
  const c = D.createElement('main');
  c.innerHTML = shell().match(/<main>([\s\S]*)<\/main>/)[1];
  const group = c.querySelector('#profile-feed-tabgroup');
  D.querySelector('main').replaceWith(c);
  s.d.syncTabStrip();
  assert.equal(group.hasAttribute('data-rt-strip-placing'), true, 'unseen while it has no list');
  const root = group.attachShadow({ mode: 'open' });
  root.innerHTML = '<div class="tablist"></div>';
  let at = 0;
  Object.defineProperty(root.firstChild, 'scrollLeft', {
    get: () => at,
    set: (v) => {
      at = v;
    }
  });
  root.firstChild.scrollTo = (o) => {
    at = o.left;
  };
  await frame();
  assert.equal(at, 309);
  assert.equal(group.hasAttribute('data-rt-strip-placing'), false);
});
test('Removed → Downvoted in the same tab strip selects Downvoted, not what Reddit had painted when Removed opened', async (t) => {
  const s = await setup(t),
    D = s.W.document;
  await s.d.refreshActivity();
  await flush();
  const group = D.querySelector('#profile-feed-tabgroup'),
    lit = () =>
      [...group.querySelectorAll(':scope>a')]
        .filter((a) => a.classList.contains('tab-selected'))
        .map((a) => a.dataset.rtUi || a.getAttribute('href'));
  s.W.history.pushState({}, '', '/user/Example/downvoted/');
  s.d.scan();
  s.d.feed.remove();
  D.querySelector('#original-feed').replaceWith(D.createElement('shreddit-feed'));
  s.d.scan();
  await flush();
  assert.deepEqual(lit(), ['/user/Example/downvoted/']);
});
test('turning profile search off while leaving Removed still restores Reddit’s own tab', async (t) => {
  const s = await setup(t),
    D = s.W.document;
  await s.d.refreshActivity();
  await flush();
  s.W.history.pushState({}, '', '/user/Example/downvoted/');
  s.d.scan();
  s.d.applySettings({ postDiscovery: false, archiveDiscovery: false });
  assert.equal(D.querySelector('[data-rt-ui="removed-tab"]'), null);
  assert.equal(D.querySelector('#original-feed').hidden, false);
});

// Removed section order, top loader, urgent archive lookups and the View pill (synthetic items only).
const synthRemoval = {
  removed: true,
  state: 'removed-mod',
  confidence: 'verified',
  label: 'Removed by moderators',
  why: 'Synthetic removal',
  flags: []
};
function livePost(s, id, created, { removed = true } = {}) {
  const p = s.W.RTPostModel.normalizePost({
    id,
    title: 'Live ' + id,
    selftext: 'Live text',
    author: 'Example',
    subreddit: 'Alpha',
    created_utc: created,
    is_self: true
  });
  p.moderation = { native: true, category: 'moderator', authorBody: p.body };
  if (removed) p.removal = { ...synthRemoval };
  return p;
}
function archivePost(s, id, created) {
  const p = s.W.RTPostModel.normalizePost(
    {
      id,
      title: 'Archived ' + id,
      selftext: 'Archived text',
      author: 'Example',
      subreddit: 'Alpha',
      created_utc: created
    },
    { source: 'arctic-shift' }
  );
  p.archiveDeletedLater = true;
  p.removal = { ...synthRemoval, flags: ['deleted-later'] };
  return p;
}
function deferRenders(s) {
  const waiting = new Map();
  s.d.nativeRenderer = (post, node) =>
    new Promise((resolve) =>
      waiting.set(post.fullname, () => {
        node.innerHTML =
          '<shreddit-post id="' +
          post.fullname +
          '"><span slot="credit-bar"></span><p>Live</p></shreddit-post>';
        resolve();
      })
    );
  return waiting;
}
const put = (s, ...posts) => {
    for (const p of posts) s.d.listState.items.set(p.kind === 'comment' ? p.fullname : p.id, p);
  },
  nodeOf = (s, fullname) => [...s.d.nodes.values()].find((n) => n.dataset.fullname === fullname),
  held = (node) => node.hasAttribute('data-rt-order-pending'),
  topLoader = (s) => s.d.feed.querySelector('[data-rt-ui="removed-top-loading"]');

test('a drawn archive card waits behind a newer live card above it until that card is drawn', async (t) => {
  const s = await setup(t),
    waiting = deferRenders(s);
  s.d.listState.done = true;
  put(s, livePost(s, 'newlive', 1800000000), archivePost(s, 'oldarch', 1600000000));
  s.d.renderOwnList();
  await flush();
  const top = nodeOf(s, 't3_newlive'),
    below = nodeOf(s, 't3_oldarch');
  assert.equal(top.dataset.rtNativeState, 'loading');
  assert.equal(below.dataset.rtNativeState, 'ready');
  assert.equal(
    held(below),
    true,
    'the older archive card does not stand at the top before the live card above it'
  );
  assert.equal(held(top), false);
  assert.equal(s.d.loading.hidden, false, 'a held card does not count as the first drawn card');
  waiting.get('t3_newlive')();
  await flush();
  assert.equal(top.dataset.rtNativeState, 'ready');
  assert.equal(held(top), false);
  assert.equal(held(below), false, 'both show once the card above is drawn');
  assert.deepEqual(
    [...s.d.feed.querySelectorAll(':scope > [data-rt-ui="activity-item"]')]
      .filter((n) => !n.hidden)
      .map((n) => n.dataset.fullname),
    ['t3_newlive', 't3_oldarch']
  );
});
test('a shown Removed card is never held again when a new undrawn card lands above it; a blocked renderer releases the rest', async (t) => {
  const s = await setup(t),
    waiting = deferRenders(s);
  s.d.listState.done = true;
  put(s, archivePost(s, 'first', 1600000000));
  s.d.renderOwnList();
  await flush();
  const first = nodeOf(s, 't3_first');
  assert.equal(held(first), false);
  assert.equal(first.rtShown, true);
  put(s, livePost(s, 'above', 1800000000), archivePost(s, 'between', 1700000000));
  s.d.renderOwnList();
  await flush();
  const above = nodeOf(s, 't3_above'),
    between = nodeOf(s, 't3_between');
  assert.equal(above.dataset.rtNativeState, 'loading');
  assert.equal(held(between), true, 'a card never shown waits behind the undrawn card');
  assert.equal(held(first), false, 'a card once shown is not blanked');
  s.d.nativeBatch.blocked = true;
  s.d.revealRemovedPrefix();
  assert.equal(held(between), false, 'a blocked renderer releases every held card');
  s.d.nativeBatch.blocked = false;
  waiting.get('t3_above')();
  await flush();
  for (const node of [above, between, first]) assert.equal(held(node), false);
});
test("Removed keeps Reddit's loader above the first card while a newer live item is still being classified", async (t) => {
  const s = await setup(t),
    state = s.d.listState;
  state.loading = true;
  state.liveTail = { overview: 1600000000 };
  const unsettled = livePost(s, 'unsettled', 1800000000, { removed: false });
  put(s, archivePost(s, 'shown', 1700000000), unsettled);
  s.d.renderOwnList();
  const loader = topLoader(s);
  assert.ok(loader);
  assert.equal(loader.hidden, false);
  assert.equal(s.d.feed.firstElementChild, loader, "the loader is the feed's first child");
  assert.ok(loader.querySelector('shreddit-feed-page-loading'), "it holds Reddit's own skeleton");
  unsettled.removal = { removed: false, state: 'visible' };
  s.d.renderOwnList();
  assert.equal(topLoader(s).hidden, true, 'settled as not removed: nothing more can land above');
  delete unsettled.removal;
  s.d.renderOwnList();
  assert.equal(topLoader(s).hidden, false);
  state.loading = false;
  s.d.renderOwnList();
  assert.equal(topLoader(s).hidden, true, 'hidden once loading ends');
  state.loading = true;
  unsettled.removal = { removed: false, state: 'visible' };
  state.liveTail = { overview: 1800000000 };
  s.d.renderOwnList();
  assert.equal(topLoader(s).hidden, false, 'the walk has not yet reached the first card');
  state.liveTail = { overview: 1650000000 };
  s.d.renderOwnList();
  assert.equal(topLoader(s).hidden, true);
  assert.equal(s.d.feed.querySelectorAll('[data-rt-ui="removed-top-loading"]').length, 1);
});
test('Removed shows one loader at a time, drops the top one when loading ends without a render, and never holds it past the first settle', async (t) => {
  const s = await setup(t, { withClock: true }),
    state = s.d.listState;
  s.d.topLoaderMs = 60;
  state.loading = true;
  state.liveTail = { overview: 1600000000 };
  put(s, archivePost(s, 'shown', 1700000000), livePost(s, 'unsettled', 1800000000, { removed: false }));
  s.d.renderOwnList();
  assert.equal(topLoader(s).hidden, false);
  assert.equal(s.d.loading.hidden, true, 'the bottom loader waits while the top one shows');
  state.loading = false;
  s.d.updateProfileLoading();
  assert.equal(topLoader(s).hidden, true, 'loading ended: the top loader goes without another render');
  state.loading = true;
  s.d.updateProfileLoading();
  assert.equal(topLoader(s).hidden, false);
  await s.clock.tickAsync(120);
  assert.equal(topLoader(s).hidden, true, 'past the first settle it never sits over finished results');
  assert.equal(s.d.loading.hidden, false, 'the walk goes on below');
});
test("Removed's top loader waits for archive history that may still be newer than the first card", async (t) => {
  const s = await setup(t),
    state = s.d.listState;
  state.loading = true;
  state.liveTail = { overview: 1600000000 };
  put(s, archivePost(s, 'shown', 1700000000));
  state.historyPending = true;
  state.historyTail = {};
  s.d.renderOwnList();
  assert.equal(topLoader(s)?.hidden, false, 'history has read nothing yet');
  state.historyTail = { post: 1800000000, comment: -Infinity };
  s.d.renderOwnList();
  assert.equal(topLoader(s).hidden, false, 'post history is still newer than the first card');
  state.historyTail = { post: 1650000000, comment: -Infinity };
  s.d.renderOwnList();
  assert.equal(topLoader(s).hidden, true, 'both kinds have read past the first card');
  state.historyTail = { post: 1800000000, comment: -Infinity };
  state.historyPending = false;
  s.d.renderOwnList();
  assert.equal(topLoader(s).hidden, true, 'history finished');
});
test('an archive lookup for an item newer than the first Removed card is sent at once with the waiting batch', async (t) => {
  const s = await setup(t),
    archiveCalls = [];
  s.d.archive = async (args) => {
    archiveCalls.push(args);
    return { posts: [] };
  };
  s.d.archiveBatchMs = 60000;
  t.after(() => s.W.clearTimeout(s.d.listState?.archivePool?.timer));
  put(s, archivePost(s, 'shown', 1700000000));
  s.d.renderOwnList();
  const older = livePost(s, 'older', 1600000000),
    newer = livePost(s, 'newer', 1800000000);
  let olderDone = false;
  const a = s.d.archiveLookup([older], s.d.context, null).then(() => {
    olderDone = true;
  });
  await flush();
  assert.equal(archiveCalls.length, 0, 'an older item waits for the batch window');
  assert.ok(s.d.listState.archivePool.timer);
  assert.equal(olderDone, false);
  const b = s.d.archiveLookup([newer], s.d.context, null);
  await flush();
  assert.equal(archiveCalls.length, 1, 'sent without waiting for the window');
  await b;
  await a;
  assert.equal(olderDone, true);
  assert.deepEqual([...archiveCalls[0].ids].sort(), [newer.id, older.id].sort());
  assert.equal(s.d.listState.archivePool.timer, null, 'the window timer is cleared');
});
test("Removed fills Reddit's empty View row with the View pill on this view, keeps a native pill and removes its own on reset", async (t) => {
  const s = await setup(t),
    D = s.W.document,
    main = D.querySelector('main'),
    row = () => {
      const wrap = D.createElement('div');
      wrap.className = 'my-xs';
      wrap.innerHTML =
        '<shreddit-async-loader bundlename="shreddit_sort_dropdown"><div class="flex h-xl"></div></shreddit-async-loader>';
      main.insertBefore(wrap, D.getElementById('original-feed'));
      return wrap;
    };
  const views = (pill) =>
    [...pill.querySelectorAll('a[href]')].map((a) => new URL(a.getAttribute('href'), s.W.location.href));
  const empty = row();
  s.d.syncRemovedChrome();
  const built = empty.querySelector('[data-rt-removed-view]');
  assert.ok(built);
  assert.equal(empty.hidden, false);
  const dropdown = built.querySelector('shreddit-sort-dropdown[sort-event="layout-view-change"]');
  assert.ok(dropdown);
  assert.equal(dropdown.hidden, false);
  const links = views(dropdown);
  assert.deepEqual(
    links.map((u) => u.searchParams.get('feedViewType')),
    ['cardView', 'compactView']
  );
  assert.ok(
    links.every((u) => u.searchParams.get('rt_view') === 'removed' && u.pathname === '/user/Example/hidden/')
  );
  s.d.syncRemovedChrome();
  assert.equal(D.querySelectorAll('[data-rt-removed-view]').length, 1, 'built once');
  s.d.reset();
  assert.equal(D.querySelector('[data-rt-removed-view]'), null, 'reset removes our pill');
  empty.remove();
  const s2 = await setup(t),
    D2 = s2.W.document,
    wrap = D2.createElement('div');
  wrap.className = 'my-xs';
  wrap.innerHTML =
    '<shreddit-async-loader bundlename="shreddit_sort_dropdown"><div class="flex h-xl"><shreddit-layout-event-setter><shreddit-sort-dropdown sort-event="layout-view-change"><a href="?feedViewType=compactView">Compact</a></shreddit-sort-dropdown></shreddit-layout-event-setter></div></shreddit-async-loader>';
  D2.querySelector('main').insertBefore(wrap, D2.getElementById('original-feed'));
  s2.d.syncRemovedChrome();
  const native = wrap.querySelector('shreddit-sort-dropdown');
  assert.equal(native.hidden, false, "Reddit's View pill stays");
  assert.equal(native.hasAttribute('data-rt-search-hidden'), false);
  assert.equal(wrap.querySelector('[data-rt-removed-view]'), null, 'no second pill');
  const url = new URL(native.querySelector('a').getAttribute('href'), s2.W.location.href);
  assert.equal(url.searchParams.get('rt_view'), 'removed');
  assert.equal(url.searchParams.get('feedViewType'), 'compactView');
  s2.d.syncRemovedChrome();
  assert.equal(
    native.querySelector('a').getAttribute('href'),
    url.pathname + url.search,
    're-linking is idempotent'
  );
});

// Incremental checks (spec §35): Removed opens from the store; a recent check runs on open; stale cards recheck on scroll.
const storedEntry = (p, extra = {}) => ({
  fullname: p.fullname,
  kind: p.kind === 'comment' ? 'comment' : 'post',
  sub: p.subreddit,
  created: p.created,
  permalink: p.permalink,
  state: 'removed-mod',
  confidence: 'verified',
  why: 'Reddit marks this as removed by moderators.',
  flags: [],
  checkedAt: Date.now() - 60000,
  ...extra
});
function ioMock(W) {
  const io = { observers: [] };
  W.IntersectionObserver = class {
    constructor(cb) {
      this.cb = cb;
      this.targets = new Set();
      io.observers.push(this);
    }
    observe(n) {
      this.targets.add(n);
    }
    unobserve(n) {
      this.targets.delete(n);
    }
    disconnect() {
      this.targets.clear();
    }
  };
  io.fire = (node, isIntersecting, top = 0) => {
    for (const o of io.observers)
      if (o.targets.has(node))
        o.cb([{ target: node, isIntersecting, boundingClientRect: { top, bottom: top + 100 } }]);
  };
  io.observed = () => io.observers.flatMap((o) => [...o.targets]);
  return io;
}
test('Removed opens from the store with no profile walk, runs one recent check, adds new removals and marks approvals until you leave', async (t) => {
  const runs = [],
    checker = {
      async runNow(purpose, options) {
        runs.push([purpose, options?.view]);
        return {
          granted: true,
          records: [
            {
              fullname: 't1_new',
              kind: 'comment',
              sub: 'Alpha',
              created: 1700000100,
              permalink: '/r/Alpha/comments/parent/x/new/',
              state: 'removed-auto',
              confidence: 'verified',
              why: 'Reddit marks this comment as removed automatically.',
              flags: [],
              checkedAt: Date.now(),
              proof: 'fragment'
            },
            {
              fullname: 't3_gone',
              state: 'visible',
              confidence: 'verified',
              why: '',
              flags: [],
              checkedAt: Date.now(),
              proof: 'fragment'
            }
          ]
        };
      },
      async checkItem() {
        return { denied: { reason: 'budget' } };
      }
    };
  const s = await setup(t, { checker });
  await s.d.refreshActivity();
  await flush();
  assert.equal(
    s.calls.filter((c) => ['own-list', 'removal-public-profile', 'removal-public'].includes(c.action)).length,
    0,
    'no walk and no signed-out read from the view itself'
  );
  assert.deepEqual(runs, [['open', true]]);
  const shown = [...s.d.nodes.values()].filter((n) => !n.hidden).map((n) => n.dataset.fullname);
  assert.ok(shown.includes('t1_new'));
  const approved = [...s.d.nodes.values()]
    .find((n) => n.dataset.fullname === 't3_gone')
    .querySelector('.rt-removal-pill');
  assert.equal(approved.dataset.rtLabel, 'Approved — no longer removed');
  assert.match(s.d.status.textContent, /^2 removed/);
  assert.equal(
    s.d.feed.querySelector('[data-rt-ui="removed-top-loading"]:not([hidden])'),
    null,
    'no top loader for a walk'
  );
  const pill = [...s.d.nodes.values()]
    .find((n) => n.dataset.fullname === 't1_reply')
    .querySelector('.rt-removal-pill');
  assert.match(pill.title, /Checked 1 min ago/, 'each card says how old its result is');
});
test('Removed reads one saved page on open and one more at the tail, and a slow card does not hold its peers', async (t) => {
  const entries = Object.fromEntries(
    Array.from({ length: 60 }, (_, index) => {
      const fullname = 't1_stored' + index;
      return [
        fullname,
        {
          fullname,
          kind: 'comment',
          sub: 'Alpha',
          created: 1700000060 - index,
          permalink: '/r/Alpha/comments/parent/x/stored' + index + '/',
          state: 'removed-mod',
          confidence: 'verified',
          why: 'Native evidence',
          flags: [],
          checkedAt: Date.now()
        }
      ];
    })
  );
  const s = await setup(t, { stored: entries }),
    io = ioMock(s.W),
    render = s.d.nativeRenderer;
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  s.d.nativeRenderer = async (post, node) => {
    if (post.fullname === 't1_stored0') await hold;
    return render(post, node);
  };
  try {
    await s.d.refreshActivity();
    await flush();
    assert.equal(s.d.listState.items.size, 25);
    assert.equal(s.calls.filter((call) => call.cache === 'list-page').length, 1);
    assert.equal(s.calls.filter((call) => call.cache === 'list-load' || call.cache === 'lookup').length, 0);
    const first = s.d.nodes.get('t1_stored0'),
      second = s.d.nodes.get('t1_stored1');
    assert.equal(first.dataset.rtNativeState, 'loading');
    assert.equal(second.dataset.rtNativeState, 'ready');
    assert.equal(second.hasAttribute('data-rt-order-pending'), false);
    io.fire(s.d.loading, true);
    io.fire(s.d.loading, true);
    await flush();
    assert.equal(s.d.listState.items.size, 50);
    assert.equal(s.calls.filter((call) => call.cache === 'list-page').length, 2);
    assert.equal(s.d.nodes.get('t1_stored1'), second, 'published cards stay in place across pages');
  } finally {
    release();
    await flush();
  }
});
test('Check everything runs the paced whole-profile walk on request only', async (t) => {
  const s = await setup(t);
  await s.d.refreshActivity();
  await flush();
  assert.equal(s.calls.filter((c) => c.action === 'own-list').length, 0);
  const button = s.W.document.querySelector('[data-rt-ui="removed-check-all"]');
  assert.ok(button);
  assert.equal(button.hidden, false);
  button.click();
  await flush();
  await flush();
  assert.ok(s.calls.filter((c) => c.action === 'own-list').length >= 1);
  assert.equal(button.hidden, true);
});
test('scroll rechecks: only stale removed cards, on screen first, at most the visit’s limit, skipping cards that leave before their turn', async (t) => {
  const checks = [];
  let release;
  const gate = new Promise((r) => (release = r));
  const checker = {
    async runNow() {
      return { granted: true, records: [] };
    },
    async checkItem(p, options) {
      checks.push([p.fullname, options.view, options.stored]);
      if (checks.length === 1) await gate;
      return {
        record: {
          fullname: p.fullname,
          state: 'removed-mod',
          confidence: 'verified',
          why: 'Still removed.',
          flags: [],
          checkedAt: Date.now(),
          proof: 'fragment'
        }
      };
    }
  };
  const s0 = await setup(t, { checker, stored: {}, withClock: true });
  const io = ioMock(s0.W);
  s0.d.removedRecheckLimit = 2;
  s0.d.recheckGapMs = 0;
  const M = s0.W.RTPostModel,
    mk = (id, hours) => {
      const p = M.normalizeComment({
        id,
        body: 'x',
        author: 'Example',
        subreddit: 'Alpha',
        link_id: 't3_parent',
        created_utc: Math.floor(Date.now() / 1000) - 86400
      });
      return storedEntry(p, { checkedAt: Date.now() - hours * 3600000 });
    };
  const entries = [mk('stale1', 2), mk('stale2', 3), mk('stale3', 4), mk('fresh', 0.5)];
  s0.d.listState = {
    items: new Map(),
    scanned: 0,
    loading: false,
    done: false,
    capped: false,
    error: '',
    after: null
  };
  s0.d.removalCache = async (m) =>
    m.action === 'list-page'
      ? { ok: true, since: 1, total: entries.length, items: entries.map((verdict) => ({ verdict })) }
      : { ok: true, items: [] };
  await s0.d.refreshActivity();
  await flush();
  const node = (id) => [...s0.d.nodes.values()].find((n) => n.dataset.fullname === id);
  assert.deepEqual(
    io
      .observed()
      .map((n) => n.dataset.fullname)
      .sort(),
    ['t1_stale1', 't1_stale2', 't1_stale3'],
    'the fresh card is not watched'
  );
  io.fire(node('t1_stale2'), true, 1200);
  io.fire(node('t1_stale1'), true, 0);
  await flush();
  assert.deepEqual(
    checks.map((c) => c[0]),
    ['t1_stale2'],
    'the first to arrive starts at once'
  );
  assert.ok(
    node('t1_stale2').querySelector('.rt-removal-pill[data-rt-checking]'),
    'a card being checked shows it'
  );
  io.fire(node('t1_stale3'), true, 600);
  io.fire(node('t1_stale3'), false);
  release();
  await s0.clock.tickAsync(30);
  assert.deepEqual(
    checks.map((c) => c[0]),
    ['t1_stale2', 't1_stale1'],
    'on-screen first; a card that left is skipped; the visit stops at its limit'
  );
  assert.deepEqual(checks[0].slice(1), [true, true]);
  assert.equal(node('t1_stale2').querySelector('[data-rt-checking]'), null);
  io.fire(node('t1_stale3'), true, 0);
  await s0.clock.tickAsync(30);
  assert.equal(checks.length, 2, 'no more than the limit per visit');
});
test('a failed recheck keeps the old result and says how old it is', async (t) => {
  const checker = {
    async runNow() {
      return {
        granted: true,
        records: [
          {
            fullname: 't1_reply',
            state: 'unknown',
            confidence: 'unknown',
            why: 'Couldn’t check',
            flags: [],
            checkedAt: Date.now()
          }
        ]
      };
    }
  };
  const s = await setup(t, { checker });
  await s.d.refreshActivity();
  await flush();
  const pill = [...s.d.nodes.values()]
    .find((n) => n.dataset.fullname === 't1_reply')
    .querySelector('.rt-removal-pill');
  assert.equal(pill.dataset.rtRemoval, 'removed-mod');
  assert.match(pill.title, /Checked 1 min ago \(the latest check failed\)/);
});

test('Removed open and scroll checks can each be paused on a mounted view without interrupting the other', async (t) => {
  let signal, finish;
  const reads = [];
  const checker = {
    runNow(_purpose, options) {
      signal = options.signal;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
    async checkItem(p) {
      reads.push(p.fullname);
      return { record: { fullname: p.fullname, state: 'removed-mod', checkedAt: Date.now() } };
    }
  };
  const settings = {
    ownRemoval: true,
    postDiscovery: true,
    archiveDiscovery: false,
    removalCheckOnScroll: false
  };
  const s = await setup(t, { checker, settings });
  const io = ioMock(s.W),
    items = s.items.map((p) => storedEntry(p, { checkedAt: Date.now() - 25 * 3600000 }));
  s.d.removalCache = async (m) =>
    m.action === 'list-page'
      ? { ok: true, since: 1, total: items.length, items: items.map((verdict) => ({ verdict })) }
      : { ok: true, items: [] };
  const opening = s.d.refreshActivity();
  await flush();
  assert.ok(signal);
  assert.equal(signal.aborted, false);
  assert.equal(io.observers.length, 0);
  s.d.applySettings({ ...s.d.settings, removalCheckOnOpen: false, removalCheckOnScroll: false });
  assert.equal(signal.aborted, true);
  finish({ granted: true, records: [] });
  await opening;
  await flush();
  const button = s.W.document.querySelector('[data-rt-ui="removed-check-all"]');
  assert.ok(button && !button.hidden);
  assert.equal(s.d.nodes.size, 2);
  s.d.applySettings({ ...s.d.settings, removalCheckOnScroll: true });
  assert.equal(io.observed().length, 2);
  const cards = io.observed();
  s.d.applySettings({ ...s.d.settings, removalCheckOnOpen: false, removalCheckOnScroll: false });
  assert.equal(io.observed().length, 0);
  for (const card of cards) io.fire(card, true);
  assert.deepEqual(reads, []);
  assert.equal(s.d.nodes.size, 2);
});
