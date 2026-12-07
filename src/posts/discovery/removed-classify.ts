import type { Discovery } from './controller';
import type { NativeIdentity } from '../native-removal';
import type { ProfileRoute, DiscoveryPost } from './types';
import type { PublicProof } from './removal-types';

export const removedClassifyMethods = {
  async classifyRemoved(
    this: Discovery,
    items: DiscoveryPost[],
    context: ProfileRoute,
    source = 'overview',
    { pool = false }: { pool?: boolean } = {}
  ) {
    const R = globalThis.RTRemovalModel,
      state = this.listState;
    if (!R || !state) return;
    state.removalNotes ||= new Set();
    const author = (post: DiscoveryPost) => {
      const m = post.moderation || {};
      return {
        kind: post.kind === 'comment' ? 'comment' : 'post',
        name: post.fullname,
        body: m.authorBody ?? post.body,
        selftext: m.authorBody ?? post.body,
        ...(post.kind === 'comment' ? {} : { title: post.title || '' }),
        created_utc: post.created,
        removed_by_category: m.category ?? null,
        removal_reason: m.removalReason || null,
        locked: m.locked === true,
        subreddit_type: m.subredditType || 'public',
        quarantine: m.quarantined === true,
        visibilityKnown: m.visibilityKnown !== false,
        nativeRemoved: m.nativeRemoved === true
      };
    };
    const publicProofs = new Map<string, PublicProof>(),
      me = globalThis.RTNativeRemoval?.identity(document),
      generation = this.generation,
      current = () => this.listState === state && this.context === context && this.generation === generation;
    state.publicChecks = Boolean(me && me.username.toLowerCase() === context.username.toLowerCase());
    // Spec §18 P6: signed-out results checked recently (kept per account by the worker) are reused, so reopening the
    // view only reads what is new. Text is never stored.
    if (state.publicChecks && !state.cache) {
      state.cache = new Map();
      try {
        const r = await this.removalCache({
          action: 'proofs-load',
          owner: me!.owner,
          username: me!.username
        });
        for (const [fullname, proof] of Object.entries(r?.proofs || {})) state.cache.set(fullname, proof);
      } catch {}
      if (!current()) return;
    }
    if (state.cache)
      for (const post of items) {
        const cached = state.cache.get(post.fullname);
        if (cached)
          publicProofs.set(post.fullname, {
            fullname: post.fullname,
            status: cached.status,
            verified: true,
            source: 'cache',
            checkedAt: cached.checkedAt
          });
      }
    // Spec §18: compare with your profile as a signed-out visitor sees it (bulk, page by page). Only items the visitor
    // didn't see get a direct signed-out check, paced.
    const allowed = (post: DiscoveryPost) =>
      !['private', 'employees_only', 'gold_restricted'].includes(post.moderation?.subredditType!) &&
      !post.moderation?.quarantined &&
      !/^\[deleted\]$/i.test((post.moderation?.authorBody ?? post.body ?? '').trim()) &&
      !['deleted', 'author'].includes(post.moderation?.category!);
    const uncached = items.filter((post) => !publicProofs.has(post.fullname) && allowed(post));
    const visitor =
      state.publicChecks && uncached.length ? await this.visitorPages(uncached, me!, source) : null;
    if (state.publicChecks && !current()) return;
    state.directChecks ||= 0;
    state.hiddenChecks ||= 0;
    // Communities a visitor never sees on your profile are hidden by your profile settings (Reddit's profile
    // curation), not removed: their items get a smaller budget of their own, after the real differences.
    const shownSub = (post: DiscoveryPost) =>
      !visitor ||
      visitor.failed ||
      !visitor.subs.size ||
      visitor.subs.has(String(post.subreddit || '').toLowerCase());
    if (visitor)
      for (const post of uncached)
        if (visitor.seen.has(post.fullname))
          publicProofs.set(post.fullname, {
            fullname: post.fullname,
            status: 'visible',
            verified: true,
            source: 'signed-out-profile'
          });
    // Verify current visibility before asking the archive. Missing profile entries may simply be curated or stale.
    const unseen = uncached.filter((post) => !publicProofs.has(post.fullname));
    const ordered = [...unseen.filter(shownSub), ...unseen.filter((post) => !shownSub(post))];
    if (me && me.username.toLowerCase() === context.username.toLowerCase())
      for (const post of ordered) {
        if (!current()) return;
        if (globalThis.RTNativeRemoval!.identity(document)?.owner !== me.owner)
          throw Error('The signed-in account changed.');
        const hidden = !shownSub(post);
        if (hidden)
          state.removalNotes.add(
            'Some items are in communities a signed-out visitor doesn’t see on your profile (likely hidden by your profile settings); those were checked one by one.'
          );
        // Every remaining item gets one paced signed-out check (about one a second); a refusal stops the rest.
        if (state.directStopped) {
          publicProofs.set(post.fullname, { status: 'unknown', verified: false });
          continue;
        }
        if (hidden) state.hiddenChecks++;
        else state.directChecks++;
        const gap = this.removalGapMs ?? 1000,
          wait = state.lastDirect ? Math.max(0, gap - (Date.now() - state.lastDirect)) : 0;
        if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
        state.lastDirect = Date.now();
        if (!current()) return;
        try {
          const result = await this.request({
            action: 'removal-public',
            owner: me.owner,
            username: me.username,
            fullname: post.fullname
          });
          if (!current()) return;
          const proof = result.proof;
          if (proof?.verified === true && proof.fullname === post.fullname)
            publicProofs.set(post.fullname, proof);
          else {
            publicProofs.set(post.fullname, { status: 'unknown', verified: false });
            state.removalNotes.add(
              'Some signed-out checks were unavailable. Missing results are not removal evidence.'
            );
            if (/HTTP 403|HTTP 429|rate limit|blocked/i.test(proof?.why || '')) {
              state.directStopped = true;
              state.removalNotes.add(
                'Reddit paused signed-out checks, so the rest weren’t checked. Refresh later to continue.'
              );
            }
          }
        } catch (error) {
          if (!current()) return;
          if (
            globalThis.RTNativeRemoval!.identity(document)?.owner !== me.owner ||
            /account changed/i.test((error as Error).message)
          )
            throw Error('The signed-in account changed.');
          publicProofs.set(post.fullname, { status: 'unknown', verified: false });
          state.removalNotes.add(
            'Some signed-out checks were unavailable. Missing results are not removal evidence.'
          );
        }
      }
    const candidates = items.filter((post) => {
        const proof = publicProofs.get(post.fullname),
          verdict = R.classify({
            author: { ...author(post), visibilityKnown: false },
            publicView: proof?.verified
              ? { verified: true, visibility: proof.status, moderation: proof.moderation }
              : proof
                ? { status: 'failed' }
                : null,
            archiveStatus: 'off'
          });
        return (
          (post.kind === 'comment' || post.moderation?.native) &&
          !['visible', 'deleted', 'removed-mod', 'removed-auto', 'removed-admin', 'removed-filter'].includes(
            verdict.state
          ) &&
          !['private', 'employees_only', 'gold_restricted'].includes(post.moderation?.subredditType!) &&
          !post.moderation?.quarantined
        );
      }),
      archives = new Map<string, DiscoveryPost>();
    let archiveStatus = this.settings.archiveDiscovery ? 'ok' : 'off';
    // Items needing archive evidence are looked up together. During a profile walk (pool) the lookups of several pages
    // share one Arctic Shift request (spec §31) and their verdicts follow when it answers; everything else is
    // classified now, exactly as before.
    const classify = (
      posts: DiscoveryPost[],
      archives: Map<string, DiscoveryPost>,
      statusOf: (post: DiscoveryPost) => string
    ) => {
      for (const post of posts) {
        const archived = archives.get(post.fullname),
          archive = archived
            ? {
                kind: post.kind === 'comment' ? 'comment' : 'post',
                ...(post.kind === 'comment' ? {} : { title: archived.title || '' }),
                body: archived.archiveStatus === 'removed' ? '[removed]' : archived.body,
                created_utc: archived.created,
                retrieved_on: archived.retrieved || 0
              }
            : null;
        const proof = publicProofs.get(post.fullname),
          publicView = proof?.verified
            ? { verified: true, visibility: proof.status, moderation: proof.moderation }
            : proof
              ? { status: 'failed' }
              : null,
          status = statusOf(post);
        if (proof) post.publicStatus = proof.verified ? proof.status : 'unknown';
        post.removal = R.classify({
          author: { ...author(post), ...(proof ? { visibilityKnown: false } : {}) },
          publicView,
          archive,
          archiveStatus: archive ? 'ok' : post.kind === 'comment' && status === 'ok' ? 'missing' : status
        });
      }
    };
    const lookup = archiveStatus === 'ok' ? candidates : [],
      waiting = new Set(lookup);
    classify(
      items.filter((post) => !waiting.has(post)),
      archives,
      () => archiveStatus
    );
    if (lookup.length) {
      const task = this.archiveLookup(lookup, context, me).then(({ archives: found, failed }) => {
        if (!current()) return;
        classify(lookup, found, (post) =>
          failed.has(post.kind === 'comment' ? 'comment' : 'post') ? 'failed' : 'ok'
        );
        if (state.publicChecks && me)
          this.recordWalk(
            lookup.filter(
              (post) =>
                publicProofs.get(post.fullname)?.verified &&
                publicProofs.get(post.fullname)!.source !== 'cache'
            ),
            me
          );
        if (pool) {
          this.mergeArchiveHistory();
          this.renderOwnList();
        }
      });
      if (pool) (state.archiveLookups ||= []).push(task);
      else {
        this.flushArchiveLookups(state);
        await task;
        if (!current()) return;
      }
    }
    // Keep this batch's verdicts (state, time and item facts; never text) in the account's item map (spec §35), which
    // also serves as the next walk's signed-out cache. Pooled archive verdicts are recorded when they answer.
    if (state.publicChecks && me) {
      const fresh = new Set(
        [...publicProofs]
          .filter(([, proof]) => proof?.verified && proof.source !== 'cache')
          .map(([fullname]) => fullname)
      );
      for (const [fullname, proof] of publicProofs)
        if (fresh.has(fullname))
          state.cache?.set(fullname, {
            status: proof.status!,
            checkedAt: Number(proof.checkedAt) || Date.now()
          });
      this.recordWalk(
        items.filter((post) => !waiting.has(post) && (fresh.has(post.fullname) || post.moderation?.category)),
        me
      );
    }
  },

  recordWalk(this: Discovery, posts: DiscoveryPost[], me: NativeIdentity) {
    const t = Date.now(),
      records = posts
        .filter((post) => post.removal && post.removal.state !== 'unknown')
        .map((post) => ({
          fullname: post.fullname,
          kind: post.kind === 'comment' ? 'comment' : 'post',
          sub: post.subreddit || '',
          created: Number(post.created) || 0,
          permalink: post.permalink,
          state: post.removal!.state,
          confidence: post.removal!.confidence,
          why: post.removal!.why || '',
          flags: (post.removal!.flags || []).filter((flag) => !['deleted-later', 'gone'].includes(flag)),
          checkedAt: t,
          proof: 'walk'
        }));
    for (let i = 0; i < records.length; i += 500)
      Promise.resolve(
        this.removalCache({
          action: 'walk-record',
          owner: me.owner,
          username: me.username,
          records: records.slice(i, i + 500)
        })
      ).catch(() => {});
  }
};
