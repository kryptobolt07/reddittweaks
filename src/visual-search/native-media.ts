/* Read native Reddit Media tiles and their verified same-origin continuation. */

export const NATIVE_MEDIA_PLAYER = 'shreddit-player, shreddit-player-2';
export const POSTER_VIDEO = '.search-media-post-image:has(.button-media svg[icon-name="play-fill"])';

const redditMedia = (u: unknown) => {
  try {
    const url = new URL(String(u || '').replace(/&amp;/gi, '&'));
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      /(^|\.)redd\.it$/i.test(url.hostname)
      ? url
      : null;
  } catch {
    return null;
  }
};
// Prefer the tallest packaged MP4 up to 720p. Keep the other direct sources for playback errors.
export function nativeVideoSources(player: Element) {
  let list = [];
  try {
    list =
      JSON.parse(player?.getAttribute?.('packaged-media-json') || '{}')?.playbackMp4s?.permutations || [];
  } catch {}
  const { redditVideo } = globalThis.RTVideoOverlay;
  const usable = (Array.isArray(list) ? list : [])
    .map((p) => {
      const source = p?.source || p;
      return { url: redditVideo(source?.url), h: Number(source?.dimensions?.height) || 0 };
    })
    .filter((p) => p.url);
  usable.sort((a, b) => Number(a.h > 720) - Number(b.h > 720) || b.h - a.h);
  const video = player.shadowRoot?.querySelector('video');
  const preview = player.shadowRoot?.querySelector('shreddit-media-ui')?.getAttribute('preview');
  return [
    ...new Set([
      ...usable.map((p) => p.url),
      ...[
        video?.currentSrc,
        video?.getAttribute('src'),
        player.getAttribute('src'),
        player.getAttribute('preview'),
        preview,
        ...[...player.querySelectorAll(':scope > source[src]')].map((node) => node.getAttribute('src')),
        ...[...(video?.querySelectorAll('source[src]') || [])].map((node) => node.getAttribute('src'))
      ]
        .map(redditVideo)
        .filter(Boolean)
    ])
  ];
}
export function nativeTileTime(tile: Element | null | undefined) {
  const { searchPlayer, playingTime } = globalThis.RTVideoOverlay;
  const video =
    tile?.querySelector(searchPlayer)?.shadowRoot?.querySelector('video') ||
    tile?.querySelector<HTMLVideoElement>('[data-rt-native-video] .rt-vs-video');
  return playingTime(video);
}
// One of Reddit's Media tab tiles as a viewer item.
export function nativeMediaItem(tile: Element | null | undefined) {
  const Overlay = globalThis.RTVideoOverlay;
  const link = tile?.querySelector<HTMLAnchorElement>('a[href*="/comments/"]');
  let url;
  try {
    url = new URL(link?.href as string);
  } catch {
    return null;
  }
  if (url.origin !== location.origin) return null;
  const permalink = url.pathname + url.search;
  const m = /^\/(r|user)\/([A-Za-z0-9_-]{2,24})\/comments\/([a-z0-9]{1,12})(?:\/|$)/i.exec(url.pathname);
  if (!m) return null;
  const img =
    tile!.querySelector<HTMLImageElement>('img[data-post-media-primary]') ||
    tile!.querySelector<HTMLImageElement>('img:not(.post-background-image-filter)');
  // A gallery can contain its own hidden video. Only a search-results player is the tile's video preview.
  const player = tile!.querySelector(Overlay.searchPlayer);
  const posterVideo = player ? null : link!.querySelector<HTMLElement>(POSTER_VIDEO);
  if ((player || posterVideo || img)?.closest('shreddit-blurred-container[blurred]')) return null;
  const poster =
    redditMedia(player?.getAttribute('poster'))?.href ||
    redditMedia(img?.currentSrc || img?.getAttribute('src'))?.href ||
    '';
  const sources = player ? nativeVideoSources(player) : [];
  if (!poster && !player) return null;
  let context = null;
  try {
    context = JSON.parse(
      tile!
        .querySelector('[data-faceplate-tracking-context]')
        ?.getAttribute('data-faceplate-tracking-context') || 'null'
    );
  } catch {}
  const title = String(
    context?.post?.title || link!.querySelector('faceplate-screen-reader-content')?.textContent || ''
  )
    .trim()
    .slice(0, 300);
  const subreddit = m[1].toLowerCase() === 'user' ? 'u_' + m[2] : m[2];
  const isVideo = Boolean(player || posterVideo);
  const isGif =
    isVideo &&
    (Overlay.isGif(player || posterVideo) ||
      Boolean(Overlay.gifUrl(poster)) ||
      posterVideo?.dataset.rtNativeVideo === 'gif');
  return {
    native: true,
    tile,
    uuid: 'native:' + m[3].toLowerCase(),
    postId: m[3].toLowerCase(),
    permalink,
    title,
    subreddit,
    src: poster,
    thumb: poster,
    sources,
    posterVideo,
    isVideo,
    isGif,
    fallbackImageUrl: poster
  };
}
// Some Media pages supply only a Play badge and poster. Read the post's actual player when requested.
export async function readNativeVideo(item: { postId: string; permalink: string }) {
  const fullname = 't3_' + item.postId;
  const partial = '/svc/shreddit/partial-feed-post/' + fullname;
  for (const path of [partial, new URL(item.permalink, location.origin).pathname]) {
    try {
      const accept = path === partial ? 'text/vnd.reddit.partial+html, text/html;q=0.9' : 'text/html';
      const response = await fetch(path, {
        credentials: 'same-origin',
        headers: { Accept: accept },
        signal: AbortSignal.timeout(8000)
      });
      if (response.status === 403 || response.status === 429) return null;
      if (!response.ok) continue;
      const doc = globalThis.RTRuntime.parseHtml(await response.text());
      const post = doc.querySelector('shreddit-post[id="' + fullname + '"]');
      const player = post?.querySelector(
        '[slot="post-media-container"] :is(' +
          NATIVE_MEDIA_PLAYER +
          '), :is(' +
          NATIVE_MEDIA_PLAYER +
          ')[post-id="' +
          fullname +
          '"]'
      );
      if (!player || player.closest('shreddit-blurred-container[blurred]')) continue;
      const sources = nativeVideoSources(player);
      if (sources.length) {
        const { isGif, gifUrl } = globalThis.RTVideoOverlay;
        return { sources, isGif: isGif(player) || sources.some(gifUrl) };
      }
    } catch {}
  }
  return null;
}
export function nativeMediaItems(feed: Element | null | undefined) {
  return [...(feed?.querySelectorAll(globalThis.RTVideoOverlay.searchTile) || [])]
    .map(nativeMediaItem)
    .filter(Boolean);
}
export function nativeMediaContinuation(feed: Element | null | undefined) {
  for (let next = feed?.nextElementSibling; next; next = next.nextElementSibling) {
    if (next.matches('faceplate-loader, script, style')) continue;
    if (!next.matches('faceplate-partial[loading="lazy"][src]')) return null;
    try {
      const url = new URL(next.getAttribute('src') as string, location.href);
      if (
        url.origin === location.origin &&
        url.pathname === '/svc/shreddit/search/' &&
        url.searchParams.get('type') === 'media' &&
        url.searchParams.has('cursor')
      )
        return next;
    } catch {}
    return null;
  }
  return null;
}
