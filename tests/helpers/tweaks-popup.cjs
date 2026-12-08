const { withRuntime } = require('./runtime.cjs');
const { installClock } = require('./clock.cjs');
const { compactCss } = require('./css.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '../../extension/popup.html'), 'utf8');
const modelScript = fs.readFileSync(path.join(__dirname, '../../extension/post-model.js'), 'utf8');
const hostsScript = fs.readFileSync(path.join(__dirname, '../../extension/embed-player-hosts.js'), 'utf8');
const script = fs.readFileSync(path.join(__dirname, '../../extension/popup.js'), 'utf8');
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function popup(
  t,
  {
    settings,
    storageFailure = false,
    runtimeFailure = false,
    tabs,
    openTab,
    mirror,
    statsMirror,
    sendMessage,
    touch = false,
    firefox = false,
    signedOut = true,
    embedAccess,
    prepare,
    model = true,
    clock = false
  } = {}
) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://extension.test/popup.html' }),
    w = dom.window;
  t.after(w.close.bind(w));
  const virtual = clock ? installClock(t, w) : null;
  if (mirror) w.localStorage.setItem('rt-settings-mirror-v1', JSON.stringify(mirror));
  if (statsMirror) w.localStorage.setItem('rt-message-stats-v1', JSON.stringify(statsMirror));
  const frames = [];
  // Like Firefox: called as a method of a plain object (not the window), it throws.
  w.requestAnimationFrame = function (callback) {
    if (this != null && Object.getPrototypeOf(this) === w.Object.prototype)
      throw new w.TypeError(
        "'requestAnimationFrame' called on an object that does not implement interface Window."
      );
    return frames.push(callback);
  };
  w.matchMedia = (query) => ({ matches: query.includes('pointer: coarse') ? touch : false });
  const messages = [],
    reads = [],
    state = { ...(settings || {}) };
  if (firefox) w.browser = { runtime: { getBrowserInfo: async () => ({ name: 'Firefox' }) } };
  else if (signedOut)
    Object.defineProperty(w.HTMLIFrameElement.prototype, 'credentialless', {
      configurable: true,
      writable: true,
      value: false
    });
  w.chrome = {
    storage: {
      local: {
        async get(key) {
          reads.push(key);
          if (storageFailure) throw Error('storage read failed');
          return { [key]: state[key] };
        },
        async set(values) {
          if (storageFailure) throw Error('storage write failed');
          Object.assign(state, values);
        }
      }
    },
    runtime: {
      async sendMessage(request) {
        messages.push(request);
        if (runtimeFailure) throw Error('runtime failed');
        // The background's part: it alone registers and removes player scripts.
        if (request.scope === 'rt-access' && request.action === 'sync')
          return { ok: true, ...(await w.RTEmbedHosts.sync(w.chrome)) };
        if (sendMessage) return sendMessage(request);
        return request.action === 'stats'
          ? { ok: true, stats: { messages: 42, rooms: 3, approxBytes: 2048 } }
          : { ok: true };
      }
    }
  };
  w.chrome.tabs = tabs;
  Object.assign(w.chrome, embedAccess);
  prepare?.(w);
  if (model) w.eval(withRuntime(modelScript));
  w.eval(withRuntime(hostsScript));
  w.eval(withRuntime(script));
  // Where the test starts: the popup itself always opens on Home.
  if (openTab) w.document.querySelector('[role="tab"][data-tab="' + openTab + '"]').click();
  return {
    w,
    clock: virtual,
    state,
    messages,
    reads,
    paint() {
      for (const callback of frames.splice(0)) callback();
    }
  };
}

