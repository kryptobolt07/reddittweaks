import type { ArchiveSource, DownloadItem, ImageDimensions, SizedImage } from './download-model-types';

(() => {
  'use strict';
  const MAX_FILES = 20;
  const IMAGE_EXT = /\.(?:jpe?g|png|gif|webp)$/i;
  const VIDEO_EXT = /\.mp4$/i;
  const IMAGE_HOSTS = new Set(['i.redd.it', 'preview.redd.it']);
  const VIDEO_HOSTS = new Set(['packaged-media.redd.it', 'v.redd.it']);
  const REDDIT_HOSTS = new Set([
    'reddit.com',
    'www.reddit.com',
    'old.reddit.com',
    'new.reddit.com',
    'sh.reddit.com',
    'm.reddit.com'
  ]);
  function urlOf(value: unknown): URL | null {
    if (typeof value !== 'string' || value.length > 4096) return null;
    try {
      return new URL(value.replace(/&amp;/gi, '&'));
    } catch {
      return null;
    }
  }
  function safeDownloadUrl(value: unknown): string {
    const url = urlOf(value);
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return '';
    const host = url.hostname.toLowerCase();
    if (IMAGE_HOSTS.has(host) && IMAGE_EXT.test(url.pathname)) return url.href;
    if (VIDEO_HOSTS.has(host) && VIDEO_EXT.test(url.pathname)) return url.href;
    return '';
  }
  function kindOf(value: unknown): 'video' | 'image' {
    const url = urlOf(value);
    return url && VIDEO_HOSTS.has(url.hostname.toLowerCase()) && VIDEO_EXT.test(url.pathname)
      ? 'video'
      : 'image';
  }
  function extensionOf(value: unknown): string {
    const url = urlOf(value);
    const match = url?.pathname.match(/\.([a-z0-9]{1,5})$/i);
    return match ? match[1].toLowerCase() : '';
  }
  function isRedditPage(value: unknown): boolean {
    const url = urlOf(value);
    return Boolean(
      url &&
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.port &&
        REDDIT_HOSTS.has(url.hostname.toLowerCase())
    );
  }
  function safeFilename(value: unknown, fallback = 'reddit-media'): string {
    let name = String(value ?? '');
    try {
      name = name.normalize('NFKC');
    } catch {}
    name = name
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+/, '')
      .replace(/[. ]+$/, '');
    if (!name) name = fallback;
    return name.slice(0, 160).replace(/[. ]+$/, '') || fallback;
  }
  function baseName(title: unknown, id: unknown): string {
    const raw = safeFilename(
      String(title || '').trim() || 'reddit-' + String(id || 'media').replace(/^t3_/i, ''),
      'reddit-media'
    ).replace(/\.[a-z0-9]{1,5}$/i, '');
    return raw.slice(0, 80).replace(/[. ]+$/, '') || 'reddit-media';
  }
  function dimension(value: unknown): number {
    const number = Number(value);
    return Number.isInteger(number) && number > 0 && number <= 20000 ? number : 0;
  }
  function dimensionsOf(node: SizedImage | null | undefined): ImageDimensions {
    const width = dimension(node?.getAttribute?.('width') || node?.naturalWidth),
      height = dimension(node?.getAttribute?.('height') || node?.naturalHeight);
    return width && height ? { width, height } : {};
  }
  function safeSources(image: SizedImage | null | undefined): string[] {
    const urls: string[] = [];
    for (const source of [
      image?.currentSrc,
      image?.getAttribute?.('src'),
      image?.getAttribute?.('data-lazy-src'),
      image?.getAttribute?.('data-src')
    ]) {
      const url = safeDownloadUrl(source);
      if (url && !urls.includes(url)) urls.push(url);
    }
    return urls;
  }
  function scoreImage(image: SizedImage, url: string): number {
    let score = 0;
    try {
      if (new URL(url).hostname === 'i.redd.it') score += 20;
    } catch {}
    if (image.closest?.('zoomable-img')) score += 8;
    if (image.classList?.contains('media-lightbox-img')) score += 6;
    if (image.classList?.contains('z-1')) score += 4;
    const dims = dimensionsOf(image);
    if (dims.width && dims.height) score += Math.min(4, Math.round((dims.width * dims.height) / 1000000));
    return score;
  }
  function bestSource(image: SizedImage): string {
    let best = '',
      bestScore = -1;
    for (const url of safeSources(image)) {
      if (kindOf(url) !== 'image') continue;
      const score = scoreImage(image, url);
      if (score > bestScore) {
        best = url;
        bestScore = score;
      }
    }
    return best;
  }
  function bestImage(root: Element | null | undefined): ({ url: string } & ImageDimensions) | null {
    let best = null,
      bestScore = -1;
    for (const image of root?.querySelectorAll?.('img') || []) {
      if (image.classList?.contains('rt-media-backdrop')) continue;
      const url = bestSource(image);
      if (!url) continue;
      const score = scoreImage(image, url);
      if (score > bestScore) {
        best = { url, ...dimensionsOf(image) };
        bestScore = score;
      }
    }
    return best;
  }
  function imageItems(post: Element | null | undefined): DownloadItem[] {
    const href = safeDownloadUrl(post?.getAttribute?.('content-href'));
    let image: Element | null = null;
    if (href) {
      const path = urlOf(href)?.pathname;
      image =
        [...post!.querySelectorAll('img')].find(
          (candidate) =>
            !candidate.classList?.contains('rt-media-backdrop') &&
            safeSources(candidate).some((source) => {
              const url = urlOf(source);
              return url && url.pathname === path && kindOf(source) === 'image';
            })
        ) || null;
    }
    if (href) return kindOf(href) === 'image' ? [{ kind: 'image', url: href, ...dimensionsOf(image) }] : [];
    const best = bestImage(post?.querySelector?.('[slot="post-media-container"]') || post);
    if (best) return [{ kind: 'image', ...best }];
    const registered = (
      (globalThis.RTArchiveView?.mediaSources?.(post) as ArchiveSource[] | undefined) || []
    ).find((item) => item.kind === 'image' && safeDownloadUrl(item.url));
    return registered
      ? [
          {
            kind: 'image',
            url: safeDownloadUrl(registered.url),
            ...(dimension(registered.width) && dimension(registered.height)
              ? { width: dimension(registered.width), height: dimension(registered.height) }
              : {})
          }
        ]
      : [];
  }
  function galleryItems(post: Element | null | undefined): DownloadItem[] {
    const carousel = post?.querySelector?.('gallery-carousel');
    if (carousel) {
      const pages = [...carousel.querySelectorAll('li[slot^="page-"]')].map((page, index) => ({
        page,
        index: Number(page.getAttribute('slot')!.split('-')[1]) || index
      }));
      pages.sort((a, b) => a.index - b.index);
      const roots = pages.length ? pages.map((entry) => entry.page) : [carousel];
      const seen = new Set<string>(),
        items: DownloadItem[] = [];
      for (const root of roots) {
        const image = bestImage(root);
        if (!image || seen.has(image.url)) continue;
        seen.add(image.url);
        items.push({ kind: 'image', ...image });
        if (items.length >= MAX_FILES) break;
      }
      if (!items.length) {
        const image = bestImage(carousel);
        if (image) items.push({ kind: 'image', ...image });
      }
      return items;
    }
    const group = post?.querySelector?.('.rt-archive-media-group');
    const seen = new Set<string>(),
      items: DownloadItem[] = [];
    if (group) {
      const slides = [...group.querySelectorAll('.rt-gallery-slide,.rt-archived-media')];
      const roots = slides.length ? slides : [group];
      for (const root of roots) {
        const image = bestImage(root);
        if (!image || seen.has(image.url)) continue;
        seen.add(image.url);
        items.push({ kind: 'image', ...image });
        if (items.length >= MAX_FILES) break;
      }
    }
    if (!items.length) {
      for (const entry of (globalThis.RTArchiveView?.mediaSources?.(post) as ArchiveSource[] | undefined) ||
        []) {
        const url = safeDownloadUrl(entry?.url);
        if (!url || kindOf(url) !== 'image' || seen.has(url)) continue;
        seen.add(url);
        const width = dimension(entry.width),
          height = dimension(entry.height);
        items.push({ kind: 'image', url, ...(width && height ? { width, height } : {}) });
        if (items.length >= MAX_FILES) break;
      }
    }
    return items;
  }
  // Which page of a gallery is on screen, counting from 0. Reddit's carousel announces it ("Item 2 of 9"); the pages
  // themselves say it by visibility. The archive's own gallery hides every slide but the current one.
  function galleryIndex(post: Element | null | undefined): number {
    const carousel = post?.querySelector?.('gallery-carousel');
    if (carousel) {
      const said = /\d+/.exec(
        carousel.shadowRoot?.querySelector('faceplate-carousel')?.getAttribute('current-aria-live-msg') || ''
      );
      if (said && Number(said[0]) > 0) return Number(said[0]) - 1;
      const frame = carousel.getBoundingClientRect(),
        view = carousel.ownerDocument.defaultView;
      let best = 0,
        most = 0;
      for (const page of carousel.querySelectorAll('li[slot^="page-"]')) {
        if (view!.getComputedStyle(page).visibility === 'hidden') continue;
        const box = page.getBoundingClientRect(),
          seen = Math.min(box.right, frame.right) - Math.max(box.left, frame.left);
        if (seen > most) {
          most = seen;
          best = (Number(page.getAttribute('slot')!.split('-')[1]) || 1) - 1;
        }
      }
      return best;
    }
    const slides = [...(post?.querySelectorAll?.<HTMLElement>('.rt-gallery-slide') || [])];
    return slides.length > 1
      ? Math.max(
          0,
          slides.findIndex((slide) => !slide.hidden)
        )
      : 0;
  }
  // The gallery image on screen. Its page is read directly: the item list leaves out pages it can't use, so positions differ.
  function galleryCurrent(post: Element | null | undefined) {
    const index = galleryIndex(post);
    const page =
      post?.querySelector?.('gallery-carousel li[slot="page-' + (index + 1) + '"]') ||
      [...(post?.querySelectorAll?.('.rt-gallery-slide') || [])][index];
    const image = page && bestImage(page);
    return image ? { index, ...image } : null;
  }
  function bitrateText(value: unknown): string {
    const bitrate = Number(value);
    if (!Number.isFinite(bitrate) || bitrate <= 0) return '';
    return bitrate >= 1000000
      ? (Math.round(bitrate / 100000) / 10).toFixed(1) + ' Mbps'
      : Math.round(bitrate / 1000) + ' kbps';
  }
  function videoItems(post: Element | null | undefined): DownloadItem[] {
    const player = post?.querySelector?.('shreddit-player,shreddit-player-2');
    const raw = player?.getAttribute?.('packaged-media-json');
    const seen = new Set<string>(),
      items: DownloadItem[] = [];
    if (raw) {
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {}
      const permutations = parsed?.playbackMp4s?.permutations;
      if (Array.isArray(permutations))
        for (const permutation of permutations.slice(0, 40)) {
          const source = permutation?.source || permutation;
          const url = safeDownloadUrl(source?.url || permutation?.url);
          if (!url || kindOf(url) !== 'video' || seen.has(url)) continue;
          const dimensions = source?.dimensions || permutation?.dimensions || {};
          const width = dimension(dimensions.width),
            height = dimension(dimensions.height);
          const bitrate = Number(source?.bitrateBps ?? permutation?.bitrateBps);
          seen.add(url);
          items.push({
            kind: 'video',
            url,
            ...(width && height ? { width, height } : {}),
            ...(Number.isFinite(bitrate) && bitrate > 0 ? { bitrate } : {})
          });
        }
    }
    if (!items.length) {
      const preview = player?.shadowRoot?.querySelector?.('shreddit-media-ui')?.getAttribute?.('preview');
      const url = safeDownloadUrl(preview);
      if (url && kindOf(url) === 'video') {
        seen.add(url);
        items.push({ kind: 'video', url });
      }
    }
    if (!items.length) {
      for (const entry of (globalThis.RTArchiveView?.mediaSources?.(post) as ArchiveSource[] | undefined) ||
        []) {
        const url = safeDownloadUrl(entry?.url);
        if (!url || kindOf(url) !== 'video' || seen.has(url)) continue;
        seen.add(url);
        const width = dimension(entry.width),
          height = dimension(entry.height);
        items.push({ kind: 'video', url, ...(width && height ? { width, height } : {}) });
      }
    }
    items.sort((a, b) => (b.height || 0) - (a.height || 0) || (b.bitrate || 0) - (a.bitrate || 0));
    const heights = new Set();
    return items
      .filter((item) => {
        if (!item.height) return true;
        if (heights.has(item.height)) return false;
        heights.add(item.height);
        return true;
      })
      .slice(0, MAX_FILES);
  }
  const imageSource = 'img[src],img[srcset],img[data-lazy-src],img[data-src],picture:has(source[srcset]) img';
  function hasMediaSource(post: Element, type: string): boolean {
    if (type === 'image' || type === 'gif') {
      const url = safeDownloadUrl(post.getAttribute('content-href'));
      if (url && kindOf(url) === 'image') return true;
    }
    if (type === 'video' || type === 'gif') {
      const player = post.querySelector('shreddit-player,shreddit-player-2');
      if (
        player?.getAttribute('packaged-media-json') ||
        player?.shadowRoot?.querySelector('shreddit-media-ui[preview]')
      )
        return true;
      if (
        ((globalThis.RTArchiveView?.mediaSources?.(post) as ArchiveSource[] | undefined) || []).some(
          (entry) => {
            const url = safeDownloadUrl(entry?.url);
            return Boolean(url && kindOf(url) === 'video');
          }
        )
      )
        return true;
    }
    if (type === 'gallery') {
      if (post.querySelector('gallery-carousel')?.querySelector(imageSource)) return true;
      if (post.querySelector('.rt-archive-media-group')?.querySelector(imageSource)) return true;
      return ((globalThis.RTArchiveView?.mediaSources?.(post) as ArchiveSource[] | undefined) || []).some(
        (entry) => {
          const url = safeDownloadUrl(entry?.url);
          return Boolean(url && kindOf(url) === 'image');
        }
      );
    }
    if (type === 'image' || type === 'gif')
      return (
        Boolean((post.querySelector('[slot="post-media-container"]') || post).querySelector(imageSource)) ||
        ((globalThis.RTArchiveView?.mediaSources?.(post) as ArchiveSource[] | undefined) || []).some(
          (entry) => {
            const url = safeDownloadUrl(entry?.url);
            return Boolean(url && kindOf(url) === 'image');
          }
        )
      );
    return false;
  }
  function mediaFor(post: Element | null | undefined) {
    const type = String(post?.getAttribute?.('post-type') || '').toLowerCase();
    if (type === 'video') return { type, items: videoItems(post) };
    if (type === 'gif') {
      const items = videoItems(post);
      return { type, items: items.length ? items : imageItems(post) };
    }
    if (type === 'gallery') return { type, items: galleryItems(post) };
    if (type === 'image') return { type, items: imageItems(post) };
    return null;
  }
  function labelFor(item: DownloadItem, index: number, total: number): string {
    if (item.kind === 'video') return item.height ? item.height + 'p' : 'Video';
    return total > 1 ? 'Image ' + (index + 1) : 'Original image';
  }
  function captionFor(item: DownloadItem): string {
    if (item.kind === 'video') {
      const dimensions = item.width && item.height ? item.width + ' × ' + item.height : 'MP4';
      return [dimensions, bitrateText(item.bitrate)].filter(Boolean).join(' · ');
    }
    const extension =
      extensionOf(item.url)
        .replace(/^jpeg$/, 'jpg')
        .toUpperCase() || 'IMAGE';
    return [extension, item.width && item.height ? item.width + ' × ' + item.height : '']
      .filter(Boolean)
      .join(' · ');
  }
  function filenameFor(
    post: Element | null | undefined,
    item: DownloadItem,
    index: number,
    total: number
  ): string {
    const base = baseName(
      post?.getAttribute?.('post-title'),
      post?.getAttribute?.('id') || post?.getAttribute?.('post-id')
    );
    const suffix =
      item.kind === 'video'
        ? item.height
          ? item.height + 'p'
          : 'video'
        : total > 1
          ? String(index + 1)
          : 'image';
    const extension = extensionOf(item.url) || (item.kind === 'video' ? 'mp4' : 'jpg');
    return safeFilename(base + '-' + suffix + '.' + extension, 'reddit-media-' + suffix + '.' + extension);
  }
  function filesFor(post: Element | null | undefined, items: unknown) {
    const list = Array.isArray(items) ? items.slice(0, MAX_FILES) : [];
    return {
      files: list
        .map((item, index) => ({
          url: safeDownloadUrl(item.url),
          filename: filenameFor(post, item, index, list.length)
        }))
        .filter((file) => file.url)
    };
  }
  globalThis.RTDownloadModel = Object.freeze({
    MAX_FILES,
    safeDownloadUrl,
    isRedditPage,
    safeFilename,
    hasMediaSource,
    mediaFor,
    labelFor,
    galleryCurrent,
    captionFor,
    filenameFor,
    filesFor,
    extensionOf
  });
})();
