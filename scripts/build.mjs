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
  { entry: 'src/entries/post-model.ts', outfile: 'extension/post-model.js', fixture: true },
  { entry: 'src/entries/native-removal-main.ts', outfile: 'extension/native-removal.js', fixture: true },
  { entry: 'src/feeds/mobile-home-header.ts', outfile: 'extension/mobile-home-header.js', fixture: true },
  { entry: 'src/media/video-control.js', outfile: 'extension/video-control.js', fixture: true },
  { entry: 'src/visual-search/visual-search.js', outfile: 'extension/visual-search.js', fixture: true },
  { entry: 'src/posts/post-page-bridge.ts', outfile: 'extension/post-page-bridge.js', fixture: true },
  { entry: 'src/posts/post-discovery.js', outfile: 'extension/post-discovery.js', fixture: true },
  { entry: 'src/posts/raffle-ui.js', outfile: 'extension/raffle-ui.js', fixture: true },
  { entry: 'src/posts/unapproved-filter.js', outfile: 'extension/unapproved-filter.js', fixture: true },
  { entry: 'src/entries/page-tools.ts', outfile: 'extension/page-tools.js', fixture: true },
  { entry: 'src/feeds/subreddit-archive.js', outfile: 'extension/subreddit-archive.js', fixture: true },
  {
    entry: 'src/visual-search/visual-search-boot.js',
    outfile: 'extension/visual-search-boot.js',
    fixture: true
  },
  { entry: 'src/chat/chat-startup.js', outfile: 'extension/chat-startup.js', fixture: true },
  { entry: 'src/feeds/android-app-prompt.js', outfile: 'extension/android-app-prompt.js', fixture: true },
  { entry: 'src/posts/thread-restore.js', outfile: 'extension/thread-restore.js', fixture: true },
  { entry: 'src/posts/viewed-history.js', outfile: 'extension/viewed-history.js', fixture: true },
  { entry: 'src/visual-search/reverse-search.js', outfile: 'extension/reverse-search.js', fixture: true },
  { entry: 'src/media/download-ui.js', outfile: 'extension/download-ui.js', fixture: true },
  { entry: 'src/posts/profile-notice.js', outfile: 'extension/profile-notice.js', fixture: true },
  { entry: 'src/accounts/account-switcher.js', outfile: 'extension/account-switcher.js', fixture: true },
  { entry: 'src/worker/worker-settings.ts', outfile: 'extension/worker-settings.js', fixture: true },
  {
    entry: 'src/feeds/live-subreddit-filters.js',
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
