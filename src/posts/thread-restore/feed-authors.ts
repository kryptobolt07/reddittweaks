import type { ThreadRestore } from './controller';
import { env } from './env';
import { pendingAuthor, postAuthorLabel, unmarkAuthor } from './helpers';
import type { ArchiveError, FeedAuthors } from './types';

export const feedAuthorMethods = {
  scanFeedAuthors(this: ThreadRestore) {
    const subreddit = env.M.filteredCommunity(new URL(location.href));
    if (this.feedAuthors?.subreddit !== subreddit) this.clearFeedAuthors();
    if (!subreddit || document.documentElement.hasAttribute('data-rt-subreddit-archive')) return;
    const feed = document.querySelector('main shreddit-feed');
    if (!feed) return;
    const reload = feed.getAttribute('reload-url');
    if (reload) {
      const name = new URL(reload, location.href).searchParams.get('name');
      if (name && name.toLowerCase() !== subreddit) return;
    }
    if (!this.feedAuthors) {
      const state: FeedAuthors = (this.feedAuthors = {
        subreddit,
        patches: new env.M.WeakElementMap(),
        watching: new Set(),
        wanted: new Map(),
        timer: null,
        busy: false,
        pausedUntil: 0
      });
      if (typeof IntersectionObserver === 'function')
        state.observer = new IntersectionObserver(
          (entries) => {
            for (const { target, isIntersecting } of entries)
              if (isIntersecting && this.feedPostVisible(target)) {
                state.observer!.unobserve(target);
                state.watching.delete(target);
                state.wanted.set(target.id.slice(3).toLowerCase(), target);
              }
            this.scheduleFeedAuthors(state);
          },
          { rootMargin: '400px 0px' }
        );
    }
    const state = this.feedAuthors;
    for (const post of state.watching)
      if (!post.isConnected) {
        state.observer!.unobserve(post);
        state.watching.delete(post);
      }
    for (const [post, patch] of state.patches)
      if (!post.isConnected || !patch.link.isConnected) {
        if (patch.link.parentNode) patch.link.replaceWith(patch.label);
        state.patches.delete(post);
      }
    for (const post of feed.querySelectorAll('shreddit-post[id^="t3_"]')) {
      if (
        state.watching.has(post) ||
        state.patches.has(post) ||
        !this.feedPostVisible(post) ||
        !postAuthorLabel(post)
      )
        continue;
      const name = post.getAttribute('subreddit-name') || post.getAttribute('subreddit-prefixed-name');
      if (name && name.replace(/^r\//i, '').toLowerCase() !== subreddit) continue;
      const id = post.id.slice(3).toLowerCase();
      if (!env.M.validateId(id)) continue;
      if (this.postAuthors.has(id)) {
        const author = this.postAuthors.get(id),
          patch = author && this.restorePostAuthor(post, author);
        if (patch) state.patches.set(post, patch);
      } else if (state.watching.has(post) || state.wanted.has(id)) continue;
      else if (state.observer) {
        state.watching.add(post);
        state.observer.observe(post);
      } else state.wanted.set(id, post);
    }
    if (!state.observer) return this.flushFeedAuthors(state);
  },

  feedPostVisible(this: ThreadRestore, post: Element) {
    return post.isConnected && !post.closest('[hidden],[inert],[data-rt-community-filtered],[data-rt-ui]');
  },

  scheduleFeedAuthors(this: ThreadRestore, state: FeedAuthors) {
    if (this.feedAuthors !== state || !state.wanted.size || state.timer || state.busy) return;
    state.timer = setTimeout(
      () => {
        state.timer = null;
        this.flushFeedAuthors(state);
      },
      Math.max(120, state.pausedUntil - Date.now())
    );
  },

  async flushFeedAuthors(this: ThreadRestore, state: FeedAuthors) {
    if (
      this.feedAuthors !== state ||
      !this.enabled() ||
      state.busy ||
      state.pausedUntil > Date.now() ||
      env.M.filteredCommunity(new URL(location.href)) !== state.subreddit
    )
      return;
    const ids: string[] = [],
      posts = new Map<string, Element>();
    for (const [id, post] of state.wanted) {
      state.wanted.delete(id);
      if (this.feedPostVisible(post) && postAuthorLabel(post) && !this.postAuthors.has(id)) {
        ids.push(id);
        posts.set(id, post);
      }
      if (ids.length === 25) break;
    }
    if (!ids.length) return;
    state.busy = true;
    // Skeletons in the asked cards' author slots until the answer (or pendingMs).
    const labels = ids.map((id) => postAuthorLabel(posts.get(id)!)).filter(Boolean) as Element[];
    for (const label of labels) label.setAttribute(pendingAuthor, '');
    const release = () => {
      for (const label of labels) unmarkAuthor(label);
    };
    this.later(release);
    try {
      const result = await this.archive({
        action: 'archive-feed-authors',
        subreddit: state.subreddit,
        ids
      });
      if (
        this.feedAuthors !== state ||
        !this.enabled() ||
        env.M.filteredCommunity(new URL(location.href)) !== state.subreddit
      )
        return;
      if (result?.ok === false) throw result;
      for (const id of ids) {
        const row = result.posts?.find(
          (post) =>
            post.id === id &&
            post.subreddit?.toLowerCase() === state.subreddit &&
            env.M.validateUsername(post.author)
        );
        this.cachePostAuthor(id, row?.author || null);
      }
      this.scanFeedAuthors();
    } catch (error) {
      state.pausedUntil = (error as ArchiveError | null)?.retryAt || Date.now() + this.retryMs;
    } finally {
      release();
      state.busy = false;
      this.scheduleFeedAuthors(state);
    }
  },

  clearFeedAuthors(this: ThreadRestore) {
    const state = this.feedAuthors;
    if (!state) return;
    this.feedAuthors = null;
    state.observer?.disconnect();
    clearTimeout(state.timer!);
    for (const [, { link, label }] of state.patches) if (link.parentNode) link.replaceWith(label);
  }
};
