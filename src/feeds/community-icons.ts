/* Community icons for the Sort & filter menus (isolated world).
   Order of sources: icons already on the page (cards, credit bars, sidebar links, post-discovery's hints),
   then Reddit's own community hover card. Loads are rate limited and cached; nothing here blocks a menu. */
(() => {
  'use strict';
  if (globalThis.RTCommunityIcons) return;
  interface PageIndex {
    doc: Document;
    cards: CandidateSource | null;
    links: CandidateSource | null;
    observer?: MutationObserver;
  }
  interface CandidateSource {
    nodes: NodeListOf<Element>;
    next: number;
    end: number;
    byName: Map<string, Element[]>;
  }
  interface CommunityJob {
    name: string;
    key: string;
    resolve: (value: string | null) => void;
  }
  const hoverCard = '/svc/shreddit/community-hover-card/',
    userCard = '/svc/shreddit/user-hover-card/';
  const accept = 'text/vnd.reddit.partial+html, text/html;q=0.9';
  const owned = /(^|\.)(redditmedia\.com|redd\.it|redditstatic\.com)$/i;
  // Only https images on Reddit-owned hosts, never a community banner.
  function safeUrl(value: unknown): string {
    if (typeof value !== 'string' || !value || value.length > 2048) return '';
    try {
      const url = new URL(value.replace(/&amp;/gi, '&'), 'https://www.reddit.com');
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.port ||
        !owned.test(url.hostname) ||
        /bannerBackgroundImage/i.test(url.href)
      )
        return '';
      return url.href;
    } catch {
      return '';
    }
  }
  // A person's picture. Cards on a community's own page show their author's, never the community's.
  const personal = (url: string | null) => /\/(?:avatars|snoovatars?)\/|profileIcon/i.test(url || '');
  // r/name, /r/name and name all mean name; u_name is a user profile. Anything else is rejected.
  function normalize(value: unknown): string {
    const name = String(value || '')
      .trim()
      .replace(/^\/?r\//i, '');
    return /^[\w-]{1,40}$/.test(name) ? name : '';
  }
  // Reddit paints old-style (thumbs) icons and the community-fill glyph over the community's own colour.
  function safeColor(value: unknown): string {
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value || '').trim());
    return m ? '#' + m[1].toUpperCase() : '';
  }
  function colorOf(node: Element | null | undefined): string {
    const style = node?.getAttribute?.('style') || '';
    return (
      safeColor(/(?:^|;)\s*background(?:-color)?\s*:\s*(#[0-9a-f]{3,6})\b/i.exec(style)?.[1]) ||
      safeColor(/(?:^|;)\s*color\s*:\s*(#[0-9a-f]{3,6})\b/i.exec(style)?.[1])
    );
  }
  // The icon in a hover card's HTML, and its colour. Reddit marks the real icon as img.shreddit-subreddit-icon__icon; a
  // community without one shows the community-fill glyph instead (null, never a flair emoji or other image).
  function readCard(
    html: unknown,
    Parser: typeof DOMParser | undefined = globalThis.DOMParser
  ): RTCommunityIconCard {
    if (!html || !String(html).trim() || !Parser) return { url: null, color: '' };
    let doc: Document;
    try {
      doc = new Parser().parseFromString(String(html), 'text/html');
    } catch {
      return { url: null, color: '' };
    }
    const marked = doc.querySelector('img.shreddit-subreddit-icon__icon');
    if (marked) return { url: safeUrl(marked.getAttribute('src') || '') || null, color: colorOf(marked) };
    const glyph = doc.querySelector('[avatar] svg[icon-name="community-fill"]');
    if (glyph) return { url: null, color: colorOf(glyph) };
    const candidates = [...doc.querySelectorAll('img,faceplate-img')]
      .map((img) => safeUrl(img.getAttribute('src') || (img.getAttribute('srcset') || '').split(/\s+/)[0]))
      .filter(Boolean);
    return {
      url:
        candidates.find(
          (url) => /communityIcon/i.test(url) && new URL(url).hostname === 'styles.redditmedia.com'
        ) ||
        candidates.find((url) => /communityIcon/i.test(url)) ||
        candidates[0] ||
        null,
      color: ''
    };
  }
  // A person's hover card: their avatar (measured: img alt="u/name avatar", snoovatar or profile icon).
  function readUserCard(
    html: unknown,
    Parser: typeof DOMParser | undefined = globalThis.DOMParser
  ): RTCommunityIconCard {
    if (!html || !Parser) return { url: null, color: '' };
    let doc: Document;
    try {
      doc = new Parser().parseFromString(String(html), 'text/html');
    } catch {
      return { url: null, color: '' };
    }
    const img =
      doc.querySelector('img[alt$=" avatar"]') ||
      [...doc.querySelectorAll('img')].find((i) =>
        /snoovatar|avatars|profileIcon/i.test(i.getAttribute('src') || '')
      );
    return { url: safeUrl(img?.getAttribute('src') || '') || null, color: '' };
  }
  function parseCard(html: unknown, Parser: typeof DOMParser | undefined = globalThis.DOMParser) {
    return readCard(html, Parser).url;
  }
  function create({
    fetch: fetcher = (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
    doc = () => globalThis.document,
    Parser = () => globalThis.DOMParser,
    hint = (name: string) => globalThis.RTPostDiscovery?.avatarHint?.(name),
    setTimer = (fn: () => void, ms: number) => setTimeout(fn, ms),
    now = () => Date.now(),
    gap = 60,
    concurrency = 4,
    pause = 60000,
    max = 300,
    storage = () => globalThis.sessionStorage
  }: RTCommunityIconsOptions = {}): Readonly<RTCommunityIconsClient> {
    const cache = new Map<string, string | null>(),
      pending = new Map<string, Promise<string | null>>(),
      queue: CommunityJob[] = [];
    let active = 0,
      nextStart = 0,
      pausedUntil = 0,
      timer: ReturnType<typeof setTimeout> | null = null,
      saveTimer: ReturnType<typeof setTimeout> | null = null;
    let pageIndex: PageIndex | null | undefined;
    // Public icon URLs survive reloads for this browser session, so a menu reopened later shows them at once.
    const KEY = 'rt-community-icons-v1',
      store = () => {
        try {
          return typeof storage === 'function' ? storage() : storage;
        } catch {
          return null;
        }
      };
    try {
      const saved = JSON.parse(store()?.getItem(KEY) || '[]');
      if (Array.isArray(saved))
        for (const [key, url] of saved.slice(-max))
          if (
            typeof key === 'string' &&
            normalize(key) &&
            (url === null || safeUrl(url) === url) &&
            (/^u_./i.test(key) || !personal(url))
          )
            cache.set(key.toLowerCase(), url);
    } catch {}
    const COLORS = 'rt-community-icon-colors-v1',
      colors = new Map<string, string>();
    try {
      const saved = JSON.parse(store()?.getItem(COLORS) || '[]');
      if (Array.isArray(saved))
        for (const [key, color] of saved.slice(-max))
          if (typeof key === 'string' && normalize(key) && safeColor(color))
            colors.set(key.toLowerCase(), safeColor(color));
    } catch {}
    const save = () => {
      if (saveTimer !== null) return;
      saveTimer = setTimer(() => {
        saveTimer = null;
        try {
          store()?.setItem(KEY, JSON.stringify([...cache].slice(-max)));
          store()?.setItem(COLORS, JSON.stringify([...colors].slice(-max)));
        } catch {}
      }, 500);
    };
    const tint = (key: string, color: unknown) => {
      const safe = safeColor(color);
      if (!safe || colors.get(key) === safe) return;
      colors.delete(key);
      colors.set(key, safe);
      while (colors.size > max) colors.delete(colors.keys().next().value!);
      save();
    };
    const remember = (key: string, value: string | null) => {
      cache.delete(key);
      cache.set(key, value);
      while (cache.size > max) cache.delete(cache.keys().next().value!);
      save();
    };
    function invalidatePageIndex(index: PageIndex, records: MutationRecord[]) {
      for (const record of records) {
        if (!index.cards && !index.links) break;
        if (record.type === 'attributes') {
          if (record.attributeName === 'href' && (record.target as Element).localName === 'a')
            index.links = null;
          if (
            record.attributeName === 'subreddit-name' &&
            (record.target as Element).localName === 'shreddit-post'
          )
            index.cards = null;
          continue;
        }
        for (const nodes of [record.addedNodes, record.removedNodes])
          for (const node of nodes) {
            if (node.nodeType !== 1) continue;
            // Images and styling are read live. Only a changed node or order
            // can invalidate these lists, and plain menu rows contain neither.
            if (index.links && ((node as Element).matches('a') || (node as Element).querySelector('a')))
              index.links = null;
            if (
              index.cards &&
              ((node as Element).matches('shreddit-post') || (node as Element).querySelector('shreddit-post'))
            )
              index.cards = null;
          }
      }
    }
    function indexFor(d: Document): PageIndex {
      if (pageIndex?.doc === d) {
        invalidatePageIndex(pageIndex, pageIndex.observer!.takeRecords());
        return pageIndex;
      }
      const index: PageIndex = { doc: d, cards: null, links: null };
      if (typeof MutationObserver !== 'function') return index;
      const observer = new MutationObserver((records) => invalidatePageIndex(index, records));
      try {
        observer.observe(d, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['href', 'subreddit-name']
        });
      } catch {
        return index;
      }
      pageIndex?.observer!.disconnect();
      index.observer = observer;
      pageIndex = index;
      // Rows built in the same turn share discovery work. Keep no DOM snapshots
      // or observer alive between bursts.
      queueMicrotask(() => {
        observer.disconnect();
        if (pageIndex === index) pageIndex = null;
      });
      return index;
    }
    function startCandidates(nodes: NodeListOf<Element>, limit = nodes.length): CandidateSource {
      return { nodes, next: 0, end: Math.min(nodes.length, limit), byName: new Map() };
    }
    function* candidates(
      source: CandidateSource,
      name: string,
      keyOf: (node: Element) => string | undefined
    ): Generator<Element> {
      const known = source.byName.get(name);
      if (known) yield* known;
      while (source.next < source.end) {
        const node = source.nodes[source.next++];
        if (source.next === source.end) source.nodes = null!;
        const key = keyOf(node);
        if (!key) continue;
        let group = source.byName.get(key);
        if (!group) {
          group = [];
          source.byName.set(key, group);
        }
        group.push(node);
        if (key === name) yield node;
      }
    }
    const cardName = (card: Element) => card.getAttribute('subreddit-name')?.toLowerCase();
    function linkPath(anchor: Element): string {
      try {
        const path = new URL(anchor.getAttribute('href')!, 'https://www.reddit.com').pathname
          .toLowerCase()
          .replace(/\/+$/, '');
        if (/^\/(?:r|u(?:ser)?)\/[\w-]{1,40}$/.test(path)) return path.replace(/^\/u\//, '/user/');
      } catch {}
      return '';
    }
    // Icons that Reddit already painted on this page.
    function fromPage(name: string): string {
      const d = typeof doc === 'function' ? doc() : doc;
      if (!d?.querySelectorAll) return '';
      const lower = name.toLowerCase(),
        user = /^u_./i.test(name),
        bare = user ? name.slice(2).toLowerCase() : lower;
      try {
        const hinted = safeUrl(hint(lower) || '');
        if (hinted && (user || !personal(hinted))) return hinted;
      } catch {}
      const index = indexFor(d);
      const pick = (root: Element | null) => {
        const img =
          root?.querySelector?.('[avatar] img[src]') ||
          [...(root?.querySelectorAll?.('img[src]') || [])].find((i) =>
            /communityIcon|avatar|snoo/i.test(i.getAttribute('src') || '')
          );
        const found = safeUrl(img?.getAttribute('src') || ''),
          url = !user && personal(found) ? '' : found;
        if (url) tint(lower, colorOf(img));
        return url;
      };
      if (!user) {
        index.cards ||= startCandidates(d.querySelectorAll('shreddit-post[subreddit-name]'));
        for (const card of candidates(index.cards, lower, cardName)) {
          const url = pick(card.querySelector('[slot="credit-bar"]') || card);
          if (url) return url;
        }
      }
      index.links ||= startCandidates(d.querySelectorAll('a[href]'), 3000);
      for (const anchor of candidates(index.links, '/' + (user ? 'user' : 'r') + '/' + bare, linkPath)) {
        const url = pick(anchor);
        if (url) return url;
      }
      return '';
    }
    function peek(value: unknown): string | null | undefined {
      const name = normalize(value);
      if (!name) return null;
      const key = name.toLowerCase();
      if (cache.has(key)) {
        const hit = cache.get(key)!;
        cache.delete(key);
        cache.set(key, hit);
        return hit;
      }
      const url = fromPage(name);
      if (url) {
        remember(key, url);
        return url;
      }
      return undefined;
    }
    function schedule() {
      if (timer !== null || !queue.length || active >= concurrency) return;
      const wait = Math.max(0, nextStart - now(), pausedUntil - now());
      timer = setTimer(() => {
        timer = null;
        pump();
      }, wait);
    }
    function pump() {
      while (queue.length && active < concurrency && now() >= nextStart && now() >= pausedUntil) {
        const job = queue.shift()!;
        active++;
        nextStart = now() + gap;
        run(job).finally(() => {
          active--;
          pump();
        });
      }
      schedule();
    }
    async function run({ name, key, resolve }: CommunityJob) {
      let value: string | null | undefined;
      try {
        const user = /^u_./i.test(name);
        const response = await fetcher(
          user ? userCard + encodeURIComponent(name.slice(2)) : hoverCard + encodeURIComponent(name),
          { headers: { Accept: accept }, credentials: 'same-origin' }
        );
        if (response.status === 429) {
          pausedUntil = now() + pause;
          value = undefined;
        } else if (response.ok) {
          const card = user
            ? readUserCard(await response.text(), Parser())
            : readCard(await response.text(), Parser());
          value = card.url;
          tint(key, card.color);
          remember(key, card.url);
        } else if (response.status >= 400 && response.status < 500) {
          value = null;
          remember(key, null);
        } else value = undefined;
      } catch {
        value = undefined;
      }
      pending.delete(key);
      resolve(value ?? null);
    }
    // Promise<url|null>. A rate-limited or failed request resolves null without being cached.
    function get(value: unknown): Promise<string | null> {
      const name = normalize(value);
      if (!name) return Promise.resolve(null);
      const key = name.toLowerCase(),
        known = peek(name);
      if (known !== undefined) return Promise.resolve(known);
      if (pending.has(key)) return pending.get(key)!;
      const promise = new Promise<string | null>((resolve) => queue.push({ name, key, resolve }));
      pending.set(key, promise);
      pump();
      return promise;
    }
    // An icon Reddit already sent with other data (for example a search result row).
    function prime(value: unknown, url: unknown): boolean {
      const name = normalize(value),
        safe = safeUrl(url);
      if (!name || !safe || cache.get(name.toLowerCase()) === safe) return false;
      remember(name.toLowerCase(), safe);
      return true;
    }
    // The community's colour behind its icon or glyph, once known ('' otherwise).
    function color(value: unknown): string {
      const name = normalize(value);
      return name ? colors.get(name.toLowerCase()) || '' : '';
    }
    return Object.freeze({
      get,
      peek,
      prime,
      color,
      stats: () => ({ cached: cache.size, queued: queue.length, active, pausedUntil })
    });
  }
  const shared = create();
  globalThis.RTCommunityIcons = Object.freeze({
    get: shared.get,
    peek: shared.peek,
    prime: shared.prime,
    color: shared.color,
    create,
    parseCard,
    readCard,
    safeUrl,
    safeColor,
    normalize
  });
})();
