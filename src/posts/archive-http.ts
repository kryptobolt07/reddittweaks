/* Archive transport for the post broker: shared state, caches, backoff, pacing and bounded fetches. */
export interface ArchiveEnv {
  Model: NonNullable<typeof globalThis.RTPostModel>;
  ownMemo: ReturnType<NonNullable<typeof globalThis.RTArchiveMemo>['create']> | undefined;
  cacheBytes: number;
  ownArchiveBusy: boolean;
  ownArchivePending: number;
  ownArchiveLast: number;
  ownArchiveEpoch: number;
  ownArchiveFailure: (BrokerFail & { retryAt: number }) | null;
  active: number;
  cooldownUntil: number;
  unavailableUntil: number;
  unavailableCount: number;
  unavailableMaintenance: boolean;
  backoffLoaded: Promise<void> | null;
}
// Model and ownMemo are assigned by the entry module where the script read them before.
export const env = {
  cacheBytes: 0,
  ownArchiveBusy: false,
  ownArchivePending: 0,
  ownArchiveLast: 0,
  ownArchiveEpoch: 0,
  ownArchiveFailure: null,
  active: 0,
  cooldownUntil: 0,
  unavailableUntil: 0,
  unavailableCount: 0,
  unavailableMaintenance: false,
  backoffLoaded: null
} as ArchiveEnv;
export type PostItem = import('./discovery/types').DiscoveryPost;
export type NormalizedEntry = RTNormalizedPost | RTNormalizedComment;
export type BrokerSender = RTMessageSender & { page?: string };
export type BrokerMessage = Record<string, unknown>;
export interface BrokerFail {
  ok: false;
  error: string;
  code: string;
  incomplete: boolean;
  retryAt?: number;
  status?: number;
}
export interface ArchiveSubredditInfo {
  name: string;
  title: string;
  description: string;
  subscribers: number;
  created: number;
  over18: boolean;
  icon?: string;
  banner?: string;
  mobileBanner?: string;
  bannerColor?: string;
  primaryColor?: string;
}
export interface BrokerSuccess {
  ok: true;
  posts?: (PostItem | NormalizedEntry)[];
  before?: number | null;
  hasMore?: boolean;
  source?: string;
  incomplete?: boolean;
  cursorStalled?: boolean;
  paginationWarning?: string;
  cursorMode?: string;
  cursor?: number | null;
  sort?: string;
  buckets?: { key: string; count: number }[];
  by?: string;
  subreddit?: ArchiveSubredditInfo;
  settings?: RTSettings;
  retryAt?: number;
  status?: number;
  code?: string;
}
export type BrokerResponse = BrokerFail | BrokerSuccess;
export interface CacheEntry {
  value: BrokerResponse;
  bytes: number;
  expires: number;
}
export interface TitleEntry {
  title: string;
  subreddit: string;
  over18: boolean;
  spoiler: boolean;
  expires: number;
}
export interface CommentContextScope {
  children: Map<string, { parentId?: string; linkId: string }>;
  expires: number;
}
export interface OwnArchiveJob {
  run: () => Promise<BrokerResponse>;
  low: boolean;
  resolve: (value: BrokerResponse) => void;
  reject: (reason?: unknown) => void;
}

// limit is the profile page size (API maximum 100); ID lookups are bounded separately by their validated input.
export const limit = 100,
  ttl = 30000,
  timeoutMs = 12000;
export const readSettings = (): Promise<RTSettings> =>
  globalThis.RTWorkerSettings?.get() ||
  chrome.storage.local
    .get(globalThis.RTRuntime.SETTINGS_STORAGE_KEY)
    .then((saved) => env.Model.normalizeSettings(saved[globalThis.RTRuntime.SETTINGS_STORAGE_KEY]));
// Comment parent titles: in-memory only, keyed by post ID, shared across profiles.
export const titleTtl = 600000,
  titleMax = 2000,
  titleTimeoutMs = 6000;
