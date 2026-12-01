const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const EXT = path.join(__dirname, '..', 'extension');
const postModelSrc = fs.readFileSync(path.join(EXT, 'post-model.js'), 'utf8');
const ergModelSrc = fs.readFileSync(path.join(EXT, 'comment-ergonomics-model.js'), 'utf8');
const muteModelSrc = fs.readFileSync(path.join(EXT, 'mute-model.js'), 'utf8');
const muteBrokerSrc = fs.readFileSync(path.join(EXT, 'mute-broker.js'), 'utf8');
const contentMuteSrc = fs.readFileSync(path.join(EXT, 'content-mute.js'), 'utf8');

function loadMuteModel() {
  const ctx = vm.createContext({ URL, URLSearchParams, Date, Number, Math, Set, Map, Object, Array, RegExp, JSON });
  ctx.globalThis = ctx;
  vm.runInContext(muteModelSrc, ctx);
  return ctx.RTMuteModel;
}

function makePost(doc, { id, title, author = 'alice', sub = 'movies', domain = 'self.movies', flair = '', body = '' }) {
  const article = doc.createElement('article');
  const post = doc.createElement('shreddit-post');
  post.id = id;
  post.setAttribute('post-title', title);
  post.setAttribute('author', author);
  post.setAttribute('subreddit-name', sub);
  post.setAttribute('subreddit-prefixed-name', 'r/' + sub);
  post.setAttribute('domain', domain);
  if (flair) {
    const fl = doc.createElement('shreddit-post-flair');
    fl.setAttribute('slot', 'post-flair');
    fl.textContent = flair;
    post.append(fl);
  }
  if (body) {
    const bd = doc.createElement('shreddit-post-text-body');
    bd.setAttribute('slot', 'text-body');
    bd.textContent = body;
    post.append(bd);
  }
  article.append(post);
  return { article, post };
}

function makeComment(doc, { thingid, author = 'bob', depth = 0, body = 'Normal comment', sub = 'movies', open = true }) {
  const c = doc.createElement('shreddit-comment');
  c.setAttribute('thingid', thingid);
  c.setAttribute('author', author);
  c.setAttribute('depth', String(depth));
  c.setAttribute('permalink', `/r/${sub}/comments/p1/comment/${thingid.replace(/^t1_/, '')}/`);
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
  const actionCol = doc.createElement('div');
  actionCol.className = 'min-w-0 col-start-2';
  actionCol.innerHTML = '<div slot="actionRow">Reply</div>';
  const children = doc.createElement('div');
  children.id = 'comment-children';
  grid.append(bodyCol, actionCol, children);
  details.append(summary, grid);
  c.append(details);
  return { comment: c, details, summary, bodySlot, children };
}

function createEnv({ url = 'https://www.reddit.com/' } = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><main></main></body></html>', {
    url,
    runScripts: 'outside-only'
  });
  const { window } = dom;
  window.__rtContentMuteTest = true;
  window.requestAnimationFrame = fn => setTimeout(fn, 0);
  window.cancelAnimationFrame = id => clearTimeout(id);
  const ctx = dom.getInternalVMContext();
  vm.runInContext(postModelSrc, ctx);
  vm.runInContext(ergModelSrc, ctx);
  vm.runInContext(muteModelSrc, ctx);
  vm.runInContext(contentMuteSrc, ctx);
  return { dom, window, document: window.document };
}

test('RTMuteModel: ReDoS validator rejects catastrophic patterns and allows safe regexes', () => {
  const M = loadMuteModel();
  assert.equal(M.validateSafeRegex('(a+)+$').ok, false);
  assert.equal(M.validateSafeRegex('([a-z]+)*foo').ok, false);
  assert.equal(M.validateSafeRegex('(a|aa)+').ok, false);
  assert.equal(M.validateSafeRegex('foo.*bar.*baz').ok, false);
  assert.equal(M.validateSafeRegex('(foo)\\1').ok, false);
  assert.equal(M.validateSafeRegex('(?<=foo)bar').ok, false);
  assert.equal(M.validateSafeRegex('a{1,500}').ok, false);

  assert.equal(M.validateSafeRegex('spoiler|leak').ok, true);
  assert.equal(M.validateSafeRegex('/^eli5:/i').ok, true);
  assert.equal(M.validateSafeRegex('season\\s+[0-9]{1,2}').ok, true);
});

