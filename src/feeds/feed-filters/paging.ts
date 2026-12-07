function headerBottom() {
  const bottom =
    document.querySelector('reddit-header-large,reddit-header-small')?.getBoundingClientRect().bottom || 0;
  return bottom > 0 ? bottom : 0;
}
export function pastFeedStart(start: Element | null | undefined) {
  if (!start?.isConnected) return false;
  const box = start.getBoundingClientRect();
  return Boolean(box.width || box.height) && box.top < headerBottom();
}
export function toFeedStart(start: Element | null | undefined) {
  if (!start?.isConnected) return false;
  const top = start.getBoundingClientRect().top - headerBottom() - 8;
  if (top >= 0) return false;
  window.scrollBy({ top, behavior: 'instant' });
  return true;
}
// Runs a filter change and keeps the list's start where the reader sees it: back at the start when they had scrolled
// past it, otherwise exactly where it was. Keeping whichever card was on screen instead moved the page by every card
// the change added or hid above it (clearing a filter put a reader hundreds of pixels down the unfiltered feed).
export function keepFeedStart<T>(start: Element | null | undefined, change: () => T): T {
  if (!start?.isConnected) return change();
  const { top, width, height } = start.getBoundingClientRect();
  if (!width && !height) return change();
  const header = headerBottom(),
    target = top < header ? header + 8 : top;
  const scroller = document.scrollingElement || document.documentElement;
  const style = (scroller as HTMLElement).style,
    anchor = style.getPropertyValue('overflow-anchor'),
    priority = style.getPropertyPriority('overflow-anchor');
  // Prevent the browser from re-anchoring to a card when previously hidden cards return above it.
  style.setProperty('overflow-anchor', 'none', 'important');
  try {
    const result = change();
    if (start.isConnected) {
      const delta = start.getBoundingClientRect().top - target;
      if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' });
    }
    return result;
  } finally {
    if (anchor) style.setProperty('overflow-anchor', anchor, priority);
    else style.removeProperty('overflow-anchor');
  }
}
/* Paced native paging under a filter (docs/feed-controls-ux-plan.md §17). Reddit loads its next page when its pager
   comes near the viewport. Filtered-out cards take no space, so a page that adds little leaves the next pager in view
   and Reddit loads again at once, page after page, while the reader does nothing. Here a reader's move toward the end
   (wheel, touch, paging keys, scrolling down) near the end allows `budget` pages; each page that arrives uses one, and
   none follows another sooner than `gapMs`. With none left, `attr` on the scope hides its pager (CSS), so Reddit's
   observer has nothing to see. If the end of the feed is on screen and the reader stays still, one more page comes
   after 1, 2, 4 and 8 s, then it waits for the reader. Pages that bring a screen of matches push the pager away
   exactly as on Reddit. `scope()` is the element holding the pager; `active()` says whether a filter hides cards. */
type PacerOptions = NonNullable<Parameters<RTFeedFiltersApi['createPagerPacer']>[0]>;
export function createPagerPacer(
  {
    win = globalThis.window,
    scope,
    active,
    budget = 2,
    gapMs = 700,
    attr = 'data-rt-filter-paced',
    near = 1.5,
    idleRefills = 4,
    idleMs = 1000
  }: PacerOptions = {} as PacerOptions
): RTFeedPagerPacer {
  let left = budget,
    last = -Infinity,
    gapTimer = 0,
    idleTimer = 0,
    dead = false,
    checkedAt = -Infinity,
    refills = 0,
    lastY = win.scrollY || 0;
  const now = () => win.performance?.now?.() ?? Date.now(),
    height = () => win.innerHeight || 800;
  const bottom = () => {
    const el = scope();
    return el?.isConnected ? el.getBoundingClientRect().bottom : Infinity;
  };
  const stop = () => {
    clearTimeout(gapTimer);
    clearTimeout(idleTimer);
    gapTimer = idleTimer = 0;
  };
  // Cheap enough for every filter pass: layout is read only when the idle timer fires.
  const sync = () => {
    const el = scope();
    if (!el) return;
    if (dead || !active()) {
      stop();
      left = budget;
      refills = 0;
      el.removeAttribute(attr);
      return;
    }
    const gap = gapMs - (now() - last),
      wait = left <= 0 || gap > 0;
    if (el.hasAttribute(attr) !== wait) el.toggleAttribute(attr, wait);
    if (left > 0 && gap > 0 && !gapTimer)
      gapTimer = win.setTimeout(() => {
        gapTimer = 0;
        sync();
      }, gap + 5);
    if (left <= 0 && refills < idleRefills && !idleTimer)
      idleTimer = win.setTimeout(
        () => {
          idleTimer = 0;
          if (dead || left > 0 || !active() || bottom() > height()) return;
          refills++;
          left = 1;
          sync();
        },
        idleMs * 2 ** refills
      );
  };
  const ask = (event: Event) => {
    if (dead || !active()) return;
    if (event.type === 'wheel' && !((event as WheelEvent).deltaY > 0)) return;
    if (
      event.type === 'keydown' &&
      (!['PageDown', 'End', ' ', 'ArrowDown'].includes((event as KeyboardEvent).key) ||
        (event.target as Element | null)?.closest?.(
          'input,textarea,select,[contenteditable]:not([contenteditable="false"])'
        ))
    )
      return;
    if (event.type === 'scroll') {
      const y = win.scrollY || 0,
        down = y > lastY;
      lastY = y;
      if (!down) return;
    }
    if (left >= budget && refills === 0) return;
    const t = now();
    if (t - checkedAt < 150) return;
    checkedAt = t;
    if (bottom() > height() * (1 + near)) return;
    clearTimeout(idleTimer);
    idleTimer = 0;
    left = budget;
    refills = 0;
    sync();
  };
  const types = ['wheel', 'touchmove', 'keydown', 'scroll'];
  for (const type of types) win.addEventListener(type, ask, { capture: true, passive: true });
  return Object.freeze({
    // A new native page arrived (call it in the mutation callback that sees it, before Reddit's observer runs again).
    page() {
      if (dead || !active()) return;
      left = Math.max(0, left - 1);
      last = now();
      sync();
    },
    sync,
    get left() {
      return left;
    },
    destroy() {
      dead = true;
      stop();
      for (const type of types) win.removeEventListener(type, ask, { capture: true });
      scope()?.removeAttribute(attr);
    }
  });
}
