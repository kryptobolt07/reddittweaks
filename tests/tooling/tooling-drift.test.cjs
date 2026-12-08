const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const loadChecker = () => import('../../scripts/check-repo-health.mjs');

function makeTempRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-drift-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

test('checkSettingsParity passes on matching unified schema and catches every drift type', async () => {
  const { checkSettingsParity } = await loadChecker();

  const okDir = makeTempRepo({
    'extension/rt-runtime.js': `
      globalThis.RTRuntime = {
        SETTINGS_SCHEMA: {
          alpha: { type: 'boolean', default: true, bootMirror: true },
          beta: { type: 'enum', default: 'off', values: ['off', 'on'], bootMirror: true },
          gamma: { type: 'integer', default: 10, min: 1, max: 20, bootMirror: false }
        },
        SETTINGS_DEFAULTS: { alpha: true, beta: 'off', gamma: 10 },
        BOOT_SETTING_KEYS: new Set(['alpha', 'beta'])
      };
    `,
    'extension/post-model.js': `
      globalThis.RTPostModel = {
        SETTINGS_SCHEMA: globalThis.RTRuntime.SETTINGS_SCHEMA,
        SETTINGS_DEFAULTS: globalThis.RTRuntime.SETTINGS_DEFAULTS,
        BOOT_SETTING_KEYS: globalThis.RTRuntime.BOOT_SETTING_KEYS
      };
    `,
    'extension/rt-core.js': 'const BOOT_SETTING_KEYS = globalThis.RTRuntime.BOOT_SETTING_KEYS;',
    'extension/popup.html': '<input data-setting="alpha"><button data-choice="beta"></button>',
    'extension/popup.js': 'const wire = () => document.querySelector("[data-key=gamma]");'
  });
  try {
    const res = checkSettingsParity(okDir);
    assert.equal(res.ok, true, res.errors.join('; '));
  } finally {
    cleanup(okDir);
  }

  const driftDir = makeTempRepo({
    'extension/rt-runtime.js': `
      globalThis.RTRuntime = {
        SETTINGS_SCHEMA: {
          alpha: { type: 'boolean', default: true, bootMirror: true },
          missingBoot: { type: 'boolean', default: false, bootMirror: true },
          missingPopup: { type: 'boolean', default: false, bootMirror: true }
        },
        SETTINGS_DEFAULTS: { alpha: true, missingBoot: false, missingPopup: false, extraDefault: true },
        BOOT_SETTING_KEYS: new Set(['alpha', 'missingPopup', 'extraBoot'])
      };
    `,
    'extension/post-model.js': `
      globalThis.RTPostModel = {
        SETTINGS_SCHEMA: globalThis.RTRuntime.SETTINGS_SCHEMA,
        SETTINGS_DEFAULTS: globalThis.RTRuntime.SETTINGS_DEFAULTS,
        BOOT_SETTING_KEYS: globalThis.RTRuntime.BOOT_SETTING_KEYS
      };
    `,
    'extension/rt-core.js': "const BOOT_SETTING_KEYS = new Set(['alpha', 'missingPopup', 'extraBoot']);",
    'extension/popup.html': '<input data-setting="alpha"><input data-setting="orphanHtml">',
    'extension/popup.js':
      'const FALLBACK_SETTINGS_DEFAULTS = { alpha: true, missingBoot: false, missingPopup: false };'
  });
  try {
    const res = checkSettingsParity(driftDir);
    assert.equal(res.ok, false);
    const joined = res.errors.join('\n');
    assert.match(joined, /extraDefault/);
    assert.match(joined, /missingBoot/);
    assert.match(joined, /extraBoot/);
    assert.match(joined, /must not duplicate a hardcoded BOOT_SETTING_KEYS/);
    assert.match(joined, /must not duplicate FALLBACK_SETTINGS_DEFAULTS/);
    assert.match(joined, /missingPopup/);
    assert.match(joined, /orphanHtml/);
  } finally {
    cleanup(driftDir);
  }
});

