/* Centralized service worker entry point and message router. */
(() => {
  'use strict';
  if (globalThis.RTBackground) return;

  /** @type {Map<string, RTBackgroundHandler[]>} */
  const scopedHandlers = new Map();
  /** @type {RTBackgroundHandler[]} */
  const fallbackHandlers = [];

  function runtimeApi() {
    return typeof chrome !== 'undefined' ? chrome : globalThis.browser || globalThis.chrome;
  }

  /**
   * @param {RTMessageSender | null | undefined} sender
   * @returns {boolean}
   */
  function isOwnSender(sender) {
    const runtimeId = runtimeApi()?.runtime?.id;
    if (runtimeId && sender?.id && sender.id !== runtimeId) return false;
    return true;
  }

  /**
   * @param {string} scope
   * @param {RTBackgroundHandler} handler
   */
  function register(scope, handler) {
    if (typeof scope !== 'string' || !scope || typeof handler !== 'function') {
      throw TypeError('RTBackground.register requires a non-empty scope string and handler function.');
    }
    let list = scopedHandlers.get(scope);
    if (!list) {
      list = [];
      scopedHandlers.set(scope, list);
    }
    list.push(handler);
  }

  /** @param {RTBackgroundHandler} handler */
  function registerFallback(handler) {
    if (typeof handler !== 'function') {
      throw TypeError('RTBackground.registerFallback requires a handler function.');
    }
    fallbackHandlers.push(handler);
  }

  /** @returns {string[]} */
  function registeredScopes() {
    return [...scopedHandlers.keys()];
  }

  /**
   * @param {any} message
   * @param {RTMessageSender} sender
   * @param {(value?: any) => void} respond
   * @returns {boolean}
   */
  function dispatch(message, sender, respond) {
    if (!isOwnSender(sender)) return false;
    let replied = false;
    const reply = (value) => {
      if (replied) return;
      replied = true;
      respond(value);
    };
    const scope = message && typeof message.scope === 'string' ? message.scope : '';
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

  globalThis.RTBackground = Object.freeze({
    register,
    registerFallback,
    dispatch,
    isOwnSender,
    registeredScopes
  });

  runtimeApi()?.runtime?.onMessage?.addListener((message, sender, respond) =>
    dispatch(message, sender, respond)
  );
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
