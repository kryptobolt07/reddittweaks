const test = require('node:test');
const assert = require('node:assert/strict');
const {
  settle,
  popup,
  embedAccess,
  redditTab,
  firefoxPopup,
  partly,
  NEEDS,
  ROWS,
  STORED
} = require('../helpers/tweaks-popup.cjs');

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
    clock: true,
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
  await p.clock.tickAsync(1050);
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
