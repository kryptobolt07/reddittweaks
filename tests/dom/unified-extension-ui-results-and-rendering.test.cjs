const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { settle, setup } = require('../helpers/unified-extension-ui.cjs');

test('rendered message heights replace estimates without losing the scroll anchor or cached rows', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control;
  await p.search('coffee');
  const before = c.items.filter((item) => item.kind === 'message');
  assert.ok(before.length > 1);
  const target = before[1],
    row = p.find('[data-key="' + target.key + '"]');
  const nodes = c.items.filter((item) => item.kind === 'message');
  for (const item of nodes) {
    const node = p.find('[data-key="' + item.key + '"]');
    node.getBoundingClientRect = () => ({ height: item.key === target.key ? 94 : 64 });
  }
  const oldTop = target.offset + 8;
  c.results.scrollTop = oldTop;
  c.renderedWindow = '';
  c.renderWindow();
  const updated = c.items.find((item) => item.key === target.key);
  assert.equal(updated.height, 94);
  assert.equal(c.items.find((item) => item.key === nodes[0].key).height, 64);
  assert.equal(
    c.results.scrollTop,
    updated.offset + 8,
    'height changes above the viewport preserve its content anchor'
  );
  assert.equal(p.find('[data-key="' + target.key + '"]'), row, 'measurement reuses mounted rows');
  const total = c.items.reduce((sum, item) => sum + item.height, 0);
  assert.equal(c.totalHeight, total);
  c.makeItems();
  assert.equal(
    c.items.find((item) => item.key === target.key).height,
    94,
    'unchanged results reuse measured heights'
  );
  row.getBoundingClientRect = () => {
    throw Error('cached row should not be measured again');
  };
  c.active = target.key;
  c.navigating = true;
  c.results.scrollTop = 0;
  c.renderedWindow = '';
  c.renderWindow();
  assert.equal(c.results.scrollTop, 0, 'manual scroll is not pulled back to the keyboard cursor');
  c.container.getBoundingClientRect = () => ({ width: 240, bottom: 700 });
  c.updateLayout();
  assert.equal(c.messageHeights.size, 0, 'width changes invalidate wrapping measurements');
});

test('Escape closes search chrome from the field or opened results and reopening retains the query', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control;
  await p.search('coffee from:me ');
  c.input.focus();
  await p.click('.message-open');
  const row = p.find('.message-open');
  row.focus();
  await p.key('Escape', row);
  assert.equal(c.panel.hidden, true);
  assert.equal(c.scopeBar.hidden, true);
  assert.equal(c.chips.hidden, true);
  assert.equal(c.input.value.trim(), 'coffee');
  assert.equal(c.queryState.filters.length, 1);
  c.sync();
  p.emit({ owner: c.owner });
  await p.tick(750);
  assert.equal(c.panel.hidden, true);
  assert.equal(c.scopeBar.hidden, true);
  c.input.focus();
  await settle();
  assert.equal(c.panel.hidden, false);
  assert.equal(c.scopeBar.hidden, false);
  assert.equal(c.chips.hidden, false);
  await p.click('[data-control="filter"]');
  await p.key('Escape');
  assert.equal(c.popover.hidden, true);
  assert.equal(c.panel.hidden, false);
  assert.equal(c.scopeBar.hidden, false);
  c.input.focus();
  await settle();
  c.datePicker.show();
  await p.key('Escape');
  assert.equal(c.datePicker.open, false);
  assert.equal(c.scopeBar.hidden, true);
});

test('native responsive metrics update both result kinds and invalidate only changed measurements', async (t) => {
  const p = await setup(t, { scope: 'people' }),
    c = p.control;
  await p.search('alex');
  let metrics = {
    '--rcs-row-title-font': '400 14px/20px TestSans',
    '--rcs-row-preview-font': '400 14px/20px TestSans',
    '--rcs-row-time-font': '400 11px/16px TestSans',
    '--rcs-row-min-height': '60px',
    '--rcs-row-avatar-size': '32px'
  };
  c.adapter = { ...c.adapter, chatListMetrics: () => metrics };
  c.updateLayout(true);
  c.render();
  assert.equal(c.host.style.getPropertyValue('--rcs-row-title-font'), metrics['--rcs-row-title-font']);
  assert.equal(c.items.find((item) => item.kind === 'chat').height, 60);
  c.messageHeights.set('retained', 80);
  c.updateLayout(true);
  assert.equal(c.messageHeights.size, 1, 'identical native styles retain measurement cache');
  metrics = {
    ...metrics,
    '--rcs-row-title-font': '400 18px/24px TestSans',
    '--rcs-row-preview-font': '400 18px/24px TestSans',
    '--rcs-row-min-height': '72px'
  };
  c.updateLayout(true);
  c.render();
  assert.equal(c.messageHeights.size, 0);
  assert.equal(c.items.find((item) => item.kind === 'chat').height, 72);
  await p.click('[data-scope="messages"]');
  await p.search('coffee');
  assert.equal(c.host.style.getPropertyValue('--rcs-row-preview-font'), metrics['--rcs-row-preview-font']);
  assert.ok(p.find('.message-name.row-title'));
  assert.ok(p.find('.message-heading.row-top'));
  assert.ok(
    p.requests.every((item) => item.method === 'directory'),
    'appearance syncing makes no server calls'
  );
});

test('late fonts and root theme changes re-read native row metrics, and only a size change discards measured heights', async (t) => {
  const p = await setup(t, { scope: 'people', nativeFonts: true }),
    c = p.control;
  await p.search('alex');
  const requests = p.requests.length,
    searches = p.searches.length;
  let metrics = {
    '--rcs-row-title-font': '400 14px/20px TestSans',
    '--rcs-row-title-color': 'rgb(0, 0, 0)',
    '--rcs-row-min-height': '60px'
  };
  c.adapter = { ...c.adapter, chatListMetrics: () => metrics };
  c.updateLayout(true);
  // Opening a room loads fonts: with Reddit's styling unchanged, the measured heights stay (they used to be wiped).
  c.messageHeights.set('old-font', 88);
  p.w.document.fonts.dispatchEvent(new p.w.Event('loadingdone'));
  await settle();
  assert.equal(c.messageHeights.size, 1, 'unchanged styling keeps heights');
  metrics = { ...metrics, '--rcs-row-title-color': 'rgb(40, 40, 40)' };
  p.w.document.body.classList.add('synthetic-theme');
  await settle();
  assert.equal(c.messageHeights.size, 1, 'a colour change keeps heights');
  assert.equal(c.host.style.getPropertyValue('--rcs-row-title-color'), 'rgb(40, 40, 40)', 'but is applied');
  metrics = { ...metrics, '--rcs-row-title-font': '400 18px/24px TestSans' };
  p.w.document.fonts.dispatchEvent(new p.w.Event('loadingdone'));
  await settle();
  assert.equal(c.messageHeights.size, 0, 'a size change discards them');
  assert.equal(p.requests.length, requests);
  assert.equal(p.searches.length, searches);
  assert.equal(c.input.value, 'alex');
});

test('discarded row heights keep the result on screen where it was', async (t) => {
  const p = await setup(t, { large: true }),
    c = p.control;
  await p.search('coffee');
  assert.ok(c.items.length >= 8, 'enough rows to scroll: ' + c.items.length);
  let metrics = { '--rcs-row-title-font': '400 14px/20px TestSans', '--rcs-row-min-height': '60px' };
  c.adapter = { ...c.adapter, chatListMetrics: () => metrics };
  c.updateLayout(true);
  // Rows above the target were measured taller than their estimates; clearing that makes them shorter again.
  const key = c.items[Math.floor(c.items.length / 2)].key;
  for (const item of c.items.slice(0, Math.floor(c.items.length / 2)))
    if (item.kind === 'message') c.messageHeights.set(item.renderKey, item.height + 120);
  c.itemsStamp = '';
  c.makeItems();
  const target = c.items.find((item) => item.key === key);
  c.renderWindow(false, target.offset + 5);
  const before = c.captureViewport();
  metrics = { ...metrics, '--rcs-row-min-height': '72px' };
  c.updateLayout(true);
  const after = c.captureViewport();
  assert.equal(after.key, before.key, 'same row at the top');
  assert.equal(after.within, before.within, 'at the same offset');
});

test('suspended mobile search retains filters, paged results and return viewport through catch-up', async (t) => {
  const p = await setup(t, { scope: 'messages', large: true }),
    c = p.control;
  await p.search('coffee from:me ');
  await c.searchSaved(true);
  await settle();
  assert.equal(c.savedHits.length, 150);
  const wanted = c.savedHits.length,
    anchor = c.items.filter((item) => item.kind === 'message')[110];
  assert.ok(anchor);
  c.results.scrollTop = anchor.offset + 5;
  c.lastScrollTop = c.results.scrollTop;
  c.returnViewport = c.captureViewport();
  const scope = c.scope,
    query = c.input.value,
    filters = JSON.stringify(c.queryState.filters),
    calendar = c.datePicker.applied;
  c.results.dispatchEvent(new p.w.Event('scroll'));
  assert.ok(c.scrollFrame);
  c.suspend();
  assert.equal(c.scrollFrame, 0);
  assert.equal(c.items.length, 0);
  assert.equal(c.rowCache.size, 0);
  assert.equal(c.results.childElementCount, 0);
  c.results.dispatchEvent(new p.w.Event('scroll'));
  assert.equal(c.scrollFrame, 0);
  p.emit({ owner: c.owner });
  await p.tick(750);
  const searches = p.searches.length;
  assert.equal(c.suspended, true);
  c.resume(p.fixture.nav);
  await settle();
  assert.equal(c.scope, scope);
  assert.equal(c.input.value, query);
  assert.equal(JSON.stringify(c.queryState.filters), filters);
  assert.equal(c.datePicker.applied, calendar);
  assert.equal(c.savedHits.length, wanted, 'refresh retains all previously loaded result pages');
  const restored = c.items.find((item) => item.key === anchor.key);
  assert.equal(c.results.scrollTop, restored.offset + 5);
  assert.ok(
    p.searches.length <= searches + 2,
    'two local pages refresh once, without an extra directory build'
  );
  assert.equal(p.requests.filter((item) => item.method === 'directory').length, 1);
  let scrollLoads = 0;
  c.checkScrollLoad = () => {
    scrollLoads++;
  };
  c.results.dispatchEvent(new p.w.Event('scroll'));
  await p.tick(0);
  assert.equal(scrollLoads, 1, 'scrolling schedules work again after resume');
});

