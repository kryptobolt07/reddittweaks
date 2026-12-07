import type {
  ArchiveImageOptions,
  ArchiveMediaOptions,
  ArchiveSource,
  ArchiveUnavailableOptions
} from '../archive-view';
import { icon, openLightbox } from './lightbox';
import { imageUrl, mediaMaxHeight, videoMp4Url } from './shared';
import { backdropUrls, hydrateBackdrop, isRemovedPlaceholder, watchUnavailable } from './unavailable';

type MediaItem = RTMediaItem & { url?: string; hls?: string; poster?: string; fallback?: string };
// Keep downloadable archive media sources (especially MP4 fallbacks and gallery URLs) in memory
// without putting silent MP4 URLs into shreddit-player markup.
export const mediaSourcesMap = new WeakMap<object, ArchiveSource[]>(),
  gallerySetters = new WeakMap<object, (index: number) => void>();
function registerSources(node: object | null | undefined, entries: ArchiveSource[] | undefined) {
  if (!node || !entries?.length) return;
  const prev = mediaSourcesMap.get(node) || [],
    seen = new Set(prev.map((item) => item.url)),
    merged = [...prev];
  for (const item of entries) {
    if (item?.url && !seen.has(item.url)) {
      seen.add(item.url);
      merged.push(item);
    }
  }
  if (merged.length) mediaSourcesMap.set(node, merged);
}
export function mediaSources(node: unknown): ArchiveSource[] {
  if (!node || typeof node !== 'object') return [];
  const seen = new Set<string>(),
    out: ArchiveSource[] = [];
  const collect = (target: object) => {
    for (const item of mediaSourcesMap.get(target) || []) {
      if (item?.url && !seen.has(item.url)) {
        seen.add(item.url);
        out.push({ ...item });
      }
    }
  };
  collect(node);
  if (typeof (node as ParentNode).querySelectorAll === 'function') {
    for (const el of (node as ParentNode).querySelectorAll(
      '.rt-archive-media-group,shreddit-player,shreddit-player-2'
    ))
      collect(el);
  }
  return out;
}
const hlsCheckMap = new WeakMap<Element, () => void>(),
  hlsObservers = new WeakMap<Document, IntersectionObserver>();