export const archiveInit: RequestInit = {
  credentials: 'omit',
  referrerPolicy: 'no-referrer',
  redirect: 'error'
};
export const removalWanted = new Map<string, Set<string>>(),
  pending = new Map<string, Promise<BrokerResponse>>(),
  cache = new Map<string, CacheEntry>(),
  titles = new Map<string, TitleEntry>(),
  profiles = new Map<string, Promise<BrokerResponse>>(),
  commentContexts = new Map<string, CommentContextScope>(),
  subscribers = new Set<number>();
// Retain up to 50 recent responses within an 8 MiB serialized UTF-16
// budget, leaving wide archive pages usable without caching all of them.
export const cacheBudget = 8 * 1024 * 1024;
export function dropCached(key: string) {
  const entry = cache.get(key);
  if (entry) {
    env.cacheBytes -= entry.bytes;
    cache.delete(key);
  }
}
export function clearCache() {
  cache.clear();
  env.cacheBytes = 0;
}
export function cached(key: string) {
  const entry = cache.get(key);
  if (!entry || entry.expires <= Date.now()) {
    dropCached(key);
    return undefined;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry;
}
export function rememberCached(key: string, value: BrokerResponse, lifetime: number) {
  const bytes = (key.length + JSON.stringify(value).length) * 2;
  dropCached(key);
  if (bytes > cacheBudget) return;
  const now = Date.now();
  for (const [id, entry] of cache) if (entry.expires <= now) dropCached(id);
  while (cache.size >= 50 || env.cacheBytes + bytes > cacheBudget) dropCached(cache.keys().next().value!);
  cache.set(key, { value, bytes, expires: now + lifetime });
  env.cacheBytes += bytes;
}
export const ownArchiveWaiting: OwnArchiveJob[] = [];
// One paced queue for your own archive reads. Item lookups decide what Removed shows now, so they go ahead of
// waiting author-history pages (low); each kind keeps its own order.
export function ownArchiveQueue(
  run: () => Promise<BrokerResponse>,
  { low = false } = {}
): Promise<BrokerResponse> {
  if (env.ownArchivePending >= 50) return Promise.resolve(fail('Too many archive requests.', 'busy'));
  env.ownArchivePending++;
  return new Promise<BrokerResponse>((resolve, reject) => {
    ownArchiveWaiting.push({ run, low, resolve, reject });
    drainOwnArchive();
  }).finally(() => env.ownArchivePending--);
}
export async function drainOwnArchive() {
  if (env.ownArchiveBusy) return;
  env.ownArchiveBusy = true;
  try {
    while (ownArchiveWaiting.length) {
      const index = Math.max(
          0,
          ownArchiveWaiting.findIndex((job) => !job.low)
        ),
        [job] = ownArchiveWaiting.splice(index, 1);
      try {
        job.resolve(await job.run());
      } catch (error) {
        job.reject(error);
      }
    }
  } finally {
    env.ownArchiveBusy = false;
  }
}
export async function paceOwnArchive(run: () => Promise<BrokerResponse>): Promise<BrokerResponse> {
  if (env.ownArchiveFailure?.retryAt! > Date.now()) return env.ownArchiveFailure!;
  const wait = Math.max(0, 1000 - (Date.now() - env.ownArchiveLast));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  env.ownArchiveLast = Date.now();
  // Service trouble pauses your archive reads for a minute. A 4xx refuses that one query (Arctic Shift answers a
  // heavy author query with 422 at times), so it doesn't stop item lookups or a retry.
  const value = await run(),
    refused = value.code === 'http-error' && value.status! >= 400 && value.status! < 500;
  if (
    !refused &&
    ['timeout', 'network-error', 'http-error', 'invalid-response'].includes(value.code as string)
  )
    env.ownArchiveFailure = { ...(value as BrokerFail), retryAt: Date.now() + 60000 };
  else if (value.ok) env.ownArchiveFailure = null;
  return value;
}
export async function ownArchiveAccount(message: BrokerMessage, sender: BrokerSender, username: string) {
  if (!message.owner) return null;
  const me = await globalThis.RTRemovalBroker?.verify(sender, username);
  return me && me.owner === message.owner && me.username.toLowerCase() === username ? me : null;
}
export async function ownArchiveAllowed(
  message: BrokerMessage,
  sender: BrokerSender,
  me: { owner: string; username: string },
  epoch: number
) {
  if (epoch !== env.ownArchiveEpoch || !(await enabled(false, message.monitor === true))) return false;
  const current = await ownArchiveAccount(message, sender, me.username.toLowerCase());
  return current?.owner === me.owner;
}
export const waiters: (() => void)[] = [];
// Arctic Shift answers 503 {"error":"Under maintenance"} while it is down.
// Pause every archive request (all tabs) with growing backoff, so pages fail
// fast instead of re-requesting a service that is offline.
export const unavailable = () =>
  fail(
    env.unavailableMaintenance
      ? 'Arctic Shift is down for maintenance.'
      : 'Arctic Shift is temporarily unavailable.',
    env.unavailableMaintenance ? 'maintenance' : 'unavailable',
    { retryAt: env.unavailableUntil }
  );
export async function markUnavailable(response: Response, controller: AbortController, probe = false) {
  let text = '';
  try {
    text = (await readBounded(response, controller)) || '';
  } catch {}
  env.unavailableMaintenance = /maintenance/i.test(text.slice(0, 2000));
  // Requests already in flight report the same outage; count it once. A
  // reader's explicit probe that fails starts the next, longer pause.
  if (probe || env.unavailableUntil <= Date.now()) {
    env.unavailableCount++;
    env.unavailableUntil = Date.now() + Math.min(60000 * 2 ** (env.unavailableCount - 1), 600000);
    persistBackoff();
  }
  return unavailable();
}
export function markAvailable() {
  const dirty = env.unavailableUntil || env.unavailableCount;
  env.unavailableUntil = 0;
  env.unavailableCount = 0;
  env.unavailableMaintenance = false;
  if (dirty) persistBackoff();
}
// Backoff state survives service-worker restarts through chrome.storage.session (memory-only, cleared with the browser session).
export const backoffKey = 'rt-archive-backoff-v1',
  maxCooldown = 3600000;
export function persistBackoff() {
  try {
    Promise.resolve(
      chrome.storage?.session?.set?.({
        [backoffKey]: {
          cooldownUntil: env.cooldownUntil,
          unavailableUntil: env.unavailableUntil,
          unavailableCount: env.unavailableCount,
          unavailableMaintenance: env.unavailableMaintenance
        }
      })
    ).catch(() => {});
  } catch {}
}
// Read once at worker start; each request re-reads so another worker instance's newer state is honored.
export async function loadBackoff() {
  try {
    const stored = await chrome.storage?.session?.get?.(backoffKey),
      saved = stored?.[backoffKey] as
        | {
            cooldownUntil?: unknown;
            unavailableUntil?: unknown;
            unavailableCount?: unknown;
            unavailableMaintenance?: unknown;
          }
        | undefined,
      now = Date.now();
    if (!saved || typeof saved !== 'object') return;
    const bounded = (value: unknown) =>
      Number.isFinite(value as number) ? Math.min(Math.max(0, value as number), now + maxCooldown) : 0;
    env.cooldownUntil = Math.max(env.cooldownUntil, bounded(saved.cooldownUntil));
    if (bounded(saved.unavailableUntil) > env.unavailableUntil) {
      env.unavailableUntil = bounded(saved.unavailableUntil);
      env.unavailableMaintenance = saved.unavailableMaintenance === true;
    }
    if (Number.isInteger(saved.unavailableCount as number))
      env.unavailableCount = Math.max(
        env.unavailableCount,
        Math.min(Math.max(0, saved.unavailableCount as number), 20)
      );
  } catch {}
}
export function fail(
  message: string,
  code = 'archive-error',
  extra: { retryAt?: number; status?: number } = {}
): BrokerFail {
  return { ok: false, error: message, code, incomplete: true, ...extra };
}
export async function enabled(requireRestoration = false, monitor = false) {
  const settings = await readSettings();
  const allowed = (monitor ? settings.ownRemoval : settings.postDiscovery) && settings.archiveDiscovery;
  if (!allowed) {
    clearCache();
    titles.clear();
    commentContexts.clear();
  }
  return allowed && (!requireRestoration || settings.restoreDeletedContent);
}
export const disabled = () => fail('Enable archive discovery in Reddit Tweaks settings.', 'disabled');
export function authorized(sender: BrokerSender, username: string, ids: string[] | null) {
  if (sender?.id !== chrome.runtime.id || (sender.frameId != null && sender.frameId !== 0)) return false;
  try {
    const url = new URL(sender.url!);
    if (
      url.protocol !== 'https:' ||
      !['reddit.com', 'www.reddit.com', 'old.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(
        url.hostname
      ) ||
      url.port
    )
      return false;
    if (sender.origin && sender.origin !== url.origin) return false;
    // sender.url stays at the document's first URL after Reddit's in-page
    // navigation (profile -> post, post -> profile). Our content script reports
    // its current location (only extension scripts can message the worker);
    // the tab URL is the fallback. The route must match that current page.
    let current = sender.tab?.url ? new URL(sender.tab.url) : url;
    if (typeof sender.page === 'string') current = new URL(sender.page);
    if (current.origin !== url.origin || current.protocol !== 'https:') return false;
    if (ids) {
      const detail = current.pathname.match(/^\/(?:(?:r|user)\/[^/]+\/)?comments\/([a-z0-9]+)(?:\/.*)?$/i);
      return Boolean(detail && ids.length === 1 && detail[1]!.toLowerCase() === ids[0]);
    }
    const profile = current.pathname.match(
      /^\/user\/([A-Za-z0-9_-]{1,20})(?:\/(submitted|comments|search|hidden))?\/?$/i
    );
    if (profile?.[2]?.toLowerCase() === 'hidden' && current.searchParams.get('rt_view') !== 'removed')
      return false;
    return profile?.[1]!.toLowerCase() === username.toLowerCase();
  } catch {
    return false;
  }
}
export async function slot() {
  if (env.active >= 2) {
    // The own-removal and public brokers share these transport slots.
    if (waiters.length >= 50) return null;
    await new Promise<void>((resolve) => waiters.push(resolve));
  } else env.active++;
  return () => {
    const next = waiters.shift();
    if (next) next();
    else env.active--;
  };
}
export function cooldown(response: Response) {
  const now = Date.now(),
    retry = response.headers?.get('Retry-After'),
    reset = response.headers?.get('X-RateLimit-Reset'),
    resetAt = response.headers?.get('X-RateLimit-Reset-At');
  let until = 0;
  if (retry) {
    const seconds = Number(retry);
    until = Number.isFinite(seconds) ? now + Math.max(0, seconds) * 1000 : Date.parse(retry) || 0;
  }
  if (reset) {
    const number = Number(reset);
    if (Number.isFinite(number))
      until = Math.max(until, number > 1e9 ? number * 1000 : now + Math.max(0, number) * 1000);
  }
  // X-RateLimit-Reset-At is an absolute epoch in milliseconds; values below 1e12 are read as epoch seconds.
  if (resetAt) {
    const number = Number(resetAt);
    if (Number.isFinite(number) && number > 0)
      until = Math.max(until, number < 1e12 ? number * 1000 : number);
  }
  if (response.status === 429 && until <= now) until = now + 60000;
  until = Math.min(until, now + maxCooldown);
  if (response.status === 429 || response.headers?.get('X-RateLimit-Remaining') === '0') {
    const before = env.cooldownUntil;
    env.cooldownUntil = Math.max(env.cooldownUntil, until);
    if (env.cooldownUntil !== before) persistBackoff();
  }
}
// Shared transport bound for every archive response: declared length first, then streamed bytes. Returns null when too large.
export async function readBounded(response: Response, controller: AbortController) {
  if (Number(response.headers?.get('Content-Length')) > 3000000) return null;
  let text = '';
  if (response.body?.getReader && typeof TextDecoder !== 'undefined') {
    const reader = response.body.getReader(),
      decoder = new TextDecoder();
    let bytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 3000000) {
          controller.abort();
          await reader.cancel();
          return null;
        }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  } else text = await response.text();
  return text.length > 3000000 ? null : text;
}
export async function request(
  username: string,
  before: number | null | undefined,
  ids: string[] | null,
  kind: 'post' | 'comment' = 'post',
  {
    contextOnly = false,
    recoverSender = null,
    titles = true,
    force = false,
    monitor = false
  }: {
    contextOnly?: boolean;
    recoverSender?: BrokerSender | null;
    titles?: boolean | 'removed';
    force?: boolean;
    monitor?: boolean;
  } = {}
): Promise<BrokerResponse> {
  const release = await slot();
  if (!release) return fail('Too many archive requests.', 'busy');
  let released = false;
  const freeSlot = () => {
    if (!released) {
      released = true;
      release();
    }
  };
  try {
    if (!(await enabled(Boolean(recoverSender), monitor))) return disabled();
    await env.backoffLoaded;
    await loadBackoff();
    if (recoverSender && !authorized(recoverSender, username, null))
      return fail('Archive recovery requires the matching Reddit profile.', 'forbidden');
    if (env.cooldownUntil > Date.now())
      return fail('Archive requests are cooling down.', 'rate-limited', { retryAt: env.cooldownUntil });
    // A reader's explicit Retry now may probe once during the pause.
    if (env.unavailableUntil > Date.now() && !force) return unavailable();
    const url = new URL(
      'https://arctic-shift.photon-reddit.com/api/' +
        (kind === 'comment' ? 'comments' : 'posts') +
        '/' +
        (ids ? 'ids' : 'search')
    );
    if (ids) url.searchParams.set('ids', ids.join(','));
    else {
      url.searchParams.set('author', username);
      url.searchParams.set('sort', 'desc');
      url.searchParams.set('limit', String(limit));
      if (before != null) url.searchParams.set('before', String(before));
    }
    // Arctic Shift's server-rendered markdown (body_html/selftext_html); the page sanitizes it.
    url.searchParams.set('md2html', contextOnly ? 'false' : 'true');
    // Media fields are not selectable individually; unprojected activity
    // responses retain them. Context-only parent reads remain projected.
    // Transport and accepted records remain bounded.
    if (kind === 'comment' && contextOnly) url.searchParams.set('fields', 'id,author,link_id,created_utc');
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined, value: BrokerResponse;
    try {
      const timedOut = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(Error('Archive request timed out.'));
        }, timeoutMs);
      });
      const operation = (async (): Promise<BrokerResponse> => {
        const response = await fetch(url.href, { ...archiveInit, signal: controller.signal });
        cooldown(response);
        if ([502, 503, 504].includes(response.status))
          return markUnavailable(response, controller, force && env.unavailableUntil > Date.now());
        if (!response.ok)
          return fail(
            response.status === 429 ? 'Archive rate limit reached.' : 'Archive service could not load posts.',
            response.status === 429 ? 'rate-limited' : 'http-error',
            { retryAt: env.cooldownUntil || undefined, status: response.status }
          );
        // Both transport text and accepted record count are bounded before normalization.
        const text = await readBounded(response, controller);
        if (text == null) return fail('Archive response is too large.', 'invalid-response');
        let json: { data?: unknown[] } | null;
        try {
          json = JSON.parse(text);
        } catch {
          return fail('Invalid archive response.', 'invalid-response');
        }
        markAvailable();
        if (!Array.isArray(json?.data) || json.data.length > 100)
          return fail('Invalid archive response.', 'invalid-response');
        const raw = json.data.slice(0, limit),
          posts = raw
            .map((item) =>
              (kind === 'comment' ? env.Model.normalizeComment : env.Model.normalizePost)(item, {
                source: 'arctic-shift'
              })
            )
            .filter(
              (post): post is PostItem =>
                post! &&
                (ids
                  ? ids.includes(post!.id)
                  : post!.author.toLowerCase() === username && (before == null || post!.created < before))
            );
        const oldest = posts.length ? Math.min(...posts.map((post) => post.created)) : null,
          hasMore = !ids && json.data.length >= limit;
        // before is exclusive. Overlap the oldest second so same-second records are never silently skipped.
        // A stalled overlap must be shown to the user; this API cannot prove exhaustion within that second.
        const cursor = hasMore && oldest != null ? oldest + 1 : null,
          stalled = hasMore && (cursor == null || (before != null && cursor >= before));
        return {
          ok: true,
          posts,
          before: cursor,
          hasMore,
          source: 'arctic-shift',
          incomplete: true,
          cursorStalled: stalled,
          paginationWarning: hasMore
            ? 'Timestamp pagination overlaps its oldest second; archive coverage is incomplete.'
            : '',
          cursorMode: 'exclusive-overlap-second'
        };
      })();
      value = await Promise.race([operation, timedOut]);
    } catch (error) {
      return fail(
        controller.signal.aborted ? 'Archive request timed out.' : 'Archive service is unavailable.',
        controller.signal.aborted ? 'timeout' : 'network-error'
      );
    } finally {
      clearTimeout(timer);
    }
    // Title fill has its own budget and runs after the page timer is cleared, so it never turns a page into a timeout.
    // The transport slot is not held while parent titles are looked up.
    freeSlot();
    // Removal history needs titles only for comments the archive saw removed (the only ones Removed can list).
    if (value.ok && kind === 'comment' && !contextOnly && titles)
      await fillCommentTitles(
        titles === 'removed'
          ? value.posts!.filter(
              (post) =>
                post.archiveStatus === 'removed' ||
                ['moderator', 'reddit', 'automod_filtered'].includes(post.archiveRemovedBy!)
            )
          : value.posts!
      );
    return value;
  } finally {
    freeSlot();
  }
}
// Best-effort parent titles and NSFW/spoiler flags for comment rows. Every failure leaves the page unchanged.
export async function lookupTitles(ids: string[]) {
  const url = new URL('https://arctic-shift.photon-reddit.com/api/posts/ids');
  url.searchParams.set('ids', ids.join(','));
  url.searchParams.set('md2html', 'false');
  url.searchParams.set('fields', 'id,title,subreddit,over_18,spoiler');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(Error('Title lookup timed out.'));
      }, titleTimeoutMs);
    });
    const operation = (async () => {
      const response = await fetch(url.href, { ...archiveInit, signal: controller.signal });
      cooldown(response);
      if (!response.ok) return false;
      const text = await readBounded(response, controller);
      if (text == null) return false;
      let json: { data?: unknown[] } | null;
      try {
        json = JSON.parse(text);
      } catch {
        return false;
      }
      if (!Array.isArray(json?.data) || json.data.length > 100) return false;
      // Only records for a requested post ID are accepted; anything else is ignored.
      const requested = new Set(ids),
        found = new Map<string, NonNullable<ReturnType<typeof env.Model.normalizeLinkInfo>>>();
      for (const item of json.data) {
        const info = env.Model.normalizeLinkInfo(item);
        if (info && requested.has(info.id)) found.set(info.id, info);
      }
      // A successful lookup also caches absent posts so later pages do not ask again within the TTL.
      if (!(await enabled())) return false;
      const expires = Date.now() + titleTtl;
      for (const id of ids) {
        const info = found.get(id);
        titles.delete(id);
        titles.set(id, {
          title: info?.title || '',
          subreddit: info?.subreddit || '',
          over18: info?.over18 === true,
          spoiler: info?.spoiler === true,
          expires
        });
      }
      while (titles.size > titleMax) titles.delete(titles.keys().next().value!);
      return true;
    })();
    return await Promise.race([operation, timedOut]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
export async function fillCommentTitles(posts: PostItem[]) {
  const now = Date.now();
  for (const [id, entry] of titles) if (entry.expires <= now) titles.delete(id);
  const missing = [...new Set(posts.map((post) => post.linkId!).filter((id) => id && !titles.has(id)))].slice(
    0,
    100
  );
  if (missing.length && env.cooldownUntil <= now && env.unavailableUntil <= now && (await enabled()))
    await lookupTitles(missing);
  for (const post of posts) {
    const info = titles.get(post.linkId!);
    if (!info || info.expires <= Date.now()) continue;
    if (!post.title && info.title) post.title = info.title;
    if (info.over18) post.over18 = true;
    if (info.spoiler) post.spoiler = true;
  }
}
export async function archiveFetch(
  path: string,
  params: Record<string, unknown>,
  onJson: (data: Record<string, unknown>[]) => BrokerResponse,
  { restore = false } = {}
): Promise<BrokerResponse> {
  const release = await slot();
  if (!release) return fail('Too many archive requests.', 'busy');
  try {
    if (!(await enabled(restore))) return disabled();
    await env.backoffLoaded;
    await loadBackoff();
    if (env.cooldownUntil > Date.now())
      return fail('Archive requests are cooling down.', 'rate-limited', { retryAt: env.cooldownUntil });
    if (env.unavailableUntil > Date.now()) return unavailable();
    const url = new URL('https://arctic-shift.photon-reddit.com/api/' + path);
    for (const [key, value] of Object.entries(params))
      if (value != null && value !== '') url.searchParams.set(key, String(value));
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timedOut = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(Error('Archive request timed out.'));
        }, timeoutMs);
      });
      const operation = (async () => {
        const response = await fetch(url.href, { ...archiveInit, signal: controller.signal });
        cooldown(response);
        if ([502, 503, 504].includes(response.status)) return markUnavailable(response, controller);
        const text = await readBounded(response, controller);
        if (text == null) return fail('Archive response is too large.', 'invalid-response');
        let json: { data?: Record<string, unknown>[]; error?: unknown } | null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        // Arctic Shift reports a slow query as HTTP 422 {"data":null,"error":"Timeout. Maybe slow down a bit"}.
        if (!response.ok && /time(?:d)?[ -]?out/i.test(String(json?.error || '')))
          return fail('The archive query timed out.', 'timeout');
        if (!response.ok)
          return fail(
            response.status === 429
              ? 'Archive rate limit reached.'
              : 'Archive service could not load results.',
            response.status === 429 ? 'rate-limited' : 'http-error',
            { retryAt: env.cooldownUntil || undefined }
          );
        markAvailable();
        if (!Array.isArray(json?.data) || json.data.length > 1000)
          return fail('Invalid archive response.', 'invalid-response');
        return onJson(json.data);
      })();
      return await Promise.race([operation, timedOut]);
    } catch (error) {
      return fail(
        controller.signal.aborted ? 'Archive request timed out.' : 'Archive service is unavailable.',
        controller.signal.aborted ? 'timeout' : 'network-error'
      );
    } finally {
      clearTimeout(timer);
    }
  } finally {
    release();
  }
}
