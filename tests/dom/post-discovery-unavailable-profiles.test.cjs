const { stylePage } = require('../helpers/computed-style-pages.cjs');
const { withRuntime } = require('../helpers/runtime.cjs');
const { compactCss } = require('../helpers/css.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const {
  parkedState,
  nativeControls,
  raw,
  setup,
  comment,
  deletedPage,
  bannedPage,
  filtered
} = require('../helpers/post-discovery.cjs');

test('deleted desktop layout retains native navigation across tabs and labels loaded archive statistics', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    settings: { archiveDiscovery: true },
    archive: async (input) => ({ posts: input.kind === 'comment' ? [comment()] : [raw()], hasMore: false }),
    reddit: async (input) => {
      assert.equal(input.action, 'render-navigation');
      const target = W.document.getElementById(input.target);
      target.innerHTML =
        '<flex-left-nav-container id="left-sidebar-container"><a href="/">Home</a></flex-left-nav-container>';
      return { rendered: true };
    }
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  d.scan();
  await d.loadNavigation();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  const nav = d.profileNavigation,
    home = nav.querySelector('a');
  const observer = new W.MutationObserver(() => {});
  observer.observe(d.archiveShell.querySelector('aside'), { subtree: true, childList: true });
  d.scan();
  d.scan();
  assert.equal(observer.takeRecords().length, 0);
  observer.disconnect();
  assert.equal(nav.dataset.state, 'ready');
  assert.ok(d.archiveShell.classList.contains('grid-container'));
  assert.ok(d.archiveShell.querySelector('aside#right-sidebar-container'));
  assert.equal(d.archiveStats.posts.textContent, '1');
  assert.equal(d.archiveStats.comments.textContent, '1');
  assert.notEqual(d.archiveStats.oldest.textContent, '—');
  assert.match(d.archiveShell.querySelector('aside').textContent, /Partial archive coverage/);
  W.history.pushState({}, '', '/user/Example/comments/');
  d.scan();
  assert.equal(d.profileNavigation, nav);
  assert.equal(nav.querySelector('a'), home);
  assert.equal(nav.dataset.state, 'ready');
  assert.equal(W.document.querySelectorAll('#left-sidebar-container').length, 1);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(nav.isConnected, false);
  assert.equal(d.profileNavigation, null);
});
test('native navigation failures keep usable common links and provide an explicit retry', async (t) => {
  let fail = true;
  const { W, d } = setup(t, {
    reddit: async () => {
      if (fail) throw Error('Offline');
      return { rendered: true };
    }
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  d.scan();
  d.loadNavigation();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.profileNavigation.dataset.state, 'failed');
  assert.match(d.profileNavigation.textContent, /Home/);
  assert.match(d.profileNavigation.textContent, /Popular/);
  assert.ok(d.profileNavigation.querySelector('button'));
  assert.ok(d.host.isConnected);
  fail = false;
  d.profileNavigation.querySelector('button').click();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.profileNavigation.dataset.state, 'ready');
});
test('banned and suspended profiles use archive-only native feeds with the native unavailable-avatar icon', async (t) => {
  const requests = [];
  const { W, d, calls } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    settings: { archiveDiscovery: true },
    archive: async (input) => {
      requests.push(input.kind);
      return { posts: input.kind === 'comment' ? [comment()] : [raw()], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  const notice = bannedPage(W);
  d.scan();
  assert.equal(d.archiveOnly, true);
  assert.equal(d.accountState, 'banned');
  assert.equal(d.archiveShell.dataset.rtAccountState, 'banned');
  assert.equal(
    d.avatarPlaceholder.querySelector('img').src,
    'https://www.redditstatic.com/shreddit/assets/suspended-snoo.png'
  );
  assert.equal(d.avatarPlaceholder.textContent, '');
  assert.match(d.avatarPlaceholder.getAttribute('aria-label'), /Banned or suspended/);
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(requests, ['post', 'comment']);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 2);
  assert.ok([...d.renderedPosts].every((post) => post.status === 'unknown'));
  assert.equal(calls.length, 0);
  for (const [path, kind] of [
    ['/user/Example/submitted/', 'post'],
    ['/user/Example/comments/', 'comment']
  ]) {
    W.history.pushState({}, '', path);
    d.scan();
    await d.loadArchive();
    assert.equal(requests.at(-1), kind);
    assert.equal(d.accountState, 'banned');
  }
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(notice.hasAttribute('data-rt-archive-notice'), false);
  assert.equal(d.archiveShell, null);
  bannedPage(W, { title: 'This account has been suspended' });
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: true, archiveDiscovery: false } } }, 'local');
  assert.equal(d.archiveOnly, true);
  assert.equal(d.discover.disabled, true);
  assert.match(d.archiveEmpty.textContent, /Enable/);
});
test('banned notice guard handles nested parser insertion, replacement, overlays and opt-out restoration', async (t) => {
  const { W, d } = setup(t, { settings: { archiveDiscovery: true } });
  await d.ready;
  d.reset();
  W.document.body.innerHTML = '<shreddit-app></shreddit-app>';
  W.chrome = {
    runtime: { id: 'fixture', sendMessage: async () => ({ ok: true, settings: { postDiscovery: true } }) }
  };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  const notice = W.document.createElement('div');
  notice.id = 'shreddit-forbidden';
  notice.innerHTML =
    '<div><svg icon-name="ban-fill"></svg></div><div id="shreddit-forbidden-not_found"></div>';
  W.document.querySelector('shreddit-app').append(notice);
  await new Promise((r) => setImmediate(r));
  assert.equal(notice.isConnected, true);
  const title = W.document.createElement('h1');
  title.id = 'shreddit-forbidden-title';
  title.textContent = 'This account has been banned';
  notice.lastElementChild.append(title);
  await new Promise((r) => setImmediate(r));
  assert.equal(notice.isConnected, false);
  assert.equal(W.RTProfileNoticeGuard.unavailableNotice().state, 'banned');
  d.scan();
  const shell = d.archiveShell;
  assert.ok(shell.isConnected);
  const replacement = notice.cloneNode(true);
  W.document.querySelector('shreddit-app').append(replacement);
  await new Promise((r) => setImmediate(r));
  assert.equal(replacement.isConnected, false);
  W.history.pushState({}, '', '/r/example/comments/abc12/title/');
  d.scan();
  assert.equal(d.archiveShell, shell);
  assert.equal(notice.isConnected, false);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(notice.isConnected, true);
  assert.equal(replacement.isConnected, true);
  assert.equal(shell.isConnected, false);
});
test('generic forbidden pages and unsupported profile routes never become archived banned profiles', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  d.reset();
  const wrong = bannedPage(W, { title: 'Page not found' });
  W.chrome = {
    runtime: { id: 'fixture', sendMessage: async () => ({ ok: true, settings: { postDiscovery: true } }) }
  };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  d.scan();
  assert.equal(d.host, null);
  assert.equal(wrong.isConnected, true);
  assert.equal(W.RTProfileNoticeGuard.unavailableNotice(), null);
  const noIcon = bannedPage(W, { icon: 'warning-fill' });
  W.RTProfileNoticeGuard.refresh();
  d.scan();
  assert.equal(d.host, null);
  assert.equal(noIcon.isConnected, true);
  W.history.pushState({}, '', '/user/Example/saved/');
  const unsupported = bannedPage(W);
  W.RTProfileNoticeGuard.refresh();
  d.scan();
  assert.equal(d.host, null);
  assert.equal(unsupported.isConnected, true);
});

