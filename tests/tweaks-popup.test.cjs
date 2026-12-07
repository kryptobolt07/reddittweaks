const { withRuntime } = require('./helpers/runtime.cjs');
const { compactCss } = require('./helpers/css.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '../extension/popup.html'), 'utf8');
const modelScript = fs.readFileSync(path.join(__dirname, '../extension/post-model.js'), 'utf8');
const hostsScript = fs.readFileSync(path.join(__dirname, '../extension/embed-player-hosts.js'), 'utf8');
const script = fs.readFileSync(path.join(__dirname, '../extension/popup.js'), 'utf8');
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
    model = true
  } = {}
) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://extension.test/popup.html' }),
    w = dom.window;
  t.after(w.close.bind(w));
  if (mirror) w.localStorage.setItem('rt-settings-mirror-v1', JSON.stringify(mirror));
  if (statsMirror) w.localStorage.setItem('rt-message-stats-v1', JSON.stringify(statsMirror));
  const frames = [];
  w.requestAnimationFrame = (callback) => frames.push(callback);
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
test('Direct embed controls is one switch, with no second way to revoke; Block embed links stays visible but dimmed until granted', async (t) => {
  const access = embedAccess();
  const p = popup(t, { openTab: 'settings', embedAccess: access.api });
  await settle();
  const { document } = p.w;
  const button = document.querySelector('#direct-embed-controls');
  const control = document.querySelector('#embed-block-links'),
    blockRow = control.closest('.setting-row');
  assert.equal(access.requests, 0);
  assert.equal(button.checked, false);
  assert.equal(
    document.querySelectorAll('#direct-embed-row button:not([hidden])').length,
    0,
    'only the switch'
  );
  assert.equal(blockRow.hidden, false, 'shown, so the reader knows it exists');
  assert.ok(blockRow.classList.contains('is-inactive'));
  assert.equal(control.getAttribute('aria-disabled'), 'true');
  assert.equal(control.disabled, false, 'still focusable');
  const note = blockRow.querySelector('[data-permission-note]');
  assert.equal(note.textContent, 'Needs Direct embed controls');
  assert.ok(control.getAttribute('aria-describedby').split(' ').includes(note.id));
  assert.equal(
    document.querySelector('[aria-labelledby="videos-heading"] .group-count').textContent,
    'Default'
  );

  button.click();
  await settle();
  assert.equal(access.requests, 1);
  assert.equal(button.checked, true);
  assert.equal(button.disabled, false);
  assert.match(
    document.querySelector('#direct-embed-status').textContent,
    /^Refresh Reddit to control players already on the page/
  );
  assert.equal(
    document.querySelectorAll('#direct-embed-row button:not([hidden])').length,
    0,
    'still only the switch'
  );
  assert.equal(blockRow.classList.contains('is-inactive'), false, 'enabled in place after the grant');
  assert.equal(control.hasAttribute('aria-disabled'), false);
  assert.equal(blockRow.querySelector('[data-permission-note]'), null, 'the note goes away');
  assert.equal(control.getAttribute('aria-describedby'), 'embed-block-links-desc');
  assert.ok(access.registered[0].matches.includes('https://www.redgifs.com/ifr/*'));
  assert.equal(access.registered[0].allFrames, true);

  control.click();
  document.querySelector('#embed-block-links-menu [data-value="both"]').click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].embedBlockLinks, 'both');
  assert.equal(
    document.querySelector('[aria-labelledby="videos-heading"] .group-count').textContent,
    '1 of 13 active'
  );

  button.click();
  await settle();
  assert.equal(access.granted, false);
  assert.equal(access.registered.length, 0);
  assert.equal(button.checked, false);
  assert.match(document.querySelector('#direct-embed-status').textContent, /let go/);
  assert.ok(blockRow.classList.contains('is-inactive'), 'dims again when revoked');
  assert.equal(blockRow.hidden, false);
  assert.equal(p.state['rt-settings-v1'].embedBlockLinks, 'both', 'stored value preserved across revoke');
  assert.equal(
    document.querySelector('[aria-labelledby="videos-heading"] .group-count').textContent,
    'Default',
    'inactive nested control no longer counts as active'
  );
});
test('a dimmed option leads to Direct embed controls: scroll, a brief outline and focus on its switch', async (t) => {
  const access = embedAccess();
  const p = popup(t, { openTab: 'settings', embedAccess: access.api });
  await settle();
  const { document } = p.w;
  const button = document.querySelector('#direct-embed-controls'),
    permissionRow = button.closest('.setting-row');
  const control = document.querySelector('#embed-block-links'),
    menu = document.querySelector('#embed-block-links-menu');
  let scrolled = 0;
  permissionRow.scrollIntoView = () => scrolled++;
  control.click();
  assert.equal(menu.hidden, true, 'the menu does not open');
  assert.equal(document.activeElement, button, 'the switch has focus');
  assert.equal(scrolled, 1);
  assert.ok(permissionRow.classList.contains('is-pulsing'));
  await new Promise((resolve) => setTimeout(resolve, 1050));
  assert.equal(permissionRow.classList.contains('is-pulsing'), false, 'the outline lasts about a second');
  // Anywhere on the row, the note's link, and Enter/Space on the focusable control do the same.
  control.closest('.setting-row').querySelector('.setting-copy p').click();
  assert.equal(scrolled, 2);
  control.focus();
  control.closest('.setting-row').querySelector('.permission-link').click();
  assert.equal(scrolled, 3);
  assert.equal(document.activeElement, button);
  for (const key of ['Enter', ' ']) {
    control.focus();
    const event = new p.w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    control.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true, key);
    assert.equal(document.activeElement, button, key);
  }
  assert.equal(menu.hidden, true);
  // One more click grants, and the option enables without reopening the popup.
  button.click();
  await settle();
  assert.equal(control.closest('.setting-row').classList.contains('needs-permission'), false);
  control.click();
  assert.equal(menu.hidden, false, 'now its own menu opens');
});
test('a denied prompt says so and keeps the option dimmed; partly dependent options carry a hint instead', async (t) => {
  const access = embedAccess({ grant: false });
  const p = popup(t, { openTab: 'settings', embedAccess: access.api });
  await settle();
  const { document } = p.w;
  const button = document.querySelector('#direct-embed-controls');
  for (const id of ['volume-memory', 'loop-policy', 'hold-for-2x', 'video-direct-open']) {
    const row = document.getElementById(id).closest('.setting-row');
    assert.equal(row.classList.contains('is-inactive'), false, id + ' is not dimmed');
    const hint = row.querySelector('.permission-hint');
    assert.match(hint.textContent, /need Direct embed controls$/, id);
    assert.ok(document.getElementById(id).getAttribute('aria-describedby').includes(hint.id));
  }
  let scrolled = 0;
  button.closest('.setting-row').scrollIntoView = () => scrolled++;
  document.querySelector('#loop-policy').closest('.setting-row').querySelector('.permission-link').click();
  assert.equal(scrolled, 1);
  assert.equal(document.activeElement, button);
  button.click();
  await settle();
  assert.equal(access.requests, 1);
  assert.match(document.querySelector('#direct-embed-status').textContent, /wasn’t allowed/);
  assert.ok(
    document.querySelector('#embed-block-links').closest('.setting-row').classList.contains('is-inactive')
  );
  assert.ok(document.querySelector('#loop-policy').closest('.setting-row').querySelector('.permission-hint'));
});
test('without the permission API, permission-only options stay hidden and no hints show', async (t) => {
  const p = popup(t, { openTab: 'settings' });
  await settle();
  const { document } = p.w;
  assert.equal(document.querySelector('#direct-embed-row').hidden, true);
  assert.equal(document.querySelector('#embed-block-links').closest('.setting-row').hidden, true);
  assert.equal(document.querySelectorAll('.permission-hint,[data-permission-note]').length, 0);
});

test('Reddit Tweaks popup loads canonical passive defaults and persists individual changes while preserving other settings', async (t) => {
  const p = popup(t);
  await settle();
  const doc = p.w.document;
  const post = doc.querySelector('#post-discovery'),
    archive = doc.querySelector('#archive-discovery'),
    restore = doc.querySelector('#restore-deleted-content');
  assert.equal(post.checked, true);
  assert.equal(archive.checked, false);
  assert.equal(restore.checked, true);
  assert.equal(doc.querySelector('#download-media').checked, true);
  assert.equal(doc.querySelector('#chat-search').checked, true);
  archive.checked = true;
  archive.dispatchEvent(new p.w.Event('change'));
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(p.state['rt-settings-v1'])), {
    ...p.w.RTPostModel.SETTINGS_DEFAULTS,
    archiveDiscovery: true
  });
  post.checked = false;
  post.dispatchEvent(new p.w.Event('change'));
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(p.state['rt-settings-v1'])), {
    ...p.w.RTPostModel.SETTINGS_DEFAULTS,
    postDiscovery: false,
    archiveDiscovery: true
  });
  assert.equal(doc.querySelector('#settings-status').textContent, 'Settings saved automatically.');
  assert.equal(
    doc.querySelector('[data-requires="post-discovery"] .requires-note').textContent,
    'Requires Profile search & hidden activity'
  );
});

test('Mobile Web card is hidden on desktop and visible with Mobile Only badges on touch devices', async (t) => {
  const desktop = popup(t, { openTab: 'settings', touch: false });
  await settle();
  assert.equal(desktop.w.document.getElementById('mobile-web-card').hidden, true, 'hidden on desktop');

  const mobile = popup(t, { openTab: 'settings', touch: true });
  await settle();
  const card = mobile.w.document.getElementById('mobile-web-card');
  assert.equal(card.hidden, false, 'visible on touch');
  assert.equal(card.querySelectorAll('.badge-mobile').length, 2);
  const control = mobile.w.document.querySelector('#hide-mature-overlay');
  assert.equal(control.closest('section').getAttribute('aria-labelledby'), 'mobile-heading');
  assert.equal(control.checked, true);
  control.click();
  await settle();
  assert.equal(mobile.state['rt-settings-v1'].hideMatureOverlay, false);
  const reopened = popup(t, { openTab: 'settings', touch: true, settings: mobile.state });
  await settle();
  assert.equal(reopened.w.document.querySelector('#hide-mature-overlay').checked, false);
  const media = reopened.w.document.querySelector('#reveal-nsfw-post-media');
  assert.equal(media.checked, false);
  media.click();
  await settle();
  assert.equal(reopened.state['rt-settings-v1'].revealNsfwPostMedia, true);
  assert.equal(reopened.state['rt-settings-v1'].hideMatureOverlay, false);
});

test('automatic restoration stays independent of archive opt-in and serialized writes preserve unknown fields', async (t) => {
  const p = popup(t, {
    settings: {
      'rt-settings-v1': { archiveDiscovery: false, restoreDeletedContent: false, futureOption: 'preserve' }
    }
  });
  await settle();
  const restore = p.w.document.querySelector('#restore-deleted-content'),
    post = p.w.document.querySelector('#post-discovery');
  assert.equal(restore.checked, false);
  assert.equal(restore.closest('.setting-row').hidden, true, 'folds away until the archive is on');
  restore.checked = true;
  restore.dispatchEvent(new p.w.Event('change'));
  post.checked = false;
  post.dispatchEvent(new p.w.Event('change'));
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(p.state['rt-settings-v1'])), {
    ...p.w.RTPostModel.SETTINGS_DEFAULTS,
    postDiscovery: false,
    archiveDiscovery: false,
    restoreDeletedContent: true,
    futureOption: 'preserve'
  });
  const reopened = popup(t, { settings: p.state });
  await settle();
  assert.equal(reopened.w.document.querySelector('#restore-deleted-content').checked, true);
  assert.equal(reopened.w.document.querySelector('#archive-discovery').checked, false);
});

test('Reddit Tweaks popup reports settings storage failures and marks switches unavailable', async (t) => {
  const p = popup(t, { storageFailure: true });
  await settle();
  const control = p.w.document.querySelector('#post-discovery');
  assert.equal(control.disabled, true);
  assert.match(p.w.document.querySelector('#settings-status').textContent, /Could not load settings/);
  assert.equal(p.w.document.querySelector('#settings-status').classList.contains('error'), true);
  for (const sw of p.w.document.querySelectorAll('.switch[data-setting]')) {
    assert.equal(sw.indeterminate, true);
    assert.equal(sw.getAttribute('aria-disabled'), 'true');
    assert.ok(sw.classList.contains('is-unavailable'));
  }
});