function observeHls(loader: Element, doc: Document, check: () => void) {
  const view = doc.defaultView || globalThis;
  if (typeof view.IntersectionObserver !== 'function') {
    Promise.resolve().then(check);
    return;
  }
  let io = hlsObservers.get(doc);
  if (!io) {
    io = new view.IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const run = hlsCheckMap.get(entry.target);
          io!.unobserve(entry.target);
          hlsCheckMap.delete(entry.target);
          run?.();
        }
      },
      { rootMargin: '400px 0px' }
    );
    hlsObservers.set(doc, io);
  }
  hlsCheckMap.set(loader, check);
  io.observe(loader);
}
// Mirrors Reddit's image-post media (2026-10): rounded frame with a hairline
// border, an aspect-ratio box (at least 220px, capped to the viewport), a
// blurred dimmed copy behind, and the contained image on black.
export function image(
  url: string,
  {
    alt = '',
    width = 0,
    height = 0,
    sensitive = false,
    deferBackdrop = false,
    doc = globalThis.document
  }: ArchiveImageOptions = {}
) {
  url = imageUrl(url);
  if (!url) return null;
  const make = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, cls?: string) => {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    return el;
  };
  const root = make(
    'div',
    'relative overflow-hidden pointer-cursor isolate bg-neutral-background xs:rounded-4 rt-archived-media'
  );
  root.dataset.rtRecoveredText = 'true';
  root.append(
    make(
      'div',
      'pointer-events-none absolute inset-0 z-[3] border-sm border-solid border-neutral-border-weak xs:rounded-4 border-x-0 xs:border-x-sm'
    )
  );
  const ratio = make('div', 'relative block w-full overflow-hidden');
  ratio.dataset.aspectRatioContainer = '';
  // Dimensions come from archive metadata: only positive integers up to 20000 are used.
  // Unknown proportions reserve 16:9 so the frame does not jump from a square.
  const valid = (value: number) => Number.isInteger(value) && value > 0 && value <= 20000,
    w = Number(width),
    h = Number(height);
  ratio.style.aspectRatio = valid(w) && valid(h) ? w + ' / ' + h : '16 / 9';
  ratio.style.minHeight = 'min(220px, var(--rt-archive-media-max-height, 220px))';
  ratio.style.maxHeight = mediaMaxHeight;
  const fill = make('div', 'absolute inset-0 h-full w-full'),
    stage = make(
      'div',
      'media-lightbox-img max-h-[100vw] h-full w-full object-contain overflow-hidden relative bg-black'
    );
  const main = make(
    'img',
    'i18n-post-media-img preview-img media-lightbox-img max-h-[100vw] h-full w-full object-contain relative'
  );
  main.alt = alt;
  main.src = url;
  main.loading = 'lazy';
  main.decoding = 'async';
  main.referrerPolicy = 'no-referrer';
  // Skip blurred 24px backdrop inside unrevealed sensitive frames or inactive gallery slides.
  if (sensitive || deferBackdrop) {
    backdropUrls.set(stage, url);
    stage.append(main);
  } else {
    const backdrop = make(
      'img',
      'absolute top-1/2 -translate-y-1/2 start-0 w-full h-full opacity-30 object-cover scale-[1.2] post-background-image-filter rt-media-backdrop'
    );
    backdrop.alt = '';
    backdrop.setAttribute('role', 'presentation');
    backdrop.src = url;
    backdrop.loading = 'lazy';
    backdrop.decoding = 'async';
    backdrop.referrerPolicy = 'no-referrer';
    stage.append(backdrop, main);
  }
  // Use the image's own proportions once known, like Reddit's aspect box.
  main.addEventListener(
    'load',
    () => {
      if (isRemovedPlaceholder(main)) return;
      if (valid(main.naturalWidth) && valid(main.naturalHeight))
        ratio.style.aspectRatio = main.naturalWidth + ' / ' + main.naturalHeight;
    },
    { once: true }
  );
  main.addEventListener('click', (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    if (main.closest?.('.rt-sensitive:not(.rt-revealed)')) return;
    event.preventDefault();
    event.stopPropagation();
    const gallery = main.closest?.('.rt-archive-gallery');
    if (gallery) {
      const imgs = [...gallery.querySelectorAll<HTMLImageElement>('.preview-img')];
      const idx = Math.max(0, imgs.indexOf(main));
      openLightbox(url, {
        alt,
        items: imgs.map((el) => ({ url: el.src, alt: el.alt })),
        index: idx,
        trigger: main,
        doc
      });
    } else openLightbox(url, { alt, trigger: main, doc });
  });
  watchUnavailable(main, root, doc, false);
  fill.append(stage);
  ratio.append(fill);
  root.append(ratio);
  return root;
}
// A video the archive can't play: its preview in the image frame (no play button) with a clear label,
// or a plain note when there's no preview either.
export function videoUnavailable(
  poster?: unknown,
  {
    alt = '',
    width = 0,
    height = 0,
    sensitive = false,
    doc = globalThis.document
  }: ArchiveUnavailableOptions = {}
) {
  const label = 'Original video isn’t available';
  const view = poster ? image(poster as string, { alt, width, height, sensitive, doc }) : null;
  if (view) {
    const badge = doc.createElement('span');
    badge.className = 'rt-media-badge';
    badge.textContent = label;
    view.append(badge);
    view.dataset.rtVideoUnavailable = 'true';
    return view;
  }
  const note = doc.createElement('div');
  note.className = 'rt-media-unavailable';
  note.dataset.rtRecoveredText = 'true';
  note.dataset.rtVideoUnavailable = 'true';
  note.setAttribute('role', 'img');
  note.setAttribute('aria-label', label);
  note.textContent = label + ' in the archive';
  return note;
}
// An archive can provide full gallery images, a link preview, or only a
// small thumbnail. Link previews use the compact thumbnail treatment.
export function media(
  items: RTMediaItem[] | null | undefined,
  {
    alt = '',
    compact = false,
    postId = '',
    href = '',
    thread = false,
    sensitive = false,
    doc = globalThis.document
  }: ArchiveMediaOptions = {}
) {
  if (!Array.isArray(items)) return null;
  const valid = (items as MediaItem[])
    .slice(0, 20)
    .filter((item) =>
      item?.kind === 'video'
        ? imageUrl(item.poster) || globalThis.RTPostModel?.videoUrl(item.hls, 'm3u8')
        : ['image', 'preview', 'thumbnail'].includes(item?.kind) && imageUrl(item.url)
    );
  if (!valid.length) return null;
  const thumbnail = (url: unknown) => {
    if (!imageUrl(url)) return null;
    const box = doc.createElement('div');
    box.className =
      'rt-archive-media-group relative rounded-2 overflow-hidden box-border border-sm border-solid border-neutral-border-weak xs:h-[100px] xs:w-[130px] h-[88px] w-[114px] block';
    box.dataset.rtRecoveredText = 'true';
    box.dataset.testid = 'post-thumbnail';
    const img = doc.createElement('img');
    img.className = 'rt-archive-link-thumbnail h-full w-full object-cover';
    img.src = imageUrl(url);
    img.alt = alt;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    let destination = '';
    try {
      const parsed = new URL(href);
      if (['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password)
        destination = parsed.href;
    } catch {}
    if (destination) {
      const a = doc.createElement('a');
      a.className = 'block w-full h-full';
      a.href = destination;
      a.target = '_blank';
      a.rel = 'noopener noreferrer nofollow ugc';
      a.append(img);
      box.append(a);
    } else box.append(img);
    watchUnavailable(img, box, doc, true);
    return box;
  };
  const collectedSources: ArchiveSource[] = [];
  for (const item of valid) {
    if (item.kind === 'video') {
      const mp4 = videoMp4Url(item.fallback);
      if (mp4) {
        const w = Number(item.width),
          h = Number(item.height);
        collectedSources.push({
          kind: 'video',
          url: mp4,
          ...(Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 ? { width: w, height: h } : {})
        });
      }
    } else if (item.kind === 'image') {
      const u = imageUrl(item.url);
      if (u) {
        const w = Number(item.width),
          h = Number(item.height);
        collectedSources.push({
          kind: 'image',
          url: u,
          ...(Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 ? { width: w, height: h } : {})
        });
      }
    }
  }
  // Native profile link layouts display one preview in the right-hand cell.
  // Keep full gallery/video media for the opened post rather than stacking it
  // into that small preview area.
  if (compact) {
    const box = thumbnail(valid[0].kind === 'video' ? valid[0].poster : valid[0].url);
    if (box && collectedSources.length) registerSources(box, collectedSources);
    return box;
  }
  const root = doc.createElement('div');
  root.className = 'rt-archive-media-group';
  root.dataset.rtRecoveredText = 'true';
  const galleryImages = valid.length > 1 && valid.every((item) => item.kind === 'image');
  if (galleryImages) {
    root.classList.add('rt-archive-gallery');
    root.dataset.rtGalleryCount = String(valid.length);
    root.dataset.rtGalleryIndex = '0';
    const viewport = doc.createElement('div');
    viewport.className = 'rt-gallery-viewport';
    const track = doc.createElement('ul');
    track.className = 'rt-gallery-track';
    track.setAttribute('role', 'region');
    track.setAttribute('aria-label', 'Image gallery');
    const slides: HTMLLIElement[] = [];
    for (const [index, item] of valid.entries()) {
      const view = image(item.url!, {
        alt: alt + ' (' + (index + 1) + '/' + valid.length + ')',
        width: item.width,
        height: item.height,
        sensitive,
        deferBackdrop: index > 0,
        doc
      });
      if (!view) continue;
      const slide = doc.createElement('li');
      slide.className = 'rt-gallery-slide';
      slide.dataset.rtSlideIndex = String(slides.length);
      slide.append(view);
      track.append(slide);
      slides.push(slide);
    }
    if (!slides.length) return null;
    viewport.append(track);
    const counter = doc.createElement('span');
    counter.className = 'rt-gallery-counter';
    counter.dataset.rtGalleryCounter = '';
    counter.setAttribute('aria-live', 'polite');
    const prev = doc.createElement('button');
    prev.type = 'button';
    prev.className = 'rt-gallery-nav rt-gallery-prev';
    prev.dataset.rtGalleryNav = 'prev';
    prev.setAttribute('aria-label', 'Previous image');
    prev.append(icon('prev', doc, 18));
    const next = doc.createElement('button');
    next.type = 'button';
    next.className = 'rt-gallery-nav rt-gallery-next';
    next.dataset.rtGalleryNav = 'next';
    next.setAttribute('aria-label', 'Next image');
    next.append(icon('next', doc, 18));
    const dots = doc.createElement('div');
    dots.className = 'rt-gallery-dots';
    dots.setAttribute('role', 'group');
    dots.setAttribute('aria-label', 'Gallery slides');
    const dotButtons: HTMLButtonElement[] = [];
    let current = 0;
    const setSlide = (idx: number) => {
      current = Math.max(0, Math.min(slides.length - 1, idx));
      root.dataset.rtGalleryIndex = String(current);
      counter.textContent = current + 1 + ' / ' + slides.length;
      prev.disabled = current <= 0;
      prev.hidden = current <= 0;
      next.disabled = current >= slides.length - 1;
      next.hidden = current >= slides.length - 1;
      slides.forEach((slide, i) => {
        const active = i === current;
        slide.hidden = !active;
        slide.toggleAttribute('data-rt-slide-active', active);
        slide.setAttribute('aria-hidden', String(!active));
      });
      if (!root.closest?.('.rt-sensitive:not(.rt-revealed)')) {
        const stage = slides[current]?.querySelector('.media-lightbox-img');
        if (stage) hydrateBackdrop(stage, doc);
      }
      dotButtons.forEach((dot, i) => {
        const active = i === current;
        dot.setAttribute('aria-pressed', String(active));
        dot.classList.toggle('rt-gallery-dot-active', active);
      });
    };
    for (let i = 0; i < slides.length; i++) {
      const dot = doc.createElement('button');
      dot.type = 'button';
      dot.className = 'rt-gallery-dot';
      dot.dataset.rtGalleryDot = String(i);
      dot.setAttribute('aria-label', 'Image ' + (i + 1) + ' of ' + slides.length);
      dot.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        setSlide(i);
      });
      dots.append(dot);
      dotButtons.push(dot);
    }
    prev.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      setSlide(current - 1);
    });
    next.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      setSlide(current + 1);
    });
    root.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft' && current > 0) {
        event.preventDefault();
        event.stopPropagation();
        setSlide(current - 1);
      } else if (event.key === 'ArrowRight' && current < slides.length - 1) {
        event.preventDefault();
        event.stopPropagation();
        setSlide(current + 1);
      }
    });
    viewport.append(counter, prev, next, dots);
    root.append(viewport);
    gallerySetters.set(root, setSlide);
    setSlide(0);
    if (collectedSources.length) registerSources(root, collectedSources);
    return root;
  }
  for (const [index, item] of valid.entries()) {
    if (item.kind === 'video') {
      const poster = imageUrl(item.poster),
        hls = globalThis.RTPostModel?.videoUrl(item.hls, 'm3u8') || '';
      const width = Number(item.width),
        height = Number(item.height);
      const mp4 = videoMp4Url(item.fallback);
      const videoEntry = mp4
        ? [
            {
              kind: 'video',
              url: mp4,
              ...(Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0
                ? { width, height }
                : {})
            }
          ]
        : [];
      if (!hls) {
        const unavail = videoUnavailable(poster, { alt, width, height, sensitive, doc });
        if (videoEntry.length) registerSources(unavail, videoEntry);
        root.append(unavail);
        continue;
      }
      // The poster is absolutely positioned until the player hydrates: keep it inside this box (relative),
      // never over the post's header, and cap the height like Reddit's media frames.
      const loader = doc.createElement('shreddit-async-loader');
      loader.setAttribute('bundlename', 'shreddit_player_loader');
      const sized =
        Number.isInteger(width) &&
        width > 0 &&
        width <= 20000 &&
        Number.isInteger(height) &&
        height > 0 &&
        height <= 20000;
      loader.style.cssText =
        'display: block; position: relative; overflow: hidden; width: 100%; aspect-ratio: ' +
        (sized ? width + ' / ' + height : '16 / 9') +
        ';';
      loader.style.maxHeight = mediaMaxHeight;
      // Archived video files are often gone: check the playlist once near the viewport and swap in the unavailable view if so.
      const fetcher = doc.defaultView?.fetch || globalThis.fetch;
      if (typeof fetcher === 'function') {
        observeHls(loader, doc, () => {
          if (!loader.isConnected) return;
          Promise.resolve(
            fetcher.call(doc.defaultView || globalThis, hls, { cache: 'force-cache', credentials: 'omit' })
          ).then(
            (response) => {
              if (!response?.ok && loader.isConnected)
                loader.replaceWith(videoUnavailable(poster, { alt, width, height, sensitive, doc }));
            },
            () => {
              if (loader.isConnected)
                loader.replaceWith(videoUnavailable(poster, { alt, width, height, sensitive, doc }));
            }
          );
        });
      }
      const player = doc.createElement('shreddit-player');
      player.setAttribute('src', hls);
      player.className = 'block h-full w-full max-h-full max-w-full nd:visible';
      player.setAttribute('data-post-click-location', 'video-player');
      player.setAttribute('single-playback', '');
      player.setAttribute('player-type', thread ? 'post_detail_screen' : 'in_feed_player');
      player.setAttribute('post-domain', 'v.redd.it');
      player.setAttribute('post-type', 'video');
      player.setAttribute('post-title', alt);
      player.setAttribute('priority', 'auto');
      if (globalThis.RTPostModel?.validateId(postId))
        player.setAttribute('post-id', 't3_' + postId.replace(/^t3_/i, '').toLowerCase());
      if (poster) {
        player.setAttribute('poster', poster);
        const img = doc.createElement('img');
        img.slot = 'poster';
        img.className = 'preview-image h-full w-full ease absolute inset-0 object-contain bg-black';
        img.setAttribute('objectfit', 'contain');
        img.src = poster;
        img.alt = 'media poster';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        player.append(img);
      }
      const source = doc.createElement('source');
      source.src = hls;
      source.type = 'application/vnd.apple.mpegURL';
      player.prepend(source);
      if (videoEntry.length) registerSources(player, videoEntry);
      loader.append(player);
      root.append(loader);
    } else if (item.kind === 'image') {
      const view = image(item.url!, {
        alt: valid.length > 1 ? alt + ' (' + (index + 1) + '/' + valid.length + ')' : alt,
        width: item.width,
        height: item.height,
        sensitive,
        doc
      });
      if (view) root.append(view);
    } else {
      const preview = thumbnail(item.url);
      if (preview) root.append(preview);
    }
  }
  if (collectedSources.length) registerSources(root, collectedSources);
  return root.childNodes.length ? root : null;
}
