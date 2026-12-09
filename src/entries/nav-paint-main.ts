/* MAIN-world, document_start: give our loading bar one painted frame before Reddit's intercepted traversal runs.
   The bar itself is inserted by the isolated world during the same `navigate` dispatch. Reddit's heavy rebuild runs in
   the handler it passes to `NavigateEvent.intercept()`; wrapping that handler holds it until after the next paint, so
   the bar has been committed to the compositor and its transform animation keeps running while the main thread is
   blocked. Only the handler is deferred: `precommitHandler` is left untouched, because delaying Reddit's commit is what
   crashed the Brave/Chromium renderer ("Error code: 5"). */
(() => {
  'use strict';

  type InterceptHandler = (this: unknown, ...args: unknown[]) => unknown;
  type InterceptOptions = {
    handler?: InterceptHandler;
    precommitHandler?: unknown;
    [key: string]: unknown;
  };
  type NavigateLike = Event & {
    readonly navigationType?: string;
    readonly destination?: { readonly index?: number };
  };
  type InterceptPrototype = {
    intercept?: (this: NavigateLike, options?: InterceptOptions) => void;
  };
  type NavigationLike = { currentEntry?: { index?: number } | null };
  type Direction = 'back' | 'forward';

  const win = window as unknown as {
    NavigateEvent?: { prototype?: InterceptPrototype };
    navigation?: NavigationLike;
  };
  const proto = win.NavigateEvent?.prototype;
  if (!proto || typeof proto.intercept !== 'function') return;
  if ((proto.intercept as { __rtNavPaint?: boolean }).__rtNavPaint) return;
  const original = proto.intercept;

  // Set by the isolated world from the boot mirror (and kept current on settings changes).
  const mode = () => document.documentElement?.getAttribute('data-rt-loading-bar') || 'on';
  const enabled = (direction: Direction) => {
    const value = mode();
    if (value === 'both') return true;
    if (value === 'forward') return direction === 'forward';
    return value === 'back' && direction === 'back';
  };

  // rAF runs before the next paint; the timeout runs after it. The fallback keeps a throttled tab (or a frame that
  // never arrives) from holding Reddit's navigation indefinitely.
  const afterPaint = (run: () => void) => {
    if (document.hidden) {
      run();
      return;
    }
    let done = false;
    const fire = () => {
      if (done) return;
      done = true;
      run();
    };
    try {
      requestAnimationFrame(() => setTimeout(fire, 0));
    } catch {
      fire();
      return;
    }
    setTimeout(fire, 150);
  };

  // An unknown direction counts as Back, as it does for the bar itself.
  const directionOf = (event: NavigateLike): Direction => {
    const to = event.destination?.index;
    const from = win.navigation?.currentEntry?.index;
    return typeof from === 'number' && typeof to === 'number' && to > from ? 'forward' : 'back';
  };

  function intercept(this: NavigateLike, options?: InterceptOptions) {
    const handler = options?.handler;
    if (typeof handler === 'function' && this.navigationType === 'traverse' && enabled(directionOf(this))) {
      const event = this;
      const deferred: InterceptOptions = {
        ...options,
        handler: function (this: unknown, ...args: unknown[]) {
          return new Promise((resolve, reject) => {
            afterPaint(() => {
              try {
                resolve(handler.apply(event, args));
              } catch (error) {
                reject(error);
              }
            });
          });
        }
      };
      return original.call(this, deferred);
    }
    return original.call(this, options);
  }

  (intercept as { __rtNavPaint?: boolean }).__rtNavPaint = true;
  proto.intercept = intercept;
})();
