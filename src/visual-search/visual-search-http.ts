/* Visual Search broker transport: shared state, cache, backoff, slots and bounded infini.wtf fetches. */
import type { VisualFilters } from './controller/types';

export interface VisualEnv {
  Model: NonNullable<typeof globalThis.RTVisualSearchModel>;
  PostModel: typeof globalThis.RTPostModel;
  DownloadModel: typeof globalThis.RTDownloadModel;
  cacheBytes: number;
  cacheGeneration: number;
  nsfwGeneration: number;
  activeCount: number;
  cooldownUntil: number;
  unavailableUntil: number;
  unavailableCount: number;
  backoffLoaded: Promise<void> | null;
}
// Model, PostModel and DownloadModel are assigned by the entry module where the script read them before.
export const env = {
  cacheBytes: 0,
  cacheGeneration: 0,
  nsfwGeneration: 0,
  activeCount: 0,
  cooldownUntil: 0,
  unavailableUntil: 0,
  unavailableCount: 0,
  backoffLoaded: null
} as VisualEnv;

// A request from the page: every field is validated where it is read.
export interface VisualMessage {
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

export interface VisualResult {
  ok: boolean;
  [key: string]: unknown;
}

export interface CacheEntry {
  expiresAt: number;
  value: VisualResult;
  bytes: number;
}

export interface SlotWaiter {
  finish(admitted: boolean): void;
}

export type CacheResult = (key: string, value: VisualResult, ttlMs?: number) => void;

export type InfiniOutcome =
  | { early: VisualResult; response?: undefined; text?: undefined }
  | { early?: undefined; response: Response; text: string | null };

export interface BackoffState {
  cooldownUntil?: number;
  unavailableUntil?: number;
  unavailableCount?: number;
}

export const MAX_HTML_BYTES = 2_000_000;
export const MAX_IMAGE_BYTES = 10_000_000;
export const MAX_VIDEO_BYTES = 16_000_000;
export const QUERY_TIMEOUT_MS = 12_000;
export const UPLOAD_TIMEOUT_MS = 20_000;
export const RELATED_TIMEOUT_MS = 6_000;
export const VIDEO_TIMEOUT_MS = 20_000;
export const CACHE_TTL_MS = 300_000;
export const MISS_TTL_MS = 60_000;
export const MAX_CACHE_ENTRIES = 30;
export const MAX_CACHE_BYTES = 2 * 1024 * 1024;
export const MAX_CONCURRENT = 3;
export const MAX_WAITERS = 6;
export const QUEUE_TIMEOUT_MS = 10_000;
export const BACKOFF_KEY = 'rt-visual-backoff-v1';
export const MAX_COOLDOWN_MS = 3_600_000;

export const REDDIT_PAGE_HOSTS = new Set([
  'reddit.com',
  'www.reddit.com',
  'old.reddit.com',
  'new.reddit.com',
  'sh.reddit.com'
]);
export const REDDIT_IMAGE_HOSTS = new Set([
  'i.redd.it',
  'preview.redd.it',
  'cf.preview.redd.it',
  'external-preview.redd.it'
]);
export const ALLOWED_IMAGE_TYPES = new Map([
  ['image/webp', 'webp'],
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/gif', 'gif']
]);

export const cache = new Map<string, CacheEntry>();
export const pendingReads = new Map<string, Promise<VisualResult>>();
export const waiters: SlotWaiter[] = [];
export const api = () => globalThis.browser || globalThis.chrome;
export const fail = (
  error: string,
  code = 'visual-error',
  extra: Record<string, unknown> = {}
): VisualResult => ({
  ok: false,
  error,
  code,
  ...extra
});

export function senderAuthorized(sender: RTMessageSender | undefined): boolean {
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

export async function featureEnabled(): Promise<boolean> {
  try {
    if (globalThis.RTWorkerSettings) return (await RTWorkerSettings.get()).visualSearch;
    const stored = await api()?.storage?.local?.get?.(globalThis.RTRuntime.SETTINGS_STORAGE_KEY);
    const raw = stored?.[globalThis.RTRuntime.SETTINGS_STORAGE_KEY];
    if (env.PostModel?.normalizeSettings) return env.PostModel.normalizeSettings(raw).visualSearch;
    return raw?.visualSearch === true;
  } catch {
    return false;
  }
}

export function clearCache({ nsfwOnly = false }: { nsfwOnly?: boolean } = {}) {
  if (!nsfwOnly) {
    env.cacheGeneration++;
    cache.clear();
    env.cacheBytes = 0;
    return;
  }
  env.nsfwGeneration++;
  for (const key of cache.keys()) {
    if (key.includes('|1|')) deleteCached(key);
  }
}

export function disable() {
  clearCache();
  pendingReads.clear();
  for (const waiter of waiters.splice(0)) waiter.finish(false);
}

export function persistBackoff() {
  try {
    Promise.resolve(
      api()?.storage?.session?.set?.({
        [BACKOFF_KEY]: {
          cooldownUntil: env.cooldownUntil,
          unavailableUntil: env.unavailableUntil,
          unavailableCount: env.unavailableCount
        }
      })
    ).catch(() => {});
  } catch {}
}

export async function loadBackoff() {
  try {
    const stored = await api()?.storage?.session?.get?.(BACKOFF_KEY);
    const saved: BackoffState | undefined = stored?.[BACKOFF_KEY];
    const now = Date.now();
    if (!saved || typeof saved !== 'object') return;
    const clamp = (v: number | undefined) =>
      Number.isFinite(v) ? Math.min(Math.max(0, v!), now + MAX_COOLDOWN_MS) : 0;
    env.cooldownUntil = Math.max(env.cooldownUntil, clamp(saved.cooldownUntil));
    env.unavailableUntil = Math.max(env.unavailableUntil, clamp(saved.unavailableUntil));
    if (Number.isInteger(saved.unavailableCount)) {
      env.unavailableCount = Math.max(
        env.unavailableCount,
        Math.min(Math.max(0, saved.unavailableCount!), 20)
      );
    }
  } catch {}
}
export async function withSlot(fn: () => Promise<VisualResult>): Promise<VisualResult> {
  if (env.activeCount >= MAX_CONCURRENT) {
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
  } else env.activeCount++;
  try {
    return await fn();
  } finally {
    const next = waiters.shift();
    if (next) next.finish(true);
    else env.activeCount--;
  }
}

export function getCached(key: string): VisualResult | null {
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

export function deleteCached(key: string) {
  const entry = cache.get(key);
  if (!entry) return;
  env.cacheBytes -= entry.bytes;
  cache.delete(key);
}

export function setCached(key: string, value: VisualResult, ttlMs = CACHE_TTL_MS) {
  if (!key) return;
  deleteCached(key);
  // Two bytes per serialized code unit, with room for entry bookkeeping. This is a payload budget, not a heap reading.
  const bytes = 256 + 2 * (key.length + JSON.stringify(value).length);
  if (bytes > MAX_CACHE_BYTES) return;
  cache.set(key, { expiresAt: Date.now() + ttlMs, value, bytes });
  env.cacheBytes += bytes;
  while (cache.size > MAX_CACHE_ENTRIES || env.cacheBytes > MAX_CACHE_BYTES) {
    deleteCached(cache.keys().next().value!);
  }
}

export function recordCooldown(response: Response) {
  const now = Date.now();
  const retry = response.headers?.get?.('Retry-After');
  let until = 0;
  if (retry) {
    const seconds = Number(retry);
    until = Number.isFinite(seconds) ? now + Math.max(1, seconds) * 1000 : Date.parse(retry) || 0;
  }
  if (response.status === 429 && until <= now) until = now + 60_000;
  until = Math.min(until, now + MAX_COOLDOWN_MS);
  if (response.status === 429 && until > env.cooldownUntil) {
    env.cooldownUntil = until;
    persistBackoff();
  }
}

export function markUnavailable(probe = false) {
  if (probe || env.unavailableUntil <= Date.now()) {
    env.unavailableCount++;
    env.unavailableUntil = Date.now() + Math.min(30_000 * 2 ** (env.unavailableCount - 1), 300_000);
    persistBackoff();
  }
  return fail('infini.wtf is temporarily unavailable.', 'unavailable', { retryAt: env.unavailableUntil });
}

export function markAvailable() {
  if (env.unavailableUntil || env.unavailableCount) {
    env.unavailableUntil = 0;
    env.unavailableCount = 0;
    persistBackoff();
  }
}

export async function readBoundedText(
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

export async function readBoundedBytes(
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

export function bytesToBase64(bytes: Uint8Array<ArrayBuffer>): string {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> | null {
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

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function fetchInfini(
  url: string,
  init: RequestInit = {},
  {
    timeoutMs = QUERY_TIMEOUT_MS,
    force = false,
    maxBytes
  }: { timeoutMs?: number; force?: boolean; maxBytes?: number } = {}
): Promise<InfiniOutcome> {
  await env.backoffLoaded;

  const now = Date.now();
  if (env.cooldownUntil > now)
    return {
      early: fail('infini.wtf rate limit reached. Try again shortly.', 'rate-limited', {
        retryAt: env.cooldownUntil
      })
    };
  if (env.unavailableUntil > now && !force)
    return {
      early: fail('infini.wtf is temporarily unavailable.', 'unavailable', { retryAt: env.unavailableUntil })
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
          retryAt: env.cooldownUntil || Date.now() + 60_000
        })
      };
    }
    if ([502, 503, 504].includes(response.status)) {
      return { early: markUnavailable(force && env.unavailableUntil > now) };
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

export function dedupeRead(dedupeKey: string, run: (cacheResult: CacheResult) => Promise<VisualResult>) {
  if (pendingReads.has(dedupeKey)) return pendingReads.get(dedupeKey)!;
  const generation = env.cacheGeneration;
  const nsfw = env.nsfwGeneration;
  const cacheResult: CacheResult = (key, value, ttlMs) => {
    if (generation === env.cacheGeneration && (nsfw === env.nsfwGeneration || !key.includes('|1|'))) {
      setCached(key, value, ttlMs);
    }
  };
  const promise: Promise<VisualResult> = withSlot(() => run(cacheResult)).finally(() => {
    if (pendingReads.get(dedupeKey) === promise) pendingReads.delete(dedupeKey);
  });
  pendingReads.set(dedupeKey, promise);
  return promise;
}
