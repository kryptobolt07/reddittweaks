# Repository workflow

Follow the user's current instructions first.

- **Delegation is optional.** The main agent may do the work itself. Use subagents only for self-contained pieces that need little live back-and-forth (research, a logic module with unit tests, a read-only sweep), choose any capable model the current tool offers, and review their diffs before committing. No particular agent, provider or model (Codex included) is required.
- **Branch names** only need to be descriptive (for example `feat/…`, `fix/…`); a `codex/` prefix is not required.

For extension changes, Claude Code agents use the `verify-loop` skill (`.claude/skills/verify-loop/`): spec first, measure native Reddit as data before building, build with Reddit's own markup, unit, fixture and targeted read-only live checks, fix loop, and the main agent verifies its own work. When the user says the verify loop isn't needed, test efficiently and hand over for their testing instead. The `council` judging skill is archived and inactive (`.claude/skills-archived/`, with a README on switching back); use it only if the user asks for a council review.

## Git and commits

- Inspect `git status` before edits; preserve unrelated user changes.
- Make a baseline commit before a substantial new feature when needed, then commit small, coherent changes separately (storage, integration, interface, release).
- Use conventional commit subjects: `feat:`, `fix:`, `test:`, `docs:`, or `chore:`. Explain why a nontrivial change is needed in the commit body.
- Run the relevant tests before each implementation commit. Run the full test suite and package validation before a release commit. Record material limitations in the release notes.
- Inspect staged changes before committing. Use explicit paths to stage only the intended files. Never commit credentials, private chat data, research captures, generated artifacts, or dependencies.
- Follow the version policy below. Keep `artifacts/reddit-chat-search/` as the stable unpacked testing folder.
- Leave completed, validated work committed. Do not push, publish, rewrite history, or discard changes without authorization.

## Extension versions

- The user's explicit version instructions override this policy. Otherwise, apply it to the final validated bundle without asking for a separate version approval.
- Keep the same version for small cosmetic/text changes, documentation/tests, internal refactors, and follow-up corrections within the current unreleased bundle that do not materially change behavior. Commit these changes normally; do not bump for every commit.
- Bump PATCH for a meaningful user-visible bug fix, reliability correction, or performance improvement (for example, 0.4.0 to 0.4.1 for removing startup search blocking).
- Bump MINOR for a new user-facing feature or a substantial compatible expansion of behavior (for example, 0.4.x to 0.5.0 for a new search mode); reset PATCH to zero.
- Bump MAJOR for an incompatible release once at 1.x or later. Before 1.0, use a MINOR bump for breaking changes and document migration/recovery steps. Never bump a storage schema merely because the extension version changes.
- Choose the smallest justified increment once per completed release bundle. Explain the choice in release notes. A version decision is independent of the number of commits or edited lines.
- Treat `extension/manifest.json` as the extension version source of truth. Synchronize only current runtime/display version references, the current release notes, and packaging paths. Preserve historical version references and independent tooling/package versions.
- Make coherent implementation commits with relevant tests first. Then run the full suite and verify archive integrity and source/stable-folder byte equality before committing release metadata. Small edits may rebuild the same-version local export with updated validation; do not replace published release assets or tags without authorization.

## Performance, memory and transitions

Every new feature, edit, fix and audit starts from this list, not only from the settled happy path. Audits check existing code against the same list.