test('checkPrivacyParity validates permissions, host_permissions, and image optional hosts', async () => {
  const { checkPrivacyParity } = await loadChecker();

  const manifest = {
    permissions: ['storage', 'cookies', 'declarativeNetRequestWithHostAccess'],
    optional_permissions: ['notifications'],
    host_permissions: ['https://reddit.com/*', 'https://infini.wtf/*', 'https://video.infini.wtf/*'],
    optional_host_permissions: ['https://i.redd.it/*', 'https://cf.preview.redd.it/*', 'https://vimeo.com/*']
  };

  const fullPrivacy = [
    '# Privacy',
    'Reddit, infini.wtf, video.infini.wtf',
    'Image servers: i.redd.it, cf.preview.redd.it.',
    'Direct embed controls for video players.',
    'Storage, Cookies, Declarative net request, Notifications.'
  ].join('\n');

  const okDir = makeTempRepo({
    'extension/manifest.json': JSON.stringify(manifest),
    'PRIVACY.md': fullPrivacy
  });
  try {
    const res = checkPrivacyParity(okDir);
    assert.equal(res.ok, true, res.errors.join('; '));
  } finally {
    cleanup(okDir);
  }

  const missingDir = makeTempRepo({
    'extension/manifest.json': JSON.stringify(manifest),
    'PRIVACY.md': '# Privacy\nReddit and infini.wtf only. Storage and Cookies.'
  });
  try {
    const res = checkPrivacyParity(missingDir);
    assert.equal(res.ok, false);
    const joined = res.errors.join('\n');
    assert.match(joined, /declarativeNetRequestWithHostAccess/);
    assert.match(joined, /notifications/);
    assert.match(joined, /video\.infini\.wtf/);
    assert.match(joined, /cf\.preview\.redd\.it/);
  } finally {
    cleanup(missingDir);
  }
});

test('checkFeatureMapIntegrity skips when absent unless strict, and flags broken paths', async () => {
  const { checkFeatureMapIntegrity } = await loadChecker();

  const emptyDir = makeTempRepo({});
  try {
    const skipRes = checkFeatureMapIntegrity(emptyDir);
    assert.equal(skipRes.ok, true);
    assert.equal(skipRes.skipped, true);

    const strictRes = checkFeatureMapIntegrity(emptyDir, { strict: true });
    assert.equal(strictRes.ok, false);
  } finally {
    cleanup(emptyDir);
  }

  const okDir = makeTempRepo({
    'extension/a.js': '',
    'extension/b.js': '',
    'tests/a.test.cjs': '',
    'docs/specs/a-spec.md': '',
    'scripts/check.mjs': '',
    'docs/FEATURE-MAP.md': [
      '| Feature | Files | Tests | Spec |',
      '| A | `extension/{a,b}.js` | `tests/*.test.cjs` | `docs/specs/a-spec.md#section` |',
      '| Template | `docs/specs/<slug>.md` | `scripts/check.mjs` | |'
    ].join('\n')
  });
  try {
    const res = checkFeatureMapIntegrity(okDir, { strict: true });
    assert.equal(res.ok, true, res.errors.join('; '));
  } finally {
    cleanup(okDir);
  }

  const badDir = makeTempRepo({
    'extension/a.js': '',
    'docs/FEATURE-MAP.md': 'See `extension/a.js`, `extension/missing.js`, and `tests/nope-*.test.cjs`.'
  });
  try {
    const res = checkFeatureMapIntegrity(badDir);
    assert.equal(res.ok, false);
    const joined = res.errors.join('\n');
    assert.match(joined, /extension\/missing\.js/);
    assert.match(joined, /tests\/nope-\*\.test\.cjs/);
  } finally {
    cleanup(badDir);
  }
});

test('checkFeatureMapCoverage requires every src/ source file to be mapped by path or glob', async () => {
  const { checkFeatureMapCoverage } = await loadChecker();

  const dir = makeTempRepo({
    'src/a.ts': '',
    'src/b.ts': '',
    'src/a/one.ts': '',
    'src/a/types.d.ts': '',
    'src/c/two.ts': '',
    'docs/FEATURE-MAP.md': '| A | `src/{a,b}.ts`, `src/a/*.ts` | | |'
  });
  try {
    const res = checkFeatureMapCoverage(dir);
    assert.equal(res.ok, false);
    assert.deepEqual(
      res.errors.map((error) => error.split(':')[0]),
      ['src/c/two.ts']
    );
    fs.writeFileSync(
      path.join(dir, 'docs/FEATURE-MAP.md'),
      '| A | `src/{a,b}.ts`, `src/a/*.ts`, `src/c/two.ts` | | |'
    );
    assert.equal(checkFeatureMapCoverage(dir).ok, true);
  } finally {
    cleanup(dir);
  }
});

