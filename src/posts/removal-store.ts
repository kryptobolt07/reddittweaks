import type {
  FollowUpItem,
  LeaseTicket,
  RemovalAccountKey,
  RemovalLease,
  RemovalLeaseResult,
  RemovalLookupOptions,
  RemovalObservation,
  RemovalPageOptions,
  RemovalProof,
  RemovalRecordOptions,
  RemovalReport,
  RemovalRunPlan,
  RemovalSavedListWrite,
  RemovalSchedule,
  RemovalStoreApi,
  RemovalStoreOptions,
  RemovalStoredChange,
  RemovalStoredItem,
  RemovalStoredVerdict,
  RemovalStoredView,
  RemovedPageCursor,
  RemovedSnapshot
} from './removal-store-types';

type ItemMap = Record<string, RemovalStoredItem>;
interface StoreValue {
  username: string;
  since: number;
  items: ItemMap;
  changes: RemovalStoredChange[];
  shards: ItemMap[];
  dirty: Set<number>;
  count: number;
  removedCount: number;
  rewrite: boolean;
}

interface LegacyObservation extends RemovalObservation {
  publicStatus?: string;
  known?: RemovalObservation;
}

interface SavedStoreValue {
  v?: number;
  username?: string;
  since?: number;
  changes?: RemovalStoredChange[];
  items?: Record<string, LegacyObservation>;
}

type ListPageRow = Omit<
  RemovedSnapshot,
  'id' | 'permalink' | 'title' | 'body' | 'over18' | 'spoiler' | 'removal' | 'subreddit' | 'source'
> & {
  subreddit?: string;
  source?: RemovedSnapshot['source'];
  index?: number;
};

interface RemovedListHeader {
  username?: string;
  savedAt: number;
  historyAt: number;
  rows: ListPageRow[];
}

declare global {
  var RTRemovalStore:
    | {
        create(options?: RemovalStoreOptions): RemovalStoreApi;
        prefix: string;
        schedPrefix: string;
        LIMITS: Readonly<Record<string, number>>;
      }
    | undefined;
}

/* Own-removal store (docs/own-removal-detection-spec.md §35). Worker-only, per account, chrome.storage.local.
   One owner per fact:
   - rt-removal-v1:<owner>        change history and baseline. Version 2 absorbed the old signed-out result cache
                                  (rt-removal-proofs-v1, removed after migration) and the verdicts of the saved list.
   - rt-removal-items-v1:<owner>:<bucket>  Version 3 item results, split so a check writes only its affected buckets.
   - rt-removal-sched-v1:<owner>  the run lease, request budget, backoff, follow-up queue and sweep progress; small
                                  and written often, so it never rewrites the item map.
   - rt-removal-list-v1:<owner>   the Removed view's display cache: card facts and bounded title/text of removed
                                  items so the view and its search draw at once. Its verdicts defer to the item map.
   Credentials and response bodies are never stored. */
