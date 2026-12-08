const { withRuntime } = require('../helpers/runtime.cjs');
const { compactCss } = require('../helpers/css.cjs');
const { applyStylesheet, computed } = require('../helpers/computed-style-menus.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const {
  nativeControls,
  raw,
  setup,
  comment,
  deletedPage,
  leaveAndReturn,
  creditRow,
  filtered,
  addNative,
  chipRemove,
  menuCss,
  cssRule,
  menuSetup,
  tick,
  dropdownOpen,
  ownProfileAccount,
  removedEntryNavigations,
  profileTabs,
  removedTab,
  defineTabgroup,
  blockedNotFoundPage
} = require('../helpers/post-discovery.cjs');

test('a measurable loader on screen counts as visible even if the observer missed it', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  d.batchInView = false;
  d.loading.hidden = false;
  d.loading.getBoundingClientRect = () => ({ top: 300, bottom: 420, height: 120 });
  assert.equal(d.profileTailVisible(), true);
  d.loading.getBoundingClientRect = () => ({
    top: W.innerHeight * 4,
    bottom: W.innerHeight * 4 + 120,
    height: 120
  });
  assert.equal(d.profileTailVisible(), false);
});

test('post pages are left to the thread module when it is loaded, however the post was opened', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/r/example/comments/abc12/title/',
    settings: { postDiscovery: true, archiveDiscovery: true }
  });
  await d.ready;
  W.RTThreadRestore = {};
  d.reset();
  d.scan();
  assert.equal(d.host, null, 'no separate post toolbar or snapshot box');
  assert.equal(d.context, null);
});

test('All activity never pre-checks archive status that rendering already proves; switching to a filter checks it', async (t) => {
  const calls = [];
  const { d } = setup(t, {
    settings: { archiveDiscovery: true },
    reddit: async (input) => {
      calls.push(input.action);
      return input.action === 'status'
        ? { statuses: [{ fullname: 't3_old12', status: 'deleted' }], unknownIds: [], via: 'info' }
        : { posts: [] };
    }
  });
  await d.ready;
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.filter((a) => a === 'status').length, 0, 'no duplicate status fetches in All activity');
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.equal(calls.filter((a) => a === 'status').length, 1);
  assert.equal(d.postStatuses.get('t3_old12'), 'deleted');
});

test('removed image posts in profile cards get their Reddit-hosted image back, never for NSFW', async (t) => {
  for (const [extra, expect] of [
    [{}, true],
    [{ over_18: true }, false]
  ]) {
    const { d } = setup(t, {
      url: 'https://www.reddit.com/user/Example/',
      settings: { postDiscovery: true, archiveDiscovery: true, restoreDeletedContent: true },
      reddit: async (input) =>
        input.action === 'status' ? { statuses: [], unknownIds: [] } : { posts: [], hasMore: false },
      archive: async (input) =>
        input.kind === 'comment'
          ? { posts: [], hasMore: false }
          : {
              posts: [
                raw('img1', {
                  title: 'Picture title',
                  selftext: '',
                  url: 'https://i.redd.it/pic.jpeg',
                  ...extra
                })
              ],
              hasMore: false
            },
      nativeRender: async (post, node) => {
        node.innerHTML =
          '<shreddit-post id="t3_img1" post-title="[ Removed by moderator ]"><span slot="credit-bar"></span><h1 slot="title">[ Removed by moderator ]</h1><div slot="post-removed-banner">Removed.</div></shreddit-post>';
      }
    });
    await d.ready;
    await d.loadArchive();
    for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
    const img = d.nodes.get('img1').querySelector('.rt-archived-media img');
    assert.equal(Boolean(img), expect);
    if (img) {
      assert.equal(img.src, 'https://i.redd.it/pic.jpeg');
      d.restoreRecoveredBodies();
      assert.equal(d.nodes.get('img1').querySelector('.rt-archived-media'), null);
    }
  }
});

test('pending source retry keeps published cards and the native prefix visible under one continuation loader', async (t) => {
  let release,
    reads = 0;
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({ posts: [], hasMore: false }),
    publicReddit: async () =>
      ++reads === 1 ? { posts: [comment()], hasMore: false } : new Promise((resolve) => (release = resolve))
  });
  await d.ready;
  const style = W.document.createElement('style');
  style.textContent = fs.readFileSync('extension/post-discovery.css', 'utf8');
  W.document.head.append(style);
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get(comment().fullname),
    content = card.firstElementChild,
    native = d.feed.firstElementChild;
  d.sourceErrors['comment-public'] = 'Public search unavailable';
  const retry = d.loadReddit({ retry: true });
  d.deduplicate();
  assert.equal(d.busy, true);
  assert.equal(card.hidden, false);
  assert.equal(card.firstElementChild, content);
  assert.notEqual(W.getComputedStyle(card).display, 'none');
  assert.notEqual(W.getComputedStyle(native).display, 'none');
  assert.equal(d.feed.querySelectorAll('shreddit-feed-page-loading').length, 1);
  assert.equal(d.loading.hidden, false);
  release({ posts: [], hasMore: false });
  await retry;
});

test('archived media fills the native profile thumbnail cell and remains stable across reconciliation', async (t) => {
  const { W, d } = setup(t, {
    settings: { postDiscovery: true, archiveDiscovery: true, restoreDeletedContent: true },
    reddit: async () => ({ posts: [raw('old12', { selftext: '[removed]' })], hasMore: false }),
    archive: async () => ({
      posts: [
        raw('old12', {
          url: 'https://v.redd.it/synthetic',
          is_video: true,
          preview: {
            images: [
              {
                source: {
                  url: 'https://external-preview.redd.it/poster.png?s=synthetic',
                  width: 405,
                  height: 720
                }
              }
            ]
          },
          media: {
            reddit_video: {
              hls_url: 'https://v.redd.it/synthetic/HLSPlaylist.m3u8?a=synthetic',
              has_audio: true,
              width: 1080,
              height: 1920
            }
          }
        })
      ],
      hasMore: false
    }),
    nativeRender: async (post, node) => {
      node.innerHTML =
        '<shreddit-post id="' +
        post.fullname +
        '" item-state="removed" post-type="link"><div class="grid grid-cols-[1fr_min-content] grid-rows-[auto_auto_auto] gap-x-2xs"><div class="col-start-1 col-end-3 row-start-1 row-end-2"><span slot="credit-bar"></span></div><div class="col-start-1 col-end-2 row-start-2 row-end-3"><div slot="text-body">[removed]</div></div><div class="col-start-2 col-end-3 row-start-2 row-end-3"></div></div></shreddit-post>';
    }
  });
  W.eval(fs.readFileSync('extension/archive-view.js', 'utf8'));
  await d.ready;
  await d.loadReddit();
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  const card = d.nodes.get('old12'),
    cell = card.querySelector('.col-start-2'),
    preview = cell.querySelector('[data-testid="post-thumbnail"]');
  assert.ok(preview);
  assert.equal(preview.querySelector('img').src, 'https://external-preview.redd.it/poster.png?s=synthetic');
  assert.equal(card.querySelector('shreddit-player'), null, 'native profile link cards display a preview');
  const observer = new W.MutationObserver(() => {});
  observer.observe(card, { childList: true, subtree: true });
  d.deduplicate();
  d.deduplicate();
  assert.equal(observer.takeRecords().length, 0);
  observer.disconnect();
  d.reset();
  assert.equal(cell.querySelector('img'), null);
});

test('profile restored comments render archive images inline and remain restriction-aware', async (t) => {
  const url = 'https://preview.redd.it/synthetic.jpeg?width=960&s=synthetic';
  for (const restricted of [false, true]) {
    const { W, d } = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/',
      settings: { postDiscovery: true, archiveDiscovery: true, restoreDeletedContent: true },
      reddit: async () => ({
        posts: [
          {
            id: 't1_image1',
            kind: 'comment',
            author: 'Example',
            body: '[removed]',
            created_utc: 1700000000,
            link_id: 't3_abc12',
            over_18: restricted
          }
        ],
        hasMore: false
      }),
      archive: async () => ({
        posts: [
          {
            id: 't1_image1',
            kind: 'comment',
            author: 'Example',
            body: url,
            created_utc: 1700000000,
            link_id: 't3_abc12',
            media_metadata: { synthetic: { e: 'Image', m: 'image/jpeg', s: { u: url, x: 960, y: 1482 } } }
          }
        ],
        hasMore: false
      }),
      nativeRender: async (post, node) => {
        node.innerHTML =
          '<shreddit-profile-comment comment-id="' +
          post.fullname +
          '" is-comment-deleted><div><p class="md">[removed]</p></div></shreddit-profile-comment>';
      }
    });
    W.eval(fs.readFileSync('extension/markdown-lite.js', 'utf8'));
    await d.ready;
    await d.loadReddit();
    await d.loadArchive();
    await new Promise((r) => setImmediate(r));
    const card = d.nodes.get('t1_image1'),
      image = card.querySelector('.rt-comment-media img');
    if (restricted) assert.equal(image, null);
    else {
      assert.equal(image.src, url);
      assert.equal(image.height, 1482);
      assert.equal(card.querySelector('.md').textContent.includes(url), false);
    }
  }
});