test('RTMuteModel: word boundaries, punctuation terms, unlessKeyword, subreddit scope, expiry, and RES import', () => {
  const M = loadMuteModel();
  const now = 1764500000000;
  const store = {
    rules: [
      { id: 'r1', kind: 'keyword', pattern: 'spoiler', matchMode: 'word', unless: 'official, trailer', targets: ['title', 'comment'], scope: 'onlyOn', subreddits: ['movies'] },
      { id: 'r2', kind: 'keyword', pattern: 'C++', matchMode: 'word', targets: ['title'], scope: 'everywhere' },
      { id: 'r3', kind: 'keyword', pattern: 'expiredword', matchMode: 'contains', targets: ['title'], expiresAt: now - 1000 },
      { id: 'r4', kind: 'domain', pattern: 'clickbait.example', scope: 'everywhere' },
      { id: 'r5', kind: 'flair', pattern: 'politics', matchMode: 'contains', scope: 'everywhereBut', subreddits: ['news'] }
    ],
    allowlistSubreddits: ['wholesome']
  };

  const compiled = M.compileRules(store, now);

  // Word boundary + onlyOn + unlessKeyword
  assert.ok(M.matchPost(compiled, { title: 'Huge spoiler for finale', subreddit: 'movies' }));
  assert.equal(M.matchPost(compiled, { title: 'Huge spoilers for finale', subreddit: 'movies' }), null); // whole-word
  assert.equal(M.matchPost(compiled, { title: 'Huge spoiler official discussion', subreddit: 'movies' }), null); // unless matched
  assert.equal(M.matchPost(compiled, { title: 'Huge spoiler for car wing', subreddit: 'cars' }), null); // outside onlyOn
  assert.equal(M.matchPost(compiled, { title: 'C++20', subreddit: 'programming' }), null);
  assert.ok(M.matchPost(compiled, { title: 'Learning C++ today', subreddit: 'programming' }));
  assert.equal(M.matchPost(compiled, { title: 'expiredword should pass', subreddit: 'movies' }), null); // expired
  assert.ok(M.matchPost(compiled, { title: 'Headline', domain: 'sub.clickbait.example', subreddit: 'tech' }));
  assert.ok(M.matchPost(compiled, { title: 'Post', flair: 'US Politics', subreddit: 'pics' }));
  assert.equal(M.matchPost(compiled, { title: 'Post', flair: 'US Politics', subreddit: 'news' }), null); // everywhereBut
  assert.equal(M.matchPost(compiled, { title: 'Learning C++', subreddit: 'wholesome' }), null); // allowlist

  // RES filteReddit JSON import
  const resJson = JSON.stringify({
    data: {
      'RESoptions.filteReddit': {
        keywords: {
          value: [
            ['crypto', 'everywhere', '', '', 'cryptography'],
            ['/(a+)+$/', 'everywhere', '', '', ''], // unsafe ReDoS must be skipped!
            ['election', 'onlyOn', 'pics,funny', '', '']
          ]
        },
        users: { value: [['spammer99', 'everywhere', '', '']] },
        subreddits: { value: [['badsub', 'everywhere', '', '']] }
      }
    }
  });
  const imported = M.importResFilteReddit(resJson);
  assert.equal(imported.ok, true);
  assert.equal(imported.skipped, 1);
  assert.equal(imported.rules.length, 4);
  assert.equal(imported.rules[0].pattern, 'crypto');
  assert.equal(imported.rules[0].unless, 'cryptography');
  assert.equal(imported.rules[1].scope, 'onlyOn');
  assert.deepEqual([...imported.rules[1].subreddits], ['pics', 'funny']);
});

