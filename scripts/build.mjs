#!/usr/bin/env node
// @ts-check
/**
 * Deterministic, non-minified TypeScript + ES Modules build pipeline (src/ -> extension/).
 *
 * Usage:
 *   node scripts/build.mjs [--check] [--root <dir>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_ROOT = path.resolve(__dirname, '..');

/**
 * @typedef {{ readonly entry: string, readonly outfile: string, readonly inject?: string, readonly fixture?: boolean }} BuildEntry
 */

/** @type {readonly BuildEntry[]} */
export const ENTRIES = Object.freeze([
  ...[
    'chat-main',
    'isolated-boot',
    'chat-idle',
    'posts-main',
    'posts-boot',
    'posts-idle',
    'nav-paint-main',
    'popup',
    'account-refresh',
    'raffle',
    'redaction',
    'moderation'
  ].map((name) => ({
    entry: `src/entries/${name}.ts`,
    outfile: `extension/bundles/${name}.js`
  })),
  {
    entry: 'src/worker/background.ts',
    outfile: 'extension/background.js',
    inject: 'src/worker/extension-api.ts'
  },
  { entry: 'src/core/rt-runtime.ts', outfile: 'extension/rt-runtime.js', fixture: true },
  { entry: 'src/core/page-arrival.ts', outfile: 'extension/page-arrival.js', fixture: true },
  { entry: 'src/feeds/page-scrollbar.ts', outfile: 'extension/page-scrollbar.js', fixture: true },
  { entry: 'src/worker/cache-broker.ts', outfile: 'extension/cache-broker.js', fixture: true },
  { entry: 'src/media/download-model.ts', outfile: 'extension/download-model.js', fixture: true },
  {
    entry: 'src/visual-search/visual-search-broker.ts',
    outfile: 'extension/visual-search-broker.js',
    fixture: true
  },
  {
    entry: 'src/visual-search/visual-search-model.ts',
    outfile: 'extension/visual-search-model.js',
    fixture: true
  },
  { entry: 'src/core/rt-core.ts', outfile: 'extension/rt-core.js', fixture: true },
  { entry: 'src/media/embed-player.ts', outfile: 'extension/embed-player.js' },
  { entry: 'src/media/embed-player-main.ts', outfile: 'extension/embed-player-main.js' },
  { entry: 'src/visual-search/search-icons.ts', outfile: 'extension/search-icons.js', fixture: true },
  { entry: 'src/posts/share-links-settings.ts', outfile: 'extension/share-links-settings.js', fixture: true },
  {
    entry: 'src/feeds/content-mute-styles.css.ts',
    outfile: 'extension/content-mute-styles.js',
    fixture: true
  },
  {
    entry: 'src/media/download-media-styles.css.ts',
    outfile: 'extension/download-media-styles.js',
    fixture: true
  },
  {
    entry: 'src/feeds/subreddit-archive-styles.css.ts',
    outfile: 'extension/subreddit-archive-styles.js',
    fixture: true
  },
  {
    entry: 'src/chat/unified-search-styles.css.ts',
    outfile: 'extension/unified-search-styles.js',
    fixture: true
  },
  {
    entry: 'src/visual-search/visual-search-styles.css.ts',
    outfile: 'extension/visual-search-styles.js',
    fixture: true
  },
  { entry: 'src/chat/chat-filter-rail.ts', outfile: 'extension/chat-filter-rail.js', fixture: true },
  { entry: 'src/chat/room-header-actions.ts', outfile: 'extension/room-header-actions.js', fixture: true },
  { entry: 'src/chat/media-preview.ts', outfile: 'extension/media-preview.js', fixture: true },
  { entry: 'src/chat/content.ts', outfile: 'extension/content.js', fixture: true },
  { entry: 'src/chat/page-bridge.ts', outfile: 'extension/page-bridge.js', fixture: true },
  { entry: 'src/accounts/account-broker.ts', outfile: 'extension/account-broker.js', fixture: true },
  { entry: 'src/popup/popup.ts', outfile: 'extension/popup.js', fixture: true },
  { entry: 'src/popup/popup-accounts.ts', outfile: 'extension/popup-accounts.js', fixture: true },
  { entry: 'src/popup/popup-mutes.ts', outfile: 'extension/popup-mutes.js', fixture: true },
  { entry: 'src/chat/data-client.ts', outfile: 'extension/data-client.js', fixture: true },
  { entry: 'src/chat/history-store.ts', outfile: 'extension/history-store.js', fixture: true },
  { entry: 'src/chat/directory-model.ts', outfile: 'extension/directory-model.js', fixture: true },
  { entry: 'src/chat/global-search-model.ts', outfile: 'extension/global-search-model.js', fixture: true },
  { entry: 'src/chat/message-store.ts', outfile: 'extension/message-store.js', fixture: true },
  { entry: 'src/chat/message-cache-client.ts', outfile: 'extension/message-cache-client.js', fixture: true },
  { entry: 'src/chat/message-accounts.ts', outfile: 'extension/message-accounts.js', fixture: true },
  { entry: 'src/chat/directory-store.ts', outfile: 'extension/directory-store.js', fixture: true },
  { entry: 'src/chat/chat-ownership.ts', outfile: 'extension/chat-ownership.js', fixture: true },
  { entry: 'src/chat/native-identities.ts', outfile: 'extension/native-identities.js', fixture: true },
  { entry: 'src/chat/adapter.ts', outfile: 'extension/adapter.js', fixture: true },
  { entry: 'src/chat/search-core.ts', outfile: 'extension/search-core.js', fixture: true },
  { entry: 'src/chat/date-picker.ts', outfile: 'extension/date-picker.js', fixture: true },
  { entry: 'src/chat/unified-search.ts', outfile: 'extension/unified-search.js', fixture: true },
  { entry: 'src/chat/chat-cache-read.ts', outfile: 'extension/chat-cache-read.js', fixture: true },
  { entry: 'src/feeds/feed-filters.ts', outfile: 'extension/feed-filters.js', fixture: true },
  { entry: 'src/feeds/list-filters.ts', outfile: 'extension/list-filters.js', fixture: true },
  { entry: 'src/feeds/feed-sheet.ts', outfile: 'extension/feed-sheet.js', fixture: true },
  { entry: 'src/feeds/content-mute.ts', outfile: 'extension/content-mute.js', fixture: true },
  { entry: 'src/feeds/mute-model.ts', outfile: 'extension/mute-model.js', fixture: true },
  { entry: 'src/feeds/mute-menu.ts', outfile: 'extension/mute-menu.js', fixture: true },
  { entry: 'src/feeds/mute-broker.ts', outfile: 'extension/mute-broker.js', fixture: true },
  { entry: 'src/feeds/smooth-scroll.ts', outfile: 'extension/smooth-scroll.js', fixture: true },
  { entry: 'src/feeds/text-select.ts', outfile: 'extension/text-select.js', fixture: true },
  { entry: 'src/feeds/community-icons.ts', outfile: 'extension/community-icons.js', fixture: true },
  { entry: 'src/feeds/public-browser.ts', outfile: 'extension/public-browser.js', fixture: true },
  { entry: 'src/chat/message-store-shared.ts', outfile: 'extension/message-store-shared.js', fixture: true },
  { entry: 'src/chat/native-labels.ts', outfile: 'extension/native-labels.js', fixture: true },
  { entry: 'src/media/access-broker.ts', outfile: 'extension/access-broker.js', fixture: true },
  { entry: 'src/media/download-broker.ts', outfile: 'extension/download-broker.js', fixture: true },
  { entry: 'src/media/embed-player-hosts.ts', outfile: 'extension/embed-player-hosts.js', fixture: true },
  { entry: 'src/media/embed-poster-broker.ts', outfile: 'extension/embed-poster-broker.js', fixture: true },
  { entry: 'src/media/video-overlay.ts', outfile: 'extension/video-overlay.js', fixture: true },
  { entry: 'src/posts/markdown-lite.ts', outfile: 'extension/markdown-lite.js', fixture: true },
  { entry: 'src/posts/redaction-model.ts', outfile: 'extension/redaction-model.js', fixture: true },
  { entry: 'src/posts/redaction-ui.ts', outfile: 'extension/redaction-ui.js', fixture: true },
  { entry: 'src/posts/post-menu-dom.ts', outfile: 'extension/post-menu-dom.js', fixture: true },
  { entry: 'src/posts/removal-model.ts', outfile: 'extension/removal-model.js', fixture: true },
  { entry: 'src/posts/removal-store.ts', outfile: 'extension/removal-store.js', fixture: true },
  { entry: 'src/posts/removal-broker.ts', outfile: 'extension/removal-broker.js', fixture: true },
  { entry: 'src/posts/own-removal.ts', outfile: 'extension/own-removal.js', fixture: true },
  { entry: 'src/posts/post-broker.ts', outfile: 'extension/post-broker.js', fixture: true },
  { entry: 'src/posts/archive-memo.ts', outfile: 'extension/archive-memo.js', fixture: true },
  { entry: 'src/posts/archive-query.ts', outfile: 'extension/archive-query.js', fixture: true },
  { entry: 'src/posts/archive-view.ts', outfile: 'extension/archive-view.js', fixture: true },
  { entry: 'src/posts/raffle-model.ts', outfile: 'extension/raffle-model.js', fixture: true },
  { entry: 'src/posts/raffler-broker.ts', outfile: 'extension/raffler-broker.js', fixture: true },
  { entry: 'src/posts/recent-searches.ts', outfile: 'extension/recent-searches.js', fixture: true },
  { entry: 'src/posts/share-links-page.ts', outfile: 'extension/share-links-page.js', fixture: true },
  { entry: 'src/visual-search/reverse-sites.ts', outfile: 'extension/reverse-sites.js', fixture: true },
  { entry: 'src/visual-search/visual-player.ts', outfile: 'extension/visual-player.js', fixture: true },
  { entry: 'src/entries/post-model.ts', outfile: 'extension/post-model.js', fixture: true },
  { entry: 'src/entries/native-removal-main.ts', outfile: 'extension/native-removal.js', fixture: true },
  { entry: 'src/feeds/mobile-home-header.ts', outfile: 'extension/mobile-home-header.js', fixture: true },
  { entry: 'src/media/video-control.ts', outfile: 'extension/video-control.js', fixture: true },
  { entry: 'src/visual-search/visual-search.ts', outfile: 'extension/visual-search.js', fixture: true },
  { entry: 'src/posts/post-page-bridge.ts', outfile: 'extension/post-page-bridge.js', fixture: true },
  { entry: 'src/posts/post-discovery.ts', outfile: 'extension/post-discovery.js', fixture: true },
  { entry: 'src/posts/raffle-ui.ts', outfile: 'extension/raffle-ui.js', fixture: true },
  { entry: 'src/posts/unapproved-filter.ts', outfile: 'extension/unapproved-filter.js', fixture: true },
  { entry: 'src/entries/page-tools.ts', outfile: 'extension/page-tools.js', fixture: true },
  { entry: 'src/feeds/subreddit-archive.ts', outfile: 'extension/subreddit-archive.js', fixture: true },
  {
    entry: 'src/visual-search/visual-search-boot.ts',
    outfile: 'extension/visual-search-boot.js',
    fixture: true
  },
  { entry: 'src/chat/chat-startup.ts', outfile: 'extension/chat-startup.js', fixture: true },
  { entry: 'src/feeds/android-app-prompt.ts', outfile: 'extension/android-app-prompt.js', fixture: true },
  { entry: 'src/posts/thread-restore.ts', outfile: 'extension/thread-restore.js', fixture: true },
  { entry: 'src/posts/unread-comments.ts', outfile: 'extension/unread-comments.js', fixture: true },
  { entry: 'src/posts/comment-ergonomics.ts', outfile: 'extension/comment-ergonomics.js', fixture: true },
  {
    entry: 'src/posts/comment-ergonomics-model.ts',
    outfile: 'extension/comment-ergonomics-model.js',
    fixture: true
  },
  { entry: 'src/posts/thread-visits-broker.ts', outfile: 'extension/thread-visits-broker.js', fixture: true },
  { entry: 'src/posts/thread-visits-model.ts', outfile: 'extension/thread-visits-model.js', fixture: true },
  { entry: 'src/posts/thread-visits-store.ts', outfile: 'extension/thread-visits-store.js', fixture: true },
  { entry: 'src/posts/recent-posts.ts', outfile: 'extension/recent-posts.js', fixture: true },
  { entry: 'src/posts/viewed-broker.ts', outfile: 'extension/viewed-broker.js', fixture: true },
  { entry: 'src/posts/viewed-store.ts', outfile: 'extension/viewed-store.js', fixture: true },
  { entry: 'src/posts/viewed-history.ts', outfile: 'extension/viewed-history.js', fixture: true },
  { entry: 'src/visual-search/reverse-search.ts', outfile: 'extension/reverse-search.js', fixture: true },
  { entry: 'src/media/download-ui.ts', outfile: 'extension/download-ui.js', fixture: true },
  { entry: 'src/posts/profile-notice.ts', outfile: 'extension/profile-notice.js', fixture: true },
  { entry: 'src/accounts/account-switcher.ts', outfile: 'extension/account-switcher.js', fixture: true },
  { entry: 'src/worker/worker-settings.ts', outfile: 'extension/worker-settings.js', fixture: true },
  {
    entry: 'src/feeds/live-subreddit-filters.ts',
    outfile: 'extension/live-subreddit-filters.js',
    fixture: true
  }
]);

