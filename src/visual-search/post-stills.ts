/* Media identifiers and permitted stills derived from Reddit's post markup. */

const REDDIT_STILL_HOSTS = new Set([
  'i.redd.it',
  'preview.redd.it',
  'cf.preview.redd.it',
  'external-preview.redd.it'
]);
export function redditImage(value: unknown) {
  try {
    const url = new URL(String(value || '').replace(/&amp;/gi, '&'));
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      REDDIT_STILL_HOSTS.has(url.hostname)
      ? url.href
      : '';
  } catch {
    return '';
  }
}

// Read Reddit's own copy of a post's still from its feed partial (/svc/shreddit/partial-feed-post/t3_<id>): a player's
// poster or the post's image, on Reddit's image hosts only. The legacy /comments/<id>.json is no longer read.
export async function postStill(postId: unknown) {
  const id = String(postId || '')
    .replace(/^t3_/i, '')
    .toLowerCase();
  if (!/^[a-z0-9]{1,12}$/.test(id)) return '';
  const pick = (list: (string | null)[]) => list.map(redditImage).find(Boolean) || '';
  // The card first; an embed without a picture there has Reddit's small thumbnail in the compact card.
  for (const view of ['', '?fvt=compactView']) {
    try {
      const res = await fetch(
        new URL('/svc/shreddit/partial-feed-post/t3_' + id + view, location.origin).href,
        {
          credentials: 'include',
          headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' }
        }
      );
      if (!res.ok) return '';
      const doc = globalThis.RTRuntime.parseHtml(await res.text());
      const urls: (string | null)[] = [];
      for (const node of doc.querySelectorAll(
        '[poster],[thumbnail-url],[thumbnail],[preview-image],[preview-url]'
      ))
        for (const name of ['poster', 'thumbnail-url', 'thumbnail', 'preview-image', 'preview-url'])
          urls.push(node.getAttribute(name));
      for (const player of doc.querySelectorAll('shreddit-player[preview],shreddit-player-2[preview]'))
        urls.push(player.getAttribute('preview'));
      for (const img of doc.querySelectorAll('img[src]'))
        if (!/(?:\/avatars\/|snoovatar|icon|\.svg(?:$|\?))/i.test(img.getAttribute('src') as string))
          urls.push(img.getAttribute('src'));
      const still = pick(urls);
      if (still || !doc.querySelector('shreddit-embed')) return still;
    } catch {
      return '';
    }
  }
  return '';
}

// Reddit renders an embed's player lazily inside its own shadow root, but every shreddit-embed carries the
// provider's player address in its html attribute from the start. YouTube's still comes from the video id
// and embedly widgets name their still in an image parameter.
function embedAddressStills(html: unknown) {
  const src = /\bsrc=["']([^"']+)["']/i.exec(String(html || ''))?.[1]?.replace(/&amp;/gi, '&') || '';
  let url;
  try {
    url = new URL(src);
  } catch {
    return [];
  }
  const youtube =
    /(^|\.)(youtube(?:-nocookie)?\.com)$/i.test(url.hostname) &&
    /^\/embed\/([A-Za-z0-9_-]{6,20})$/.exec(url.pathname)?.[1];
  if (youtube) return ['https://i.ytimg.com/vi/' + youtube + '/hqdefault.jpg'];
  if (url.hostname === 'cdn.embedly.com' && url.searchParams.get('image'))
    return [url.searchParams.get('image')];
  return [];
}

// Any of YouTube's stills (webp, other sizes) as the one picture the extension may read for it. Reddit's page itself
// may not fetch from YouTube at all.
export function youtubeStill(value: unknown) {
  try {
    const url = new URL(String(value || '').replace(/&amp;/gi, '&'));
    const id =
      url.protocol === 'https:' &&
      /(^|\.)ytimg\.com$/i.test(url.hostname) &&
      /^\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\//.exec(url.pathname)?.[1];
    return id ? 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg' : '';
  } catch {
    return '';
  }
}

