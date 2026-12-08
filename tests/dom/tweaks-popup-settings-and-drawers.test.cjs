const { compactCss } = require('../helpers/css.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { html, settle, popup, embedAccess, redditTab } = require('../helpers/tweaks-popup.cjs');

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
  const source = fs.readFileSync(path.join(__dirname, '../../extension/popup.css'), 'utf8'),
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
