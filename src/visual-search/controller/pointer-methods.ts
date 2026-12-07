import type { VisualSearchController } from './controller';
import type { VisualItem } from './types';

type El = HTMLElement | null;
import { nativeMediaItem } from '../native-media';
import {
  AUTO_PREVIEW_MS,
  DWELL_PREVIEW_MS,
  HOLD_PREVIEW_MS,
  HOLD_RING_MS,
  HOVER_PREVIEW_MS,
  PREVIEW_TILE
} from './constants';
import { env } from './env';
import { canHover, reducedMotion, urlKey } from './helpers';

export const pointerMethods = {
  handlePointerOver(this: VisualSearchController, event: PointerEvent) {
    if (
      !this.enabled ||
      (!this.host?.isConnected && !this.nativePosterPreviews) ||
      this.lightbox ||
      event.pointerType !== 'mouse' ||
      event.buttons
    )
      return;
    const wrap = (event.target as El)?.closest?.('[data-rt-ui="visual-search"] .rt-vs-media-wrap');
    const media =
      wrap?.querySelector?.<HTMLElement>(PREVIEW_TILE) ||
      (event.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-rt-native-video]');
    if (!media || this.hoveredPreview?.media === media || this.previewMode(media, true) !== 'hover') return;
    this.startPreview(media, { delay: HOVER_PREVIEW_MS });
    if (this.hoveredPreview?.media === media) this.hoveredPreview!.mouse = true;
  },

  handlePointerOut(this: VisualSearchController, event: PointerEvent) {
    const cur = this.hoveredPreview;
    if (!cur?.mouse || cur.manual || event.pointerType !== 'mouse') return;
    const wrap = cur.media.closest('.rt-vs-tile, ' + env.NATIVE_MEDIA_TILE) || cur.media;
    if (
      wrap.contains(event.target as Node | null) &&
      !((event.relatedTarget as Node | null)?.nodeType && wrap.contains(event.relatedTarget as Node | null))
    )
      this.stopVideoPreview();
  },

  // Touch and Autoplay: once scrolling pauses, the clip at least 60 % on screen and nearest the middle plays; a playing
  // clip keeps going while it stays at least half visible (the same rule as Reddit feeds in video-control.js).
  watchPreviewCandidates(this: VisualSearchController, root?: HTMLElement | null) {
    if (this.candidateRoot === root) return;
    this.previewVisibility?.disconnect();
    this.previewVisibility = null;
    this.candidateRoot = root;
    this.previewCandidates.clear();
    if (!root || typeof IntersectionObserver !== 'function') return;

    const observer = new IntersectionObserver((entries) => {
      if (this.previewVisibility !== observer) return;
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting && root.contains(target) && target.matches(PREVIEW_TILE))
          this.previewCandidates.add(target as HTMLElement);
        else this.previewCandidates.delete(target as HTMLElement);
      }
    });
    this.previewVisibility = observer;
    for (const media of root.querySelectorAll(PREVIEW_TILE)) observer.observe(media);
  },

  settlePreviews(this: VisualSearchController) {
    clearTimeout(this.settleTimer);
    this.settleTimer = 0;
    const root = this.enabled && !this.lightbox ? this.previewRoot() : null;
    if (!root) {
      this.watchPreviewCandidates(null);
      return;
    }
    const hover = canHover(),
      reduce = reducedMotion();
    const native = root !== this.host;
    const modes = ['gif', 'video'].map((kind) => this.previewModeFor(kind, native, false, hover, reduce));
    const auto = modes.includes('auto'),
      stop = modes.includes('stop');
    const wait = auto ? AUTO_PREVIEW_MS : stop ? DWELL_PREVIEW_MS : 0;
    this.watchPreviewCandidates(wait ? root : null);
    if (!wait) return;
    this.settleTimer = setTimeout(() => {
      this.settleTimer = 0;
      if (this.pickInView({ allowStop: !auto }) || !auto || !stop) return;
      this.settleTimer = setTimeout(() => {
        this.settleTimer = 0;
        this.pickInView();
      }, DWELL_PREVIEW_MS - AUTO_PREVIEW_MS);
    }, wait);
  },

  pickInView(this: VisualSearchController, { allowStop = true } = {}) {
    if (this.dead || !this.enabled || document.visibilityState === 'hidden' || this.lightbox) return;
    const root = this.previewRoot();
    if (!root) return;
    const height = window.innerHeight || 800;
    const visible = (r: DOMRect) =>
      r.height ? Math.max(0, Math.min(r.bottom, height) - Math.max(r.top, 0)) / r.height : 0;
    const hover = canHover(),
      reduce = reducedMotion();
    const modeOf = (media: HTMLElement) => this.previewMode(media, false, hover, reduce);
    const cur = this.hoveredPreview;
    if (
      cur?.media.isConnected &&
      (cur.manual || cur.mouse || ['auto', 'stop'].includes(modeOf(cur.media))) &&
      visible(cur.media.getBoundingClientRect()) >= 0.5
    )
      return true;
    let best: HTMLElement | null = null,
      distance = Infinity;
    const candidates =
      this.previewVisibility && this.candidateRoot === root
        ? this.previewCandidates
        : root.querySelectorAll<HTMLElement>(PREVIEW_TILE);
    for (const media of candidates) {
      const mode = modeOf(media);
      if (mode !== 'auto' && !(mode === 'stop' && allowStop)) continue;
      const r = media.getBoundingClientRect();
      if (visible(r) < 0.6) continue;
      const d = Math.abs(r.top + r.height / 2 - height / 2);
      if (d < distance || (d === distance && media.compareDocumentPosition(best!) & 4)) {
        best = media;
        distance = d;
      }
    }
    if (best) this.startPreview(best);
    else if (cur && !cur.manual && modeOf(cur.media) !== 'hover') this.stopVideoPreview();
    return Boolean(best);
  },

  handlePointerDown(this: VisualSearchController, event: PointerEvent) {
    if (!this.enabled) return;
    const path = (event.composedPath?.() || []) as HTMLElement[];
    if (this.host?.isConnected) {
      // If user clicks outside open desktop menus, close them cleanly.
      if (
        this.openDropdown &&
        !path.includes(this.openDropdown.menu) &&
        !path.includes(this.openDropdown.trigger)
      ) {
        this.closeDropdown();
      }
      if (
        this.uploadPopover &&
        !path.includes(this.uploadPopover.panel) &&
        !path.includes(this.uploadPopover.anchor!)
      ) {
        this.closeUploadPopover();
      }
    }
    if ((event.pointerType === 'touch' || event.pointerType === 'pen') && this.previewRoot())
      this.startHold(event, path);
  },

  // Hold to activate preview (touch): after a brief hold threshold, shows the loading ring and preloads the clip in
  // parallel; once the hold completes, playback latches on and continues after lifting the finger. Holding a clip
  // that is already playing stops it. Moving the finger first (a scroll) or lifting early cancels cleanly.
  startHold(this: VisualSearchController, event: PointerEvent, path: HTMLElement[]) {
    this.endHold(false);
    if (event.button > 0 || event.isPrimary === false) return;
    const media = path.find((node) => node?.matches?.(PREVIEW_TILE));
    if (
      !media ||
      !this.previewRoot()?.contains(media) ||
      path.some((node) => node?.matches?.('.rt-vs-overlay-actions, .rt-vs-more-btn'))
    )
      return;
    const wasPlaying = this.hoveredPreview?.media === media && !this.hoveredPreview.preload;
    const hold = {
      media,
      x: event.clientX,
      y: event.clientY,
      engaged: false,
      wasPlaying,
      preloading: false,
      ringTimer: 0,
      timer: 0
    };
    if (!wasPlaying) {
      hold.ringTimer = setTimeout(() => {
        if (this.hold !== hold || this.dead || !media.isConnected) return;
        hold.preloading = true;
        this.startPreview(media, { manual: true, preload: true });
      }, HOLD_RING_MS);
    }
    hold.timer = setTimeout(() => {
      if (this.hold !== hold || this.dead || !media.isConnected) return;
      hold.engaged = true;
      media.dataset.held = 'true';
      if (hold.wasPlaying) this.stopVideoPreview();
      else this.startPreview(media, { manual: true });
    }, HOLD_PREVIEW_MS);
    this.hold = hold;
  },

  endHold(this: VisualSearchController, released: boolean) {
    const hold = this.hold;
    if (!hold) return;
    this.hold = null;
    clearTimeout(hold.ringTimer);
    clearTimeout(hold.timer);
    if (!hold.engaged) {
      if (hold.preloading && this.hoveredPreview?.media === hold.media && this.hoveredPreview.preload) {
        this.stopVideoPreview();
      }
      return;
    }
    delete hold.media.dataset.held;
    // The lift that ends a hold is not a tap on the result.
    if (released) {
      this.suppressClickUntil = performance.now() + 500;
      this.suppressClickTarget = hold.media.closest(env.NATIVE_MEDIA_TILE) || this.host;
      clearTimeout(this.suppressClickTimer);
      this.suppressClickTimer = setTimeout(() => {
        this.suppressClickTarget = null;
        this.suppressClickTimer = 0;
      }, 500);
    }
  },

  handleDocClick(this: VisualSearchController, event: MouseEvent) {
    if (
      this.enabled &&
      performance.now() < (this.suppressClickUntil || 0) &&
      event.composedPath?.().includes(this.suppressClickTarget!)
    ) {
      this.suppressClickUntil = 0;
      this.suppressClickTarget = null;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (
      !this.enabled ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const path = (event.composedPath?.() || []) as HTMLElement[];
    const link = path.find((node) => node?.tagName === 'A' && node.hasAttribute?.('href')) as
      | HTMLAnchorElement
      | undefined;
    if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;

    // Native tab click inside #search-results-page-tabgroup while on Visual tab.
    const tg = link.closest?.('#search-results-page-tabgroup');
    if (tg && link.dataset?.rtUi !== 'visual-search-tab' && env.Model.parseVisualUrl(location.href)?.active) {
      this.handleTabNavigationClick(event, new URL(link.getAttribute('href') as string, location.href));
      return;
    }

    // Click on a result tile or link inside our Visual Search view -> preserve grid through transition!
    if (this.host && path.includes(this.host) && !link.dataset?.rtVisualTabNav) {
      let dest;
      try {
        dest = new URL(link.getAttribute('href') as string, location.origin);
      } catch {
        return;
      }
      if (dest.origin !== location.origin) return;
      const tile = path.find((node) => node?.classList?.contains?.('rt-vs-tile'));
      const item = this.masonry.itemForTile(tile) as VisualItem | undefined;
      const onMedia = Boolean(item && path.some((node) => node?.classList?.contains?.('rt-vs-media')));
      // Clicking the media follows the Visual search click choice; the title and community always open their page.
      if (onMedia && this.clickChoice.visualClick === 'viewer') {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.openLightbox(item!, link);
        return;
      }
      if (onMedia && this.clickChoice.visualClick === 'inline') {
        event.preventDefault();
        event.stopImmediatePropagation();
        const media = tile!.querySelector<HTMLElement>('.rt-vs-media');
        if (!item!.videoUrl) this.openLightbox(item!, link);
        else if (this.hoveredPreview?.media === media && this.hoveredPreview!.manual) this.stopVideoPreview();
        else this.startPreview(media, { manual: true });
        return;
      }
      if (item && /\/comments\/[a-z0-9]+/i.test(dest.pathname)) {
        this.continueResult(
          item,
          this.previewTime(tile!.querySelector('.rt-vs-media')),
          onMedia ? 'media' : 'title',
          true
        );
      }
      const clickedUuid = tile?.dataset?.uuid || '';
      const clickedOffset = tile ? tile.getBoundingClientRect().top : 0;
      const expectPost = /\/comments\/[a-z0-9]+/i.test(dest.pathname);
      this.startDeparture({ clickedUuid, clickedOffset, expectPost });
    } else {
      const tile = path.find((node) => node?.matches?.(env.NATIVE_MEDIA_TILE));
      const preview = this.hoveredPreview?.media;
      if (preview?.hasAttribute('data-rt-native-video') && tile?.contains(preview)) {
        const item = nativeMediaItem(tile);
        if (
          item &&
          link.origin === location.origin &&
          link.pathname === new URL(item.permalink, location.origin).pathname
        ) {
          this.continueResult(
            item,
            this.previewTime(preview),
            link.contains(preview) ? 'media' : 'title',
            true
          );
        }
      }
    }
  },

  handleKeydown(this: VisualSearchController, event: KeyboardEvent) {
    if (!this.enabled) return;
    if (event.key === 'Escape') {
      if (this.openDropdown) {
        event.preventDefault();
        event.stopPropagation();
        this.closeDropdown(true);
        return;
      }
      if (this.uploadPopover) {
        event.preventDefault();
        event.stopPropagation();
        this.closeUploadPopover(true);
        return;
      }
    }
    if (
      event.key === 'Enter' &&
      !event.isComposing &&
      !event.repeat &&
      event.keyCode !== 229 &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey
    ) {
      this.handleSearchSubmit(event);
    }
  },

  dismissSearchBar(this: VisualSearchController, host: HTMLElement, input: HTMLInputElement) {
    const esc = () =>
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        keyCode: 27,
        bubbles: true,
        composed: true,
        cancelable: true
      });
    try {
      input?.dispatchEvent(esc());
    } catch {}
    try {
      host?.dispatchEvent(esc());
    } catch {}
    try {
      input?.blur?.();
    } catch {}
    try {
      host?.blur?.();
    } catch {}
    const roots = [host?.shadowRoot, input?.getRootNode?.()].filter((r) => r && r !== document);
    for (const root of roots) {
      const drop = (root as ParentNode).querySelector?.('#search-dropdown-results-container');
      if (drop) drop.classList.add('hidden');
    }
  },

  handleSearchSubmit(this: VisualSearchController, event: Event) {
    if (!this.enabled || event.defaultPrevented) return;
    const parsed = env.Model.parseVisualUrl(location.href);
    if (!parsed?.active) return;
    const path = (event.composedPath?.() || []) as HTMLElement[];
    const host = path.find((node) =>
      node?.matches?.('reddit-search-large, reddit-search-small, prominent-search')
    );
    const form = path.find((node) => node?.matches?.('form'));
    if (!host || !form) return;
    const sr = host.shadowRoot || host;
    if (event.type === 'keydown') {
      const activeRow = sr.querySelector?.(
        '#reddit-typeahead-results-partial-container [aria-selected="true"]'
      );
      const activeId = path[0]?.getAttribute?.('aria-activedescendant');
      if (activeRow || (activeId && (sr as ShadowRoot).getElementById?.(activeId))) return;
      if (!path[0]?.matches?.('input[name="q"], textarea[name="q"]')) return;
    }
    const field = form.querySelector('faceplate-search-input[name="q"]');
    const input = (
      event.type === 'keydown'
        ? path[0]
        : (field?.shadowRoot || form).querySelector('input[name="q"], textarea[name="q"]')
    ) as HTMLInputElement | null;
    if (!input) return;
    const q = String(input.value || '')
      .trim()
      .slice(0, 300);
    event.preventDefault();
    event.stopImmediatePropagation();
    this.dismissSearchBar(host, input);
    const dest = env.Model.buildVisualUrl(location.href, {
      q,
      filters: parsed.filters,
      cleanNav: true
    });
    if (urlKey(dest.href) === urlKey(location.href)) {
      this.startLoad(env.Model.parseVisualUrl(dest.href)!, { force: true });
      return;
    }
    this.savePark();
    this.startProgress();
    const destParsed = env.Model.parseVisualUrl(dest.href);
    if (destParsed?.spec) {
      this.send({
        action: 'query',
        kind: destParsed.spec.kind,
        target: destParsed.spec.target,
        slug: destParsed.spec.slug,
        filters: destParsed.spec.filters,
        page: 1
      }).catch(() => {});
    }
    this.navigateUrl(dest.href);
  }
};
