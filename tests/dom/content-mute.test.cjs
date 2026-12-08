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
const muteModelSrc = fs.readFileSync(path.join(EXT, 'mute-model.js'), 'utf8');
const muteBrokerSrc = fs.readFileSync(path.join(EXT, 'mute-broker.js'), 'utf8');
const contentMuteSrc = fs.readFileSync(path.join(EXT, 'content-mute.js'), 'utf8');

function loadMuteModel() {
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
    JSON
  });
  ctx.globalThis = ctx;
  vm.runInContext(muteModelSrc, ctx);
  return ctx.RTMuteModel;
}

function makePost(
  doc,
  { id, title, author = 'alice', sub = 'movies', domain = 'self.movies', flair = '', body = '' }
) {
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

function makeComment(
  doc,
  { thingid, author = 'bob', depth = 0, body = 'Normal comment', sub = 'movies', open = true }
) {
  const c = doc.createElement('shreddit-comment');
  c.setAttribute('thingid', thingid);
  c.setAttribute('author', author);
  c.setAttribute('depth', String(depth));
  c.setAttribute('permalink', `/r/${sub}/comments/p1/comment/${thingid.replace(/^t1_/, '')}/`);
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

let muteClock = null;
function createEnv({ url = 'https://www.reddit.com/' } = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><main></main></body></html>', {
    url,
    runScripts: 'outside-only'
  });
  const { window } = dom;
  muteClock = installClock(null, window); // virtual time; the window is discarded with the test
  window.__rtContentMuteTest = true;
  window.requestAnimationFrame = (fn) => window.setTimeout(fn, 0);
  window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  const ctx = dom.getInternalVMContext();
  vm.runInContext(withRuntime(postModelSrc), ctx);
  vm.runInContext(ergModelSrc, ctx);
  vm.runInContext(muteModelSrc, ctx);
  vm.runInContext(withRuntime(contentMuteSrc), ctx);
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
      {
        id: 'r1',
        kind: 'keyword',
        pattern: 'spoiler',
        matchMode: 'word',
        unless: 'official, trailer',
        targets: ['title', 'comment'],
        scope: 'onlyOn',
        subreddits: ['movies']
      },
      {
        id: 'r2',
        kind: 'keyword',
        pattern: 'C++',
        matchMode: 'word',
        targets: ['title'],
        scope: 'everywhere'
      },
      {
        id: 'r3',
        kind: 'keyword',
        pattern: 'expiredword',
        matchMode: 'contains',
        targets: ['title'],
        expiresAt: now - 1000
      },
      { id: 'r4', kind: 'domain', pattern: 'clickbait.example', scope: 'everywhere' },
      {
        id: 'r5',
        kind: 'flair',
        pattern: 'politics',
        matchMode: 'contains',
        scope: 'everywhereBut',
        subreddits: ['news']
      }
    ],
    allowlistSubreddits: ['wholesome']
  };

  const compiled = M.compileRules(store, now);

  // Word boundary + onlyOn + unlessKeyword
  assert.ok(M.matchPost(compiled, { title: 'Huge spoiler for finale', subreddit: 'movies' }));
  assert.equal(M.matchPost(compiled, { title: 'Huge spoilers for finale', subreddit: 'movies' }), null); // whole-word
  assert.equal(
    M.matchPost(compiled, { title: 'Huge spoiler official discussion', subreddit: 'movies' }),
    null
  ); // unless matched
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
      {
        id: 'r1',
        kind: 'keyword',
        pattern: 'spoiler',
        matchMode: 'word',
        targets: ['title', 'comment'],
        scope: 'onlyOn',
        subreddits: ['movies'],
        enabled: true
      }
    ],
    allowlistSubreddits: []
  };

  const ctrl = new window.RTContentMute.Controller({
    win: window,
    doc: document,
    readStore: async () => initialStore,
    readSettings: async () => ({
      contentMuting: true,
      muteCommentAction: 'placeholder',
      muteCommentReplies: 'keep',
      muteShowPeek: true
    }),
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
  const parentC = makeComment(document, {
    thingid: 't1_parent',
    depth: 0,
    body: 'Great movie overall',
    sub: 'movies'
  });
  const childMuted = makeComment(document, {
    thingid: 't1_child',
    depth: 1,
    body: 'Here is a spoiler about the ending',
    sub: 'movies'
  });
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
  const permC = makeComment(document, {
    thingid: 't1_perm1',
    depth: 0,
    body: 'Direct link with spoiler',
    sub: 'movies'
  });
  tree.append(permC.comment);
  ctrl.configure({
    contentMuting: true,
    muteCommentAction: 'hide',
    muteCommentReplies: 'hide',
    muteShowPeek: true
  });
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
  const c1 = makeComment(document, {
    thingid: 't1_c1',
    author: 'bob',
    body: 'Contains badword here',
    sub: 'movies',
    open: true
  });
  feed.append(p1.article);
  main.append(feed, c1.comment);

  const rules = [
    {
      id: 'r_kw',
      kind: 'keyword',
      pattern: 'badword',
      matchMode: 'word',
      targets: ['comment'],
      scope: 'everywhere',
      subreddits: [],
      enabled: true
    }
  ];
  const send = async (msg) => {
    if (msg.action === 'get')
      return { ok: true, store: { schema: 1, rules: [...rules], allowlistSubreddits: [] } };
    if (msg.action === 'add-rule') {
      const rule = {
        ...msg.rule,
        id: 'r_quick1',
        enabled: true,
        scope: 'everywhere',
        subreddits: [],
        matchMode: 'contains'
      };
      rules.push(rule);
      return { ok: true, rule, store: { schema: 1, rules: [...rules], allowlistSubreddits: [] } };
    }
    if (msg.action === 'remove-rule') {
      const idx = rules.findIndex((r) => r.id === msg.id);
      if (idx >= 0) rules.splice(idx, 1);
      return { ok: true, removed: true, store: { schema: 1, rules: [...rules], allowlistSubreddits: [] } };
    }
    return { ok: true };
  };

  const ctrl = new window.RTContentMute.Controller({
    win: window,
    doc: document,
    send,
    readSettings: async () => ({
      contentMuting: true,
      muteCommentAction: 'collapse',
      muteCommentReplies: 'collapse',
      muteShowPeek: true
    }),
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
  await muteClock.tickAsync(20);
  assert.equal(p1.article.getAttribute('data-rt-muted'), null);
  assert.equal(document.querySelector('[data-rt-ui="mute-toast"]'), null);

  ctrl.destroy();
});

test('RTMuteBroker: validates ReDoS on add-rule, deduplicates quick-mute, and broadcasts changes', async () => {
  const store = {};
  const broadcasts = [];
  const chrome = {
    runtime: { id: 'ext-1', getURL: (p) => 'chrome-extension://ext-1/' + p, onMessage: { addListener() {} } },
    storage: {
      local: {
        get: async (k) => ({ [k]: store[k] }),
        set: async (patch) => Object.assign(store, patch)
      }
    },
    tabs: {
      query: async () => [{ id: 1 }],
      sendMessage: async (id, msg) => broadcasts.push({ id, msg })
    }
  };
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
    Error
  });
  ctx.globalThis = ctx;
  vm.runInContext(muteModelSrc, ctx);
  vm.runInContext(muteBrokerSrc, ctx);
  const broker = ctx.RTMuteBroker;
  const sender = { id: 'ext-1', frameId: 0, url: 'https://www.reddit.com/' };

  await assert.rejects(() =>
    broker.handle(
      { action: 'add-rule', rule: { kind: 'keyword', pattern: '(a+)+', matchMode: 'regex' } },
      sender
    )
  );
  const added = await broker.handle(
    { action: 'add-rule', rule: { kind: 'user', pattern: 'u/SpamBot' } },
    sender
  );
  assert.equal(added.ok, true);
  assert.equal(added.rule.pattern, 'spambot');
  assert.equal(broadcasts.length, 1);

  const dup = await broker.handle({ action: 'add-rule', rule: { kind: 'user', pattern: 'SpamBot' } }, sender);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.store.rules.length, 1);

  const toggled = await broker.handle({ action: 'toggle-rule', id: added.rule.id, enabled: false }, sender);
  assert.equal(toggled.ok, true);
  assert.equal(toggled.store.rules[0].enabled, false);

  const updated = await broker.handle(
    { action: 'update-rule', id: added.rule.id, patch: { pattern: 'spambot2' } },
    sender
  );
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
    svgIcon() {
      return document.createElement('span');
    },
    plainContext(_icon, opts) {
      return { opts };
    },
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
    rules: [
      {
        id: 'r1',
        kind: 'keyword',
        pattern: 'spoiler',
        matchMode: 'word',
        targets: ['title'],
        scope: 'everywhere',
        subreddits: [],
        enabled: true
      }
    ],
    allowlistSubreddits: ['askscience']
  };
  const send = async (msg) => {
    if (msg.action === 'get') return { ok: true, store };
    if (msg.action === 'save-store') {
      store = msg.store;
      return { ok: true, store };
    }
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
  const scopeBtn = [...dlg.querySelectorAll('.rt-redact-control')].find((b) =>
    b.textContent.includes('Everywhere')
  );
  assert.ok(scopeBtn);
  scopeBtn.click();
  const pop = document.querySelector('.rt-redact-popover[data-rt-feed-options]');
  assert.ok(pop);
  const onlyIn = [...pop.querySelectorAll('button')].find((b) =>
    b.textContent.includes('Only in communities')
  );
  assert.ok(onlyIn);
  onlyIn.click();

  // Open community picker -> uses RTFeedFilters.subredditPanel!
  const pickSubsBtn = [...dlg.querySelectorAll('.rt-redact-control')].find((b) =>
    b.textContent.includes('Select communities')
  );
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
      return {
        entries: [{ key: 'AskReddit', count: 0, icon: 'https://styles.redditmedia.com/t5_2qh1i/icon.png' }]
      };
    }
  };
  const suggestionRes = await new Promise((resolve) => {
    ctrl.handleBrokerMessage(
      { scope: 'rt-mutes-page', action: 'community-suggestions', query: 'ask' },
      { id: 'ext-1' },
      resolve
    );
  });
  assert.equal(suggestionRes.ok, true);
  assert.ok(
    suggestionRes.items.some(
      (it) => it.name === 'AskReddit' && it.icon.includes('redditmedia.com') && it.matched === true
    )
  );
  assert.ok(suggestionRes.entries.some((it) => it.key === 'AskReddit'));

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
  ctrl.setStore(
    {
      schema: 1,
      rules: [
        {
          id: 'r_prof',
          kind: 'keyword',
          pattern: 'spoiler',
          matchMode: 'word',
          targets: ['comment'],
          scope: 'everywhere',
          subreddits: [],
          enabled: true
        }
      ],
      allowlistSubreddits: []
    },
    { scan: true }
  );
  assert.equal(art.getAttribute('data-rt-muted'), 'true');

  ctrl.destroy();
});

