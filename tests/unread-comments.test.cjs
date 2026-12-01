const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const EXT = path.join(__dirname, '..', 'extension');
const postModelSrc = fs.readFileSync(path.join(EXT, 'post-model.js'), 'utf8');
const ergModelSrc = fs.readFileSync(path.join(EXT, 'comment-ergonomics-model.js'), 'utf8');
const visitsModelSrc = fs.readFileSync(path.join(EXT, 'thread-visits-model.js'), 'utf8');
const visitsBrokerSrc = fs.readFileSync(path.join(EXT, 'thread-visits-broker.js'), 'utf8');
const unreadSrc = fs.readFileSync(path.join(EXT, 'unread-comments.js'), 'utf8');

function loadModels() {
  const ctx = vm.createContext({ URL, URLSearchParams, Date, Number, Math, Set, Map, Object, Array, RegExp, JSON, WeakMap, WeakRef, FinalizationRegistry });
  ctx.globalThis = ctx;
  vm.runInContext(postModelSrc, ctx);
  vm.runInContext(visitsModelSrc, ctx);
  return { PostModel: ctx.RTPostModel, VisitsModel: ctx.RTThreadVisitsModel };
}

function makeShredditPost(doc, { id, count, title = 'Example title', author = 'alice', sub = 'explainlikeimfive', withShadow = true }) {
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

function makeShredditComment(doc, { thingid, created, author = 'bob', depth = 0, body = 'Hello world', open = true }) {
  const c = doc.createElement('shreddit-comment');
  c.setAttribute('thingid', thingid);
  c.setAttribute('created', created);
  c.setAttribute('author', author);
  c.setAttribute('depth', String(depth));
  const details = doc.createElement('details');
  if (open) { details.open = true; details.setAttribute('open', ''); }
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

function createRuntimeEnv({ url = 'https://www.reddit.com/r/explainlikeimfive/', loggedInId = 't2_user1', selfUsername = 'me_user', width = 1280 } = {}) {
  const dom = new JSDOM(
    `<!doctype html><html><head></head><body><shreddit-app user-logged-in="${loggedInId ? 'true' : 'false'}" logged-in-user-id="${loggedInId || ''}" user-name="${selfUsername}"></shreddit-app><main></main></body></html>`,
    { url, runScripts: 'outside-only' }
  );
  const { window } = dom;
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  window.__rtUnreadCommentsTest = true;
  window.scrollTo = ({ top } = {}) => { window.__lastScrollTop = top; };
  window.requestAnimationFrame = fn => setTimeout(fn, 0);
  window.cancelAnimationFrame = id => clearTimeout(id);
  const ctx = dom.getInternalVMContext();
  vm.runInContext(postModelSrc, ctx);
  vm.runInContext(ergModelSrc, ctx);
  vm.runInContext(visitsModelSrc, ctx);
  vm.runInContext(unreadSrc, ctx);
  return { dom, window, document: window.document };
}

test('RTThreadVisitsModel: visit recording, 2-minute reload dedup, permalink preservation, TTL pruning, and delta math', () => {
  const { VisitsModel } = loadModels();
  const t0 = 1764500000000;
  // First visit: previousVisit is 0
  const r1 = VisitsModel.recordVisit(null, 't3_abc123', { count: 20, now: t0, retentionDays: 30 });
  assert.equal(r1.previousVisit, 0);
  assert.equal(r1.previousCount, null);
  assert.equal(r1.entry.count, 20);
  assert.deepEqual([...r1.entry.visits], [t0]);

  // Rapid reload 30s later: must NOT push duplicate visit and must keep baseline
  const r2 = VisitsModel.recordVisit(r1.ledger, 't3_abc123', { count: 22, now: t0 + 30_000, retentionDays: 30 });
  assert.equal(r2.previousVisit, t0);
  assert.equal(r2.entry.visits.length, 1);
  assert.equal(r2.entry.count, 22);

  // Real revisit 2 hours later: previousVisit is t0, new timestamp appended
  const t2 = t0 + 2 * 60 * 60 * 1000;
  const r3 = VisitsModel.recordVisit(r2.ledger, 't3_abc123', { count: 39, now: t2, retentionDays: 30 });
  assert.equal(r3.previousVisit, t0);
  assert.equal(r3.previousCount, 22);
  assert.equal(r3.entry.visits.length, 2);
  assert.equal(VisitsModel.computeNewCount(r3.entry, 50), 11);
  assert.equal(VisitsModel.computeNewCount(r3.entry, 35), 0);

  // Permalink revisit with count=0 must NOT clobber existing count=39
  const rPerm = VisitsModel.recordVisit(r3.ledger, 't3_abc123', { count: 0, now: t2 + 10 * 60_000, isPermalink: true });
  assert.equal(rPerm.entry.count, 39);

  // Self-reply credit advances count without changing visit array length
  const rSelf = VisitsModel.creditSelfReply(rPerm.ledger, 't3_abc123', { delta: 1, now: t2 + 11 * 60_000 });
  assert.equal(rSelf.entry.count, 40);
  assert.equal(VisitsModel.computeNewCount(rSelf.entry, 40), 0);

  // TTL pruning removes entries older than 7 days when retentionDays=7
  const pruned = VisitsModel.normalizeLedger(rSelf.ledger, { now: t2 + 8 * 86400_000, retentionDays: 7 });
  assert.equal(Object.keys(pruned.posts).length, 0);

  // Own-comment exclusion
  assert.equal(VisitsModel.isCommentUnread(t2 + 5000, t2, { author: 'MeUser', selfUsername: 'meuser', skipOwn: true }), false);
  assert.equal(VisitsModel.isCommentUnread(t2 + 5000, t2, { author: 'MeUser', selfUsername: 'meuser', skipOwn: false }), true);
  assert.equal(VisitsModel.isCommentUnread(t2 + 5000, t2, { author: 'Other', selfUsername: 'meuser', skipOwn: true }), true);
  assert.equal(VisitsModel.isCommentUnread(t2 - 5000, t2, { author: 'Other', selfUsername: 'meuser', skipOwn: true }), false);
});

test('RTThreadVisitsBroker: per-account isolation, incognito gating, and settings export exclusion', async () => {
  const store = {};
  const broadcasts = [];
  const listeners = [];
  const chrome = {
    runtime: {
      id: 'ext-1',
      getURL: p => 'chrome-extension://ext-1/' + p,
      onMessage: { addListener: fn => listeners.push(fn) }
    },
    storage: {
      local: {
        get: async keys => {
          if (keys == null) return { ...store };
          const arr = Array.isArray(keys) ? keys : [keys];
          const out = {};
          for (const k of arr) if (k in store) out[k] = store[k];
          return out;
        },
        set: async patch => Object.assign(store, patch),
        remove: async keys => { for (const k of [].concat(keys)) delete store[k]; }
      }
    },
    tabs: {
      query: async () => [{ id: 1, incognito: false }, { id: 2, incognito: true }],
      sendMessage: async (tabId, msg) => { broadcasts.push({ tabId, msg }); }
    }
  };
  store['rt-settings-v1'] = { unreadComments: true, unreadTrackPrivate: false, unreadRetentionDays: 30 };

  const ctx = vm.createContext({ chrome, URL, Date, Number, Math, Set, Map, Object, Array, RegExp, JSON, Promise, Error, WeakMap, WeakRef, FinalizationRegistry });
  ctx.globalThis = ctx;
  vm.runInContext(postModelSrc, ctx);
  vm.runInContext(visitsModelSrc, ctx);
  vm.runInContext(visitsBrokerSrc, ctx);
  const broker = ctx.RTThreadVisitsBroker;

  const redditSender = (incognito = false) => ({ id: 'ext-1', frameId: 0, url: 'https://www.reddit.com/r/test/comments/abc123/', tab: { id: 1, incognito } });
  const popupSender = { id: 'ext-1', frameId: 0, url: 'chrome-extension://ext-1/popup.html' };

  // Incognito tab MUST NOT record or read when unreadTrackPrivate is false
  const incRes = await broker.handle({ action: 'visit', owner: 't2_acct1', postId: 't3_abc123', count: 15 }, redditSender(true));
  assert.equal(incRes.recorded, false);
  assert.equal(incRes.incognitoSkipped, true);
  assert.equal(store['rt-thread-visits-v1:t2_acct1'], undefined);

  // Normal tab records under t2_acct1 only (never leaks to t2_acct2)
  const v1 = await broker.handle({ action: 'visit', owner: 't2_acct1', postId: 't3_abc123', count: 15 }, redditSender(false));
  assert.equal(v1.recorded, true);
  assert.equal(broadcasts.some(b => b.tabId === 1 && b.msg.action === 'updated'), true);
  assert.equal(broadcasts.some(b => b.tabId === 2), false); // never broadcast to incognito tab

  const otherAcct = await broker.handle({ action: 'lookup-batch', owner: 't2_acct2', postIds: ['t3_abc123'] }, redditSender(false));
  assert.deepEqual(JSON.parse(JSON.stringify(otherAcct.entries)), {});

  // Settings JSON export must NEVER contain visit history keys
  const exported = ctx.RTPostModel.exportSettingsPayload(store['rt-settings-v1'], '0.69.1');
  assert.equal(JSON.stringify(exported).includes('t3_abc123'), false);

  // Stats & Clear require popup sender
  await assert.rejects(() => broker.handle({ action: 'clear' }, redditSender(false)));
  const stats = await broker.handle({ action: 'stats' }, popupSender);
  assert.equal(stats.posts, 1);
  assert.equal(stats.accounts, 1);
  await broker.handle({ action: 'clear' }, popupSender);
  assert.equal(store['rt-thread-visits-v1:t2_acct1'], undefined);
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
  const send = async msg => {
    calls.push(msg);
    if (msg.action === 'lookup-batch') {
      const entries = {};
      for (const id of msg.postIds) if (ledger[id]) entries[id] = ledger[id];
      return { ok: true, owner: msg.owner, entries };
    }
    if (msg.action === 'visit') {
      const prev = ledger[msg.postId];
      const entry = { count: msg.count ?? 0, visits: [...(prev?.visits || []), Date.now()], lastVisit: Date.now() };
      ledger[msg.postId] = entry;
      return { ok: true, recorded: true, entry, previousVisit: prev?.lastVisit || 0, previousCount: prev?.count ?? null, previousVisits: prev?.visits || [] };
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
  await new Promise(r => setTimeout(r, 60));

  // Feed badge renders inside shadowRoot for post1 (17 new), NOT post2 (0 new), NOT muted post
  const b1 = p1.post.shadowRoot.querySelector('[data-rt-unread-badge="true"]');
  assert.ok(b1);
  assert.equal(b1.textContent, '(17 new)');
  assert.equal(p2.post.shadowRoot.querySelector('[data-rt-unread-badge="true"]'), null);
  assert.equal(pMuted.post.shadowRoot.querySelector('[data-rt-unread-badge="true"]'), null);

  // SPA Transition Phase 1: URL changes to /comments/post1/ WHILE stale feed is STILL in DOM (636ms live window!)
  window.history.pushState({}, '', '/r/explainlikeimfive/comments/post1/slug/');
  ctrl.onRoute();
  await new Promise(r => setTimeout(r, 20));
  // Must NOT record visit yet because t3_post1 is still inside <shreddit-feed>!
  assert.equal(calls.filter(c => c.action === 'visit').length, 0);

  // SPA Transition Phase 2: Feed swaps out, real post page <shreddit-post> + <shreddit-comment-tree> mounts
  main.replaceChildren();
  const postPageCard = makeShredditPost(document, { id: 't3_post1', count: 34 });
  const tree = document.createElement('shreddit-comment-tree');
  const cOld = makeShredditComment(document, { thingid: 't1_old', created: new Date(tOld - 60_000).toISOString(), author: 'alice', depth: 0, open: false });
  const cNewChild = makeShredditComment(document, { thingid: 't1_newchild', created: new Date(tOld + 60_000).toISOString(), author: 'charlie', depth: 1 });
  cOld.children.append(cNewChild.comment);
  const cNewRoot = makeShredditComment(document, { thingid: 't1_newroot', created: new Date(tOld + 120_000).toISOString(), author: 'dave', depth: 0 });
  const cOwnNew = makeShredditComment(document, { thingid: 't1_own', created: new Date(tOld + 180_000).toISOString(), author: 'me_user', depth: 0 });
  tree.append(cOld.comment, cNewRoot.comment, cOwnNew.comment);
  main.append(postPageCard.post, tree);

  ctrl.onRoute();
  await new Promise(r => setTimeout(r, 30));

  assert.equal(calls.filter(c => c.action === 'visit').length, 1);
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
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls.filter(c => c.action === 'visit').length, 1);
  assert.equal(cNewRoot.comment.getAttribute('data-rt-unread-comment'), 'true');

  // SPA Back Transition (Post -> Feed): while outgoing post is STILL in DOM, highlights stay frozen (zero unfiltered flash);
  // the instant the outgoing post detaches and Feed mounts, bar is removed cleanly and visited post1 has 0 new (no badge!)
  window.history.pushState({}, '', '/r/explainlikeimfive/');
  ctrl.onRoute();
  assert.ok(document.querySelector('[data-rt-ui="unread-bar"]'), 'keeps outgoing post frozen while still in DOM');
  main.replaceChildren(feed);
  ctrl.onMutations([feed], [postPageCard.post]);
  assert.equal(document.querySelector('[data-rt-ui="unread-bar"]'), null);
  await new Promise(r => setTimeout(r, 40));
  assert.equal(p1.post.shadowRoot.querySelector('[data-rt-unread-badge="true"]'), null);

  // Visited dimming & unvisited post accents work independently or combined and clean up immediately
  ctrl.configure({ unreadComments: true, unreadFeedBadge: true, unreadDimVisited: 'both', unreadUnvisitedTheme: 'blue' });
  assert.equal(p1.post.getAttribute('data-rt-visited-post'), 'true', 'visited post gets dimmed when mode is both');
  assert.equal(p1.post.getAttribute('data-rt-unvisited-post'), null, 'visited post does not get unvisited accent');
  assert.equal(pUnvisited.post.getAttribute('data-rt-visited-post'), null, 'unvisited post is not dimmed');
  assert.equal(pUnvisited.post.getAttribute('data-rt-unvisited-post'), 'true', 'unvisited post gets calibrated accent');
  ctrl.configure({ unreadComments: true, unreadFeedBadge: true, unreadDimVisited: 'off' });
  assert.equal(p1.post.getAttribute('data-rt-visited-post'), null, 'turning mode off clears visited dimming');
  assert.equal(pUnvisited.post.getAttribute('data-rt-unvisited-post'), null, 'turning mode off clears unvisited accents');
  ctrl.configure({ unreadComments: false });
  assert.equal(document.querySelector('[data-rt-ui="unread-bar"]'), null);
  assert.equal(p1.post.shadowRoot.querySelector('style[data-rt-unread-shadow]'), null);
  ctrl.destroy();
});

test('RTUnreadComments UI: styled desktop popover and phone RTFeedSheet replace raw select', async () => {
  const { window, document } = createRuntimeEnv({ url: 'https://www.reddit.com/r/test/comments/pop1/slug/', width: 1280 });
  const main = document.querySelector('main');
  const now = Date.now();
  const tOld = now - 3600_000;
  const postCard = makeShredditPost(document, { id: 't3_pop1', count: 5 });
  const tree = document.createElement('shreddit-comment-tree');
  const c1 = makeShredditComment(document, { thingid: 't1_p1', created: new Date(now - 600_000).toISOString(), author: 'alice' });
  tree.append(c1.comment);
  main.append(postCard.post, tree);

  const send = async msg => {
    if (msg.action === 'visit') {
      return { ok: true, recorded: true, entry: { count: 5, visits: [tOld, now], lastVisit: now }, previousVisit: tOld, previousCount: 4, previousVisits: [tOld] };
    }
    return { ok: true };
  };

  const ctrl = new window.RTUnreadComments.Controller({ win: window, doc: document, send, observe: false });
  ctrl.configure({ unreadComments: true, unreadTheme: 'gold' });
  await new Promise(r => setTimeout(r, 30));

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
  const offBtn = [...pop.querySelectorAll('[role="menuitemradio"]')].find(b => b.textContent.includes('Off'));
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
      assert.equal(typeof opts.build, 'function');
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
  const send = async msg => {
    if (msg.action === 'lookup-batch') {
      return { ok: true, owner: msg.owner, entries: { t3_phone1: { count: 10, visits: [tOld], lastVisit: tOld } } };
    }
    if (msg.action === 'visit' && msg.postId === 't3_posta') {
      return new Promise(resolve => { resolvePostA = resolve; });
    }
    if (msg.action === 'visit' && msg.postId === 't3_postb') {
      return { ok: true, recorded: true, entry: { count: 5, visits: [tOld, Date.now()], lastVisit: Date.now() }, previousVisit: tOld, previousCount: 3, previousVisits: [tOld] };
    }
    if (msg.action === 'self-reply') {
      selfCredits.push(msg);
      return { ok: true, recorded: true, entry: { count: 6, visits: [tOld, Date.now()], lastVisit: Date.now() } };
    }
    return { ok: true };
  };

  const ctrl = new window.RTUnreadComments.Controller({ win: window, doc: document, send, observe: false });
  ctrl.configure({ unreadComments: true, unreadFeedBadge: true, unreadSkipOwn: true });
  await new Promise(r => setTimeout(r, 60));

  assert.equal(fp.post.shadowRoot.querySelector('[data-rt-unread-badge="true"]').textContent, '(+12)');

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
  const cB1 = makeShredditComment(document, { thingid: 't1_b1', created: new Date(tOld + 60_000).toISOString(), author: 'other' });
  treeB.append(cB1.comment);
  main.append(postB.post, treeB);
  ctrl.onRoute();
  await new Promise(r => setTimeout(r, 20));

  // Now resolve stale Post A response — MUST be ignored by routeGen guard!
  resolvePostA({ ok: true, recorded: true, entry: { count: 20, visits: [tOld], lastVisit: tOld }, previousVisit: tOld - 999999, previousCount: 1, previousVisits: [tOld - 999999] });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(ctrl.session.postId, 't3_postb');
  assert.equal(ctrl.session.previousCount, 3);

  // Streaming batch ("View more comments") arrives dynamically
  const cStreamed = makeShredditComment(document, { thingid: 't1_b2', created: new Date(tOld + 120_000).toISOString(), author: 'stream_user' });
  treeB.append(cStreamed.comment);
  ctrl.onNodesAdded([cStreamed.comment]);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(cStreamed.comment.getAttribute('data-rt-unread-comment'), 'true');
  assert.equal(document.querySelector('.rt-unread-count').textContent, '2 new');

  // Self-reply submission credits count and is NOT highlighted
  const comp = document.createElement('shreddit-composer');
  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  comp.append(submitBtn);
  main.append(comp);
  submitBtn.click();
  const ownReply = makeShredditComment(document, { thingid: 't1_self1', created: new Date().toISOString(), author: 'me_user' });
  treeB.append(ownReply.comment);
  ctrl.onNodesAdded([ownReply.comment]);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(selfCredits.length, 1);
  assert.equal(selfCredits[0].postId, 't3_postb');
  assert.equal(ownReply.comment.getAttribute('data-rt-unread-comment'), null);

  ctrl.destroy();
});

test('RTUnreadComments: first-visit menu shows Since last visit info, unreadDefaultMode presets, New only tree filter, and zero per-comment New pills', async () => {
  const { window, document } = createRuntimeEnv({ url: 'https://www.reddit.com/r/test/comments/first1/slug/', width: 1280 });
  const main = document.querySelector('main');
  const now = Date.now();
  const postCard = makeShredditPost(document, { id: 't3_first1', count: 6 });
  const tree = document.createElement('shreddit-comment-tree');
  const cOldSolo = makeShredditComment(document, { thingid: 't1_oldsolo', created: new Date(now - 5 * 3600_000).toISOString(), author: 'alice', depth: 0 });
  const cOldParent = makeShredditComment(document, { thingid: 't1_oldparent', created: new Date(now - 5 * 3600_000).toISOString(), author: 'bob', depth: 0, open: false });
  const cFreshChild = makeShredditComment(document, { thingid: 't1_freshchild', created: new Date(now - 10 * 60_000).toISOString(), author: 'charlie', depth: 1 });
  cOldParent.children.append(cFreshChild.comment);
  tree.append(cOldSolo.comment, cOldParent.comment);
  main.append(postCard.post, tree);

  // First visit: previousVisit=0, previousVisits=[]
  const send = async msg => {
    if (msg.action === 'visit') {
      return { ok: true, recorded: true, entry: { count: 6, visits: [now], lastVisit: now }, previousVisit: 0, previousCount: null, previousVisits: [] };
    }
    return { ok: true };
  };

  // With unreadDefaultMode: '1h', first visit automatically highlights comments from the last hour!
  const ctrl = new window.RTUnreadComments.Controller({ win: window, doc: document, send, observe: false });
  ctrl.configure({ unreadComments: true, unreadDefaultMode: '1h', unreadTheme: 'gold' });
  await new Promise(r => setTimeout(r, 30));

  assert.equal(cFreshChild.comment.getAttribute('data-rt-unread-comment'), 'true');
  assert.equal(cOldSolo.comment.getAttribute('data-rt-unread-comment'), null);
  // Zero per-comment "New" pills — highlight alone marks unread comments
  assert.equal(document.querySelectorAll('[data-rt-unread-pill="true"]').length, 0);

  // Opening dropdown on first visit STILL displays "Since last visit" informational row!
  document.querySelector('.rt-unread-trigger').click();
  const menu = document.querySelector('[data-rt-ui="unread-menu"]');
  assert.ok(menu);
  const infoRow = menu.querySelector('.rt-unread-menu-info');
  assert.ok(infoRow);
  assert.match(infoRow.textContent, /Since last visit/);
  assert.match(infoRow.textContent, /First visit/);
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
  await new Promise(r => setTimeout(r, 20));
  assert.equal(onlyNewBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(document.documentElement.getAttribute('data-rt-unread-only-new'), null);
  assert.equal(cOldSolo.comment.getAttribute('data-rt-unread-filter-hidden'), null);

  ctrl.destroy();
});

test('RTUnreadComments: active highlight cutoff and New only filter persist across SPA Back/Forward and reload', async () => {
  const { window, document } = createRuntimeEnv({ url: 'https://www.reddit.com/r/test/comments/nav1/slug/', width: 1280 });
  const main = document.querySelector('main');
  const now = Date.now();

  const mountPostDom = () => {
    main.replaceChildren();
    const postCard = makeShredditPost(document, { id: 't3_nav1', count: 5 });
    const tree = document.createElement('shreddit-comment-tree');
    const cOld = makeShredditComment(document, { thingid: 't1_navold', created: new Date(now - 6 * 3600_000).toISOString(), author: 'alice', depth: 0 });
    const cFresh = makeShredditComment(document, { thingid: 't1_navnew', created: new Date(now - 10 * 60_000).toISOString(), author: 'bob', depth: 0 });
    tree.append(cOld.comment, cFresh.comment);
    main.append(postCard.post, tree);
    return { cOld, cFresh };
  };

  const firstMount = mountPostDom();
  const send = async msg => {
    if (msg.action === 'visit') {
      return { ok: true, recorded: true, entry: { count: 5, visits: [now], lastVisit: now }, previousVisit: 0, previousCount: null, previousVisits: [] };
    }
    return { ok: true };
  };

  const ctrl = new window.RTUnreadComments.Controller({ win: window, doc: document, send, observe: false });
  ctrl.configure({ unreadComments: true, unreadDefaultMode: 'lastVisit', unreadTheme: 'gold' });
  await new Promise(r => setTimeout(r, 30));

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
  assert.equal(secondMount.cFresh.comment.getAttribute('data-rt-unread-comment'), 'true', 'highlight applies synchronously before visit IPC');
  assert.equal(secondMount.cOld.comment.getAttribute('data-rt-unread-filter-hidden'), 'true', 'New only filter applies synchronously with zero unfiltered flash');
  assert.equal(document.querySelector('[data-rt-unread-action="only-new"]').getAttribute('aria-pressed'), 'true');
  await new Promise(r => setTimeout(r, 30));
  assert.equal(secondMount.cFresh.comment.getAttribute('data-rt-unread-comment'), 'true');
  assert.equal(secondMount.cOld.comment.getAttribute('data-rt-unread-filter-hidden'), 'true');

  ctrl.destroy();
});
