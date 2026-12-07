/* Blocked-profile navigation seeding and search header sync. */

import { env } from './env';
import { stopObservingFeed } from './feed-sync';
import { route } from './page-reads';
import type { DialogElement, ScopedHeader, SearchHeader } from './types';

export function installProfileSearchHeader() {
  env.profileNavObserver.observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'data-rt-profile-discovery',
      'data-rt-archive-notice',
      'data-rt-profile-scope-pending',
      'scope'
    ]
  });

  document.addEventListener(
    'focusin',
    (event) => {
      if (event.composedPath().some((node) => (node as Element).matches?.(profileSearchHeaders)))
        syncBlockedSearchHeader();
    },
    true
  );

  document.addEventListener('rt-blocked-profile-search-submitted', (event) => {
    const header = event.composedPath()[0] as SearchHeader;
    if (!scopedHeaders.has(header)) return;
    header.handleBlur?.();
    const dialog = (header.closest('faceplate-dialog,rpl-dialog') ||
      header.assignedSlot?.closest('faceplate-dialog,rpl-dialog') ||
      (header.matches('reddit-search-small')
        ? document.querySelector('reddit-header-small rpl-dialog[slot="reddit-search-dialog"]')
        : null)) as DialogElement | null;
    if (dialog?.open) {
      if (typeof dialog.hide === 'function') dialog.hide()?.catch?.(() => {});
      else dialog.close?.();
    }
  });

  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) env.profileNavObserver.disconnect();
  });

  seedProfileNavigation();

  syncBlockedSearchHeader();
}

// Reddit's nav connects using its SSR expanded attribute before it reads the
// saved preference. Seed each incoming native profile nav once, before paint;
// later native toggles remain entirely under Reddit's control. Cookie access
// stays in the page world and no cookie value is sent to the extension.
export const seededProfileNavs = new WeakSet();

export const profileNavSelector = 'flex-left-nav-container#left-sidebar-container';

export function seedProfileNavigation(records?: MutationRecord[]) {
  if (
    !globalThis.document?.documentElement?.hasAttribute('data-rt-profile-discovery') ||
    !window.location ||
    !route()?.username
  )
    return;
  const nodes = new Set<HTMLElement>();
  if (!records || records.some((record) => record.type === 'attributes'))
    for (const nav of document.querySelectorAll<HTMLElement>(profileNavSelector)) nodes.add(nav);
  else
    for (const record of records)
      for (const node of record.addedNodes as NodeListOf<HTMLElement>) {
        if (
          node.nodeType !== 1 ||
          node.closest('main,shreddit-feed') ||
          node.matches('shreddit-post,shreddit-profile-comment')
        )
          continue;
        if (node.matches(profileNavSelector)) nodes.add(node);
        for (const nav of node.querySelectorAll<HTMLElement>(profileNavSelector)) nodes.add(nav);
      }
  if (!nodes.size) return;
  const value = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('hui_flex_nav_expanded_state='))
    ?.slice('hui_flex_nav_expanded_state='.length);
  if (value !== '0' && value !== '1') return;
  for (const nav of nodes) {
    if (seededProfileNavs.has(nav) || nav.closest('[data-rt-ui]')) continue;
    const grid = nav.closest('.grid-container');
    if (!grid) continue;
    seededProfileNavs.add(nav);
    nav.setAttribute('expanded', value);
    grid.classList.toggle('flex-nav-collapsed', value === '0');
    grid.classList.toggle('flex-nav-expanded', value === '1');
  }
}

// Reddit starts these headers unscoped whenever the unavailable view exists.
// Restore the native scope once public activity is ready, once per header/scope
// so Reddit's own remove-pill action and unscoped searches still work.
export const scopedHeaders = new Map<SearchHeader, ScopedHeader>();

export const pendingHeaders = new WeakSet<SearchHeader>();

export const profileSearchHeaders = 'reddit-search-large,reddit-search-small';

export const hiddenSearchScopes = new Set<SearchHeader>();

export const scopeGateStyles = new WeakMap<SearchHeader, HTMLStyleElement>();

export function syncBlockedSearchHeader() {
  const notice = document.getElementById('shreddit-forbidden');
  const shell = notice?.previousElementSibling as HTMLElement | null | undefined,
    username = route()?.username?.toLowerCase();
  const pending = Boolean(
    username && document.documentElement?.hasAttribute('data-rt-profile-scope-pending')
  );
  const active =
    !pending &&
    Boolean(
      username &&
        notice?.hasAttribute('data-rt-archive-notice') &&
        shell?.dataset.rtAccountState === 'blocked' &&
        shell.dataset.rtUsername?.toLowerCase() === username
    );
  for (const header of hiddenSearchScopes)
    if (!pending || !header.isConnected) {
      header.removeAttribute('data-rt-profile-scope-hidden');
      hiddenSearchScopes.delete(header);
    }
  for (const [header, { scope, enabled }] of scopedHeaders) {
    if (!active || !header.isConnected || header.getAttribute('scope') !== scope) {
      if (header.isConnected && header.getAttribute('scope') === scope && notice?.isConnected)
        header.isSearchScopeEnabled = enabled;
      scopedHeaders.delete(header);
    }
  }
  if (!active && !pending) return;
  const mobile = document.querySelector('reddit-header-small')?.shadowRoot;
  for (const header of [
    ...document.querySelectorAll(profileSearchHeaders),
    ...(mobile?.querySelectorAll(profileSearchHeaders) || [])
  ] as SearchHeader[]) {
    if (scopedHeaders.has(header)) continue;
    let scope: { type?: string; name?: unknown; path?: unknown } | undefined;
    const attr = header.getAttribute('scope');
    try {
      scope = JSON.parse(attr!);
    } catch {}
    if (
      scope?.type !== 'profile' ||
      String(scope.name).toLowerCase() !== username ||
      String(scope.path).replace(/\/$/, '').toLowerCase() !== '/user/' + username
    ) {
      if (hiddenSearchScopes.delete(header)) header.removeAttribute('data-rt-profile-scope-hidden');
      continue;
    }
    if (pending) {
      if (!hiddenSearchScopes.has(header)) {
        header.setAttribute('data-rt-profile-scope-hidden', '');
        hiddenSearchScopes.add(header);
      }
      if (header.shadowRoot && !scopeGateStyles.get(header)?.isConnected) {
        const style = document.createElement('style');
        style.textContent =
          ':host([data-rt-profile-scope-hidden]) :is(.scoped-search-pill,#search-input-chip,#search-input-remove-filter){display:none!important}';
        header.shadowRoot.append(style);
        scopeGateStyles.set(header, style);
      }
    }
    if (typeof header.isSearchScopeEnabled !== 'boolean') {
      if (!customElements.get(header.localName) && !pendingHeaders.has(header)) {
        pendingHeaders.add(header);
        customElements.whenDefined(header.localName).then(() => {
          pendingHeaders.delete(header);
          syncBlockedSearchHeader();
        });
      }
      continue;
    }
    if (pending) continue;
    scopedHeaders.set(header, { scope: attr, enabled: header.isSearchScopeEnabled });
    header.isSearchScopeEnabled = true;
  }
}
