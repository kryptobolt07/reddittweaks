const { withRuntime } = require('../helpers/runtime.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { installClock } = require('../helpers/clock.cjs');

const EXT = path.join(__dirname, '../..', 'extension');
const postModelSrc = fs.readFileSync(path.join(EXT, 'post-model.js'), 'utf8');
const ergModelSrc = fs.readFileSync(path.join(EXT, 'comment-ergonomics-model.js'), 'utf8');
const feedFiltersSrc = fs.readFileSync(path.join(EXT, 'feed-filters.js'), 'utf8');
const visitsModelSrc = fs.readFileSync(path.join(EXT, 'thread-visits-model.js'), 'utf8');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const visitsStoreSrc = fs.readFileSync(path.join(EXT, 'thread-visits-store.js'), 'utf8');
const visitsBrokerSrc = fs.readFileSync(path.join(EXT, 'thread-visits-broker.js'), 'utf8');
const unreadSrc = fs.readFileSync(path.join(EXT, 'unread-comments.js'), 'utf8');

function loadModels() {
  const ctx = vm.createContext({
    URL,
    URLSearchParams,
    Date,
    Number,
    Math,
    Set,
    Map,
    Object,
    Array,
    RegExp,
    JSON,
    WeakMap,
    WeakRef,
    FinalizationRegistry
  });
  ctx.globalThis = ctx;
  vm.runInContext(withRuntime(postModelSrc), ctx);
  vm.runInContext(visitsModelSrc, ctx);
  return { PostModel: ctx.RTPostModel, VisitsModel: ctx.RTThreadVisitsModel };
}

function makeShredditPost(
  doc,
  { id, count, title = 'Example title', author = 'alice', sub = 'explainlikeimfive', withShadow = true }
) {
  const article = doc.createElement('article');
  const post = doc.createElement('shreddit-post');
  post.id = id;
  post.setAttribute('comment-count', String(count));
  post.setAttribute('post-title', title);
  post.setAttribute('author', author);
  post.setAttribute('subreddit-name', sub);
  post.setAttribute('subreddit-prefixed-name', 'r/' + sub);
  post.setAttribute('permalink', `/r/${sub}/comments/${id.replace(/^t3_/, '')}/slug/`);
  if (withShadow) {
    const sr = post.attachShadow({ mode: 'open' });
    sr.innerHTML = `<div class="shreddit-post-container"><a name="comments-action-button" data-post-click-location="comments-button"><span class="rpl-cab--content"><faceplate-number number="${count}">${count}</faceplate-number></span></a></div>`;
  }
  article.append(post);
  return { article, post };
}

function makeShredditComment(
  doc,
  { thingid, created, author = 'bob', depth = 0, body = 'Hello world', open = true }
) {
  const c = doc.createElement('shreddit-comment');
  c.setAttribute('thingid', thingid);
  c.setAttribute('created', created);
  c.setAttribute('author', author);
  c.setAttribute('depth', String(depth));
  const details = doc.createElement('details');
  if (open) {
    details.open = true;
    details.setAttribute('open', '');
  }
  const summary = doc.createElement('summary');
  summary.innerHTML = `<div slot="commentMeta"><span>${author}</span></div>`;
  const grid = doc.createElement('div');
  grid.className = 'comment-main-grid';
  const bodyCol = doc.createElement('div');
  bodyCol.className = 'min-w-0 col-start-2';
  const bodySlot = doc.createElement('div');
  bodySlot.setAttribute('slot', 'comment');
  bodySlot.textContent = body;
  bodyCol.append(bodySlot);
  const children = doc.createElement('div');
  children.id = 'comment-children';
  grid.append(bodyCol, children);
  details.append(summary, grid);
  c.append(details);
  return { comment: c, details, summary, bodySlot, children };
}

let unreadClock = null;
function createRuntimeEnv({
  url = 'https://www.reddit.com/r/explainlikeimfive/',
  loggedInId = 't2_user1',
  selfUsername = 'me_user',
  width = 1280
} = {}) {
  const dom = new JSDOM(
    `<!doctype html><html><head></head><body><shreddit-app user-logged-in="${loggedInId ? 'true' : 'false'}" logged-in-user-id="${loggedInId || ''}" user-name="${selfUsername}"></shreddit-app><main></main></body></html>`,
    { url, runScripts: 'outside-only', pretendToBeVisual: true }
  );
  const { window } = dom;
  unreadClock = installClock(null, window); // virtual time; the window is discarded with the test
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  window.__rtUnreadCommentsTest = true;
  window.scrollTo = ({ top } = {}) => {
    window.__lastScrollTop = top;
  };
  window.requestAnimationFrame = (fn) => window.setTimeout(fn, 0);
  window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  const ctx = dom.getInternalVMContext();
  vm.runInContext(withRuntime(postModelSrc), ctx);
  vm.runInContext(ergModelSrc, ctx);
  vm.runInContext(visitsModelSrc, ctx);
  vm.runInContext(unreadSrc, ctx);
  return { dom, window, document: window.document };
}

test('RTThreadVisitsModel: visit recording, quick revisits, permalink preservation, TTL pruning, and delta math', () => {
  const { VisitsModel } = loadModels();
  const t0 = 1764500000000;
  // First visit: previousVisit is 0
  const r1 = VisitsModel.recordVisit(null, 't3_abc123', { count: 20, now: t0, retentionDays: 30 });
  assert.equal(r1.previousVisit, 0);
  assert.equal(r1.previousCount, null);
  assert.equal(r1.entry.count, 20);
  assert.deepEqual([...r1.entry.visits], [t0]);

  // A quick return records another visit and uses the earlier timestamp as its cutoff.
  const r2 = VisitsModel.recordVisit(r1.ledger, 't3_abc123', {
    count: 22,
    now: t0 + 30_000,
    retentionDays: 30
  });
  assert.equal(r2.previousVisit, t0);
  assert.deepEqual([...r2.entry.visits], [t0, t0 + 30_000]);
  assert.equal(r2.entry.count, 22);

  // A later return uses the actual time of the quick visit.
  const t2 = t0 + 2 * 60 * 60 * 1000;
  const r3 = VisitsModel.recordVisit(r2.ledger, 't3_abc123', { count: 39, now: t2, retentionDays: 30 });
  assert.equal(r3.previousVisit, t0 + 30_000);
  assert.equal(r3.previousCount, 22);
  assert.deepEqual([...r3.entry.visits], [t0, t0 + 30_000, t2]);
  assert.equal(VisitsModel.computeNewCount(r3.entry, 50), 11);
  assert.equal(VisitsModel.computeNewCount(r3.entry, 35), 0);

  // Permalink revisit with count=0 must NOT clobber existing count=39
  const rPerm = VisitsModel.recordVisit(r3.ledger, 't3_abc123', {
    count: 0,
    now: t2 + 10 * 60_000,
    isPermalink: true
  });
  assert.equal(rPerm.entry.count, 39);

  // Self-reply credit advances count without changing visit array length
  const rSelf = VisitsModel.creditSelfReply(rPerm.ledger, 't3_abc123', { delta: 1, now: t2 + 11 * 60_000 });
  assert.equal(rSelf.entry.count, 40);
  assert.equal(rSelf.entry.lastVisit, rPerm.entry.lastVisit);
  assert.equal(VisitsModel.computeNewCount(rSelf.entry, 40), 0);

  // TTL pruning removes entries older than 7 days when retentionDays=7
  const pruned = VisitsModel.normalizeLedger(rSelf.ledger, { now: t2 + 8 * 86400_000, retentionDays: 7 });
  assert.equal(Object.keys(pruned.posts).length, 0);

  // Own-comment exclusion
  assert.equal(
    VisitsModel.isCommentUnread(t2 + 5000, t2, { author: 'MeUser', selfUsername: 'meuser', skipOwn: true }),
    false
  );
  assert.equal(
    VisitsModel.isCommentUnread(t2 + 5000, t2, { author: 'MeUser', selfUsername: 'meuser', skipOwn: false }),
    true
  );
  assert.equal(
    VisitsModel.isCommentUnread(t2 + 5000, t2, { author: 'Other', selfUsername: 'meuser', skipOwn: true }),
    true
  );
  assert.equal(
    VisitsModel.isCommentUnread(t2 - 5000, t2, { author: 'Other', selfUsername: 'meuser', skipOwn: true }),
    false
  );
});

test('RTThreadVisitsBroker: per-account isolation, incognito gating, and settings export exclusion', async () => {
  const store = {};
  const broadcasts = [];
  const listeners = [];
  const chrome = {
    runtime: {
      id: 'ext-1',
      getURL: (p) => 'chrome-extension://ext-1/' + p,
      onMessage: { addListener: (fn) => listeners.push(fn) }
    },
    storage: {
      local: {
        get: async (keys) => {
          if (keys == null) return { ...store };
          const arr = Array.isArray(keys) ? keys : [keys];
          const out = {};
          for (const k of arr) if (k in store) out[k] = store[k];
          return out;
        },
        set: async (patch) => Object.assign(store, patch),
        remove: async (keys) => {
          for (const k of [].concat(keys)) delete store[k];
        }
      }
    },
    tabs: {
      query: async () => [
        { id: 1, incognito: false },
        { id: 2, incognito: true }
      ],
      sendMessage: async (tabId, msg) => {
        broadcasts.push({ tabId, msg });
      }
    }
  };
  store['rt-settings-v1'] = { unreadComments: true, unreadTrackPrivate: false, unreadRetentionDays: 30 };

  const ctx = vm.createContext({
    chrome,
    URL,
    Date,
    Number,
    Math,
    Set,
    Map,
    Object,
    Array,
    RegExp,
    JSON,
    Promise,
    Error,
    WeakMap,
    WeakRef,
    FinalizationRegistry,
    indexedDB: new IDBFactory(),
    IDBKeyRange
  });
  ctx.globalThis = ctx;
  vm.runInContext(withRuntime(postModelSrc), ctx);
  vm.runInContext(visitsModelSrc, ctx);
  vm.runInContext(visitsStoreSrc, ctx);
  vm.runInContext(withRuntime(visitsBrokerSrc), ctx);
  const broker = ctx.RTThreadVisitsBroker;

  const redditSender = (incognito = false) => ({
    id: 'ext-1',
    frameId: 0,
    url: 'https://www.reddit.com/r/test/comments/abc123/',
    tab: { id: 1, incognito }
  });
  const popupSender = { id: 'ext-1', frameId: 0, url: 'chrome-extension://ext-1/popup.html' };

  // Incognito tab MUST NOT record or read when unreadTrackPrivate is false
  const incRes = await broker.handle(
    { action: 'visit', owner: 't2_acct1', postId: 't3_abc123', count: 15 },
    redditSender(true)
  );
  assert.equal(incRes.recorded, false);
  assert.equal(incRes.incognitoSkipped, true);
  assert.equal(store['rt-thread-visits-v1:t2_acct1'], undefined);

  // Normal tab records under t2_acct1 only (never leaks to t2_acct2)
  const v1 = await broker.handle(
    { action: 'visit', owner: 't2_acct1', postId: 't3_abc123', count: 15 },
    redditSender(false)
  );
  assert.equal(v1.recorded, true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(
    broadcasts.some((b) => b.tabId === 1 && b.msg.action === 'updated'),
    true
  );
  assert.equal(
    broadcasts.some((b) => b.tabId === 2),
    false
  ); // never broadcast to incognito tab

  const otherAcct = await broker.handle(
    { action: 'lookup-batch', owner: 't2_acct2', postIds: ['t3_abc123'] },
    redditSender(false)
  );
  assert.deepEqual(JSON.parse(JSON.stringify(otherAcct.entries)), {});

  // Settings JSON export must NEVER contain visit history keys
  const exported = ctx.RTPostModel.exportSettingsPayload(store['rt-settings-v1'], '0.69.1');
  assert.equal(JSON.stringify(exported).includes('t3_abc123'), false);

  // Stats & Clear require popup sender
  await assert.rejects(() => broker.handle({ action: 'clear' }, redditSender(false)));
  const stats = await broker.handle({ action: 'stats' }, popupSender);
  assert.equal(stats.posts, 1);
  assert.equal(stats.accounts, 1);
  assert.deepEqual({ ...stats.byOwner }, { t2_acct1: 1 });
  assert.equal(
    Object.keys(store).some((key) => key.startsWith('rt-thread-visits')),
    false,
    'visits are not one ever-growing storage value'
  );
  // One account's visits can be cleared without the others.
  await broker.handle(
    { action: 'visit', owner: 't2_acct2', postId: 't3_def456', count: 1 },
    redditSender(false)
  );
  await assert.rejects(() => broker.handle({ action: 'clear', owner: 'not an account' }, popupSender));
  await broker.handle({ action: 'clear', owner: 't2_acct1' }, popupSender);
  assert.deepEqual({ ...(await broker.handle({ action: 'stats' }, popupSender)).byOwner }, { t2_acct2: 1 });
  await broker.handle({ action: 'clear' }, popupSender);
  assert.deepEqual({ ...(await broker.handle({ action: 'stats' }, popupSender)).byOwner }, {});
});

function visitsStore({ now = { t: 1764500000000 }, legacy = null } = {}) {
  const ctx = vm.createContext({
    URL,
    Date,
    Number,
    Math,
    Set,
    Map,
    Object,
    Array,
    RegExp,
    JSON,
    Promise,
    Error,
    indexedDB: new IDBFactory(),
    IDBKeyRange
  });
  ctx.globalThis = ctx;
  vm.runInContext(visitsModelSrc, ctx);
  vm.runInContext(visitsStoreSrc, ctx);
  const store = ctx.RTThreadVisitsStore.create({ indexedDB: ctx.indexedDB, now: () => now.t, legacy });
  const visit = (owner, post, count = 1) =>
    store.update(owner, post, (ledger) =>
      ctx.RTThreadVisitsModel.recordVisit(ledger, post, { count, now: now.t })
    );
  return { ctx, store, now, visit };
}

test('thread visits: one record per post, capped per account, expired ones dropped for every account', async () => {
  const { store, now, visit } = visitsStore();
  for (let i = 0; i < 6; i++) {
    await store.update(
      't2_a',
      't3_p' + i,
      (l) => ({ changed: true, entry: { count: i, visits: [now.t], lastVisit: now.t } }),
      { max: 4 }
    );
    now.t += 1000;
  }
  assert.deepEqual({ ...(await store.counts()) }, { t2_a: 4 }, 'the oldest leave first');
  assert.deepEqual(Object.keys(await store.read('t2_a', ['t3_p0', 't3_p1', 't3_p2', 't3_p5'])), [
    't3_p2',
    't3_p5'
  ]);
  await visit('anon', 't3_p5');
  await visit('t2_b', 't3_x');
  assert.deepEqual({ ...(await store.counts()) }, { anon: 1, t2_a: 4, t2_b: 1 });
  const again = await visit('t2_b', 't3_x', 9);
  assert.equal(again.previousCount, 1);
  now.t += 8 * 86400000;
  assert.deepEqual(
    Object.keys(await store.read('t2_a', ['t3_p5'], { retentionDays: 7 })),
    [],
    'expired visits are never read'
  );
  await visit('t2_b', 't3_new');
  await store.prune(7);
  assert.deepEqual(
    { ...(await store.counts()) },
    { t2_b: 1 },
    'accounts that are not signed in are pruned too'
  );
  await store.clear('t2_b');
  assert.deepEqual({ ...(await store.counts()) }, {});
});

test('thread visits kept as one value by an earlier build move over once, and stay put when that fails', async () => {
  const t = 1764500000000,
    values = {
      'rt-thread-visits-v1:t2_a': {
        schema: 1,
        posts: { t3_one: { count: 5, visits: [t - 5000], lastVisit: t - 5000 } }
      },
      'rt-thread-visits-v1:anon': {
        schema: 1,
        posts: { t3_two: { count: 1, visits: [t - 9000], lastVisit: t - 9000 } }
      }
    };
  let fails = true,
    removed = 0;
  const { store } = visitsStore({
    now: { t },
    legacy: {
      keys: async () => Object.keys(values),
      get: async (keys) => {
        if (fails) throw Error('busy');
        return Object.fromEntries(keys.map((k) => [k, values[k]]));
      },
      remove: async (keys) => {
        removed++;
        for (const k of keys) delete values[k];
      }
    }
  });
  await assert.rejects(() => store.counts());
  assert.equal(Object.keys(values).length, 2);
  fails = false;
  assert.equal((await store.read('t2_a', ['t3_one'])).t3_one.count, 5);
  assert.deepEqual({ ...(await store.counts()) }, { anon: 1, t2_a: 1 });
  assert.equal(removed, 1);
  assert.deepEqual(values, {});
});

test('RTUnreadComments runtime: shadow DOM feed "(N new)" badges, SPA Feed->Post->Feed transitions, collapsed "+N new", and clean opt-out', async () => {
  const { window, document } = createRuntimeEnv({ width: 1280 });
  const main = document.querySelector('main');
  const feed = document.createElement('shreddit-feed');
  const p1 = makeShredditPost(document, { id: 't3_post1', count: 34 });
  const p2 = makeShredditPost(document, { id: 't3_post2', count: 10 });
  const pUnvisited = makeShredditPost(document, { id: 't3_unseen1', count: 8 });
  const pMuted = makeShredditPost(document, { id: 't3_muted1', count: 40 });
  pMuted.article.setAttribute('data-rt-muted', 'true');
  feed.append(p1.article, p2.article, pUnvisited.article, pMuted.article);
  main.append(feed);

  const tOld = Date.now() - 3 * 60 * 60 * 1000;
  const ledger = {
    t3_post1: { count: 17, visits: [tOld], lastVisit: tOld },
    t3_post2: { count: 10, visits: [tOld], lastVisit: tOld },
    t3_muted1: { count: 5, visits: [tOld], lastVisit: tOld }
  };
  const calls = [];
  const send = async (msg) => {
    calls.push(msg);
    if (msg.action === 'lookup-batch') {
      const entries = {};
      for (const id of msg.postIds) if (ledger[id]) entries[id] = ledger[id];
      return { ok: true, owner: msg.owner, entries };
    }
    if (msg.action === 'visit') {
      const prev = ledger[msg.postId];
      const entry = {
        count: msg.count ?? 0,
        visits: [...(prev?.visits || []), Date.now()],
        lastVisit: Date.now()
      };
      ledger[msg.postId] = entry;
      return {
        ok: true,
        recorded: true,
        entry,
        previousVisit: prev?.lastVisit || 0,
        previousCount: prev?.count ?? null,
        previousVisits: prev?.visits || []
      };
    }
    if (msg.action === 'mark-read') {
      const entry = { count: msg.count ?? 34, visits: [Date.now()], lastVisit: Date.now() };
      ledger[msg.postId] = entry;
      return { ok: true, recorded: true, entry };
    }
    return { ok: true };
  };

  const ctrl = new window.RTUnreadComments.Controller({ win: window, doc: document, send, observe: false });
  ctrl.configure({ unreadComments: true, unreadFeedBadge: true, unreadTheme: 'gold', unreadSkipOwn: true });
  await unreadClock.tickAsync(60);

  // Feed badge renders inside shadowRoot for post1 (17 new), NOT post2 (0 new), NOT muted post
  const b1 = p1.post.shadowRoot.querySelector('[data-rt-unread-badge="true"]');
  assert.ok(b1);
  assert.equal(b1.textContent, '17 new');
  assert.equal(p2.post.shadowRoot.querySelector('[data-rt-unread-badge="true"]'), null);
  assert.equal(pMuted.post.shadowRoot.querySelector('[data-rt-unread-badge="true"]'), null);

  // SPA Transition Phase 1: URL changes to /comments/post1/ WHILE stale feed is STILL in DOM (636ms live window!)
  window.history.pushState({}, '', '/r/explainlikeimfive/comments/post1/slug/');
  ctrl.onRoute();
  await unreadClock.tickAsync(20);
  // Must NOT record visit yet because t3_post1 is still inside <shreddit-feed>!
  assert.equal(calls.filter((c) => c.action === 'visit').length, 0);

  // SPA Transition Phase 2: Feed swaps out, real post page <shreddit-post> + <shreddit-comment-tree> mounts
  main.replaceChildren();
  const postPageCard = makeShredditPost(document, { id: 't3_post1', count: 34 });
  const tree = document.createElement('shreddit-comment-tree');
  const cOld = makeShredditComment(document, {
    thingid: 't1_old',
    created: new Date(tOld - 60_000).toISOString(),
    author: 'alice',
    depth: 0,
    open: false
  });
  const cNewChild = makeShredditComment(document, {
    thingid: 't1_newchild',
    created: new Date(tOld + 60_000).toISOString(),
    author: 'charlie',
    depth: 1
  });
  cOld.children.append(cNewChild.comment);
  const cNewRoot = makeShredditComment(document, {
    thingid: 't1_newroot',
    created: new Date(tOld + 120_000).toISOString(),
    author: 'dave',
    depth: 0
  });
  const cOwnNew = makeShredditComment(document, {
    thingid: 't1_own',
    created: new Date(tOld + 180_000).toISOString(),
    author: 'me_user',
    depth: 0
  });
  tree.append(cOld.comment, cNewRoot.comment, cOwnNew.comment);
  main.append(postPageCard.post, tree);

  ctrl.onRoute();
  await unreadClock.tickAsync(30);

  assert.equal(calls.filter((c) => c.action === 'visit').length, 1);
  // Bar mounted directly before <shreddit-comment-tree>
  const bar = document.querySelector('[data-rt-ui="unread-bar"]');
  assert.ok(bar);
  assert.equal(bar.nextElementSibling, tree);
  // Highlighting accuracy: old=false, newChild=true, newRoot=true, own=false (unreadSkipOwn=true)
  assert.equal(cOld.comment.getAttribute('data-rt-unread-comment'), null);
  assert.equal(cNewChild.comment.getAttribute('data-rt-unread-comment'), 'true');
  assert.equal(cNewRoot.comment.getAttribute('data-rt-unread-comment'), 'true');
  assert.equal(cOwnNew.comment.getAttribute('data-rt-unread-comment'), null);
  // Honest completeness counter: 2 shown of 17 total delta
  assert.equal(bar.querySelector('.rt-unread-count').textContent, '2 of 17 new');
  // Collapsed parent cOld shows "+1 new" pill inside its <summary> meta slot!
  const collapsedPill = cOld.summary.querySelector('[data-rt-unread-collapsed="true"]');
  assert.ok(collapsedPill);
  assert.equal(collapsedPill.textContent, '+1 new');

  // Stepping Next expands the collapsed parent <details> automatically!
  ctrl.stepNewComment(1);
  assert.equal(cOld.details.open, true);

  // Same-post sort change (?sort=new) must NOT re-record visit or lose previous baseline!
  window.history.replaceState({}, '', '/r/explainlikeimfive/comments/post1/slug/?sort=new');
  ctrl.onRoute();
  await unreadClock.tickAsync(20);
  assert.equal(calls.filter((c) => c.action === 'visit').length, 1);
  assert.equal(cNewRoot.comment.getAttribute('data-rt-unread-comment'), 'true');

  // SPA Back Transition (Post -> Feed): while outgoing post is STILL in DOM, highlights stay frozen (zero unfiltered flash);
  // the instant the outgoing post detaches and Feed mounts, bar is removed cleanly and visited post1 has 0 new (no badge!)
  window.history.pushState({}, '', '/r/explainlikeimfive/');
  ctrl.onRoute();
  assert.ok(
    document.querySelector('[data-rt-ui="unread-bar"]'),
    'keeps outgoing post frozen while still in DOM'
  );
  main.replaceChildren(feed);
  ctrl.onMutations([feed], [postPageCard.post]);
  assert.equal(document.querySelector('[data-rt-ui="unread-bar"]'), null);
  await unreadClock.tickAsync(40);
  assert.equal(p1.post.shadowRoot.querySelector('[data-rt-unread-badge="true"]'), null);

  // Visited dimming & unvisited post accents work independently or combined and clean up immediately
  ctrl.configure({
    unreadComments: true,
    unreadFeedBadge: true,
    unreadDimVisited: 'both',
    unreadUnvisitedTheme: 'blue'
  });
  assert.equal(
    p1.post.getAttribute('data-rt-visited-post'),
    'true',
    'visited post gets dimmed when mode is both'
  );
  assert.equal(
    p1.post.getAttribute('data-rt-unvisited-post'),
    null,
    'visited post does not get unvisited accent'
  );
  assert.equal(pUnvisited.post.getAttribute('data-rt-visited-post'), null, 'unvisited post is not dimmed');
  assert.equal(
    pUnvisited.post.getAttribute('data-rt-unvisited-post'),
    'true',
    'unvisited post gets calibrated accent'
  );
  ctrl.configure({ unreadComments: true, unreadFeedBadge: true, unreadDimVisited: 'off' });
  assert.equal(p1.post.getAttribute('data-rt-visited-post'), null, 'turning mode off clears visited dimming');
  assert.equal(
    pUnvisited.post.getAttribute('data-rt-unvisited-post'),
    null,
    'turning mode off clears unvisited accents'
  );
  ctrl.configure({ unreadComments: false });
  assert.equal(document.querySelector('[data-rt-ui="unread-bar"]'), null);
  assert.equal(p1.post.shadowRoot.querySelector('style[data-rt-unread-shadow]'), null);
  ctrl.destroy();
});

test('RTUnreadComments UI: styled desktop popover and phone RTFeedSheet replace raw select', async () => {
  const { window, document } = createRuntimeEnv({
    url: 'https://www.reddit.com/r/test/comments/pop1/slug/',
    width: 1280
  });
  const main = document.querySelector('main');
  const now = Date.now();
  const tOld = now - 3600_000;
  const postCard = makeShredditPost(document, { id: 't3_pop1', count: 5 });
  const tree = document.createElement('shreddit-comment-tree');
  const c1 = makeShredditComment(document, {
    thingid: 't1_p1',
    created: new Date(now - 600_000).toISOString(),
    author: 'alice'
  });
  tree.append(c1.comment);
  main.append(postCard.post, tree);

  const send = async (msg) => {
    if (msg.action === 'visit') {
      return {
        ok: true,
        recorded: true,
        entry: { count: 5, visits: [tOld, now], lastVisit: now },
        previousVisit: tOld,
        previousCount: 4,
        previousVisits: [tOld]
      };
    }
    return { ok: true };
  };

  const ctrl = new window.RTUnreadComments.Controller({ win: window, doc: document, send, observe: false });
  ctrl.configure({ unreadComments: true, unreadTheme: 'gold' });
  await unreadClock.tickAsync(30);

  const bar = document.querySelector('[data-rt-ui="unread-bar"]');
  assert.ok(bar);
  assert.equal(bar.querySelector('select'), null, 'no raw browser <select> inside unread bar');
  const trigger = bar.querySelector('.rt-unread-trigger');
  assert.ok(trigger);
  assert.equal(c1.comment.getAttribute('data-rt-unread-comment'), 'true');
  assert.equal(c1.comment.querySelector('[slot="comment"]').getAttribute('data-rt-unread-body'), 'true');

  // Open desktop unified drill-down menu, drill into Time window submenu (no repeated clock icons), then select "Off"
  trigger.click();
  const pop = document.querySelector('[data-rt-ui="unread-menu"]');
  assert.ok(pop);
  const timeRow = pop.querySelector('[data-rt-submenu="time"]');
  assert.ok(timeRow, 'top-level menu has Time window drill-down row');
  timeRow.click();
  assert.equal(pop.hasAttribute('data-rt-drill'), true);
  const presetOpt = pop.querySelector('[data-rt-option="preset:1h"]');
  assert.ok(presetOpt, 'Time window submenu lists relative presets');
  assert.equal(presetOpt.querySelectorAll('svg').length, 0, 'submenu preset rows omit repeated clock icons');
  pop.querySelector('.rt-sub-back').click();
  assert.equal(pop.hasAttribute('data-rt-drill'), false);
  const offBtn = [...pop.querySelectorAll('[role="menuitemradio"]')].find((b) =>
    b.textContent.includes('Off')
  );
  assert.ok(offBtn);
  offBtn.click();
  assert.equal(document.querySelector('[data-rt-ui="unread-menu"]'), null);
  assert.equal(c1.comment.getAttribute('data-rt-unread-comment'), null);
  assert.equal(c1.comment.querySelector('[slot="comment"]').getAttribute('data-rt-unread-body'), null);

  // Phone viewport delegates to RTFeedSheet.open
  let sheetOpened = false;
  window.innerWidth = 412;
  window.RTFeedSheet = {
    open(opts) {
      sheetOpened = true;
      assert.equal(opts.title, 'Highlight new comments');
      const parents = [],
        children = [];
      opts.build(document.createElement('div'), {
        row: (row) => parents.push(row),
        divider() {},
        push: (view) => view.build(document.createElement('div'), { row: (row) => children.push(row) })
      });
      const previous = parents.find((row) => row.label === 'Previous visits');
      previous.onSelect();
      assert.deepEqual(
        children.map((row) => row.label),
        ['Last visit']
      );
      const timestamp = new Date(tOld).toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      });
      assert.equal(previous.subtitle, `Last visit · ${timestamp}`);
      assert.equal(children[0].subtitle, timestamp);
      return { close() {} };
    }
  };
  trigger.click();
  assert.equal(sheetOpened, true);
  ctrl.destroy();
});

