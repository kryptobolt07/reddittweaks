import type { ImageDimensions, PostInput, RedditMedia, RedditVideo } from './types';
import { mediaUrl, str, videoUrl } from './validators';

export function normalizeMedia(raw: PostInput): RTMediaItem[] {
  const result: RTMediaItem[] = [],
    seen = new Set();
  const dims = (item: RTMediaItem, source?: ImageDimensions | null) => {
    const width = Number(source?.width ?? source?.x),
      height = Number(source?.height ?? source?.y);
    if (
      Number.isInteger(width) &&
      width > 0 &&
      width <= 20000 &&
      Number.isInteger(height) &&
      height > 0 &&
      height <= 20000
    ) {
      item.width = width;
      item.height = height;
    }
  };
  const add = (value: unknown, kind: RTMediaImageItem['kind'], dimensions?: ImageDimensions | null) => {
    const url = mediaUrl(value);
    if (url && !seen.has(url) && result.length < 20) {
      seen.add(url);
      const item = { url, kind };
      dims(item, dimensions);
      result.push(item);
    }
  };
  const addVideo = (source?: RedditVideo | null, poster?: unknown) => {
    if (!source || result.length) return;
    const hls = videoUrl(source.hls ?? source.hls_url, 'm3u8'),
      dash = videoUrl(source.dash ?? source.dash_url, 'mpd'),
      fallback = videoUrl(source.fallback ?? source.fallback_url, 'mp4');
    const first = hls || dash || fallback;
    if (!first) return;
    const id = new URL(first).pathname.split('/')[1],
      same = (value: string) => (value && new URL(value).pathname.split('/')[1] === id ? value : '');
    const item: RTMediaVideoItem = {
      kind: 'video',
      hls: same(hls),
      dash: same(dash),
      fallback: same(fallback),
      poster: mediaUrl(poster || source.poster),
      hasAudio:
        typeof source.hasAudio === 'boolean'
          ? source.hasAudio
          : typeof source.has_audio === 'boolean'
            ? source.has_audio
            : null
    };
    dims(item, source);
    const duration = Number(source.duration);
    if (Number.isFinite(duration) && duration > 0 && duration <= 86400) item.duration = duration;
    result.push(item);
  };
  // A second normalization happens across the worker boundary; validate again.
  if (Array.isArray(raw.media))
    for (const item of raw.media.slice(0, 20)) {
      if (item?.kind === 'video') addVideo(item);
      else if (['image', 'preview', 'thumbnail'].includes(item?.kind)) add(item.url, item.kind, item);
    }
  const preview = Array.isArray(raw.preview?.images) ? raw.preview.images[0]?.source : null;
  if (!result.length && (raw.is_video === true || raw.post_hint === 'hosted:video'))
    addVideo(
      raw.secure_media?.reddit_video || (raw.media as RedditMedia | undefined)?.reddit_video,
      preview?.url
    );
  const items = Array.isArray(raw.gallery_data?.items) ? raw.gallery_data.items.slice(0, 20) : [];
  if (!result.length)
    for (const item of items) {
      const id = item?.media_id;
      if (typeof id !== 'string' || !/^[a-z0-9]{1,40}$/i.test(id)) continue;
      const entry = raw.media_metadata?.[id];
      if (entry?.e === 'Image' && /^image\/(?:jpe?g|png|gif|webp)$/i.test(entry.m || ''))
        add(entry.s?.u, 'image', entry.s);
    }
  if (!items.length && !result.length) {
    const direct = mediaUrl(raw.url);
    if (direct && new URL(direct).hostname === 'i.redd.it') add(direct, 'image', preview);
    if (!result.length && preview) add(preview.url, raw.post_hint === 'image' ? 'image' : 'preview', preview);
  }
  if (!result.length) add(raw.thumbnail, 'thumbnail');
  return result;
}
// Post type for local filtering (Arctic Shift has no type filter). Already-normalized posts keep theirs.
export const postTypes = [
  'text',
  'textmedia',
  'poll',
  'image',
  'gif',
  'video',
  'gallery',
  'link',
  'embed',
  'crosspost'
];
export const embedHosts =
  /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|streamable\.com|twitch\.tv|dailymotion\.com|dai\.ly|gfycat\.com|redgifs\.com|tiktok\.com|rumble\.com|soundcloud\.com|spotify\.com|twitter\.com|x\.com)$/i;
export const embedProviders =
  /youtube|vimeo|streamable|twitch|dailymotion|gfycat|redgifs|tiktok|rumble|soundcloud|spotify|twitter/i;
