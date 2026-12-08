#!/usr/bin/env node
// @ts-check
/**
 * Fast (<1s), zero-dependency repository health & drift checks.
 *
 * Checks:
 *  1. settings-parity     — unified declarative SETTINGS_SCHEMA <-> BOOT_SETTING_KEYS <-> rt-core.js <-> popup.html/popup.js
 *  2. privacy-parity      — extension/manifest.json permissions & hosts <-> PRIVACY.md
 *  3. feature-map         — every repo-relative path in docs/FEATURE-MAP.md exists on disk
 *     feature-map-coverage — every src/ source file is listed in docs/FEATURE-MAP.md (by path or glob)
 *  4. active-plan-progress — docs/plans/active/*.md Progress: X / Y matches actual [x]/[ ] checkboxes
 *  5. legacy-endpoints    — guards extension and TypeScript sources against new legacy Reddit .json/.rss/oauth/old/api calls
 *  6. typescript-sources  — new src/ code is TypeScript in the strict project (shrinking allowlists for older files)
 *  7. test-layout         — every tests/ suite sits in unit/, dom/ or tooling/; unit suites never reach jsdom or child_process
 *  8. test-real-time-sleeps — no wall-clock sleep of 50 ms or more in tests/ without a `// real-time: <reason>` comment
 *  9. module-growth       — advisory only: the modules this branch grew most, as a prompt to keep each one cohesive
 *
 * CLI:
 *   node scripts/check-repo-health.mjs [--strict]
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_ROOT = path.resolve(__dirname, '..');

// Explicit capability-to-PRIVACY.md keyword mapping for manifest permissions & optional_permissions.
export const PERMISSION_PRIVACY_KEYWORDS = Object.freeze({
  storage: ['storage'],
  unlimitedStorage: ['unlimited storage'],
  cookies: ['cookies'],
  scripting: ['scripting'],
  declarativeNetRequest: ['declarative net request'],
  declarativeNetRequestWithHostAccess: ['declarative net request'],
  downloads: ['downloads'],
  contextMenus: ['context menus'],
  notifications: ['notifications'],
  tabs: ['tabs'],
  activeTab: ['active tab'],
  alarms: ['alarms'],
});

// Explicit shrinking allowlist of existing legacy Reddit endpoint call sites (filename -> max count).
// Do NOT add new files or increase counts; migrate callers to live DOM or /svc/shreddit/* instead.
export const LEGACY_ENDPOINT_ALLOWLIST = Object.freeze({
  'src/posts/page-bridge/redaction.ts': 1, // legacy-first redaction identity (/api/me.json), kept by decision 2026-12-07
  'src/posts/redaction-writes.ts': 2, // legacy-first /api/editusertext and /api/del, kept by decision; Shreddit fallback verified live
});

// Shrinking allowlist of JavaScript sources under src/. New source files are TypeScript; convert these over time.
export const LEGACY_JS_SOURCES = Object.freeze([]);

// Shrinking allowlist of TypeScript sources outside tsconfig.strict.json. New .ts files belong to the strict project.
export const LOOSE_TS_SOURCES = Object.freeze([]);

const REDDIT_CORE_HOSTS = new Set([
  'reddit.com',
  'www.reddit.com',
  'new.reddit.com',
  'sh.reddit.com',
  'old.reddit.com',
  'm.reddit.com',
  '*.reddit.com',
]);

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readText(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function extractHostFromPattern(pattern) {
  const m = String(pattern || '').trim().match(/^[a-z*]+:\/\/([^/]+)/i);
  return m ? m[1].toLowerCase() : '';
}

/**
 * Strip JS line and block comments while preserving string/template/regex literals and line numbers.
 */
export function stripJsComments(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  let quote = null; // "'", '"', or '`'
  let inLineComment = false;
  let inBlockComment = false;
  let inRegex = false;
  let inRegexClass = false;
  let lastToken = ''; // last non-whitespace char outside comments, to disambiguate regex vs division

  const REGEX_PREV = new Set(['', '(', '[', '{', ',', ';', ':', '=', '!', '?', '&', '|', '^', '~', '+', '-', '*', '%', '<', '>']);

  while (i < n) {
    const ch = source[i];
    const next = i + 1 < n ? source[i + 1] : '';

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += '\n';
      }
      i++;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
      } else {
        if (ch === '\n') out += '\n';
        i++;
      }
      continue;
    }

    if (inRegex) {
      out += ch;
      if (ch === '\\' && i + 1 < n && next !== '\n') {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '\n') {
        inRegex = false;
        inRegexClass = false;
      } else if (ch === '[' && !inRegexClass) {
        inRegexClass = true;
      } else if (ch === ']' && inRegexClass) {
        inRegexClass = false;
      } else if (ch === '/' && !inRegexClass) {
        inRegex = false;
        lastToken = '/';
      }
      i++;
      continue;
    }

    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote || (ch === '\n' && quote !== '`')) {
        quote = null;
        lastToken = ch;
      }
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && REGEX_PREV.has(lastToken)) {
      inRegex = true;
      inRegexClass = false;
      out += ch;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i++;
      continue;
    }

    if (!/\s/.test(ch)) lastToken = ch;
    out += ch;
    i++;
  }
  return out;
}