test('search waits for native header readiness before revealing and restoring a mobile viewport', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control;
  await p.search('coffee');
  const mount = c.adapter.mountPoint;
  let ready = false;
  c.adapter = { ...c.adapter, mountPoint: (...args) => ({ ...mount(...args), ready }) };
  c.results.scrollTop = 19;
  c.returnViewport = c.captureViewport();
  c.suspend();
  c.resume(p.fixture.nav);
  assert.equal(c.host.hidden, true);
  assert.ok(c.pendingResumeViewport);
  assert.match(
    c.shadow.querySelector('style').textContent,
    /:host\(\[hidden\]\)\s*\{\s*display:none\s*!important/
  );
  const parent = c.host.parentNode,
    previous = c.host.previousElementSibling;
  ready = true;
  c.sync();
  assert.equal(c.host.hidden, false);
  assert.equal(c.pendingResumeViewport, null);
  assert.equal(c.host.parentNode, parent);
  assert.equal(c.host.previousElementSibling, previous);
  assert.equal(c.results.scrollTop, 19);
});

test('refresh shows local query activity and import progress without extra directory or message reads', async (t) => {
  const p = await setup(t, { deferSearch: true }),
    c = p.control;
  await p.click('[data-scope="messages"]');
  assert.equal(c.refresh.getAttribute('aria-busy'), 'true');
  assert.equal(c.refresh.disabled, true);
  assert.match(c.refresh.title, /Searching saved/);
  p.pending.shift()();
  await settle();
  const searches = p.searches.length,
    requests = p.requests.length;
  p.emit({ owner: c.owner, statusOnly: true, importing: true });
  assert.equal(c.refresh.classList.contains('busy'), true);
  assert.match(c.status.textContent, /Checking cache/);
  assert.match(c.refresh.title, /Checking Reddit/);
  await p.tick(1000);
  assert.equal(p.searches.length, searches);
  assert.equal(p.requests.length, requests, 'progress does not build another directory');
  p.emit({ owner: c.owner, statusOnly: true, importing: false });
  assert.equal(c.refresh.getAttribute('aria-busy'), 'false');
  assert.doesNotMatch(c.status.textContent, /Checking cache/);
  c.refresh.click();
  await settle();
  assert.equal(p.searches.length, searches + 1);
  assert.equal(c.refresh.getAttribute('aria-busy'), 'true');
  p.pending.shift()();
  await settle();
  assert.equal(c.refresh.getAttribute('aria-busy'), 'false');
  assert.equal(p.requests.length, requests);
});

test('invalidated context preserves visible matches and asks for a page refresh instead of showing perpetual search', async (t) => {
  const p = await setup(t),
    c = p.control;
  await p.search('coffee');
  await p.click('[data-scope="messages"]');
  const count = c.savedHits.length,
    searches = p.searches.length;
  p.emit({ contextInvalidated: true, error: 'Extension updated. Refresh this Reddit tab to reconnect.' });
  assert.equal(c.savedHits.length, count);
  assert.match(c.status.textContent, /Refresh this Reddit tab/);
  assert.doesNotMatch(c.status.textContent, /Searching/);
  assert.equal(c.refresh.disabled, true);
  assert.equal(c.refresh.getAttribute('aria-busy'), 'false');
  p.emit({ owner: c.owner, changed: true });
  await p.tick(2000);
  c.render();
  await settle();
  assert.equal(p.searches.length, searches);
  assert.equal(c.savedHits.length, count);
});

test('image growth commits track height before restoring a bottom viewport and retains unrelated measurements', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control,
    original = c.messageRow.bind(c);
  c.messageRow = (...args) => {
    const row = original(...args);
    row.getBoundingClientRect = () => ({ height: 70 + (row.querySelector('.media-image')?.height || 0) });
    return row;
  };
  await p.store.ingest({
    owner: '@t2_me:reddit.com',
    roomId: 'alex',
    events: Array.from({ length: 16 }, (_, i) => ({
      event_id: 'anchor-photo-' + i,
      type: 'm.room.message',
      sender: '@t2_me:reddit.com',
      origin_server_ts: 1791433000000 + i * 1000,
      content: { body: 'anchor.jpeg', msgtype: 'm.image', url: 'https://example.invalid/anchor/' + i }
    }))
  });
  Object.defineProperty(c.results, 'clientHeight', { value: 180 });
  await p.search('has:image');
  c.results.scrollTop = c.totalHeight - 180;
  c.renderedWindow = '';
  c.renderWindow();
  // Model browser scroll clamping against the committed DOM track, which JSDOM
  // does not perform. A target beyond the old track must not be assigned early.
  let scroll = c.results.scrollTop;
  const maximum = () =>
    Math.max(
      0,
      [...c.results.children].reduce((sum, node) => sum + (parseFloat(node.style.height) || 0), 0) - 180
    );
  Object.defineProperty(c.results, 'scrollTop', {
    configurable: true,
    get: () => scroll,
    set: (value) => {
      scroll = Math.max(0, Math.min(value, maximum()));
    }
  });
  for (const node of c.results.children) {
    const remove = node.remove.bind(node);
    node.remove = () => {
      remove();
      scroll = Math.min(scroll, maximum());
    };
  }
  const top = scroll,
    anchor = c.items.find((item) => item.offset + item.height > top),
    within = top - anchor.offset;
  const above = c.items
    .filter(
      (item) =>
        item.kind === 'message' &&
        item.offset + item.height <= top &&
        c.results.querySelector('[data-key="' + item.key + '"]')
    )
    .at(-1);
  assert.ok(above);
  const unrelated = c.items.find((item) => item.kind === 'message' && item.key !== above.key);
  const savedHeight = c.messageHeights.get(unrelated.renderKey);
  assert.ok(savedHeight);
  const searches = p.searches.length,
    requests = p.requests.length,
    topSpacer = c.topSpacer,
    bottomSpacer = c.bottomSpacer;
  const decode = async (item) => {
    const image = p.find('[data-key="' + item.key + '"] .media-image');
    Object.defineProperties(image, {
      naturalWidth: { value: 500, configurable: true },
      naturalHeight: { value: 1000, configurable: true }
    });
    image.dispatchEvent(new p.w.Event('load'));
    await p.tick(0);
  };
  await decode(above);
  let current = c.items.find((item) => item.key === anchor.key);
  assert.equal(
    current.offset - scroll,
    -within,
    'the visible row stays at the same screen position near the end'
  );
  assert.equal(scroll, top + 64, 'the offset is applied after the taller track exists');
  assert.equal(
    c.messageHeights.get(unrelated.renderKey),
    savedHeight,
    'one image does not invalidate every image height'
  );
  assert.equal(c.topSpacer, topSpacer);
  assert.equal(c.bottomSpacer, bottomSpacer);
  const beforeCurrent = scroll;
  await decode(current);
  assert.equal(scroll, beforeCurrent, 'the visible image grows downwards without moving its header');
  current = c.items.find((item) => item.key === anchor.key);
  c.results.scrollTop = current.offset;
  c.renderedWindow = '';
  c.renderWindow();
  const beforeBelow = scroll;
  const below = c.items.find((item) => item.kind === 'message' && item.offset >= scroll + 180);
  assert.ok(below);
  await decode(below);
  assert.equal(scroll, beforeBelow, 'an image below the viewport does not pull the viewport down');
  assert.equal(p.searches.length, searches);
  assert.equal(p.requests.length, requests);
});

test('typing does not scan people or rebuild results until debounce, even during native capture and resize work', async (t) => {
  const p = await setup(t, { large: true }),
    c = p.control;
  await p.search('coffee');
  const row = p.find('.message-open'),
    searches = p.searches.length,
    people = c.people.bind(c);
  let scans = 0;
  c.people = (...args) => {
    scans++;
    return people(...args);
  };
  for (const query of ['c', 'co', 'cof', 'coff', 'coffe']) {
    p.type(query);
    assert.equal(c.input.value, query);
    p.emit({ owner: c.owner, statusOnly: true, importing: true });
    p.emit({ owner: c.owner, changed: true });
    c.updateLayout(true);
    c.render();
    await p.tick(30);
  }
  assert.equal(scans, 0);
  assert.equal(p.searches.length, searches);
  assert.ok([...c.rowCache.values()].some((entry) => entry.node.contains(row)));
  assert.ok(c.results.querySelector('.skeleton-list'));
  assert.equal(c.results.querySelector('.message-open'), null);
  assert.equal(c.results.getAttribute('aria-busy'), 'true');
  await p.tick(179 - 30);
  assert.equal(scans, 0);
  await p.tick(1);
  assert.ok(scans > 0);
  assert.equal(p.searches.length, searches + 1);
  assert.equal(p.searches.at(-1).query, 'coffe');
  assert.equal(c.queryPending, false);
});

test('a saved query completing while the user types leaves the input and result DOM alone until debounce', async (t) => {
  const p = await setup(t, { deferSearch: true }),
    c = p.control;
  await p.search('coffee');
  const people = c.people.bind(c);
  let scans = 0;
  c.people = (...args) => {
    scans++;
    return people(...args);
  };
  p.type('unmatched-word');
  const children = [...c.results.children];
  p.pending.shift()();
  await settle();
  assert.equal(scans, 0);
  assert.equal(c.input.value, 'unmatched-word');
  assert.deepEqual([...c.results.children], children);
  await p.tick(180);
  assert.equal(p.searches.at(-1).query, 'unmatched-word');
  p.pending.shift()();
  await settle();
  assert.equal(c.savedTotal, 0);
  assert.match(p.find('.empty-state').textContent, /No messages match/);
});