test('Data tab has local chat search toggle (default On), Paused state when off, and keeps Clear actions active', async (t) => {
  const p = popup(t, { openTab: 'data' });
  await settle();
  const doc = p.w.document,
    toggle = doc.getElementById('chat-search'),
    paused = doc.getElementById('chat-paused-pill'),
    stats = doc.getElementById('chat-stats-box');
  assert.equal(toggle.checked, true);
  assert.equal(paused.hidden, true);
  assert.equal(stats.classList.contains('is-paused'), false);
  assert.match(doc.querySelector('#message-stats').textContent, /42 saved messages.*3 chats/);
  assert.match(doc.querySelector('.cache-info').textContent, /every Reddit account on this device/);
  toggle.click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].chatSearch, false);
  assert.equal(paused.hidden, false, 'Paused badge shows when indexing is off');
  assert.equal(stats.classList.contains('is-paused'), true);
  assert.equal(
    doc.getElementById('clear-messages').disabled,
    false,
    'Clear buttons stay enabled when chat search is off'
  );
  assert.equal(doc.getElementById('clear-cache').disabled, false);
  for (const id of ['#clear-messages', '#clear-cache']) {
    doc.querySelector(id).click();
    doc.querySelector(id).click();
    await settle();
  }
  assert.ok(p.messages.some((message) => message.scope === 'rcs-messages' && message.action === 'clear'));
  assert.ok(p.messages.some((message) => message.scope === 'rcs-directory' && message.action === 'clear'));
  assert.match(doc.querySelector('#cache-status').textContent, /Saved usernames cleared/);
  assert.equal(
    p.messages.filter((message) => message.scope === 'rcs-messages' && message.action === 'stats').length,
    2,
    'clearing saved messages refreshes the count'
  );
});

test('Data tab shows cached message stats immediately on reopen without flashing loading text', async (t) => {
  let resolveStats;
  const p = popup(t, {
    openTab: 'data',
    statsMirror: { messages: 36331, rooms: 2075, approxBytes: 22124954 },
    sendMessage: (request) =>
      request.scope === 'rcs-messages' && request.action === 'stats'
        ? new Promise((resolve) => {
            resolveStats = resolve;
          })
        : { ok: true }
  });
  const statsEl = p.w.document.querySelector('#message-stats');
  assert.match(
    statsEl.textContent,
    /36,331 saved messages.*2,075 chats.*21\.1 MB estimated data/,
    'renders cached stats synchronously before background replies'
  );
  resolveStats({ ok: true, stats: { messages: 36335, rooms: 2076, approxBytes: 22229811 } });
  await settle();
  assert.match(
    statsEl.textContent,
    /36,335 saved messages.*2,076 chats.*21\.2 MB estimated data/,
    'updates seamlessly when background replies'
  );
  assert.equal(JSON.parse(p.w.localStorage.getItem('rt-message-stats-v1')).messages, 36335);
});

test('Home opens with one settings read and leaves hidden panels idle', async (t) => {
  let tabQueries = 0;
  const p = popup(t, {
    tabs: {
      async query() {
        tabQueries++;
        return [];
      }
    }
  });
  const doc = p.w.document;
  await settle();
  assert.deepEqual(p.reads, ['rt-settings-v1']);
  assert.equal(doc.querySelector('#history-limit').disabled, false);
  assert.equal(doc.querySelector('#video-start').disabled, false);
  assert.equal(tabQueries, 0);
  assert.equal(p.messages.length, 0);
  doc.getElementById('tab-settings').click();
  await settle();
  assert.equal(tabQueries, 1);
  assert.equal(p.messages.length, 0);
  doc.getElementById('tab-data').click();
  await settle();
  assert.match(doc.querySelector('#message-stats').textContent, /42 saved messages/);
  doc.getElementById('tab-home').click();
  doc.getElementById('tab-data').click();
  await settle();
  assert.deepEqual(
    p.messages.map((message) => message.scope + ' ' + message.action),
    [
      'rcs-messages stats',
      'rt-thread-visits stats',
      'rt-viewed stats',
      'rt-removal stats',
      'rt-accounts list'
    ],
    'read once, when Data is opened'
  );
});

test('a failed settings write restores the switch and re-syncs dependent dimming', async (t) => {
  const p = popup(t, { settings: { 'rt-settings-v1': { postDiscovery: true, archiveDiscovery: false } } });
  await settle();
  const row = p.w.document.querySelector('[data-requires="archive-discovery"]'),
    archive = p.w.document.querySelector('#archive-discovery');
  assert.ok(row.classList.contains('is-inactive'));
  p.w.chrome.storage.local.set = async () => {
    throw Error('write failed');
  };
  archive.checked = true;
  archive.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  assert.equal(row.classList.contains('is-inactive'), false);
  await settle();
  assert.equal(archive.checked, false);
  assert.equal(archive.disabled, false);
  assert.ok(row.classList.contains('is-inactive'));
  assert.match(p.w.document.querySelector('#settings-status').textContent, /Could not save/);
});

test('clear actions need a confirmation click, name the all-accounts scope, and expire', async (t) => {
  const p = popup(t);
  await settle();
  const doc = p.w.document,
    btn = doc.querySelector('#clear-messages'),
    status = doc.querySelector('#cache-status');
  const clears = () => p.messages.filter((m) => m.action === 'clear').length;
  btn.click();
  assert.equal(clears(), 0);
  assert.match(status.textContent, /every Reddit account on this device/);
  assert.equal(btn.textContent, 'Confirm clear');
  doc.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(btn.textContent, 'Clear');
  assert.equal(status.textContent, '');
  btn.click();
  doc.body.click();
  assert.equal(btn.textContent, 'Clear');
  btn.click();
  doc.querySelector('#clear-cache').click();
  assert.equal(clears(), 0);
  assert.equal(btn.textContent, 'Clear');
  doc.querySelector('#clear-cache').click();
  await settle();
  assert.equal(clears(), 1);
  assert.equal(p.messages.find((m) => m.action === 'clear').scope, 'rcs-directory');
  assert.equal(doc.querySelector('#clear-cache').textContent, 'Clear');
});

test('clear usernames disables its button while the request runs', async (t) => {
  const p = popup(t);
  await settle();
  let finish;
  p.w.chrome.runtime.sendMessage = (request) =>
    request.action === 'clear'
      ? new Promise((resolve) => (finish = () => resolve({ ok: true })))
      : Promise.resolve({ ok: true, stats: {} });
  const btn = p.w.document.querySelector('#clear-cache');
  btn.click();
  btn.click();
  assert.equal(btn.disabled, true);
  finish();
  await settle();
  assert.equal(btn.disabled, false);
});