- **Zero idle, disabled and off-surface cost:** never attach `MutationObserver`s, `ResizeObserver`s, polling timers, window listeners, page-world hooks, or background fetches while a feature is disabled or on routes/surfaces where it does not apply (for example, chat work on non-chat pages or closed chat shells). Subscribe lazily when active, disconnect cleanly on disable, and keep service-worker-only scripts out of content-script `manifest.json` injection.
- **Coalesce startup IPC, permissions and storage:** read shared settings once per page through a cached bootstrap (not one `get-settings` round-trip per module); cache `chrome.storage.local` state in memory inside service-worker brokers and batch permission/storage checks instead of querying on every message, tab close or toggle.
- **Bound everything that grows** with the page, the session or user activity (maps, queues, caches, parked or hidden nodes). State the bound, why it fits the workload and what happens at it. Size and pace it against its producers and consumers so nothing is evicted before it is used. Keep entries small (an id or hash, not full text or nodes).
- **Hidden DOM still costs memory**, and hidden items take no space, so infinite scroll keeps loading behind a sparse filter. Plan for that growth.
- **Records kept to undo a change must not keep the page alive.** A map from elements to their original state (to restore on clear or opt-out) holds every element it ever touched; key it weakly (`WeakMap`, plus `WeakRef`s if it must be walked) so an element the page drops is freed.
- **Pace what you cause.** If hiding or reordering content makes the host page load more, its loader must wait for the reader as it would without the extension.
- **Release on teardown and reset handles:** disconnect observers, clear timers/listeners/popovers, cancel **and zero out** `requestAnimationFrame`/timer handles (never leave a cancelled frame id truthy across `suspend()`/`resume()`), and drop references to detached nodes when a view, route, suspend or setting ends.
- **Batch DOM reads before writes and avoid global recalcs:** never interleave layout reads (`getBoundingClientRect`, `getComputedStyle`, `scrollWidth`, `offsetHeight`) with DOM/style writes in loops, observers or unthrottled scroll handlers; prefer `IntersectionObserver` or rAF-throttled read→write passes. Never dispatch synthetic `window` `resize` events to nudge UI, share constructable `CSSStyleSheet`s via `adoptedStyleSheets` instead of injecting per-instance `<style>` tags into dozens of shadow roots, and avoid universal (`*`), attribute-prefix or `:has()` rules on hot document subtrees.
- **Never assume Reddit's markup shape or immediate hydration.** Re-measure wrappers and nesting before relying on them; one wrapper may hold many unrelated items, so judge each item. `connectedCallback` on Lit/custom elements runs before shadow content renders (`height === 0`), so wait for rendered layout before scrolling/highlighting and guard async reveals/navigation with generation counters that cancel on any new action or user scroll.
- **Per-change work is proportional to what changed:** handle added nodes only, cache immutable per-element facts in a `WeakMap`, never rescan the page or descend into nested subtrees (such as `#comment-children` or document-wide `div` scans) per mutation, and never rely solely on `requestAnimationFrame` to expire correctness-critical caches (rAF pauses in background tabs and pre-paint transitions).
- **Contain scroll and bound scroll targets:** every scrollable extension pane, menu, popover, suggestion list, date picker or sheet must set `overscroll-behavior: contain` (both axes) and consume boundary wheel events so scrolling one surface never moves an adjacent chat timeline or the host Reddit page. Never walk scroller lookup past its owning pane, fall back to unscoped `scrollIntoView()`, or wipe a scrolled list with `replaceChildren()` mid-scroll.
- **Events crossing shadow DOM** are retargeted; use `event.composedPath()`, cover every input path (pointer, touch, keyboard shortcuts), and prefer a robust proof over a single fragile signal. Global shortcuts (such as `/`) must ignore modified keys (`Ctrl`/`Meta`/`Alt`) and bail out inside any editable input or `contenteditable` composer (including `""`, `plaintext-only`, and child nodes). `Escape` peels one overlay layer at a time and returns focus to its trigger; never call `getBoundingClientRect()` on a `ShadowRoot` (`offsetParent` can be `null`).
- **Isolate accounts and tabs strictly:** on account switch or sign-out, reset *all* UI instances (including suspended/minimized views), scope storage listeners, cache clears and IndexedDB operations by active owner/epoch (handling `onversionchange`/`onblocked`), and release cross-tab leases on `pagehide`/tab removal. Compute completeness globally across all eligible items/rooms, and verify sender/ownership before applying edits or attributing identities.
- **Check memory** over long sessions and repeated transitions with cheap counters (node count, JS heap, collection sizes); growth must level off. No heavy diagnostics (heap snapshots, bursts of page loads) on the user's live tabs; ask first.
- **Transitional states are part of the feature:** loading, partially loaded, empty, error, change mid-load, Back/Forward, reload, suspend/minimize/resume and account change (`docs/interaction-lifecycle-contract.md`).
- **Specs stay current.** A new feature starts with its spec in `docs/`. After any edit to a feature, update its spec (parity, limits, transitions, measured numbers, date) in the same commit as the implementation.