for (const scope of ['people', 'all', 'messages'])
  test(scope + ' shows a reusable loading placeholder immediately, before debounced filtering', async (t) => {
    const p = await setup(t, { scope }),
      c = p.control;
    await p.search('alex');
    const searches = p.searches.length,
      people = c.people.bind(c);
    let scans = 0;
    c.people = (...args) => {
      scans++;
      return people(...args);
    };
    p.type('co');
    const placeholder = p.find('.skeleton-list');
    assert.equal(c.panel.hidden, false);
    assert.equal(c.results.getAttribute('aria-busy'), 'true');
    assert.equal(scans, 0);
    assert.equal(p.searches.length, searches);
    p.type('cof');
    p.emit({ owner: c.owner, statusOnly: true, importing: true });
    c.render();
    assert.equal(p.find('.skeleton-list'), placeholder);
    assert.equal(scans, 0);
    await p.tick(179);
    assert.equal(p.find('.skeleton-list'), placeholder);
    assert.equal(p.searches.length, searches);
    await p.tick(1);
    assert.equal(c.results.querySelector('.skeleton-list'), null);
    assert.equal(c.results.getAttribute('aria-busy'), 'false');
    assert.ok(scope === 'messages' ? p.searches.length > searches : scans > 0);
    p.type('alex');
    assert.equal(p.find('.skeleton-list'), placeholder);
    await p.key('Escape');
    assert.equal(c.panel.hidden, true);
    await p.tick(200);
    assert.equal(c.panel.hidden, true);
    c.clearQuery();
    await settle();
    assert.equal(c.results.querySelector('.skeleton-list'), null);
  });

test('loading placeholders reuse Reddit shimmer when available, with a reduced-motion fallback', async (t) => {
  const p = await setup(t),
    c = p.control;
  p.w.customElements.define('faceplate-shimmer', class extends p.w.HTMLElement {});
  p.type('coffee');
  assert.equal(p.find('.skeleton-list').querySelectorAll('faceplate-shimmer').length, 21);
  assert.equal(c.results.querySelector('.skeleton-fallback'), null);
  await p.tick(180);
  c.loadingSkeleton = null;
  p.w.matchMedia = () => ({ matches: true });
  p.type('coff');
  assert.equal(c.results.querySelector('faceplate-shimmer'), null);
  assert.equal(p.find('.skeleton-list').querySelectorAll('.skeleton-fallback').length, 21);
});

for (const scope of ['people', 'all', 'messages'])
  test(
    scope + ' Down Arrow enters results from the field and scope tab, including a cached pending draft',
    async (t) => {
      const p = await setup(t, { scope }),
        c = p.control,
        query = scope === 'messages' ? 'coffee' : 'alex';
      await p.search(query);
      c.input.focus();
      p.type(query);
      await p.key('ArrowDown');
      assert.ok(c.active);
      assert.equal(c.shadow.activeElement.closest('[data-key]').dataset.key, c.active);
      assert.equal(c.pendingNavigation || '', '');
      const first = c.active;
      await p.key('ArrowDown', c.shadow.activeElement);
      assert.notEqual(c.active, first);
      assert.equal(c.shadow.activeElement.closest('[data-key]').dataset.key, c.active);
      await p.key('Escape', c.shadow.activeElement);
      assert.equal(c.panel.hidden, true);
      await p.key('ArrowDown');
      assert.equal(c.panel.hidden, false);
      assert.equal(c.shadow.activeElement.closest('[data-key]').dataset.key, c.active);
      c.scopeButtons[scope].focus();
      await p.key('ArrowDown', c.scopeButtons[scope]);
      assert.equal(c.shadow.activeElement.closest('[data-key]').dataset.key, c.active);
      await p.search('nonexistent-phrase');
      p.type('nonexistent-phrase');
      await p.key('ArrowDown');
      assert.equal(c.active, '');
      assert.equal(c.pendingNavigation || '', '');
    }
  );

test('Down Arrow during message loading waits for current matches then focuses the result', async (t) => {
  const p = await setup(t, { scope: 'messages', deferSearch: true }),
    c = p.control;
  c.input.focus();
  p.type('coffee');
  await p.key('ArrowDown');
  assert.equal(c.pendingNavigation, 'ArrowDown');
  assert.equal(c.active, '');
  await p.key('ArrowDown');
  assert.equal(c.active, '');
  while (p.pending.length) {
    p.pending.shift()();
    await settle();
  }
  assert.ok(c.active.startsWith('message:'));
  assert.equal(c.pendingNavigation, '');
  assert.equal(c.shadow.activeElement.closest('[data-key]').dataset.key, c.active);
  assert.equal(c.input.value, 'coffee');
});

test('All and Messages mark unavailable accounts compactly and refresh cached rows when availability changes', async (t) => {
  const p = await setup(t),
    c = p.control;
  await p.search('coffee');
  const chat = p.cache.get('alex');
  p.cache.set('alex', { ...chat, name: 'CoffeeAlex', accountUnavailable: true, historicalName: true });
  c.render();
  assert.equal(p.find('[data-key="chat:alex"] .row-meta').getAttribute('aria-label'), 'Unavailable account');
  let row = p.find('.message-result[data-key^="message:alex:"]');
  assert.ok(row.querySelector('.unavailable-marker'));
  assert.match(row.querySelector('.unavailable-marker').title, /Unavailable account.*Retained identity/);
  assert.match(row.querySelector('button').getAttribute('aria-label'), /Unavailable account/);
  assert.equal(row.querySelectorAll('.row-time').length, 1);
  await p.click('[data-scope="messages"]');
  row = p.find('.message-result[data-key^="message:alex:"]');
  assert.ok(row.querySelector('.unavailable-marker'));
  assert.equal(row.querySelector('.avatar').src, chat.avatar);
  p.cache.set('alex', chat);
  c.render();
  assert.equal(
    p.find('.message-result[data-key^="message:alex:"]').querySelector('.unavailable-marker'),
    null
  );
});

test('an unavailable group sender is identified without marking the whole group unavailable', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control;
  await p.search('coffee');
  const record = c.savedHits.find((record) => !record.authorSelf);
  assert.ok(record);
  p.cache.set(record.roomId, { ...p.cache.get(record.roomId), type: 'group', accountUnavailable: false });
  record.authorUnavailable = true;
  record.authorHistorical = true;
  c.render();
  const row = p.find('[data-key="message:' + record.roomId + ':' + record.id + '"]');
  assert.match(row.querySelector('.unavailable-marker').getAttribute('aria-label'), /Unavailable sender:/);
  assert.doesNotMatch(row.querySelector('.unavailable-marker').title, /Unavailable account/);
  record.authorUnavailable = false;
  c.render();
  assert.equal(
    p
      .find('[data-key="message:' + record.roomId + ':' + record.id + '"]')
      .querySelector('.unavailable-marker'),
    null
  );
});

test('calendar chooser Escape stays inside the picker and does not dismiss global search', async (t) => {
  const p = await setup(t),
    c = p.control;
  await p.search('coffee');
  const searches = p.searches.length;
  await p.click('[data-control="date"]');
  const picker = c.datePicker;
  picker.element.querySelector('.calendar-month').click();
  assert.equal(picker.chooser, 'month');
  await p.key('Escape', picker.element.querySelector('.calendar-option'));
  assert.equal(picker.open, true);
  assert.equal(picker.chooser, '');
  assert.equal(c.searchDismissed, false);
  await p.key('Escape', picker.element.querySelector('.calendar-month'));
  assert.equal(picker.open, false);
  assert.equal(c.searchDismissed, false);
  assert.equal(c.input.value, 'coffee');
  assert.equal(p.searches.length, searches);
});

test('quick dates remain a local draft until Apply and reuse the existing saved-search path', async (t) => {
  const p = await setup(t),
    c = p.control;
  await p.search('coffee');
  await p.click('[data-control="date"]');
  const picker = c.datePicker;
  picker.today = () => '2026-10-14';
  picker.render();
  const searches = p.searches.length,
    requests = p.requests.length;
  assert.equal(picker.element.querySelector('.calendar-quick'), null);
  picker.element.querySelector('[data-preset="Last 7 days"]').click();
  await settle();
  assert.equal(p.searches.length, searches);
  assert.equal(p.requests.length, requests);
  assert.equal(c.dates.from, '');
  assert.equal(c.dates.to, '');
  assert.equal(picker.open, true);
  picker.element.querySelector('.calendar-apply').click();
  await settle();
  assert.equal(c.dates.from, '2026-10-08');
  assert.equal(c.dates.to, '2026-10-14');
  assert.equal(p.searches.length, searches + 1);
  assert.equal(p.requests.length, requests);
  assert.ok(p.find('[aria-label="Remove date filter"]'));
  await p.click('[aria-label="Remove date filter"]');
  assert.equal(c.dates.from, '');
  assert.equal(c.dates.to, '');
  assert.equal(c.input.value, 'coffee');
});

test('a new query discards old mobile return positions but same-query refresh retains the current viewport', async (t) => {
  const p = await setup(t, { scope: 'messages', large: true }),
    c = p.control;
  await p.search('coffee');
  const anchor = c.items.filter((item) => item.kind === 'message')[30];
  c.results.scrollTop = anchor.offset + 7;
  c.lastScrollTop = c.results.scrollTop;
  c.returnViewport = c.captureViewport();
  c.resumeViewport = c.returnViewport;
  c.pendingResumeViewport = c.returnViewport;
  c.active = anchor.key;
  p.type('tomorrow');
  assert.equal(c.results.scrollTop, 0);
  assert.equal(c.lastScrollTop, 0);
  assert.equal(c.active, '');
  assert.equal(c.returnViewport, null);
  assert.equal(c.resumeViewport, null);
  assert.equal(c.pendingResumeViewport, null);
  await p.tick(180);
  assert.equal(c.results.scrollTop, 0);
  c.suspend();
  c.resume();
  assert.equal(c.results.scrollTop, 0);
  c.results.scrollTop = 37;
  c.invalidate();
  await settle();
  assert.equal(c.results.scrollTop, 37, 'same-query refresh does not restart the list');
  c.sort = 'oldest';
  c.invalidate();
  await settle();
  assert.equal(c.results.scrollTop, 0, 'changing sort starts at the new first result');
});