/**
 * Check 1: Settings parity across the single declarative SETTINGS_SCHEMA (rt-runtime.js / post-model.js),
 * rt-core.js (no duplicated BOOT_SETTING_KEYS), and popup.html/popup.js (no duplicated fallback defaults).
 */
export function checkSettingsParity(rootDir = DEFAULT_ROOT) {
  const errors = [];
  const runtimePath = path.join(rootDir, 'extension/rt-runtime.js');
  const postModelPath = path.join(rootDir, 'extension/post-model.js');
  const rtCorePath = path.join(rootDir, 'extension/rt-core.js');
  const popupHtmlPath = path.join(rootDir, 'extension/popup.html');
  const popupJsPath = path.join(rootDir, 'extension/popup.js');

  for (const p of [runtimePath, postModelPath, rtCorePath, popupHtmlPath, popupJsPath]) {
    if (!fs.existsSync(p)) {
      errors.push(`Missing required file: ${path.relative(rootDir, p)}`);
    }
  }
  if (errors.length) {
    return { name: 'settings-parity', ok: false, errors, summary: 'Missing extension files' };
  }

  let schemaKeys = [];
  let defaultKeys = [];
  let expectedBootKeys = [];
  let actualBootKeys = [];
  try {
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
    vm.runInNewContext(readText(runtimePath), ctx, { filename: 'extension/rt-runtime.js' });
    vm.runInContext(readText(postModelPath), vm.createContext(ctx), { filename: 'extension/post-model.js' });
    const schema = ctx.RTPostModel?.SETTINGS_SCHEMA;
    const defaults = ctx.RTPostModel?.SETTINGS_DEFAULTS;
    const bootKeys = ctx.RTPostModel?.BOOT_SETTING_KEYS;
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
      errors.push('extension/post-model.js did not expose RTPostModel.SETTINGS_SCHEMA');
      return { name: 'settings-parity', ok: false, errors, summary: 'Could not read SETTINGS_SCHEMA' };
    }
    if (!defaults || typeof defaults !== 'object') {
      errors.push('extension/post-model.js did not expose RTPostModel.SETTINGS_DEFAULTS');
      return { name: 'settings-parity', ok: false, errors, summary: 'Could not read SETTINGS_DEFAULTS' };
    }
    if (!bootKeys || typeof bootKeys.has !== 'function' || typeof bootKeys[Symbol.iterator] !== 'function') {
      errors.push('extension/post-model.js did not expose iterable RTPostModel.BOOT_SETTING_KEYS Set');
      return { name: 'settings-parity', ok: false, errors, summary: 'Could not read BOOT_SETTING_KEYS' };
    }
    schemaKeys = Object.keys(schema);
    defaultKeys = Object.keys(defaults);
    expectedBootKeys = schemaKeys.filter((k) => schema[k]?.bootMirror !== false);
    actualBootKeys = [...bootKeys];
  } catch (err) {
    errors.push(`Failed to evaluate extension/rt-runtime.js or extension/post-model.js: ${err.message}`);
    return { name: 'settings-parity', ok: false, errors, summary: 'Failed to load settings schema' };
  }

  const schemaSet = new Set(schemaKeys);
  const defaultSet = new Set(defaultKeys);
  const expectedBootSet = new Set(expectedBootKeys);
  const actualBootSet = new Set(actualBootKeys);

  const missingFromDefaults = schemaKeys.filter((k) => !defaultSet.has(k));
  const extraInDefaults = defaultKeys.filter((k) => !schemaSet.has(k));
  if (missingFromDefaults.length) {
    errors.push(`Keys in SETTINGS_SCHEMA missing from SETTINGS_DEFAULTS: ${missingFromDefaults.join(', ')}`);
  }
  if (extraInDefaults.length) {
    errors.push(`Keys in SETTINGS_DEFAULTS missing from SETTINGS_SCHEMA: ${extraInDefaults.join(', ')}`);
  }

  const missingFromBoot = expectedBootKeys.filter((k) => !actualBootSet.has(k));
  const extraInBoot = actualBootKeys.filter((k) => !expectedBootSet.has(k));
  if (missingFromBoot.length) {
    errors.push(`Keys in SETTINGS_SCHEMA missing from BOOT_SETTING_KEYS: ${missingFromBoot.join(', ')}`);
  }
  if (extraInBoot.length) {
    errors.push(`Keys in BOOT_SETTING_KEYS not allowed by SETTINGS_SCHEMA: ${extraInBoot.join(', ')}`);
  }

  const rtCoreText = stripJsComments(readText(rtCorePath));
  if (/\bBOOT_SETTING_KEYS\s*=\s*new\s+Set\s*\(/.test(rtCoreText)) {
    errors.push('extension/rt-core.js must not duplicate a hardcoded BOOT_SETTING_KEYS = new Set([...]) list');
  }
  if (!/(?:RTRuntime|RTPostModel)\.BOOT_SETTING_KEYS\b/.test(rtCoreText)) {
    errors.push('extension/rt-core.js must read BOOT_SETTING_KEYS from RTRuntime or RTPostModel');
  }

  const popupHtml = readText(popupHtmlPath);
  const popupJs = stripJsComments(readText(popupJsPath));
  if (/\b(?:FALLBACK_SETTINGS_DEFAULTS|FALLBACK_VIDEO_DEFAULTS|fallbackNormalizeSettings)\b/.test(popupJs)) {
    errors.push('extension/popup.js must not duplicate FALLBACK_SETTINGS_DEFAULTS or fallbackNormalizeSettings');
  }

  const popupJsEffective = popupJs
    .replace(/const\s+FALLBACK_VIDEO_DEFAULTS\s*=\s*\{[\s\S]*?\};/g, '')
    .replace(/const\s+FALLBACK_SETTINGS_DEFAULTS\s*=\s*\{[\s\S]*?\};/g, '')
    .replace(/function\s+fallbackNormalizeSettings\s*\([^)]*\)\s*\{[\s\S]*?\n\}/g, '');

  const htmlControls = new Set(
    [...popupHtml.matchAll(/data-(?:setting|choice)\s*=\s*["']([^"']+)["']/g)].map((m) => m[1])
  );

  const missingFromPopup = defaultKeys.filter((k) => {
    if (htmlControls.has(k)) return false;
    const keyRe = new RegExp(`\\b${escapeRegExp(k)}\\b`);
    return !keyRe.test(popupJsEffective);
  });
  const extraInPopupHtml = [...htmlControls].filter((k) => !defaultSet.has(k));

  if (missingFromPopup.length) {
    errors.push(`Keys in SETTINGS_DEFAULTS not referenced in popup.html or popup.js: ${missingFromPopup.join(', ')}`);
  }
  if (extraInPopupHtml.length) {
    errors.push(`Controls in popup.html not defined in SETTINGS_DEFAULTS: ${extraInPopupHtml.join(', ')}`);
  }

  return {
    name: 'settings-parity',
    ok: errors.length === 0,
    errors,
    summary:
      errors.length === 0
        ? `${defaultKeys.length} settings verified from unified SETTINGS_SCHEMA across rt-runtime.js, post-model.js, rt-core.js, and popup`
        : `${errors.length} settings parity issue(s)`
  };
}

