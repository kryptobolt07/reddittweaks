/* Visual Search masonry owns tile DOM and its viewport observation. The controller owns actions and previews. */

export interface MasonryItem {
  uuid: string;
  permalink: string;
  subreddit?: string;
  title?: string;
  aspectRatio?: number;
  src?: string;
  thumb?: string;
  srcset?: string;
  videoUrl?: string;
  isVideo?: boolean;
  isGif?: boolean;
}

interface MasonryState {
  masonryEl: HTMLElement | null;
  masonryCols: HTMLElement[];
  colHeights: number[];
  seenUuids: Set<string>;
}

interface TileDetails {
  item: MasonryItem;
  media: HTMLElement;
  subIcon?: HTMLElement;
  simBtn: HTMLButtonElement;
  prevBtn: HTMLButtonElement;
  more: HTMLButtonElement;
  rendered: boolean;
  near: boolean;
}

interface MasonryCallbacks {
  isPhone(): boolean;
  icon(name: 'similar' | 'expand' | 'overflow', size: number): Element;
  playMark(): Element;
  gifMark(): Element | null | undefined;
  center(node: HTMLElement): HTMLElement;
  renderCommunityIcon(subreddit: string, node: HTMLElement): void;
  isPreviewing(media: HTMLElement): boolean;
  observePreview(media: HTMLElement): void;
  findSimilar(item: MasonryItem): void;
  openLightbox(item: MasonryItem, anchor: HTMLElement): void;
  openTileOptions(item: MasonryItem, anchor: HTMLElement): void;
}

const TILE_OVERSCAN = '800px 0px';

