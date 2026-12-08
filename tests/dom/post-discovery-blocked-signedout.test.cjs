const { withRuntime } = require('../helpers/runtime.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { installClock } = require('../helpers/clock.cjs');
const {
  parkedState,
  raw,
  setup,
  comment,
  filtered,
  menuSetup,
  profileTabs,
  removedTab,
  defineTabgroup,
  blockedNotFoundPage,
  withoutFrames
} = require('../helpers/post-discovery.cjs');

test('the early guard never puts its first-load halo into a blocked view that already shows activity', async (t) => {
  const { W } = setup(t);
  const notice = blockedNotFoundPage(W);
  const shell = W.document.createElement('div');
  shell.dataset.rtAccountState = 'blocked';
  shell.innerHTML =
    '<main><div data-rt-profile-activity><shreddit-feed><article data-rt-ui="activity-item"></article></shreddit-feed></div></main>';
  notice.before(shell);
  W.chrome = { runtime: { id: 'fixture', sendMessage: () => new Promise(() => {}) } };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  W.RTProfileNoticeGuard.resolveBlockedNotice('Example', true);
  W.RTProfileNoticeGuard.refresh([]);
  assert.equal(W.document.querySelector('[data-rt-ui="blocked-profile-loader"]'), null);
  assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-scope-pending'), false);
  assert.equal(
    W.document.documentElement.hasAttribute('data-rt-blocked-profile-hold'),
    true,
    'the native notice stays held'
  );
});

test('a blocked profile retains one native halo and withholds search scope until public activity is visible', async (t) => {
  let reply;
  const { W, d } = setup(t, {
    reddit: async (input) =>
      input.action === 'blocked-probe'
        ? { blocked: true }
        : new Promise((resolve) => {
            reply = resolve;
          })
  });
  await d.ready;
  d.reset();
  blockedNotFoundPage(W);
  W.chrome = { runtime: { id: 'fixture', sendMessage: () => new Promise(() => {}) } };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  const root = W.document.documentElement,
    loader = W.document.querySelector('[data-rt-ui="blocked-profile-loader"]');
  assert.ok(loader.querySelector('shreddit-loading'));
  assert.ok(root.hasAttribute('data-rt-profile-scope-pending'));
  d.scan();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(
    root.hasAttribute('data-rt-profile-scope-pending'),
    'probe confirmation is not activity readiness'
  );
  assert.equal(d.archiveMain.querySelector('[data-rt-ui="blocked-profile-loader"]'), loader);
  const run = d.refreshActivity();
  reply({ posts: [raw()], hasMore: false });
  await run;
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(d.nodes.get('abc12').isConnected);
  assert.equal(loader.isConnected, false);
  assert.equal(root.hasAttribute('data-rt-profile-scope-pending'), false);
});

test('blocked-profile tabs retain the current cards until the incoming tab is ready and reuse it on Back', async (t) => {
  let finishPost;
  const { W, d, calls } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async (input) => {
      if (input.action === 'blocked-probe') return { blocked: true, profile: { displayName: 'Example' } };
      if (input.action === 'blocked-profile-page')
        return input.view === 'comments'
          ? { posts: [comment()], hasMore: false }
          : new Promise((resolve) => {
              finishPost = resolve;
            });
      return { posts: [], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  const notice = blockedNotFoundPage(W);
  d.scan();
  await new Promise((resolve) => setImmediate(resolve));
  await d.refreshActivity();
  const main = d.archiveMain,
    card = d.nodes.get(comment().fullname);
  main.querySelector('[data-rt-ui="mobile-about"]').open = true;
  main.querySelector('#profile-tab-posts_tab').click();
  assert.equal(W.location.pathname, '/user/Example/submitted/');
  const stage = card.closest('[data-rt-profile-handoff="activity"]');
  assert.ok(stage);
  assert.ok(d.archiveMain.contains(stage));
  assert.equal(stage.querySelector('faceplate-tabgroup,[data-rt-ui="mobile-about"]'), null);
  assert.equal(W.document.querySelectorAll('#profile-feed-tabgroup [aria-current="page"]').length, 1);
  assert.equal(d.archiveMain.querySelector('#profile-tab-comments_tab').getAttribute('aria-current'), 'page');
  assert.ok(d.archiveMain.querySelector('#profile-tab-posts_tab[data-rt-profile-tab-pending]'));
  assert.equal(d.archiveMain.querySelector('[data-rt-ui="mobile-about"]').open, true);
  assert.ok(d.feed.closest('[data-rt-profile-incoming][inert]'));
  assert.ok(notice.hasAttribute('data-rt-archive-notice'));
  const pending = d.refreshActivity();
  finishPost({ posts: [raw()], hasMore: false });
  await pending;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(W.document.querySelector('[data-rt-profile-handoff]'), null);
  assert.equal(d.feed.closest('[data-rt-profile-incoming],[inert]'), null);
  assert.ok(
    d.archiveMain.querySelector(
      '#profile-tab-posts_tab[aria-current="page"]:not([data-rt-profile-tab-pending])'
    )
  );
  assert.ok(d.nodes.get('abc12').isConnected);
  W.history.replaceState({}, '', '/user/Example/comments/');
  d.onRoute(new W.PopStateEvent('popstate'));
  assert.equal(d.archiveMain, main);
  assert.ok(card.isConnected);
  assert.equal(calls.filter((c) => c.action === 'blocked-probe').length, 1);
  assert.equal(calls.filter((c) => c.action === 'blocked-profile-page').length, 2);
});

test('a pending blocked-profile tab has no lasting fill: like Reddit, only press and hover style it until its activity arrives', () => {
  const fs = require('fs'),
    path = require('path');
  // structural: absence of any background rule on the pending-tab selector (incl. hover/press states) is not observable in jsdom
  for (const file of ['profile-search.css', 'post-discovery.css']) {
    const css = fs.readFileSync(path.join(__dirname, '../..', 'extension', file), 'utf8');
    assert.equal(/\[data-rt-profile-tab-pending\][^{]*\{[^}]*background/.test(css), false, file);
  }
});

test('unselected blocked-profile tabs carry Reddit’s inline transparent background, so hover leaves no fill', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    reddit: async (input) =>
      input.action === 'blocked-probe' ? { blocked: true } : { posts: [], hasMore: false }
  });
  await d.ready;
  d.reset();
  blockedNotFoundPage(W);
  d.scan();
  await new Promise((r) => setImmediate(r));
  const tabs = [...d.archiveMain.querySelectorAll('#profile-feed-tabgroup > a')];
  assert.deepEqual(
    tabs.map((tab) => tab.style.backgroundColor),
    ['var(--color-secondary-background-selected)', 'transparent', 'transparent']
  );
});

test('a newer blocked-profile tab keeps the last visible activity and Back releases it immediately', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/submitted/',
    reddit: async (input) => {
      if (input.action === 'blocked-probe') return { blocked: true };
      return { posts: [raw()], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  blockedNotFoundPage(W);
  d.scan();
  await new Promise((resolve) => setImmediate(resolve));
  await d.refreshActivity();
  const original = d.archiveMain,
    card = d.nodes.get('abc12');
  original.querySelector('#profile-tab-comments_tab').click();
  const stage = card.closest('[data-rt-profile-handoff="activity"]');
  assert.ok(stage);
  d.archiveMain.querySelector('#profile-tab-overview_tab').click();
  assert.equal(card.closest('[data-rt-profile-handoff="activity"]'), stage);
  assert.ok(stage.isConnected);
  assert.equal(
    W.document.querySelector('#profile-feed-tabgroup [aria-current="page"]').id,
    'profile-tab-posts_tab'
  );
  assert.ok(d.archiveMain.querySelector('#profile-tab-overview_tab[data-rt-profile-tab-pending]'));
  W.history.replaceState({}, '', '/user/Example/submitted/');
  d.onRoute(new W.PopStateEvent('popstate'));
  assert.equal(d.archiveMain, original);
  assert.equal(W.document.querySelector('[data-rt-profile-handoff]'), null);
  assert.ok(card.isConnected);
});

test('blocked profile search keeps native scope for Enter, form submit, and result type changes', async (t) => {
  const { W, d, calls } = setup(t, {
    pre: ['search-core.js', 'feed-filters.js'],
    reddit: async (input) => {
      if (input.action === 'blocked-probe') return { blocked: true };
      return {
        posts: input.mode === 'search' ? [raw('result', { title: 'needle result' })] : [],
        hasMore: false
      };
    }
  });
  await d.ready;
  d.reset();
  blockedNotFoundPage(W);
  d.scan();
  await new Promise((resolve) => setImmediate(resolve));
  const header = W.document.createElement('reddit-search-large');
  header.setAttribute('scope', JSON.stringify({ type: 'profile', name: 'Example', path: '/user/Example/' }));
  const root = header.attachShadow({ mode: 'open' });
  root.innerHTML =
    '<form><rpl-input-chip class="scoped-search-pill"></rpl-input-chip><input name="q"></form>';
  W.document.querySelector('shreddit-app').prepend(header);
  const input = root.querySelector('input'),
    form = input.form;
  input.value = 'needle';
  assert.equal(
    input.dispatchEvent(
      new W.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, cancelable: true })
    ),
    false
  );
  assert.equal(W.location.pathname, '/user/Example/search/');
  assert.equal(d.blockedProfile, true);
  await d.refreshActivity();
  assert.ok(
    calls.some(
      (call) => call.action === 'blocked-profile-page' && call.mode === 'search' && call.query === 'needle'
    )
  );
  assert.equal(
    calls.some((call) => call.action === 'profile'),
    false
  );
  d.archiveMain.querySelector('#search-results-page-tab-comments').click();
  assert.equal(d.context.type, 'comments');
  input.value = 'second';
  assert.equal(
    form.dispatchEvent(new W.Event('submit', { bubbles: true, composed: true, cancelable: true })),
    false
  );
  assert.equal(d.context.q, 'second');
  assert.equal(d.context.type, 'comments');
  root.querySelector('.scoped-search-pill').remove();
  assert.equal(
    input.dispatchEvent(
      new W.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, cancelable: true })
    ),
    true
  );
  assert.equal(calls.filter((c) => c.action === 'blocked-probe').length, 1);
});

