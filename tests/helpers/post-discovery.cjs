const { withRuntime } = require('./runtime.cjs');
const { compactCss } = require('./css.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { installClock } = require('./clock.cjs');

const parkedState = (d, key) => [...d.parked.values()].find((state) => state.context?.key === key);
const nativeControls = fs.readFileSync('tests/fixtures/native-profile-controls.html', 'utf8');
const raw = (id = 'abc12', extra = {}) => ({
  id,
  author: 'Example',
  title: 'A public post',
  selftext: 'Public text',
  subreddit: 'example',
  created_utc: 1700000000,
  score: 7,
  num_comments: 2,
  ...extra
});
function setup(
  t,
  {
    url = 'https://www.reddit.com/user/Example/submitted/',
    settings = { postDiscovery: true, archiveDiscovery: false, signedOutSearch: true },
    reddit,
    publicReddit,
    archive,
    readSettings,
    nativeRender,
    timing,
    pre = [],
    signedOut = true,
    clock: useClock = false
  } = {}
) {
  const dom = new JSDOM(
    '<main id="main-content">' +
      nativeControls +
      '<shreddit-feed><shreddit-post id="t3_native"></shreddit-post></shreddit-feed></main>',
    { url, runScripts: 'outside-only', pretendToBeVisual: true }
  );
  const W = dom.window,
    calls = [],
    clock = useClock ? installClock(t, W) : null;
  if (signedOut)
    Object.defineProperty(W.HTMLIFrameElement.prototype, 'credentialless', {
      configurable: true,
      writable: true,
      value: false
    });
  for (const file of [...pre, 'post-model.js', 'post-discovery.js'])
    W.eval(withRuntime(fs.readFileSync('extension/' + file, 'utf8')));
  const nativeRenderer =
    nativeRender ||
    (async (post, node) => {
      const native = W.document.createElement(
        post.kind === 'comment' ? 'shreddit-profile-comment' : 'shreddit-post'
      );
      if (post.kind === 'comment') native.setAttribute('comment-id', post.fullname);
      else native.id = post.fullname;
      const credit = W.document.createElement('span');
      credit.slot = 'credit-bar';
      const title = W.document.createElement('a');
      title.textContent = post.title || 'Comment';
      title.href = post.permalink;
      native.append(credit, title);
      if (!post.over18 && !post.spoiler) {
        const body = W.document.createElement('p');
        if (post.kind === 'comment') body.className = 'md';
        else body.slot = 'text-body';
        body.textContent = post.source === 'arctic-shift' ? 'Current native text' : post.body;
        native.append(body);
      }
      node.replaceChildren(native);
    });
  const d = new W.RTPostDiscovery.Discovery({
    nativeRenderer,
    timing,
    observe: false,
    readSettings: readSettings || (async () => ({ 'rt-settings-v1': settings })),
    reddit: async (...args) => {
      calls.push(args[0]);
      if (args[0].action === 'render-controls') {
        const target = W.document.getElementById(args[0].target);
        target.innerHTML = nativeControls;
        return { rendered: true };
      }
      if (args[0].stream === 'public')
        return publicReddit ? publicReddit(...args) : { posts: [], after: null, hasMore: false };
      return reddit ? reddit(...args) : { posts: [raw('native'), raw()], after: null, hasMore: false };
    },
    archive: archive || (async () => ({ posts: [raw('old12')], hasMore: false }))
  });
  t.after(() => {
    d.destroy();
    dom.window.close();
  });
  return { W, d, calls, clock };
}
// The fixture's native card exists at mount. Gate tests treat it as a later
// native page; cards Reddit has already painted are never gated.
const arrivedLater = (d) => {
  d.initialNative = new WeakSet();
};
const comment = () => ({
  kind: 'comment',
  id: '19rktoupyflj9',
  fullname: 't1_19rktoupyflj9',
  author: 'Example',
  link_id: 't3_abc12',
  parent_id: 't3_abc12',
  created_utc: 1700000000,
  body: 'A discovered public comment',
  subreddit: 'example'
});

function deletedPage(W, { marker = 'Deleted user' } = {}) {
  W.document.body.innerHTML =
    '<shreddit-app><div data-native-notice><img alt="' +
    marker +
    '"><h3>This user has deleted their account.</h3><a href="/">Go to home</a></div></shreddit-app>';
  return W.document.querySelector('[data-native-notice]');
}

function bannedPage(W, { title = 'This account has been banned', icon = 'ban-fill' } = {}) {
  W.document.body.innerHTML =
    '<shreddit-app><div id="shreddit-forbidden"><div><svg icon-name="' +
    icon +
    '" viewBox="0 0 20 20"></svg></div><div id="shreddit-forbidden-not_found"><h1 id="shreddit-forbidden-title">' +
    title +
    '</h1></div><nav><a href="/">Explore Reddit Communities</a></nav></div></shreddit-app>';
  return W.document.getElementById('shreddit-forbidden');
}

function nativeProfileTabs(W) {
  const tabs = W.document.createElement('faceplate-tabgroup');
  tabs.id = 'profile-feed-tabgroup';
  tabs.innerHTML =
    '<a href="/user/Example/submitted/" faceplate-tab-selected>Posts</a><a href="/user/Example/comments/">Comments</a>';
  W.document.querySelector('main').prepend(tabs);
  return tabs;
}
async function profileWithoutNativeCards(t, options) {
  const result = setup(t, options),
    { W, d } = result;
  await d.ready;
  nativeProfileTabs(W);
  const main = W.document.querySelector('main'),
    feed = d.feed;
  feed.querySelector('shreddit-post').remove();
  main.getBoundingClientRect = () => ({ left: 120, top: -42, width: 620, height: 2000 });
  Object.defineProperty(W, 'scrollY', { value: 420, writable: true });
  W.scrollTo = ({ top }) => {
    W.scrollY = top;
  };
  await d.loadReddit();
  await new Promise((resolve) => setImmediate(resolve));
  const card = d.nodes.get('abc12');
  d.onUserScroll();
  d.lastScrollAt = -Infinity;
  W.history.pushState({}, '', '/user/Other/');
  d.scan();
  const next = W.document.createElement('main');
  next.id = 'main-content';
  next.append(W.document.createElement('shreddit-feed'));
  main.replaceWith(next);
  d.scan();
  return { ...result, main, feed, card, next };
}

const leaveAndReturn = (W, d) => {
  const profile = W.document.querySelector('main'),
    path = W.location.pathname;
  W.history.pushState({}, '', '/r/example/');
  W.document.body.innerHTML = '<main id="main-content"></main>';
  d.scan();
  assert.equal(d.parked.size, 1);
  W.history.pushState({}, '', path);
  W.document.body.replaceChildren(profile);
  d.scan();
};

const creditRow = (extra = '') =>
  `<div slot="credit-bar" class="contents"><div class="flex flex-wrap items-center gap-2xs text-12 min-h-[24px]" id="feed-post-credit-bar-t3_native"><span class="relative"><a href="/r/trains/">r/trains</a></span><span>•</span><faceplate-timeago>2mo ago</faceplate-timeago><shreddit-async-loader><shreddit-status-icons><rpl-tooltip content="Stickied post"><svg></svg></rpl-tooltip></shreddit-status-icons></shreddit-async-loader>${extra}</div></div>`;
// Feed filters (date, post type, subreddit, Old sort) in Reddit's Feed options menu.
const filtered = (t, url, options = {}) => {
  const made = setup(t, {
    url: 'https://www.reddit.com/user/Example/submitted/' + url,
    pre: ['feed-filters.js'],
    ...options
  });
  return made;
};
const addNative = (W, d, id, { ts, type, sub } = {}) => {
  const card = W.document.createElement('shreddit-post');
  card.id = id;
  if (ts) card.setAttribute('created-timestamp', new Date(ts * 1000).toISOString());
  if (type) card.setAttribute('post-type', type);
  if (sub) card.setAttribute('subreddit-name', sub);
  d.feed.append(card);
  return card;
};
const chipRemove = (W, id) => W.document.querySelector('[data-rt-chip="' + id + '"] button');

// Redesigned Feed options menus: rows, submenus, community icons, and the open/close regressions.
const menuCss = compactCss(fs.readFileSync('extension/post-discovery.css', 'utf8'));
const cssRule = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rule = new RegExp('(?:^|[{}]|\\*/) *' + escaped + '\\{([^}]*)\\}').exec(menuCss);
  assert.ok(rule, selector);
  return rule[1];
};
const menuSetup = async (t, url = '', options = {}) => {
  const made = filtered(t, url, { pre: ['feed-filters.js', 'community-icons.js'], ...options }),
    { W, d } = made;
  await d.ready;
  const dropdown = W.document.querySelector('main rpl-dropdown');
  dropdown.setAttribute('open', '');
  const content = () => d.activityMain.parentElement,
    sub = (key) => content().querySelector('[data-rt-sub-key="' + key + '"]'),
    group = (name) => d.activityMain.querySelector('[data-rt-filter-group="' + name + '"]');
  const icon = (el) =>
    el.querySelector('svg[icon-name],[data-icon]')?.getAttribute('icon-name') ||
    el.querySelector('[data-icon]')?.dataset.icon ||
    '';
  const shown = () =>
    [...content().children].filter(
      (n) => n.matches('rpl-menu.rt-activity-submenu') && !n.classList.contains('hidden')
    );
  return { ...made, dropdown, content, sub, group, icon, shown };
};
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const dropdownOpen = (m) => m.dropdown.setAttribute('open', '');

