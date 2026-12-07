#!/usr/bin/env node
// @ts-check
/**
 * Prepare extension version metadata and CHANGELOG.md for a preview (default) or stable release.
 *
 * Zero external dependencies.
 *
 * Usage:
 *   node scripts/prepare-release.mjs <version> [--preview | --stable] [--root <dir>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_ROOT = path.resolve(__dirname, '..');
export const DEFAULT_CHANNEL = 'preview';
export const VALID_CHANNELS = Object.freeze(['preview', 'stable']);
export const SEMVER_RE = /^\d+\.\d+\.\d+$/;

const CHANGELOG_PLACEHOLDER =
  '- **TODO.** Summarize user-facing changes, version increment rationale, and verification results.';

export function validateVersion(version) {
  if (typeof version !== 'string' || !SEMVER_RE.test(version)) {
    throw new Error(`Invalid version "${version}": expected MAJOR.MINOR.PATCH (e.g. 0.72.7)`);
  }
  return version;
}

export function validateChannel(channel) {
  if (!VALID_CHANNELS.includes(channel)) {
    throw new Error(`Invalid channel "${channel}": expected one of ${VALID_CHANNELS.join(', ')}`);
  }
  return channel;
}

export function formatReleaseMetadata(version, channel = DEFAULT_CHANNEL) {
  validateVersion(version);
  validateChannel(channel);
  const prerelease = channel === 'preview';
  return {
    version,
    channel,
    prerelease,
    versionName: prerelease ? `${version} preview` : null,
    changelogHeading: prerelease ? `${version} preview` : version,
    releaseTitle: prerelease ? `Reddit Tweaks ${version} preview` : `Reddit Tweaks ${version}`
  };
}

function detectEol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

/**
 * Update extension/manifest.json text in place while preserving existing formatting and key order.
 */