export function postTypeOf(raw: PostInput): RTPostType {
  if (postTypes.includes(raw.postType as string)) return raw.postType as RTPostType;
  if (raw.crosspost_parent || (Array.isArray(raw.crosspost_parent_list) && raw.crosspost_parent_list.length))
    return 'crosspost';
  if (raw.poll_data && typeof raw.poll_data === 'object') return 'poll';
  if (raw.is_gallery === true || raw.gallery_data) return 'gallery';
  let host = '',
    path = '';
  try {
    const url = new URL(String(raw.url_overridden_by_dest ?? raw.url ?? ''));
    host = url.hostname.toLowerCase();
    path = url.pathname;
  } catch {}
  const isSelf = raw.is_self === true,
    images = Array.isArray(raw.preview?.images) ? raw.preview.images : [];
  const previewPath = (() => {
    try {
      return new URL(String(images[0]?.source?.url ?? '').replace(/&amp;/gi, '&')).pathname;
    } catch {
      return '';
    }
  })();
  if (
    !isSelf &&
    (/\.gif$/i.test(path) ||
      /\.gif$/i.test(previewPath) ||
      images[0]?.variants?.gif ||
      (raw.media as RedditMedia | undefined)?.reddit_video?.is_gif === true ||
      raw.preview?.reddit_video_preview?.is_gif === true)
  )
    return 'gif';
  if (raw.is_video === true || raw.post_hint === 'hosted:video' || host === 'v.redd.it') return 'video';
  const oembed = raw.secure_media?.oembed ?? (raw.media as RedditMedia | undefined)?.oembed;
  if (
    raw.post_hint === 'rich:video' ||
    (oembed && embedProviders.test(String(oembed.provider_name ?? oembed.provider_url ?? ''))) ||
    (!isSelf && embedHosts.test(host))
  )
    return 'embed';
  if (
    raw.post_hint === 'image' ||
    (['i.redd.it', 'i.imgur.com', 'preview.redd.it'].includes(host) &&
      /\.(?:jpe?g|png|gif|webp)$/i.test(path))
  )
    return 'image';
  if (isSelf) {
    const inline =
      (raw.media_metadata &&
        typeof raw.media_metadata === 'object' &&
        Object.keys(raw.media_metadata).length > 0) ||
      /(?:https?:\/\/(?:preview|i)\.redd\.it\/\S+\.(?:jpe?g|png|gif|webp)|!\[[^\]]*\]\(https?:)/i.test(
        String(raw.selftext ?? '')
      );
    return inline ? 'textmedia' : 'text';
  }
  return 'link';
}
// Images embedded in a text body (Reddit's media_metadata). Only entries the
// body references are accepted, each validated as a Reddit-hosted image.
export function bodyMedia(raw: PostInput, text: unknown): RTMediaImageItem[] {
  const media: RTMediaImageItem[] = [];
  if (Array.isArray(raw.bodyMedia)) {
    for (const item of raw.bodyMedia.slice(0, 20)) {
      const url = mediaUrl(item?.url);
      if (!url || item.kind !== 'image') continue;
      const entry: RTMediaImageItem = { url, kind: 'image' },
        width = Number(item.width),
        height = Number(item.height);
      if (
        Number.isInteger(width) &&
        width > 0 &&
        width <= 20000 &&
        Number.isInteger(height) &&
        height > 0 &&
        height <= 20000
      ) {
        entry.width = width;
        entry.height = height;
      }
      media.push(entry);
    }
    return media;
  }
  if (!raw.media_metadata || typeof raw.media_metadata !== 'object') return media;
  const body = str(text, 40000);
  for (const [key, entry] of Object.entries(raw.media_metadata).slice(0, 100)) {
    if (
      !/^[a-z0-9]{1,40}$/i.test(key) ||
      entry?.e !== 'Image' ||
      !/^image\/(?:jpe?g|png|gif|webp)$/i.test(entry.m || '')
    )
      continue;
    const source = mediaUrl(entry.s?.u);
    if (!source) continue;
    const path = new URL(source).pathname
      .split('/')
      .pop()
      ?.replace(/\.[^.]+$/, '');
    const references = [...body.matchAll(/https:\/\/[^\s<>()]+/gi)].some((match) => {
      const ref = mediaUrl(match[0]);
      return (
        ref &&
        new URL(ref).pathname
          .split('/')
          .pop()
          ?.replace(/\.[^.]+$/, '') === key
      );
    });
    const marker = new RegExp('!\\[[^\\]\\n]*\\]\\(' + key + '\\)', 'i').test(body);
    if (path !== key || (!references && !marker)) continue;
    const item: RTMediaImageItem = { url: source, kind: 'image' },
      width = Number(entry.s?.x),
      height = Number(entry.s?.y);
    if (
      Number.isInteger(width) &&
      width > 0 &&
      width <= 20000 &&
      Number.isInteger(height) &&
      height > 0 &&
      height <= 20000
    ) {
      item.width = width;
      item.height = height;
    }
    media.push(item);
    if (media.length === 20) break;
  }
  return media;
}
