/* Monitor: badges your own cards and rechecks the ones on screen under the freshness policy. */
import { bridge, runtime } from './broker';
import { Checker } from './checker';
import { env } from './env';
import {
  IDENTITY_TTL,
  MINUTE,
  SCAN_GAP,
  author,
  checkedAgo,
  authorVerdict,
  cards,
  inRemoved,
  observedAttributes,
  record,
  restrictedSub,
  sigOf
} from './facts';
import type {
  ArchiveReply,
  CardFacts,
  CheckItemInput,
  KnownItem,
  MonitorOptions,
  RemovalRecord,
  SendFn
} from './types';

interface QueueEntry {
  p: CheckItemInput;
  hosts: WeakRef<Element>[];
}
export class Monitor {
  declare doc: Document;
  declare readSettings: () => Promise<Partial<RTSettings> | null>;
  declare send: SendFn;
  declare now: () => number;
  declare gapMs: number;
  declare known: Map<string, KnownItem | null>;
  declare generation: number;
  declare me: RTNativeIdentity | null;
  declare settings: Partial<RTSettings>;
  declare dead: boolean;
  declare observe: boolean;
  declare queue: Map<string, QueueEntry>;
  declare checker: Checker;
  declare visible: (node?: Element) => boolean;
  declare onScreen: Set<Element>;
  declare observed: WeakMap<Element, number>;
  declare observedRefs: Map<number, WeakRef<Element>>;
  declare cardFacts: WeakMap<Element, CardFacts | null>;
  declare observedSeq: number;
  declare noted: Set<string>;
  declare observeCard: (card: Element) => boolean;
  declare schedule: () => void;
  declare message: (
    m: Record<string, unknown>,
    sender: RTMessageSender,
    respond: (res: unknown) => void
  ) => boolean | void;
  declare observer: MutationObserver;
  declare ready: Promise<void>;
  declare io: IntersectionObserver | null | undefined;
  declare watching: boolean | undefined;
  declare lastScan: number | undefined;
  declare queued: number | undefined;
  declare scanTimer: number | undefined;
  declare error: string | undefined;
  declare badged: boolean | undefined;
  declare idCache: { key: string; value: RTNativeIdentity | null; at: number } | undefined;
  declare pausedUntil: number | undefined;
  declare visitorTried: string | null | undefined;
  declare pumpController: AbortController | null | undefined;
  declare key: string | null | undefined;
  declare busy: Promise<void> | null | undefined;
  declare rescan: boolean | undefined;