test('RTContentMute runtime: Home feed scoping, open-post safety, comment isolation, peek reset on SPA nav, and opt-out', async () => {
  const { window, document } = createEnv({ url: 'https://www.reddit.com/' });
  const main = document.querySelector('main');
  const feed = document.createElement('shreddit-feed');
  const pMatch = makePost(document, { id: 't3_m1', title: 'Big spoiler inside', sub: 'movies' });
  const pSafeSub = makePost(document, { id: 't3_m2', title: 'Car spoiler upgrade', sub: 'cars' });
  const pSafe = makePost(document, { id: 't3_m3', title: 'Best cinematography', sub: 'movies' });
  feed.append(pMatch.article, pSafeSub.article, pSafe.article);
  main.append(feed);

  const initialStore = {
    schema: 1,
    rules: [
      { id: 'r1', kind: 'keyword', pattern: 'spoiler', matchMode: 'word', targets: ['title', 'comment'], scope: 'onlyOn', subreddits: ['movies'], enabled: true }
    ],
    allowlistSubreddits: []
  };

  const ctrl = new window.RTContentMute.Controller({
    win: window,
    doc: document,
    readStore: async () => initialStore,
    readSettings: async () => ({ contentMuting: true, muteCommentAction: 'placeholder', muteCommentReplies: 'keep', muteShowPeek: true }),
    observe: false
  });
  await ctrl.ready;

  // On Home feed: pMatch (r/movies) muted, pSafeSub (r/cars) NOT muted, pSafe NOT muted!
  assert.equal(pMatch.article.getAttribute('data-rt-muted'), 'true');
  assert.equal(pSafeSub.article.getAttribute('data-rt-muted'), null);
  assert.equal(pSafe.article.getAttribute('data-rt-muted'), null);

  // Peek bar appears with "1 muted post" and toggles html[data-rt-mute-peek="true"]
  const peekBar = document.querySelector('[data-rt-ui="mute-peek"]');
  assert.ok(peekBar);
  assert.match(peekBar.textContent, /1 muted post/);
  peekBar.querySelector('button').click();
  assert.equal(document.documentElement.getAttribute('data-rt-mute-peek'), 'true');

  // SPA navigation to muted post's own page (/r/movies/comments/m1/slug/):
  // Peek must reset, open post MUST NOT be hidden, and non-destructive banner shows!
  window.history.pushState({}, '', '/r/movies/comments/m1/slug/');
  main.replaceChildren();
  const openPost = makePost(document, { id: 't3_m1', title: 'Big spoiler inside', sub: 'movies' });
  const tree = document.createElement('shreddit-comment-tree');
  // Innocent parent whose nested child contains the muted word!
  const parentC = makeComment(document, { thingid: 't1_parent', depth: 0, body: 'Great movie overall', sub: 'movies' });
  const childMuted = makeComment(document, { thingid: 't1_child', depth: 1, body: 'Here is a spoiler about the ending', sub: 'movies' });
  parentC.children.append(childMuted.comment);
  tree.append(parentC.comment);
  main.append(openPost.post, tree);

  ctrl.onRoute();
  ctrl.applyAll();

  assert.equal(document.documentElement.getAttribute('data-rt-mute-peek'), null);
  assert.equal(openPost.post.getAttribute('data-rt-muted'), null);
  assert.ok(document.querySelector('[data-rt-ui="mute-open-banner"]'));

  // Parent comment MUST NOT be muted because muted word is only in nested child!
  assert.equal(parentC.comment.getAttribute('data-rt-muted-comment'), null);
  assert.equal(childMuted.comment.getAttribute('data-rt-muted-comment'), 'placeholder');
  const ph = childMuted.comment.querySelector('[data-rt-mute-placeholder="true"]');
  assert.ok(ph);
  assert.match(ph.textContent, /Muted comment \("spoiler"\)/);

  // 1-tap Show reveals the comment and removes placeholder
  ph.querySelector('button').click();
  assert.equal(childMuted.comment.getAttribute('data-rt-muted-comment'), null);
  assert.equal(childMuted.comment.querySelector('[data-rt-mute-placeholder="true"]'), null);

  // Direct permalink safety: even with muteCommentAction='hide', target permalink comment downgrades to placeholder!
  window.history.replaceState({}, '', '/r/movies/comments/m1/comment/perm1/');
  const permC = makeComment(document, { thingid: 't1_perm1', depth: 0, body: 'Direct link with spoiler', sub: 'movies' });
  tree.append(permC.comment);
  ctrl.configure({ contentMuting: true, muteCommentAction: 'hide', muteCommentReplies: 'hide', muteShowPeek: true });
  assert.equal(permC.comment.getAttribute('data-rt-muted'), null);
  assert.equal(permC.comment.getAttribute('data-rt-muted-comment'), 'placeholder');

  // Turning off contentMuting cleanly restores everything
  ctrl.configure({ contentMuting: false });
  assert.equal(permC.comment.getAttribute('data-rt-muted-comment'), null);
  assert.equal(document.querySelector('[data-rt-ui="mute-open-banner"]'), null);
  assert.equal(document.querySelector('[data-rt-ui="mute-peek"]'), null);
  ctrl.destroy();
});

test('RTContentMute runtime: collapse mode respects manual user expand, and Quick Mute + Undo restores posts', async () => {
  const { window, document } = createEnv({ url: 'https://www.reddit.com/r/movies/' });
  const main = document.querySelector('main');
  const feed = document.createElement('shreddit-feed');
  const p1 = makePost(document, { id: 't3_q1', title: 'Spam post', author: 'troll99', sub: 'movies' });
  const c1 = makeComment(document, { thingid: 't1_c1', author: 'bob', body: 'Contains badword here', sub: 'movies', open: true });
  feed.append(p1.article);
  main.append(feed, c1.comment);

  const rules = [
    { id: 'r_kw', kind: 'keyword', pattern: 'badword', matchMode: 'word', targets: ['comment'], scope: 'everywhere', subreddits: [], enabled: true }
  ];
  const send = async msg => {
    if (msg.action === 'get') return { ok: true, store: { schema: 1, rules: [...rules], allowlistSubreddits: [] } };
    if (msg.action === 'add-rule') {
      const rule = { ...msg.rule, id: 'r_quick1', enabled: true, scope: 'everywhere', subreddits: [], matchMode: 'contains' };
      rules.push(rule);
      return { ok: true, rule, store: { schema: 1, rules: [...rules], allowlistSubreddits: [] } };
    }
    if (msg.action === 'remove-rule') {
      const idx = rules.findIndex(r => r.id === msg.id);
      if (idx >= 0) rules.splice(idx, 1);
      return { ok: true, removed: true, store: { schema: 1, rules: [...rules], allowlistSubreddits: [] } };
    }
    return { ok: true };
  };

  const ctrl = new window.RTContentMute.Controller({
    win: window,
    doc: document,
    send,
    readSettings: async () => ({ contentMuting: true, muteCommentAction: 'collapse', muteCommentReplies: 'collapse', muteShowPeek: true }),
    observe: false
  });
  await ctrl.ready;

  // Collapse mode collapsed c1 and added meta chip
  assert.equal(c1.details.open, false);
  assert.ok(c1.summary.querySelector('[data-rt-mute-chip="true"]'));

  // User manually expands c1 -> subsequent applyAll() must NOT re-collapse it!
  c1.details.open = true;
  c1.details.dispatchEvent(new window.Event('toggle'));
  ctrl.applyAll();
  assert.equal(c1.details.open, true);
  assert.equal(c1.summary.querySelector('[data-rt-mute-chip="true"]'), null);

  // Quick Mute author hides p1 immediately & shows Undo toast; clicking Undo restores p1!
  await ctrl.quickMute({ kind: 'user', pattern: 'troll99', targets: ['title', 'comment'] });
  assert.equal(p1.article.getAttribute('data-rt-muted'), 'true');
  const toast = document.querySelector('[data-rt-ui="mute-toast"]');
  assert.ok(toast);
  toast.querySelector('.rt-mute-toast-undo').click();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(p1.article.getAttribute('data-rt-muted'), null);
  assert.equal(document.querySelector('[data-rt-ui="mute-toast"]'), null);

  ctrl.destroy();
});