test('popup accessibility wiring: descriptions, dependent state, focusable About panel, unified menu mutual exclusion', async (t) => {
  const p = popup(t, { openTab: 'settings' });
  await settle();
  const doc = p.w.document;
  for (const sw of doc.querySelectorAll('.switch')) {
    const desc = doc.getElementById(sw.getAttribute('aria-describedby'));
    assert.ok(desc && desc.textContent.length > 10, sw.id);
  }
  for (const ch of doc.querySelectorAll('.setting-choice[data-choice]')) {
    const desc = doc.getElementById(ch.getAttribute('aria-describedby'));
    assert.ok(desc && desc.textContent.length > 10, ch.id);
  }
  const archive = doc.querySelector('#archive-discovery'),
    restore = doc.querySelector('#restore-deleted-content');
  assert.equal(restore.getAttribute('aria-disabled'), 'true');
  assert.equal(archive.hasAttribute('aria-disabled'), false);
  archive.checked = true;
  archive.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  assert.equal(restore.hasAttribute('aria-disabled'), false);
  await settle();
  assert.equal(doc.querySelector('#cache-info-panel').getAttribute('tabindex'), '-1');
  // Unified PopupMenu closes any other open menu.
  doc.getElementById('history-limit').click();
  assert.equal(doc.getElementById('history-limit-menu').hidden, false);
  doc.getElementById('video-start').click();
  assert.equal(
    doc.getElementById('history-limit-menu').hidden,
    true,
    'opening a choice menu closes History length menu'
  );
  assert.equal(doc.getElementById('video-start-menu').hidden, false);
});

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
test('popup colors meet WCAG AA contrast minimums in both light and dark modes, and forced-colors keeps controls visible', () => {
  const css = compactCss(fs.readFileSync(path.join(__dirname, '../extension/popup.css'), 'utf8'));
  const light = css.match(/--link-bg:(#\w{6});--link-text:(#\w{6});--track:(#\w{6})/);
  const darkLink = css.match(
    /--link-text:(#\w{6});--beta-bg:(#\w{6});--beta-fg:(#\w{6});--mobile-bg:(#\w{6});--mobile-fg:(#\w{6})/
  );
  const darkTrack = css.match(/\.switch\{--track:(#\w{6})\}/);
  assert.ok(contrast(light[1], '#ffffff') >= 4.5, 'light button contrast');
  assert.ok(contrast(light[2], '#ffffff') >= 4.5, 'light link contrast');
  assert.ok(contrast(light[3], '#ffffff') >= 3, 'light switch track contrast');
  assert.ok(contrast(darkLink[1], '#151a1c') >= 4.5, 'dark link contrast');
  assert.ok(contrast(darkLink[3], darkLink[2]) >= 4.5, 'dark beta badge contrast');
  assert.ok(contrast(darkLink[5], darkLink[4]) >= 4.5, 'dark mobile badge contrast');
  assert.ok(contrast(darkTrack[1], '#151a1c') >= 3, 'dark switch track vs card');
  assert.ok(contrast(darkTrack[1], '#ffffff') >= 3, 'dark switch track vs thumb');
  const [lightPartial, darkPartial] = [...css.matchAll(/--partial:(#\w{6})/g)].map((m) => m[1]),
    beta = css.match(/--beta-bg:(#\w{6});--beta-fg:(#\w{6})/);
  assert.ok(contrast(lightPartial, '#ffffff') >= 3, 'light partial switch vs card and thumb');
  assert.ok(contrast(darkPartial, '#151a1c') >= 3, 'dark partial switch vs card');
  assert.ok(contrast(darkPartial, '#ffffff') >= 3, 'dark partial switch vs thumb');
  assert.ok(contrast(beta[2], beta[1]) >= 4.5, 'light Partly chip contrast');
  assert.match(css, /@media \(forced-colors:active\)\{[^@]*\.switch\{[^}]*ButtonText/);
});

test('unavailable-community loading and direct-open are separate opt-ins and retain dependency state', async (t) => {
  const p = popup(t);
  await settle();
  const doc = p.w.document,
    archive = doc.querySelector('#archive-discovery'),
    community = doc.querySelector('#subreddit-archive'),
    automatic = doc.querySelector('#subreddit-archive-automatic');
  assert.equal(community.checked, false);
  assert.equal(automatic.checked, false);
  assert.equal(automatic.getAttribute('aria-disabled'), 'true');
  for (const control of [archive, community, automatic]) {
    control.checked = true;
    control.dispatchEvent(new p.w.Event('change', { bubbles: true }));
    await settle();
  }
  assert.equal(p.state['rt-settings-v1'].subredditArchiveAutomatic, true);
  assert.equal(automatic.getAttribute('aria-disabled'), null);
  community.checked = false;
  community.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  await settle();
  assert.equal(automatic.checked, true, 'retains the direct-open preference for later');
  assert.equal(automatic.getAttribute('aria-disabled'), 'true');
  const reopened = popup(t, { settings: p.state });
  await settle();
  assert.equal(reopened.w.document.querySelector('#subreddit-archive').checked, false);
  assert.equal(reopened.w.document.querySelector('#subreddit-archive-automatic').checked, true);
});

test('clean sharing is an independent opt-in that persists with all discovery options disabled', async (t) => {
  const p = popup(t, { settings: { 'rt-settings-v1': { postDiscovery: false, archiveDiscovery: false } } });
  await settle();
  const control = p.w.document.querySelector('#clean-share-links');
  assert.equal(control.checked, false);
  assert.equal(control.getAttribute('aria-disabled'), null);
  control.checked = true;
  control.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  await settle();
  assert.equal(p.state['rt-settings-v1'].cleanShareLinks, true);
  const reopened = popup(t, { settings: p.state });
  await settle();
  assert.equal(reopened.w.document.querySelector('#clean-share-links').checked, true);
  assert.equal(reopened.w.document.querySelector('#post-discovery').checked, false);
});

test('Redaction opens in the active Reddit tab by message, without changing its address', async (t) => {
  const updated = [],
    created = [],
    sent = [],
    p = popup(t, {
      tabs: {
        async query() {
          return [{ id: 7, url: 'https://www.reddit.com/r/Alpha/comments/abc/title/?sort=new' }];
        },
        async sendMessage(id, message, options) {
          sent.push({ id, message, options });
          return { ok: true, opened: true };
        },
        async update(id, options) {
          updated.push({ id, ...options });
        },
        async create(options) {
          created.push(options);
        }
      }
    });
  let closed = false;
  p.w.close = () => {
    closed = true;
  };
  await settle();
  const button = p.w.document.getElementById('open-redaction');
  assert.equal(button.closest('section').getAttribute('aria-labelledby'), 'redaction-heading');
  button.click();
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [
    { id: 7, message: { scope: 'rt-redact', action: 'open' }, options: { frameId: 0 } }
  ]);
  assert.equal(updated.length, 0);
  assert.equal(created.length, 0);
  assert.equal(closed, true);
});

test('Redaction falls back to the address fragment only when the page has no connected script', async (t) => {
  const updated = [],
    p = popup(t, {
      tabs: {
        async query() {
          return [{ id: 7, url: 'https://www.reddit.com/r/Alpha/' }];
        },
        async sendMessage() {
          throw Error('Could not establish connection.');
        },
        async update(id, options) {
          updated.push({ id, ...options });
        }
      }
    });
  p.w.close = () => {};
  await settle();
  p.w.document.getElementById('open-redaction').click();
  await settle();
  assert.deepEqual(updated, [{ id: 7, url: 'https://www.reddit.com/r/Alpha/#rt-redact' }]);
});

test('Redaction uses the own-profile fallback outside Reddit and reports tab failures', async (t) => {
  const created = [],
    p = popup(t, {
      tabs: {
        async query() {
          return [{ id: 8, url: 'https://example.test/' }];
        },
        async create(options) {
          created.push(options);
        }
      }
    });
  p.w.close = () => {};
  await settle();
  p.w.document.getElementById('open-redaction').click();
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(created)), [
    { url: 'https://www.reddit.com/user/me/#rt-redact' }
  ]);
  const broken = popup(t, {
    tabs: {
      async query() {
        throw Error('unavailable');
      }
    }
  });
  await settle();
  broken.w.document.getElementById('open-redaction').click();
  await settle();
  assert.match(broken.w.document.getElementById('redaction-open-status').textContent, /Couldn’t open/);
  assert.equal(broken.w.document.getElementById('open-redaction').disabled, false);
});

const redditTab = {
  async query() {
    return [{ id: 7, url: 'https://www.reddit.com/r/Alpha/' }];
  },
  async update() {},
  async create() {}
};
test('three tabs (Home, Settings, Data) with tab semantics and keyboard movement, always opening on Home', async (t) => {
  const p = popup(t, { tabs: redditTab });
  await settle();
  const doc = p.w.document,
    tabs = [...doc.querySelectorAll('[role="tab"]')];
  assert.equal(doc.querySelector('[role="tablist"]').getAttribute('aria-label'), 'Reddit Tweaks sections');
  assert.deepEqual(
    tabs.map((tab) => tab.textContent.trim()),
    ['Home', 'Settings', 'Data']
  );
  const panel = (name) => doc.getElementById('panel-' + name),
    selected = () => tabs.find((tab) => tab.getAttribute('aria-selected') === 'true').dataset.tab;
  assert.equal(selected(), 'home');
  assert.equal(panel('home').hidden, false);
  assert.equal(panel('settings').hidden, true);
  assert.equal(panel('data').hidden, true);
  for (const tab of tabs) {
    assert.equal(panel(tab.dataset.tab).getAttribute('role'), 'tabpanel');
    assert.equal(tab.getAttribute('aria-controls'), 'panel-' + tab.dataset.tab);
    assert.equal(panel(tab.dataset.tab).getAttribute('aria-labelledby'), tab.id);
  }
  assert.equal(tabs[0].tabIndex, 0);
  assert.equal(tabs[1].tabIndex, -1);
  tabs[1].click();
  assert.equal(selected(), 'settings');
  assert.equal(panel('settings').hidden, false);
  assert.equal(panel('home').hidden, true);
  tabs[1].dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(selected(), 'data');
  assert.equal(doc.activeElement, tabs[2]);
  tabs[2].dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(selected(), 'home', 'wraps');
  tabs[0].dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  assert.equal(selected(), 'data');
  assert.equal(p.w.localStorage.getItem('rt-popup-tab'), null, 'the tab is not kept');
  for (const left of ['settings', 'data', 'nonsense']) {
    const again = popup(t, { tabs: redditTab, prepare: (w) => w.localStorage.setItem('rt-popup-tab', left) });
    await settle();
    assert.equal(again.w.document.getElementById('panel-home').hidden, false, left);
    assert.equal(again.w.document.querySelector('[role="tab"][aria-selected="true"]').dataset.tab, 'home');
    assert.equal(again.w.localStorage.getItem('rt-popup-tab'), null, 'what earlier versions kept is dropped');
  }
  const blocked = popup(t, {
    tabs: redditTab,
    prepare: (w) =>
      Object.defineProperty(w, 'localStorage', {
        get() {
          throw Error('denied');
        }
      })
  });
  await settle();
  assert.equal(blocked.w.document.getElementById('panel-home').hidden, false);
  assert.ok(panel('home').contains(doc.getElementById('open-redaction')));
  assert.ok(panel('settings').contains(doc.getElementById('post-discovery')));
  assert.ok(panel('data').contains(doc.getElementById('clear-messages')));
});

test('Raffles is a setting, off until chosen; Home has no card for it, and each setting appears once', async (t) => {
  const p = popup(t, { tabs: redditTab });
  await settle();
  const doc = p.w.document;
  assert.equal(doc.querySelector('#panel-home').textContent.includes('Raffles'), false);
  const raffles = doc.getElementById('raffles');
  assert.equal(raffles.checked, false);
  assert.equal(raffles.closest('section').getAttribute('aria-labelledby'), 'posts-heading');
  assert.match(doc.getElementById('raffles-desc').textContent, /redditraffler\.com/);
  raffles.click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].raffles, true);
  const kept = popup(t, { tabs: redditTab, settings: { 'rt-settings-v1': { raffles: true } } });
  await settle();
  assert.equal(kept.w.document.getElementById('raffles').checked, true, 'a stored choice is kept');
  const alone = popup(t, { tabs: redditTab, model: false });
  await settle();
  assert.equal(alone.w.document.getElementById('raffles').checked, false, 'the popup’s own defaults agree');
  const keys = [...doc.querySelectorAll('[data-setting]')].map((el) => el.dataset.setting),
    choices = [...doc.querySelectorAll('[data-choice]')].map((el) => el.dataset.choice);
  assert.equal(new Set([...keys, ...choices]).size, keys.length + choices.length);
  const defaults = Object.keys(p.w.RTPostModel.SETTINGS_DEFAULTS);
  assert.deepEqual(
    defaults.filter((key) => ![...keys, ...choices].includes(key)),
    [],
    'every setting is in the popup'
  );
  assert.equal(
    doc.querySelectorAll('#panel-data [data-setting], #panel-home [data-setting]').length,
    0,
    'switches are all in Settings'
  );
});

test('accurate counters: active booleans + overridden selectors, excluding historyLimit, clickAudio, actions, and hidden device cards', async (t) => {
  const p = popup(t, { tabs: redditTab, touch: false });
  await settle();
  const doc = p.w.document;
  assert.equal(
    doc.getElementById('feature-summary').textContent,
    '10 of 51 active',
    'desktop fresh count excludes Mobile Web card, includes blockedProfiles and chatSearch'
  );
  doc.getElementById('manage-features').click();
  assert.equal(doc.getElementById('panel-settings').hidden, false);
  const count = (id) => doc.querySelector('[aria-labelledby="' + id + '"] .group-count').textContent;
  assert.equal(count('feeds-heading'), '5 of 8 on');
  assert.equal(count('posts-heading'), '1 of 11 on');
  assert.equal(count('chat-settings-heading'), '1 of 2 on');
  assert.equal(count('videos-heading'), 'Default');
  assert.equal(count('profiles-heading'), '3 of 7 on');
  assert.equal(count('archive-heading'), '0 of 4 on');
  assert.equal(count('visual-search-heading'), '0 of 6 on');

  // Numeric History length dropdown does NOT change Profiles & History or Home counts.
  doc.getElementById('history-limit').click();
  doc.querySelector('#history-limit-menu [data-value="500"]').click();
  await settle();
  assert.equal(count('profiles-heading'), '3 of 7 on');
  assert.equal(doc.getElementById('feature-summary').textContent, '10 of 51 active');

  // Overriding mediaClickAction counts (+1) and reveals clickAudio; changing clickAudio does NOT add to counts.
  const clickAudioRow = doc.getElementById('click-audio').closest('.setting-row');
  assert.equal(clickAudioRow.hidden, true, 'clickAudio hidden when mediaClickAction is Default');
  doc.getElementById('media-click-action').click();
  doc.querySelector('#media-click-action-menu [data-value="inline"]').click();
  await settle();
  assert.equal(clickAudioRow.hidden, false);
  assert.equal(count('videos-heading'), '1 of 13 active');
  assert.equal(doc.getElementById('feature-summary').textContent, '11 of 51 active');
  assert.equal(doc.getElementById('reset-video-defaults').hidden, false);
  doc.getElementById('click-audio').click();
  doc.querySelector('#click-audio-menu [data-value="unmute"]').click();
  await settle();
  assert.equal(count('videos-heading'), '1 of 13 active', 'clickAudio is excluded from counts');

  // Seamless post transition sits in the main Videos & Embeds section (not inside the collapsed Enhancements drawer)
  // and reveals its nested Post card click audio row when enabled.
  const openPostBtn = doc.getElementById('video-open-post'),
    cardAudioRow = doc.getElementById('card-click-audio').closest('.setting-row');
  assert.equal(
    Boolean(openPostBtn.closest('#video-enhancements')),
    false,
    'Seamless post transition is promoted out of Enhancements'
  );
  assert.equal(cardAudioRow.hidden, true, 'cardClickAudio hidden when videoOpenPost is Default');
  openPostBtn.click();
  doc.querySelector('#video-open-post-menu [data-value="position"]').click();
  await settle();
  assert.equal(cardAudioRow.hidden, false, 'cardClickAudio appears when videoOpenPost is enabled');
  assert.equal(count('videos-heading'), '2 of 13 active');
  doc.getElementById('card-click-audio').click();
  doc.querySelector('#card-click-audio-menu [data-value="unmute"]').click();
  await settle();
  assert.equal(count('videos-heading'), '2 of 13 active', 'cardClickAudio is excluded from counts');
  openPostBtn.click();
  doc.querySelector('#video-open-post-menu [data-value="default"]').click();
  await settle();
  assert.equal(cardAudioRow.hidden, true);

  // Enabling Archive turns on Archive + already-checked restoreDeletedContent (+2).
  const archive = doc.getElementById('archive-discovery');
  archive.checked = true;
  archive.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  await settle();
  assert.equal(count('archive-heading'), '2 of 4 on');
  assert.equal(doc.getElementById('feature-summary').textContent, '13 of 51 active');

  // Touch device counts Mobile Web card (+1 of +8: two switches and six navigation bar choices at their defaults).
  const mob = popup(t, { tabs: redditTab, touch: true });
  await settle();
  assert.equal(mob.w.document.getElementById('feature-summary').textContent, '10 of 58 active');
  assert.equal(
    mob.w.document.querySelector('[aria-labelledby="mobile-heading"] .group-count').textContent,
    '1 of 8 on'
  );
});

test('View profiles that blocked you defaults on, nests under postDiscovery, and persists independently', async (t) => {
  const p = popup(t, { openTab: 'settings', tabs: redditTab });
  await settle();
  const doc = p.w.document,
    post = doc.getElementById('post-discovery'),
    blocked = doc.getElementById('blocked-profiles');
  const row = blocked.closest('.setting-row');
  assert.equal(blocked.checked, true);
  assert.equal(row.dataset.requires, 'post-discovery');
  assert.equal(row.dataset.level, '2');
  assert.equal(row.hidden, false);
  blocked.click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].blockedProfiles, false);
  assert.equal(
    doc.querySelector('[aria-labelledby="profiles-heading"] .group-count').textContent,
    '2 of 7 on'
  );
  blocked.click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].blockedProfiles, true);
  post.click();
  await settle();
  assert.equal(row.hidden, true, 'hides when Profile search & hidden activity is turned off');
  assert.equal(blocked.getAttribute('aria-disabled'), 'true');
  assert.equal(
    p.state['rt-settings-v1'].blockedProfiles,
    true,
    'preserves blockedProfiles while parent is off'
  );
});

test('collapsible Enhancements drawer toggles smoothly, tracks live active badge, and Reset restores video defaults', async (t) => {
  const p = popup(t, { tabs: redditTab, openTab: 'settings' });
  await settle();
  const doc = p.w.document;
  const toggle = doc.getElementById('enhancements-toggle'),
    body = doc.getElementById('video-enhancements'),
    inner = body.querySelector('.drawer-inner'),
    badge = doc.getElementById('enhancements-badge'),
    reset = doc.getElementById('reset-video-defaults');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(body.dataset.open, 'false');
  assert.equal(inner.hasAttribute('inert'), true);
  assert.equal(badge.hidden, true);
  assert.equal(reset.hidden, true);

  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(body.dataset.open, 'true');
  assert.equal(inner.hasAttribute('inert'), false);

  doc.getElementById('single-video').click();
  await settle();
  doc.getElementById('hold-for-2x').click();
  await settle();
  assert.equal(badge.hidden, false);
  assert.equal(badge.textContent, '2 active');
  assert.equal(
    doc.querySelector('[aria-labelledby="videos-heading"] .group-count').textContent,
    '2 of 13 active'
  );
  assert.equal(reset.hidden, false);

  // Reset restores all media keys to passive defaults without touching non-media settings.
  doc.getElementById('clean-share-links').click();
  await settle();
  reset.click();
  await settle();
  assert.equal(doc.getElementById('single-video').checked, false);
  assert.equal(doc.getElementById('hold-for-2x').checked, false);
  assert.equal(badge.hidden, true);
  assert.equal(reset.hidden, true);
  assert.equal(doc.querySelector('[aria-labelledby="videos-heading"] .group-count').textContent, 'Default');
  assert.equal(p.state['rt-settings-v1'].cleanShareLinks, true, 'non-media settings untouched');
  assert.equal(doc.getElementById('settings-status').textContent, 'Video defaults restored.');
});

test('adaptive platform copy switches between mouse and touch labels without duplicate controls', async (t) => {
  const desktop = popup(t, { openTab: 'settings', touch: false });
  await settle();
  assert.equal(
    desktop.w.document.querySelector('#video-start-menu [data-value="preview"]').textContent,
    'Preview on hover, muted'
  );
  assert.match(desktop.w.document.getElementById('hold-for-2x-desc').textContent, /Press and hold/);

  const touch = popup(t, { openTab: 'settings', touch: true });
  await settle();
  assert.equal(
    touch.w.document.querySelector('#video-start-menu [data-value="preview"]').textContent,
    'Preview the one I stop on, muted'
  );
  assert.match(touch.w.document.getElementById('hold-for-2x-desc').textContent, /Long-press the right side/);
  touch.w.document.getElementById('video-start').click();
  touch.w.document.querySelector('#video-start-menu [data-value="preview"]').click();
  await settle();
  assert.equal(touch.w.document.getElementById('video-start').textContent.trim(), 'When I stop');
  assert.equal(touch.state['rt-settings-v1'].videoStart, 'preview');
});

test('legacy saved settings migrate cleanly in popup while preserving per-surface smooth toggles and stripping deprecated media keys', async (t) => {
  const legacy = {
    videoPreviews: false,
    videoPreviewsInView: true,
    videoPreviewClick: 'here',
    videoUnmutePreview: false,
    smoothHome: false,
    smoothSubreddits: true,
    smoothProfiles: false,
    smoothSearch: true,
    futureOption: 'keep'
  };
  const p = popup(t, { openTab: 'settings', settings: { 'rt-settings-v1': legacy } });
  await settle();
  const doc = p.w.document;
  assert.equal(doc.getElementById('video-start').textContent.trim(), 'On hover');
  assert.equal(doc.getElementById('media-click-action').textContent.trim(), 'Play in feed');
  assert.equal(doc.getElementById('click-audio').textContent.trim(), 'Keep muted');
  assert.equal(doc.getElementById('smooth-feeds').checked, true);
  assert.equal(
    doc.getElementById('smooth-home').checked,
    false,
    'saved per-surface smooth toggles are preserved'
  );
  assert.equal(doc.getElementById('smooth-subreddits').checked, true);
  assert.equal(doc.getElementById('smooth-profiles').checked, false);
  assert.equal(doc.getElementById('smooth-surfaces-badge').textContent, '2 of 5 on');

  doc.getElementById('smooth-home').click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].smoothHome, true);
  assert.equal(p.state['rt-settings-v1'].smoothProfiles, false);
  assert.equal('videoPreviewClick' in p.state['rt-settings-v1'], false);
  assert.equal(p.state['rt-settings-v1'].futureOption, 'keep', 'unknown keys preserved');
  assert.equal(doc.getElementById('smooth-surfaces-badge').textContent, '3 of 5 on');
});

test('popup styles: fixed desktop height, scroll fade, fluid touch targets, and desktop FOUC guard', () => {
  const source = fs.readFileSync(path.join(__dirname, '../extension/popup.css'), 'utf8'),
    css = compactCss(source);
  assert.match(css, /\.panel\{[^}]*height:400px[^}]*overflow-y:auto[^}]*scrollbar-width:none/);
  assert.match(css, /\.panel\[data-more="end"\]\{[^}]*mask-image:linear-gradient/);
  assert.match(css, /#cache-status:empty\{display:none\}/);
  assert.match(css, /\.panel::-webkit-scrollbar\{display:none\}/);
  assert.match(css, /html\{[^}]*overflow:hidden/);
  assert.match(
    css,
    /@media \(hover:hover\) and \(pointer:fine\)\{[^}]*\[data-device="touch"\]\{display:none\}/
  );
  const touchBlock = /^@media\s*\(hover:\s*none\) and \(pointer:\s*coarse\)\s*\{[\s\S]*?^\}/m.exec(
    source
  )?.[0];
  assert.ok(touchBlock);
  const block = compactCss(touchBlock);
  assert.match(
    css,
    /\.settings-search-input:focus\{outline:0;border-color:var\(--accent\)\}/,
    'the search box only recolors its border'
  );
  assert.match(css, /\.link-action\[hidden\]\{display:none\}/, 'display must not override hidden');
  for (const rule of [
    'html,body{width:auto;min-width:0}',
    '.tabs{position:sticky;top:0',
    '.tab{min-height:44px',
    '.switch{width:52px;height:32px}',
    '.setting-row .setting-choice{min-height:40px',
    '.info-trigger{width:40px;height:40px',
    '.link-action,.chat-link{min-height:40px',
    '.account-switch,.account-remove{min-height:40px}'
  ])
    assert.ok(block.includes(rule), rule);
  assert.match(
    css,
    /\.account-actions\{display:flex;flex-wrap:wrap;gap:8px\}\.account-actions \.secondary-action\{flex:1 1 auto;width:auto;white-space:nowrap\}/
  );
});