export function extractPostMedia(post: Element | null | undefined) {
  const DownloadModel = globalThis.RTDownloadModel;
  const postId = String(post?.getAttribute?.('id') || post?.getAttribute?.('post-id') || '')
    .replace(/^t3_/i, '')
    .toLowerCase();
  const rawPermalink = post?.getAttribute?.('permalink') || '';
  const subMatch = /^\/r\/([A-Za-z0-9_]{2,24})\//i.exec(rawPermalink);
  const subAttr = String(post?.getAttribute?.('subreddit-prefixed-name') || '')
    .replace(/^r\//i, '')
    .replace(/^u\//i, 'u_');
  const subreddit = (subMatch?.[1] || subAttr || '').toLowerCase();
  const title = String(
    post?.getAttribute?.('post-title') || post?.querySelector?.('[slot="title"]')?.textContent || ''
  )
    .trim()
    .slice(0, 300);

  let fallbackImageUrl = '',
    part = '';
  const type = String(post?.getAttribute?.('post-type') || '').toLowerCase();
  if (DownloadModel?.mediaFor && (type === 'image' || type === 'gallery')) {
    // A gallery is searched with the image on screen, not always its first.
    const current = type === 'gallery' ? DownloadModel.galleryCurrent?.(post) : null;
    fallbackImageUrl = redditImage(current?.url);
    if (fallbackImageUrl && current!.index > 0) part = String(current!.index + 1);
    if (!fallbackImageUrl) fallbackImageUrl = redditImage(DownloadModel.mediaFor(post)?.items?.[0]?.url);
  }
  if (!fallbackImageUrl) {
    const player = post?.querySelector?.('shreddit-player, shreddit-player-2');
    const poster =
      player?.getAttribute?.('poster') ||
      player?.shadowRoot?.querySelector?.('video')?.getAttribute?.('poster') ||
      '';
    fallbackImageUrl = redditImage(poster);
  }
  if (!fallbackImageUrl) {
    const container = post?.querySelector?.('[slot="post-media-container"]') || post;
    for (const img of container?.querySelectorAll?.('img') || []) {
      if (img.classList?.contains('rt-media-backdrop')) continue;
      const candidate = img.currentSrc || img.getAttribute('src') || img.getAttribute('data-src') || '';
      fallbackImageUrl = redditImage(candidate);
      if (fallbackImageUrl) break;
    }
  }
  // Embedded media (YouTube, Vimeo, Streamable and others): infini.wtf only indexes Reddit-hosted media, so these are
  // searched with their still. Reddit's own copy of it (external-preview.redd.it) first, then the provider's.
  const embed = !fallbackImageUrl ? post?.querySelector?.('shreddit-embed') : null;
  if (embed) {
    const httpsImage = (u: unknown) => {
      try {
        const parsed = new URL(String(u || '').replace(/&amp;/gi, '&'));
        return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : '';
      } catch {
        return '';
      }
    };
    const lite =
      embed.querySelector?.('lite-youtube,lite-vimeo') ||
      embed.shadowRoot?.querySelector?.('lite-youtube,lite-vimeo');
    const candidates = [
      ...[
        ...(post!.querySelectorAll<HTMLImageElement>('img[slot="thumbnail"],img[data-post-media-primary]') ||
          [])
      ].map((img) => img.currentSrc || img.getAttribute('src') || ''),
      ...['poster', 'thumbnail-url', 'thumbnail', 'preview-image', 'preview-url'].flatMap((name) => [
        embed.getAttribute?.(name),
        lite?.getAttribute?.(name)
      ]),
      lite?.shadowRoot?.querySelector?.('img')?.getAttribute?.('src'),
      /url\(['"]?(https:\/\/[^'"()\s]+)['"]?\)/.exec(lite?.getAttribute?.('style') || '')?.[1],
      // Stills the extension's own embed handling already drew over the player.
      ...[
        ...(embed.shadowRoot?.querySelectorAll<HTMLImageElement>(
          'img[data-rt-pre-still],img[data-rt-parked-still]'
        ) || [])
      ].map((img) => img.currentSrc || img.getAttribute('src') || ''),
      ...embedAddressStills(embed.getAttribute?.('html') || '')
    ].filter(Boolean);
    fallbackImageUrl =
      candidates.map(redditImage).find(Boolean) ||
      candidates.map(youtubeStill).find(Boolean) ||
      candidates.map(httpsImage).find(Boolean) ||
      '';
  }
  return { postId, subreddit, title, fallbackImageUrl, embed: Boolean(embed), ...(part ? { part } : {}) };
}
