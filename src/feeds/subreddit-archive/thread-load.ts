import { TOP_BATCH } from './constants';
import type { SubredditArchive } from './controller';
import { unavailable } from './notice';

export const threadLoadMethods = {
  async loadThread(this: SubredditArchive, { more = false } = {}) {
    const state = this.threadState;
    if (!state || state.loading) return;
    this.cancelAutoRetry(state);
    state.loading = true;
    state.loadingMore = more && Boolean(state.post);
    if (state.error) state.emptyPages = 0;
    state.error = null;
    state.beforeCount = state.items.length;
    this.renderThread();
    const current = () => this.threadState === state && this.mounted?.thread?.postId === state.route.postId;
    try {
      if (!state.post) {
        const answer = await this.archive({ action: 'archive-ids', ids: [state.route.postId] });
        if (!current()) return;
        state.post = (answer.posts || [])
          .map((raw) => globalThis.RTPostModel.normalizePost(raw, { source: 'arctic-shift' }))
          .find(
            (post) =>
              post?.id === state.route.postId && post.subreddit.toLowerCase() === this.name.toLowerCase()
          );
        if (!state.post) {
          state.missing = true;
          state.hasMore = false;
          return;
        }
        this.renderThread();
      }
      const answer = await this.archive({
        action: 'archive-thread-comments',
        postId: state.route.postId,
        ...(more && state.cursor ? { before: state.cursor } : {}),
        ...(!more && state.route.focusId ? { focusId: state.route.focusId } : {})
      });
      if (!current()) return;
      for (const raw of answer.posts || []) {
        const comment = globalThis.RTPostModel.normalizeComment(raw, { source: 'arctic-shift' });
        if (
          comment?.linkId !== state.route.postId ||
          comment.subreddit.toLowerCase() !== this.name.toLowerCase() ||
          state.seen.has(comment.fullname)
        )
          continue;
        state.seen.add(comment.fullname);
        state.items.push(comment);
      }
      const previous = state.cursor;
      state.cursor = answer.cursor || null;
      state.stalled =
        answer.cursorStalled === true || (more && answer.hasMore === true && state.cursor === previous);
      state.hasMore = answer.hasMore === true && Boolean(state.cursor) && !state.stalled;
      state.emptyPages = state.items.length === state.beforeCount ? (state.emptyPages || 0) + 1 : 0;
      if (state.hasMore && state.emptyPages >= 3)
        state.error = {
          message:
            'The archive returned no additional matching comments after three pages. Retry to search further.'
        };
    } catch (error) {
      if (current()) state.error = { message: (error as Error).message || 'The archive is unavailable.' };
    } finally {
      if (current()) {
        state.loading = false;
        this.renderThread();
        if (!state.error && !state.stalled) this.reobserve();
      }
    }
  },

  loadMoreThread(this: SubredditArchive) {
    const state = this.threadState;
    if (!state || !this.mounted?.thread || state.loading || state.error || state.missing || state.stalled)
      return;
    if (state.hiddenTop! > 0) {
      state.shownTop! += TOP_BATCH;
      this.renderThread();
      this.reobserve();
    } else if (state.hasMore) this.loadThread({ more: true });
  }
};
