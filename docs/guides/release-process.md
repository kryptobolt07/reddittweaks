# Versioning, Packaging & Release Process

Canonical release policy, Preview (default) vs Normal/Stable channels, and Chromium + Firefox AMO build/verification runbook for Reddit Tweaks.

---

## 1. Version Policy

- **Source of truth:** `extension/manifest.json` (`version` and `version_name`). User explicit version instructions override the rules below; otherwise apply the smallest justified increment once per completed release bundle (independent of commit count or diff size) and explain the choice in `CHANGELOG.md`.
- **Keep same version:** small cosmetic/text edits, docs/tests, internal refactors, or unreleased follow-up fixes that do not materially alter behavior. Do not bump for every commit.
- **PATCH (`0.x.Y`):** meaningful user-visible bug fix, reliability correction, or performance improvement.
- **MINOR (`0.X.0`):** new user-facing feature or substantial compatible expansion (resets PATCH to `0`). Before `1.0`, breaking changes also use MINOR with documented migration/recovery steps.
- **MAJOR (`X.0.0`, once >= `1.0`):** incompatible release.
- **Storage schemas:** never bump an IndexedDB or storage schema merely because the extension version changed.
- **Synchronize only current references:** `extension/manifest.json`, `src/chat/content/control.ts` (`data-rcs-version`), top `CHANGELOG.md` section (`# <version> preview` or `# <version>`), and packaging outputs. Preserve historical version numbers and independent tooling versions (`package.json`).

---

## 2. Release Channels (Preview Default vs Normal/Stable Opt-In)

All releases default to **Pre-Release (`preview`)** unless you explicitly opt in to **Normal (`stable`)**. `scripts/verify-package.py` enforces strict channel parity across `extension/manifest.json`, `CHANGELOG.md`, and GitHub Release metadata so a preview build can never accidentally ship as `--latest`.

| Channel | Default? | `extension/manifest.json` | `CHANGELOG.md` heading | GitHub Release title | `gh release create` flags |
|---|---|---|---|---|---|
| **Preview** (`preview`) | **Yes (default)** | `"version": "X.Y.Z"`<br>`"version_name": "X.Y.Z preview"` | `# X.Y.Z preview` | `Reddit Tweaks X.Y.Z preview` | `--prerelease --latest=false` |
| **Normal / Stable** (`stable`) | Explicit opt-in | `"version": "X.Y.Z"`<br>`version_name` omitted *(or `"X.Y.Z"`)* | `# X.Y.Z` | `Reddit Tweaks X.Y.Z` | `--latest` |

### Preparing or Promoting a Release

Use `scripts/prepare-release.mjs` (or its `package.json` aliases) to update `extension/manifest.json`, `src/chat/content/control.ts` (`data-rcs-version`), and `CHANGELOG.md` together while preserving manifest formatting:

- **Prepare a Preview (Pre-Release) — default:**
  ```bash
  npm run release:preview -- 0.72.7
  # equivalent (defaults to preview when no channel flag is passed):
  node scripts/prepare-release.mjs 0.72.7
  ```
  Sets `"version": "0.72.7"`, `"version_name": "0.72.7 preview"`, stamps `data-rcs-version`, and prepends a `# 0.72.7 preview` scaffold to `CHANGELOG.md` if missing.

- **Prepare a Normal (Stable) Release — explicit opt-in:**
  ```bash
  npm run release:stable -- 0.72.7
  # equivalent:
  node scripts/prepare-release.mjs 0.72.7 --stable
  ```
  Sets `"version": "0.72.7"`, removes `"version_name"`, stamps `data-rcs-version`, and ensures a `# 0.72.7` heading in `CHANGELOG.md`.

- **Promote an existing Preview release to Stable:**
  ```bash
  npm run release:stable -- 0.72.6
  ```
  Removes `"version_name"` and converts the top `# 0.72.6 preview` heading in `CHANGELOG.md` to `# 0.72.6` in place while preserving all written release notes.

---

## 3. Build Targets & Artifacts

The npm packaging scripts build with pinned esbuild, then package allowlisted assets with the Python standard library.

| Target | Commands | Outputs |
|---|---|---|
| **Chromium** (Chrome, Edge, Brave, Opera, Vivaldi) | `npm run package`<br>`npm run verify:package` | `artifacts/reddit-chat-search/` *(stable unpacked testing folder — keep this path so local browser extension ID & storage persist)*<br>`artifacts/reddit-tweaks-v<ver>.zip` (+ `artifacts/reddit-tweaks.zip` compatibility alias) |
| **Firefox** (140+ desktop, AMO) | `npm run package:firefox`<br>`npm run verify:firefox`<br>`npm run lint:firefox` | `artifacts/reddit-tweaks-firefox/` *(unpacked)*<br>`artifacts/reddit-tweaks-firefox-v<ver>.zip` *(AMO Upload Version)*<br>`artifacts/reddit-tweaks-firefox-v<ver>-unsigned.xpi` *(test export)*<br>`artifacts/reddit-tweaks-firefox-source-v<ver>.zip` *(AMO source archive with source modules, assets, the npm lockfile, and `BUILDING.md`)* |
| **Both unpacked folders** | `npm run sync` | Refreshes Chromium + Firefox unpacked builds in one step after `extension/` edits. |

