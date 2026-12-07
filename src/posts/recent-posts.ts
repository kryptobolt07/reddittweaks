/* NSFW posts in Reddit's Recent Posts (docs/viewed-history-spec.md, "NSFW posts"). Reddit leaves them out of the right
   column's list, as it does of History. While both are chosen, the newest ones opened on this device are put among
   Reddit's own, in Reddit's markup (measured 2026-12-02); Reddit's are never moved, hidden or counted. */
(() => {
  'use strict';
  if (window.top !== window || globalThis.RTRecentPosts) return;
  const M = globalThis.RTPostModel,
    SHOWN = 5,
    OURS = '[data-rt-ui="recent-post"]',
    OUR_UI = '[data-rt-ui="recent-post"], [data-rt-ui="recent-rule"]';
  const signedIn = globalThis.RTRuntime.account;
  const idsOf = (el: Element) => {
    try {
      return JSON.parse(el.getAttribute('recent-post-ids') || '[]')
        .filter((id: string) => /^t3_[a-z0-9]{1,10}$/i.test(id))
        .slice(0, 30)
        .map((id: string) => id.toLowerCase());
    } catch {
      return [];
    }
  };
  const slotOf = (el: Element) =>
    [...el.children].find((node) => node.getAttribute('slot') === 'posts') || null;
  const rowsOf = (slot: Element) =>
    [...slot.children].filter(
      (node) => node.localName !== 'hr' && !node.matches(OURS) && node.querySelector('[post-id]')
    );
  const idOf = (row: Element) =>
    (row.querySelector('[post-id]')?.getAttribute('post-id') || '').toLowerCase();

  // Reddit's elements are parsed, never constructed (contract F7); text and addresses are set, never parsed.
  const TEMPLATE =
    '<div class="mx-md" data-rt-ui="recent-post"><div class="flex text-neutral-content text-12"><div class="flex flex-col grow min-w-0 me-sm"><div class="flex items-center min-w-0">' +
    '<a data-rt-community class="inline-flex overflow-hidden items-center text-secondary-plain hover:text-secondary-plain text-label-2 relative a text-caption-1 no-visited hover:underline cursor-pointer min-w-0"><div class="flex shrink-0 w-lg h-lg rounded-full overflow-hidden bg-secondary-background" data-rt-icon></div><div class="ms-xs truncate" data-rt-name></div></a>' +
    '<span class="px-2xs text-caption-1 text-neutral-content-weak" aria-hidden="true">•</span><faceplate-timeago format="narrow" class="whitespace-nowrap text-caption-1 text-neutral-content-weak"></faceplate-timeago></div>' +
    '<div class="flex"><a data-rt-post class="flex flex-wrap group text-secondary-plain-weak hover:text-secondary-plain-weak dark:text-secondary-plain-strong dark:hover:text-secondary-plain-strong xs:dark:text-secondary-plain-weak xs:dark:hover:text-secondary-plain-weak a no-visited no-underline hover:no-underline cursor-pointer min-w-0"><div class="flex grow min-w-0 mb-2xs mt-2xs"><div class="flex flex-col gap-2xs grow mt-2xs min-w-0"><h3 class="text-label-1 line-clamp-2 m-0 overflow-hidden group-hover:underline" dir="auto"></h3></div></div></a></div>' +
    '<div class="min-w-full mt-2xs truncate"><div class="text-secondary-plain-weak text-12" data-rt-facts></div></div></div></div></div>';

  function build(doc: Document, item: RTViewedItem) {
    const parse = (html: string) =>
      doc.adoptNode(globalThis.RTRuntime.parseElement(doc, html)!) as HTMLElement;
    const row = parse(TEMPLATE),
      q = <T extends HTMLElement = HTMLElement>(selector: string) => row.querySelector(selector) as T,
      user = /^u_(.+)$/i.exec(item.subreddit);
    row.dataset.rtPostId = item.fullname;
    const community = q<HTMLAnchorElement>('[data-rt-community]');
    community.href = user ? '/user/' + user[1] + '/' : '/r/' + item.subreddit + '/';
    q('[data-rt-name]').textContent = user ? 'u/' + user[1] : 'r/' + item.subreddit;
    const paint = (icon: unknown) => {
      if (typeof icon !== 'string' || !/^https:\/\//.test(icon) || row.querySelector('[data-rt-icon] img'))
        return;
      const img = doc.createElement('img');
      img.src = icon;
      img.alt = '';
      img.width = 24;
      img.className = 'mb-0 w-full h-full';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => img.remove(), { once: true });
      q('[data-rt-icon]').append(img);
    };
    const icons = globalThis.RTCommunityIcons,
      known = icons?.peek?.(item.subreddit);
    if (known) paint(known);
    else
      try {
        Promise.resolve(icons?.get?.(item.subreddit)).then(paint, () => {});
      } catch {}
    const time = q('faceplate-timeago');
    time.setAttribute('ts', new Date(item.created * 1000).toISOString());
    q<HTMLAnchorElement>('[data-rt-post]').href = item.permalink;
    const title = q('h3');
    title.textContent = item.title;
    title.title = item.title;
    const facts = q('[data-rt-facts]'),
      tag = doc.createElement('span');
    tag.className = 'rt-recent-nsfw';
    tag.textContent = 'NSFW';
    facts.append(tag);
    for (const [value, word] of [
      [item.score, 'upvote'],
      [item.comments, 'comment']
    ] as [number | undefined, string][]) {
      if (!Number.isFinite(value)) continue;
      const dot = doc.createElement('span');
      dot.className = 'me-2xs ms-2xs';
      dot.setAttribute('aria-hidden', 'true');
      dot.textContent = '·';
      const number = parse('<faceplate-number pretty=""></faceplate-number>');
      number.setAttribute('number', String(Math.max(0, value!)));
      facts.append(' ', dot, ' ', number, ' ' + word + (value === 1 ? '' : 's'));
    }
    return row;
  }

  class Recent {
    declare doc: Document;
    declare send: (message: RTViewedMessage) => Promise<RTViewedReply | null>;
    declare on: boolean;
    declare dead: boolean;
    declare runs: WeakMap<Element, object>;
    declare stripped: WeakSet<Element>;
    declare unsubs: (() => void)[];
    declare clearing: { el: Element; owner: string; path: string; until: number } | null;
    declare clearTimer: number;
    declare onClick: (event: Event) => void;
    declare onShow: (event: PageTransitionEvent) => void;
    declare observe: boolean;

    constructor({
      doc = document,
      send = (message: RTViewedMessage) =>
        Promise.resolve(
          globalThis.chrome?.runtime?.id
            ? chrome.runtime.sendMessage({ scope: 'rt-viewed', ...message })
            : null
        ).catch(() => null),
      observe = true
    }: RTRecentOptions = {}) {
      this.doc = doc;
      this.send = send;
      this.on = false;
      this.dead = false;
      this.runs = new WeakMap();
      this.stripped = new WeakSet();
      this.unsubs = [];
      this.clearing = null;
      this.clearTimer = 0;
      this.onClick = (event) => this.noticeClear(event);
      this.onShow = (event) => {
        if (event.persisted) this.sync();
      };
      this.observe = observe;
    }
    configure(settings: Partial<RTSettings> | null | undefined) {
      const next = M.normalizeSettings(settings || {}),
        on = next.postDiscovery && next.historyNsfw && next.historyNsfwRecent;
      if (on === this.on || this.dead) return;
      this.on = on;
      if (!on) {
        this.stop();
        return;
      }
      this.doc.addEventListener('click', this.onClick, true);
      this.doc.defaultView!.addEventListener('pageshow', this.onShow);
      // Reddit draws the list again with each page and after changes to it.
      if (this.observe && globalThis.RTCore?.observer)
        this.unsubs.push(
          globalThis.RTCore.observer.subscribe(({ added, removed }) => {
            if (
              added.some(
                (node) =>
                  node.localName === 'recent-posts' ||
                  node.querySelector?.('recent-posts') ||
                  (node.closest?.('recent-posts') && !node.closest(OUR_UI))
              ) ||
              removed.some(
                (node) => !this.stripped.has(node) && (node.matches?.(OURS) || node.querySelector?.(OURS))
              )
            )
              this.sync();
            if (this.clearing) this.checkCleared();
          })
        );
      this.sync();
    }
    sync() {
      if (this.on && !this.dead) for (const el of this.doc.querySelectorAll('recent-posts')) this.render(el);
    }
    strip(el: Element) {
      for (const row of el.querySelectorAll(OURS)) {
        this.stripped.add(row);
        if (row.nextElementSibling?.matches('hr[data-rt-ui="recent-rule"]')) row.nextElementSibling.remove();
        row.remove();
      }
      for (const rule of el.querySelectorAll('hr[data-rt-ui="recent-rule"]')) rule.remove();
    }
    async render(el: Element) {
      const owner = signedIn(this.doc),
        slot = slotOf(el);
      // The list says whose it is: another account's, or a signed-out page's, gets nothing.
      if (
        !owner ||
        (el.getAttribute('user-id') || '').toLowerCase() !== owner ||
        !slot ||
        !rowsOf(slot).length
      ) {
        this.strip(el);
        return;
      }
      const run = {};
      this.runs.set(el, run);
      const ids = idsOf(el).length ? idsOf(el) : rowsOf(slot).map(idOf);
      const result = await this.send({ action: 'recent', owner, ids, count: SHOWN });
      if (
        this.dead ||
        !this.on ||
        this.runs.get(el) !== run ||
        !el.isConnected ||
        signedIn(this.doc) !== owner
      )
        return;
      const now = slotOf(el),
        rows = now ? rowsOf(now) : [],
        natives = new Set(rows.map(idOf));
      const items = (result?.ok && Array.isArray(result.items) ? result.items : [])
        .filter((item) => !natives.has(item.fullname))
        .slice(0, SHOWN);
      const want = rows.length ? this.place(rows, items, result?.opened || {}, result?.since || 0) : [];
      const have = [...(now?.children || [])].filter((node) => node.matches(OURS));
      // Nothing changed: what is on screen stays as it is.
      if (
        have.length === want.length &&
        have.every(
          (node, i) =>
            (node as HTMLElement).dataset.rtPostId === want[i].item.fullname &&
            this.nextRow(node) === want[i].before
        )
      )
        return;
      this.strip(el);
      for (const { item, before } of want) {
        const row = build(this.doc, item),
          rule = this.doc.createElement('hr');
        rule.className = 'w-100 my-sm border-neutral-border-weak';
        rule.dataset.rtUi = 'recent-rule';
        if (before) before.before(row, rule);
        else now!.append(rule, row);
      }
    }
    nextRow(node: Element) {
      for (let next = node.nextElementSibling; next; next = next.nextElementSibling)
        if (next.localName !== 'hr' && !next.matches(OURS)) return next;
      return null;
    }
    // Below every row known to have been opened later. Reddit gives no times: a row opened before this browser session
    // has none, so a post opened during the session goes above those, and one from before it below them.
    place(rows: Element[], items: RTViewedItem[], opened: Record<string, number>, since: number) {
      const at = (row: Element) => opened[idOf(row)];
      return items.map((item) => {
        let index = item.viewedAt >= since ? 0 : rows.length;
        rows.forEach((row, i) => {
          const time = at(row);
          if (time! >= item.viewedAt) index = Math.max(index, i + 1);
        });
        if (item.viewedAt < since) {
          const older = rows.findIndex((row) => at(row)! < item.viewedAt);
          if (older >= 0) index = Math.min(index, older);
        }
        return { item, before: rows[index] || null };
      });
    }
    // Reddit's Clear empties its list: ours go with it, and stay away until opened again. They stay in History.
    noticeClear(event: Event) {
      const path = event.composedPath() as Element[],
        el = path.find((node) => node?.localName === 'recent-posts');
      if (!el || !path.some((node) => node?.localName === 'button' && node.getRootNode() === el.shadowRoot))
        return;
      this.clearing = { el, owner: signedIn(this.doc), path: location.pathname, until: Date.now() + 15000 };
      clearTimeout(this.clearTimer);
      this.clearTimer = setTimeout(() => {
        this.clearTimer = 0;
        this.checkCleared();
      }, 600);
    }
    checkCleared() {
      const c = this.clearing;
      if (!c) return;
      if (Date.now() > c.until || location.pathname !== c.path) {
        this.clearing = null;
        return;
      }
      const slot = slotOf(c.el);
      if (c.el.isConnected && slot && rowsOf(slot).length) return;
      this.clearing = null;
      clearTimeout(this.clearTimer);
      this.clearTimer = 0;
      this.strip(c.el);
      if (c.owner) this.send({ action: 'recent-cleared', owner: c.owner });
    }
    stop() {
      this.doc.removeEventListener('click', this.onClick, true);
      this.doc.defaultView?.removeEventListener('pageshow', this.onShow);
      for (const off of this.unsubs.splice(0)) off();
      this.clearing = null;
      clearTimeout(this.clearTimer);
      this.clearTimer = 0;
      for (const el of this.doc.querySelectorAll('recent-posts')) {
        this.runs.delete(el);
        this.strip(el);
      }
    }
    destroy() {
      this.dead = true;
      this.on = false;
      this.stop();
    }
  }
  globalThis.RTRecentPosts = Object.freeze({ Recent });
  if (!globalThis.__rtRecentPostsTest && globalThis.RTCore?.settings) {
    const recent = new Recent();
    globalThis.RTCore.settings.subscribe((settings, meta) => {
      if ((settings && !meta?.sync) || meta?.source === 'worker') recent.configure(settings);
    });
  }
})();