test('notifications preserve the active recovered profile until native navigation replaces it', async (t) => {
  const { W, d } = setup(t, { settings: { archiveDiscovery: true } });
  await d.ready;
  d.reset();
  const notice = bannedPage(W);
  W.chrome = {
    runtime: { id: 'fixture', sendMessage: async () => ({ ok: true, settings: { postDiscovery: true } }) }
  };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  d.scan();
  const shell = d.archiveShell,
    host = d.host;
  for (const path of ['/notifications', '/r/example/comments/abc12/title/', '/notifications']) {
    W.history.pushState({}, '', path);
    W.RTProfileNoticeGuard.refresh();
    d.scan();
    assert.equal(d.archiveShell, shell);
    assert.equal(d.host, host);
    assert.equal(notice.isConnected, false);
    assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-discovery'), true);
  }
  W.history.pushState({}, '', '/user/Example/submitted/');
  d.scan();
  assert.equal(d.host, host);
  W.history.pushState({}, '', '/notifications');
  W.document.body.innerHTML = '<main id="main-content">Native notifications</main>';
  W.RTProfileNoticeGuard.refresh();
  d.scan();
  assert.equal(d.host, null);
  assert.equal(notice.isConnected, false);
  assert.equal(W.document.documentElement.hasAttribute('data-rt-profile-discovery'), false);
});
test('archived deleted comments recover inside existing native cards with a right-side icon and reversible text', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    settings: { archiveDiscovery: true }
  });
  await d.ready;
  const p = W.RTPostModel.normalizeItem(comment(), { source: 'arctic-shift' });
  d.archived.set('t1_' + p.id, p);
  const native = W.document.createElement('shreddit-profile-comment');
  native.setAttribute('comment-id', p.fullname);
  native.innerHTML =
    '<div><div class="text-12 relative w-fit"><span>Example</span><faceplate-timeago></faceplate-timeago></div><div class="md" id="fixture-post-rtjson-content"><p>[deleted]</p></div><div>Native actions</div></div>';
  d.feed.replaceChildren(native);
  const body = native.querySelector('.md'),
    original = body.firstChild;
  d.render();
  assert.equal(body.textContent, p.body);
  assert.equal(d.nodes.get(p.fullname).hidden, true);
  assert.equal(native.querySelector('details'), null);
  const badge = native.querySelector('[data-rt-source]');
  assert.ok(badge);
  assert.equal(badge.parentElement, native.firstElementChild);
  assert.ok(badge.parentElement.classList.contains('rt-comment-source-host'));
  assert.match(badge.title, /Text recovered from Arctic Shift/);
  const observer = new W.MutationObserver(() => {});
  observer.observe(native, { childList: true, subtree: true });
  d.scan();
  d.scan();
  assert.equal(observer.takeRecords().length, 0);
  observer.disconnect();
  d.reset();
  assert.equal(body.firstChild, original);
  assert.equal(body.textContent, '[deleted]');
  assert.equal(native.querySelector('[data-rt-source]'), null);
});
test('native current comment text is preserved and unknown archive text is never invented', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const p = W.RTPostModel.normalizeItem(comment(), { source: 'arctic-shift' }),
    node = W.document.createElement('div');
  node.innerHTML =
    '<shreddit-profile-comment><div><div class="md">Current Reddit text</div></div></shreddit-profile-comment>';
  d.decorateNative(p, node);
  assert.equal(node.querySelector('.md').textContent, 'Current Reddit text');
  assert.equal(node.querySelector('details'), null);
  node.querySelector('.md').textContent = '[deleted]';
  d.decorateNative({ ...p, body: '[deleted]' }, node);
  assert.equal(node.querySelector('.md').textContent, '[deleted]');
  d.decorateNative({ ...p, spoiler: true }, node);
  assert.equal(node.querySelector('.md').textContent, '[deleted]');
});
test('archive fallback cards retain native community avatars and compact source icons without archive banners', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  for (const raw of [
    comment(),
    {
      id: 'fixture',
      author: 'Example',
      created_utc: 1700000000,
      subreddit: 'example',
      title: 'Post',
      selftext: 'Body'
    }
  ]) {
    const p = W.RTPostModel.normalizeItem(raw, { source: 'arctic-shift' }),
      node = d.card(p);
    d.renderArchivedNative(p, node);
    d.decorateNative(p, node);
    assert.ok(node.querySelector('[avatar] svg[icon-name="community-fill"]'));
    assert.equal(node.querySelectorAll('[data-rt-source]').length, 1);
    assert.equal(node.querySelector('details'), null);
    assert.equal(node.textContent.includes('Arctic Shift'), false);
  }
  const a = W.document.createElement('a');
  a.href = '/r/example/';
  a.innerHTML = '<img src="https://styles.redditmedia.com/fixture.png">';
  W.document.body.append(a);
  assert.equal(
    d.communityAvatar('example').querySelector('img').src,
    'https://styles.redditmedia.com/fixture.png'
  );
  const sample = W.document.createElement('shreddit-post');
  sample.setAttribute('subreddit-name', 'other');
  sample.innerHTML =
    '<span slot="credit-bar"><div><span avatar><img src="https://styles.redditmedia.com/community.png"></span><a href="https://www.reddit.com/r/other/">r/other</a></div></span>';
  W.document.body.append(sample);
  assert.equal(
    d.communityAvatar('OTHER').querySelector('img').src,
    'https://styles.redditmedia.com/community.png'
  );
});
test('native card avatars remain untouched and cannot replace the unavailable-profile header', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  d.reset();
  bannedPage(W);
  d.scan();
  assert.equal(
    d.avatarPlaceholder.querySelector('img').src,
    'https://www.redditstatic.com/shreddit/assets/suspended-snoo.png'
  );
  assert.equal(d.avatarSlot.querySelectorAll('img').length, 1);
  const post = W.RTPostModel.normalizePost(raw(), { source: 'arctic-shift' }),
    node = d.card(post);
  node.innerHTML =
    '<shreddit-post author="Example" icon="https://i.redd.it/foreign.png"><span slot="credit-bar"></span></shreddit-post>';
  d.decorateNative(post, node);
  assert.equal(d.avatarSlot.querySelectorAll('img').length, 1);
  assert.equal(d.avatarPlaceholder.hidden, false);
  node.querySelector('[slot="credit-bar"]').innerHTML =
    '<a href="/user/Example/"><span avatar><img src="https://i.redd.it/generic.png"></span>Example</a>';
  d.decorateNative(post, node);
  assert.equal(node.querySelector('[data-rt-author-avatar-replaced],[data-rt-author-avatar]'), null);
  assert.equal(node.querySelector('[avatar] img').src, 'https://i.redd.it/generic.png');
  const avatarPage = stylePage(
    t,
    fs.readFileSync('extension/post-discovery.css', 'utf8'),
    '<span class="rt-profile-avatar"><span hidden>x</span><img></span>'
  );
  assert.equal(avatarPage.style('.rt-profile-avatar > [hidden]').display, 'none');
  assert.equal(avatarPage.style('.rt-profile-avatar > img').width, '64px');
  assert.equal(avatarPage.style('.rt-profile-avatar > img').height, '64px');
});

