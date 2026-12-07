/* Your own posts and comments: incremental removal checks (docs/own-removal-detection-spec.md §35).
   Checker: runs in a visible, signed-in Reddit tab when the worker grants the account's lease. A run reads your newest
   page signed in and signed out, checks differences one signed-out item at a time, follows up new items, and reads one
   older window (the sweep). Every request goes through the worker's budget (5 a run, 40 an hour, one in flight).
   Monitor: badges your own cards on any Reddit page from the stored results and rechecks the ones on screen whose result
   is due under the freshness policy, one a second, through the same budget. No legacy JSON endpoints. */
import type {
  RemovalCheckResult,
  RemovalChecker,
  RemovalRun,
  RemovalVerdict,
  StoredRemoval,
  WalkPause
} from './discovery/removal-types';
import type { ReadResponse, RedditRead } from './discovery/types';

(() => {
  'use strict';
  if (globalThis.RTOwnRemoval) return;

  interface CheckModeration {
    authorBody?: string;
    category?: string | null;
    removalReason?: string | boolean | null;
    locked?: boolean;
    subredditType?: string;
    quarantined?: boolean;
    visibilityKnown?: boolean;
    nativeRemoved?: boolean;
    native?: boolean;
  }
  interface LastIndexSearch<T> {
    findLastIndex(predicate: (value: T) => boolean): number;
  }
  interface CheckItemInput {
    fullname: string;
    kind: string;
    created: number;
    subreddit?: string;
    permalink?: string;
    title?: string;
    body?: string;
    sig?: string;
    knownState?: string;
    flags?: string[];
    stored?: boolean;
    moderation?: CheckModeration;
  }
  interface CardFacts {
    fullname: string;
    kind: 'comment' | 'post';
    created: number;
    subreddit: string;
    permalink: string;
    sig: string;
    settled: RemovalVerdict | null;
    moderation: CheckModeration;
  }
  interface RemovalRecord {
    fullname: string;
    kind: 'comment' | 'post';
    sub?: string;
    created?: number;
    permalink?: string;
    state: string;
    confidence: string;
    why: string;
    flags: string[];
    checkedAt: number;
    sig: string;
    proof: string;
  }
  interface PublicProofPayload {
    fullname?: string;
    status: string;
    verified?: boolean;
    moderation?: string;
    why?: string;
  }
  interface RedditResponse {
    deferred?: boolean;
    retryAfterMs?: number;
    proof?: PublicProofPayload;
    posts?: CheckItemInput[];
    items?: { fullname: string; created: number; subreddit?: string }[];
    after?: string | null;
    hasMore?: boolean;
    ok?: boolean;
    error?: string;
  }
  type KnownItem = StoredRemoval & { restricted?: boolean; sig?: string };
  interface LeasePlan {
    checkRecent?: boolean;
    recent?: Record<string, KnownItem>;
    followUps?: { fullname: string; created: number; known?: KnownItem }[];
    shownSubs?: string[];
    sweep?: { anchor: string; extend?: boolean; ids?: string[] };
  }
  interface BrokerReply {
    ok?: boolean;
    granted?: boolean;
    reason?: string;
    retryAt?: number;
    leaseId?: string;
    allow?: number;
    plan?: LeasePlan;
    nextFollowUp?: number;
    backoffUntil?: number;
    items?: Record<string, KnownItem>;
    settings?: Partial<RTSettings>;
    error?: string;
  }
  type SendFn = (message: Record<string, unknown>) => Promise<BrokerReply>;
  type RedditFn = (params: Record<string, unknown>, signal?: AbortSignal) => Promise<RedditResponse>;
  type StoredReadFn = (params: Record<string, unknown>, signal?: AbortSignal) => Promise<RedditResponse>;
  interface ArchiveReply {
    ok?: boolean;
    posts?: {
      fullname?: string;
      id?: string;
      author?: string;
      archiveStatus?: string;
      status?: string;
      body?: string;
      title?: string;
      created?: number;
      created_utc?: number;
      retrieved?: number;
      retrieved_on?: number;
    }[];
  }
  type ArchiveFn = (message: Record<string, unknown>) => Promise<ArchiveReply>;
  interface CheckerOptions {
    doc?: Document;
    send?: SendFn;
    reddit?: RedditFn;
    storedRead?: StoredReadFn | null;
    archive?: ArchiveFn;
    now?: () => number;
    identity?: () => RTNativeIdentity | null;
    settings?: () => Partial<RTSettings>;
    idle?: (run: () => void) => () => void;
    quietMs?: number;
    gapMs?: number;
  }
  interface MonitorOptions {
    doc?: Document;
    readSettings?: () => Promise<Partial<RTSettings> | null>;
    send?: SendFn;
    reddit?: RedditFn;
    archive?: ArchiveFn;
    now?: () => number;
    visible?: (node?: Element) => boolean;
    observe?: boolean;
    checker?: Checker;
    gapMs?: number;
  }

  const N = globalThis.RTNativeRemoval!,
    R = globalThis.RTRemovalModel!,
    SCAN_GAP = 300,
    IDENTITY_TTL = 2000,
    MINUTE = 60000;
  const runtime = (message: Record<string, unknown>): Promise<BrokerReply> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error('Removal checks timed out. Refresh this tab.')),
        message.action === 'stored-read' ? 24000 : 10000
      );
      try {
        Promise.resolve(chrome.runtime.sendMessage(message))
          .then(resolve, reject)
          .finally(() => clearTimeout(timer));
      } catch (e) {
        clearTimeout(timer);
        reject(e);
      }
    });
  const bridge: RedditFn = (params, signal) => {
    const read = globalThis.RTPostDiscovery?.redditRead as unknown as RedditFn | undefined;
    if (!read) return Promise.reject(Error('Refresh this Reddit tab to connect removal checks.'));
    return read(params, signal);
  };
  const REFUSED = /HTTP (?:403|429)|rate.?limit|blocked|challenge|humanity/i;
  const cards = 'shreddit-post,shreddit-profile-comment,shreddit-comment';
  const observedAttributes = [
    'user-logged-in',
    'logged-in-user-id',
    'author',
    'author-id',
    'author-name',
    'id',
    'comment-id',
    'thingid',
    'created-timestamp',
    'comment-created-timestamp',
    'ts',
    'permalink',
    'href',
    'slot',
    'post-title',
    'subreddit-name',
    'subreddit-type',
    'quarantined',
    'item-state',
    'removed-by-category',
    'locked',
    'is-locked',
    'hidden',
    'collapsed',
    'data-rt-recovered-text'
  ];
  const inRemoved = (card: Element) => card.closest('[data-rt-ui="removed-feed"],[data-rt-ui="search-feed"]');
  const confirmedVisible = (p: CheckItemInput, proof: PublicProofPayload) =>
    proof.status === 'visible'
      ? { ...author(p), visibilityKnown: false, nativeRemoved: false, removed_by_category: null }
      : { ...author(p), visibilityKnown: false };
  const restrictedSub = (p: CheckItemInput | null | undefined) =>
    ['private', 'employees_only', 'gold_restricted'].includes(
      String(p?.moderation?.subredditType || '').toLowerCase()
    ) || p?.moderation?.quarantined === true;
  function revisionHash(value: string) {
    let h = 0x811c9dc5;
    for (let i = 0; i < value.length; i++) {
      h ^= value.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return value.length.toString(36) + ':' + (h >>> 0).toString(36);
  }
  const sigOf = (p: CheckItemInput | null | undefined) =>
    p?.moderation
      ? revisionHash(
          JSON.stringify([
            p.moderation.category || '',
            p.moderation.nativeRemoved === true,
            p.moderation.locked === true,
            p.body || ''
          ])
        )
      : '';
  const author = (p: CheckItemInput): RTRemovalEvidenceInput => {
    const m = p.moderation || {};
    return {
      kind: p.kind,
      name: p.fullname,
      ...(p.kind === 'post' ? { title: p.title, selftext: p.body } : { body: p.body }),
      created_utc: p.created,
      removed_by_category: m.category,
      locked: m.locked,
      subreddit_type: m.subredditType,
      quarantine: m.quarantined,
      visibilityKnown: p.kind === 'post',
      nativeRemoved: m.nativeRemoved
    };
  };
  const pathOf = (raw: string | undefined) => {
    try {
      const path = new URL(raw!, 'https://www.reddit.com').pathname;
      return /^\/(?:r|user)\/[\w-]+\/comments\/[a-z0-9]+\//i.test(path) && path.length <= 300 ? path : '';
    } catch {
      return '';
    }
  };
  const minimal = (fullname: string, created = 0): CheckItemInput => ({
    fullname,
    kind: fullname.startsWith('t1_') ? 'comment' : 'post',
    created,
    moderation: {}
  });
  // What the signed-in author view settles without a request: posts carry Reddit's removal category (no category means
  // others see it); a deleted item or a private or quarantined community is settled for both kinds. Comments otherwise
  // need a signed-out read.
  function authorVerdict(p: CheckItemInput | null | undefined) {
    if (!p?.moderation || !R) return null;
    const v = R.classify({ author: author(p), archiveStatus: 'off' });
    if (v.state === 'deleted') return v;
    if (restrictedSub(p))
      return {
        ...v,
        state: 'unknown',
        confidence: 'unknown',
        why: 'Can’t check signed out: private or quarantined community.',
        flags: [
          ...new Set([
            ...(v.flags || []),
            p.moderation.quarantined ? 'quarantined-community' : 'private-community'
          ])
        ]
      };
    return p.kind === 'post' && v.state !== 'unknown' ? v : null;
  }
  function record(
    p: CheckItemInput,
    verdict: Pick<RemovalVerdict, 'state' | 'confidence' | 'why' | 'flags'>,
    proof: string,
    checkedAt: number
  ): RemovalRecord {
    return {
      fullname: p.fullname,
      kind: p.kind === 'comment' ? 'comment' : 'post',
      ...(p.subreddit ? { sub: p.subreddit } : {}),
      ...(p.created ? { created: p.created } : {}),
      ...(pathOf(p.permalink) ? { permalink: pathOf(p.permalink) } : {}),
      state: verdict.state,
      confidence: verdict.confidence,
      why: verdict.why || '',
      flags: verdict.flags || [],
      checkedAt,
      sig: p.sig || sigOf(p),
      proof
    };
  }
  function fragmentVerdict(
    p: CheckItemInput,
    proof: PublicProofPayload,
    archive: RTRemovalEvidenceInput | null = null,
    archiveStatus = 'off'
  ) {
    return R.classify({
      author: confirmedVisible(p, proof),
      publicView: { verified: true, visibility: proof.status, moderation: proof.moderation },
      archive,
      archiveStatus
    });
  }
  class Stop extends Error {}
  class Checker implements RemovalChecker {
    declare doc: Document;
    declare send: SendFn;
    declare reddit: RedditFn;
    declare storedRead: StoredReadFn | null;
    declare archive: ArchiveFn;
    declare now: () => number;
    declare identity: () => RTNativeIdentity | null;
    declare settings: () => Partial<RTSettings>;
    declare idle: (run: () => void) => () => void;
    declare quietMs: number;
    declare gapMs: number;
    declare generation: number;
    declare timer: ReturnType<typeof setTimeout> | 0;
    declare lastNav: number;
    declare auto: boolean;
    declare dead: boolean;
    declare onNav: () => void;
    declare onVisibility: () => void;
    declare onHide: () => void;
    declare cancelIdle: (() => void) | null | undefined;
    declare followUpTimer: ReturnType<typeof setTimeout> | 0 | undefined;
    declare nextFollowUp: number | undefined;
    declare periodic: boolean | undefined;
    declare followUps: boolean | undefined;
    declare runningPurpose: string | null | undefined;
    declare runController: AbortController | null | undefined;
    declare controller: AbortController | null | undefined;
    declare leaseHolder: (RTNativeIdentity & { leaseId: string }) | null | undefined;
    declare running: Promise<RemovalRun | null> | null | undefined;
    declare used: number | undefined;

    constructor({
      doc = globalThis.document,
      send = (message) => runtime({ scope: 'rt-removal', ...message }),
      reddit = bridge,
      storedRead,
      archive = (message) => runtime({ scope: 'rt-posts', ...message, pageUrl: location.href }) as Promise<ArchiveReply>,
      now = () => Date.now(),
      identity = () => N.identity(doc),
      settings = () => ({}),
      idle,
      quietMs = 3000,
      gapMs = 1000
    }: CheckerOptions = {}) {
      Object.assign(this, { doc, send, reddit, archive, now, identity, settings, quietMs, gapMs });
      this.storedRead =
        storedRead ||
        (reddit === bridge
          ? async (params, signal) => {
              const cancel = () =>
                this.doc.dispatchEvent(
                  new this.doc.defaultView!.CustomEvent('rt-removal-stored-cancel', { detail: params.leaseId })
                );
              if (signal?.aborted) throw new Stop('cancelled');
              signal?.addEventListener('abort', cancel, { once: true });
              try {
                const response = (await this.send({ action: 'stored-read', ...params })) as unknown as RedditResponse;
                if (!response?.ok) throw Error(response?.error || 'Couldn’t check the saved item.');
                return response;
              } finally {
                signal?.removeEventListener('abort', cancel);
              }
            }
          : null);
      this.generation = 0;
      this.timer = 0;
      this.lastNav = -Infinity;
      this.auto = false;
      this.dead = false;
      this.idle =
        idle ||
        ((run) => {
          const w = doc.defaultView;
          if (typeof w?.requestIdleCallback === 'function') {
            const id = w.requestIdleCallback(run, { timeout: 5000 });
            return () => w.cancelIdleCallback(id);
          }
          const id = setTimeout(run, 0);
          return () => clearTimeout(id);
        });
      this.onNav = () => {
        this.lastNav = performance.now();
      };
      this.onVisibility = () => {
        if (doc.visibilityState === 'hidden') {
          this.clearTimer();
          this.pauseFollowUps();
        } else this.resume(2000);
      };
      this.onHide = () => {
        this.clearTimer();
        this.pauseFollowUps();
        this.reset();
      };
    }
    current(me: RTNativeIdentity, generation: number) {
      const now = this.identity();
      return (
        !this.dead &&
        generation === this.generation &&
        now?.owner === me.owner &&
        now.username.toLowerCase() === me.username.toLowerCase()
      );
    }
    quiet() {
      return this.doc.readyState === 'complete' && performance.now() - this.lastNav >= this.quietMs;
    }
    visible() {
      return this.doc.visibilityState !== 'hidden';
    }
    clearTimer() {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = 0;
      }
      this.cancelIdle?.();
      this.cancelIdle = null;
    }
    pauseFollowUps() {
      clearTimeout(this.followUpTimer);
      this.followUpTimer = 0;
    }
    scheduleFollowUp(at: number | undefined) {
      if (at === undefined) return;
      this.nextFollowUp = at;
      this.pauseFollowUps();
      if (!at || !this.followUps || this.dead || !this.visible()) return;
      this.followUpTimer = setTimeout(
        () => {
          this.followUpTimer = 0;
          if (this.followUps) this.runNow('follow-up').catch(() => {});
        },
        Math.max(1000, at - this.now())
      );
    }
    resume(delay: number) {
      this.schedule(delay);
      // When only follow-ups are on, ask about the saved queue even without a periodic plan.
      if (this.followUps)
        this.scheduleFollowUp(this.nextFollowUp || (!this.periodic ? this.now() + delay : 0));
    }
    enable(on: boolean, { periodic = on, followUps = on } = {}) {
      if (this.auto !== on) {
        this.auto = on;
        const w = this.doc.defaultView!;
        for (const [event, fn] of [
          ['rt-route-change', this.onNav],
          ['popstate', this.onNav],
          ['pageshow', this.onNav],
          ['visibilitychange', this.onVisibility],
          ['pagehide', this.onHide]
        ] as [string, EventListener][])
          (event === 'visibilitychange' ? this.doc : w)[on ? 'addEventListener' : 'removeEventListener'](
            event,
            fn
          );
      }
      if (this.periodic === periodic && this.followUps === followUps) return;
      this.periodic = periodic;
      this.followUps = followUps;
      if (!followUps) {
        this.nextFollowUp = 0;
        this.pauseFollowUps();
      }
      this.resume(5000);
    }
    schedule(delay: number) {
      this.clearTimer();
      if (!this.periodic || this.dead || !this.visible()) return;
      this.timer = setTimeout(
        () => {
          this.timer = 0;
          this.cancelIdle = this.idle(() => {
            this.cancelIdle = null;
            if (this.periodic && !this.dead) this.runNow('recent').catch(() => {});
          });
        },
        Math.max(1000, delay)
      );
    }
    cancelRun(purpose: string) {
      if (this.runningPurpose === purpose) this.runController?.abort();
    }
    // In-flight checks also need these stops when periodic scheduling is off.
    stopOnLeave(controller: AbortController, signal?: AbortSignal) {
      const w = this.doc.defaultView!,
        stop = () => controller.abort(),
        events = ['pagehide', 'popstate', 'rt-route-change', 'pageshow'];
      for (const event of events) w.addEventListener(event, stop, { once: true });
      this.doc.addEventListener('visibilitychange', stop, { once: true });
      signal?.addEventListener('abort', stop, { once: true });
      if (signal?.aborted || !this.visible()) stop();
      return () => {
        for (const event of events) w.removeEventListener(event, stop);
        this.doc.removeEventListener('visibilitychange', stop);
        signal?.removeEventListener('abort', stop);
      };
    }
    reset() {
      this.generation++;
      this.runController?.abort();
      this.controller?.abort();
      this.release();
    }
    release() {
      const me = this.leaseHolder;
      this.leaseHolder = null;
      if (me) Promise.resolve(this.send({ action: 'release', ...me })).catch(() => {});
    }
    /* One run. purpose 'recent' (automatic, every 15 min at most) or 'open' (Removed opened). Returns the records sent,
     or null when no run was granted. */
    async runNow(purpose = 'recent', { signal }: { view?: boolean; signal?: AbortSignal } = {}): Promise<RemovalRun | null> {
      if (this.running) {
        if (purpose === 'follow-up') this.scheduleFollowUp(this.now() + 2000);
        if (purpose === 'recent') this.schedule(2000);
        if (purpose !== 'open') return null;
        await this.running.catch(() => {});
        if (signal?.aborted || (this.running as Promise<RemovalRun | null> | null)) return null;
      }
      const controller = (this.runController = new AbortController()),
        clean = this.stopOnLeave(controller, signal);
      this.runningPurpose = purpose;
      const job = this.runOnce(purpose, controller.signal);
      this.running = job;
      try {
        return await job;
      } finally {
        clean();
        this.running = null;
        this.runningPurpose = null;
        this.runController = null;
      }
    }
    async runOnce(purpose: string, signal: AbortSignal): Promise<RemovalRun | null> {
      const me = this.identity(),
        generation = this.generation;
      if (!me) {
        if (purpose === 'recent') this.schedule(15 * MINUTE);
        if (purpose === 'follow-up') this.scheduleFollowUp(this.now() + 15 * MINUTE);
        return null;
      }
      if (!this.visible() || signal?.aborted) return null;
      if (!this.quiet()) {
        if (purpose === 'recent') {
          this.schedule(this.quietMs);
          return null;
        }
        if (purpose === 'follow-up') {
          this.scheduleFollowUp(this.now() + this.quietMs);
          return null;
        }
        try {
          await this.delay(this.quietMs, signal);
        } catch {
          return null;
        }
        if (!this.quiet() || !this.current(me, generation) || signal?.aborted || !this.visible()) return null;
      }
      let lease: BrokerReply;
      try {
        lease = await this.send({ action: 'lease', purpose, ...me });
      } catch {
        return null;
      }
      if (!lease?.ok) {
        if (purpose === 'recent') this.schedule(15 * MINUTE);
        if (purpose === 'follow-up') this.scheduleFollowUp(this.now() + 15 * MINUTE);
        return null;
      }
      if (!lease.granted) {
        if (purpose === 'follow-up') this.scheduleFollowUp(lease.retryAt || 0);
        else this.scheduleFollowUp(lease.nextFollowUp);
        if (purpose === 'recent')
          this.schedule(
            (lease.retryAt || this.now() + 15 * MINUTE) - this.now() + Math.floor(Math.random() * 20000)
          );
        return { granted: false, reason: lease.reason, retryAt: lease.retryAt, records: [] };
      }
      const holder = (this.leaseHolder = { ...me, leaseId: lease.leaseId! });
      let out: {
        records: RemovalRecord[];
        used: number;
        refused: boolean;
        success?: boolean;
        shownSubs?: string[];
        skipAnchor?: string;
        done?: string[];
        end?: boolean;
        unchecked?: number;
        error?: unknown;
      };
      try {
        out = await this.run(me, generation, lease, signal, purpose);
      } catch (error) {
        out = { records: [], used: this.used || 0, refused: false, error };
      }
      if (this.leaseHolder === holder) this.leaseHolder = null;
      if (!this.current(me, generation)) {
        Promise.resolve(this.send({ action: 'release', ...holder })).catch(() => {});
        return null;
      }
      const report = await Promise.resolve(
        this.send({
          action: 'report',
          ...holder,
          requests: out.used,
          refused: out.refused,
          success: out.success,
          records: signal.aborted ? [] : out.records,
          shownSubs: signal.aborted ? [] : out.shownSubs || [],
          skipAnchor: signal.aborted ? '' : out.skipAnchor,
          done: signal.aborted ? [] : out.done || [],
          ...(typeof out.end === 'boolean' && !signal.aborted ? { end: out.end } : {})
        })
      ).catch(() => null);
      this.scheduleFollowUp(
        report?.nextFollowUp ? Math.max(report.nextFollowUp, report.backoffUntil || 0) : report?.nextFollowUp
      );
      if (purpose === 'recent' && !this.timer)
        this.schedule(signal.aborted ? 5000 : 15 * MINUTE + Math.floor(Math.random() * 30000));
      return {
        granted: true,
        records: report?.ok && !signal.aborted ? out.records : [],
        used: out.used,
        refused: out.refused,
        unchecked: out.unchecked || 0
      } as RemovalRun;
    }
    async run(me: RTNativeIdentity, generation: number, lease: BrokerReply, signal: AbortSignal, purpose: string) {
      const plan = lease.plan || {},
        budget = Math.max(0, Math.min(5, lease.allow || 0)),
        records: RemovalRecord[] = [],
        done: string[] = [],
        shownSubs = new Set<string>(plan.shownSubs || []),
        newSubs = new Set<string>(),
        checked = new Set<string>();
      let used = 0,
        refused = false,
        success = false,
        unchecked = 0,
        end: boolean | undefined,
        skipAnchor: string | undefined;
      this.used = 0;
      const t = () => this.now();
      const request = async (
        params: Record<string, unknown>,
        stored: Record<string, unknown> | null = null
      ): Promise<RedditResponse> => {
        if (refused || used >= budget) throw new Stop('budget');
        if (!this.current(me, generation) || signal.aborted || !this.visible()) throw new Stop('cancelled');
        used++;
        this.used = used;
        for (let attempt = 0; attempt < 40; attempt++) {
          let result: RedditResponse;
          try {
            result =
              stored && this.storedRead
                ? await this.storedRead({ ...me, leaseId: lease.leaseId, ...stored }, signal)
                : await this.reddit(params, signal);
          } catch (error) {
            if (REFUSED.test((error as Error).message || '')) refused = true;
            throw error;
          }
          if (!result?.deferred) {
            if (result && (!result.proof || result.proof.verified === true)) success = true;
            return result;
          }
          await this.delay(Math.min(2000, result.retryAfterMs || 250), signal);
          if (signal.aborted) throw new Stop('cancelled');
        }
        throw Error('Reddit stayed busy.');
      };
      const knownItems: Record<string, KnownItem> = { ...plan.recent };
      const known = (fullname: string) => knownItems[fullname] || null;
      const readKnown = async (posts: CheckItemInput[]) => {
        const fullnames = posts.map((p) => p.fullname).filter((id) => !Object.hasOwn(knownItems, id));
        if (!fullnames.length) return;
        const result = await this.send({ action: 'lookup', ...me, fullnames }).catch(() => null);
        Object.assign(knownItems, result?.items);
      };
      const excluded = (p: CheckItemInput) => {
        const before = known(p.fullname);
        return before?.state === 'deleted' || before?.restricted || (before && R.uncheckable(before));
      };
      const push = (p: CheckItemInput, verdict: Pick<RemovalVerdict, 'state' | 'confidence' | 'why' | 'flags'>, proof: string) => {
        if (checked.has(p.fullname) && proof !== 'fragment') return;
        checked.add(p.fullname);
        records.push(record(p, verdict, proof, t()));
      };
      const newlyRemoved: CheckItemInput[] = [];
      // One signed-out item read; a removal needs this positive proof. A refusal stops the run (and backs off).
      const fragment = async (p: CheckItemInput, { stored = false } = {}) => {
        let result: RedditResponse;
        try {
          result = await request(
            {
              action: 'removal-public',
              owner: me.owner,
              username: me.username,
              fullname: p.fullname,
              ...(stored ? { stored: true } : {}),
              refresh: true
            },
            stored ? { kind: 'fragment', fullname: p.fullname } : null
          );
        } catch (error) {
          if (error instanceof Stop) throw error;
          result = { proof: { status: 'unknown', verified: false, why: (error as Error).message } };
        }
        const proof = result?.proof;
        if (
          proof?.verified === true &&
          proof.fullname === p.fullname &&
          ['visible', 'removed', 'deleted'].includes(proof.status)
        ) {
          const v = fragmentVerdict(p, proof);
          push(p, v, 'fragment');
          if (v.removed && !String(known(p.fullname)?.state || '').startsWith('removed-'))
            newlyRemoved.push(p);
          return v;
        }
        if (REFUSED.test(proof?.why || '')) refused = true;
        records.push(
          record(
            p,
            {
              state: 'unknown',
              confidence: 'unknown',
              why: proof?.why || 'Couldn’t check: the check failed.',
              flags: []
            },
            'fragment',
            t()
          )
        );
        return null;
      };
      const reserve = () =>
        plan.sweep ? 2 + (plan.sweep.ids?.length && Math.floor(t() / (15 * MINUTE)) % 2 === 1 ? 1 : 0) : 0;
      try {
        if (purpose === 'follow-up') {
          for (const item of plan.followUps || []) {
            if (used >= budget || refused) break;
            if (item.known?.restricted || item.known?.state === 'deleted') {
              done.push(item.fullname);
              continue;
            }
            if (item.known) knownItems[item.fullname] = item.known;
            const verdict = await fragment(minimal(item.fullname, item.created), { stored: true });
            if (verdict || !refused) done.push(item.fullname);
          }
          if (
            newlyRemoved.length &&
            this.settings().archiveDiscovery === true &&
            this.current(me, generation) &&
            !signal.aborted
          )
            await this.label(me, newlyRemoved, records);
          return { records, used, refused, success, done };
        }
        let own: RedditResponse | null = null,
          visitor: RedditResponse | null = null,
          singles = 0;
        if (plan.checkRecent !== false) {
          // 1. Your newest page, signed in and as a signed-out visitor.
          own = await request({ action: 'removal-own-page', owner: me.owner, username: me.username });
          await readKnown(own?.posts || []);
          try {
            visitor = await request({
              action: 'removal-public-profile',
              owner: me.owner,
              username: me.username
            });
          } catch (error) {
            if (error instanceof Stop) throw error;
          }
          const seen = new Set((visitor?.items || []).map((item) => item.fullname));
          for (const item of visitor?.items || [])
            if (item.subreddit) {
              shownSubs.add(item.subreddit);
              newSubs.add(item.subreddit);
            }
          const fresh: CheckItemInput[] = [];
          for (const p of own?.posts || []) {
            if (excluded(p)) continue;
            const settled = authorVerdict(p),
              before = known(p.fullname);
            if (settled) {
              if (
                settled.state === 'visible' &&
                before?.state?.startsWith('removed-') &&
                R.isDue({ ...before, fullname: p.fullname }, t())
              )
                fresh.push(p);
              else if (settled.state !== 'visible' || !before?.state?.startsWith('removed-'))
                push(p, settled, 'author');
              continue;
            }
            if (p.kind !== 'comment') continue;
            if (seen.has(p.fullname) && !String(before?.state || '').startsWith('removed-')) {
              push(p, { state: 'visible', confidence: 'verified', why: '', flags: [] }, 'visitor');
              continue;
            }
            // The visitor's page 1 is a cached copy that lags minutes: a comment younger than 10 minutes waits for the next run.
            if (t() - p.created * 1000 < 10 * MINUTE && !seen.has(p.fullname)) {
              if (!before)
                push(
                  p,
                  {
                    state: 'unknown',
                    confidence: 'unknown',
                    why: 'Waiting for the signed-out profile to update.',
                    flags: []
                  },
                  'author'
                );
              unchecked++;
              continue;
            }
            // Communities the visitor profile never shows are hidden by profile curation, not removed: only when due.
            const curated =
              visitor && shownSubs.size && p.subreddit && !shownSubs.has(String(p.subreddit).toLowerCase());
            if (curated && before && !R.isDue({ ...before, fullname: p.fullname }, t())) continue;
            fresh.push(p);
          }
          // 2. Follow-ups of new items (~2 and ~60 min after posting), then the newest differences: at most 3 single reads.
          const follow: CheckItemInput[] = (plan.followUps || [])
            .filter((f) => !f.known?.restricted && f.known?.state !== 'deleted' && !checked.has(f.fullname))
            .map((f) => ({
              ...((own?.posts || []).find((p) => p.fullname === f.fullname) ||
                minimal(f.fullname, f.created)),
              stored: !(own?.posts || []).some((p) => p.fullname === f.fullname)
            }));
          const queue = [
            ...follow,
            ...fresh
              .filter((p) => !follow.some((f) => f.fullname === p.fullname))
              .sort((a, b) => b.created - a.created)
          ];
          for (const p of queue) {
            if (singles >= 3 || used >= budget - reserve()) break;
            singles++;
            await fragment(p, { stored: p.stored === true });
            if (follow.includes(p) && !refused) done.push(p.fullname);
          }
          unchecked += Math.max(0, queue.length - singles);
        }
        // 3. The sweep: one older window, signed in and signed out, with a cursor built from a stored item.
        const sweep = plan.sweep;
        if (sweep?.anchor && used + 2 <= budget && !refused) {
          const window = await request(
            {
              action: 'removal-own-page',
              owner: me.owner,
              username: me.username,
              anchor: sweep.anchor,
              stored: true
            },
            { kind: 'own-window', fullname: sweep.anchor, template: own?.after }
          );
          await readKnown(window?.posts || []);
          if (sweep.extend && (!window?.posts?.length || !window.hasMore)) end = true;
          let out: RedditResponse | null = null;
          try {
            out = await request(
              {
                action: 'removal-public-profile',
                owner: me.owner,
                username: me.username,
                anchor: sweep.anchor,
                stored: true
              },
              { kind: 'visitor-window', fullname: sweep.anchor, template: visitor?.after }
            );
          } catch (error) {
            if (error instanceof Stop) throw error;
          }
          const beforeWindow = unchecked;
          const listed = new Set((out?.items || []).map((i) => i.fullname)),
            times = (out?.items || []).map((i) => i.created).filter((x) => x > 0);
          for (const item of out?.items || [])
            if (item.subreddit) {
              shownSubs.add(item.subreddit);
              newSubs.add(item.subreddit);
            }
          // Coverage: the visitor page is trusted only over the time span it actually listed; outside it nothing is known.
          const covered = (p: CheckItemInput) =>
            times.length > 0 && p.created >= Math.min(...times) && p.created <= Math.max(...times);
          const differ: CheckItemInput[] = [];
          for (const p of window?.posts || []) {
            if (excluded(p)) continue;
            const settled = authorVerdict(p);
            if (settled) {
              if (settled.state === 'visible' && known(p.fullname)?.state?.startsWith('removed-')) {
                if ((sweep.ids || []).includes(p.fullname)) differ.push(p);
              } else push(p, settled, 'author');
              continue;
            }
            if (p.kind !== 'comment') continue;
            if (listed.has(p.fullname) && !String(known(p.fullname)?.state || '').startsWith('removed-')) {
              push(p, { state: 'visible', confidence: 'verified', why: '', flags: [] }, 'visitor');
              continue;
            }
            if (
              (listed.has(p.fullname) || covered(p)) &&
              (!known(p.fullname) || (sweep.ids || []).includes(p.fullname))
            )
              differ.push(p);
            else if (!known(p.fullname) || (sweep.ids || []).includes(p.fullname)) {
              if (!known(p.fullname))
                push(
                  p,
                  {
                    state: 'unknown',
                    confidence: 'unknown',
                    why: 'The signed-out profile did not cover this item.',
                    flags: []
                  },
                  'author'
                );
              unchecked++;
            }
          }
          for (const p of differ.sort((a, b) => b.created - a.created)) {
            if (used >= budget || refused) break;
            if (this.storedRead && !known(p.fullname)) {
              push(
                p,
                {
                  state: 'unknown',
                  confidence: 'unknown',
                  why: 'Waiting for a signed-out item check.',
                  flags: []
                },
                'author'
              );
              unchecked++;
              continue;
            }
            await fragment(p, { stored: Boolean(this.storedRead) });
          }
          unchecked += differ.filter((p) => !checked.has(p.fullname)).length;
          if (!refused && unchecked > beforeWindow) skipAnchor = sweep.anchor;
        }
      } catch (error) {
        // Out of budget or refused: keep what was settled. Cancelled (account, page or visibility change): report nothing.
        if (
          (error instanceof Stop && error.message === 'cancelled') ||
          (/cancel/i.test((error as Error).message || '') && !this.current(me, generation))
        )
          return { records: [], used, refused, done: [] };
      }
      // Who removed a newly removed comment: one batched archive lookup, only with “Use the archive” on.
      if (
        newlyRemoved.length &&
        this.settings().archiveDiscovery === true &&
        this.current(me, generation) &&
        !signal.aborted
      )
        await this.label(me, newlyRemoved, records);
      return {
        records,
        used,
        refused,
        success,
        skipAnchor,
        shownSubs: [...newSubs].slice(0, 100),
        done,
        end,
        unchecked
      };
    }
    async label(me: RTNativeIdentity, posts: CheckItemInput[], records: RemovalRecord[]) {
      for (const kind of ['comment'] as const) {
        const group = [
          ...new Map(posts.filter((p) => p.kind === kind).map((p) => [p.fullname, p])).values()
        ].slice(0, 100);
        if (!group.length) continue;
        let response: ArchiveReply | null = null;
        try {
          response = await this.archive({
            action: 'archive-removal',
            monitor: true,
            ...me,
            kind,
            ids: group.map((p) => p.fullname.slice(3))
          });
          if (!response?.ok) response = null;
        } catch {}
        for (const p of group) {
          const raw = response?.posts?.find(
              (a) =>
                (a.fullname || ((kind as string) === 'post' ? 't3_' : 't1_') + a.id) === p.fullname &&
                a.author?.toLowerCase() === me.username.toLowerCase()
            ),
            i = (records as RemovalRecord[] & LastIndexSearch<RemovalRecord>).findLastIndex(
              (r) => r.fullname === p.fullname && r.proof === 'fragment'
            );
          if (i < 0) continue;
          const body =
              raw?.archiveStatus === 'removed' || raw?.status === 'removed' ? '[removed]' : raw?.body,
            archive: RTRemovalEvidenceInput | null = raw
              ? {
                  kind,
                  ...((kind as string) === 'post' ? { title: raw.title || '', selftext: body } : { body }),
                  created_utc: raw.created || raw.created_utc,
                  retrieved_on: raw.retrieved || raw.retrieved_on
                }
              : null;
          const v = fragmentVerdict(
            p,
            { status: 'removed' },
            archive,
            response ? (archive ? 'ok' : 'missing') : 'failed'
          );
          if (v.removed)
            records[i] = {
              ...records[i]!,
              state: v.state,
              confidence: v.confidence,
              why: v.why,
              flags: v.flags
            };
        }
      }
    }
    /* One signed-out check outside a run (on-screen cards, Removed's scroll rechecks): no 15-minute wait, but the same
     budget, single lease and backoff. Returns {record} or {denied:{reason,retryAt}}. */
    async checkItem(
      p: CheckItemInput,
      { view = false, stored = false, signal }: { view?: boolean; stored?: boolean; signal?: AbortSignal } = {}
    ): Promise<RemovalCheckResult> {
      const me = this.identity(),
        generation = this.generation;
      if (!me || !this.visible() || signal?.aborted) return { denied: { reason: 'hidden' } };
      if (!R || restrictedSub(p) || R.uncheckable({ state: p.knownState, flags: p.flags }))
        return { denied: { reason: 'restricted' } };
      if (stored) {
        const result = await this.send({ action: 'lookup', ...me, fullnames: [p.fullname] }).catch(
          () => null
        );
        const item = result?.items?.[p.fullname];
        if (!item || R.uncheckable(item)) return { denied: { reason: 'restricted' } };
      }
      let grant: BrokerReply;
      try {
        grant = await this.send({ action: 'lease', purpose: view ? 'scroll' : 'item', ...me });
      } catch (error) {
        return { denied: { reason: 'error', why: (error as Error).message } as { reason: string } };
      }
      if (!grant?.ok || !grant.granted)
        return { denied: { reason: grant?.reason || 'off', retryAt: grant?.retryAt } };
      const holder = (this.leaseHolder = { ...me, leaseId: grant.leaseId! });
      const controller = (this.controller = new AbortController());
      const clean = this.stopOnLeave(controller, signal);
      let proof: PublicProofPayload | null | undefined = null,
        used = 0,
        refused = false;
      try {
        if (controller.signal.aborted || !this.current(me, generation)) throw Error('cancelled');
        used = 1;
        const result =
          stored && this.storedRead
            ? await this.storedRead({ ...holder, kind: 'fragment', fullname: p.fullname }, controller.signal)
            : await this.reddit(
                {
                  action: 'removal-public',
                  owner: me.owner,
                  username: me.username,
                  fullname: p.fullname,
                  ...(stored ? { stored: true } : {}),
                  refresh: true
                },
                controller.signal
              );
        proof = result?.deferred ? null : result?.proof;
        if (result?.deferred) used = 0;
      } catch (error) {
        if (REFUSED.test((error as Error).message || '')) refused = true;
      }
      if (REFUSED.test(proof?.why || '')) refused = true;
      const ok =
        proof?.verified === true &&
        proof.fullname === p.fullname &&
        ['visible', 'removed', 'deleted'].includes(proof.status);
      let rec = record(
        p,
        ok
          ? fragmentVerdict(p, proof!)
          : {
              state: 'unknown',
              confidence: 'unknown',
              why: proof?.why || 'Couldn’t check: the check failed.',
              flags: []
            },
        'fragment',
        this.now()
      );
      if (
        ok &&
        !controller.signal.aborted &&
        this.current(me, generation) &&
        rec.state.startsWith('removed-') &&
        this.settings().archiveDiscovery === true &&
        !String(p.knownState || '').startsWith('removed-')
      ) {
        const records = [rec];
        await this.label(me, [p], records);
        rec = records[0]!;
      }
      clean();
      if (this.controller === controller) this.controller = null;
      if (this.leaseHolder === holder) this.leaseHolder = null;
      if (!this.current(me, generation)) {
        await this.send({ action: 'release', ...holder }).catch(() => {});
        return { denied: { reason: 'account' } };
      }
      const cancelled = controller.signal.aborted || !this.visible(),
        report = await this.send({
          action: 'report',
          ...holder,
          requests: used,
          refused,
          success: ok,
          records: cancelled ? [] : [rec]
        }).catch(() => null);
      return cancelled || !report?.ok
        ? { denied: { reason: cancelled ? 'cancelled' : 'error' } }
        : { record: rec, refused, retryAt: report.backoffUntil };
    }
    // A signed-out read of your profile's newest page, for several stale comments on screen at once (one request).
    async visitorPage(signal: AbortSignal) {
      try {
        return await this.itemRead({ action: 'removal-public-profile' }, { signal });
      } catch {
        return null;
      }
    }
    // Manual walks and a shared on-screen visitor read use one grant for each Reddit request.
    async itemRead(
      parameters: object,
      {
        signal,
        manual = false,
        wait = false,
        read = this.reddit as unknown as RedditRead,
        onPause
      }: {
        signal?: AbortSignal;
        manual?: boolean;
        wait?: boolean;
        read?: RedditRead;
        onPause?: (grant?: WalkPause) => void;
      } = {}
    ): Promise<ReadResponse> {
      const me = this.identity(),
        generation = this.generation;
      if (!me) throw Error('The signed-in account changed.');
      const controller = new AbortController(),
        clean = this.stopOnLeave(controller, signal);
      let holder: (RTNativeIdentity & { leaseId: string }) | undefined,
        used = 0,
        refused = false,
        success = false;
      const live = () =>
        !controller.signal.aborted && !signal?.aborted && this.visible() && this.current(me, generation);
      try {
        for (;;) {
          if (!live()) throw Error('Post request cancelled.');
          const grant = await this.send({ action: 'lease', purpose: manual ? 'manual' : 'item', ...me });
          if (grant?.granted) {
            holder = this.leaseHolder = { ...me, leaseId: grant.leaseId! };
            break;
          }
          if (wait && grant?.reason === 'busy') {
            await this.delay(1000, controller.signal);
            continue;
          }
          if (wait && ['budget', 'backoff'].includes(grant?.reason!) && grant.retryAt! > this.now()) {
            onPause?.(grant as WalkPause);
            try {
              await this.delay(grant.retryAt! - this.now(), controller.signal);
            } finally {
              onPause?.(null as unknown as WalkPause);
            }
            continue;
          }
          const message =
            grant?.reason === 'budget'
              ? 'This hour’s removal checks are used up.'
              : grant?.reason === 'backoff'
                ? 'Reddit paused removal checks.'
                : 'Another check is in progress.';
          throw Object.assign(Error(message), { removalPause: grant?.retryAt || 0 });
        }
        if (!live()) throw Error('Post request cancelled.');
        used = 1;
        const result = await read({ ...parameters, ...me } as Parameters<RedditRead>[0], controller.signal);
        if ((result as RedditResponse)?.deferred) used = 0;
        refused = REFUSED.test((result as RedditResponse)?.proof?.why || '');
        success = !(result as RedditResponse)?.deferred && (!(result as RedditResponse)?.proof || (result as RedditResponse).proof!.verified === true);
        return result;
      } catch (error) {
        refused = REFUSED.test((error as Error).message || '');
        throw error;
      } finally {
        clean();
        if (this.leaseHolder === holder) this.leaseHolder = null;
        if (holder)
          await this.send({ action: 'report', ...holder, requests: used, refused, success }).catch(() => {});
      }
    }
    delay(ms: number, signal?: AbortSignal) {
      return new Promise<void>((resolve, reject) => {
        const cancel = () => {
          clearTimeout(timer);
          reject(Error('Post request cancelled.'));
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', cancel);
          resolve();
        }, ms);
        signal?.addEventListener('abort', cancel, { once: true });
        if (signal?.aborted) cancel();
      });
    }
    // Your own new comment (unread-comments' self-reply credit): follow it up at about 2 and 60 minutes.
    note(items: { fullname: string; created: number }[]) {
      const me = this.identity();
      if (!me || !this.followUps || !items.length) return;
      return Promise.resolve(this.send({ action: 'enqueue', ...me, items }))
        .then((result) => {
          if (this.followUps && this.identity()?.owner === me.owner)
            this.scheduleFollowUp(result?.nextFollowUp);
          return result;
        })
        .catch(() => null);
    }
    destroy() {
      this.dead = true;
      this.enable(false);
      this.reset();
    }
  }
  interface QueueEntry {
    p: CheckItemInput;
    hosts: WeakRef<Element>[];
  }
  class Monitor {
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
    declare message: (m: Record<string, unknown>, sender: RTMessageSender, respond: (res: unknown) => void) => boolean | void;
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
      archive = (message) => runtime({ scope: 'rt-posts', ...message, pageUrl: location.href }) as Promise<ArchiveReply>,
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
          respond(N.identity(doc));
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
      const item = N.item(card, me);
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
      const value = N.identity(this.doc);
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
      const on = (key: string, config: Partial<RTSettings> = cfg) => R.checkEnabled(config as RTSettings, key),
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
      const browsing = R.checkEnabled(this.settings as RTSettings, 'removalCheckBrowsing'),
        showStatus = R.checkEnabled(this.settings as RTSettings, 'removalShowCardStatus');
      const followUps = R.checkEnabled(this.settings as RTSettings, 'removalFollowUps'),
        t = this.now(),
        fresh = (p: CardFacts) => p.created > 0 && t - p.created * 1000 < 10 * MINUTE && p.created * 1000 <= t + 5000;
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
              (R.screenStale(stored, t) && settled.state !== 'unknown'))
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
          !R.uncheckable(stored || p) &&
          (!stored ||
            R.isDue({ ...stored, fullname: p.fullname, created: p.created }, t) ||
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
      if (!R.checkEnabled(this.settings as RTSettings, 'removalShowCardStatus')) return;
      const existing = [...card.querySelectorAll('[data-rt-own-removal]')].filter(
        (n) => n.closest('shreddit-post,shreddit-profile-comment,shreddit-comment') === card
      );
      if (!record || record.state === 'visible' || (record.state === 'unknown' && !R.uncheckable(record))) {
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
        (R.STATES[record.state]?.label || 'Couldn’t check') +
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
        R.checkEnabled(this.settings as RTSettings, 'removalFollowUps') &&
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
  const checkedAgo = (at: number, now?: number) => R.checkedAgo(at, now);
  globalThis.RTOwnRemoval = Object.freeze({ Monitor, Checker, checkedAgo, authorVerdict });
  if (window.top === window && globalThis.chrome?.runtime?.id && location.hostname !== 'old.reddit.com')
    globalThis.RTOwnRemovalInstance = new Monitor();
})();
