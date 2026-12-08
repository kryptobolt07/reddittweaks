const test = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  crypto = require('node:crypto');
const { spawnSync } = require('node:child_process'),
  repo = path.join(__dirname, '../..');

function writeManifest(root, mutator) {
  const file = path.join(root, 'extension/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  mutator(manifest);
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

function nextMinorVersion(version) {
  const [major, minor] = version.split('.');
  return `${major}.${Number(minor) + 1}.0`;
}

function fixture(t, options = {}) {
  const { channel = 'preview', versionName = undefined, changelog = undefined, skipBuild = false } = options;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-release-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(repo, 'extension'), path.join(root, 'extension'), { recursive: true });
  const manifestPath = path.join(root, 'extension/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const version = manifest.version;
  if (versionName !== undefined) {
    if (versionName === null) delete manifest.version_name;
    else manifest.version_name = versionName;
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  } else if (channel === 'stable') {
    delete manifest.version_name;
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  } else {
    manifest.version_name = `${version} preview`;
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  const defaultHeading = channel === 'stable' ? version : `${version} preview`;
  fs.writeFileSync(
    path.join(root, 'CHANGELOG.md'),
    changelog ?? `# ${defaultHeading}\n\nCurrent release notes.\n\n# 0.0.1\n\nOlder notes.\n`
  );
  const pack = () =>
    spawnSync('python3', [path.join(repo, 'scripts/package.py'), '--root', root], {
      encoding: 'utf8'
    });
  fs.cpSync(path.join(repo, 'src'), path.join(root, 'src'), { recursive: true });
  const rebuild = () => {
    const built = spawnSync(process.execPath, [path.join(repo, 'scripts/build.mjs'), '--root', root], {
      encoding: 'utf8'
    });
    assert.equal(built.status, 0, built.stderr);
  };
  if (!skipBuild) {
    const built = pack();
    assert.equal(built.status, 0, built.stderr);
  }
  return {
    root,
    version,
    zip: path.join(root, 'artifacts', `reddit-tweaks-v${version}.zip`),
    pack,
    rebuild,
    verify(...args) {
      return spawnSync(
        'python3',
        ['-I', path.join(repo, 'scripts/verify-package.py'), '--root', root, ...args],
        { encoding: 'utf8' }
      );
    },
    prepare(...args) {
      return spawnSync('node', [path.join(repo, 'scripts/prepare-release.mjs'), ...args, '--root', root], {
        encoding: 'utf8'
      });
    }
  };
}

test('release verifier checks preview package (default) and emits checksum, notes and full workflow outputs', (t) => {
  const s = fixture(t, { channel: 'preview' }),
    output = path.join(s.root, 'job-output'),
    r = s.verify('--tag', 'v' + s.version, '--channel', 'preview', '--github-output', output);
  assert.equal(r.status, 0, r.stderr);
  const hash = crypto.createHash('sha256').update(fs.readFileSync(s.zip)).digest('hex');
  // structural: release artefacts (checksum file, notes, github-output) written by scripts/ are the CLI's product; no DOM behaviour exists.
  assert.equal(fs.readFileSync(s.zip + '.sha256', 'utf8'), `${hash}  ${path.basename(s.zip)}\n`);
  const notes = fs.readFileSync(path.join(s.root, 'artifacts/release-notes.md'), 'utf8');
  assert.match(notes, /Current release notes/);
  assert.doesNotMatch(notes, /Older notes/);
  assert.equal(
    fs.readFileSync(output, 'utf8'),
    `version=${s.version}\nprerelease=true\nchannel=preview\nrelease_title=Reddit Tweaks ${s.version} preview\n`
  );
});

test('release verifier checks normal/stable package (version_name omitted or equal to version)', (t) => {
  const s = fixture(t, { channel: 'stable' }),
    output = path.join(s.root, 'job-output'),
    r = s.verify('--tag', 'v' + s.version, '--channel', 'stable', '--github-output', output);
  assert.equal(r.status, 0, r.stderr);
  // structural: github-output file written by the release verifier.
  assert.equal(
    fs.readFileSync(output, 'utf8'),
    `version=${s.version}\nprerelease=false\nchannel=stable\nrelease_title=Reddit Tweaks ${s.version}\n`
  );

  // Also accept version_name explicitly equal to version with no preview suffix.
  const s2 = fixture(t, { channel: 'stable', skipBuild: true });
  writeManifest(s2.root, (m) => {
    m.version_name = m.version;
  });
  assert.equal(s2.pack().status, 0);
  const output2 = path.join(s2.root, 'job-output-2');
  const r2 = s2.verify('--channel', 'stable', '--github-output', output2);
  assert.equal(r2.status, 0, r2.stderr);
  // structural: github-output file written by the release verifier.
  assert.equal(
    fs.readFileSync(output2, 'utf8'),
    `version=${s2.version}\nprerelease=false\nchannel=stable\nrelease_title=Reddit Tweaks ${s2.version}\n`
  );
});

test('release verifier rejects channel/changelog heading mismatches and invalid version_name', (t) => {
  // Preview manifest paired with a stable `# X.Y.Z` heading must fail.
  const previewWithStableHeading = fixture(t, {
    channel: 'preview',
    changelog: '# 0.72.6\n\nStable heading for preview manifest.\n'
  });
  // Ensure changelog version matches fixture version dynamically.
  fs.writeFileSync(
    path.join(previewWithStableHeading.root, 'CHANGELOG.md'),
    `# ${previewWithStableHeading.version}\n\nStable heading for preview manifest.\n`
  );
  let r = previewWithStableHeading.verify();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /CHANGELOG\.md heading mismatch.*preview/i);

  // Stable manifest paired with a preview `# X.Y.Z preview` heading must fail.
  const stableWithPreviewHeading = fixture(t, { channel: 'stable' });
  fs.writeFileSync(
    path.join(stableWithPreviewHeading.root, 'CHANGELOG.md'),
    `# ${stableWithPreviewHeading.version} preview\n\nPreview heading for stable manifest.\n`
  );
  r = stableWithPreviewHeading.verify();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /CHANGELOG\.md heading mismatch.*stable/i);

  // Invalid version_name (e.g. arbitrary suffix like "beta") must fail cleanly without traceback.
  const badSuffix = fixture(t, { channel: 'preview', skipBuild: true });
  writeManifest(badSuffix.root, (m) => {
    m.version_name = `${m.version} beta`;
  });
  assert.equal(badSuffix.pack().status, 0);
  r = badSuffix.verify();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Invalid version_name/i);
  assert.doesNotMatch(r.stderr, /Traceback/);

  // Non-string version_name must also fail cleanly without traceback.
  const badType = fixture(t, { channel: 'preview', skipBuild: true });
  writeManifest(badType.root, (m) => {
    m.version_name = 123;
  });
  r = badType.verify();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Invalid version_name/i);
  assert.doesNotMatch(r.stderr, /Traceback/);
});