test('user-profile post URLs preserve their underlying recovered profile', async (t) => {
  const { W, d } = setup(t, { settings: { archiveDiscovery: true } });
  await d.ready;
  d.reset();
  bannedPage(W);
  d.scan();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  const shell = d.archiveShell,
    host = d.host;
  W.history.pushState({}, '', '/user/Example/comments/abc12/title/');
  d.scan();
  assert.equal(d.archiveShell, shell);
  assert.equal(d.host, host);
  assert.equal(d.profileOverlay, true);
  W.history.pushState({}, '', '/user/Example/submitted/');
  d.scan();
  assert.equal(d.host, host);
  assert.equal(d.nodes.size, 1);
});
test("leaving a profile parks it with Reddit's retained feed and Back adopts it without re-rendering or scrolling", async (t) => {
  for (const away of ['/r/example/comments/extra/title/', '/r/example/', '/user/Other/']) {
    const { W, d } = setup(t, { reddit: async () => ({ posts: [raw('extra')], hasMore: false }) });
    await d.ready;
    await d.loadReddit();
    await new Promise((r) => setImmediate(r));
    W.RTThreadRestore = W.RTThreadRestore || {};
    const profile = W.document.querySelector('main'),
      feed = d.feed,
      extra = d.nodes.get('extra'),
      host = d.host;
    assert.equal(d.feedSlot(extra).parentElement, feed);
    const moves = [];
    W.scrollBy = (options) => moves.push(options);
    W.scrollTo = (options) => moves.push(options);
    W.history.pushState({}, '', away);
    W.document.body.innerHTML = away.startsWith('/user/')
      ? '<main id="main-content">' + nativeControls + '<shreddit-feed></shreddit-feed></main>'
      : '<main id="main-content"><shreddit-post id="t3_extra"></shreddit-post></main>';
    d.scan();
    assert.equal(d.parked.size, 1, away);
    assert.notEqual(d.host, host);
    assert.equal(extra.parentElement, feed, 'cards stay in the feed Reddit keeps for Back');
    assert.equal(feed.hasAttribute('data-rt-loading-owner'), true);
    W.history.pushState({}, '', '/user/Example/submitted/');
    W.document.body.replaceChildren(profile);
    d.scan();
    assert.equal(d.host, host);
    assert.equal(d.feed, feed);
    assert.equal(d.nodes.get('extra'), extra);
    assert.equal(extra.parentElement, feed);
    assert.equal(d.parked.size, away.startsWith('/user/') ? 1 : 0);
    assert.equal(moves.length, 0, "Reddit's own scroll restore stands");
    assert.equal(W.document.querySelectorAll('[data-rt-ui=posts]').length, 1);
  }
});
test('Back recovers a replacement native card when archive data and deletion proof were retained', async (t) => {
  const { W, d } = setup(t, {
    settings: { postDiscovery: true, archiveDiscovery: true, restoreDeletedContent: true },
    reddit: async () => ({ posts: [raw('native', { selftext: '', status: 'unknown' })], hasMore: false }),
    archive: async () => ({ posts: [raw('native', { selftext: 'Recovered original' })], hasMore: false })
  });
  await d.ready;
  const native = d.feed.querySelector('shreddit-post');
  native.innerHTML = '<p slot="text-body">[removed]</p>';
  await d.loadReddit();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.equal(native.querySelector('[slot="text-body"]').textContent, 'Recovered original');
  const profile = W.document.querySelector('main');
  W.history.pushState({}, '', '/r/example/comments/native/title/');
  W.document.body.innerHTML = '<main id="main-content"><shreddit-post id="t3_native"></shreddit-post></main>';
  d.scan();
  const replacement = native.cloneNode(false);
  replacement.innerHTML = '<p slot="text-body">[removed]</p>';
  native.replaceWith(replacement);
  W.history.pushState({}, '', '/user/Example/submitted/');
  W.document.body.replaceChildren(profile);
  d.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(replacement.querySelector('[slot="text-body"]').textContent, 'Recovered original');
  assert.equal(d.nodes.get('native').hidden, true);
  const observer = new W.MutationObserver(() => {});
  observer.observe(replacement, { childList: true, subtree: true });
  d.deduplicate();
  d.deduplicate();
  assert.equal(observer.takeRecords().length, 0);
  observer.disconnect();
});
test('virtualized saved cards restore recovered title, media and created body reversibly', async (t) => {
  const { W, d } = setup(t, {
    settings: { postDiscovery: true, archiveDiscovery: true, restoreDeletedContent: true },
    reddit: async () => ({
      posts: [raw('old12', { selftext: '[removed]', title: '[removed]' })],
      hasMore: false
    }),
    archive: async () => ({
      posts: [
        raw('old12', {
          title: 'Original title',
          selftext: 'Original text',
          url: 'https://i.redd.it/example.png'
        })
      ],
      hasMore: false
    }),
    nativeRender: async (post, node) => {
      node.innerHTML =
        '<shreddit-post id="' +
        post.fullname +
        '" item-state="removed"><span slot="credit-bar"></span><a slot="title"><b>[removed]</b></a></shreddit-post>';
    }
  });
  await d.ready;
  await d.loadReddit();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get('old12'),
    native = card.querySelector('shreddit-post');
  assert.equal(native.querySelector('[slot="title"]').textContent, 'Original title');
  assert.ok(native.querySelector('.rt-archived-media'));
  assert.match(native.textContent, /Original text/);
  const slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  card.replaceWith(slot);
  d.trackVirtualization([{ target: d.feed, addedNodes: [slot], removedNodes: [card] }]);
  const profile = W.document.querySelector('main');
  W.history.pushState({}, '', '/r/example/comments/old12/title/');
  W.document.body.innerHTML = '<main id="main-content"><shreddit-post id="t3_old12"></shreddit-post></main>';
  d.scan();
  W.history.pushState({}, '', '/user/Example/submitted/');
  W.document.body.replaceChildren(profile);
  d.scan();
  await new Promise((r) => setImmediate(r));
  const restored = d.nodes.get('old12'),
    shown = restored.querySelector('shreddit-post');
  assert.equal(shown.querySelector('[slot="title"]').textContent, 'Original title');
  assert.ok(shown.querySelector('.rt-archived-media'));
  assert.match(shown.textContent, /Original text/);
  const observer = new W.MutationObserver(() => {});
  observer.observe(restored, { childList: true, subtree: true });
  d.deduplicate();
  d.deduplicate();
  assert.equal(observer.takeRecords().length, 0);
  observer.disconnect();
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(shown.querySelector('[slot="title"]').innerHTML, '<b>[removed]</b>');
  assert.equal(shown.querySelector('.rt-archived-media'), null);
  assert.equal(shown.querySelector('[slot="text-body"]'), null);
});
test('Back reapplies recovered text to retained and virtualized profile cards', async (t) => {
  for (const virtualized of [false, true]) {
    let renders = 0;
    const { W, d } = setup(t, {
      settings: { postDiscovery: true, archiveDiscovery: true, restoreDeletedContent: true },
      reddit: async () => ({ posts: [raw('old12', { selftext: '[removed]' })], hasMore: false }),
      archive: async () => ({ posts: [raw('old12', { selftext: 'Recovered original' })], hasMore: false }),
      nativeRender: async (post, node) => {
        renders++;
        node.innerHTML =
          '<shreddit-post id="' +
          post.fullname +
          '"><span slot="credit-bar"></span><p slot="text-body">[removed]</p></shreddit-post>';
      }
    });
    await d.ready;
    await d.loadReddit();
    await d.loadArchive();
    await new Promise((r) => setImmediate(r));
    const card = d.nodes.get('old12');
    assert.equal(card.querySelector('[slot="text-body"]').textContent, 'Recovered original');
    let slot = null;
    if (virtualized) {
      slot = W.document.createElement('div');
      slot.className = 'virtualized-placeholder';
      card.replaceWith(slot);
      d.trackVirtualization([{ target: d.feed, addedNodes: [slot], removedNodes: [card] }]);
    }
    const profile = W.document.querySelector('main');
    W.history.pushState({}, '', '/r/example/comments/old12/title/');
    W.document.body.innerHTML =
      '<main id="main-content"><shreddit-post id="t3_old12"></shreddit-post></main>';
    d.scan();
    W.history.pushState({}, '', '/user/Example/submitted/');
    W.document.body.replaceChildren(profile);
    d.scan();
    await new Promise((r) => setImmediate(r));
    const restored = d.nodes.get('old12');
    assert.equal(restored.querySelector('[slot="text-body"]').textContent, 'Recovered original');
    assert.equal(renders, 1);
    assert.equal(
      [...d.feed.children].filter(
        (n) =>
          !n.hidden && (n.matches('.rt-native-card') || d.virtualNodes.get(n)?.matches?.('.rt-native-card'))
      ).length,
      1,
      'the card or its virtualization slot is in the feed'
    );
    const observer = new W.MutationObserver(() => {});
    observer.observe(restored, { childList: true, subtree: true });
    d.deduplicate();
    d.deduplicate();
    assert.equal(observer.takeRecords().length, 0);
    observer.disconnect();
    // Scrolling back to it, Reddit's virtualizer swaps the card in again.
    if (slot) {
      slot.replaceWith(restored);
      d.trackVirtualization([{ target: d.feed, addedNodes: [restored], removedNodes: [slot] }]);
    }
    d.reset();
    assert.equal(restored.querySelector('[slot="text-body"]').textContent, '[removed]');
  }
});
test('Back restores loaded pages and rendered cards when Reddit reconnects a cached unavailable-profile view', async (t) => {
  let requests = 0,
    renders = 0;
  const { W, d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async (input) => {
      requests++;
      return {
        posts: [raw(input.before ? 'older' : 'first')],
        before: input.before ? 1600000000 : 1700000000,
        hasMore: !input.before
      };
    },
    nativeRender: async (post, node) => {
      renders++;
      node.innerHTML =
        '<faceplate-partial><shreddit-post id="' +
        post.fullname +
        '"><span slot="credit-bar"><span></span></span><div slot="text-body">Rendered native text</div></shreddit-post><script>/* synthetic already-executed module */</script></faceplate-partial>';
    }
  });
  await d.ready;
  d.reset();
  const notice = bannedPage(W),
    nativeView = W.document.querySelector('shreddit-app');
  W.chrome = {
    runtime: { id: 'fixture', sendMessage: async () => ({ ok: true, settings: { postDiscovery: true } }) }
  };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  d.scan();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  await d.loadMore();
  await new Promise((r) => setImmediate(r));
  assert.equal(renders, 2);
  assert.equal(requests, 2);
  const keys = [...d.nodes.keys()];
  W.history.pushState({}, '', '/user/Example/comments/first/title/');
  W.document.body.innerHTML = '<main id="main-content"><shreddit-post id="t3_first"></shreddit-post></main>';
  W.RTProfileNoticeGuard.refresh();
  d.scan();
  assert.equal(nativeView.querySelector('#shreddit-forbidden'), notice);
  assert.equal(notice.isConnected, false);
  assert.ok(d.parked.size);
  W.history.pushState({}, '', '/user/Example/submitted/');
  W.document.body.replaceChildren(nativeView);
  W.RTProfileNoticeGuard.refresh();
  d.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.archiveOnly, true);
  assert.equal(d.nodes.size, 2);
  assert.deepEqual([...d.nodes.keys()], keys);
  assert.ok(
    [...d.nodes.values()].every((node) => node.dataset.rtNativeState === 'ready' && node.isConnected)
  );
  assert.equal(d.beforeByKind.post, 1600000000);
  assert.equal(d.pages, 2);
  assert.equal(d.moreArchive, false);
  assert.equal(requests, 2);
  assert.equal(renders, 2);
  assert.equal(notice.isConnected, false);
  assert.equal(d.feed.querySelectorAll('[data-rt-source]').length, 2);
  assert.ok(
    [...d.nodes.values()].every((node) =>
      node.querySelector('shreddit-post')?.textContent.includes('Rendered native text')
    ),
    'saved rendered cards come back as they were'
  );
});
test('parked profile views are bounded and torn down when evicted, on account change and on preference changes', async (t) => {
  let who = 'Example';
  const { W, d } = setup(t, {
    reddit: async () => ({ posts: [raw('extra', { author: who })], hasMore: false })
  });
  await d.ready;
  let owner = 'account-a';
  W.RCSDirectory = { getOwner: () => owner };
  const views = [];
  for (let i = 0; i < 6; i++) {
    who = 'User' + i;
    W.history.pushState({}, '', '/user/User' + i + '/');
    W.document.body.innerHTML =
      '<main id="main-content">' +
      nativeControls +
      '<shreddit-feed><shreddit-post id="t3_native"></shreddit-post></shreddit-feed></main>';
    d.scan();
    await d.loadReddit();
    await new Promise((r) => setImmediate(r));
    views.push({ feed: d.feed, card: d.nodes.get('extra') });
  }
  W.history.pushState({}, '', '/r/example/');
  W.document.body.innerHTML = '<main id="main-content"></main>';
  d.scan();
  assert.equal(d.parked.size, 4);
  assert.equal(
    views[0].card.isConnected && views[0].feed.contains(views[0].card),
    false,
    'an evicted view is torn down, not left with orphaned cards'
  );
  assert.equal(views[0].feed.hasAttribute('data-rt-loading-owner'), false);
  assert.equal(views[5].feed.contains(views[5].card), true);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(d.parked.size, 0);
  assert.equal(views[5].feed.contains(views[5].card), false);
  assert.equal(views[5].feed.hasAttribute('data-rt-loading-owner'), false);
});
test('community fallback cards use community identity while profile-hosted posts use the profile identity', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  for (const [state, url] of [
    ['banned', 'https://www.redditstatic.com/shreddit/assets/suspended-snoo.png'],
    ['deleted', 'https://www.redditstatic.com/shreddit/assets/suspended-snoo.png']
  ]) {
    d.reset();
    if (state === 'banned') bannedPage(W);
    else deletedPage(W);
    d.scan();
    const header = d.avatarPlaceholder.querySelector('img');
    assert.equal(header.src, url);
    assert.equal(header.width, 64);
    assert.equal(header.height, 64);
    for (const raw of [
      comment(),
      {
        id: 'post',
        author: 'Example',
        created_utc: 1700000000,
        title: 'Post',
        selftext: 'Body',
        subreddit: 'example'
      }
    ]) {
      const p = W.RTPostModel.normalizeItem(raw, { source: 'arctic-shift' }),
        node = d.card(p);
      d.renderArchivedNative(p, node);
      d.decorateNative(p, node);
      d.decorateNative(p, node);
      assert.equal(node.querySelectorAll('[avatar]').length, 1);
      assert.ok(node.querySelector('[avatar] [icon-name="community-fill"]'));
      assert.equal(node.querySelector('[avatar] img'), null);
      assert.equal(node.querySelector('[data-rt-author-avatar],[is-author-deleted]'), null);
    }
    const post = W.RTPostModel.normalizePost(
        {
          id: 'ownpost',
          author: 'Example',
          created_utc: 1700000000,
          title: 'Own profile post',
          subreddit: 'u_Example'
        },
        { source: 'arctic-shift' }
      ),
      node = d.card(post);
    d.renderArchivedNative(post, node);
    d.decorateNative(post, node);
    const credit = node.querySelector('[slot="credit-bar"]');
    assert.equal(credit.querySelector('a').getAttribute('href'), '/user/Example/');
    assert.match(credit.textContent, /u\/Example/);
    assert.equal(credit.textContent.includes('r/u_'), false);
    assert.equal(
      credit.querySelector('img').src,
      'https://www.redditstatic.com/shreddit/assets/snoovatar-back-64x64px.png'
    );
    assert.ok(credit.querySelector('img').classList.contains('rt-avatar-deleted'));
    assert.equal(credit.querySelector('img').width, 24);
    assert.equal(node.querySelector('shreddit-post').getAttribute('subreddit-prefixed-name'), 'u_Example');
    const foreign = d.card(post);
    d.renderArchivedNative({ ...post, subreddit: 'u_Other' }, foreign);
    assert.equal(
      foreign.querySelector('[avatar] img').src,
      'https://www.redditstatic.com/avatars/defaults/v2/avatar_default_0.png'
    );
  }
});
test('profile loading delegates to Reddit’s page loader without a second custom halo', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const loader = d.loading.querySelector('shreddit-feed-page-loading');
  assert.ok(loader);
  assert.equal(loader.getAttribute('page-type'), 'profile_posts');
  assert.equal(loader.querySelector('shreddit-loading,faceplate-shimmer'), null);
  for (let i = 0; i < 3; i++) {
    const card = d.card(W.RTPostModel.normalizePost(raw('item' + i)));
    d.feed.append(card);
    assert.equal(card.querySelector('shreddit-loading,shreddit-logo,faceplate-progress'), null);
    assert.equal(card.querySelectorAll('faceplate-shimmer').length, 3);
  }
  assert.equal(W.document.querySelectorAll('shreddit-loading').length, 0);
});

