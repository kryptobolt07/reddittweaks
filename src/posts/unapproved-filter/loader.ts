import type { UnapprovedFilter } from './controller';
import { env } from './env';
import type { ApprovalStatus, ApprovalView } from './types';
import { MAX_ITEMS, ARCHIVE_PAGES, STATUS_BATCH, awaitingCategory } from './constants';

export const loaderMethods = {
  async load(this: UnapprovedFilter) {
    const view = this.view;
    if (!view || view.loading || view.done) return;
    view.loading = true;
    view.error = '';
    this.render();
    const current = () => this.view === view && view.generation === this.generation && !this.dead;
    if (view.source === 'archive') return this.loadArchive(view, current);
    try {
      const result = await this.reddit({ action: 'unapproved', subreddit: view.name, after: view.after });
      if (!current()) return;
      if (!Array.isArray(result?.posts) || result.posts.length > 100)
        throw Error('Reddit returned an unexpected moderation queue.');
      for (const raw of result.posts) {
        const post = env.M.normalizePost(raw);
        if (post && !view.items.has(post.id) && view.items.size < MAX_ITEMS) view.items.set(post.id, post);
      }
      const after = result.hasMore ? result.after! : null;
      if (after && view.cursors.has(after))
        throw Error('Reddit repeated a queue cursor; the list may be incomplete.');
      if (after) view.cursors.add(after);
      view.after = after;
      view.done = !after || view.items.size >= MAX_ITEMS;
    } catch (error) {
      if (current()) view.error = (error as Error).message || 'Reddit could not load the moderation queue.';
    } finally {
      if (current()) {
        view.loading = false;
        this.render();
      }
    }
  },
  // Archive source (B8): up to three Arctic Shift pages of the last 7 days, newest first. Each page's IDs are checked
  // with Reddit before the next page is read, so a failure keeps what was verified and Retry resumes where it stopped.
  async loadArchive(this: UnapprovedFilter, view: ApprovalView, current: () => boolean) {
    try {
      while (!view.done) {
        if (!view.pending.length && !view.last) {
          const answer = await this.archive({
            action: 'archive-search',
            kind: 'post',
            subreddit: view.name,
            sort: 'desc',
            after: view.cutoff,
            ...(view.cursor ? { before: view.cursor } : {})
          });
          if (!current()) return;
          if (!answer?.ok)
            throw Error(
              answer?.code === 'disabled'
                ? 'Turn on Use the archive to check this community'
                : answer?.error || 'Arctic Shift is unavailable'
            );
          if (!Array.isArray(answer.posts) || answer.posts.length > 100)
            throw Error('Arctic Shift returned an unexpected listing');
          let older = false;
          for (const raw of answer.posts) {
            const post = env.M.normalizePost(raw, { source: 'arctic-shift' });
            if (!post || post.subreddit.toLowerCase() !== view.name.toLowerCase()) continue;
            if (post.created < view.cutoff) {
              older = true;
              continue;
            }
            if (!view.seen.has(post.id)) {
              view.seen.add(post.id);
              view.pending.push(post);
            }
          }
          view.pages++;
          const cursor = Number(answer.cursor);
          if (!answer.hasMore || older) view.last = true;
          else if (
            answer.cursorStalled ||
            !Number.isSafeInteger(cursor) ||
            (view.cursor != null && cursor >= view.cursor)
          ) {
            view.last = true;
            view.partial = 'stalled';
          } else {
            view.cursor = cursor;
            if (view.pages >= ARCHIVE_PAGES) {
              view.last = true;
              view.partial = 'cap';
            }
          }
        }
        while (view.pending.length) {
          const batch = view.pending.slice(0, STATUS_BATCH);
          // Reddit doesn't share current status: list what Arctic Shift recorded when each post was made (L8).
          if (view.recorded) {
            for (const archived of batch)
              if (
                awaitingCategory(archived.archiveRemovedBy) &&
                !view.items.has(archived.id) &&
                view.items.size < MAX_ITEMS
              )
                view.items.set(archived.id, archived);
            view.pending.splice(0, batch.length);
            continue;
          }
          const result = await this.reddit({
            action: 'awaiting-status',
            subreddit: view.name,
            ids: batch.map((post) => post.id)
          });
          if (!current()) return;
          if (result?.refused) {
            view.recorded = true;
            continue;
          }
          if (result?.ok === false || result?.deferred)
            throw Error(result.error || 'Reddit is busy. Try again');
          if (!Array.isArray(result?.statuses) || result.statuses.length > batch.length)
            throw Error('Reddit returned an unexpected status answer');
          const answered = new Map<string, ApprovalStatus>();
          for (const status of result.statuses)
            if (status && typeof status.id === 'string') answered.set(status.id, status);
          for (const archived of batch) {
            const status = answered.get(archived.id);
            if (!status) {
              view.unchecked++;
              continue;
            }
            if (
              !awaitingCategory(status.category) ||
              view.items.has(archived.id) ||
              view.items.size >= MAX_ITEMS
            )
              continue;
            // Reddit's current copy (title, votes, thumbnail) when it reads; the archive copy otherwise.
            const live = env.M.normalizePost(status.post, { source: 'reddit' });
            view.items.set(archived.id, live?.id === archived.id ? live : archived);
          }
          view.pending.splice(0, batch.length);
        }
        if (view.last) view.done = true;
      }
    } catch (error) {
      if (current())
        view.error = String((error as Error | null)?.message || 'Reddit could not check these posts').replace(
          /\.$/,
          ''
        );
    } finally {
      if (current()) {
        view.loading = false;
        this.render();
      }
    }
  }
};