test('RTMuteBroker: validates ReDoS on add-rule, deduplicates quick-mute, and broadcasts changes', async () => {
  const store = {};
  const broadcasts = [];
  const chrome = {
    runtime: { id: 'ext-1', getURL: p => 'chrome-extension://ext-1/' + p, onMessage: { addListener() {} } },
    storage: {
      local: {
        get: async k => ({ [k]: store[k] }),
        set: async patch => Object.assign(store, patch)
      }
    },
    tabs: {
      query: async () => [{ id: 1 }],
      sendMessage: async (id, msg) => broadcasts.push({ id, msg })
    }
  };
  const ctx = vm.createContext({ chrome, URL, Date, Number, Math, Set, Map, Object, Array, RegExp, JSON, Promise, Error });
  ctx.globalThis = ctx;
  vm.runInContext(muteModelSrc, ctx);
  vm.runInContext(muteBrokerSrc, ctx);
  const broker = ctx.RTMuteBroker;
  const sender = { id: 'ext-1', frameId: 0, url: 'https://www.reddit.com/' };

  await assert.rejects(() => broker.handle({ action: 'add-rule', rule: { kind: 'keyword', pattern: '(a+)+', matchMode: 'regex' } }, sender));
  const added = await broker.handle({ action: 'add-rule', rule: { kind: 'user', pattern: 'u/SpamBot' } }, sender);
  assert.equal(added.ok, true);
  assert.equal(added.rule.pattern, 'spambot');
  assert.equal(broadcasts.length, 1);

  const dup = await broker.handle({ action: 'add-rule', rule: { kind: 'user', pattern: 'SpamBot' } }, sender);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.store.rules.length, 1);

  const toggled = await broker.handle({ action: 'toggle-rule', id: added.rule.id, enabled: false }, sender);
  assert.equal(toggled.ok, true);
  assert.equal(toggled.store.rules[0].enabled, false);

  const updated = await broker.handle({ action: 'update-rule', id: added.rule.id, patch: { pattern: 'spambot2' } }, sender);
  assert.equal(updated.ok, true);
  assert.equal(updated.store.rules[0].pattern, 'spambot2');

  const removed = await broker.handle({ action: 'remove-rule', id: added.rule.id }, sender);
  assert.equal(removed.removed, true);
  assert.equal(removed.store.rules.length, 0);
});

