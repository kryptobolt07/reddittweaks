/* One normalized settings snapshot shared by background brokers. */
(() => {
  'use strict';
  const key = globalThis.RTRuntime.SETTINGS_STORAGE_KEY;
  const normalize = (value) => (globalThis.RTPostModel || globalThis.RTRuntime).normalizeSettings(value);
  /** @type {RTSettings | undefined} */
  let current;
  /** @type {Promise<RTSettings> | null | undefined} */
  let pending;
  chrome.storage.onChanged?.addListener?.((changes, area) => {
    if (area === 'local' && Object.hasOwn(changes, key)) current = normalize(changes[key].newValue);
  });
  globalThis.RTWorkerSettings = Object.freeze({
    /** @returns {Promise<RTSettings>} */
    get() {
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
})();