// ---- Cost and safety (review of 2026-12-02) ----
const pause = (ms = 30) => muteClock.tickAsync(ms);
function live({
  rules,
  url = 'https://www.reddit.com/r/movies/comments/m1/slug/',
  settings = {},
  send,
  html
} = {}) {
  const { window, document } = createEnv({ url });
  const sent = [],
    store = {
      schema: 1,
      rules: rules || [
        { id: 'r1', kind: 'keyword', pattern: 'badword', matchMode: 'word', targets: ['title', 'comment'] }
      ],
      allowlistSubreddits: []
    };
  const tree = document.createElement(html || 'shreddit-comment-tree');
  document.querySelector('main').append(tree);
  Object.defineProperty(document, 'hidden', { configurable: true, writable: true, value: false });
  const ctrl = new window.RTContentMute.Controller({
    win: window,
    doc: document,
    observe: true,
    readSettings: async () => ({
      contentMuting: true,
      muteCommentAction: 'placeholder',
      muteCommentReplies: 'keep',
      muteShowPeek: true,
      ...settings
    }),
    send: async (m) => {
      sent.push(m);
      return send?.(m) ?? (m.action === 'get' ? { ok: true, store } : { ok: true, store });
    }
  });
  const add = (id, body, extra = {}) => {
    const c = makeComment(document, { thingid: 't1_' + id, body, sub: 'movies', ...extra });
    tree.append(c.comment);
    return c;
  };
  return { window, document, tree, ctrl, sent, add, store };
}

