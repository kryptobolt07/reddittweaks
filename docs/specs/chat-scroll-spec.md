# Chat scrolling reconciliation

## Goal and observed behavior

Native chat scrolling should not repeatedly run full extension discovery as Reddit virtualizes rows. Discovery must still reconcile current data after scrolling and promptly respond to navigation. This applies to the full-screen and floating chat, including a transition to or from minimized chat.

In a visible live chat-list capture, 30 synthetic wheel events produced 30 scroll events. Reddit's `rs-roving-focus-native` replaced `rs-rooms-nav-room` children and text nodes, and virtual-scroll spacer styles changed. The extension's broad mutation observer scheduled repeated full discovery. The 120 ms scheduled callbacks took 268.91 ms inclusive across 16 calls (maximum 19.40 ms) during the trace. This is evidence of extension work during that capture, not proof that every report of jank has the same cause.

## Behavior and transitions

| Transition | Expected behavior |
|---|---|
| Idle → native chat scrolling | Ordinary native mutations queue reconciliation; while the native scroller is active, defer expensive discovery until 180 ms of quiet. |
| Scrolling continues | Reconcile within 1.2 s of the first queued refresh, even if no pause occurs; later mutations can queue another refresh. Do not discard mutations or start a new sync loop. |
| Scrolling → pause | Read the latest native list and message state after the pause, including updates received while scrolling. |
| Scrolling → sidebar route change or extension control removed | Reconcile immediately, preserving the native first-paint restoration path and bounded discovery follow-up. |
| Room timeline and reply timeline both open | Keep scroll work inside the timeline that contains the target. A reply in a short or unhydrated pane must never move its surrounding chat room. |
| Pending message jump → native scrolling | Wheel, touch scroll or a scrolling key in the destination room cancels the pending reveal. New search or navigation actions cancel it as well. |
| Full-screen ↔ floating ↔ minimized, or room/sidebar replacement | Existing root discovery and control mount, suspend, restore, and removal remain in effect. Scroll listeners follow discovered roots and are removed when roots disappear. |
| Page unload | Cancel queued work and remove observers and scroll listeners. |

Native scroller hosts and their shadow-internal scroll targets start the quiet period. Extension-owned search results scroll independently. The existing discovery heartbeat also defers during a native gesture.

Selecting a match dismisses the room search results. The reveal waits for native row layout, then scrolls the closest scrollable ancestor inside the row's own timeline. Reopening the results cancels a pending reveal. Tall messages are aligned at the top. The sender picker scrolls its own viewport, and search focus changes use `preventScroll`. Search and operator popovers contain overscroll.

Suspended sidebar controllers keep the saved records, filters, and return anchor. They release the derived result window, its up-to-160 cached rows and avatars, up to 80 day headings, and media nodes. Resume rebuilds the window from the retained records. A pending scroll frame is both canceled and reset on suspend. Back restores the saved position and subsequent scrolling can render or page again.

## Validation

`tests/dom/mobile-search-lifecycle.test.cjs` exercises deferred reconciliation, the maximum wait during continuous scrolling, and immediate route changes while scrolling, along with existing mobile restoration and unload tests. Before implementation the deferral test failed with two repeated synchronizations; it passed after implementation.

In matched visible live captures after packaging, 30 synthetic wheel events again moved the list from 133 to 4,000 px. Scheduled callback time fell from 268.91 ms to 72.80 ms inclusive; calls over 1 ms fell from 16 to 4. Heartbeat callbacks fell from 45.31 ms to 0.15 ms in those captures. The longest remaining scheduled callback was 19.26 ms. These short traces include scrolling and one second afterward; they do not establish performance for physical input, message-pane scrolling, all device sizes, or native Reddit without the extension.

## Performance update (2026-12-04)

The chat filter rail reads pill widths together once it has layout and writes visibility once. The fallback keeps the same controls reachable before they have rendered.

Synthetic regressions cover a short reply timeline nested inside a scrollable room, a tall reply reveal, delayed message hydration, canceling a pending jump with a wheel gesture, shadow-internal native scrolling, and suspend/resume with a frame queued. The signed-in browser opened the native chat shell but its room list had no rows to open during this check. A live reply-pane reproduction remains unverified.

In a Chromium fixture with real scroll boxes and nested shadow roots, revealing a reply in a short pane moved the room from 70 px to 799 px on the baseline. With the preview, the room stayed at 70 px. Revealing a reply in a scrollable pane moved that pane to 469 px while the room stayed at 70 px. The fixture used synthetic messages.
