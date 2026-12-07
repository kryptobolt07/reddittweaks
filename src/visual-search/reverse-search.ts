import { watchDocumentChildren } from '../core/document-observer';
import type { SUPPORTED_POST_TYPES } from './controller/constants';
import type { VisualSearchController } from './controller/controller';
import type { lensIcon } from './controller/helpers';
import type { holdFrame, mergeSnap, releaseHold, snapshotPost } from './controller/post-snapshot';
import type { PlaybackSnapshot, ReverseProvider, ReverseSitesApi } from './controller/types';
import type { captureFrame, CapturedFrame, embedFrame, playedVideo, withFrame } from './frame-capture';
import type { extractPostMedia, postStill } from './post-stills';

type VisualPostTools = {
  SUPPORTED_POST_TYPES: typeof SUPPORTED_POST_TYPES;
  lensIcon: typeof lensIcon;
  extractPostMedia: typeof extractPostMedia;
  postStill: typeof postStill;
  captureFrame: typeof captureFrame;
  embedFrame: typeof embedFrame;
  playedVideo: typeof playedVideo;
  withFrame: typeof withFrame;
  holdFrame: typeof holdFrame;
  mergeSnap: typeof mergeSnap;
  releaseHold: typeof releaseHold;
  snapshotPost: typeof snapshotPost;
};

type ReverseSiteTools = Omit<ReverseSitesApi, 'PROVIDERS'> & {
  PROVIDERS: (ReverseProvider & { url(image: string): string })[];
  siteUrl(key: string, image: string): string;
};

interface SearchChoice {
  label: string;
  name?: string;
  lens?: 'frame' | 'lens';
  site?: string;
  copy?: boolean;
  run(): void | Promise<void>;
}

interface OpenOptions {
  at?: DOMRect | null;
  visual?: boolean;
  placed?: boolean;
}

interface ControllerOptions {
  observe?: boolean;
  openTab?: (url: string) => void;
  send?: (message: Record<string, unknown>) => Promise<unknown>;
}

declare global {
  var RTReverseSearchStyles: string | undefined;
  var __rtReverseSearchTest: boolean | undefined;
}

/* Reverse image search: a post's picture on Google Lens, Bing, Yandex, TinEye and others, from the post's ⋯ menu and the
   lens on its media. Off unless turned on. Nothing is sent anywhere until a site is picked; that opens it in a new tab
   with the address of the picture, which the site then reads from Reddit itself. */
