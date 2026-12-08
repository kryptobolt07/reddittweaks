const test = require('node:test');
const assert = require('node:assert/strict');
const { settle, popup, embedAccess, partly } = require('../helpers/tweaks-popup.cjs');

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
  const p = popup(t, { openTab: 'settings', embedAccess: access.api, clock: true });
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
  await p.clock.tickAsync(1050);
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