test('RTUnreadComments runtime: rapid Post A -> Post B race guard, streaming batches, self-reply credit, and phone compact badge', async () => {
  const { window, document } = createRuntimeEnv({ url: 'https://www.reddit.com/r/test/', width: 412 });
  const main = document.querySelector('main');

  // Phone viewport renders compact (+12) badge
  const feed = document.createElement('shreddit-feed');
  const fp = makeShredditPost(document, { id: 't3_phone1', count: 22 });
  feed.append(fp.article);
  main.append(feed);

  let resolvePostA;
  const selfCredits = [];
  const tOld = Date.now() - 3600_000;
  const send = async (msg) => {
    if (msg.action === 'lookup-batch') {
      return {
        ok: true,
        owner: msg.owner,
        entries: { t3_phone1: { count: 10, visits: [tOld], lastVisit: tOld } }
      };
    }
    if (msg.action === 'visit' && msg.postId === 't3_posta') {
      return new Promise((resolve) => {
        resolvePostA = resolve;
      });
    }
    if (msg.action === 'visit' && msg.postId === 't3_postb') {
      return {
        ok: true,
        recorded: true,
        entry: { count: 5, visits: [tOld, Date.now()], lastVisit: Date.now() },
        previousVisit: tOld,
        previousCount: 3,
        previousVisits: [tOld]
      };
    }
    if (msg.action === 'self-reply') {
      selfCredits.push(msg);
      return {
        ok: true,
        recorded: true,
        entry: { count: 6, visits: [tOld, Date.now()], lastVisit: Date.now() }
      };
    }
    return { ok: true };
  };

  const ctrl = new window.RTUnreadComments.Controller({ win: window, doc: document, send, observe: false });
  ctrl.configure({ unreadComments: true, unreadFeedBadge: true, unreadSkipOwn: true });
  await unreadClock.tickAsync(60);

  assert.equal(fp.post.shadowRoot.querySelector('[data-rt-unread-badge="true"]').textContent, '+12');

  // Navigate to Post A (visit request hangs in flight)
  window.history.pushState({}, '', '/r/test/comments/posta/slug/');
  main.replaceChildren();
  const postA = makeShredditPost(document, { id: 't3_posta', count: 20 });
  const treeA = document.createElement('shreddit-comment-tree');
  main.append(postA.post, treeA);
  ctrl.onRoute();
  assert.equal(typeof resolvePostA, 'function');

  // Rapidly navigate to Post B BEFORE Post A's worker response resolves!
  window.history.pushState({}, '', '/r/test/comments/postb/slug/');
  main.replaceChildren();
  const postB = makeShredditPost(document, { id: 't3_postb', count: 5 });
  const treeB = document.createElement('shreddit-comment-tree');
  const cB1 = makeShredditComment(document, {
    thingid: 't1_b1',
    created: new Date(tOld + 60_000).toISOString(),
    author: 'other'
  });
  treeB.append(cB1.comment);
  main.append(postB.post, treeB);
  ctrl.onRoute();
  await unreadClock.tickAsync(20);

  // Now resolve stale Post A response — MUST be ignored by routeGen guard!
  resolvePostA({
    ok: true,
    recorded: true,
    entry: { count: 20, visits: [tOld], lastVisit: tOld },
    previousVisit: tOld - 999999,
    previousCount: 1,
    previousVisits: [tOld - 999999]
  });
  await unreadClock.tickAsync(20);
  assert.equal(ctrl.session.postId, 't3_postb');
  assert.equal(ctrl.session.previousCount, 3);

  // Streaming batch ("View more comments") arrives dynamically
  const cStreamed = makeShredditComment(document, {
    thingid: 't1_b2',
    created: new Date(tOld + 120_000).toISOString(),
    author: 'stream_user'
  });
  treeB.append(cStreamed.comment);
  ctrl.onNodesAdded([cStreamed.comment]);
  await unreadClock.tickAsync(20);
  assert.equal(cStreamed.comment.getAttribute('data-rt-unread-comment'), 'true');
  assert.equal(document.querySelector('.rt-unread-count').textContent, '2 new');

  // Self-reply submission credits count and is NOT highlighted
  const comp = document.createElement('shreddit-composer');
  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  comp.append(submitBtn);
  main.append(comp);
  submitBtn.click();
  const ownReply = makeShredditComment(document, {
    thingid: 't1_self1',
    created: new Date().toISOString(),
    author: 'me_user'
  });
  treeB.append(ownReply.comment);
  ctrl.onNodesAdded([ownReply.comment]);
  await unreadClock.tickAsync(20);
  assert.equal(selfCredits.length, 1);
  assert.equal(selfCredits[0].postId, 't3_postb');
  assert.equal(ownReply.comment.getAttribute('data-rt-unread-comment'), null);

  ctrl.destroy();
});