test('muting looks only at what arrives: no pass over the thread, nothing written to comments that match nothing', async () => {
  const s = live();
  await s.ctrl.ready;
  for (let i = 0; i < 150; i++) s.add('c' + i, 'plain text ' + i);
  await pause();
  const read = [];
  const matchOf = s.ctrl.applyComment.bind(s.ctrl);
  s.ctrl.applyComment = (c, w) => {
    read.push(c.getAttribute('thingid'));
    return matchOf(c, w);
  };
  let restores = 0;
  const restore = s.ctrl.restoreComment.bind(s.ctrl);
  s.ctrl.restoreComment = (c) => {
    restores++;
    return restore(c);
  };
  s.add('new1', 'plain');
  const bad = s.add('new2', 'a badword here');
  await pause();
  assert.deepEqual([...new Set(read)].sort(), ['t1_new1', 't1_new2']);
  assert.equal(restores, 0);
  assert.equal(bad.comment.getAttribute('data-rt-muted-comment'), 'placeholder');
  assert.match(s.document.querySelector('.rt-mute-peek-label').textContent, /^1 muted comment$/);
  // A comment's text arriving after it is read then.
  const late = s.add('late', '');
  await pause();
  const p = s.document.createElement('p');
  p.textContent = 'late badword';
  late.comment.querySelector('[slot="comment"]').append(p);
  await pause();
  assert.equal(late.comment.getAttribute('data-rt-muted-comment'), 'placeholder');
  bad.comment.remove();
  await pause();
  assert.match(
    s.document.querySelector('.rt-mute-peek-label').textContent,
    /^1 muted comment$/,
    'the count follows what is on the page'
  );
  s.ctrl.destroy();
});

test('with muting off nothing is read, and with no rules nothing is scanned', async () => {
  const off = live({ settings: { contentMuting: false } });
  await off.ctrl.ready;
  off.add('c', 'badword');
  await pause();
  assert.deepEqual(off.sent, []);
  off.ctrl.handleBrokerMessage({ scope: 'rt-mutes', action: 'rules-changed', store: off.store }, {});
  assert.equal(off.ctrl.store.rules.length, 0, 'not even kept up to date');
  off.ctrl.destroy();
  const none = live({ rules: [] });
  await none.ctrl.ready;
  let reads = 0;
  none.ctrl.applyTo = () => {
    reads++;
  };
  none.add('c', 'badword');
  await pause();
  assert.equal(reads, 0);
  none.ctrl.destroy();
  const on = live();
  await on.ctrl.ready;
  await pause();
  assert.equal(on.sent.filter((m) => m.action === 'get').length, 1, 'the rules are read once');
  on.ctrl.destroy();
});

test('an expired rule is dropped once, not compiled again on every change', async () => {
  const s = live({
    rules: [
      { id: 'r1', kind: 'keyword', pattern: 'badword', targets: ['comment'], expiresAt: Date.now() + 250 },
      { id: 'r2', kind: 'keyword', pattern: 'other', targets: ['comment'] }
    ]
  });
  await s.ctrl.ready;
  const c = s.add('c', 'badword');
  await pause();
  assert.equal(c.comment.getAttribute('data-rt-muted-comment'), 'placeholder');
  await pause(300);
  let compiled = 0;
  const compile = s.ctrl.compileStore.bind(s.ctrl);
  s.ctrl.compileStore = () => {
    compiled++;
    compile();
  };
  for (let i = 0; i < 5; i++) {
    s.add('x' + i, 'plain');
    await pause(5);
  }
  assert.equal(compiled, 1);
  assert.equal(s.ctrl.store.rules.length, 1);
  assert.equal(c.comment.hasAttribute('data-rt-muted-comment'), false);
  s.ctrl.destroy();
});

test('muting a community or a person never empties their own page, whose feed would then load forever', async () => {
  const M = loadMuteModel(),
    C = (rule) => M.compileRules({ rules: [rule] });
  const sub = C({ kind: 'subreddit', pattern: 'movies' }),
    user = C({ kind: 'user', pattern: 'troll99' }),
    meta = { subreddit: 'movies', author: 'troll99', body: 'x' };
  assert.ok(M.matchPost(sub, meta, {}));
  assert.equal(M.matchPost(sub, meta, { contextSubreddit: 'movies' }), null);
  assert.ok(M.matchPost(user, meta, { contextUser: 'other' }));
  assert.equal(M.matchPost(user, meta, { contextUser: 'Troll99' }), null);
  assert.ok(M.matchComment(user, meta, {}));
  assert.equal(M.matchComment(user, meta, { contextUser: 'troll99' }), null);
});