test('blocked feed cards use one full-width separator outside the native fragment', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  d.blockedProfile = true;
  const card = W.document.createElement('article');
  card.className = 'rt-native-card';
  card.innerHTML =
    '<faceplate-partial><shreddit-post><hr id="body-rule"></shreddit-post><hr class="border-b-neutral-border-weak"><hr class="list-divider-line"></faceplate-partial>';
  d.ensureCardRule(card);
  d.ensureCardRule(card);
  assert.equal(card.querySelectorAll('[data-rt-blocked-native-rule]').length, 2);
  assert.equal(card.querySelectorAll('[data-rt-blocked-card-rule]').length, 1);
  assert.ok(card.lastElementChild.matches('hr[data-rt-blocked-card-rule]'));
  assert.ok(!card.querySelector('#body-rule').hasAttribute('data-rt-blocked-native-rule'));
});

test('blocked-by-user profiles mount signed-out activity when blocked-probe confirms a live blocker account, auto-falling back to search when curated', async (t) => {
  const actions = [];
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    settings: { postDiscovery: true, archiveDiscovery: false, blockedProfiles: true },
    reddit: async (input) => {
      actions.push(input.action + (input.mode ? ':' + input.mode : ''));
      if (input.action === 'blocked-probe') {
        return {
          ok: true,
          blocked: true,
          profile: {
            username: 'Example',
            displayName: 'Example Display',
            avatar: 'https://styles.redditmedia.com/t5_x/styles/profileIcon_abc.png',
            postKarma: 420,
            commentKarma: 1337,
            cakeDay: 'Jan 1, 2020'
          }
        };
      }
      if (input.action === 'blocked-profile-page') {
        if (input.mode === 'profile')
          return {
            ok: true,
            posts: [],
            after: null,
            hasMore: false,
            metadata: { curated: true, gated: false }
          };
        return {
          ok: true,
          posts: input.type === 'comments' ? [comment('bc1')] : [raw('bp1')],
          after: null,
          hasMore: false,
          metadata: { curated: false, gated: false }
        };
      }
      if (input.action === 'render-navigation' || input.action === 'render-controls') {
        const el = W.document.getElementById(input.target);
        if (el) el.innerHTML = '<nav></nav>';
        return { rendered: true };
      }
      return { posts: [], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  const notice = blockedNotFoundPage(W);
  d.autoDiscover = true;
  d.scan();
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
  assert.equal(d.blockedProfile, true);
  assert.equal(d.accountState, 'blocked');
  assert.equal(d.archiveShell?.dataset.rtAccountState, 'blocked');
  assert.equal(notice.dataset.rtArchiveNotice, 'true');
  const divider = d.archiveMain.querySelector('[data-rt-ui="profile-feed-rule"]');
  assert.ok(divider);
  assert.equal(divider.previousElementSibling, d.controlsTarget, 'divider is directly below Feed options');
  assert.equal(d.archiveMain.querySelectorAll('[data-rt-ui="profile-feed-rule"]').length, 1);
  assert.equal(
    d.archiveShell.querySelector('[data-testid="profile-display-name"]').textContent,
    'Example Display'
  );
  assert.match(
    d.archiveShell.querySelector('[data-testid="profile-account-state"]').textContent,
    /This user has blocked your account\. Showing public signed-out activity\./
  );
  assert.ok(
    d.archiveShell.querySelector('[data-rt-ui="mobile-about"]'),
    'collapsible mobile About accordion is mounted'
  );
  assert.ok(actions.includes('blocked-probe'));
  assert.ok(actions.includes('blocked-profile-page:profile'));
  assert.ok(
    actions.includes('blocked-profile-page:search'),
    'curated profile automatically falls back to signed-out search'
  );
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 2);
  // Disabling blockedProfiles tears down the shell and restores the native notice
  d.onSettings(
    {
      'rt-settings-v1': { newValue: { postDiscovery: true, archiveDiscovery: false, blockedProfiles: false } }
    },
    'local'
  );
  assert.equal(W.document.querySelector('[data-rt-ui="archive-profile"]'), null);
  assert.equal(notice.hasAttribute('data-rt-archive-notice'), false);
});

test('a blocked profile Overview reads Reddit’s one interleaved signed-out overview, not posts and comments merged later', async (t) => {
  const calls = [];
  const note = (id, created) => ({
    kind: 'comment',
    id,
    fullname: 't1_' + id,
    author: 'Example',
    link_id: 't3_abc12',
    parent_id: 't3_abc12',
    created_utc: created,
    body: 'Comment ' + id,
    subreddit: 'example'
  });
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    settings: { postDiscovery: true, archiveDiscovery: false, blockedProfiles: true },
    reddit: async (input) => {
      calls.push(input);
      if (input.action === 'blocked-probe') return { blocked: true, profile: { displayName: 'Example' } };
      if (input.action === 'blocked-profile-page')
        return {
          posts: [
            note('cmta1', 1700000300),
            raw('pst01', { created_utc: 1700000200 }),
            note('cmta2', 1700000100)
          ],
          after: null,
          hasMore: false,
          metadata: { curated: false, gated: false }
        };
      return { posts: [], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  blockedNotFoundPage(W);
  d.scan();
  await new Promise((r) => setImmediate(r));
  await d.refreshActivity();
  const pages = calls.filter((c) => c.action === 'blocked-profile-page');
  assert.equal(pages.length, 1, 'one read for the whole overview');
  assert.equal(pages[0].view, 'overview');
  assert.equal(pages[0].mode, 'profile');
  const order = [...d.feed.querySelectorAll('[data-rt-ui="activity-item"]')].map(
    (node) => node.dataset.rtNativeFullname
  );
  assert.deepEqual(order, ['t1_cmta1', 't3_pst01', 't1_cmta2'], 'Reddit’s own interleaving');
});

test('a hidden-activity blocked Overview searches posts and comments in one load and publishes neither ahead of the other', async (t) => {
  const calls = [];
  let finishComments;
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    settings: { postDiscovery: true, archiveDiscovery: false, blockedProfiles: true },
    reddit: async (input) => {
      calls.push(input);
      if (input.action === 'blocked-probe') return { blocked: true, profile: { displayName: 'Example' } };
      if (input.action === 'blocked-profile-page' && input.mode === 'profile')
        return { posts: [], after: null, hasMore: false, metadata: { curated: true, gated: false } };
      if (input.action === 'blocked-profile-page' && input.type === 'posts')
        return { posts: [raw('pst01', { created_utc: 1700000100 })], after: null, hasMore: false };
      if (input.action === 'blocked-profile-page')
        return new Promise((resolve) => {
          finishComments = resolve;
        });
      return { posts: [], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  blockedNotFoundPage(W);
  d.scan();
  await new Promise((r) => setImmediate(r));
  const run = d.refreshActivity();
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(
    calls.filter((c) => c.action === 'blocked-profile-page').map((c) => c.mode + ':' + (c.view || c.type)),
    ['profile:overview', 'search:posts', 'search:comments'],
    'both kinds read in the same load'
  );
  const post = d.nodes.get('pst01');
  assert.ok(
    !post || !post.isConnected || post.hidden || post.hasAttribute('data-rt-order-pending'),
    'the post waits for the comment stream'
  );
  finishComments({
    posts: [
      {
        kind: 'comment',
        id: 'cmta1',
        fullname: 't1_cmta1',
        author: 'Example',
        link_id: 't3_abc12',
        parent_id: 't3_abc12',
        created_utc: 1700000300,
        body: 'Newer comment',
        subreddit: 'example'
      }
    ],
    after: null,
    hasMore: false
  });
  await run;
  await new Promise((r) => setImmediate(r));
  const order = [...d.feed.querySelectorAll('[data-rt-ui="activity-item"]')]
    .filter((node) => !node.hidden && !node.hasAttribute('data-rt-order-pending'))
    .map((node) => node.dataset.rtNativeFullname);
  assert.deepEqual(order, ['t1_cmta1', 't3_pst01'], 'newer comment above the post, never inserted after it');
});

test('Hidden on a blocked profile is search activity the signed-out listing has covered but does not list', async (t) => {
  const calls = [];
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    settings: { postDiscovery: true, archiveDiscovery: false, blockedProfiles: true },
    reddit: async (input) => {
      calls.push(input);
      if (input.action === 'blocked-probe') return { blocked: true };
      if (input.action === 'blocked-profile-page' && input.mode === 'profile')
        return {
          mode: 'profile',
          posts: [raw('lst01', { created_utc: 1700000300 }), raw('lst02', { created_utc: 1700000100 })],
          after: 'next',
          hasMore: true,
          metadata: { curated: false, gated: false }
        };
      if (input.action === 'blocked-profile-page' && input.type === 'posts')
        return {
          mode: 'search',
          posts: [
            raw('lst01', { created_utc: 1700000300 }),
            raw('hid01', { created_utc: 1700000200 }),
            raw('old01', { created_utc: 1700000050 })
          ],
          after: null,
          hasMore: false
        };
      if (input.action === 'blocked-profile-page')
        return { mode: 'search', posts: [], after: null, hasMore: false };
      return { posts: [], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  blockedNotFoundPage(W);
  d.scan();
  await new Promise((r) => setImmediate(r));
  await d.refreshActivity();
  assert.equal(
    calls.some((c) => c.mode === 'search'),
    false,
    'no search until Hidden is chosen'
  );
  d.activityFilter = 'hidden';
  d.ensureBlockedHidden();
  await d.redditRun;
  assert.deepEqual(
    calls
      .filter((c) => c.mode === 'search')
      .map((c) => c.type)
      .sort(),
    ['comments', 'posts']
  );
  const match = (id) => d.matchesActivity(d.live.get(id) || [...d.live.values()].find((p) => p.id === id));
  assert.equal(match('lst01'), false, 'listed on the profile');
  assert.equal(match('hid01'), true, 'search-only within what the listing covered');
  assert.equal(match('old01'), false, 'older than the listing has reached: not proven hidden');
  d.redMore.overview = false;
  assert.equal(match('old01'), true, 'once the listing is read in full');
});

test('Deleted on a blocked profile without the archive stops paging and says why it is empty', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    settings: { postDiscovery: true, archiveDiscovery: false, blockedProfiles: true },
    reddit: async (input) => {
      if (input.action === 'blocked-probe') return { blocked: true };
      if (input.action === 'blocked-profile-page')
        return {
          mode: 'profile',
          posts: [raw()],
          after: 'next',
          hasMore: true,
          metadata: { curated: false, gated: false }
        };
      return { posts: [], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  blockedNotFoundPage(W);
  d.scan();
  await new Promise((r) => setImmediate(r));
  await d.refreshActivity();
  assert.equal(d.hasMoreProfile(), true);
  d.activityFilter = 'deleted';
  assert.equal(d.hasMoreProfile(), false, 'nothing Reddit shows signed out can be deleted');
  d.render();
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  d.updateActivityEmptyState();
  assert.equal(d.activityEmpty?.hidden, false);
  assert.match(d.activityEmpty.textContent, /Deleted activity needs the archive/);
  d.activityFilter = 'all';
  assert.equal(d.hasMoreProfile(), true, 'All activity pages again');
});

test('signed-out search continuations pass Reddit’s cursor', async (t) => {
  const calls = [];
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/submitted/',
    settings: { postDiscovery: true, archiveDiscovery: false, blockedProfiles: true },
    reddit: async (input) => {
      calls.push(input);
      if (input.action === 'blocked-probe') return { blocked: true };
      if (input.action === 'blocked-profile-page' && input.mode === 'profile')
        return {
          mode: 'profile',
          posts: [],
          after: null,
          hasMore: false,
          metadata: { curated: true, gated: false }
        };
      if (input.action === 'blocked-profile-page')
        return {
          mode: 'search',
          posts: [raw(input.cursor ? 'pg002' : 'pg001')],
          after: input.cursor ? null : 'cursor-2',
          hasMore: !input.cursor
        };
      return { posts: [], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  blockedNotFoundPage(W);
  d.scan();
  await new Promise((r) => setImmediate(r));
  await d.refreshActivity();
  await d.loadReddit({ more: true });
  const searches = calls.filter((c) => c.mode === 'search');
  assert.equal(searches.at(-1).cursor, 'cursor-2');
  assert.equal('after' in searches.at(-1), false);
  assert.ok(d.live.has('pg002') || [...d.live.values()].some((p) => p.id === 'pg002'), 'page two arrives');
});

test('blocked-probe leaves genuine 404 profiles untouched', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/NoSuchUser/',
    settings: { postDiscovery: true, archiveDiscovery: true, blockedProfiles: true },
    reddit: async (input) =>
      input.action === 'blocked-probe'
        ? { ok: true, blocked: false, reason: 'not-found' }
        : { posts: [], hasMore: false },
    archive: async () => ({ posts: [raw('arch1')], hasMore: false })
  });
  await d.ready;
  d.reset();
  const notice = blockedNotFoundPage(W);
  d.scan();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.equal(W.document.querySelector('[data-rt-ui="archive-profile"]'), null);
  assert.equal(notice.hasAttribute('data-rt-archive-notice'), false);
  assert.equal(notice.querySelector('[data-rt-ui]'), null);
});
test('without signed-out frames, an archived account opens from the archive, and is never called banned or blocked', async (t) => {
  for (const kind of ['post', 'comment']) {
    const s = await withoutFrames(t, {
      archive: async (input) => ({
        posts:
          input.kind === kind
            ? [
                kind === 'post'
                  ? raw('arch1', { author: 'NoSuchUser' })
                  : { ...comment(), author: 'NoSuchUser' }
              ]
            : [],
        hasMore: false
      })
    });
    assert.ok(s.shell(), kind);
    assert.equal(s.shell().dataset.rtAccountState, 'unverified');
    assert.equal(s.notice.hasAttribute('data-rt-archive-notice'), true);
    assert.equal(s.note(), null);
    const line = s.shell().querySelector('[data-testid="profile-account-state"]').textContent;
    assert.equal(
      line,
      'Not visible to you on Reddit. It may have blocked you, or no longer exist. Showing archived public activity.'
    );
    assert.doesNotMatch(s.shell().innerHTML, /suspended|Banned|has blocked your account/i);
    assert.equal(s.probes.length, 0, 'nothing is asked signed out');
    assert.equal(s.d.archiveOnly, true);
    assert.equal(s.d.blockedProfile, false);
  }
});
test('without signed-out frames, a name the archive does not know keeps Reddit’s notice with one line', async (t) => {
  const s = await withoutFrames(t);
  assert.equal(s.shell(), null);
  assert.equal(s.notice.hasAttribute('data-rt-archive-notice'), false);
  assert.match(s.note().textContent, /archive has nothing under this name/);
  assert.equal(s.note().querySelector('button'), null);
  assert.equal(s.asked.filter((a) => a.action === 'archive-profile').length, 2);
  s.d.scan();
  await s.settle();
  s.d.scan();
  await s.settle();
  assert.equal(s.notice.querySelectorAll('[data-rt-ui="blocked-unsupported"]').length, 1);
  assert.equal(s.asked.filter((a) => a.action === 'archive-profile').length, 2, 'asked once');
});
test('without signed-out frames, an archive that fails says so and can be asked again; one kind answering is enough', async (t) => {
  let fail = true;
  const s = await withoutFrames(t, {
    archive: async () => {
      if (fail) throw Error('down');
      return { posts: [raw('arch1', { author: 'NoSuchUser' })], hasMore: false };
    }
  });
  assert.equal(s.shell(), null);
  assert.match(s.note().textContent, /couldn’t be reached/);
  fail = false;
  s.note().querySelector('button').click();
  await s.settle();
  assert.ok(s.shell());
  const half = await withoutFrames(t, {
    archive: async (input) => {
      if (input.kind === 'post') throw Error('down');
      return { posts: [{ ...comment(), author: 'NoSuchUser' }], hasMore: false };
    }
  });
  assert.ok(half.shell());
  const unsure = await withoutFrames(t, {
    archive: async (input) => {
      if (input.kind === 'post') throw Error('down');
      return { posts: [], hasMore: false };
    }
  });
  assert.match(unsure.note().textContent, /couldn’t be reached/, 'half an answer is not “nothing”');
});
test('without signed-out frames, archive off offers it and asks nothing; the switch off leaves Reddit’s page alone', async (t) => {
  const off = await withoutFrames(t, { archiveDiscovery: false });
  assert.equal(off.shell(), null);
  assert.equal(off.asked.length, 0);
  assert.match(off.note().textContent, /With “Use the archive” on/);
  assert.equal(off.note().querySelector('button'), null);
  const none = await withoutFrames(t, { blockedProfiles: false });
  assert.equal(none.shell(), null);
  assert.equal(none.note(), null);
  assert.equal(none.asked.length, 0);
  off.d.onSettings(
    {
      'rt-settings-v1': { newValue: { postDiscovery: true, archiveDiscovery: true, blockedProfiles: true } }
    },
    'local'
  );
  off.d.archive = async () => ({ posts: [raw('arch1', { author: 'NoSuchUser' })], hasMore: false });
  off.d.blockedProbes?.clear();
  off.d.scan();
  await off.settle();
  assert.ok(off.shell(), 'turned on with the page open');
});
test('without signed-out frames, posts of an account you blocked yourself give one quiet note and no error', async (t) => {
  const { d } = setup(t, {
    signedOut: false,
    reddit: async (input) =>
      input.kind === 'comment'
        ? { posts: [], hasMore: false }
        : { unsupported: true, posts: [], after: null, hasMore: false }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.sourceNotices.post, 'Posts of an account you blocked can’t be searched in this browser');
  assert.equal(d.status.dataset.error, 'false');
  assert.deepEqual({ ...d.sourceErrors }, {});
});

test('Sort & filter shows the filter count when the filters come from the address', async (t) => {
  const { W, d, clock } = setup(t, {
    clock: true,
    url: 'https://www.reddit.com/user/Example/submitted/?rt_type=image&rt_date=week',
    pre: ['feed-filters.js']
  });
  const gcs = W.getComputedStyle.bind(W);
  W.getComputedStyle = (el) => {
    const s = gcs(el);
    return new Proxy(s, { get: (o, k) => (k === 'display' ? 'flex' : o[k]) });
  };
  W.Element.prototype.getBoundingClientRect = function () {
    return { width: 400, height: 20, top: 0, left: 0, bottom: 20, right: 400 };
  };
  await d.ready;
  await clock.tickAsync(20);
  const btn = d.activityDropdown?.querySelector(
    'button[data-rt-feed-trigger],button[aria-label="Sort & filter"],button[aria-label="Feed options"]'
  );
  assert.ok(btn);
  assert.equal(btn.getAttribute('data-rt-filter-count'), '2', 'no filter change needed for the badge');
});

test('Overview with a post-type filter loads posts only, since no comment can match', async (t) => {
  const { d, clock } = setup(t, {
    clock: true,
    url: 'https://www.reddit.com/user/Example/?rt_type=image',
    pre: ['feed-filters.js']
  });
  await d.ready;
  await clock.tickAsync(20);
  assert.deepEqual([...d.kinds()], ['post']);
  d.setFilters({ ...d.rtFilters, types: [] });
  assert.deepEqual([...d.kinds()], ['post', 'comment'], 'comments come back with the filter');
});

test('Old lists archived activity oldest first without inserting later pages above what is shown', async (t) => {
  const legacy = [raw('n2', { created_utc: 1700000200 }), raw('n1', { created_utc: 1700000190 })];
  const { W, d, clock } = setup(t, {
    clock: true,
    url: 'https://www.reddit.com/user/Example/submitted/?sort=new',
    pre: ['feed-filters.js'],
    settings: { postDiscovery: true, archiveDiscovery: true },
    archive: async () => ({ posts: legacy, hasMore: true, before: 1700000190 })
  });
  await d.ready;
  W.RTArchiveQuery = {
    async *search(args) {
      const page = args.cursor
        ? [raw('o3', { created_utc: 1600000300 }), raw('o4', { created_utc: 1600000400 })]
        : [raw('o1', { created_utc: 1600000100 }), raw('o2', { created_utc: 1600000200 })];
      yield {
        items: page.map((r) => W.RTPostModel.normalizePost(r, { source: 'arctic-shift' })),
        hasMore: true,
        cursor: 1600000200,
        stalled: false,
        mode: 'server'
      };
    },
    async aggregate() {
      return { ok: false };
    }
  };
  await d.loadArchive();
  await clock.tickAsync(20);
  const next = W.RTFeedFilters.clone(d.rtFilters);
  next.sort = 'old';
  d.setFilters(next);
  await clock.tickAsync(30);
  assert.equal(
    d.renderedPosts.map((p) => p.id).join(' '),
    'o1 o2',
    'items loaded for New wait until the oldest-first stream reaches them'
  );
  await d.loadMore();
  await clock.tickAsync(30);
  assert.equal(d.renderedPosts.map((p) => p.id).join(' '), 'o1 o2 o3 o4', 'the next page continues below');
});

test("leaving Old on a Hot profile leaves no archived filler under Reddit's Hot feed", async (t) => {
  const { W, d, clock } = setup(t, {
    clock: true,
    url: 'https://www.reddit.com/user/Example/submitted/?sort=hot',
    pre: ['feed-filters.js'],
    settings: { postDiscovery: true, archiveDiscovery: true },
    reddit: async () => ({ posts: [], hasMore: false })
  });
  await d.ready;
  W.RTArchiveQuery = {
    async *search() {
      yield {
        items: [raw('o1', { created_utc: 1600000100 }), raw('o2', { created_utc: 1600000200 })].map((r) =>
          W.RTPostModel.normalizePost(r, { source: 'arctic-shift' })
        ),
        hasMore: true,
        cursor: 1600000200,
        stalled: false,
        mode: 'server'
      };
    },
    async aggregate() {
      return { ok: false };
    }
  };
  await clock.tickAsync(20);
  let next = W.RTFeedFilters.clone(d.rtFilters);
  next.sort = 'old';
  d.setFilters(next);
  await clock.tickAsync(30);
  assert.ok(d.renderedPosts.length >= 2);
  next = W.RTFeedFilters.clone(d.rtFilters);
  next.sort = null;
  d.setFilters(next);
  await clock.tickAsync(30);
  assert.equal(d.renderedPosts.length, 0, "Hot keeps Reddit's own ranking");
});

test('leaving a filtered profile for a post and clicking Back restores the parked feed and anchored card scroll', async (t) => {
  const { W, d, clock } = setup(t, {
    clock: true,
    url: 'https://www.reddit.com/user/Example/',
    settings: { postDiscovery: true, archiveDiscovery: true }
  });
  await d.ready;
  await clock.tickAsync(20);
  let curScrollY = 0;
  Object.defineProperty(W, 'scrollY', { configurable: true, get: () => curScrollY });
  W.scrollTo = (a, b) => {
    curScrollY = typeof a === 'object' ? a.top : b;
  };
  d.activityFilter = 'deleted';
  const card = W.document.createElement('article');
  card.dataset.rtUi = 'activity-item';
  let cardTop = 220;
  card.getBoundingClientRect = () => ({
    top: cardTop,
    bottom: cardTop + 140,
    left: 0,
    right: 400,
    width: 400,
    height: 140
  });
  d.feed.append(card);
  curScrollY = 1200;
  W.dispatchEvent(new W.Event('scroll'));
  card.dispatchEvent(new W.MouseEvent('click', { bubbles: true, button: 0 }));
  // Navigate to a post (detaching the profile feed).
  const oldFeed = d.feed;
  W.RTThreadRestore = {};
  W.history.pushState({}, '', '/r/test/comments/abc123/example/');
  oldFeed.remove();
  d.scan();
  assert.equal(d.parked.has(oldFeed), true, 'profile feed is parked on post navigation');
  const parkedState = d.parked.get(oldFeed);
  assert.equal(parkedState.handoffScrollY, 1200, 'scrollY is saved when leaving for a post');
  assert.equal(parkedState.handoffAnchor?.node, card, 'clicked card is captured as scroll anchor');
  // Simulate Back navigation with a replacement feed and shifted card height (as when further results load above).
  curScrollY = 0;
  const freshFeed = W.document.createElement('shreddit-feed');
  W.document.querySelector('main').append(freshFeed);
  W.history.back();
  W.history.replaceState({}, '', '/user/Example/');
  cardTop = 1600;
  d.onRoute({ type: 'popstate' });
  d.scan();
  assert.equal(d.feed, oldFeed, 'parked feed is adopted on Back');
  assert.equal(d.activityFilter, 'deleted', 'activity filter survives Back');
  assert.equal(
    curScrollY,
    1380,
    'scroll restores to keep the anchored card at its original viewport top even after layout shift'
  );
});

test('Deleted activity avoids building proven available archive cards and restores them when cleared', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const available = Array.from({ length: 70 }, (_, i) =>
    W.RTPostModel.normalizePost(raw('known' + i), { source: 'arctic-shift' })
  );
  const removed = W.RTPostModel.normalizePost(raw('gone'), { source: 'arctic-shift' });
  for (const post of available) {
    d.archived.set(post.id, post);
    d.postStatuses.set(post.fullname, 'available');
  }
  d.archived.set(removed.id, removed);
  d.postStatuses.set(removed.fullname, 'removed');
  const build = d.card.bind(d),
    created = [];
  d.card = (post) => {
    created.push(post.id);
    return build(post);
  };
  d.setActivityFilter('deleted', () => {});
  assert.deepEqual(created, ['gone']);
  assert.equal(d.nodes.size, 1);
  d.setActivityFilter('all', () => {});
  assert.equal(d.nodes.size, 71);
  d.setActivityFilter('deleted', () => {});
  assert.equal(d.nodes.size, 1, 'already rendered available archive cards are also released');
  assert.equal(d.publishedCards.has('known0'), false);
});

test('a full archive page of inconclusive results leaves no hidden cards in Deleted', async (t) => {
  const archive = Array.from({ length: 100 }, (_, i) => raw('cand' + i));
  const batches = [],
    rendered = [];
  const { d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async () => ({ posts: archive, hasMore: false }),
    reddit: async (input) => {
      if (input.action !== 'status') return { posts: [], hasMore: false };
      assert.equal(input.nativeOnly, true);
      batches.push(Array.from(input.ids));
      const statuses = input.ids.includes('cand99') ? [{ fullname: 't3_cand99', status: 'removed' }] : [];
      return { statuses, incomplete: statuses.length < input.ids.length, via: 'native' };
    },
    nativeRender: async (post, node) => {
      rendered.push(post.id);
      node.innerHTML = '<shreddit-post id="' + post.fullname + '" removed></shreddit-post>';
    }
  });
  await d.ready;
  d.setActivityFilter('deleted', () => {});
  await d.archiveRun;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(batches.flat().length, 100);
  assert.ok(batches.every((batch) => batch.length <= 2));
  assert.deepEqual(rendered, ['cand99']);
  assert.deepEqual([...d.nodes.keys()], ['cand99']);
  assert.equal(d.results.childElementCount, 0);
  assert.equal(d.archived.size, 100);
  assert.equal(d.postMetadata.has('cand0'), false);
  assert.match(d.status.title, /unverified current Reddit status/);
  d.setActivityFilter('all', () => {});
  assert.ok(d.nodes.has('cand0'), 'clearing Deleted can use the original archived results');
});

test('profile Top replaces Sort with the native time links and returns focus to Top', async (t) => {
  const { W, d } = await menuSetup(t);
  const dropdown = d.activityDropdown;
  dropdown.setAttribute('open', '');
  await Promise.resolve();
  const sort = d.menuGroups[0],
    top = sort.items.find((el) => el.getAttribute('aria-label') === 'Top');
  const time = dropdown.querySelector('[data-rt-sub-key="top"]');
  const native = dropdown.querySelector('.submenu-container');
  sort.row.click();
  top.click();
  assert.equal(sort.sub.classList.contains('hidden'), true);
  assert.equal(d.activityMain.classList.contains('hidden'), true);
  assert.equal(native.classList.contains('hidden'), true);
  assert.equal(time.classList.contains('hidden'), false);
  assert.equal(
    time.querySelector('rpl-menu-item[href]').getAttribute('href'),
    native.querySelector('[href]').getAttribute('href')
  );
  W.document.activeElement.dispatchEvent(
    new W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  );
  assert.equal(W.document.activeElement, top);
  assert.equal(time.classList.contains('hidden'), true);
  assert.equal(sort.sub.classList.contains('hidden'), false);
  d.clearActivityMenu();
  assert.equal(dropdown.querySelector('[data-rt-sub-key="top"]'), null);
  assert.equal(top.parentElement, dropdown.querySelector('.main-menu-container'));
});

test('the shared route bus mounts Removed on an own profile reached from a feed and retries only a blank SPA profile', async (t) => {
  const dom = new JSDOM('<main></main>', {
      url: 'https://www.reddit.com/',
      runScripts: 'outside-only',
      pretendToBeVisual: true
    }),
    W = dom.window;
  const clock = installClock(t, W);
  const doc = W.document;
  let route;
  W.RTCore = {
    routes: {
      subscribe(callback) {
        route = callback;
        return () => {
          route = null;
        };
      }
    }
  };
  for (const file of ['post-model.js', 'native-removal.js', 'feed-filters.js', 'post-discovery.js'])
    W.eval(withRuntime(fs.readFileSync('extension/' + file, 'utf8')));
  const discovery = new W.RTPostDiscovery.Discovery({
    observe: true,
    autoDiscover: false,
    readSettings: async () => ({ 'rt-settings-v1': { postDiscovery: true } })
  });
  t.after(() => {
    discovery.destroy();
    W.close();
  });
  await discovery.ready;
  assert.equal(Boolean(discovery.watchingDiscovery), false);
  const visit = (path) => {
    const prevHref = W.location.href;
    W.history.pushState({}, '', path);
    route({ prevHref, navType: 'push' });
  };
  defineTabgroup(W);
  visit('/user/Example/');
  doc.body.insertAdjacentHTML(
    'afterbegin',
    '<shreddit-app user-logged-in="true" logged-in-user-id="t2_self"></shreddit-app><reddit-page-data data=\'{"profile":{"id":"t2_self","name":"Example"}}\'></reddit-page-data>'
  );
  doc.querySelector('main').insertAdjacentHTML('afterbegin', profileTabs());
  await clock.tickAsync(100);
  assert.ok(removedTab(W));
  assert.equal(discovery.watchingDiscovery, true);
  discovery.outgoingHoldMs = 520;
  let retries = 0;
  discovery.reloadPage = () => retries++;
  visit('/user/Missing/');
  doc.querySelector('main').replaceChildren();
  await clock.tickAsync(395);
  assert.ok(doc.querySelector('[data-rt-ui="profile-arrival"] shreddit-loading'));
  await clock.tickAsync(175);
  assert.equal(retries, 1);
  assert.equal(doc.querySelector('[data-rt-ui="profile-arrival"]'), null);
  visit('/user/Other/');
  doc.querySelector('main').innerHTML = '<h1>Other</h1><shreddit-feed></shreddit-feed>';
  await clock.tickAsync(560);
  assert.equal(retries, 1, 'native content cancels the retry');
});

test('repairReplyInfo does not throw when parent is unknown and comment linkId is missing', async (t) => {
  const dom = new JSDOM('<!doctype html><main></main>', {
      url: 'https://www.reddit.com/user/Example/',
      runScripts: 'outside-only'
    }),
    W = dom.window,
    doc = W.document;
  for (const file of ['post-model.js', 'native-removal.js', 'feed-filters.js', 'post-discovery.js'])
    W.eval(withRuntime(fs.readFileSync('extension/' + file, 'utf8')));
  const discovery = new W.RTPostDiscovery.Discovery({
    observe: false,
    autoDiscover: false,
    readSettings: async () => ({ 'rt-settings-v1': { postDiscovery: true } })
  });
  t.after(() => {
    discovery.destroy();
    W.close();
  });
  await discovery.ready;
  const native = doc.createElement('shreddit-profile-comment');
  native.innerHTML = '<div id="poster-info-c1"></div>';
  assert.doesNotThrow(() => {
    discovery.repairReplyInfo(
      {
        kind: 'comment',
        fullname: 't1_c1',
        parentId: 't1_missing',
        author: 'Example'
      },
      native
    );
  });
  assert.equal(native.querySelector('#poster-info-c1').textContent, 'Example replied');
});
