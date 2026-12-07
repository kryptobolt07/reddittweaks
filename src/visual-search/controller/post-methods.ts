import type { VisualSearchController } from './controller';
import type { PlaybackSnapshot, PostMedia, VisualFilters, VisualItem } from './types';
import { captureFrame, embedFrame, playedVideo, withFrame } from '../frame-capture';
import { POSTER_VIDEO, nativeMediaItem, nativeMediaItems } from '../native-media';
import { extractPostMedia } from '../post-stills';
import { MENU_ROW_CLS, SUPPORTED_POST_TYPES } from './constants';
import { env } from './env';
import { icon, make, urlKey } from './helpers';
import { rememberPlayer } from './player-state';
import { holdFrame, mergeSnap } from './post-snapshot';

export const postMethods = {
  // ---- Entry Point 3: Post ⋯ Overflow Menu ("Find visually similar") --------------------------------------
  syncPostEntries(this: VisualSearchController) {
    if (!this.postMenuEnabled && !this.mediaLensEnabled) return;
    const posts = document.querySelectorAll<HTMLElement>('shreddit-post');
    if (this.postMenuEnabled) this.syncPostMenus(posts);
    if (this.mediaLensEnabled) this.syncMediaLenses(posts);
  },

  syncPostMenus(
    this: VisualSearchController,
    posts: Iterable<HTMLElement> = document.querySelectorAll<HTMLElement>('shreddit-post')
  ) {
    if (!this.postMenuEnabled) return;
    for (const post of posts) {
      if (!post.isConnected) continue;
      const type = String(post.getAttribute('post-type') || '').toLowerCase();
      if (!SUPPORTED_POST_TYPES.has(type) && !post.querySelector('shreddit-embed')) continue;
      const menu = post.querySelector<HTMLElement>('shreddit-post-overflow-menu');
      if (menu) this.syncPostMenuItem(menu, post);
    }
    this.dedupePostSheet();
  },

  syncPostMenuItem(this: VisualSearchController, menu: HTMLElement, post: HTMLElement) {
    if (!this.postMenuEnabled) return;
    // With reverse search on, its one row offers Visual search too.
    if (globalThis.RTReverseSearch?.active?.()) {
      const slots = new Set<Element>();
      for (const item of menu.querySelectorAll('[data-rt-visual-menu="item"]')) {
        const slot = item.closest?.('[slot="devvit-context-actions"]');
        if (slot) slots.add(slot);
        item.remove();
      }
      for (const slot of slots) env.MenuDOM?.reconcile?.(slot);
      return;
    }
    if (env.MenuDOM?.holds?.(menu, '[data-rt-visual-menu="item"]')) return;
    const type = String(post.getAttribute('post-type') || '').toLowerCase();
    if (!SUPPORTED_POST_TYPES.has(type) && !post.querySelector('shreddit-embed')) return;
    const media = extractPostMedia(post);
    if (!media.postId || !media.subreddit) return;
    // Embedded media: its still is read from the post's data on the Visual tab when the page has none.
    const hasSource = Boolean(
      media.fallbackImageUrl || media.embed || env.DownloadModel?.hasMediaSource?.(post, type)
    );
    if (!hasSource) return;

    const existing = menu.querySelector(
      ':scope > [slot="devvit-context-actions"] [data-rt-visual-menu="item"]'
    );
    if (existing) return;

    let slot = menu.querySelector(':scope > [slot="devvit-context-actions"]');
    if (!slot) {
      slot = make('div');
      slot.setAttribute('slot', 'devvit-context-actions');
      menu.append(slot);
    }
    slot.append(this.buildPostMenuItem(post));
    env.MenuDOM?.reconcile?.(slot);
  },

  buildPostMenuItem(this: VisualSearchController, post: HTMLElement) {
    const li = make('li', 'relative list-none mt-0');
    li.setAttribute('role', 'presentation');
    li.dataset.rtVisualMenu = 'item';
    li.dataset.rtMenuAction = 'visual-similar';
    li.dataset.rtUi = 'visual-menu-item';

    const row = make('div', MENU_ROW_CLS);
    row.setAttribute('role', 'menuitem');
    row.tabIndex = -1;
    row.style.paddingInlineEnd = '16px';

    const lead = make('span', 'flex items-center gap-xs min-w-0 shrink');
    const box = make('span', 'flex shrink-0 items-center justify-center h-xl w-xl text-20 leading-4');
    box.append(env.MenuDOM?.glyph?.('search-image') || icon('similar', 20));
    const text = make('span', 'flex items-center min-w-0 shrink py-[0.375rem]');
    text.append(make('span', 'text-body-2', 'Find visually similar'));
    lead.append(box, text);
    row.append(lead);
    li.append(row);

    const openSimilar = (media: PostMedia, snap: PlaybackSnapshot | null = null) => {
      this.cancelRestore();
      rememberPlayer(media, post, snap);
      this.markLeavingToVisual();
      this.savePostSeed(media);
      const dest = env.Model.buildVisualUrl(location.href, {
        basePath: '/search/',
        q: '',
        postSeed: { subreddit: media.subreddit, postId: media.postId, part: media.part },
        cleanNav: true
      });
      this.navigateUrl(dest.href);
    };
    const activate = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const media = extractPostMedia(post);
      if (!media.postId || !media.subreddit) return;
      env.MenuDOM?.closeSubmenu?.(false);
      // A video that has played is searched with the frame it is on, after the same question as any other picture.
      const held = holdFrame(post);
      if (held && (playedVideo(post) || embedFrame(post))) {
        const here = urlKey();
        captureFrame(post).then((frame) => {
          if (!this.dead && this.enabled && urlKey() === here) {
            openSimilar(withFrame(media, frame), mergeSnap(held, frame));
          }
        });
        return;
      }
      openSimilar(media, held);
    };
    row.addEventListener('click', activate, true);
    row.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter' || e.key === ' ') activate(e);
      },
      true
    );
    return li;
  },

  dedupePostSheet(this: VisualSearchController) {
    const portal = document.getElementById('post-overflow-menu-bottom-sheet');
    if (!portal) return;
    if (!this.postMenuEnabled || globalThis.RTReverseSearch?.active?.()) {
      const slots = new Set<Element>();
      for (const item of portal.querySelectorAll('[data-rt-visual-menu="item"]')) {
        const slot = item.closest?.('[slot="devvit-context-actions"]');
        if (slot) slots.add(slot);
        item.remove();
      }
      for (const slot of slots) env.MenuDOM?.reconcile?.(slot);
      return;
    }
    env.MenuDOM?.retainAction?.(portal, '[data-rt-visual-menu="item"]');
  },

  // ---- Navigation & Event Handlers ---------------------------------------------------------------------------
  applyFilterPatch(this: VisualSearchController, patch: VisualFilters) {
    const parsed = env.Model.parseVisualUrl(location.href);
    if (!parsed?.active) return;
    const nextFilters = env.Model.normalizeFilters({ ...parsed.filters, ...patch });
    const dest = env.Model.buildVisualUrl(location.href, {
      q: parsed.q,
      filters: nextFilters,
      uploadUuid: parsed.uploadUuid,
      viewId: parsed.viewId,
      postSeed: parsed.postSeed,
      popular: parsed.popular,
      vscope: parsed.vscope
    });
    this.replaceVisualUrl(dest);
  },

  teardownPostMenus(this: VisualSearchController) {
    const slots = new Set<Element>();
    for (const item of document.querySelectorAll('[data-rt-visual-menu="item"]')) {
      const slot = item.closest?.('[slot="devvit-context-actions"]');
      if (slot) slots.add(slot);
      item.remove();
    }
    for (const slot of slots) env.MenuDOM?.reconcile?.(slot);
    this.dedupePostSheet();
  },

  // ---- Reddit's own Media tab: a full-screen button on each tile opens the same viewer ----------------------
  syncNativeMediaViewer(this: VisualSearchController, tiles?: Set<Element>) {
    const feed = document.querySelector<HTMLElement>('search-media-feed');
    if (!feed || env.Model.parseVisualUrl(location.href)?.active) {
      this.nativePosterPreviews = null;
      if (this.candidateRoot && this.candidateRoot !== this.host) this.watchPreviewCandidates(null);
      if (this.hoveredPreview?.media.hasAttribute('data-rt-native-video')) this.stopVideoPreview();
      return;
    }
    this.lightbox?.refreshNative?.();
    const previousFeed = this.nativePosterPreviews;
    let addedPoster = false;
    for (const tile of tiles ?? feed.querySelectorAll(env.NATIVE_MEDIA_TILE)) {
      const connected = feed.contains(tile);
      const marked = this.nativePreviewByTile.get(tile);
      const player = connected && tile.querySelector(env.Overlay.searchPlayer);
      env.Overlay.bindPlayer(player);
      const poster = connected && !player && tile.querySelector(POSTER_VIDEO);
      if (marked && marked !== poster) {
        if (this.hoveredPreview?.media === marked) this.stopVideoPreview();
        this.previewVisibility?.unobserve(marked);
        this.previewCandidates.delete(marked);
        this.nativePreviewByTile.delete(tile);
        delete marked.dataset.rtNativeVideo;
        marked.querySelector('[data-rt-ui="native-media-play"]')?.remove();
      }
      if (!connected) continue;
      const expand = tile.querySelector('[data-rt-ui="native-media-expand"]');
      if (expand && (!poster || marked === poster)) continue;
      const item = nativeMediaItem(tile);
      if (!item) continue;
      if (item.posterVideo && marked !== item.posterVideo) {
        const media = item.posterVideo;
        media.dataset.rtNativeVideo = item.isGif ? 'gif' : 'video';
        this.nativePreviewByTile.set(tile, media);
        if (this.candidateRoot === feed) this.previewVisibility?.observe(media);
        const play = env.Overlay.button(document, item.isGif);
        play.dataset.rtUi = 'native-media-play';
        play.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.startPreview(media, { manual: true });
        });
        media.append(play);
        addedPoster = true;
      }
      if (expand) continue;
      const btn = make('button', 'rt-vs-icon-btn rt-vs-native-expand');
      btn.type = 'button';
      btn.dataset.rtUi = 'native-media-expand';
      btn.title = 'View larger';
      btn.setAttribute('aria-label', 'View larger');
      btn.append(icon('expand', 16));
      // Reddit opens the post on any press inside its tile: keep the press and the click to ourselves.
      for (const type of ['pointerdown', 'mousedown', 'touchstart'])
        btn.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        const item = nativeMediaItem(tile);
        if (item)
          this.openLightbox(item, btn, {
            list: () => nativeMediaItems(document.querySelector('search-media-feed')) as VisualItem[]
          });
      });
      // On the tile itself, beside Reddit's link rather than inside it (most tiles are one link around everything).
      tile.append(btn);
    }
    this.nativePosterPreviews = feed.querySelector('[data-rt-native-video]') ? feed : null;
    if (addedPoster || previousFeed !== this.nativePosterPreviews) this.settlePreviews();
  },

  teardownNativeMediaViewer(this: VisualSearchController) {
    this.watchPreviewCandidates(null);
    for (const btn of document.querySelectorAll(
      '[data-rt-ui="native-media-expand"], [data-rt-ui="native-media-play"]'
    ))
      btn.remove();
    for (const media of document.querySelectorAll<HTMLElement>('[data-rt-native-video]'))
      delete media.dataset.rtNativeVideo;
    this.nativePosterPreviews = null;
    this.nativePreviewByTile = new WeakMap();
    this.nativeVideoLookups.clear();
  }
};