### Firefox Build Contract Summary

- Generated from the same allowlisted `extension/` sources; Chromium's `extension/manifest.json` and `artifacts/reddit-chat-search/` remain unchanged.
- Uses an MV3 event background script (inlining local `importScripts` dependencies statically in execution order — never `fetch`/`eval`), stable Gecko ID `reddit-tweaks@kryptobolt07`, and Firefox built-in data-transmission declarations.
- `npm run lint:firefox` runs `web-ext lint --warnings-as-errors` (0 errors, 0 warnings, 0 notices; safe DOM construction only, no dynamic `innerHTML`).
- Firefox lacks `credentialless` iframes; anonymous/signed-out browser checks fail closed rather than substituting signed-in reads (see `docs/specs/firefox-build-spec.md`).

---

## 4. Pre-Release Checklist

1. Land coherent implementation commits with targeted tests and in-place spec updates first.
2. Prepare the target version and channel (`npm run release:preview -- <version>` by default, or `npm run release:stable -- <version>` when cutting a normal release) and fill in the `CHANGELOG.md` section summarizing changes, version rationale, what was measured live, and material limitations.
   - `scripts/verify-package.py` strictly checks channel classification from `extension/manifest.json`, rejects invalid `version_name` values, and requires an exact matching `# <version> preview` (preview) or `# <version>` (stable) heading with non-empty notes in root `CHANGELOG.md`.
   - Pass `--channel preview` or `--channel stable` to `scripts/verify-package.py` to assert the intended channel explicitly.
   - Historical releases prior to `0.65.0` live in `docs/archive/CHANGELOG-0.1-to-0.64.md`.
3. Prune completed `[x]` items from `docs/TODO.md` if >15 have accumulated, and ensure finished plans are moved to `docs/plans/archive/`.
4. Run full verification:
   ```bash
   npm run check
   npm run format:check
   npm run lint
   npm run test:quiet
   npm run package && npm run verify:package
   npm run package:firefox && npm run verify:firefox && npm run lint:firefox
   ```
   `verify-package.py` verifies ZIP integrity (`zipfile.testzip`), exact allowlisted membership, byte-for-byte equality across `extension/`, unpacked folders, and ZIP entries, strict channel/heading parity, and emits `version`, `prerelease`, `channel`, and `release_title` when `--github-output` is given.
5. Optionally write `artifacts/validation-v<version>/validation.json` from `docs/templates/validation.json` (git-ignored) capturing test totals, SHA-256, and live measurements.
6. Commit release metadata cleanly. Never replace published release assets/tags or push/publish without explicit user authorization.

---

## 5. GitHub Actions CI & Publishing Releases

- **Build workflow (`.github/workflows/build.yml`):** runs on branch pushes, PRs, manual dispatch, and `workflow_call` from `release.yml`. Installs locked deps, parses all shipped JS (`node --check`), runs `npm run check`, `npm run lint`, `npm run format:check`, and `npm test`, packages and verifies both Chromium and Firefox targets (including optional `--tag` / `--channel` checks, AMO source ZIP, and `web-ext lint`), exports `version`, `prerelease`, `channel`, and `release_title` outputs, and uploads artifacts. Read-only permissions; third-party actions pinned by commit SHA.
- **Release workflow (`.github/workflows/release.yml`):** supports two trigger modes:
  1. **Tag push (`push: tags: ['v*']`):** builds and publishes the tagged commit in whatever channel `extension/manifest.json` + `CHANGELOG.md` specify (`preview` by default).
  2. **Manual dispatch (`workflow_dispatch`):** accepts required `tag` (e.g. `v0.72.6`) and `channel` (`preview` default, or `stable`). Checks out `refs/tags/<tag>` and validates that the tag's `manifest.json` and `CHANGELOG.md` match the requested `channel`, refusing to publish if a preview build is dispatched as `stable`.
- In both modes, `publish` re-verifies tag/channel/title consistency and every SHA-256 checksum, then runs `gh release create` with `--prerelease --latest=false` for `preview` releases or `--latest` for `stable` releases, titled `Reddit Tweaks <version> preview` or `Reddit Tweaks <version>`, attaching Chromium ZIP, Firefox ZIP / unsigned XPI, Firefox AMO source ZIP, listing icon, Firefox lint log, and checksums. Existing releases/assets are never overwritten; Chrome Web Store and AMO uploads remain manual.
- **Checking from a local checkout:** the GitHub CLI (`gh`) is available and signed in. Use it only for GitHub remotes; for a remote on another provider, use plain `git` (for example `git ls-remote --tags <remote>`). Before choosing a version, list what is already published with `gh release list --limit 5` and `git ls-remote --tags origin`, because a published tag or release is never replaced. After pushing `main`, wait for its build with `gh run list --branch main --limit 1` and `gh run watch <run-id> --exit-status`, and push the `v<version>` tag only once it passes. Then watch the Release run the same way and check the result with `gh release view v<version>`. Its assets should be both browser ZIPs, the XPI, the Firefox source ZIP and the checksums, and the ZIP checksums should match the local `verify:package` output.
