/* Reddit's native direct, lite-vimeo, and lite-youtube embed wrappers. */

export const EMBED = 'shreddit-embed[providername="YouTube"]';
export const ANY_EMBED = 'shreddit-embed';

// Other providers (Streamable, Twitch, Dailymotion, …): Reddit renders their oEmbed iframe directly in the embed.
export const rawFrame = (embed: Element | null | undefined) => {
  const frame = embed?.shadowRoot?.querySelector?.('iframe');
  return frame && !frame.closest('lite-youtube,lite-vimeo') ? frame : null;
};
export const embedOfFrame = (frame: HTMLIFrameElement) => {
  const root = frame.getRootNode();
  const host = 'host' in root ? (root as ShadowRoot).host : undefined;
  if (host?.matches(ANY_EMBED)) return host as HTMLElement;
  const parent = host?.getRootNode();
  return parent && 'host' in parent ? ((parent as ShadowRoot).host as HTMLElement) : undefined;
};
// Vimeo: Reddit renders its own lite-vimeo placeholder (read from Reddit's code 2026-11-19): a click adds
// player.vimeo.com/video/<id>?dnt=1 inside its shadow root, with autoplay=1 only when it has both autoload and autoplay.
export const vimeoLite = (embed: Element | null | undefined) =>
  embed?.shadowRoot?.querySelector<HTMLElement>('lite-vimeo') || null;
// The player frame that can be driven: a plain provider iframe, or Vimeo's once lite-vimeo made it (activate: make it
// now, playing with the requested sound state).
export function controlFrame(embed: Element | null | undefined, activate: '' | 'muted' | 'audible' = '') {
  const raw = rawFrame(embed);
  if (raw) return raw;
  const lite = vimeoLite(embed);
  if (!lite) return null;
  let frame = lite.shadowRoot?.querySelector('iframe') || null;
  if (!frame && activate) {
    lite.setAttribute('autoload', '');
    lite.setAttribute('autoplay', 'autoplay');
    lite.click();
    frame = lite.shadowRoot?.querySelector('iframe') || null;
    if (frame) {
      try {
        const url = new URL(frame.getAttribute('src')!);
        url.searchParams.set('autoplay', '1');
        url.searchParams.set('muted', activate === 'muted' ? '1' : '0');
        allowAutoplay(frame);
        frame.setAttribute('src', url.href);
      } catch {}
    }
  }
  return frame;
}
export const youTubeLite = (embed: Element | null | undefined) =>
  embed?.shadowRoot?.querySelector<HTMLElement>('lite-youtube') || null;
// A YouTube embed Reddit renders as its lite-youtube player (driven through YouTube's API). A YouTube playlist comes
// through Embedly instead (an ordinary provider frame): sent down the YouTube path, its preview found no player and
// was cancelled at once, so it never played on hover (measured in Brave 2026-12-03).
export const liteYouTube = (embed: Element | null | undefined) =>
  Boolean(embed?.matches?.(EMBED) && youTubeLite(embed));
export const youTubeFrame = (embed: Element | null | undefined) => {
  const lite = youTubeLite(embed);
  return lite?.querySelector?.('iframe') || lite?.shadowRoot?.querySelector?.('iframe') || null;
};
// A player reloaded to start by itself may play sound only if its frame is allowed to autoplay (Reddit's Embedly
// frames are; a RedGIFs one may not be). The permission applies from its next load.
export function allowAutoplay(frame: HTMLIFrameElement) {
  const allow = frame.getAttribute('allow') || '';
  if (!/(^|;)\s*autoplay\b/.test(allow))
    frame.setAttribute(
      'allow',
      (allow.trim() ? allow.trim().replace(/;?$/, '; ') : '') + 'autoplay; fullscreen; picture-in-picture'
    );
}
export function templateAddress(embed: Element) {
  for (const name of ['embedly-iframe', 'embed-html', 'html']) {
    const src = /<iframe\b[^>]*\ssrc\s*=\s*(['"])(.*?)\1/i.exec(embed.getAttribute(name) || '')?.[2];
    if (src) return src.replaceAll('&amp;', '&');
  }
  return '';
}
export function embedAddress(embed: Element) {
  const frame = controlFrame(embed),
    lite = vimeoLite(embed);
  const original = frame?.dataset.rtSrc || frame?.getAttribute('src') || templateAddress(embed);
  const vimeo = lite?.getAttribute('videoid') || lite?.getAttribute('video-id');
  try {
    return new URL(original || (/^\d+$/.test(vimeo || '') ? 'https://player.vimeo.com/video/' + vimeo : ''));
  } catch {
    return null;
  }
}
export const sourceAddress = (url: URL | null | undefined) =>
  url?.hostname === 'cdn.embedly.com' ? url.searchParams.get('src') : url?.href;