(() => {
  'use strict';
  if (globalThis.RTReverseSearch || window.top !== window) return;

  const Visual = globalThis.RTVisualSearch as VisualPostTools;
  const Filters = globalThis.RTFeedFilters;
  const Sheet = globalThis.RTFeedSheet;
  const MenuDOM = globalThis.RTPostMenuDOM;
  if (!Visual) return;

  const { PROVIDERS, publicImage, siteUrl } = globalThis.RTReverseSites as ReverseSiteTools;
  const STYLE_ID = 'rt-reverse-search';
  function adoptCss(doc: Document, id: string, cssText: string) {
    if (globalThis.RTCore?.adoptStyles) return globalThis.RTCore.adoptStyles(doc, id, cssText);
    let el = doc?.querySelector?.(`style[data-rt-sheet="${id}"]`);
    if (!cssText) {
      el?.remove();
      return null;
    }
    if (!el && doc?.createElement) {
      el = doc.createElement('style');
      el.setAttribute('data-rt-sheet', id);
      (doc.head || doc.documentElement)?.append(el);
    }
    if (el) el.textContent = cssText;
    return el || null;
  }
  const MENU_ROW_CLS =
    'flex justify-between relative px-md gap-xs text-secondary-plain hover:text-secondary-plain-hover active:bg-interactive-pressed hover:bg-neutral-background-hover hover:no-underline cursor-pointer py-2xs -outline-offset-1';

  const isPhone = () => Boolean(globalThis.matchMedia?.('(max-width: 767.98px)')?.matches);
  const make = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, cls?: string, text?: string) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  const icon = (name: string, size: number) => Filters?.svgIcon?.(name, size) || null;

  const providersFor = (settings?: Partial<RTSettings>) =>
    PROVIDERS.filter((p) => (typeof settings?.[p.setting] === 'boolean' ? settings![p.setting] : p.on));

  // The site's own icon, from the extension's copy: showing the list must not tell any site about it.
  function siteIcon(key: string) {
    const src = globalThis.RTSearchIcons?.[key];
    if (!src) return icon('search', 20);
    const img = make('img', 'rt-reverse-icon');
    img.src = src;
    img.alt = '';
    img.width = img.height = 20;
    return img;
  }

  class ReverseSearchController {
    declare send: NonNullable<ControllerOptions['send']>;
    declare openTab: NonNullable<ControllerOptions['openTab']>;
    declare enabled: boolean;
    declare stylesAdopted: boolean;
    declare inMenu: boolean;
    declare onLens: boolean;
    declare lens: boolean;
    declare configured: boolean;
    declare settings: Partial<RTSettings>;
    declare popup: { anchor: HTMLElement; menu: HTMLElement; undo: () => void } | null;
    declare sheet: { close: () => void } | null;
    declare frame: number;
    declare onMenu: (event: Event) => void;
    declare observe: boolean;
    declare watchingMenu: boolean;
    declare watchingLens: boolean;
    declare watchingRoute: boolean;
    declare dirtyPosts: Set<Element>;
    declare onRoute: () => void;
    declare stopLensObservation: (() => void) | null | undefined;
    declare fullScan: boolean | undefined;
    declare menuTimer: number | undefined;

    constructor({
      observe = true,
      openTab = (url) => {
        window.open(url, '_blank', 'noopener,noreferrer');
      },
      send = (message) => {
        const runtime = (globalThis.browser || globalThis.chrome)?.runtime;
        try {
          return Promise.resolve(runtime!.sendMessage({ scope: 'rt-visual-search', ...message })).catch(
            () => ({ ok: false })
          );
        } catch {
          return Promise.resolve({ ok: false });
        }
      }
    }: ControllerOptions = {}) {
      this.send = send;
      this.enabled = false;
      this.stylesAdopted = false;
      this.inMenu = false;
      this.onLens = false;
      this.lens = false;
      this.configured = false;
      this.settings = {};
      this.openTab = openTab;
      this.popup = null;
      this.sheet = null;
      this.frame = 0;
      this.onMenu = (event) => this.handleMenu(event);
      this.observe = observe;
      this.watchingMenu = this.watchingLens = this.watchingRoute = false;
      this.dirtyPosts = new Set();
      this.onRoute = () => {
        if (this.lens) this.schedule();
      };
    }

    watch(menu: boolean, lens: boolean) {
      if (!this.observe) return;
      if (menu !== this.watchingMenu) {
        this.watchingMenu = menu;
        for (const type of ['pointerdown', 'keydown']) {
          if (menu) document.addEventListener(type, this.onMenu, true);
          else document.removeEventListener(type, this.onMenu, true);
        }
        if (!menu) clearTimeout(this.menuTimer);
      }
      if (lens !== this.watchingRoute) {
        this.watchingRoute = lens;
        if (this.watchingRoute) {
          window.addEventListener('popstate', this.onRoute);
          document.addEventListener('reddit:route', this.onRoute);
        } else {
          window.removeEventListener('popstate', this.onRoute);
          document.removeEventListener('reddit:route', this.onRoute);
        }
      }
      if (lens === this.watchingLens) return;
      this.watchingLens = lens;
      if (!lens) {
        this.stopLensObservation?.();
        this.stopLensObservation = null;
        return;
      }
      this.stopLensObservation = watchDocumentChildren(
        (records) => {
          for (const record of records) {
            if (record.type === 'attributes') this.addLensCandidates(record.target);
            else for (const node of record.addedNodes) this.addLensCandidates(node);
          }
        },
        ['blurred', 'post-type']
      );
    }

    addLensCandidates(node: Node) {
      if (node.nodeType !== 1 || (node as Element).closest('[data-rt-ui="reverse-lens"]')) return;
      const post = (node as Element).closest('shreddit-post');
      if (post) this.schedule(post);
      for (const child of (node as Element).querySelectorAll('shreddit-post')) this.schedule(child);
    }

    syncStyles(active: boolean) {
      const on = Boolean(active);
      const css = globalThis.RTReverseSearchStyles || '';
      if (on && !css) return;
      if (this.stylesAdopted === on) return;
      this.stylesAdopted = on;
      adoptCss(document, STYLE_ID, on ? css : '');
    }

    configure(settings?: Partial<RTSettings> | null) {
      const prevInMenu = this.inMenu;
      const prevOnLens = this.onLens;
      const prevLens = this.lens;
      const first = !this.configured;
      this.configured = true;
      this.settings = settings || {};
      this.enabled = this.settings.reverseImageSearch === true && providersFor(this.settings).length > 0;
      this.syncStyles(this.enabled);
      // Where the list opens from: the ⋯ menu, the lens, or both.
      const entry = ['menu', 'lens'].includes(this.settings.reverseEntry!)
        ? this.settings.reverseEntry
        : 'both';
      this.inMenu = this.enabled && entry !== 'lens';
      this.onLens = this.enabled && entry !== 'menu';
      // Visual search draws the same lens; only one of the two does.
      this.lens =
        this.onLens &&
        !(this.settings.visualSearch === true && this.settings.visualSearchMediaButton === true);
      if (!this.enabled || (prevInMenu && !this.inMenu) || (prevOnLens && !this.onLens)) this.close(false);
      if (!this.inMenu)
        for (const item of document.querySelectorAll('[data-rt-ui="reverse-menu-action"]')) {
          const slot = item.closest('[slot="devvit-context-actions"]');
          item.remove();
          if (slot) MenuDOM?.reconcile?.(slot);
        }
      this.watch(this.inMenu, this.lens);
      if (this.lens) {
        if (!prevLens) this.schedule();
      } else {
        if (this.frame) cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.fullScan = false;
        this.dirtyPosts.clear();
        for (const btn of document.querySelectorAll('[data-rt-ui="reverse-lens"]')) {
          const box = btn.parentElement;
          btn.remove();
          if (box && !box.querySelector(':scope > .rt-vs-media-lens')) delete box.dataset.rtLensHost;
        }
      }
      if (first || this.inMenu !== prevInMenu) {
        (globalThis.RTVisualSearchInstance as VisualSearchController | undefined)?.syncPostMenus?.();
      }
    }

    schedule(post?: Element) {
      if (!post || this.dirtyPosts.size >= 256) {
        this.fullScan = true;
        this.dirtyPosts.clear();
      } else if (!this.fullScan) this.dirtyPosts.add(post);
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        const candidates = this.fullScan ? undefined : [...this.dirtyPosts];
        this.fullScan = false;
        this.dirtyPosts.clear();
        if (this.lens) this.syncLenses(candidates);
      });
    }

    destroy() {
      this.configure({});
    }

    usable(post: Element) {
      const type = String(post.getAttribute('post-type') || '').toLowerCase();
      const slot = post.querySelector('[slot="post-media-container"]');
      return (
        (Visual.SUPPORTED_POST_TYPES.has(type) || Boolean(slot?.querySelector('shreddit-embed'))) &&
        !post.querySelector('shreddit-blurred-container[blurred]')
      );
    }

    syncLenses(posts: Iterable<Element> = document.querySelectorAll('shreddit-post')) {
      for (const post of posts) {
        if (!post.isConnected) continue;
        const box = post.querySelector('[slot="post-media-container"]')?.firstElementChild as
          | HTMLElement
          | null
          | undefined;
        const existing = post.querySelector('[data-rt-ui="reverse-lens"]');
        if (!box || !this.usable(post)) {
          if (existing) {
            const parent = existing.parentElement;
            existing.remove();
            if (parent && !parent.querySelector(':scope > .rt-vs-media-lens'))
              delete parent.dataset.rtLensHost;
          }
          continue;
        }
        if (existing) continue;
        const media = Visual.extractPostMedia(post);
        if (!media.postId || !(media.fallbackImageUrl || media.embed)) continue;
        if (getComputedStyle(box).position === 'static') box.dataset.rtLensHost = '';
        const btn = make('button', 'rt-vs-media-lens');
        btn.type = 'button';
        btn.dataset.rtUi = 'reverse-lens';
        btn.title = 'Search with this image';
        btn.setAttribute('aria-label', 'Search with this image');
        btn.append(Visual.lensIcon(18));
        for (const kind of ['pointerdown', 'mousedown', 'touchstart'])
          btn.addEventListener(kind, (e) => e.stopPropagation(), { passive: true });
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.open(post, btn);
        });
        box.append(btn);
      }
    }

    handleMenu(event: Event) {
      if (
        !this.inMenu ||
        (event.type === 'keydown' &&
          (event as KeyboardEvent).key !== 'Enter' &&
          (event as KeyboardEvent).key !== ' ')
      )
        return;
      const menu = (event.composedPath?.() || []).find(
        (node): node is HTMLElement => (node as HTMLElement)?.tagName === 'SHREDDIT-POST-OVERFLOW-MENU'
      );
      const post =
        menu &&
        (menu.closest('shreddit-post') ||
          document.querySelector(`shreddit-post[id="${menu.getAttribute('post-id') || ''}"]`));
      if (!post || !this.usable(post)) return;
      const inject = () => {
        if (!this.inMenu || !menu!.isConnected || !post.isConnected) return;
        const portal = document.querySelector('#post-overflow-menu-bottom-sheet') || menu;
        if (MenuDOM?.holds?.(menu, '[data-rt-ui="reverse-menu-action"]') && portal === menu) return;
        let slot = portal.querySelector('[slot="devvit-context-actions"]');
        if (!slot) {
          slot = make('div');
          slot.setAttribute('slot', 'devvit-context-actions');
          portal.append(slot);
        }
        // On phones every post shares one sheet: a row left from another post would search that post's picture.
        for (const item of slot.querySelectorAll<HTMLElement>('[data-rt-ui="reverse-menu-action"]'))
          if (item.dataset.rtReversePost !== post.id) item.remove();
        if (slot.querySelector('[data-rt-ui="reverse-menu-action"]')) return;
        slot.append(this.menuItem(post, menu!));
        MenuDOM?.reconcile?.(slot);
      };
      inject();
      clearTimeout(this.menuTimer);
      this.menuTimer = setTimeout(() => {
        this.menuTimer = 0;
        inject();
      }, 120);
    }

    menuItem(post: Element, menu: HTMLElement) {
      const li = make('li', 'relative list-none mt-0');
      li.setAttribute('role', 'presentation');
      li.dataset.rtMenuAction = 'reverse-search';
      li.dataset.rtUi = 'reverse-menu-action';
      li.dataset.rtReversePost = post.id;
      const row = make('div', MENU_ROW_CLS);
      row.setAttribute('role', 'menuitem');
      row.tabIndex = -1;
      row.style.paddingInlineEnd = '16px';
      const lead = make('span', 'flex items-center gap-xs min-w-0 shrink');
      const box = make('span', 'flex shrink-0 items-center justify-center h-xl w-xl text-20 leading-4');
      box.append(MenuDOM?.glyph?.('search-image') || Visual.lensIcon(20));
      const text = make('span', 'flex items-center min-w-0 shrink py-[0.375rem]');
      text.append(make('span', 'text-body-2', 'Search image with…'));
      lead.append(box, text);
      row.append(lead);
      li.append(row);
      const run = (event: Event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        // The menu closes with this press; the choice opens where the ⋯ button is.
        MenuDOM?.closeSubmenu?.(false);
        // After this press is over: during it, Reddit's menu would take the closing press for part of it and stay.
        const at = globalThis.RTPostMenuDOM?.panelRect?.(menu);
        setTimeout(() => {
          this.closePostMenu(menu);
          this.open(post, menu, { at });
        }, 0);
      };
      row.addEventListener('click', run, true);
      row.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Enter' || e.key === ' ') run(e);
        },
        true
      );
      return li;
    }

    // Reddit's own menu, closed as its button closes it; on phones, its sheet.
    closePostMenu(menu: HTMLElement) {
      const button = [menu, menu.shadowRoot]
        .map((root) => root?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]'))
        .find(Boolean);
      const sheet = document.querySelector('#post-overflow-menu-bottom-sheet');
      if (button) button.click();
      else if (sheet) {
        sheet.querySelector<HTMLButtonElement>('button[aria-label^="Close" i]')?.click();
      }
    }

    // What this post's picture can be searched with. The frame is the one on screen now, not when the row is pressed.
    choices(
      post: Element,
      { visual = false, held = null }: OpenOptions & { held?: PlaybackSnapshot | null } = {}
    ) {
      const media = Visual.extractPostMedia(post),
        instance = globalThis.RTVisualSearchInstance as VisualSearchController | undefined;
      const snap = held || Visual.snapshotPost?.(post) || null;
      // A video Reddit plays itself, or an embedded player whose frame the extension can ask for.
      const played = Boolean(snap?.played);
      const canFrame = played && Boolean(Visual.playedVideo(post) || Visual.embedFrame?.(post));
      let resolvedFrame: CapturedFrame | null = null;
      const frame = canFrame ? Visual.captureFrame(post).then((found) => (resolvedFrame = found)) : null;
      const still = media.fallbackImageUrl
        ? Promise.resolve(media.fallbackImageUrl)
        : Visual.postStill(media.postId);
      const canCopy =
        canFrame &&
        globalThis.ClipboardItem &&
        (navigator.clipboard as Partial<Clipboard> | undefined)?.write &&
        this.settings.reverseCopyFrame !== 'off';
      const snapWith = (found: CapturedFrame | null) =>
        Visual.mergeSnap ? Visual.mergeSnap(snap, found) : snap;
      const list: SearchChoice[] = [];
      if (instance?.enabled && (visual || this.settings.visualSearch === true)) {
        // The frame's mark is Copy frame's with Visual search's viewfinder and lens on it; the thumbnail keeps the plain lens. Their full
        // names say which to screen readers and on hover.
        if (canFrame)
          list.push({
            label: 'Visual search',
            name: 'Visual search: this frame',
            lens: 'frame',
            run: async () => {
              const at = location.href,
                found = await frame;
              if (!found?.url) this.say('This frame could not be read, so its thumbnail is searched.');
              if (location.href === at)
                instance.searchFromPost(Visual.withFrame(media, found), post, snapWith(found));
            }
          });
        list.push({
          label: canFrame ? 'Thumbnail' : 'Visual search',
          name: canFrame ? 'Visual search: thumbnail' : '',
          lens: 'lens',
          run: () => instance.searchFromPost(media, post, snapWith(resolvedFrame))
        });
      }
      for (const provider of providersFor(this.settings)) {
        list.push({
          label: provider.name,
          site: provider.key,
          run: async () => {
            const go = (value: string) => {
              const url = publicImage(value);
              if (url) this.openTab(provider.url(url));
              else this.fail();
            };
            // In the press itself when the picture is known, so no browser takes the tab for a pop-up.
            if (media.fallbackImageUrl) go(media.fallbackImageUrl);
            else still.then(go, () => this.fail());
          }
        });
      }
      if (canCopy) {
        list.push({
          label: 'Copy frame',
          copy: true,
          run: async () => {
            // Start the write in the click. An embed reply or the PNG encoder can outlast the browser's activation.
            const png = frame!.then((found) => {
              if (!found?.url) throw Error('No frame');
              return toPng(found.url);
            });
            // The browser can deny the write before it consumes the image promise.
            png.catch(() => {});
            try {
              await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
              this.say('Frame copied.');
            } catch {
              this.say('This frame could not be copied.');
            }
          }
        });
      }
      // A frame has no address of its own, so the sites get the thumbnail; the popup says so, not the list.
      return { list, title: played ? 'Search this video' : 'Search this image' };
    }

    // Returns false when reverse search is off, so the lens goes on to Visual search by itself.
    open(post: Element, anchor: HTMLElement, options: OpenOptions = {}) {
      if (!this.enabled || !post?.isConnected) return false;
      if (this.popup?.anchor === anchor) {
        this.close(true);
        return true;
      }
      this.close(false);
      // A played video stops on the frame the list is for, and stays exposed while the list is open.
      const held = Visual.holdFrame?.(post, { keepMenuOpen: true }) || null;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        if (held) Visual.releaseHold?.(post);
      };
      const { list, title } = this.choices(post, { ...options, held });
      const lead = (item: SearchChoice) =>
        item.site
          ? siteIcon(item.site)
          : item.lens
            ? Visual.lensIcon(20, item.lens)
            : icon(item.copy ? 'collection' : 'search', 20);
      const href = location.href;
      const gone = () => this.close(false);
      const unsubscribe = globalThis.RTCore?.routes?.subscribe((detail) => {
        if (detail.href !== href || detail.navType === 'traverse' || detail.navType === 'pageshow') gone();
      });
      if (!unsubscribe) {
        window.addEventListener('popstate', gone);
        document.addEventListener('reddit:route', gone);
      }
      const cleanupRoute = () => {
        if (unsubscribe) unsubscribe();
        else {
          window.removeEventListener('popstate', gone);
          document.removeEventListener('reddit:route', gone);
        }
      };
      if (isPhone() && Sheet) {
        let handle: RTFeedSheetHandle | null = null;
        const cleanup = () => {
          cleanupRoute();
          if (this.sheet === entry) this.sheet = null;
          release();
        };
        const entry = {
          close: () => {
            const h = handle;
            handle = null;
            if (h?.close) h.close();
            else Sheet.close?.();
            cleanup();
          }
        };
        this.sheet = entry;
        handle = Sheet.open({
          title,
          returnFocus: anchor,
          onClose: cleanup,
          build: (body, ui) => {
            for (const item of list) {
              const el = ui.row({ label: item.label, icon: lead(item), onSelect: item.run });
              if (item.name) el?.setAttribute?.('aria-label', item.name);
            }
          }
        });
        return true;
      }
      const menu = make('div', 'rt-inline-menu rt-reverse-menu');
      menu.dataset.rtUi = 'reverse-menu';
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', title);
      const ul = make('ul', 'rt-inline-menu-list');
      ul.setAttribute('role', 'presentation');
      for (const item of list) {
        const li = make('li', 'rt-inline-menu-item');
        li.setAttribute('role', 'menuitem');
        li.tabIndex = -1;
        if (item.name) {
          li.setAttribute('aria-label', item.name);
          li.title = item.name;
        }
        const left = make('span', 'rt-reverse-lead');
        const glyph = lead(item);
        if (glyph) left.append(glyph);
        left.append(make('span', 'rt-inline-menu-label', item.label));
        li.append(left);
        const run = (event: Event) => {
          event.preventDefault();
          event.stopPropagation();
          this.close(false);
          item.run();
        };
        li.addEventListener('click', run);
        li.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') run(e);
        });
        ul.append(li);
      }
      menu.append(ul);
      document.body.append(menu);
      const place = () => {
        if (!anchor.isConnected || !post.isConnected) {
          this.close(false);
          return;
        }
        const w = menu.offsetWidth || 240,
          h = Math.min(menu.offsetHeight || 240, innerHeight - 16);
        // Opened from Reddit's menu: where that menu stood, as a submenu replacing it.
        if (options.at && globalThis.RTPostMenuDOM?.placeAt) {
          globalThis.RTPostMenuDOM.placeAt(menu, options.at, w, h);
          options.at = null;
          options.placed = true;
          return;
        }
        // Reddit's menu closes as the page scrolls; so does the list standing in its place.
        if (options.placed) {
          this.close(false);
          return;
        }
        let box = anchor.getBoundingClientRect();
        if (!box.width) box = post.getBoundingClientRect();
        menu.style.left = Math.max(8, Math.min(box.left, innerWidth - w - 8)) + 'px';
        menu.style.top =
          (box.bottom + 4 + h <= innerHeight - 8 ? box.bottom + 4 : Math.max(8, box.top - h - 4)) + 'px';
      };
      const rows = [...ul.children] as HTMLElement[];
      const outside = (event: Event) => {
        const path = event.composedPath?.() || [];
        if (path.includes(menu)) return;
        // ⋯ pressed again: the list closes, and Reddit's menu does not open in its place.
        if (anchor.localName === 'shreddit-post-overflow-menu' && path.includes(anchor)) {
          globalThis.RTPostMenuDOM?.swallowPress?.(event, anchor);
          this.close(false);
          return;
        }
        if (!path.includes(anchor)) this.close(false);
      };
      const keys = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          this.close(true);
          return;
        }
        const step = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[event.key];
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        rows[(rows.indexOf(document.activeElement as HTMLElement) + step + rows.length) % rows.length]?.focus(
          {
            preventScroll: true
          }
        );
      };
      document.addEventListener('pointerdown', outside, true);
      menu.addEventListener('keydown', keys);
      window.addEventListener('scroll', place, { passive: true, capture: true });
      window.addEventListener('resize', place);
      this.popup = {
        anchor,
        menu,
        undo: () => {
          document.removeEventListener('pointerdown', outside, true);
          window.removeEventListener('scroll', place, { capture: true });
          window.removeEventListener('resize', place);
          cleanupRoute();
          release();
        }
      };
      place();
      rows[0]?.focus({ preventScroll: true });
      return true;
    }

    close(restore: boolean) {
      const sheet = this.sheet;
      if (sheet) {
        this.sheet = null;
        sheet.close();
      }
      const popup = this.popup;
      if (!popup) return;
      this.popup = null;
      popup.undo();
      popup.menu.remove();
      if (restore && popup.anchor.isConnected) popup.anchor.focus?.({ preventScroll: true });
    }

    fail() {
      this.say('This post’s picture could not be read.');
    }

    say(text: string, ms = 4000) {
      document.querySelector('[data-rt-ui="reverse-toast"]')?.remove();
      const toast = make('div', 'rt-mute-toast');
      toast.dataset.rtUi = 'reverse-toast';
      toast.setAttribute('role', 'status');
      toast.append(make('span', '', text));
      (document.body || document.documentElement).append(toast);
      setTimeout(() => toast.remove(), ms);
    }
  }

  // Browsers copy pictures as PNG only.
  function toPng(url: string) {
    return new Promise<Blob>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        try {
          canvas.getContext('2d')!.drawImage(img, 0, 0);
          canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('No image'))), 'image/png');
        } catch (error) {
          reject(error);
        }
      };
      img.onerror = () => reject(Error('No image'));
      img.src = url;
    });
  }

  let controller: ReverseSearchController | null = null;
  // active: the list has the ⋯ row, so Visual search's own steps aside. onLens: a lens press opens the list.
  const api = {
    active: () => Boolean(controller?.inMenu),
    onLens: () => Boolean(controller?.onLens),
    PROVIDERS,
    publicImage,
    providersFor,
    ReverseSearchController,
    open: (...args: Parameters<ReverseSearchController['open']>) => controller?.open(...args) ?? false
  };
  globalThis.RTReverseSearch = Object.freeze(api);
  if (globalThis.__rtReverseSearchTest) return;
  controller = new ReverseSearchController();
  globalThis.RTCore?.settings?.subscribe((settings) => controller!.configure(settings));
})();
