'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repo = path.join(__dirname, '../..');
const loadChecker = () => import('../../scripts/check-repo-health.mjs');

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-sources-'));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

test('typescript-sources passes on the repository', async () => {
  const { checkTypeScriptSources } = await loadChecker();
  const result = checkTypeScriptSources(repo);
  assert.equal(result.ok, true, result.errors.join('\n'));
});

test('test-layout passes on the repository', async () => {
  const { checkTestLayout } = await loadChecker();
  const result = checkTestLayout(repo);
  assert.equal(result.ok, true, result.errors.join('\n'));
});

test('test-layout rejects loose suites and unit suites that reach jsdom or a subprocess', async () => {
  const { checkTestLayout } = await loadChecker();
  const root = tree({
    'tests/helpers/lazy.cjs':
      "// require('jsdom') in a comment is ignored\nmodule.exports = () => require('jsdom');\n",
    'tests/helpers/spawn.cjs': "module.exports = require('node:child_process');\n",
    'tests/helpers/pure.cjs': 'module.exports = 1;\n',
    'tests/unit/pure.test.cjs': "require('../helpers/pure.cjs');\n",
    'tests/dom/ok.test.cjs': "require('jsdom');\n"
  });
  try {
    assert.deepEqual(checkTestLayout(root).errors, []);
    fs.writeFileSync(path.join(root, 'tests/loose.test.cjs'), '');
    fs.writeFileSync(path.join(root, 'tests/unit/lazy.test.cjs'), "require('../helpers/lazy.cjs');\n");
    fs.writeFileSync(path.join(root, 'tests/unit/spawn.test.cjs'), "require('../helpers/spawn.cjs');\n");
    const { errors, ok } = checkTestLayout(root);
    assert.equal(ok, false);
    assert.ok(errors.some((error) => /tests\/loose\.test\.cjs: move it into tests\/unit\//.test(error)));
    assert.ok(errors.some((error) => /tests\/unit\/lazy\.test\.cjs: .*reaches jsdom/.test(error)));
    assert.ok(errors.some((error) => /tests\/unit\/spawn\.test\.cjs: .*reaches child_process/.test(error)));
    assert.equal(errors.length, 3);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('typescript-sources requires new src/ code to be strict TypeScript', async () => {
  const { checkTypeScriptSources } = await loadChecker();
  const root = tree({
    'tsconfig.strict.json': JSON.stringify({
      include: ['src/strict/*.ts', 'src/one.ts', 'src/deep/**/*.ts']
    }),
    'src/strict/a.ts': '',
    'src/one.ts': '',
    'src/deep/x/y.ts': '',
    'src/deep/x/y/z.ts': '',
    'src/deep/top.ts': '',
    'src/old.js': '',
    'src/loose.ts': '',
    'src/types.d.ts': ''
  });
  try {
    assert.deepEqual(
      checkTypeScriptSources(root, { legacyJs: ['src/old.js'], looseTs: ['src/loose.ts'] }).errors,
      []
    );
    fs.writeFileSync(path.join(root, 'src/new.js'), '');
    fs.writeFileSync(path.join(root, 'src/new.ts'), '');
    const { errors } = checkTypeScriptSources(root, {
      legacyJs: ['src/old.js', 'src/gone.js'],
      looseTs: ['src/loose.ts', 'src/one.ts']
    });
    assert.ok(
      errors.some((error) => /src\/new\.js: new source files under src\/ must be TypeScript/.test(error))
    );
    assert.ok(errors.some((error) => /src\/new\.ts: new TypeScript files must be covered/.test(error)));
    assert.ok(errors.some((error) => /src\/gone\.js: no longer exists/.test(error)));
    assert.ok(errors.some((error) => /src\/one\.ts: now in the strict project/.test(error)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('module-growth is advisory and never fails', async () => {
  const { checkModuleGrowth } = await loadChecker();
  assert.equal(checkModuleGrowth(repo).ok, true);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-growth-'));
  try {
    const result = checkModuleGrowth(outside);
    assert.equal(result.ok, true);
    assert.equal(result.skipped, true);
  } finally {
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
