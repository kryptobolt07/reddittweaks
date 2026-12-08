'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const esbuild = require('esbuild');

const repo = path.join(__dirname, '../..');
const loadChecker = () => import('../../scripts/check-split-equivalence.mjs');

const ORIGINAL = `import { helper } from './helper';
(() => {
  'use strict';
  const M = globalThis.Model;
  if (!M) return;
  const LIMIT = 5;
  let count = 0;
  const label = (n) => 'item ' + n;
  function bump() {
    count += 1;
    return count;
  }
  class Panel {
    constructor(root) {
      this.root = root;
      this.items = [];
    }
    get size() {
      return this.items.length;
    }
    add(n) {
      if (this.items.length >= LIMIT) return false;
      this.items.push(label(n) + helper(M));
      bump();
      return true;
    }
    async render() {
      this.root.textContent = this.items.join(',');
    }
  }
  const panel = new Panel(document.body);
  addEventListener('click', () => panel.add(count));
  panel.render();
})();
`;

const ENTRY = `import { installMethods } from '../core/install-methods';
import { env, LIMIT, label } from './panel-env';
import { panelItems } from './panel-items';
(() => {
  const M = globalThis.Model;
  if (!M) return;
  env.M = M;
  env.count = 0;
  class Panel {
    declare root: HTMLElement;
    declare items: string[];
    declare add: (n: number) => boolean;
    constructor(root) {
      this.root = root;
      this.items = [];
    }
    get size(): number {
      return this.items.length;
    }
    async render() {
      this.root.textContent = this.items.join(',');
    }
  }
  installMethods(Panel, panelItems);
  const panel = new Panel(document.body);
  addEventListener('click', () => panel.add(env.count));
  panel.render();
})();
`;

const ENV = `export const env: { M?: unknown; count?: number } = {};
export const LIMIT = 5;
export const label = (n: number): string => 'item ' + n;
export function bump(): number {
  env.count += 1;
  return env.count;
}
`;

const ITEMS = `import { helper } from './helper';
import { bump, env, LIMIT, label } from './panel-env';
export const panelItems = {
  add(this: { items: string[] }, n: number): boolean {
    if (this.items.length >= LIMIT) return false;
    this.items.push(label(n) + helper(env.M));
    bump();
    return true;
  }
};
`;

