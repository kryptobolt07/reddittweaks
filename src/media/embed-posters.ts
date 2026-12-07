import { embedAddress, templateAddress, vimeoLite, youTubeLite } from './embed-frames';

export const posterOK = (url: unknown): url is string =>
  typeof url === 'string' && url.length <= 2048 && /^https:\/\/[^\s"'()\\]+$/.test(url);
export const thumbAttrs = (node: Element | null | undefined) =>
  ['poster', 'thumbnail-url', 'thumbnail', 'preview-image', 'preview-url'].map((name) =>
    node?.getAttribute(name)
  );
export function embedPosters(embed: Element) {
  const url = embedAddress(embed),
    lite = vimeoLite(embed) || youTubeLite(embed);
  const image =
    lite?.shadowRoot?.querySelector('img') ||
    embed.shadowRoot?.querySelector('img:not([data-rt-parked-still],[data-rt-pre-still])');
  let markup: URL | undefined;
  try {
    markup = new URL(templateAddress(embed));
  } catch {}
  const widgetImages = [url, markup].map((address) =>
    address?.hostname === 'cdn.embedly.com' ? address.searchParams.get('image') : ''
  );
  const style = lite?.getAttribute('style') || '';
  return [
    ...thumbAttrs(embed),
    ...thumbAttrs(lite),
    image?.currentSrc || image?.src,
    ...widgetImages,
    /url\(['"]?(https:\/\/[^'"()\s]+)['"]?\)/.exec(style)?.[1]
  ].filter(posterOK);
}
// A still from Reddit's own feed partial for one post (/svc/shreddit/partial-feed-post/t3_<id>, measured 2026-12-06):
// a player's poster, the post's image, or an embed's thumbnail. Reddit refuses the batched lookups (/api/info.json,
// /by_id: HTTP 403, measured 2026-11-20) and the per-post /comments/<id>.json is a legacy endpoint, so these go one at
// a time, spaced out, and stop for a while on a refusal.
let stillsPausedUntil = 0;
// YouTube embeds carry no picture in the partial. Their still is YouTube's standard thumbnail for the video ID in the
// embed's own address: the same i.ytimg.com image Reddit's post data named (oembed thumbnail_url), with no request.
const youtubeStill = (address: string | null | undefined) => {
  try {
    const url = new URL(address!);
    if (!/^(?:www\.)?youtube(?:-nocookie)?\.com$/.test(url.hostname)) return '';
    const id = /^\/embed\/([A-Za-z0-9_-]{11})$/.exec(url.pathname)?.[1];
    return id ? 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg' : '';
  } catch {
    return '';
  }
};
function partialPostStills(html: string) {
  if (typeof html !== 'string' || !html) return [];
  const out: string[] = [];
  const add = (url: string | null | undefined) => {
    const clean = typeof url === 'string' ? url.replace(/&amp;/gi, '&').trim() : '';
    if (
      posterOK(clean) &&
      !/(?:\/avatars\/|snoovatar|icon-|\.svg(?:$|\?))/i.test(clean) &&
      !out.includes(clean)
    )
      out.push(clean);
  };
  const doc = globalThis.RTRuntime.parseHtml(html);
  for (const embed of doc.querySelectorAll('shreddit-embed')) {
    for (const attr of thumbAttrs(embed)) add(attr);
    const t = templateAddress(embed);
    if (t) {
      try {
        const u = new URL(t);
        if (u.hostname === 'cdn.embedly.com') {
          add(u.searchParams.get('image'));
          add(youtubeStill(u.searchParams.get('src')));
        }
      } catch {}
      add(youtubeStill(t));
    }
  }
  for (const node of doc.querySelectorAll(
    '[poster],[thumbnail-url],[thumbnail],[preview-image],[preview-url]'
  ))
    for (const attr of thumbAttrs(node)) add(attr);
  for (const player of doc.querySelectorAll('shreddit-player[preview],shreddit-player-2[preview]'))
    add(player.getAttribute('preview'));
  for (const img of doc.querySelectorAll(
    '[slot="post-media-container"] img[src],[slot="thumbnail"] img[src],shreddit-embed img[src],shreddit-player-2 img[src],img[src*="redd.it/"]'
  ))
    add(img.getAttribute('src'));
  return out;
}
type FoundPoster = (id: string, urls: string | string[], provider?: boolean) => void;

// Two reads at a time, in the order given (nearest the screen first); each still is reported as soon as it's read.
async function readPostStills(
  ids: readonly string[],
  onFound: FoundPoster,
  wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
) {
  const out: Record<string, string[]> = {};
  const queue = [...ids];
  const worker = async () => {
    while (queue.length && Date.now() >= stillsPausedUntil) {
      const id = queue.shift()!,
        cleanId = id.replace(/^t3_/, '');
      try {
        // Firefox content scripts fetch as the extension; content.fetch reads as the page, like Chrome's.
        const page = (globalThis as typeof globalThis & { content?: Pick<Window, 'fetch'> }).content;
        const read = page?.fetch ? page.fetch.bind(page) : fetch;
        const part = await read(
          new URL('/svc/shreddit/partial-feed-post/t3_' + cleanId, location.origin).href,
          {
            credentials: 'include',
            headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' }
          }
        );
        if (part.status === 403 || part.status === 429) {
          stillsPausedUntil = Date.now() + 300000;
          break;
        }
        if (part.ok) {
          const html = await part.text();
          let urls = partialPostStills(html);
          // An embed Reddit gives no picture in its card (RedGIFs, Streamable, Vimeo…): the compact card carries
          // Reddit's own small thumbnail (external-preview.redd.it, 140×105, measured 2026-12-06).
          if (!urls.length && /<shreddit-embed\b/i.test(html) && Date.now() >= stillsPausedUntil) {
            const compact = await read(
              new URL('/svc/shreddit/partial-feed-post/t3_' + cleanId + '?fvt=compactView', location.origin)
                .href,
              {
                credentials: 'include',
                headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' }
              }
            );
            if (compact.status === 403 || compact.status === 429) {
              stillsPausedUntil = Date.now() + 300000;
              break;
            }
            if (compact.ok) urls = partialPostStills(await compact.text());
          }
          if (urls.length) {
            out[id] = urls;
            onFound?.(id, urls);
          }
        }
      } catch {}
      if (queue.length) await wait(150);
    }
  };
  await Promise.all([worker(), worker()]);
  return out;
}
export async function readPosters(
  ids: readonly string[],
  sources: ReadonlyMap<string, string | null | undefined>,
  onFound: FoundPoster
) {
  const items = ids.flatMap((id) => (sources.get(id) ? [[id, sources.get(id)]] : []));
  const api = globalThis.browser || globalThis.chrome;
  let found: Record<string, unknown> = {};
  try {
    found =
      (items.length ? await api?.runtime?.sendMessage?.({ scope: 'rt-embed-posters', items }) : {}) || {};
  } catch {}
  for (const [id, url] of Object.entries(found)) if (posterOK(url)) onFound?.(id, url, true);
  const missing = ids.filter((id) => !posterOK(found[id]));
  return missing.length ? { ...found, ...(await readPostStills(missing, onFound)) } : found;
}
