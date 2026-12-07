/* Window-size and computed-style read caches (smooth scrolling). */

// Window size reads. Reddit's analytics reads innerWidth/innerHeight for every post that comes into view, and each
// read forces a full layout of the page (measured on a phone feed 2026-11-19: 3–10 s of 45 s of scrolling). While
// smooth scrolling is on (html[data-rt-smooth-site], set by smooth-scroll.js) they answer from a value read once
// and refreshed on every resize; with a cache, Reddit's script time fell by about a third and frames rose 2.1 → 3.2/s.
export const fastPage = () => Boolean(document.documentElement?.hasAttribute('data-rt-smooth-site'));

export function installLayoutReadCache() {
  (() => {
    const keys = ['innerWidth', 'innerHeight'],
      real: Record<string, PropertyDescriptor> = {};
    for (const key of keys) {
      const d = Object.getOwnPropertyDescriptor(window, key);
      if (!d?.get || !d.configurable) return;
      real[key] = d;
    }
    const cache: Record<string, unknown> = {};
    let stale = true;
    const on = fastPage;
    addEventListener(
      'resize',
      () => {
        stale = true;
      },
      true
    );
    window.visualViewport?.addEventListener?.('resize', () => {
      stale = true;
    });
    for (const key of keys)
      Object.defineProperty(window, key, {
        configurable: true,
        enumerable: real[key].enumerable,
        get() {
          if (!on()) return real[key].get!.call(window);
          if (stale) {
            for (const k of keys) cache[k] = real[k].get!.call(window);
            stale = false;
          }
          return cache[key];
        },
        set: real[key].set
          ? function (value: unknown) {
              real[key].set!.call(window, value);
            }
          : undefined
      });
  })();

  // Reddit's ad viewability tracker reads --shreddit-header-height from shreddit-app's computed style for every ad post
  // it sets up (also ads a type filter hides); each read forces a style recalculation of the whole page (2.8 s of 46 s,
  // phone feed 2026-11-19). While smooth scrolling is on, that one property of that one element answers from a value
  // re-read at most once a second; every other read goes to the real style.
  (() => {
    const real = window.getComputedStyle;
    if (typeof real !== 'function') return;
    let header: { value: string | null; at: number } = { value: null, at: -Infinity };
    window.getComputedStyle = function (element: Element, pseudo?: string | null) {
      const style = real.call(window, element, pseudo);
      if (pseudo || element?.localName !== 'shreddit-app' || !fastPage()) return style;
      return new Proxy(style, {
        get(target, prop) {
          if (prop === 'getPropertyValue')
            return (name: string) => {
              if (name !== '--shreddit-header-height') return target.getPropertyValue(name);
              const now = performance.now();
              if (header.value === null || now - header.at > 1000)
                header = { value: target.getPropertyValue(name), at: now };
              return header.value as string;
            };
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' ? value.bind(target) : value;
        }
      });
    };
  })();
}