test('RTContentMute UI: native rpl-modal-card Mute Manager uses styled popovers and RTFeedFilters.subredditPanel', async () => {
  const { window, document } = createEnv({ url: 'https://www.reddit.com/r/movies/' });
  let subPanelCalls = 0;
  window.RTFeedFilters = {
    svgIcon() { return document.createElement('span'); },
    plainContext(_icon, opts) { return { opts }; },
    menuOption(_ctx, opts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = opts.label;
      b.addEventListener('click', opts.onSelect);
      return b;
    },
    subredditPanel(opts) {
      subPanelCalls++;
      const el = document.createElement('div');
      el.className = 'rt-sub-panel';
      const input = document.createElement('input');
      const list = document.createElement('div');
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.textContent = 'r/television';
      pick.addEventListener('click', () => opts.onToggle('television'));
      list.append(pick);
      el.append(input, list);
      return { el, input, list, render() {} };
    }
  };

  let store = {
    schema: 1,
    rules: [{ id: 'r1', kind: 'keyword', pattern: 'spoiler', matchMode: 'word', targets: ['title'], scope: 'everywhere', subreddits: [], enabled: true }],
    allowlistSubreddits: ['askscience']
  };
  const send = async msg => {
    if (msg.action === 'get') return { ok: true, store };
    if (msg.action === 'save-store') { store = msg.store; return { ok: true, store }; }
    if (msg.action === 'add-rule') {
      const rule = { id: 'r2', enabled: true, ...msg.rule };
      store = { ...store, rules: [rule, ...store.rules] };
      return { ok: true, rule, store };
    }
    return { ok: true, store };
  };

  const ctrl = new window.RTContentMute.Controller({
    win: window,
    doc: document,
    send,
    readSettings: async () => ({ contentMuting: true, muteShowPeek: true }),
    observe: false
  });
  await ctrl.ready;

  ctrl.openMuteManager();
  const dlg = document.querySelector('dialog[data-rt-ui="mute-manager"]');
  assert.ok(dlg);
  assert.equal(dlg.querySelector('select'), null, 'no raw browser <select> inside mute manager');
  assert.ok(dlg.querySelector('rpl-modal-card'));

  // Open Scope styled popover and choose "Only in selected communities"
  const scopeBtn = [...dlg.querySelectorAll('.rt-redact-control')].find(b => b.textContent.includes('Everywhere'));
  assert.ok(scopeBtn);
  scopeBtn.click();
  const pop = document.querySelector('.rt-redact-popover[data-rt-feed-options]');
  assert.ok(pop);
  const onlyIn = [...pop.querySelectorAll('button')].find(b => b.textContent.includes('Only in communities'));
  assert.ok(onlyIn);
  onlyIn.click();

  // Open community picker -> uses RTFeedFilters.subredditPanel!
  const pickSubsBtn = [...dlg.querySelectorAll('.rt-redact-control')].find(b => b.textContent.includes('Select communities'));
  assert.ok(pickSubsBtn);
  pickSubsBtn.click();
  assert.equal(subPanelCalls, 1);
  document.querySelector('.rt-sub-panel button').click();
  assert.match(dlg.textContent, /r\/television/);

  ctrl.closeMuteManager();
  assert.equal(document.querySelector('dialog[data-rt-ui="mute-manager"]'), null);

  // rt-mutes-page community-suggestions returns both entries and items with icon & matched flag
  window.RTRaffle = {
    async bridgeRead(params) {
      assert.equal(params.action, 'community-suggestions');
      return { entries: [{ key: 'AskReddit', count: 0, icon: 'https://styles.redditmedia.com/t5_2qh1i/icon.png' }] };
    }
  };
  const suggestionRes = await new Promise(resolve => {
    ctrl.handleBrokerMessage({ scope: 'rt-mutes-page', action: 'community-suggestions', query: 'ask' }, { id: 'ext-1' }, resolve);
  });
  assert.equal(suggestionRes.ok, true);
  assert.ok(suggestionRes.items.some(it => it.name === 'AskReddit' && it.icon.includes('redditmedia.com') && it.matched === true));
  assert.ok(suggestionRes.entries.some(it => it.key === 'AskReddit'));

  // Navigating to a user's profile (/user/alice/) also mutes matching <shreddit-profile-comment> items!
  window.history.pushState({}, '', '/user/alice/');
  const main = document.querySelector('main');
  const art = document.createElement('article');
  const pc = document.createElement('shreddit-profile-comment');
  pc.setAttribute('subreddit-name', 'movies');
  const body = document.createElement('div');
  body.setAttribute('slot', 'comment');
  body.textContent = 'Here is a spoiler on profile page';
  pc.append(body);
  art.append(pc);
  main.append(art);
  ctrl.setStore({ schema: 1, rules: [{ id: 'r_prof', kind: 'keyword', pattern: 'spoiler', matchMode: 'word', targets: ['comment'], scope: 'everywhere', subreddits: [], enabled: true }], allowlistSubreddits: [] }, { scan: true });
  assert.equal(art.getAttribute('data-rt-muted'), 'true');

  ctrl.destroy();
});

// ---- Cost and safety (review of 2026-12-02) ----
const pause = (ms = 30) => new Promise(r => setTimeout(r, ms));
function live({ rules, url = 'https://www.reddit.com/r/movies/comments/m1/slug/', settings = {}, send, html } = {}) {
  const { window, document } = createEnv({ url });
  const sent = [], store = { schema: 1, rules: rules || [{ id: 'r1', kind: 'keyword', pattern: 'badword', matchMode: 'word', targets: ['title', 'comment'] }], allowlistSubreddits: [] };
  const tree = document.createElement(html || 'shreddit-comment-tree'); document.querySelector('main').append(tree);
  Object.defineProperty(document, 'hidden', { configurable: true, writable: true, value: false });
  const ctrl = new window.RTContentMute.Controller({ win: window, doc: document, observe: true, readSettings: async () => ({ contentMuting: true, muteCommentAction: 'placeholder', muteCommentReplies: 'keep', muteShowPeek: true, ...settings }),
    send: async m => { sent.push(m); return send?.(m) ?? (m.action === 'get' ? { ok: true, store } : { ok: true, store }); } });
  const add = (id, body, extra = {}) => { const c = makeComment(document, { thingid: 't1_' + id, body, sub: 'movies', ...extra }); tree.append(c.comment); return c; };
  return { window, document, tree, ctrl, sent, add, store };
}