/**
 * Render a single entry point deterministically in memory.
 * @param {BuildEntry} spec
 * @param {string} [rootDir]
 */
async function bundleEntry(spec, rootDir) {
  const entryPath = path.join(rootDir, spec.entry);
  const banner = `/* Built from ${spec.entry} via scripts/build.mjs — edit src/ and run npm run build. */`;
  /** @type {import('esbuild').BuildOptions} */
  const options = {
    entryPoints: [entryPath],
    bundle: true,
    minify: false,
    write: false,
    metafile: true,
    inject: spec.inject ? [spec.inject] : [],
    format: 'iife',
    target: ['chrome111', 'firefox140'],
    charset: 'utf8',
    legalComments: 'inline',
    logLevel: 'silent',
    absWorkingDir: rootDir,
    banner: { js: banner }
  };
  const result = await esbuild.build(options);
  if (!result.outputFiles || result.outputFiles.length !== 1) {
    throw new Error(`esbuild produced unexpected output count for ${spec.entry}`);
  }
  return {
    code: result.outputFiles[0].text,
    inputs: Object.keys(result.metafile.inputs)
  };
}

/**
 * @param {BuildEntry} spec
 * @param {string} [rootDir]
 */
export async function renderEntry(spec, rootDir = DEFAULT_ROOT) {
  return (await bundleEntry(spec, rootDir)).code;
}

