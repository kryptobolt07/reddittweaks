/* Plain provider iframe protocols and autoplay flags. The controller validates message origin and frame ownership. */

export type FrameKind = 'playerjs' | 'youtube' | 'vimeo' | 'flags';
export type FrameCommand = 'play' | 'pause' | 'mute' | 'unmute';
export type FrameEvent = '' | 'play' | 'pause' | 'ready';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

const FLAGS: readonly [RegExp, Record<string, string>][] = [
  [/(^|\.)twitch\.tv$/i, { autoplay: 'true', muted: 'true' }],
  [/(^|\.)dailymotion\.com$/i, { autoplay: '1', mute: '1' }],
  [/./, { autoplay: '1', muted: '1', mute: '1' }]
];
// Control protocols of the players Reddit embeds as plain iframes (read from Reddit's stored embed code 2026-11-19):
// Embedly's wrapper (Streamable, Vimeo, Twitch, some YouTube) speaks player.js; YouTube's own player its iframe API
// (Reddit's embed code has enablejsapi=1); Vimeo's player its message API. RedGIFs and others take only address flags.
export function frameKind(frame: HTMLIFrameElement): FrameKind {
  let url;
  try {
    url = new URL(frame.getAttribute('src') || '', 'https://www.reddit.com');
  } catch {
    return 'flags';
  }
  if (/(^|\.)embedly\.com$/i.test(url.hostname)) return 'playerjs';
  if (/(^|\.)youtube(-nocookie)?\.com$/i.test(url.hostname) && url.searchParams.get('enablejsapi') === '1')
    return 'youtube';
  if (/^player\.vimeo\.com$/i.test(url.hostname)) return 'vimeo';
  return 'flags';
}
export function frameMessage(kind: FrameKind, method: FrameCommand): string | string[] {
  if (kind === 'playerjs') return JSON.stringify({ context: 'player.js', version: '0.0.11', method });
  // Vimeo keeps muted apart from volume: a player loaded with muted=1 stays silent at any volume until setMuted(false).
  if (kind === 'vimeo')
    return method === 'mute'
      ? [JSON.stringify({ method: 'setMuted', value: true })]
      : method === 'unmute'
        ? [JSON.stringify({ method: 'setMuted', value: false })]
        : JSON.stringify({ method });
  if (kind === 'youtube')
    return JSON.stringify({
      event: 'command',
      func: { play: 'playVideo', pause: 'pauseVideo', mute: 'mute', unmute: 'unMute' }[method],
      args: []
    });
  return '';
}
// The viewer's level (volume 0–1, muted) in a player's own protocol. YouTube and player.js count to 100.
export function levelMessages(kind: FrameKind, { volume, muted }: { volume: number; muted: boolean }) {
  const messages = [];
  if (kind === 'vimeo') {
    if (volume > 0) messages.push(JSON.stringify({ method: 'setVolume', value: volume }));
    if (muted) messages.push(JSON.stringify({ method: 'setMuted', value: true }));
  } else if (kind === 'youtube') {
    if (volume > 0)
      messages.push(
        JSON.stringify({ event: 'command', func: 'setVolume', args: [Math.round(volume * 100)] })
      );
    if (muted) messages.push(JSON.stringify({ event: 'command', func: 'mute', args: [] }));
  } else if (kind === 'playerjs') {
    const say = (method: string, value?: number) =>
      messages.push(
        JSON.stringify({
          context: 'player.js',
          version: '0.0.11',
          method,
          ...(value === undefined ? {} : { value })
        })
      );
    if (volume > 0) say('setVolume', Math.round(volume * 100));
    if (muted) say('mute');
  }
  return messages;
}
// What a player without our script says its level is now, or null.
export function frameLevel(kind: FrameKind, raw: unknown) {
  let data = raw;
  if (typeof data === 'string') {
    if (!/volume|muted/.test(data)) return null;
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!isRecord(data)) return null;
  const { event } = data;
  const info =
    kind === 'vimeo' && event === 'volumechange'
      ? data.data
      : kind === 'youtube' && (event === 'infoDelivery' || event === 'initialDelivery')
        ? data.info
        : null;
  if (!isRecord(info)) return null;
  const level = info.volume;
  const volume =
      typeof level === 'number' && Number.isFinite(level)
        ? Math.max(0, Math.min(1, kind === 'youtube' ? level / 100 : level))
        : undefined,
    muted = typeof info.muted === 'boolean' ? info.muted : undefined;
  return volume === undefined && muted === undefined ? null : { volume, muted };
}
// Whether a player's message says it started playing, or is ready for commands.
export function frameEvent(kind: FrameKind, raw: unknown): FrameEvent {
  let data = raw;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      return '';
    }
  }
  if (!isRecord(data)) return '';
  const { event, info } = data;
  if (kind === 'playerjs')
    return data.context !== 'player.js'
      ? ''
      : event === 'play'
        ? 'play'
        : event === 'pause' || event === 'ended'
          ? 'pause'
          : 'ready';
  if (kind === 'vimeo')
    return event === 'pause' || event === 'ended'
      ? 'pause'
      : event === 'play' || event === 'ready'
        ? event
        : '';
  if (kind === 'youtube') {
    const state =
      event === 'onStateChange' ? info : event === 'infoDelivery' && isRecord(info) ? info.playerState : null;
    return state === 1 ? 'play' : state === 0 || state === 2 ? 'pause' : event === 'onReady' ? 'ready' : '';
  }
  return '';
}
export function idleSource(src: string): string {
  let url;
  try {
    url = new URL(src);
  } catch {
    return src;
  }
  if (/(^|\.)embedly\.com$/i.test(url.hostname) && url.searchParams.get('src'))
    url.searchParams.set('src', idleSource(url.searchParams.get('src')!));
  for (const key of ['autoplay', 'auto_play'])
    if (['1', 'true'].includes(url.searchParams.get(key)!)) url.searchParams.delete(key);
  return url.href;
}
export function isYouTubeSource(src: string): boolean {
  let url;
  try {
    url = new URL(src);
  } catch {
    return false;
  }
  if (/(^|\.)embedly\.com$/i.test(url.hostname) && url.searchParams.get('src'))
    return isYouTubeSource(url.searchParams.get('src')!);
  return /(^|\.)youtube(-nocookie)?\.com$/i.test(url.hostname);
}
export function flagged(src: string, sound: boolean): string {
  let url;
  try {
    url = new URL(src);
  } catch {
    return src;
  }
  // Embedly's wrapper: the flags belong on the provider's own address inside it.
  if (/(^|\.)embedly\.com$/i.test(url.hostname) && url.searchParams.get('src')) {
    url.searchParams.set('src', flagged(url.searchParams.get('src')!, sound));
    return url.href;
  }
  const flags = FLAGS.find(([host]) => host.test(url.hostname))![1];
  for (const [key, value] of Object.entries(flags)) {
    if (!sound || key === 'autoplay') url.searchParams.set(key, value);
    else if (value === 'true') url.searchParams.set(key, 'false');
    else url.searchParams.delete(key);
  }
  return url.href;
}