test('background query completion anchors where the user scrolled during the read, without restoring its starting position', async (t) => {
  const p = await setup(t, { scope: 'messages', large: true }),
    c = p.control;
  await p.search('coffee');
  const original = p.w.RCSMessages.search;
  let release;
  p.w.RCSMessages.search = (parameters) =>
    new Promise((resolve) => {
      release = async () => resolve(await original(parameters));
    });
  c.results.scrollTop = 150;
  c.dirty = true;
  const refresh = c.searchSaved();
  assert.ok(release);
  const target = c.items.filter((item) => item.kind === 'message')[40];
  c.results.scrollTop = target.offset + 9;
  c.renderWindow();
  await release();
  await refresh;
  await settle();
  const updated = c.items.find((item) => item.key === target.key);
  assert.equal(c.results.scrollTop, updated.offset + 9);
});

test('scroll events coalesce into one passive-frame update while a saved query is running', async (t) => {
  const p = await setup(t, { scope: 'messages', large: true }),
    c = p.control;
  await p.search('coffee');
  let renders = 0;
  const render = c.renderWindow.bind(c);
  c.renderWindow = (...args) => {
    renders++;
    return render(...args);
  };
  const search = p.w.RCSMessages.search;
  let release;
  p.w.RCSMessages.search = (parameters) =>
    new Promise((resolve) => {
      release = async () => resolve(await search(parameters));
    });
  c.dirty = true;
  const pending = c.searchSaved();
  renders = 0;
  const parameters = c.parameters.bind(c);
  c.parameters = () => {
    throw Error('scroll should not rebuild search filters');
  };
  for (let i = 0; i < 20; i++) {
    c.results.scrollTop = 1000 + i * 10;
    c.results.dispatchEvent(new p.w.Event('scroll'));
  }
  assert.equal(renders, 0);
  await p.tick(0);
  assert.equal(renders, 1);
  assert.equal(c.results.scrollTop, 1190);
  assert.ok(c.shadow.querySelectorAll('.message-result').length < 20);
  c.parameters = parameters;
  await release();
  await pending;
  assert.equal(c.results.scrollTop, 1190);
});

test('global pagination appends quietly without changing the refresh indicator or current viewport', async (t) => {
  const p = await setup(t, { scope: 'messages', large: true }),
    c = p.control;
  await p.search('coffee');
  assert.ok(c.hasMore);
  const original = p.w.RCSMessages.search;
  let release;
  p.w.RCSMessages.search = (parameters) =>
    new Promise((resolve) => {
      release = async () => resolve(await original(parameters));
    });
  c.results.scrollTop = c.totalHeight - 400;
  c.renderWindow();
  const top = c.results.scrollTop,
    count = c.savedHits.length,
    status = c.status.textContent;
  const pending = c.searchSaved(true);
  assert.equal(c.refresh.classList.contains('busy'), false);
  assert.equal(c.status.textContent, status);
  assert.equal(c.shadow.querySelector('.skeleton-list'), null);
  assert.match(c.shadow.querySelector('.load-more').textContent, /Loading more/);
  await release();
  await pending;
  assert.ok(c.savedHits.length > count);
  assert.equal(c.results.scrollTop, top);
  assert.ok(c.shadow.querySelectorAll('.message-result').length < 25);
  c.loading = true;
  c.updateControls();
  assert.doesNotMatch(c.status.textContent, /Checking saved conversations/);
  assert.equal(c.refresh.classList.contains('busy'), false);
});
test('failed saved reads replace the placeholder with a recoverable state and do not loop on native sync', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control,
    original = p.w.RCSMessages.search;
  let calls = 0;
  p.w.RCSMessages.search = async () => {
    calls++;
    throw Error('Reading saved messages took too long. Try Refresh.');
  };
  await p.search('coffee');
  assert.equal(c.searching, false);
  assert.equal(c.shadow.querySelector('.skeleton-list'), null);
  assert.match(p.find('.empty-state').textContent, /Saved search unavailable/);
  assert.equal(calls, 1);
  c.sync();
  c.render();
  await settle();
  assert.equal(calls, 1);
  p.w.RCSMessages.search = original;
  await p.click('.rcs-refresh');
  assert.ok(c.savedHits.length > 0);
  assert.equal(c.searchError, '');
  const row = p.find('.message-result');
  p.emit({ owner: c.owner, statusOnly: true, importing: true, cacheProgress: { loaded: 12, scanned: 20 } });
  assert.equal(p.find('.message-result'), row);
  assert.match(c.status.title, /20 records checked/);
  p.emit({
    owner: c.owner,
    statusOnly: true,
    importing: false,
    cacheError: 'Cache check paused. Try Refresh.'
  });
  assert.equal(p.find('.message-result'), row);
  assert.match(c.status.title, /Cache check paused/);
});

test('filter rows show exact cached counts, selected states and separate chat type/status with instant Reset', async (t) => {
  const p = await setup(t, { scope: 'people' }),
    c = p.control;
  await p.search('alex');
  await p.click('[data-control="filter"]');
  await p.click('[data-value="chatType"]');
  const direct = c.popover.querySelector('[data-value="direct"]');
  assert.equal(direct.disabled, false);
  assert.ok(direct.querySelector('svg'));
  assert.equal(direct.querySelector('.menu-option-count').textContent, '2');
  const groups = c.popover.querySelector('[data-value="groups"]');
  assert.equal(groups.disabled, true);
  assert.match(groups.title, /saved chats/);
  direct.click();
  await settle();
  assert.equal(c.chatType, 'direct');
  assert.equal(c.filter, 'all');
  await p.click('[data-control="filter"]');
  await p.click('[data-value="unread"]');
  assert.equal(c.chatType, 'direct');
  assert.equal(c.filter, 'unread');
  assert.equal(c.controlButtons.filter.dataset.filterCount, '2');
  assert.equal(c.people().length, 1);
  await p.click('[data-control="filter"]');
  await p.click('[data-value="chatType"]');
  assert.equal(c.popover.querySelector('[data-value="direct"]').getAttribute('aria-checked'), 'true');
  await p.key('Escape');
  await p.click('[data-value="status"]');
  assert.equal(c.popover.querySelector('[data-value="unread"]').getAttribute('aria-checked'), 'true');
  assert.match(
    c.popover.querySelector('[data-value="unavailable"]').title,
    /Deleted or suspended.*Does not mean blocked/
  );
  await p.click('[aria-label="Reset filters"]');
  assert.equal(c.chatType, 'all');
  assert.equal(c.filter, 'all');
  assert.equal(c.input.value, 'alex');
  assert.equal(c.popover.hidden, true);
  assert.equal(c.controlButtons.filter.dataset.filterCount, '');
  assert.equal(c.people().length, 2);
});

test('tabs remember their contextual filter/sort choices with badges and reset that memory on account change', async (t) => {
  const p = await setup(t, { scope: 'people' }),
    c = p.control;
  await p.search('alex');
  await p.click('[data-control="filter"]');
  await p.click('[data-value="alphabetical"]');
  assert.equal(c.sort, 'alphabetical');
  await p.click('[data-scope="messages"]');
  assert.equal(c.sort, 'newest');
  assert.equal(c.scopeButtons.people.dataset.filterCount, '1');
  c.sort = 'relevant';
  c.invalidate();
  await settle();
  await p.click('[data-scope="people"]');
  assert.equal(c.sort, 'alphabetical');
  assert.equal(c.scopeButtons.messages.dataset.filterCount, '1');
  await p.click('[data-scope="messages"]');
  assert.equal(c.sort, 'relevant');
  await c.setOwner('@another:reddit.com');
  assert.equal(c.sort, 'newest');
  assert.deepEqual(Object.keys(c.tabStates), []);
});

test('media filter counts exclude the current has selection and Reset preserves draft and calendar dates', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control;
  await p.store.ingest({
    owner: '@t2_me:reddit.com',
    roomId: 'alex',
    events: [
      {
        event_id: 'media-reset-image',
        type: 'm.room.message',
        sender: '@t2_alex:reddit.com',
        origin_server_ts: 1791432000000,
        content: { body: 'media reset', msgtype: 'm.image' }
      },
      {
        event_id: 'media-reset-link',
        type: 'm.room.message',
        sender: '@t2_alex:reddit.com',
        origin_server_ts: 1791432000000,
        content: { body: 'media reset https://example.test', msgtype: 'm.text' }
      }
    ]
  });
  await p.search('media reset');
  await p.click('[data-control="filter"]');
  await p.click('[data-value="contains"]');
  assert.equal(p.find('[data-value="has:image"] .menu-option-count').textContent, '1');
  assert.equal(p.find('[data-value="has:gif"]').disabled, true);
  await p.click('[data-value="has:image"]');
  c.dates.from = '2026-10-01';
  c.invalidate();
  await settle();
  await p.click('[data-control="filter"]');
  await p.click('[data-value="contains"]');
  assert.equal(p.find('[data-value="has:link"] .menu-option-count').textContent, '1');
  assert.equal(c.controlButtons.filter.dataset.filterCount, '1');
  await p.click('[aria-label="Reset filters"]');
  assert.equal(c.input.value, 'media reset');
  assert.equal(c.queryState.filters.length, 0);
  assert.equal(c.dates.from, '2026-10-01');
  assert.equal(c.controlButtons.filter.dataset.filterCount, '');
  assert.equal(c.controlButtons.date.getAttribute('aria-pressed'), 'true');
  assert.ok(
    c.chips
      .querySelector('[aria-label="Remove date filter"]')
      .parentElement.querySelector(':scope > .applied-filter-icon')
  );
  assert.equal(c.savedTotal, 2);
});