test('decorating Reddit-rendered community and profile posts preserves their native identity nodes', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  d.reset();
  bannedPage(W);
  d.scan();
  for (const subreddit of ['example', 'u_Example']) {
    const post = W.RTPostModel.normalizePost(raw('nativepost', { subreddit }), { source: 'arctic-shift' }),
      node = d.card(post);
    node.innerHTML =
      '<shreddit-post><span slot="credit-bar"><span><a href="/r/example/"><span avatar><img src="https://styles.redditmedia.com/native.png"></span>Native identity</a></span><span><shreddit-post-overflow-menu></shreddit-post-overflow-menu></span></span><div slot="text-body">Current body</div></shreddit-post>';
    const identity = node.querySelector('a'),
      image = identity.querySelector('img'),
      before = identity.outerHTML;
    d.decorateNative(post, node);
    d.decorateNative(post, node);
    assert.equal(identity.outerHTML, before);
    assert.equal(node.querySelector('[avatar] img'), image);
    assert.equal(node.querySelectorAll('[avatar]').length, 1);
    assert.equal(node.querySelectorAll('[data-rt-source]').length, 1);
    assert.equal(node.querySelector('[slot="text-body"]').textContent, 'Current body');
  }
});

test('reply context joins cached parents first and batches unique missing parents with link verification', async (t) => {
  const parent = (id, author, linkId = 'abc12') => ({
      ...comment(),
      id,
      fullname: 't1_' + id,
      author,
      link_id: 't3_' + linkId
    }),
    requests = [];
  const { W, d } = setup(t, {
    reddit: async (input) => {
      requests.push(input);
      return { posts: [parent('parent', 'Recipient'), parent('wrong', 'Unrelated', 'otherpost')] };
    }
  });
  await d.ready;
  const makeReply = (id, parentId) =>
    W.RTPostModel.normalizeComment(
      { ...comment(), id, fullname: 't1_' + id, parent_id: parentId },
      { source: 'arctic-shift' }
    );
  const children = [
    makeReply('first', 't1_parent'),
    makeReply('second', 't1_parent'),
    makeReply('third', 't1_cached'),
    makeReply('fourth', 't1_wrong')
  ];
  d.archived.set(
    't1_cached',
    W.RTPostModel.normalizeComment(parent('cached', 'SavedRecipient'), { source: 'arctic-shift' })
  );
  for (const post of children) {
    const node = d.card(post);
    d.nodes.set(post.fullname, node);
    d.renderArchivedNative(post, node);
    d.decorateNative(post, node);
  }
  await d.enrichReplyContexts(children);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].action, 'info');
  assert.equal(requests[0].kind, 'comment');
  assert.deepEqual(Array.from(requests[0].ids), ['t1_parent', 't1_wrong']);
  assert.match(
    d.nodes.get('t1_first').querySelector('[id^=poster-info]').textContent,
    /Example replied to Recipient/
  );
  assert.equal(
    d.nodes.get('t1_first').querySelector('[id^=poster-info] a:last-child').getAttribute('href'),
    '/user/Recipient/'
  );
  assert.match(d.nodes.get('t1_third').textContent, /replied to SavedRecipient/);
  assert.equal(d.nodes.get('t1_fourth').textContent.includes('Unrelated'), false);
  assert.match(d.nodes.get('t1_fourth').textContent, /Example replied/);
  await d.enrichReplyContexts(children);
  assert.equal(requests.length, 1);
});
test('native complete reply metadata is untouched and needs no lookup; empty metadata is repaired and restored', async (t) => {
  const { W, d, calls } = setup(t);
  await d.ready;
  const post = W.RTPostModel.normalizeComment(
      { ...comment(), parent_id: 't1_parent' },
      { source: 'arctic-shift' }
    ),
    node = d.card(post);
  node.innerHTML =
    '<shreddit-profile-comment><div><span id="poster-info-fixture"><a href="/user/Example/">Example</a> replied to <a href="/user/NativeRecipient/">NativeRecipient</a></span></div></shreddit-profile-comment>';
  d.nodes.set(post.fullname, node);
  const info = node.querySelector('[id^=poster-info]'),
    before = info.innerHTML;
  d.decorateNative(post, node);
  await d.enrichReplyContexts([post]);
  assert.equal(info.innerHTML, before);
  assert.equal(calls.length, 0);
  info.replaceChildren();
  d.replyAuthors.set('t1_parent', { author: 'Recipient', linkId: post.linkId });
  d.decorateNative(post, node);
  assert.match(info.textContent, /Example replied to Recipient/);
  d.restoreRecoveredBodies();
  assert.equal(info.childNodes.length, 0);
});
test('reply metadata failures and stale responses never invent recipients or mutate a later profile', async (t) => {
  let resolve;
  const { W, d } = setup(t, { reddit: () => new Promise((r) => (resolve = r)) });
  await d.ready;
  const post = W.RTPostModel.normalizeComment(
      { ...comment(), parent_id: 't1_parent' },
      { source: 'arctic-shift' }
    ),
    node = d.card(post);
  d.nodes.set(post.fullname, node);
  d.renderArchivedNative(post, node);
  d.decorateNative(post, node);
  let current = true;
  const pending = d.enrichReplyContexts([post], () => current);
  current = false;
  resolve({ posts: [{ ...comment(), id: 'parent', fullname: 't1_parent', author: 'WrongRecipient' }] });
  await pending;
  assert.equal(d.replyAuthors.has('t1_parent'), false);
  assert.equal(node.textContent.includes('WrongRecipient'), false);
  d.reddit = async () => {
    throw Error('metadata unavailable');
  };
  await d.enrichReplyContexts([post]);
  assert.match(node.textContent, /Example replied/);
  assert.equal(node.textContent.includes('replied to'), false);
});
test('recovered profile loading publishes a ready prefix in order and loads the next group at the feed tail', async (t) => {
  const releases = [],
    started = [],
    observed = [];
  let observer;
  const { W, d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async () => ({
      posts: Array.from({ length: 51 }, (_, i) => raw('batch' + i, { created_utc: 1700000000 - i })),
      hasMore: false
    }),
    nativeRender: async (post, node) => {
      started.push(post.id);
      await new Promise((r) => releases.push(r));
      node.innerHTML =
        '<shreddit-post id="' +
        post.fullname +
        '"><span slot="credit-bar">Native community</span></shreddit-post>';
    }
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  W.IntersectionObserver = class {
    constructor(callback) {
      observer = callback;
    }
    observe(node) {
      observed.push(node);
    }
    disconnect() {}
  };
  d.scan();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.batchedProfile, true);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 0);
  assert.equal(d.feed.querySelectorAll('shreddit-feed-page-loading').length, 1);
  assert.equal(d.feed.querySelector('shreddit-loading,.rt-native-placeholder'), null);
  assert.equal(d.loading.slot, 'load-after');
  assert.equal(d.loading.hidden, false);
  assert.equal(d.archiveEmpty.hidden, true);
  assert.equal(observed[0], d.loading);
  for (let i = 0; i < 25; i++) {
    assert.equal(releases.length, Math.min(2, 25 - i));
    releases.shift()();
    await new Promise((r) => setImmediate(r));
    assert.equal(d.feed.querySelectorAll('.rt-native-card').length, i + 1);
  }
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 25);
  assert.equal(started.length, 25);
  const original = d.nodes.get('batch0').firstChild;
  observer([{ target: d.loading, isIntersecting: true }]);
  await new Promise((r) => setImmediate(r));
  assert.equal(started.length, 27);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 25);
  // Move the tail outside the prefetch area before the second group completes.
  d.loading.getBoundingClientRect = () => ({ top: 5000, bottom: 5192 });
  observer([{ target: d.loading, isIntersecting: false }]);
  for (let i = 0; i < 25; i++) {
    releases.shift()();
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 50);
  assert.equal(started.length, 50);
  assert.equal(d.nodes.get('batch0').firstChild, original);
  assert.equal(d.loading.hidden, false);
  d.advanceProfileBatch(true);
  await new Promise((r) => setImmediate(r));
  releases.shift()();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 51);
  assert.equal(d.loading.hidden, true);
  assert.equal(d.more.hidden, true);
});
test('batch reveal preserves visible cards on failed metadata and cancels cleanly on settings changes', async (t) => {
  let release;
  const { W, d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async () => ({ posts: [{ ...comment(), parent_id: 't1_missing' }], hasMore: false }),
    reddit: async () => {
      throw Error('metadata unavailable');
    },
    nativeRender: async (post, node) => {
      await new Promise((r) => (release = r));
      node.innerHTML =
        '<shreddit-profile-comment comment-id="' +
        post.fullname +
        '"><span id="poster-info-fixture"></span></shreddit-profile-comment>';
    }
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  d.scan();
  await d.loadArchive();
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 1);
  assert.match(d.feed.textContent, /Example replied/);
  assert.equal(d.loading.hidden, true);
  d.reset();
  d.scan();
  await d.loadArchive();
  const old = d.activeProfileBatch;
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.host, null);
  assert.equal(d.activeProfileBatch, null);
  assert.equal(old.nodes[0].isConnected, false);
});

