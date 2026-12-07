#!/usr/bin/env node
// @ts-check
/**
 * Proves that changes to TypeScript files since a git revision are type-only: every changed .ts file compiles
 * to exactly the same JavaScript as it did at that revision, once esbuild strips types and comments. New .ts
 * files must compile to nothing but imports and exports of types (for example a types.ts of interfaces).
 * A JavaScript source replaced by a same-path TypeScript source may differ in formatting.
 *
 * Usage:
 *   node scripts/check-types-only.mjs <base-revision> [path ...]   (default paths: src types)
 */

import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** @param {string} source @param {string} file */
async function compiled(source, file, renamed = false) {
  const result = await esbuild.transform(source, {
    loader: file.endsWith('.ts') ? 'ts' : 'js',
    format: 'esm',
    target: 'esnext',
    legalComments: 'none',
    minifyWhitespace: renamed,
    sourcefile: file
  });
  return result.code;
}

/** @param {string} base @param {string[]} paths @param {string} [root] */
export async function checkTypesOnly(base, paths = ['src', 'types'], root = ROOT) {
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const changed = git('diff', '--name-status', '--no-renames', base, '--', ...paths)
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'));
  const removedJs = new Set(changed.filter(([status, file]) => status === 'D' && file.endsWith('.js')).map(([, file]) => file));
  const changedTs = changed.filter(([, file]) => file.endsWith('.ts') && !file.endsWith('.d.ts'));
  const untracked = git('ls-files', '--others', '--exclude-standard', '--', ...paths)
    .split('\n')
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
    .map((file) => ['A', file]);
  /** @type {string[]} */
  const problems = [];
  for (const [status, file] of [...changedTs, ...untracked]) {
    if (status === 'D') {
      problems.push(`${file}: deleted`);
      continue;
    }
    const oldJs = file.replace(/\.ts$/, '.js');
    const renamed = status === 'A' && removedJs.has(oldJs);
    const now = await compiled(fs.readFileSync(path.join(root, file), 'utf8'), file, renamed);
    if (status === 'A' && !renamed) {
      const runtime = now
        .split('\n')
        .filter((line) => line.trim() && !/^export\s*\{\s*\};?$/.test(line.trim()));
      if (runtime.length) problems.push(`${file}: new file has runtime code (${runtime[0].slice(0, 60)})`);
      continue;
    }
    const beforeFile = renamed ? oldJs : file;
    const before = await compiled(git('show', `${base}:${beforeFile}`), beforeFile, renamed);
    if (before !== now) {
      const a = before.split('\n'),
        b = now.split('\n');
      let i = 0;
      while (i < a.length && a[i] === b[i]) i += 1;
      problems.push(`${file}: runtime code changed at output line ${i + 1}: «${(a[i] ?? '').trim()}» → «${(b[i] ?? '').trim()}»`);
    }
  }
  return { checked: changedTs.length + untracked.length, problems };
}

async function main() {
  const [base, ...paths] = process.argv.slice(2);
  if (!base) {
    console.error('usage: node scripts/check-types-only.mjs <base-revision> [path ...]');
    process.exit(2);
  }
  const { checked, problems } = await checkTypesOnly(base, paths.length ? paths : undefined);
  for (const problem of problems) console.error(`✗ ${problem}`);
  if (problems.length) process.exit(1);
  console.log(`✓ ${checked} changed TypeScript file(s) compile to the same JavaScript as ${base}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