(() => {
  'use strict';
  if (globalThis.RTRemovalStore) return;
  const R = globalThis.RTRemovalModel!,
    prefix = 'rt-removal-v1:',
    schedPrefix = 'rt-removal-sched-v1:',
    proofPrefix = 'rt-removal-proofs-v1:',
    listPrefix = 'rt-removal-list-v1:';
  const HOUR = 3600000,
    itemPrefix = 'rt-removal-items-v1:',
    listPagePrefix = 'rt-removal-cards-v1:',
    SHARDS = 64;
  const shardKey = (owner: string, bucket: number) => itemPrefix + owner + ':' + bucket;
  const shardKeys = (owner: string) => Array.from({ length: SHARDS }, (_, bucket) => shardKey(owner, bucket));
  function bucketOf(id: string) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193);
    return hash & (SHARDS - 1);
  }
  // Budgets (spec §35): at most 5 Reddit requests a run, 40 an hour per account, one run or check in flight; a refusal
  // (HTTP 403/429 or a challenge) backs off 30 min, doubling to 4 h, and a successful request resets it.
  const LIMITS = Object.freeze({
    items: 5000,
    itemsHard: 20000,
    changes: 50,
    queue: 50,
    shownSubs: 500,
    hourRequests: 40,
    runRequests: 5,
    leaseMs: 120000,
    itemLeaseMs: 30000,
    recentGap: 15 * 60000,
    backoffMin: 30 * 60000,
    backoffMax: 4 * HOUR,
    recentPlan: 100,
    lookup: 200,
    sweepSkips: 12
  });
  const REMOVAL_PROOF = new Set(['fragment', 'author', 'walk']),
    APPROVAL_PROOF = new Set(['fragment', 'walk']);
  const FLAGS = ['locked', 'collapsed', 'approved-after-auto', 'quarantined-community', 'private-community'];
  const idOK = (value?: string | null) => /^t[13]_[a-z0-9]{1,32}$/.test(value || '');
  const account = (owner: string, username: string) => {
    if (!/^t2_[a-z0-9]{1,13}$/i.test(owner || '') || !/^[\w-]{1,20}$/.test(username || ''))
      throw Error('Invalid monitoring account.');
  };
  const subOf = (value?: string | null) =>
    /^(?:[A-Za-z0-9_]{1,21}|u_[\w-]{1,20})$/.test(value || '') ? value : '';
  function linkOf(raw?: string | null) {
    if (raw == null || raw === '') return '';
    let url;
    try {
      url = new URL(raw, 'https://www.reddit.com');
    } catch {
      throw Error('Invalid item link.');
    }
    if (
      url.origin !== 'https://www.reddit.com' ||
      !/^\/(?:r|user)\/[\w-]+\/comments\/[a-z0-9]+\//i.test(url.pathname) ||
      url.pathname.length > 300
    )
      throw Error('Invalid item link.');
    return url.pathname;
  }
  function create({
    storage,
    now = () => Date.now(),
    limit = LIMITS.items,
    changesLimit = LIMITS.changes
  }: RemovalStoreOptions = {}): RemovalStoreApi {
    const locks = new Map<string, Promise<unknown>>(),
      cache = new Map<string, StoreValue>(); // cache: at most 4 accounts (one per signed-in profile in use)
    // Not createSerialQueue: the caller gets job.finally(...), so cleanup runs before callers resume and the tail is job itself.
    const serial = <Result>(key: string, run: () => Result | Promise<Result>) => {
      const previous = locks.get(key) || Promise.resolve(),
        job = previous.catch(() => {}).then(run);
      locks.set(key, job);
      return job.finally(() => {
        if (locks.get(key) === job) locks.delete(key);
      });
    };
    // One stored entry: identity, community, date, result and when it was checked. Bounded strings; no text.
    function clean(
      raw: RemovalObservation | undefined | null,
      { strict = true } = {}
    ): RemovalStoredItem | null {
      const fail = () => {
        if (strict) throw Error('Invalid removal observation.');
        return null;
      };
      if (
        !raw ||
        !idOK(raw.fullname) ||
        !Object.hasOwn(R.STATES, raw.state) ||
        !['verified', 'likely', 'unknown'].includes(
          raw.confidence || (raw.state === 'unknown' ? 'unknown' : 'verified')
        )
      )
        return fail();
      if (!Number.isFinite(raw.checkedAt) || raw.checkedAt <= 0 || raw.checkedAt > now() + 1000)
        return fail();
      let permalink;
      try {
        permalink = linkOf(raw.permalink);
      } catch (e) {
        if (strict) throw e;
        return null;
      }
      const out: RemovalStoredItem = {
        kind: raw.fullname.startsWith('t1_') ? 'comment' : 'post',
        state: raw.state,
        confidence: raw.confidence || (raw.state === 'unknown' ? 'unknown' : 'verified'),
        checkedAt: Math.floor(raw.checkedAt)
      };
      const created = Number(raw.created);
      if (Number.isFinite(created) && created > 0 && created < 4e9) out.created = Math.floor(created);
      const sub = subOf(raw.sub ?? raw.subreddit ?? permalink.match(/^\/r\/([^/]+)\//)?.[1]);
      if (sub) out.sub = sub;
      if (permalink) out.permalink = permalink;
      // Our own explanation (never item text): kept for removed and unchecked results, where the tooltip shows it.
      if (typeof raw.why === 'string' && raw.why && raw.state !== 'visible') out.why = raw.why.slice(0, 300);
      const flags = Array.isArray(raw.flags) ? [...new Set(raw.flags.filter((x) => FLAGS.includes(x)))] : [];
      if (flags.length) out.flags = flags;
      if (typeof raw.sig === 'string' && /^[a-z0-9:]{1,24}$/.test(raw.sig)) out.sig = raw.sig;
      if (['fragment', 'author', 'visitor', 'walk', 'cache', 'archive'].includes(raw.proof!))
        out.proof = raw.proof;
      if (Number.isFinite(raw.failedAt) && raw.failedAt! > 0 && raw.failedAt! <= now() + 1000)
        out.failedAt = Math.floor(raw.failedAt!);
      return out;
    }
    const withId = (fullname: string, item: RemovalStoredItem): RemovalStoredVerdict => ({
      ...item,
      fullname,
      removed: item.state.startsWith('removed-'),
      flags: item.flags || [],
      why: item.why || ''
    });
    // Version 1 kept per-item verdicts with a "known" fallback; the proofs key kept signed-out statuses; the saved list kept
    // the verdicts of the last complete walk. Version 2 keeps the newest of these per item and establishes the baseline,
    // so nothing already known alerts again.
    async function migrate(owner: string, username: string, value: SavedStoreValue | null | undefined) {
      const t = now(),
        items: ItemMap = {};
      if (value?.username?.toLowerCase() === username.toLowerCase())
        for (const raw of Object.values(value.items || {})) {
          const base =
            raw?.state === 'unknown' && raw.known && raw.known.state !== 'unknown'
              ? { ...raw.known, fullname: raw.fullname }
              : raw;
          const item = clean(base, { strict: false });
          if (item) {
            if (raw.publicStatus && raw.publicStatus !== 'unknown') item.proof = 'fragment';
            items[base.fullname] = item;
          }
        }
      const proofs = (await storage!.get(proofPrefix + owner))?.[proofPrefix + owner];
      if (proofs?.username?.toLowerCase() === username.toLowerCase())
        for (const [fullname, raw] of Object.entries((proofs.proofs || {}) as Record<string, RemovalProof>)) {
          if (
            !idOK(fullname) ||
            !['visible', 'removed', 'deleted'].includes(raw?.status) ||
            !(raw.checkedAt > 0)
          )
            continue;
          const old = items[fullname];
          if (old && (old.state === 'deleted' || old.checkedAt >= raw.checkedAt)) {
            if (!old.created && raw.created! > 0) old.created = Math.floor(raw.created!);
            continue;
          }
          const state =
            raw.status === 'visible'
              ? 'visible'
              : raw.status === 'deleted'
                ? 'deleted'
                : old?.state?.startsWith('removed-')
                  ? old.state
                  : 'removed-unknown';
          const item = clean(
            {
              ...old,
              fullname,
              state,
              confidence: state === 'removed-unknown' ? 'likely' : old?.confidence || 'verified',
              checkedAt: raw.checkedAt,
              created: raw.created ?? old?.created,
              proof: 'fragment'
            },
            { strict: false }
          );
          if (item) items[fullname] = item;
        }
      const list = (await storage!.get(listPrefix + owner))?.[listPrefix + owner];
      if (list?.username?.toLowerCase() === username.toLowerCase() && Number.isFinite(list.savedAt))
        for (const raw of (Array.isArray(list.items) ? list.items : []) as RemovedSnapshot[]) {
          if (
            raw?.source === 'arctic-shift' ||
            !idOK(raw?.fullname) ||
            !raw.removal?.state?.startsWith('removed-')
          )
            continue;
          const old = items[raw.fullname];
          const facts = { created: raw.created, sub: raw.subreddit, permalink: raw.permalink };
          if (old && (old.state === 'deleted' || old.checkedAt >= list.savedAt)) {
            for (const [k, v] of Object.entries(
              clean(
                { ...facts, fullname: raw.fullname, state: 'unknown', checkedAt: old.checkedAt },
                { strict: false }
              ) || {}
            ))
              if (['created', 'sub', 'permalink'].includes(k) && !old[k as keyof RemovalStoredItem])
                (old as unknown as Record<string, unknown>)[k] = v;
            continue;
          }
          const item = clean(
            {
              fullname: raw.fullname,
              ...facts,
              state: raw.removal.state,
              confidence: raw.removal.confidence,
              why: raw.removal.why,
              flags: raw.removal.flags,
              checkedAt: list.savedAt,
              proof: 'walk'
            },
            { strict: false }
          );
          if (item) items[raw.fullname] = item;
        }
      const changes = (
        value?.username?.toLowerCase() === username.toLowerCase() && Array.isArray(value.changes)
          ? value.changes
          : []
      ).slice(0, changesLimit);
      return fromItems(username, Object.keys(items).length ? t : 0, items, changes, true);
    }
    function fromItems(
      username: string,
      since: number,
      items: ItemMap,
      changes: RemovalStoredChange[],
      rewrite = false
    ) {
      const value: StoreValue = {
        username,
        since,
        items: {},
        changes,
        shards: [],
        dirty: new Set(),
        count: 0,
        removedCount: 0,
        rewrite
      };
      for (const [id, item] of Object.entries(items)) putItem(value, id, item);
      bound(value);
      value.dirty.clear();
      return value;
    }
    function putItem(value: StoreValue, id: string, item: RemovalStoredItem) {
      const bucket = bucketOf(id),
        shard = (value.shards[bucket] ||= {});
      const previous = shard[id];
      if (!previous) value.count++;
      value.removedCount +=
        Number(item.state.startsWith('removed-')) - Number(Boolean(previous?.state.startsWith('removed-')));
      shard[id] = item;
      value.items[id] = item;
      value.dirty.add(bucket);
    }
    // Every currently removed item stays (you are watching it for approval), up to a hard 20,000; of the rest, the 5,000
    // most recently created. 20,000 entries of about 150 bytes is about 3 MB, the most a profile walk can read anyway.
    function bound(value: StoreValue) {
      if (value.count <= LIMITS.itemsHard && value.count - value.removedCount <= limit) return;
      const entries = Object.entries(value.items),
        key = ([, i]: [string, RemovalStoredItem]) => (i.created || 0) * 1e13 + i.checkedAt;
      const removed = entries.filter(([, i]) => i.state.startsWith('removed-'));
      if (removed.length > LIMITS.itemsHard) {
        removed.sort((a, b) => key(b) - key(a));
        removed.length = LIMITS.itemsHard;
      }
      const rest = entries.filter(([, i]) => !i.state.startsWith('removed-')),
        keepRest = Math.max(0, Math.min(limit, LIMITS.itemsHard - removed.length));
      if (!keepRest) rest.length = 0;
      else if (rest.length > keepRest) {
        rest.sort((a, b) => key(b) - key(a));
        rest.length = keepRest;
      }
      value.items = Object.fromEntries([...removed, ...rest]);
      for (const [id] of entries)
        if (!Object.hasOwn(value.items, id)) {
          const bucket = bucketOf(id);
          delete value.shards[bucket][id];
          value.dirty.add(bucket);
        }
      value.count = removed.length + rest.length;
      value.removedCount = removed.length;
    }
    async function load(owner: string, username: string): Promise<StoreValue> {
      account(owner, username);
      owner = owner.toLowerCase();
      const hit = cache.get(owner);
      if (hit && hit.username.toLowerCase() === username.toLowerCase()) return hit;
      const key = prefix + owner,
        raw = (await storage!.get(key))?.[key] as SavedStoreValue | undefined;
      let value;
      if (raw?.v === 2 || raw?.v === 3) {
        if (raw.username?.toLowerCase() !== username.toLowerCase())
          value = fromItems(username, 0, {}, [], true);
        else {
          const items: ItemMap = {},
            groups = raw.v === 3 ? Object.values((await storage!.get(shardKeys(owner))) || {}) : [raw.items];
          for (const group of groups)
            for (const [fullname, item] of Object.entries(
              (group || {}) as Record<string, RemovalObservation>
            )) {
              const v = idOK(fullname) ? clean({ ...item, fullname }, { strict: false }) : null;
              if (v) items[fullname] = v;
            }
          value = fromItems(
            raw.username!,
            Number(raw.since) || 0,
            items,
            (Array.isArray(raw.changes) ? raw.changes : []).slice(0, changesLimit),
            raw.v === 2
          );
          if (value.rewrite) await save(owner, value);
        }
      } else {
        value = await migrate(owner, username, raw);
        await save(owner, value);
        await storage!.remove(proofPrefix + owner);
      }
      cache.delete(owner);
      cache.set(owner, value);
      while (cache.size > 4) cache.delete(cache.keys().next().value!);
      return value;
    }
    const save = async (owner: string, value: StoreValue, metadata = false) => {
      const buckets = value.rewrite ? Array.from({ length: SHARDS }, (_, i) => i) : value.dirty;
      const writes: Record<string, unknown> = {};
      for (const bucket of buckets) writes[shardKey(owner, bucket)] = value.shards[bucket] || {};
      if (metadata || value.rewrite)
        writes[prefix + owner] = {
          v: 3,
          username: value.username,
          since: value.since,
          changes: value.changes
        };
      if (!Object.keys(writes).length) return;
      // Commit item results and notification history together; on failure, reload only the persisted state.
      try {
        await storage!.set(writes);
      } catch (error) {
        cache.delete(owner);
        throw error;
      }
      value.rewrite = false;
      value.dirty.clear();
      cache.delete(owner);
      cache.set(owner, value);
      while (cache.size > 4) cache.delete(cache.keys().next().value!);
    };
    function view(owner: string, value: StoreValue, { includeItems = true } = {}): RemovalStoredView {
      const changes = value.changes.flatMap((raw) =>
        idOK(raw?.fullname) && ['removed', 'approved', 'locked', 'unlocked'].includes(raw.type)
          ? [{ ...raw, unread: raw.unread === true }]
          : []
      );
      const items = includeItems
        ? Object.fromEntries(
            Object.entries(value.items).map(([fullname, item]) => [fullname, withId(fullname, item)])
          )
        : undefined;
      return {
        owner,
        username: value.username,
        changes,
        unread: changes.filter((x) => x.unread).length,
        since: value.since,
        ...(includeItems
          ? { items, lastChecked: Math.max(0, ...Object.values(value.items).map((x) => x.checkedAt)) }
          : {})
      };
    }
    async function read(owner: string, username: string) {
      return view(owner.toLowerCase(), await serial(owner.toLowerCase(), () => load(owner, username)));
    }
    // Selected entries only (the items on screen, a Removed view's removed items): the full map never crosses to a page.
    async function lookup(
      owner: string,
      username: string,
      { fullnames = null, removed = false }: RemovalLookupOptions = {}
    ) {
      const value = await serial(owner.toLowerCase(), () => load(owner, username)),
        out: Record<string, RemovalStoredVerdict> = {};
      if (fullnames) {
        if (!Array.isArray(fullnames) || fullnames.length > LIMITS.lookup) throw Error('Invalid lookup.');
        for (const fullname of fullnames)
          if (idOK(fullname) && value.items[fullname])
            out[fullname] = withId(fullname, value.items[fullname]);
      }
      if (removed)
        for (const [fullname, item] of Object.entries(value.items))
          if (item.state.startsWith('removed-')) out[fullname] = withId(fullname, item);
      return { items: out, since: value.since };
    }
    /* Record results. A removal alert needs positive proof (a signed-out fragment, the author view of a post, or a full
     walk); an approval needs a fresh signed-out read. A failed check (unknown) keeps the earlier result and its age.
     A first sighting already removed is a change too, except while the store is being seeded (bootstrap: nothing
     recorded yet). Deleted items are final. */
    async function record({
      owner,
      username,
      records,
      notify = false,
      includeItems = true,
      queueFollowUps = true
    }: RemovalRecordOptions) {
      account(owner, username);
      if (!Array.isArray(records) || records.length > 500) throw Error('Invalid monitoring batch.');
      const incoming = records.map((raw) => [raw.fullname, clean(raw)!] as const);
      owner = owner.toLowerCase();
      // Lock order: the item lock is never held while waiting for the schedule lock (a lease holds the schedule lock
      // while it reads the items), so follow-ups are queued after the items are saved.
      let followUps: FollowUpItem[] = [];
      const result = await serial(owner, async () => {
        const value = await load(owner, username),
          t = now(),
          fresh: RemovalStoredChange[] = [],
          bootstrap = !value.since;
        followUps = [];
        for (const [fullname, item] of incoming) {
          const previous = value.items[fullname];
          if (previous && (previous.checkedAt >= item.checkedAt || previous.state === 'deleted')) continue;
          const merged = { ...previous, ...item, flags: item.flags || [] };
          if (!item.why && item.state === 'visible') delete merged.why;
          for (const k of ['created', 'sub', 'permalink'])
            if (!item[k as keyof RemovalStoredItem] && previous?.[k as keyof RemovalStoredItem])
              (merged as unknown as Record<string, unknown>)[k] = previous[k as keyof RemovalStoredItem];
          if (
            queueFollowUps &&
            !previous &&
            merged.created &&
            t - merged.created * 1000 < HOUR &&
            !R.uncheckable(item)
          )
            followUps.push({ fullname, created: merged.created });
          if (item.state === 'unknown') {
            if (previous && previous.state !== 'unknown' && !R.uncheckable(item)) {
              const failedAt = Math.max(previous.failedAt || 0, item.checkedAt);
              if (failedAt !== previous.failedAt) putItem(value, fullname, { ...previous, failedAt });
              continue;
            }
            putItem(value, fullname, merged);
            continue;
          }
          delete merged.failedAt;
          let transition: RemovalStoredChange['type'] | null = null;
          if (previous && previous.state !== 'unknown')
            transition = R.change(withId(fullname, previous), withId(fullname, item));
          else if (!bootstrap && item.state.startsWith('removed-')) transition = 'removed';
          if (
            (item.state.startsWith('removed-') &&
              !previous?.state.startsWith('removed-') &&
              (!REMOVAL_PROOF.has(item.proof!) || (item.proof === 'author' && item.kind !== 'post'))) ||
            (transition === 'approved' && !APPROVAL_PROOF.has(item.proof!))
          ) {
            putItem(
              value,
              fullname,
              previous
                ? { ...previous, failedAt: item.checkedAt }
                : { ...merged, state: 'unknown', confidence: 'unknown' }
            );
            continue;
          }
          if (transition) {
            const change = {
              fullname,
              type: transition,
              kind: merged.kind,
              sub: merged.sub || '',
              state: item.state,
              confidence: item.confidence,
              why: item.why || '',
              flags: item.flags || [],
              permalink: merged.permalink || '',
              checkedAt: item.checkedAt,
              unread: notify === true
            };
            value.changes.unshift(change);
            fresh.push(change);
          }
          putItem(value, fullname, merged);
        }
        if (bootstrap && value.count) value.since = t;
        if (value.dirty.size) bound(value);
        value.changes = value.changes.slice(0, changesLimit);
        await save(owner, value, Boolean(fresh.length || (bootstrap && value.since)));
        return Object.assign(view(owner, value, { includeItems }), { fresh, bootstrap });
      });
      if (followUps.length) await enqueue({ owner, username, items: followUps.slice(0, 25) }).catch(() => {});
      return result;
    }
    const seen = (owner: string, username: string, { includeItems = true } = {}) => {
      account(owner, username);
      owner = owner.toLowerCase();
      return serial(owner, async () => {
        const value = await load(owner, username);
        if (value.changes.some((c) => c.unread)) {
          value.changes = value.changes.map((c) => ({ ...c, unread: false }));
          await save(owner, value, true);
        }
        return view(owner, value, { includeItems });
      });
    };
    // What each account has here, for the popup's Data tab: the name these checks were made under and how many items.
    async function accounts() {
      const all =
        typeof storage!.getKeys === 'function'
          ? await storage!.getKeys()
          : Object.keys((await storage!.get(null)) || {});
      const keys = all.filter((key) =>
          [prefix, proofPrefix, listPrefix, itemPrefix].some((p) => key.startsWith(p))
        ),
        stored = keys.length ? await storage!.get(keys) : {},
        found: Record<string, { username: string; ids: Set<string | undefined> }> = {};
      for (const key of keys) {
        if (key.startsWith(itemPrefix)) continue;
        const owner = key.slice(key.indexOf(':') + 1),
          value = stored[key];
        if (!/^t2_[a-z0-9]{1,13}$/i.test(owner)) continue;
        const entry = (found[owner] ||= { username: '', ids: new Set() });
        if (/^[\w-]{1,20}$/.test(value?.username || '')) entry.username = value.username;
        if (Array.isArray(value?.rows || value?.items))
          for (const item of value.rows || value.items) entry.ids.add(item?.fullname);
        else for (const id of Object.keys(value?.items || value?.proofs || {})) entry.ids.add(id);
      }
      for (const key of keys)
        if (key.startsWith(itemPrefix)) {
          const owner = key.slice(itemPrefix.length).split(':', 1)[0];
          if (stored[prefix + owner]?.v === 3 && found[owner])
            for (const id of Object.keys(stored[key] || {})) found[owner].ids.add(id);
        }
      return Object.fromEntries(
        Object.entries(found).map(([owner, entry]) => [
          owner,
          { username: entry.username, items: entry.ids.size }
        ])
      );
    }
    const clear = async (owner: string) => {
      account(owner, 'valid');
      owner = owner.toLowerCase();
      await serial(owner, async () => {
        await storage!.remove([
          prefix + owner,
          proofPrefix + owner,
          listPrefix + owner,
          ...listPageKeys(owner),
          ...shardKeys(owner)
        ]);
        cache.delete(owner);
      });
      await serial('sched:' + owner, () => storage!.remove(schedPrefix + owner));
    };
    /* Signed-out results for the full walk ("Check everything"): status, time and item date, derived from the item map.
     For items from the last week, visible lasts 12 hours and removed/deleted 24 hours; older items keep any result
     7 days. Unknown is never offered. */
    const week = 604800000,
      ttl = { visible: 43200000, removed: 86400000, deleted: 86400000 };
    async function readProofs(owner: string, username: string) {
      const value = await serial(owner.toLowerCase(), () => load(owner, username)),
        t = now(),
        out: Record<string, RemovalProof> = {};
      for (const [fullname, item] of Object.entries(value.items)) {
        const status =
          item.state === 'visible'
            ? 'visible'
            : item.state === 'deleted'
              ? 'deleted'
              : item.state.startsWith('removed-')
                ? 'removed'
                : '';
        if (!status) continue;
        const life = item.created && item.checkedAt - item.created * 1000 > week ? week : ttl[status];
        if (item.checkedAt <= t && t - item.checkedAt < life)
          out[fullname] = {
            status,
            checkedAt: item.checkedAt,
            ...(item.created ? { created: item.created } : {})
          };
      }
      return out;
    }
    /* The saved Removed list (spec §27): card facts of removed items so the view and its search draw at once. Removed
     items only: identity, date, community, link, the verdict at save time, and the item's own title and text (bounded)
     so search can match it. Replaced on each complete walk; kept 30 days. */
    const listLife = 2592000000,
      listLimit = 2000,
      pageSize = 25;
    const listPageKey = (owner: string, page: number) => listPagePrefix + owner + ':' + page;
    const listPageKeys = (owner: string) =>
      Array.from({ length: listLimit / pageSize }, (_, page) => listPageKey(owner, page));
    const newestFirst = (a: RemovedPageCursor, b: RemovedPageCursor) =>
      b.created - a.created || a.fullname.localeCompare(b.fullname);
    const listFlags = ['deleted-later', 'gone', 'locked', 'approved-after-auto'];
    function cleanListItem(raw: RemovedSnapshot): RemovedSnapshot | null {
      const comment = raw?.kind === 'comment',
        fullname = String(raw?.fullname || '');
      if (
        !(comment ? /^t1_[a-z0-9]{1,32}$/ : /^t3_[a-z0-9]{1,10}$/).test(fullname) ||
        fullname.slice(3) !== raw.id ||
        !Number.isFinite(raw.created) ||
        raw.created <= 0
      )
        return null;
      const removal = raw.removal;
      if (
        !removal ||
        !Object.hasOwn(R.STATES, removal.state) ||
        !removal.state.startsWith('removed-') ||
        !['verified', 'likely'].includes(removal.confidence)
      )
        return null;
      let url;
      try {
        url = new URL(raw.permalink, 'https://www.reddit.com');
      } catch {
        return null;
      }
      if (
        url.origin !== 'https://www.reddit.com' ||
        !/^\/(?:r|user)\/[\w-]+\/comments\/[a-z0-9]+\//i.test(url.pathname)
      )
        return null;
      const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');
      const facts: Pick<RemovedSnapshot, 'score' | 'comments' | 'postScore' | 'postComments' | 'thumbnail'> =
        {};
      for (const key of ['score', 'comments', 'postScore', 'postComments'] as const)
        if (typeof raw[key] === 'number' && Number.isFinite(raw[key]))
          facts[key] = Math.max(
            key === 'score' || key === 'postScore' ? -1e9 : 0,
            Math.min(1e9, Math.floor(raw[key]!))
          );
      const thumbnail = globalThis.RTPostModel?.mediaUrl(raw.thumbnail);
      if (thumbnail && thumbnail.length <= 2048) facts.thumbnail = thumbnail;
      return {
        ...facts,
        fullname,
        kind: comment ? 'comment' : 'post',
        id: raw.id,
        created: Math.floor(raw.created),
        subreddit: /^[\w]{1,21}$/.test(raw.subreddit || '') ? raw.subreddit : '',
        permalink: url.pathname,
        title: text(raw.title, 300),
        body: text(raw.body, 4000),
        source: raw.source === 'arctic-shift' ? 'arctic-shift' : 'reddit',
        postType: /^[a-z]{1,16}$/.test(raw.postType || '') ? raw.postType : '',
        over18: raw.over18 === true,
        spoiler: raw.spoiler === true,
        removal: {
          state: removal.state,
          confidence: removal.confidence,
          why: text(removal.why, 800),
          flags: Array.isArray(removal.flags)
            ? [...new Set(removal.flags.filter((flag) => listFlags.includes(flag)))]
            : []
        }
      };
    }
    async function writeList(
      owner: string,
      username: string,
      items: RemovedSnapshot[],
      savedAt: number,
      historyAt: number
    ): Promise<RemovedListHeader> {
      const valid = (items.map(cleanListItem).filter(Boolean) as RemovedSnapshot[]).sort(newestFirst);
      const rows = valid.map(({ fullname, created, kind, subreddit, postType, source, body }) => ({
        fullname,
        created,
        kind,
        subreddit,
        postType:
          postType ||
          (kind === 'post'
            ? globalThis.RTPostModel?.normalizePost({ id: fullname.slice(3), is_self: true, selftext: body })
                ?.postType || 'text'
            : ''),
        source
      }));
      const header = { username, savedAt, historyAt, rows };
      const writes: Record<string, unknown> = { [listPrefix + owner]: header };
      const keys = listPageKeys(owner);
      for (let start = 0; start < valid.length; start += pageSize)
        writes[keys[start / pageSize]] = valid.slice(start, start + pageSize);
      await storage!.set(writes);
      // The directory and addressed pages are published in one write. Obsolete pages are unreachable even if cleanup fails.
      const stale = keys.slice(Math.ceil(valid.length / pageSize));
      if (stale.length) await storage!.remove(stale).catch(() => {});
      return header;
    }
    async function listHeader(owner: string, username: string): Promise<RemovedListHeader> {
      const key = listPrefix + owner,
        value = (await storage!.get(key))?.[key];
      if (
        value?.username?.toLowerCase() !== username.toLowerCase() ||
        !Number.isFinite(value.savedAt) ||
        now() - value.savedAt >= listLife
      )
        return { rows: [], savedAt: 0, historyAt: 0 };
      const historyAt =
        Number.isFinite(value.historyAt) && value.historyAt > 0 && value.historyAt <= now()
          ? value.historyAt
          : 0;
      if (Array.isArray(value.rows)) return { ...value, historyAt };
      return writeList(
        owner,
        username,
        (Array.isArray(value.items) ? value.items : []).slice(0, listLimit),
        value.savedAt,
        historyAt
      );
    }
    async function readSnapshots(owner: string, positions: number[]) {
      const keys = [...new Set(positions.map((index) => listPageKey(owner, Math.floor(index / pageSize))))];
      const stored = keys.length ? await storage!.get(keys) : {};
      const snapshots = new Map<number, RemovedSnapshot>();
      for (const index of positions) {
        const card = stored[listPageKey(owner, Math.floor(index / pageSize))]?.[index % pageSize];
        if (!card) throw Error('A saved Removed page could not be read.');
        snapshots.set(index, card);
      }
      return snapshots;
    }
    function readList(owner: string, username: string) {
      account(owner, username);
      owner = owner.toLowerCase();
      return serial(owner, async () => {
        const { rows, savedAt, historyAt } = await listHeader(owner, username);
        const snapshots = await readSnapshots(
          owner,
          rows.map((_row, index) => index)
        );
        return { items: [...snapshots.values()].filter(Boolean), savedAt, historyAt };
      });
    }
    function readPage(
      owner: string,
      username: string,
      { after = null, includeArchive = false, params = '' }: RemovalPageOptions = {}
    ) {
      account(owner, username);
      owner = owner.toLowerCase();
      if (after && (!idOK(after.fullname) || !Number.isFinite(after.created)))
        throw Error('Invalid Removed page.');
      return serial(owner, async () => {
        const value = await load(owner, username),
          header = await listHeader(owner, username);
        const filters = globalThis.RTFeedFilters!,
          state = filters.parse(params),
          match = filters.predicate(state);
        const savedIds = new Set(),
          communities = new Map<string, { key: string; count: number }>(),
          page: ListPageRow[] = [];
        let total = 0,
          hasMore = false;
        const consider = (row: ListPageRow) => {
          if (!after && row.subreddit) {
            const key = row.subreddit.toLowerCase(),
              entry = communities.get(key);
            if (entry) entry.count++;
            else communities.set(key, { key: row.subreddit, count: 1 });
          }
          if (!match(row)) return;
          total++;
          if (after && newestFirst(row, after) <= 0) return;
          if (page.length === pageSize) {
            hasMore = true;
            if (newestFirst(row, page.at(-1)!) >= 0) return;
            page.pop();
          }
          const index = page.findIndex((existing) => newestFirst(row, existing) < 0);
          if (index < 0) page.push(row);
          else page.splice(index, 0, row);
        };
        for (const [index, row] of header.rows.entries()) {
          if (
            row.source === 'arctic-shift'
              ? includeArchive
              : !value.since || value.items[row.fullname]?.state.startsWith('removed-')
          ) {
            savedIds.add(row.fullname);
            consider({ ...row, index });
          }
        }
        for (const fullname in value.items) {
          const item = value.items[fullname];
          if (item.state.startsWith('removed-') && !savedIds.has(fullname))
            consider({
              fullname,
              created: item.created || 0,
              kind: item.kind,
              subreddit: item.sub,
              postType: item.kind === 'post' ? 'text' : ''
            });
        }
        const snapshots = await readSnapshots(
          owner,
          page.flatMap((row) => (row.index === undefined ? [] : [row.index]))
        );
        const items = page.map((row) => ({
          snapshot: snapshots.get(row.index!),
          verdict: value.items[row.fullname] && withId(row.fullname, value.items[row.fullname])
        }));
        const last = page.at(-1),
          next = hasMore ? { created: last!.created, fullname: last!.fullname } : null;
        return {
          items,
          next,
          total,
          since: value.since,
          communities: [...communities.values()]
            .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
            .slice(0, LIMITS.shownSubs)
        };
      });
    }
    // historyAt: when the last complete archive-history read started (spec §31), so later reads can stop at it.
    function saveList({ owner, username, items, historyAt }: RemovalSavedListWrite) {
      account(owner, username);
      if (!Array.isArray(items) || items.length > listLimit) throw Error('Invalid Removed list.');
      owner = owner.toLowerCase();
      return serial(owner, () =>
        writeList(
          owner,
          username,
          items,
          now(),
          Number.isFinite(historyAt) && historyAt! > 0 && historyAt! <= now() ? historyAt! : 0
        )
      );
    }
    /* Scheduling state (spec §35): one lease per account across tabs, the hourly request budget, backoff, follow-ups. */
    async function loadSched(owner: string, username: string): Promise<RemovalSchedule> {
      const key = schedPrefix + owner,
        raw = (await storage!.get(key))?.[key] as RemovalSchedule | undefined,
        t = now();
      const ok = raw?.username?.toLowerCase() === username.toLowerCase(),
        num = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);
      return {
        username,
        lease: ok && raw!.lease?.until! > t && typeof raw!.lease!.id === 'string' ? raw!.lease : null,
        lastRecentRun: ok ? num(raw!.lastRecentRun) : 0,
        lastOpenRun: ok ? num(raw!.lastOpenRun) : 0,
        backoffUntil: ok ? num(raw!.backoffUntil) : 0,
        backoffMs: ok ? num(raw!.backoffMs) : 0,
        requests:
          ok && Array.isArray(raw.requests)
            ? raw!.requests
                .filter((x) => Number.isFinite(x) && t - x < HOUR && x <= t + 1000)
                .slice(-LIMITS.hourRequests)
            : [],
        queue:
          ok && Array.isArray(raw.queue)
            ? raw!.queue
                .filter((x) => idOK(x?.fullname) && Number.isFinite(x.at) && t - x.at < 3 * HOUR)
                .slice(0, LIMITS.queue)
            : [],
        shownSubs:
          ok && Array.isArray(raw.shownSubs)
            ? raw!.shownSubs.filter((x) => typeof x === 'string' && x.length <= 24).slice(0, LIMITS.shownSubs)
            : [],
        end: ok && raw!.end === true,
        // Remember at most 12 uncovered anchors for one hour so a bad visitor window cannot stall the sweep.
        skipped:
          ok && Array.isArray(raw.skipped)
            ? raw!.skipped.filter((x) => idOK(x?.anchor) && x.at > t - HOUR).slice(-LIMITS.sweepSkips)
            : []
      };
    }
    const saveSched = (owner: string, s: RemovalSchedule) => storage!.set({ [schedPrefix + owner]: s });
    // Targeted checks of a new item at about 2 and 60 minutes after it was posted (AutoModerator, then moderators).
    function enqueue({ owner, username, items }: RemovalAccountKey & { items: FollowUpItem[] }) {
      account(owner, username);
      if (!Array.isArray(items) || items.length > 25) throw Error('Invalid follow-up batch.');
      owner = owner.toLowerCase();
      return serial('sched:' + owner, async () => {
        const s = await loadSched(owner, username),
          t = now();
        for (const item of items) {
          if (!idOK(item?.fullname) || !(item.created > 0)) continue;
          const created = item.created * 1000;
          if (t - created > 2 * HOUR) continue;
          for (const at of [created + 120000, created + HOUR])
            if (
              at > t - 15 * 60000 &&
              !s.queue.some((q) => q.fullname === item.fullname && Math.abs(q.at - at) < 60000)
            )
              s.queue.push({ fullname: item.fullname, at, created: Math.floor(item.created) });
        }
        s.queue.sort((a, b) => a.at - b.at);
        s.queue = s.queue.slice(0, LIMITS.queue);
        await saveSched(owner, s);
        return { queued: s.queue.length, nextFollowUp: s.queue[0]?.at || 0 };
      });
    }
    /* Ask to run. purpose: 'recent' (automatic, at most every 15 min), 'open' (the Removed view opened: no spacing) or
     'item' (browsing), 'scroll' (in Removed), 'manual' (explicit profile walk), or 'follow-up'. All share the budget.
     The granted requests are charged at once and refunded on report, so a tab that dies mid-run still counts. */
    function lease({
      owner,
      username,
      tabId,
      purpose = 'recent',
      checkRecent = true,
      checkOlder = true,
      queueFollowUps = true
    }: RemovalLease): Promise<RemovalLeaseResult> {
      account(owner, username);
      if (!['recent', 'open', 'item', 'scroll', 'manual', 'follow-up'].includes(purpose))
        throw Error('Invalid run.');
      owner = owner.toLowerCase();
      return serial('sched:' + owner, async () => {
        const s = await loadSched(owner, username),
          t = now(),
          deny = (reason: string, retryAt: number) => ({
            granted: false,
            reason,
            retryAt: Math.max(t + 1000, Math.floor(retryAt))
          });
        if (s.backoffUntil > t) return deny('backoff', s.backoffUntil);
        if (s.lease) return deny('busy', s.lease.until);
        const spacing =
          purpose === 'recent'
            ? (checkOlder ? s.lastRecentRun : Math.max(s.lastRecentRun, s.lastOpenRun)) + LIMITS.recentGap
            : 0;
        if (spacing > t) return { ...deny('spacing', spacing), nextFollowUp: s.queue[0]?.at || 0 };
        const readNewest = checkRecent && (purpose !== 'recent' || t - s.lastOpenRun >= LIMITS.recentGap);
        if (purpose === 'follow-up' && !(s.queue[0]?.at! <= t))
          return s.queue.length ? deny('scheduled', s.queue[0].at) : { granted: false, reason: 'empty' };
        const left = LIMITS.hourRequests - s.requests.length;
        if (left <= 0) return deny('budget', s.requests[0] + HOUR);
        const single = ['item', 'scroll', 'manual'].includes(purpose);
        const allow = single ? 1 : Math.min(purpose === 'follow-up' ? 3 : LIMITS.runRequests, left),
          id = Math.random().toString(36).slice(2) + t.toString(36);
        s.lease = {
          id,
          tabId,
          purpose,
          at: t,
          allow,
          until: t + (single ? LIMITS.itemLeaseMs : LIMITS.leaseMs)
        };
        for (let i = 0; i < allow; i++) s.requests.push(t);
        if (purpose === 'recent') s.lastRecentRun = t;
        if (purpose === 'open') s.lastOpenRun = t;
        await saveSched(owner, s);
        return {
          granted: true,
          leaseId: id,
          allow,
          until: s.lease.until,
          ...(single
            ? {}
            : {
                plan: await plan(owner, username, s, {
                  followUpOnly: purpose === 'follow-up',
                  checkRecent: readNewest,
                  checkOlder,
                  queueFollowUps
                })
              })
        };
      });
    }
    async function plan(
      owner: string,
      username: string,
      s: RemovalSchedule,
      {
        followUpOnly,
        checkRecent,
        checkOlder,
        queueFollowUps
      }: { followUpOnly: boolean; checkRecent: boolean; checkOlder: boolean; queueFollowUps: boolean }
    ): Promise<RemovalRunPlan> {
      const value = await serial(owner, () => load(owner, username)),
        t = now();
      const followUps = (queueFollowUps ? s.queue : [])
        .filter((q) => q.at <= t)
        .slice(0, 3)
        .map((q) => ({
          fullname: q.fullname,
          created: q.created,
          known: value.items[q.fullname]
            ? { state: value.items[q.fullname].state, restricted: R.uncheckable(value.items[q.fullname]) }
            : null
        }));
      if (followUpOnly) return { followUps };
      const sorted = Object.entries(value.items)
        .map(([fullname, item]) => withId(fullname, item))
        .sort((a, b) => (b.created || 0) - (a.created || 0));
      const recent: NonNullable<RemovalRunPlan['recent']> = {};
      for (const item of sorted.slice(0, LIMITS.recentPlan))
        recent[item.fullname] = {
          state: item.state,
          checkedAt: item.checkedAt,
          created: item.created || 0,
          sub: item.sub || '',
          restricted: R.uncheckable(item)
        };
      const notRemoved = sorted.filter((item) => !item.removed).length;
      return {
        checkRecent,
        recent,
        bootstrap: !value.since,
        followUps,
        sweep: checkOlder
          ? R.chooseWindow(sorted, t, {
              extendDone: s.end || notRemoved >= limit,
              skipped: s.skipped.map((x) => x.anchor)
            })
          : null,
        shownSubs: s.shownSubs
      };
    }
    // A run or check is over: refund what it didn't use, back off on a refusal, keep sweep progress, free the lease.
    function report({
      owner,
      username,
      tabId,
      leaseId,
      requests = 0,
      refused = false,
      success = true,
      shownSubs = [],
      done = [],
      end = null,
      skipAnchor = ''
    }: RemovalReport) {
      account(owner, username);
      owner = owner.toLowerCase();
      return serial('sched:' + owner, async () => {
        const s = await loadSched(owner, username),
          t = now(),
          lease = s.lease?.id === leaseId && s.lease!.tabId === tabId ? s.lease : null;
        if (!lease) return { ok: false, backoffUntil: s.backoffUntil, used: s.requests.length };
        {
          const used = Math.max(0, Math.min(lease.allow, Math.floor(Number(requests) || 0)));
          let refund = lease.allow - used;
          for (let i = s.requests.length - 1; i >= 0 && refund > 0; i--)
            if (s.requests[i] === lease.at) {
              s.requests.splice(i, 1);
              refund--;
            }
          s.lease = null;
          if (refused) {
            s.backoffMs = Math.min(LIMITS.backoffMax, s.backoffMs ? s.backoffMs * 2 : LIMITS.backoffMin);
            s.backoffUntil = t + s.backoffMs;
          } else if (used > 0 && success) {
            s.backoffMs = 0;
            s.backoffUntil = 0;
          }
        }
        if (Array.isArray(shownSubs))
          for (const sub of shownSubs.slice(0, 100)) {
            const k = String(sub).toLowerCase();
            if (/^[\w-]{1,24}$/.test(k) && !s.shownSubs.includes(k)) s.shownSubs.unshift(k);
          }
        s.shownSubs = s.shownSubs.slice(0, LIMITS.shownSubs);
        if (Array.isArray(done) && done.length)
          s.queue = s.queue.filter((q) => !(done.includes(q.fullname) && q.at <= t));
        if (typeof end === 'boolean') s.end = end;
        if (idOK(skipAnchor) && !s.skipped.some((x) => x.anchor === skipAnchor)) {
          s.skipped.push({ anchor: skipAnchor, at: t });
          s.skipped = s.skipped.slice(-LIMITS.sweepSkips);
        }
        await saveSched(owner, s);
        return {
          ok: true,
          backoffUntil: s.backoffUntil,
          used: s.requests.length,
          nextFollowUp: s.queue[0]?.at || 0
        };
      });
    }
    // A tab that held the lease went away (closed, reloaded, signed out): free it. Charged requests stay charged.
    function release({ owner, username, tabId, leaseId }: LeaseTicket) {
      account(owner, username);
      owner = owner.toLowerCase();
      return serial('sched:' + owner, async () => {
        const s = await loadSched(owner, username);
        if (s.lease?.tabId !== tabId || (leaseId && s.lease!.id !== leaseId)) return false;
        s.lease = null;
        await saveSched(owner, s);
        return true;
      });
    }
    const activePurpose = ({ owner, username, tabId, leaseId }: LeaseTicket) => {
      account(owner, username);
      owner = owner.toLowerCase();
      return serial('sched:' + owner, async () => {
        const { lease } = await loadSched(owner, username);
        return lease?.tabId === tabId && lease.id === leaseId ? lease.purpose : null;
      });
    };
    const budget = (owner: string, username: string) => {
      account(owner, username);
      owner = owner.toLowerCase();
      return serial('sched:' + owner, () => loadSched(owner, username));
    };
    return Object.freeze({
      read,
      lookup,
      record,
      seen,
      clear,
      accounts,
      readProofs,
      readList,
      readPage,
      saveList,
      enqueue,
      lease,
      report,
      release,
      activePurpose,
      budget
    });
  }
  globalThis.RTRemovalStore = Object.freeze({ create, prefix, schedPrefix, LIMITS });
})();