## Live testing

- **Signed-in Playwright only:** `node scripts/live/browser.mjs run <probe.mjs> [--url …] [--phone]` (or `open`). It launches Chrome Dev on the repo's signed-in `.chrome-dev-profile/` with Playwright's `launchPersistentContext`, headed on a private Xvfb display (`:97`), and loads `artifacts/reddit-chat-search/` fresh each launch. Run `npm run package` first. For a true Extension-OFF baseline on that profile, disable the extension in `chrome://extensions/` (and re-enable afterwards); `--no-load` skips loading a fresh folder but does not disable a persisted unpacked extension.
- **No CDP of our own:** no `--remote-debugging-port`, no `connectOverCDP`, no CDP sessions for emulation or probing. The one exception is `Extensions.loadUnpacked` over Playwright's own pipe, because Chrome 137+ ignores `--load-extension`. Phone mode is Playwright's context options (viewport, `isMobile`, `hasTouch`, Android user agent); input is Playwright's mouse, touch and keyboard.
- **Keep the keyring:** never launch the profile with `--password-store=basic` or `--use-mock-keychain` (Playwright defaults the launcher already drops). They can't read the profile's encrypted cookies, so Reddit signs it out.
- **Signing in** is the user's job: `node scripts/live/browser.mjs open --headed-desktop --url https://www.reddit.com/login` opens the profile on their desktop. Agents never type passwords.
- Live checks are read-only. Never get past "Prove your humanity" or 403 pages. About 40 page loads in 30 minutes gets HTTP 429, so space loads out and reuse the page. One launch at a time (the profile is locked).
- Offline checks: `npm test` (jsdom) and Playwright pages against `npm run preview` (`demo/`, `demo/tweaks/`). The older CDP relay tools in `scripts/live/` (`relay.mjs`, `cdp.mjs`, `probe-*.mjs`, `fixture-browser.mjs`) are retired for live Reddit; use them only if the user asks.
- Probes, captures and screenshots go in ignored `artifacts/research/verify/<slug>/` and `artifacts/research/shots/`.

## Extension constraints

- Support full-screen, floating, and minimized Reddit chat.
- Reuse Reddit's authenticated native client and events; no second sync loop and no visible background scrolling.
- **Avoid deprecated and retiring Reddit endpoints:** never add new dependencies on legacy `.json` URLs (`/*.json`, `/search.json`, `/user/…/about.json`, `/comments/….json`, `/api/info.json`, `/api/me.json`), `.rss` feeds (retired Nov 2026), public Data API / `oauth.reddit.com` / legacy `/api/*` routes (unauthenticated `.json` blocked May 2026; public Data API closing Jan–Mar 2027), or `old.reddit.com` scraping (access-gated). Read from the live DOM or native client state first, then use the first-party `/svc/shreddit/*` partials/endpoints that native Shreddit itself calls (verify live via Network/DOM). When touching existing code that still calls a legacy `.json` or `/api/*` endpoint, migrate it to DOM or `/svc/shreddit/*` where possible; if no first-party replacement exists yet, guard `403`/`410` explicitly with a native fallback and record the sunset risk in the feature spec.
- Keep credentials inside Reddit's page world. Scope persistent data to the authenticated account.
  - Exception (user-approved 2026-11-17): the account switcher (`extension/account-broker.js`, `docs/account-switcher-spec.md`) stores each saved account's five Reddit session cookies in worker-only extension storage, via the `cookies` permission. Cookie values never reach pages or the popup; it never calls Reddit's Log Out; removing an account deletes its snapshot. Do not widen this to other cookies or data.
- Distinguish cached/searchable data from verified history completeness. Never label incomplete or failed loads as complete.
- Use synthetic fixtures for committed tests/screenshots. Put private live diagnostics only in ignored `artifacts/research/`.