test('a tab taller than the popup fades at the edge that has more, and touch skips fade measurement', async (t) => {
  const p = popup(t, { tabs: redditTab });
  await settle();
  const panel = p.w.document.getElementById('panel-settings');
  p.w.document.getElementById('tab-settings').click();
  Object.defineProperty(panel, 'scrollHeight', { configurable: true, value: 800 });
  Object.defineProperty(panel, 'clientHeight', { configurable: true, value: 400 });
  panel.dispatchEvent(new p.w.Event('scroll'));
  p.paint();
  assert.equal(panel.dataset.more, 'end');
  panel.scrollTop = 100;
  panel.dispatchEvent(new p.w.Event('scroll'));
  p.paint();
  assert.equal(panel.dataset.more, 'both');
  panel.scrollTop = 400;
  panel.dispatchEvent(new p.w.Event('scroll'));
  p.paint();
  assert.equal(panel.dataset.more, 'start');

  const touchP = popup(t, { tabs: redditTab, openTab: 'settings', touch: true });
  const tPanel = touchP.w.document.getElementById('panel-settings');
  let reads = 0;
  Object.defineProperty(tPanel, 'scrollHeight', {
    get() {
      reads++;
      return 800;
    }
  });
  await settle();
  tPanel.dispatchEvent(new touchP.w.Event('scroll'));
  touchP.paint();
  touchP.paint();
  assert.equal(reads, 0);
  assert.equal(tPanel.dataset.more, undefined);
});

test('switches and choices show the last known settings on first paint via mirror, then follow storage', async (t) => {
  const p = popup(t, {
    tabs: redditTab,
    mirror: { raffles: false, cleanShareLinks: true, videoStart: 'play' },
    settings: { 'rt-settings-v1': { raffles: false, cleanShareLinks: false, videoStart: 'play' } }
  });
  const doc = p.w.document,
    raffles = doc.getElementById('raffles'),
    links = doc.getElementById('clean-share-links');
  assert.equal(raffles.checked, false);
  assert.equal(links.checked, true);
  assert.equal(raffles.disabled, false);
  assert.equal(
    doc.getElementById('video-start').textContent.trim(),
    'On Play',
    'choice first paint from mirror'
  );
  assert.equal(
    doc.documentElement.classList.contains('rt-settling'),
    true,
    'no switch animation on first paint'
  );
  await settle();
  assert.equal(links.checked, false, 'storage wins once read');
  assert.equal(JSON.parse(p.w.localStorage.getItem('rt-settings-mirror-v1')).cleanShareLinks, false);
  links.checked = true;
  links.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  await settle();
  assert.equal(JSON.parse(p.w.localStorage.getItem('rt-settings-mirror-v1')).cleanShareLinks, true);
  const fresh = popup(t, { tabs: redditTab });
  assert.equal(
    fresh.w.document.getElementById('raffles').disabled,
    true,
    'without a mirror, controls wait for storage'
  );
});

test('a grant made before the other embed providers were added stays on, and one line offers the rest', async (t) => {
  const access = embedAccess({ granted: true });
  let requested = null;
  const hostsContext = {};
  require('node:vm').runInNewContext(
    require('node:fs').readFileSync('extension/embed-player-hosts.js', 'utf8'),
    hostsContext
  );
  const granted = new Set(hostsContext.RTEmbedHosts.origins);
  access.api.permissions.contains = async ({ origins }) => origins.every((origin) => granted.has(origin));
  access.api.permissions.request = async ({ origins }) => {
    requested = origins;
    for (const origin of origins) granted.add(origin);
    return true;
  };
  access.api.permissions.remove = async ({ origins }) => {
    for (const origin of origins) granted.delete(origin);
  };
  const p = popup(t, { openTab: 'settings', embedAccess: access.api });
  await settle();
  const { document } = p.w,
    button = document.querySelector('#direct-embed-controls'),
    more = document.querySelector('#direct-embed-more');
  assert.equal(button.checked, true);
  assert.equal(button.dataset.granted, 'true');
  assert.equal(button.dataset.partial, 'true');
  assert.match(more.textContent, /^Allow \d+ more players$/);
  assert.equal(more.hidden, false);
  const blockRow = document.querySelector('#embed-block-links').closest('.setting-row');
  assert.equal(blockRow.classList.contains('is-inactive'), false, 'options that need the grant stay on');
  more.click();
  await settle();
  assert.ok(
    requested.includes('https://www.youtube.com/*') && requested.includes('https://www.redgifs.com/*')
  );
  assert.equal(button.checked, true);
  assert.equal(button.dataset.partial, 'false');
  assert.equal(more.hidden, true);
  assert.ok(access.registered[0].matches.includes('https://www.youtube.com/embed/*'));
});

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
test('Firefox: the toolbar popup closes as it asks, so it never covers the consent prompt', async (t) => {
  const s = firefoxPopup(t);
  await settle();
  s.doc.getElementById('direct-embed-controls').click();
  await settle();
  assert.deepEqual(s.order, ['ask', 'close']);
  const off = firefoxPopup(t, { granted: true });
  await settle();
  off.doc.getElementById('direct-embed-controls').click();
  await settle();
  assert.equal(off.access.removed, 1);
  assert.deepEqual(off.order, [], 'removing access asks nothing and stays open');
  for (const options of [{ view: false }, { touch: true }]) {
    const tab = firefoxPopup(t, options);
    await settle();
    tab.doc.getElementById('direct-embed-controls').click();
    await settle();
    assert.deepEqual(tab.order, ['ask'], 'a popup opened as a tab stays');
  }
});
test('Firefox: Visual search tells the background what it waits for before asking, and stays open when nothing is missing', async (t) => {
  const s = firefoxPopup(t);
  await settle();
  s.doc.getElementById('visual-search').click();
  await settle();
  assert.deepEqual(s.order, ['want visualSearch', 'ask', 'close']);
  const all = firefoxPopup(t, { granted: true });
  await settle();
  all.doc.getElementById('visual-search').click();
  await settle();
  assert.deepEqual(all.order, ['want visualSearch', 'ask']);
  assert.equal(all.p.state['rt-settings-v1'].visualSearch, true);
  const refused = firefoxPopup(t, { grant: false, view: false });
  await settle();
  refused.doc.getElementById('visual-search').click();
  await settle();
  assert.deepEqual(refused.order, ['want visualSearch', 'ask', 'cancel'], 'a refusal is not remembered');
  assert.equal(refused.doc.getElementById('visual-search').checked, false);
});
test('access changed elsewhere shows in an open popup, and the switch ignores clicks while a change runs', async (t) => {
  const access = embedAccess(),
    p = popup(t, { openTab: 'settings', embedAccess: access.api });
  await settle();
  const toggle = p.w.document.getElementById('direct-embed-controls');
  access.granted = true;
  for (const fn of access.listeners) fn({});
  await settle();
  assert.equal(toggle.checked, true);
  access.granted = false;
  for (const fn of access.listeners) fn({});
  await settle();
  assert.equal(toggle.checked, false);
  let answer;
  access.api.permissions.request = () => {
    access.requests++;
    return new Promise((resolve) => {
      answer = resolve;
    });
  };
  toggle.click();
  assert.equal(toggle.disabled, true);
  toggle.click();
  assert.equal(access.requests, 1);
  access.granted = true;
  answer(true);
  await settle();
  assert.equal(toggle.checked, true);
  assert.equal(toggle.disabled, false);
  assert.equal(
    p.messages.some((m) => m.scope === 'rt-access' && m.action === 'sync'),
    true
  );
  // Off and on again from the same popup.
  toggle.click();
  await settle();
  assert.equal(toggle.checked, false);
  assert.equal(access.registered.length, 0);
  access.api.permissions.request = async () => (access.granted = true);
  toggle.click();
  await settle();
  assert.equal(toggle.checked, true);
  assert.ok(access.registered.length > 0);
});

