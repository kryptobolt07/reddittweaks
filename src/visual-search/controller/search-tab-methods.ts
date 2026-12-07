import type { VisualSearchController } from './controller';
import type { ParsedVisualUrl } from './types';

type El = HTMLElement;
import { extractPostMedia } from '../post-stills';
import {
  DEFAULT_TAB_CLS,
  ENABLED_SESSION_KEY,
  NATIVE_TAB_SELECTED_CLS,
  SUPPORTED_POST_TYPES
} from './constants';
import { env } from './env';
import { lensIcon, make, urlKey } from './helpers';

export const searchTabMethods = {
  // ---- Entry Point 1: Tab in #search-results-page-tabgroup -------------------------------------------------
  syncSearchTabGroup(this: VisualSearchController, parsed?: ParsedVisualUrl | null) {
    const tg = document.querySelector('#search-results-page-tabgroup');
    const scope = parsed?.scope || env.Model.searchScopeFromUrl(location.href);
    if (!tg || !scope) {
      this.tabShadowObserver?.disconnect();
      this.tabShadowObserver = null;
      this.tabShadowTarget = null;
      return;
    }
    // Profile search is Reddit Tweaks' own results (Posts, Media, Comments); a Visual tab there would leave them for
    // infini.wtf matches that are not limited to the profile. Image searches started there go to the global tab.
    if (scope.surface === 'user' && !parsed?.active) {
      if (tg.querySelector(':scope > [data-rt-ui="visual-search-tab"]')) this.teardownSearchTabs();
      return;
    }

    const active = Boolean(parsed?.active);

    let visualTab = tg.querySelector<HTMLElement>(':scope > [data-rt-ui="visual-search-tab"]');
    const destUrl = env.Model.buildVisualUrl(location.href, {
      q: parsed?.q ?? (new URLSearchParams(location.search).get('q') || ''),
      filters: parsed?.filters || {},
      uploadUuid: parsed?.uploadUuid || '',
      viewId: parsed?.viewId || '',
      postSeed: parsed?.postSeed || null,
      popular: parsed?.popular || false,
      vscope: parsed?.vscope || ''
    });

    if (!visualTab) {
      const sibling = tg.querySelector(':scope > a[href]:not([data-rt-ui="visual-search-tab"])');
      const baseCls = sibling?.className
        ? sibling.className
            .split(/\s+/)
            .filter((c) => c && !NATIVE_TAB_SELECTED_CLS.includes(c))
            .join(' ')
        : '';
      visualTab = make('a', baseCls || DEFAULT_TAB_CLS);
      visualTab.id = 'search-results-page-tab-visual';
      visualTab.setAttribute('slot', 'visual');
      visualTab.dataset.rtUi = 'visual-search-tab';
      const inner = make('span', 'flex items-center justify-center');
      inner.append(make('span', 'flex items-center gap-xs', 'Visual'));
      visualTab.append(inner);
      visualTab.addEventListener('click', (e) => this.handleVisualTabClick(e, visualTab!));
      const mediaTab = tg.querySelector(':scope > a[slot="media"]');
      if (mediaTab) mediaTab.after(visualTab);
      else {
        const backBtn = tg.querySelector(':scope > button[slot="back-button"]');
        if (backBtn) backBtn.before(visualTab);
        else tg.append(visualTab);
      }
    }
    if (visualTab.getAttribute('href') !== destUrl.href) visualTab.setAttribute('href', destUrl.href);

    // Project slot="visual" directly inside shared Shadow DOM .tablist (wrapper expandos don't trigger Lit).
    if (tg.shadowRoot) {
      const sr = tg.shadowRoot;
      const tablist = sr.querySelector('.tablist, [role="tablist"]');
      if (tablist) {
        let visualSlotWrap = tablist.querySelector<HTMLElement>(':scope > [data-rt-ui="visual-search-slot"]');
        if (!visualSlotWrap) {
          visualSlotWrap = make('span');
          visualSlotWrap.setAttribute('role', 'tab');
          visualSlotWrap.dataset.rtUi = 'visual-search-slot';
          visualSlotWrap.setAttribute('aria-selected', 'false');
          const slotEl = make('slot');
          slotEl.setAttribute('name', 'visual');
          visualSlotWrap.append(slotEl);
          const mediaWrap = tablist.querySelector('slot[name="media"]')?.closest('[role="tab"], span');
          if (mediaWrap && mediaWrap.parentElement === tablist) mediaWrap.after(visualSlotWrap);
          else tablist.append(visualSlotWrap);
        }

        let origMap = this.tabOriginals.get(tg);
        if (!origMap) {
          origMap = new Map();
          this.tabOriginals.set(tg, origMap);
        }
        for (const wrap of tablist.querySelectorAll(
          ':scope > [role="tab"]:not([data-rt-ui="visual-search-slot"])'
        )) {
          if (!origMap.has(wrap)) origMap.set(wrap, wrap.getAttribute('aria-selected'));
          if (active) {
            if (wrap.getAttribute('aria-selected') !== 'false') wrap.setAttribute('aria-selected', 'false');
          } else {
            const origSelected = origMap.get(wrap);
            if (origSelected == null) wrap.removeAttribute('aria-selected');
            else if (wrap.getAttribute('aria-selected') !== origSelected)
              wrap.setAttribute('aria-selected', origSelected);
          }
        }
        const targetAria = active ? 'true' : 'false';
        if (visualSlotWrap.getAttribute('aria-selected') !== targetAria) {
          visualSlotWrap.setAttribute('aria-selected', targetAria);
        }
      }

      if (this.tabShadowTarget !== sr) {
        this.tabShadowObserver?.disconnect();
        this.tabShadowTarget = sr;
        this.tabShadowObserver = new MutationObserver((records) => {
          if (this.dead || !this.enabled) return;
          const onlyOwnSlot = records.every((r) => {
            const nodes = [...r.addedNodes, ...r.removedNodes] as El[];
            return Boolean(
              (r.target as El)?.closest?.('[data-rt-ui="visual-search-slot"]') ||
                (nodes.length &&
                  nodes.every((n) => n.nodeType === 1 && n.dataset?.rtUi === 'visual-search-slot'))
            );
          });
          if (!onlyOwnSlot || !sr.querySelector('[data-rt-ui="visual-search-slot"]')) {
            this.schedule(true);
          }
        });
        this.tabShadowObserver.observe(sr, { childList: true, subtree: true });
      }
      this.tabShadowObserver?.takeRecords?.();
    }

    // Clean rt_visual params off native sibling tab anchors and manage native selection state reversibly.
    for (const tab of tg.querySelectorAll<HTMLElement>(
      ':scope > a[href]:not([data-rt-ui="visual-search-tab"])'
    )) {
      if (!this.nativeTabBackup.has(tab)) {
        this.nativeTabBackup.set(tab, {
          className: tab.className,
          ariaCurrent: tab.getAttribute('aria-current'),
          tabIndex: tab.tabIndex,
          selected: tab.hasAttribute('faceplate-tab-selected'),
          style: tab.getAttribute('style')
        });
      }
      const href = tab.getAttribute('href');
      try {
        const cleaned = env.Model.stripVisualParams(new URL(href as string, location.origin));
        const normalizedHref = cleaned.pathname + cleaned.search + cleaned.hash;
        if (href && href !== normalizedHref) {
          if (!this.nativeTabLinks.has(tab)) this.nativeTabLinks.set(tab, href);
          tab.setAttribute('href', normalizedHref);
        }
      } catch {}

      if (active) {
        for (const cls of NATIVE_TAB_SELECTED_CLS) tab.classList.remove(cls);
        tab.removeAttribute('aria-current');
        tab.removeAttribute('faceplate-tab-selected');
        tab.setAttribute('data-rt-visual-tab-muted', '');
        tab.tabIndex = -1;
      } else {
        tab.removeAttribute('data-rt-visual-tab-muted');
        const orig = this.nativeTabBackup.get(tab);
        if (orig) {
          tab.className = orig.className;
          if (orig.ariaCurrent == null) tab.removeAttribute('aria-current');
          else tab.setAttribute('aria-current', orig.ariaCurrent);
          tab.tabIndex = orig.tabIndex;
          tab.toggleAttribute('faceplate-tab-selected', orig.selected);
          if (orig.style == null) tab.removeAttribute('style');
          else if (tab.getAttribute('style') !== orig.style) tab.setAttribute('style', orig.style);
        }
      }
    }

    if (active) {
      for (const cls of NATIVE_TAB_SELECTED_CLS) visualTab.classList.add(cls);
      visualTab.setAttribute('faceplate-tab-selected', '');
      visualTab.setAttribute('aria-current', 'page');
      visualTab.tabIndex = 0;
      if (tg.shadowRoot && this.visualTabScrolled !== visualTab) {
        this.visualTabScrolled = visualTab;
        setTimeout(() => {
          if (this.dead || !tg.isConnected || this.visualTabScrolled !== visualTab) return;
          const srList = tg.shadowRoot?.querySelector?.('.tablist, [role="tablist"]');
          const slotWrap = srList?.querySelector?.('[data-rt-ui="visual-search-slot"]');
          if (srList && slotWrap && srList.scrollWidth > srList.clientWidth) {
            const lr = srList.getBoundingClientRect();
            const wr = slotWrap.getBoundingClientRect();
            const rightLimit = lr.right - 48;
            if (wr.right > rightLimit) {
              srList.scrollLeft += wr.right - rightLimit;
              srList.dispatchEvent(new Event('scroll'));
            }
          }
        }, 0);
      }
    } else {
      this.visualTabScrolled = null;
      for (const cls of NATIVE_TAB_SELECTED_CLS) visualTab.classList.remove(cls);
      visualTab.removeAttribute('faceplate-tab-selected');
      visualTab.removeAttribute('aria-current');
      visualTab.tabIndex = -1;
    }
  },

  handleVisualTabClick(this: VisualSearchController, event: MouseEvent, tab: HTMLElement) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const href = tab.getAttribute('href');
    if (!href) return;
    const curParams = new URLSearchParams(location.search);
    // Fast 0 ms swap when already on Reddit type=media with the same search scope/path.
    if (curParams.get('type') === 'media') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (curParams.get('rt_visual') !== '1') {
        history.pushState(history.state, '', href);
        this.handleRoute();
      }
    }
  },

  handleTabNavigationClick(this: VisualSearchController, event: MouseEvent, targetUrl: URL) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const destKey = urlKey(targetUrl.href);
    // If Reddit's hidden Media grid inside this <main> was rendered for this exact Media URL, reveal it in 0 ms!
    if (this.mountedMain && destKey === this.baseNativeUrl) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.savePark();
      this.unmountVisualHost();
      history.pushState(history.state, '', targetUrl.href);
      this.lastUrl = location.href;
      this.sync();
    } else {
      // Otherwise keep our Visual view mounted cleanly until Reddit finishes swapping <main> for the native tab!
      this.startDeparture();
    }
  },

  // ---- Entry Point 2: Header Search Bar Camera Trigger -----------------------------------------------------
  syncHeaderTriggers(this: VisualSearchController) {
    // visual-search-boot.js draws the lens at document_start (same frame as Reddit's bar); here it is switched on
    // and a click made before this script was ready is answered.
    const Lens = globalThis.RTVisualLens;
    if (Lens) {
      Lens.set(true);
      const pending = Lens.pending;
      Lens.pending = null;
      if (pending?.isConnected) this.openUploadUi(pending);
      return;
    }
    const styleBtn = (btn: HTMLElement, size: number) => {
      // Shadow roots isolate page CSS, so style directly on the slotted button (Contract Rule 11).
      btn.style.cssText = `display:inline-flex;align-items:center;justify-content:center;flex:none;width:${size}px;height:${size}px;padding:0;margin:0 4px 0 2px;border:0;border-radius:999px;background:transparent;color:var(--color-neutral-content-weak,#576f76);cursor:pointer;touch-action:manipulation;transition:background-color 120ms ease,color 120ms ease;`;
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
    };
    const makeTrigger = (size: number) => {
      const btn = make('button', 'rt-vs-header-btn');
      btn.type = 'button';
      btn.dataset.rtUi = 'visual-search-trigger';
      btn.setAttribute('aria-label', 'Search with an image');
      btn.title = 'Search with an image';
      styleBtn(btn, size);
      btn.append(lensIcon(size >= 40 ? 22 : 20));
      btn.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse') e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.openUploadUi(btn);
      });
      return btn;
    };
    const hosts = document.querySelectorAll('reddit-search-large, reddit-search-small, prominent-search');
    for (const host of hosts) {
      const root = host.shadowRoot || host;
      const field = root?.querySelector?.('faceplate-search-input[name="q"]');
      if (field) {
        if (
          field.closest?.('[data-rt-ui]') ||
          field.querySelector(':scope > [data-rt-ui="visual-search-trigger"]')
        )
          continue;
        const btn = makeTrigger(32);
        btn.slot = 'trailingContent';
        field.append(btn);
        continue;
      }
      // Phone Home: prominent-search is one big "Search Reddit" button (no input until it opens); the lens sits
      // inside its right end as a separate button.
      const fake = host.matches('prominent-search')
        ? host.querySelector(':scope > .relative > .prominent-search-button, .prominent-search-button')
        : null;
      const box = fake?.parentElement;
      if (!fake || !box || box.querySelector(':scope > [data-rt-ui="visual-search-trigger"]')) continue;
      const btn = makeTrigger(40);
      btn.style.position = 'absolute';
      btn.style.insetInlineEnd = '4px';
      btn.style.top = '50%';
      btn.style.transform = 'translateY(-50%)';
      btn.style.zIndex = '1';
      btn.style.margin = '0';
      box.append(btn);
    }
  },

  pushVisualUrl(this: VisualSearchController, nextUrl: URL) {
    const nextHref = nextUrl.pathname + nextUrl.search + nextUrl.hash;
    const curHref = location.pathname + location.search + location.hash;
    if (nextHref === curHref) return;
    this.savePark();
    try {
      history.pushState(history.state, '', nextHref);
    } catch {
      return;
    }
    this.lastUrl = location.href;
    const parsed = env.Model.parseVisualUrl(location.href);
    const main = this.mountedMain || document.querySelector('main');
    if (parsed?.active && main) {
      this.syncSearchTabGroup(parsed);
      this.mountFreshVisual(main, parsed, urlKey(location.href));
    } else {
      this.sync();
    }
  },

  replaceVisualUrl(this: VisualSearchController, nextUrl: URL) {
    const nextHref = nextUrl.pathname + nextUrl.search + nextUrl.hash;
    const curHref = location.pathname + location.search + location.hash;
    if (nextHref === curHref) return; // Contract Rule 8: never replaceState with unchanged URL.
    try {
      history.replaceState(history.state, '', nextHref);
    } catch {
      return;
    }
    this.lastUrl = location.href;
    const parsed = env.Model.parseVisualUrl(location.href);
    const main = this.mountedMain || document.querySelector('main');
    if (parsed?.active && main) {
      this.syncSearchTabGroup(parsed);
      this.mountFreshVisual(main, parsed, urlKey(location.href));
    } else {
      this.sync();
    }
  },

  navigateUrl(this: VisualSearchController, href: string) {
    try {
      sessionStorage.setItem(ENABLED_SESSION_KEY, '1');
    } catch {}
    const target = new URL(href as string, location.origin);
    const parsedCur = env.Model.parseVisualUrl(location.href);
    if (parsedCur && this.mountedMain) {
      this.syncSearchTabGroup(env.Model.parseVisualUrl(target.href));
    }
    // Pages that keep their own return position (a filtered feed) hear of the departure first.
    document.dispatchEvent(new CustomEvent('rt-leaving-page', { detail: { href: target.href } }));
    const a = make('a', '');
    a.href = target.href;
    a.hidden = true;
    a.dataset.rtUi = 'visual-nav-link';
    (document.body || document.documentElement).append(a);
    a.click();
    a.remove();
  },

  teardownSearchTabs(this: VisualSearchController) {
    this.tabShadowObserver?.disconnect();
    this.tabShadowObserver = null;
    this.tabShadowTarget = null;
    this.visualTabScrolled = null;
    const tg = document.querySelector('#search-results-page-tabgroup');
    if (!tg) return;
    tg.querySelectorAll(':scope > [data-rt-ui="visual-search-tab"]').forEach((el) => el.remove());
    tg.shadowRoot?.querySelectorAll?.('[data-rt-ui="visual-search-slot"]')?.forEach((el) => el.remove());
    const origWraps = this.tabOriginals.get(tg);
    if (origWraps) {
      for (const [wrap, origSelected] of origWraps) {
        if (!wrap.isConnected) continue;
        if (origSelected == null) wrap.removeAttribute('aria-selected');
        else wrap.setAttribute('aria-selected', origSelected);
      }
      this.tabOriginals.delete(tg);
    }
    for (const tab of tg.querySelectorAll<HTMLElement>(':scope > a[href]')) {
      tab.removeAttribute('data-rt-visual-tab-muted');
      const origHref = this.nativeTabLinks.get(tab);
      if (origHref) tab.setAttribute('href', origHref);
      const backup = this.nativeTabBackup.get(tab);
      if (backup) {
        tab.className = backup.className;
        if (backup.ariaCurrent == null) tab.removeAttribute('aria-current');
        else tab.setAttribute('aria-current', backup.ariaCurrent);
        if (backup.tabIndex != null) tab.tabIndex = backup.tabIndex;
        tab.toggleAttribute('faceplate-tab-selected', Boolean(backup.selected));
        if (backup.style == null) tab.removeAttribute('style');
        else tab.setAttribute('style', backup.style);
      }
    }
  },

  teardownHeaderTriggers(this: VisualSearchController) {
    globalThis.RTVisualLens?.set(false);
    for (const host of document.querySelectorAll(
      'reddit-search-large, reddit-search-small, prominent-search'
    )) {
      host.shadowRoot
        ?.querySelectorAll?.('[data-rt-ui="visual-search-trigger"]')
        ?.forEach((el) => el.remove());
      host.querySelectorAll?.('[data-rt-ui="visual-search-trigger"]')?.forEach((el) => el.remove());
    }
  },

  // ---- Entry Point 4: lens on Reddit's own media (separate opt-in) ---------------------------------------------
  // A lens button on image, gallery, video and GIF posts (top left of the media, where Reddit draws nothing). It
  // searches with that picture: the post's own image, or the thumbnail of a video or GIF. Blurred (NSFW / spoiler)
  // media gets none.
  syncMediaLenses(
    this: VisualSearchController,
    posts: Iterable<HTMLElement> = document.querySelectorAll<HTMLElement>('shreddit-post')
  ) {
    if (!this.mediaLensEnabled) return;
    const remove = [],
      add = [];
    for (const post of posts) {
      if (!post.isConnected) continue;
      const type = String(post.getAttribute('post-type') || '').toLowerCase();
      const slot = post.querySelector('[slot="post-media-container"]');
      const box = slot?.firstElementChild as HTMLElement | null | undefined;
      const existing = box?.querySelector?.(':scope > [data-rt-ui="visual-media-lens"]');
      const blurred = Boolean(post.querySelector('shreddit-blurred-container[blurred]'));
      const embedded = Boolean(slot?.querySelector('shreddit-embed'));
      if (!(SUPPORTED_POST_TYPES.has(type) || embedded) || !box || blurred) {
        if (existing) remove.push({ existing, box });
        continue;
      }
      if (existing) continue;
      const media = extractPostMedia(post);
      // Embeds always get one: a still the page doesn't have is read from the post's data on the Visual tab.
      if (!media.postId || !media.subreddit || !(media.fallbackImageUrl || media.embed)) continue;
      add.push({ box, post, position: getComputedStyle(box).position });
    }
    for (const { existing, box } of remove) {
      existing.remove();
      if (!box!.querySelector(':scope > .rt-vs-media-lens')) delete box!.dataset.rtLensHost;
    }
    for (const { box, post, position } of add) {
      if (position === 'static') box.dataset.rtLensHost = '';
      box.append(this.buildMediaLens(post));
    }
  },

  buildMediaLens(this: VisualSearchController, post: HTMLElement) {
    const btn = make('button', 'rt-vs-media-lens');
    btn.type = 'button';
    btn.dataset.rtUi = 'visual-media-lens';
    btn.title = 'Search with this image';
    btn.setAttribute('aria-label', 'Search with this image');
    btn.append(lensIcon(18));
    // Reddit opens the post on any click inside a card: keep the press and the click to ourselves.
    for (const type of ['pointerdown', 'mousedown', 'touchstart'])
      btn.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (
        globalThis.RTReverseSearch?.onLens?.() &&
        globalThis.RTReverseSearch.open(post, btn, { visual: true })
      )
        return;
      this.searchPostOnScreen(post, btn);
    });
    return btn;
  },

  teardownMediaLenses(this: VisualSearchController) {
    for (const btn of document.querySelectorAll('[data-rt-ui="visual-media-lens"]')) {
      const box = btn.parentElement;
      btn.remove();
      if (box && !box.querySelector(':scope > .rt-vs-media-lens')) delete box.dataset.rtLensHost;
    }
  }
};
