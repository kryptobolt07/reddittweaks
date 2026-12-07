/* Directory coordination and saved-message storage. Reddit credentials stay in the page. */
import type {
  CacheMessage,
  CacheReply,
  MessageNotice,
  MessageStats,
  MessageStatsDelta,
  MessageStatsLedger,
  SearchState,
  TrafficEntry,
  TrafficPermit
} from './cache-broker-types';

const Model = RCSDirectoryModel!;
const cachePrefix = 'rcs-directory-v2:';
const oldPrefix = 'rcs-directory-v1:';
const leasePrefix = 'rcs-directory-lease:';
const backfillLeasePrefix = 'rcs-backfill-lease:';
const sessionPrefix = 'rcs-directory-session-v2:';
const trafficPrefix = 'rcs-traffic-v1:';
const cooldownPrefix = 'rcs-request-cooldown-v1:';
const recentPrefix = 'rcs-unified-recent:';
const scopedRecentPrefix = 'rt-recent-v1:';
// A server hint or a page script can never block directory requests for longer than this.
const maxCooldownMs = 3600000;
let queue: Promise<unknown> = Promise.resolve();
let backfillLeaseQueue: Promise<unknown> = Promise.resolve();
function withBackfillLeases<T>(work: () => Promise<T>): Promise<T> {
  const result = backfillLeaseQueue.then(work);
  backfillLeaseQueue = result.catch(() => {});
  return result;
}
let trafficQueue: Promise<unknown> = Promise.resolve();
function withTraffic<T>(work: () => Promise<T>): Promise<T> {
  const result = trafficQueue.then(work);
  trafficQueue = result.catch(() => {});
  return result;
}
const trafficState = new Map<string, TrafficEntry>();
const maxTrafficOwners = 20;
function cacheTraffic(owner: string, entry: TrafficEntry) {
  trafficState.delete(owner);
  trafficState.set(owner, entry);
  while (trafficState.size > maxTrafficOwners) trafficState.delete(trafficState.keys().next().value!);
}
const validOwner = (owner: unknown): owner is string =>
  typeof owner === 'string' && /^@[^:\s]{1,200}:[^\s]{1,200}$/.test(owner);
const holderKey = (sender: RTMessageSender) =>
  sender.tab?.id + ':' + (sender.documentId || sender.frameId || 0);
const boundedCooldown = (value: number | undefined, now: number) =>
  Number.isFinite(value) && value! > now ? Math.min(value!, now + maxCooldownMs) : 0;
