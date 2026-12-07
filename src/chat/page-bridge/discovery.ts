/* Chat presence discovery and the custom-element lifecycle hooks that wake it. */
import { env } from './state';
import { context, liveClient } from './context';
import { announceNativeCache, detachNativeClient, watchDirectory } from './directory';
import type { BridgeContext, RsHostElement } from './types';

interface RsCustomElementProto {
  connectedCallback?: (...args: unknown[]) => unknown;
  disconnectedCallback?: (...args: unknown[]) => unknown;
  __rcsChatSeen?: boolean;
}

let chatSeen = false;
let observeTicks = 1;
let skipTicks = 0;
let discoveryTimer: ReturnType<typeof setInterval> | number = 0;
let discoveryUntil = 0;
let discoveryQueued = false;
export const observeNativeClient = (discover = false) => {
  let present = false,
    steady = false;
  try {
    const client = liveClient();
    if (!client && env.watchedClient) detachNativeClient();
    if (client && (!discover || env.watchedHost?.isConnected)) {
      present = true;
      steady = Boolean(env.watchedHost?.isConnected);
      announceNativeCache(env.watchBinding!);
    } else {
      const ctx = context();
      present = Boolean(ctx.matrix) || Boolean(client);
      if (ctx.client?.getUserId?.()) {
        watchDirectory(ctx as BridgeContext);
        announceNativeCache(ctx as BridgeContext);
        steady = Boolean(env.watchedHost?.isConnected);
      }
    }
  } catch {
    /* Native discovery is optional and fail open. */
  }
  // Back off once attached or absent; disconnectedCallback/connectedCallback wake discovery immediately.
  observeTicks = present && !steady ? 1 : Math.min(observeTicks * 2, 20);
  skipTicks = observeTicks - 1;
};
// The matrix lifecycle wakes discovery. Only a connecting or attached chat
// gets a heartbeat. Keep a short window for the client's delayed hydration.
export function tickDiscovery() {
  if (!document.hidden) {
    if (skipTicks > 0) skipTicks--;
    else observeNativeClient();
  }
  if (
    !env.watchedHost?.isConnected &&
    !env.matrixHint?.deref()?.isConnected &&
    Date.now() >= discoveryUntil
  ) {
    clearInterval(discoveryTimer);
    discoveryTimer = 0;
  }
}
export function wakeDiscovery() {
  discoveryUntil = Date.now() + 4500;
  observeTicks = 1;
  skipTicks = 0;
  if (discoveryQueued) return;
  discoveryQueued = true;
  setTimeout(() => {
    discoveryQueued = false;
    observeNativeClient(true);
    if (!document.hidden) discoveryTimer ||= setInterval(tickDiscovery, 1500);
  }, 0);
}
export const noteChat = (name: string, host: RsHostElement) => {
  if (name === 'rs-matrix-client') env.matrixHint = new WeakRef(host);
  if (!chatSeen || name === 'rs-app' || name === 'rs-matrix-client') {
    chatSeen = true;
    document.dispatchEvent(new CustomEvent('rcs-chat-present'));
    wakeDiscovery();
  }
};

export function installDiscovery() {
  if ((globalThis.customElements as CustomElementRegistry | undefined)?.define) {
    const define = customElements.define;
    customElements.define = function (name, constructor, ...args) {
      try {
        const proto = name.startsWith('rs-') && (constructor?.prototype as RsCustomElementProto | undefined),
          original = proto && proto.connectedCallback;
        if (typeof original === 'function' && !Object.hasOwn(proto as object, '__rcsChatSeen')) {
          Object.defineProperty(proto, '__rcsChatSeen', { value: true });
          (proto as RsCustomElementProto).connectedCallback = function (
            this: RsHostElement,
            ...args: unknown[]
          ) {
            noteChat(name, this);
            return original.apply(this, args);
          };
        }
        if (name === 'rs-matrix-client' && proto) {
          const disconnected = proto.disconnectedCallback;
          proto.disconnectedCallback = function (this: RsHostElement, ...args: unknown[]) {
            if (this === env.watchedHost)
              queueMicrotask(() => {
                if (this === env.watchedHost && !this.isConnected) observeNativeClient();
              });
            return disconnected?.apply(this, args);
          };
        }
      } catch {
        /* Never block Reddit's own component registration. */
      }
      return define.call(this, name, constructor, ...args);
    };
  }
  if (
    document.querySelector('rs-app, rs-matrix-client') ||
    globalThis.customElements?.get('rs-matrix-client') ||
    /^\/chat(?:\/|$)/.test(location.pathname)
  )
    wakeDiscovery();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInterval(discoveryTimer);
      discoveryTimer = 0;
    } else if (chatSeen || env.watchedHost) wakeDiscovery();
  });
  document.addEventListener('rcs-chat-starting', () => {
    if (!liveClient()) observeNativeClient(true);
    wakeDiscovery();
  });
}