export function updateManifestText(rawText, version, channel = DEFAULT_CHANNEL) {
  const meta = formatReleaseMetadata(version, channel);
  const eol = detectEol(rawText);

  let parsedOriginal;
  try {
    parsedOriginal = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Invalid JSON in extension/manifest.json: ${err.message}`);
  }
  if (!parsedOriginal || typeof parsedOriginal !== 'object' || Array.isArray(parsedOriginal)) {
    throw new Error('extension/manifest.json must contain a JSON object');
  }

  let updated = rawText;

  // 1. Update "version" in place.
  const versionRe = /^([ \t]*"version"[ \t]*:[ \t]*)"(?:\\.|[^"\\])*"/m;
  if (!versionRe.test(updated)) {
    // Fallback for single-line or unusual JSON formatting.
    const next = { ...parsedOriginal, version: meta.version };
    if (meta.versionName === null) delete next.version_name;
    else next.version_name = meta.versionName;
    return `${JSON.stringify(next, null, 2)}${eol}`;
  }
  updated = updated.replace(versionRe, `$1"${meta.version}"`);

  // 2. Set or remove "version_name" while preserving surrounding lines and commas.
  const versionNameLineRe =
    /^([ \t]*)"version_name"[ \t]*:[ \t]*(?:"(?:\\.|[^"\\])*"|[^,\r\n}]+?)([ \t]*)(,?)([ \t]*)$/m;

  if (meta.versionName !== null) {
    if (versionNameLineRe.test(updated)) {
      updated = updated.replace(
        versionNameLineRe,
        `$1"version_name": "${meta.versionName}"$2$3$4`
      );
    } else {
      const versionFullLineRe = /^([ \t]*"version"[ \t]*:[ \t]*"[^"]*")([ \t]*)(,?)([ \t]*)$/m;
      updated = updated.replace(versionFullLineRe, (_, prefix, ws, comma, trailing) => {
        const indentMatch = prefix.match(/^([ \t]*)/);
        const indent = indentMatch ? indentMatch[1] : '  ';
        if (comma) {
          return `${prefix}${ws},${trailing}${eol}${indent}"version_name": "${meta.versionName}",`;
        }
        return `${prefix},${eol}${indent}"version_name": "${meta.versionName}"`;
      });
    }
  } else if (versionNameLineRe.test(updated)) {
    const lines = updated.split(/\r?\n/);
    const idx = lines.findIndex((line) => versionNameLineRe.test(line));
    if (idx !== -1) {
      const hasComma = versionNameLineRe.exec(lines[idx])[3] === ',';
      lines.splice(idx, 1);
      if (!hasComma) {
        for (let prev = idx - 1; prev >= 0; prev -= 1) {
          if (lines[prev].trim() === '') continue;
          lines[prev] = lines[prev].replace(/,([ \t]*)$/, '$1');
          break;
        }
      }
      updated = lines.join(eol);
    }
  }

  let parsedUpdated;
  try {
    parsedUpdated = JSON.parse(updated);
  } catch (err) {
    throw new Error(`Failed to produce valid manifest.json: ${err.message}`);
  }
  if (parsedUpdated.version !== meta.version) {
    throw new Error(`Manifest version update check failed: got ${parsedUpdated.version}`);
  }
  if (meta.versionName !== null && parsedUpdated.version_name !== meta.versionName) {
    throw new Error(`Manifest version_name update check failed: got ${parsedUpdated.version_name}`);
  }
  if (meta.versionName === null && Object.hasOwn(parsedUpdated, 'version_name')) {
    throw new Error('Manifest version_name was not removed for stable release');
  }
  return updated;
}

/**
 * Update the data-rcs-version runtime stamp in src/chat/content/control.ts.
 */
export function updateContentVersionStamp(contentText, version) {
  validateVersion(version);
  const stampRe = /(setAttribute\(\s*(['"])data-rcs-version\2\s*,\s*(['"]))([^'"]+)(\3\s*\))/g;
  let count = 0;
  const updated = contentText.replace(stampRe, (_, prefix, _q1, _q2, _oldVer, suffix) => {
    count += 1;
    return `${prefix}${version}${suffix}`;
  });
  if (count === 0) {
    throw new Error('Could not find data-rcs-version stamp in src/chat/content/control.ts');
  }
  return updated;
}

/**
 * Ensure root CHANGELOG.md has the exact matching top heading for the version and channel.
 * - Unchanged if the top heading already matches `# <version> preview` (preview) or `# <version>` (stable).
 * - Converts the top heading in place when switching channels for the same version (e.g. preview -> stable).
 * - Prepends a scaffold section with a placeholder bullet otherwise.
 */
export function updateChangelogText(changelogText, version, channel = DEFAULT_CHANNEL) {
  const meta = formatReleaseMetadata(version, channel);
  const eol = detectEol(changelogText || '\n');
  const oppositeHeading = channel === 'preview' ? version : `${version} preview`;
  const headingMatch = /^# (.+?)[ \t]*$/m.exec(changelogText);

  if (headingMatch) {
    const currentHeading = headingMatch[1];
    if (currentHeading === meta.changelogHeading) {
      return { text: changelogText, action: 'unchanged' };
    }
    if (currentHeading === oppositeHeading) {
      const start = headingMatch.index;
      const end = start + headingMatch[0].length;
      const converted =
        changelogText.slice(0, start) + `# ${meta.changelogHeading}` + changelogText.slice(end);
      return { text: converted, action: 'converted' };
    }
  }

  const trimmedExisting = changelogText.replace(/^(?:[ \t]*\r?\n)+/, '');
  const scaffold = `# ${meta.changelogHeading}${eol}${eol}${CHANGELOG_PLACEHOLDER}${eol}`;
  const text = trimmedExisting ? `${scaffold}${eol}${trimmedExisting}` : scaffold;
  return { text, action: 'prepended' };
}

/**
 * Apply release metadata changes to extension/manifest.json, src/chat/content/control.ts, and CHANGELOG.md.
 */
export function prepareRelease({ version, channel = DEFAULT_CHANNEL, root = DEFAULT_ROOT }) {
  const meta = formatReleaseMetadata(version, channel);
  const resolvedRoot = path.resolve(root);
  const manifestPath = path.join(resolvedRoot, 'extension', 'manifest.json');
  const contentPath = path.join(resolvedRoot, 'src', 'chat', 'content', 'control.ts');
  const changelogPath = path.join(resolvedRoot, 'CHANGELOG.md');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing manifest file: ${manifestPath}`);
  }
  if (!fs.existsSync(contentPath)) {
    throw new Error(`Missing content script: ${contentPath}`);
  }

  const manifestRaw = fs.readFileSync(manifestPath, 'utf8');
  const manifestNext = updateManifestText(manifestRaw, meta.version, meta.channel);

  const contentRaw = fs.readFileSync(contentPath, 'utf8');
  const contentNext = updateContentVersionStamp(contentRaw, meta.version);

  const changelogRaw = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf8') : '';
  const changelogResult = updateChangelogText(changelogRaw, meta.version, meta.channel);

  fs.writeFileSync(manifestPath, manifestNext, 'utf8');
  fs.writeFileSync(contentPath, contentNext, 'utf8');
  fs.writeFileSync(changelogPath, changelogResult.text, 'utf8');

  return {
    ...meta,
    root: resolvedRoot,
    changelogAction: changelogResult.action
  };
}

export function parseArgs(argv) {
  let version = null;
  let channel = null;
  let root = DEFAULT_ROOT;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--preview') {
      if (channel && channel !== 'preview') {
        throw new Error('Cannot pass both --preview and --stable');
      }
      channel = 'preview';
    } else if (arg === '--stable') {
      if (channel && channel !== 'stable') {
        throw new Error('Cannot pass both --preview and --stable');
      }
      channel = 'stable';
    } else if (arg === '--root') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --root');
      }
      root = argv[++i];
    } else if (arg.startsWith('--root=')) {
      root = arg.slice('--root='.length);
      if (!root) {
        throw new Error('Missing value for --root');
      }
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      if (version !== null) {
        throw new Error(`Unexpected extra argument: ${arg}`);
      }
      version = arg;
    }
  }

  return {
    version,
    channel: channel || DEFAULT_CHANNEL,
    root,
    help
  };
}

function usage() {
  return [
    'Usage: node scripts/prepare-release.mjs <version> [--preview | --stable] [--root <dir>]',
    '',
    'Options:',
    '  --preview      Prepare a pre-release / preview build (default)',
    '  --stable       Prepare a normal / stable release build (opt-in)',
    '  --root <dir>   Repository root directory (defaults to this repository)',
    '  -h, --help     Show this help message'
  ].join('\n');
}

function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}\n\n${usage()}`);
    process.exit(1);
  }

  if (parsed.help) {
    console.log(usage());
    process.exit(0);
  }

  if (!parsed.version) {
    console.error(`Error: Missing required <version> argument.\n\n${usage()}`);
    process.exit(1);
  }

  try {
    const result = prepareRelease(parsed);
    const versionNameDesc = result.versionName ?? '(omitted)';
    console.log(
      `Prepared ${result.channel} release ${result.version} ` +
        `(version_name=${versionNameDesc}, CHANGELOG="# ${result.changelogHeading}" [${result.changelogAction}], ` +
        `title="${result.releaseTitle}")`
    );
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
