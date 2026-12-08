# Repository Guidelines

Universal operating manual for all contributors and coding agents. Follow the user's current instructions first.

## Guardrails

- **Git & local build:** Inspect `git status` before editing; preserve unrelated changes; stage explicit paths only; use conventional commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`). Never push, publish, rewrite history, or discard changes without authorization. Keep `artifacts/reddit-chat-search/` as the stable unpacked testing folder and run `npm run package` or `npm run sync` after extension edits. The user's daily Brave (Profile 2) loads that folder unpacked, so a rebuild changes their running copy: tell them to reload it.
- **No retiring Reddit endpoints:** Never add `.json`, `.rss`, legacy `/api/*`, `oauth.reddit.com`, or `old.reddit.com` requests. Read from live DOM or native client state first, then first-party `/svc/shreddit/*` endpoints.
- **Credentials & data boundaries:** Keep credentials inside Reddit's page world and scope persistent data to the authenticated account. Sole user-approved exception: account switcher worker-only session cookies in `src/accounts/account-broker.ts` (never widen). Never label incomplete or failed loads as complete.
- **Read-only live testing:** Run live browser checks only via `node scripts/live/browser.mjs` (never type passwords, never bypass CAPTCHAs or 403s, never launch with `--password-store=basic` or `--use-mock-keychain`, no custom CDP).
- **Fixtures & diagnostics:** Commit synthetic fixtures only; put private live diagnostics and captures exclusively in ignored `artifacts/research/`.
- **Cohesive modules:** Put a new concern in its own module rather than growing the largest nearby file, and write new `src/` code as strict TypeScript (see `docs/guides/module-structure.md`). Split a module by moving code verbatim and proving it with `npm run check:split`; fix behaviour in separate commits.

## Follow-Up & Tracking ("Fix Now or Log It")

Before finishing any change, check downstream impact: living specs, active plan checkboxes, `PRIVACY.md`, `docs/FEATURE-MAP.md`, `demo/` mocks, and the local unpacked build.

- **Small & directly caused (<10 min):** Handle immediately in the same commit/turn.
- **Larger or out-of-scope follow-up:** Log a 1-line structured item in `docs/TODO.md` with `T-NNN`, `[area]`, *Files*, *Why/Origin*, and *Done when* (following the format in `docs/TODO.md`).
- **Multi-step work (3+ coordinated tasks):** Create a checklist plan in `docs/plans/active/<slug>.md` from `docs/templates/plan.md` and register it in `docs/plans/README.md`.
- **Progress sync:** When completing a plan or TODO item, flip `- [ ]` to `- [x]` and update `Progress: X / Y` in the same commit. When `X == Y`, move the plan to `docs/plans/archive/` and remove it from `docs/plans/README.md`.
- **Living specs (`docs/specs/*.md`):** Edit in place and bump `Updated:`; never append dated diaries.

## When to Read What

| Need | Read |
|---|---|
| Files, tests, and specs for any feature | `docs/FEATURE-MAP.md` |
| Rolling backlog & active plans | `docs/TODO.md`, `docs/plans/README.md` |
| Building or verifying an extension feature | `docs/guides/verify-loop.md` |
| Performance, memory, DOM, shadow DOM & scroll rules | `docs/guides/perf-and-memory.md` |
| Transitional states & lifecycle contract | `docs/guides/interaction-lifecycle-contract.md` |
| Signed-in live Playwright testing | `docs/guides/live-testing.md` |
| Versioning, Chrome & Firefox AMO releases | `docs/guides/release-process.md` |
| Contributor & local preview setup | `docs/guides/development.md` |
| Module cohesion, split patterns & strict TypeScript | `docs/guides/module-structure.md` |

## Standard Commands

- `npm run check` — fast repo-health, parity, feature-map, plan-progress, legacy-endpoint and TypeScript-source checks
- `npm run typecheck` — TypeScript checks, including the strict project in `tsconfig.strict.json`
- `npm run check:split` / `npm run check:types-only -- <base>` — prove a module split or a typing change left runtime code unchanged
- `npm run test:quiet` — all test layers (`tests/unit` pure Node, `tests/dom` jsdom, `tests/tooling` subprocess/repo tooling; `npm run test:unit` / `test:dom` / `test:tooling` for one layer, `npm run test:watch` to rebuild and rerun). Run one suite with `node --test tests/<layer>/<file>.test.cjs`. Tests load the built `extension/*.js`, not `src/`: run `npm run build` first after a source edit. See `docs/guides/development.md` for layers and virtual time (`installClock`; never sleep 50 ms+ on the real clock)
- `npm run package` — rebuild Chrome zip and `artifacts/reddit-chat-search/`
- `npm run sync` — rebuild both Chrome and Firefox unpacked folders
- `npm run verify:package` / `npm run verify:firefox` — verify package integrity & folder parity
- `npm run lint:firefox` — run Firefox AMO `web-ext` lint