/**
 * Check 2: Privacy parity between extension/manifest.json and PRIVACY.md.
 */
export function checkPrivacyParity(rootDir = DEFAULT_ROOT) {
  const errors = [];
  const manifestPath = path.join(rootDir, 'extension/manifest.json');
  const privacyPath = path.join(rootDir, 'PRIVACY.md');

  for (const p of [manifestPath, privacyPath]) {
    if (!fs.existsSync(p)) {
      errors.push(`Missing required file: ${path.relative(rootDir, p)}`);
    }
  }
  if (errors.length) {
    return { name: 'privacy-parity', ok: false, errors, summary: 'Missing manifest or PRIVACY.md' };
  }

  let manifest;
  try {
    manifest = JSON.parse(readText(manifestPath));
  } catch (err) {
    errors.push(`Invalid JSON in extension/manifest.json: ${err.message}`);
    return { name: 'privacy-parity', ok: false, errors, summary: 'Invalid manifest.json' };
  }

  const privacyLower = readText(privacyPath).toLowerCase();

  // 1. permissions + optional_permissions
  const allPerms = [
    ...(Array.isArray(manifest.permissions) ? manifest.permissions : []),
    ...(Array.isArray(manifest.optional_permissions) ? manifest.optional_permissions : []),
  ];
  for (const perm of allPerms) {
    const keywords = PERMISSION_PRIVACY_KEYWORDS[perm] || [perm.toLowerCase()];
    if (!keywords.some(kw => privacyLower.includes(kw))) {
      errors.push(`Manifest permission "${perm}" is not documented in PRIVACY.md (expected keyword: ${keywords.join(' / ')})`);
    }
  }

  // 2. host_permissions
  const hostPerms = Array.isArray(manifest.host_permissions) ? manifest.host_permissions : [];
  let checkedReddit = false;
  for (const pattern of hostPerms) {
    const host = extractHostFromPattern(pattern);
    if (!host) continue;
    if (REDDIT_CORE_HOSTS.has(host)) {
      if (!checkedReddit) {
        checkedReddit = true;
        if (!privacyLower.includes('reddit')) {
          errors.push(`Reddit host permission "${host}" is not documented in PRIVACY.md`);
        }
      }
      continue;
    }
    const bareHost = host.startsWith('www.') ? host.slice(4) : host;
    if (!privacyLower.includes(host) && !privacyLower.includes(bareHost)) {
      errors.push(`Manifest host_permission "${host}" is not documented in PRIVACY.md`);
    }
  }

  // 3. optional_host_permissions: Reddit image-fetch hosts must be listed verbatim; embed hosts need embed disclosure
  const optHosts = Array.isArray(manifest.optional_host_permissions) ? manifest.optional_host_permissions : [];
  const imageOptionalHosts = ['i.redd.it', 'preview.redd.it', 'cf.preview.redd.it', 'external-preview.redd.it'];
  const presentOptHosts = new Set(optHosts.map(extractHostFromPattern).filter(Boolean));
  let hasNonImageOptHosts = false;

  for (const host of presentOptHosts) {
    if (/(?:^|\.)redd\.it$/i.test(host)) {
      if (!privacyLower.includes(host)) {
        errors.push(`Manifest optional image host "${host}" is not documented in PRIVACY.md`);
      }
    } else {
      hasNonImageOptHosts = true;
    }
  }
  for (const host of imageOptionalHosts) {
    if (presentOptHosts.has(host) && !privacyLower.includes(host)) {
      const msg = `Manifest optional image host "${host}" is not documented in PRIVACY.md`;
      if (!errors.includes(msg)) errors.push(msg);
    }
  }
  if (hasNonImageOptHosts && !privacyLower.includes('video players') && !privacyLower.includes('direct embed controls')) {
    errors.push('Manifest optional_host_permissions for embedded video players are not documented in PRIVACY.md');
  }

  return {
    name: 'privacy-parity',
    ok: errors.length === 0,
    errors,
    summary: errors.length === 0
      ? `${allPerms.length} permissions and ${hostPerms.length} host permissions accounted for in PRIVACY.md`
      : `${errors.length} privacy parity issue(s)`,
  };
}

