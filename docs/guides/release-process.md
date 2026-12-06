# Versioning, Packaging & Release Process

Canonical release policy and Chromium + Firefox AMO build/verification runbook for Reddit Tweaks.

---

## 1. Version Policy

- **Source of truth:** `extension/manifest.json` (`version` and `version_name`). User explicit version instructions override the rules below; otherwise apply the smallest justified increment once per completed release bundle (independent of commit count or diff size) and explain the choice in `CHANGELOG.md`.
- **Keep same version:** small cosmetic/text edits, docs/tests, internal refactors, or unreleased follow-up fixes that do not materially alter behavior. Do not bump for every commit.
- **PATCH (`0.x.Y`):** meaningful user-visible bug fix, reliability correction, or performance improvement.
- **MINOR (`0.X.0`):** new user-facing feature or substantial compatible expansion (resets PATCH to `0`). Before `1.0`, breaking changes also use MINOR with documented migration/recovery steps.
- **MAJOR (`X.0.0`, once >= `1.0`):** incompatible release.
- **Storage schemas:** never bump an IndexedDB or storage schema merely because the extension version changed.
- **Synchronize only current references:** `extension/manifest.json`, current runtime/display version references (if any), top `CHANGELOG.md` section (`# <version>` or `# <version> preview`), and packaging outputs. Preserve historical version numbers and independent tooling versions (`package.json`).

---

## 2. Build Targets & Artifacts

All packaging is reproducible and allowlisted via `scripts/package.py` (Python standard library only):

| Target | Commands | Outputs |
|---|---|---|
| **Chromium** (Chrome, Edge, Brave, Opera, Vivaldi) | `npm run package`<br>`npm run verify:package` | `artifacts/reddit-chat-search/` *(stable unpacked testing folder — keep this path so local browser extension ID & storage persist)*<br>`artifacts/reddit-tweaks-v<ver>.zip` (+ `artifacts/reddit-tweaks.zip` compatibility alias) |
| **Firefox** (140+ desktop, AMO) | `npm run package:firefox`<br>`npm run verify:firefox`<br>`npm run lint:firefox` | `artifacts/reddit-tweaks-firefox/` *(unpacked)*<br>`artifacts/reddit-tweaks-firefox-v<ver>.zip` *(AMO Upload Version)*<br>`artifacts/reddit-tweaks-firefox-v<ver>-unsigned.xpi` *(test export)*<br>`artifacts/reddit-tweaks-firefox-source-v<ver>.zip` *(AMO source archive with `extension/`, `scripts/package.py`, `BUILDING.md`)* |
| **Both unpacked folders** | `npm run sync` | Refreshes Chromium + Firefox unpacked builds in one step after `extension/` edits. |

### Firefox Build Contract Summary

- Generated from the same allowlisted `extension/` sources; Chromium's `extension/manifest.json` and `artifacts/reddit-chat-search/` remain unchanged.
- Uses an MV3 event background script (inlining local `importScripts` dependencies statically in execution order — never `fetch`/`eval`), stable Gecko ID `reddit-tweaks@kryptobolt07`, and Firefox built-in data-transmission declarations.
- `npm run lint:firefox` runs `web-ext lint --warnings-as-errors` (0 errors, 0 warnings, 0 notices; safe DOM construction only, no dynamic `innerHTML`).
- Firefox lacks `credentialless` iframes; anonymous/signed-out browser checks fail closed rather than substituting signed-in reads (see `docs/specs/firefox-build-spec.md`).

---

## 3. Pre-Release Checklist

1. Land coherent implementation commits with targeted tests and in-place spec updates first.
2. Check `CHANGELOG.md`: add the `# <version> preview` (or `# <version>`) section summarizing changes, version rationale, what was measured live, and material limitations.
   - `scripts/verify-package.py` requires an exact `# <version>` or `# <version> preview` heading with non-empty notes in root `CHANGELOG.md`.
   - Historical releases prior to `0.65.0` live in `docs/archive/CHANGELOG-0.1-to-0.64.md`.
3. Prune completed `[x]` items from `docs/TODO.md` if >15 have accumulated, and ensure finished plans are moved to `docs/plans/archive/`.
4. Run full verification:
   ```bash
   npm run check
   npm run test:quiet
   npm run package && npm run verify:package
   npm run package:firefox && npm run verify:firefox && npm run lint:firefox
   ```
   `verify-package.py` verifies ZIP integrity (`zipfile.testzip`), exact allowlisted membership, byte-for-byte equality across `extension/`, unpacked folders, and ZIP entries, and `CHANGELOG.md` presence.
5. Optionally write `artifacts/validation-v<version>/validation.json` from `docs/templates/validation.json` (git-ignored) capturing test totals, SHA-256, and live measurements.
6. Commit release metadata cleanly. Never replace published release assets/tags or push/publish without explicit user authorization.

---

## 4. GitHub Actions CI & Tag Releases

- **Build workflow (`.github/workflows/build.yml`):** runs on branch pushes, PRs, and manual dispatch (and is reused by release). Installs locked deps, parses all shipped JS (`node --check`), runs `npm run check`, runs `npm test`, packages and verifies both Chromium and Firefox targets (including AMO source ZIP and `web-ext lint`), and uploads artifacts. Read-only permissions; third-party actions pinned by commit SHA.
- **Release workflow (`.github/workflows/release.yml`):** runs only on pushed `v*` tags (`v<version>` must match `extension/manifest.json` and `CHANGELOG.md`). Reuses the validated build, checks every SHA-256 checksum, and creates a GitHub release (prerelease when `version_name` contains `preview`) attaching Chromium ZIP, Firefox ZIP / unsigned XPI, Firefox AMO source ZIP, and checksums. Existing releases/assets are never overwritten; Chrome Web Store and AMO uploads remain manual.
