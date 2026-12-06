/* Built from src/worker/worker-settings.ts via scripts/build.mjs — edit src/ and run npm run build. */
(() => {
  // src/worker/worker-settings.ts
  var key = globalThis.RTRuntime.SETTINGS_STORAGE_KEY;
  var normalize = (value) => (globalThis.RTPostModel || globalThis.RTRuntime).normalizeSettings(
    value
  );
  var current;
  var pending;
  chrome.storage.onChanged?.addListener?.((changes, area) => {
    if (area === "local" && Object.hasOwn(changes, key)) {
      current = normalize(changes[key].newValue);
    }
  });
  globalThis.RTWorkerSettings = Object.freeze({
    get() {
      if (current) return Promise.resolve(current);
      pending ||= Promise.resolve().then(() => chrome.storage.local.get(key)).then((saved) => current ||= normalize(saved?.[key])).finally(() => {
        pending = null;
      });
      return pending;
    }
  });
})();
