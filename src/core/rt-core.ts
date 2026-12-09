/* Shared Reddit Tweaks isolated-world runtime core: 0ms settings mirror + single IPC,
   pooled document MutationObserver, unified SPA route bus, and adoptedStyleSheets helper. */
import { env } from './rt-core-state';
import { observer } from './rt-observer';
import { routes } from './rt-routes';
import { BOOT_KEY, settings } from './rt-settings';

(() => {
  'use strict';
  if (window.top !== window || globalThis.RTCore) return;

  env.BOOT_SETTING_KEYS = globalThis.RTRuntime.BOOT_SETTING_KEYS;
  env.lastHref = location.href;
  // Loading bar "Off" hides Reddit's own bar too (post-discovery.css). The chosen mode also arms the MAIN-world
  // navigation guard, which holds Reddit's rebuild for the bar's first painted frame.
  settings.subscribe((next) => {
    const loadingBar = next?.loadingBar;
    document.documentElement?.toggleAttribute('data-rt-no-loading-bar', loadingBar === 'off');
    if (typeof loadingBar === 'string') {
      document.documentElement?.setAttribute('data-rt-loading-bar', loadingBar);
    }
  });

  // Toggleable adoptedStyleSheets with automatic <style> element fallback.
  type SheetEntry = { type: 'sheet'; node: CSSStyleSheet } | { type: 'style'; node: HTMLStyleElement };
  const docSheets = new WeakMap<Document, Map<string, SheetEntry>>();

  function adoptStyles(
    doc: Document | null | undefined,
    id: string,
    cssText: string | null | undefined
  ): CSSStyleSheet | HTMLStyleElement | null {
    const targetDoc = doc || document;
    if (!targetDoc || !id) return null;
    let map = docSheets.get(targetDoc);
    if (!map) {
      map = new Map();
      docSheets.set(targetDoc, map);
    }
    const existing = map.get(id);
    const empty = typeof cssText !== 'string' || !cssText.trim();

    if (empty) {
      if (!existing) return null;
      if (existing.type === 'sheet' && Array.isArray(targetDoc.adoptedStyleSheets)) {
        targetDoc.adoptedStyleSheets = targetDoc.adoptedStyleSheets.filter((s) => s !== existing.node);
      } else if (existing.type === 'style') {
        existing.node.remove();
      }
      map.delete(id);
      return null;
    }

    if (existing) {
      if (existing.type === 'sheet') {
        existing.node.replaceSync(cssText);
        if (
          Array.isArray(targetDoc.adoptedStyleSheets) &&
          !targetDoc.adoptedStyleSheets.includes(existing.node)
        ) {
          targetDoc.adoptedStyleSheets = [...targetDoc.adoptedStyleSheets, existing.node];
        }
        return existing.node;
      }
      existing.node.textContent = cssText;
      return existing.node;
    }

    try {
      if (
        typeof CSSStyleSheet === 'function' &&
        Array.isArray(targetDoc.adoptedStyleSheets) &&
        typeof CSSStyleSheet.prototype?.replaceSync === 'function'
      ) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(cssText);
        targetDoc.adoptedStyleSheets = [...targetDoc.adoptedStyleSheets, sheet];
        map.set(id, { type: 'sheet', node: sheet });
        return sheet;
      }
    } catch {}

    const style = targetDoc.createElement('style');
    style.setAttribute('data-rt-sheet', String(id));
    style.textContent = cssText;
    (targetDoc.head || targetDoc.documentElement || targetDoc).append(style);
    map.set(id, { type: 'style', node: style });
    return style;
  }

  globalThis.RTCore = Object.freeze({
    BOOT_KEY,
    settings,
    observer,
    routes,
    adoptStyles,
    account: globalThis.RTRuntime.account,
    parseElement: globalThis.RTRuntime.parseElement
  });
})();