test('the slow-regex check refuses every known way to make one rule freeze the page', () => {
  const M = loadMuteModel();
  for (const bad of [
    'a*a*a*a*b',
    '\\w*\\w*\\w*!',
    '(?:a|aa){30}b',
    '[^x]*[^x]*[^x]*~',
    '(?:a?){30}b',
    '(a?)+',
    '\\s+\\s+\\s+x',
    '\\s+ +x',
    'a?'.repeat(20) + 'b',
    '(a|aa)'.repeat(20),
    '.*foo.*',
    'a**',
    '\\',
    '(x',
    'x)',
    '[x',
    '\\k<n>'
  ])
    assert.equal(M.validateSafeRegex(bad).ok, false, bad);
  for (const good of [
    'foo\\s+bar\\s+baz',
    '(?:buy|sell).*crypto',
    '\\$\\d{1,5}',
    'colou?r',
    '(?:foo)?bar',
    '[a-z]+',
    '(trump|biden|election)',
    'a{2}',
    'x{',
    '\\d{3}-\\d{4}'
  ])
    assert.equal(M.validateSafeRegex(good).ok, true, good + ': ' + M.validateSafeRegex(good).error);
  const text = 'a'.repeat(12000),
    started = Date.now();
  M.matchComment(
    M.compileRules({
      rules: [{ kind: 'keyword', matchMode: 'regex', pattern: 'a*b', targets: ['comment'] }]
    }),
    { body: text },
    {}
  );
  assert.ok(Date.now() - started < 1000);
});

test('a page changes one rule at a time; only the popup may replace them all', async () => {
  const store = {
    'rt-mute-rules-v1': {
      schema: 1,
      rules: [{ id: 'keep1', kind: 'keyword', pattern: 'kept' }],
      allowlistSubreddits: []
    }
  };
  const chrome = {
    runtime: { id: 'ext-1', getURL: (p) => 'chrome-extension://ext-1/' + p, onMessage: { addListener() {} } },
    storage: {
      local: { get: async (k) => ({ [k]: store[k] }), set: async (patch) => Object.assign(store, patch) }
    },
    tabs: { query: async () => [], sendMessage: async () => {} }
  };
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
    Error
  });
  ctx.globalThis = ctx;
  vm.runInContext(muteModelSrc, ctx);
  vm.runInContext(muteBrokerSrc, ctx);
  const page = { id: 'ext-1', frameId: 0, url: 'https://www.reddit.com/' },
    popup = { id: 'ext-1', frameId: 0, url: 'chrome-extension://ext-1/popup.html' };
  await assert.rejects(() => ctx.RTMuteBroker.handle({ action: 'save-store', store: { rules: [] } }, page));
  const allowed = await ctx.RTMuteBroker.handle(
    { action: 'set-allowlist', subreddits: ['Cars', 'cars', 'not a name!'] },
    page
  );
  assert.deepEqual([...allowed.store.allowlistSubreddits], ['cars']);
  assert.equal(allowed.store.rules.length, 1);
  const imported = await ctx.RTMuteBroker.handle(
    {
      action: 'import-res',
      text: JSON.stringify({ keywords: { value: [['more', 'everywhere', '', '', '']] } })
    },
    page
  );
  assert.deepEqual([imported.added, imported.store.rules.length], [1, 2]);
  assert.equal(
    (await ctx.RTMuteBroker.handle({ action: 'save-store', store: { rules: [] } }, popup)).store.rules.length,
    0
  );
});

test('changing a rule never waits for other tabs: a frozen one cannot hold up the rest', async () => {
  const chrome = {
    runtime: { id: 'ext-1', getURL: (p) => 'chrome-extension://ext-1/' + p, onMessage: { addListener() {} } },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: { query: async () => [{ id: 1 }], sendMessage: () => new Promise(() => {}) }
  };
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
    Error
  });
  ctx.globalThis = ctx;
  vm.runInContext(muteModelSrc, ctx);
  vm.runInContext(muteBrokerSrc, ctx);
  const answer = await Promise.race([
    ctx.RTMuteBroker.handle(
      { action: 'add-rule', rule: { kind: 'user', pattern: 'x1' } },
      { id: 'ext-1', frameId: 0, url: 'https://www.reddit.com/' }
    ),
    pause(500)
  ]);
  assert.equal(answer?.ok, true);
});

test('muted posts being shown stay shown while a post opens from the feed', async () => {
  const s = live({ url: 'https://www.reddit.com/', html: 'shreddit-feed' });
  await s.ctrl.ready;
  const p = makePost(s.document, { id: 't3_m1', title: 'badword', sub: 'movies' });
  s.tree.append(p.article);
  await pause();
  s.ctrl.setPeek(true);
  s.window.history.pushState({}, '', '/r/movies/comments/zzz/slug/');
  s.ctrl.onRoute();
  await pause();
  assert.equal(
    s.document.documentElement.getAttribute('data-rt-mute-peek'),
    'true',
    'nothing blanks in the outgoing feed'
  );
  s.tree.remove();
  await pause();
  assert.equal(s.document.documentElement.hasAttribute('data-rt-mute-peek'), false);
  s.ctrl.destroy();
});