test('profile continuation fetches the next bounded archive page only after staged cards are consumed', async (t) => {
  let observed,
    requests = 0;
  const { W, d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async (input) => {
      requests++;
      return {
        posts: [
          raw(input.before ? 'second' : 'first', { created_utc: input.before ? 1699999990 : 1700000000 })
        ],
        before: 1699999995,
        hasMore: !input.before
      };
    }
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  W.IntersectionObserver = class {
    constructor(callback) {
      observed = callback;
    }
    observe() {}
    disconnect() {}
  };
  d.scan();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.equal(requests, 1);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 1);
  assert.equal(d.loading.hidden, false);
  observed([{ target: d.loading, isIntersecting: true }]);
  await new Promise((r) => setImmediate(r));
  assert.equal(requests, 2);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 2);
  assert.equal(d.loading.hidden, true);
  observed([{ target: d.loading, isIntersecting: true }]);
  await new Promise((r) => setImmediate(r));
  assert.equal(requests, 2);
});
test('near-tail source reads overlap hydration but stop at a bounded unpublished buffer', async (t) => {
  let observer;
  const releases = [],
    requests = [];
  const { W, d } = setup(t, {
    reddit: async (input) => {
      requests.push(input);
      return {
        posts: Array.from({ length: 25 }, (_, i) =>
          raw('page' + requests.length + 'c' + i, { created_utc: 1700000000 - requests.length * 25 - i })
        ),
        after: 'next' + requests.length,
        hasMore: true
      };
    },
    nativeRender: async (post, node) => {
      await new Promise((resolve) => releases.push(resolve));
      node.innerHTML = '<shreddit-post id="' + post.fullname + '"></shreddit-post>';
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
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 1);
  d.loading.getBoundingClientRect = () => ({ top: W.innerHeight * 2, bottom: W.innerHeight * 2 + 192 });
  observer([{ target: d.loading, isIntersecting: true }]);
  assert.equal(requests.length, 1, 'a full buffered page is not fetched past');
  releases.shift()();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 2, 'one next page overlaps the remaining card requests');
  assert.equal(requests[1].after, 'next1');
  assert.equal(d.publishedCards.size, 1);
  assert.equal(d.nodes.size, 50);
  for (let i = 0; i < 5; i++) d.updateProfileLoading();
  assert.equal(requests.length, 2);
  d.loading.getBoundingClientRect = () => ({ top: 5000, bottom: 5192 });
  observer([{ target: d.loading, isIntersecting: false }]);
  d.reset();
  while (releases.length) releases.shift()();
});
test('partial progress resumes from ready cards on Back and does not replay completed renders', async (t) => {
  let releases = [],
    renders = 0;
  const { W, d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async () => ({
      posts: Array.from({ length: 3 }, (_, i) => raw('rest' + i, { created_utc: 1700000000 - i })),
      hasMore: false
    }),
    nativeRender: async (post, node) => {
      renders++;
      await new Promise((r) => releases.push(r));
      node.innerHTML =
        '<shreddit-post id="' + post.fullname + '"><span slot="credit-bar"></span></shreddit-post>';
    }
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  d.scan();
  await d.loadArchive();
  releases.shift()();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 1);
  const view = W.document.querySelector('shreddit-app') || W.document.body.firstElementChild,
    started = renders,
    key = W.location.pathname,
    batch = d.nativeBatch;
  // Leave while renders are pending; their late results are ignored.
  W.history.pushState({}, '', '/user/Example/comments/rest0/title/');
  W.document.body.innerHTML = '<main id="main-content"><shreddit-post id="t3_rest0"></shreddit-post></main>';
  d.scan();
  assert.equal(d.parked.size, 1);
  const state = [...d.parked.values()][0];
  assert.equal(state.nativeBatch, null);
  assert.equal(state.batchObserver, null);
  assert.equal(state.recoveryObserver, null);
  assert.equal(batch.requests.size, 0);
  while (releases.length) releases.shift()();
  await new Promise((r) => setImmediate(r));
  W.history.pushState({}, '', key);
  W.document.body.replaceChildren(view);
  d.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length >= 1, true);
  while (releases.length) {
    releases.shift()();
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(renders, started + 2, 'only the two cards cut off by leaving render again');
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 3);
  assert.equal(d.loading.hidden, true);
});

test('blocked native parent lookup falls back to one opt-in archive batch without replacing valid native metadata', async (t) => {
  const archiveCalls = [];
  const { W, d } = setup(t, {
    settings: { archiveDiscovery: true },
    reddit: async () => {
      throw Error('Reddit HTTP 403');
    },
    archive: async (input) => {
      archiveCalls.push(input);
      return { posts: [{ ...comment(), id: 'parent', fullname: 't1_parent', author: 'ArchivedRecipient' }] };
    }
  });
  await d.ready;
  const posts = ['first', 'second'].map((id) =>
    W.RTPostModel.normalizeComment(
      { ...comment(), id, fullname: 't1_' + id, parent_id: 't1_parent' },
      { source: 'arctic-shift' }
    )
  );
  for (const p of posts) {
    const node = d.card(p);
    d.nodes.set(p.fullname, node);
    d.renderArchivedNative(p, node);
    d.decorateNative(p, node);
  }
  await d.enrichReplyContexts(posts);
  assert.equal(archiveCalls.length, 1);
  assert.equal(archiveCalls[0].action, 'archive-parents');
  assert.deepEqual(Array.from(archiveCalls[0].children), ['first', 'second']);
  assert.match(d.nodes.get('t1_first').textContent, /Example replied to ArchivedRecipient/);
  await d.enrichReplyContexts(posts);
  assert.equal(archiveCalls.length, 1);
  const noArchive = setup(t, {
    reddit: async () => {
      throw Error('metadata unavailable');
    },
    archive: async () => {
      throw Error('must not call archive');
    }
  });
  await noArchive.d.ready;
  await noArchive.d.enrichReplyContexts(posts);
  assert.equal(noArchive.d.replyArchiveChecked.size, 0);
});