test('muting looks only at what arrives: no pass over the thread, nothing written to comments that match nothing', async () => {
  const s = live(); await s.ctrl.ready;
  for (let i = 0; i < 150; i++) s.add('c' + i, 'plain text ' + i);
  await pause();
  const read = []; const matchOf = s.ctrl.applyComment.bind(s.ctrl); s.ctrl.applyComment = (c, w) => { read.push(c.getAttribute('thingid')); return matchOf(c, w); };
  let restores = 0; const restore = s.ctrl.restoreComment.bind(s.ctrl); s.ctrl.restoreComment = c => { restores++; return restore(c); };
  s.add('new1', 'plain'); const bad = s.add('new2', 'a badword here'); await pause();
  assert.deepEqual([...new Set(read)].sort(), ['t1_new1', 't1_new2']);
  assert.equal(restores, 0);
  assert.equal(bad.comment.getAttribute('data-rt-muted-comment'), 'placeholder');
  assert.match(s.document.querySelector('.rt-mute-peek-label').textContent, /^1 muted comment$/);
  // A comment's text arriving after it is read then.
  const late = s.add('late', ''); await pause(); const p = s.document.createElement('p'); p.textContent = 'late badword'; late.comment.querySelector('[slot="comment"]').append(p); await pause();
  assert.equal(late.comment.getAttribute('data-rt-muted-comment'), 'placeholder');
  bad.comment.remove(); await pause(); assert.match(s.document.querySelector('.rt-mute-peek-label').textContent, /^1 muted comment$/, 'the count follows what is on the page');
  s.ctrl.destroy();
});

test('with muting off nothing is read, and with no rules nothing is scanned', async () => {
  const off = live({ settings: { contentMuting: false } }); await off.ctrl.ready; off.add('c', 'badword'); await pause();
  assert.deepEqual(off.sent, []);
  off.ctrl.handleBrokerMessage({ scope: 'rt-mutes', action: 'rules-changed', store: off.store }, {}); assert.equal(off.ctrl.store.rules.length, 0, 'not even kept up to date');
  off.ctrl.destroy();
  const none = live({ rules: [] }); await none.ctrl.ready; let reads = 0; none.ctrl.applyTo = () => { reads++; }; none.add('c', 'badword'); await pause(); assert.equal(reads, 0); none.ctrl.destroy();
  const on = live(); await on.ctrl.ready; await pause(); assert.equal(on.sent.filter(m => m.action === 'get').length, 1, 'the rules are read once'); on.ctrl.destroy();
});

test('an expired rule is dropped once, not compiled again on every change', async () => {
  const s = live({ rules: [{ id: 'r1', kind: 'keyword', pattern: 'badword', targets: ['comment'], expiresAt: Date.now() + 250 }, { id: 'r2', kind: 'keyword', pattern: 'other', targets: ['comment'] }] }); await s.ctrl.ready;
  const c = s.add('c', 'badword'); await pause(); assert.equal(c.comment.getAttribute('data-rt-muted-comment'), 'placeholder');
  await pause(300); let compiled = 0; const compile = s.ctrl.compileStore.bind(s.ctrl); s.ctrl.compileStore = () => { compiled++; compile(); };
  for (let i = 0; i < 5; i++) { s.add('x' + i, 'plain'); await pause(5); }
  assert.equal(compiled, 1); assert.equal(s.ctrl.store.rules.length, 1); assert.equal(c.comment.hasAttribute('data-rt-muted-comment'), false);
  s.ctrl.destroy();
});

test('muting a community or a person never empties their own page, whose feed would then load forever', async () => {
  const M = loadMuteModel(), C = rule => M.compileRules({ rules: [rule] });
  const sub = C({ kind: 'subreddit', pattern: 'movies' }), user = C({ kind: 'user', pattern: 'troll99' }), meta = { subreddit: 'movies', author: 'troll99', body: 'x' };
  assert.ok(M.matchPost(sub, meta, {})); assert.equal(M.matchPost(sub, meta, { contextSubreddit: 'movies' }), null);
  assert.ok(M.matchPost(user, meta, { contextUser: 'other' })); assert.equal(M.matchPost(user, meta, { contextUser: 'Troll99' }), null);
  assert.ok(M.matchComment(user, meta, {})); assert.equal(M.matchComment(user, meta, { contextUser: 'troll99' }), null);
});

test('the slow-regex check refuses every known way to make one rule freeze the page', () => {
  const M = loadMuteModel();
  for (const bad of ['a*a*a*a*b', '\\w*\\w*\\w*!', '(?:a|aa){30}b', '[^x]*[^x]*[^x]*~', '(?:a?){30}b', '(a?)+', '\\s+\\s+\\s+x', '\\s+ +x', 'a?'.repeat(20) + 'b', '(a|aa)'.repeat(20), '.*foo.*', 'a**', '\\', '(x', 'x)', '[x', '\\k<n>']) assert.equal(M.validateSafeRegex(bad).ok, false, bad);
  for (const good of ['foo\\s+bar\\s+baz', '(?:buy|sell).*crypto', '\\$\\d{1,5}', 'colou?r', '(?:foo)?bar', '[a-z]+', '(trump|biden|election)', 'a{2}', 'x{', '\\d{3}-\\d{4}']) assert.equal(M.validateSafeRegex(good).ok, true, good + ': ' + M.validateSafeRegex(good).error);
  const text = 'a'.repeat(12000), started = Date.now();
  M.matchComment(M.compileRules({ rules: [{ kind: 'keyword', matchMode: 'regex', pattern: 'a*b', targets: ['comment'] }] }), { body: text }, {});
  assert.ok(Date.now() - started < 1000);
});

