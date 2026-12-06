const test = require('node:test');
const { importSource } = require('./helpers/import-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repo = path.join(__dirname, '..');
const tscBin = path.join(repo, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');

function runTsc(args, cwd = repo) {
  return spawnSync(tscBin, args, { cwd, encoding: 'utf8' });
}

test('tsconfig.json checks TypeScript modules and opts existing JavaScript contracts into noEmit', () => {
  const tsconfig = JSON.parse(fs.readFileSync(path.join(repo, 'tsconfig.json'), 'utf8'));
  assert.equal(tsconfig.compilerOptions.allowJs, true);
  assert.equal(tsconfig.compilerOptions.noEmit, true);
  for (const required of [
    'types/**/*.d.ts',
    'src/**/*.ts',
    'extension/rt-core.js',
    'src/posts/*.js',
    'scripts/build.mjs',
    'scripts/check-repo-health.mjs',
    'scripts/prepare-release.mjs'
  ]) {
    assert.ok(tsconfig.include.includes(required), `tsconfig.json must include ${required}`);
  }
  for (const file of [
    'extension/rt-core.js',
    'src/posts/post-model.js',
    'src/posts/post-settings.js',
    'scripts/build.mjs'
  ]) {
    assert.match(fs.readFileSync(path.join(repo, file), 'utf8'), /^\/\/ @ts-check$/m);
  }
});

test('types/extension.d.ts RTSettings stays in parity with the TypeScript settings schema', async () => {
  const { SETTINGS_SCHEMA, deriveSettingsRegistry } = await importSource('src/core/settings-schema.ts');
  const schemaKeys = Object.keys(deriveSettingsRegistry(SETTINGS_SCHEMA).SETTINGS_DEFAULTS).sort();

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
