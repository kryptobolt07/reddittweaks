import { fold } from './feed-routes';
import { feedFlair, flairName } from './feed-url-filters';

export const postFactAttributes = [
  'post-type',
  'nsfw',
  'is-nsfw',
  'over-18',
  'subreddit-prefixed-name',
  'content-href',
  'url',
  'href',
  'domain',
  'crosspost-parent-id',
  'is-crosspost',
  'data-testid',
  'slot',
  'icon-name',
  'src',
  'data-src',
  'created-timestamp',
  'ts',
  'datetime'
];

export const filterFacts =
  'a[href],[slot="post-flair"],[slot="ssr-post-content-header"],[icon-name="nsfw-fill-12"],[slot="crosspost-content"],shreddit-crosspost-embed,[data-testid="crosspost"],shreddit-poll,shreddit-poll-post,shreddit-embed,iframe,shreddit-player,shreddit-player-2,faceplate-timeago,time';

const videoHosts =
  /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|streamable\.com|twitch\.tv|dailymotion\.com|dai\.ly|gfycat\.com|redgifs\.com|tiktok\.com|rumble\.com)$/i;

// r/name -> name; a profile's posts (u/name) are filed under its profile community, u_name.
export const cardCommunity = (card: Element) =>
  (card.getAttribute('subreddit-prefixed-name') || '').replace(/^r\//i, '').replace(/^u\//i, 'u_');

export const nsfwCard = (card: Element) =>
  ['nsfw', 'is-nsfw', 'over-18'].some(
    (name) => card.hasAttribute(name) && !/^(?:false|0)$/i.test(card.getAttribute(name)!)
  ) || Boolean(card.querySelector('[slot="ssr-post-content-header"] [icon-name="nsfw-fill-12"]'));

export function externalVideo(unit: Element) {
  const direct = unit.getAttribute?.('content-href') || unit.getAttribute?.('url') || '';
  const domain = String(unit.getAttribute?.('domain') || '').replace(/^www\./i, '');
  try {
    if (direct && videoHosts.test(new URL(direct, location.href).hostname)) return true;
  } catch {}
  if (domain && videoHosts.test(domain)) return true;
  for (const link of unit.querySelectorAll('a[href]')) {
    try {
      if (videoHosts.test(new URL(link.getAttribute('href')!, location.href).hostname)) return true;
    } catch {}
  }
  return false;
}

export function mediaType(unit: Element) {
  const explicit = globalThis.RTFeedFilters!.inferType(unit.querySelector('[post-type]') || unit);
  if (explicit === 'video' || explicit === 'gif' || explicit === 'gallery') return explicit;
  if (unit.querySelector('shreddit-gallery-carousel,[data-testid="galleryIcon"],a[href^="/gallery/"]'))
    return 'gallery';
  const image = unit.querySelector('img[data-post-media-primary]');
  const source = image?.getAttribute('src') || '';
  if (/\.gif(?:[?#]|$)|[?&]format=gif(?:&|$)/i.test(source)) return 'gif';
  if (
    unit.querySelector('[data-testid="videoIcon"],shreddit-player,shreddit-player-2,video') ||
    externalVideo(unit)
  )
    return 'video';
  if (explicit === 'image') return 'image';
  return image ? 'image' : '';
}

export function cardTimestamp(card: Element) {
  const raw =
    card.getAttribute('created-timestamp') ||
    card.querySelector('faceplate-timeago[ts]')?.getAttribute('ts') ||
    card.querySelector('time[datetime]')?.getAttribute('datetime') ||
    '';
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}
export const formatDay = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });

export function cardFlair(node: Element) {
  const link = node.querySelector<HTMLAnchorElement>('a[href*="flair_name"]');
  const label = link && feedFlair(new URL(link.href));
  return label || flairName((node.querySelector('.flair-content') || node).textContent);
}

type ArchivePostFacts = Partial<
  Pick<RTNormalizedPost, 'domain' | 'flair' | 'fullname' | 'id' | 'kind' | 'over18' | 'url'>
> & {
  nsfw?: boolean;
  link_flair_text?: string;
};

const isExternalVideoPost = (post: ArchivePostFacts) => {
  const domain = String(post?.domain || '').replace(/^www\./i, '');
  if (domain && videoHosts.test(domain)) return true;
  try {
    return Boolean(
      post?.url && videoHosts.test(new URL(post.url, location.href).hostname.replace(/^www\./i, ''))
    );
  } catch {
    return false;
  }
};
export function matchesArchivePost(
  post: ArchivePostFacts,
  wanted: ReadonlySet<string>,
  flair: string,
  nsfw: boolean
) {
  if (!post || post.kind === 'comment') return false;
  if (nsfw && !(post.over18 || post.nsfw)) return false;
  if (flair && fold(post.flair ?? post.link_flair_text ?? '') !== flair) return false;
  if (wanted.size) {
    const type = globalThis.RTFeedFilters!.inferType(post);
    if (
      !wanted.has(type) &&
      !(wanted.has('video') && (type === 'embed' || type === 'link') && isExternalVideoPost(post))
    )
      return false;
  }
  return true;
}
export const archivePostKey = (item: Pick<ArchivePostFacts, 'fullname' | 'id'> | null | undefined) =>
  item?.fullname || (item?.id ? 't3_' + String(item.id).replace(/^t3_/i, '') : '');
export const archiveNodeKey = (card: Element | null | undefined) => {
  const id = card?.id || '';
  if (id) return /^t3_/i.test(id) ? id : 't3_' + id;
  return card?.getAttribute?.('permalink') || '';
};