test('global filter popover aligns to its trigger rather than the panel center', async (t) => {
  const p = await setup(t),
    c = p.control;
  c.bar.getBoundingClientRect = () => ({ left: 100, right: 500, top: 40, width: 400 });
  c.controlButtons.filter.getBoundingClientRect = () => ({ right: 450, bottom: 78 });
  await p.click('[data-control="filter"]');
  assert.equal(c.popover.style.right, '50px');
  assert.equal(c.popover.style.top, '42px');
  assert.equal(c.popover.style.transform, 'none');
});

test('Groups and Unread compose independently with removable chips and a two-filter badge', async (t) => {
  const p = await setup(t, { scope: 'people' }),
    c = p.control;
  p.cache.set('study-group', {
    id: 'study-group',
    name: 'Study group',
    type: 'group',
    membership: 'join',
    unreadCount: 2
  });
  await p.search('study');
  await p.click('[data-control="filter"]');
  await p.click('[data-value="groups"]');
  await p.click('[data-control="filter"]');
  await p.click('[data-value="unread"]');
  assert.equal(c.chatType, 'groups');
  assert.equal(c.filter, 'unread');
  assert.equal(c.people().length, 1);
  assert.equal(c.controlButtons.filter.dataset.filterCount, '2');
  assert.match(c.chips.textContent, /Groups/);
  assert.match(c.chips.textContent, /Unread/);
  for (const chip of c.chips.querySelectorAll('.filter-chip'))
    assert.equal(chip.querySelector(':scope > .applied-filter-icon').getAttribute('aria-hidden'), 'true');
  await p.click('[aria-label="Remove conversation filter"]');
  assert.equal(c.chatType, 'groups');
  assert.equal(c.filter, 'all');
  assert.equal(c.controlButtons.filter.dataset.filterCount, '1');
  await p.click('[aria-label="Remove chat type filter"]');
  assert.equal(c.chatType, 'all');
  assert.equal(c.controlButtons.filter.dataset.filterCount, '');
});

test('stale media counts stay unknown and selected zero-count options stay removable', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control;
  await p.search('coffee');
  c.savedMediaCounts = { image: 0, gif: 0, link: 0, video: 0, audio: 0, file: 0 };
  c.mediaCountKey = 'previous-query';
  await p.click('[data-control="filter"]');
  await p.click('[data-value="contains"]');
  assert.equal(p.find('[data-value="has:image"]').disabled, false);
  assert.equal(c.popover.querySelector('[data-value="has:image"] .menu-option-count'), null);
  c.closeMenu();
  c.queryState.apply('has', 'image');
  c.mediaCountKey = JSON.stringify(c.parameters());
  await p.click('[data-control="filter"]');
  await p.click('[data-value="contains"]');
  const selected = p.find('[data-value="has:image"]');
  assert.equal(selected.getAttribute('aria-checked'), 'true');
  assert.equal(selected.disabled, false);
  assert.equal(selected.querySelector('.menu-option-count').textContent, '0');
  selected.click();
  assert.equal(c.queryState.filters.length, 0);
});

test('Contains opens a compact same-popover submenu and Back restores the primary choices', async (t) => {
  const p = await setup(t, { scope: 'all' }),
    c = p.control;
  await p.click('[data-control="filter"]');
  assert.ok(c.popover.querySelector('[data-value="contains"]'));
  assert.equal(c.popover.querySelector('[data-value="has:image"]'), null);
  assert.ok(c.popover.querySelector('[data-value="chatType"]'));
  await p.click('[data-value="contains"]');
  assert.equal(c.popover.querySelectorAll('.media-choices [role="menuitemradio"]').length, 4);
  assert.equal(c.popover.querySelector('[data-value="groups"]'), null);
  assert.equal(c.controlButtons.filter.getAttribute('aria-expanded'), 'true');
  await p.click('[aria-label="Back to filters"]');
  assert.ok(c.popover.querySelector('[data-value="chatType"]'));
  assert.equal(c.shadow.activeElement.dataset.value, 'contains');
  await p.key('Escape');
  assert.equal(c.popover.hidden, true);
  assert.equal(c.shadow.activeElement, c.controlButtons.filter);
});
test('People hides dormant message/date tags and Add sender while keeping those selections for Messages', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control;
  c.queryState.apply('from', 'me');
  c.queryState.apply('has', 'image');
  c.dates.from = '2026-10-01';
  c.invalidate();
  await settle();
  await p.click('[data-scope="people"]');
  assert.equal(c.chips.hidden, true);
  assert.equal(c.chips.childElementCount, 0);
  assert.equal(c.controlButtons.filter.dataset.filterCount, '');
  assert.equal(c.controlButtons.date.hidden, true);
  await p.click('[data-scope="messages"]');
  assert.equal(c.chips.hidden, false);
  assert.equal(c.queryState.filters.length, 2);
  assert.equal(c.dates.from, '2026-10-01');
  assert.ok(c.chips.querySelector('[aria-label="Add sender"]'));
  assert.equal(c.controlButtons.filter.dataset.filterCount, '2');
  assert.equal(c.controlButtons.date.getAttribute('aria-pressed'), 'true');
});
test('global filter categories open separate option views and Escape returns focus to their main row', async (t) => {
  const p = await setup(t, { scope: 'all' }),
    c = p.control;
  await p.search('coffee');
  await p.click('[data-control="filter"]');
  assert.deepEqual(
    [...c.popover.querySelectorAll('.operator-option')].map((el) => el.dataset.value),
    ['from:', 'contains', 'chatType', 'status', 'sort', 'tips']
  );
  assert.equal(c.popover.querySelector('[role="menuitemradio"]'), null);
  for (const section of ['contains', 'chatType', 'status', 'sort']) {
    await p.click('[data-value="' + section + '"]');
    assert.equal(c.filterSection, section);
    assert.ok(c.popover.querySelector('[role="menuitemradio"]'));
    assert.equal(c.popover.querySelector('[data-value="contains"]'), null);
    const option = c.popover.querySelector('[role="menuitemradio"]');
    option.focus();
    await p.key('Escape', option);
    assert.equal(c.popover.hidden, false);
    assert.equal(c.filterSection, '');
    assert.equal(c.shadow.activeElement.dataset.value, section);
    assert.equal(c.input.value, 'coffee');
  }
  await p.key('Escape', c.shadow.activeElement);
  assert.equal(c.popover.hidden, true);
  assert.equal(c.shadow.activeElement, c.controlButtons.filter);
});

test('tab counts follow remembered filters and reserve a blank Messages count for incompatible scope criteria', async (t) => {
  const p = await setup(t, { scope: 'people' }),
    c = p.control;
  p.cache.set('study-unread', {
    id: 'study-unread',
    name: 'Study group',
    type: 'group',
    membership: 'join',
    unreadCount: 2
  });
  p.cache.set('study-read', {
    id: 'study-read',
    name: 'Study archive',
    type: 'group',
    membership: 'join',
    unreadCount: 0
  });
  p.cache.set('study-direct', {
    id: 'study-direct',
    name: 'Study partner',
    type: 'direct',
    membership: 'join',
    unreadCount: 1
  });
  await p.search('study');
  await p.click('[data-control="filter"]');
  await p.click('[data-value="groups"]');
  await p.click('[data-control="filter"]');
  await p.click('[data-value="unread"]');
  const peopleSlot = c.scopeCounts.people,
    messageSlot = c.scopeCounts.messages;
  assert.equal(peopleSlot.textContent, '1');
  assert.equal(messageSlot.textContent, '');
  assert.equal(c.scopeButtons.messages.getAttribute('aria-label'), 'Messages');
  assert.equal(c.searching, false);
  const searches = p.searches.length;
  await p.click('[data-scope="messages"]');
  assert.equal(c.filter, 'all');
  assert.equal(c.chatType, 'all');
  assert.equal(c.people().length, 3);
  assert.equal(peopleSlot.textContent, '1');
  assert.equal(messageSlot.textContent, '0');
  assert.equal(c.scopeCounts.people, peopleSlot);
  assert.equal(c.scopeCounts.messages, messageSlot);
  assert.equal(p.searches.length, searches + 1);
  await p.click('[data-scope="all"]');
  assert.equal(c.people().length, 3);
  assert.equal(peopleSlot.textContent, '1');
  assert.equal(messageSlot.textContent, '0');
  await p.click('[data-scope="people"]');
  assert.equal(peopleSlot.textContent, '1');
  assert.equal(messageSlot.textContent, '');
  assert.equal(c.scopeButtons.messages.getAttribute('aria-label'), 'Messages');
  assert.equal(c.searching, false);
});

test('sort-only tab differences retain valid message counts without another local search', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control;
  await p.search('coffee');
  const expected = c.scopeCounts.messages.textContent,
    searches = p.searches.length;
  await p.click('[data-scope="people"]');
  c.sort = 'alphabetical';
  c.updateControls();
  assert.equal(c.scopeCounts.messages.textContent, expected);
  assert.equal(c.scopeButtons.messages.getAttribute('aria-label'), 'Messages (' + c.savedTotal + ')');
  assert.equal(p.searches.length, searches);
});