test('RTUnreadComments: first-visit menu shows Previous visits info, unreadDefaultMode presets, New only tree filter, and zero per-comment New pills', async () => {
  const { window, document } = createRuntimeEnv({
    url: 'https://www.reddit.com/r/test/comments/first1/slug/',
    width: 1280
  });
  const main = document.querySelector('main');
  const now = Date.now();
  const postCard = makeShredditPost(document, { id: 't3_first1', count: 6 });
  const tree = document.createElement('shreddit-comment-tree');
  const cOldSolo = makeShredditComment(document, {
    thingid: 't1_oldsolo',
    created: new Date(now - 5 * 3600_000).toISOString(),
    author: 'alice',
    depth: 0
  });
  const cOldParent = makeShredditComment(document, {
    thingid: 't1_oldparent',
    created: new Date(now - 5 * 3600_000).toISOString(),
    author: 'bob',
    depth: 0,
    open: false
  });
  const cFreshChild = makeShredditComment(document, {
    thingid: 't1_freshchild',
    created: new Date(now - 10 * 60_000).toISOString(),
    author: 'charlie',
    depth: 1
  });
  cOldParent.children.append(cFreshChild.comment);
  tree.append(cOldSolo.comment, cOldParent.comment);
  main.append(postCard.post, tree);

  // First visit: previousVisit=0, previousVisits=[]
  const send = async (msg) => {
    if (msg.action === 'visit') {
      return {
        ok: true,
        recorded: true,
        entry: { count: 6, visits: [now], lastVisit: now },
        previousVisit: 0,
        previousCount: null,
        previousVisits: []
      };
    }
    return { ok: true };
  };

  // With unreadDefaultMode: '1h', first visit automatically highlights comments from the last hour!
  const ctrl = new window.RTUnreadComments.Controller({ win: window, doc: document, send, observe: false });
  ctrl.configure({ unreadComments: true, unreadDefaultMode: '1h', unreadTheme: 'gold' });
  await unreadClock.tickAsync(30);

  assert.equal(cFreshChild.comment.getAttribute('data-rt-unread-comment'), 'true');
  assert.equal(cOldSolo.comment.getAttribute('data-rt-unread-comment'), null);
  // Zero per-comment "New" pills — highlight alone marks unread comments
  assert.equal(document.querySelectorAll('[data-rt-unread-pill="true"]').length, 0);

  // A first visit explains when the visit history will appear.
  document.querySelector('.rt-unread-trigger').click();
  const menu = document.querySelector('[data-rt-ui="unread-menu"]');
  assert.ok(menu);
  const infoRow = menu.querySelector('.rt-unread-menu-info');
  assert.ok(infoRow);
  assert.match(infoRow.textContent, /Previous visits/);
  assert.match(infoRow.textContent, /This visit will appear here when you return/);
  ctrl.closeCutoffMenu(false);

  // Toggling "New only" sets html[data-rt-unread-only-new="true"] (default-hiding unverified streamed batches),
  // marks kept unread + ancestor chain with data-rt-unread-keep="true", and auto-expands collapsed parent!
  const onlyNewBtn = document.querySelector('[data-rt-unread-action="only-new"]');
  assert.ok(onlyNewBtn);
  onlyNewBtn.click();
  assert.equal(onlyNewBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(document.documentElement.getAttribute('data-rt-unread-only-new'), 'true');
  assert.equal(cOldSolo.comment.getAttribute('data-rt-unread-keep'), null);
  assert.equal(cOldSolo.comment.getAttribute('data-rt-unread-filter-hidden'), 'true');
  assert.equal(cOldParent.comment.getAttribute('data-rt-unread-keep'), 'true');
  assert.equal(cOldParent.comment.getAttribute('data-rt-unread-filter-hidden'), null);
  assert.equal(cOldParent.comment.getAttribute('data-rt-unread-ancestor'), 'true');
  assert.equal(cOldParent.details.open, true, 'collapsed ancestor containing new reply auto-expands');
  assert.equal(cFreshChild.comment.getAttribute('data-rt-unread-keep'), 'true');
  assert.equal(cFreshChild.comment.getAttribute('data-rt-unread-filter-hidden'), null);

  // Clicking Mark read clears html[data-rt-unread-only-new], resets New only, and un-hides all comments
  document.querySelector('[data-rt-unread-action="mark-read"]').click();
  await unreadClock.tickAsync(20);
  assert.equal(onlyNewBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(document.documentElement.getAttribute('data-rt-unread-only-new'), null);
  assert.equal(cOldSolo.comment.getAttribute('data-rt-unread-filter-hidden'), null);

  ctrl.destroy();
});

test('RTUnreadComments: active highlight cutoff and New only filter persist across SPA Back/Forward and reload', async () => {
  const { window, document } = createRuntimeEnv({
    url: 'https://www.reddit.com/r/test/comments/nav1/slug/',
    width: 1280
  });
  const main = document.querySelector('main');
  const now = Date.now();

  const mountPostDom = () => {
    main.replaceChildren();
    const postCard = makeShredditPost(document, { id: 't3_nav1', count: 5 });
    const tree = document.createElement('shreddit-comment-tree');
    const cOld = makeShredditComment(document, {
      thingid: 't1_navold',
      created: new Date(now - 6 * 3600_000).toISOString(),
      author: 'alice',
      depth: 0
    });
    const cFresh = makeShredditComment(document, {
      thingid: 't1_navnew',
      created: new Date(now - 10 * 60_000).toISOString(),
      author: 'bob',
      depth: 0
    });
    tree.append(cOld.comment, cFresh.comment);
    main.append(postCard.post, tree);
    return { cOld, cFresh };
  };

  const firstMount = mountPostDom();
  const send = async (msg) => {
    if (msg.action === 'visit') {
      return {
        ok: true,
        recorded: true,
        entry: { count: 5, visits: [now], lastVisit: now },
        previousVisit: 0,
        previousCount: null,
        previousVisits: []
      };
    }
    return { ok: true };
  };

  const ctrl = new window.RTUnreadComments.Controller({ win: window, doc: document, send, observe: false });
  ctrl.configure({ unreadComments: true, unreadDefaultMode: 'lastVisit', unreadTheme: 'gold' });
  await unreadClock.tickAsync(30);

  // Pick "Last 1 hour" and turn on "New only"
  ctrl.onSelectCutoff('preset:1h');
  document.querySelector('[data-rt-unread-action="only-new"]').click();
  assert.equal(firstMount.cFresh.comment.getAttribute('data-rt-unread-comment'), 'true');
  assert.equal(firstMount.cOld.comment.getAttribute('data-rt-unread-filter-hidden'), 'true');

  // Navigate Back to feed -> bar torn down
  window.history.pushState({}, '', '/r/test/');
  main.replaceChildren(document.createElement('shreddit-feed'));
  ctrl.onRoute();
  assert.equal(document.querySelector('[data-rt-ui="unread-bar"]'), null);

  // Navigate Forward back to Post -> BOTH Last 1 hour highlight AND New only filter apply SYNCHRONOUSLY (0ms, zero flash!)
  window.history.pushState({}, '', '/r/test/comments/nav1/slug/');
  const secondMount = mountPostDom();
  ctrl.onRoute();
  assert.equal(
    secondMount.cFresh.comment.getAttribute('data-rt-unread-comment'),
    'true',
    'highlight applies synchronously before visit IPC'
  );
  assert.equal(
    secondMount.cOld.comment.getAttribute('data-rt-unread-filter-hidden'),
    'true',
    'New only filter applies synchronously with zero unfiltered flash'
  );
  assert.equal(
    document.querySelector('[data-rt-unread-action="only-new"]').getAttribute('aria-pressed'),
    'true'
  );
  await unreadClock.tickAsync(30);
  assert.equal(secondMount.cFresh.comment.getAttribute('data-rt-unread-comment'), 'true');
  assert.equal(secondMount.cOld.comment.getAttribute('data-rt-unread-filter-hidden'), 'true');

  ctrl.destroy();
});

// ---- Cost, and what is remembered (review of 2026-12-02) ----
const tick = (ms = 30) => unreadClock.tickAsync(ms);
function openThread({ loaded = 40, visit, ...env } = {}) {
  const { window, document } = createRuntimeEnv({
    url: 'https://www.reddit.com/r/test/comments/big1/slug/',
    ...env
  });
  const now = Date.now(),
    tOld = now - 3600_000,
    calls = [];
  const tree = document.createElement('shreddit-comment-tree');
  const add = (id, minutesAgo, extra = {}) =>
    makeShredditComment(document, {
      thingid: 't1_' + id,
      created: new Date(now - minutesAgo * 60_000).toISOString(),
      ...extra
    });
  const comments = Array.from({ length: loaded }, (_, i) => add('c' + i, 120));
  tree.append(...comments.map((c) => c.comment));
  document
    .querySelector('main')
    .append(makeShredditPost(document, { id: 't3_big1', count: loaded }).post, tree);
  const ctrl = new window.RTUnreadComments.Controller({
    win: window,
    doc: document,
    observe: true,
    send: async (message) => {
      calls.push(message);
      if (message.action === 'visit')
        return visit
          ? visit(message)
          : {
              ok: true,
              recorded: true,
              entry: { count: loaded, visits: [tOld, now], lastVisit: now },
              previousVisit: tOld,
              previousCount: loaded,
              previousVisits: [tOld]
            };
      return { ok: true, entries: {} };
    }
  });
  ctrl.configure({ unreadComments: true });
  return { window, document, ctrl, tree, add, comments, calls, now, tOld };
}

test('a new comment costs that comment, not the thread: no pass over every loaded one, and unchanged ones are not rewritten', async () => {
  const s = openThread({ loaded: 200 });
  await tick(60);
  // Startup hydration can rescan the thread while this test measures comment appends.
  s.ctrl.clearHydrationRetries();
  let walks = 0,
    writes = 0;
  const all = s.document.querySelectorAll.bind(s.document);
  s.document.querySelectorAll = (selector) => {
    if (selector === 'shreddit-comment') walks++;
    return all(selector);
  };
  const set = s.window.Element.prototype.setAttribute;
  s.window.Element.prototype.setAttribute = function (name, value) {
    if (/^data-rt-unread/.test(name) && this.localName === 'shreddit-comment') writes++;
    return set.call(this, name, value);
  };
  for (let i = 0; i < 5; i++) {
    s.tree.append(s.add('n' + i, 1).comment);
    await tick(5);
  }
  assert.equal(walks, 0);
  assert.equal(writes, 5, 'one mark for each new comment');
  assert.match(s.document.querySelector('.rt-unread-count').textContent, /^5 new/);
  s.ctrl.destroy();
});

test('toggles redo the collapsed pills once, however many arrive', async () => {
  const s = openThread({ loaded: 30 });
  await tick(60);
  const child = s.add('kid', 1);
  s.comments[0].children.append(child.comment);
  await tick(20);
  let runs = 0;
  const refresh = s.ctrl.refreshCollapsedPills.bind(s.ctrl);
  s.ctrl.refreshCollapsedPills = () => {
    runs++;
    refresh();
  };
  for (const c of s.comments) {
    c.details.open = false;
    c.details.dispatchEvent(new s.window.Event('toggle'));
  }
  await tick(60);
  assert.ok(runs <= 2, 'runs ' + runs);
  assert.equal(s.comments[0].summary.querySelector('[data-rt-unread-collapsed]').textContent, '+1 new');
  assert.equal(s.document.querySelectorAll('[data-rt-unread-collapsed]').length, 1);
  s.comments[0].details.open = true;
  s.comments[0].details.dispatchEvent(new s.window.Event('toggle'));
  await tick(30);
  assert.equal(s.document.querySelectorAll('[data-rt-unread-collapsed]').length, 0);
  s.ctrl.destroy();
});

test('with highlighting off, changes to the page touch no comment', async () => {
  const s = openThread();
  await tick(60);
  s.ctrl.onSelectCutoff('off');
  assert.equal(s.document.querySelector('[data-rt-unread-comment]'), null);
  let reads = 0;
  const read = s.ctrl.writtenAt.bind(s.ctrl);
  s.ctrl.writtenAt = (c) => {
    reads++;
    return read(c);
  };
  for (let i = 0; i < 4; i++) {
    s.tree.append(s.add('x' + i, 1).comment);
    await tick(5);
  }
  await tick(60);
  assert.equal(reads, 0);
  s.ctrl.destroy();
});

test('a tab opened in the background is a visit only once it is seen, and keeps nothing while hidden', async () => {
  let hidden = true;
  const { window, document } = createRuntimeEnv({ url: 'https://www.reddit.com/r/test/comments/big1/slug/' });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  const calls = [];
  document
    .querySelector('main')
    .append(
      makeShredditPost(document, { id: 't3_big1', count: 3 }).post,
      document.createElement('shreddit-comment-tree')
    );
  const ctrl = new window.RTUnreadComments.Controller({
    win: window,
    doc: document,
    observe: true,
    send: async (m) => {
      calls.push(m.action);
      return {
        ok: true,
        entries: {},
        entry: { count: 3, visits: [1764500000000], lastVisit: 1764500000000 },
        previousVisits: []
      };
    }
  });
  ctrl.configure({ unreadComments: true });
  await tick(60);
  assert.equal(calls.includes('visit'), false);
  hidden = false;
  document.dispatchEvent(new window.Event('visibilitychange'));
  await tick(60);
  assert.equal(calls.filter((a) => a === 'visit').length, 1);
  ctrl.destroy();
});

test('a thread opened again later is a new visit: the old cutoff is kept only for a reload or Back soon after', async () => {
  const s = openThread();
  await tick(60);
  assert.equal(s.ctrl.session.cutoffMs, s.tOld);
  const key = 't2_user1|t3_big1',
    leave = (age) => {
      s.ctrl.saveThreadUiState(s.ctrl.session);
      const all = s.ctrl.readStoredUiMap();
      all[key].updatedAt = Date.now() - age;
      all[key].cutoffMs = s.tOld - 5000;
      all[key].mode = 'visit';
      all[key].manualCutoff = true;
      s.window.sessionStorage.setItem('rt-unread-ui-v1', JSON.stringify(all));
      s.ctrl.threadUiState.clear();
      s.ctrl.session = null;
    };
  for (const [age, traversed, resumed] of [
    [60_000, false, true],
    [20 * 60_000, false, false],
    [20 * 60_000, true, true],
    [2 * 3600_000, true, false]
  ]) {
    leave(age);
    s.ctrl.traversed = traversed;
    s.ctrl.hydrateSavedSessionSync('t2_user1', 't3_big1');
    assert.equal(Boolean(s.ctrl.session), resumed, age + ' ' + traversed);
    s.ctrl.session ||= {
      postId: 't3_big1',
      owner: 't2_user1',
      mode: 'visit',
      cutoffMs: s.tOld,
      previousVisits: []
    };
  }
  s.ctrl.destroy();
});

test('deleting one account’s visits clears that account’s notes in open tabs and leaves the others', async () => {
  const s = openThread();
  await tick(60);
  s.ctrl.saveThreadUiState({ ...s.ctrl.session, owner: 't2_other' });
  s.ctrl.saveThreadUiState(s.ctrl.session);
  const keys = () => Object.keys(s.ctrl.readStoredUiMap()).sort();
  assert.deepEqual(keys(), ['t2_other|t3_big1', 't2_user1|t3_big1']);
  s.ctrl.handleBrokerBroadcast({ scope: 'rt-thread-visits', action: 'cleared', owner: 't2_other' });
  assert.deepEqual(keys(), ['t2_user1|t3_big1']);
  assert.equal(s.ctrl.session.mode, 'visit', 'the open account is untouched');
  s.ctrl.handleBrokerBroadcast({ scope: 'rt-thread-visits', action: 'cleared', owner: 't2_user1' });
  assert.deepEqual(keys(), []);
  assert.equal(s.ctrl.session.mode, 'off');
  s.ctrl.destroy();
});

test('“New only” opens a collapsed parent once; muted comments are never counted as new', async () => {
  const s = openThread({ loaded: 3 });
  await tick(60);
  s.comments[0].children.append(s.add('kid', 1).comment);
  const muted = s.add('m', 1);
  muted.comment.setAttribute('data-rt-muted-comment', 'placeholder');
  s.tree.append(muted.comment);
  await tick(30);
  assert.match(s.document.querySelector('.rt-unread-count').textContent, /^1 new/);
  s.comments[0].details.open = false;
  s.ctrl.toggleOnlyNew(true);
  assert.equal(s.comments[0].details.open, true);
  s.comments[0].details.open = false;
  s.comments[0].details.dispatchEvent(new s.window.Event('toggle'));
  await tick(40);
  s.tree.append(s.add('later', 1).comment);
  await tick(40);
  s.ctrl.applyThreadHighlights();
  assert.equal(s.comments[0].details.open, false, 'collapsing it again is the reader’s choice');
  s.ctrl.destroy();
});

test('a refused lookup or visit is tried again later, not on every change to the page', async () => {
  const s = openThread({ visit: () => ({ ok: false }) });
  await tick(40);
  for (let i = 0; i < 10; i++) {
    s.tree.append(s.add('r' + i, 1).comment);
    await tick(3);
  }
  assert.equal(s.calls.filter((m) => m.action === 'visit').length, 1);
  s.ctrl.destroy();
});

// ---- "New only" with nothing to show loads more by itself ----
function withMore(s, { pages = [], nested = 0 } = {}) {
  const clicks = [];
  const add = (host, label, load) => {
    const partial = s.document.createElement('faceplate-partial');
    partial.setAttribute('src', '/svc/shreddit/more-comments/x' + (host === s.tree ? '?top-level=1' : ''));
    const btn = s.document.createElement('button');
    btn.textContent = label;
    btn.addEventListener('click', () => {
      clicks.push(label);
      s.window.setTimeout(() => {
        partial.remove();
        load?.();
      }, 10);
    });
    partial.append(btn);
    host.append(partial);
    return partial;
  };
  const top = (i) => {
    if (i < pages.length)
      add(s.tree, 'page ' + i, () => {
        for (const minutes of pages[i])
          s.tree.append(s.add('p' + i + '_' + Math.random().toString(36).slice(2, 7), minutes).comment);
        top(i + 1);
      });
  };
  for (let i = 0; i < nested; i++) add(s.comments[i].children, 'replies ' + i);
  top(0);
  return clicks;
}
const searchControl = (s) => s.ctrl.bar.querySelector('.rt-unread-search-btn');
const fast = (s) => {
  const real = s.window.setTimeout.bind(s.window);
  s.window.setTimeout = (fn, ms) => real(fn, ms >= 300 ? ms / 40 : ms);
};

test('“New only” with no new comment loaded keeps loading until one appears, the thread’s own pages first', async () => {
  const s = openThread({
    loaded: 4,
    visit: () => ({
      ok: true,
      entry: { count: 4, visits: [1764500000000], lastVisit: 1764500000000 },
      previousVisit: Date.now() - 3600_000,
      previousCount: 2,
      previousVisits: [Date.now() - 3600_000]
    })
  });
  fast(s);
  const clicks = withMore(s, { pages: [[120], [200, 300], [5], [1]], nested: 1 });
  await tick(40);
  s.ctrl.toggleOnlyNew(true);
  assert.equal(searchControl(s).textContent, 'Stop');
  assert.equal(searchControl(s).hidden, false);
  assert.equal(s.ctrl.bar.nextElementSibling, s.tree, 'nothing mounted between the toolbar and comment tree');
  await tick(500);
  assert.deepEqual(clicks, ['page 0', 'page 1', 'page 2'], 'stops at the first new comment');
  assert.equal(searchControl(s).hidden, true);
  assert.equal(s.ctrl.search, null);
  s.ctrl.destroy();
});

test('it stops after a few loads and offers more; Stop, turning off New only and leaving end it at once', async () => {
  const s = openThread({
    loaded: 4,
    visit: () => ({ ok: true, entry: null, previousVisit: 0, previousVisits: [] })
  });
  fast(s);
  const clicks = withMore(s, { pages: Array.from({ length: 9 }, () => [600]), nested: 1 });
  await tick(40);
  s.ctrl.onSelectCutoff('preset:15m');
  s.ctrl.toggleOnlyNew(true);
  await tick(700);
  assert.equal(clicks.length, 5);
  assert.equal(searchControl(s).textContent, 'Load more');
  assert.equal(searchControl(s).hidden, false);
  searchControl(s).click();
  await tick(700);
  assert.deepEqual(
    clicks.slice(5),
    ['page 5', 'page 6', 'page 7', 'page 8', 'replies 0'],
    'replies once the pages are used up'
  );
  assert.equal(searchControl(s).hidden, true);
  s.ctrl.onSelectCutoff('preset:1h');
  withMore(s, { pages: [[600], [600], [600]] });
  await tick(5);
  assert.equal(searchControl(s).textContent, 'Stop');
  searchControl(s).click();
  const after = clicks.length;
  await tick(300);
  assert.equal(clicks.length, after);
  s.ctrl.bar.querySelector('[data-rt-unread-action="only-new"]').click();
  assert.equal(s.ctrl.search, null);
  s.ctrl.toggleOnlyNew(true);
  s.window.history.pushState({}, '', '/r/test/');
  s.document.querySelector('main').replaceChildren();
  s.ctrl.onRoute();
  assert.equal(s.ctrl.search, null);
  s.ctrl.destroy();
});

test('nothing is loaded when Reddit’s own count says nothing is new, in a hidden tab, or on a single-comment page', async () => {
  const same = openThread({ loaded: 4 });
  fast(same);
  const a = withMore(same, { pages: [[600]] });
  await tick(40);
  same.ctrl.toggleOnlyNew(true);
  await tick(200);
  assert.deepEqual(a, []);
  assert.equal(searchControl(same).textContent, 'Load more');
  same.ctrl.destroy();
  const away = openThread({
    loaded: 4,
    visit: () => ({ ok: true, entry: null, previousVisit: 0, previousVisits: [] })
  });
  fast(away);
  const b = withMore(away, { pages: [[600]] });
  await tick(40);
  away.ctrl.onSelectCutoff('preset:15m');
  Object.defineProperty(away.document, 'hidden', { configurable: true, get: () => true });
  away.ctrl.toggleOnlyNew(true);
  await tick(200);
  assert.deepEqual(b, []);
  away.ctrl.destroy();

  const single = openThread({ loaded: 4, url: 'https://www.reddit.com/r/test/comments/big1/slug/comment1/' });
  fast(single);
  const c = withMore(single, { pages: [[5]] });
  await tick(40);
  single.ctrl.toggleOnlyNew(true);
  await tick(100);
  assert.deepEqual(c, []);
  assert.equal(searchControl(single).hidden, true);
  assert.equal(single.ctrl.bar.nextElementSibling, single.tree);
  assert.match(single.ctrl.bar.querySelector('.rt-unread-count').textContent, /0 new \(single thread\)/);
  single.ctrl.destroy();
});

// ---- Which posts are marked on feeds ----
test('posts already opened are accented by default; each other choice marks only what it says, and nothing is left behind', async () => {
  const { window, document } = createRuntimeEnv();
  const feed = document.createElement('shreddit-feed'),
    seen = makeShredditPost(document, { id: 't3_seen', count: 9 }),
    fresh = makeShredditPost(document, { id: 't3_fresh', count: 4 }),
    muted = makeShredditPost(document, { id: 't3_muted', count: 4 });
  muted.article.setAttribute('data-rt-muted', 'true');
  feed.append(seen.article, fresh.article, muted.article);
  document.querySelector('main').append(feed);
  const visit = { count: 9, visits: [1764500000000], lastVisit: 1764500000000 };
  const ctrl = new window.RTUnreadComments.Controller({
    win: window,
    doc: document,
    observe: false,
    send: async () => ({ ok: true, entries: { t3_seen: visit, t3_muted: visit } })
  });
  const marks = (p) =>
    ['data-rt-visited-accent', 'data-rt-visited-post', 'data-rt-unvisited-post']
      .filter((n) => p.post.hasAttribute(n))
      .map((n) => n.slice(8))
      .join('+');
  const look = async (value) => {
    ctrl.configure({ unreadComments: true, unreadDimVisited: value });
    await tick(80);
    return [marks(seen), marks(fresh), marks(muted)];
  };
  assert.deepEqual(await look(undefined), ['visited-accent', '', ''], 'the default');
  assert.deepEqual(await look('accent'), ['', 'unvisited-post', '']);
  assert.deepEqual(await look('dim'), ['visited-post', '', '']);
  assert.deepEqual(await look('both'), ['visited-post', 'unvisited-post', '']);
  assert.deepEqual(await look('visited'), ['visited-accent', '', '']);
  assert.deepEqual(await look('off'), ['', '', '']);
  await look('visited');
  ctrl.configure({ unreadComments: true, unreadFeedBadge: false, unreadDimVisited: 'visited' });
  await tick(40);
  assert.equal(marks(seen), 'visited-accent', 'without the badges too');
  ctrl.configure({ unreadComments: false });
  assert.deepEqual([marks(seen), marks(fresh)], ['', '']);
  // A post opened now is marked when the visit is recorded.
  ctrl.configure({ unreadComments: true });
  await tick(60);
  ctrl.handleBrokerBroadcast({
    scope: 'rt-thread-visits',
    action: 'updated',
    owner: 't2_user1',
    postId: 't3_fresh',
    entry: visit
  });
  await tick(40);
  assert.equal(marks(fresh), 'visited-accent');
  ctrl.destroy();
});
test('the mark is visited by default and a stored choice, old on/off values included, is kept', () => {
  const { PostModel } = loadModels(),
    N = (v) => PostModel.normalizeSettings(v === undefined ? {} : { unreadDimVisited: v }).unreadDimVisited;
  assert.deepEqual([N(undefined), N('nonsense'), N(null)], ['visited', 'visited', 'visited']);
  for (const v of ['visited', 'accent', 'dim', 'both', 'off']) assert.equal(N(v), v);
  assert.deepEqual([N(true), N(false)], ['dim', 'off']);
});
test('both accents share one look that never changes a post’s size', () => {
  const css = fs.readFileSync(path.join(EXT, 'unread-comments.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
    rules = css.match(/[^{}]*data-rt-visited-accent[^{}]*\{[^}]*\}/g);
  assert.equal(rules.length, 2);
  for (const rule of rules) {
    assert.match(rule, /data-rt-unvisited-post/);
    assert.match(rule, /box-shadow: inset/);
    assert.doesNotMatch(rule, /padding|border-inline|margin/);
  }
});

// ---- Surfaces ----
test('which surface an address is: the same everywhere a choice is offered', () => {
  const { PostModel } = loadModels(),
    at = (p) => PostModel.surfaceOf(p);
  for (const p of ['/', '/best/', '/r/popular/', '/r/all/top/', '/user/x/m/multi/'])
    assert.equal(at(p), 'home', p);
  for (const p of ['/r/pics/', '/r/pics/new/', '/r/pics/about/']) assert.equal(at(p), 'subreddits', p);
  for (const p of ['/user/x/', '/user/x/comments/', '/user/x/saved/', '/user/x/history/'])
    assert.equal(at(p), 'profiles', p);
  for (const p of ['/search/', '/r/pics/search/', '/user/x/search/']) assert.equal(at(p), 'search', p);
  for (const p of ['/r/pics/comments/abc/x/', '/user/x/comments/abc/y/']) assert.equal(at(p), 'comments', p);
  const on = (settings, prefix, where) =>
    PostModel.surfaceOn(PostModel.normalizeSettings(settings), prefix, where);
  assert.deepEqual(
    ['home', 'subreddits', 'profiles', 'search'].map((w) => on({}, 'unreadMark', w)),
    [true, true, false, true],
    'profiles are not marked unless asked for'
  );
  assert.deepEqual(
    ['home', 'subreddits', 'profiles', 'search'].map((w) => on({}, 'unreadBadge', w)),
    [true, true, true, true]
  );
  assert.equal(on({ unreadMarkProfiles: true }, 'unreadMark', 'profiles'), true);
  assert.equal(
    on(
      { unreadMarkHome: false, unreadMarkSubreddits: false, unreadMarkSearch: false },
      'unreadMark',
      'comments'
    ),
    false,
    'a post page follows the rest'
  );
});
test('marks and counts each follow their own surfaces, and a page being left keeps what it had', async () => {
  const { window, document } = createRuntimeEnv({ url: 'https://www.reddit.com/' });
  let leaving = false;
  window.RTPageArrival = { leaving: () => leaving, note() {} };
  const feed = document.createElement('shreddit-feed'),
    p = makeShredditPost(document, { id: 't3_a', count: 9 });
  feed.append(p.article);
  document.querySelector('main').append(feed);
  const ctrl = new window.RTUnreadComments.Controller({
    win: window,
    doc: document,
    observe: false,
    send: async () => ({
      ok: true,
      entries: { t3_a: { count: 4, visits: [1764500000000], lastVisit: 1764500000000 } }
    })
  });
  const badge = () => Boolean(p.post.shadowRoot.querySelector('[data-rt-unread-badge]')),
    accent = () => p.post.hasAttribute('data-rt-visited-accent');
  const go = async (path) => {
    window.history.pushState({}, '', path);
    ctrl.onRoute({ navType: 'push' });
    await tick(80);
  };
  ctrl.configure({ unreadComments: true });
  await tick(80);
  assert.deepEqual([badge(), accent()], [true, true]);
  leaving = true;
  await go('/user/someone/');
  assert.deepEqual([badge(), accent()], [true, true], 'the home feed is still on screen');
  leaving = false;
  ctrl.scheduleScan();
  await tick(40);
  assert.deepEqual([badge(), accent()], [true, false], 'a profile: counts, no accent');
  ctrl.configure({ unreadComments: true, unreadMarkProfiles: true, unreadBadgeProfiles: false });
  await tick(40);
  assert.deepEqual([badge(), accent()], [false, true]);
  ctrl.configure({ unreadComments: true, unreadMarkProfiles: false, unreadBadgeProfiles: false });
  await tick(40);
  assert.deepEqual([badge(), accent()], [false, false]);
  await go('/r/pics/');
  assert.deepEqual([badge(), accent()], [true, true]);
  ctrl.destroy();
});
test('leaving a post never accents, dims or counts the post itself, whatever asks for a scan meanwhile', async () => {
  for (const context of ['CommentsPage', ''])
    for (const style of ['visited', 'dim', 'accent']) {
      const { window, document } = createRuntimeEnv({
        url: 'https://www.reddit.com/r/pics/comments/open/x/'
      });
      let leaving = false;
      window.RTPageArrival = { leaving: () => leaving, note() {} };
      const open = makeShredditPost(document, { id: 't3_open', count: 9 });
      if (context) open.post.setAttribute('view-context', context);
      document.querySelector('main').append(open.article);
      const visit = { count: 4, visits: [1764500000000], lastVisit: style === 'accent' ? 0 : 1764500000000 };
      const ctrl = new window.RTUnreadComments.Controller({
        win: window,
        doc: document,
        observe: false,
        send: async () => ({ ok: true, entries: { t3_open: visit }, entry: visit })
      });
      const marked = () =>
        open.post
          .getAttributeNames()
          .filter((n) => /visited/.test(n))
          .join() + (open.post.shadowRoot.querySelector('[data-rt-unread-badge]') ? '+badge' : '');
      ctrl.configure({ unreadComments: true, unreadDimVisited: style });
      await tick(80);
      assert.equal(marked(), '', 'reading it');
      leaving = true;
      window.history.pushState({}, '', '/user/alice/');
      ctrl.onRoute({ navType: 'push' });
      ctrl.scheduleScan();
      await tick(80);
      ctrl.renderFeedBadge(open.post, 't3_open', visit);
      assert.equal(marked(), '', `on the way to the profile (${context || 'no context'}, ${style})`);
      ctrl.destroy();
    }
});
test('a surface with neither counts nor marks asks for no visits', async () => {
  const { window, document } = createRuntimeEnv({ url: 'https://www.reddit.com/user/someone/' });
  const calls = [];
  const feed = document.createElement('shreddit-feed');
  feed.append(makeShredditPost(document, { id: 't3_a', count: 9 }).article);
  document.querySelector('main').append(feed);
  const ctrl = new window.RTUnreadComments.Controller({
    win: window,
    doc: document,
    observe: false,
    send: async (m) => {
      calls.push(m.action);
      return { ok: true, entries: {} };
    }
  });
  ctrl.configure({ unreadComments: true, unreadBadgeProfiles: false });
  await tick(80);
  assert.deepEqual(calls, []);
  ctrl.configure({ unreadComments: true });
  await tick(80);
  assert.deepEqual(calls, ['lookup-batch']);
  ctrl.destroy();
});

// ---- The count on posts, and the phone row ----
test('the count is a chip inside the comments button: short on phones, never longer than a few characters, gone at zero', async () => {
  for (const [width, label] of [
    [1280, (n) => n + ' new'],
    [412, (n) => '+' + n]
  ]) {
    const { window, document } = createRuntimeEnv({ width });
    const feed = document.createElement('shreddit-feed');
    document.querySelector('main').append(feed);
    const at = {
        a: [44, 30, '14'],
        b: [1250, 10, '1.2k'],
        c: [25000, 1, '24k'],
        d: [5, 5, null],
        e: [2, 9, null]
      },
      cards = {},
      entries = {};
    for (const [id, [count, seen]] of Object.entries(at)) {
      cards[id] = makeShredditPost(document, { id: 't3_' + id, count });
      feed.append(cards[id].article);
      entries['t3_' + id] = { count: seen, visits: [1764500000000], lastVisit: 1764500000000 };
    }
    const ctrl = new window.RTUnreadComments.Controller({
      win: window,
      doc: document,
      observe: false,
      send: async () => ({ ok: true, entries })
    });
    ctrl.configure({ unreadComments: true });
    await tick(80);
    for (const [id, [, , want]] of Object.entries(at)) {
      const chip = cards[id].post.shadowRoot.querySelector('.rpl-cab--content [data-rt-unread-badge]');
      assert.equal(chip?.textContent ?? null, want && label(want), id);
    }
    const chip = cards.b.post.shadowRoot.querySelector('[data-rt-unread-badge]');
    assert.equal(chip.title, '1,240 new comments since your last visit');
    assert.match(chip.getAttribute('aria-label'), /^1240 new comments/);
    ctrl.destroy();
  }
  // The chip must look the same with and without a shadow root, and follow the chosen colour.
  // structural: the chip is rendered inside shadow roots and its sizes/colours are var()-driven, which jsdom does not compute.
  const css = fs.readFileSync(path.join(EXT, 'unread-comments.css'), 'utf8');
  for (const part of ['height: 18px', 'border-radius: 9px', '--rt-unread-chip-bg', '--rt-unread-badge-text'])
    assert.ok(
      css.slice(css.indexOf('.rt-unread-feed-badge {')).startsWith('.rt-unread-feed-badge {') &&
        css.includes(part) &&
        unreadSrc.includes(part.replace(': ', ':')),
      part
    );
});
test('phones: the bar’s button carries the count, and the sheet carries Mark all as read', async () => {
  const s = openThread({ loaded: 3, width: 412 });
  const opened = [];
  s.window.matchMedia = (q) => ({ matches: /max-width: 767/.test(q), addEventListener() {} });
  s.window.RTFeedSheet = {
    open: (o) => {
      const rows = [];
      o.build(s.document.createElement('div'), {
        row: (r) => rows.push(r),
        divider() {},
        title() {},
        push() {}
      });
      opened.push(rows);
      return {
        close() {
          o.onClose?.();
        }
      };
    }
  };
  await tick(60);
  const short = () => s.document.querySelector('.rt-unread-trigger-short').textContent,
    rows = () => {
      s.ctrl.closeCutoffMenu();
      s.document.querySelector('.rt-unread-trigger').click();
      return opened.at(-1);
    };
  assert.equal(short(), 'None new');
  s.tree.append(s.add('n1', 1).comment, s.add('n2', 1).comment);
  await tick(40);
  assert.equal(short(), '2 new');
  const mark = rows().find((r) => r.label === 'Mark all as read');
  assert.ok(mark);
  mark.onSelect();
  await tick(30);
  assert.equal(s.calls.filter((m) => m.action === 'mark-read').length, 1);
  s.ctrl.onSelectCutoff('off');
  assert.equal(short(), 'New');
  assert.equal(
    rows().some((r) => r.label === 'Mark all as read'),
    false
  );
  s.ctrl.destroy();
});
test('phones: one thin row, with nothing that can wrap and hit areas of 44 px', () => {
  const css = fs.readFileSync(path.join(EXT, 'unread-comments.css'), 'utf8'),
    phone = css.slice(css.indexOf('/* Phones: one 32 px row')),
    rule = (name) => phone.match(new RegExp('\\n  \\' + name + ' \\{([^}]*)\\}'))[1];
  assert.match(rule('.rt-unread-bar'), /flex-wrap: nowrap/);
  assert.match(rule('.rt-unread-bar'), /height: 32px/);
  assert.match(rule('.rt-unread-trigger-text'), /display: none/);
  assert.match(phone, /\.rt-unread-trigger::after,\s+\.rt-unread-btn::after \{[^}]*inset: -6px 0/);
  assert.match(phone, /\.rt-unread-btn \{\s+width: 40px;\s+min-width: 40px;\s+height: 32px/);
});

test('phones: the filter says New only and the count says muted; words leave only while the row does not fit, New never', async () => {
  const s = openThread({ loaded: 3, width: 412 });
  s.window.matchMedia = (q) => ({ matches: /max-width: 767/.test(q), addEventListener() {} });
  await tick(60);
  s.tree.append(s.add('n1', 1).comment);
  await tick(40);
  const bar = s.ctrl.bar,
    btn = bar.querySelector('[data-rt-unread-action="only-new"]');
  assert.equal(btn.textContent, 'New only');
  assert.equal(btn.getAttribute('aria-label'), 'New only');
  const needs = [300, 282, 240, 210];
  let room = 400; // what the row needs at each level, and what there is
  Object.defineProperty(bar, 'clientWidth', { configurable: true, get: () => room });
  Object.defineProperty(bar, 'scrollWidth', {
    configurable: true,
    get: () => Math.max(room, needs[Number(bar.dataset.fit)])
  });
  for (const [width, level] of [
    [400, '0'],
    [300, '0'],
    [290, '1'],
    [250, '2'],
    [215, '3'],
    [150, '3'],
    [400, '0']
  ]) {
    room = width;
    s.ctrl.fitKey = null;
    s.ctrl.fitBar();
    assert.equal(bar.dataset.fit, level, width + ' px');
  }
  // Measured once per content and width, not on every change to the page.
  let reads = 0;
  Object.defineProperty(bar, 'clientWidth', {
    configurable: true,
    get: () => {
      reads++;
      return 400;
    }
  });
  s.ctrl.fitKey = null;
  s.ctrl.fitBar();
  const once = reads;
  for (let i = 0; i < 5; i++) s.ctrl.fitBar();
  assert.equal(reads, once);
  s.tree.append(s.add('n2', 1).comment);
  await tick(40);
  assert.ok(reads > once, 'another count is measured again');
  // structural: rule sits in a phone @media block that jsdom does not apply.
  const css = fs.readFileSync(path.join(EXT, 'unread-comments.css'), 'utf8');
  assert.doesNotMatch(
    css.slice(css.indexOf('/* Phones: one 32 px row')),
    /\.rt-unread-btn-text[^{]*\{[^}]*display: none/
  );
  s.window.matchMedia = () => ({ matches: false, addEventListener() {} });
  s.ctrl.fitBar();
  assert.equal(bar.hasAttribute('data-fit'), false);
  s.ctrl.destroy();
});

test('your own reply is credited when the send was not seen, inside shadow DOM or by keyboard, and only with the setting on', async () => {
  const s = openThread({ loaded: 5 });
  s.ctrl.configure({ unreadComments: true, unreadSkipOwn: true });
  await tick(60);
  const credits = () => s.calls.filter((m) => m.action === 'self-reply').map((m) => m.postId);
  // No click seen (a composer we cannot read): your name and a time inside this view are enough.
  s.tree.append(s.add('mine1', 0, { author: 'me_user' }).comment);
  await tick(20);
  assert.deepEqual(credits(), ['t3_big1']);
  // An older comment of yours loading later (View more) is history, not a reply sent now.
  s.tree.append(s.add('mine_old', 90, { author: 'me_user' }).comment);
  await tick(20);
  assert.equal(credits().length, 1);
  // The button inside a shadow root, as Reddit draws it: the composed path finds it.
  const host = s.document.createElement('shreddit-composer'),
    root = host.attachShadow({ mode: 'open' }),
    button = s.document.createElement('button');
  button.type = 'submit';
  root.append(button);
  s.document.querySelector('main').append(host);
  s.ctrl.pendingSelfSubmitUntil = 0;
  button.click();
  assert.ok(s.ctrl.pendingSelfSubmitUntil > Date.now(), 'a click inside the shadow root is a send');
  s.ctrl.pendingSelfSubmitUntil = 0;
  root.append(s.document.createElement('textarea'));
  root
    .querySelector('textarea')
    .dispatchEvent(
      new s.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, composed: true })
    );
  assert.ok(s.ctrl.pendingSelfSubmitUntil > Date.now(), 'Ctrl+Enter in the composer is a send');
  // Setting off: own replies count like anyone's.
  s.ctrl.configure({ unreadComments: true, unreadSkipOwn: false });
  await tick(20);
  const mine2 = s.add('mine2', 0, { author: 'me_user' });
  s.tree.append(mine2.comment);
  await tick(20);
  assert.equal(credits().length, 1);
  assert.equal(mine2.comment.getAttribute('data-rt-unread-comment'), 'true');
  s.ctrl.destroy();
});

test('the per-post history defaults to five visits and can keep 15 distinct recent visits', async () => {
  const { ctx, store, now, visit } = visitsStore();
  const Model = ctx.RTThreadVisitsModel,
    owner = 't2_acct',
    post = 't3_history',
    start = now.t;
  let result;
  for (let i = 0; i < 18; i++) {
    now.t += 1000;
    result = await store.update(
      owner,
      post,
      (ledger) => Model.recordVisit(ledger, post, { now: now.t, visitLimit: 15 }),
      { visitLimit: 15 }
    );
  }
  assert.deepEqual(
    Array.from(result.previousVisits),
    Array.from({ length: 15 }, (_, i) => start + (i + 3) * 1000)
  );
  assert.equal(result.previousVisit, start + 17_000);
  assert.equal(result.entry.lastVisit, start + 18_000);
  assert.deepEqual(
    Array.from((await store.read(owner, [post]))[post].visits),
    Array.from({ length: 5 }, (_, i) => start + (i + 14) * 1000)
  );
  await store.trimVisits(1);
  assert.deepEqual(Array.from((await store.read(owner, [post], { visitLimit: 15 }))[post].visits), [
    start + 18_000
  ]);
  const migrated = Model.normalizeEntry(
    { count: 4, visits: [start], lastVisit: start + 1000 },
    { visitLimit: 1 }
  );
  assert.deepEqual(Array.from(migrated.visits), [start + 1000]);
  assert.equal(Model.normalizeVisitLimit(20), 5);
  assert.equal(Model.normalizeVisitLimit(1), 1);
  const defaultPost = 't3_default';
  for (let i = 0; i < 6; i++) {
    now.t += 1000;
    await visit(owner, defaultPost);
  }
  assert.deepEqual(
    Array.from((await store.read(owner, [defaultPost], { visitLimit: 15 }))[defaultPost].visits),
    Array.from({ length: 5 }, (_, i) => start + (i + 20) * 1000)
  );
});

test('author ID hydration clears a false highlight and explicit own-comment highlighting restores it', async (t) => {
  const s = openThread({ loaded: 3 });
  t.after(() => s.ctrl.destroy());
  s.document.querySelector('shreddit-app').removeAttribute('user-name');
  s.document.querySelector('shreddit-app').removeAttribute('username');
  const row = s.add('id-hydrates', 1, { author: '[deleted]' }).comment;
  s.tree.append(row);
  await tick(80);
  assert.equal(row.getAttribute('data-rt-unread-comment'), 'true');
  row.setAttribute('author-id', 't2_user1');
  await tick(30);
  assert.equal(row.hasAttribute('data-rt-unread-comment'), false);
  s.ctrl.configure({ unreadComments: true, unreadSkipOwn: false });
  assert.equal(row.getAttribute('data-rt-unread-comment'), 'true');
  s.ctrl.configure({ unreadComments: true });
  assert.equal(row.hasAttribute('data-rt-unread-comment'), false);
});

test('a quick same-thread return records a fresh visit even while Reddit keeps the outgoing page', async (t) => {
  const { VisitsModel } = loadModels();
  const { window, document } = createRuntimeEnv({
    url: 'https://www.reddit.com/r/test/comments/quick/slug/'
  });
  const main = document.querySelector('main');
  main.append(
    makeShredditPost(document, { id: 't3_quick', count: 8 }).post,
    document.createElement('shreddit-comment-tree')
  );
  const start = Date.now() - 60_000;
  let ledger = null,
    visits = 0;
  const ctrl = new window.RTUnreadComments.Controller({
    win: window,
    doc: document,
    observe: false,
    send: async (msg) => {
      if (msg.action !== 'visit') return { ok: true, entries: {} };
      const result = VisitsModel.recordVisit(ledger, msg.postId, {
        count: msg.count,
        now: start + visits++ * 1000
      });
      ledger = result.ledger;
      return { ok: true, ...result };
    }
  });
  t.after(() => ctrl.destroy());
  ctrl.configure({ unreadComments: true });
  await tick();
  assert.equal(ctrl.session.previousVisit, 0);
  for (let i = 1; i <= 2; i++) {
    window.history.pushState({}, '', '/r/test/');
    ctrl.onRoute();
    window.history.pushState({}, '', '/r/test/comments/quick/slug/');
    ctrl.onRoute({ navType: 'traverse' });
    await tick();
    assert.equal(ctrl.session.cutoffMs, start + (i - 1) * 1000);
    assert.equal(ctrl.session.entry.lastVisit, start + i * 1000);
    assert.equal(visits, i + 1);
  }
  window.dispatchEvent(new window.PageTransitionEvent('pageshow', { persisted: true }));
  await tick();
  assert.equal(ctrl.session.cutoffMs, start + 2000);
  assert.equal(ctrl.session.entry.lastVisit, start + 3000);
  assert.equal(visits, 4);
});

test('a provisional setting cannot record visits, and enabling supersedes a disabled or stale startup reply', async (t) => {
  const { window, document } = createRuntimeEnv({
    url: 'https://www.reddit.com/r/test/comments/enable/slug/'
  });
  document
    .querySelector('main')
    .append(
      makeShredditPost(document, { id: 't3_enable', count: 3 }).post,
      document.createElement('shreddit-comment-tree')
    );
  let resolveSettings,
    visits = 0;
  const settings = new Promise((resolve) => {
    resolveSettings = resolve;
  });
  const ctrl = new window.RTUnreadComments.Controller({
    win: window,
    doc: document,
    observe: false,
    readSettings: () => settings,
    send: async (message) => {
      if (message.action !== 'visit') return { ok: true, entries: {} };
      if (++visits === 1) return { ok: true, recorded: false, disabled: true };
      const now = Date.now();
      return {
        ok: true,
        recorded: true,
        entry: { count: 3, visits: [now], lastVisit: now },
        previousVisits: []
      };
    }
  });
  t.after(() => ctrl.destroy());
  ctrl.configure({ unreadComments: true }, { provisional: true });
  await tick();
  assert.equal(visits, 0);
  ctrl.configure({ unreadComments: true });
  await tick();
  assert.equal(visits, 1);
  assert.equal(ctrl.session, null);
  resolveSettings({ unreadComments: false });
  await ctrl.ready;
  assert.equal(ctrl.settings.unreadComments, true);
  ctrl.configure({ unreadComments: true, unreadVisitLimit: 5 });
  await tick();
  assert.equal(visits, 2);
  assert.equal(ctrl.settings.unreadVisitLimit, 5);
  assert.equal(ctrl.session.postId, 't3_enable');
});

test('Previous visits shows timestamps and opens a keyboard-accessible list separate from recent presets', async (t) => {
  const now = Date.now(),
    earlier = [now - 600_000, now - 500_000, now - 400_000];
  const s = openThread({
    width: 1280,
    visit: () => ({
      ok: true,
      entry: { count: 40, visits: [now], lastVisit: now },
      previousVisit: earlier[2],
      previousVisits: earlier
    })
  });
  t.after(() => s.ctrl.destroy());
  s.window.eval(withRuntime(feedFiltersSrc));
  s.ctrl.configure({ unreadComments: true, unreadVisitLimit: 3 });
  await tick(80);
  s.document.querySelector('#rt-unread-cutoff-trigger').click();
  const menu = s.document.querySelector('[data-rt-ui="unread-menu"]');
  const parent = menu.querySelector('[data-rt-submenu="visits"]');
  assert.match(parent.textContent, /Previous visits/);
  const timestamps = [...earlier].reverse().map((ts) =>
    new Date(ts).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    })
  );
  assert.equal(parent.querySelector('time').textContent, `Last visit · ${timestamps[0]}`);
  assert.equal(parent.getAttribute('aria-description'), parent.querySelector('time').textContent);
  assert.match(parent.querySelector('.rt-menu-lead path').getAttribute('d'), /^M10 2a8 8/);
  assert.equal(menu.querySelector('[data-rt-submenu="time"] .rt-menu-lead').dataset.icon, 'calendar');
  parent.focus();
  parent.dispatchEvent(new s.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.deepEqual(
    [...menu.querySelectorAll('[role=menuitemradio]')].map((row) => row.dataset.rtOption),
    earlier
      .slice()
      .reverse()
      .map((ts) => 'visit:' + ts)
  );
  assert.deepEqual(
    [...menu.querySelectorAll('time.rt-unread-visit-time')].map((el) => el.textContent),
    timestamps
  );
  assert.deepEqual(
    [...menu.querySelectorAll('time.rt-unread-visit-time')].map((el) => el.dateTime),
    earlier
      .slice()
      .reverse()
      .map((ts) => new Date(ts).toISOString())
  );
  s.document.activeElement.dispatchEvent(
    new s.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
  );
  assert.equal(s.document.activeElement, menu.querySelector('[data-rt-submenu="visits"]'));
  menu.querySelector('[data-rt-submenu="time"]').click();
  assert.ok(menu.querySelector('[data-rt-option="preset:1h"]'));
  assert.equal(menu.querySelector('[data-rt-option^="visit:"]'), null);
});

test('unlimited retention keeps old visits through migration, reads, writes and cleanup', async () => {
  const now = { t: 1764500000000 },
    aYearAgo = now.t - 365 * 86400_000;
  const key = 'rt-thread-visits-v1:t2_a',
    post = 't3_older';
  const old = {
    [key]: { schema: 1, posts: { [post]: { count: 8, visits: [aYearAgo], lastVisit: aYearAgo } } }
  };
  const { ctx, store } = visitsStore({
    now,
    legacy: {
      keys: async () => Object.keys(old),
      get: async () => old,
      remove: async () => {
        delete old[key];
      }
    }
  });
  const Model = ctx.RTThreadVisitsModel;
  const unlimited = { retentionDays: Model.UNLIMITED_RETENTION, visitLimit: 2 };
  assert.equal((await store.read('t2_a', [post], unlimited))[post].lastVisit, aYearAgo);
  assert.deepEqual(Object.keys(await store.read('t2_a', [post], { retentionDays: 90 })), []);
  await store.prune(unlimited.retentionDays);
  assert.deepEqual({ ...(await store.counts()) }, { t2_a: 1 });
  const result = await store.update(
    't2_a',
    post,
    (ledger) => Model.recordVisit(ledger, post, { ...unlimited, now: now.t }),
    unlimited
  );
  assert.equal(result.previousVisit, aYearAgo);
  assert.deepEqual(Array.from(result.entry.visits), [aYearAgo, now.t]);
  assert.deepEqual(
    Array.from((await store.read('t2_a', [post], { ...unlimited, visitLimit: 1 }))[post].visits),
    [now.t]
  );
  now.t += 91 * 86400_000;
  await store.prune(90, () => false);
  assert.deepEqual({ ...(await store.counts()) }, { t2_a: 1 }, 'a settings change cancels outdated cleanup');
  await store.prune(90);
  assert.deepEqual({ ...(await store.counts()) }, {});
});
