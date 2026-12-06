# Performance, Memory, DOM & Lifecycle Guardrails

Canonical engineering guardrails for every new feature, edit, bug fix, and audit in Reddit Tweaks. Every change starts from this checklist — not only from the settled happy path.

Related guides:
- Transitional states & native Reddit DOM lifecycle: `docs/guides/interaction-lifecycle-contract.md`
- Measuring & verifying changes: `docs/guides/verify-loop.md`

---

## 1. Zero Idle, Disabled, and Off-Surface Cost

- Never attach `MutationObserver`s, `ResizeObserver`s, `IntersectionObserver`s, polling timers, global `window`/`document` listeners, page-world hooks, or background fetches while a feature is disabled or on routes/surfaces where it does not apply (for example, chat work on non-chat pages or closed floating chat shells, or anonymous/credentialless frames).
- Subscribe lazily when active and disconnect cleanly on disable, route departure, suspend, or minimize.
- Keep service-worker-only scripts (such as the IndexedDB engine in `extension/message-store.js`) out of content-script `manifest.json` injection.
- Reuse Reddit's authenticated native client and events for chat; never start a second sync loop or visible background scrolling.

## 2. Coalesce Startup IPC, Permissions, and Storage

- Read shared settings once per page through the cached `RTCore.settings` bootstrap — never fire one `get-settings` IPC per content script.
- Inside service-worker brokers, read normalized settings from the shared in-memory cached `RTWorkerSettings` (invalidated via `chrome.storage.onChanged`) rather than calling uncached `chrome.storage.local.get` on every message.
- Batch and cache `chrome.permissions` and storage checks instead of running sequential round-trips per message, tab close, or setting toggle.
- Avoid `chrome.storage.local.get(null)` or `chrome.storage.session.get(null)` when only checking key names or specific entries.

## 3. Bound Everything That Grows

- Every map, set, queue, cache, retry buffer, parked DOM tree, or hidden node list that grows with the page, scrolling, or user activity must have an explicit bound.
- State the bound in the feature's spec (`docs/specs/`), explain why it fits producer vs. consumer rates so items are not evicted before use, and define exact eviction/overflow behavior.
- Keep entries small (IDs, timestamps, or hashes — never full body text, raw base64 blobs, or detached DOM subtrees when data suffices).
- **Hidden DOM still costs memory**, and hidden items take no vertical space, which causes Reddit's infinite scroll to keep loading behind a sparse filter. Plan for that growth and **pace what you cause** so the host page's loader waits for the reader as it would without the extension.

## 4. Weak Ownership & Complete Teardown

- **Records kept to undo a change must not keep the page alive.** Any map from DOM elements to original state (for opt-out or filter reset) must key elements weakly (`WeakMap`, plus `WeakRef`s if iteration is required) so nodes Reddit discards can be garbage-collected.
- On teardown (route change, disable, suspend, minimize, account switch):
  - Disconnect all observers (`MutationObserver`, `ResizeObserver`, `IntersectionObserver`).
  - Remove window/document listeners and close open popovers/sheets.
  - Cancel **and zero out** every `requestAnimationFrame` and timer handle (`if (this.frame) { cancelAnimationFrame(this.frame); this.frame = 0; }`) — a cancelled frame ID stays truthy unless explicitly zeroed, which permanently stalls `suspend()` → `resume()`.
  - Drop all references to detached DOM nodes, controllers, and blob URLs (`URL.revokeObjectURL`).

## 5. Batch DOM Reads Before Writes & Avoid Global Recalcs

