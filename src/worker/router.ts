/* Centralized service worker message router primitives. */

export type Sender = RTMessageSender;
export type RouterReply = (value?: unknown) => void;
export type RouterHandler = (message: unknown, sender: Sender, reply: RouterReply) => boolean | void;

export interface ScopedMessage {
  scope?: unknown;
  [key: string]: unknown;
}

export function runtimeApi(): RTExtensionAPI | undefined {
  return typeof chrome !== 'undefined' ? chrome : globalThis.browser || globalThis.chrome;
}

export function createBackgroundRouter(getApi: () => RTExtensionAPI | undefined = runtimeApi): RTBackground {
  const scopedHandlers = new Map<string, RouterHandler[]>();
  const fallbackHandlers: RouterHandler[] = [];

  function isOwnSender(sender: Sender | null | undefined): boolean {
    const runtimeId = getApi()?.runtime?.id;
    if (runtimeId && sender?.id && sender.id !== runtimeId) return false;
    return true;
  }

  function register(scope: string, handler: RouterHandler): void {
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

  function registerFallback(handler: RouterHandler): void {
    if (typeof handler !== 'function') {
      throw TypeError('RTBackground.registerFallback requires a handler function.');
    }
    fallbackHandlers.push(handler);
  }

  function registeredScopes(): string[] {
    return [...scopedHandlers.keys()];
  }

  function dispatch(message: unknown, sender: Sender, respond: RouterReply): boolean {
    if (!isOwnSender(sender)) return false;
    let replied = false;
    const reply: RouterReply = (value) => {
      if (replied) return;
      replied = true;
      respond(value);
    };
    const scoped = message as ScopedMessage | null | undefined;
    const scope = scoped && typeof scoped.scope === 'string' ? scoped.scope : '';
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