test('muting follows its surfaces: posts, profile comments and thread comments, at once when a choice changes', async () => {
  const feed = live({ url: 'https://www.reddit.com/', html: 'shreddit-feed' });
  await feed.ctrl.ready;
  const p = makePost(feed.document, { id: 't3_m1', title: 'badword', sub: 'movies' });
  feed.tree.append(p.article);
  await pause();
  const base = { contentMuting: true, muteShowPeek: true },
    hidden = () => p.article.hasAttribute('data-rt-muted'),
    bar = () => Boolean(feed.document.querySelector('[data-rt-ui="mute-peek"]'));
  assert.deepEqual([hidden(), bar()], [true, true]);
  feed.ctrl.configure({ ...base, muteHome: false });
  assert.deepEqual([hidden(), bar()], [false, false]);
  const q = makePost(feed.document, { id: 't3_m2', title: 'badword again', sub: 'movies' });
  feed.tree.append(q.article);
  await pause();
  assert.equal(q.article.hasAttribute('data-rt-muted'), false);
  feed.ctrl.configure({ ...base, muteHome: true });
  assert.deepEqual([hidden(), q.article.hasAttribute('data-rt-muted'), bar()], [true, true, true]);
  feed.ctrl.destroy();
  const profile = live({
    url: 'https://www.reddit.com/user/someone/',
    html: 'shreddit-feed',
    settings: { muteProfiles: false }
  });
  await profile.ctrl.ready;
  const pp = makePost(profile.document, { id: 't3_m1', title: 'badword', sub: 'movies' });
  profile.tree.append(pp.article);
  await pause();
  assert.equal(pp.article.hasAttribute('data-rt-muted'), false);
  profile.ctrl.destroy();
  const thread = live({ settings: { muteComments: false } });
  await thread.ctrl.ready;
  const c = thread.add('c', 'badword');
  await pause();
  assert.equal(c.comment.hasAttribute('data-rt-muted-comment'), false);
  thread.ctrl.configure({ ...base, muteComments: true });
  assert.equal(c.comment.getAttribute('data-rt-muted-comment'), 'placeholder');
  thread.ctrl.destroy();
});
test('muted posts stay muted in a feed being left for a surface where muting is off', async () => {
  const s = live({
    url: 'https://www.reddit.com/',
    html: 'shreddit-feed',
    settings: { muteProfiles: false }
  });
  let leaving = false;
  s.window.RTPageArrival = { leaving: () => leaving };
  await s.ctrl.ready;
  const p = makePost(s.document, { id: 't3_m1', title: 'badword', sub: 'movies' });
  s.tree.append(p.article);
  await pause();
  leaving = true;
  s.window.history.pushState({}, '', '/user/someone/');
  s.ctrl.onRoute();
  s.ctrl.applyAll();
  assert.equal(p.article.hasAttribute('data-rt-muted'), true, 'no flash of what was hidden');
  leaving = false;
  s.ctrl.applyAll();
  assert.equal(p.article.hasAttribute('data-rt-muted'), false);
  s.ctrl.destroy();
});

test('phones: the muted count joins a row that is already there, and opens a sheet; computers keep the bar', async () => {
  const run = async (phone, html, url, before) => {
    const s = live({ url, html });
    const sheets = [];
    s.window.matchMedia = (q) => ({
      matches: phone && /max-width: 767/.test(q),
      addEventListener() {},
      removeEventListener() {}
    });
    s.window.RTFeedSheet = {
      open: (o) => {
        const rows = [];
        o.build(null, { row: (r) => rows.push(r) });
        sheets.push({ title: o.title, rows });
        return { close() {} };
      }
    };
    before?.(s);
    await s.ctrl.ready;
    return { ...s, sheets, bar: () => s.document.querySelector('[data-rt-ui="mute-peek"]') };
  };
  const unread = (s) => {
    const bar = s.document.createElement('div');
    bar.setAttribute('data-rt-ui', 'unread-bar');
    bar.innerHTML = '<button class="rt-unread-trigger"></button><div class="rt-unread-actions"></div>';
    s.tree.before(bar);
  };
  const thread = 'https://www.reddit.com/r/movies/comments/m1/slug/',
    p = await run(true, undefined, thread, unread);
  p.add('c', 'badword');
  await pause();
  assert.equal(p.bar().parentElement.getAttribute('data-rt-ui'), 'unread-bar');
  assert.equal(p.bar().nextElementSibling.className, 'rt-unread-actions');
  assert.equal(p.bar().dataset.phone, 'true');
  const chip = p.bar().querySelector('.rt-mute-peek-chip');
  assert.equal(chip.textContent, '1 muted');
  assert.equal(chip.getAttribute('aria-label'), '1 muted comment');
  chip.click();
  assert.equal(p.sheets[0].title, '1 muted comment');
  assert.deepEqual(
    p.sheets[0].rows.map((r) => r.label),
    ['Show them', 'Mute words & filters']
  );
  p.sheets[0].rows[0].onSelect();
  assert.equal(p.document.documentElement.getAttribute('data-rt-mute-peek'), 'true');
  p.bar().querySelector('.rt-mute-peek-chip').click();
  assert.equal(p.sheets[1].rows[0].label, 'Hide them');
  p.add('d', 'badword');
  await pause();
  assert.equal(p.document.querySelectorAll('[data-rt-ui="mute-peek"]').length, 1);
  p.ctrl.destroy();
  const controls = (s) => {
    const row = s.document.createElement('div');
    row.className = 'rt-community-controls';
    s.tree.before(row);
  };
  const feed = await run(true, 'shreddit-feed', 'https://www.reddit.com/', controls);
  feed.tree.append(makePost(feed.document, { id: 't3_m1', title: 'badword', sub: 'movies' }).article);
  await pause();
  assert.equal(feed.bar().parentElement.className, 'rt-community-controls');
  assert.equal(feed.bar().querySelector('.rt-mute-peek-chip').textContent, '1 muted');
  feed.ctrl.destroy();
  const alone = await run(true, undefined, thread);
  alone.add('c', 'badword');
  await pause();
  assert.equal(alone.bar().nextElementSibling, alone.tree, 'a thin line of its own when there is no row');
  alone.ctrl.destroy();
  const desk = await run(false, undefined, thread, unread);
  desk.add('c', 'badword');
  await pause();
  assert.equal(desk.bar().dataset.phone, 'false');
  assert.equal(desk.bar().nextElementSibling.getAttribute('data-rt-ui'), 'unread-bar');
  desk.bar().querySelector('[data-rt-mute-peek-toggle]').click();
  assert.equal(desk.document.documentElement.getAttribute('data-rt-mute-peek'), 'true');
  desk.ctrl.destroy();
});