test('deleted, banned and unknown accounts get separate icons and labels; the marker is the last item of the row, preview or not', async (t) => {
  const p = await setup(t),
    c = p.control;
  p.w.eval(fs.readFileSync(path.join(__dirname, '../..', 'extension/directory-model.js'), 'utf8'));
  const person = (id, state, historical = true) => ({
    id,
    name: 'Retained' + id,
    type: 'direct',
    participantIds: ['@t2_' + id + ':reddit.com'],
    accountUnavailable: true,
    historicalName: historical,
    accountState: state,
    timestamp: 1791432000000
  });
  for (const [id, state] of [
    ['gone', 'deleted'],
    ['barred', 'banned'],
    ['mystery', '']
  ])
    p.cache.set(id, person(id, state));
  await p.search('Retained');
  const marker = (id) => p.find('[data-key="chat:' + id + '"] .unavailable-marker');
  assert.equal(marker('gone').getAttribute('aria-label'), 'Deleted account');
  assert.match(marker('gone').title, /^Deleted account · The account was deleted\. · Retained username$/);
  assert.equal(marker('barred').getAttribute('aria-label'), 'Banned account');
  assert.match(marker('barred').title, /^Banned account · Reddit suspended this account\./);
  assert.equal(marker('mystery').getAttribute('aria-label'), 'Unavailable account');
  assert.match(marker('mystery').title, /Deleted or suspended\. Does not mean blocked\./);
  assert.equal(
    new Set(['gone', 'barred', 'mystery'].map((id) => marker(id).innerHTML)).size,
    3,
    'three different glyphs'
  );
  // These rows have no preview text: the marker is the only item of its line, which the stylesheet pushes to the right edge.
  for (const id of ['gone', 'barred', 'mystery']) {
    const row = p.find('[data-key="chat:' + id + '"] .row-secondary');
    assert.equal(row.children.length, 1);
    assert.equal(row.firstElementChild, marker(id));
    assert.ok(marker(id).classList.contains('row-meta'));
  }
  assert.match(
    p.w.RCSUnifiedStyles,
    /\.row-secondary \.row-meta\.unavailable-marker \{ margin-inline-start:auto;/
  );
  // A message from the same person shows the same state.
  p.cache.set('alex', {
    ...p.cache.get('alex'),
    participantIds: ['@t2_alex:reddit.com'],
    accountUnavailable: true,
    historicalName: true,
    accountState: 'banned'
  });
  await p.search('coffee');
  await p.click('[data-scope="messages"]');
  assert.equal(
    p.find('.message-result[data-key^="message:alex:"] .unavailable-marker').getAttribute('aria-label'),
    'Banned account'
  );
});

test('only unavailable people with a retained name on drawn rows are reported for classification', async (t) => {
  const p = await setup(t),
    c = p.control;
  p.w.eval(fs.readFileSync(path.join(__dirname, '../..', 'extension/directory-model.js'), 'utf8'));
  const calls = [];
  p.w.RCSDirectory.classify = (source, ids) => calls.push([source, [...ids]]);
  const person = (id, extra) => ({
    id,
    name: 'Retained' + id,
    type: 'direct',
    participantIds: ['@t2_' + id + ':reddit.com'],
    accountUnavailable: true,
    historicalName: true,
    accountState: '',
    timestamp: 1791432000000,
    ...extra
  });
  p.cache.set('gone', person('gone'));
  p.cache.set('known', person('known', { accountState: 'deleted' }));
  p.cache.set('unnamed', person('unnamed', { historicalName: false }));
  await p.search('Retained');
  assert.deepEqual(calls.at(-1), ['search', ['@t2_gone:reddit.com']]);
  await p.search('zzzz-no-match');
  assert.deepEqual(calls.at(-1), ['search', []], 'rows that are no longer drawn are withdrawn');
});

test('the phone layout makes the search bar 40 px high with Reddit side padding, and desktop stays as it was', async (t) => {
  const p = await setup(t);
  const css = p.w.RCSUnifiedStyles;
  const phone = /@media \(max-width:767\.98px\) \{([\s\S]*?)\n    \}/.exec(css);
  assert.ok(phone, 'a phone-only block');
  assert.match(phone[1], /\.field \{ height:40px;min-height:40px;padding:0 12px/);
  assert.match(phone[1], /\.bar\.unified-search \{ padding-inline:12px/);
  assert.match(phone[1], /:not\(\[data-rcs-compact\]\)/, 'floating chat is excluded from the phone rules');
  assert.match(
    css,
    /clamp\(28px,calc\(var\(--rcs-native-header-height,52px\) - 12px\),40px\)/,
    'the desktop rule is untouched'
  );
});

test('Boolean chat expressions preserve field positions, results, inline errors and positive highlights', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control;
  const samples = [
    ['both', 'cats dogs'],
    ['cat', 'cats birds'],
    ['dog', 'dogs'],
    ['iced', 'coffee iced latte'],
    ['hot', 'coffee latte']
  ];
  await p.store.ingest({
    owner: '@t2_me:reddit.com',
    roomId: 'boolean-room',
    events: samples.map(([id, body], i) => ({
      event_id: 'boolean-' + id,
      type: 'm.room.message',
      sender: '@t2_boolean:reddit.com',
      origin_server_ts: 1791432000000 + i,
      content: { body }
    })),
    identities: [{ id: '@t2_boolean:reddit.com', name: 'BooleanUser' }]
  });
  for (const [query, expected] of [
    ['cats AND dogs', ['both']],
    ['(cats OR dogs) NOT birds', ['both', 'dog']],
    ['((cats AND dogs) OR dogs) NOT birds', ['both', 'dog']],
    ['coffee -"iced latte"', ['hot']],
    ['(from:BooleanUser OR from:me) AND cats', ['both', 'cat']],
    ['cats NOT has:image', ['both', 'cat']]
  ]) {
    p.type(query);
    await p.tick(180);
    assert.equal(c.input.value, query);
    assert.equal(c.queryState.filters.length, 0);
    assert.deepEqual(
      Array.from(
        c.savedHits.filter((record) => record.id.startsWith('boolean-')),
        (record) => record.id
      ).sort(),
      expected.map((id) => 'boolean-' + id).sort(),
      query
    );
    assert.equal(c.input.getAttribute('aria-invalid'), 'false');
  }
  p.type('(cats OR dogs) NOT birds');
  await p.tick(180);
  const highlights = [...c.results.querySelectorAll('mark')].map((mark) => mark.textContent.toLowerCase());
  assert.ok(highlights.includes('cats') && highlights.includes('dogs'));
  assert.ok(highlights.every((term) => term === 'cats' || term === 'dogs'));
  const before = p.searches.length,
    jumps = p.requests.filter((item) => item.method === 'jump').length;
  for (const query of ['cats AND', '(cats OR dogs', 'cats OR NOT', '-"iced latte"']) {
    p.type(query);
    await p.tick(180);
    assert.equal(
      c.status.textContent,
      p.w.RCSGlobalSearchModel.queryFeedback(p.w.RCSCore.parseQuery(c.queryValue()))
    );
    assert.equal(c.input.getAttribute('aria-invalid'), 'true');
    assert.equal(c.results.querySelector('.message-result'), null);
    await p.key('Enter');
    assert.equal(p.requests.filter((item) => item.method === 'jump').length, jumps);
  }
  assert.equal(p.searches.length, before, 'invalid queries never reach saved storage');
});

test('syntax suggestions open only on explicit request, operator colon, exact operator, or 2+ uppercase Boolean; Search tips fit compact/mobile panels', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control;
  // Trailing space and single-letter tokens never open suggestions.
  p.type('cats ');
  await p.tick(180);
  assert.equal(c.suggestions.hidden, true);
  assert.equal(p.searches.at(-1).query, 'cats');
  p.type('cats O');
  assert.equal(c.suggestions.hidden, true);
  p.type('cats or');
  assert.equal(c.suggestions.hidden, true);
  p.type('A cat');
  assert.equal(c.suggestions.hidden, true);
  p.type("it's - fine");
  assert.equal(c.suggestions.hidden, true);
  // Explicit Ctrl+Space opens the full syntax list without blocking search.
  c.input.dispatchEvent(
    new p.w.KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
      composed: true
    })
  );
  await settle();
  assert.equal(c.suggestions.hidden, false);
  assert.deepEqual(
    Array.from(c.suggestionOptions, (option) => option.token),
    ['from:', 'has:', 'before:', 'after:', 'AND', 'OR', 'NOT', '( )', '"phrase"', '-exclude']
  );
  for (const row of c.suggestions.querySelectorAll('[role=option]'))
    assert.ok(row.classList.contains('menu-option') && row.querySelector('.operator-label').textContent);
  // Escape closes suggestions without dismissing the search panel and stays closed for the token.
  await p.key('Escape');
  assert.equal(c.suggestions.hidden, true);
  assert.equal(c.searchDismissed, false);
  // Uppercase 2+ letter Boolean after a term offers the matching Boolean once.
  p.type('cats OR');
  assert.equal(c.suggestions.hidden, false);
  assert.deepEqual(
    Array.from(c.suggestionOptions, (o) => o.token),
    ['OR']
  );
  await p.key('ArrowDown');
  assert.equal(c.suggestions.querySelector('[aria-selected=true] code').textContent, 'OR');
  await p.key('Enter');
  assert.equal(c.input.value, 'cats OR ');
  assert.equal(c.suggestions.hidden, true);
  // Explicit / in an empty field opens the full syntax list.
  p.type('');
  c.input.dispatchEvent(
    new p.w.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true, composed: true })
  );
  await settle();
  assert.equal(c.suggestions.hidden, false);
  const group = c.suggestionOptions.findIndex((option) => option.token === '( )');
  c.acceptSuggestion(group);
  assert.equal(c.input.value, '(');
  // Paste, Backspace/Delete, and IME composition never open suggestions.
  c.input.value = 'coffee from';
  c.input.dispatchEvent(new p.w.Event('paste', { bubbles: true }));
  c.input.dispatchEvent(new p.w.Event('input', { bubbles: true }));
  assert.equal(c.suggestions.hidden, true);
  const delEvt = new p.w.Event('input', { bubbles: true });
  Object.defineProperty(delEvt, 'inputType', { value: 'deleteContentBackward' });
  c.input.value = 'coffee has';
  c.input.dispatchEvent(delEvt);
  assert.equal(c.suggestions.hidden, true);
  c.input.dispatchEvent(new p.w.Event('compositionstart', { bubbles: true }));
  c.input.value = 'coffee from';
  c.input.dispatchEvent(new p.w.Event('input', { bubbles: true }));
  assert.equal(c.suggestions.hidden, true);
  c.input.dispatchEvent(new p.w.Event('compositionend', { bubbles: true }));
  assert.equal(c.suggestions.hidden, true);
  // 50 plain queries without operator keywords never trigger suggestions across any keystroke.
  const plainQueries = [
    'lunch tomorrow',
    'dinner tonight',
    'see you soon',
    'A cat in the park',
    'O my goodness',
    'N/A right now',
    '(parentheses)',
    'quoted "hello world"',
    "it's - fine",
    "can't wait",
    'good morning!',
    'happy birthday',
    'check this out',
    'meeting at 3pm',
    'on my way',
    'where are you',
    'coffee shop',
    'weekend plans',
    'movie night',
    'project update',
    'send the link',
    'nice photo',
    'lol okay',
    'thanks a lot',
    'sounds great',
    'let me know',
    'call me later',
    'running late',
    'almost there',
    'got it',
    'no worries',
    'for sure',
    'makes sense',
    'good luck',
    'take care',
    'see ya',
    'what happened',
    'just finished',
    'working on it',
    'almost done',
    'need help',
    'quick question',
    'one sec',
    'be right back',
    'heading home',
    'free tomorrow?',
    'all good',
    'wait a minute',
    'never mind',
    'talk soon'
  ];
  let plainOpens = 0;
  for (const q of plainQueries) {
    c.input.value = '';
    c.closeSuggestions();
    for (let i = 1; i <= q.length; i++) {
      p.type(q.slice(0, i));
      if (!c.suggestions.hidden) plainOpens++;
    }
  }
  assert.equal(plainOpens, 0, 'plain queries must never pop up suggestions');
  // Search tips layout fits narrow/mobile containers cleanly with sticky header and bounded height.
  c.bar.getBoundingClientRect = () => ({ left: 0, right: 340, top: 0, bottom: 52, width: 340, height: 52 });
  c.container.getBoundingClientRect = () => ({
    left: 0,
    right: 340,
    top: 0,
    bottom: 360,
    width: 340,
    height: 360
  });
  c.controlButtons.filter.getBoundingClientRect = () => ({
    left: 270,
    right: 296,
    top: 10,
    bottom: 36,
    width: 26,
    height: 26
  });
  await p.click('[data-control="filter"]');
  await p.click('[data-value="tips"]');
  assert.equal(c.popover.getAttribute('aria-label'), 'Search tips');
  assert.equal(c.popover.classList.contains('menu-popover-tips'), true);
  assert.equal(c.popover.querySelectorAll('.search-tip.menu-option').length, 10);
  assert.equal(c.popover.querySelector('.menu-reset').hidden, true);
  assert.equal(c.popover.style.left, '8px');
  assert.equal(c.popover.style.right, '8px');
  assert.ok(
    parseInt(c.popover.style.maxHeight, 10) <= 320 && parseInt(c.popover.style.maxHeight, 10) >= 160,
    'tips height bounded inside container'
  );
  assert.match(c.popover.textContent, /cats AND dogs/);
  assert.match(c.popover.textContent, /\(from:alice OR from:bob\)/);
  await p.key('Escape', c.shadow.activeElement);
  assert.equal(c.filterSection, '');
  assert.equal(c.popover.classList.contains('menu-popover-tips'), false);
  assert.equal(c.shadow.activeElement.dataset.value, 'tips');
});