- Never interleave layout reads (`getBoundingClientRect`, `getComputedStyle`, `scrollWidth`, `clientWidth`, `offsetHeight`) with DOM or style writes inside loops, mutation observers, or unthrottled scroll handlers. Split into a single read pass followed by a single write pass, throttled via `requestAnimationFrame` or driven by `IntersectionObserver` / `ResizeObserver`.
- Never dispatch synthetic `window.dispatchEvent(new Event('resize'))` to nudge Reddit or extension UI.
- Share one constructable `CSSStyleSheet` via `shadowRoot.adoptedStyleSheets` instead of cloning `<style>` elements into dozens of shadow roots.
- Avoid universal (`*`), attribute-prefix (`[id^="..."]`), and document-wide `:has()` selectors on hot Reddit subtrees.
- Cache `MediaQueryList` objects instead of calling `matchMedia()` per scroll event or tile.

## 6. Per-Change Work & Native Hydration Safety

- **Work proportional to what changed:** inspect only newly added/changed nodes, skip extension-owned `[data-rt-ui]`/`[data-rcs-ui]` mutations, and cache immutable per-element facts in a `WeakMap`. Never rescan the entire document or descend into nested reply subtrees (`#comment-children`) or `document.querySelectorAll('div')` on every mutation.
- **Never rely solely on `requestAnimationFrame` to expire correctness-critical caches or flush queues** — rAF pauses in background tabs and pre-paint transitions.
- **Never assume Reddit's markup shape or immediate hydration:**
  - One native wrapper may contain many unrelated items; judge each item individually, never a wrapper by its first child.
  - `connectedCallback` on Lit/custom elements runs before shadow content renders (`height === 0`, 0 text nodes). Wait for rendered layout before scrolling or highlighting, align tall targets to the top, and guard async reveals/navigation with generation counters that cancel on any new user action or manual scroll.

## 7. Scroll Containment, Shadow DOM & Overlay Input Layering

- **Contain scroll:** every scrollable extension pane, menu, popover, suggestion list, date picker, or sheet must set `overscroll-behavior: contain` on both axes and consume boundary wheel events so scrolling never chains into an adjacent chat timeline or the host Reddit page.
- **Bound scroll targets:** never walk scroller lookup past its owning pane, never fall back to unscoped `scrollIntoView()`, and never wipe a scrolled list with `replaceChildren()` mid-scroll (which kills touch inertia).
- **Shadow DOM & keyboard safety:**
  - Events crossing shadow boundaries are retargeted; inspect `event.composedPath()` and cover pointer, touch, and keyboard paths.
  - Global shortcuts (such as `/`) must ignore modified keys (`Ctrl`/`Meta`/`Alt`) and bail out inside any editable `<input>`, `<textarea>`, or `contenteditable` composer (including `""`, `plaintext-only`, and descendant nodes).
  - `Escape` peels **one** overlay layer at a time (nested picker/submenu → main menu → results → search bar) and returns focus to its trigger.
  - Never call `getBoundingClientRect()` on a `ShadowRoot` (`offsetParent` can be `null`).

## 8. Account, Tab & Completeness Isolation

- On account switch or sign-out, reset **all** UI instances (including suspended/minimized views and detached caches).
- Scope storage listeners, cache clears, and IndexedDB operations by active account owner and generation epoch (handling `onversionchange` / `onblocked`).
- Release cross-tab leases on `pagehide` and tab removal.
- Verify sender/ownership before applying edits or attributing identities, and compute history completeness globally across all eligible items/rooms — never label incomplete, failed, or cached-only reads as complete.

## 9. Measuring Memory & Debugging Leaks

- Verify memory over long sessions and repeated transitions using cheap counters (DOM node count including shadow roots, `performance.memory.usedJSHeapSize`, long tasks/LoAFs, extension collection sizes); growth must level off at the stated bound and drop after teardown.
- **Finding a leak without a heap snapshot:** detach the suspect nodes while holding `WeakRef`s, collect garbage, count survivors, and inspect every collection (`Map`, `Set`, `Array`) across both the page world and the extension's isolated content-script world — checking one object is not checking a module.
- Never run heavy diagnostics (heap snapshots, bursts of page loads) on the user's live tabs without asking first.