// ---- Muting what is selected (0.71.0) ----
test('a rule from selected text: names, communities, words without what surrounds them, and text too long to repeat', () => {
  const M = loadMuteModel();
  const of = (text) => {
    const r = M.ruleFromText(text);
    return r && [r.kind, r.pattern, r.matchMode || '', Boolean(r.long)];
  };
  assert.deepEqual(of('spoilers'), ['keyword', 'spoilers', 'word', false]);
  assert.deepEqual(of('  “Season\n finale,” '), ['keyword', 'Season finale', 'word', false]);
  assert.deepEqual(of('u/Some_User'), ['user', 'some_user', '', false]);
  assert.deepEqual(of('https://www.reddit.com/r/AskReddit/'), ['subreddit', 'askreddit', '', false]);
  assert.deepEqual(of('C++'), ['keyword', 'C++', 'contains', false], 'no word ends there: matched anywhere');
  assert.deepEqual(of('日本語'), ['keyword', '日本語', 'word', false]);
  assert.equal(of('"…" — !!'), null);
  assert.equal(of(''), null);
  assert.equal(of(undefined), null);
  const long = M.ruleFromText('word '.repeat(80));
  assert.equal(long.long, true);
  assert.ok(long.pattern.length <= M.MAX_PATTERN_LEN);
  assert.doesNotMatch(long.pattern, /\s$/);
  for (const text of ['spoilers', 'C++', 'Season finale', '日本語'])
    assert.ok(M.normalizeRule(M.ruleFromText(text)), text);
});

test('the right-click menu: there only while muting and its setting are on, and it tells the tab it was used in', async () => {
  const run = async (settings) => {
    const made = [],
      sent = [],
      on = {};
    let stored = { 'rt-settings-v1': settings };
    const chrome = {
      runtime: {
        lastError: null,
        onInstalled: {
          addListener: (f) => {
            on.installed = f;
          }
        },
        onStartup: {
          addListener: (f) => {
            on.startup = f;
          }
        }
      },
      storage: {
        local: { get: async () => stored },
        onChanged: {
          addListener: (f) => {
            on.changed = f;
          }
        }
      },
      tabs: {
        sendMessage: async (...a) => {
          sent.push(a);
        }
      },
      contextMenus: {
        removeAll: (done) => {
          made.length = 0;
          done();
        },
        create: (item, done) => {
          made.push(item);
          done?.();
        },
        onClicked: {
          addListener: (f) => {
            on.clicked = f;
          }
        }
      }
    };
    const ctx = vm.createContext({ chrome, Promise, Number, Object });
    ctx.globalThis = ctx;
    vm.runInContext(
      withRuntime(fs.readFileSync(path.join(__dirname, '../..', 'extension', 'mute-menu.js'), 'utf8')),
      ctx
    );
    return {
      made,
      sent,
      on,
      set: async (next) => {
        stored = { 'rt-settings-v1': next };
        on.changed({ 'rt-settings-v1': {} }, 'local');
        await pause();
      }
    };
  };
  const s = await run({ contentMuting: true });
  s.on.installed();
  await pause();
  assert.equal(s.made.length, 1);
  assert.deepEqual([...s.made[0].contexts], ['selection']);
  assert.match(s.made[0].title, /%s/);
  assert.ok(s.made[0].documentUrlPatterns.every((p) => /reddit\.com\/\*$/.test(p)));
  s.on.clicked({ menuItemId: s.made[0].id, selectionText: 'x'.repeat(5000) }, { id: 7 });
  s.on.clicked({ menuItemId: 'other', selectionText: 'x' }, { id: 7 });
  s.on.clicked({ menuItemId: s.made[0].id, selectionText: 'x' }, {});
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0][0], 7);
  assert.deepEqual(
    [s.sent[0][1].action, s.sent[0][1].text.length, s.sent[0][2].frameId],
    ['mute-selection', 1000, 0]
  );
  await s.set({ contentMuting: true, muteSelection: false });
  assert.equal(s.made.length, 0);
  await s.set({ contentMuting: true });
  assert.equal(s.made.length, 1);
  await s.set({ contentMuting: false });
  assert.equal(s.made.length, 0);
  // A browser without the menu (Firefox for Android): nothing breaks.
  vm.runInNewContext(
    withRuntime(fs.readFileSync(path.join(__dirname, '../..', 'extension', 'mute-menu.js'), 'utf8')),
    {
      chrome: {}
    }
  );
});