test('feed options dropdown adds native activity choices and filters between all, hidden and deleted', async (t) => {
  const { W, d } = setup(t, {
    reddit: async () => ({
      posts: [raw('live1', { selftext: 'Normal post' }), raw('live2', { selftext: '[deleted]' })],
      hasMore: false
    })
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const dropdown = W.document.querySelector('main rpl-dropdown');
  assert.ok(dropdown);
  const items = dropdown.querySelectorAll('rpl-menu-item[data-rt-activity-filter]');
  assert.equal(items.length, 3);
  const [allItem, hiddenItem, deletedItem] = items;
  assert.equal(allItem.getAttribute('aria-current'), 'true');
  assert.equal(d.nodes.get('live1').hidden, false);
  deletedItem.click();
  assert.equal(d.activityFilter, 'deleted');
  assert.equal(deletedItem.getAttribute('aria-current'), 'true');
  assert.equal(d.nodes.get('live1').hidden, true);
  assert.equal(d.nodes.get('live2').hidden, false);
  allItem.click();
  assert.equal(d.activityFilter, 'all');
  assert.equal(allItem.getAttribute('aria-current'), 'true');
  assert.equal(d.nodes.get('live1').hidden, false);
  assert.equal(d.nodes.get('live2').hidden, false);
});

test('duplicate native feed loading indicators suppress the extension loading halo', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const nativeLoader = W.document.createElement('shreddit-loading');
  d.feed.append(nativeLoader);
  assert.equal(d.nativeFeedLoading(), true);
});

test('profile Overview searches start together under existing provider budgets', async (t) => {
  const releases = [],
    requests = [];
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    reddit: (input) => {
      requests.push(input.kind);
      return new Promise((r) =>
        releases.push(() => r({ posts: input.kind === 'post' ? [raw()] : [comment()], hasMore: false }))
      );
    }
  });
  await d.ready;
  const loading = d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(requests, ['post', 'comment']);
  assert.equal(releases.length, 2);
  releases[1]();
  releases[0]();
  await loading;
  assert.equal(d.live.size, 2);
  assert.equal(d.pages, 3);
});
test('public comments missing from signed-in search appear in both Comments and Overview', async (t) => {
  for (const path of ['comments/', '']) {
    const missing = { ...comment(), subreddit: 'TheLaptopGuide' };
    const { d, calls } = setup(t, {
      url: 'https://www.reddit.com/user/Example/' + path,
      reddit: async (input) => ({ posts: input.kind === 'post' ? [raw()] : [], hasMore: false }),
      publicReddit: async () => ({ posts: [missing], hasMore: false })
    });
    await d.ready;
    await d.loadReddit();
    await new Promise((r) => setImmediate(r));
    const node = d.nodes.get(missing.fullname);
    assert.ok(node);
    assert.equal(node.parentElement, d.feed);
    assert.equal(node.hidden, false);
    assert.equal(d.commentOrigins.get(missing.fullname), 'public');
    assert.deepEqual(
      calls.filter((c) => c.kind === 'comment').map((c) => c.stream),
      ['authenticated', 'public']
    );
    assert.equal(d.renderedPosts.find((p) => p.fullname === missing.fullname).subreddit, 'TheLaptopGuide');
  }
});
test('comment sources retain independent cursors and deduplicate with signed-in text preferred in either arrival order', async (t) => {
  for (const slow of ['authenticated', 'public']) {
    let release;
    const { d, calls } = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/',
      reddit: async (input) => {
        if (!input.after && slow === 'authenticated') await new Promise((r) => (release = r));
        return {
          posts: [{ ...comment(), body: 'Authenticated text' }],
          after: input.after ? null : 'auth-next',
          hasMore: !input.after
        };
      },
      publicReddit: async (input) => {
        if (!input.after && slow === 'public') await new Promise((r) => (release = r));
        return {
          posts: [
            { ...comment(), body: 'Public text', over_18: true },
            { ...comment(), id: 'unique', fullname: 't1_unique', body: 'Public-only text' }
          ],
          after: input.after ? null : 'public-next',
          hasMore: !input.after
        };
      }
    });
    await d.ready;
    const loading = d.loadReddit();
    await new Promise((r) => setImmediate(r));
    release();
    await loading;
    await new Promise((r) => setImmediate(r));
    assert.equal(d.live.size, 2);
    assert.equal(d.live.get(comment().fullname).body, 'Authenticated text');
    assert.equal(d.live.get(comment().fullname).over18, true);
    assert.equal(d.commentOrigins.get(comment().fullname), 'authenticated');
    const card = d.nodes.get('t1_unique');
    await d.loadMore();
    await new Promise((r) => setImmediate(r));
    assert.equal(calls.find((c) => c.stream === 'authenticated' && c.after).after, 'auth-next');
    assert.equal(calls.find((c) => c.stream === 'public' && c.after).after, 'public-next');
    assert.equal(d.moreReddit, false);
    assert.equal(d.nodes.get('t1_unique'), card);
    assert.equal(d.nodes.size, 2);
  }
});
test('a failed comment source keeps the other source visible and pageable until its cursor ends', async (t) => {
  for (const failed of ['authenticated', 'public']) {
    const requests = [],
      provider = (stream) => async (input) => {
        requests.push({ stream, after: input.after });
        if (stream === failed) throw Error('Source unavailable');
        return {
          posts: [
            {
              ...comment(),
              id: input.after ? 'second' : 'first',
              fullname: input.after ? 't1_second' : 't1_first'
            }
          ],
          after: input.after ? null : stream + '-next',
          hasMore: !input.after
        };
      };
    const { d } = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/',
      reddit: provider('authenticated'),
      publicReddit: provider('public')
    });
    await d.ready;
    await d.loadReddit();
    await new Promise((r) => setImmediate(r));
    assert.equal(d.nodes.get('t1_first').hidden, false);
    assert.equal(d.moreReddit, true);
    assert.equal(d.batchAutoPaused, false);
    assert.equal(d.primaryFailure(), false);
    await d.loadMore();
    await new Promise((r) => setImmediate(r));
    assert.equal(d.nodes.get('t1_second').hidden, false);
    assert.equal(requests.filter((r) => r.stream === failed).length, 1);
    assert.equal(d.moreReddit, false);
    assert.ok(d.sourceErrors[failed === 'public' ? 'comment-public' : 'comment']);
  }
});
test('a fast public Overview source waits for the shared ordering boundary and late reads cannot enter another profile', async (t) => {
  const releases = [];
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    reddit: () => new Promise((r) => releases.push(r)),
    publicReddit: async () => ({ posts: [comment()], hasMore: false })
  });
  await d.ready;
  const pending = d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.busy, true);
  assert.equal(d.nodes.get(comment().fullname).hidden, true);
  assert.equal(d.nodes.get(comment().fullname).parentElement, d.results);
  W.history.pushState({}, '', '/user/Other/comments/');
  d.scan();
  for (const release of releases) release({ posts: [raw()], hasMore: false });
  await pending;
  assert.equal(d.context.username, 'Other');
  assert.equal(d.live.size, 0);
  assert.equal(d.commentOrigins.size, 0);
});
test('public comment cursor and precedence survive leaving and returning to a profile', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({ posts: [], hasMore: false }),
    publicReddit: async () => ({ posts: [comment()], after: 'public-next', hasMore: true })
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const profile = W.document.querySelector('main');
  W.history.pushState({}, '', '/r/example/');
  W.document.body.innerHTML = '<main id="main-content"></main>';
  d.scan();
  const saved = parkedState(d, 'profile:example:comments:new:all:') || [...d.parked.values()][0];
  assert.equal(saved.afterByKind['comment-public'], 'public-next');
  assert.equal(saved.redMore['comment-public'], true);
  assert.equal(saved.commentOrigins.get(comment().fullname), 'public');
  W.history.pushState({}, '', '/user/Example/comments/');
  W.document.body.replaceChildren(profile);
  d.scan();
  assert.equal(d.commentOrigins.get(comment().fullname), 'public');
  assert.equal(d.afterByKind['comment-public'], 'public-next');
});
test('late public comments cannot enter a replacement profile and local backpressure is not mistaken for a failed source', async (t) => {
  let release;
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({ posts: [], hasMore: false }),
    publicReddit: () => new Promise((r) => (release = r))
  });
  await d.ready;
  const pending = d.loadReddit();
  await new Promise((r) => setImmediate(r));
  W.history.pushState({}, '', '/user/Other/comments/');
  d.scan();
  release({ posts: [comment()], after: 'old-public', hasMore: true });
  await pending;
  assert.equal(d.context.username, 'Other');
  assert.equal(d.nodes.size, 0);
  assert.equal(d.afterByKind['comment-public'], undefined);
  let attempts = 0;
  const other = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({ posts: [], hasMore: false }),
    publicReddit: async () =>
      ++attempts < 4 ? { deferred: true, retryAfterMs: 100 } : { posts: [comment()], hasMore: false }
  });
  await other.d.ready;
  await other.d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(attempts, 4);
  assert.equal(other.d.nodes.get(comment().fullname).hidden, false);
  assert.equal(other.d.sourceErrors['comment-public'], undefined);
});
test('ready recovered groups are published before optional reply metadata settles', async (t) => {
  let reply;
  const { W, d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async () => ({ posts: [{ ...comment(), parent_id: 't1_parent' }], hasMore: false }),
    reddit: () => new Promise((r) => (reply = r)),
    nativeRender: async (post, node) => {
      node.innerHTML =
        '<shreddit-profile-comment comment-id="' +
        post.fullname +
        '"><span id="poster-info-fixture"></span></shreddit-profile-comment>';
    }
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  d.scan();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.feed.querySelectorAll('.rt-native-card:not([hidden])').length, 1);
  assert.equal(d.loading.hidden, true);
  assert.equal(typeof reply, 'function');
  reply({ posts: [{ ...comment(), id: 'parent', fullname: 't1_parent', author: 'Recipient' }] });
  await d.replyEnrichment;
  assert.match(d.feed.textContent, /Example replied to Recipient/);
});
test('a profile remount removes its old continuation loader and reuses native navigation across users', async (t) => {
  let navRequests = 0;
  const { W, d } = setup(t, {
    settings: { archiveDiscovery: true },
    reddit: async (input) => {
      if (input.action === 'render-navigation') {
        navRequests++;
        return { rendered: true };
      }
      return { posts: [] };
    }
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  d.autoDiscover = true;
  d.scan();
  await new Promise((r) => setImmediate(r));
  const nav = d.profileNavigation,
    lease = d.navigationLease,
    loader = d.loading;
  assert.equal(navRequests, 1);
  assert.equal(nav.dataset.state, 'ready');
  W.history.pushState({}, '', '/user/Other/submitted/');
  d.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.profileNavigation, nav);
  assert.equal(d.navigationLease, lease);
  assert.equal(navRequests, 1);
  assert.equal(loader.isConnected, false);
  assert.equal(W.document.querySelectorAll('[data-rt-ui=profile-loading]').length, 1);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(nav.isConnected, false);
  assert.notEqual(d.navigationLease, lease);
});
test('native feed reload hides the continuation loader immediately without another halo', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const root = d.feed.attachShadow({ mode: 'open' });
  d.batchedProfile = true;
  d.busy = true;
  d.observeNativeLoading();
  d.updateProfileLoading();
  assert.equal(d.loading.hidden, false);
  root.innerHTML = '<shreddit-loading></shreddit-loading>';
  await new Promise((r) => setImmediate(r));
  assert.equal(d.loading.hidden, false);
  assert.equal(d.loading.querySelector('.rt-native-loading').hidden, true);
  root.replaceChildren();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.loading.hidden, false);
  const old = d.loading;
  d.reset();
  assert.equal(old.isConnected, false);
  assert.equal(d.nativeLoadingObserver, null);
});
test('native Feed options receives matching status rows exactly once and restores filtered original cards on opt-out', async (t) => {
  const { W, d } = setup(t, { reddit: async () => ({ posts: [raw('hiddenpost')], hasMore: false }) });
  await d.ready;
  d.reset();
  const main = W.document.querySelector('main'),
    dropdown = W.document.createElement('rpl-dropdown');
  dropdown.innerHTML =
    '<button aria-label="Feed options"></button><div slot="content"><rpl-menu><rpl-menu-item>New</rpl-menu-item></rpl-menu></div>';
  main.prepend(dropdown);
  d.feed = null;
  d.scan();
  const feed = d.feed;
  feed.innerHTML =
    '<article id="original"><shreddit-post id="t3_native" created-timestamp="2023-11-14T22:13:20Z"><span slot="text-body">Current text</span></shreddit-post></article><article id="deleted"><shreddit-post id="t3_deleted" deleted created-timestamp="2023-11-14T22:13:20Z"><span slot="text-body">Removed text</span></shreddit-post></article>';
  const original = feed.querySelector('#original'),
    deleted = feed.querySelector('#deleted');
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const menu = dropdown;
  assert.equal(d.toolbar.querySelector('[data-rt-activity-menu]'), null);
  assert.equal(menu.querySelectorAll('[data-rt-activity-filter]').length, 3);
  for (let i = 0; i < 4; i++) d.scan();
  assert.equal(menu.querySelectorAll('[data-rt-activity-filter]').length, 3);
  menu.querySelector('[data-rt-activity-filter=deleted]').click();
  assert.equal(original.hidden, true);
  assert.equal(deleted.hidden, false);
  assert.equal(original.hasAttribute('data-rt-filter-hidden'), true);
  menu.querySelector('[data-rt-activity-filter=hidden]').click();
  assert.equal(deleted.hidden, true);
  assert.equal(d.nodes.get('hiddenpost').hidden, false);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(original.hidden, false);
  assert.equal(deleted.hidden, false);
  assert.equal(original.hasAttribute('data-rt-filter-hidden'), false);
  assert.equal(menu.querySelectorAll('[data-rt-activity-filter]').length, 0);
  assert.equal(menu.textContent, 'New');
});
test('unknown archive snapshots are not misclassified as hidden or deleted', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const p = W.RTPostModel.normalizePost(raw('unknown'), { source: 'arctic-shift' }),
    node = d.card(p);
  d.activityFilter = 'hidden';
  assert.equal(d.matchesActivity(p, node), false);
  d.activityFilter = 'deleted';
  assert.equal(d.matchesActivity(p, node), false);
  node.innerHTML = '<shreddit-post deleted><span slot="credit-bar"></span></shreddit-post>';
  assert.equal(d.matchesActivity(p, node), true);
});