async function syncTrafficSession(owner: string, entry: TrafficEntry) {
  try {
    await chrome.storage.session!.set({ [trafficPrefix + owner]: entry });
  } catch (error) {
    trafficState.delete(owner);
    throw error;
  }
  cacheTraffic(owner, entry);
}
async function loadTraffic(owner: string, now: number): Promise<TrafficEntry> {
  const cached = trafficState.get(owner);
  if (cached) {
    cacheTraffic(owner, cached);
    return cached;
  }
  const key = trafficPrefix + owner,
    cooldownKey = cooldownPrefix + owner;
  const [sessionStored, localStored] = await Promise.all([
    chrome.storage.session!.get(key),
    chrome.storage.local.get(cooldownKey)
  ]);
  const saved = sessionStored?.[key],
    cooldown = localStored?.[cooldownKey];
  const localCooldown = boundedCooldown(cooldown?.until, now);
  if (cooldown && !localCooldown) await chrome.storage.local.remove(cooldownKey);
  const entry = {
    permits: Array.isArray(saved?.permits)
      ? saved.permits.filter((permit: TrafficPermit) => permit?.expires > now)
      : [],
    cooldownUntil: Math.max(boundedCooldown(saved?.cooldownUntil, now), localCooldown)
  };
  cacheTraffic(owner, entry);
  return entry;
}
async function handleTraffic(message: CacheMessage, sender: RTMessageSender): Promise<CacheReply> {
  if (sender.id !== chrome.runtime.id || !validOwner(message.owner)) throw Error('Invalid account');
  const { owner } = message,
    holder = holderKey(sender),
    now = Date.now();
  const entry = await loadTraffic(owner, now);
  let permits = entry.permits.filter((permit) => permit.expires > now);
  let cooldownUntil = boundedCooldown(entry.cooldownUntil, now);
  if (message.action === 'traffic-acquire') {
    if (cooldownUntil) return { busy: true, waitMs: Math.min(1000, cooldownUntil - now), cooldown: true };
    if (
      permits.length >= 2 ||
      (message.priority !== 'interactive' && permits.some((permit) => permit.priority === 'background'))
    )
      return { busy: true, waitMs: 250 };
    const token = crypto.randomUUID();
    permits.push({
      token,
      holder,
      priority: message.priority === 'interactive' ? 'interactive' : 'background',
      expires: now + 120000
    });
    // Reply only after the grant is saved so a worker restart can't hand it out twice.
    await syncTrafficSession(owner, { permits, cooldownUntil });
    return { token };
  }
  if (message.action === 'traffic-renew') {
    const index = permits.findIndex((permit) => permit.token === message.token && permit.holder === holder);
    if (index < 0) throw Error('Request coordination expired');
    permits[index] = { ...permits[index], expires: now + 120000 };
  } else if (message.action === 'traffic-release') {
    permits = permits.filter((permit) => permit.token !== message.token || permit.holder !== holder);
    if (permits.length === entry.permits.length) return { cooldownUntil };
  } else if (message.action === 'traffic-cooldown') {
    const until = boundedCooldown(message.until, now);
    if (until <= cooldownUntil) return { cooldownUntil };
    cooldownUntil = until;
    await chrome.storage.local.set({ [cooldownPrefix + owner]: { until } });
    cacheTraffic(owner, { permits, cooldownUntil });
  } else throw Error('Unknown request operation');
  await syncTrafficSession(owner, { permits, cooldownUntil });
  return { cooldownUntil };
}
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
// The action opens as a tab in some phone browsers. Match the actual popup document in either host.
const isPopup = (sender: RTMessageSender) =>
  (sender.frameId ?? 0) === 0 && sender.url?.split(/[?#]/, 1)[0] === chrome.runtime.getURL('popup.html');
async function chatSearchEnabled(): Promise<boolean> {
  try {
    return (await RTWorkerSettings.get()).chatSearch !== false;
  } catch {
    return true;
  }
}
// Firefox and older Chromium builds may not expose getKeys.
async function storageKeys(storage: RTStorageArea = chrome.storage.local): Promise<string[]> {
  return storage.getKeys ? storage.getKeys() : Object.keys((await storage.get(null)) || {});
}
const directoryCache = new Map<string, RCSDirectoryView | undefined>();
function cacheDirectory(owner: string, entry: RCSDirectoryView | undefined) {
  directoryCache.delete(owner);
  directoryCache.set(owner, entry);
  while (directoryCache.size > 10) directoryCache.delete(directoryCache.keys().next().value!);
}
chrome.storage?.onChanged?.addListener?.((changes: Record<string, RTStorageChange>, area: string) => {
  if (area !== 'local') return;
  for (const key of Object.keys(changes)) {
    if (key.startsWith(cachePrefix)) {
      const owner = key.slice(cachePrefix.length),
        next = changes[key]?.newValue;
      if (next?.schema === 2) cacheDirectory(owner, next);
      else directoryCache.delete(owner);
    } else if (key.startsWith(oldPrefix)) {
      directoryCache.delete(key.slice(oldPrefix.length));
    }
  }
});
async function entryFor(
  owner: string,
  { cached = false }: { cached?: boolean } = {}
): Promise<RCSDirectoryView | undefined> {
  if (cached && directoryCache.has(owner)) return directoryCache.get(owner);
  const key = cachePrefix + owner;
  const stored = await chrome.storage.local.get([key, oldPrefix + owner]);
  if (stored[key]?.schema === 2) {
    cacheDirectory(owner, stored[key]);
    return stored[key];
  }
  if (stored[oldPrefix + owner]) {
    const entry = Model.normalise(stored[oldPrefix + owner], owner);
    await chrome.storage.local.set({ [key]: entry });
    await chrome.storage.local.remove(oldPrefix + owner);
    cacheDirectory(owner, entry);
    return entry;
  }
  cacheDirectory(owner, undefined);
}
function mergeRecords<T extends { id: string }>(previous: T[] | undefined, additions: T[] | undefined) {
  const records = new Map((previous || []).map((record): [string, T] => [record.id, record]));
  for (const record of additions || []) records.set(record.id, record);
  return [...records.values()];
}
async function handle(message: CacheMessage, sender: RTMessageSender): Promise<CacheReply | undefined> {
  if (sender.id !== chrome.runtime.id || message?.scope !== 'rcs-directory') return;
  if (message.action === 'clear') {
    if (!isPopup(sender)) throw Error('Open the extension popup to clear the cache.');
    const only = message.owner;
    if (only !== undefined && !validOwner(only)) throw Error('Invalid account');
    const keyOf = (prefix: string) => (key: string) =>
      only ? key === prefix + only : key.startsWith(prefix);
    const keys = await storageKeys();
    await chrome.storage.local.remove(keys.filter((key) => keyOf(cachePrefix)(key) || keyOf(oldPrefix)(key)));
    if (only) directoryCache.delete(only);
    else directoryCache.clear();
    await withBackfillLeases(async () => {
      const keys = await storageKeys(chrome.storage.session!);
      await chrome.storage.session!.remove(
        keys.filter((key) =>
          [leasePrefix, backfillLeasePrefix, sessionPrefix].some((prefix) => keyOf(prefix)(key))
        )
      );
    });
    // Clear the cooldown under the traffic lock without dropping live grants.
    await withTraffic(async () => {
      const [local, session] = await Promise.all([storageKeys(), storageKeys(chrome.storage.session!)]);
      await chrome.storage.local.remove(local.filter(keyOf(cooldownPrefix)));
      for (const key of session.filter(keyOf(trafficPrefix))) {
        const owner = key.slice(trafficPrefix.length);
        const value = trafficState.get(owner) || (await chrome.storage.session!.get(key))[key];
        if (value) await syncTrafficSession(owner, { ...value, cooldownUntil: 0 });
      }
      for (const [owner, value] of trafficState)
        if (keyOf(trafficPrefix)(trafficPrefix + owner)) value.cooldownUntil = 0;
    });
    return { cleared: true };
  }
  const owner = message.owner;
  if (!validOwner(owner)) throw Error('Invalid account');
  const holder = holderKey(sender);
  const now = Date.now();
  if (message.action === 'detach') {
    const leaseKey = leasePrefix + owner,
      backfillKey = backfillLeasePrefix + owner,
      trafficKey = trafficPrefix + owner;
    const saved = await withBackfillLeases(async () => {
      const current = await chrome.storage.session!.get([leaseKey, backfillKey]);
      if (current[backfillKey]?.holder === holder) await chrome.storage.session!.remove(backfillKey);
      return current;
    });
    if (saved[leaseKey]?.holder === holder) await chrome.storage.session!.remove(leaseKey);
    await withTraffic(async () => {
      const cached = trafficState.get(owner);
      if (cached) {
        const before = cached.permits.length;
        cached.permits = cached.permits.filter((p) => p.holder !== holder);
        if (cached.permits.length !== before) await syncTrafficSession(owner, cached);
      } else {
        const current = (await chrome.storage.session!.get(trafficKey))[trafficKey];
        if (current?.permits)
          await chrome.storage.session!.set({
            [trafficKey]: {
              ...current,
              permits: current.permits.filter((p: TrafficPermit) => p.holder !== holder)
            }
          });
      }
    });
    return { detached: true };
  }
  const key = cachePrefix + owner,
    leaseKey = leasePrefix + owner,
    sessionKey = sessionPrefix + owner;
  if (message.action === 'renew' || message.action === 'release') {
    const lease = (await chrome.storage.session!.get(leaseKey))[leaseKey];
    if (!lease || lease.token !== message.token || lease.holder !== holder || !(lease.expires > now))
      throw Error('Directory update expired. Please retry.');
    if (message.action === 'release') {
      await chrome.storage.session!.remove(leaseKey);
      return { released: true };
    }
    await chrome.storage.session!.set({ [leaseKey]: { ...lease, expires: now + 90000 } });
    return { renewed: true };
  }
  const stored = await chrome.storage.session!.get([leaseKey, sessionKey]);
  const lease = stored[leaseKey],
    session = stored[sessionKey] || {};
  const entry = await entryFor(owner);
  const reply = { entry: Model.view(entry), verifiedAt: session.verifiedAt || 0 };
  if (message.action === 'read') return reply;
  if (message.action === 'invalidate') {
    await chrome.storage.session!.remove(sessionKey);
    return { ...reply, verifiedAt: 0 };
  }
  if (message.action === 'identity-state') {
    if (!(await chatSearchEnabled())) return { changed: false, disabled: true };
    // A classification of an unavailable account needs no directory lease: it only sets two fields on a person
    // already saved, and this handler runs inside the same serialized queue as every directory write.
    if (!entry || !Array.isArray(message.states)) return { changed: false };
    const identityMap = { ...entry.identities },
      accountStates = { ...(entry.accountStates || {}) };
    let changed = false;
    for (const state of message.states.slice(0, 50)) {
      const saved = identityMap[state?.id],
        kind = Model.accountState(state?.accountState);
      if (!saved?.accountUnavailable || !Number.isFinite(state.accountStateCheckedAt)) continue;
      const known = accountStates[saved.id];
      if (kind) {
        if (known?.state === kind && known.checkedAt >= state.accountStateCheckedAt) continue;
        accountStates[saved.id] = { state: kind, checkedAt: state.accountStateCheckedAt };
      }
      // A check without an answer only records when it happened.
      if (saved.accountStateCheckedAt >= state.accountStateCheckedAt && !kind) continue;
      identityMap[saved.id] = Model.identity({
        ...saved,
        accountState: kind || known?.state || saved.accountState,
        accountStateCheckedAt: state.accountStateCheckedAt
      })!;
      changed = true;
    }
    if (!changed) return { changed: false };
    const saved = Model.normalise({ ...entry, identities: identityMap, accountStates }, owner);
    await chrome.storage.local.set({ [key]: saved });
    cacheDirectory(owner, saved);
    return { changed: true, entry: Model.view(saved) };
  }
  const owns = Boolean(
    lease && lease.token === message.token && lease.holder === holder && lease.expires > now
  );
  if (message.action === 'acquire') {
    if (lease && lease.expires > now) return { ...reply, busy: true };
    const token = crypto.randomUUID();
    await chrome.storage.session!.set({ [leaseKey]: { token, holder, expires: now + 90000 } });
    return { ...reply, token };
  }
  if (!owns) throw Error('Directory update expired. Please retry.');
  if (message.action === 'publish' || message.action === 'checkpoint') {
    if (!(await chatSearchEnabled())) {
      if (message.action === 'publish') await chrome.storage.session!.remove(leaseKey);
      return { ...reply, disabled: true };
    }
    if (!Array.isArray(message.records)) throw Error('Invalid directory');
    const previous = Model.view(entry),
      identityMap = { ...(entry?.identities || {}) };
    for (const person of message.identities || []) {
      const incoming = Model.identity(person);
      if (incoming) identityMap[incoming.id] = Model.mergeIdentity(identityMap[incoming.id], incoming)!;
    }
    // Absence from a scan is not evidence of permanent conversation deletion.
    const records = mergeRecords(previous?.records, message.records);
    const complete =
      (message.action === 'publish' && message.full === true) || message.discoveryComplete === true;
    const directoryComplete = complete || Boolean(entry?.directoryComplete),
      activityComplete = message.activityComplete === true || Boolean(entry?.activityComplete);
    const saved = Model.normalise(
      {
        records,
        identities: identityMap,
        accountStates: entry?.accountStates,
        revision: message.revision || entry?.revision || '',
        nativeRevision: message.nativeRevision || entry?.nativeRevision || '',
        directoryComplete,
        activityComplete,
        directoryCursor: directoryComplete
          ? null
          : Object.hasOwn(message, 'directoryCursor')
            ? message.directoryCursor
            : entry?.directoryCursor,
        activityCursor: activityComplete
          ? null
          : Object.hasOwn(message, 'activityCursor')
            ? message.activityCursor
            : entry?.activityCursor,
        directoryVerifiedAt: complete ? now : entry?.directoryVerifiedAt || 0
      },
      owner
    );
    await chrome.storage.local.set({ [key]: saved });
    cacheDirectory(owner, saved);
    if (complete) await chrome.storage.session!.set({ [sessionKey]: { verifiedAt: now } });
    if (message.action === 'publish') await chrome.storage.session!.remove(leaseKey);
    return { entry: Model.view(saved), verifiedAt: complete ? now : reply.verifiedAt };
  }
  throw Error('Unknown cache operation');
}
const onDirectoryMessage = (
  message: CacheMessage,
  sender: RTMessageSender,
  respond: (response?: unknown) => void
) => {
  if (message?.scope !== 'rcs-directory') return;
  const traffic = typeof message.action === 'string' && message.action.startsWith('traffic-');
  const result = traffic
    ? withTraffic(() => handleTraffic(message, sender))
    : queue.then(() => handle(message, sender));
  if (!traffic) queue = result.catch(() => {});
  result.then(
    (value) => respond({ ok: true, ...value }),
    () => respond({ ok: false, error: 'Unable to coordinate the username cache. Please retry.' })
  );
  return true;
};
if (globalThis.RTBackground) {
  globalThis.RTBackground.register('rcs-directory', onDirectoryMessage);
} else {
  chrome.runtime.onMessage.addListener(onDirectoryMessage);
}

/* Independent write queue: directory refreshes cannot block saved-message searches. */
const messageStatsKey = 'rcs-message-stats-v2';
const oldMessageStatsKey = 'rcs-message-stats-v1';
const messageStatsDirtyKey = 'rcs-message-stats-dirty';
let messageStatsTimer = 0;
let messageStatsCache: MessageStatsLedger | null | undefined = undefined;
let messageStatsWork: Promise<unknown> = Promise.resolve();
let pendingGlobalStats: Promise<CacheReply> | null = null;
const emptyMessageStats = (): MessageStats => ({ messages: 0, rooms: 0, completeRooms: 0, approxBytes: 0 });
const messageStatNames = Object.keys(emptyMessageStats()) as (keyof MessageStats)[];
// Per account: {owner:{name,stats}}.
function validMessageStats(entry: MessageStatsLedger | undefined): boolean {
  return Boolean(
    entry &&
      entry.accounts &&
      typeof entry.accounts === 'object' &&
      Object.entries(entry.accounts).every(
        ([owner, account]) =>
          RCSMessageStore.ownerOK(owner) &&
          account?.stats &&
          messageStatNames.every((name) => Number.isFinite(account.stats[name]) && account.stats[name] >= 0)
      )
  );
}
async function readMessageStatsCache(): Promise<MessageStatsLedger | null | undefined> {
  if (messageStatsCache !== undefined) return messageStatsCache;
  try {
    const stored = await chrome.storage?.local?.get?.([messageStatsKey, messageStatsDirtyKey]);
    const entry = stored?.[messageStatsKey];
    if (messageStatsCache === undefined)
      messageStatsCache = !stored?.[messageStatsDirtyKey] && validMessageStats(entry) ? entry : null;
    // The combined totals earlier versions kept.
    await chrome.storage?.local?.remove?.(oldMessageStatsKey);
  } catch {
    if (messageStatsCache === undefined) messageStatsCache = null;
  }
  return messageStatsCache;
}
async function persistMessageStats() {
  if (messageStatsTimer) clearTimeout(messageStatsTimer);
  messageStatsTimer = 0;
  if (!messageStatsCache) return;
  await chrome.storage.local.set({ [messageStatsKey]: messageStatsCache, [messageStatsDirtyKey]: false });
}
function updateMessageStatsCache(delta: MessageStatsDelta) {
  messageStatsWork = messageStatsWork
    .then(async () => {
      if (delta.clearAll) {
        if (messageStatsTimer) clearTimeout(messageStatsTimer);
        messageStatsTimer = 0;
        messageStatsCache = { accounts: {} };
        await chrome.storage.local.remove([messageStatsKey, oldMessageStatsKey, messageStatsDirtyKey]);
        return;
      }
      const current = await readMessageStatsCache();
      if (!current) return;
      const accounts = { ...current.accounts };
      if (delta.removed) delete accounts[delta.owner!];
      else {
        const before = accounts[delta.owner!] || { stats: emptyMessageStats() };
        accounts[delta.owner!] = {
          ...before,
          stats: Object.fromEntries(
            messageStatNames.map((name) => [name, Math.max(0, before.stats[name] + (delta[name] || 0))])
          ) as unknown as MessageStats
        };
      }
      messageStatsCache = { accounts };
      if (messageStatsTimer) return;
      // The ledger remains authoritative if the worker terminates before this write.
      await chrome.storage.local.set({ [messageStatsDirtyKey]: true });
      messageStatsTimer = setTimeout(() => {
        messageStatsWork = messageStatsWork.then(persistMessageStats).catch(() => {});
      }, 1000);
    })
    .catch(() => {});
}
// The saved account's current name and picture first, then what chat itself has recorded for the account.
async function messageAccountList(accounts: MessageStatsLedger['accounts']) {
  let saved: Array<{ owner?: string; username?: string; avatar?: unknown }> = [];
  try {
    saved = (await chrome.storage?.local?.get?.('rt-accounts-v1'))?.['rt-accounts-v1']?.accounts || [];
  } catch {}
  const list = await Promise.all(
    Object.entries(accounts).map(async ([owner, account]) => {
      const known = saved.find((item) => '@' + item?.owner === owner.split(':')[0]);
      const picture = (value: unknown) => globalThis.RTPostModel?.avatarUrl?.(value) || '';
      const savedPicture = picture(known?.avatar),
        person =
          known?.username && savedPicture
            ? null
            : (await entryFor(owner, { cached: true }).catch(() => null))?.identities?.[owner];
      const name =
        known?.username || (person?.name && person.name !== 'You' ? person.name : '') || account.name || '';
      return {
        owner,
        name: String(name).replace(/^u\//, ''),
        avatar: savedPicture || picture(person?.avatar),
        stats: { ...account.stats }
      };
    })
  );
  return list.sort(
    (a, b) =>
      b.stats.messages - a.stats.messages || a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner)
  );
}
async function globalMessageStats(): Promise<CacheReply> {
  const total = async (accounts: MessageStatsLedger['accounts']) => {
    const stats = emptyMessageStats();
    for (const account of Object.values(accounts))
      for (const name of messageStatNames) stats[name] += account.stats[name];
    return {
      persistent: messages.persistent,
      accounts: Object.keys(accounts).length,
      stats,
      list: await messageAccountList(accounts)
    };
  };
  await messageStatsWork;
  if (messageStatsTimer) {
    messageStatsWork = messageStatsWork.then(persistMessageStats).catch(() => {});
    await messageStatsWork;
  }
  const cached = await readMessageStatsCache();
  if (cached) return total(cached.accounts);
  if (!pendingGlobalStats) {
    pendingGlobalStats = (async () => {
      const epoch = messages.writeEpoch;
      const accounts = Object.fromEntries(
        (await messages.accounts()).map(({ owner, name, stats }) => [owner, { name, stats }])
      );
      if (messages.writeEpoch === epoch) {
        messageStatsWork = messageStatsWork
          .then(async () => {
            if (messages.writeEpoch !== epoch) return;
            messageStatsCache = { accounts };
            await persistMessageStats();
          })
          .catch(() => {});
      }
      return total(accounts);
    })().finally(() => {
      pendingGlobalStats = null;
    });
  }
  return pendingGlobalStats;
}
// Moving an account to its own database can outlast the worker's idle limit; an extension call now and then extends it.
let lastKeepAlive = 0;
const messages = new RCSMessageAccounts.Accounts({
  onStatsDelta: updateMessageStatsCache,
  copyDelay: 1500,
  onWorking() {
    const now = Date.now();
    if (now - lastKeepAlive > 15000) {
      lastKeepAlive = now;
      try {
        chrome.runtime.getPlatformInfo?.(() => {});
      } catch {}
    }
  }
});
// An update moves every account's saved messages right away, so nothing waits for chat to be opened.
chrome.runtime.onInstalled?.addListener(() => {
  messages.resume({ recheck: true }).catch(() => {});
});
chrome.runtime.onStartup?.addListener(() => {
  messages.resume().catch(() => {});
});
let messageQueue: Promise<unknown> = Promise.resolve();
async function notifyMessageTabs(
  owner: string | null,
  cleared = false,
  roomIds?: string[],
  coverageChanged = false
) {
  const tabs = await chrome.tabs!.query({ url: ['https://reddit.com/*', 'https://*.reddit.com/*'] });
  for (const tab of tabs)
    void chrome
      .tabs!.sendMessage(tab.id, {
        scope: 'rcs-messages-changed',
        owner,
        cleared,
        ...(roomIds ? { roomIds } : {}),
        ...(coverageChanged ? { coverageChanged: true } : {})
      })
      .catch(() => {});
}
// A burst of native events shares one broadcast. An unspecified room list means refresh the account.
const pendingMessageNotices = new Map<string, MessageNotice>();
let messageNoticeTimer = 0,
  messageNoticeWork: Promise<unknown> = Promise.resolve();
function flushMessageNotices() {
  if (messageNoticeTimer) clearTimeout(messageNoticeTimer);
  messageNoticeTimer = 0;
  if (!pendingMessageNotices.size) return messageNoticeWork;
  const notices = [...pendingMessageNotices];
  pendingMessageNotices.clear();
  messageNoticeWork = messageNoticeWork.then(() =>
    Promise.all(
      notices.map(([owner, notice]) =>
        notifyMessageTabs(
          owner,
          false,
          notice.rooms ? [...notice.rooms] : undefined,
          notice.coverageChanged
        ).catch(() => {})
      )
    )
  );
  return messageNoticeWork;
}
// A short worker-local history proves which rooms can change an ordered
// prefix. A restart, identity change, or expired revision uses a full read.
const searchChanges = new Map<string, SearchState>();
function searchState(owner: string) {
  let state = searchChanges.get(owner);
  if (!state) state = { epoch: crypto.randomUUID(), sequence: 0, writes: [], identities: undefined };
  searchChanges.delete(owner);
  searchChanges.set(owner, state);
  if (searchChanges.size > 8) searchChanges.delete(searchChanges.keys().next().value!);
  return state;
}
function noteSearchWrite(owner: string, roomIds: unknown) {
  const state = searchState(owner);
  state.writes.push({
    sequence: ++state.sequence,
    rooms: Array.isArray(roomIds) && roomIds.length <= 64 ? (roomIds as string[]) : null
  });
  if (state.writes.length > 64) state.writes.shift();
}
async function searchSavedMessages(message: CacheMessage & { owner: string }) {
  const { owner, searchSince } = message,
    directory = await entryFor(owner, { cached: true }),
    state = searchState(owner);
  if (state.identities !== directory?.identities) {
    state.identities = directory?.identities;
    noteSearchWrite(owner, null);
  }
  const sequence = state.sequence,
    epoch = messages.writeEpoch;
  const page = await messages.search(owner, { ...message, committed: true }, directory);
  if (
    searchChanges.get(owner) !== state ||
    state.sequence !== sequence ||
    messages.writeEpoch !== epoch ||
    messages.locks.has(owner) ||
    directoryCache.get(owner)?.identities !== state.identities
  )
    return page;
  const searchRevision = state.epoch + ':' + sequence;
  const eligible =
    typeof searchSince === 'string' && searchSince.length <= 100 && searchSince.startsWith(state.epoch + ':');
  const since = eligible ? Number(searchSince.slice(state.epoch.length + 1)) : NaN;
  let searchRooms = null;
  if (
    Number.isSafeInteger(since) &&
    since >= 0 &&
    since <= sequence &&
    since >= (state.writes[0]?.sequence || 1) - 1
  ) {
    const rooms = new Set();
    for (const write of state.writes) {
      if (write.sequence <= since) continue;
      if (!write.rooms) {
        rooms.clear();
        rooms.add(null);
        break;
      }
      for (const room of write.rooms) rooms.add(room);
      if (rooms.size > 64) break;
    }
    if (!rooms.has(null) && rooms.size <= 64) searchRooms = [...rooms];
  }
  return { ...page, searchRevision, ...(searchSince !== undefined ? { searchRooms } : {}) };
}
function queueMessageNotice(owner: string, roomIds: string[] | undefined, coverageChanged: boolean) {
  noteSearchWrite(owner, roomIds);
  const notice = pendingMessageNotices.get(owner) || { rooms: new Set(), coverageChanged: false };
  if (!roomIds) notice.rooms = null;
  if (notice.rooms)
    for (const id of roomIds!) {
      notice.rooms.add(id);
      if (notice.rooms.size > 100) {
        notice.rooms = null;
        break;
      }
    }
  notice.coverageChanged ||= coverageChanged;
  pendingMessageNotices.set(owner, notice);
  if (pendingMessageNotices.size >= 20) void flushMessageNotices();
  else messageNoticeTimer ||= setTimeout(flushMessageNotices, 100);
}
async function handleBackfillLease(message: CacheMessage, sender: RTMessageSender) {
  const owner = message.owner;
  if (!RCSMessageStore.ownerOK(owner)) throw Error('Invalid account');
  const holder = sender.tab?.id + ':' + (sender.documentId || sender.frameId || 0);
  const key = backfillLeasePrefix + owner,
    now = Date.now();
  const lease = (await chrome.storage.session!.get(key))[key];
  const active = Boolean(lease && lease.expires > now);
  if (message.op === 'acquire') {
    if (active && lease.holder !== holder) return { busy: true };
    const token = crypto.randomUUID();
    await chrome.storage.session!.set({ [key]: { token, holder, expires: now + 90000 } });
    return { token };
  }
  if (message.op === 'renew') {
    if (!active || lease.token !== message.token || lease.holder !== holder) return { expired: true };
    await chrome.storage.session!.set({ [key]: { ...lease, expires: now + 90000 } });
    return { renewed: true };
  }
  if (message.op === 'release') {
    if (lease && lease.holder === holder && (!message.token || lease.token === message.token))
      await chrome.storage.session!.remove(key);
    return { released: true };
  }
  throw Error('Unknown backfill lease operation');
}
async function handleMessages(
  message: CacheMessage,
  sender: RTMessageSender,
  sendRoomRecords?: (records: unknown) => void
): Promise<CacheReply> {
  if (sender.id !== chrome.runtime.id) throw Error('Invalid sender');
  const popup = isPopup(sender);
  if (!popup && !/^https:\/\/([a-z0-9-]+\.)*reddit\.com\//i.test(sender.url || sender.tab?.url || ''))
    throw Error('Invalid message origin');
  if (message.action === 'clear') {
    if (!popup) throw Error('Open the extension popup to clear saved messages.');
    if (message.owner && !RCSMessageStore.ownerOK(message.owner)) throw Error('Invalid account');
    await messages.clear(message.owner);
    if (message.owner) searchChanges.delete(message.owner);
    else searchChanges.clear();
    // Recent searches are typed message queries: they are cleared with the messages they came from.
    // Profile and subreddit recents (rt-recent-v1:) are cleared the same way, for every scope.
    // Profile and subreddit recents use the bare t2_ id; chat uses @t2_…:reddit.com.
    if (message.owner)
      await chrome.storage.local.remove([
        recentPrefix + message.owner,
        scopedRecentPrefix + message.owner,
        scopedRecentPrefix + message.owner.slice(1).split(':')[0]
      ]);
    else {
      const keys = await storageKeys();
      await chrome.storage.local.remove(
        keys.filter((key) => key.startsWith(recentPrefix) || key.startsWith(scopedRecentPrefix))
      );
    }
    await flushMessageNotices();
    await notifyMessageTabs(message.owner || null, true);
    return { cleared: true };
  }
  if (message.action === 'stats' && popup)
    return message.owner ? messages.stats(message.owner, { committed: true }) : globalMessageStats();
  if (!RCSMessageStore.ownerOK(message.owner)) throw Error('Invalid account');
  if (message.action === 'backfill-lease')
    return withBackfillLeases(() => handleBackfillLease(message, sender));
  if (message.action === 'coverage') return messages.coverage(message.owner, message.roomIds);
  if (message.action === 'mark-inaccessible') {
    if (!(await chatSearchEnabled())) return { disabled: true };
    const result = await messages.markInaccessible(message.owner, message.roomId, message.status);
    queueMessageNotice(message.owner, [message.roomId!], true);
    return result;
  }
  if (message.action === 'update-heads') {
    if (!(await chatSearchEnabled())) return { disabled: true };
    return messages.updateHeads(message.owner, message.heads);
  }
  if (message.action === 'ingest') {
    if (!(await chatSearchEnabled())) return { changed: false, disabled: true };
    const result = await messages.ingest(message);
    if (result.changed !== false || result.coverageChanged)
      queueMessageNotice(message.owner, result.roomIds, Boolean(result.coverageChanged));
    return result;
  }
  // Layout hints do not broadcast message changes or restart active searches.
  if (message.action === 'image-dimensions') {
    if (!(await chatSearchEnabled())) return { changed: false, disabled: true };
    const result = await messages.rememberDimensions(message);
    if (result.changed) noteSearchWrite(message.owner, result.roomIds);
    return result;
  }
  if (message.action === 'mark-native-import-complete') {
    if (!(await chatSearchEnabled())) return { nativeImportComplete: false, disabled: true };
    await messages.importState(message.owner, true);
    return { nativeImportComplete: true };
  }
  if (message.action === 'stats') return messages.stats(message.owner, { committed: true });
  if (message.action === 'summaries') return messages.summaries(message.owner, { committed: true });
  if (message.action === 'search') return searchSavedMessages(message as CacheMessage & { owner: string });
  if (message.action === 'search-count') {
    const needsDir = Boolean(
      (message.from && message.from !== 'all') ||
        (typeof message.query === 'string' && /from:/i.test(message.query))
    );
    return messages.searchCount(
      message.owner,
      { ...message, committed: true },
      needsDir ? await entryFor(message.owner, { cached: true }) : undefined
    );
  }
  if (message.action === 'message-bodies') return messages.messageBodies(message.owner, message.ids);
  if (message.action === 'room') {
    if (typeof message.roomId !== 'string' || !message.roomId || message.roomId.length > 1000)
      throw Error('Invalid room');
    return messages.room(message.owner, message.roomId, await entryFor(message.owner, { cached: true }), {
      committed: true,
      send: sendRoomRecords
    });
  }
  throw Error('Unknown message operation');
}
const onHealthMessage = (
  message: CacheMessage,
  sender: RTMessageSender,
  respond: (response?: unknown) => void
) => {
  // Answer without opening storage or joining any queue. A timeout probe must
  // distinguish a slow database read from a worker that cannot receive work.
  if (message?.scope !== 'rcs-cache-health') return;
  respond({ ok: sender.id === chrome.runtime.id });
};
const onMessagesMessage = (
  message: CacheMessage,
  sender: RTMessageSender,
  respond: (response?: unknown) => void
) => {
  if (message?.scope !== 'rcs-messages') return;
  // Reads see committed data without joining the capture/clear mutation queue.
  // Mutations retain their order and native producers still wait for their ack.
  const reading = [
    'search',
    'search-count',
    'room',
    'message-bodies',
    'stats',
    'summaries',
    'coverage',
    'backfill-lease'
  ].includes(message.action!);
  const result = reading
    ? handleMessages(message, sender)
    : messageQueue.then(() => handleMessages(message, sender));
  if (!reading) messageQueue = result.catch(() => {});
  result.then(
    (value) => respond({ ok: true, ...value }),
    (error) => respond({ ok: false, error: error?.message || 'Unable to save messages. Please retry.' })
  );
  return true;
};
if (globalThis.RTBackground) {
  globalThis.RTBackground.register('rcs-cache-health', onHealthMessage);
  globalThis.RTBackground.register('rcs-messages', onMessagesMessage);
} else {
  chrome.runtime.onMessage.addListener((message: CacheMessage, sender, respond) => {
    if (message?.scope === 'rcs-cache-health') {
      onHealthMessage(message, sender, respond);
      return;
    }
    return onMessagesMessage(message, sender, respond);
  });
}

chrome.runtime.onConnect?.addListener((port: RTPort) => {
  if (port.name !== 'rcs-room-snapshot') return;
  let closed = false;
  port.onDisconnect.addListener(() => {
    closed = true;
  });
  const send = (value: unknown) => {
    if (closed) throw Error('Room snapshot reader disconnected');
    port.postMessage(value);
  };
  const read = ({ owner, roomId }: { owner?: string; roomId?: string } = {}) => {
    port.onMessage.removeListener(read);
    handleMessages({ action: 'room', owner, roomId }, port.sender!, (records) => send({ records }))
      .then(
        (result) => send({ ok: true, result }),
        (error) => {
          if (!closed) send({ ok: false, error: error?.message || 'Unable to read saved messages' });
        }
      )
      .catch(() => {});
  };
  port.onMessage.addListener(read);
});
