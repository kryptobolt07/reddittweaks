/* RemovalChecker: paced signed-in/signed-out reads of your own newest items. */
import { bridge, runtime } from './broker';
import { env } from './env';
import {
  MINUTE,
  REFUSED,
  Stop,
  author,
  authorVerdict,
  cards,
  fragmentVerdict,
  minimal,
  record,
  restrictedSub
} from './facts';
import type {
  RemovalCheckResult,
  RemovalChecker,
  RemovalRun,
  RemovalVerdict,
  WalkPause
} from '../discovery/removal-types';
import type { ReadResponse, RedditRead } from '../discovery/types';
import type {
  ArchiveFn,
  ArchiveReply,
  BrokerReply,
  CheckerOptions,
  CheckItemInput,
  KnownItem,
  LastIndexSearch,
  PublicProofPayload,
  RedditFn,
  RedditResponse,
  RemovalRecord,
  SendFn,
  StoredReadFn
} from './types';

export class Checker implements RemovalChecker {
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
    archive = (message) =>
      runtime({ scope: 'rt-posts', ...message, pageUrl: location.href }) as Promise<ArchiveReply>,
    now = () => Date.now(),
    identity = () => env.N.identity(doc),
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
              const response = (await this.send({
                action: 'stored-read',
                ...params
              })) as unknown as RedditResponse;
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
    if (this.followUps) this.scheduleFollowUp(this.nextFollowUp || (!this.periodic ? this.now() + delay : 0));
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
  async runNow(
    purpose = 'recent',
    { signal }: { view?: boolean; signal?: AbortSignal } = {}
  ): Promise<RemovalRun | null> {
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
  async run(
    me: RTNativeIdentity,
    generation: number,
    lease: BrokerReply,
    signal: AbortSignal,
    purpose: string
  ) {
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
      return before?.state === 'deleted' || before?.restricted || (before && env.R.uncheckable(before));
    };
    const push = (
      p: CheckItemInput,
      verdict: Pick<RemovalVerdict, 'state' | 'confidence' | 'why' | 'flags'>,
      proof: string
    ) => {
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
        if (v.removed && !String(known(p.fullname)?.state || '').startsWith('removed-')) newlyRemoved.push(p);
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
              env.R.isDue({ ...before, fullname: p.fullname }, t())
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
          if (curated && before && !env.R.isDue({ ...before, fullname: p.fullname }, t())) continue;
          fresh.push(p);
        }
        // 2. Follow-ups of new items (~2 and ~60 min after posting), then the newest differences: at most 3 single reads.
        const follow: CheckItemInput[] = (plan.followUps || [])
          .filter((f) => !f.known?.restricted && f.known?.state !== 'deleted' && !checked.has(f.fullname))
          .map((f) => ({
            ...((own?.posts || []).find((p) => p.fullname === f.fullname) || minimal(f.fullname, f.created)),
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
        const body = raw?.archiveStatus === 'removed' || raw?.status === 'removed' ? '[removed]' : raw?.body,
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
    if (!env.R || restrictedSub(p) || env.R.uncheckable({ state: p.knownState, flags: p.flags }))
      return { denied: { reason: 'restricted' } };
    if (stored) {
      const result = await this.send({ action: 'lookup', ...me, fullnames: [p.fullname] }).catch(() => null);
      const item = result?.items?.[p.fullname];
      if (!item || env.R.uncheckable(item)) return { denied: { reason: 'restricted' } };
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
      success =
        !(result as RedditResponse)?.deferred &&
        (!(result as RedditResponse)?.proof || (result as RedditResponse).proof!.verified === true);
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
