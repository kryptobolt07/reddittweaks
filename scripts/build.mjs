#!/usr/bin/env node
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

// Preserved verbatim at top level of extension/background.js so scripts/package.py
// Chromium allowlisting and Firefox inline_worker() static inlining work unchanged.
const WORKER_IMPORT_SCRIPTS = [
  '',
  "importScripts('rt-runtime.js', 'directory-model.js', 'post-model.js', 'worker-settings.js');",
  "importScripts('search-core.js', 'message-store-shared.js', 'message-store.js', 'message-accounts.js');",
  "importScripts('cache-broker.js');",
  '/* Public post archives have their own bounded transport and never join chat queues. */',
  "importScripts('feed-filters.js', 'removal-model.js', 'removal-store.js', 'removal-broker.js');",
  "importScripts('archive-memo.js', 'post-broker.js');",
  "// Viewed-posts History beyond Reddit's 20 (docs/viewed-history-spec.md); needs post-model.",
  "importScripts('viewed-store.js', 'viewed-broker.js');",
  "importScripts('raffler-broker.js');",
  "importScripts('download-model.js', 'download-broker.js');",
  '// Saved Reddit accounts and session swaps (docs/account-switcher-spec.md); needs post-model.',
  "importScripts('account-broker.js');",
  "importScripts('embed-player-hosts.js');",
  "importScripts('embed-poster-broker.js');",
  "importScripts('visual-search-model.js', 'reverse-sites.js', 'visual-search-broker.js');",
  "importScripts('thread-visits-model.js', 'thread-visits-store.js', 'thread-visits-broker.js');",
  "importScripts('mute-model.js', 'mute-broker.js', 'mute-menu.js');",
  "importScripts('access-broker.js');"
].join('\n');

/**
 * @typedef {{ readonly entry: string, readonly outfile: string, readonly footer?: string }} BuildEntry
 */

/** @type {readonly BuildEntry[]} */
export const ENTRIES = Object.freeze([
  Object.freeze({
    entry: 'src/core/rt-runtime.ts',
    outfile: 'extension/rt-runtime.js'
  }),
  Object.freeze({
    entry: 'src/worker/background.ts',
    outfile: 'extension/background.js',
    footer: WORKER_IMPORT_SCRIPTS
  }),
  Object.freeze({
    entry: 'src/worker/worker-settings.ts',
    outfile: 'extension/worker-settings.js'
  })
]);

/**
 * Render a single entry point deterministically in memory.
 * @param {BuildEntry} spec
 * @param {string} [rootDir]
 * @returns {Promise<string>}
 */
export async function renderEntry(spec, rootDir = DEFAULT_ROOT) {
  const entryPath = path.join(rootDir, spec.entry);
  const banner = `/* Built from ${spec.entry} via scripts/build.mjs — edit src/ and run npm run build. */`;
  /** @type {import('esbuild').BuildOptions} */
  const options = {
    entryPoints: [entryPath],
    bundle: true,
    minify: false,
    write: false,
    format: 'iife',
    target: ['chrome111', 'firefox140'],
    charset: 'utf8',
    legalComments: 'inline',
    logLevel: 'silent',
    absWorkingDir: rootDir,
    banner: { js: banner }
  };
  if (spec.footer) {
    options.footer = { js: spec.footer };
  }
  const result = await esbuild.build(options);
  if (!result.outputFiles || result.outputFiles.length !== 1) {
    throw new Error(`esbuild produced unexpected output count for ${spec.entry}`);
  }
  const text = result.outputFiles[0].text;
  return text.endsWith('\n') ? text : `${text}\n`;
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
  for (const spec of entries) {
    const code = await renderEntry(spec, rootDir);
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
  for (const spec of entries) {
    const expected = await renderEntry(spec, rootDir);
    const outPath = path.join(rootDir, spec.outfile);
    if (!fs.existsSync(outPath)) {
      missing.push(spec.outfile);
      continue;
    }
    const actual = fs.readFileSync(outPath, 'utf8');
    if (actual !== expected) {
      stale.push(spec.outfile);
    }
  }
  const elapsedMs = Math.round(performance.now() - start);
  return {
    ok: missing.length === 0 && stale.length === 0,
    checked: entries.length,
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
