/* One normalized settings snapshot shared by background brokers. */

const key = globalThis.RTRuntime.SETTINGS_STORAGE_KEY;
const normalize = (value: unknown): RTSettings =>
  (globalThis.RTPostModel || globalThis.RTRuntime).normalizeSettings(
    value as Record<string, unknown> | null | undefined
  );

let current: RTSettings | undefined;
let pending: Promise<RTSettings> | null | undefined;

chrome.storage.onChanged?.addListener?.((changes: Record<string, RTStorageChange>, area: string) => {
  if (area === 'local' && Object.hasOwn(changes, key)) {
    current = normalize(changes[key].newValue);
  }
});

globalThis.RTWorkerSettings = Object.freeze({
  get(): Promise<RTSettings> {
    if (current) return Promise.resolve(current);
    pending ||= Promise.resolve()
      .then(() => chrome.storage.local.get(key))
      .then((saved) => (current ||= normalize(saved?.[key])))
      .finally(() => {
        pending = null;
      });
    return pending;
  }
});