test('a page changes one rule at a time; only the popup may replace them all', async () => {
  const store = { 'rt-mute-rules-v1': { schema: 1, rules: [{ id: 'keep1', kind: 'keyword', pattern: 'kept' }], allowlistSubreddits: [] } };
  const chrome = { runtime: { id: 'ext-1', getURL: p => 'chrome-extension://ext-1/' + p, onMessage: { addListener() {} } }, storage: { local: { get: async k => ({ [k]: store[k] }), set: async patch => Object.assign(store, patch) } }, tabs: { query: async () => [], sendMessage: async () => {} } };
  const ctx = vm.createContext({ chrome, URL, Date, Number, Math, Set, Map, Object, Array, RegExp, JSON, Promise, Error }); ctx.globalThis = ctx;
  vm.runInContext(muteModelSrc, ctx); vm.runInContext(muteBrokerSrc, ctx);
  const page = { id: 'ext-1', frameId: 0, url: 'https://www.reddit.com/' }, popup = { id: 'ext-1', frameId: 0, url: 'chrome-extension://ext-1/popup.html' };
  await assert.rejects(() => ctx.RTMuteBroker.handle({ action: 'save-store', store: { rules: [] } }, page));
  const allowed = await ctx.RTMuteBroker.handle({ action: 'set-allowlist', subreddits: ['Cars', 'cars', 'not a name!'] }, page);
  assert.deepEqual([...allowed.store.allowlistSubreddits], ['cars']); assert.equal(allowed.store.rules.length, 1);
  const imported = await ctx.RTMuteBroker.handle({ action: 'import-res', text: JSON.stringify({ keywords: { value: [['more', 'everywhere', '', '', '']] } }) }, page);
  assert.deepEqual([imported.added, imported.store.rules.length], [1, 2]);
  assert.equal((await ctx.RTMuteBroker.handle({ action: 'save-store', store: { rules: [] } }, popup)).store.rules.length, 0);
});

test('changing a rule never waits for other tabs: a frozen one cannot hold up the rest', async () => {
  const chrome = { runtime: { id: 'ext-1', getURL: p => 'chrome-extension://ext-1/' + p, onMessage: { addListener() {} } }, storage: { local: { get: async () => ({}), set: async () => {} } }, tabs: { query: async () => [{ id: 1 }], sendMessage: () => new Promise(() => {}) } };
  const ctx = vm.createContext({ chrome, URL, Date, Number, Math, Set, Map, Object, Array, RegExp, JSON, Promise, Error }); ctx.globalThis = ctx;
  vm.runInContext(muteModelSrc, ctx); vm.runInContext(muteBrokerSrc, ctx);
  const answer = await Promise.race([ctx.RTMuteBroker.handle({ action: 'add-rule', rule: { kind: 'user', pattern: 'x1' } }, { id: 'ext-1', frameId: 0, url: 'https://www.reddit.com/' }), pause(500)]);
  assert.equal(answer?.ok, true);
});

test('muted posts being shown stay shown while a post opens from the feed', async () => {
  const s = live({ url: 'https://www.reddit.com/', html: 'shreddit-feed' }); await s.ctrl.ready;
  const p = makePost(s.document, { id: 't3_m1', title: 'badword', sub: 'movies' }); s.tree.append(p.article); await pause();
  s.ctrl.setPeek(true); s.window.history.pushState({}, '', '/r/movies/comments/zzz/slug/'); s.ctrl.onRoute(); await pause();
  assert.equal(s.document.documentElement.getAttribute('data-rt-mute-peek'), 'true', 'nothing blanks in the outgoing feed');
  s.tree.remove(); await pause(); assert.equal(s.document.documentElement.hasAttribute('data-rt-mute-peek'), false);
  s.ctrl.destroy();
});

