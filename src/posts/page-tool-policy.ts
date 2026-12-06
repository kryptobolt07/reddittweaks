export type PageTool = 'raffle' | 'redaction' | 'moderation';

const supportedHosts = new Set(['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com']);

export function moderationCommunity(path: string): string | null {
  return /^\/r\/([A-Za-z0-9_]{2,21})(?:\/(?:hot|new|top|rising|best))?\/?$/i.exec(path)?.[1] || null;
}

export function redditPage(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      supportedHosts.has(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port
      ? url
      : null;
  } catch {
    return null;
  }
}