  constructor({
    doc = globalThis.document,
    readSettings = async () => {
      if (globalThis.RTCore) return RTCore.settings.get();
      const r = await runtime({ scope: 'rt-posts', action: 'get-settings' });
      if (!r?.ok) throw Error('Settings unavailable.');
      return r.settings!;
    },
    send = (message) => runtime({ scope: 'rt-removal', ...message }),
    reddit = bridge,
    archive = (message) =>
      runtime({ scope: 'rt-posts', ...message, pageUrl: location.href }) as Promise<ArchiveReply>,
    now = () => Date.now(),
    visible,
    observe = true,
    checker,
    gapMs = 1000
  }: MonitorOptions = {}) {
    Object.assign(this, { doc, readSettings, send, now, gapMs });
    this.known = new Map(); // fullname -> stored result; at most 500 (the cards a page shows), oldest dropped
    this.generation = 0;
    this.me = null;
    this.settings = { ownRemoval: false };
    this.dead = false;
    this.observe = observe;
    this.queue = new Map(); // fullname -> on-screen card waiting for a check; bounded to 100
    this.checker =
      checker ||
      new Checker({
        doc,
        send,
        reddit,
        archive,
        now,
        identity: () => this.identity(),
        settings: () => this.settings
      });
    this.visible =
      visible ||
      ((node) => {
        if (doc.visibilityState === 'hidden') return false;
        if (!node) return true;
        const r = node.getBoundingClientRect();
        return r.height > 0 && r.bottom >= 0 && r.top <= doc.defaultView!.innerHeight + 200;
      });
    this.onScreen = new Set();
    this.observed = new WeakMap();
    this.observedRefs = new Map();
    this.cardFacts = new WeakMap();
    this.observedSeq = 0;
    this.noted = new Set(); // at most 100 fresh fullnames offered to the follow-up queue in this tab
    // Observer slots hold at most 500 own cards weakly; scan and pending queues each use at most 100 visible cards.
    this.observeCard = (card) => {
      if (this.observed.has(card) || !card.isConnected || inRemoved(card)) return false;
      const name = card.getAttribute('author'),
        id = card.getAttribute('author-id');
      if (
        (id && id.toLowerCase() !== this.me?.owner) ||
        (name && name.toLowerCase() !== this.me?.username.toLowerCase())
      )
        return false;
      if (!this.me || (!id && !name && !this.readCard(card, this.me))) return false;
      if (this.observedRefs.size >= 500) {
        const [old, ref] = this.observedRefs.entries().next().value!;
        const node = ref.deref();
        if (node) this.unobserveCard(node);
        else this.observedRefs.delete(old);
      }
      const index = ++this.observedSeq;
      this.observed.set(card, index);
      this.observedRefs.set(index, new WeakRef(card));
      this.io?.observe(card);
      return true;
    };
    // At most one scan per 300 ms: Reddit mutates the page and the reader scrolls on every frame (measured 2026-11-19).
    this.schedule = () => {
      if (!this.watching || this.queued || this.dead) return;
      const wait = Math.max(0, (this.lastScan || -Infinity) + SCAN_GAP - performance.now());
      const run = () => {
        this.queued = doc.defaultView!.requestAnimationFrame(() => {
          this.queued = 0;
          this.lastScan = performance.now();
          this.scan().catch(() => {});
        });
      };
      if (wait > 0) {
        this.queued = -1;
        this.scanTimer = doc.defaultView!.setTimeout(() => {
          this.scanTimer = 0;
          this.queued = 0;
          run();
        }, wait);
      } else run();
    };
    this.message = (m, sender, respond) => {
      if (m?.scope === 'rt-removal' && m.action === 'context') {
        respond(env.N.identity(doc));
        return false;
      }
      if (m?.scope === 'rt-removal' && m.action === 'cleared' && m.owner === this.me?.owner) {
        this.known.clear();
        this.queue.clear();
        this.clearBadges();
        this.schedule();
      }
      if (m?.scope === 'rt-posts' && m.action === 'settings-changed')
        this.configure(m.settings as Partial<RTSettings>).catch(() => {});
    };
    globalThis.chrome?.runtime?.onMessage?.addListener(this.message as RTMessageListener);
    if (observe)
      this.observer = new MutationObserver((records) => {
        let changed = false;
        for (const r of records) {
          const target = (r.target.nodeType === 1 ? r.target : r.target.parentElement) as Element | null;
          if (
            target?.closest('[data-rt-own-removal]') ||
            (r.type === 'childList' &&
              [...r.addedNodes, ...r.removedNodes].every(
                (node) => node.nodeType === 1 && (node as Element).matches('[data-rt-own-removal]')
              ))
          )
            continue;
          if (target?.matches('shreddit-app') && r.type === 'attributes') {
            changed = true;
            continue;
          }
          const card = target?.closest(cards);
          if (card) {
            this.cardFacts.delete(card);
            if (!this.observed.has(card)) changed = this.observeCard(card) || changed;
            else if (!this.io || this.onScreen.has(card)) changed = true;
          }
          for (const node of r.addedNodes) {
            if (node.nodeType !== 1 || (node as Element).matches('[data-rt-own-removal]')) continue;
            this.visitCards(node as Element, (c) => {
              changed = this.observeCard(c) || changed;
            });
          }
          for (const node of r.removedNodes) {
            if (node.nodeType !== 1 || node.isConnected) continue;
            this.visitCards(node as Element, (c) => this.unobserveCard(c));
          }
        }
        if (changed || !this.me) this.schedule();
      });
    this.ready = readSettings()
      .then((cfg) => this.configure(cfg || {}))
      .catch(() => {
        this.error = 'Could not load removal settings. Refresh this tab.';
      });
  }
  visitCards(root: Document | Element, callback: (card: Element) => void) {
    if ((root as Element).matches?.(cards)) callback(root as Element);
    for (const card of root.querySelectorAll?.(cards) || []) callback(card);
  }
  unobserveCard(card: Element) {
    if (!this.observed.has(card)) return;
    this.io?.unobserve(card);
    this.onScreen.delete(card);
    this.observedRefs.delete(this.observed.get(card)!);
    this.observed.delete(card);
    this.cardFacts.delete(card);
  }
  resetObserved() {
    this.io?.disconnect();
    this.onScreen.clear();
    this.observed = new WeakMap();
    this.cardFacts = new WeakMap();
    this.observedRefs.clear();
    if (this.watching && this.observe && this.me) this.visitCards(this.doc, this.observeCard);
  }
  readCard(card: Element, me: RTNativeIdentity): CardFacts | null | undefined {
    if (this.observe && this.cardFacts.has(card)) return this.cardFacts.get(card);
    const item = env.N.item(card, me);
    let facts: CardFacts | null = null;
    if (item) {
      const {
        fullname,
        kind,
        created,
        subreddit,
        permalink,
        moderation: { category, nativeRemoved, locked, subredditType, quarantined, visibilityKnown }
      } = item;
      facts = {
        fullname,
        kind,
        created,
        subreddit,
        permalink,
        sig: sigOf(item),
        settled: authorVerdict(item),
        moderation: { category, nativeRemoved, locked, subredditType, quarantined, visibilityKnown }
      };
    }
    if (this.observe && (facts || this.observed.has(card))) this.cardFacts.set(card, facts);
    return facts;
  }
  *candidateCards() {
    if (this.io) {
      yield* this.onScreen;
      return;
    }
    if (!this.observe) {
      yield* this.doc.querySelectorAll(cards);
      return;
    }
    for (const [key, ref] of this.observedRefs) {
      const card = ref.deref();
      if (card?.isConnected) yield card;
      else if (card) this.unobserveCard(card);
      else this.observedRefs.delete(key);
    }
  }
  clearBadges() {
    if (!this.badged) return;
    for (const n of this.doc.querySelectorAll('[data-rt-own-removal]')) n.remove();
    this.badged = false;
  }
  // Who is signed in, as Reddit's page shows it; kept for the route and account and re-read at most every 2 s.
  identity() {
    const app = this.doc.querySelector('shreddit-app'),
      key =
        this.route() +
        '|' +
        (app?.getAttribute('logged-in-user-id') || '') +
        '|' +
        (app?.getAttribute('user-logged-in') || '');
    if (this.idCache?.key === key && performance.now() - this.idCache.at < IDENTITY_TTL)
      return this.idCache.value;
    const value = env.N.identity(this.doc);
    this.idCache = { key, value, at: performance.now() };
    return value;
  }
  // Watching costs nothing while the setting is off: no observers, listeners or timers.
  watch(on: boolean) {
    if (this.watching === on) return;
    this.watching = on;
    const w = this.doc.defaultView!,
      hadObserver = Boolean(this.io);
    if (this.observe) {
      if (on)
        this.observer.observe(this.doc.documentElement, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: observedAttributes
        });
      else this.observer.disconnect();
    }
    if (!on) {
      if (this.queued! > 0) w.cancelAnimationFrame(this.queued!);
      this.queued = 0;
      if (this.scanTimer) {
        w.clearTimeout(this.scanTimer);
        this.scanTimer = 0;
      }
      this.io?.disconnect();
      this.io = null;
      this.resetObserved();
      this.queue.clear();
      this.pausedUntil = 0;
    } else if (this.observe && typeof w.IntersectionObserver === 'function')
      this.io = new w.IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (
              e.isIntersecting &&
              this.onScreen.size < 100 &&
              e.target.isConnected &&
              this.observed.has(e.target)
            )
              this.onScreen.add(e.target);
            else this.onScreen.delete(e.target);
          }
          this.schedule();
        },
        { rootMargin: '0px' }
      );
    for (const event of [
      ...((on ? this.io : hadObserver) ? [] : ['scroll', 'resize']),
      'popstate',
      'pageshow',
      'visibilitychange',
      'rt-route-change'
    ])
      w[on ? 'addEventListener' : 'removeEventListener'](event, this.schedule, { passive: true });
  }
  async configure(cfg: Partial<RTSettings>) {
    const previous = this.settings;
    this.settings = { ...cfg };
    const on = (key: string, config: Partial<RTSettings> = cfg) =>
        env.R.checkEnabled(config as RTSettings, key),
      changed = (key: string) => on(key, previous) !== on(key);
    const periodic = on('removalCheckRecent') || on('removalCheckOlder'),
      followUps = on('removalFollowUps');
    this.checker.enable(periodic || followUps, { periodic, followUps });
    if (['removalCheckRecent', 'removalCheckOlder', 'removalFollowUps'].some(changed))
      this.checker.cancelRun('recent');
    if (changed('removalFollowUps') && !followUps) this.checker.cancelRun('follow-up');
    const browsing = on('removalCheckBrowsing'),
      showStatus = on('removalShowCardStatus');
    if (changed('removalCheckBrowsing')) {
      this.generation++;
      this.queue.clear();
      this.pumpController?.abort();
      this.pausedUntil = 0;
      this.visitorTried = null;
    }
    if (!showStatus) this.clearBadges();
    const wasWatching = this.watching;
    this.watch(browsing || showStatus || followUps);
    if (!this.watching) {
      this.known.clear();
      this.noted.clear();
      this.me = null;
      this.key = null;
      return;
    }
    if (
      !wasWatching ||
      changed('removalCheckBrowsing') ||
      changed('removalShowCardStatus') ||
      changed('removalFollowUps')
    )
      return this.scan();
  }
  route() {
    const url = new URL(this.doc.location.href);
    for (const key of [...url.searchParams.keys()])
      if (key.startsWith('rt_') && key !== 'rt_list') url.searchParams.delete(key);
    return url.pathname + url.search;
  }
  current(me: RTNativeIdentity, generation: number) {
    const current = this.identity();
    return (
      !this.dead &&
      this.settings.ownRemoval === true &&
      this.generation === generation &&
      current?.owner === me.owner &&
      current?.username.toLowerCase() === me.username.toLowerCase()
    );
  }
  onCard(card: Element) {
    return this.io ? this.onScreen.has(card) : this.visible(card);
  }
  async scan(): Promise<void> {
    if (this.dead || !this.watching) return;
    const me = this.identity(),
      key = me ? me.owner + ':' + me.username.toLowerCase() : '';
    if (key !== this.key) {
      const previous = this.me;
      this.key = key;
      this.me = me;
      this.generation++;
      this.known.clear();
      this.noted.clear();
      this.queue.clear();
      this.clearBadges();
      this.resetObserved();
      if (previous) {
        this.pumpController?.abort();
        this.checker.reset();
        this.checker.nextFollowUp = 0;
        this.checker.resume(2000);
        await this.send({ action: 'reset' }).catch(() => {});
      }
    }
    if (!me || !this.settings.ownRemoval) {
      this.clearBadges();
      return;
    }
    if (!this.visible()) return;
    if (this.busy) {
      this.rescan = true;
      return this.busy;
    }
    const generation = this.generation,
      job = this.run(me, generation);
    this.busy = job;
    try {
      return await job;
    } finally {
      if (this.busy === job) {
        this.busy = null;
        if (this.rescan) {
          this.rescan = false;
          this.schedule();
        }
      }
    }
  }
  async run(me: RTNativeIdentity, generation: number) {
    const browsing = env.R.checkEnabled(this.settings as RTSettings, 'removalCheckBrowsing'),
      showStatus = env.R.checkEnabled(this.settings as RTSettings, 'removalShowCardStatus');
    const followUps = env.R.checkEnabled(this.settings as RTSettings, 'removalFollowUps'),
      t = this.now(),
      fresh = (p: CardFacts) =>
        p.created > 0 && t - p.created * 1000 < 10 * MINUTE && p.created * 1000 <= t + 5000;
    const hosts = new Map<string, Element[]>(),
      observations = new Map<string, CardFacts>(),
      strength = (p: CardFacts) =>
        p.moderation.category ? 3 : p.moderation.nativeRemoved ? 2 : p.moderation.visibilityKnown ? 1 : 0;
    // Cards in the Removed views carry that view's own icon and checks.
    let visibleCount = 0;
    for (const card of this.candidateCards()) {
      if (!card.isConnected || inRemoved(card) || (!this.io && !this.visible(card))) continue;
      if (visibleCount++ >= 100) break;
      const p = this.readCard(card, me);
      if (!p || (!browsing && !showStatus && (!followUps || this.noted.has(p.fullname) || !fresh(p))))
        continue;
      if (!hosts.has(p.fullname)) hosts.set(p.fullname, []);
      hosts.get(p.fullname)!.push(card);
      const previous = observations.get(p.fullname);
      if (!previous || strength(p) > strength(previous)) observations.set(p.fullname, p);
    }
    const missing = [...observations.keys()].filter((id) => !this.known.has(id));
    if (missing.length) {
      try {
        const r = await this.send({ action: 'lookup', ...me, fullnames: missing.slice(0, 200) });
        if (!this.current(me, generation)) return;
        for (const id of missing) this.known.set(id, r?.items?.[id] || null);
      } catch {
        if (!this.current(me, generation)) return;
        for (const id of missing) this.known.set(id, null);
      }
    }
    while (this.known.size > 500) this.known.delete(this.known.keys().next().value!);
    const settle: RemovalRecord[] = [],
      newItems: { fullname: string; created: number }[] = [];
    for (const p of observations.values()) {
      const stored = this.known.get(p.fullname),
        settled = p.settled,
        needsApproval = stored?.state?.startsWith('removed-') && settled?.state === 'visible';
      let shown = stored;
      if (stored?.state === 'deleted') {
        for (const host of hosts.get(p.fullname)!) {
          this.paint(host, stored);
          if (this.io) this.unobserveCard(host);
        }
        continue;
      }
      // Author-view facts need no request: record them when new, changed or older than 10 minutes.
      if (settled) {
        const rec = record(p, settled, 'author', t);
        shown = needsApproval ? stored : rec;
        if (
          browsing &&
          shown === rec &&
          (!stored ||
            stored.state !== rec.state ||
            (env.R.screenStale(stored, t) && settled.state !== 'unknown'))
        ) {
          settle.push(rec);
          this.known.set(p.fullname, { ...stored, ...rec });
        }
      }
      for (const host of hosts.get(p.fullname)!) this.paint(host, shown);
      if (
        followUps &&
        !stored &&
        newItems.length < 25 &&
        !this.noted.has(p.fullname) &&
        fresh(p) &&
        !restrictedSub(p) &&
        settled?.state !== 'deleted'
      )
        newItems.push({ fullname: p.fullname, created: p.created });
      // Due checks are driven by cards in view; changes to the author evidence can also trigger a refresh.
      if (
        browsing &&
        ((!settled && p.kind === 'comment') || needsApproval) &&
        !restrictedSub(p) &&
        !env.R.uncheckable(stored || p) &&
        (!stored ||
          env.R.isDue({ ...stored, fullname: p.fullname, created: p.created }, t) ||
          (stored.sig && stored.sig !== p.sig))
      ) {
        const {
          fullname,
          kind,
          created,
          subreddit,
          permalink,
          moderation: { category, nativeRemoved, locked, subredditType, quarantined }
        } = p;
        this.queue.set(fullname, {
          p: {
            fullname,
            kind,
            created,
            subreddit,
            permalink,
            knownState: stored?.state,
            sig: p.sig,
            moderation: { category, nativeRemoved, locked, subredditType, quarantined }
          },
          hosts: hosts.get(fullname)!.map((node) => new WeakRef(node))
        });
        while (this.queue.size > 100) this.queue.delete(this.queue.keys().next().value!);
      }
    }
    if (newItems.length) {
      const result = await this.checker.note(newItems);
      if (!this.current(me, generation)) return;
      if (result?.ok) {
        for (const p of newItems) this.noted.add(p.fullname);
        while (this.noted.size > 100) this.noted.delete(this.noted.values().next().value!);
      }
    }
    if (settle.length) {
      try {
        const result = await this.send({ action: 'record', ...me, records: settle });
        if (this.current(me, generation)) this.checker.scheduleFollowUp(result?.nextFollowUp);
      } catch (e) {
        this.error = (e as Error).message;
      }
    }
    if (this.queue.size) this.pump().catch(() => {});
  }
  /* Checks on-screen comments one at a time, about one a second, on-screen first; a card that leaves the screen (or a
   hidden tab) drops out. Several stale comments from the last week share one signed-out read of your newest page. */
  async pump() {
    if (this.pumpController || this.dead || Date.now() < (this.pausedUntil || 0)) return;
    const controller = (this.pumpController = new AbortController()),
      signal = controller.signal,
      generation = this.generation,
      me = this.me!;
    try {
      while (
        !signal.aborted &&
        this.queue.size &&
        this.current(me, generation) &&
        this.doc.visibilityState !== 'hidden'
      ) {
        const ready = [...this.queue.entries()].filter(([, e]) =>
          e.hosts.some((ref) => {
            const host = ref.deref();
            return host?.isConnected && this.onCard(host);
          })
        );
        for (const [id, e] of this.queue)
          if (
            !e.hosts.some((ref) => {
              const host = ref.deref();
              return host?.isConnected && this.onCard(host);
            })
          )
            this.queue.delete(id);
        if (!ready.length) break;
        const recent = ready.filter(([, e]) => this.now() - e.p.created * 1000 < 7 * 24 * 3600000);
        if (recent.length >= 2 && this.visitorTried !== this.route()) {
          this.visitorTried = this.route();
          const page = await this.checker.visitorPage(signal);
          if (!this.current(me, generation)) return;
          const listed = new Set((page?.items || []).map((i) => i.fullname)),
            records: RemovalRecord[] = [];
          for (const [id, e] of recent)
            if (listed.has(id) && !String(e.p.knownState || '').startsWith('removed-')) {
              const rec = record(
                e.p,
                { state: 'visible', confidence: 'verified', why: '', flags: [] },
                'visitor',
                this.now()
              );
              records.push(rec);
              this.queue.delete(id);
              this.known.set(id, rec);
              for (const ref of e.hosts) {
                const host = ref.deref();
                if (host?.isConnected) {
                  this.paint(host, rec);
                  if (this.io) this.unobserveCard(host);
                }
              }
            }
          if (records.length) await this.send({ action: 'record', ...me, records }).catch(() => {});
          continue;
        }
        const [id, e] = ready[0]!;
        this.queue.delete(id);
        const result = await this.checker.checkItem(e.p, { signal });
        if (!this.current(me, generation)) return;
        if (result.denied) {
          if (['busy'].includes(result.denied.reason!)) {
            this.queue.set(id, e);
            await this.checker.delay(2000, signal);
            continue;
          }
          if (result.denied.retryAt) this.pausedUntil = result.denied.retryAt;
          break;
        }
        const rec = result.record!;
        if (rec.state !== 'unknown') {
          this.known.set(id, { ...this.known.get(id), ...rec });
          for (const ref of e.hosts) {
            const host = ref.deref();
            if (host?.isConnected) {
              this.paint(host, rec);
              if (this.io) this.unobserveCard(host);
            }
          }
        }
        if (result.refused) break;
        await this.checker.delay(this.gapMs, signal);
      }
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      this.pumpController = null;
      if (signal.aborted && this.queue.size) this.pump().catch(() => {});
    }
  }
  paint(card: Element, record: KnownItem | null | undefined) {
    if (!env.R.checkEnabled(this.settings as RTSettings, 'removalShowCardStatus')) return;
    const existing = [...card.querySelectorAll('[data-rt-own-removal]')].filter(
      (n) => n.closest('shreddit-post,shreddit-profile-comment,shreddit-comment') === card
    );
    if (!record || record.state === 'visible' || (record.state === 'unknown' && !env.R.uncheckable(record))) {
      for (const n of existing) n.remove();
      return;
    }
    this.badged = true;
    // One red ban icon after the time, as in the Removed view; the wording and the check's age are in its tooltip.
    let pill = existing.shift() as HTMLElement | undefined;
    for (const n of existing) n.remove();
    if (!pill) {
      pill = this.doc.createElement('span');
      pill.dataset.rtOwnRemoval = '';
      pill.className = 'rt-removal-pill rt-own-removal rt-post-indicator';
      pill.tabIndex = 0;
      const ns = 'http://www.w3.org/2000/svg',
        svg = this.doc.createElementNS(ns, 'svg'),
        path = this.doc.createElementNS(ns, 'path');
      for (const [k, v] of Object.entries({
        viewBox: '0 0 24 24',
        'aria-hidden': 'true',
        width: '16',
        height: '16'
      }))
        svg.setAttribute(k, v);
      path.setAttribute('d', 'M5 5l14 14M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20');
      svg.append(path);
      pill.append(svg);
    }
    const label =
      (env.R.STATES[record.state]?.label || 'Couldn’t check') +
      (record.confidence === 'likely' && record.state !== 'removed-unknown' ? ' (likely)' : '');
    pill.dataset.rtLabel = label;
    pill.dataset.rtRemoval = record.state;
    pill.title = [
      label,
      [record.why, checkedAgo(record.checkedAt, this.now())].filter(Boolean).join(' · ')
    ].join('\n');
    pill.setAttribute('role', 'img');
    pill.setAttribute('aria-label', label + '. ' + (record.why || ''));
    if (!pill.isConnected) {
      const time = [...card.querySelectorAll('faceplate-timeago')].find(
        (n) => n.closest('shreddit-post,shreddit-profile-comment,shreddit-comment') === card
      );
      const meta = card.querySelector('[slot="commentMeta"],[slot="credit-bar"],[id^="poster-info-"]');
      if (time) time.after(pill);
      else if (meta) meta.append(pill);
    }
  }
  noteOwnItem(item: { fullname: string; created: number }) {
    if (
      env.R.checkEnabled(this.settings as RTSettings, 'removalFollowUps') &&
      /^t1_[a-z0-9]{1,32}$/.test(item?.fullname || '') &&
      item.created > 0
    )
      this.checker.note([{ fullname: item.fullname, created: Math.floor(item.created) }]);
  }
  destroy() {
    this.dead = true;
    this.generation++;
    this.watch(false);
    this.pumpController?.abort();
    this.checker.destroy();
    globalThis.chrome?.runtime?.onMessage?.removeListener?.(this.message as RTMessageListener);
    this.clearBadges();
    this.known.clear();
    this.queue.clear();
  }
}