test('extension icons are Reddit’s own 20px icons and the Activity menu adds one row', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  for (const kind of ['refresh', 'archive', 'removed', 'activity', 'hidden', 'deleted']) {
    const svg = d.discover.ownerDocument.defaultView.RTPostDiscovery.glyph(kind);
    assert.equal(svg.getAttribute('viewBox'), '0 0 20 20', kind);
    assert.equal(svg.dataset.nativeIcon, 'true', kind);
  }
  assert.equal(
    d.discover.querySelector('svg').dataset.nativeIcon,
    'true',
    'Refresh uses Reddit’s rotate icon'
  );
  const main = d.activityMain,
    before = null,
    rows = [...main.children].filter((n) => !n.hidden && n.matches('rpl-menu-item'));
  assert.deepEqual(
    rows.map((n) => n.getAttribute('aria-label')),
    ['Sort', 'View', 'Activity'],
    'Reddit’s sections and Activity become three submenu rows'
  );
  assert.equal(
    main.querySelectorAll(':scope > rpl-menu-item:not([data-rt-ui])').length,
    0,
    'native rows moved into their submenus'
  );
  const ours = [rows[2]];
  assert.equal(ours[0].querySelector('[data-rt-activity-value]').textContent, 'All');
  rows[0].click();
  const sortSub = rows[0].rtSubmenu;
  assert.equal(main.classList.contains('hidden'), true);
  assert.equal(sortSub.classList.contains('hidden'), false);
  assert.ok(
    sortSub.querySelector('rpl-menu-item[aria-label="Top"]'),
    'Reddit’s Top row lives in the Sort submenu'
  );
  sortSub.querySelector('[aria-label="Back"]').click();
  assert.equal(main.classList.contains('hidden'), false);
  assert.ok(
    d.activityMenu.querySelector('[data-rt-ui="activity-refresh"]'),
    'Refresh is inside the Activity submenu'
  );
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  assert.equal(ours[0].querySelector('[data-rt-activity-value]').textContent, 'Deleted');
  for (const [filter, status] of [
    ['hidden', 'live'],
    ['deleted', 'deleted']
  ]) {
    const badge = d.indicator({ source: 'reddit', status }),
      option = d.activityMenu.querySelector('[data-rt-activity-filter=' + filter + ']');
    assert.equal(badge.querySelector('svg').getAttribute('viewBox'), '0 0 20 20');
    assert.equal(
      badge.querySelector('path').getAttribute('d'),
      option.querySelector('path').getAttribute('d')
    );
    assert.equal(badge.querySelector('svg').dataset.nativeIcon, 'true');
  }
  d.clearActivityMenu();
  assert.deepEqual(
    [...main.children].filter((n) => n.matches('rpl-menu-item')).map((n) => n.getAttribute('aria-label')),
    ['New', 'Top', 'Compact'],
    'teardown restores Reddit’s rows in order'
  );
  assert.equal([...main.children].find((n) => n.textContent === 'View').hidden, false);
});
test('profile notice callbacks tolerate a discarded document', async () => {
  const dom = new JSDOM('<main></main>', {
      url: 'https://www.reddit.com/user/Example/',
      runScripts: 'outside-only'
    }),
    W = dom.window;
  W.chrome = {
    runtime: { id: 'fixture', sendMessage: async () => ({ ok: true, settings: { postDiscovery: true } }) }
  };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  await new Promise((r) => setImmediate(r));
  const refresh = W.RTProfileNoticeGuard.refresh;
  W.close();
  assert.doesNotThrow(() => refresh([]));
});

test('stale parallel discovery completion cannot render or set errors on a successor profile', async (t) => {
  const reject = [];
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    reddit: () => new Promise((_, r) => reject.push(r))
  });
  await d.ready;
  const pending = d.loadReddit();
  W.history.pushState({}, '', '/user/Other/');
  d.scan();
  let renders = 0;
  const render = d.render.bind(d);
  d.render = (...args) => {
    renders++;
    return render(...args);
  };
  d.setStatus('Successor status');
  for (const fail of reject) fail(Error('Old request failed'));
  await pending;
  assert.equal(renders, 0);
  assert.equal(d.status.textContent, 'Successor status');
  assert.equal(d.context.username, 'Other');
});

test('Activity uses one native root row, native checkmarks and same-dropdown Back/Escape navigation', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const dropdown = W.document.querySelector('main rpl-dropdown'),
    trigger = dropdown.querySelector('button'),
    before = trigger.outerHTML,
    nativeRows = [...dropdown.querySelectorAll('.main-menu-container > rpl-menu-item')].filter(
      (n) => !n.dataset.rtUi
    );
  for (let i = 0; i < 4; i++) d.scan();
  assert.equal(dropdown.querySelectorAll('[data-rt-activity]').length, 1);
  assert.equal(dropdown.querySelectorAll('.main-menu-container [data-rt-activity-filter]').length, 0);
  assert.equal(trigger.outerHTML, before);
  assert.ok(nativeRows.every((n) => n.isConnected));
  const activity = dropdown.querySelector('[data-rt-activity]');
  dropdown.setAttribute('open', '');
  activity.click();
  assert.equal(d.activityMain.classList.contains('hidden'), true);
  assert.equal(d.activityMenu.classList.contains('hidden'), false);
  assert.equal(dropdown.hasAttribute('open'), true);
  const checked = d.activityMenu.querySelector('[data-rt-check]');
  assert.equal(checked.tagName.toLowerCase(), 'svg');
  assert.equal(checked.getAttribute('icon-name'), 'checkmark');
  d.activityMenu.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(d.activityMain.classList.contains('hidden'), false);
  assert.equal(dropdown.hasAttribute('open'), true);
  activity.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(d.activityOpen, true);
  d.activityMenu.querySelector('[aria-label="Back"]').click();
  assert.equal(d.activityOpen, false);
  activity.click();
  dropdown.removeAttribute('open');
  await new Promise((r) => setImmediate(r));
  assert.equal(d.activityOpen, false);
  assert.equal(d.activityMain.classList.contains('hidden'), false);
});
test('filtered native empty states count native matches and never appear during unfinished work or source failure', async (t) => {
  const { W, d } = setup(t, { reddit: async () => ({ posts: [], hasMore: false }) });
  await d.ready;
  d.feed.innerHTML =
    '<article><shreddit-post id="t3_deleted" deleted><p slot="text-body">[deleted]</p></shreddit-post></article>';
  await d.loadReddit();
  d.activityFilter = 'deleted';
  d.deduplicate();
  assert.ok(!d.activityEmpty || d.activityEmpty.hidden);
  d.activityFilter = 'hidden';
  d.deduplicate();
  assert.equal(d.activityEmpty.hidden, false);
  assert.equal(d.activityEmpty.id, '');
  assert.match(d.activityEmpty.textContent, /No hidden posts found/);
  assert.ok(d.activityEmpty.querySelector('[data-testid="empty-state-creative"]'));
  d.busy = true;
  d.updateActivityEmptyState();
  assert.equal(d.activityEmpty.hidden, true);
  d.busy = false;
  d.sourceErrors.post = 'HTTP 403';
  d.render();
  assert.equal(d.activityEmpty.hidden, true);
  assert.match(d.status.textContent, /403/);
  d.sourceErrors = {};
  d.render();
  d.moreReddit = true;
  d.updateActivityEmptyState();
  assert.equal(d.activityEmpty.hidden, true);
  d.moreReddit = false;
  d.updateActivityEmptyState();
  assert.equal(d.activityEmpty.hidden, false);
  d.activityFilter = 'all';
  d.deduplicate();
  assert.equal(d.activityEmpty.hidden, true);
  assert.equal(d.feed.firstElementChild.hidden, false);
});
test('archive cards display while current metadata is still pending and unresolved errors survive secondary completion', async (t) => {
  let release;
  const { d } = setup(t, {
    settings: { archiveDiscovery: true, restoreDeletedContent: false },
    reddit: () => new Promise((r) => (release = r))
  });
  await d.ready;
  d.activityFilter = 'hidden'; // status is checked up front only in filtered views
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.metadataPending, 1);
  assert.ok(d.nodes.get('old12').querySelector('shreddit-post'));
  d.sourceErrors.comment = 'Comments failed';
  release({ statuses: [{ fullname: 't3_old12', status: 'available' }], unknownIds: [] });
  await new Promise((r) => setImmediate(r));
  assert.equal(d.metadataPending, 0);
  assert.match(d.status.textContent, /Comments failed/);
  assert.equal(d.sourceErrors.comment, 'Comments failed');
});
test('bottom continuation keeps the halo after existing cards and refresh resets only the cursor window', async (t) => {
  const { d, calls } = setup(t, {
    reddit: async () => ({ posts: [raw()], after: 't3_next', hasMore: true })
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.feed.lastElementChild, d.loading);
  assert.equal(d.loading.slot, 'load-after');
  assert.equal(d.loading.hidden, false);
  d.pages = 80;
  d.updateProfileLoading();
  assert.equal(d.loading.hidden, false);
  assert.equal(d.loading.querySelector('.rt-native-loading').hidden, false);
  await d.loadReddit();
  assert.equal(d.pages, 1);
  assert.equal(calls.filter((c) => c.action === 'profile').length, 2);
  d.moreReddit = false;
  d.moreArchive = false;
  d.updateProfileLoading();
  assert.equal(d.loading.hidden, true);
});

test('automatic recovery batches visible deleted items, shows recovered text and restores native body on opt-out', async (t) => {
  const requests = [];
  const { W, d, clock } = setup(t, {
    clock: true,
    settings: { archiveDiscovery: true },
    archive: async (input) => {
      requests.push(input);
      return { posts: [raw('deleted', { selftext: 'Recovered body' })] };
    }
  });
  await d.ready;
  const native = W.document.createElement('shreddit-post');
  native.id = 't3_deleted';
  native.setAttribute('deleted', '');
  native.innerHTML = '<p slot="text-body">[deleted]</p>';
  d.feed.append(native);
  d.deduplicate();
  await clock.tickAsync(100);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].action, 'archive-recover');
  assert.deepEqual(Array.from(requests[0].ids), ['deleted']);
  assert.match(native.textContent, /Recovered body/);
  assert.ok(native.querySelector('[data-rt-source]'));
  d.scan();
  await clock.tickAsync(100);
  assert.equal(requests.length, 1);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(native.querySelector('[slot="text-body"]').textContent, '[deleted]');
});
test('automatic recovery requires archive opt-in and restoration preference and skips offscreen items', async (t) => {
  for (const settings of [
    { archiveDiscovery: false },
    { archiveDiscovery: true, restoreDeletedContent: false },
    { archiveDiscovery: true }
  ]) {
    const requests = [];
    const { W, d, clock } = setup(t, {
      clock: true,
      settings,
      archive: async (input) => {
        requests.push(input);
        return { posts: [] };
      }
    });
    await d.ready;
    const native = W.document.createElement('shreddit-post');
    native.id = 't3_deleted';
    native.setAttribute('deleted', '');
    native.innerHTML = '<p slot="text-body">[deleted]</p>';
    native.getBoundingClientRect = () => ({ top: 5000, bottom: 5100 });
    d.feed.append(native);
    d.deduplicate();
    await clock.tickAsync(100);
    assert.equal(requests.length, 0);
  }
});
test('native content restrictions are retained when deleted detail metadata comes from an unmarked archive snapshot', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/comments/abc12/title/',
    settings: { archiveDiscovery: true },
    archive: async () => ({ posts: [raw('abc12', { selftext: 'Restricted original' })] })
  });
  await d.ready;
  const native = W.document.querySelector('shreddit-post');
  native.id = 't3_abc12';
  native.setAttribute('deleted', '');
  native.setAttribute('nsfw', '');
  native.innerHTML = '<p slot="text-body">[deleted]</p>';
  await d.loadDetail();
  assert.equal(native.textContent.includes('Restricted original'), false);
  assert.equal(native.querySelector('[slot="text-body"]').textContent, '[deleted]');
  const box = d.results.querySelector('.rt-sensitive');
  assert.ok(box.textContent.includes('Restricted original'));
  assert.equal(box.querySelector('.rt-sensitive-reveal').textContent, 'View NSFW content');
  assert.doesNotMatch(d.results.textContent, /NSFW or spoiler/);
});

