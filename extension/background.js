/* Built from src/worker/background.ts via scripts/build.mjs — edit src/ and run npm run build. */
(() => {
  // src/worker/router.ts
  function runtimeApi() {
    return typeof chrome !== "undefined" ? chrome : globalThis.browser || globalThis.chrome;
  }
  function createBackgroundRouter(getApi = runtimeApi) {
    const scopedHandlers = /* @__PURE__ */ new Map();
    const fallbackHandlers = [];
    function isOwnSender(sender) {
      const runtimeId = getApi()?.runtime?.id;
      if (runtimeId && sender?.id && sender.id !== runtimeId) return false;
      return true;
    }
    function register(scope, handler) {
      if (typeof scope !== "string" || !scope || typeof handler !== "function") {
        throw TypeError("RTBackground.register requires a non-empty scope string and handler function.");
      }
      let list = scopedHandlers.get(scope);
      if (!list) {
        list = [];
        scopedHandlers.set(scope, list);
      }
      list.push(handler);
    }
    function registerFallback(handler) {
      if (typeof handler !== "function") {
        throw TypeError("RTBackground.registerFallback requires a handler function.");
      }
      fallbackHandlers.push(handler);
    }
    function registeredScopes() {
      return [...scopedHandlers.keys()];
    }
    function dispatch(message, sender, respond) {
      if (!isOwnSender(sender)) return false;
      let replied = false;
      const reply = (value) => {
        if (replied) return;
        replied = true;
        respond(value);
      };
      const scoped = message;
      const scope = scoped && typeof scoped.scope === "string" ? scoped.scope : "";
      if (scope) {
        const list = scopedHandlers.get(scope);
        if (list) {
          for (const handler of list) {
            const result = handler(message, sender, reply);
            if (result === true) return true;
            if (replied) return false;
          }
        }
      }
      for (const handler of fallbackHandlers) {
        const result = handler(message, sender, reply);
        if (result === true) return true;
        if (replied) return false;
      }
      return false;
    }
    return Object.freeze({
      register,
      registerFallback,
      dispatch,
      isOwnSender,
      registeredScopes
    });
  }

  // src/worker/background.ts
  if (!globalThis.RTBackground) {
    const router = createBackgroundRouter(runtimeApi);
    globalThis.RTBackground = router;
    runtimeApi()?.runtime?.onMessage?.addListener(
      (message, sender, respond) => router.dispatch(message, sender, respond)
    );
  }
})();

importScripts('rt-runtime.js', 'directory-model.js', 'post-model.js', 'worker-settings.js');
importScripts('search-core.js', 'message-store-shared.js', 'message-store.js', 'message-accounts.js');
importScripts('cache-broker.js');
/* Public post archives have their own bounded transport and never join chat queues. */
importScripts('feed-filters.js', 'removal-model.js', 'removal-store.js', 'removal-broker.js');
importScripts('archive-memo.js', 'post-broker.js');
// Viewed-posts History beyond Reddit's 20 (docs/viewed-history-spec.md); needs post-model.
importScripts('viewed-store.js', 'viewed-broker.js');
importScripts('raffler-broker.js');
importScripts('download-model.js', 'download-broker.js');
// Saved Reddit accounts and session swaps (docs/account-switcher-spec.md); needs post-model.
importScripts('account-broker.js');
importScripts('embed-player-hosts.js');
importScripts('embed-poster-broker.js');
importScripts('visual-search-model.js', 'reverse-sites.js', 'visual-search-broker.js');
importScripts('thread-visits-model.js', 'thread-visits-store.js', 'thread-visits-broker.js');
importScripts('mute-model.js', 'mute-broker.js', 'mute-menu.js');
importScripts('access-broker.js');
