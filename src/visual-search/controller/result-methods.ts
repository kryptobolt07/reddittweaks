import type { VisualSearchController } from './controller';
import type {
  ContinueDetail,
  OpenResultOptions,
  ParsedVisualUrl,
  PlaybackSnapshot,
  PostMedia,
  VisualItem,
  VisualState
} from './types';
import { captureFrame, embedFrame, playedVideo, withFrame } from '../frame-capture';
import { extractPostMedia } from '../post-stills';
import { env } from './env';
import { icon, isPhone, make, urlKey } from './helpers';
import { rememberPlayer } from './player-state';
import { holdFrame, mergeSnap } from './post-snapshot';

export const resultMethods = {
  // Reddit's Media tab placeholder row (measured 2026-11-24): per column a 128 px block, a 16 px line and a 40 px
  // block, each shimmer-placeholder bg-shimmer rounded-2 with a 4 px gap; three columns, two on phones.
  buildSkeletonGrid(this: VisualSearchController) {
    const grid = make('div', 'rt-vs-skeleton');
    grid.setAttribute('role', 'article');
    grid.setAttribute('aria-label', 'Loading');
    const count = isPhone() ? 2 : 3;
    for (let i = 0; i < count; i++) {
      const cell = make('div', 'rt-vs-skeleton-cell');
      for (const h of ['h-5xl', 'h-md', 'h-[40px]'])
        cell.append(make('div', 'shimmer-placeholder ' + h + ' w-100 mb-2xs bg-shimmer rounded-2'));
      grid.append(cell);
    }
    return grid;
  },

  // Reddit's 16 px community icon: its image over the community colour, or the community-fill glyph in that colour.
  buildSubIcon(this: VisualSearchController, sub?: string, outer = make('span')) {
    outer.className =
      'inline-flex items-center justify-center w-md h-md relative me-2xs shreddit-subreddit-icon__icon rt-vs-sub-icon';
    outer.setAttribute('aria-hidden', 'true');
    const inner = make('span', 'inline-block rounded-full relative h-full w-full overflow-hidden');
    outer.append(inner);
    const glyph = () => {
      const svg = env.Filters?.svgIcon?.('community-fill', 16) || icon('similar', 16);
      svg.setAttribute('class', 'flex items-center w-full h-full');
      const color = env.CommunityIcons?.color?.(sub);
      if (color) svg.style.color = color;
      return svg;
    };
    const show = (url?: string | null) => {
      if (!url) {
        inner.replaceChildren(glyph());
        return;
      }
      const img = make('img', 'mb-0 w-full h-full rt-vs-sub-avatar');
      img.alt = '';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      const color = env.CommunityIcons?.color?.(sub);
      if (color) img.style.background = color;
      img.addEventListener('error', () => inner.replaceChildren(glyph()), { once: true });
      img.src = url;
      inner.replaceChildren(img);
    };
    const known = env.CommunityIcons?.peek?.(sub);
    if (typeof known === 'string' && known) {
      show(known);
      return outer;
    }
    inner.append(glyph());
    // Each icon waits on the shared loader itself (it de-duplicates requests), so icons fill in after Load more,
    // a parked return or a new search alike.
    if (known === undefined)
      Promise.resolve(env.CommunityIcons?.get?.(sub)).then(
        (url) => {
          if (!this.dead && inner.parentNode === outer) show(url || null);
        },
        () => {}
      );
    return outer;
  },

  findSimilar(this: VisualSearchController, item: VisualItem) {
    if (item?.native) {
      const viewer = document.querySelector('[data-rt-ui="visual-lightbox"]');
      const here = urlKey();
      captureFrame(viewer).then((frame) => {
        if (this.dead || urlKey() !== here) return;
        this.closeLightbox({ restoreFocus: false });
        this.searchFromPost(withFrame(item, frame));
      });
      return;
    }
    this.closeLightbox();
    const dest = env.Model.buildVisualUrl(location.href, {
      basePath: '/search/',
      q: this.currentQuery(),
      viewId: item.viewId || item.uuid,
      cleanNav: true
    });
    this.pushVisualUrl(dest);
  },

  // The search's own words, kept in q so Reddit still shows its All tab (it drops All when q is empty).
  currentQuery(this: VisualSearchController) {
    try {
      return (new URLSearchParams(location.search).get('q') || '').trim();
    } catch {
      return '';
    }
  },

  // Touch: one bottom sheet for everything a tile offers, like Reddit's own ⋯ post menu.
  openTileOptions(this: VisualSearchController, item: VisualItem, anchor: HTMLElement) {
    const playing =
      this.hoveredPreview?.media?.closest?.<HTMLElement>('.rt-vs-tile')?.dataset?.uuid === item.uuid &&
      Boolean(this.hoveredPreview?.video);
    const media = anchor?.closest('.rt-vs-tile')?.querySelector<HTMLElement>('.rt-vs-media');
    const download = () => this.downloadItem(item);
    if (!env.Sheet) {
      this.openLightbox(item, anchor);
      return;
    }
    env.Sheet.open({
      title: item.title || 'Visual result',
      returnFocus: anchor,
      build: (body, ui) => {
        if (item.videoUrl && media) {
          ui.row({
            label: playing ? 'Stop preview' : item.isGif ? 'Play GIF here' : 'Play preview here',
            subtitle: playing ? '' : 'Muted, in the grid',
            icon: icon(playing ? 'close' : 'play', 20),
            onSelect: () => {
              if (playing) this.stopVideoPreview();
              else this.startPreview(media, { manual: true });
            }
          });
        }
        ui.row({
          label: 'Find visually similar',
          icon: icon('similar', 20),
          onSelect: () => this.findSimilar(item)
        });
        ui.row({
          label: 'View larger',
          icon: icon('expand', 20),
          onSelect: () => this.openLightbox(item, anchor)
        });
        if (item.videoUrl || item.src || item.thumb || item.downloadUrl)
          ui.row({ label: 'Download', icon: icon('download', 20), onSelect: download });
        ui.row({
          label: 'Open post',
          icon: env.Filters?.svgIcon?.('comment', 20) || null,
          onSelect: () => this.openResultPost(item, { source: 'media' })
        });
      }
    });
  },

  observeMoreSentinel(this: VisualSearchController) {
    this.moreIO?.disconnect();
    const foot = this.state?.footEl;
    if (!foot || !foot.isConnected || !this.moreIO) return;
    if (
      this.state!.status === 'ready' &&
      this.state!.hasMore &&
      !this.state!.loadingMore &&
      !this.state!.loadMoreError
    ) {
      this.moreIO.observe(foot);
    }
  },

  updateFooter(this: VisualSearchController) {
    const st = this.state;
    if (!st?.footEl?.isConnected || !st.parsed) return;
    const next = this.buildLimitFooter(st.parsed, st);
    st.footEl.replaceWith(next);
    st.footEl = next;
    this.observeMoreSentinel();
  },

  // Below the grid: nothing while idle (an invisible sentinel loads the next page), Reddit's placeholder row while
  // loading, and a short retry line if a page failed. No count bar and no Media tab link (the tabs are right above).
  buildLimitFooter(this: VisualSearchController, parsed: ParsedVisualUrl, st: VisualState) {
    const foot = make('div', 'rt-vs-foot');
    foot.dataset.state = st.loadingMore
      ? 'loading'
      : st.loadMoreError
        ? 'error'
        : st.hasMore
          ? 'more'
          : 'end';
    if (st.loadingMore) {
      foot.append(this.buildSkeletonGrid());
    } else if (st.loadMoreError) {
      foot.append(make('span', 'rt-vs-foot-msg', 'Couldn’t load more results.'));
      const retry = make('button', 'rt-community-action', 'Try again');
      retry.type = 'button';
      retry.addEventListener('click', () => this.loadMore());
      foot.append(retry);
    }
    return foot;
  },

  buildNotIndexedCard(this: VisualSearchController, parsed: ParsedVisualUrl, st: VisualState) {
    const card = make('div', 'rt-community-state');
    const head = make('div', 'rt-community-state-head');
    const iconBox = make('span', 'rt-community-state-icon');
    iconBox.append(icon('camera', 20));
    head.append(
      iconBox,
      make(
        'span',
        'rt-community-state-title',
        st.postSeed?.part ? 'Search with this picture?' : 'This post is not in infini.wtf’s index yet'
      )
    );
    card.append(head);
    card.append(
      make(
        'p',
        'rt-community-state-body',
        st.postSeed?.part
          ? 'Its picture is uploaded to infini.wtf to find visually similar matches. You can also search by the post’s title instead.'
          : 'You can upload this post’s image to find visually similar matches, or search by its title instead.'
      )
    );
    const actions = make('div', 'rt-community-state-actions');
    if (st.postSeed?.fallbackImageUrl) {
      const upBtn = make(
        'button',
        'rt-community-action rt-community-action-primary',
        'Upload post image to search visually'
      );
      upBtn.type = 'button';
      upBtn.addEventListener('click', () =>
        this.uploadAndSearch(st.postSeed!.fallbackImageUrl!, { filters: parsed.filters })
      );
      actions.append(upBtn);
    }
    if (st.postSeed?.title) {
      const titleBtn = make('button', 'rt-community-action', 'Search by title instead');
      titleBtn.type = 'button';
      titleBtn.addEventListener('click', () => {
        const dest = env.Model.buildVisualUrl(location.href, {
          basePath: '/search/',
          q: st.postSeed!.title,
          filters: parsed.filters,
          cleanNav: true
        });
        this.pushVisualUrl(dest);
      });
      actions.append(titleBtn);
    }
    const backBtn = make('a', 'rt-community-action', 'Open source post');
    backBtn.href =
      'https://www.reddit.com/r/' +
      encodeURIComponent(parsed.postSeed!.subreddit) +
      '/comments/' +
      encodeURIComponent(parsed.postSeed!.postId) +
      '/';
    actions.append(backBtn);
    card.append(actions);
    return card;
  },

  buildEmptyCard(this: VisualSearchController, parsed: ParsedVisualUrl) {
    const card = make('div', 'rt-community-state');
    const head = make('div', 'rt-community-state-head');
    const iconBox = make('span', 'rt-community-state-icon');
    iconBox.append(icon('similar', 20));
    head.append(iconBox, make('span', 'rt-community-state-title', 'No visual matches found'));
    card.append(head);
    const hasFilters = Boolean(parsed.filters.mediaType || parsed.filters.time || parsed.filters.nsfw);
    const reason = hasFilters
      ? 'infini.wtf returned no matches for this combination of filters. Try clearing filters' +
        (!parsed.filters.nsfw ? ' or toggling NSFW.' : '.')
      : 'infini.wtf had no indexed visual matches for this query.';
    card.append(make('p', 'rt-community-state-body', reason));
    const actions = make('div', 'rt-community-state-actions');
    if (hasFilters) {
      const clear = make('button', 'rt-community-action rt-community-action-primary', 'Clear filters');
      clear.type = 'button';
      clear.addEventListener('click', () => this.applyFilterPatch({ mediaType: '', time: '', nsfw: false }));
      actions.append(clear);
    }
    const upload = make('button', 'rt-community-action', 'Search with an image');
    upload.type = 'button';
    upload.addEventListener('click', () => this.openUploadUi(upload));
    actions.append(upload);
    card.append(actions);
    return card;
  },

  buildErrorCard(this: VisualSearchController, st: VisualState) {
    const card = make('div', 'rt-community-state');
    const head = make('div', 'rt-community-state-head');
    const iconBox = make('span', 'rt-community-state-icon');
    iconBox.append(icon('camera', 20));
    const title =
      st.status === 'permission-required'
        ? 'Visual search needs site access'
        : st.code === 'timeout'
          ? 'infini.wtf is taking too long'
          : st.code === 'rate-limited'
            ? 'infini.wtf asked us to slow down'
            : 'Visual search unavailable';
    head.append(iconBox, make('span', 'rt-community-state-title', title));
    card.append(head);
    card.append(make('p', 'rt-community-state-body', st.error || 'Could not reach infini.wtf right now.'));
    const actions = make('div', 'rt-community-state-actions');
    if (st.status !== 'permission-required') {
      const retry = make('button', 'rt-community-action rt-community-action-primary', 'Try again');
      retry.type = 'button';
      retry.addEventListener('click', () => this.startLoad(st.parsed, { force: true }));
      actions.append(retry);
    }
    card.append(actions);
    return card;
  },

  continueResult(
    this: VisualSearchController,
    item: VisualItem,
    time: number | null | undefined,
    source: string,
    muted: boolean
  ) {
    if (!item.isVideo || !item.postId || !Number.isFinite(time)) return;
    const detail: ContinueDetail = { id: item.postId, time, source, muted };
    if (item.isGif) detail.gif = true;
    document.dispatchEvent(new CustomEvent('rt-visual-continue', { detail }));
  },

  openResultPost(
    this: VisualSearchController,
    item: VisualItem,
    { time = null, source = 'media', muted = true }: OpenResultOptions = {}
  ) {
    const media = this.hoveredPreview?.media;
    const matches = item.native
      ? media === item.posterVideo
      : media?.closest<HTMLElement>('.rt-vs-tile')?.dataset.uuid === item.uuid;
    this.continueResult(
      item,
      time ?? (source !== 'viewer' && matches ? this.previewTime(media) : null),
      source,
      muted
    );
    this.closeLightbox({ restoreFocus: false });
    this.navigateUrl(item.permalink);
  },

  downloadItem(this: VisualSearchController, item: VisualItem) {
    const dlUrl = item.videoUrl || item.src || item.thumb || item.downloadUrl;
    if (!dlUrl) return;
    const ext = item.isVideo ? 'mp4' : 'webp';
    const name =
      (item.title || 'visual-match')
        .replace(/[^\w\s-]/g, '')
        .trim()
        .slice(0, 60) || 'visual-match';
    this.send({ action: 'download', url: dlUrl, filename: name + '.' + ext }).catch(() => {});
  },

  // The lens: the frame a video is on once it has played, otherwise the post's picture.
  async searchPostOnScreen(this: VisualSearchController, post: HTMLElement, btn: HTMLElement | null = null) {
    if (btn?.dataset.busy) return;
    const media = extractPostMedia(post);
    const held = holdFrame(post);
    if (!held || !(playedVideo(post) || embedFrame(post))) {
      this.searchFromPost(media, post, held);
      return;
    }
    if (btn) btn.dataset.busy = 'true';
    const here = urlKey();
    const frame = await captureFrame(post);
    if (btn) delete btn.dataset.busy;
    // Gone elsewhere while the frame was being read.
    if (this.dead || !this.enabled || urlKey() !== here || !post.isConnected) return;
    this.searchFromPost(withFrame(media, frame), post, mergeSnap(held, frame));
  },

  // Search with a post's picture (the lens on a post, or a tile on Reddit's Media tab): the post is looked up on
  // infini.wtf, and when it isn't indexed its picture is uploaded as an image search.
  searchFromPost(
    this: VisualSearchController,
    media: Partial<PostMedia>,
    post: Element | null = null,
    snap: PlaybackSnapshot | null = null
  ) {
    if (!media?.postId || !media.subreddit || !(media.fallbackImageUrl || media.embed)) return;
    this.cancelRestore();
    rememberPlayer(media, post, snap);
    this.markLeavingToVisual();
    this.savePostSeed({
      postId: media.postId,
      subreddit: media.subreddit,
      title: media.title || '',
      part: media.part,
      fallbackImageUrl: media.fallbackImageUrl,
      autoUpload: true
    });
    const dest = env.Model.buildVisualUrl(location.href, {
      basePath: '/search/',
      q: '',
      postSeed: { subreddit: media.subreddit, postId: media.postId, part: media.part },
      cleanNav: true
    });
    this.navigateUrl(dest.href);
  }
};