test('selected text is muted at once, with Undo and Edit; long text opens the manager to be shortened', async () => {
  const s = live({ url: 'https://www.reddit.com/', html: 'shreddit-feed' });
  await s.ctrl.ready;
  const sent = [];
  let store = { schema: 1, rules: [], allowlistSubreddits: [] };
  s.ctrl.send = async (m) => {
    sent.push(m);
    if (m.action === 'add-rule') {
      const rule = { id: 'n1', enabled: true, scope: 'everywhere', subreddits: [], ...m.rule };
      store = { ...store, rules: [rule] };
      return { ok: true, rule, store };
    }
    if (m.action === 'remove-rule') store = { ...store, rules: [] };
    return { ok: true, store };
  };
  const send = (text) =>
    s.ctrl.handleBrokerMessage(
      { scope: 'rt-mutes-page', action: 'mute-selection', text },
      { id: s.window.chrome?.runtime?.id }
    );
  send(' spoilers! ');
  await pause();
  assert.deepEqual([sent[0].action, sent[0].rule.pattern], ['add-rule', 'spoilers']);
  const toast = () => s.document.querySelector('[data-rt-ui="mute-toast"]');
  assert.match(toast().textContent, /^Muted “spoilers”EditUndo$/);
  toast().querySelector('.rt-mute-toast-edit').click();
  const dialog = () => s.document.querySelector('dialog[data-rt-ui="mute-manager"]');
  assert.ok(dialog());
  assert.equal(dialog().querySelector('.rt-mute-entry-input').value, 'spoilers');
  assert.equal(dialog().querySelector('.rt-mute-compose').dataset.editing, 'true');
  s.ctrl.closeMuteManager();
  send('spoilers');
  await pause();
  toast().querySelector('.rt-mute-toast-undo').click();
  await pause();
  assert.equal(sent.at(-1).action, 'remove-rule');
  assert.equal(sent.at(-1).id, 'n1');
  send('…');
  assert.match(toast().textContent, /no word/);
  const before = sent.filter((m) => m.action === 'add-rule').length;
  send('a whole sentence that somebody selected because they did not like any of it at all');
  await pause();
  assert.equal(sent.filter((m) => m.action === 'add-rule').length, before, 'nothing is muted yet');
  assert.match(dialog().querySelector('.rt-mute-entry-input').value, /^a whole sentence/);
  s.ctrl.closeMuteManager();
  s.ctrl.configure({ contentMuting: true, muteSelection: false });
  send('another');
  await pause();
  assert.equal(sent.filter((m) => m.action === 'add-rule').length, before);
  s.ctrl.destroy();
});

test('touch: a Mute button while text of a post or comment is selected, and only then', async () => {
  const s = live({ url: 'https://www.reddit.com/', html: 'shreddit-feed' });
  s.window.matchMedia = (q) => ({
    matches: /hover: none/.test(q),
    addEventListener() {},
    removeEventListener() {}
  });
  await s.ctrl.ready;
  s.ctrl.configure({ contentMuting: true });
  const p = makePost(s.document, {
    id: 't3_s1',
    title: 'A harmless title',
    sub: 'movies',
    body: 'A harmless title'
  });
  s.tree.append(p.article);
  const note = s.document.createElement('p');
  note.textContent = 'Not a post';
  s.document.body.append(note);
  const button = () => s.document.querySelector('[data-rt-ui="mute-selection"]');
  const select = async (node) => {
    const sel = s.window.getSelection();
    sel.removeAllRanges();
    if (node) sel.selectAllChildren(node);
    s.document.dispatchEvent(new s.window.Event('selectionchange'));
    await pause(300);
  };
  const title = [...p.article.querySelectorAll('*')].find(
    (n) => n.textContent === 'A harmless title' && !n.firstElementChild
  );
  await select(title);
  assert.match(button().textContent, /Mute “A harmless title”/);
  await select(note);
  assert.equal(button(), null);
  await select(title);
  const asked = [];
  s.ctrl.muteSelection = (text) => asked.push(text);
  button().click();
  assert.deepEqual(asked, ['A harmless title']);
  assert.equal(button(), null);
  assert.equal(String(s.window.getSelection()), '');
  await select(title);
  s.ctrl.configure({ contentMuting: true, muteSelection: false });
  assert.equal(button(), null);
  s.ctrl.destroy();
});

