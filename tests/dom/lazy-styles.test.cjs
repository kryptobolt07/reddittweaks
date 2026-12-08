'use strict';
const { bundleInputs } = require('../helpers/bundle-inputs.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { readStyleModule } = require('../helpers/css.cjs');

const repo = path.join(__dirname, '../..');
const readExt = (name) => fs.readFileSync(path.join(repo, 'extension', name), 'utf8');

function createHarness({
  url = 'https://www.reddit.com/',
  html = '<!doctype html><html><head></head><body><main></main></body></html>',
  scripts = [],
  beforeBoot
} = {}) {
  const dom = new JSDOM(html, {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const W = dom.window;
  const D = W.document;
  const replaceCalls = [];

  class MockCSSStyleSheet {
    constructor() {
      this.cssText = '';
    }
    replaceSync(text) {
      this.cssText = String(text);
      replaceCalls.push(this.cssText);
    }
  }
  W.CSSStyleSheet = MockCSSStyleSheet;
  D.adoptedStyleSheets = [];
  W.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {}
  });
  W.__rtContentMuteTest = true;
  W.__rtVisualSearchTest = true;
  W.__rtReverseSearchTest = true;

  if (beforeBoot) beforeBoot(W, D);

  W.eval(readExt('rt-runtime.js'));
  W.eval(readExt('rt-core.js'));

  const adoptCalls = [];
  const origAdopt = W.RTCore.adoptStyles;
  const trackedCore = Object.freeze({
    ...W.RTCore,
    adoptStyles(doc, id, cssText) {
      adoptCalls.push({ id, nonEmpty: Boolean(typeof cssText === 'string' && cssText.trim()) });
      return origAdopt(doc, id, cssText);
    }
  });
  W.RTCore = trackedCore;

  for (const file of scripts) {
    W.eval(readExt(file));
  }

  return { dom, W, D, adoptCalls, replaceCalls };
}

test('manifest.json stops injecting heavy opt-in CSS at document_start and registers lazy style modules cleanly', () => {
  const manifest = JSON.parse(readExt('manifest.json'));
  const allCss = manifest.content_scripts.flatMap((block) => block.css || []);
  const startCss = manifest.content_scripts
    .filter((block) => block.run_at === 'document_start')
    .flatMap((block) => block.css || []);
  const warResources = (manifest.web_accessible_resources || []).flatMap((block) => block.resources || []);

  for (const removed of [
    'download-media.css',
    'subreddit-archive.css',
    'content-mute.css',
    'visual-search.css'
  ]) {
    assert.equal(allCss.includes(removed), false, `${removed} must not be in manifest css`);
    assert.equal(startCss.includes(removed), false, `${removed} must not load at document_start`);
    assert.equal(warResources.includes(removed), false, `${removed} must not be web-accessible`);
    assert.equal(
      fs.existsSync(path.join(repo, 'extension', removed)),
      false,
      `${removed} must be removed from extension/`
    );
  }

  const idleJs = manifest.content_scripts
    .find(
      (block) => block.run_at === 'document_idle' && block.js.flatMap(bundleInputs).includes('download-ui.js')
    )
    ?.js.flatMap(bundleInputs);
  assert.ok(Array.isArray(idleJs), 'expected document_idle Reddit content script block');

  for (const [styleMod, consumer] of [
    ['download-media-styles.js', 'download-ui.js'],
    ['subreddit-archive-styles.js', 'subreddit-archive.js'],
    ['content-mute-styles.js', 'content-mute.js'],
    ['visual-search-styles.js', 'visual-search.js']
  ]) {
    const sIdx = idleJs.indexOf(styleMod);
    const cIdx = idleJs.indexOf(consumer);
    assert.ok(sIdx >= 0, `${styleMod} must be registered in document_idle`);
    assert.ok(cIdx > sIdx, `${styleMod} must load before ${consumer}`);
    assert.equal(warResources.includes(styleMod), false, `${styleMod} must not be web-accessible`);
  }

  // Verify all lazy style modules export non-empty CSS strings and shared primitives remain in post-discovery.css.
  assert.match(
    readStyleModule('extension/download-media-styles.js', 'RTDownloadMediaStyles'),
    /\.rt-download-menu/
  );
  assert.match(
    readStyleModule('extension/subreddit-archive-styles.js', 'RTSubredditArchiveStyles'),
    /\.rt-sra-banner/
  );
  assert.match(
    readStyleModule('extension/content-mute-styles.js', 'RTContentMuteStyles'),
    /\.rt-mute-dialog/
  );
  assert.match(
    readStyleModule('extension/content-mute-styles.js', 'RTContentMuteStyles'),
    /\.rt-reverse-menu/
  );
  assert.match(readStyleModule('extension/visual-search-styles.js', 'RTVisualSearchStyles'), /\.rt-vs-root/);
  assert.match(
    readStyleModule('extension/visual-search-styles.js', 'RTReverseSearchStyles'),
    /\.rt-reverse-menu/
  );
  assert.match(
    readStyleModule('extension/visual-search-styles.js', 'RTReverseSearchStyles'),
    /\.rt-mute-toast/
  );

  const sharedCss = readExt('post-discovery.css');
  // structural: which shipped stylesheet carries a selector is build-output content, not computed behaviour
  assert.match(sharedCss, /\.rt-menu-flyout/);
  assert.match(sharedCss, /\.rt-menu-sheet-panel/);
  assert.match(sharedCss, /\.rt-sra-halo-wrap/);
  assert.match(sharedCss, /img\.rt-avatar-img/);
});

test('download-ui.js lazily adopts RTDownloadMediaStyles only when enabled, idempotently, and cleans up when disabled', async (t) => {
  const h = createHarness({
    scripts: ['post-model.js', 'download-model.js', 'download-media-styles.js', 'download-ui.js']
  });
  t.after(() => h.dom.window.close());

  const dl = new h.W.RTDownloadUI.Download({
    observe: false,
    readSettings: async () => ({ downloadMedia: false })
  });
  await dl.ready;

  assert.equal(h.D.adoptedStyleSheets.length, 0, 'disabled downloadMedia must never adopt styles');
  assert.equal(h.adoptCalls.length, 0);

  // Enable -> adopted once.
  dl.applySettings({ downloadMedia: true });
  assert.equal(h.D.adoptedStyleSheets.length, 1);
  assert.match(h.D.adoptedStyleSheets[0].cssText, /\.rt-download-menu/);
  assert.equal(h.replaceCalls.length, 1);

  // Repeated enable is idempotent (zero extra replaceSync calls).
  dl.applySettings({ downloadMedia: true });
  assert.equal(h.D.adoptedStyleSheets.length, 1);
  assert.equal(h.replaceCalls.length, 1);

  // Disable -> sheet removed.
  dl.applySettings({ downloadMedia: false });
  assert.equal(h.D.adoptedStyleSheets.length, 0);

  // Re-enable then destroy -> sheet removed.
  dl.applySettings({ downloadMedia: true });
  assert.equal(h.D.adoptedStyleSheets.length, 1);
  dl.destroy();
  assert.equal(h.D.adoptedStyleSheets.length, 0);
});

test('subreddit-archive.js does not adopt CSS when disabled or on normal pages, adopts when active, and cleans up on teardown', async (t) => {
  // 1. Disabled on a banned community page -> never adopted.
  const disabled = createHarness({
    url: 'https://www.reddit.com/r/gone/',
    html: '<!doctype html><html><body><main><guard-community-modal subredditname="gone"><div slot="title">r/gone is banned</div></guard-community-modal></main></body></html>',
    scripts: ['post-model.js', 'subreddit-archive-styles.js', 'subreddit-archive.js']
  });
  t.after(() => disabled.dom.window.close());

  const saOff = new disabled.W.RTSubredditArchive.SubredditArchive({
    observe: false,
    readSettings: async () => ({ enabled: false, automatic: false })
  });
  await saOff.ready;
  assert.equal(disabled.D.adoptedStyleSheets.length, 0, 'disabled subredditArchive must never adopt styles');
  saOff.destroy();

  // 2. Enabled on a normal live page (no banned modal) -> still never adopted!
  const normal = createHarness({
    url: 'https://www.reddit.com/r/programming/',
    html: '<!doctype html><html><body><main><shreddit-feed></shreddit-feed></main></body></html>',
    scripts: ['post-model.js', 'subreddit-archive-styles.js', 'subreddit-archive.js']
  });
  t.after(() => normal.dom.window.close());

  const saIdle = new normal.W.RTSubredditArchive.SubredditArchive({
    observe: false,
    readSettings: async () => ({ enabled: true, automatic: false })
  });
  await saIdle.ready;
  assert.equal(
    normal.D.adoptedStyleSheets.length,
    0,
    'enabled subredditArchive on live page must stay unadopted'
  );
  saIdle.destroy();

  // 3. Enabled on a banned community page -> adopted once (idempotently) and cleaned up on destroy.
  const active = createHarness({
    url: 'https://www.reddit.com/r/gone/',
    html: '<!doctype html><html><body><main><guard-community-modal subredditname="gone"><div slot="title">r/gone is banned</div></guard-community-modal></main></body></html>',
    scripts: ['post-model.js', 'subreddit-archive-styles.js', 'subreddit-archive.js']
  });
  t.after(() => active.dom.window.close());

  const saOn = new active.W.RTSubredditArchive.SubredditArchive({
    observe: false,
    readSettings: async () => ({ enabled: true, automatic: false })
  });
  await saOn.ready;
  assert.equal(active.D.adoptedStyleSheets.length, 1);
  assert.match(active.D.adoptedStyleSheets[0].cssText, /\.rt-sra-banner/);
  assert.equal(active.replaceCalls.length, 1);

  // Repeated scan is idempotent.
  saOn.scan();
  assert.equal(active.D.adoptedStyleSheets.length, 1);
  assert.equal(active.replaceCalls.length, 1);

  // Destroy cleans up sheet.
  saOn.destroy();
  assert.equal(active.D.adoptedStyleSheets.length, 0);
});

test('content-mute.js lazily adopts RTContentMuteStyles when enabled or manager opens, and cleans up when disabled', (t) => {
  const h = createHarness({
    scripts: ['post-model.js', 'mute-model.js', 'content-mute-styles.js', 'content-mute.js']
  });
  t.after(() => h.dom.window.close());

  const ctrl = new h.W.RTContentMute.Controller({
    win: h.W,
    doc: h.D,
    observe: false,
    send: async () => ({ ok: true, store: { rules: [], allowlist: [] } })
  });

  // Disabled -> never adopted.
  ctrl.configure({ contentMuting: false });
  assert.equal(h.D.adoptedStyleSheets.length, 0);
  assert.equal(h.adoptCalls.length, 0);

  // Enable -> adopted once, idempotent on re-configure.
  ctrl.configure({ contentMuting: true });
  assert.equal(h.D.adoptedStyleSheets.length, 1);
  assert.match(h.D.adoptedStyleSheets[0].cssText, /\.rt-mute-dialog/);
  assert.equal(h.replaceCalls.length, 1);

  ctrl.configure({ contentMuting: true, muteShowPeek: false });
  assert.equal(h.D.adoptedStyleSheets.length, 1);
  assert.equal(h.replaceCalls.length, 1);

  // Disable -> removed.
  ctrl.configure({ contentMuting: false });
  assert.equal(h.D.adoptedStyleSheets.length, 0);

  // Opening mute manager while contentMuting is OFF adopts while open and removes on close.
  ctrl.openMuteManager();
  assert.equal(h.D.adoptedStyleSheets.length, 1);
  ctrl.closeMuteManager();
  assert.equal(h.D.adoptedStyleSheets.length, 0);

  ctrl.destroy();
});

test('visual-search-boot.js adopts pre-paint boot CSS only when session-enabled on a visual search URL (zero FOUC)', (t) => {
  // 1. Normal page with session disabled -> 0 stylesheets adopted.
  const idle = createHarness({
    url: 'https://www.reddit.com/',
    scripts: ['visual-search-boot.js']
  });
  t.after(() => idle.dom.window.close());
  assert.equal(idle.D.adoptedStyleSheets.length, 0);
  assert.equal(idle.D.documentElement.hasAttribute('data-rt-visual-active'), false);

  // 2. Active visual search URL with session enabled -> boot gate CSS adopted synchronously before first paint.
  const active = createHarness({
    url: 'https://www.reddit.com/search/?q=cats&rt_visual=1',
    beforeBoot: (W) => {
      W.sessionStorage.setItem('rt-visual-enabled-v1', '1');
    },
    scripts: ['visual-search-boot.js']
  });
  t.after(() => active.dom.window.close());
  assert.equal(active.D.documentElement.hasAttribute('data-rt-visual-active'), true);
  assert.equal(active.D.adoptedStyleSheets.length, 1);
  assert.match(active.D.adoptedStyleSheets[0].cssText, /html\[data-rt-visual-active\]/);
  assert.ok(active.D.adoptedStyleSheets[0].cssText.length < 1500, 'boot sheet must remain tiny');

  // Disabling lens cleans up boot sheet too.
  active.W.RTVisualLens.set(false);
  assert.equal(active.D.adoptedStyleSheets.length, 0);
});

test('visual-search.js and reverse-search.js adopt and tear down their stylesheets independently', async (t) => {
  const h = createHarness({
    url: 'https://www.reddit.com/search/?q=cats&rt_visual=1',
    beforeBoot: (W) => {
      W.sessionStorage.setItem('rt-visual-enabled-v1', '1');
    },
    scripts: [
      'post-model.js',
      'video-overlay.js',
      'visual-search-boot.js',
      'visual-search-model.js',
      'visual-search-styles.js',
      'visual-search.js',
      'reverse-sites.js',
      'reverse-search.js'
    ]
  });
  t.after(() => h.dom.window.close());

  // Boot adopted only the tiny pre-paint gate.
  assert.equal(h.D.adoptedStyleSheets.length, 1);
  const vs = new h.W.RTVisualSearch.VisualSearchController({
    observe: false,
    readSettings: async () => ({ visualSearch: false })
  });
  await vs.ready;

  // Disabled visualSearch clears the stale boot sheet and never adopts the 30 KB sheet.
  assert.equal(h.D.adoptedStyleSheets.length, 0);

  // Reverse search ON while visual search OFF adopts only the small reverse-search subset.
  const rs = new h.W.RTReverseSearch.ReverseSearchController({ observe: false });
  rs.configure({ reverseImageSearch: false });
  assert.equal(h.D.adoptedStyleSheets.length, 0);

  rs.configure({ reverseImageSearch: true });
  assert.equal(h.D.adoptedStyleSheets.length, 1);
  assert.match(h.D.adoptedStyleSheets[0].cssText, /\.rt-reverse-menu/);
  assert.doesNotMatch(h.D.adoptedStyleSheets[0].cssText, /\.rt-vs-masonry/);
  const replaceAfterReverse = h.replaceCalls.length;

  // Idempotent on repeat reverse-search configure.
  rs.configure({ reverseImageSearch: true });
  assert.equal(h.replaceCalls.length, replaceAfterReverse);

  // Visual search ON adopts its full sheet independently.
  vs.applySettings({ visualSearch: true });
  assert.equal(h.D.adoptedStyleSheets.length, 2);
  assert.ok(h.D.adoptedStyleSheets.some((s) => /\.rt-vs-masonry/.test(s.cssText)));
  const replaceAfterVisual = h.replaceCalls.length;

  // Idempotent on repeat visual-search applySettings.
  vs.applySettings({ visualSearch: true });
  assert.equal(h.replaceCalls.length, replaceAfterVisual);

  // Disabling visual search leaves reverse search styles intact.
  vs.applySettings({ visualSearch: false });
  assert.equal(h.D.adoptedStyleSheets.length, 1);
  assert.match(h.D.adoptedStyleSheets[0].cssText, /\.rt-reverse-menu/);

  // Disabling reverse search removes the remaining sheet.
  rs.destroy();
  vs.destroy();
  assert.equal(h.D.adoptedStyleSheets.length, 0);
});
