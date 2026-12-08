const { compactCss } = require('../helpers/css.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { script, settle, popup, contrast, redditTab } = require('../helpers/tweaks-popup.cjs');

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

test('popup colors meet WCAG AA contrast minimums in both light and dark modes, and forced-colors keeps controls visible', () => {
  const css = compactCss(fs.readFileSync(path.join(__dirname, '../../extension/popup.css'), 'utf8'));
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
  // structural: forced-colors media is not evaluated by jsdom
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
    '9 of 51 active',
    'desktop fresh count excludes Mobile Web card, includes blockedProfiles and chatSearch'
  );
  doc.getElementById('manage-features').click();
  assert.equal(doc.getElementById('panel-settings').hidden, false);
  const count = (id) => doc.querySelector('[aria-labelledby="' + id + '"] .group-count').textContent;
  assert.equal(count('feeds-heading'), '4 of 8 on');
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
  assert.equal(doc.getElementById('feature-summary').textContent, '9 of 51 active');

  // Overriding mediaClickAction counts (+1) and reveals clickAudio; changing clickAudio does NOT add to counts.
  const clickAudioRow = doc.getElementById('click-audio').closest('.setting-row');
  assert.equal(clickAudioRow.hidden, true, 'clickAudio hidden when mediaClickAction is Default');
  doc.getElementById('media-click-action').click();
  doc.querySelector('#media-click-action-menu [data-value="inline"]').click();
  await settle();
  assert.equal(clickAudioRow.hidden, false);
  assert.equal(count('videos-heading'), '1 of 13 active');
  assert.equal(doc.getElementById('feature-summary').textContent, '10 of 51 active');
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
  assert.equal(doc.getElementById('feature-summary').textContent, '12 of 51 active');

  // Touch device counts Mobile Web card (+1 of +8: two switches and six navigation bar choices at their defaults).
  const mob = popup(t, { tabs: redditTab, touch: true });
  await settle();
  assert.equal(mob.w.document.getElementById('feature-summary').textContent, '9 of 58 active');
  assert.equal(
    mob.w.document.querySelector('[aria-labelledby="mobile-heading"] .group-count').textContent,
    '1 of 8 on'
  );
});

test('a fresh install (nothing mirrored yet) enables every setting, the Loading bar choice included', async (t) => {
  // 0.73.1-0.73.3 stopped here in Firefox: requestAnimationFrame called as env.frame() threw before settings enabled.
  const p = popup(t, { tabs: redditTab });
  await settle();
  const doc = p.w.document;
  const usable = [...doc.querySelectorAll('[data-setting], [data-choice]')].filter(
    (control) =>
      !control.classList.contains('is-unavailable') &&
      !control.closest('[data-requires], [data-requires-choice], [data-device]')
  );
  assert.ok(usable.length > 20, String(usable.length));
  assert.deepEqual(
    usable.filter((control) => control.disabled).map((control) => control.id),
    []
  );
  const loadingBar = doc.getElementById('loading-bar');
  assert.equal(loadingBar.disabled, false);
  assert.equal(loadingBar.textContent.trim(), 'On');
  p.paint();
  p.paint();
  assert.equal(doc.documentElement.classList.contains('rt-settling'), false, 'settles after two frames');
});
