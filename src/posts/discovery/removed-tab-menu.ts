import type { Discovery } from './controller';
import { FEED_TRIGGER } from './constants';
import { make } from './dom-helpers';
import { pageRoute } from './route-identity';
import type { NativeIdentity } from '../native-removal';
import type {
  DiscoveryRoute,
  DropdownHost,
  MenuRow,
  RemovedTabObserver,
  SelectedTabState,
  SubmenuRow
} from './types';

type E = Element;
type H = HTMLElement;
type A = HTMLAnchorElement;
type K = KeyboardEvent;
type M = MouseEvent;
type MaybeIdentity = NativeIdentity | string | null | undefined;
interface TabGroupEl extends HTMLElement {
  pages?: number | string;
  pageIndex?: number;
  updateComplete?: Promise<unknown>;
}

export const removedTabMenuMethods = {
  keepSearchControls(this: Discovery) {
    const next = pageRoute();
    return (
      !this.dead &&
      this.settings.postDiscovery &&
      this.isSearch() &&
      next?.view === 'search' &&
      !next.section &&
      next.username.toLowerCase() === this.context!.username!.toLowerCase()
    );
  },

  clearActivityMenu(this: Discovery) {
    if (this.openSubmenu?.dataset?.rtSubKey && this.activityDropdown?.hasAttribute('open'))
      this.resumeSubmenu = { key: this.openSubmenu.dataset.rtSubKey, at: Date.now() };
    if (this.activityDropdown && this.activityTriggerClick)
      this.activityDropdown.removeEventListener('click', this.activityTriggerClick, true);
    if (this.activityMain && this.openSubmenu) this.activityMain.classList.remove('hidden');
    // Native rows return; mark the menu handled so the pre-hide never applies.
    this.activityMain?.setAttribute('data-rt-menu-ready', '');
    this.activityMain?.removeAttribute('data-rt-feed-options');
    this.activityMain?.parentElement?.removeAttribute('data-rt-feed-options-host');
    this.activityMenuObserver?.disconnect();
    if (this.activityDropdown && this.activityKeydown)
      this.activityDropdown.removeEventListener('keydown', this.activityKeydown, true);
    // Return Reddit's own rows to their original places.
    for (const group of this.menuGroups || []) {
      for (const restore of group.rtIconRestores || []) restore();
      for (const item of group.items) {
        if (item.hasAttribute('data-rt-search-sort-hidden')) {
          item.hidden = item.dataset.rtSearchSortHidden === 'true';
          item.removeAttribute('data-rt-search-sort-hidden');
        }
        group.anchor.before(item);
      }
      if (group.header) group.header.hidden = group.headerHidden!;
      group.anchor.remove();
    }
    this.menuGroups = [];
    if (!this.keepSearchControls()) {
      this.searchInlineBar?.remove();
      this.searchInlineBar = null;
      this.searchInlineButtons = null;
    }
    for (const b of document.querySelectorAll<H>('button.rt-feed-trigger-anchor')) {
      b.classList.remove('rt-feed-trigger-anchor');
      for (const k of ['left', 'top', 'width', 'height'] as const) b.style[k] = '';
    }
    for (const row of this.activityMenuRows || []) row.remove();
    this.activityMenuRows = [];
    this.host?.removeAttribute('data-rt-menu-ready');
    this.rtMenu = null;
    this.rtPicker?.close(false);
    this.activityMenu = null;
    this.activityMain = null;
    this.activityDropdown = null;
    this.activityOpen = false;
    this.openSubmenu = null;
    this.openFeedSubmenu = null;
  },

  detachActivityMenu(this: Discovery) {
    // Leave the menu as it is in the parked view; only drop live references.
    this.activityMenuObserver?.disconnect();
    this.activityMenuObserver = null;
    this.feedSheetObserver?.disconnect();
    this.feedSheetObserver = null;
    this.feedSheetScrim?.remove();
    this.feedSheetScrim = null;
    this.feedSheetDropdown?.removeAttribute('data-rt-feed-sheet');
    this.feedSheetDropdown = null;
    this.menuGroups = [];
    this.activityMenuRows = [];
    this.activityMenu = this.activityMain = this.activityDropdown = null;
    this.activityOpen = false;
    this.openSubmenu = null;
    this.controlsTarget = null;
  },

  // Choosing an option closes Reddit's whole dropdown, whichever way it keeps its open state.
  closeFeedMenu(
    this: Discovery,
    dropdown: DropdownHost,
    open?: (target: SubmenuRow | null, focus?: HTMLElement | null) => void
  ) {
    open?.(null);
    const shut = () => {
      try {
        dropdown.close?.();
      } catch {}
      dropdown.removeAttribute('open');
      if (dropdown.open === true)
        try {
          dropdown.open = false;
        } catch {}
    };
    shut();
    setTimeout(() => {
      if (dropdown.isConnected && dropdown.hasAttribute('open')) shut();
    }, 0);
    dropdown.querySelector<H>(FEED_TRIGGER)?.focus({ preventScroll: true });
  },

  // A previous build (parked view, re-rendered menu) can leave our rows and submenus behind: put Reddit's rows back and remove them all.
  purgeStaleMenu(this: Discovery, content: HTMLElement, menu: HTMLElement) {
    for (const el of [...menu.querySelectorAll<MenuRow>('[data-rt-ui="menu-group"]')]) {
      const group = el.rtGroup;
      if (group) {
        for (const restore of group.group.rtIconRestores || []) restore();
        for (const item of group.group.items) group.anchor.before(item);
        if (group.group.header) group.group.header.hidden = group.group.headerHidden ?? false;
        group.anchor.remove();
      }
    }
    for (const node of [...content.querySelectorAll(':scope > [data-rt-ui]')]) node.remove();
    for (const node of [...menu.querySelectorAll(':scope > [data-rt-ui]')]) node.remove();
  },

  /* Removed beside Saved and History (spec §18 P4): a tab in Reddit's own profile tab bar, on your own profile only.
       It copies Reddit's last tab (unselected) and opens the Removed list; a stale tab never navigates. */
  syncRemovedTab(
    this: Discovery,
    owner?: string,
    route: DiscoveryRoute | null = pageRoute(),
    me: MaybeIdentity = owner && globalThis.RTNativeRemoval?.identity(document)
  ) {
    const group = document.querySelector<TabGroupEl>('#profile-feed-tabgroup');
    let tab = document.querySelector<A>('[data-rt-ui="removed-tab"]');
    const allowed =
      !this.dead &&
      this.settings.postDiscovery &&
      owner &&
      (me as NativeIdentity | null)?.owner === owner &&
      route?.kind === 'profile' &&
      (me as NativeIdentity).username.toLowerCase() === route.username.toLowerCase();
    const restoreTab = (node: HTMLElement, state: SelectedTabState) => {
      node.className = state.cls;
      node.tabIndex = state.index;
      node.toggleAttribute('faceplate-tab-selected', state.selected);
      if (state.current == null) node.removeAttribute('aria-current');
      else node.setAttribute('aria-current', state.current);
      if (state.style == null) node.removeAttribute('style');
      else if (node.getAttribute('style') !== state.style) node.setAttribute('style', state.style);
    };
    const restore = () => {
      this.removedTabObserver?.disconnect();
      this.removedTabObserver = null;
      const old = this.tabPages;
      if (old?.group.isConnected) {
        this.setTabgroupPages(old.group, old.native, old.index);
      }
      this.tabPages = null;
      for (const [node, state] of this.removedTabSelection || []) restoreTab(node, state);
      this.removedTabSelection = null;
      tab?.remove();
      tab = null;
    };
    if (!allowed || !group) {
      restore();
      return;
    }
    if (tab?.parentElement !== group || tab.dataset.rtOwner !== owner) {
      restore();
      const tabs = [...group.querySelectorAll<A>(':scope > a[slot^="page-"]')],
        last = tabs.at(-1);
      if (!last) return;
      tab = last.cloneNode(true) as A;
      tab.id = 'profile-tab-removed_tab';
      tab.removeAttribute('style');
      tab.removeAttribute('aria-current');
      tab.setAttribute(
        'slot',
        'page-' + (Math.max(...tabs.map((a) => Number(a.getAttribute('slot')!.split('-')[1]) || 0)) + 1)
      );
      const label = tab.querySelector('[actioned]') || [...tab.querySelectorAll('span')].pop() || tab;
      label.textContent = 'Removed';
      tab.dataset.rtUi = 'removed-tab';
      tab.dataset.rtOwner = owner;
      last.after(tab);
      this.tabPages = {
        group,
        native: Number(group.getAttribute('pages')) || Number(group.pages) || tabs.length,
        index: Number(group.getAttribute('pageindex')) || group.pageIndex || 1
      };
    }
    const href = '/user/' + encodeURIComponent(route!.username!) + '/hidden/?rt_view=removed';
    if (tab.getAttribute('href') !== href) tab.setAttribute('href', href);
    const selected = Boolean(route!.section) && route!.list === 'removed',
      classes = ['bg-secondary-background-selected', '!text-neutral-content-strong', 'tab-selected'];
    // Reddit paints the selected tab with an inline background as well as classes, and only from its own page index.
    const paintTab = (node: HTMLElement, on: boolean) => {
      for (const name of classes) if (node.classList.contains(name) !== on) node.classList.toggle(name, on);
      node.toggleAttribute('faceplate-tab-selected', on);
      const index = on ? 0 : -1;
      if (node.tabIndex !== index) node.tabIndex = index;
      const background = on ? 'var(--color-secondary-background-selected)' : 'transparent';
      if (node.style.backgroundColor !== background) node.style.backgroundColor = background;
    };
    if (selected) {
      this.removedTabSelection ||= new Map();
      for (const node of group.querySelectorAll<A>(':scope > a:not([data-rt-ui="removed-tab"])')) {
        if (!this.removedTabSelection.has(node))
          this.removedTabSelection.set(node, {
            cls: node.className,
            index: node.tabIndex,
            selected: node.hasAttribute('faceplate-tab-selected'),
            current: node.getAttribute('aria-current'),
            style: node.getAttribute('style')
          });
        paintTab(node, false);
        node.removeAttribute('aria-current');
      }
    } else if (this.removedTabSelection) {
      for (const [node, state] of this.removedTabSelection) restoreTab(node, state);
      this.removedTabSelection = null;
      // Reddit selects the pressed tab at once (measured 2026-12-02: 24 ms after the click, 0.5 s before the page), so
      // leaving Removed selects the tab whose address this is. What Reddit had painted when Removed was opened is
      // Hidden, whose address Removed uses: putting that back lit Hidden up and scrolled the strip to it.
      const here = location.pathname.replace(/\/$/, '').toLowerCase(),
        now = [...group.querySelectorAll<A>(':scope > a[href]:not([data-rt-ui="removed-tab"])')].find(
          (node) => node.pathname.replace(/\/$/, '').toLowerCase() === here
        );
      if (now) {
        for (const node of group.querySelectorAll<A>(':scope > a:not([data-rt-ui="removed-tab"])'))
          paintTab(node, node === now);
        const page = Number(now.getAttribute('slot')?.split('-')[1]);
        if (page) this.tabPages!.index = page;
      }
    }
    paintTab(tab, selected);
    if (selected) {
      if (tab.getAttribute('aria-current') !== 'page') tab.setAttribute('aria-current', 'page');
    } else tab.removeAttribute('aria-current');
    // Reddit scrolls its strip for its own selected tab only. Bring Removed into view once per selection and let the
    // strip recompute its fade arrows, which otherwise keep covering the end of Removed.
    if (!selected) this.removedTabShown = null;
    else if (this.removedTabShown !== tab) {
      this.removedTabShown = tab;
      Promise.resolve(group.updateComplete).then(() =>
        setTimeout(() => {
          const list = group.shadowRoot?.querySelector('.tablist');
          if (!list || !tab!.isConnected || this.removedTabShown !== tab) return;
          if (typeof list.scrollTo === 'function')
            list.scrollTo({ left: list.scrollWidth, behavior: 'instant' });
          else list.scrollLeft = list.scrollWidth;
          list.dispatchEvent(new Event('scroll'));
        }, 0)
      );
    }
    const slot = Number(tab.getAttribute('slot')!.split('-')[1]),
      linked = document.getElementById(group.getAttribute('for')!),
      nativeFeed = document.querySelector('main shreddit-feed:not([data-rt-ui])'),
      linkedFeed = nativeFeed && linked?.contains(nativeFeed);
    // Native pagination synchronizes through `for`. Selecting a ninth panel would hide a feed hosted in
    // one of Reddit's real panels. Keep that panel, selecting only our header tab and its accessible wrapper.
    this.setTabgroupPages(group, slot, selected && !linkedFeed ? slot : 0);
    if (!selected && Number(group.getAttribute('pageindex')) === slot)
      this.setTabgroupPages(group, slot, this.tabPages!.index);
    if (selected && linkedFeed)
      Promise.resolve(group.updateComplete).then(() => {
        if (!tab!.isConnected || !this.removedTabSelection || this.dead) return;
        for (const node of group.querySelectorAll<H>(':scope > a')) paintTab(node, node === tab);
        for (const wrapper of group.shadowRoot?.querySelectorAll<H>('.tablist > [data-i][role="tab"]') || [])
          wrapper.setAttribute('aria-selected', String(Number(wrapper.dataset.i) === slot));
      });
    // A native repaint or a reset tab count re-runs this sync; records from our own writes are dropped below.
    this.removedTabOwner = owner;
    if (this.removedTabObserver?.group !== group) {
      this.removedTabObserver?.disconnect();
      const observer: RemovedTabObserver = (this.removedTabObserver = new MutationObserver((records) => {
        if (
          this.removedTabObserver !== observer ||
          this.dead ||
          !records.some(
            (record) =>
              record.type !== 'childList' ||
              record.target === group ||
              record.target.getRootNode() === group.shadowRoot
          )
        )
          return;
        // Reddit answers some of our writes with its own in the same checkpoint. Two sides that disagree would go on
        // without ever letting a frame through, so after a few rounds the rest waits for the next frame.
        const writes = (this.removedTabWrites ||= { n: 0, frame: 0 });
        if (++writes.n > 8) {
          if (!writes.frame)
            writes.frame = requestAnimationFrame(() => {
              writes.n = 0;
              writes.frame = 0;
              if (this.removedTabObserver === observer && !this.dead)
                this.syncRemovedTab(this.removedTabOwner);
            });
          return;
        }
        if (writes.n === 1)
          requestAnimationFrame(() => {
            if (!writes.frame) writes.n = 0;
          });
        this.syncRemovedTab(this.removedTabOwner);
      }));
      observer.group = group;
      // Reddit can replace the light-DOM tab children on navigation. Restore
      // Removed in the same mutation checkpoint so the strip keeps its width.
      observer.observe(group, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'faceplate-tab-selected', 'pages', 'pageindex']
      });
    }
    if (group.shadowRoot && this.removedTabObserver.shadow !== group.shadowRoot) {
      this.removedTabObserver.shadow = group.shadowRoot;
      this.removedTabObserver.observe(group.shadowRoot, { subtree: true, childList: true });
    }
    this.removedTabObserver.takeRecords();
    if (!this.onRemovedTab) {
      this.onRemovedTab = (event: Event) => {
        const tab = (event.target as E)?.closest?.<A>('[data-rt-ui="removed-tab"]');
        if (
          !tab ||
          (event.type === 'keydown' && (!['Enter', ' '].includes((event as K).key) || (event as K).repeat)) ||
          (event.type === 'click' && (event as M).button !== 0) ||
          (event as M).metaKey ||
          (event as M).ctrlKey ||
          (event as M).shiftKey ||
          (event as M).altKey
        )
          return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const me = globalThis.RTNativeRemoval?.identity(document),
          route = pageRoute();
        if (
          me?.owner !== tab.dataset.rtOwner ||
          !route?.username ||
          me!.username.toLowerCase() !== route.username.toLowerCase()
        )
          return;
        const anchor = make('a');
        anchor.href = tab.href;
        anchor.hidden = true;
        document.body.append(anchor);
        try {
          anchor.click();
        } finally {
          anchor.remove();
        }
      };
      window.addEventListener('click', this.onRemovedTab, true);
      window.addEventListener('keydown', this.onRemovedTab, true);
    }
  }
};
