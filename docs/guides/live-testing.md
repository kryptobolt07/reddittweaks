# Live & Fixture Browser Testing

Canonical rules and commands for Playwright fixture checks (L2) and signed-in read-only Reddit live checks (L3).

---

## Core Rules

- **Signed-in Playwright only:** all live Reddit checks run through `node scripts/live/browser.mjs` (`run <probe.mjs>` or `open`). It launches Chrome Dev (`/usr/bin/google-chrome-unstable`) on the git-ignored signed-in profile `.chrome-dev-profile/` using `launchPersistentContext`, headed on private Xvfb display `:97`, and loads `artifacts/reddit-chat-search/` fresh on every launch.
- **No custom CDP:** never pass `--remote-debugging-port`, never call `connectOverCDP`, and never open CDP sessions for emulation or probing. The single internal exception is the launcher's `Extensions.loadUnpacked` call over Playwright's own `--remote-debugging-pipe` (required because branded Chrome 137+ ignores `--load-extension`). The other exception is user-driven recording in the user's own browser (below). It needs the user's yes: either the user asks for it, or the agent proposes it because the user doing the actions would help.
- **Keep the OS keyring:** never launch `.chrome-dev-profile/` with `--password-store=basic` or `--use-mock-keychain` (which the launcher already strips from Playwright defaults); they cannot decrypt profile cookies and will sign Reddit out.
- **Signing in is the user's job:** if `(await context.cookies('https://www.reddit.com')).some(c => c.name === 'reddit_session')` is `false`, report it and instruct the user to run:
  ```bash
  node scripts/live/browser.mjs open --headed-desktop --url https://www.reddit.com/login
  ```
  Agents never type credentials.
- **Strictly read-only & rate-limited:** never vote, join, post, comment, save, report, or change Reddit account settings. Never attempt to bypass "Prove your humanity" CAPTCHAs or 403 pages. Space loads out and reuse one page (~40 page loads in 30 minutes triggers HTTP 429). Run only one launch at a time (`.chrome-dev-profile/` is locked).
- **True Extension-OFF baseline:** `.chrome-dev-profile/Default/Preferences` persists the unpacked extension across runs, so `--no-load` skips loading a fresh folder but does **not** disable the persisted extension. For a true Extension-OFF baseline, disable **Reddit Tweaks** in `chrome://extensions/` and re-enable it in `finally`.
- **Foreground tabs only:** background tabs are throttled by Chrome; always probe in the launcher's foreground page.

---

## Test Levels & Commands

| Level | Command | Notes |
|---|---|---|
| **L0 / L1 (Static & Unit)** | `node --check <file>` · `npm run check` · `npm run test:quiet` | JSDOM + fake-indexeddb, synthetic data only. |
| **L2 (Local Fixtures)** | `npm run preview` (background), then `node scripts/live/browser.mjs run <probe.mjs> --no-load --url http://127.0.0.1:8765/demo/` | Synthetic chat fixture (`/demo/`: full, floating, dark) and profile/popup fixture (`/demo/tweaks/`). A throwaway `chromium.launch({ executablePath: '/usr/bin/google-chrome-unstable' })` also works for offline fixtures. |
| **L3 (Live Reddit, Read-Only)** | `npm run package && node scripts/live/browser.mjs run <probe.mjs> --url <reddit-url> [--phone]` | Uses signed-in `.chrome-dev-profile/` on Xvfb `:97` with fresh build from `artifacts/reddit-chat-search/`. |
| **Persistent Brave Memory Probe** | `node scripts/live/brave-memory.mjs` | Optional memory telemetry script for long feed retention measurements (see `docs/archive/brave-memory-probe.md`). |

---

## Writing a Probe

Place scratch probes, captures, timelines, and screenshots in git-ignored `artifacts/research/verify/<slug>/` and `artifacts/research/shots/` (never commit them).

```js
// artifacts/research/verify/<slug>/probe.mjs
export default async ({ page, context, extensionId, args }) => {
  await page.waitForTimeout(4000); // after --url finishes loading
  return page.evaluate(() => ({ /* structured measurements */ }));
};
```

### Useful Patterns

- **Phone emulation:** pass `--phone` for `412×915`, DPR `2.625`, `isMobile: true`, `hasTouch: true`, and an Android user agent. Reddit serves mobile markup by user agent, so resizing a desktop viewport misses phone-only markup.
- **Real input:** use `locator.click()`, `page.mouse.move/down/up` (hover previews require real pointer movement), `page.touchscreen.tap()`, `page.keyboard.press()`, and `page.mouse.wheel()` / `window.scrollTo()`.
- **Feed clicks:** feed videos do not autoplay in `.chrome-dev-profile/`; hover the player to start a preview. A `locator.click()` on a post title can keep scrolling back and forth under the sticky header without navigating; click its `getBoundingClientRect()` centre with `page.mouse.click()` instead.
- **Measuring transitions:** install a `requestAnimationFrame` state logger into `window.__log` via `page.evaluate` before clicking, perform the click, wait to settle, then read `window.__log`. Compare against native Reddit (Extension OFF); only differences are defects.
- **Extension pages & settings:** open `chrome-extension://${extensionId}/popup.html` in a new page to confirm `chrome.runtime.getManifest().version` or temporarily adjust `chrome.storage.local` settings for a test (always restore afterwards).
- **Reload mid-session:** import `reloadExtension(context, extensionId)` from `scripts/live/browser.mjs`.
- **Console, network, service worker:** use `page.on('console')`, `page.on('response')`, and `context.serviceWorkers()` (`worker.evaluate(...)`).
- **Isolated world visibility:** `page.evaluate` runs in the page's MAIN world; read extension state via DOM attributes (`data-rt-*`, `[data-rt-ui]`, `[data-rcs-ui]`) or service-worker evaluation.

### User-Driven Recording (Brave, Chrome or Another Browser)

For intermittent interaction bugs, with the user's yes: the user reproduces the bug in their own browser while the agent records over that browser's CDP. Never click, type or navigate in it. The agent may propose this whenever the user doing the actions would beat scripting them. Brave listens on `127.0.0.1:9222`, but `/json/version` returns 404. Connect with `chromium.connectOverCDP('ws://127.0.0.1:9222' + path)`; `path` is the second line of `~/.config/BraveSoftware/Brave-Browser/DevToolsActivePort`. Install a click-triggered `requestAnimationFrame` logger with `page.evaluate`, install it again after each load, write the log to `artifacts/research/verify/<slug>/`, and end with `process.exit()`, not `browser.close()`. Template: `artifacts/research/verify/held-shift/brave-rec.mjs`.

### Measuring Native Components as Data

- **Deep computed-style dump:** walk a root and every open `shadowRoot` beneath it, recording tag, classes, slot, relative bounding box (`x, y, w, h`), `display`, `padding`, `margin`, `gap`, `border`, `border-radius`, `background-color`, `color`, typography, `box-shadow`, `outline`, and `transition`. Deduplicate repeated subtrees and diff native JSON vs. extension JSON (target `<= 1 px`).
- **Markup dump:** capture `outerHTML` + open `shadowRoot.innerHTML` with `data-faceplate-tracking-context`, `<svg>` bodies, `<style>`, and comments stripped.
- **Load order:** poll every 100 ms after navigation to record when each selector first reaches non-zero height.
- **Custom element check:** `page.evaluate(() => Boolean(customElements.get('<tag>')))`.

The launcher closes the browser automatically when the probe returns.
