#!/usr/bin/env node
/**
 * `npm run test:watch [-- <test files or globs>]`: rebuild extension/ when src/ changes and rerun the tests.
 *
 * Tests load the BUILT extension/*.js, so a source edit needs `npm run build` first; this does it for you. A change
 * under tests/ reruns without a rebuild. With no arguments it runs the unit layer (`tests/unit/*.test.cjs`).
 *
 *   npm run test:watch                                  # unit layer
 *   npm run test:watch -- tests/dom/history.test.cjs    # one suite
 *   node scripts/test-watch.mjs --once tests/unit/*.test.cjs   # build, run once, exit with the test status
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const once = args.includes('--once');
const targets = args.filter((arg) => arg !== '--once');
if (!targets.length) targets.push('tests/unit/*.test.cjs');

let running = false;
let queued = null; // 'build' | 'test' once a change arrives mid-run
let timer = null;

function build() {
  const result = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: root, stdio: 'inherit' });
  return result.status === 0;
}

function runTests() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', '--test-reporter=dot', ...targets], { cwd: root, stdio: 'inherit' });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

async function cycle(rebuild) {
  if (running) {
    queued = rebuild || queued === 'build' ? 'build' : 'test';
    return 0;
  }
  running = true;
  console.log(`\n[test:watch] ${rebuild ? 'building and ' : ''}running ${targets.join(' ')}`);
  let code = 1;
  if (!rebuild || build()) code = await runTests();
  running = false;
  if (!once) console.log(`[test:watch] ${code === 0 ? 'passed' : 'failed'}; watching src/ and tests/ for changes`);
  if (queued) {
    const next = queued;
    queued = null;
    return cycle(next === 'build');
  }
  return code;
}

function schedule(rebuild) {
  clearTimeout(timer);
  timer = setTimeout(() => cycle(rebuild), 150);
}

if (once) {
  process.exit(await cycle(true));
}

fs.watch(path.join(root, 'src'), { recursive: true }, (_event, name) => {
  if (name && /\.(?:ts|js|css|json)$/.test(String(name))) schedule(true);
});
fs.watch(path.join(root, 'tests'), { recursive: true }, (_event, name) => {
  if (name && /\.cjs$/.test(String(name))) schedule(false);
});
await cycle(true);