test('Visual Search defaults off, asks for infini.wtf access when turned on, and stays off if refused', async (t) => {
  let permRequests = 0,
    grant = true,
    asked = null;
  const permsApi = {
    permissions: {
      async contains() {
        return true;
      },
      async request(arg) {
        permRequests++;
        asked = arg;
        if (grant instanceof Error) throw grant;
        return grant;
      },
      async remove() {}
    },
    scripting: {
      async getRegisteredContentScripts() {
        return [];
      },
      async registerContentScripts() {},
      async unregisterContentScripts() {}
    }
  };
  const p = popup(t, { openTab: 'settings', tabs: redditTab, embedAccess: permsApi });
  await settle();
  const doc = p.w.document;
  const toggle = doc.getElementById('visual-search');
  const postMenu = doc.getElementById('visual-search-post-menu');
  const postMenuRow = postMenu.closest('.setting-row');
  const clickRow = doc.getElementById('visual-click').closest('.setting-row');

  assert.equal(toggle.checked, false);
  assert.equal(postMenuRow.hidden, true);
  assert.equal(clickRow.hidden, true);
  assert.equal(postMenu.getAttribute('aria-disabled'), 'true');
  assert.ok(doc.getElementById('visual-search-desc').textContent.length < 130, 'a short description');

  toggle.checked = true;
  toggle.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  await settle();
  assert.equal(
    permRequests,
    1,
    'turning it on asks for access (the browser prompts only when it is missing)'
  );
  assert.deepEqual(
    [...asked.origins],
    [
      'https://infini.wtf/*',
      'https://video.infini.wtf/*',
      'https://i.redd.it/*',
      'https://preview.redd.it/*',
      'https://cf.preview.redd.it/*',
      'https://external-preview.redd.it/*',
      'https://i.ytimg.com/*'
    ]
  );
  assert.equal(toggle.checked, true);
  assert.equal(p.state['rt-settings-v1'].visualSearch, true);
  assert.equal(postMenuRow.hidden, false);
  assert.equal(clickRow.hidden, false);
  assert.equal(
    doc.querySelector('[aria-labelledby="visual-search-heading"] .group-count').textContent,
    '2 of 6 on'
  );

  toggle.checked = false;
  toggle.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  await settle();
  assert.equal(permRequests, 1, 'turning it off asks nothing');
  assert.equal(p.state['rt-settings-v1'].visualSearch, false);
  assert.equal(postMenuRow.hidden, true);

  grant = false;
  toggle.checked = true;
  toggle.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  await settle();
  assert.equal(toggle.checked, false, 'refused access leaves it off');
  assert.equal(p.state['rt-settings-v1'].visualSearch, false);
  assert.match(doc.getElementById('settings-status').textContent, /infini\.wtf/);

  grant = new Error('Permissions request rejected');
  toggle.checked = true;
  toggle.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  await settle();
  assert.equal(toggle.checked, false, 'a rejected request also leaves it off');
  assert.equal(p.state['rt-settings-v1'].visualSearch, false);
});

test('settings search filters cards, keywords, and drawer items, reveals matched dependents, and restores drawer state on clear', async (t) => {
  const p = popup(t, { openTab: 'settings', tabs: redditTab });
  await settle();
  const doc = p.w.document,
    search = doc.getElementById('settings-search'),
    clear = doc.getElementById('settings-search-clear');
  const status = doc.getElementById('settings-search-status'),
    empty = doc.getElementById('settings-search-empty');
  const enhBody = doc.getElementById('video-enhancements'),
    smoothBody = doc.getElementById('smooth-surfaces');
  const setSearch = (value) => {
    search.value = value;
    search.dispatchEvent(new p.w.Event('input', { bubbles: true }));
  };

  // Start with Enhancements closed and Smooth surfaces open cleanly to verify snapshot/restore.
  doc.getElementById('smooth-surfaces-toggle').click();
  assert.equal(smoothBody.dataset.open, 'true');
  assert.equal(enhBody.dataset.open, 'false');

  // Keyword & option match inside closed Enhancements drawer expands it and hides unrelated cards.
  setSearch('mini-player');
  assert.equal(clear.hidden, false);
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, '1 matching setting. Select one to go to it.');
  assert.equal(enhBody.dataset.open, 'true', 'matching drawer opens automatically');
  assert.equal(enhBody.querySelector('.drawer-inner').hasAttribute('inert'), false);
  assert.equal(doc.getElementById('video-scroll-away').closest('.setting-row').hidden, false);
  assert.equal(doc.getElementById('posts-heading').closest('.card').hidden, true, 'non-matching cards hide');
  assert.equal(
    doc.getElementById('direct-embed-row').hidden,
    true,
    'unavailable platform permission row stays hidden'
  );

  // Match keyword alias (`tl`) and also matched dependent row (`Okabe-Ito`) with clickable Requires link.
  setSearch('okabe-ito');
  const cvdRow = doc.getElementById('comment-threadlines-cvd').closest('.setting-row');
  assert.equal(cvdRow.hidden, false, 'dependent child reveals when searched directly');
  assert.equal(cvdRow.querySelector('.requires-note').textContent, 'Requires Color-coded threadlines');
  assert.equal(cvdRow.querySelector('.conflict-link').dataset.jumpTarget, 'comment-threadlines');

  // Empty search state + Clear search button restores pre-search drawer states and hidden rows.
  setSearch('nonexistent_xyz_setting');
  assert.equal(status.textContent, 'No matching settings');
  assert.equal(empty.hidden, false);
  doc.getElementById('settings-search-reset').click();
  assert.equal(search.value, '');
  assert.equal(empty.hidden, true);
  assert.equal(status.hidden, true);
  assert.equal(enhBody.dataset.open, 'false', 'pre-search closed drawer restored');
  assert.equal(enhBody.querySelector('.drawer-inner').hasAttribute('inert'), true);
  assert.equal(smoothBody.dataset.open, 'true', 'pre-search open drawer preserved');
  assert.equal(cvdRow.hidden, true, 'unmet dependent row hides again when search clears');
  assert.equal(doc.getElementById('posts-heading').closest('.card').hidden, false);

  // `/` focuses search when Settings tab is active, and Escape clears non-empty query.
  doc.getElementById('settings-search-reset').focus();
  doc.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
  assert.equal(doc.activeElement, search);
  setSearch('tl');
  assert.equal(
    doc.getElementById('stop-auto-translation').closest('.setting-row').hidden,
    false,
    'matches keyword alias tl'
  );
  search.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(search.value, '');
});

test('conflict engine renders non-dimmed scoped hints and non-destructive paused overrides with jump links', async (t) => {
  const p = popup(t, { openTab: 'settings', tabs: redditTab });
  await settle();
  const doc = p.w.document;

  // Scoped coordination: Collapse child comments + Auto-load more comments shows hint without disabling.
  const child = doc.getElementById('collapse-child-comments'),
    more = doc.getElementById('auto-load-more-comments');
  child.click();
  await settle();
  more.click();
  await settle();
  const moreRow = more.closest('.setting-row');
  assert.equal(moreRow.classList.contains('is-inactive'), false);
  const scopedHint = moreRow.querySelector('[data-conflict-note]');
  assert.ok(scopedHint && scopedHint.classList.contains('conflict-hint'));
  assert.match(scopedHint.textContent, /top-level batches only/i);
  assert.equal(scopedHint.querySelector('.conflict-link').dataset.jumpTarget, 'collapse-child-comments');
  child.click();
  await settle();
  assert.equal(
    moreRow.querySelector('[data-conflict-note]'),
    null,
    'scoped hint clears when blocker turns off'
  );

  // Paused conflict rule: preserves stored value, excludes from active count, jumps on click/Enter, resumes cleanly.
  const backRow = doc.getElementById('back-to-top').closest('.setting-row'),
    back = doc.getElementById('back-to-top');
  backRow.dataset.conflicts = 'collapse-automod:paused:Paused while AutoMod collapse test blocker is on.';
  back.click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].backToTop, true);
  assert.equal(doc.querySelector('[aria-labelledby="feeds-heading"] .group-count').textContent, '6 of 8 on');

  const automod = doc.getElementById('collapse-automod'),
    automodRow = automod.closest('.setting-row');
  let scrolled = 0;
  automodRow.scrollIntoView = () => scrolled++;
  automod.click();
  await settle();
  assert.equal(backRow.classList.contains('is-conflicted'), true);
  assert.equal(backRow.classList.contains('is-inactive'), true);
  assert.equal(back.getAttribute('aria-disabled'), 'true');
  assert.equal(back.checked, true, 'UI preserves saved toggle');
  assert.equal(p.state['rt-settings-v1'].backToTop, true, 'stored value preserved during paused conflict');
  assert.equal(
    doc.querySelector('[aria-labelledby="feeds-heading"] .group-count').textContent,
    '5 of 8 on',
    'paused control excluded from active count'
  );
  assert.ok(backRow.querySelector('.conflict-note'));

  // Clicking or pressing Enter on paused conflicted row jumps to blocker without toggling back-to-top.
  back.click();
  assert.equal(scrolled, 1);
  assert.equal(doc.activeElement, automod);
  assert.equal(automodRow.classList.contains('is-pulsing'), true);
  assert.equal(back.checked, true);

  back.focus();
  back.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
  assert.equal(scrolled, 2);
  assert.equal(doc.activeElement, automod);

  // Turning blocker off resumes the paused setting automatically (autoLoadMore + backToTop = feeds 6 of 8 on).
  automod.click();
  await settle();
  assert.equal(backRow.classList.contains('is-conflicted'), false);
  assert.equal(back.hasAttribute('aria-disabled'), false);
  assert.equal(doc.querySelector('[aria-labelledby="feeds-heading"] .group-count').textContent, '6 of 8 on');
});