/**
 * @param {string} rootDir
 * @param {readonly BuildEntry[]} entries
 */
async function renderBuild(rootDir, entries) {
  const outputs = await Promise.all(
    entries.map(async (spec) => ({
      ...spec,
      ...(await bundleEntry(spec, rootDir))
    }))
  );
  const sources = [
    ...new Set(
      outputs.flatMap(({ inputs }) =>
        inputs
          .filter((input) => input.startsWith('extension/'))
          .map((input) => input.slice('extension/'.length))
      )
    )
  ].sort();
  const fixtures = entries
    .filter((entry) => entry.fixture)
    .map((entry) => entry.outfile.slice('extension/'.length));
  const generated = entries
    .filter((entry) => !entry.fixture)
    .map((entry) => entry.outfile.slice('extension/'.length));
  const bundles = Object.fromEntries(
    outputs
      .filter((entry) => !entry.fixture)
      .map(({ outfile, inputs }) => [
        outfile.slice('extension/'.length),
        inputs.filter((input) => !input.startsWith('src/entries/'))
      ])
  );
  return [
    ...outputs,
    {
      entry: 'esbuild inputs',
      outfile: 'extension/bundles/inputs.json',
      code: JSON.stringify({ sources, fixtures, generated, bundles }, null, 2) + '\n'
    }
  ];
}