function expandBraces(pattern) {
  const m = pattern.match(/^([^{]*)\{([^{}]+)\}(.*)$/);
  if (!m) return [pattern];
  const [, prefix, inner, suffix] = m;
  const out = [];
  for (const part of inner.split(',')) {
    for (const expanded of expandBraces(prefix + part.trim() + suffix)) {
      out.push(expanded);
    }
  }
  return out;
}

/**
 * Check 3: Every backticked repo-relative path in docs/FEATURE-MAP.md exists on disk.
 */
export function checkFeatureMapIntegrity(rootDir = DEFAULT_ROOT, { strict = false } = {}) {
  const mapPath = path.join(rootDir, 'docs/FEATURE-MAP.md');
  if (!fs.existsSync(mapPath)) {
    if (strict) {
      return {
        name: 'feature-map',
        ok: false,
        errors: ['docs/FEATURE-MAP.md does not exist (--strict)'],
        summary: 'Missing docs/FEATURE-MAP.md',
      };
    }
    return {
      name: 'feature-map',
      ok: true,
      skipped: true,
      errors: [],
      summary: 'docs/FEATURE-MAP.md not present (skipped)',
    };
  }

  const content = readText(mapPath);
  const errors = [];
  const checked = new Set();
  const repoPrefixRe = /^(?:extension|src|types|tests|docs|scripts)\/[^\s`]+$/;

  for (const match of content.matchAll(/`([^`\n]+)`/g)) {
    const raw = match[1].trim();
    if (!repoPrefixRe.test(raw)) continue;
    // Strip optional line/anchor suffix like #L10 or :42
    const cleanRaw = raw.replace(/(?:#.*|:\d+(?:-\d+)?)$/, '');
    // Skip placeholder templates such as docs/specs/<slug>.md
    if (/[<>]/.test(cleanRaw)) continue;

    for (const clean of expandBraces(cleanRaw)) {
      if (checked.has(clean)) continue;
      checked.add(clean);

      if (clean.includes('*')) {
        const dir = path.dirname(clean);
        const basePattern = path.basename(clean);
        const absDir = path.join(rootDir, dir);
        if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
          errors.push(`Missing directory for glob in docs/FEATURE-MAP.md: ${clean}`);
          continue;
        }
        const re = new RegExp('^' + basePattern.split('*').map(escapeRegExp).join('.*') + '$');
        const matches = fs.readdirSync(absDir).filter(name => re.test(name));
        if (!matches.length) {
          errors.push(`Glob in docs/FEATURE-MAP.md matched no files: ${clean}`);
        }
      } else if (!fs.existsSync(path.join(rootDir, clean))) {
        errors.push(`Missing path referenced in docs/FEATURE-MAP.md: ${clean}`);
      }
    }
  }

  return {
    name: 'feature-map',
    ok: errors.length === 0,
    errors,
    summary: errors.length === 0
      ? `${checked.size} path(s) in docs/FEATURE-MAP.md exist on disk`
      : `${errors.length} broken path(s) in docs/FEATURE-MAP.md`,
  };
}

/**
 * Strip fenced markdown code blocks (``` or ~~~) so example checkboxes in code samples are ignored.
 */
function stripMarkdownCodeFences(markdown) {
  const lines = markdown.split(/\r?\n/);
  const kept = [];
  let fence = null;
  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fence) {
        fence = { marker, len: fenceMatch[1].length };
      } else if (fence.marker === marker && fenceMatch[1].length >= fence.len) {
        fence = null;
      }
      continue;
    }
    if (!fence) kept.push(line);
  }
  return kept;
}

/**
 * Check 4: Active plans in docs/plans/active/*.md have Progress: X / Y matching actual [x] / [ ] counts.
 */
