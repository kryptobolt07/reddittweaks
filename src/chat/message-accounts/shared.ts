import type { StoreName } from '../message-store/types';

// The entry captures the message-store globals once they are available.
export const accountsEnv = {} as {
  Store: typeof RCSMessageStore.Store;
  LegacyV1Bridge: typeof RCSMessageStore.LegacyV1Bridge;
  ownerOK: typeof RCSMessageStore.ownerOK;
};

export interface RegistryEntry {
  owner: string;
  state: 'copying' | 'ready' | 'deleting';
  attempts?: number;
  error?: string;
  retryAt?: number;
}
export interface RegistryMeta {
  key: string;
  gone?: boolean;
}
export interface CopyTask {
  cancelled: boolean;
  started: boolean;
  promise: Promise<void> | null;
}
export interface SharedReads {
  count: number;
  waiters: Array<() => void>;
}
export interface CopyRow {
  n: number;
  e: string;
}

export const request = <T>(task: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    task.onsuccess = () => resolve(task.result);
    task.onerror = () => reject(task.error || Error('Message storage failed'));
  });
export const done = (tx: IDBTransaction) =>
  new Promise<Event>((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || Error('Message storage failed'));
  });
export const pause = (ms: number) =>
  ms > 0 && typeof setTimeout === 'function'
    ? new Promise<void>((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();
export const TOP = Number.MAX_SAFE_INTEGER,
  LAST = '￿';
export const RETRY_MS = 30 * 60000,
  MAX_RETRY_MS = 24 * 3600000;
export const ROOM_TABLES = ['msgs', 'rels'] as const,
  SMALL_TABLES = ['rooms', 'spans', 'people'] as const;
export const tableRange = (name: StoreName, a: number) =>
  name === 'rooms'
    ? IDBKeyRange.bound([a, 0], [a, TOP])
    : name === 'spans'
      ? IDBKeyRange.bound([a], [a, TOP, LAST, TOP])
      : name === 'people'
        ? IDBKeyRange.bound([a, ''], [a, LAST])
        : IDBKeyRange.bound([a], [a, TOP, LAST]);
export const roomRange = (a: number, n: number) => IDBKeyRange.bound([a, n, ''], [a, n, LAST]);