test('the manager: communities by icon, filters and search once there are enough rules, and a failed change is put back', async () => {
  const rules = [
    ['keyword', 'alpha'],
    ['keyword', 'beta'],
    ['subreddit', 'pics'],
    ['user', 'someone'],
    ['domain', 'example.com'],
    ['flair', 'mega'],
    ['keyword', 'gamma'],
    ['keyword', 'delta']
  ].map(([kind, pattern], i) => ({
    id: 'r' + i,
    kind,
    pattern,
    enabled: true,
    matchMode: kind === 'keyword' ? 'word' : 'contains',
    targets: ['title'],
    scope: i === 1 ? 'onlyOn' : 'everywhere',
    subreddits: i === 1 ? ['movies', 'television', 'books'] : []
  }));
  const s = live({ url: 'https://www.reddit.com/', html: 'shreddit-feed' });
  await s.ctrl.ready;
  const asked = [];
  s.window.RTFeedFilters = {
    svgIcon: () => s.document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
    communityIcon: (name) => {
      const e = s.document.createElement('span');
      e.className = 'rt-community-icon';
      e.dataset.rtCommunity = name;
      return e;
    },
    loadIcon: (e) => asked.push(e.dataset.rtCommunity)
  };
  s.ctrl.setStore({ schema: 1, rules, allowlistSubreddits: ['askscience'] }, { scan: false });
  s.ctrl.send = async () => ({ ok: false, error: 'The worker is asleep.' });
  s.ctrl.openMuteManager();
  const d = s.document.querySelector('dialog[data-rt-ui="mute-manager"]'),
    titles = () => [...d.querySelectorAll('.rt-mute-list-title')].map((n) => n.textContent);
  assert.equal(titles().length, 8);
  assert.ok(asked.includes('pics'));
  assert.ok(asked.includes('askscience'));
  assert.deepEqual(
    [...d.querySelectorAll('.rt-mute-stack [data-rt-community]')].map((n) => n.dataset.rtCommunity),
    ['movies', 'television', 'books']
  );
  assert.match(d.querySelector('.rt-mute-where-text').textContent, /^Only in r\/movies, r\/television \+1$/);
  [...d.querySelectorAll('.rt-mute-filter')].find((b) => /^Words/.test(b.textContent)).click();
  assert.deepEqual(titles(), ['alpha', 'beta', 'gamma', 'delta']);
  const find = d.querySelector('.rt-mute-find input');
  find.value = 'book';
  find.dispatchEvent(new s.window.Event('input'));
  assert.deepEqual(titles(), ['beta'], 'a rule is found by its communities too');
  find.value = '';
  find.dispatchEvent(new s.window.Event('input'));
  const toggle = d.querySelector('.rt-mute-switch');
  toggle.click();
  await pause();
  assert.equal(toggle.checked, true);
  assert.equal(toggle.closest('li').dataset.enabled, 'true');
  assert.match(d.querySelector('[role="status"]').textContent, /asleep/);
  d.querySelector('[data-rt-mute-kind="subreddit"]').click();
  assert.ok(
    d.querySelector('.rt-mute-entry-slot [data-rt-mute-control="subreddits"]'),
    'the picker takes the place of the text field'
  );
  d.querySelector('[data-rt-mute-kind="user"]').click();
  assert.ok(d.querySelector('.rt-mute-entry-slot .rt-mute-entry-input'));
  s.ctrl.destroy();
});
test('editing a rule says so at the top of the form, with Cancel, and on the rule itself', async () => {
  const s = live({ url: 'https://www.reddit.com/', html: 'shreddit-feed' });
  await s.ctrl.ready;
  s.ctrl.setStore(
    {
      schema: 1,
      rules: [
        {
          id: 'k1',
          kind: 'keyword',
          pattern: 'spoilers',
          enabled: true,
          matchMode: 'word',
          targets: ['title'],
          scope: 'everywhere',
          subreddits: []
        }
      ],
      allowlistSubreddits: []
    },
    { scan: false }
  );
  s.ctrl.openMuteManager({ edit: 'k1' });
  const d = s.document.querySelector('dialog[data-rt-ui="mute-manager"]'),
    banner = d.querySelector('.rt-mute-editing');
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /^Editingspoilers/);
  assert.equal(banner.parentElement.firstElementChild, banner, 'first in the form');
  assert.match(d.querySelector('.rt-mute-list-item').textContent, /Editing/);
  banner.querySelector('.rt-mute-link').click();
  assert.equal(banner.hidden, true);
  assert.doesNotMatch(d.querySelector('.rt-mute-list-item').textContent, /Editing/);
  s.ctrl.destroy();
});
test('Mute… lists the person and the community by name only; what each mutes is their accessible name', async () => {
  const s = live({ url: 'https://www.reddit.com/', html: 'shreddit-feed' });
  await s.ctrl.ready;
  s.ctrl.configure({ contentMuting: true });
  const p = makePost(s.document, { id: 't3_m1', title: 'Hello', author: 'alice', sub: 'movies' });
  s.tree.append(p.article);
  const menu = s.document.createElement('shreddit-post-overflow-menu');
  p.post.append(menu);
  s.ctrl.openMuteChoices(menu, p.post, { author: 'alice', sub: 'movies' });
  await pause(20);
  const rows = [...s.document.querySelectorAll('[data-rt-ui="mute-choices"] [role=menuitem]')];
  assert.deepEqual(
    rows.map((r) => r.textContent),
    ['u/alice', 'r/movies', 'Words & filters…']
  );
  assert.deepEqual(
    rows.slice(0, 2).map((r) => r.getAttribute('aria-label')),
    ['Mute u/alice’s posts and comments', 'Mute posts in r/movies']
  );
  assert.equal(s.document.querySelector('[data-rt-ui="mute-choices"] .rt-inline-menu-tail'), null);
  s.ctrl.destroy();
});

test("a feed with muted posts paces Reddit's pager like a filtered feed, and only then", async () => {
  const { dom, window, document } = createEnv({ url: 'https://www.reddit.com/' });
  vm.runInContext(
    withRuntime(fs.readFileSync(path.join(EXT, 'feed-filters.js'), 'utf8')),
    dom.getInternalVMContext()
  );
  const ctrl = new window.RTContentMute.Controller({
    win: window,
    doc: document,
    observe: false,
    readSettings: async () => ({ contentMuting: false }),
    send: async () => ({ ok: true })
  });
  await ctrl.ready;
  const feed = document.createElement('shreddit-feed');
  document.querySelector('main').append(feed);
  const page = () => {
    const batch = document.createElement('faceplate-batch');
    feed.append(batch);
    ctrl.notePageArrival([{ addedNodes: [batch], removedNodes: [] }]);
  };
  page();
  page();
  assert.equal(feed.hasAttribute('data-rt-mute-paced'), false, 'nothing muted: Reddit loads as usual');
  const post = document.createElement('shreddit-post');
  post.setAttribute('data-rt-muted', 'true');
  feed.append(post);
  page();
  page();
  assert.equal(
    feed.hasAttribute('data-rt-mute-paced'),
    true,
    'with muted posts the pager waits for the reader'
  );
  post.remove();
  ctrl.pagerPacer.sync();
  assert.equal(feed.hasAttribute('data-rt-mute-paced'), false);
  ctrl.destroy();
  assert.equal(feed.hasAttribute('data-rt-mute-paced'), false);
});