function embedAccess({ granted = false, grant = true } = {}) {
  const access = { granted, registered: [], requests: 0, removed: 0, listeners: [] };
  const event = { addListener: (fn) => access.listeners.push(fn) };
  access.api = {
    permissions: {
      contains: async () => access.granted,
      request: async () => {
        access.requests++;
        return (access.granted = grant);
      },
      remove: async () => {
        access.removed++;
        access.granted = false;
      },
      onAdded: event,
      onRemoved: event
    },
    scripting: {
      getRegisteredContentScripts: async () => access.registered,
      registerContentScripts: async (scripts) => {
        access.registered = scripts;
      },
      unregisterContentScripts: async () => {
        access.registered = [];
      }
    }
  };
  return access;
}
function luminance(hex) {
  const c = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const redditTab = {
  async query() {
    return [{ id: 7, url: 'https://www.reddit.com/r/Alpha/' }];
  },
  async update() {},
  async create() {}
};
// A real Firefox popup is one of the extension's popup views; opened as a tab it is not.
function firefoxPopup(t, { granted = false, grant = true, view = true, touch = false } = {}) {
  const access = embedAccess({ granted, grant }),
    order = [];
  const request = access.api.permissions.request;
  access.api.permissions.request = async (value) => {
    order.push('ask');
    return request(value);
  };
  const p = popup(t, {
    openTab: 'settings',
    embedAccess: access.api,
    touch,
    sendMessage: async (m) => {
      if (m.scope === 'rt-access' && m.action !== 'sync')
        order.push(m.action + (m.setting ? ' ' + m.setting : ''));
      return { ok: true };
    },
    prepare(w) {
      w.close = () => order.push('close');
      w.browser = {
        runtime: { getBrowserInfo: async () => ({ name: 'Firefox' }) },
        permissions: access.api.permissions,
        scripting: access.api.scripting,
        extension: { getViews: ({ type }) => (type === 'popup' && view ? [w] : []) }
      };
    }
  });
  return { p, access, order, doc: p.w.document };
}
// ---- Browsers without signed-out sessions (docs/popup-settings-spec.md, S8–S14). ----
async function partly(t, stored = {}, options = {}) {
  const p = popup(t, {
    openTab: 'settings',
    firefox: true,
    settings: { 'rt-settings-v1': { ...stored } },
    ...options
  });
  await settle();
  const doc = p.w.document,
    el = (id) => doc.getElementById(id),
    row = (id) => el(id).closest('.setting-row');
  // [row, what stands at its end, the line under its name, where that line's link goes]
  const state = (id) => {
    const c = el(id),
      r = row(id),
      notes = r.querySelectorAll('.unsupported-note'),
      chip = r.querySelector('.partly-chip:not([hidden])');
    assert.equal(notes.length, 1, id);
    assert.equal(r.querySelector('.requires-note'), null);
    assert.equal(
      c.getAttribute('aria-describedby'),
      notes[0].id,
      'the long description is not read out either'
    );
    assert.deepEqual([...r.querySelectorAll('.setting-copy>p:not([hidden])')], [...notes], 'one line only');
    assert.equal(Boolean(chip), c.hidden, 'a chip or a switch, never both');
    assert.equal(c.indeterminate, false);
    return [
      r.hidden ? 'hidden' : r.classList.contains('is-inactive') ? 'greyed' : 'shown',
      chip
        ? chip.textContent
        : (c.checked ? 'on' : 'off') +
          (c.disabled ? ' fixed' : '') +
          (c.classList.contains('is-partial') ? ' amber' : ''),
      notes[0].textContent,
      notes[0].querySelector('button')?.dataset.jumpTarget
    ];
  };
  return {
    p,
    doc,
    el,
    row,
    state,
    kept: () => p.state['rt-settings-v1'],
    count: () => doc.querySelector('[aria-labelledby="profiles-heading"] .group-count').textContent,
    click: async (id) => {
      el(id).click();
      await settle();
    }
  };
}
const NEEDS = (what, id) => ['greyed', 'off fixed', 'Needs ' + what + '.', id];
const ROWS = ['blocked-profiles', 'blocked-authors', 'signed-out-search'],
  STORED = { blockedProfiles: true, blockedAuthors: true, signedOutSearch: true, signedOutOverview: false };
const dataReplies =
  (over = {}) =>
  (request) => {
    if (request.action === 'clear' || request.action === 'clear-account')
      return over.clear ? over.clear(request) : { ok: true };
    if (request.scope === 'rcs-messages')
      return { ok: true, stats: { messages: 0, rooms: 0, approxBytes: 0 }, list: [], ...over.chats?.() };
    if (request.scope === 'rt-thread-visits')
      return { ok: true, posts: 0, accounts: 0, byOwner: {}, retentionDays: 30, ...over.threads?.() };
    if (request.scope === 'rt-viewed') return { ok: true, accounts: {}, ...over.views?.() };
    if (request.scope === 'rt-removal') return { ok: true, accounts: {}, ...over.checks?.() };
    if (request.scope === 'rt-accounts') return { ok: true, accounts: [], ...over.saved?.() };
    return { ok: true };
  };
const groups = (doc) =>
  [...doc.querySelectorAll('#data-accounts>li')].map((li) => [
    li.querySelector('.data-toggle .data-name').firstChild.textContent,
    li.querySelector('.data-toggle').getAttribute('aria-expanded'),
    [...li.querySelectorAll('.data-kinds>li')].map(
      (row) => row.dataset.kind + ': ' + row.querySelector('.data-detail').textContent
    )
  ]);
const CHAT_A = '@t2_alice:reddit.com';
// ---- Choose surfaces: one list for every setting that covers several regions (docs/popup-settings-spec.md, 9). ----
const SURFACES = {
  smooth: ['smooth-feeds', '4 of 5 on'],
  'unread-badge': ['unread-feed-badge', '4 of 4 on'],
  'unread-mark': ['unread-comments', '3 of 4 on'],
  mute: ['content-muting', '5 of 5 on'],
  'signed-out': ['signed-out-search', '2 of 2 on'],
  'history-nsfw': ['history-nsfw', '1 of 2 on']
};
const everything = { unreadComments: true, contentMuting: true, signedOutSearch: true, historyNsfw: true };

module.exports = {
  html,
  modelScript,
  hostsScript,
  script,
  settle,
  popup,
  embedAccess,
  luminance,
  contrast,
  redditTab,
  firefoxPopup,
  partly,
  NEEDS,
  ROWS,
  STORED,
  dataReplies,
  groups,
  CHAT_A,
  SURFACES,
  everything
};
