/* Bounded public archive response reuse in trusted browser-session memory, never disk. */
interface ArchiveMemoRecord {
  value: unknown;
  expires: number;
  touched: number;
}

interface ArchiveMemoOptions {
  storage?: Pick<RTStorageArea, 'get' | 'set' | 'remove'>;
  now?: () => number;
  limit?: number;
  maxBytes?: number;
}

interface ArchiveMemo {
  get(keys: Iterable<string>): Promise<Record<string, unknown>>;
  put(records: Iterable<{ key: string; value: unknown; ttl: number }>, expected?: number): Promise<void>;
  clear(): Promise<void>;
}

declare var RTArchiveMemo:
  | Readonly<{
      create(options?: ArchiveMemoOptions): Readonly<ArchiveMemo>;
      storageKey: string;
    }>
  | undefined;

(() => {
  'use strict';
  if (globalThis.RTArchiveMemo) return;
  const storageKey = 'rt-own-archive-session-v1',
    validKey = (k: unknown) =>
      typeof k === 'string' && /^t2_[a-z0-9]{1,13}:[\w-]{1,20}:/.test(k) && k.length < 512;
  const copy = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
  function create({
    storage,
    now = () => Date.now(),
    limit = 512,
    maxBytes = 2097152
  }: ArchiveMemoOptions = {}): Readonly<ArchiveMemo> {
    let entries = new Map<string, { record: ArchiveMemoRecord; bytes: number }>(),
      loaded: Promise<void> | undefined,
      tail: Promise<unknown> = Promise.resolve(),
      generation = 0;
    const encoder = globalThis.TextEncoder ? new TextEncoder() : null;
    const size = (value: unknown) => {
      const json = JSON.stringify(value);
      return encoder ? encoder.encode(json).length : json.length * 3;
    };
    const usable = (record: ArchiveMemoRecord, time: number) =>
      record?.value &&
      typeof record.value === 'object' &&
      Number.isFinite(record.expires) &&
      record.expires > time &&
      record.expires <= time + 86400000 &&
      Number.isFinite(record.touched) &&
      record.touched <= time;
    function pruneExpired(time: number) {
      for (const [key, { record }] of entries) if (!usable(record, time)) entries.delete(key);
    }
    function trim() {
      pruneExpired(now());
      const kept = new Map();
      let bytes = 32;
      for (const [key, entry] of [...entries]
        .reverse()
        .sort((a, b) => b[1].record.touched - a[1].record.touched)) {
        if (kept.size >= limit || bytes + entry.bytes > maxBytes) continue;
        bytes += entry.bytes;
        kept.set(key, entry);
      }
      entries = new Map([...kept].reverse());
    }
    const load = () =>
      (loaded ||= (async () => {
        try {
          const stored = (await storage?.get(storageKey))?.[storageKey] as
              | Record<string, ArchiveMemoRecord>
              | undefined,
            time = now();
          if (stored && typeof stored === 'object')
            for (const [key, record] of Object.entries(stored)) {
              if (validKey(key) && usable(record, time))
                entries.set(key, { record, bytes: size([key, record]) });
            }
          trim();
        } catch {
          entries.clear();
        }
      })());
    // Not createSerialQueue: one unkeyed chain whose every task first awaits load(), and the tail keeps its rejection.
    // The async callback flattens run()'s promise at runtime; Awaited<> keeps the declared type honest.
    const serial = <T>(run: () => T): Promise<Awaited<T>> => {
      const task = tail
        .catch(() => {})
        .then(async () => {
          await load();
          return run();
        });
      tail = task;
      return task as Promise<Awaited<T>>;
    };
    const get: ArchiveMemo['get'] = (keys) =>
      serial(() => {
        pruneExpired(now());
        const out: Record<string, unknown> = {};
        for (const key of keys) {
          const entry = entries.get(key);
          if (entry) out[key] = copy(entry.record.value);
        }
        return out;
      });
    const put: ArchiveMemo['put'] = (records, expected = generation) =>
      serial(async () => {
        if (expected !== generation) return;
        const time = now();
        for (const { key, value, ttl } of records) {
          if (!validKey(key) || !Number.isFinite(ttl) || ttl <= 0 || ttl > 86400000) continue;
          const record = { value: copy(value), expires: time + ttl, touched: time };
          entries.delete(key);
          if (usable(record, time)) entries.set(key, { record, bytes: size([key, record]) });
        }
        trim();
        try {
          await storage?.set({
            [storageKey]: Object.fromEntries([...entries].map(([key, entry]) => [key, entry.record]))
          });
        } catch {}
      });
    const clear = () => {
      generation++;
      return serial(async () => {
        entries.clear();
        try {
          await storage?.remove(storageKey);
        } catch {}
      });
    };
    return Object.freeze({ get, put, clear });
  }
  globalThis.RTArchiveMemo = Object.freeze({ create, storageKey });
})();
