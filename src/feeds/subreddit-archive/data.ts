import type {
  ArchiveRead,
  ArchiveRedditRead,
  ArchiveResponse,
  ArchiveTimer,
  CommunityCacheEntry,
  CommunityKind
} from '../subreddit-archive-types';
import { unavailable, unavailableTitle } from './notice';

export async function defaultSettings() {
  const response = await (globalThis.RTCore?.settings.getResponse() ||
    chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
  const s = response?.settings;
  return {
    enabled:
      response?.ok === true &&
      s?.postDiscovery !== false &&
      s?.archiveDiscovery === true &&
      s?.subredditArchive === true,
    automatic: s?.subredditArchiveAutomatic === true
  };
}
export async function archiveRead(message: Parameters<ArchiveRead>[0]): Promise<ArchiveResponse> {
  let timer: ArchiveTimer | undefined;
  try {
    const answer: ArchiveResponse = await Promise.race([
      chrome.runtime.sendMessage({ scope: 'rt-posts', ...message, pageUrl: location.href }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Archive request took too long. Try again.')), 16000);
      })
    ]);
    if (!answer?.ok)
      throw Object.assign(Error(answer?.error || 'Archive unavailable.'), {
        code: answer?.code,
        retryAt: answer?.retryAt
      });
    return answer;
  } finally {
    clearTimeout(timer);
  }
}
export const communityCache = new Map<string, CommunityCacheEntry>(),
  COMMUNITY_CACHE_MAX = 50,
  COMMUNITY_TTL = 10 * 60 * 1000,
  COMMUNITY_RETRY_TTL = 10000;
export function communityAccountScope() {
  const app = document.querySelector('shreddit-app');
  return (app?.getAttribute('user-logged-in') || '') + ':' + (app?.getAttribute('logged-in-user-id') || '');
}
export async function defaultCommunityState(name: string, reddit: ArchiveRedditRead): Promise<CommunityKind> {
  const slug = name.toLowerCase(),
    modal = document.querySelector('guard-community-modal[subredditname]');
  if (modal?.getAttribute('subredditname')?.toLowerCase() === slug) return unavailable(modal);

  const account = communityAccountScope(),
    key = account + '|' + slug,
    now = Date.now(),
    saved = communityCache.get(key);
  if (saved && (saved.inFlight || saved.expires > now)) {
    communityCache.delete(key);
    communityCache.set(key, saved);
    return saved.pending!;
  }
  const entry: CommunityCacheEntry = { inFlight: true, expires: now + COMMUNITY_RETRY_TTL };
  communityCache.set(key, entry);
  while (communityCache.size > COMMUNITY_CACHE_MAX)
    communityCache.delete(communityCache.keys().next().value!);
  entry.pending = (async () => {
    try {
      const result = await reddit({ action: 'community-state', name });
      if (account !== communityAccountScope()) return '';
      const title = typeof result?.title === 'string' && result.title.length <= 160 ? result.title : '';
      const kind = unavailableTitle(title);
      if (kind || result?.live === true || /\bis quarantined\.?$/i.test(title))
        entry.expires = Date.now() + COMMUNITY_TTL;
      return kind;
    } catch {
      return '';
    } finally {
      entry.inFlight = false;
    }
  })();
  return entry.pending;
}