test('Data tab exports normalized preferences JSON without sensitive data and imports with 2-step confirmation', async (t) => {
  let exportedText = '',
    revoked = 0;
  const p = popup(t, {
    openTab: 'data',
    tabs: redditTab,
    settings: {
      'rt-settings-v1': { commentThreadlines: 'classic', betterComposer: true, secretCookie: 'never-export' }
    }
  });
  await settle();
  const doc = p.w.document;
  p.w.Blob = Blob;
  p.w.URL.createObjectURL = (blob) => {
    p.lastBlob = blob;
    return 'blob:test-url';
  };
  p.w.URL.revokeObjectURL = () => {
    revoked++;
  };
  doc.getElementById('export-settings').click();
  await settle();
  exportedText = await p.lastBlob.text();
  const exported = JSON.parse(exportedText);
  assert.equal(exported.app, 'Reddit Tweaks');
  assert.equal(exported.schema, 1);
  assert.equal(exported.settings.commentThreadlines, 'classic');
  assert.equal(exported.settings.betterComposer, true);
  assert.equal('secretCookie' in exported.settings, false);
  assert.equal(doc.getElementById('backup-status').textContent, 'Settings exported to JSON.');
  await new Promise((r) => setTimeout(r, 1050));
  assert.equal(revoked, 1);

  const importBtn = doc.getElementById('import-settings'),
    fileInput = doc.getElementById('import-settings-file'),
    backupStatus = doc.getElementById('backup-status');
  const sendFile = (text) => {
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [{ text: async () => text }] });
    fileInput.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  };

  // Invalid JSON rejected cleanly without arming import.
  sendFile('{bad json');
  await settle();
  assert.match(backupStatus.textContent, /not valid JSON/i);
  assert.equal(importBtn.classList.contains('confirming'), false);

  // Valid JSON arms confirmation first without modifying storage until second click.
  const backup = {
    app: 'Reddit Tweaks',
    schema: 1,
    settings: { commentThreadlines: 'autumn', collapseAutoMod: true, unknownHack: 'drop' }
  };
  sendFile(JSON.stringify(backup));
  await settle();
  assert.equal(importBtn.classList.contains('confirming'), true);
  assert.match(importBtn.textContent, /Confirm import/);
  assert.equal(p.state['rt-settings-v1'].commentThreadlines, 'classic', 'not written before confirmation');

  importBtn.click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].commentThreadlines, 'autumn');
  assert.equal(p.state['rt-settings-v1'].collapseAutoMod, true);
  assert.equal('unknownHack' in p.state['rt-settings-v1'], false);
  assert.equal(doc.getElementById('collapse-automod').checked, true);
  assert.equal(doc.getElementById('comment-threadlines').textContent.trim(), 'Autumn');
  assert.match(backupStatus.textContent, /Imported \d+ settings\./);
});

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
test('Firefox, archive off: the signed-out rows are greyed and say what they need in one line, with a link; nothing stored changes', async (t) => {
  for (const mirror of [null, STORED]) {
    const s = await partly(t, STORED, mirror ? { mirror } : {});
    for (const id of ROWS) assert.deepEqual(s.state(id), NEEDS('Use the archive', 'archive-discovery'));
    for (const id of ['signed-out-overview', 'signed-out-comments']) assert.equal(s.row(id).hidden, true);
    for (const id of ROWS) await s.click(id);
    await s.click('back-to-top');
    for (const [key, value] of Object.entries(STORED)) assert.equal(s.kept()[key], value, key + ' is kept');
    assert.equal(s.count(), '1 of 4 on');
    s.row('blocked-profiles').querySelector('.unsupported-note button').click();
    assert.equal(s.doc.activeElement.id, 'archive-discovery');
  }
});
test('Firefox, archive on: profiles that blocked you is an amber switch, the others carry a Partly chip and nothing to switch', async (t) => {
  const s = await partly(t, { ...STORED, archiveDiscovery: true });
  assert.deepEqual(s.state('blocked-profiles'), [
    'shown',
    'on amber',
    'Opens their archived profile.',
    undefined
  ]);
  assert.deepEqual(s.state('blocked-authors'), [
    'shown',
    'Partly',
    'Through Restore deleted content.',
    'restore-deleted-content'
  ]);
  assert.deepEqual(s.state('signed-out-search'), [
    'shown',
    'Partly',
    'Archived comments, sorted by New.',
    undefined
  ]);
  for (const id of ['blocked-authors', 'signed-out-search'])
    assert.match(s.row(id).querySelector('.partly-chip').title, /^In Firefox/);
  assert.match(s.el('blocked-profiles').title, /^In Firefox/);
  for (const id of ['signed-out-overview', 'signed-out-comments']) assert.equal(s.row(id).hidden, true);
  assert.equal(s.count(), '2 of 5 on', 'the real switch counts');
  await s.click('blocked-profiles');
  assert.equal(s.kept().blockedProfiles, false);
  assert.deepEqual(s.state('blocked-profiles').slice(0, 2), ['shown', 'off amber']);
  assert.equal(s.count(), '1 of 5 on');
  for (const id of ['blocked-authors', 'signed-out-search']) {
    s.row(id).querySelector('.partly-chip').click();
    await s.click(id);
  }
  assert.deepEqual(
    [s.kept().blockedAuthors, s.kept().signedOutSearch, s.kept().signedOutOverview],
    [true, true, false]
  );
  await s.click('blocked-profiles');
  assert.equal(s.kept().blockedProfiles, true);
  s.row('blocked-authors').querySelector('.unsupported-note button').click();
  assert.equal(s.doc.activeElement.id, 'restore-deleted-content');
});
test('Firefox: the rows follow the archive’s switches at once, and a stored “off” stays off', async (t) => {
  const s = await partly(t, { ...STORED, blockedProfiles: false, restoreDeletedContent: false });
  await s.click('archive-discovery');
  assert.deepEqual(s.state('blocked-profiles').slice(0, 2), ['shown', 'off amber']);
  assert.deepEqual(s.state('blocked-authors'), NEEDS('Restore deleted content', 'restore-deleted-content'));
  await s.click('restore-deleted-content');
  assert.equal(s.state('blocked-authors')[1], 'Partly');
  await s.click('archive-discovery');
  for (const id of ROWS) assert.deepEqual(s.state(id), NEEDS('Use the archive', 'archive-discovery'));
  await s.click('archive-discovery');
  await s.click('post-discovery');
  for (const id of ROWS) assert.equal(s.row(id).hidden, true, 'hidden with profile search off, as elsewhere');
  await s.click('post-discovery');
  assert.deepEqual(s.state('blocked-profiles').slice(0, 2), ['shown', 'off amber']);
  for (const id of ROWS) assert.ok(s.row(id).querySelectorAll('.partly-chip').length <= 1);
  const search = s.el('settings-search'),
    type = (value) => {
      search.value = value;
      search.dispatchEvent(new s.p.w.Event('input', { bubbles: true }));
    };
  for (const words of ['anonymous', 'signed-out visitor'].slice(0, 1)) {
    type(words);
    for (const id of ROWS) assert.equal(s.row(id).hidden, false, id);
    for (const id of ['signed-out-overview', 'signed-out-comments'])
      assert.equal(s.row(id).hidden, true, id + ' stays hidden in search');
  }
  type('');
});
test('a save that fails puts Firefox’s switch back, and settings that cannot be read leave it unavailable', async (t) => {
  const s = await partly(t, { ...STORED, archiveDiscovery: true });
  s.p.w.chrome.storage.local.set = async () => {
    throw Error('x');
  };
  await s.click('blocked-profiles');
  assert.equal(s.state('blocked-profiles')[1], 'on amber');
  const broken = popup(t, { openTab: 'settings', firefox: true, storageFailure: true });
  await settle();
  for (const id of ROWS) {
    const c = broken.w.document.getElementById(id);
    assert.deepEqual([c.disabled, c.classList.contains('is-unavailable'), c.hidden], [true, true, false]);
  }
});
test('another browser without signed-out frames is not called Firefox, and Chrome shows none of this', async (t) => {
  const other = popup(t, {
    openTab: 'settings',
    signedOut: false,
    settings: { 'rt-settings-v1': { archiveDiscovery: true } }
  });
  await settle();
  assert.match(
    other.w.document.getElementById('signed-out-search').closest('.setting-row').querySelector('.partly-chip')
      .title,
    /^In this browser/
  );
  const chrome = popup(t, {
    openTab: 'settings',
    settings: { 'rt-settings-v1': { archiveDiscovery: true } }
  });
  await settle();
  assert.equal(chrome.w.document.querySelector('.unsupported-note,.partly-chip,.is-partial'), null);
  for (const id of ROWS) {
    const c = chrome.w.document.getElementById(id);
    assert.deepEqual(
      [c.disabled, c.hidden, c.closest('.setting-row').querySelector('.setting-copy>p').hidden],
      [false, false, false]
    );
  }
});
test('signed-out comment search is off by default, and each profile tab has its own choice', async (t) => {
  const p = popup(t, { openTab: 'settings', tabs: redditTab });
  await settle();
  const doc = p.w.document,
    el = (id) => doc.getElementById(id),
    row = (id) => el(id).closest('.setting-row'),
    tabs = ['signed-out-overview', 'signed-out-comments'];
  assert.deepEqual(
    [el('signed-out-search').checked, el('blocked-profiles').checked, el('blocked-authors').checked],
    [false, true, true]
  );
  assert.equal(doc.querySelector('.unsupported-note'), null);
  for (const id of tabs) {
    assert.equal(row(id).hidden, true);
    assert.equal(el(id).checked, true);
  }
  el('signed-out-search').click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].signedOutSearch, true);
  for (const id of tabs) assert.equal(row(id).hidden, false);
  el('signed-out-overview').click();
  await settle();
  assert.deepEqual(
    [p.state['rt-settings-v1'].signedOutOverview, p.state['rt-settings-v1'].signedOutComments],
    [false, true]
  );
  el('blocked-authors').click();
  await settle();
  assert.deepEqual(
    [p.state['rt-settings-v1'].blockedAuthors, p.state['rt-settings-v1'].blockedProfiles],
    [false, true]
  );
  el('signed-out-search').click();
  await settle();
  for (const id of tabs) assert.equal(row(id).hidden, true);
  assert.equal(p.state['rt-settings-v1'].signedOutOverview, false, 'the tab choices are kept');
  const kept = popup(t, {
    openTab: 'settings',
    tabs: redditTab,
    settings: { 'rt-settings-v1': { signedOutSearch: true } }
  });
  await settle();
  assert.equal(kept.w.document.getElementById('signed-out-search').checked, true, 'a stored choice is kept');
  const alone = popup(t, {
    openTab: 'settings',
    tabs: redditTab,
    model: false,
    settings: { 'rt-settings-v1': { blockedProfiles: false } }
  });
  await settle();
  assert.deepEqual(
    ['signed-out-search', 'signed-out-overview', 'signed-out-comments', 'blocked-authors'].map(
      (id) => alone.w.document.getElementById(id).checked
    ),
    [false, true, true, false],
    'the popup’s own defaults agree'
  );
});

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
test('Settings search finds the Mute rules form and opens it, by its own words, whether muting is on or off', async (t) => {
  for (const contentMuting of [true, false]) {
    const p = popup(t, {
      openTab: 'settings',
      tabs: redditTab,
      settings: { 'rt-settings-v1': { contentMuting } }
    });
    await settle();
    const doc = p.w.document,
      search = doc.getElementById('settings-search'),
      drawer = doc.getElementById('mute-rules-drawer').closest('.drawer-section'),
      toggle = doc.getElementById('mute-rules-toggle');
    const type = (value) => {
      search.value = value;
      search.dispatchEvent(new p.w.Event('input', { bubbles: true }));
    };
    for (const words of ['mute', 'match style', 'whole word', 'regex', 'post flair', 'duration']) {
      type(words);
      assert.equal(drawer.hidden, false, words);
      assert.equal(toggle.getAttribute('aria-expanded'), 'true', words);
      assert.equal(drawer.closest('.card').hidden, false, words);
      assert.equal(drawer.querySelector('.drawer-inner').hasAttribute('inert'), false);
    }
    type('threadlines');
    assert.equal(drawer.hidden, true);
    type('');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false', 'as it was before the search');
  }
});
test('Settings search: a result leaves the search and goes to its place; its own switch still only switches', async (t) => {
  const p = popup(t, {
    openTab: 'settings',
    tabs: redditTab,
    settings: { 'rt-settings-v1': { contentMuting: true, unreadComments: false } }
  });
  await settle();
  const doc = p.w.document,
    el = (id) => doc.getElementById(id),
    search = el('settings-search'),
    row = (id) => el(id).closest('.setting-row'),
    scrolled = [];
  p.w.Element.prototype.scrollIntoView = function () {
    scrolled.push(this);
  };
  const type = (value) => {
      search.value = value;
      search.dispatchEvent(new p.w.Event('input', { bubbles: true }));
    },
    click = (node) => node.dispatchEvent(new p.w.MouseEvent('click', { bubbles: true, cancelable: true }));
  type('back to top');
  assert.match(el('settings-search-status').textContent, /Select one to go to it/);
  const before = el('back-to-top').checked;
  click(doc.querySelector('label[for="back-to-top"]'));
  await settle();
  assert.equal(el('back-to-top').checked, before, 'the name is the way there, not the switch');
  assert.deepEqual(
    [search.value, scrolled.at(-1), doc.activeElement.id, row('collapse-automod').hidden],
    ['', row('back-to-top'), 'back-to-top', false]
  );
  type('back to top');
  el('back-to-top').click();
  await settle();
  assert.equal(el('back-to-top').checked, !before);
  assert.equal(search.value, 'back to top', 'switching keeps the search');
  // Inside a drawer: it opens, and stays open.
  type('long comment threads');
  click(row('smooth-comments').querySelector('p'));
  assert.equal(el('smooth-surfaces-toggle').getAttribute('aria-expanded'), 'true');
  assert.equal(scrolled.at(-1), row('smooth-comments'));
  // Hidden by the setting it belongs to: that setting.
  type('highlight style');
  click(row('unread-theme').querySelector('p'));
  assert.equal(scrolled.at(-1), row('unread-comments'));
  // The Mute rules form, by its heading or Enter.
  type('match style');
  el('mute-rules-toggle').click();
  assert.equal(search.value, '');
  assert.equal(el('mute-rules-toggle').getAttribute('aria-expanded'), 'true');
  assert.equal(scrolled.at(-1), el('mute-rules-drawer').closest('.drawer-section'));
  el('mute-rules-toggle').click();
  assert.equal(
    el('mute-rules-toggle').getAttribute('aria-expanded'),
    'false',
    'without a search it opens and closes as always'
  );
  type('raffles');
  search.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.equal(scrolled.at(-1), row('raffles'));
  assert.equal(search.value, '');
  const n = scrolled.length;
  type('zzzz');
  search.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.equal(scrolled.length, n);
  assert.equal(search.value, 'zzzz');
  type('');
  click(row('raffles').querySelector('p'));
  assert.equal(scrolled.length, n, 'outside a search a row is just a row');
});
test('Accent visited posts is the first choice and the default, with its colour under it; a stored choice is kept', async (t) => {
  const p = popup(t, { openTab: 'settings', settings: { 'rt-settings-v1': { unreadComments: true } } });
  await settle();
  const doc = p.w.document,
    button = doc.getElementById('unread-dim-visited'),
    menu = doc.getElementById('unread-dim-visited-menu'),
    values = [...menu.querySelectorAll('button')].map((b) => b.dataset.value);
  assert.deepEqual(values, ['visited', 'accent', 'dim', 'both', 'off']);
  assert.equal(button.textContent.trim(), 'Accent visited');
  assert.equal(menu.querySelector('[aria-checked="true"]').dataset.value, 'visited');
  const colour = doc.getElementById('unread-unvisited-theme').closest('.setting-row');
  assert.equal(colour.classList.contains('is-inactive'), false);
  button.click();
  menu.querySelector('[data-value="dim"]').click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].unreadDimVisited, 'dim');
  assert.ok(colour.hidden || colour.classList.contains('is-inactive'));
  const kept = popup(t, {
    openTab: 'settings',
    settings: { 'rt-settings-v1': { unreadComments: true, unreadDimVisited: 'off' } }
  });
  await settle();
  assert.equal(kept.w.document.getElementById('unread-dim-visited').textContent.trim(), 'Off');
});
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
test('every setting that covers several regions uses the same Choose surfaces list, closed, under its setting', async (t) => {
  const p = popup(t, { openTab: 'settings', touch: true, settings: { 'rt-settings-v1': everything } });
  await settle();
  const doc = p.w.document,
    el = (id) => doc.getElementById(id);
  const drawers = [...doc.querySelectorAll('.drawer-section[data-surfaces]:not([data-sites])')];
  // The reverse search sites are the same list under another name.
  assert.equal(doc.querySelector('[data-sites] .drawer-title').firstChild.textContent.trim(), 'Choose sites');
  assert.equal(doc.querySelectorAll('[data-sites] .setting-row .switch').length, 12);
  assert.deepEqual(
    drawers.map((d) => d.querySelector('.drawer-body').id).sort(),
    [...Object.keys(SURFACES), 'nav'].map((n) => n + '-surfaces').sort()
  );
  const shape = (drawer) =>
    [
      ...drawer.querySelectorAll(
        '.drawer-toggle,.drawer-copy,.drawer-title,.drawer-title>.badge,.drawer-subtitle,.drawer-chevron,.drawer-body>.drawer-inner'
      )
    ]
      .map((n) => n.getAttribute('class'))
      .join(' ');
  for (const drawer of drawers) {
    const body = drawer.querySelector('.drawer-body'),
      name = body.id.replace('-surfaces', '');
    assert.equal(shape(drawer), shape(drawers[0]), name);
    assert.equal(drawer.querySelector('.drawer-title').firstChild.textContent.trim(), 'Choose surfaces');
    assert.equal(drawer.hidden, false, name);
    assert.equal(el(name + '-surfaces-toggle').getAttribute('aria-expanded'), 'false');
    assert.ok(body.querySelector('.drawer-inner').hasAttribute('inert'));
    assert.equal(
      el(name + '-surfaces-badge').textContent,
      name === 'nav' ? 'Default' : SURFACES[name][1],
      name
    );
    for (const row of body.querySelectorAll('.setting-row')) {
      assert.equal(row.querySelector('.tile'), null);
      assert.ok(row.querySelector('label') && row.querySelector('.setting-copy>p').textContent, name);
    }
    el(name + '-surfaces-toggle').click();
    assert.equal(body.dataset.open, 'true');
    assert.equal(body.querySelector('.drawer-inner').hasAttribute('inert'), false);
  }
  // The same words for the same place, whatever the setting.
  const words = (name) =>
    [...el(name + '-surfaces').querySelectorAll('label')].map((l) => l.firstChild.textContent.trim());
  assert.deepEqual(words('unread-badge'), [
    'Home, Popular & All',
    'Subreddits',
    'Profiles',
    'Search results'
  ]);
  assert.deepEqual(words('unread-mark'), words('unread-badge'));
  assert.deepEqual(words('smooth').slice(0, 4), words('unread-badge'));
  assert.deepEqual(words('mute'), [...words('unread-badge'), 'Comment threads']);
  // No setting offers its regions any other way.
  for (const row of doc.querySelectorAll('#panel-settings [data-setting],#panel-settings [data-choice]'))
    if (
      /(Home|Subreddits|Profiles|Search|Community|Overview)$/.test(
        row.dataset.setting || row.dataset.choice
      ) &&
      !/^(visual|reverse|chat|signedOutSearch|blockedProfiles|collapse)/.test(
        row.dataset.setting || row.dataset.choice
      )
    )
      assert.ok(row.closest('.drawer-section[data-surfaces]'), row.id);
});
test('Choose surfaces: a choice is saved and counted, and the list goes with its setting', async (t) => {
  const p = popup(t, { openTab: 'settings', settings: { 'rt-settings-v1': everything } });
  await settle();
  const doc = p.w.document,
    el = (id) => doc.getElementById(id),
    drawer = (name) => el(name + '-surfaces').closest('.drawer-section'),
    kept = () => p.state['rt-settings-v1'];
  el('unread-mark-profiles').click();
  await settle();
  assert.equal(kept().unreadMarkProfiles, true);
  assert.equal(el('unread-mark-surfaces-badge').textContent, '4 of 4 on');
  el('mute-profiles').click();
  await settle();
  assert.equal(kept().muteProfiles, false);
  assert.equal(el('mute-surfaces-badge').textContent, '4 of 5 on');
  el('signed-out-overview').click();
  await settle();
  assert.equal(kept().signedOutOverview, false);
  assert.equal(el('signed-out-surfaces-badge').textContent, '1 of 2 on');
  el('unread-dim-visited-menu').querySelector('[data-value="off"]').click();
  await settle();
  assert.equal(drawer('unread-mark').hidden, true, 'nothing is marked anywhere');
  assert.equal(drawer('unread-badge').hidden, false);
  el('unread-feed-badge').click();
  await settle();
  assert.equal(drawer('unread-badge').hidden, true);
  el('unread-dim-visited-menu').querySelector('[data-value="visited"]').click();
  await settle();
  assert.equal(drawer('unread-mark').hidden, false);
  assert.equal(el('unread-mark-profiles').checked, true, 'choices are kept');
  for (const [name, [parent]] of Object.entries(SURFACES)) {
    if (!el(parent).checked) continue;
    el(parent).click();
    await settle();
    assert.equal(drawer(name).hidden, true, name);
    assert.equal(
      [...el(name + '-surfaces').querySelectorAll('.setting-row')].every((r) => r.hidden),
      true,
      name
    );
  }
  const off = popup(t, { openTab: 'settings', settings: { 'rt-settings-v1': { unreadComments: false } } });
  await settle();
  for (const name of ['unread-badge', 'unread-mark'])
    assert.equal(off.w.document.getElementById(name + '-surfaces').closest('.drawer-section').hidden, true);
  const firefox = popup(t, {
    openTab: 'settings',
    firefox: true,
    settings: { 'rt-settings-v1': everything }
  });
  await settle();
  assert.equal(
    firefox.w.document.getElementById('signed-out-surfaces').closest('.drawer-section').hidden,
    true
  );
});
test('Choose surfaces: the phone navigation bar counts what differs, and search finds and opens any of them', async (t) => {
  const p = popup(t, { openTab: 'settings', touch: true, settings: { 'rt-settings-v1': everything } });
  await settle();
  const doc = p.w.document,
    el = (id) => doc.getElementById(id),
    search = el('settings-search'),
    type = (v) => {
      search.value = v;
      search.dispatchEvent(new p.w.Event('input', { bubbles: true }));
    };
  el('nav-profile-menu').querySelector('[data-value="hidden"]').click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].navProfile, 'hidden');
  assert.equal(el('nav-surfaces-badge').textContent, '1 changed');
  type('profiles');
  for (const name of ['unread-mark', 'unread-badge', 'mute', 'smooth', 'nav']) {
    assert.equal(el(name + '-surfaces').closest('.drawer-section').hidden, false, name);
    assert.equal(el(name + '-surfaces-toggle').getAttribute('aria-expanded'), 'true', name);
  }
  const heading = [...doc.querySelectorAll('.sub-heading')].find((s) => s.textContent === 'Navigation bar');
  assert.equal(heading.hidden, false);
  type('threadlines');
  assert.equal(heading.hidden, true);
  type('');
  for (const name of ['unread-mark', 'nav'])
    assert.equal(el(name + '-surfaces-toggle').getAttribute('aria-expanded'), 'false', name);
});
test('Data tab groups everything that is kept by account: chats, thread visits, viewed posts and removal checks', async (t) => {
  const p = popup(t, {
    openTab: 'data',
    sendMessage: dataReplies({
      chats: () => ({
        stats: { messages: 1200, rooms: 12, approxBytes: 2097152 },
        list: [{ owner: CHAT_A, name: 'alice', stats: { messages: 1200, rooms: 12, approxBytes: 2097152 } }]
      }),
      threads: () => ({ posts: 124, byOwner: { t2_alice: 120, t2_bob: 1, anon: 3 } }),
      views: () => ({ accounts: { t2_bob: 84 } }),
      checks: () => ({
        accounts: { t2_bob: { username: 'bob', items: 1 }, t2_zed: { username: '', items: 0 } }
      }),
      saved: () => ({
        accounts: [
          { owner: 't2_bob', username: 'bob', avatar: '', current: true },
          { owner: 't2_new', username: 'nothing_kept' }
        ]
      })
    })
  });
  await settle();
  await settle();
  const doc = p.w.document;
  assert.deepEqual(
    groups(doc),
    [
      [
        'u/bob',
        'true',
        [
          'threads: 1 post with visit times and comment counts',
          'views: 84 posts in your longer History',
          'checks: 1 post or comment checked',
          'all: For this account only'
        ]
      ],
      [
        'u/alice',
        'false',
        [
          'chats: 1,200 messages · 12 chats · 2.0 MB',
          'threads: 120 posts with visit times and comment counts',
          'all: For this account only'
        ]
      ],
      ['Signed out', 'false', ['threads: 3 posts with visit times and comment counts']]
    ],
    'the signed-in account first and open, signed out last; accounts with nothing are left out'
  );
  assert.equal(doc.querySelector('#data-accounts .badge').textContent, 'Signed in');
  assert.equal(doc.getElementById('thread-visits-stats').textContent, '124 posts · kept 30 days');
  assert.equal(doc.getElementById('viewed-posts-stats').textContent, '84 posts in longer History');
  const alice = doc.querySelector('[data-owner="t2_alice"]'),
    toggle = alice.querySelector('.data-toggle');
  assert.equal(alice.querySelector('.data-kinds').hidden, true);
  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(alice.querySelector('#' + toggle.getAttribute('aria-controls')).hidden, false);
});
test('Data tab: each Delete asks once, names one account and one kind, and reports next to it', async (t) => {
  let kept = { t2_alice: 5, anon: 2 },
    chats = [{ owner: CHAT_A, name: 'alice', stats: { messages: 7, rooms: 1, approxBytes: 900 } }];
  const p = popup(t, {
    openTab: 'data',
    sendMessage: dataReplies({
      chats: () => ({ stats: { messages: 7, rooms: 1, approxBytes: 900 }, list: chats }),
      threads: () => ({ posts: 7, byOwner: { ...kept } }),
      clear: (r) => {
        if (r.scope === 'rt-thread-visits') delete kept[r.owner];
        if (r.scope === 'rcs-messages') chats = [];
        return { ok: true };
      }
    })
  });
  await settle();
  await settle();
  const doc = p.w.document,
    status = doc.getElementById('cache-status'),
    clears = () => p.messages.filter((m) => /^clear/.test(m.action)).map((m) => [m.scope, m.owner]),
    button = (owner, kind) =>
      doc.querySelector('[data-owner="' + owner + '"] [data-kind="' + kind + '"] button');
  let remove = button('t2_alice', 'threads');
  assert.equal(remove.getAttribute('aria-label'), 'Delete thread visits for u/alice');
  remove.click();
  assert.deepEqual(clears(), []);
  assert.equal(remove.textContent, 'Delete?');
  assert.match(status.textContent, /Deletes thread visits for u\/alice on this device only/);
  assert.ok(doc.querySelector('[data-owner="t2_alice"]').contains(status));
  doc.body.click();
  assert.equal(remove.textContent, 'Delete');
  assert.equal(status.textContent, '');
  remove.click();
  remove.click();
  await settle();
  await settle();
  assert.deepEqual(clears(), [['rt-thread-visits', 't2_alice']]);
  assert.deepEqual(
    groups(doc).map((g) => g[0]),
    ['u/alice', 'Signed out']
  );
  assert.equal(status.textContent, 'Deleted thread visits for u/alice.');
  assert.ok(doc.querySelector('[data-owner="t2_alice"]').contains(status));
  remove = button('t2_alice', 'chats');
  remove.click();
  remove.click();
  await settle();
  await settle();
  assert.deepEqual(clears().slice(1), [
    ['rcs-messages', CHAT_A],
    ['rcs-directory', CHAT_A]
  ]);
  assert.deepEqual(
    groups(doc).map((g) => g[0]),
    ['Signed out']
  );
  assert.match(status.textContent, /Deleted saved chat data for u\/alice/);
  assert.equal(status.previousElementSibling.id, 'data-accounts', 'kept when the account’s group is gone');
});
test('Data tab: Delete all removes every kind of one account, and a failure says so', async (t) => {
  const p = popup(t, {
    openTab: 'data',
    sendMessage: dataReplies({
      threads: () => ({ posts: 1, byOwner: { t2_a: 1 } }),
      views: () => ({ accounts: { t2_a: 2 } }),
      checks: () => ({ accounts: { t2_a: { username: 'a', items: 3 } } }),
      clear: (r) => ({ ok: r.scope !== 'rt-viewed' })
    })
  });
  await settle();
  await settle();
  const doc = p.w.document,
    all = doc.querySelector('[data-kind="all"] button');
  all.click();
  all.click();
  await settle();
  await settle();
  assert.deepEqual(
    p.messages.filter((m) => /^clear/.test(m.action)).map((m) => [m.scope, m.action, m.owner]),
    [
      ['rt-thread-visits', 'clear', 't2_a'],
      ['rt-viewed', 'clear', 't2_a'],
      ['rt-removal', 'clear-account', 't2_a']
    ]
  );
  assert.match(doc.getElementById('cache-status').textContent, /Could not delete everything saved for u\/a/);
  const empty = popup(t, { openTab: 'data', sendMessage: dataReplies() });
  await settle();
  await settle();
  assert.equal(empty.w.document.getElementById('data-empty').hidden, false);
  assert.equal(empty.w.document.getElementById('thread-visits-stats').textContent, 'None saved');
  const down = popup(t, { openTab: 'data', runtimeFailure: true });
  await settle();
  await settle();
  for (const id of ['message-stats', 'thread-visits-stats', 'viewed-posts-stats'])
    assert.match(down.w.document.getElementById(id).textContent, /unavailable/, id);
});
test('Data tab shows each account’s picture, and its initial when there is none or it cannot load', async (t) => {
  const row = (owner, name, avatar) => ({
      owner,
      name,
      avatar,
      stats: { messages: 1, rooms: 1, approxBytes: 10 }
    }),
    src = 'https://preview.redd.it/snoovatar/avatars/a-headshot.png?width=64&s=x';
  const p = popup(t, {
    openTab: 'data',
    sendMessage: dataReplies({
      chats: () => ({
        list: [
          row('@t2_a:reddit.com', 'alice', src),
          row('@t2_b:reddit.com', 'bob', ''),
          row('@t2_c:reddit.com', '', '')
        ]
      })
    })
  });
  await settle();
  await settle();
  const pictures = [...p.w.document.querySelectorAll('#data-accounts .data-toggle')].map(
      (x) => x.firstElementChild
    ),
    [a, b, c] = pictures,
    toggle = a.parentElement;
  assert.deepEqual(
    pictures.map((x) => [x.tagName, x.className]),
    [
      ['IMG', 'account-avatar'],
      ['SPAN', 'account-avatar'],
      ['SPAN', 'account-avatar']
    ]
  );
  assert.equal(a.src, src);
  assert.equal(a.alt, '');
  assert.equal(a.referrerPolicy || a.getAttribute('referrerpolicy'), 'no-referrer');
  assert.deepEqual([b.textContent, c.textContent], ['b', '?']);
  a.dispatchEvent(new p.w.Event('error'));
  assert.equal(toggle.querySelector('img'), null);
  assert.equal(toggle.firstElementChild.textContent, 'a');
});
test('Data tab: an older reply never replaces a newer one', async (t) => {
  let reply;
  const p = popup(t, {
    openTab: 'data',
    sendMessage: (request) =>
      request.scope === 'rt-viewed' && !reply
        ? new Promise((resolve) => {
            reply = resolve;
          })
        : dataReplies({ threads: () => ({ posts: 1, byOwner: { t2_a: 1 } }) })(request)
  });
  await settle();
  const clear = p.w.document.getElementById('clear-messages');
  clear.click();
  clear.click();
  await settle();
  await settle();
  assert.equal(groups(p.w.document).length, 1);
  reply({ ok: true, accounts: { t2_stale: 9 } });
  await settle();
  await settle();
  assert.deepEqual(
    groups(p.w.document).map((g) => g[0]),
    ['Account t2_a']
  );
});