function make<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export class MasonryGrid {
  private readonly tileDetails = new WeakMap<Element, TileDetails>();
  private tileWindow: IntersectionObserver | null = null;

  constructor(private readonly callbacks: MasonryCallbacks) {}

  itemForTile(tile: Element | null | undefined): MasonryItem | undefined {
    return this.tileDetails.get(tile!)?.item;
  }

  resume(masonry: HTMLElement | null) {
    this.observeTileWindow(masonry);
    if (this.tileWindow && masonry) {
      for (const tile of masonry.querySelectorAll('.rt-vs-tile')) this.tileWindow.observe(tile);
    }
  }

  private renderTileMedia(item: MasonryItem, media: HTMLElement) {
    const thumbUrl = item.thumb || item.src;
    if (thumbUrl) {
      const img = make('img', 'rt-vs-img');
      img.src = thumbUrl;
      if (item.srcset) img.srcset = item.srcset;
      img.sizes = this.callbacks.isPhone()
        ? '(max-width: 767px) 46vw, 350px'
        : '(min-width: 768px) 347px, 46vw';
      img.alt = item.title || 'Reddit post media';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener(
        'load',
        () => {
          if (
            img.parentNode === media &&
            !item.aspectRatio &&
            img.naturalWidth > 0 &&
            img.naturalHeight > 0
          ) {
            const realRatio = Math.min(2.4, Math.max(0.42, img.naturalWidth / img.naturalHeight));
            item.aspectRatio = Number(realRatio.toFixed(4));
            media.style.aspectRatio = String(item.aspectRatio);
          }
        },
        { once: true }
      );
      img.addEventListener(
        'error',
        () => {
          if (img.parentNode === media)
            img.replaceWith(make('span', 'rt-vs-img-fallback', 'Thumbnail unavailable'));
        },
        { once: true }
      );
      media.append(img);
    } else {
      media.append(make('span', 'rt-vs-img-fallback', 'Media preview unavailable'));
    }

    // Video posters share the feed and viewer's Play mark. GIFs keep their own corner badge.
    if (item.isVideo) {
      const badge = item.isGif
        ? make('span', 'rt-vs-badge')
        : this.callbacks.center(make('span', 'rt-vs-badge rt-vs-video-mark'));
      badge.setAttribute('role', 'img');
      badge.setAttribute('aria-label', item.isGif ? 'GIF' : 'Video');
      badge.dataset.kind = item.isGif ? 'gif' : 'video';
      badge.append(
        item.isGif ? this.callbacks.gifMark() || make('span', '', 'GIF') : this.callbacks.playMark()
      );
      media.append(badge);
    }
  }

  private createTileNode(item: MasonryItem) {
    const tile = make('article', 'rt-vs-tile');
    tile.dataset.uuid = item.uuid;
    const mediaWrap = make('div', 'rt-vs-media-wrap');
    const media = make('div', 'rt-vs-media bg-neutral-background-weak rounded-2 overflow-hidden');
    media.style.aspectRatio = String(item.aspectRatio! > 0 ? item.aspectRatio : 1);
    if (item.videoUrl) {
      media.dataset.videoUrl = item.videoUrl;
      media.dataset.kind = item.isGif ? 'gif' : 'video';
    }
    const link = make('a', 'rt-vs-card-link no-underline');
    link.href = item.permalink;
    link.append(media);

    // Mouse: icon buttons on hover, beside <a> so controls are never nested in a link. Touch: the ⋯ menu below.
    const actions = make('div', 'rt-vs-overlay-actions');
    const simBtn = make('button', 'rt-vs-icon-btn rt-vs-sim');
    simBtn.type = 'button';
    simBtn.title = 'Find visually similar';
    simBtn.setAttribute('aria-label', 'Find visually similar');

    const prevBtn = make('button', 'rt-vs-icon-btn rt-vs-expand');
    prevBtn.type = 'button';
    prevBtn.title = 'View larger';
    prevBtn.setAttribute('aria-label', 'View larger');

    actions.append(simBtn, prevBtn);
    mediaWrap.append(link, actions);

    // Reddit's tile footer: mt-2xs community row (16 px icon, 14 px semibold weak text), then a 2-line title.
    const subRow = make('div', 'rt-vs-sub-row mt-2xs');
    let subIcon: HTMLElement | undefined;
    if (item.subreddit) {
      const isUser = item.subreddit.startsWith('u_');
      const label = isUser ? 'u/' + item.subreddit.slice(2) : 'r/' + item.subreddit;
      const subLink = make('a', 'rt-vs-sub-link flex items-center text-neutral-content-weak font-semibold');
      subLink.href = isUser
        ? 'https://www.reddit.com/user/' + encodeURIComponent(item.subreddit.slice(2)) + '/'
        : 'https://www.reddit.com/r/' + encodeURIComponent(item.subreddit) + '/';
      const iconBox = make('span', 'flex shrink-0 items-center');
      if (!isUser) {
        subIcon = make('span', 'rt-vs-sub-icon');
        iconBox.append(subIcon);
      }
      subLink.append(iconBox, make('span', 'truncate', label));
      subRow.append(subLink);
    } else {
      subRow.append(make('span', 'rt-vs-sub-link text-neutral-content-weak font-semibold', 'Reddit'));
    }
    const more = make('button', 'rt-vs-more-btn');
    more.type = 'button';
    more.setAttribute('aria-label', 'More options');
    more.setAttribute('aria-haspopup', 'dialog');
    subRow.append(more);

    const titleLink = make(
      'a',
      'rt-vs-card-link rt-vs-title no-underline text-sm font-semibold mt-2xs text-neutral-content-strong line-clamp-2',
      item.title || 'Untitled Reddit post'
    );
    titleLink.href = item.permalink;

    tile.append(mediaWrap, subRow, titleLink);
    this.tileDetails.set(tile, {
      item,
      media,
      subIcon,
      simBtn,
      prevBtn,
      more,
      rendered: false,
      near: !this.tileWindow
    });
    return tile;
  }

  renderTileDetails(tile: Element | null | undefined) {
    const detail = this.tileDetails.get(tile!);
    if (!detail || detail.rendered) return;
    const { item, media, subIcon, simBtn, prevBtn, more } = detail;
    detail.rendered = true;
    this.renderTileMedia(item, media);
    if (subIcon) this.callbacks.renderCommunityIcon(item.subreddit!, subIcon);
    simBtn.append(this.callbacks.icon('similar', 16));
    prevBtn.append(this.callbacks.icon('expand', 16));
    more.append(this.callbacks.icon('overflow', 16));
  }

  releaseTileDetails(tile: Element | null | undefined) {
    const detail = this.tileDetails.get(tile!);
    if (!detail?.rendered || detail.near || this.callbacks.isPreviewing(detail.media)) return;
    detail.rendered = false;
    const { media, subIcon, simBtn, prevBtn, more } = detail;
    for (const part of [media, subIcon, simBtn, prevBtn, more]) part?.replaceChildren();
  }

  private observeTileWindow(masonry: HTMLElement | null) {
    if (!masonry || typeof IntersectionObserver !== 'function') return;
    // Keep the masonry geometry and real focusable controls in place. Only their visual details follow the viewport.
    const observer = new IntersectionObserver(
      (entries) => {
        if (this.tileWindow !== observer) return;
        for (const { target, isIntersecting } of entries) {
          const detail = this.tileDetails.get(target);
          if (!detail || !masonry.contains(target)) continue;
          detail.near = isIntersecting;
          if (isIntersecting) this.renderTileDetails(target);
          else this.releaseTileDetails(target);
        }
      },
      { rootMargin: TILE_OVERSCAN }
    );
    this.tileWindow = observer;
  }

  disconnect() {
    this.tileWindow?.disconnect();
    this.tileWindow = null;
  }

  append(items: MasonryItem[], st: MasonryState) {
    if (!st.masonryCols?.length) return;
    for (const item of items) {
      if (st.seenUuids?.has(item.uuid)) continue;
      st.seenUuids?.add(item.uuid);
      let minIdx = 0;
      for (let i = 1; i < st.colHeights.length; i++) {
        if (st.colHeights[i] < st.colHeights[minIdx]) minIdx = i;
      }
      const tile = this.createTileNode(item);
      const ratio = item.aspectRatio! > 0 ? item.aspectRatio! : 1;
      st.masonryCols[minIdx].append(tile);
      st.colHeights[minIdx] += 1 / ratio + 0.24;
      if (this.tileWindow) this.tileWindow.observe(tile);
      else this.renderTileDetails(tile);
      if (item.videoUrl) this.callbacks.observePreview(this.tileDetails.get(tile)!.media);
    }
  }

  build(items: MasonryItem[], st: MasonryState) {
    const colCount = this.callbacks.isPhone() ? 2 : 3;
    const masonry = make('div', 'rt-vs-masonry');
    const cols = [];
    const heights = new Array(colCount).fill(0);
    for (let i = 0; i < colCount; i++) {
      const col = make('div', 'rt-vs-col');
      cols.push(col);
      masonry.append(col);
    }
    st.masonryEl = masonry;
    st.masonryCols = cols;
    st.colHeights = heights;
    st.seenUuids = new Set();
    this.observeTileWindow(masonry);
    masonry.addEventListener('click', (event) => {
      const button =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>('.rt-vs-sim, .rt-vs-expand, .rt-vs-more-btn')
          : null;
      const item = this.tileDetails.get(button?.closest('.rt-vs-tile') as Element)?.item;
      if (!item) return;
      event.preventDefault();
      event.stopPropagation();
      if (button!.classList.contains('rt-vs-sim')) this.callbacks.findSimilar(item);
      else if (button!.classList.contains('rt-vs-expand')) this.callbacks.openLightbox(item, button!);
      else this.callbacks.openTileOptions(item, button!);
    });
    masonry.addEventListener('focusin', (event) => {
      if (event.target instanceof Element) this.renderTileDetails(event.target.closest('.rt-vs-tile'));
    });
    masonry.addEventListener('focusout', (event) => {
      const tile = event.target instanceof Element ? event.target.closest('.rt-vs-tile') : null;
      if (tile && (!(event.relatedTarget instanceof Node) || !tile.contains(event.relatedTarget)))
        this.releaseTileDetails(tile);
    });
    this.append(items, st);
    return masonry;
  }
}