test('muting follows its surfaces: posts, profile comments and thread comments, at once when a choice changes', async () => {
  const feed = live({ url: 'https://www.reddit.com/', html: 'shreddit-feed' }); await feed.ctrl.ready;
  const p = makePost(feed.document, { id: 't3_m1', title: 'badword', sub: 'movies' }); feed.tree.append(p.article); await pause();
  const base = { contentMuting: true, muteShowPeek: true }, hidden = () => p.article.hasAttribute('data-rt-muted'), bar = () => Boolean(feed.document.querySelector('[data-rt-ui="mute-peek"]'));
  assert.deepEqual([hidden(), bar()], [true, true]);
  feed.ctrl.configure({ ...base, muteHome: false }); assert.deepEqual([hidden(), bar()], [false, false]);
  const q = makePost(feed.document, { id: 't3_m2', title: 'badword again', sub: 'movies' }); feed.tree.append(q.article); await pause(); assert.equal(q.article.hasAttribute('data-rt-muted'), false);
  feed.ctrl.configure({ ...base, muteHome: true }); assert.deepEqual([hidden(), q.article.hasAttribute('data-rt-muted'), bar()], [true, true, true]);
  feed.ctrl.destroy();
  const profile = live({ url: 'https://www.reddit.com/user/someone/', html: 'shreddit-feed', settings: { muteProfiles: false } }); await profile.ctrl.ready;
  const pp = makePost(profile.document, { id: 't3_m1', title: 'badword', sub: 'movies' }); profile.tree.append(pp.article); await pause(); assert.equal(pp.article.hasAttribute('data-rt-muted'), false); profile.ctrl.destroy();
  const thread = live({ settings: { muteComments: false } }); await thread.ctrl.ready; const c = thread.add('c', 'badword'); await pause(); assert.equal(c.comment.hasAttribute('data-rt-muted-comment'), false);
  thread.ctrl.configure({ ...base, muteComments: true }); assert.equal(c.comment.getAttribute('data-rt-muted-comment'), 'placeholder'); thread.ctrl.destroy();
});
test('muted posts stay muted in a feed being left for a surface where muting is off', async () => {
  const s = live({ url: 'https://www.reddit.com/', html: 'shreddit-feed', settings: { muteProfiles: false } }); let leaving = false; s.window.RTPageArrival = { leaving: () => leaving }; await s.ctrl.ready;
  const p = makePost(s.document, { id: 't3_m1', title: 'badword', sub: 'movies' }); s.tree.append(p.article); await pause();
  leaving = true; s.window.history.pushState({}, '', '/user/someone/'); s.ctrl.onRoute(); s.ctrl.applyAll(); assert.equal(p.article.hasAttribute('data-rt-muted'), true, 'no flash of what was hidden');
  leaving = false; s.ctrl.applyAll(); assert.equal(p.article.hasAttribute('data-rt-muted'), false); s.ctrl.destroy();
});

test('phones: the muted count joins a row that is already there, and opens a sheet; computers keep the bar', async () => {
  const run = async (phone, html, url, before) => {
    const s = live({ url, html }); const sheets = [];
    s.window.matchMedia = q => ({ matches: phone && /max-width: 767/.test(q), addEventListener() {}, removeEventListener() {} });
    s.window.RTFeedSheet = { open: o => { const rows = []; o.build(null, { row: r => rows.push(r) }); sheets.push({ title: o.title, rows }); return { close() {} }; } };
    before?.(s); await s.ctrl.ready; return { ...s, sheets, bar: () => s.document.querySelector('[data-rt-ui="mute-peek"]') };
  };
  const unread = s => { const bar = s.document.createElement('div'); bar.setAttribute('data-rt-ui', 'unread-bar'); bar.innerHTML = '<button class="rt-unread-trigger"></button><div class="rt-unread-actions"></div>'; s.tree.before(bar); };
  const thread = 'https://www.reddit.com/r/movies/comments/m1/slug/', p = await run(true, undefined, thread, unread); p.add('c', 'badword'); await pause();
  assert.equal(p.bar().parentElement.getAttribute('data-rt-ui'), 'unread-bar'); assert.equal(p.bar().nextElementSibling.className, 'rt-unread-actions'); assert.equal(p.bar().dataset.phone, 'true');
  const chip = p.bar().querySelector('.rt-mute-peek-chip'); assert.equal(chip.textContent, '1 muted'); assert.equal(chip.getAttribute('aria-label'), '1 muted comment');
  chip.click(); assert.equal(p.sheets[0].title, '1 muted comment'); assert.deepEqual(p.sheets[0].rows.map(r => r.label), ['Show them', 'Mute words & filters']);
  p.sheets[0].rows[0].onSelect(); assert.equal(p.document.documentElement.getAttribute('data-rt-mute-peek'), 'true'); p.bar().querySelector('.rt-mute-peek-chip').click(); assert.equal(p.sheets[1].rows[0].label, 'Hide them');
  p.add('d', 'badword'); await pause(); assert.equal(p.document.querySelectorAll('[data-rt-ui="mute-peek"]').length, 1); p.ctrl.destroy();
  const controls = s => { const row = s.document.createElement('div'); row.className = 'rt-community-controls'; s.tree.before(row); };
  const feed = await run(true, 'shreddit-feed', 'https://www.reddit.com/', controls); feed.tree.append(makePost(feed.document, { id: 't3_m1', title: 'badword', sub: 'movies' }).article); await pause();
  assert.equal(feed.bar().parentElement.className, 'rt-community-controls'); assert.equal(feed.bar().querySelector('.rt-mute-peek-chip').textContent, '1 muted'); feed.ctrl.destroy();
  const alone = await run(true, undefined, thread); alone.add('c', 'badword'); await pause(); assert.equal(alone.bar().nextElementSibling, alone.tree, 'a thin line of its own when there is no row'); alone.ctrl.destroy();
  const desk = await run(false, undefined, thread, unread); desk.add('c', 'badword'); await pause(); assert.equal(desk.bar().dataset.phone, 'false'); assert.equal(desk.bar().nextElementSibling.getAttribute('data-rt-ui'), 'unread-bar'); desk.bar().querySelector('[data-rt-mute-peek-toggle]').click(); assert.equal(desk.document.documentElement.getAttribute('data-rt-mute-peek'), 'true'); desk.ctrl.destroy();
});
