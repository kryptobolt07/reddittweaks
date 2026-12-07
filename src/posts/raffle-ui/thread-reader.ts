import type { Coverage, ThreadCacheEntry, ThreadLoader, ThreadPage } from '../raffle-ui-types';
import { REPLY_PARALLEL, REPLY_REQUESTS, TOP_PAGES } from './constants';
import type { Raffle } from './controller';
import { env } from './env';
import { n, wait } from './helpers';

export const threadReaderMethods = {
  /* B3/B4: the thread read first (the post's facts and the first page of Reddit's comments partial). When Reddit
     has more, follow the way Reddit's client does (raffle-tree: its "more comments" chain) until the chain ends,
     which is where a person scrolling reaches the bottom. */
  async readEntries(this: Raffle) {
    const state = this.dialog;
    if (!state) return;
    const generation = ++state.generation,
      topLevelOnly = state.form.elements.topLevelOnly.checked,
      signal = state.controller.signal,
      current = () => this.dialog === state && state.generation === generation;
    state.reading = true;
    state.privateReady = false;
    state.scanTopLevel = topLevelOnly;
    state.qualifiedRange = null;
    state.pool = null;
    state.ack.checked = false;
    state.error = '';
    state.entries = new Map();
    state.coverage = null;
    this.updateSummary('Reading comments…');
    const add = (list?: unknown[]) => {
      for (const raw of list || []) {
        const item = env.R.entry(raw, { postId: state.post.id });
        if (!item) continue;
        const seen = state.entries.get(item.id);
        if (!seen) state.entries.set(item.id, item);
        else if (!seen.avatar && item.avatar) seen.avatar = item.avatar;
      }
    };
    const topCount = () => {
      let count = 0;
      for (const e of state.entries.values()) if (e.topLevel) count++;
      return count;
    };
    const tree = async (loader: ThreadLoader | null) => {
      for (let attempt = 0; ; attempt++) {
        const page = await this.read(
          { action: 'raffle-tree', postId: state.post.id, subreddit: state.post.subreddit, loader },
          { signal, timeout: 45000 }
        );
        if (!page.rateLimited) return page;
        if (attempt >= 3)
          throw Object.assign(Error('Reddit kept asking us to slow down.'), { rateLimited: true });
        this.updateSummary('Reddit asked us to slow down · waiting…');
        await wait(Math.max(1000, Number(page.retryAfterMs) || 30000), signal);
      }
    };
    try {
      let thread: ThreadPage;
      try {
        thread = await this.thread(topLevelOnly);
      } catch (error) {
        if (
          current() &&
          /\bHTTP (?:403|410)\b/i.test((error as Error | undefined)?.message || '') &&
          state.post.subreddit
        ) {
          thread = {
            post: {
              author: state.post.author || '',
              title: state.post.title || '',
              subreddit: state.post.subreddit,
              numComments: state.post.numComments || 0
            },
            entries: [],
            missingTopLevel: ['__tree_fallback__'],
            missingReplies: topLevelOnly ? 0 : 1
          };
        } else throw error;
      }
      if (!current()) return;
      for (const key of ['author', 'subreddit', 'title'] as const)
        if (thread.post?.[key] && !state.post[key]) state.post[key] = thread.post[key];
      if (thread.post?.author) state.post.author = thread.post.author;
      state.post.numComments = Number(thread.post?.numComments) || state.post.numComments || 0;
      add(thread.entries);
      const needTop = (thread.missingTopLevel || []).length > 0,
        needReplies = !topLevelOnly && Number(thread.missingReplies) > 0;
      // stop: 'end' (Reddit's chain finished), 'cap', 'error' or 'rate-limited'.
      let stop: Coverage['stop'] = 'end',
        stopError = '',
        repliesLeft = 0,
        pages = 0;
      if (needTop || needReplies) {
        const replies: ThreadLoader[] = [];
        const step = (page: ThreadPage) => {
          add(page.entries);
          const loaders = page.loaders || [];
          if (!topLevelOnly) replies.push(...loaders.filter((l) => !l.topLevel));
          return needTop ? loaders.filter((l) => l.topLevel).pop() || null : null;
        };
        try {
          // The thread read already holds the comments partial's first page; continue from its loaders.
          let next = step(Array.isArray(thread.loaders) ? { loaders: thread.loaders } : await tree(null));
          if (!current()) return;
          pages++;
          while (next) {
            if (pages >= TOP_PAGES) {
              stop = 'cap';
              break;
            }
            this.updateSummary('Reading comments… ' + n(topCount()) + ' so far');
            next = step(await tree(next));
            if (!current()) return;
            pages++;
          }
          // "More replies" threads, two at a time, when replies count as entries.
          let requests = 0;
          const seenLoader = new Set();
          while (replies.length) {
            if (requests >= REPLY_REQUESTS) {
              if (stop === 'end') stop = 'cap';
              break;
            }
            const batch = replies
              .splice(0, REPLY_PARALLEL)
              .filter((l) => !seenLoader.has(l.src + '#' + l.cursor));
            for (const l of batch) seenLoader.add(l.src + '#' + l.cursor);
            const results = await Promise.all(batch.map((l) => tree(l)));
            if (!current()) return;
            requests += batch.length;
            for (const page of results) {
              add(page.entries);
              replies.push(...(page.loaders || []).filter((l) => !l.topLevel));
            }
            this.updateSummary('Reading replies… ' + n(state.entries.size) + ' comments so far');
          }
          repliesLeft = replies.length;
        } catch (error) {
          // Keep what was read; the read is incomplete, never failed outright.
          if (!current() || signal.aborted) return;
          stop = (error as { rateLimited?: boolean }).rateLimited ? 'rate-limited' : 'error';
          stopError = (error as Error).message;
        }
      }
      state.coverage = {
        topLevelRead: topCount(),
        stop,
        stopError,
        repliesLeft,
        topLevelOnly,
        replies: state.entries.size - topCount(),
        numComments: state.post.numComments
      };
    } catch (error) {
      if (current()) state.error = (error as Error).message;
    } finally {
      if (current()) {
        state.reading = false;
        state.privateReady = !state.error;
        this.updateSummary();
        this.say(state.error ? 'Couldn’t read the comments.' : this.countText());
      }
    }
  },
  /* The thread read (the post partial and the comments partial's first page), shared by user suggestions and the
     private draw: kept for two minutes, so suggesting names and then drawing reads it once. A failed read is never
     kept. */
  thread(this: Raffle, topLevelOnly: boolean): Promise<ThreadPage> {
    const state = this.dialog!;
    state.threads ||= new Map();
    const key = String(Boolean(topLevelOnly)),
      cached = state.threads.get(key);
    if (cached && Date.now() - cached.at < 120000) return cached.pending!;
    const entry: ThreadCacheEntry = { at: Date.now() };
    entry.pending = this.read(
      { action: 'raffle-thread', postId: state.post.id, topLevelOnly: Boolean(topLevelOnly) },
      { signal: state.controller.signal, timeout: 45000 }
    ).catch((error) => {
      if (state.threads!.get(key) === entry) state.threads!.delete(key);
      throw error;
    });
    state.threads.set(key, entry);
    return entry.pending!;
  },
  coverageText(this: Raffle) {
    const state = this.dialog!,
      c = state.coverage;
    if (!c) return '';
    const why = {
      cap: 'stopped at the reading limit',
      error: 'Reddit stopped answering' + (c.stopError ? ' (' + c.stopError.replace(/\.$/, '') + ')' : ''),
      'rate-limited': 'Reddit kept asking us to slow down'
    }[c.stop as Exclude<Coverage['stop'], 'end'>];
    let text =
      (c.stop === 'end' ? 'Read all ' : 'Read ') +
      n(c.topLevelRead) +
      ' top-level ' +
      (c.topLevelRead === 1 ? 'comment' : 'comments');
    if (!c.topLevelOnly) text += ' and ' + n(c.replies) + ' ' + (c.replies === 1 ? 'reply' : 'replies');
    if (why) text += ' · ' + why + ', so some may be missing';
    else if (c.repliesLeft) text += ' · ' + n(c.repliesLeft) + ' reply threads weren’t read';
    if (c.numComments && c.topLevelOnly && c.numComments > c.topLevelRead)
      text += ' (' + n(c.numComments) + ' in the thread, counting replies)';
    return text;
  },
  incomplete(this: Raffle) {
    const c = this.dialog?.coverage;
    return Boolean(c && (c.stop !== 'end' || c.repliesLeft));
  }
};