test('release verifier enforces --channel against the manifest channel', (t) => {
  const previewFixture = fixture(t, { channel: 'preview' });
  let r = previewFixture.verify('--channel', 'stable');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Manifest channel is 'preview'.*expected 'stable'/i);

  const stableFixture = fixture(t, { channel: 'stable' });
  r = stableFixture.verify('--channel', 'preview');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Manifest channel is 'stable'.*expected 'preview'/i);
});

test('release verifier rejects a mismatched tag or missing current release notes', (t) => {
  const s = fixture(t);
  let r = s.verify('--tag', 'v9.9.9');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /tag.*manifest/i);
  fs.writeFileSync(path.join(s.root, 'CHANGELOG.md'), '# 0.0.1\n\nOlder notes.\n');
  r = s.verify();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /CHANGELOG/);
});

test('release verifier rejects changed and extra unpacked files', (t) => {
  const s = fixture(t),
    popup = path.join(s.root, 'artifacts/reddit-chat-search/bundles/popup.js'),
    original = fs.readFileSync(popup);
  fs.appendFileSync(popup, '\n// stale export');
  let r = s.verify();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /popup.js/);
  fs.writeFileSync(popup, original);
  fs.writeFileSync(path.join(s.root, 'artifacts/reddit-chat-search/private.json'), '{}');
  r = s.verify();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /unpacked.*membership/i);
});

