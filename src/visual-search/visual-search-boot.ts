/* Pre-paint route gate for Visual Search (matches the profile-discovery boot pattern):
   sets data-rt-visual-active before first paint when Visual Search is known active on this tab
   so Reddit's native search results / empty state never flash during initial load or Back traversal. */
import { watchDocumentChildren } from '../core/document-observer';
import type { VisualLensApi } from './controller/types';

interface BootLens extends VisualLensApi {
  on: boolean;
  attach(hosts?: Iterable<Element>): void;
  detach(): void;
  icon(size?: number): SVGSVGElement;
}

interface VisualUploadController {
  enabled: boolean;
  openUploadUi(anchor: HTMLElement): void;
}

type SearchHostNode = Omit<Node, 'getRootNode'> & {
  getRootNode(options?: GetRootNodeOptions): Node & { host?: Element };
} & Partial<Pick<Element, 'matches' | 'closest'>> &
  Pick<Element, 'firstElementChild' | 'querySelector'>;

(() => {
  'use strict';
  if (window.top !== window) return;
  const ENABLED_KEY = 'rt-visual-enabled-v1';
  const BOOT_STYLE_ID = 'rt-visual-search-boot';
  const BOOT_CSS = `@keyframes rt-visual-failsafe{to{visibility:visible;position:static;pointer-events:auto}}
html[data-rt-visual-active] main > div.bg-neutral-background:not([data-rt-ui]):not(:has([data-rt-ui="visual-search"])),
html[data-rt-visual-active] main search-media-feed:not([data-rt-ui] *),
html[data-rt-visual-active] main [data-testid="search-sdui-post"]:not([data-rt-ui] *),
html[data-rt-visual-active] main [data-testid="search-sdui-comment-unit"]:not([data-rt-ui] *),
html[data-rt-visual-active] main [data-testid="search-error-message"]:not([data-rt-ui] *),
html[data-rt-visual-active] main #empty-search-results:not([data-rt-ui] *),
html[data-rt-visual-active] main shreddit-search-load-more:not([data-rt-ui] *),
html[data-rt-visual-active] [slot="filters"]:not([data-rt-ui] *),
html[data-rt-visual-active] [data-testid="search-results-filter-spacer"]:not([data-rt-ui] *),
html[data-rt-visual-active] aside[data-testid="search-results-sidebar"]{display:none!important}
html[data-rt-visual-active]:not([data-rt-visual-ready]) main > div.bg-neutral-background:not([data-rt-ui]){animation:rt-visual-failsafe 0s 6s forwards}`;
  let bootStylesAdopted = false;

  function adoptBootStyles(active: boolean) {
    const on = Boolean(active);
    if (bootStylesAdopted === on) return;
    bootStylesAdopted = on;
    if (globalThis.RTCore?.adoptStyles) {
      globalThis.RTCore.adoptStyles(document, BOOT_STYLE_ID, on ? BOOT_CSS : '');
      return;
    }
    let el = document.querySelector?.(`style[data-rt-sheet="${BOOT_STYLE_ID}"]`);
    if (!on) {
      el?.remove();
      return;
    }
    if (!el && document.createElement) {
      el = document.createElement('style');
      el.setAttribute('data-rt-sheet', BOOT_STYLE_ID);
      (document.head || document.documentElement)?.append(el);
    }
    if (el) el.textContent = BOOT_CSS;
  }

  const SEARCH_PATH_RE =
    /^\/(?:(?:r\/[A-Za-z0-9_]{2,24}|user\/[A-Za-z0-9_-]{1,24}(?:\/m\/[A-Za-z0-9_-]{1,50})?)\/)?search\/?$/i;

  function enabledInSession() {
    try {
      return sessionStorage.getItem(ENABLED_KEY) === '1';
    } catch {
      return false;
    }
  }

  function isVisualUrl() {
    if (!SEARCH_PATH_RE.test(location.pathname)) return false;
    try {
      return new URLSearchParams(location.search).get('rt_visual') === '1';
    } catch {
      return false;
    }
  }

  function activateIfNeeded() {
    if (!enabledInSession() || !isVisualUrl()) return;
    adoptBootStyles(true);
    document.documentElement?.setAttribute('data-rt-visual-active', '');
  }

  // The lens in Reddit's search bars. Drawn from here (document_start) so it arrives in the same frame as the bar
  // instead of after visual-search.js (document_idle) and its settings round trip; visual-search.js handles clicks.
  const SVG = 'http://www.w3.org/2000/svg';
  function lensIcon(size = 20) {
    const svg = document.createElementNS(SVG, 'svg');
    for (const [k, v] of Object.entries({
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.8',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      height: String(size),
      width: String(size),
      viewBox: '0 0 20 20',
      'aria-hidden': 'true',
      'data-rt-icon': 'lens'
    }))
      svg.setAttribute(k, v);
    const corners = document.createElementNS(SVG, 'path');
    corners.setAttribute(
      'd',
      'M2.9 7.3V5.4a2.5 2.5 0 0 1 2.5-2.5h1.9M12.7 2.9h1.9a2.5 2.5 0 0 1 2.5 2.5v1.9M17.1 12.7v1.9a2.5 2.5 0 0 1-2.5 2.5h-1.9M7.3 17.1H5.4a2.5 2.5 0 0 1-2.5-2.5v-1.9'
    );
    const lens = document.createElementNS(SVG, 'circle');
    for (const [k, v] of Object.entries({ cx: '10', cy: '10', r: '3.1' })) lens.setAttribute(k, v);
    svg.append(corners, lens);
    return svg;
  }
  function trigger(size: number) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rt-vs-header-btn';
    btn.dataset.rtUi = 'visual-search-trigger';
    btn.setAttribute('aria-label', 'Search with an image');
    btn.title = 'Search with an image';
    // Shadow roots isolate page CSS, so the slotted button carries its own style.
    btn.style.cssText = `display:inline-flex;align-items:center;justify-content:center;flex:none;width:${size}px;height:${size}px;padding:0;margin:0 4px 0 2px;border:0;border-radius:999px;background:transparent;color:var(--color-neutral-content-weak,#576f76);cursor:pointer;touch-action:manipulation;transition:background-color 120ms ease,color 120ms ease;`;
    btn.append(lensIcon(size >= 40 ? 22 : 20));
    btn.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      btn.style.backgroundColor = 'var(--color-secondary-background-hover,rgba(0,0,0,0.06))';
      btn.style.color = 'var(--color-neutral-content-strong,#181c1f)';
    });
    btn.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      btn.style.backgroundColor = 'transparent';
      btn.style.color = 'var(--color-neutral-content-weak,#576f76)';
    });
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') e.preventDefault();
      e.stopPropagation();
    });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      const controller = globalThis.RTVisualSearchInstance as VisualUploadController | undefined;
      if (controller?.enabled) controller.openUploadUi(btn);
      else lens.pending = btn; // visual-search.js opens it once it is ready
    });
    return btn;
  }
  const HOSTS = 'reddit-search-large, reddit-search-small, prominent-search';
  function attach(hosts: Iterable<Element> = document.querySelectorAll(HOSTS)) {
    for (const host of hosts) {
      const root = host.shadowRoot || host;
      const field = root.querySelector?.('faceplate-search-input[name="q"]');
      if (field) {
        if (
          field.closest?.('[data-rt-ui]') ||
          field.querySelector(':scope > [data-rt-ui="visual-search-trigger"]')
        )
          continue;
        const btn = trigger(32);
        btn.slot = 'trailingContent';
        field.append(btn);
        continue;
      }
      // Phone Home: prominent-search is one big "Search Reddit" button; the lens sits inside its right end.
      const fake = host.matches('prominent-search') ? host.querySelector('.prominent-search-button') : null;
      const box = fake?.parentElement;
      if (!fake || !box || box.querySelector(':scope > [data-rt-ui="visual-search-trigger"]')) continue;
      const btn = trigger(40);
      Object.assign(btn.style, {
        position: 'absolute',
        insetInlineEnd: '4px',
        top: '50%',
        transform: 'translateY(-50%)',
        zIndex: '1',
        margin: '0'
      });
      box.append(btn);
    }
  }
  function detach() {
    for (const host of document.querySelectorAll(HOSTS)) {
      for (const root of [host.shadowRoot, host])
        root?.querySelectorAll?.('[data-rt-ui="visual-search-trigger"]').forEach((el) => el.remove());
    }
  }
  let frame = 0,
    timer = 0,
    stopDocumentObservation: (() => void) | null = null,
    shadowObserver: MutationObserver | null = null;
  let watched: (ShadowRoot | null)[] = [];
  const check = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    clearTimeout(timer);
    timer = 0;
    if (!lens.on) return;
    const hosts = document.querySelectorAll(HOSTS);
    const roots = [...hosts].map((host) => host.shadowRoot).filter(Boolean);
    if (roots.length !== watched.length || roots.some((root, i) => watched[i] !== root)) {
      shadowObserver?.disconnect();
      for (const root of roots) shadowObserver?.observe(root!, { childList: true, subtree: true });
      watched = roots;
    }
    attach(hosts);
  };
  const schedule = () => {
    if (frame || timer) return;
    if (document.hidden) timer = setTimeout(check, 0);
    else frame = requestAnimationFrame(check);
  };
  const isTrigger = (node: Node) =>
    (node as SearchHostNode).matches?.('[data-rt-ui="visual-search-trigger"]');
  const concern = (record: MutationRecord) => {
    const target = record.target as SearchHostNode;
    if (target.getRootNode?.().host?.matches(HOSTS) || target.closest?.(HOSTS)) {
      return record.removedNodes.length > 0 || [...record.addedNodes].some((node) => !isTrigger(node));
    }
    return [...record.addedNodes].some(
      (node) =>
        (node as SearchHostNode).matches?.(HOSTS) ||
        ((node as SearchHostNode).firstElementChild && (node as SearchHostNode).querySelector(HOSTS))
    );
  };
  const lens: BootLens = (globalThis.RTVisualLens = {
    on: false,
    pending: null,
    attach,
    detach,
    icon: lensIcon,
    set(enabled: boolean) {
      enabled = Boolean(enabled);
      if (lens.on === enabled) return;
      lens.on = enabled;
      if (!enabled) {
        adoptBootStyles(false);
        stopDocumentObservation?.();
        stopDocumentObservation = null;
        shadowObserver?.disconnect();
        shadowObserver = null;
        watched = [];
        check();
        detach();
        return;
      }
      const onMutations = (records: MutationRecord[]) => {
        if (records.some(concern)) schedule();
      };
      stopDocumentObservation = watchDocumentChildren(onMutations);
      shadowObserver = new MutationObserver(onMutations);
      check();
      schedule(); // Native shadow roots may hydrate after their host connects.
    }
  } as BootLens);
  if (enabledInSession()) lens.set(true);
  // A tab's first page has no session flag yet: ask for the setting now rather than wait for visual-search.js.
  else {
    try {
      const runtime = (globalThis.browser || globalThis.chrome)?.runtime;
      Promise.resolve(
        globalThis.RTCore?.settings.getResponse() ||
          runtime?.sendMessage?.({ scope: 'rt-posts', action: 'get-settings' })
      ).then(
        (res: RTSettingsResponse | undefined) => {
          if (res?.ok && res.settings?.visualSearch === true && !globalThis.RTVisualSearchInstance)
            lens.set(true);
        },
        () => {}
      );
    } catch {}
  }

  activateIfNeeded();
  window.addEventListener('popstate', activateIfNeeded, true);
  globalThis.navigation?.addEventListener('currententrychange', (event) => {
    if (event?.navigationType === 'traverse') activateIfNeeded();
  });
})();