test('popup Mute rules UI has zero raw selects, uses custom overlay menus, target chips, and community picker', async (t) => {
  const muteModelSrc = fs.readFileSync(path.join(__dirname, '../extension/mute-model.js'), 'utf8');
  const popupMutesSrc = fs.readFileSync(path.join(__dirname, '../extension/popup-mutes.js'), 'utf8');
  let muteStore = { schema: 1, rules: [], allowlistSubreddits: [] };
  let nextId = 1;
  const tabMessages = [];
  const p = popup(t, {
    openTab: 'settings',
    settings: { 'rt-settings-v1': { contentMuting: true } },
    tabs: {
      async query() {
        return [{ id: 9, url: 'https://www.reddit.com/r/pics/' }];
      },
      async sendMessage(tabId, msg) {
        tabMessages.push({ tabId, msg });
        if (msg.scope === 'rt-mutes-page' && msg.action === 'community-suggestions') {
          return {
            ok: true,
            entries: [
              {
                key: 'explainlikeimfive',
                icon: 'https://styles.redditmedia.com/t5_2qh1i/icon.png',
                matched: true
              },
              { key: 'movies', icon: '', matched: false }
            ]
          };
        }
        if (msg.scope === 'rt-mutes-page' && msg.action === 'open-manager') return { ok: true, opened: true };
        return { ok: false };
      }
    },
    sendMessage: (request) => {
      if (request.scope === 'rt-mutes') {
        if (request.action === 'get') return { ok: true, store: muteStore };
        if (request.action === 'add-rule') {
          const rule = { id: 'r' + nextId++, enabled: true, ...request.rule };
          muteStore = { ...muteStore, rules: [rule, ...muteStore.rules] };
          return { ok: true, rule, store: muteStore };
        }
        if (request.action === 'update-rule') {
          muteStore = {
            ...muteStore,
            rules: muteStore.rules.map((r) => (r.id === request.id ? { ...r, ...request.patch } : r))
          };
          return { ok: true, store: muteStore };
        }
        if (request.action === 'remove-rule') {
          muteStore = { ...muteStore, rules: muteStore.rules.filter((r) => r.id !== request.id) };
          return { ok: true, store: muteStore };
        }
      }
      if (request.scope === 'rt-thread-visits' && request.action === 'stats')
        return { ok: true, posts: 3, accounts: 1, byOwner: { anon: 3 } };
      return { ok: true, stats: { messages: 0, rooms: 0, approxBytes: 0 } };
    }
  });
  p.w.eval(withRuntime(muteModelSrc));
  p.w.eval(withRuntime(popupMutesSrc));
  await settle();
  const doc = p.w.document;

  assert.equal(
    doc.querySelectorAll('select').length,
    0,
    'popup.html must have zero raw browser <select> elements'
  );

  // Switch Scope via custom styled menu to "Only in selected communities"
  const scopeBtn = doc.getElementById('mute-scope');
  scopeBtn.click();
  const scopeMenu = doc.getElementById('mute-scope-menu');
  assert.equal(scopeMenu.hidden, false);
  scopeMenu.querySelector('[data-value="onlyOn"]').click();
  assert.equal(scopeMenu.hidden, true);
  assert.equal(doc.getElementById('mute-subs-row').hidden, false);

  // Open Popup Subreddit Picker and verify live suggestions with icon + chip creation
  const pickerBtn = doc.getElementById('mute-subs-picker');
  pickerBtn.click();
  await settle();
  const subsMenu = doc.getElementById('mute-subs-menu');
  assert.equal(subsMenu.hidden, false);
  const eli5Opt = subsMenu.querySelector('[data-sub="explainlikeimfive"]');
  assert.ok(eli5Opt, 'live subreddit suggestion from active Reddit tab renders in picker');
  assert.ok(eli5Opt.querySelector('img.mute-sub-icon'));
  eli5Opt.click();
  assert.match(doc.getElementById('mute-subs-chips').textContent, /r\/explainlikeimfive/);

  // Toggle post text chip on & add keyword rule
  doc.getElementById('mute-target-body').click();
  assert.equal(doc.getElementById('mute-target-body').getAttribute('aria-pressed'), 'true');
  doc.getElementById('mute-pattern').value = 'spoilers';
  doc.getElementById('mute-add-btn').click();
  await settle();
  assert.equal(muteStore.rules.length, 1);
  assert.deepEqual([...muteStore.rules[0].subreddits], ['explainlikeimfive']);
  assert.deepEqual([...muteStore.rules[0].targets], ['title', 'comment', 'body']);

  // Edit rule loads into form & saves cleanly
  doc.querySelector('.mute-rule-edit').click();
  assert.equal(doc.getElementById('mute-add-btn').textContent, 'Save');
  doc.getElementById('mute-pattern').value = 'leaks';
  doc.getElementById('mute-add-btn').click();
  await settle();
  assert.equal(muteStore.rules[0].pattern, 'leaks');
  assert.equal(doc.getElementById('mute-add-btn').textContent, 'Add');

  // Open on Reddit button delegates to active Reddit tab
  doc.getElementById('mute-open-reddit-btn').click();
  await settle();
  assert.ok(tabMessages.some((m) => m.msg.scope === 'rt-mutes-page' && m.msg.action === 'open-manager'));
});

