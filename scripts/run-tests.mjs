#!/usr/bin/env node
/**
 * `node scripts/run-tests.mjs [unit|dom|tooling ...] [--reporter=dot|spec]`: run test layers slowest file first.
 *
 * `node --test <globs>` sorts every matched path, so `tests/unit/` (home of the slowest CPU-bound suite) started
 * last and set the wall time. Files run in parallel processes, so the wall time is the latest finish: starting the
 * longest files first (durations from the previous run, unknown files first) keeps one slow file off the tail.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from 'node:test';
import { dot, spec } from 'node:test/reporters';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LAYERS = ['unit', 'dom', 'tooling'];
const args = process.argv.slice(2);
const reporterName = (args.find((arg) => arg.startsWith('--reporter=')) ?? '--reporter=dot').slice('--reporter='.length);
const chosen = args.filter((arg) => !arg.startsWith('--'));
for (const layer of chosen) {
  if (!LAYERS.includes(layer)) throw new Error(`Unknown test layer "${layer}" (expected ${LAYERS.join(', ')})`);
}

const rel = (file) => path.relative(root, file).split(path.sep).join('/');
const files = (chosen.length ? chosen : LAYERS).flatMap((layer) =>
  fs
    .readdirSync(path.join(root, 'tests', layer))
    .filter((name) => name.endsWith('.test.cjs'))
    .sort()
    .map((name) => path.join(root, 'tests', layer, name))
);

const cachePath = path.join(root, 'node_modules', '.cache', 'reddit-tweaks', 'test-durations.json');
let last = {};
try {
  last = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
} catch {}
const ordered = files
  .map((file, index) => ({ file, index, ms: last[rel(file)] ?? Number.POSITIVE_INFINITY }))
  .sort((a, b) => b.ms - a.ms || a.index - b.index)
  .map(({ file }) => file);

const durations = {};
const record = ({ nesting, file, details }) => {
  if (nesting !== 0 || !file || !details) return;
  durations[rel(file)] = (durations[rel(file)] ?? 0) + (details.duration_ms ?? 0);
};

const stream = run({ files: ordered, concurrency: Math.max(1, os.availableParallelism() - 1) });
stream.on('test:pass', record);
stream.on('test:fail', (event) => {
  record(event);
  if (!event.details?.error?.failureType?.includes('todo')) process.exitCode = 1;
});
stream.on('end', () => {
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  const kept = Object.fromEntries(Object.entries({ ...last, ...durations }).filter(([file]) => fs.existsSync(path.join(root, file))));
  fs.writeFileSync(cachePath, JSON.stringify(kept, null, 2) + '\n');
});
stream.compose(reporterName === 'spec' ? new spec() : dot).pipe(process.stdout);
