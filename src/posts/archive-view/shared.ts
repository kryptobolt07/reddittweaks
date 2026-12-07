export const imageUrl = (value?: unknown) => globalThis.RTPostModel?.mediaUrl(value) || '';
export const videoMp4Url = (value?: unknown) => globalThis.RTPostModel?.videoUrl?.(value, 'mp4') || '';
export const mediaMaxHeight =
  'var(--rt-archive-media-max-height, max(300px, calc(100vh - (var(--shreddit-header-height, 56px) + 250px))))';
