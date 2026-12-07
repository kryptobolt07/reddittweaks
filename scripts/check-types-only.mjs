#!/usr/bin/env node
// @ts-check
/**
 * Proves that changes to TypeScript files since a git revision are type-only: every changed .ts file compiles
 * to exactly the same JavaScript as it did at that revision, once esbuild strips types and comments. New .ts
 * files must compile to nothing but imports and exports of types (for example a types.ts of interfaces).
 * A JavaScript source renamed in place or moved from extension/ into src/ may differ in formatting.
 * Entry files may differ only in import/export specifiers, which esbuild resolves at bundle time.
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

/** @param {string} source @param {string} file @param {boolean} [compact] */
async function compiled(source, file, compact = false) {
  const result = await esbuild.transform(source, {
    loader: file.endsWith('.ts') ? 'ts' : 'js',
    format: 'esm',
    target: 'esnext',
    legalComments: 'none',
    minifyWhitespace: compact,
    sourcefile: file
  });
  return result.code;
}

/** Strip the quoted specifier so a changed import path compares equal to the original binding list. */
function withoutSpecifier(line) {
  return line.replace(/(["'])[^"']*\1/, '$1$1').trim();
}

/** An entry (content script or worker wiring) may re-point an import at a module that moved; the named bindings
 *  and specifier stay the same. */
function importOnlyDifference(file, before, after) {
  if (!file.startsWith('src/entries/') && !file.startsWith('src/worker/')) return false;
  const statement = /^\s*(?:import|export)\b.*?\bfrom\b|^\s*import\s*['"]/;
  if (!statement.test(before) || !statement.test(after)) return false;
  return withoutSpecifier(before) === withoutSpecifier(after);
}

/** @param {string} base @param {string[]} paths @param {string} [root] */
export async function checkTypesOnly(base, paths = ['src', 'types'], root = ROOT) {
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  // extension/ is always scanned so a source moved out of it is recognised as a rename, not a new runtime file.
  const scope = [...new Set([...paths, 'extension'])];
  const changed = git('diff', '--name-status', '--no-renames', base, '--', ...scope)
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
  /** @type {string[]} */
  const allowed = [];
  for (const [status, file] of [...changedTs, ...untracked]) {
    if (status === 'D') {
      problems.push(`${file}: deleted`);
      continue;
    }
    const oldJs = file.replace(/\.ts$/, '.js');
    const oldExtensionJs = 'extension/' + path.posix.basename(oldJs);
    const renamedFrom = status === 'A' &&
      (removedJs.has(oldJs) ? oldJs : file.startsWith('src/') && removedJs.has(oldExtensionJs) && oldExtensionJs);
    const renamed = Boolean(renamedFrom);
    const now = await compiled(fs.readFileSync(path.join(root, file), 'utf8'), file, renamed);
    if (status === 'A' && !renamed) {
      const runtime = now
        .split('\n')
        .filter((line) => line.trim() && !/^export\s*\{\s*\};?$/.test(line.trim()));
      if (runtime.length) problems.push(`${file}: new file has runtime code (${runtime[0].slice(0, 60)})`);
      continue;
    }
    const beforeFile = renamedFrom || file;
    const before = await compiled(git('show', `${base}:${beforeFile}`), beforeFile, renamed);
    if (before !== now) {
      // esbuild can retain a line break introduced by a type annotation or assertion.
      if (!renamed && (await compiled(before, 'before.js', true)) === (await compiled(now, 'after.js', true)))
        continue;
      const a = before.split('\n'),
        b = now.split('\n');
      if (a.length === b.length) {
        const changedLines = a.flatMap((line, index) => (line === b[index] ? [] : [index]));
        if (changedLines.length && changedLines.every((index) => importOnlyDifference(file, a[index], b[index]))) {
          allowed.push(`${file}: import path moved at output line${changedLines.length > 1 ? 's' : ''} ${changedLines.map((index) => index + 1).join(', ')}`);
          continue;
        }
      }
      let i = 0;
      while (i < a.length && a[i] === b[i]) i += 1;
      problems.push(`${file}: runtime code changed at output line ${i + 1}: «${(a[i] ?? '').trim()}» → «${(b[i] ?? '').trim()}»`);
    }
  }
  return { checked: changedTs.length + untracked.length, problems, allowed };
}

async function main() {
  const [base, ...paths] = process.argv.slice(2);
  if (!base) {
    console.error('usage: node scripts/check-types-only.mjs <base-revision> [path ...]');
    process.exit(2);
  }
  const { checked, problems, allowed } = await checkTypesOnly(base, paths.length ? paths : undefined);
  for (const entry of allowed) console.log(`· ${entry}`);
  for (const problem of problems) console.error(`✗ ${problem}`);
  if (problems.length) process.exit(1);
  console.log(`✓ ${checked} changed TypeScript file(s) compile to the same JavaScript as ${base}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
