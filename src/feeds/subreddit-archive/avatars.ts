import { MAX_DEPTH, TOP_BATCH } from './constants';
import type { SubredditArchive } from './controller';
import { make } from './dom';

// Reddit's default avatars (one of eight) for authors whose archive record has no avatar.
export const DELETED_AVATAR = 'https://www.redditstatic.com/shreddit/assets/snoovatar-back-64x64px.png';
export const defaultAvatar = (name: string, size: number, href?: string) => {
  if (!globalThis.RTPostModel?.validateUsername(name)) {
    const img = make('img', 'rounded-full shrink-0 rt-avatar-img rt-avatar-deleted');
    img.src = DELETED_AVATAR;
    img.alt = '';
    img.width = img.height = size;
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.style.width = img.style.height = size + 'px';
    return img;
  }
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const img = make('img', 'rounded-full shrink-0 rt-avatar-img');
  img.src = 'https://www.redditstatic.com/avatars/defaults/v2/avatar_default_' + (hash % 8) + '.png';
  img.alt = '';
  img.width = img.height = size;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  if (globalThis.RTPostModel?.validateUsername(name)) img.dataset.rtAvatarUser = name;
  img.style.width = img.style.height = size + 'px';
  if (!href) return img;
  const a = make('a', 'flex items-center mt-2xs');
  a.href = href;
  a.setAttribute('aria-label', name + "'s profile");
  a.append(img);
  return a;
};
// Real profile pictures come from Reddit's own image hosts only (same rule as thread restore).
export const avatarHosts = new Set([
  'styles.redditmedia.com',
  'i.redd.it',
  'preview.redd.it',
  'cf.preview.redd.it',
  'www.redditstatic.com'
]);
export const safeAvatar = (value: unknown) => {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      avatarHosts.has(url.hostname) &&
      (!url.pathname.includes('/snoovatar/avatars/') || /-headshot\.[a-z]+$/i.test(url.pathname))
      ? url.href
      : '';
  } catch {
    return '';
  }
};
export const avatarSelector = 'img[data-rt-avatar-user]:not([data-rt-avatar-watched])';

export const avatarsMethods = {
  // Reddit-like comment tree: best-first (score, as the archive has no "Best"), TOP_BATCH top-level comments,
  // a few replies per comment with "N more replies", and at most MAX_DEPTH+1 levels; deeper replies are a link
  // to that comment's own page. The focused comment's chain is always shown. Nodes are reused, never rebuilt.
  // Returning to the feed from a post: Reddit (or the browser) may scroll first, and the reused cards need a
  // layout pass. Re-apply the saved position for a short while, and stop as soon as the user scrolls.
  // Saved per history entry (Navigation API key): Back/Forward to that entry finds it, a new link to the feed
  // creates a new entry and starts at the top. Falls back to the community and filters where the API is missing.
  // Archive records carry no avatars: once a default avatar nears the screen, ask Reddit (through the page
  // bridge's hover-card lookup, which throttles itself) for that user's real picture. Deleted or suspended
  // accounts and accounts without one keep the default. One lookup per user per page.
  stopAvatarObservation(this: SubredditArchive) {
    this.avatarIO?.disconnect();
    this.avatarIO = undefined;
    for (const img of this.avatarWatching) img.removeAttribute('data-rt-avatar-watched');
    this.avatarWatching.clear();
    this.avatarCandidates.clear();
    this.avatarRescan = false;
    if (this.avatarSweep) (globalThis.cancelAnimationFrame || clearTimeout)(this.avatarSweep);
    this.avatarSweep = 0;
  },

  queueAvatars(this: SubredditArchive, records?: MutationRecord[]) {
    if (!records) this.avatarRescan = true;
    else
      for (const record of records) {
        // Nothing watched and no archive view: Reddit's own changes on every page need no walk.
        if (!this.avatarWatching.size && !this.mounted && !this.search) break;
        if (this.avatarWatching.size)
          for (const node of record.removedNodes) {
            if (node.nodeType !== 1 || node.isConnected) continue;
            for (const img of [
              node as HTMLImageElement,
              ...(node as Element).querySelectorAll<HTMLImageElement>('img[data-rt-avatar-watched]')
            ]) {
              if (!this.avatarWatching.delete(img)) continue;
              this.avatarIO!.unobserve(img);
              img.removeAttribute('data-rt-avatar-watched');
            }
          }
        if (this.avatarRescan) continue;
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1 || !node.isConnected) continue;
          if ((node as Element).matches(avatarSelector)) this.avatarCandidates.add(node as HTMLImageElement);
          for (const img of (node as Element).querySelectorAll<HTMLImageElement>(avatarSelector))
            this.avatarCandidates.add(img);
        }
      }
    if (this.avatarSweep || (!this.avatarRescan && !this.avatarCandidates.size)) return;
    this.avatarSweep = (globalThis.requestAnimationFrame || setTimeout)(() => {
      this.avatarSweep = 0;
      if (!this.dead) this.watchAvatars();
    });
  },

  watchAvatars(this: SubredditArchive) {
    const images = this.avatarRescan
      ? [...document.querySelectorAll<HTMLImageElement>(avatarSelector)]
      : [...this.avatarCandidates]
          .filter((img) => img.isConnected && img.matches(avatarSelector))
          .sort((a, b) =>
            a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
          );
    this.avatarRescan = false;
    this.avatarCandidates.clear();
    if (!images.length) return;
    if (!this.avatarIO && typeof IntersectionObserver === 'function')
      this.avatarIO = new IntersectionObserver(
        (entries) => {
          for (const entry of entries)
            if (entry.isIntersecting && this.avatarWatching.delete(entry.target as HTMLImageElement)) {
              this.avatarIO!.unobserve(entry.target);
              this.resolveAvatar(entry.target as HTMLImageElement);
            }
        },
        { rootMargin: '600px 0px' }
      );
    for (const img of images) {
      img.dataset.rtAvatarWatched = '';
      if (this.avatarIO) {
        this.avatarWatching.add(img);
        this.avatarIO.observe(img);
      } else this.resolveAvatar(img);
    }
  },

  resolveAvatar(this: SubredditArchive, img: HTMLImageElement) {
    const user = img.dataset.rtAvatarUser,
      key = user!.toLowerCase();
    this.avatarUrls ||= new Map();
    let lookup = this.avatarUrls.get(key);
    if (!lookup) {
      lookup = (async () => {
        for (let attempt = 0; attempt < 4; attempt++) {
          try {
            const result = await this.reddit({ action: 'user-avatar', username: user });
            if (!result?.deferred) return safeAvatar(result?.avatar);
            await new Promise((r) => setTimeout(r, Math.min(5000, result.retryAfterMs || 500)));
          } catch {
            return '';
          }
        }
        return null;
      })();
      // A deferred-out lookup (null) may be retried later; a definitive answer is kept.
      lookup.then((url) => {
        if (url === null && this.avatarUrls!.get(key) === lookup) this.avatarUrls!.delete(key);
      });
      if (this.avatarUrls.size >= 500) this.avatarUrls.delete(this.avatarUrls.keys().next().value!);
      this.avatarUrls.set(key, lookup);
    }
    // Suspended or deleted accounts answer with Reddit's profile artwork; posts and comments use its small snoo-back instead.
    lookup.then((url) => {
      if (!url) return;
      if (/^https:\/\/www\.redditstatic\.com\/shreddit\/assets\//.test(url)) {
        img.src = DELETED_AVATAR;
        img.classList.add('rt-avatar-deleted');
        return;
      }
      img.src = url;
      img.dataset.rtAvatarReal = '';
    });
  }
};