test('release verifier rejects corrupted archives and differing ZIP bytes', (t) => {
  const s = fixture(t),
    original = fs.readFileSync(s.zip);
  fs.writeFileSync(s.zip, 'broken archive');
  let r = s.verify();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /ZIP/i);
  assert.doesNotMatch(r.stderr, /Traceback/);
  fs.writeFileSync(s.zip, original);
  const changed = spawnSync(
    'python3',
    [
      '-c',
      'import sys,zipfile\np=sys.argv[1]\nwith zipfile.ZipFile(p) as z: items=[(i,z.read(i)) for i in z.infolist()]\nwith zipfile.ZipFile(p,"w") as z:\n for i,b in items: z.writestr(i,b+b"\\n// changed" if i.filename=="bundles/popup.js" else b)',
      s.zip
    ],
    { encoding: 'utf8' }
  );
  assert.equal(changed.status, 0, changed.stderr);
  r = s.verify();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /popup.js/);
});

test('release verifier rejects additional ZIP members', (t) => {
  const s = fixture(t);
  const changed = spawnSync('python3', [
    '-c',
    'import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1],"a") as z: z.writestr("private.json","{}")',
    s.zip
  ]);
  assert.equal(changed.status, 0);
  const r = s.verify();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /ZIP.*membership/i);
});

