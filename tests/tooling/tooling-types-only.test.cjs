'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const loadChecker = () => import('../../scripts/check-types-only.mjs');

test('check-types-only accepts type syntax and rejects runtime changes', async () => {
  const { checkTypesOnly } = await loadChecker();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-types-only-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const write = (file, text) => fs.writeFileSync(path.join(root, file), text);
  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    fs.mkdirSync(path.join(root, 'src'));
    write('src/a.ts', 'export function f(a, b) {\n  return a.x + b;\n}\n');
    write('src/b.ts', 'export const g = (el) => el.dataset.v;\n');
    write('src/renamed.js', 'export function read(value) { return value.count; }\n');
    git('add', '.');
    git('commit', '-qm', 'base');

    write(
      'src/a.ts',
      'interface X {\n  x: number;\n}\nexport function f(a: X, b: number): number {\n  // why\n  return (a as X).x + b!;\n}\n'
    );
    write('src/types.ts', 'export interface T {\n  a: string;\n}\nexport type U = T[];\n');
    fs.unlinkSync(path.join(root, 'src/renamed.js'));
    write('src/renamed.ts', 'export function read(value: { count: number }) {\n  return value.count;\n}\n');
    assert.deepEqual((await checkTypesOnly('HEAD', ['src'], root)).problems, []);

    write('src/b.ts', 'export const g = (el: HTMLElement) => el.dataset.w;\n');
    write('src/extra.ts', 'export const extra = 1;\n');
    write('src/renamed.ts', 'export function read(value: { count: number }) { return value.count + 1; }\n');
    const { problems } = await checkTypesOnly('HEAD', ['src'], root);
    assert.ok(problems.some((problem) => /src\/b\.ts: runtime code changed/.test(problem)));
    assert.ok(problems.some((problem) => /src\/extra\.ts: new file has runtime code/.test(problem)));
    assert.ok(problems.some((problem) => /src\/renamed\.ts: runtime code changed/.test(problem)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('check-types-only recognises a source moved out of extension/ and an entry re-pointing its import', async () => {
  const { checkTypesOnly } = await loadChecker();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-types-only-move-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    write('extension/boot.js', 'export function read(value) {\n  return value.count;\n}\n');
    write('src/entries/app.ts', 'import { read } from "../../extension/boot.js";\nread({ count: 1 });\n');
    git('add', '.');
    git('commit', '-qm', 'base');

    fs.unlinkSync(path.join(root, 'extension/boot.js'));
    write(
      'src/feeds/boot.ts',
      'export function read(value: { count: number }): number {\n  return value.count;\n}\n'
    );
    write('src/entries/app.ts', 'import { read } from "../feeds/boot";\nread({ count: 1 });\n');
    const moved = await checkTypesOnly('HEAD', ['src'], root);
    assert.deepEqual(moved.problems, []);
    assert.ok(moved.allowed.some((entry) => /src\/entries\/app\.ts: import path moved/.test(entry)));

    write('src/entries/app.ts', 'import { read } from "../feeds/boot";\nread({ count: 2 });\n');
    const changed = await checkTypesOnly('HEAD', ['src'], root);
    assert.ok(
      changed.problems.some((problem) => /src\/entries\/app\.ts: runtime code changed/.test(problem))
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
