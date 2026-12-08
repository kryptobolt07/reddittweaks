const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  vm = require('node:vm');
const { spawnSync } = require('node:child_process'),
  repo = path.join(__dirname, '../..');
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-firefox-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(repo, 'extension'), path.join(root, 'extension'), { recursive: true });
  fs.cpSync(path.join(repo, 'src'), path.join(root, 'src'), { recursive: true });
  fs.cpSync(path.join(repo, 'types'), path.join(root, 'types'), { recursive: true });
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(repo, 'scripts/build.mjs'), path.join(root, 'scripts/build.mjs'));
  for (const file of ['BUILDING.md', 'tsconfig.json', 'package.json', 'package-lock.json']) {
    fs.copyFileSync(path.join(repo, file), path.join(root, file));
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json')));
  fs.writeFileSync(
    path.join(root, 'CHANGELOG.md'),
    `# ${manifest.version} preview\n\nFirefox release notes.\n`
  );
  return {
    root,
    manifest,
    run(script, ...args) {
      return spawnSync('python3', ['-I', path.join(repo, 'scripts', script), '--root', root, ...args], {
        encoding: 'utf8'
      });
    }
  };
}
test('Firefox export uses the esbuild worker as an event background and preserves shared bundles', (t) => {
  const s = setup(t),
    built = s.run('package.py', '--target', 'firefox');
  assert.equal(built.status, 0, built.stderr);
  const dir = path.join(s.root, 'artifacts/reddit-tweaks-firefox'),
    m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json')));
  assert.equal(m.version, s.manifest.version);
  assert.equal(m.background.service_worker, undefined);
  assert.deepEqual(m.background.scripts, ['background.js']);
  assert.equal(m.minimum_chrome_version, undefined);
  assert.equal(m.browser_specific_settings.gecko.id, 'reddit-tweaks@kryptobolt07');
  assert.equal(m.browser_specific_settings.gecko.strict_min_version, '140.0');
  assert.ok(m.browser_specific_settings.gecko.data_collection_permissions.required.includes('searchTerms'));
  const bundle = fs.readFileSync(path.join(dir, 'background.js'), 'utf8');
  // structural: Firefox background bundle contents (no importScripts/eval, store included) are build output.
  assert.doesNotMatch(bundle, /\bimportScripts\s*\(/);
  assert.doesNotMatch(bundle, /\beval\s*\(/);
  assert.ok(bundle.includes('RTViewedStore'));
  const modelInstall = bundle.indexOf('Object.assign(globalThis, { RTPostModel:'),
    postBrokerInit = bundle.indexOf('RTBackground.register("rt-posts",');
  assert.ok(modelInstall >= 0 && postBrokerInit > modelInstall);
  new vm.Script(bundle);
  for (const file of ['popup.html', 'bundles/popup.js', 'bundles/posts-idle.js', 'bundles/posts-main.js'])
    assert.deepEqual(
      fs.readFileSync(path.join(dir, file)),
      fs.readFileSync(path.join(s.root, 'extension', file))
    );
  const zip = path.join(s.root, 'artifacts', `reddit-tweaks-firefox-v${m.version}.zip`),
    bytes = fs.readFileSync(zip);
  assert.deepEqual(
    fs.readFileSync(path.join(s.root, 'artifacts', `reddit-tweaks-firefox-v${m.version}-unsigned.xpi`)),
    bytes
  );
  assert.equal(s.run('package.py', '--target', 'firefox').status, 0);
  assert.deepEqual(fs.readFileSync(zip), bytes);
  // structural: packaged manifest metadata.
  assert.equal(s.run('verify-package.py', '--target', 'firefox', '--tag', 'v' + m.version).status, 0);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(s.root, 'extension/manifest.json'))).background.service_worker,
    'background.js'
  );
});
test('Firefox verifier rejects a modified generated manifest, background or shared source', (t) => {
  const s = setup(t);
  assert.equal(s.run('package.py', '--target', 'firefox').status, 0);
  for (const file of ['manifest.json', 'background.js', 'bundles/popup.js']) {
    const p = path.join(s.root, 'artifacts/reddit-tweaks-firefox', file),
      bytes = fs.readFileSync(p);
    fs.appendFileSync(p, '\nchanged');
    const result = s.run('verify-package.py', '--target', 'firefox');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, new RegExp(file.replace('.', '\\.')));
    fs.writeFileSync(p, bytes);
  }
  const xpi = path.join(s.root, 'artifacts', `reddit-tweaks-firefox-v${s.manifest.version}-unsigned.xpi`);
  fs.appendFileSync(xpi, 'tampered');
  const result = s.run('verify-package.py', '--target', 'firefox');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /XPI/i);
});

test('Firefox source export includes TypeScript build sources and reproduces the exact AMO upload ZIP', (t) => {
  const s = setup(t);
  assert.equal(s.run('package.py', '--target', 'firefox').status, 0);
  const source = path.join(s.root, 'artifacts', `reddit-tweaks-firefox-source-v${s.manifest.version}.zip`),
    folder = path.join(s.root, 'rebuild');
  const extracted = spawnSync('python3', ['-m', 'zipfile', '-e', source, folder], { encoding: 'utf8' });
  assert.equal(extracted.status, 0, extracted.stderr);
  for (const required of [
    'src/core/settings-schema.ts',
    'src/core/rt-runtime.ts',
    'src/worker/router.ts',
    'src/worker/background.ts',
    'src/worker/worker-settings.ts',
    'types/extension.d.ts',
    'tsconfig.json',
    'package.json',
    'package-lock.json',
    'scripts/build.mjs',
    'scripts/package.py',
    'BUILDING.md'
  ]) {
    assert.ok(fs.existsSync(path.join(folder, required)), `Missing ${required} in Firefox source ZIP`);
  }
  const buildingMd = fs.readFileSync(path.join(folder, 'BUILDING.md'), 'utf8');
  // structural: packaged BUILDING.md instructions are release metadata.
  assert.match(buildingMd, /npm ci[^\n]*\nnpm run build\npython3 scripts\/package\.py --target firefox/);
  assert.equal(fs.existsSync(path.join(folder, 'extension/bundles/posts-main.js')), false);
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(folder, 'node_modules'), 'dir');
  const bundles = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: folder, encoding: 'utf8' });
  assert.equal(bundles.status, 0, bundles.stderr);
  const built = spawnSync(
    'python3',
    [path.join(folder, 'scripts/package.py'), '--root', folder, '--target', 'firefox'],
    { encoding: 'utf8' }
  );
  assert.equal(built.status, 0, built.stderr);
  const name = `reddit-tweaks-firefox-v${s.manifest.version}.zip`;
  assert.deepEqual(
    fs.readFileSync(path.join(folder, 'artifacts', name)),
    fs.readFileSync(path.join(s.root, 'artifacts', name))
  );
});