function ownProfileAccount(W, name = 'Example', owner = 't2_self') {
  let app = W.document.querySelector('shreddit-app');
  if (!app) {
    app = W.document.createElement('shreddit-app');
    W.document.body.prepend(app);
  }
  app.setAttribute('user-logged-in', 'true');
  app.setAttribute('logged-in-user-id', owner);
  const card = W.document.querySelector('shreddit-post');
  card.setAttribute('author-id', owner);
  card.setAttribute('author', name);
  if (!W.RTNativeRemoval) W.eval(fs.readFileSync('extension/native-removal.js', 'utf8'));
  return app;
}
function removedEntryNavigations(W) {
  const urls = [];
  W.document.addEventListener(
    'click',
    (event) => {
      const anchor = event.target.closest?.('a[href]');
      if (anchor && new URL(anchor.href).searchParams.get('rt_view') === 'removed') {
        event.preventDefault();
        urls.push(new URL(anchor.href));
      }
    },
    true
  );
  return urls;
}
// Removed is a profile section beside Saved and History (spec §18 P4), from Reddit's own tab bar (captured 2026-11-16).
const profileTabs = (name = 'Example') =>
  '<faceplate-tabgroup slot="tabs" id="profile-feed-tabgroup" pageindex="1" for="profile-feed-tabs">' +
  [
    ['overview', ''],
    ['saved', 'saved/'],
    ['downvoted', 'downvoted/']
  ]
    .map(
      ([id, path], i) =>
        '<a rpl="" class=" button-medium px-[calc(var(--rem12)-var(--button-border-width,0px))] button-plain items-center justify-center button inline-flex ' +
        (i ? '' : 'bg-secondary-background-selected !text-neutral-content-strong tab-selected') +
        '" href="/user/' +
        name +
        '/' +
        path +
        '" id="profile-tab-' +
        id +
        '_tab" slot="page-' +
        (i + 1) +
        '" tabindex="' +
        (i ? -1 : 0) +
        '" type="button"' +
        (i ? '' : ' faceplate-tab-selected=""') +
        '><span class="flex items-center justify-center"><span class="flex items-center gap-xs"><span class="flex" actioned="">' +
        id[0].toUpperCase() +
        id.slice(1) +
        '</span></span></span></a>'
    )
    .join('') +
  '</faceplate-tabgroup>';
