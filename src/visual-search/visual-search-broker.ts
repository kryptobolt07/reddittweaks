/* Credential-free Visual Search broker for infini.wtf (worker-side transport, bounds, backoff, and cache). */
import type { VisualFilters } from './controller/types';

// A request from the page: every field is validated where it is read.
interface VisualMessage {
  scope?: string;
  action?: string;
  kind?: string;
  page?: unknown;
  filters?: VisualFilters | null;
  target?: string;
  slug?: string;
  viewId?: string;
  uuid?: string;
  force?: boolean;
  nsfwOnly?: boolean;
  query?: unknown;
  subreddit?: unknown;
  postId?: unknown;
  hash?: unknown;
  url?: unknown;
  filename?: unknown;
  dataBase64?: unknown;
  mimeType?: unknown;
  site?: unknown;
  image?: unknown;
}

interface VisualResult {
  ok: boolean;
  [key: string]: unknown;
}

interface CacheEntry {
  expiresAt: number;
  value: VisualResult;
  bytes: number;
}

interface SlotWaiter {
  finish(admitted: boolean): void;
}

type CacheResult = (key: string, value: VisualResult, ttlMs?: number) => void;

type InfiniOutcome =
  | { early: VisualResult; response?: undefined; text?: undefined }
  | { early?: undefined; response: Response; text: string | null };

interface BackoffState {
  cooldownUntil?: number;
  unavailableUntil?: number;
  unavailableCount?: number;
}