test("Reddit's original Feed options rows stay invisible until grouped, with a self-revealing fail-safe", () => {
  const css = compactCss(fs.readFileSync('extension/post-discovery.css', 'utf8'));
  // structural: @keyframes, animation timing and manifest run_at are not observable in jsdom
  assert.match(css, /@keyframes rt-menu-reveal\{to\{visibility:visible\}\}/);
  assert.match(
    css,
    /html\[data-rt-profile-discovery\] main rpl-dropdown:is\(:has\(>button\[aria-label="Feed options"\]\),:has\(>button\[data-rt-feed-trigger\]\)\) rpl-menu\.main-menu-container:not\(\[data-rt-menu-ready\]\)>:not\(\[data-rt-ui\]\)\{visibility:hidden;animation:rt-menu-reveal 0s 2\.5s forwards\}/
  );
  assert.doesNotMatch(
    css,
    /submenu-container[^{]*:not\(\[data-rt-menu-ready\]\)/,
    "Reddit's own submenus are never hidden"
  );
  const manifest = JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8'));
  assert.ok(
    manifest.content_scripts.some(
      (entry) => entry.run_at === 'document_start' && (entry.css || []).includes('post-discovery.css')
    ),
    'loaded before Reddit renders the menu'
  );
});
test('discovery reuses the document-start settings answer instead of asking the worker again', async (t) => {
  const dom = new JSDOM('<main id="main-content"></main>', {
      url: 'https://www.reddit.com/user/Example/',
      runScripts: 'outside-only'
    }),
    W = dom.window;
  t.after(() => W.close());
  let asks = 0;
  W.chrome = {
    runtime: {
      id: 'fixture',
      sendMessage: async (message) => {
        if (message.action === 'get-settings') asks++;
        return { ok: true, settings: { postDiscovery: true, archiveDiscovery: false } };
      }
    }
  };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  for (const file of ['post-model.js', 'post-discovery.js'])
    W.eval(withRuntime(fs.readFileSync('extension/' + file, 'utf8')));
  const d = W.RTDiscoveryDebug;
  await d.ready;
  try {
    assert.equal(d.settings.postDiscovery, true);
    assert.equal(asks, 1, 'one get-settings round trip per page');
  } finally {
    d.destroy();
  }
});
test('leaving during the first load restarts it on Back instead of claiming activity was checked', async (t) => {
  let calls = 0;
  const { W, d } = setup(t, {
    reddit: (input, signal) =>
      new Promise((resolve, reject) => {
        if (input.action !== 'profile') return resolve({ posts: [], hasMore: false });
        calls++;
        if (calls > 1) return resolve({ posts: [raw('later')], hasMore: false });
        signal?.addEventListener('abort', () => reject(Error('Post request cancelled.')));
      })
  });
  await d.ready;
  const first = d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.busy, true);
  leaveAndReturn(W, d);
  await first.catch(() => {});
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  await d.redditRun;
  await new Promise((r) => setImmediate(r));
  assert.equal(calls, 2, 'the interrupted first page is requested again');
  assert.equal(d.loaded, true);
  assert.ok(d.nodes.has('later'));
  assert.doesNotMatch(d.status.textContent, /checked/i, 'never reports a dropped load as checked');
});
test('renders queued when leaving are queued again on Back and the batch publishes', async (t) => {
  const releases = [];
  const { W, d } = setup(t, {
    reddit: async () => ({
      posts: Array.from({ length: 6 }, (_, i) => raw('q' + i, { created_utc: 1700000000 - i })),
      hasMore: false
    }),
    nativeRender: async (post, node) => {
      await new Promise((r) => releases.push(r));
      node.innerHTML =
        '<shreddit-post id="' + post.fullname + '"><span slot="credit-bar"></span></shreddit-post>';
    }
  });
  await d.ready;
  d.loadReddit();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.ok(
    [...d.nodes.values()].some((node) => node.dataset.rtNativeState === 'queued'),
    'some renders wait in the queue'
  );
  leaveAndReturn(W, d);
  for (
    let i = 0;
    i < 40 && [...d.nodes.values()].some((node) => node.dataset.rtNativeState !== 'ready');
    i++
  ) {
    while (releases.length) releases.shift()();
    await new Promise((r) => setImmediate(r));
  }
  assert.deepEqual(
    [...d.nodes.values()].map((node) => node.dataset.rtNativeState),
    Array(6).fill('ready')
  );
  assert.equal(d.activeProfileBatch, null, 'the batch settled and published');
});
test('a scheduled retry survives leaving and returning, quietly until retries keep failing', async (t) => {
  const { W, d } = setup(t, {
    timing: { retryUnitMs: 60000 },
    reddit: async (input) => {
      if (input.action === 'profile') throw Error('Reddit returned an error (HTTP 503).');
      return {};
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.sourceRetries.size, 1);
  leaveAndReturn(W, d);
  await new Promise((r) => setImmediate(r));
  assert.equal(d.sourceRetries.size, 1, 'still scheduled');
  assert.ok([...d.sourceRetries.values()][0].timer, 're-armed');
  assert.doesNotMatch(
    d.loading.textContent,
    /Retrying in|isn’t responding/,
    'a quick first retry shows no note'
  );
  assert.equal(d.loading.hidden, false, 'the loader stays up');
  [...d.sourceRetries.values()][0].visible = true;
  d.updateProfileLoading();
  assert.match(d.loading.textContent, /Retrying in/, 'repeated failures do get a note');
  d.clearSourceRetries();
});
test('flags that describe in-flight work do not survive parking', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  d.recoveryActive = true;
  d.recoveryTimer = 123;
  d.batchFrame = 77;
  d.discover.disabled = true;
  d.host.setAttribute('aria-busy', 'true');
  leaveAndReturn(W, d);
  assert.equal(d.recoveryActive, false);
  assert.equal(d.recoveryTimer, null);
  assert.equal(d.batchFrame, null);
  assert.equal(d.discover.disabled, false);
  assert.equal(d.host.hasAttribute('aria-busy'), false);
});

test('Comments Feed options groups its Sort rows beside Activity, with no View group, like Posts', async (t) => {
  const { W, d } = setup(t, { url: 'https://www.reddit.com/user/Example/comments/' });
  await d.ready;
  d.reset();
  const menu = W.document.querySelector('main rpl-menu.main-menu-container');
  for (const node of [...menu.children])
    if (node.textContent.trim() === 'View' || node.getAttribute('aria-label') === 'Compact') node.remove();
  d.scan();
  await new Promise((r) => setImmediate(r));
  const dropdown = W.document.querySelector('main rpl-dropdown'),
    rows = [...dropdown.querySelector('.main-menu-container').children]
      .filter((n) => n.matches('rpl-menu-item'))
      .map((n) => n.getAttribute('aria-label'));
  assert.deepEqual(rows, ['Sort', 'Activity'], 'sort rows live in a Sort submenu, like Overview and Posts');
  const sortSub = [...dropdown.querySelectorAll('rpl-menu.rt-activity-submenu')].find((sub) =>
    sub.querySelector('rpl-menu-item[aria-label="New"]')
  );
  assert.ok(sortSub);
  assert.equal(
    dropdown.querySelector('[data-rt-activity-filter="hidden"]') != null &&
      dropdown.querySelector('[data-rt-activity-filter="deleted"]') != null &&
      dropdown.querySelector('[data-rt-ui="activity-refresh"]') != null,
    true
  );
  assert.equal(dropdown.querySelector('button[data-rt-feed-trigger]') != null, true);
});
test("the status indicator sits inline at the end of Reddit's credit row in compact and card views", async (t) => {
  for (const view of ['compactView', 'cardView']) {
    const { d } = setup(t, {
      nativeRender: async (post, node) => {
        node.innerHTML = `<shreddit-post id="${post.fullname}" view-type="${view}">${creditRow()}<div slot="title">T</div></shreddit-post>`;
      }
    });
    await d.ready;
    await d.loadReddit();
    await new Promise((r) => setImmediate(r));
    const node = d.nodes.get('abc12'),
      post = d.postMetadata.get('abc12'),
      slot = node.querySelector('[slot="credit-bar"]'),
      row = slot.firstElementChild,
      badge = node.querySelector('[data-rt-source]');
    assert.equal(badge.parentElement, row, view + ': inside the inner flex row');
    assert.equal(row.lastElementChild, badge, 'after the pin and status icons');
    assert.equal(slot.children.length, 1, 'no extra grid item beside the row');
    for (const status of ['deleted', 'removed']) d.decorateNative({ ...post, status }, node);
    d.decorateNative({ ...post, source: 'arctic-shift', status: 'unknown' }, node);
    assert.equal(node.querySelectorAll('[data-rt-source]').length, 1);
    assert.equal(row.lastElementChild, node.querySelector('[data-rt-source]'));
    assert.equal(slot.children.length, 1);
  }
});
test('the status indicator stays last in the credit row when Reddit adds items afterwards, and keeps the overflow menu placement in card rows', async (t) => {
  const { d } = setup(t, {
    nativeRender: async (post, node) => {
      node.innerHTML = `<shreddit-post id="${post.fullname}">${creditRow()}</shreddit-post>`;
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const node = d.nodes.get('abc12'),
    row = node.querySelector('#feed-post-credit-bar-t3_native'),
    late = row.ownerDocument.createElement('span');
  row.append(late);
  d.decorateNative({ ...d.postMetadata.get('abc12') }, node);
  assert.equal(row.lastElementChild, node.querySelector('[data-rt-source]'));
  const card = setup(t, {
    nativeRender: async (post, node) => {
      node.innerHTML = `<shreddit-post id="${post.fullname}">${creditRow('<span data-actions><shreddit-post-overflow-menu></shreddit-post-overflow-menu></span>')}</shreddit-post>`;
    }
  });
  await card.d.ready;
  await card.d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const badge = card.d.nodes.get('abc12').querySelector('[data-rt-source]');
  assert.equal(badge.parentElement.hasAttribute('data-actions'), true);
  assert.equal(badge.nextElementSibling.localName, 'shreddit-post-overflow-menu');
});
test("the credit-row badge has no outer margin so Reddit's row gap spaces it", (t) => {
  const dom = new JSDOM('<div id="feed-post-credit-bar-abc"><span class="rt-post-indicator"></span></div>');
  t.after(() => dom.window.close());
  applyStylesheet(dom.window);
  assert.equal(computed(dom.window.document.querySelector('.rt-post-indicator'), 'margin'), '0px');
});

test("a deleted comment permalink plays Reddit's toast with our wording once restored, or the original otherwise", async (t) => {
  const page = async (settings) => {
    const dom = new JSDOM('', {
        url: 'https://www.reddit.com/r/example/comments/abc12/title/comment/def34/',
        runScripts: 'outside-only'
      }),
      W = dom.window;
    t.after(() => W.close());
    W.chrome = { runtime: { id: 'fixture', sendMessage: async () => ({ ok: true, settings }) } };
    W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
    const alert = W.document.createElement('faceplate-alert');
    alert.setAttribute('level', 'notice');
    alert.setAttribute('message', 'This comment no longer exists');
    W.document.body.append(alert);
    for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
    const shown = () =>
      [...W.document.querySelectorAll('faceplate-alert')].map((n) => n.getAttribute('message'));
    return { W, alert, shown };
  };
  const on = { postDiscovery: true, archiveDiscovery: true, restoreDeletedContent: true };
  const restored = await page(on);
  assert.deepEqual(restored.shown(), [], 'held until the restorer answers');
  assert.equal(restored.W.RTProfileNoticeGuard.resolveCommentAlert('t1_other', 'deleted'), false);
  assert.equal(restored.W.RTProfileNoticeGuard.resolveCommentAlert('t1_def34', 'deleted'), true);
  assert.deepEqual(restored.shown(), ['Deleted comment retrieved from Arctic Shift']);
  assert.equal(restored.W.document.querySelector('faceplate-alert').getAttribute('level'), 'notice');
  const missing = await page(on);
  missing.W.RTProfileNoticeGuard.resolveCommentAlert('t1_def34', '');
  assert.deepEqual(missing.shown(), ['This comment no longer exists']);
  for (let i = 0; i < 2; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(missing.shown(), ['This comment no longer exists'], 'a released toast is not held again');
  const off = await page({ ...on, restoreDeletedContent: false });
  assert.deepEqual(off.shown(), ['This comment no longer exists']);
});

test("an unavailable profile header always uses Reddit's grey suspended snoo, whatever its notice shows", async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  for (const [src, expect] of [
    [
      'https://www.redditstatic.com/shreddit/assets/mod/snoo-404.png',
      'https://www.redditstatic.com/shreddit/assets/suspended-snoo.png'
    ],
    [
      'https://evil.example/shreddit/assets/x.png',
      'https://www.redditstatic.com/shreddit/assets/suspended-snoo.png'
    ]
  ]) {
    d.reset();
    const notice = deletedPage(W);
    notice.querySelector('img').setAttribute('src', src);
    d.scan();
    assert.equal(d.avatarPlaceholder.querySelector('img').src, expect);
  }
});
test('filters add Date, Post type and Subreddit groups with Reddit-style checked rows', async (t) => {
  const { W, d } = filtered(t, '?rt_type=image&rt_date=week');
  await d.ready;
  for (const name of ['Date', 'Post type', 'Subreddit'])
    assert.ok(d.activityMain.parentElement.querySelector('[data-rt-filter-group="' + name + '"]'), name);
  const row = (value) => d.activityMain.parentElement.querySelector('[data-rt-option="' + value + '"]');
  assert.equal(row('image').getAttribute('aria-checked'), 'true');
  assert.ok(row('image').querySelector('[data-rt-check]'));
  assert.equal(row('all').getAttribute('aria-checked'), 'false');
  assert.equal(row('week').getAttribute('aria-checked'), 'true');
  assert.equal(row('any').getAttribute('aria-checked'), 'false');
  assert.equal(
    d.activityMain.querySelector('[data-rt-filter-group="Post type"] [data-rt-menu-value]').textContent,
    'Images'
  );
  row('text').click();
  assert.equal(W.location.search, '?rt_date=week&rt_type=image,text');
  assert.equal(row('text').getAttribute('aria-checked'), 'true');
  row('all').click();
  assert.equal(W.location.search, '?rt_date=week');
});
test("a filter judges every card inside Reddit's page batches, not the batch by its first card", async (t) => {
  // Measured 2026-12-03: each later profile page arrives as one faceplate-batch of ~25 articles and pager-wrapped articles.
  const now = Math.floor(Date.now() / 1000),
    { W, d } = filtered(t, '?rt_sub=Alpha');
  await d.ready;
  const card = (id, sub, wrap) => {
    const article = W.document.createElement('article'),
      post = W.document.createElement('shreddit-post');
    post.id = id;
    post.setAttribute('created-timestamp', new Date((now - 60) * 1000).toISOString());
    post.setAttribute('subreddit-name', sub);
    article.append(post);
    if (!wrap) return article;
    const pager = W.document.createElement('shreddit-feed-load-more-observer');
    pager.setAttribute('cursor', 'x');
    pager.append(article);
    return pager;
  };
  const leads = W.document.createElement('faceplate-batch'),
    trails = W.document.createElement('faceplate-batch');
  const a1 = card('t3_a1', 'alpha'),
    b1 = card('t3_b1', 'beta'),
    a2 = card('t3_a2', 'alpha', true),
    b2 = card('t3_b2', 'beta'),
    a3 = card('t3_a3', 'alpha'),
    b3 = card('t3_b3', 'beta', true);
  leads.append(a1, b1, a2);
  trails.append(b2, a3, b3);
  d.feed.insertBefore(leads, d.loading);
  d.feed.insertBefore(trails, d.loading);
  d.deduplicate();
  for (const batch of [leads, trails])
    assert.equal(batch.hasAttribute('data-rt-filter-hidden'), false, 'a batch is never hidden as a whole');
  assert.deepEqual(
    [a1, a2, a3].map((n) => n.hasAttribute('data-rt-filter-hidden')),
    [false, false, false],
    'matching cards show wherever they sit in a batch'
  );
  assert.deepEqual(
    [b1, b2, b3].map((n) => n.hasAttribute('data-rt-filter-hidden')),
    [true, true, true],
    'other communities never leak through a batch led by a match'
  );
  W.document.querySelector('[data-rt-filter-clear]').click();
  assert.deepEqual(
    [a1, b1, a2, b2, a3, b3].map((n) => n.hasAttribute('data-rt-filter-hidden') || n.hidden),
    [false, false, false, false, false, false],
    'clearing the filter restores every batched card'
  );
});

test("archive matches older than Reddit's loaded feed are not labelled as left out of the profile", async (t) => {
  const { d } = filtered(t, '?rt_sub=Alpha');
  await d.ready;
  assert.equal(d.context.sort, 'new');
  const archived = { fullname: 't1_x', kind: 'comment', source: 'arctic-shift', status: 'available' },
    searched = { fullname: 't1_y', kind: 'comment', source: 'reddit', status: 'available' };
  d.updateNativeReach({}, [{ timestamp: 1000.5 }, { timestamp: 2000 }]);
  assert.equal(d.nativeReach, 1000);
  const older = d.indicator({ ...archived, created: 900 });
  assert.equal(older.dataset.state, 'pending');
  assert.match(older.title, /^Arctic Shift snapshot · Reddit’s profile feed hasn’t loaded this far yet$/);
  assert.match(
    d.indicator({ ...searched, created: 900 }).title,
    /^Found through public Reddit search · .*hasn’t loaded/
  );
  assert.match(
    d.indicator({ ...archived, created: 1500 }).title,
    /^Not shown in this profile feed/,
    'inside the loaded range, a missing item is left out'
  );
  assert.match(
    d.indicator({ ...archived, created: 900, status: 'deleted' }).title,
    /^Deleted on Reddit/,
    'a proven status always wins'
  );
  d.updateNativeReach(null, []);
  assert.equal(d.nativeReach, 1000, 'a pager swap does not end the feed at once');
  d.continuationSeenAt = Date.now() - 2000;
  d.updateNativeReach(null, []);
  assert.equal(d.nativeReach, -Infinity);
  assert.match(
    d.indicator({ ...archived, created: 900 }).title,
    /^Not shown in this profile feed/,
    "once Reddit's feed ended, a missing item is left out"
  );
});

test('the record of cards a filter changed never keeps a card alive, and still undoes every change', async (t) => {
  const now = Math.floor(Date.now() / 1000),
    { W, d } = filtered(t, '?rt_sub=Alpha');
  await d.ready;
  assert.equal(
    d.filteredNative instanceof W.Map || d.filteredNative instanceof Map,
    false,
    'not a strong Map of nodes'
  );
  const kept = addNative(W, d, 't3_kept', { ts: now - 60, sub: 'beta' }),
    dropped = addNative(W, d, 't3_dropped', { ts: now - 60, sub: 'beta' });
  d.deduplicate();
  const ids = () =>
    [...d.filteredNative]
      .map(([node]) => node.id)
      .filter((id) => /kept|dropped/.test(id))
      .sort();
  assert.deepEqual(ids(), ['t3_dropped', 't3_kept']);
  dropped.remove();
  d.filteredNative.delete(dropped);
  assert.deepEqual(ids(), ['t3_kept']);
  W.document.querySelector('[data-rt-filter-clear]').click();
  assert.equal(kept.hidden, false);
  assert.equal(kept.hasAttribute('data-rt-filter-hidden'), false);
});

test('a sparse profile filter keeps only the newest filtered-out cards and reloads when the filter changes after a release', async (t) => {
  const now = Math.floor(Date.now() / 1000),
    { W, d } = filtered(t, '?rt_sub=Alpha');
  await d.ready;
  d.nativeKeepLimit = 5;
  for (const n of [...d.feed.children]) if (n !== d.loading && !n.dataset.rtUi) n.remove();
  const batch = W.document.createElement('faceplate-batch'),
    cards = [],
    rules = [];
  for (let i = 0; i < 9; i++) {
    const article = W.document.createElement('article'),
      post = W.document.createElement('shreddit-post');
    post.id = 't3_b' + i;
    post.setAttribute('created-timestamp', new Date((now - 60 - i) * 1000).toISOString());
    post.setAttribute('subreddit-name', i === 4 ? 'alpha' : 'beta');
    article.append(post);
    const hr = W.document.createElement('hr');
    hr.className = 'border-0 border-b-sm border-solid border-b-neutral-border-weak';
    batch.append(article, hr);
    cards.push(article);
    rules.push(hr);
  }
  d.feed.insertBefore(batch, d.loading);
  d.deduplicate();
  const left = cards.filter((c) => c.isConnected);
  assert.equal(cards[4].isConnected, true, 'a match is never released');
  assert.equal(
    left.filter((c) => c.hasAttribute('data-rt-filter-hidden')).length,
    5,
    'only the newest-loaded filtered-out cards stay'
  );
  assert.deepEqual(
    cards.slice(0, 4).map((c) => c.isConnected),
    [false, false, false, true],
    'the oldest-loaded go first'
  );
  assert.equal(
    rules.slice(0, 3).some((r) => r.isConnected),
    false,
    'with their rules'
  );
  assert.equal(d.releasedNative, 3);
  let reloads = 0;
  d.reloadPage = () => {
    reloads++;
  };
  const next = W.RTFeedFilters.clone(d.rtFilters);
  next.subreddits = ['Beta'];
  d.setFilters(next);
  assert.equal(reloads, 1);
  assert.match(W.location.search, /rt_sub=Beta/);
  assert.equal(d.releasedNative, 0);
});

test("a filtered profile pauses Reddit's pager after the pages a reader move allows, and never without a filter", async (t) => {
  const { W, d } = filtered(t, '?rt_sub=Alpha');
  await d.ready;
  d.deduplicate();
  d.feedPresentationObserver?.disconnect();
  d.feedPresentationObserver = null;
  d.observeFeedPresentation();
  // What the feed observer receives when Reddit appends a page (its records, handed over at once).
  const page = () => {
    const batch = W.document.createElement('faceplate-batch');
    batch.append(W.document.createElement('article'));
    d.feed.insertBefore(batch, d.loading);
    const pager = W.document.createElement('faceplate-partial');
    pager.setAttribute('slot', 'load-after');
    d.feed.insertBefore(pager, d.loading);
    d.notePageArrival(d.feedPresentationObserver.takeRecords());
  };
  page();
  assert.equal(d.pagerPacer.left, 1);
  assert.equal(d.feed.hasAttribute('data-rt-filter-paced'), true, 'no page follows another at once');
  page();
  assert.equal(d.pagerPacer.left, 0);
  assert.equal(
    d.feed.hasAttribute('data-rt-filter-paced'),
    true,
    'the pager stays hidden until the reader asks for more'
  );
  // A virtualization swap (one node for another) is not a page.
  const slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  const batch = d.feed.querySelector('faceplate-batch');
  d.feed.replaceChild(slot, batch);
  d.feed.replaceChild(batch, slot);
  d.notePageArrival(d.feedPresentationObserver.takeRecords());
  assert.equal(d.pagerPacer.left, 0);
  W.document.querySelector('[data-rt-filter-clear]').click();
  assert.equal(
    d.feed.hasAttribute('data-rt-filter-paced'),
    false,
    'clearing the filter lets Reddit load as usual'
  );
  page();
  assert.equal(d.feed.hasAttribute('data-rt-filter-paced'), false);
  d.reset();
  assert.equal(d.feed?.hasAttribute('data-rt-filter-paced') ?? false, false);
});

test('native cards that fail the filters are hidden and chips restore them', async (t) => {
  const now = Math.floor(Date.now() / 1000),
    { W, d } = filtered(t, '?rt_type=image&rt_sub=Alpha');
  await d.ready;
  const ok = addNative(W, d, 't3_ok', { ts: now - 60, type: 'image', sub: 'alpha' }),
    wrongType = addNative(W, d, 't3_text', { ts: now - 60, type: 'text', sub: 'alpha' }),
    wrongSub = addNative(W, d, 't3_sub', { ts: now - 60, type: 'image', sub: 'beta' });
  d.deduplicate();
  assert.equal(ok.hasAttribute('data-rt-filter-hidden'), false);
  assert.equal(wrongType.hasAttribute('data-rt-filter-hidden'), true);
  assert.equal(wrongSub.hasAttribute('data-rt-filter-hidden'), true);
  const key = d.context.key,
    host = d.host;
  // A real mouse click: the chip survives mousedown and the click removes it.
  const x = chipRemove(W, 'type:image');
  x.dispatchEvent(new W.MouseEvent('mousedown', { bubbles: true }));
  assert.ok(x.isConnected);
  x.click();
  assert.equal(W.location.search, '?rt_sub=Alpha');
  assert.equal(wrongType.hasAttribute('data-rt-filter-hidden'), false);
  assert.equal(wrongSub.hasAttribute('data-rt-filter-hidden'), true);
  assert.equal(d.context.key, key);
  assert.equal(d.host, host);
  W.document.querySelector('[data-rt-filter-clear]').click();
  assert.equal(W.location.search, '');
  assert.equal(wrongSub.hasAttribute('data-rt-filter-hidden'), false);
  assert.equal(d.rtChips.hidden, true);
});
test('filters survive a context rescan, reload from the URL and follow back/forward', async (t) => {
  const { W, d } = filtered(t, '?sort=new&rt_type=video');
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const key = d.context.key;
  d.scan();
  d.scan({ cheap: true });
  assert.equal(d.context.key, key);
  assert.deepEqual([...d.rtFilters.types], ['video']);
  assert.equal(d.nodes.size > 0, true);
  W.history.replaceState(null, '', '/user/Example/submitted/?sort=new&rt_type=gallery');
  d.scan();
  assert.deepEqual([...d.rtFilters.types], ['gallery']);
  assert.equal(d.context.key, key);
  assert.ok(chipRemove(W, 'type:gallery'));
  W.history.replaceState(null, '', '/user/Example/submitted/?sort=new');
  d.scan();
  assert.equal(d.rtActive(), false);
});
test('archive-backed filters search through RTArchiveQuery and Old lists the archive oldest first', async (t) => {
  const calls = [],
    made = filtered(t, '', { clock: true, settings: { postDiscovery: true, archiveDiscovery: true } }),
    { W, d, clock } = made;
  await d.ready;
  const items = [
    raw('newer', { created_utc: 1700000200 }),
    raw('older', { created_utc: 1700000100 }),
    raw('oldest', { created_utc: 1700000000 })
  ].map((r) => ({ ...W.RTPostModel.normalizePost(r, { source: 'arctic-shift' }), postType: 'text' }));
  W.RTArchiveQuery = {
    async *search(args) {
      calls.push(args);
      const asc = args.sort === 'asc';
      yield {
        items: asc ? [...items].reverse() : items,
        searchedBackTo: asc ? 1700000200 : 1700000000,
        hasMore: false,
        serverFiltered: false,
        cursor: null,
        stalled: false,
        mode: 'server'
      };
    },
    async aggregate() {
      return { ok: true, buckets: [], by: 'subreddit', source: 'server' };
    }
  };
  d.clearActivityMenu();
  d.ensureActivityMenu();
  const old = d.activityMain.parentElement.querySelector('[data-rt-option="old"]');
  assert.ok(old);
  assert.match(old.textContent, /From the archive/);
  old.click();
  await clock.tickAsync(20);
  assert.equal(W.location.search, '?rt_sort=old');
  assert.equal(calls.at(-1).sort, 'asc');
  assert.equal(d.renderedPosts.map((p) => p.id).join(), 'oldest,older,newer');
  assert.equal(
    d.feed.querySelector('shreddit-post#t3_native').closest('[data-rt-filter-hidden]') !== null,
    true
  );
  assert.equal(old.getAttribute('aria-checked'), 'true');
  assert.match(d.status.textContent + d.notice.textContent, /./);
  assert.match(d.status.textContent, /may be incomplete/);
  // Date window and single subreddit go to the server; no sort param returns to newest first.
  const next = W.RTFeedFilters.parse('?rt_date=2023-11-14..2023-11-15&rt_sub=Alpha');
  d.setFilters(next);
  await clock.tickAsync(20);
  const last = calls.at(-1);
  assert.equal(last.sort, 'desc');
  assert.equal(last.subreddit, 'Alpha');
  assert.equal(last.kind, 'post');
  assert.ok(last.after < last.before);
});
test('subreddit options use aggregate counts and fall back to loaded items with a label', async (t) => {
  const { W, d, clock } = filtered(t, '', {
    clock: true,
    settings: { postDiscovery: true, archiveDiscovery: true }
  });
  await d.ready;
  let fail = false;
  W.RTArchiveQuery = {
    async *search() {},
    async aggregate() {
      if (fail) throw Object.assign(Error('slow'), { code: 'timeout' });
      return {
        ok: true,
        buckets: [
          { key: 'big', count: 40 },
          { key: 'small', count: 2 }
        ],
        by: 'subreddit',
        source: 'server'
      };
    }
  };
  addNative(W, d, 't3_live', { ts: Math.floor(Date.now() / 1000), type: 'text', sub: 'loadedonly' });
  d.clearActivityMenu();
  d.ensureActivityMenu();
  const group = d.activityMain.parentElement.querySelector('[data-rt-filter-group="Subreddit"]'),
    list = () =>
      [...d.rtMenu.sub.list.querySelectorAll('[data-rt-sub-row]')].map((el) => el.textContent.trim());
  group.click();
  await clock.tickAsync(10);
  assert.match(list()[0], /r\/big\s*40/);
  assert.ok(list().some((x) => /loadedonly/.test(x)));
  assert.match(d.rtMenu.sub.note.dataset.rtSource, /archive/);
  d.rtMenu.sub.list.querySelector('[data-rt-sub-row="big"]').click();
  assert.equal(W.location.search, '?rt_sub=big');
  assert.equal(
    d.rtMenu.sub.list.querySelector('[data-rt-sub-row="big"]').getAttribute('aria-checked'),
    'true'
  );
  fail = true;
  d.rtAgg = null;
  d.setFilters({ ...W.RTFeedFilters.empty() });
  group.click();
  await clock.tickAsync(10);
  assert.equal(d.rtMenu.sub.note.dataset.rtSource, 'Counts from loaded items');
  assert.ok(list().some((x) => /loadedonly/.test(x)));
  assert.ok(!list().some((x) => /big/.test(x)));
  d.rtMenu.sub.input.value = 'loaded';
  d.rtMenu.sub.input.dispatchEvent(new W.Event('input'));
  assert.equal(list().length, 1);
});
test('filters hiding everything show an empty state and never an unfiltered Activity checked', async (t) => {
  const { W, d } = filtered(t, '?rt_sub=nothing-here');
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  d.moreReddit = d.moreArchive = false;
  d.render({ reuseCards: true });
  await new Promise((r) => setImmediate(r));
  assert.ok(d.activityEmpty && !d.activityEmpty.hidden);
  assert.match(d.emptyTitle.textContent, /^No posts found$/);
  assert.match(d.status.textContent, /No matches in loaded activity/);
});
test('main menu rows: Date, Post type and Subreddit with icons and right-aligned values', async (t) => {
  const m = await menuSetup(t);
  const { d } = m;
  const names = [...d.activityMain.children]
    .filter((n) => n.matches('rpl-menu-item'))
    .map((n) => n.getAttribute('aria-label'));
  assert.deepEqual(names.slice(-3), ['Date', 'Post type', 'Subreddit']);
  assert.ok(names.indexOf('Activity') < names.indexOf('Date'));
  assert.deepEqual(
    [m.icon(m.group('Date')), m.icon(m.group('Post type')), m.icon(m.group('Subreddit'))],
    ['calendar', 'text-post', 'community']
  );
  const value = (name) => m.group(name).querySelector('[data-rt-menu-value]');
  assert.deepEqual(
    ['Date', 'Post type', 'Subreddit'].map((n) => value(n).textContent),
    ['Any time', 'All', 'All']
  );
  assert.ok(value('Date').classList.contains('rt-menu-value'));
  assert.equal(
    m.group('Date').querySelector('.rt-menu-lead').getAttribute('width'),
    '16',
    'leading glyph uses Reddit’s 16px menu size'
  );
  assert.match(cssRule('.rt-menu-lead'), /width:16px;height:16px/);
  applyStylesheet(m.W);
  const valueEl = value('Date');
  assert.equal(computed(valueEl, 'overflow'), 'hidden');
  assert.equal(computed(valueEl, 'text-overflow'), 'ellipsis');
  assert.equal(computed(valueEl, 'white-space'), 'nowrap');
  assert.match(cssRule('.rt-menu-caption'), /flex:none/);
  const set = await menuSetup(t, '?rt_date=year&rt_type=image,gif,poll&rt_sub=announcements');
  assert.deepEqual(
    ['Date', 'Post type', 'Subreddit'].map(
      (n) => set.group(n).querySelector('[data-rt-menu-value]').textContent
    ),
    ['Past year', '3 types', 'r/announcements']
  );
  const range = await menuSetup(t, '?rt_date=2026-10-01..2026-10-20&rt_type=image&rt_sub=a,b,c');
  assert.match(
    range.group('Date').querySelector('[data-rt-menu-value]').textContent.replace(/ /g, ' '),
    /^Oct 1 – Oct 20(,? 2026)?$/
  );
  assert.equal(range.group('Post type').querySelector('[data-rt-menu-value]').textContent, 'Images');
  assert.equal(range.group('Subreddit').querySelector('[data-rt-menu-value]').textContent, '3 communities');
});
test('Date submenu: six single-choice rows with shared outline icons', async (t) => {
  const m = await menuSetup(t, '?rt_date=month');
  const rows = [...m.sub('date').querySelectorAll('[data-rt-option]')];
  assert.deepEqual(
    rows.map((r) => r.dataset.rtOption),
    ['any', '24h', 'week', 'month', 'year', 'custom']
  );
  assert.deepEqual(
    rows.map((r) => r.getAttribute('aria-label')),
    ['Any time', 'Past 24 hours', 'Past week', 'Past month', 'Past year', 'Custom…']
  );
  for (const row of rows) {
    assert.equal(
      row.querySelector('.rt-menu-lead').dataset.icon,
      row.dataset.rtOption === 'any' ? 'show' : 'calendar'
    );
    assert.equal(row.querySelector('.rt-menu-lead').getAttribute('width'), '16');
  }
  assert.deepEqual(
    rows.filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.dataset.rtOption),
    ['month']
  );
  assert.equal(rows.filter((r) => r.querySelector('[data-rt-check]')).length, 1);
  assert.ok(m.sub('date').querySelector('[aria-label="Back"]'));
});
test('Post type submenu: sections, Reddit icons, multi-select that stays open and clears with All types', async (t) => {
  const m = await menuSetup(t);
  const { W, d } = m,
    type = m.sub('type');
  m.group('Post type').click();
  assert.equal(d.openSubmenu, type);
  const kids = [...type.querySelector('[data-rt-menu-list]').children].map((n) =>
    n.dataset.rtSection ? '#' + n.dataset.rtSection : n.dataset.rtOption
  );
  assert.deepEqual(kids, [
    'all',
    '#Text',
    'text',
    'textmedia',
    'poll',
    '#Media',
    'image',
    'gif',
    'video',
    'gallery',
    '#Links',
    'link',
    'embed',
    'crosspost'
  ]);
  assert.equal(type.querySelector('[data-rt-option="all"]').getAttribute('aria-label'), 'All types');
  assert.equal(type.querySelector('[data-rt-option="all"] .rt-menu-lead').dataset.icon, 'show');
  const expect = {
    text: 'text-post',
    textmedia: 'collection',
    poll: 'list-bulleted',
    image: 'image',
    gif: 'gif-post-outline',
    video: 'video',
    gallery: 'gallery',
    link: 'link',
    embed: 'browser',
    crosspost: 'rotate'
  };
  for (const [id, name] of Object.entries(expect)) {
    const row = type.querySelector('[data-rt-option="' + id + '"]');
    assert.equal(m.icon(row), name, id);
  }
  assert.equal(type.querySelector('[data-rt-option="gif"] svg').getAttribute('width'), '16');
  assert.deepEqual(
    [...type.querySelectorAll('[data-rt-section]')].map((n) => n.getAttribute('role')),
    ['presentation', 'presentation', 'presentation']
  );
  const row = (id) => type.querySelector('[data-rt-option="' + id + '"]');
  row('image').click();
  row('gif').click();
  row('poll').click();
  assert.equal(W.location.search, '?rt_type=image,gif,poll');
  assert.equal(d.openSubmenu, type);
  assert.ok(m.dropdown.hasAttribute('open'), 'multi-select stays open');
  assert.equal(m.group('Post type').querySelector('[data-rt-menu-value]').textContent, '3 types');
  assert.ok(W.document.querySelector('[data-rt-chip="type:gif"]'), 'chips update live');
  assert.equal(row('all').getAttribute('aria-checked'), 'false');
  assert.deepEqual(
    ['image', 'gif', 'poll'].map((id) => row(id).getAttribute('aria-checked')),
    ['true', 'true', 'true']
  );
  row('gif').click();
  assert.equal(W.location.search, '?rt_type=image,poll');
  row('all').click();
  assert.equal(W.location.search, '');
  assert.equal(row('all').getAttribute('aria-checked'), 'true');
  assert.ok(m.dropdown.hasAttribute('open'));
});
test('Post type is not offered on the Comments tab', async (t) => {
  const m = await menuSetup(t, '');
  m.d.context.view = 'comments';
  m.d.clearActivityMenu();
  m.d.ensureActivityMenu();
  assert.equal(m.group('Post type'), null);
  assert.ok(m.group('Date'));
});
test('Subreddit submenu: header row, scrolling list, icons, pinned picks, 8-pick limit and a truthful footer', async (t) => {
  const buckets = Array.from({ length: 14 }, (_, i) => ({
    key: 'sub' + String(i).padStart(2, '0'),
    count: 100 - i
  })).concat([{ key: 'u_spez', count: 1 }]);
  const m = await menuSetup(t, '', {
    clock: true,
    settings: { postDiscovery: true, archiveDiscovery: true }
  });
  const { W, d } = m;
  let release;
  const gate = new Promise((r) => (release = r));
  W.RTArchiveQuery = {
    async *search() {},
    async aggregate() {
      await gate;
      return { ok: true, buckets, by: 'subreddit', source: 'server' };
    }
  };
  const asked = [];
  W.RTCommunityIcons = {
    peek: () => undefined,
    get: async (name) => {
      asked.push(name);
      return name === 'sub01' ? 'https://styles.redditmedia.com/t5_1/styles/communityIcon_one.png' : null;
    }
  };
  d.clearActivityMenu();
  d.ensureActivityMenu();
  dropdownOpen(m);
  const panel = m.sub('sub'),
    list = d.rtMenu.sub.list,
    note = d.rtMenu.sub.note;
  m.group('Subreddit').click();
  assert.equal(d.openSubmenu, panel);
  assert.equal(note.dataset.rtSource, 'Loading counts…');
  release();
  await m.clock.tickAsync(20);
  // One header row: Back on the left, the pill search on the right; the list is the only scroller.
  const head = panel.querySelector('.rt-sub-head');
  assert.equal(head.firstElementChild.dataset.rtSubBack, 'true');
  assert.equal(head.firstElementChild.getAttribute('aria-label'), 'Back');
  assert.ok(head.lastElementChild.matches('.rt-filter-field'));
  assert.equal(head.querySelector('.rt-filter-search').placeholder, 'Search communities');
  assert.equal(head.lastElementChild.children[0].dataset.icon, 'search');
  assert.ok(head.lastElementChild.querySelector('.rt-filter-search-clear'));
  assert.equal(head.firstElementChild.querySelector('svg').getAttribute('width'), '16');
  assert.equal(panel.querySelectorAll('[data-rt-sub-back]').length, 1);
  assert.equal(panel.querySelector('[aria-label="Back"][aria-haspopup]'), null);
  assert.equal(list.parentElement, panel.querySelector('.rt-sub-panel'));
  assert.ok(!head.contains(list));
  applyStylesheet(m.W);
  assert.equal(computed(list, 'overflow-y'), 'auto');
  assert.equal(computed(list, 'overscroll-behavior'), 'contain');
  // structural: jsdom drops min()/calc() with dvh units, so the cap never reaches computed style
  assert.match(cssRule('.rt-sub-list'), /max-height:min\(320px,calc\(100dvh/);
  assert.match(cssRule('.rt-activity-submenu[data-rt-panel]'), /overflow:visible/);
  assert.equal(note.dataset.rtSource, 'Counts from the archive');
  const rows = () => [...list.querySelectorAll('[data-rt-sub-row]')];
  assert.equal(rows().length, 15);
  assert.match(rows()[0].textContent, /r\/sub00\s*100/);
  assert.ok(rows().every((r) => r.querySelector('.rt-community-icon')));
  assert.equal(
    rows()
      .find((r) => r.dataset.rtSubRow === 'u_spez')
      .querySelector('svg')
      .getAttribute('icon-name'),
    'author'
  );
  assert.match(rows().find((r) => r.dataset.rtSubRow === 'u_spez').textContent, /u\/spez/);
  assert.equal(
    rows()[0].querySelector('svg').getAttribute('icon-name'),
    'community',
    'outline placeholder until the icon loads'
  );
  assert.ok(rows().every((r) => r.querySelector('.rt-sub-icon-box')));
  assert.ok(rows().every((r) => r.querySelector('.rt-sub-name')));
  await m.clock.tickAsync(10);
  assert.equal(
    rows()
      .find((r) => r.dataset.rtSubRow === 'sub01')
      .querySelector('img.rt-community-img')
      .getAttribute('src'),
    'https://styles.redditmedia.com/t5_1/styles/communityIcon_one.png'
  );
  assert.ok(asked.includes('sub01'));
  // Selected rows are pinned at the top and show a checkmark; the list scroll is kept.
  rows()
    .find((r) => r.dataset.rtSubRow === 'sub05')
    .click();
  assert.equal(W.location.search, '?rt_sub=sub05');
  assert.equal(rows()[0].dataset.rtSubRow, 'sub05');
  assert.ok(rows()[0].querySelector('[data-rt-check]'));
  assert.equal(d.openSubmenu, panel);
  for (const k of ['sub03', 'sub07', 'sub09', 'sub11', 'sub12', 'sub13', 'sub10'])
    rows()
      .find((r) => r.dataset.rtSubRow === k)
      .click();
  assert.equal(d.rtFilters.subreddits.length, 8);
  const blocked = rows().filter((r) => r.getAttribute('aria-disabled') === 'true');
  assert.equal(blocked.length, 15 - 8);
  assert.match(blocked[0].title, /Up to 8 communities/);
  assert.match(note.dataset.rtSource, /Counts from the archive/);
  blocked[0].click();
  assert.equal(d.rtFilters.subreddits.length, 8);
  rows()[0].click();
  assert.equal(d.rtFilters.subreddits.length, 7);
  assert.equal(rows().filter((r) => r.getAttribute('aria-disabled') === 'true').length, 0);
  // Search narrows the list and keeps the header.
  d.rtMenu.sub.input.value = 'sub0';
  d.rtMenu.sub.input.dispatchEvent(new W.Event('input'));
  assert.ok(
    rows().every(
      (r) => /sub0|u_spez/.test(r.dataset.rtSubRow) || d.rtFilters.subreddits.includes(r.dataset.rtSubRow)
    )
  );
  const clear = panel.querySelector('.rt-filter-search-clear');
  assert.equal(clear.hidden, false);
  clear.click();
  assert.equal(d.rtMenu.sub.input.value, '');
  assert.equal(clear.hidden, true);
  assert.equal(W.document.activeElement, d.rtMenu.sub.input);
  panel.querySelector('[data-rt-sub-back]').click();
  assert.equal(d.openSubmenu, null);
});
test('the footer never claims archive counts it does not have', async (t) => {
  const m = await menuSetup(t, '', {
    clock: true,
    settings: { postDiscovery: true, archiveDiscovery: true }
  });
  const { W, d } = m;
  W.RTArchiveQuery = {
    async *search() {},
    async aggregate() {
      throw Object.assign(Error('slow'), { code: 'timeout' });
    }
  };
  addNative(W, d, 't3_live', { ts: Math.floor(Date.now() / 1000), type: 'text', sub: 'loadedonly' });
  d.clearActivityMenu();
  d.ensureActivityMenu();
  m.group('Subreddit').click();
  await m.clock.tickAsync(10);
  assert.equal(d.rtMenu.sub.note.dataset.rtSource, 'Counts from loaded items');
  // A different query (the date window) invalidates earlier archive totals instead of mislabelling them.
  W.RTArchiveQuery = {
    async *search() {},
    async aggregate() {
      return { ok: true, buckets: [{ key: 'big', count: 9 }], by: 'subreddit' };
    }
  };
  d.rtAgg = null;
  m.group('Subreddit').click();
  await m.clock.tickAsync(10);
  assert.equal(d.rtMenu.sub.note.dataset.rtSource, 'Counts from the archive');
  d.setFilters(W.RTFeedFilters.parse('?rt_date=week'));
  assert.equal(d.rtAgg, null);
  assert.notEqual(d.rtMenu.sub.note.dataset.rtSource, 'Counts from the archive');
  assert.equal(d.rtMenu.sub.note.hidden, true, 'counts source is not shown in the menu');
  const off = await menuSetup(t, '');
  addNative(off.W, off.d, 't3_x', { ts: Math.floor(Date.now() / 1000), type: 'text', sub: 'zzz' });
  off.d.clearActivityMenu();
  off.d.ensureActivityMenu();
  off.group('Subreddit').click();
  assert.equal(off.d.rtMenu.sub.note.dataset.rtSource, 'Counts from loaded items');
});
test('choosing a single option closes the whole menu, multi-select lists stay open', async (t) => {
  const m = await menuSetup(t, '', { clock: true });
  const { W, d, dropdown } = m;
  let closed = 0;
  // Reddit's dropdown may ignore removeAttribute and only react to its own close().
  dropdown.close = () => {
    closed++;
  };
  const reopen = () => {
    dropdown.setAttribute('open', '');
  };
  for (const [group, option] of [
    ['Date', 'week'],
    ['Date', 'any'],
    ['Date', 'year']
  ]) {
    m.group(group).click();
    m.sub('date')
      .querySelector('[data-rt-option="' + option + '"]')
      .click();
    assert.equal(dropdown.hasAttribute('open'), false, group + ' ' + option);
    assert.equal(d.openSubmenu, null);
    reopen();
  }
  assert.ok(closed >= 3);
  m.group('Post type').click();
  m.sub('type').querySelector('[data-rt-option="image"]').click();
  assert.ok(dropdown.hasAttribute('open'));
  m.sub('type').querySelector('[data-rt-option="video"]').click();
  assert.ok(dropdown.hasAttribute('open'));
  m.sub('type').querySelector('[aria-label="Back"]').click();
  assert.equal(d.openSubmenu, null);
  assert.ok(dropdown.hasAttribute('open'));
  // Activity choices close too, even when the dropdown re-asserts itself for a tick.
  d.activityMain.querySelector('[data-rt-activity]').click();
  let stubborn = true;
  dropdown.close = () => {};
  const original = dropdown.removeAttribute.bind(dropdown);
  dropdown.removeAttribute = (name) => {
    if (name === 'open' && stubborn) {
      stubborn = false;
      return;
    }
    original(name);
  };
  d.activityMenu.querySelector('[data-rt-activity-filter="hidden"]').click();
  await m.clock.tickAsync(5);
  assert.equal(dropdown.hasAttribute('open'), false);
});
test('opening Feed options always starts at the main menu', async (t) => {
  const m = await menuSetup(t);
  const { W, d, dropdown } = m;
  m.group('Post type').click();
  assert.equal(d.openSubmenu, m.sub('type'));
  assert.equal(m.shown().length, 1);
  // Closed and opened again by Reddit.
  dropdown.removeAttribute('open');
  await tick(0);
  dropdown.setAttribute('open', '');
  await tick(0);
  assert.equal(d.openSubmenu, null);
  assert.equal(m.shown().length, 0);
  assert.equal(d.activityMain.classList.contains('hidden'), false);
  // A trigger click while a submenu is showing also lands on the main menu, and each row opens its own submenu only.
  m.group('Subreddit').click();
  assert.equal(d.openSubmenu, m.sub('sub'));
  dropdown.querySelector('button[data-rt-feed-trigger]').click();
  assert.equal(d.openSubmenu, null);
  assert.equal(d.activityMain.classList.contains('hidden'), false);
  for (const [name, key] of [
    ['Date', 'date'],
    ['Post type', 'type'],
    ['Subreddit', 'sub'],
    ['Activity', 'activity']
  ]) {
    m.group(name)?.click?.();
    if (name === 'Activity') d.activityMain.querySelector('[data-rt-activity]').click();
    else;
    const open = m.shown();
    assert.equal(open.length, 1, name);
    assert.equal(open[0].dataset.rtSubKey, key, name);
    open[0].querySelector('[aria-label="Back"],[data-rt-sub-back]').click();
  }
  // If Reddit re-renders its menu while a filter list is open, the same list comes back.
  m.group('Post type').click();
  d.clearActivityMenu();
  d.ensureActivityMenu();
  assert.equal(d.openSubmenu?.dataset.rtSubKey, 'type');
  d.clearActivityMenu();
  dropdown.removeAttribute('open');
  d.ensureActivityMenu();
  assert.equal(d.openSubmenu, null);
});
test('repeated opens and rebuilds never accumulate submenu elements', async (t) => {
  const m = await menuSetup(t, '', { settings: { postDiscovery: true, archiveDiscovery: true } });
  const { W, d, dropdown } = m;
  W.RTArchiveQuery = {
    async *search() {},
    async aggregate() {
      return { ok: true, buckets: [{ key: 'a', count: 1 }], by: 'subreddit' };
    }
  };
  const census = () => ({
    subs: W.document.querySelectorAll('rpl-menu.rt-activity-submenu').length,
    groups: W.document.querySelectorAll('[data-rt-filter-group]').length,
    back: W.document.querySelectorAll('[data-rt-ui="submenu-back"]').length,
    owned: W.document.querySelectorAll('[data-rt-ui]').length,
    items: dropdown.querySelectorAll('rpl-menu-item').length,
    panels: W.document.querySelectorAll('[data-rt-sub-panel]').length,
    native: W.document.querySelectorAll('.main-menu-container > rpl-menu-item').length
  });
  d.clearActivityMenu();
  d.ensureActivityMenu();
  const first = census();
  assert.equal(first.groups, 3);
  assert.equal(first.panels, 1);
  for (let i = 0; i < 5; i++) {
    for (const name of ['Date', 'Post type', 'Subreddit']) {
      m.group(name).click();
      m.shown()[0].querySelector('[aria-label="Back"],[data-rt-sub-back]').click();
    }
    dropdown.removeAttribute('open');
    dropdown.setAttribute('open', '');
    d.ensureActivityMenu();
    d.clearActivityMenu();
    d.ensureActivityMenu();
    d.detachActivityMenu();
    d.ensureActivityMenu();
  }
  assert.deepEqual(census(), first);
  assert.equal(d.menuGroups.length, 2, 'Sort and View are grouped again');
  assert.ok(
    d.menuGroups.every((g) => g.sub.querySelector('rpl-menu-item')),
    "Reddit's rows live in their group submenus"
  );
});
test('chips use the menu icons and Clear filters is never clipped', async (t) => {
  const m = await menuSetup(t, '?rt_date=year&rt_type=gif,video&rt_sub=announcements');
  const { W, d } = m;
  const chip = (id) => W.document.querySelector('[data-rt-chip="' + id + '"]');
  assert.equal(m.icon(chip('date')), 'calendar');
  assert.equal(m.icon(chip('type:video')), 'video');
  assert.equal(chip('type:gif').querySelector('.rt-gif-tag').textContent, 'GIF');
  assert.equal(m.icon(chip('sub:announcements')), 'community-fill');
  assert.equal(chip('type:gif').querySelector('.rt-filter-chip-label').textContent, 'GIFs');
  assert.equal(
    chip('sub:announcements').querySelector('.rt-filter-chip-label').textContent,
    'r/announcements'
  );
  const clear = W.document.querySelector('[data-rt-filter-clear]');
  assert.equal(clear.textContent, 'Clear filters');
  applyStylesheet(W);
  assert.match(cssRule('.rt-filter-chips .rt-filter-chip-remove'), /height:18px/);
  assert.match(cssRule('.rt-filter-chips .rt-filter-chip-remove'), /padding:0/);
  assert.equal(computed(clear, 'overflow'), 'visible', 'never clipped');
  assert.equal(computed(clear, 'width'), 'auto');
  assert.equal(computed(clear, 'white-space'), 'nowrap');
  assert.equal(computed(clear, 'min-width'), 'max-content');
  assert.match(cssRule('.rt-filter-chips'), /flex:0 0 100%/);
  assert.match(menuCss, /(?:[{}]|\*\/) *\.rt-posts-toolbar\{flex-wrap:wrap\}/);
  assert.match(
    cssRule('.rt-posts-toolbar .rt-posts-status[data-error="true"],.rt-posts-toolbar .rt-posts-notice'),
    /flex:1 1 100%/
  );
});

test('profile menu uses one shared width, pinned headers and 16px outline glyphs', async (t) => {
  const m = await menuSetup(t),
    { W, d } = m;
  const nativeRows = d.menuGroups.flatMap((group) => group.items);
  assert.equal(d.activityMain.parentElement.dataset.rtFeedOptionsHost, 'true');
  assert.match(cssRule('[data-rt-feed-options-host]'), /--rt-menu-width:min\(272px,calc\(100vw - 32px\)\)/);
  assert.match(cssRule('[data-rt-feed-options-host]>rpl-menu'), /width:var\(--rt-menu-width\)/);
  assert.match(
    cssRule('.rt-activity-submenu[data-rt-feed-options]:not(.hidden)'),
    /height:auto;max-height:min\(400px,calc\(100dvh - 96px\)\)/,
    'submenus size to their own content'
  );
  assert.match(cssRule('[data-rt-feed-options] rpl-menu-item'), /--rem48:40px;min-height:40px/);
  assert.match(
    cssRule('.rt-activity-submenu[data-rt-feed-options][data-rt-sub-key="sub"]:not(.hidden)'),
    /max-height:var\(--rt-menu-height,400px\)/,
    'Subreddit panel capped at the main menu height'
  );
  assert.match(cssRule('.rt-activity-submenu[data-rt-feed-options]:not(.hidden)'), /overflow:hidden/);
  assert.equal(
    (menuCss.match(/(?:[{}]|\*\/) *\.rt-sub-back\{/g) || []).length,
    1,
    'one base rule for the back button'
  );
  assert.equal(menuCss.includes('.rt-filter-search-box'), false, 'unused search wrapper rule removed');
  const rows = [...d.activityMain.children].filter((el) => el.matches('rpl-menu-item'));
  assert.deepEqual(
    rows.map((el) => m.icon(el)),
    ['sort', 'card', 'activity', 'calendar', 'text-post', 'community']
  );
  for (const row of rows) {
    const icon = row.querySelector('.rt-menu-lead');
    assert.ok(icon);
    assert.equal(icon.getAttribute('width'), '16');
  }
  const nativeIcon = W.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  nativeIcon.setAttribute('icon-name', 'new-fill');
  d.menuGroups[0].items[0].append(nativeIcon);
  d.ensureActivityMenu();
  assert.equal(m.icon(rows[0]), 'sort', 'native selected glyph never replaces the outline Sort icon');
  d.activityMain.getBoundingClientRect = () => ({ height: 340 });
  for (const key of ['sort', 'view', 'activity', 'date', 'type', 'sub']) {
    const sub = m.sub(key),
      row = rows.find((el) => el.rtSubmenu === sub);
    row.click();
    assert.equal(sub.style.getPropertyValue('--rt-menu-height'), '340px', key);
    const head = sub.querySelector('.rt-sub-head'),
      back = head.querySelector('.rt-sub-back'),
      list = sub.querySelector('.rt-sub-list');
    assert.ok(head);
    assert.ok(list);
    assert.ok(!list.contains(head));
    assert.equal(W.document.activeElement, back, key + ' opens on Back');
    assert.equal(sub.querySelectorAll('.rt-sub-back').length, 1);
    back.click();
    assert.equal(W.document.activeElement, row, key + ' restores focus');
  }
  d.clearActivityMenu();
  assert.ok(nativeRows.every((row) => row.isConnected));
  assert.equal(
    nativeRows[0].firstChild.nodeType,
    W.Node.TEXT_NODE,
    'original native presentation is restored'
  );
  assert.equal(W.document.querySelector('[data-rt-feed-options-host]'), null);
});
test('community field clears, shows a caption empty state and retains its outline fallback on image failure', async (t) => {
  const m = await menuSetup(t),
    { W, d } = m;
  W.RTCommunityIcons = {
    peek: () => 'https://styles.redditmedia.com/t5_fixture/styles/communityIcon.png',
    get: async () => null
  };
  const panel = d.rtMenu.sub.panel;
  panel.render({ entries: [{ key: 'fixture', count: 3 }], picked: [], source: 'loaded' });
  const box = panel.list.querySelector('.rt-sub-icon-box');
  box.querySelector('img').dispatchEvent(new W.Event('error'));
  assert.equal(box.querySelector('svg').dataset.icon, 'community');
  panel.input.value = 'absent';
  panel.input.dispatchEvent(new W.Event('input'));
  assert.equal(panel.list.querySelector('.rt-sub-empty').textContent, 'No communities match');
  assert.match(cssRule('[data-rt-feed-options] .rt-sub-icon-box img'), /object-position:center/);
  assert.match(cssRule('.rt-filter-field'), /height:32px/);
  assert.match(cssRule('.rt-filter-field'), /border-radius:16px/);
  assert.match(cssRule('[data-rt-feed-options] .rt-sub-icon-box img'), /position:absolute;inset:0/);
  assert.match(cssRule('[data-rt-feed-options] .rt-sub-icon-box'), /clip-path:circle\(50%/);
  assert.match(cssRule('.rt-filter-field:focus-within'), /border-color:var\(--color-neutral-content-weak/);
  assert.match(cssRule('.rt-filter-field .rt-filter-search:focus'), /outline:0;box-shadow:none/);
  assert.match(
    cssRule('[data-rt-feed-options] .rt-filter-note,[data-rt-feed-options] .rt-sub-empty'),
    /padding:8px 16px 8px 48px/
  );
});
test('wrapped submenu lists retain keyboard navigation, native handlers and teardown', async (t) => {
  const m = await menuSetup(t),
    { W, d } = m;
  d.clearActivityMenu();
  const native = d.activityMain || W.document.querySelector('.main-menu-container'),
    newRow = native.querySelector('[aria-label="New"]');
  const svg = W.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('icon-name', 'new-fill');
  newRow.prepend(svg);
  let clicks = 0;
  newRow.addEventListener('click', () => clicks++);
  d.ensureActivityMenu();
  const sort = d.menuGroups[0];
  sort.row.click();
  assert.equal(newRow.querySelector('svg').dataset.icon, 'new');
  const key = (el, value) =>
      el.dispatchEvent(new W.KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })),
    back = sort.sub.querySelector('.rt-sub-back');
  const list = sort.sub.querySelector('.rt-sub-list');
  list.getBoundingClientRect = () => ({ top: 100, bottom: 200 });
  newRow.getBoundingClientRect = () => ({ top: 100, bottom: 148 });
  sort.items.at(-1).getBoundingClientRect = () => ({ top: 210, bottom: 258 });
  key(back, 'ArrowDown');
  assert.equal(W.document.activeElement, newRow);
  key(newRow, 'End');
  assert.equal(W.document.activeElement, sort.items.at(-1));
  assert.equal(list.scrollTop, 58, 'keyboard reveals the focused row inside the list');
  key(W.document.activeElement, 'Home');
  assert.equal(W.document.activeElement, back);
  newRow.click();
  assert.equal(clicks, 1);
  key(back, 'Escape');
  assert.equal(W.document.activeElement, sort.row);
  m.group('Subreddit').click();
  const input = d.rtMenu.sub.input;
  input.focus();
  key(input, 'Home');
  assert.equal(W.document.activeElement, input, 'Home edits the query');
  key(input, 'Escape');
  assert.equal(d.openSubmenu, null);
  d.clearActivityMenu();
  assert.equal(newRow.querySelector('svg'), svg, 'native glyph identity and fill restored');
  newRow.click();
  assert.equal(clicks, 2);
});
test('profile search uses the same Feed options menu as the profile', async (t) => {
  const { W, d } = setup(t, { pre: ['feed-filters.js', 'community-icons.js'] });
  await d.ready;
  d.context = { ...d.context, view: 'search', q: 'fixture' };
  d.clearActivityMenu();
  d.ensureActivityMenu();
  assert.ok(W.document.querySelector('[data-rt-feed-options-host]'), 'shared profile menu host');
  assert.equal(
    d.rtMenu.sub.panel.head.lastElementChild.matches('.rt-filter-field'),
    true,
    'pill search field in the Subreddit header'
  );
  assert.equal(d.rtMenu.groups.sub.el.querySelector('.rt-menu-lead').dataset.icon, 'community');
  assert.equal(
    d.rtMenu.groups.date.sub.querySelector('[data-rt-option="any"] .rt-menu-lead').dataset.icon,
    'show'
  );
});

// Each route uses the same semantic icons, whether Reddit supplies a filled SVG or only a label.
for (const suffix of ['', 'submitted/', 'comments/'])
  for (const filled of [false, true])
    test(`Feed options icon matrix on /user/Example/${suffix} (${filled ? 'native filled SVGs' : 'labels only'})`, async (t) => {
      const { W, d } = setup(t, {
        url: 'https://www.reddit.com/user/Example/' + suffix,
        pre: ['feed-filters.js']
      });
      await d.ready;
      d.clearActivityMenu();
      const main = W.document.querySelector('.main-menu-container');
      const sorts = {
          New: 'new',
          Hot: 'hot',
          Top: 'top',
          Best: 'best',
          Relevance: 'search',
          Comments: 'comment',
          'Most comments': 'comment',
          Old: 'archive'
        },
        views = { Card: 'card', Classic: 'classic', Compact: 'classic' };
      main.innerHTML =
        '<div>Feed options</div>' +
        Object.keys(sorts)
          .map(
            (label) =>
              `<rpl-menu-item aria-label="${label}" tabindex="0">${filled ? '<svg icon-name="' + (label === 'Relevance' ? 'search' : label.toLowerCase()) + '-fill"><path d="M1 1h18v18H1z"/></svg>' : ''}${label}</rpl-menu-item>`
          )
          .join('') +
        '<div>View</div>' +
        Object.keys(views)
          .map(
            (label) =>
              `<rpl-menu-item aria-label="${label}">${filled ? '<svg icon-name="card-fill"></svg>' : ''}${label}</rpl-menu-item>`
          )
          .join('');
      const originals = [...main.querySelectorAll('rpl-menu-item')].map((row) => ({
        row,
        html: row.innerHTML,
        icon: row.querySelector('svg'),
        tab: row.getAttribute('tabindex')
      }));
      let clicks = 0;
      originals[0].row.addEventListener('click', () => clicks++);
      d.ensureActivityMenu();
      const assertIcon = (row, name) => {
        assert.ok(row, name + ' row exists');
        const svg = row.querySelector('.rt-menu-lead');
        assert.ok(svg, name + ' has a leading icon');
        assert.equal(svg.getAttribute('icon-name'), name);
        assert.equal(svg.getAttribute('width'), '16');
        assert.equal(svg.getAttribute('height'), '16');
        assert.equal(svg.getAttribute('viewBox'), '0 0 20 20');
        assert.equal(svg.getAttribute('aria-hidden'), 'true');
        assert.equal(svg.getAttribute('icon-name').endsWith('-fill'), false);
        const shared = W.RTFeedFilters.svgIcon(name, 16);
        if (shared)
          assert.deepEqual(
            [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d')),
            [...shared.querySelectorAll('path')].map((p) => p.getAttribute('d'))
          );
      };
      for (const [label, name] of Object.entries(sorts))
        assertIcon(d.menuGroups[0].sub.querySelector('[aria-label="' + label + '"]'), name);
      for (const [label, name] of Object.entries(views))
        assertIcon(d.menuGroups[1].sub.querySelector('[aria-label="' + label + '"]'), name);
      assertIcon(d.menuGroups[0].row, 'sort');
      assertIcon(d.menuGroups[1].row, 'card');
      for (const [key, name] of Object.entries({ all: 'show', hidden: 'hidden', deleted: 'deleted' }))
        assertIcon(d.activityMenu.querySelector('[data-rt-activity-filter="' + key + '"]'), name);
      assertIcon(d.activityMenu.querySelector('[data-rt-ui="activity-refresh"]'), 'refresh');
      for (const [key, row] of d.rtMenu.date) assertIcon(row, key === 'any' ? 'show' : 'calendar');
      const types = {
        text: 'text-post',
        textmedia: 'collection',
        poll: 'list-bulleted',
        image: 'image',
        gif: 'gif-post-outline',
        video: 'video',
        gallery: 'gallery',
        link: 'link',
        embed: 'browser',
        crosspost: 'rotate'
      };
      assert.equal(Boolean(d.rtMenu.all), suffix !== 'comments/');
      if (d.rtMenu.all) {
        assertIcon(d.rtMenu.all, 'show');
        for (const [key, name] of Object.entries(types)) assertIcon(d.rtMenu.types.get(key), name);
      }
      const panel = d.rtMenu.sub.panel;
      panel.render({
        entries: [
          { key: 'Example', count: 1 },
          { key: 'u_example', count: 1 }
        ],
        picked: [],
        source: 'loaded'
      });
      assertIcon(panel.list.querySelector('[data-rt-sub-all]'), 'show');
      for (const [key, name] of [
        ['Example', 'community'],
        ['u_example', 'author']
      ]) {
        const row = panel.list.querySelector('[data-rt-sub-row="' + key + '"]');
        assert.equal(row.querySelector('svg').getAttribute('icon-name'), name);
        assert.equal(row.querySelector('svg').getAttribute('width'), '16');
      }
      const style = W.document.createElement('style');
      style.textContent = menuCss;
      W.document.head.append(style);
      // Reddit's New icon is drawn filled like its other outline glyphs (stroking it again made a heavy blob, 2026-11-19).
      const sparkle = d.menuGroups[0].sub.querySelector('[aria-label="New"] svg'),
        appearance = W.getComputedStyle(sparkle);
      assert.notEqual(appearance.fill, 'none');
      assert.notEqual(appearance.stroke, 'currentColor');
      const archive = d.menuGroups[0].sub.querySelector('[aria-label="Old"] svg');
      assert.equal(archive.firstElementChild.getAttribute('fill-rule'), 'evenodd');
      assert.equal(archive.children.length, 2, 'hollow body and handle');
      originals[0].row.click();
      assert.equal(clicks, 1);
      d.clearActivityMenu();
      for (const { row, html, icon, tab } of originals) {
        assert.equal(row.parentElement, main);
        assert.equal(row.innerHTML, html, 'native presentation restored exactly');
        assert.equal(row.querySelector('svg'), icon, 'native SVG identity restored');
        assert.equal(row.getAttribute('tabindex'), tab);
      }
      originals[0].row.click();
      assert.equal(clicks, 2, 'native event handlers survive');
      assert.equal(W.RTFeedFilters.svgIcon('sort').getAttribute('fill'), 'none', 'Sort is a stroked outline');
      for (const name of W.RTFeedFilters.iconNames)
        assert.ok(W.RTFeedFilters.svgIcon(name), 'export renders ' + name);
    });

test('profile refresh stays hidden before Feed options mounts and while its native menu is replaced', async (t) => {
  const { d, W } = setup(t, { url: 'https://www.reddit.com/user/Example/comments/' });
  await d.ready;
  assert.equal(d.host.dataset.rtContext, 'profile');
  assert.equal(d.discover.hidden, true);
  d.clearActivityMenu();
  assert.equal(d.host.hasAttribute('data-rt-menu-ready'), false);
  assert.equal(d.discover.hidden, true);
  const old = W.document.querySelector('shreddit-sort-dropdown');
  old?.remove();
  await d.ensureActivityMenu();
  assert.equal(d.discover.hidden, true);
  let refreshes = 0;
  d.refreshActivity = async () => {
    refreshes++;
  };
  d.discover.click();
  assert.equal(refreshes, 1, 'hidden backing action still powers menu refresh');
});
test('your own profile’s tab bar gets a Removed tab like Saved and History, without reads, opening the Removed list', async (t) => {
  const { W, d, calls } = setup(t);
  defineTabgroup(W);
  W.document.querySelector('main').insertAdjacentHTML('afterbegin', profileTabs());
  ownProfileAccount(W);
  const urls = removedEntryNavigations(W);
  await d.ready;
  d.scan();
  const tab = removedTab(W);
  assert.ok(tab);
  assert.equal(tab.textContent.trim(), 'Removed');
  assert.equal(tab.getAttribute('slot'), 'page-4', 'after Reddit’s last tab');
  const group = W.document.querySelector('#profile-feed-tabgroup');
  assert.equal(
    group.pages,
    4,
    'Reddit’s tab group renders one more page slot (measured: it renders only "pages" slots)'
  );
  assert.equal(tab.id, 'profile-tab-removed_tab');
  assert.match(tab.className, /button-medium .*button-plain/);
  assert.doesNotMatch(tab.className, /tab-selected|bg-secondary-background-selected/);
  assert.equal(tab.hasAttribute('faceplate-tab-selected'), false);
  assert.equal(tab.tabIndex, -1);
  const href = new URL(tab.href);
  assert.equal(href.pathname, '/user/Example/hidden/');
  assert.equal(href.searchParams.get('rt_view'), 'removed');
  assert.equal(calls.length, 0, 'mounting the tab must not scan');
  assert.equal(
    d.activityMenu.querySelector('[data-rt-activity-filter="removed"]'),
    null,
    'no second entry in Feed options'
  );
  tab.click();
  assert.equal(urls.length, 1);
  assert.equal(urls[0].searchParams.get('rt_view'), 'removed');
  tab.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.equal(urls.length, 2, 'keyboard opens it too');
  d.scan();
  assert.equal(W.document.querySelectorAll('[data-rt-ui="removed-tab"]').length, 1, 'added once');
  const old = W.document.querySelector('#profile-feed-tabgroup');
  old.outerHTML = profileTabs();
  d.scan();
  assert.ok(removedTab(W), 'restored after Reddit redraws its tab bar');
});
test('the Removed tab is own-only and leaves after a sign-out or account switch', async (t) => {
  const { W, d } = setup(t);
  defineTabgroup(W);
  W.document.querySelector('main').insertAdjacentHTML('afterbegin', profileTabs());
  const app = ownProfileAccount(W, 'Other');
  await d.ready;
  d.scan();
  assert.equal(removedTab(W), null, 'another person’s profile');
  ownProfileAccount(W);
  d.scan();
  const tab = removedTab(W);
  assert.ok(tab);
  const urls = removedEntryNavigations(W);
  ownProfileAccount(W, 'Example', 't2_other');
  tab.click();
  assert.equal(urls.length, 0, 'a stale tab never navigates for another account');
  app.setAttribute('user-logged-in', 'false');
  d.scan();
  assert.equal(removedTab(W), null);
  assert.equal(W.document.querySelector('#profile-feed-tabgroup').pages, 3, 'the native count comes back');
});
// Measured 2026-11-17 (phone emulation, 4x CPU, fast flick up a long profile): each finished background card re-ordered the
// whole feed with forced layouts (~165 ms each), starving Reddit's own placeholder swaps, so the flick showed blank screens.
test('cards finished during a flick away from the feed end are reconciled once the scrolling stops', async (t) => {
  const { W, d, clock } = setup(t, { clock: true });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  let settles = 0,
    dedupes = 0;
  const settle = d.settleProfileBatch.bind(d),
    dedupe = d.deduplicate.bind(d);
  d.settleProfileBatch = () => {
    settles++;
    return settle();
  };
  d.deduplicate = () => {
    dedupes++;
    return dedupe();
  };
  d.scrollIdleMs = 30;
  d.batchInView = false;
  d.lastScrollAt = W.performance.now();
  d.reconcileFeed();
  d.reconcileFeed();
  d.reconcileFeed();
  assert.equal(dedupes, 0, 'nothing re-orders the feed mid-flick');
  await clock.tickAsync(80);
  assert.equal(dedupes, 1, 'one coalesced run after scrolling stops');
  assert.equal(settles, 1);
  d.lastScrollAt = W.performance.now();
  d.batchInView = true;
  d.reconcileFeed();
  assert.equal(dedupes, 2, 'near the feed end, new cards are published at once');
  d.lastScrollAt = undefined;
  d.batchInView = false;
  d.reconcileFeed();
  assert.equal(dedupes, 3, 'when not scrolling, it runs at once');
});

test('the Smooth long feeds setting marks the page for the feed bridge and clears with it', async (t) => {
  const { W, d } = setup(t, { settings: { postDiscovery: true, archiveDiscovery: false } });
  await d.ready;
  const html = W.document.documentElement;
  assert.equal(html.hasAttribute('data-rt-smooth-feed'), true, 'on by default');
  d.applySettings({ postDiscovery: true, archiveDiscovery: false, smoothFeeds: false });
  assert.equal(html.hasAttribute('data-rt-smooth-feed'), false);
  d.applySettings({ postDiscovery: true, archiveDiscovery: false, smoothFeeds: true });
  assert.equal(html.hasAttribute('data-rt-smooth-feed'), true);
  d.applySettings({ postDiscovery: false, archiveDiscovery: false, smoothFeeds: true });
  assert.equal(html.hasAttribute('data-rt-smooth-feed'), false, 'off with profile discovery');
});
// Phones (reported 2026-11-17): an archived comment's community name wrapped one letter per line because the long post
// title took the row. Like Reddit's own header, the community name stays on one line and the title wraps.
test('archived comment headers keep the community name on one line and let the post title wrap', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  await d.loadReddit();
  const post = W.RTPostModel.normalizeComment(
    {
      id: 'c9',
      author: 'Example',
      body: 'Deleted words',
      link_id: 't3_p9',
      link_title: 'A long post title that needs the remaining width on a narrow phone screen',
      subreddit: 'kanpur',
      created_utc: 1700000000
    },
    { source: 'arctic-shift' }
  );
  const node = W.document.createElement('div');
  d.renderArchivedNative(post, node);
  const card = node.querySelector('shreddit-profile-comment'),
    community = [...card.querySelectorAll('a')].find((a) => /r\/kanpur/.test(a.textContent)),
    title = card.querySelector('h2');
  assert.ok(
    community.classList.contains('whitespace-nowrap') && community.classList.contains('shrink-0'),
    'community never shrinks or wraps'
  );
  assert.ok(title.classList.contains('min-w-0'), 'the title takes the remaining width and wraps');
  assert.equal(title.classList.contains('inline-block'), false);
  const separator = community.nextElementSibling;
  assert.ok(separator.classList.contains('shrink-0'));
});
// Phones: profile search already opens its filters as Reddit's bottom sheet; Feed options on the profile feed used the
// desktop popover. Under 768 px it now opens as the same sheet over a dimmed backdrop.
test('on phones the profile Feed options opens as a bottom sheet with a backdrop that closes it', async (t) => {
  const { W, d } = setup(t);
  let phone = true;
  W.matchMedia = (query) => ({
    matches: /max-width/.test(query) ? phone : false,
    media: query,
    addEventListener() {},
    removeEventListener() {}
  });
  await d.ready;
  d.ensureActivityMenu();
  const dropdown = d.activityDropdown;
  assert.ok(dropdown, 'Feed options is mounted');
  // Reddit's popper lives in the dropdown's shadow root; the sheet style goes there.
  const shadow = dropdown.shadowRoot || dropdown.attachShadow({ mode: 'open' });
  const popper = W.document.createElement('rpl-popper');
  popper.attachShadow({ mode: 'open' }).innerHTML = '<div part="popup" class="popup"></div>';
  shadow.append(popper);
  d.ensureActivityMenu();
  assert.equal(dropdown.hasAttribute('data-rt-feed-sheet'), true);
  assert.equal(popper.hasAttribute('data-rt-sheet'), true);
  assert.match(
    [...popper.shadowRoot.querySelectorAll('style')].map((s) => s.textContent).join(''),
    /@media \(max-width:767\.98px\)\{:host\(\[data-rt-sheet\]\) \.popup\{position:fixed!important/
  );
  dropdown.setAttribute('open', '');
  await new Promise((r) => setImmediate(r));
  const find = () =>
    dropdown.shadowRoot.querySelector('[data-rt-ui="feed-sheet-scrim"]') ||
    W.document.querySelector('[data-rt-ui="feed-sheet-scrim"]');
  const scrim = find();
  assert.ok(scrim, 'a dimmed backdrop');
  scrim.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(dropdown.hasAttribute('open'), false, 'tapping it closes the sheet');
  assert.equal(find(), null);
  phone = false;
  dropdown.setAttribute('open', '');
  await new Promise((r) => setImmediate(r));
  assert.equal(find(), null, 'desktop keeps the popover');
});
test('on phones profile Feed options opens short pages that run the menu’s own options', async (t) => {
  const { W, d, clock } = setup(t, { clock: true, pre: ['feed-filters.js', 'feed-sheet.js'] });
  let phone = true;
  W.matchMedia = (query) => ({
    matches: /max-width/.test(query) ? phone : false,
    media: query,
    addEventListener() {},
    removeEventListener() {}
  });
  await d.ready;
  d.ensureActivityMenu();
  const dropdown = d.activityDropdown,
    button = dropdown.querySelector('button[data-rt-feed-trigger]');
  button.click();
  const sheet = W.document.querySelector('[data-rt-ui="feed-sheet"]');
  assert.ok(sheet, 'the Feed options sheet opens');
  assert.equal(dropdown.hasAttribute('open'), false, 'Reddit’s popup stays closed');
  assert.equal(sheet.querySelector('.rt-fsheet-title').textContent, 'Sort & filter');
  const rows = () => [...sheet.querySelectorAll('.rt-fsheet-row')];
  const label = (row) => row.querySelector('.rt-fsheet-label').textContent;
  const row = (name) => rows().find((r) => label(r) === name);
  assert.deepEqual(rows().map(label), [
    'Sort',
    'View',
    'Activity',
    'Date',
    'Post type',
    'Community',
    'Refresh activity'
  ]);
  row('Sort').click();
  assert.equal(sheet.querySelector('.rt-fsheet-title').textContent, 'Sort');
  assert.ok(row('New').getAttribute('href'), 'sort rows are Reddit’s own links');
  row('Top').click();
  assert.equal(sheet.querySelector('.rt-fsheet-title').textContent, 'Time range');
  assert.match(row('Today').getAttribute('href'), /sort=top&t=day/);
  sheet.querySelector('.rt-fsheet-back').click();
  sheet.querySelector('.rt-fsheet-back').click();
  row('Post type').click();
  assert.equal(row('All types').getAttribute('aria-pressed'), 'true');
  row('Videos').click();
  await clock.tickAsync(20);
  assert.equal(row('Videos').getAttribute('aria-pressed'), 'true');
  sheet.querySelector('.rt-fsheet-back').click();
  assert.match(row('Post type').textContent, /Videos/);
  row('Activity').click();
  row('Hidden').click();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.activityFilter, 'hidden', 'the menu’s own Activity option ran');
  assert.equal(
    W.document.querySelector('[data-rt-ui="feed-sheet"]'),
    null,
    'a single choice closes the sheet'
  );
  phone = false;
  button.click();
  assert.equal(W.document.querySelector('[data-rt-ui="feed-sheet"]'), null, 'desktop keeps Reddit’s menu');
});
test('the Feed options sheet fills the phone width in Reddit sheet style', () => {
  // structural: @media blocks do not apply at jsdom's default viewport
  const css = compactCss(fs.readFileSync('extension/post-discovery.css', 'utf8'));
  assert.match(
    css,
    /@media \(max-width:767\.98px\)\{rpl-dropdown\[data-rt-feed-sheet\]>\[slot="content"\]\{width:100%!important/
  );
});
// Reported 2026-11-17: the next card's status icon (z-index 1, later in the page) painted over an open three-dot menu,
// whose popup Reddit also places at z-index 1. At 0 it stays above its own card's link but under any open menu.
test('comment status icons stay under open card menus', (t) => {
  const dom = new JSDOM('<div class="rt-comment-source-host"><span class="rt-post-indicator"></span></div>');
  t.after(() => dom.window.close());
  applyStylesheet(dom.window);
  assert.equal(computed(dom.window.document.querySelector('.rt-post-indicator'), 'z-index'), '0');
});

test('the extension’s Feed options row sits where Reddit’s own Posts row puts it, and the hidden status never widens the page', async (t) => {
  // Live 2026-11-17: Reddit's Posts row is [faceplate-loader (0 wide), Feed options] with an 8px gap, so Feed options sits
  // 8px in from the tabs; our row on Comments sat flush, so switching Posts ↔ Comments slid the controls 8px and back.
  const dom = new JSDOM(
    '<main id="main-content"><div class="flex items-center gap-xs my-md"><shreddit-sort-dropdown></shreddit-sort-dropdown></div><shreddit-feed><shreddit-profile-comment comment-id="t1_native"></shreddit-profile-comment></shreddit-feed></main>',
    {
      url: 'https://www.reddit.com/user/Example/comments/',
      runScripts: 'outside-only',
      pretendToBeVisual: true
    }
  );
  const W = dom.window;
  for (const file of ['post-model.js', 'post-discovery.js'])
    W.eval(withRuntime(fs.readFileSync('extension/' + file, 'utf8')));
  const d = new W.RTPostDiscovery.Discovery({
    observe: false,
    autoDiscover: true,
    readSettings: async () => ({ 'rt-settings-v1': { postDiscovery: true, archiveDiscovery: false } }),
    nativeRenderer: async () => {},
    reddit: async (args) => {
      if (args.action === 'render-controls') {
        W.document.getElementById(args.target).innerHTML = nativeControls;
        return { rendered: true };
      }
      return { posts: [], hasMore: false, after: null };
    }
  });
  t.after(() => {
    d.destroy();
    W.close();
  });
  await d.ready;
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  const target = W.document.querySelector('[data-rt-ui="profile-controls"]');
  assert.ok(target, 'controls rendered by the extension');
  assert.equal(target.dataset.rtNativeInset, 'true');
  applyStylesheet(W);
  const setter = target.querySelector('shreddit-layout-event-setter');
  assert.ok(setter, 'Reddit’s own layout setter is inside the inset row');
  assert.equal(computed(setter, 'margin-inline-start'), '0.5rem', 'Reddit’s gap-xs after its empty loader');
  const status = W.document.querySelector('.rt-posts-status[data-error="false"]');
  assert.equal(
    computed(status, 'position'),
    'fixed',
    'the screen-reader status is fixed, so it cannot overflow sideways'
  );
  assert.equal(computed(status, 'left'), '0px');
  assert.equal(computed(status, 'top'), '0px');
});

test('native tab updates restore the own-profile Removed tab before the next paint', async (t) => {
  const { W, d } = setup(t);
  defineTabgroup(W);
  W.document.querySelector('main').insertAdjacentHTML('afterbegin', profileTabs());
  ownProfileAccount(W);
  await d.ready;
  d.ensureActivityMenu();
  const group = W.document.querySelector('#profile-feed-tabgroup'),
    old = removedTab(W);
  assert.ok(old);
  old.remove();
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(removedTab(W), 'native child replacement restores the tab in the mutation checkpoint');
  assert.equal(group.querySelectorAll('[data-rt-ui="removed-tab"]').length, 1);
});

test('no page-wide rule of ours changes the scrollbar: Reddit places its logo and columns by the page’s width with it', () => {
  for (const file of fs.readdirSync('extension').filter((f) => f.endsWith('.css') && f !== 'popup.css'))
    for (const [, selector, body] of fs
      .readFileSync('extension/' + file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (
        !selector
          .split(',')
          .some((part) => /^(html|body|:root)(\[[^\]]*\]|\.[\w-]+|:[\w-]+(\([^)]*\))?)*$/.test(part.trim()))
      )
        continue;
      assert.doesNotMatch(body, /scrollbar-gutter|scrollbar-width/, file + ': ' + selector.trim());
      if (!/data-rt-vs-viewer/.test(selector))
        assert.doesNotMatch(body, /(^|;|\s)overflow(-[xy])?\s*:/, file + ': ' + selector.trim());
    }
});

test('the early guard holds a signed-in profile fallback through the probe and restores it on failure', async (t) => {
  const { W, d } = setup(t, { reddit: async () => ({ blocked: false, reason: 'unavailable' }) });
  await d.ready;
  d.reset();
  const notice = blockedNotFoundPage(W),
    root = W.document.documentElement;
  W.chrome = { runtime: { id: 'fixture', sendMessage: () => new Promise(() => {}) } };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  assert.ok(root.hasAttribute('data-rt-blocked-profile-hold'));
  assert.ok(W.document.querySelector('[data-rt-ui="blocked-profile-loader"] shreddit-loading'));
  assert.equal(W.RTProfileNoticeGuard.notFoundNotice(), notice);
  d.scan();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(root.hasAttribute('data-rt-blocked-profile-hold'), false);
  assert.equal(W.document.querySelector('[data-rt-ui="blocked-profile-loader"]'), null);
  assert.ok(notice.isConnected);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: true, blockedProfiles: false } } }, 'local');
  assert.equal(root.hasAttribute('data-rt-blocked-profile-hold'), false);
  blockedNotFoundPage(W, { loggedIn: 'false' });
  W.RTProfileNoticeGuard.setEnabled(true, true);
  d.scan();
  assert.equal(W.RTProfileNoticeGuard.notFoundNotice(), null);
  assert.equal(root.hasAttribute('data-rt-blocked-profile-hold'), false);
});

test('Back to a loaded blocked profile restores its cards without the first-load halo above them', async (t) => {
  const { W, d, clock } = setup(t, {
    clock: true,
    reddit: async (input) =>
      input.action === 'blocked-probe' ? { blocked: true } : { posts: [raw()], hasMore: false }
  });
  await d.ready;
  d.reset();
  const notice = blockedNotFoundPage(W),
    app = notice.parentElement;
  W.chrome = { runtime: { id: 'fixture', sendMessage: () => new Promise(() => {}) } };
  W.eval(withRuntime(fs.readFileSync('extension/profile-notice.js', 'utf8')));
  d.scan();
  await new Promise((r) => setImmediate(r));
  await d.refreshActivity();
  await new Promise((r) => setImmediate(r));
  const root = W.document.documentElement,
    card = d.nodes.get('abc12'),
    profileUrl = W.location.pathname + W.location.search;
  assert.ok(card.isConnected);
  assert.equal(W.document.querySelector('[data-rt-ui="blocked-profile-loader"]'), null);
  // Open a post: Reddit replaces the page.
  W.history.pushState({}, '', '/r/example/comments/abc12/a_public_post/');
  const post = W.document.createElement('main');
  post.innerHTML = '<shreddit-post id="t3_abc12"></shreddit-post>';
  app.replaceChildren(post);
  W.RTProfileNoticeGuard.refresh([]);
  d.onRoute(new W.PopStateEvent('popstate'));
  await new Promise((r) => setImmediate(r));
  // Back: Reddit puts its cached profile page (the same not-found notice) back.
  W.history.replaceState({}, '', profileUrl);
  app.replaceChildren(notice);
  W.RTProfileNoticeGuard.refresh([]);
  d.onRoute(new W.PopStateEvent('popstate'));
  await clock.tickAsync(300);
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  assert.ok(card.isConnected, 'the same loaded cards come back');
  assert.equal(
    W.document.querySelector('[data-rt-ui="blocked-profile-loader"]'),
    null,
    'no halo above restored activity'
  );
  assert.equal(root.hasAttribute('data-rt-profile-scope-pending'), false);
});