/**
 * Build all entries from src/ into extension/.
 * @param {string} [rootDir]
 * @param {readonly BuildEntry[]} [entries]
 */
export async function buildAll(rootDir = DEFAULT_ROOT, entries = ENTRIES) {
  const start = performance.now();
  /** @type {Array<{ entry: string, outfile: string, bytes: number }>} */
  const built = [];
  for (const spec of await renderBuild(rootDir, entries)) {
    const { code } = spec;
    const outPath = path.join(rootDir, spec.outfile);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, code, 'utf8');
    built.push({ entry: spec.entry, outfile: spec.outfile, bytes: Buffer.byteLength(code, 'utf8') });
  }
  const elapsedMs = Math.round(performance.now() - start);
  return { ok: true, built, elapsedMs };
}

/**
 * Verify all built outputs on disk match deterministic esbuild output byte-for-byte.
 * @param {string} [rootDir]
 * @param {readonly BuildEntry[]} [entries]
 */
export async function checkBuild(rootDir = DEFAULT_ROOT, entries = ENTRIES) {
  const start = performance.now();
  /** @type {string[]} */
  const missing = [];
  /** @type {string[]} */
  const stale = [];
  const outputs = await renderBuild(rootDir, entries);
  for (const spec of outputs) {
    const outPath = path.join(rootDir, spec.outfile);
    if (!fs.existsSync(outPath)) {
      missing.push(spec.outfile);
      continue;
    }
    const actual = fs.readFileSync(outPath, 'utf8');
    if (actual !== spec.code) {
      stale.push(spec.outfile);
    }
  }
  const elapsedMs = Math.round(performance.now() - start);
  return {
    ok: missing.length === 0 && stale.length === 0,
    checked: outputs.length,
    missing,
    stale,
    elapsedMs
  };
}

/**
 * @param {string[]} argv
 */
async function main(argv) {
  let checkMode = false;
  let rootDir = DEFAULT_ROOT;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check') {
      checkMode = true;
    } else if (arg === '--root' && argv[i + 1]) {
      rootDir = path.resolve(argv[++i]);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  if (checkMode) {
    const res = await checkBuild(rootDir);
    if (!res.ok) {
      for (const file of res.missing) console.error(`[MISSING] ${file}`);
      for (const file of res.stale) console.error(`[STALE]   ${file}`);
      console.error(`Build check failed (${res.elapsedMs}ms). Run \`npm run build\` to regenerate.`);
      process.exit(1);
    }
    console.log(`Build check passed (${res.checked} entries in ${res.elapsedMs}ms).`);
    return;
  }

  const res = await buildAll(rootDir);
  for (const item of res.built) {
    console.log(`Built ${item.outfile} from ${item.entry} (${item.bytes} bytes)`);
  }
  console.log(`Build completed (${res.built.length} entries in ${res.elapsedMs}ms).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err?.message || err);
    process.exit(1);
  });
}