test('picking a conversation in the chat list keeps an opened search bar open; a click elsewhere closes it', async (t) => {
  const p = await setup(t, { scope: 'people' }),
    c = p.control;
  c.input.focus();
  c.input.click();
  await settle();
  assert.equal(c.scopeBar.hidden, false);
  const row =
    p.w.RCSAdapter.query('.threads', p.fixture.nav)?.firstElementChild ||
    p.w.RCSAdapter.query('.threads', p.fixture.nav);
  row.dispatchEvent(new p.w.Event('pointerdown', { bubbles: true, composed: true }));
  row.dispatchEvent(new p.w.FocusEvent('focusin', { bubbles: true, composed: true }));
  await settle();
  assert.equal(c.scopeBar.hidden, false, 'still open after choosing a chat');
  p.fixture.room.dispatchEvent(new p.w.Event('pointerdown', { bubbles: true, composed: true }));
  await settle();
  assert.equal(c.scopeBar.hidden, true, 'closes on a click outside the chat list');
});

test('the conversation-list search bar keeps one height whichever conversation is open', async (t) => {
  // Live 2026-11-17: the list bar followed the open conversation's header (44 px → 32 px field, taller → 40 px), so
  // switching conversations squeezed it. The list uses Reddit's standard 52 px toolbar; room search still follows its header.
  const s = await setup(t),
    control = s.control,
    adapter = control.adapter;
  let header = 44;
  control.adapter = { ...adapter, searchToolbarHeight: () => header };
  control.updateLayout(true);
  const first = control.host.style.getPropertyValue('--rcs-native-header-height');
  header = 64;
  control.updateLayout(true);
  assert.equal(control.host.style.getPropertyValue('--rcs-native-header-height'), first);
  assert.equal(first, '', 'the list falls back to the standard 52px toolbar');
});