test('prepare-release.mjs defaults to preview, updates manifest/content/changelog, and passes verification', (t) => {
  const s = fixture(t, { channel: 'preview', skipBuild: true });
  const version = nextMinorVersion(s.version);
  const originalManifestRaw = fs.readFileSync(path.join(repo, 'extension/manifest.json'), 'utf8');
  fs.writeFileSync(path.join(s.root, 'extension/manifest.json'), originalManifestRaw);

  // Default (neither --preview nor --stable) -> preview channel.
  const prep = s.prepare(version);
  assert.equal(prep.status, 0, prep.stderr);
  assert.ok(prep.stdout.includes(`Prepared preview release ${version}`));

  const manifestRaw = fs.readFileSync(path.join(s.root, 'extension/manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.version, version);
  assert.equal(manifest.version_name, `${version} preview`);
  // Preserve inline array formatting in manifest.json.
  // structural: manifest.json formatting and CHANGELOG scaffold text written by the prepare script.
  assert.ok(manifestRaw.includes('["https://reddit.com/*", "https://*.reddit.com/*"]'));

  const content = fs.readFileSync(path.join(s.root, 'src/chat/content/control.ts'), 'utf8');
  // structural: version stamp written into src/ by the prepare script.
  assert.ok(content.includes(`setAttribute('data-rcs-version', '${version}')`));

  const changelog = fs.readFileSync(path.join(s.root, 'CHANGELOG.md'), 'utf8');
  // structural: CHANGELOG scaffold text written by the prepare script.
  assert.ok(changelog.startsWith(`# ${version} preview\n\n- **TODO.**`));
  assert.match(changelog, new RegExp(`# ${s.version.replace(/\./g, '\\.')} preview`));

  const stale = s.pack();
  assert.notEqual(stale.status, 0);
  assert.match(stale.stderr, /bundled runtime version stamp/);
  s.rebuild();
  assert.equal(s.pack().status, 0);
  const out = path.join(s.root, 'gh-out');
  const verified = s.verify('--tag', `v${version}`, '--channel', 'preview', '--github-output', out);
  // structural: github-output file written by the release verifier.
  assert.equal(verified.status, 0, verified.stderr);
  assert.equal(
    fs.readFileSync(out, 'utf8'),
    `version=${version}\nprerelease=true\nchannel=preview\nrelease_title=Reddit Tweaks ${version} preview\n`
  );
});

test('prepare-release.mjs --stable creates a clean normal release and promotes preview headings cleanly', (t) => {
  const s = fixture(t, { channel: 'preview', skipBuild: true });
  const originalManifestRaw = fs.readFileSync(path.join(repo, 'extension/manifest.json'), 'utf8');
  fs.writeFileSync(path.join(s.root, 'extension/manifest.json'), originalManifestRaw);
  fs.writeFileSync(
    path.join(s.root, 'CHANGELOG.md'),
    `# ${s.version} preview\n\n- **Feature.** Polished release notes.\n\n# 0.0.1\n\nOlder notes.\n`
  );

  // Promote existing preview version -> stable (flag before version, matching `npm run release:stable -- <ver>`).
  const promote = s.prepare('--stable', s.version);
  assert.equal(promote.status, 0, promote.stderr);
  assert.match(promote.stdout, /CHANGELOG="# .*?" \[converted\]/);

  const manifestRaw = fs.readFileSync(path.join(s.root, 'extension/manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.version, s.version);
  assert.equal(Object.hasOwn(manifest, 'version_name'), false);
  // structural: manifest.json formatting and CHANGELOG text written by the prepare script.
  assert.ok(manifestRaw.includes('["https://reddit.com/*", "https://*.reddit.com/*"]'));

  const changelog = fs.readFileSync(path.join(s.root, 'CHANGELOG.md'), 'utf8');
  assert.ok(changelog.startsWith(`# ${s.version}\n\n- **Feature.** Polished release notes.`));
  assert.doesNotMatch(changelog, new RegExp(`^# ${s.version.replace(/\./g, '\\.')} preview$`, 'm'));

  assert.equal(s.pack().status, 0);
  const out = path.join(s.root, 'gh-out-stable');
  const verified = s.verify('--tag', 'v' + s.version, '--channel', 'stable', '--github-output', out);
  // structural: github-output file written by the release verifier.
  assert.equal(verified.status, 0, verified.stderr);
  assert.equal(
    fs.readFileSync(out, 'utf8'),
    `version=${s.version}\nprerelease=false\nchannel=stable\nrelease_title=Reddit Tweaks ${s.version}\n`
  );

  // Cutting a brand new stable version prepends a `# X.Y.Z` scaffold heading.
  const version = nextMinorVersion(s.version);
  const nextStable = s.prepare(version, '--stable');
  assert.equal(nextStable.status, 0, nextStable.stderr);
  assert.match(nextStable.stdout, /\[prepended\]/);
  const nextChangelog = fs.readFileSync(path.join(s.root, 'CHANGELOG.md'), 'utf8');
  // structural: CHANGELOG scaffold text written by the prepare script.
  assert.ok(nextChangelog.startsWith(`# ${version}\n\n- **TODO.**`));

  // Re-running with --preview on the same version inserts version_name back and converts heading cleanly.
  const demote = s.prepare('--preview', version);
  assert.equal(demote.status, 0, demote.stderr);
  assert.match(demote.stdout, /\[converted\]/);
  const backManifest = JSON.parse(fs.readFileSync(path.join(s.root, 'extension/manifest.json'), 'utf8'));
  assert.equal(backManifest.version_name, `${version} preview`);
  // structural: CHANGELOG heading text written by the prepare script.
  assert.ok(fs.readFileSync(path.join(s.root, 'CHANGELOG.md'), 'utf8').startsWith(`# ${version} preview\n`));

  // Idempotent re-run leaves CHANGELOG unchanged.
  const again = s.prepare('--preview', version);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /\[unchanged\]/);
});

test('prepare-release.mjs rejects invalid semver, missing version, or conflicting channel flags', (t) => {
  const s = fixture(t, { skipBuild: true });
  for (const badArgs of [
    ['v0.72.7'],
    ['0.72'],
    ['0.72.7-preview'],
    ['0.72.7', '--preview', '--stable'],
    []
  ]) {
    const r = s.prepare(...badArgs);
    assert.notEqual(r.status, 0, `expected failure for args: ${badArgs.join(' ')}`);
    assert.match(r.stderr, /^Error:/);
  }
});

test('GitHub release workflows wire preview default, stable opt-in, and channel validation', () => {
  const buildYml = fs.readFileSync(path.join(repo, '.github/workflows/build.yml'), 'utf8');
  const releaseYml = fs.readFileSync(path.join(repo, '.github/workflows/release.yml'), 'utf8');

  // structural: GitHub workflow YAML metadata; no runtime to execute it locally.
  assert.match(buildYml, /^\s+channel:\s*$/m);
  assert.match(buildYml, /^\s+release_title:\s*$/m);
  assert.match(buildYml, /steps\.verify\.outputs\.channel/);
  assert.match(buildYml, /steps\.verify\.outputs\.release_title/);
  assert.match(buildYml, /--channel "\$VERIFY_CHANNEL"/);

  assert.match(releaseYml, /tags:\s*\['v\*'\]/);
  assert.match(releaseYml, /workflow_dispatch:/);
  assert.match(releaseYml, /default:\s*preview/);
  assert.match(releaseYml, /needs\.build\.outputs\.channel/);
  assert.match(releaseYml, /needs\.build\.outputs\.release_title/);
  assert.match(releaseYml, /--prerelease --latest=false/);
  assert.match(releaseYml, /flags=\(--latest\)/);
  assert.match(releaseYml, /--title "\$RELEASE_TITLE"/);
});