export function checkActivePlanProgress(rootDir = DEFAULT_ROOT, { strict = false } = {}) {
  const activeDir = path.join(rootDir, 'docs/plans/active');
  if (!fs.existsSync(activeDir) || !fs.statSync(activeDir).isDirectory()) {
    if (strict) {
      return {
        name: 'active-plan-progress',
        ok: false,
        errors: ['docs/plans/active/ directory does not exist (--strict)'],
        summary: 'Missing docs/plans/active/',
      };
    }
    return {
      name: 'active-plan-progress',
      ok: true,
      skipped: true,
      errors: [],
      summary: 'docs/plans/active/ not present (skipped)',
    };
  }

  const files = fs.readdirSync(activeDir)
    .filter(f => f.endsWith('.md'))
    .sort();
  const errors = [];

  for (const file of files) {
    const relPath = `docs/plans/active/${file}`;
    const text = readText(path.join(activeDir, file));
    const lines = stripMarkdownCodeFences(text);

    let progressMatch = null;
    let doneCount = 0;
    let todoCount = 0;

    for (const line of lines) {
      if (!progressMatch) {
        const m = line.match(/^(?:-\s*)?(?:\*\*)?Progress:?(?:\*\*)?\s*`?(\d+)\s*\/\s*(\d+)`?/i);
        if (m) progressMatch = { done: Number(m[1]), total: Number(m[2]) };
      }
      if (/^\s*-\s+\[[xX]\]\s+/.test(line)) doneCount++;
      else if (/^\s*-\s+\[ \]\s+/.test(line)) todoCount++;
    }

    const actualTotal = doneCount + todoCount;
    if (!progressMatch) {
      errors.push(`${relPath}: missing "Progress: X / Y" header (found ${doneCount} / ${actualTotal} checkboxes)`);
      continue;
    }
    if (progressMatch.done !== doneCount || progressMatch.total !== actualTotal) {
      errors.push(
        `${relPath}: Progress header says ${progressMatch.done} / ${progressMatch.total}, actual checkboxes are ${doneCount} / ${actualTotal}`
      );
    }
  }

  return {
    name: 'active-plan-progress',
    ok: errors.length === 0,
    errors,
    summary: errors.length === 0
      ? `${files.length} active plan(s) have matching Progress counts`
      : `${errors.length} active plan progress mismatch(es)`,
  };
}

/**
 * Check 5: Guard source files against new legacy Reddit endpoints (.json, .rss, oauth.reddit.com, old.reddit.com, /api/).
 */