test('a chat row with no saved message reads its latest messages once, batched, and says when there are none', async (t) => {
  const p = await setup(t);
  await p.search('alex');
  await p.click('[data-scope="people"]');
  const c = p.control;
  let answer = { rooms: { alex: 'none' } };
  p.w.RCSMessages.summaries = async () => ({ summaries: [] });
  p.w.RCSData.request = (method, parameters) => {
    p.requests.push({ method, ...parameters });
    return { promise: Promise.resolve(method === 'latest' ? answer : {}) };
  };
  c.summaries.clear();
  const chat = p.cache.get('alex');
  p.cache.set('alex', { ...chat, lastPreview: undefined });
  c.render();
  await p.tick(300);
  await p.tick(20);
  const reads = p.requests.filter((request) => request.method === 'latest');
  assert.equal(reads.length, 1);
  // structural: the request priority is chosen inside page-bridge.js, which this harness replaces with a fake bridge.
  assert.match(
    require('node:fs').readFileSync('extension/page-bridge.js', 'utf8'),
    /priority:\s*\[['"]history['"],\s*['"]open['"],\s*['"]jump['"],\s*['"]latest['"]\]\.includes\(request\.method\)\s*\?\s*['"]interactive['"]/,
    'preview reads are interactive so a running older-messages search cannot starve them'
  );
  assert.ok(reads[0].roomIds.includes('alex'));
  assert.ok(reads[0].roomIds.length <= 12);
  c.render();
  await p.tick(300);
  assert.equal(p.requests.filter((request) => request.method === 'latest').length, 1, 'not read again');
  assert.equal(p.find('[data-key="chat:alex"] .row-snippet').textContent, 'No messages yet');
});
test('while older messages are searched with no match yet, the empty state stays instead of trading places with skeletons', async (t) => {
  const p = await setup(t);
  const c = p.control;
  await p.click('[data-scope="messages"]');
  p.type('zzqx');
  await p.tick(400);
  c.backfillState = { state: 'running', searchedRooms: 1, totalRooms: 9 };
  c.savedHits = [];
  c.searching = false;
  c.rowCache.clear();
  c.renderedWindow = '';
  c.makeItems();
  c.renderWindow();
  assert.ok(c.shadow.querySelector('.empty-state'), 'No matches yet shows');
  assert.match(c.shadow.querySelector('.empty-state').textContent, /No matches yet/);
  // The next backfill batch reruns the saved search.
  c.searching = true;
  c.inFlightKey = JSON.stringify(['other']);
  c.renderedWindow = '';
  c.renderWindow();
  assert.equal(c.shadow.querySelector('.skeleton-list'), null, 'no skeleton flash');
  assert.ok(c.shadow.querySelector('.empty-state'));
  // A new query shows skeletons first as before.
  c.input.value = 'another';
  c.renderedWindow = '';
  c.renderWindow();
  assert.ok(c.shadow.querySelector('.skeleton-list'), 'a different query loads normally');
});

test('a stale saved preview asks for the latest messages too', async (t) => {
  const p = await setup(t);
  await p.search('alex');
  await p.click('[data-scope="people"]');
  const c = p.control,
    chat = p.cache.get('alex'),
    at = 1791432000000 + 86400000;
  p.w.RCSData.request = (method, parameters) => {
    p.requests.push({ method, ...parameters });
    return { promise: Promise.resolve(method === 'latest' ? { rooms: { alex: 'found' } } : {}) };
  };
  p.cache.set('alex', { ...chat, timestamp: at, lastSeq: 'm50', lastPreview: undefined });
  c.summaries.set('alex', {
    roomId: 'alex',
    text: 'Old words',
    timestamp: new p.w.Date(at - 60000).toISOString(),
    seq: 40
  });
  c.render();
  await p.tick(300);
  await p.tick(20);
  assert.ok(p.requests.some((request) => request.method === 'latest' && request.roomIds.includes('alex')));
});

test('message-only filters neither apply nor show on People: no sender picker, no field suggestions or tips, and dates do not count', async (t) => {
  const p = await setup(t);
  await p.click('[data-scope="people"]');
  const c = p.control;
  c.dates = { from: '2026-01-01', to: '' };
  assert.equal(c.filtersActive(), false, 'a date range set in Messages does not count on People');
  p.type('from:');
  await p.tick(200);
  assert.equal(c.valuePicker(), null, 'no sender picker on People');
  assert.equal(c.shadow.querySelector('.sender-result'), null);
  c.input.value = 'has';
  c.suggest();
  assert.ok(
    ![...c.shadow.querySelectorAll('[data-token],.suggestion')].some((el) => /has:/.test(el.textContent)),
    'no field suggestion on People'
  );
  c.input.value = '';
  c.suggest({ explicit: true });
  assert.ok(
    ![...c.shadow.querySelectorAll('.suggestion,[role="option"]')].some((el) =>
      /from:|has:|before:|after:/.test(el.textContent)
    )
  );
  await p.click('[data-scope="messages"]');
  assert.equal(c.filtersActive(), true, 'the same date range counts in Messages');
});

test('results added above the viewport by any rebuild keep the row on screen in place', async (t) => {
  const p = await setup(t, { large: true }),
    c = p.control;
  await p.search('coffee');
  assert.ok(c.items.length >= 8 && c.savedHits.length >= 4, 'enough results: ' + c.items.length);
  const key = c.items[Math.floor(c.items.length / 2)].key;
  c.renderWindow(false, c.items.find((item) => item.key === key).offset + 7);
  const before = c.captureViewport();
  // New matches that sort first arrive (as global search, a summary or an opened room adds them) and the list is
  // rebuilt by a path that does not restore the viewport itself.
  const newest = Math.max(...c.savedHits.map((hit) => hit.timestamp || 0));
  c.savedHits = [
    ...c.savedHits
      .slice(0, 4)
      .map((hit, i) => ({ ...hit, id: hit.id + '-new' + i, timestamp: newest + 1000 + i })),
    ...c.savedHits
  ];
  c.makeItems();
  c.renderWindow();
  const after = c.captureViewport();
  assert.equal(after.key, before.key, 'same row at the top');
  assert.equal(after.within, before.within, 'at the same offset');
  assert.ok(after.top > before.top, 'the list moved down by what was added above');
});

test('a row re-keyed by new details keeps its measured height as the estimate', async (t) => {
  const p = await setup(t, { large: true }),
    c = p.control;
  await p.search('coffee');
  const item = c.items.find((entry) => entry.kind === 'message');
  c.messageHeights.set(item.renderKey, 137);
  c.keyHeights = new Map([[item.key, 137]]);
  c.itemsStamp = '';
  c.makeItems();
  assert.equal(c.items.find((entry) => entry.key === item.key).height, 137);
  c.messageHeights.clear();
  c.itemsStamp = '';
  c.makeItems();
  assert.equal(
    c.items.find((entry) => entry.key === item.key).height,
    137,
    'not reset to the generic estimate'
  );
});

test('Messages tab defers summary reloads and skips people filtering on saved updates until switching back to People', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control;
  await p.search('coffee');
  let summaryCalls = 0,
    peopleCalls = 0;
  const origSummaries = p.w.RCSMessages.summaries,
    origPeople = c.people.bind(c);
  p.w.RCSMessages.summaries = async (...args) => {
    summaryCalls++;
    return origSummaries(...args);
  };
  c.people = (...args) => {
    peopleCalls++;
    return origPeople(...args);
  };
  p.emit({ owner: c.owner, changed: true, roomIds: ['alex'] });
  await p.tick(800);
  await settle();
  assert.equal(
    summaryCalls,
    0,
    'Messages tab does not reload all room summaries during saved message updates'
  );
  assert.equal(peopleCalls, 0, 'Messages tab does not run matchPeople on saved message refreshes');
  assert.equal(c.summaryDirty, true, 'summaries remain marked dirty until a chat-list scope is opened');
  await p.click('[data-scope="people"]');
  await settle();
  assert.equal(summaryCalls, 1, 'switching to People loads the deferred summaries once');
});

test('matches remain visible while older history is checked, with a stable loading footer and a way to continue an empty search', async (t) => {
  const p = await setup(t, { scope: 'messages' }),
    c = p.control;
  p.w.customElements.define('faceplate-shimmer', class extends p.w.HTMLElement {});
  const base = Date.UTC(2026, 10, 20, 12, 0, 0);
  const hits = [
    {
      id: 'm1',
      roomId: 'alex',
      text: 'coffee newest',
      sender: '@t2_alex:reddit.com',
      author: 'alex',
      timestamp: new Date(base).toISOString()
    },
    {
      id: 'm2',
      roomId: 'alex',
      text: 'coffee recent',
      sender: '@t2_alex:reddit.com',
      author: 'alex',
      timestamp: new Date(base - 3600_000).toISOString()
    },
    {
      id: 'm3',
      roomId: 'alex',
      text: 'coffee uncertified old',
      sender: '@t2_alex:reddit.com',
      author: 'alex',
      timestamp: new Date(base - 10 * 86400_000).toISOString()
    }
  ];
  await p.search('coffee');
  c.savedHits = hits;
  c.savedTotal = hits.length;
  c.savedRooms = 1;
  c.hasMore = false;
  const plan = c.backfillPlan();
  // The newest-first scan has verified the first two matches. All saved rows can be opened.
  c.backfillState = {
    queryKey: plan.queryKey,
    coverageKey: plan.coverageKey,
    state: 'running',
    watermark: base - 5 * 86400_000,
    searchedRooms: 3,
    totalRooms: 100
  };
  c.importing = true;
  c.updateControls();
  c.makeItems();
  c.renderWindow();
  assert.deepEqual(
    [...c.items.filter((i) => i.kind === 'message').map((i) => i.record.id)],
    ['m1', 'm2', 'm3']
  );
  assert.doesNotMatch(c.status.textContent, /0 of 0|Checking cache/);
  assert.match(c.status.textContent, /^3\+ matches · Searching back to /);
  assert.match(c.status.title, /Checked 3 of 100 chats/);
  const footer = c.shadow.querySelector('.loading-more-footer');
  assert.ok(footer, 'bottom loading footer renders below saved results');
  assert.equal(footer.querySelectorAll('.skeleton-row-more').length, 2);
  assert.ok(footer.querySelectorAll('faceplate-shimmer').length >= 6, 'reuses native faceplate-shimmer');
  // Updating the watermark date updates the footer text in place without recreating the shimmer DOM node.
  c.backfillState = { ...c.backfillState, watermark: base - 7 * 86400_000, searchedRooms: 9 };
  c.updateControls();
  c.makeItems();
  c.renderWindow();
  assert.equal(
    c.shadow.querySelector('.loading-more-footer'),
    footer,
    'reuses the same footer node so animations stay smooth'
  );
  // ArrowDown skips the loading-more footer and only focuses real result rows.
  c.active = 'message:alex:m3';
  c.move(1);
  assert.equal(c.active, 'message:alex:m3', 'keyboard navigation never focuses the loading-more footer');
  // A watermark above all matches still shows the saved rows.
  c.backfillState = { ...c.backfillState, state: 'running', watermark: base + 86400_000, searchedRooms: 1 };
  c.updateControls();
  c.makeItems();
  c.renderWindow();
  assert.deepEqual(
    [...c.items.filter((i) => i.kind === 'message').map((i) => i.record.id)],
    ['m1', 'm2', 'm3']
  );
  assert.equal(c.shadow.querySelector('.empty-state'), null);
  // If backfill pauses on budget before reaching the first match, empty state offers a Continue action so user is never stuck without a scrollbar.
  c.backfillState = { ...c.backfillState, state: 'paused', reason: 'budget', watermark: base + 86400_000 };
  c.savedHits = [];
  c.savedTotal = 0;
  c.results.scrollTop = 0;
  c.updateControls();
  c.makeItems();
  c.renderWindow();
  assert.ok(
    c.shadow.querySelector('.empty-state button'),
    'budget-paused empty state provides a Search older messages button'
  );
  // After results are saved, paused status removes the footer.
  c.savedHits = hits;
  c.savedTotal = hits.length;
  c.backfillState = {
    ...c.backfillState,
    state: 'paused',
    reason: 'target',
    watermark: base - 15 * 86400_000
  };
  c.updateControls();
  c.makeItems();
  c.renderWindow();
  assert.deepEqual(
    [...c.items.filter((i) => i.kind === 'message').map((i) => i.record.id)],
    ['m1', 'm2', 'm3']
  );
  assert.equal(c.shadow.querySelector('.loading-more-footer'), null);
  assert.match(c.status.textContent, /3\+ matches · Back to .* · Scroll for older/);
  // Running with totalRooms === 0 (initial freshness check) never displays "0 of 0 chats".
  c.backfillState = {
    queryKey: plan.queryKey,
    coverageKey: plan.coverageKey,
    state: 'running',
    watermark: 0,
    searchedRooms: 0,
    totalRooms: 0
  };
  c.updateControls();
  assert.doesNotMatch(c.status.textContent, /0 of 0/);
  assert.match(c.status.textContent, /Searching older messages…/);
});

test('a proven room change repairs an ordered prefix without fetching its unchanged pages', async (t) => {
  const p = await setup(t, { scope: 'messages', large: true }),
    c = p.control;
  const search = p.w.RCSMessages.search,
    owner = '@t2_me:reddit.com',
    roomId = 'jules';
  let revision = 'initial';
  p.w.RCSMessages.search = async (parameters) => {
    const result = await search(parameters);
    return {
      ...result,
      searchRevision: revision,
      ...(parameters.searchSince ? { searchRooms: [roomId] } : {})
    };
  };
  await p.search('coffee');
  for (let page = 0; page < 5; page++) await c.searchSaved(true);
  const before = c.savedHits.map((row) => row.id),
    calls = p.searches.length;
  assert.equal(before.length, 550);
  const timestamp = 1791432000000 + 2000000;
  await p.store.ingest({
    owner,
    roomId,
    events: [
      {
        event_id: '$new-at-top',
        room_id: roomId,
        type: 'm.room.message',
        sender: owner,
        origin_server_ts: timestamp,
        content: { body: 'Coffee after the update' }
      }
    ]
  });
  revision = 'new';
  p.emit({ owner, roomIds: [roomId] });
  await p.tick(800);
  assert.equal(c.savedHits[0].id, '$new-at-top');
  assert.deepEqual(
    Array.from(c.savedHits.slice(1), (row) => row.id),
    Array.from(before.slice(0, -1))
  );
  const refresh = p.searches.slice(calls);
  assert.equal(refresh.length, 2);
  assert.equal(refresh[0].limit, 1);
  assert.equal(refresh[0].searchSince, 'initial');
  assert.deepEqual(Array.from(refresh[1].roomIds), [roomId]);

  await p.store.ingest({
    owner,
    roomId,
    events: [
      {
        event_id: '$redacted',
        room_id: roomId,
        type: 'm.room.redaction',
        sender: owner,
        origin_server_ts: timestamp + 1,
        redacts: '$new-at-top'
      }
    ]
  });
  revision = 'removed';
  p.emit({ owner, roomIds: [roomId] });
  await p.tick(800);
  assert.deepEqual(
    Array.from(c.savedHits, (row) => row.id),
    Array.from(before)
  );
  assert.equal(
    p.searches.at(-1).offset,
    549,
    'only the newly exposed row is fetched from the rest of the account'
  );
});
