/* Reddit-native presentation for archived content: built with the same
   structure and classes Reddit uses, so restored items look like ordinary
   posts. Only Reddit-hosted image URLs are accepted. */
import { openLightbox } from './archive-view/lightbox';
import { gallerySetters, image, media, mediaSources, videoUnavailable } from './archive-view/media';
import { imageUrl } from './archive-view/shared';
import { hydrateBackdrops } from './archive-view/unavailable';
export interface ArchiveSource {
  kind: string;
  url: string;
  width?: number;
  height?: number;
}
export interface ArchiveMediaOptions {
  alt?: string;
  compact?: boolean;
  postId?: string;
  href?: string;
  thread?: boolean;
  sensitive?: boolean;
  doc?: Document;
}
export interface ArchiveImageOptions {
  alt?: string;
  width?: number | string;
  height?: number | string;
  sensitive?: boolean;
  deferBackdrop?: boolean;
  doc?: Document;
}
export interface ArchiveUnavailableOptions {
  alt?: string;
  width?: number | string;
  height?: number | string;
  sensitive?: boolean;
  doc?: Document;
}
export interface ArchiveLightboxOptions {
  alt?: string;
  items?: ({ url: string; alt?: string } | string)[] | null;
  index?: number;
  trigger?: HTMLElement | null;
  doc?: Document;
}
export interface ArchiveViewApi {
  image(url: unknown, options?: ArchiveImageOptions): HTMLElement | null;
  imageUrl(value: unknown): string;
  media(items: RTMediaItem[] | null | undefined, options?: ArchiveMediaOptions): HTMLElement | null;
  mediaSources(node: unknown): ArchiveSource[];
  openLightbox(url: unknown, options?: ArchiveLightboxOptions): HTMLElement | null;
  skeleton(options?: { lines?: number; doc?: Document }): HTMLElement;
  videoUnavailable(poster?: unknown, options?: ArchiveUnavailableOptions): HTMLElement;
  hydrateBackdrops(root: ParentNode | null | undefined, doc?: Document): void;
  createScrollWindow(
    root: Element,
    nodes: Map<string, HTMLElement>,
    onChange?: (changed: HTMLElement[]) => void
  ): RTScrollWindow | null;
}
interface WindowEntry {
  key: string;
  build(node: HTMLElement): HTMLElement | null;
  release?: (node: HTMLElement) => void;
  keep?: (node: HTMLElement) => boolean;
}
(() => {
  'use strict';
  if (globalThis.RTArchiveView) return;
  // Same skeleton design as the chat search results: Reddit's faceplate-shimmer
  // in pill shape (title 55%, preview 86%, 9px apart), with a sweeping
  // highlight fallback when the element isn't available or motion is reduced.
  function skeleton({ lines = 3, doc = globalThis.document } = {}) {
    const view = doc.defaultView || globalThis,
      native =
        Boolean(view.customElements?.get('faceplate-shimmer')) &&
        !view.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const box = doc.createElement('div');
    box.className = 'rt-skeleton';
    box.dataset.rtSkeleton = 'true';
    box.setAttribute('aria-hidden', 'true');
    const widths = lines <= 2 ? [86, 55] : [86, 72, 55];
    for (let i = 0; i < lines; i++) {
      const line = doc.createElement(native ? 'faceplate-shimmer' : 'span');
      line.className = 'rt-skeleton-line skeleton-shimmer' + (native ? '' : ' rt-skeleton-fallback');
      if (native) line.setAttribute('shape', 'pill');
      line.style.width = widths[i % widths.length] + '%';
      box.append(line);
    }
    return box;
  }
  function archiveMediaState(node: HTMLElement) {
    const slides = Array.from(
      node.querySelectorAll<HTMLElement>('[data-rt-gallery-index]'),
      (gallery) => Number(gallery.dataset.rtGalleryIndex) || 0
    );
    const reveals = Array.from(node.querySelectorAll('.rt-sensitive'), (box) =>
      box.classList.contains('rt-revealed')
    );
    return slides.some(Boolean) || reveals.some(Boolean) ? { slides, reveals } : null;
  }
  function restoreArchiveMediaState(node: HTMLElement, value: string | undefined) {
    if (!value || value.length > 4096) return;
    let saved: { reveals: boolean[]; slides: number[] };
    try {
      saved = JSON.parse(value);
    } catch {
      return;
    }
    if (!Array.isArray(saved?.reveals) || !Array.isArray(saved.slides)) return;
    node.querySelectorAll('.rt-sensitive').forEach((box, index) => {
      if (!saved.reveals[index]) return;
      box.classList.add('rt-revealed');
      box.querySelector(':scope > .rt-sensitive-reveal')?.remove();
    });
    node.querySelectorAll('[data-rt-gallery-index]').forEach((gallery, index) => {
      if (Number.isSafeInteger(saved.slides[index]) && saved.slides[index] > 0)
        gallerySetters.get(gallery)?.(saved.slides[index]);
    });
  }
  // Only the nearby archive rows need their native elements, markdown, and
  // media. Each distant row takes up just its measured space until it returns.
  function createScrollWindow(
    root: Element,
    nodes: Map<string, HTMLElement>,
    onChange?: (changed: HTMLElement[]) => void
  ): RTScrollWindow | null {
    const doc = root.ownerDocument,
      win = doc.defaultView!,
      Observer = win.IntersectionObserver;
    if (!Observer) return null;
    let entries = new WeakMap<Element, WindowEntry>();
    const gapAttr = 'data-rt-archive-gap';
    const watch = (node: HTMLElement, entry: WindowEntry) => {
      if (entries.has(node)) return;
      entries.set(node, entry);
      observer.observe(node);
    };
    const forget = (node: Element) => {
      if (!entries.delete(node)) return;
      observer.unobserve(node);
    };
    const hasLivePlayer = (node: HTMLElement) => {
      for (const player of node.querySelectorAll<HTMLElement>('video, shreddit-player, shreddit-player-2')) {
        const video = player.matches('video')
          ? (player as HTMLVideoElement)
          : player.shadowRoot?.querySelector('video') || player.querySelector('video');
        if (video && !video.paused && !video.ended) return true;
      }
      return false;
    };
    const observer = new Observer(
      (changes) => {
        if (!root.isConnected) return;
        const swaps: {
            node: HTMLElement;
            entry: WindowEntry;
            height?: number;
            margin?: string;
            media?: ReturnType<typeof archiveMediaState>;
          }[] = [],
          changed: HTMLElement[] = [];
        const lightbox = doc.querySelector('[data-rt-ui="archive-lightbox"]');
        for (const change of changes) {
          const node = change.target as HTMLElement;
          const entry = entries.get(node);
          if (!entry || !root.contains(node) || nodes.get(entry.key) !== node) {
            forget(node);
            continue;
          }
          if (node.hasAttribute(gapAttr)) {
            if (change.isIntersecting) swaps.push({ node, entry });
            continue;
          }
          const height = change.boundingClientRect.height;
          if (
            change.isIntersecting ||
            height <= 0 ||
            node.contains(doc.activeElement) ||
            node.contains(doc.fullscreenElement) ||
            node.contains(doc.pictureInPictureElement) ||
            lightbox ||
            entry.keep?.(node) ||
            hasLivePlayer(node)
          )
            continue;
          const style = win.getComputedStyle(node);
          swaps.push({ node, entry, height, margin: style.margin, media: archiveMediaState(node) });
        }
        // Measure every row before replacing any. An earlier swap may remove
        // descendants that also received an intersection notification.
        for (const { node, entry, height, margin, media } of swaps) {
          if (!root.contains(node) || nodes.get(entry.key) !== node) continue;
          let next;
          if (height) {
            next = doc.createElement('div');
            next.className = node.className;
            for (const name of ['data-fullname', 'data-rt-ui', 'slot']) {
              if (node.hasAttribute(name)) next.setAttribute(name, node.getAttribute(name)!);
            }
            next.setAttribute(gapAttr, '');
            if (media) next.dataset.rtArchiveMediaState = JSON.stringify(media);
            next.setAttribute('aria-hidden', 'true');
            next.style.boxSizing = 'border-box';
            next.style.height = height + 'px';
            if (margin) next.style.margin = margin;
            entry.release?.(node);
          } else {
            next = entry.build(node);
            if (!next) continue;
            if (node.slot) next.slot = node.slot;
            restoreArchiveMediaState(next, node.dataset.rtArchiveMediaState);
          }
          forget(node);
          nodes.set(entry.key, next);
          node.replaceWith(next);
          watch(next, entry);
          changed.push(next);
        }
        if (changed.length) onChange?.(changed);
      },
      { rootMargin: '1600px 0px' }
    );
    return {
      track(
        node: HTMLElement,
        key: string,
        build: WindowEntry['build'],
        { release, keep }: { release?: WindowEntry['release']; keep?: WindowEntry['keep'] } = {}
      ) {
        watch(node, { key, build, release, keep });
      },
      forget,
      clear() {
        observer.disconnect();
        entries = new WeakMap();
      }
    };
  }
  globalThis.RTArchiveView = Object.freeze({
    image,
    imageUrl,
    media,
    mediaSources,
    openLightbox,
    skeleton,
    videoUnavailable,
    hydrateBackdrops,
    createScrollWindow
  });
})();
