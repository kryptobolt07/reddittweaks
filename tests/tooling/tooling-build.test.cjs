'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repo = path.join(__dirname, '../..');
const buildScript = path.join(repo, 'scripts/build.mjs');
const loadBuilder = () => import('../../scripts/build.mjs');

test('scripts/build.mjs emits deterministic, non-minified bundles matching extension/ output', async () => {
  const { ENTRIES, renderEntry, checkBuild } = await loadBuilder();

  const check = await checkBuild(repo);
  assert.equal(check.ok, true, `Stale: ${check.stale.join(', ')}; Missing: ${check.missing.join(', ')}`);
  assert.equal(check.checked, ENTRIES.length + 1);
  assert.deepEqual(check.missing, []);
  assert.deepEqual(check.stale, []);

  for (const spec of ENTRIES) {
    const first = await renderEntry(spec, repo);
    const second = await renderEntry(spec, repo);
    assert.equal(first, second, `Non-deterministic output for ${spec.entry}`);
    assert.ok(
      first.startsWith(
        `/* Built from ${spec.entry} via scripts/build.mjs — edit src/ and run npm run build. */\n`
      ),
      `Expected deterministic banner on ${spec.outfile}`
    );
    // structural: build output must equal a fresh render byte-for-byte; the artefact itself is the subject.
    assert.equal(
      fs.readFileSync(path.join(repo, spec.outfile), 'utf8'),
      first,
      `${spec.outfile} must match freshly rendered output byte-for-byte`
    );
    // Non-minified readability check: multi-line formatted output
    assert.ok(first.split('\n').length > 15, `${spec.outfile} should be readable and non-minified`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'extension/manifest.json'), 'utf8'));
  const groups = manifest.content_scripts.flatMap(({ js }) => js);
  assert.equal(groups.length, 6);
  assert.equal(new Set(groups).size, 6);
  assert.equal(manifest.content_scripts.filter(({ world }) => world === 'MAIN').length, 2);
  assert.ok(groups.every((file) => file.startsWith('bundles/')));
  // structural: bundle contents/ordering of build output are only observable as text.
  assert.doesNotMatch(
    fs.readFileSync(path.join(repo, 'extension/background.js'), 'utf8'),
    /\bimportScripts\s*\(/
  );
  // structural: which module code lands in which content-script world is a property of the build output text.
  const main = fs.readFileSync(path.join(repo, 'extension/bundles/posts-main.js'), 'utf8');
  const isolated = fs.readFileSync(path.join(repo, 'extension/bundles/posts-idle.js'), 'utf8');
  assert.match(main, /function publicListing\(/);
  assert.doesNotMatch(isolated, /function publicListing\(/);
  assert.doesNotMatch(main, /SETTINGS_CONFLICTS|function mergePosts\(|function normalizeLinkInfo\(/);
  assert.match(isolated, /SETTINGS_CONFLICTS|function mergePosts\(/);
});

test('scripts/build.mjs --check detects stale and missing outputs cleanly in an isolated root', async (t) => {
  const { ENTRIES, buildAll, checkBuild } = await loadBuilder();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-build-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(repo, 'src'), path.join(root, 'src'), { recursive: true });
  fs.cpSync(path.join(repo, 'extension'), path.join(root, 'extension'), { recursive: true });
  for (const { outfile } of ENTRIES) fs.rmSync(path.join(root, outfile));
  fs.rmSync(path.join(root, 'extension/bundles/inputs.json'));

  // Before building, all outputs are missing
  const before = await checkBuild(root);
  assert.equal(before.ok, false);
  assert.deepEqual(before.missing, [...ENTRIES.map((e) => e.outfile), 'extension/bundles/inputs.json']);
  assert.deepEqual(before.stale, []);

  // CLI --check fails with exit code 1 when outputs are missing
  const cliMissing = spawnSync(process.execPath, [buildScript, '--check', '--root', root], {
    encoding: 'utf8'
  });
  assert.equal(cliMissing.status, 1);
  assert.match(cliMissing.stderr, /\[MISSING\] extension\/rt-runtime\.js/);

  // Building produces all outputs and passes checkBuild
  const built = await buildAll(root);
  assert.equal(built.ok, true);
  assert.equal(built.built.length, ENTRIES.length + 1);
  const okCheck = await checkBuild(root);
  assert.equal(okCheck.ok, true);

  // CLI --check passes with exit code 0
  const cliOk = spawnSync(process.execPath, [buildScript, '--check', '--root', root], {
    encoding: 'utf8'
  });
  assert.equal(cliOk.status, 0, cliOk.stderr);
  assert.match(cliOk.stdout, /Build check passed/);

  // Tampering with an emitted file is caught as stale
  const targetFile = path.join(root, 'extension/worker-settings.js');
  fs.appendFileSync(targetFile, '// manual edit\n', 'utf8');
  const staleCheck = await checkBuild(root);
  assert.equal(staleCheck.ok, false);
  assert.deepEqual(staleCheck.stale, ['extension/worker-settings.js']);
  assert.deepEqual(staleCheck.missing, []);

  const cliStale = spawnSync(process.execPath, [buildScript, '--check', '--root', root], {
    encoding: 'utf8'
  });
  assert.equal(cliStale.status, 1);
  assert.match(cliStale.stderr, /\[STALE\]\s+extension\/worker-settings\.js/);

  // Rebuilding restores parity
  const cliRebuild = spawnSync(process.execPath, [buildScript, '--root', root], { encoding: 'utf8' });
  assert.equal(cliRebuild.status, 0, cliRebuild.stderr);
  assert.equal((await checkBuild(root)).ok, true);
});