function fixture(files, configOverrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-split-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  fs.mkdirSync(path.join(root, 'src/x'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src/x/panel.js'), ORIGINAL);
  git('add', '.');
  git('commit', '-qm', 'original');
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  const config = {
    base: 'HEAD',
    original: 'src/x/panel.js',
    entry: 'src/x/panel.ts',
    files: ['src/x/panel-*.ts'],
    aliases: ['env'],
    ...configOverrides
  };
  fs.writeFileSync(path.join(root, 'split.json'), JSON.stringify(config));
  return { root, configPath: path.join(root, 'split.json') };
}

const faithful = { 'src/x/panel.ts': ENTRY, 'src/x/panel-env.ts': ENV, 'src/x/panel-items.ts': ITEMS };

async function run(files, overrides) {
  const { checkSplit } = await loadChecker();
  const { root, configPath } = fixture(files, overrides);
  try {
    return await checkSplit(configPath, root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('split equivalence accepts moved methods, helpers and closure state with TypeScript types', async () => {
  const { errors } = await run(faithful);
  assert.deepEqual(errors, []);
});

test('split equivalence rejects a changed token in a moved method', async () => {
  const { errors } = await run({ ...faithful, 'src/x/panel-items.ts': ITEMS.replace('>= LIMIT', '> LIMIT') });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /member Panel\.add changed or missing/);
});

test('split equivalence rejects a method that became an arrow property', async () => {
  const { errors } = await run({
    ...faithful,
    'src/x/panel-items.ts': ITEMS.replace(
      'add(this: { items: string[] }, n: number): boolean {',
      'add: (n) => {'
    )
  });
  assert.ok(errors.some((error) => /member Panel\.add/.test(error)));
});

test('split equivalence rejects module-load side effects outside the entry', async () => {
  const { errors } = await run({
    ...faithful,
    'src/x/panel-env.ts': `${ENV}export const root = document.body;\nconsole.log('loaded');\n`
  });
  assert.ok(errors.some((error) => /panel-env\.ts: root reads document/.test(error)));
  assert.ok(errors.some((error) => /panel-env\.ts: top-level ExpressionStatement/.test(error)));
});

test('split equivalence rejects reordered side effects and runtime class fields', async () => {
  const reordered = ENTRY.replace(
    "  addEventListener('click', () => panel.add(env.count));\n  panel.render();",
    "  panel.render();\n  addEventListener('click', () => panel.add(env.count));"
  ).replace('declare items: string[];', 'items: string[];');
  const { errors } = await run({ ...faithful, 'src/x/panel.ts': reordered });
  assert.ok(errors.some((error) => /order changed/.test(error)));
  assert.ok(errors.some((error) => /class field Panel\.items is new/.test(error)));
});

test('split equivalence rejects aliases used in the original, missing code and stale allow entries', async () => {
  const withoutRender = ENTRY.replace(/ {4}async render\(\) \{\n.*\n {4}\}\n/, '');
  const { errors } = await run(
    { ...faithful, 'src/x/panel.ts': withoutRender },
    { aliases: ['env', 'panel'], allow: [{ kind: 'function', name: 'gone', reason: 'test' }] }
  );
  assert.ok(errors.some((error) => /alias "panel" already occurs/.test(error)));
  assert.ok(errors.some((error) => /member Panel\.render changed or missing/.test(error)));
  assert.ok(errors.some((error) => /stale allow entry function gone/.test(error)));
});

test('installMethods defines methods like class syntax and refuses duplicates', () => {
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [path.join(repo, 'src/core/install-methods.ts')],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node'
  });
  const mod = { exports: {} };
  new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
  const { installMethods } = mod.exports;
  class Box {
    constructor() {
      this.value = 2;
    }
    own() {
      return 'own';
    }
  }
  installMethods(
    Box,
    {
      double() {
        return this.value * 2;
      }
    },
    {
      get half() {
        return this.value / 2;
      }
    }
  );
  const box = new Box();
  assert.equal(box.double(), 4);
  assert.equal(box.half, 1);
  for (const name of ['own', 'double', 'half']) {
    const descriptor = Object.getOwnPropertyDescriptor(Box.prototype, name);
    assert.equal(descriptor.enumerable, false, name);
    assert.equal(descriptor.configurable, true, name);
  }
  assert.equal(Object.getOwnPropertyDescriptor(Box.prototype, 'double').writable, true);
  assert.equal(typeof Object.getOwnPropertyDescriptor(Box.prototype, 'half').get, 'function');
  assert.deepEqual(Object.keys(box), ['value']);
  assert.throws(() => installMethods(Box, { own() {} }), /Box\.own is defined twice/);
});

test('split equivalence keeps boot statements in the entry unless the config allows moving them', async () => {
  const files = {
    ...faithful,
    'src/x/panel.ts': ENTRY.replace('  panel.render();\n', '  boot(panel);\n').replace(
      "import { panelItems } from './panel-items';",
      "import { panelItems } from './panel-items';\nimport { boot } from './panel-boot';"
    ),
    'src/x/panel-boot.ts': 'export function boot(panel) {\n  panel.render();\n}\n'
  };
  const strict = await run(files);
  assert.ok(strict.errors.some((error) => /statement panel \. render/.test(error)));
  const relaxed = await run(files, { statementsInEntry: false });
  assert.deepEqual(relaxed.errors, []);
});

test('split equivalence reads esbuild shadow renames back as the written name', async () => {
  const { checkSplit } = await loadChecker();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-split-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src/a.js'),
      '(() => {\n  const shown = (x) => x > 0;\n  class A {\n    pick(list) {\n      const shown = list.filter((x) => x);\n      return shown;\n    }\n  }\n  globalThis.A = A;\n})();\n'
    );
    git('add', '.');
    git('commit', '-qm', 'original');
    fs.writeFileSync(path.join(root, 'src/a-helpers.ts'), 'export const shown = (x: number) => x > 0;\n');
    fs.writeFileSync(
      path.join(root, 'src/a.ts'),
      '(() => {\n  class A {\n    pick(list: number[]) {\n      const shown = list.filter((x) => x);\n      return shown;\n    }\n  }\n  globalThis.A = A;\n})();\n'
    );
    const config = { base: 'HEAD', original: 'src/a.js', entry: 'src/a.ts', files: ['src/a-*.ts'] };
    fs.writeFileSync(path.join(root, 'split.json'), JSON.stringify(config));
    const { errors } = await checkSplit(path.join(root, 'split.json'), root);
    assert.deepEqual(errors, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('split equivalence rejects page globals read at load and boot calls hidden behind nested copies', async () => {
  const withGlobal = await run({ ...faithful, 'src/x/panel-env.ts': `${ENV}export const model = Model;\n` });
  assert.ok(withGlobal.errors.some((error) => /panel-env\.ts: model reads global Model/.test(error)));
  const nestedCopy = ENTRY.replace(
    '  panel.render();\n',
    '  const later = () => {\n    panel.render();\n  };\n'
  );
  const hidden = await run({ ...faithful, 'src/x/panel.ts': nestedCopy }, { statementsInEntry: false });
  assert.ok(hidden.errors.some((error) => /statement panel \. render/.test(error)));
});

async function miniSplit(original, files, config) {
  const { checkSplit } = await loadChecker();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-split-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/a.js'), original);
    git('add', '.');
    git('commit', '-qm', 'original');
    for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(root, file), text);
    fs.writeFileSync(
      path.join(root, 'split.json'),
      JSON.stringify({
        base: 'HEAD',
        original: 'src/a.js',
        entry: 'src/a.ts',
        files: ['src/a-*.ts'],
        ...config
      })
    );
    return await checkSplit(path.join(root, 'split.json'), root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('split equivalence reads a shorthand of a moved closure variable as the shorthand', async () => {
  const original =
    '(() => {\n  let count = 0;\n  const read = () => ({ count, at: 1 });\n  globalThis.read = read;\n})();\n';
  const entry =
    "import { env } from './a-env';\nimport { read } from './a-read';\n(() => {\n  env.count = 0;\n  globalThis.read = read;\n})();\n";
  const envFile = 'export const env: { count?: number } = {};\n';
  const moved = (body) => ({
    'src/a.ts': entry,
    'src/a-env.ts': envFile,
    'src/a-read.ts': `import { env } from './a-env';\nexport const read = () => (${body});\n`
  });
  assert.deepEqual(
    (await miniSplit(original, moved('{ count: env.count, at: 1 }'), { aliases: ['env'] })).errors,
    []
  );
  const changed = await miniSplit(original, moved('{ count: env.count.valueOf(), at: 1 }'), {
    aliases: ['env']
  });
  assert.ok(changed.errors.some((error) => /function read changed/.test(error)));
});

test('split equivalence supports top-level ES module originals with topLevel: true', async () => {
  const original = [
    'const LIMIT = 5;',
    'function double(n) {',
    '  return n * 2;',
    '}',
    'class Counter {',
    '  inc(n) {',
    '    return n + LIMIT;',
    '  }',
    '}',
    'export { double, Counter };',
    ''
  ].join('\n');
  const files = {
    'src/a.ts': "export { double } from './a-math';\nexport { Counter } from './a-counter';\n",
    'src/a-math.ts':
      'export const LIMIT = 5;\nexport function double(n: number): number {\n  return n * 2;\n}\n',
    'src/a-counter.ts':
      "import { LIMIT } from './a-math';\nexport class Counter {\n  inc(n: number): number {\n    return n + LIMIT;\n  }\n}\n"
  };
  assert.deepEqual((await miniSplit(original, files, { topLevel: true })).errors, []);
  const changed = await miniSplit(
    original,
    { ...files, 'src/a-math.ts': files['src/a-math.ts'].replace('n * 2', 'n * 3') },
    { topLevel: true }
  );
  assert.ok(changed.errors.some((error) => /function double changed/.test(error)));
});

test('split equivalence topLevel mode checks non-IIFE scripts across installX() modules', async () => {
  const original = [
    'const LIMIT = 3;',
    'let total = 0;',
    'const root = document.getElementById("app");',
    'function bump(n) {',
    '  total += n;',
    '  return total;',
    '}',
    'if (root) root.dataset.limit = String(LIMIT);',
    'bump(1);',
    ''
  ].join('\n');
  const envFile = 'export const env: { total?: number; root?: HTMLElement | null } = {};\n';
  const sectionFile = [
    "import { env } from './a-env';",
    'export const LIMIT = 3;',
    'export function bump(n: number): number {',
    '  env.total += n;',
    '  return env.total;',
    '}',
    'export function installSection(): void {',
    '  env.total = 0;',
    '  env.root = document.getElementById("app");',
    '  if (env.root) env.root.dataset.limit = String(LIMIT);',
    '}',
    ''
  ].join('\n');
  const entry = [
    "import { bump, installSection } from './a-section';",
    'installSection();',
    'bump(1);',
    ''
  ].join('\n');
  const config = { topLevel: true, statementsInEntry: false, aliases: ['env'] };

  const ok = await miniSplit(
    original,
    { 'src/a.ts': entry, 'src/a-env.ts': envFile, 'src/a-section.ts': sectionFile },
    config
  );
  assert.deepEqual(ok.errors, []);

  const reordered = await miniSplit(
    original,
    {
      'src/a.ts': "import { bump, installSection } from './a-section';\nbump(1);\ninstallSection();\n",
      'src/a-env.ts': envFile,
      'src/a-section.ts': sectionFile
    },
    config
  );
  assert.ok(reordered.errors.some((error) => /order changed/.test(error)));

  const mutated = await miniSplit(
    original,
    {
      'src/a.ts': entry,
      'src/a-env.ts': envFile,
      'src/a-section.ts': sectionFile.replace('LIMIT = 3', 'LIMIT = 4')
    },
    config
  );
  assert.ok(mutated.errors.some((error) => /variable LIMIT changed or missing/.test(error)));

  const sideEffect = await miniSplit(
    original,
    {
      'src/a.ts': entry,
      'src/a-env.ts': `${envFile}export const bad = document.body;\n`,
      'src/a-section.ts': sectionFile
    },
    config
  );
  assert.ok(sideEffect.errors.some((error) => /a-env\.ts: bad reads document/.test(error)));
});