test('Overview stages the first source until the slower source establishes its ordering boundary', async (t) => {
  let release;
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    reddit: (input) =>
      input.kind === 'comment'
        ? new Promise((r) => (release = r))
        : Promise.resolve({ posts: [raw()], hasMore: false })
  });
  await d.ready;
  const pending = d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.busy, true);
  assert.equal(d.nodes.get('abc12').parentElement, d.results);
  assert.equal(d.nodes.get('abc12').hidden, true);
  assert.equal(d.loading.hidden, false);
  release({ posts: [comment()], hasMore: false });
  await pending;
  await new Promise((r) => setImmediate(r));
  assert.equal(d.loading.hidden, true);
});
test('out-of-order render completion reveals only a contiguous prefix and keeps the continuation until finished', async (t) => {
  const releases = [];
  const { W, d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async () => ({
      posts: [
        raw('first', { created_utc: 1700000002 }),
        raw('second', { created_utc: 1700000001 }),
        raw('third')
      ],
      hasMore: false
    }),
    nativeRender: async (post, node) => {
      await new Promise((r) => releases.push(r));
      node.innerHTML =
        '<shreddit-post id="' + post.fullname + '"><span slot="credit-bar"></span></shreddit-post>';
    }
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  d.scan();
  await d.loadArchive();
  assert.equal(releases.length, 2);
  releases[1]();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 0);
  assert.equal(releases.length, 3);
  releases[0]();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 2);
  assert.equal(d.loading.hidden, false);
  releases[2]();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 3);
  assert.equal(d.loading.hidden, true);
});
test('filtered archive candidates can acquire native deletion status while hidden', async (t) => {
  let release;
  const { d } = setup(t, {
    settings: { archiveDiscovery: true },
    reddit: async () => ({ posts: [] }),
    nativeRender: async (post, node) => {
      await new Promise((r) => (release = r));
      node.innerHTML =
        '<shreddit-post id="' +
        post.fullname +
        '" deleted><span slot="credit-bar"></span><p slot="text-body">[deleted]</p></shreddit-post>';
    }
  });
  await d.ready;
  await d.loadArchive();
  d.activityFilter = 'deleted';
  d.deduplicate();
  assert.equal(d.nodes.get('old12').hidden, true);
  assert.ok(!d.activityEmpty || d.activityEmpty.hidden);
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nodes.get('old12').hidden, false);
  assert.match(d.nodes.get('old12').textContent, /Public text/);
  assert.ok(!d.activityEmpty || d.activityEmpty.hidden);
});
test('adapted empty states reuse a detached native creative without being recaptured as a privacy notice', async (t) => {
  const { W, d } = setup(t, { reddit: async () => ({ posts: [], hasMore: false }) });
  await d.ready;
  const notice = W.document.createElement('div');
  notice.id = 'empty-feed-content';
  notice.className = 'mt-[100px] flex justify-center items-center flex-col';
  notice.innerHTML =
    '<div rpl><div data-testid="empty-state-creative"><img src="https://www.redditstatic.com/shreddit/assets/snoo_wave.png"></div><div role="heading">Welcome!</div><div class="text-body-1">Example keeps posts hidden</div></div>';
  d.feed.append(notice);
  W.chrome = {
    runtime: { id: 'fixture', sendMessage: async () => ({ ok: true, settings: { postDiscovery: true } }) }
  };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  await d.loadReddit();
  d.activityFilter = 'hidden';
  d.deduplicate();
  W.RTProfileNoticeGuard.refresh();
  assert.equal(notice.isConnected, false);
  assert.equal(d.activityEmpty.hidden, false);
  assert.ok(d.activityEmpty.querySelector('[rpl] [data-testid="empty-state-creative"]'));
  assert.match(d.activityEmpty.textContent, /No hidden posts found/);
  assert.equal(d.activityEmpty.textContent.includes('keeps posts hidden'), false);
  assert.equal(d.activityEmpty.querySelector('#empty-feed-content'), null);
});
test('opting out during automatic restoration discards the pending archive result', async (t) => {
  let release;
  const { W, d, clock } = setup(t, {
    clock: true,
    settings: { archiveDiscovery: true },
    archive: () => new Promise((r) => (release = r))
  });
  await d.ready;
  const native = W.document.createElement('shreddit-post');
  native.id = 't3_deleted';
  native.setAttribute('deleted', '');
  native.innerHTML = '<p slot="text-body">[deleted]</p>';
  d.feed.append(native);
  d.deduplicate();
  await clock.tickAsync(100);
  assert.equal(typeof release, 'function');
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: true, archiveDiscovery: false } } }, 'local');
  release({ posts: [raw('deleted', { selftext: 'Discarded recovered text' })] });
  await new Promise((r) => setImmediate(r));
  assert.equal(W.document.body.textContent.includes('Discarded recovered text'), false);
  assert.equal(native.querySelector('[slot="text-body"]').textContent, '[deleted]');
});

test('automatic detail recovery waits for the matching native deleted post and runs once after hydration', async (t) => {
  const requests = [];
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/comments/abc12/title/',
    settings: { archiveDiscovery: true },
    archive: async (input) => {
      requests.push(input);
      return { posts: [raw('abc12', { selftext: 'Automatically restored body' })] };
    }
  });
  await d.ready;
  d.autoDiscover = true;
  const native = W.document.querySelector('shreddit-post');
  native.id = 't3_other';
  native.setAttribute('deleted', '');
  native.innerHTML = '<p slot="text-body">[deleted]</p>';
  d.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 0);
  native.id = 't3_abc12';
  d.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].action, 'archive-ids');
  assert.match(native.textContent, /Automatically restored body/);
  d.scan();
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 1);
});
test('long comment continuation follows each saved cursor and keeps one trailing halo until exhaustion', async (t) => {
  let page = 0;
  const { d, calls } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => {
      page++;
      return {
        posts: [
          { ...comment(), id: 'page' + page, fullname: 't1_page' + page, created_utc: 1700000000 - page }
        ],
        after: 'cursor' + page,
        hasMore: page < 12
      };
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const first = d.nodes.get('t1_page1');
  for (let i = 1; i < 12; i++) {
    assert.equal(d.feed.lastElementChild, d.loading);
    assert.equal(d.loading.hidden, false);
    await d.loadMore();
    await new Promise((r) => setImmediate(r));
    if (d.activeProfileBatch) await new Promise((r) => setImmediate(r));
  }
  assert.equal(page, 12);
  assert.equal(calls.filter((c) => c.action === 'profile').at(-1).after, 'cursor11');
  assert.equal(d.loading.hidden, true);
  assert.equal(d.nodes.get('t1_page1'), first);
  assert.equal(d.feed.querySelectorAll('shreddit-feed-page-loading').length, 1);
});