test('own-comment highlight is off by default and the visit limit is stored as a number', async (t) => {
  const p = popup(t, { settings: { 'rt-settings-v1': { unreadComments: true } }, openTab: 'settings' });
  await settle();
  const doc = p.w.document,
    own = doc.getElementById('unread-skip-own'),
    visits = doc.getElementById('unread-visit-limit');
  assert.equal(own.checked, false);
  assert.match(own.labels[0].textContent, /Highlight my own comments/);
  assert.equal(visits.querySelector('[data-choice-value]').textContent, '5 visits');
  own.click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].unreadSkipOwn, false);
  visits.click();
  doc.querySelector('#unread-visit-limit-menu [data-value="15"]').click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].unreadVisitLimit, 15);
  assert.equal(visits.querySelector('[data-choice-value]').textContent, '15 visits');
});

test('thread history can be kept without an age limit', async (t) => {
  const p = popup(t, { settings: { 'rt-settings-v1': { unreadComments: true } }, openTab: 'settings' });
  await settle();
  const doc = p.w.document,
    choice = doc.getElementById('unread-retention-days');
  assert.equal(choice.querySelector('[data-choice-value]').textContent, '30 days');
  choice.click();
  doc.querySelector('#unread-retention-days-menu [data-value="-1"]').click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].unreadRetentionDays, -1);
  assert.equal(choice.querySelector('[data-choice-value]').textContent, 'Unlimited');
});