const removedTab = (W) => W.document.querySelector('#profile-feed-tabgroup [data-rt-ui="removed-tab"]');
// A stand-in for Reddit's faceplate-tabgroup: it renders only "pages" slots, set as a component property.
const defineTabgroup = (W) => {
  if (!W.customElements.get('faceplate-tabgroup'))
    W.customElements.define(
      'faceplate-tabgroup',
      class extends W.HTMLElement {
        get pages() {
          return Number(this.getAttribute('pages')) || undefined;
        }
        set pages(value) {
          this.setAttribute('pages', String(value));
        }
      }
    );
};

function blockedNotFoundPage(W, { loggedIn = 'true' } = {}) {
  W.document.body.innerHTML =
    '<shreddit-app user-logged-in="' +
    loggedIn +
    '"><div id="shreddit-forbidden"><div id="shreddit-forbidden-not_found"><svg icon-name="meme-fill"></svg><h3 id="shreddit-forbidden-title">Sorry, nobody on Reddit goes by that name.</h3></div></div></shreddit-app>';
  return W.document.getElementById('shreddit-forbidden');
}
// ---- Browsers without signed-out sessions (docs/popup-settings-spec.md, S8–S11). ----
async function withoutFrames(t, { archiveDiscovery = true, blockedProfiles = true, archive } = {}) {
  const asked = [],
    probes = [],
    s = setup(t, {
      signedOut: false,
      url: 'https://www.reddit.com/user/NoSuchUser/',
      settings: { postDiscovery: true, archiveDiscovery, blockedProfiles },
      reddit: async (input) => {
        if (/blocked|public/.test(input.action + input.stream)) probes.push(input);
        return { posts: [], hasMore: false };
      },
      archive: async (input) => {
        asked.push(input);
        return archive ? archive(input) : { posts: [], hasMore: false };
      }
    });
  await s.d.ready;
  s.d.reset();
  const notice = blockedNotFoundPage(s.W),
    settle = async () => {
      for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
    };
  s.d.scan();
  await settle();
  return {
    ...s,
    notice,
    asked,
    probes,
    settle,
    shell: () => s.W.document.querySelector('[data-rt-ui="archive-profile"]'),
    note: () => notice.querySelector('[data-rt-ui="blocked-unsupported"]')
  };
}
module.exports = {
  parkedState,
  nativeControls,
  raw,
  setup,
  arrivedLater,
  comment,
  deletedPage,
  bannedPage,
  nativeProfileTabs,
  profileWithoutNativeCards,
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
  blockedNotFoundPage,
  withoutFrames
};