test('checkActivePlanProgress validates Progress: X / Y and ignores fenced code examples', async () => {
  const { checkActivePlanProgress } = await loadChecker();

  const okDir = makeTempRepo({
    'docs/plans/active/sample.md': [
      '# Sample Plan',
      '- **Progress:** `2 / 3` items complete',
      '```markdown',
      '- [ ] **EXAMPLE** Do not count fenced checkboxes',
      '```',
      '- [x] **P01** Done one',
      '- [X] **P02** Done two',
      '- [ ] **P03** Still open'
    ].join('\n')
  });
  try {
    const res = checkActivePlanProgress(okDir, { strict: true });
    assert.equal(res.ok, true, res.errors.join('; '));
  } finally {
    cleanup(okDir);
  }

  const badDir = makeTempRepo({
    'docs/plans/active/mismatch.md': [
      '# Mismatch Plan',
      '- **Progress:** `1 / 3`',
      '- [x] **P01** Done',
      '- [x] **P02** Also done',
      '- [ ] **P03** Open'
    ].join('\n'),
    'docs/plans/active/no-header.md': ['# No Header Plan', '- [ ] **P01** Open'].join('\n')
  });
  try {
    const res = checkActivePlanProgress(badDir);
    assert.equal(res.ok, false);
    const joined = res.errors.join('\n');
    assert.match(joined, /mismatch\.md.*1 \/ 3.*2 \/ 3/);
    assert.match(joined, /no-header\.md.*missing "Progress: X \/ Y"/);
  } finally {
    cleanup(badDir);
  }
});

test('checkLegacyEndpoints blocks new legacy Reddit URLs while allowing comments, third-party APIs, and exact allowlist', async () => {
  const { checkLegacyEndpoints } = await loadChecker();

  const okDir = makeTempRepo({
    'extension/clean.js': [
      '// Legacy /user/foo/about.json mentioned only in a comment',
      'const arctic = "https://arctic-shift.photon-reddit.com/api/posts/search";',
      'const vimeo = "https://vimeo.com/api/oembed.json?url=x";',
      'const guard = location.hostname !== "old.reddit.com";',
      'link.download = "backup.json";',
      'const ok = fetch("/svc/shreddit/search/");'
    ].join('\n'),
    'extension/allowed.js': 'fetch("/api/me.json");'
  });
  try {
    const res = checkLegacyEndpoints(okDir, { allowlist: { 'allowed.js': 1 } });
    assert.equal(res.ok, true, res.errors.join('; '));
  } finally {
    cleanup(okDir);
  }

  const badDir = makeTempRepo({
    'extension/new-caller.js': [
      'fetch("/search.json?q=test");',
      'fetch("https://oauth.reddit.com/api/v1/me");',
      'fetch("https://old.reddit.com/r/test");',
      'fetch("/r/test.rss");'
    ].join('\n'),
    'extension/allowed.js': ['fetch("/api/me.json");', 'fetch("/api/info.json");'].join('\n')
  });
  try {
    const res = checkLegacyEndpoints(badDir, { allowlist: { 'allowed.js': 1 } });
    assert.equal(res.ok, false);
    const joined = res.errors.join('\n');
    assert.match(joined, /extension\/new-caller\.js: found 4 unallowed/);
    assert.match(joined, /extension\/allowed\.js: found 2.*max is 1/);
  } finally {
    cleanup(badDir);
  }
});

test('live repository passes all health checks and CLI exits 0', async () => {
  const { runAllChecks } = await loadChecker();
  const repoRoot = path.resolve(__dirname, '../..');
  const res = runAllChecks(repoRoot, { strict: true });
  assert.equal(
    res.ok,
    true,
    res.results
      .filter((r) => !r.ok)
      .flatMap((r) => r.errors)
      .join('\n')
  );

  const output = execFileSync(process.execPath, [path.join(repoRoot, 'scripts/check-repo-health.mjs')], {
    cwd: repoRoot,
    encoding: 'utf8'
  });
  assert.match(output, /\[PASS\] settings-parity/);
  assert.match(output, /\[PASS\] privacy-parity/);
  assert.match(output, /\[PASS\] feature-map/);
  assert.match(output, /\[PASS\] active-plan-progress/);
  assert.match(output, /\[PASS\] legacy-endpoints/);
  assert.match(output, /Repo health check passed/);
});
