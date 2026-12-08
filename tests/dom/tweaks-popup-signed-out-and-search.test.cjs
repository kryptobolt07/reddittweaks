const test = require('node:test');
const assert = require('node:assert/strict');
const { settle, popup, redditTab, partly, NEEDS, ROWS, STORED } = require('../helpers/tweaks-popup.cjs');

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