(() => {
  'use strict';
  if (globalThis.RTVisualSearchBroker) return;

  const Model = globalThis.RTVisualSearchModel!;
  const PostModel = globalThis.RTPostModel;
  const DownloadModel = globalThis.RTDownloadModel;
  if (!Model) return;

  const MAX_HTML_BYTES = 2_000_000;
  const MAX_IMAGE_BYTES = 10_000_000;
  const MAX_VIDEO_BYTES = 16_000_000;
  const QUERY_TIMEOUT_MS = 12_000;
  const UPLOAD_TIMEOUT_MS = 20_000;
  const RELATED_TIMEOUT_MS = 6_000;
  const VIDEO_TIMEOUT_MS = 20_000;
  const CACHE_TTL_MS = 300_000;
  const MISS_TTL_MS = 60_000;
  const MAX_CACHE_ENTRIES = 30;
  const MAX_CACHE_BYTES = 2 * 1024 * 1024;
  const MAX_CONCURRENT = 3;
  const MAX_WAITERS = 6;
  const QUEUE_TIMEOUT_MS = 10_000;
  const BACKOFF_KEY = 'rt-visual-backoff-v1';
  const MAX_COOLDOWN_MS = 3_600_000;

  const REDDIT_PAGE_HOSTS = new Set([
    'reddit.com',
    'www.reddit.com',
    'old.reddit.com',
    'new.reddit.com',
    'sh.reddit.com'
  ]);
  const REDDIT_IMAGE_HOSTS = new Set([
    'i.redd.it',
    'preview.redd.it',
    'cf.preview.redd.it',
    'external-preview.redd.it'
  ]);
  const ALLOWED_IMAGE_TYPES = new Map([
    ['image/webp', 'webp'],
    ['image/jpeg', 'jpg'],
    ['image/jpg', 'jpg'],
    ['image/png', 'png'],
    ['image/gif', 'gif']
  ]);

  const cache = new Map<string, CacheEntry>();
  const pendingReads = new Map<string, Promise<VisualResult>>();
  const waiters: SlotWaiter[] = [];
  let cacheBytes = 0;
  let cacheGeneration = 0;
  let nsfwGeneration = 0;
  let activeCount = 0;
  let cooldownUntil = 0;
  let unavailableUntil = 0;
  let unavailableCount = 0;
  let backoffLoaded: Promise<void> | null = null;

  const api = () => globalThis.browser || globalThis.chrome;
  const fail = (error: string, code = 'visual-error', extra: Record<string, unknown> = {}): VisualResult => ({
    ok: false,
    error,
    code,
    ...extra
  });

  function senderAuthorized(sender: RTMessageSender | undefined): boolean {
    const extId = api()?.runtime?.id;
    if (!sender || (extId && sender.id !== extId) || (sender.frameId != null && sender.frameId !== 0))
      return false;
    try {
      const url = new URL(sender.url || sender.tab?.url || '');
      return url.protocol === 'https:' && REDDIT_PAGE_HOSTS.has(url.hostname) && !url.port;
    } catch {
      return false;
    }
  }

  async function featureEnabled(): Promise<boolean> {
    try {
      if (globalThis.RTWorkerSettings) return (await RTWorkerSettings.get()).visualSearch;
      const stored = await api()?.storage?.local?.get?.(globalThis.RTRuntime.SETTINGS_STORAGE_KEY);
      const raw = stored?.[globalThis.RTRuntime.SETTINGS_STORAGE_KEY];
      if (PostModel?.normalizeSettings) return PostModel.normalizeSettings(raw).visualSearch;
      return raw?.visualSearch === true;
    } catch {
      return false;
    }
  }

  function clearCache({ nsfwOnly = false }: { nsfwOnly?: boolean } = {}) {
    if (!nsfwOnly) {
      cacheGeneration++;
      cache.clear();
      cacheBytes = 0;
      return;
    }
    nsfwGeneration++;
    for (const key of cache.keys()) {
      if (key.includes('|1|')) deleteCached(key);
    }
  }

  function disable() {
    clearCache();
    pendingReads.clear();
    for (const waiter of waiters.splice(0)) waiter.finish(false);
  }

  try {
    api()?.storage?.onChanged?.addListener((changes: Record<string, RTStorageChange>, area: string) => {
      if (area !== 'local' || !changes?.[globalThis.RTRuntime.SETTINGS_STORAGE_KEY]) return;
      const raw = changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY].newValue;
      const enabled = PostModel?.normalizeSettings
        ? PostModel.normalizeSettings(raw).visualSearch
        : raw?.visualSearch === true;
      if (!enabled) disable();
    });
  } catch {}

  function persistBackoff() {
    try {
      Promise.resolve(
        api()?.storage?.session?.set?.({
          [BACKOFF_KEY]: { cooldownUntil, unavailableUntil, unavailableCount }
        })
      ).catch(() => {});
    } catch {}
  }

  async function loadBackoff() {
    try {
      const stored = await api()?.storage?.session?.get?.(BACKOFF_KEY);
      const saved: BackoffState | undefined = stored?.[BACKOFF_KEY];
      const now = Date.now();
      if (!saved || typeof saved !== 'object') return;
      const clamp = (v: number | undefined) =>
        Number.isFinite(v) ? Math.min(Math.max(0, v!), now + MAX_COOLDOWN_MS) : 0;
      cooldownUntil = Math.max(cooldownUntil, clamp(saved.cooldownUntil));
      unavailableUntil = Math.max(unavailableUntil, clamp(saved.unavailableUntil));
      if (Number.isInteger(saved.unavailableCount)) {
        unavailableCount = Math.max(unavailableCount, Math.min(Math.max(0, saved.unavailableCount!), 20));
      }
    } catch {}
  }
  backoffLoaded = loadBackoff();

  async function withSlot(fn: () => Promise<VisualResult>): Promise<VisualResult> {
    if (activeCount >= MAX_CONCURRENT) {
      if (waiters.length >= MAX_WAITERS) return fail('Visual Search is busy. Try again shortly.', 'busy');
      const admitted = await new Promise<boolean>((resolve) => {
        const waiter: SlotWaiter = {
          finish: (value: boolean) => {
            clearTimeout(timer);
            resolve(value);
          }
        };
        const timer = setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index !== -1) waiters.splice(index, 1);
          waiter.finish(false);
        }, QUEUE_TIMEOUT_MS);
        waiters.push(waiter);
      });
      if (!admitted) return fail('Visual Search was interrupted. Try again shortly.', 'busy');
    } else activeCount++;
    try {
      return await fn();
    } finally {
      const next = waiters.shift();
      if (next) next.finish(true);
      else activeCount--;
    }
  }

  function getCached(key: string): VisualResult | null {
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      deleteCached(key);
      return null;
    }
    cache.delete(key);
    cache.set(key, entry);
    return entry.value;
  }

  function deleteCached(key: string) {
    const entry = cache.get(key);
    if (!entry) return;
    cacheBytes -= entry.bytes;
    cache.delete(key);
  }

  function setCached(key: string, value: VisualResult, ttlMs = CACHE_TTL_MS) {
    if (!key) return;
    deleteCached(key);
    // Two bytes per serialized code unit, with room for entry bookkeeping. This is a payload budget, not a heap reading.
    const bytes = 256 + 2 * (key.length + JSON.stringify(value).length);
    if (bytes > MAX_CACHE_BYTES) return;
    cache.set(key, { expiresAt: Date.now() + ttlMs, value, bytes });
    cacheBytes += bytes;
    while (cache.size > MAX_CACHE_ENTRIES || cacheBytes > MAX_CACHE_BYTES) {
      deleteCached(cache.keys().next().value!);
    }
  }

  function recordCooldown(response: Response) {
    const now = Date.now();
    const retry = response.headers?.get?.('Retry-After');
    let until = 0;
    if (retry) {
      const seconds = Number(retry);
      until = Number.isFinite(seconds) ? now + Math.max(1, seconds) * 1000 : Date.parse(retry) || 0;
    }
    if (response.status === 429 && until <= now) until = now + 60_000;
    until = Math.min(until, now + MAX_COOLDOWN_MS);
    if (response.status === 429 && until > cooldownUntil) {
      cooldownUntil = until;
      persistBackoff();
    }
  }

  function markUnavailable(probe = false) {
    if (probe || unavailableUntil <= Date.now()) {
      unavailableCount++;
      unavailableUntil = Date.now() + Math.min(30_000 * 2 ** (unavailableCount - 1), 300_000);
      persistBackoff();
    }
    return fail('infini.wtf is temporarily unavailable.', 'unavailable', { retryAt: unavailableUntil });
  }

  function markAvailable() {
    if (unavailableUntil || unavailableCount) {
      unavailableUntil = 0;
      unavailableCount = 0;
      persistBackoff();
    }
  }

  async function readBoundedText(
    response: Response,
    controller: AbortController,
    maxBytes = MAX_HTML_BYTES
  ): Promise<string | null> {
    if (Number(response.headers?.get?.('Content-Length')) > maxBytes) return null;
    let text = '';
    if (response.body?.getReader && typeof TextDecoder !== 'undefined') {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let bytes = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > maxBytes) {
            controller.abort();
            await reader.cancel().catch(() => {});
            return null;
          }
          text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
      } finally {
        reader.releaseLock?.();
      }
    } else {
      text = await response.text();
    }
    return text.length > maxBytes ? null : text;
  }

  async function readBoundedBytes(
    response: Response,
    controller: AbortController,
    maxBytes: number
  ): Promise<Uint8Array<ArrayBuffer> | null> {
    if (Number(response.headers?.get?.('Content-Length')) > maxBytes) return null;
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            controller.abort();
            await reader.cancel().catch(() => {});
            return null;
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock?.();
      }
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return out;
    }
    const buf = new Uint8Array(await response.arrayBuffer());
    return buf.byteLength > maxBytes ? null : buf;
  }

  function bytesToBase64(bytes: Uint8Array<ArrayBuffer>): string {
    if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
    const chunk = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> | null {
    if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(b64);
    const clean = String(b64 || '')
      .replace(/^data:[^;]+;base64,/, '')
      .trim();
    if (!clean || clean.length > Math.ceil(MAX_IMAGE_BYTES * 1.4)) return null;
    const binary = atob(clean);
    if (binary.length > MAX_IMAGE_BYTES) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function fetchInfini(
    url: string,
    init: RequestInit = {},
    {
      timeoutMs = QUERY_TIMEOUT_MS,
      force = false,
      maxBytes
    }: { timeoutMs?: number; force?: boolean; maxBytes?: number } = {}
  ): Promise<InfiniOutcome> {
    await backoffLoaded;

    const now = Date.now();
    if (cooldownUntil > now)
      return {
        early: fail('infini.wtf rate limit reached. Try again shortly.', 'rate-limited', {
          retryAt: cooldownUntil
        })
      };
    if (unavailableUntil > now && !force)
      return {
        early: fail('infini.wtf is temporarily unavailable.', 'unavailable', { retryAt: unavailableUntil })
      };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response | undefined;
    try {
      response = await fetch(url, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        redirect: 'follow',
        ...init,
        signal: controller.signal
      });
      recordCooldown(response);
      if (response.status === 429) {
        return {
          early: fail('infini.wtf rate limit reached. Try again shortly.', 'rate-limited', {
            retryAt: cooldownUntil || Date.now() + 60_000
          })
        };
      }
      if ([502, 503, 504].includes(response.status)) {
        return { early: markUnavailable(force && unavailableUntil > now) };
      }
      markAvailable();
      const text =
        maxBytes && response.ok && response.status !== 204
          ? await readBoundedText(response, controller, maxBytes)
          : null;
      return { response, text };
    } catch {
      return {
        early: fail(
          controller.signal.aborted ? 'Visual search timed out.' : 'Unable to reach infini.wtf.',
          controller.signal.aborted ? 'timeout' : 'network-error'
        )
      };
    } finally {
      clearTimeout(timer);
      if (response && !response.bodyUsed) response.body?.cancel?.().catch(() => {});
    }
  }

  function dedupeRead(dedupeKey: string, run: (cacheResult: CacheResult) => Promise<VisualResult>) {
    if (pendingReads.has(dedupeKey)) return pendingReads.get(dedupeKey)!;
    const generation = cacheGeneration;
    const nsfw = nsfwGeneration;
    const cacheResult: CacheResult = (key, value, ttlMs) => {
      if (generation === cacheGeneration && (nsfw === nsfwGeneration || !key.includes('|1|'))) {
        setCached(key, value, ttlMs);
      }
    };
    const promise: Promise<VisualResult> = withSlot(() => run(cacheResult)).finally(() => {
      if (pendingReads.get(dedupeKey) === promise) pendingReads.delete(dedupeKey);
    });
    pendingReads.set(dedupeKey, promise);
    return promise;
  }

  async function runQuery(message: VisualMessage): Promise<VisualResult> {
    const kind = ['search', 'subreddit', 'user', 'popular', 'view', 'upload'].includes(message.kind!)
      ? message.kind!
      : '';
    if (!kind) return fail('Unsupported visual search mode.', 'invalid-request');
    const pageRaw = Number.parseInt(message.page as string, 10);
    const page = Number.isInteger(pageRaw) && pageRaw >= 1 && pageRaw <= Model.MAX_PAGE ? pageRaw : 1;
    const filters = kind === 'view' ? Model.normalizeFilters(null) : Model.normalizeFilters(message.filters);
    const spec = {
      kind,
      target: message.target || message.slug || message.viewId || message.uuid || '',
      filters,
      page
    };
    const endpoint = Model.buildEndpoint(spec);
    if (!endpoint) return fail('Invalid visual search query.', 'invalid-request');

    const key = Model.cacheKey(spec);
    if (!message.force) {
      const hit = getCached(key);
      if (hit) return { ...hit, cached: true };
    }

    return dedupeRead('q:' + key, async (cacheResult) => {
      const accept = kind === 'user' ? 'text/vnd.turbo-stream.html, text/html' : 'text/vnd.turbo-stream.html';
      const first = await fetchInfini(
        endpoint,
        { method: 'GET', headers: { Accept: accept } },
        { force: Boolean(message.force), maxBytes: MAX_HTML_BYTES }
      );
      if (first.early) return first.early;

      let { response, text } = first;
      if (response.status === 204) {
        const result = {
          ok: true,
          items: [],
          skippedCount: 0,
          page,
          hasMore: false,
          nextPage: 0,
          endpointKind: kind,
          filterable: kind !== 'view',
          cached: false
        };
        cacheResult(key, result);
        return result;
      }
      if (!response.ok) {
        return fail('Visual search returned HTTP ' + response.status + '.', 'http-error', {
          status: response.status
        });
      }

      if (text == null) return fail('Visual search response exceeded the size limit.', 'invalid-response');

      // /view/<uuid> can 301-redirect to /view/<slug>-<uuid> without preserving .turbo_stream; retry once on the canonical turbo stream.
      if (kind === 'view' && !text.includes('grid-cell')) {
        const canonical = Model.parseViewUrl(response.url);
        if (canonical && canonical !== spec.target && !String(response.url || '').includes('.turbo_stream')) {
          const retryUrl = Model.buildEndpoint({ kind: 'view', target: canonical, page });
          if (retryUrl) {
            const second = await fetchInfini(
              retryUrl,
              { method: 'GET', headers: { Accept: 'text/vnd.turbo-stream.html' } },
              { force: Boolean(message.force), maxBytes: MAX_HTML_BYTES }
            );
            if (second.text != null) text = second.text;
          }
        }
      }

      const parsed = Model.parseGridCells(text, page);
      let items = parsed.items;
      if (filters.mediaType === 'videos') items = items.filter((it) => it.isVideo && !it.isGif);
      else if (filters.mediaType === 'gifs') items = items.filter((it) => it.isGif);
      else if (filters.mediaType === 'images') items = items.filter((it) => !it.isVideo);
      const paging = { hasMore: parsed.hasMore, nextPage: parsed.nextPage };
      const result = {
        ok: true,
        items,
        skippedCount: parsed.skippedCount,
        page,
        hasMore: paging.hasMore,
        nextPage: paging.nextPage,
        endpointKind: kind,
        filterable: kind !== 'view',
        cached: false
      };
      cacheResult(key, result);
      return result;
    });
  }

  async function runRelated(message: VisualMessage): Promise<VisualResult> {
    const query = String(message.query || '')
      .trim()
      .slice(0, 200);
    if (!query) return { ok: true, items: [] };
    const endpoint = Model.buildEndpoint({ kind: 'related', query });
    if (!endpoint) return { ok: true, items: [] };
    const key = 'rel|' + query.toLowerCase();
    const hit = getCached(key);
    if (hit) return { ...hit, cached: true };

    return dedupeRead(key, async (cacheResult) => {
      const res = await fetchInfini(
        endpoint,
        { method: 'GET', headers: { Accept: 'text/vnd.turbo-stream.html, application/json, text/html' } },
        { timeoutMs: RELATED_TIMEOUT_MS, maxBytes: 250_000 }
      );
      if (res.early) return { ok: true, items: [] };
      const { response, text } = res;
      if (!response.ok || response.status === 204) return { ok: true, items: [] };
      const items = Model.parseSuggestions(text || '', query, 12);
      const out = { ok: true, items, cached: false };
      cacheResult(key, out);
      return out;
    });
  }

  async function runAutocomplete(message: VisualMessage): Promise<VisualResult> {
    const query = String(message.query || '')
      .trim()
      .slice(0, 200);
    if (!query) return { ok: true, items: [] };
    const endpoint = Model.buildEndpoint({ kind: 'autocomplete', query });
    if (!endpoint) return { ok: true, items: [] };
    const key = 'ac|' + query.toLowerCase();
    const hit = getCached(key);
    if (hit) return hit;

    return dedupeRead(key, async (cacheResult) => {
      const res = await fetchInfini(
        endpoint,
        { method: 'GET', headers: { Accept: 'text/vnd.turbo-stream.html, application/json, text/html' } },
        { timeoutMs: RELATED_TIMEOUT_MS, maxBytes: 150_000 }
      );
      if (res.early) return { ok: true, items: [] };
      const { response, text } = res;
      if (!response.ok || response.status === 204) return { ok: true, items: [] };
      const items = Model.parseSuggestions(text || '', query, 8);
      const out = { ok: true, items };
      cacheResult(key, out);
      return out;
    });
  }

  async function resolvePost(message: VisualMessage): Promise<VisualResult> {
    const sub = String(message.subreddit || '')
      .replace(/^r\//i, '')
      .trim()
      .toLowerCase();
    const postId = String(message.postId || '')
      .replace(/^t3_/i, '')
      .trim()
      .toLowerCase();
    const endpoint = Model.buildEndpoint({ kind: 'permalink', subreddit: sub, postId });
    if (!endpoint) return fail('Invalid Reddit post reference.', 'invalid-request');

    const key = 'post|' + sub + '|' + postId;
    if (!message.force) {
      const hit = getCached(key);
      if (hit) return { ...hit, cached: true };
    }

    return dedupeRead(key, async (cacheResult) => {
      let res = await fetchInfini(endpoint, { method: 'HEAD' }, { force: Boolean(message.force) });
      if (!res.early && (res.response.status === 405 || res.response.status === 501)) {
        res = await fetchInfini(
          endpoint,
          { method: 'GET', headers: { Accept: 'text/html' } },
          { force: Boolean(message.force) }
        );
      }
      if (res.early) return res.early;
      const { response } = res;
      const viewId = Model.parseViewUrl(response.url);
      if (viewId) {
        const result = { ok: true, indexed: true, viewId, cached: false };
        cacheResult(key, result, CACHE_TTL_MS);
        return result;
      }
      if (response.status === 404 || response.ok) {
        const result = { ok: true, indexed: false, cached: false };
        cacheResult(key, result, MISS_TTL_MS);
        return result;
      }
      return fail('Could not check this post on infini.wtf (HTTP ' + response.status + ').', 'http-error', {
        status: response.status
      });
    });
  }

  async function checkImageQuery(message: VisualMessage): Promise<VisualResult> {
    const hash = String(message.hash || '')
      .trim()
      .toLowerCase();
    const endpoint = Model.buildEndpoint({ kind: 'image-query', hash });
    if (!endpoint) return fail('Invalid image hash.', 'invalid-request');

    return withSlot(async () => {
      const res = await fetchInfini(
        endpoint,
        { method: 'GET', headers: { Accept: 'application/json' } },
        { force: Boolean(message.force), maxBytes: 100_000 }
      );
      if (res.early) return res.early;
      const { response, text } = res;
      if (response.status === 404) return { ok: true, exists: false, hasEmbedding: false, uuid: '' };
      if (!response.ok) {
        return fail('Could not check upload status (HTTP ' + response.status + ').', 'http-error', {
          status: response.status
        });
      }
      if (text == null) return fail('Upload status response too large.', 'invalid-response');
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        return fail('Unreadable upload status response.', 'invalid-response');
      }
      const uuid = typeof json?.uuid === 'string' && Model.UUID_RE.test(json.uuid) ? json.uuid : '';
      return {
        ok: true,
        exists: Boolean(uuid || json?.id != null || json?.has_embedding != null),
        hasEmbedding: json?.has_embedding === true && Boolean(uuid),
        uuid
      };
    });
  }

  function safePostStill(value: unknown): URL | null {
    try {
      const url = new URL(String(value || '').replace(/&amp;/gi, '&'));
      if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
      const youtube =
        url.hostname === 'i.ytimg.com' && /^\/vi\/[A-Za-z0-9_-]{11}\/hqdefault\.jpg$/.test(url.pathname);
      return REDDIT_IMAGE_HOSTS.has(url.hostname) || youtube ? url : null;
    } catch {
      return null;
    }
  }

  async function fetchStill(message: VisualMessage): Promise<VisualResult> {
    const url = safePostStill(message.url);
    const error = 'Couldn’t read this post’s picture. Save it and search with the file instead.';
    if (!url) return fail(error, 'invalid-request');
    if (!(await hostAccess(url.origin + '/*'))) {
      return fail(
        'Reddit Tweaks needs access to the post’s image host. Open the extension popup, turn Visual search off and on, and choose Allow.',
        'permission-required'
      );
    }

    return withSlot(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
      try {
        const response = await fetch(url.href, {
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
          signal: controller.signal
        });
        if (!response.ok) return fail(error, 'reddit-image-error');
        const type = String(response.headers.get('Content-Type') || '')
          .split(';', 1)[0]
          .trim()
          .toLowerCase();
        const mimeType = type === 'image/jpg' ? 'image/jpeg' : type;
        if (!ALLOWED_IMAGE_TYPES.has(mimeType)) return fail(error, 'reddit-image-error');
        const bytes = await readBoundedBytes(response, controller, MAX_IMAGE_BYTES);
        if (!bytes?.byteLength)
          return fail('Post image is empty or exceeds the 10 MB visual search limit.', 'invalid-request');
        return { ok: true, base64: bytesToBase64(bytes), mimeType };
      } catch {
        return fail(error, 'reddit-image-error');
      } finally {
        clearTimeout(timer);
      }
    });
  }

  // A short-lived public address of an uploaded picture: infini.wtf's page for the upload links it, signed for a few
  // minutes on its storage. Reverse search sites are given it so they can search a video's frame.
  const ADDRESS_POLLS = 20;
  const UPLOAD_STORE = /^https:\/\/ai-scroller-user-uploads\.s3\.[a-z0-9-]+\.amazonaws\.com\//;
  async function uploadAddress(message: VisualMessage): Promise<VisualResult> {
    const uuid = String(message.uuid || ''),
      hash = String(message.hash || '').toLowerCase();
    if (!Model.UUID_RE.test(uuid)) return fail('Invalid upload.', 'invalid-request');
    return dedupeRead('upload-address:' + uuid + ':' + hash, () => readUploadAddress(uuid, hash));
  }

  async function readUploadAddress(uuid: string, hash: string): Promise<VisualResult> {
    // The page exists once infini.wtf has analysed the picture (measured: 4 to 10 s); until then it sends you home.
    if (Model.HASH_RE.test(hash)) {
      for (let i = 0; i < ADDRESS_POLLS; i++) {
        const check = await fetchInfini(
          Model.buildEndpoint({ kind: 'image-query', hash }),
          { method: 'GET', headers: { Accept: 'application/json' } },
          { force: true, maxBytes: 100_000 }
        );
        if (check.early) return check.early;
        let ready = false;
        try {
          ready = check.response.ok && JSON.parse(check.text || '')?.has_embedding === true;
        } catch {}
        if (ready) break;
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }
    const res = await fetchInfini(
      Model.BASE + '/search-by-upload/' + encodeURIComponent(uuid),
      { method: 'GET', headers: { Accept: 'text/html' } },
      { force: true, maxBytes: 600_000 }
    );
    if (res.early) return res.early;
    if (!res.response.ok || !res.text) return fail('The frame’s address could not be read.', 'http-error');
    for (const match of res.text.matchAll(
      /https:\/\/ai-scroller-user-uploads\.s3\.[a-z0-9-]+\.amazonaws\.com\/[^"'\s<>]+/g
    )) {
      const url = match[0].replace(/&amp;/g, '&');
      try {
        if (UPLOAD_STORE.test(url) && new URL(url).pathname.startsWith('/' + uuid + '.'))
          return { ok: true, url };
      } catch {}
    }
    return fail('The frame’s address could not be read.', 'invalid-response');
  }

  // A site the reader picked, opened by the worker: a page may open a tab only within a few seconds of a press. Only the
  // sites on the list, on an https address.
  async function openSite(
    message: VisualMessage,
    sender: RTMessageSender | undefined
  ): Promise<VisualResult> {
    const href = (
      globalThis.RTReverseSites as { siteUrl?(key: string, image: unknown): string } | undefined
    )?.siteUrl?.(String(message.site || ''), String(message.image || ''));
    if (!href) return fail('Unknown site.', 'invalid-request');
    const tab = sender?.tab;
    await api().tabs!.create({
      url: href,
      ...(Number.isInteger(tab?.index) ? { index: tab!.index! + 1 } : {}),
      ...(Number.isInteger(tab?.windowId) ? { windowId: tab!.windowId } : {})
    });
    return { ok: true };
  }

  async function uploadImage(message: VisualMessage): Promise<VisualResult> {
    if (typeof message.dataBase64 !== 'string' || !message.dataBase64) {
      return fail('Provide an image file to search.', 'invalid-request');
    }
    const type = String(message.mimeType || '').toLowerCase();
    const ext = ALLOWED_IMAGE_TYPES.get(type);
    if (!ext) return fail('Unsupported image format.', 'invalid-request');
    const mimeType = type === 'image/jpg' ? 'image/jpeg' : type;
    let bytes: Uint8Array<ArrayBuffer> | null;
    try {
      bytes = base64ToBytes(message.dataBase64);
    } catch {
      return fail('Invalid image data.', 'invalid-request');
    }
    if (!bytes?.byteLength) return fail('Image file is empty or too large (max 10 MB).', 'invalid-request');

    const hash = await sha256Hex(bytes);
    return withSlot(async () => {
      // Hash check first: skip uploading completely when infini.wtf already indexed this image.
      const statusUrl = Model.buildEndpoint({ kind: 'image-query', hash });
      const checkRes = await fetchInfini(
        statusUrl,
        { method: 'GET', headers: { Accept: 'application/json' } },
        { force: Boolean(message.force), maxBytes: 100_000 }
      );
      if (!checkRes.early && checkRes.response.ok) {
        try {
          const json = JSON.parse(checkRes.text || '');
          const uuid = typeof json?.uuid === 'string' && Model.UUID_RE.test(json.uuid) ? json.uuid : '';
          if (uuid) {
            return { ok: true, hash, uuid, hasEmbedding: json?.has_embedding === true, uploaded: false };
          }
        } catch {}
      }

      const form = new FormData();
      form.append('image', new Blob([bytes], { type: mimeType }), 'query.' + ext);
      form.append('image_hash', hash);

      const postUrl = Model.buildEndpoint({ kind: 'image-upload' });
      const uploadRes = await fetchInfini(
        postUrl,
        { method: 'POST', body: form, headers: { Accept: 'application/json, text/vnd.turbo-stream.html' } },
        { timeoutMs: UPLOAD_TIMEOUT_MS, force: Boolean(message.force), maxBytes: 250_000 }
      );
      if (uploadRes.early) return uploadRes.early;

      const { response, text: bodyText } = uploadRes;
      if (!response.ok) {
        return fail('Image upload failed (HTTP ' + response.status + ').', 'http-error', {
          status: response.status
        });
      }

      let uuid = '';
      let hasEmbedding = false;
      const uploadRedirect = /\/search-by-upload\/([A-Za-z0-9_-]{4,80})/.exec(response.url || '');
      if (uploadRedirect && Model.UUID_RE.test(uploadRedirect[1])) uuid = uploadRedirect[1];

      if (bodyText && (bodyText.trim()[0] === '{' || bodyText.includes('"uuid"'))) {
        try {
          const json = JSON.parse(bodyText);
          if (typeof json?.uuid === 'string' && Model.UUID_RE.test(json.uuid)) uuid = json.uuid;
          hasEmbedding = json?.has_embedding === true;
        } catch {}
      }
      if (!uuid && bodyText) {
        const match = bodyText.match(/\/search-by-upload\/([A-Za-z0-9_-]{4,80})/);
        if (match && Model.UUID_RE.test(match[1])) uuid = match[1];
      }
      if (!uuid) {
        const pollRes = await fetchInfini(
          statusUrl,
          { method: 'GET', headers: { Accept: 'application/json' } },
          { maxBytes: 100_000 }
        );
        if (!pollRes.early && pollRes.response.ok) {
          try {
            const json = JSON.parse(pollRes.text || '');
            if (typeof json?.uuid === 'string' && Model.UUID_RE.test(json.uuid)) uuid = json.uuid;
            hasEmbedding = json?.has_embedding === true;
          } catch {}
        }
      }

      return { ok: true, hash, uuid, hasEmbedding: hasEmbedding && Boolean(uuid), uploaded: true };
    });
  }

  async function fetchVideo(message: VisualMessage): Promise<VisualResult> {
    const videoUrl = Model.safeVideoUrl(message.url);
    if (!videoUrl) return fail('Invalid visual video URL.', 'invalid-request');
    return dedupeRead('vid|' + videoUrl, async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), VIDEO_TIMEOUT_MS);
      try {
        const response = await fetch(videoUrl, {
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
          signal: controller.signal
        });
        if (!response.ok) {
          await response.body?.cancel?.().catch(() => {});
          return fail('Video preview unavailable (HTTP ' + response.status + ').', 'http-error');
        }
        const bytes = await readBoundedBytes(response, controller, MAX_VIDEO_BYTES);
        if (!bytes || !bytes.byteLength) return fail('Video preview exceeds size limit.', 'invalid-response');
        return { ok: true, base64: bytesToBase64(bytes), mimeType: 'video/mp4', bytes: bytes.byteLength };
      } catch {
        return fail('Video preview failed to load.', 'network-error');
      } finally {
        clearTimeout(timer);
      }
    });
  }

  function cleanDownloadFilename(value: unknown, fallback = 'visual-result.webp'): string {
    if (DownloadModel?.safeFilename) {
      const base = String(value || '').replace(/[\\/]/g, '-');
      return DownloadModel.safeFilename(base, fallback);
    }
    const clean = String(value || '')
      .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '-')
      .trim()
      .slice(0, 140);
    return clean || fallback;
  }

  async function downloadMedia(message: VisualMessage): Promise<VisualResult> {
    const rawUrl = message.url;
    const safeUrl = Model.safeDownloadUrl(rawUrl) || Model.safeImageUrl(rawUrl) || Model.safeVideoUrl(rawUrl);
    if (!safeUrl) return fail('Invalid visual media download URL.', 'invalid-request');
    const filename = cleanDownloadFilename(
      message.filename,
      safeUrl.includes('.mp4') ? 'visual-result.mp4' : 'visual-result.webp'
    );
    const runtime = api();
    if (!runtime?.downloads?.download) return fail('Downloads are unavailable.', 'unavailable');
    try {
      const id = await runtime.downloads.download({
        url: safeUrl,
        filename,
        conflictAction: 'uniquify',
        saveAs: false
      });
      if (!Number.isInteger(id) || id <= 0) throw Error('Download did not start.');
      return { ok: true };
    } catch (error) {
      return fail((error as Error)?.message || 'Unable to download visual media.', 'download-error');
    }
  }

  async function hostAccess(origin: string): Promise<boolean> {
    const perms = api()?.permissions;
    if (!perms?.contains) return true;
    try {
      return await perms.contains({ origins: [origin] });
    } catch {
      return true;
    }
  }

  async function handle(message: VisualMessage, sender: RTMessageSender): Promise<VisualResult> {
    if (!senderAuthorized(sender)) return fail('Visual search must start from a Reddit page.', 'forbidden');
    if (message?.action === 'clear-cache') {
      clearCache({ nsfwOnly: message.nsfwOnly === true });
      return { ok: true, cleared: true };
    }
    if (!(await featureEnabled())) {
      disable();
      return fail('Enable Visual search in Reddit Tweaks settings.', 'disabled');
    }
    if (message?.action === 'fetch-still') return fetchStill(message);
    const serviceOrigin =
      message?.action === 'fetch-video' ? 'https://video.infini.wtf/*' : 'https://infini.wtf/*';
    // Site access can be withheld after install (Chrome site access, Firefox optional host permissions).
    if (message?.action !== 'download' && !(await hostAccess(serviceOrigin))) {
      return fail(
        'Reddit Tweaks needs access to infini.wtf. Open the extension popup, turn Visual search off and on, and choose Allow.',
        'permission-required'
      );
    }
    switch (message?.action) {
      case 'query':
        return runQuery(message);
      case 'related':
        return runRelated(message);
      case 'autocomplete':
        return runAutocomplete(message);
      case 'resolve-post':
        return resolvePost(message);
      case 'check-image-query':
        return checkImageQuery(message);
      case 'upload-image':
        return uploadImage(message);
      case 'upload-address':
        return uploadAddress(message);
      case 'open-site':
        return openSite(message, sender);
      case 'fetch-video':
        return fetchVideo(message);
      case 'download':
        return downloadMedia(message);
      default:
        return fail('Unknown visual search action.', 'invalid-request');
    }
  }

  const onMessage = (
    message: VisualMessage,
    sender: RTMessageSender,
    sendResponse: (response?: unknown) => void
  ) => {
    if (message?.scope !== 'rt-visual-search') return;
    handle(message, sender).then(
      (result) => sendResponse(result),
      () => sendResponse(fail('Visual search request failed.', 'network-error'))
    );
    return true;
  };
  try {
    if (globalThis.RTBackground) globalThis.RTBackground.register('rt-visual-search', onMessage);
    else api()?.runtime?.onMessage?.addListener(onMessage);
  } catch {}

  globalThis.RTVisualSearchBroker = Object.freeze({ handle, clearCache });
})();