export function checkLegacyEndpoints(rootDir = DEFAULT_ROOT, { allowlist = LEGACY_ENDPOINT_ALLOWLIST } = {}) {
  const extDir = path.join(rootDir, 'extension');
  if (!fs.existsSync(extDir)) {
    return {
      name: 'legacy-endpoints',
      ok: false,
      errors: ['Missing extension/ directory'],
      summary: 'Missing extension/',
    };
  }

  const inventory = path.join(extDir, 'bundles/inputs.json');
  const outputs = fs.existsSync(inventory) ? JSON.parse(readText(inventory)) : {};
  const generated = new Set([...(outputs.generated || []), ...(outputs.fixtures || [])]);
  const files = fs.readdirSync(extDir)
    .filter(f => f.endsWith('.js') && !generated.has(f))
    .map(file => 'extension/' + file);
  const srcDir = path.join(rootDir, 'src');
  if (fs.existsSync(srcDir)) {
    for (const file of fs.readdirSync(srcDir, { recursive: true })) {
      if (/\.(?:ts|js)$/.test(file)) files.push('src/' + file);
    }
  }
  files.sort();
  const errors = [];
  const findingsByFile = new Map();

  // Third-party API hosts whose /api/ or .json URLs are NOT Reddit legacy endpoints.
  const NON_REDDIT_HOST_RE = /arctic-shift\.photon-reddit\.com|vimeo\.com|redditraffler\.com|infini\.wtf/i;
  // Local non-network uses of .json (download filenames, file input accept, extension rule manifests).
  const LOCAL_JSON_RE = /(?:\.download\s*=|\.accept\s*=|manifest\.json|rules\.json)/i;
  // Patterns for legacy Reddit endpoints inside code (comments already stripped).
  const LEGACY_PATTERNS = [
    // Explicit deprecated Reddit domains in URLs
    /https?:\/\/oauth\.reddit\.com/i,
    /\boauth\.reddit\.com\b/i,
    /https?:\/\/old\.reddit\.com/i,
    // Deprecated Reddit .rss feeds
    /['"`][^'"`\n]*\.rss(?:[?'"`]|$)/i,
    // Legacy Reddit /api/* endpoints (excluding Reddit OAuth redirect pathname check /api/v1/authorize)
    /['"`]\/api\/(?!v1\/authorize\b)[a-z0-9_.-]+/i,
    // Legacy Reddit .json URLs or '.json' suffix appended to Reddit URLs
    /['"`](?:https?:\/\/(?:www\.|old\.|new\.|sh\.)?reddit\.com)?\/[^'"`\n]*\.json(?:\?[^'"`\n]*)?['"`]/i,
    /['"`]\.json(?:\?[^'"`\n]*)?['"`]/i,
  ];

  // Files whose relative `/api/*` paths target a non-Reddit base URL (RedditRaffler).
  const NON_REDDIT_API_FILES = new Set(['raffler-broker.js', 'raffler-broker.ts']);

  for (const file of files) {
    const raw = readText(path.join(rootDir, file));
    const stripped = stripJsComments(raw);
    const lines = stripped.split(/\r?\n/);
    const hits = [];

    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      if (!line.trim()) continue;
      if (NON_REDDIT_HOST_RE.test(line)) continue;
      if (LOCAL_JSON_RE.test(line)) continue;
      if (NON_REDDIT_API_FILES.has(path.basename(file)) && /['"`]\/api\//.test(line) && !/reddit\.com/i.test(line)) continue;

      if (LEGACY_PATTERNS.some(re => re.test(line))) {
        hits.push({ line: idx + 1, text: line.trim().slice(0, 120) });
      }
    }

    if (hits.length > 0) {
      findingsByFile.set(file, hits);
      const key = file.startsWith('extension/') ? file.slice('extension/'.length) : file;
      const maxAllowed = Object.hasOwn(allowlist, key) ? allowlist[key] : 0;
      if (hits.length > maxAllowed) {
        const sample = hits.map(h => `L${h.line}`).join(', ');
        if (maxAllowed === 0) {
          errors.push(`${file}: found ${hits.length} unallowed legacy Reddit endpoint reference(s) at ${sample}`);
        } else {
          errors.push(
            `${file}: found ${hits.length} legacy Reddit endpoint reference(s) (allowlist max is ${maxAllowed}) at ${sample}`
          );
        }
      }
    }
  }

  let totalAllowlisted = 0;
  for (const hits of findingsByFile.values()) totalAllowlisted += hits.length;

  return {
    name: 'legacy-endpoints',
    ok: errors.length === 0,
    errors,
    findings: Object.fromEntries([...findingsByFile.entries()].map(([k, v]) => [k, v.length])),
    summary: errors.length === 0
      ? `No new legacy Reddit endpoints (${totalAllowlisted} allowlisted across ${findingsByFile.size} file(s))`
      : `${errors.length} legacy endpoint violation(s)`,
  };
}

/** Source files under src/ (repo-relative, posix). */
function srcFiles(rootDir) {
  const srcDir = path.join(rootDir, 'src');
  if (!fs.existsSync(srcDir)) return [];
  return fs
    .readdirSync(srcDir, { recursive: true })
    .map((file) => 'src/' + String(file).split(path.sep).join('/'))
    .filter((file) => /\.(?:js|ts)$/.test(file) && !file.endsWith('.d.ts'))
    .sort();
}

/** Does a tsconfig include pattern (an exact path or a glob with * and **) cover this file? */
function includeCovers(pattern, file) {
  const re = new RegExp(
    '^' +
      pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*\/|\*/g, (wildcard) => (wildcard === '*' ? '[^/]*' : '(?:.*/)?')) +
      '$'
  );
  return re.test(file);
}

/**
 * Every src/ source file appears in docs/FEATURE-MAP.md, as an exact path or through a * glob, so a new module cannot
 * land without being mapped to its feature.
 */
export function checkFeatureMapCoverage(rootDir = DEFAULT_ROOT) {
  const name = 'feature-map-coverage';
  const mapPath = path.join(rootDir, 'docs/FEATURE-MAP.md');
  if (!fs.existsSync(mapPath)) {
    return { name, ok: true, skipped: true, errors: [], summary: 'docs/FEATURE-MAP.md not present (skipped)' };
  }
  const patterns = [];
  for (const match of readText(mapPath).matchAll(/`(src\/[^`\s]+)`/g)) patterns.push(...expandBraces(match[1]));
  const files = srcFiles(rootDir);
  const errors = files
    .filter((file) => !patterns.some((pattern) => includeCovers(pattern, file)))
    .map((file) => `${file}: not listed in docs/FEATURE-MAP.md; add it (or its directory glob) to its feature row`);
  return {
    name,
    ok: errors.length === 0,
    errors,
    summary: errors.length === 0
      ? `All ${files.length} src/ source file(s) are listed in docs/FEATURE-MAP.md`
      : `${errors.length} src/ source file(s) missing from docs/FEATURE-MAP.md`,
  };
}

/**
 * New source code under src/ is TypeScript and belongs to the strict project. Older files are listed in
 * shrinking allowlists; listed files that were converted or moved must be removed from the lists.
 */
export function checkTypeScriptSources(
  rootDir = DEFAULT_ROOT,
  { legacyJs = LEGACY_JS_SOURCES, looseTs = LOOSE_TS_SOURCES } = {}
) {
  const errors = [];
  const files = srcFiles(rootDir);
  const present = new Set(files);
  const strictPath = path.join(rootDir, 'tsconfig.strict.json');
  const include = fs.existsSync(strictPath) ? JSON.parse(readText(strictPath)).include || [] : [];
  const strict = (file) => include.some((pattern) => includeCovers(pattern, file));
  const jsAllowed = new Set(legacyJs),
    looseAllowed = new Set(looseTs);
  for (const file of files) {
    if (file.endsWith('.js') && !jsAllowed.has(file))
      errors.push(`${file}: new source files under src/ must be TypeScript`);
    if (file.endsWith('.ts') && !strict(file) && !looseAllowed.has(file))
      errors.push(`${file}: new TypeScript files must be covered by tsconfig.strict.json`);
  }
  for (const file of legacyJs)
    if (!present.has(file)) errors.push(`${file}: no longer exists; remove it from LEGACY_JS_SOURCES`);
  for (const file of looseTs) {
    if (!present.has(file)) errors.push(`${file}: no longer exists; remove it from LOOSE_TS_SOURCES`);
    else if (strict(file)) errors.push(`${file}: now in the strict project; remove it from LOOSE_TS_SOURCES`);
  }
  return {
    name: 'typescript-sources',
    ok: errors.length === 0,
    errors,
    summary:
      errors.length === 0
        ? `New src/ code is strict TypeScript (${legacyJs.length} JS and ${looseTs.length} loose TS files left to convert)`
        : `${errors.length} source typing violation(s)`,
  };
}

const TEST_LAYERS = Object.freeze(['unit', 'dom', 'tooling']);

function testFilesIn(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(name => /\.test\.cjs$/.test(name)).sort();
}

/** Resolve a relative require() target to a file, like Node does for the .cjs helpers. */
function resolveRequire(fromFile, request) {
  const base = path.resolve(path.dirname(fromFile), request);
  for (const candidate of [base, base + '.cjs', base + '.js', path.join(base, 'index.cjs'), path.join(base, 'index.js')]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/**
 * Walk the static require() graph of a test file and report the first path to a forbidden module, e.g.
 * `helpers/dom.cjs -> jsdom`. Lazy requires inside functions count: the graph is static.
 */
function forbiddenRequirePath(entry, forbidden) {
  const seen = new Set();
  const visit = (file, trail) => {
    if (seen.has(file)) return null;
    seen.add(file);
    let source;
    try {
      source = stripJsComments(readText(file));
    } catch {
      return null;
    }
    for (const match of source.matchAll(/\brequire\(\s*(['"])([^'"]+)\1\s*\)|\bfrom\s+(['"])([^'"]+)\3|\bimport\(\s*(['"])([^'"]+)\5\s*\)/g)) {
      const request = match[2] || match[4] || match[6];
      if (forbidden.includes(request.replace(/^node:/, ''))) return [...trail, request];
      if (request.startsWith('.')) {
        const target = resolveRequire(file, request);
        const found = target && visit(target, [...trail, path.relative(path.dirname(entry), target)]);
        if (found) return found;
      }
    }
    return null;
  };
  return visit(entry, []);
}

/**
 * tests/ has three layers (docs/guides/development.md): unit (no jsdom, no subprocess), dom (jsdom) and tooling
 * (spawns build/package/type-check scripts). Every suite sits in one of them, and a unit suite's require graph never
 * reaches jsdom or child_process, so `npm run test:unit` stays fast and DOM-free.
 */
export function checkTestLayout(rootDir = DEFAULT_ROOT) {
  const errors = [];
  const testsDir = path.join(rootDir, 'tests');
  for (const name of testFilesIn(testsDir)) {
    errors.push(`tests/${name}: move it into tests/unit/, tests/dom/ or tests/tooling/`);
  }
  let unitCount = 0;
  for (const name of testFilesIn(path.join(testsDir, 'unit'))) {
    unitCount++;
    const trail = forbiddenRequirePath(path.join(testsDir, 'unit', name), ['jsdom', 'child_process']);
    if (trail) {
      errors.push(`tests/unit/${name}: require graph reaches ${trail.at(-1).replace(/^node:/, '')} (${trail.join(' -> ')}); move it to tests/dom/ or tests/tooling/`);
    }
  }
  const total = TEST_LAYERS.reduce((sum, layer) => sum + testFilesIn(path.join(testsDir, layer)).length, 0);
  return {
    name: 'test-layout',
    ok: errors.length === 0,
    errors,
    summary: errors.length === 0
      ? `${total} test file(s) sit in tests/{${TEST_LAYERS.join(',')}}; ${unitCount} unit file(s) never reach jsdom or child_process`
      : `${errors.length} test layout violation(s)`,
  };
}

const REAL_SLEEP_MIN_MS = 50;
const REAL_TIME_MARK = /\/\/\s*real-time:\s*\S/;

function listTestFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) {
      if (name !== 'fixtures') out.push(...listTestFiles(full));
    } else if (/\.cjs$/.test(name)) {
      out.push(full);
    }
  }
  return out.sort();
}

/** Names of helpers in a source that wait on Node's real setTimeout, e.g. `const wait = (ms) => new Promise((r) => setTimeout(r, ms))`. */
function realSleepHelperNames(source) {
  const names = new Set();
  const declaration = /(?:\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>|\bfunction\s+([A-Za-z_$][\w$]*)\s*\([^)]*\))\s*\{?\s*(?:return\s+)?new Promise\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*(?:\{\s*)?(?<![\w$.])setTimeout\(/g;
  for (const match of source.matchAll(declaration)) names.add(match[1] || match[2]);
  return names;
}

/**
 * tests/ never sleeps on the wall clock for 50 ms or more: use installClock()/createPage({ clock }) and tick virtual
 * time instead (docs/guides/development.md). A sleep that has to be real (fake-indexeddb, a real timer race) carries a
 * `// real-time: <reason>` comment on the same or the previous line. Detects a bare `setTimeout(fn, N)` with N >= 50
 * and calls such as `wait(300)` to a local helper built on real setTimeout. Page-window timers (`win.setTimeout`)
 * are virtual and ignored.
 */
export function checkTestRealTimeSleeps(rootDir = DEFAULT_ROOT) {
  const errors = [];
  const testsDir = path.join(rootDir, 'tests');
  const files = listTestFiles(testsDir);
  const helperNames = new Map(); // helper file -> names it defines on real setTimeout
  for (const file of files) {
    if (path.relative(testsDir, file).startsWith('helpers' + path.sep)) {
      helperNames.set(file, realSleepHelperNames(stripJsComments(readText(file))));
    }
  }
  for (const file of files) {
    const raw = readText(file);
    const rawLines = raw.split('\n');
    const code = stripJsComments(raw);
    const names = realSleepHelperNames(code);
    for (const match of code.matchAll(/require\(\s*(['"])(\.[^'"]+)\1\s*\)/g)) {
      const target = resolveRequire(file, match[2]);
      for (const name of (target && helperNames.get(target)) || []) names.add(name);
    }
    const calls = [/(?<![\w$.])setTimeout\(\s*[^,()\n]+,\s*(\d[\d_]*)\s*\)/g];
    if (names.size) {
      calls.push(new RegExp(`(?<![\\w$.])(?:${[...names].join('|')})\\(\\s*(\\d[\\d_]*)\\s*[,)]`, 'g'));
    }
    const codeLines = code.split('\n');
    codeLines.forEach((line, index) => {
      for (const re of calls) {
        for (const match of line.matchAll(re)) {
          if (Number(match[1].replace(/_/g, '')) < REAL_SLEEP_MIN_MS) continue;
          if (REAL_TIME_MARK.test(rawLines[index]) || REAL_TIME_MARK.test(rawLines[index - 1] || '')) continue;
          errors.push(
            `${path.relative(rootDir, file)}:${index + 1}: real ${match[1]} ms sleep; tick a virtual clock (installClock) or add a "// real-time: <reason>" comment`
          );
        }
      }
    });
  }
  return {
    name: 'test-real-time-sleeps',
    ok: errors.length === 0,
    errors,
    summary: errors.length === 0
      ? `No wall-clock sleeps of ${REAL_SLEEP_MIN_MS} ms or more in ${files.length} test file(s) without a real-time: reason`
      : `${errors.length} wall-clock sleep(s) of ${REAL_SLEEP_MIN_MS} ms or more in tests/`,
  };
}

/**
 * Advisory only: which modules this branch grew most compared with main, counting top-level declarations
 * added. It never fails; it is a prompt to check that each grown module still has one concern
 * (docs/guides/module-structure.md).
 */
export function checkModuleGrowth(rootDir = DEFAULT_ROOT) {
  const result = (summary) => ({ name: 'module-growth', ok: true, skipped: !summary, errors: [], summary });
  let diff;
  try {
    const git = (...args) => execFileSync('git', args, {
        cwd: rootDir,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    const base = git('merge-base', 'HEAD', 'main').trim();
    diff = git('diff', '--unified=0', base, '--', 'src', 'extension');
  } catch {
    return result('');
  }
  const grown = new Map();
  let file = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) file = line.slice(6);
    else if (line.startsWith('+') && /^\+(?:export\s+)?(?:async\s+)?(?:function\b|class\b|const\b|let\b)|^\+ {2}(?:async\s+)?[A-Za-z_$][\w$]*\(.*\)\s*\{$/.test(line))
      grown.set(file, (grown.get(file) || 0) + 1);
    else if (line.startsWith('-') && !line.startsWith('--- ') && /^-(?:export\s+)?(?:async\s+)?(?:function\b|class\b|const\b|let\b)|^- {2}(?:async\s+)?[A-Za-z_$][\w$]*\(.*\)\s*\{$/.test(line))
      grown.set(file, (grown.get(file) || 0) - 1);
  }
  const top = [...grown].filter(([, added]) => added > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (!top.length) return result('No module gained top-level declarations on this branch');
  return result(
    `Most grown on this branch: ${top.map(([name, added]) => `${name} (+${added})`).join(', ')} — check each still has one concern`
  );
}

/**
 * Run all repository health checks.
 */
export function runAllChecks(rootDir = DEFAULT_ROOT, options = {}) {
  const results = [
    checkSettingsParity(rootDir),
    checkPrivacyParity(rootDir),
    checkFeatureMapIntegrity(rootDir, options),
    checkFeatureMapCoverage(rootDir),
    checkActivePlanProgress(rootDir, options),
    checkLegacyEndpoints(rootDir, options),
    checkTypeScriptSources(rootDir),
    checkTestLayout(rootDir),
    checkTestRealTimeSleeps(rootDir),
    checkModuleGrowth(rootDir),
  ];
  return {
    ok: results.every(r => r.ok),
    results,
  };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const strict = !args.has('--no-strict');
  const start = performance.now();
  const { ok, results } = runAllChecks(DEFAULT_ROOT, { strict });
  const elapsedMs = Math.round(performance.now() - start);

  for (const r of results) {
    const tag = !r.ok ? 'FAIL' : r.skipped ? 'SKIP' : r.name === 'module-growth' ? 'INFO' : 'PASS';
    console.log(`[${tag}] ${r.name}: ${r.summary}`);
    for (const err of r.errors) {
      console.error(`  - ${err}`);
    }
  }
  console.log(`Repo health check ${ok ? 'passed' : 'failed'} in ${elapsedMs}ms.`);
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
