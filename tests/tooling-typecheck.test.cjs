const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const repo = path.join(__dirname, '..');
const tscBin = path.join(repo, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');

function runTsc(args, cwd = repo) {
  return spawnSync(tscBin, args, { cwd, encoding: 'utf8' });
}

test('tsconfig.json enables checkJs + noEmit across core runtime, worker, and script files', () => {
  const tsconfig = JSON.parse(fs.readFileSync(path.join(repo, 'tsconfig.json'), 'utf8'));
  assert.equal(tsconfig.compilerOptions.allowJs, true);
  assert.equal(tsconfig.compilerOptions.checkJs, true);
  assert.equal(tsconfig.compilerOptions.noEmit, true);
  for (const required of [
    'types/**/*.d.ts',
    'extension/rt-runtime.js',
    'extension/rt-core.js',
    'extension/background.js',
    'extension/post-model.js',
    'extension/worker-settings.js',
    'scripts/check-repo-health.mjs',
    'scripts/prepare-release.mjs'
  ]) {
    assert.ok(tsconfig.include.includes(required), `tsconfig.json must include ${required}`);
  }
});

test('types/extension.d.ts RTSettings stays in parity with RTRuntime.SETTINGS_SCHEMA', () => {
  const ctx = {
    URL,
    RegExp,
    Date,
    Number,
    Boolean,
    String,
    Object,
    Array,
    Set,
    Map,
    Math,
    JSON,
    Error,
    TypeError
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(repo, 'extension/rt-runtime.js'), 'utf8'), ctx);
  const schemaKeys = Object.keys(ctx.RTRuntime.SETTINGS_SCHEMA).sort();

  const dts = fs.readFileSync(path.join(repo, 'types/extension.d.ts'), 'utf8');
  const extractKeys = (iface) => {
    const match = dts.match(new RegExp(`interface ${iface}[^{]*\\{([\\s\\S]*?)\\n\\}`));
    assert.ok(match, `Missing interface ${iface} in types/extension.d.ts`);
    return [...match[1].matchAll(/^  ([a-zA-Z0-9_]+):/gm)].map((m) => m[1]);
  };
  const declaredKeys = [...new Set([...extractKeys('RTVideoSettings'), ...extractKeys('RTSettings')])].sort();
  assert.deepEqual(declaredKeys, schemaKeys);
});

test('npm run typecheck passes with zero diagnostics on the repository', () => {
  const res = runTsc(['--noEmit', '-p', path.join(repo, 'tsconfig.json')]);
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
});

test('tsc --noEmit fails cleanly on a fixture with deliberate contract type errors', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-typecheck-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const badFixture = path.join(dir, 'bad-contract.js');
  fs.writeFileSync(
    badFixture,
    [
      '(() => {',
      "  'use strict';",
      '  const settings = globalThis.RTRuntime.normalizeSettings({});',
      '  void settings.nonExistentSettingKey;',
      "  globalThis.RTBackground.register('rt-test', 12345);",
      '  globalThis.RTCore.adoptStyles(document);',
      '})();',
      ''
    ].join('\n'),
    'utf8'
  );

  const fixtureConfig = path.join(dir, 'tsconfig.json');
  fs.writeFileSync(
    fixtureConfig,
    JSON.stringify(
      {
        compilerOptions: {
          allowJs: true,
          checkJs: true,
          noEmit: true,
          target: 'ES2022',
          lib: ['ES2022', 'DOM', 'DOM.Iterable'],
          strict: false,
          strictNullChecks: false,
          noImplicitAny: false,
          skipLibCheck: true
        },
        files: [path.join(repo, 'types/extension.d.ts'), badFixture]
      },
      null,
      2
    ),
    'utf8'
  );

  const res = runTsc(['--noEmit', '-p', fixtureConfig], dir);
  assert.notEqual(res.status, 0, 'Expected tsc to fail on deliberate type errors');
  const output = `${res.stdout}\n${res.stderr}`;
  assert.match(output, /TS2339:.*nonExistentSettingKey/);
  assert.match(output, /TS2345:.*number.*RTBackgroundHandler/);
  assert.match(output, /TS2554:.*Expected 3 arguments, but got 1/);
});
