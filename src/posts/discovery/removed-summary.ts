import type { Discovery } from './controller';
import { env } from './env';
import { historyFullMs, removedHistoryPages, removedVisitorPages } from './constants';
import { itemKey } from './dom-helpers';
import { pageRoute } from './route-identity';
import type { NativeIdentity } from '../native-removal';
import type { DiscoveryPost, ProfileRoute, ReadResponse } from './types';

type E = Error;

export const removedSummaryMethods = {
  async removedThenDeleted(this: Discovery, context: ProfileRoute) {
    const state = this.listState,
      R = globalThis.RTRemovalModel;
    if (!state || !R?.afterDeletion) return;
    const generation = this.generation,
      current = () =>
        !this.dead &&
        this.listState === state &&
        this.context === context &&
        this.generation === generation &&
        pageRoute()?.key === context.key;
    const me = globalThis.RTNativeRemoval?.identity(document);
    if (!this.settings.archiveDiscovery) {
      state.removalNotes!.add('Turn on “Use the archive” to include items you deleted after a removal.');
      return;
    }
    let added = 0;
    state.archiveHistoryError = false;
    // Arctic Shift is community-run (spec §31): within a week of a complete history read, read only history newer than
    // it, less 2 days (the archive re-captures items about 36 h after posting). Older archive-only removals come
    // from the saved list. Otherwise, or after a week, read the whole history again.
    const startedAt = Date.now(),
      savedAt = state.savedHistoryAt || 0,
      floor =
        !state.window && savedAt > 0 && startedAt - savedAt < historyFullMs
          ? Math.floor(savedAt / 1000) - 2 * 86400
          : null;
    state.historyFloor = floor;
    state.historyComplete = false;
    let complete = true;
    const kinds = state.window ? [context.type === 'comments' ? 'comment' : 'post'] : ['post', 'comment'];
    for (const kind of kinds) {
      let before: number | null = state.window?.before ?? null;
      const cursors = new Set<number>();
      const historyPages = this.removedHistoryPages ?? removedHistoryPages;
      for (let page = 0; page < historyPages; page++) {
        if (!current()) return;
        // Arctic Shift sometimes refuses a heavy author query once (HTTP 422) and answers the next try.
        let result: ReadResponse | undefined,
          failure: Error | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            result = await this.archive({
              action: 'archive-profile',
              username: context.username,
              kind,
              ...(me ? { purpose: 'removal-history', owner: me.owner } : {}),
              ...(before ? { before } : {})
            });
            failure = null;
            break;
          } catch (error) {
            failure = error as Error;
            if (!current()) return;
            if (/turned off|preference|account changed|forbidden/i.test((error as E).message || '')) break;
            if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, this.archiveRetryMs ?? 2000));
          }
        }
        if (failure) {
          if (!current()) return;
          complete = false;
          state.archiveHistoryError = true;
          state.removalNotes!.add(
            'The archive didn’t answer for deleted items (' +
              String(failure.message || 'request failed').replace(/\.$/, '') +
              ')'
          );
          break;
        }
        if (!current()) return;
        const found = (result?.posts || [])
          .map((raw) =>
            raw?.kind && raw.kind !== kind
              ? null
              : (kind === 'comment' ? env.M.normalizeComment : env.M.normalizePost)(raw, {
                  source: 'arctic-shift'
                })
          )
          .filter(Boolean) as DiscoveryPost[];
        for (const item of found) {
          if (
            (item.kind === 'comment' ? 'comment' : 'post') !== kind ||
            item.author.toLowerCase() !== context.username.toLowerCase() ||
            (state.window &&
              (item.created < state.window.after ||
                (state.window.before != null && item.created >= state.window.before)))
          )
            continue;
          const key = itemKey(item);
          state.archiveHistory ||= new Map();
          if (!state.archiveHistory.has(key)) state.archiveHistory.set(key, item);
          if (this.mergeArchiveItem(key)) added++;
        }
        if (found.length) {
          state.historyTail ||= {};
          state.historyTail[kind] = Math.min(
            state.historyTail[kind] ?? Infinity,
            ...found.map((item) => Number(item.created) || 0)
          );
        }
        if (added) this.renderOwnList();
        if (
          (state.window && found.some((item) => item.created < state.window!.after)) ||
          (floor != null && found.some((item) => item.created < floor)) ||
          !result?.hasMore
        )
          break;
        if (
          result.cursorStalled ||
          !found.length ||
          !Number.isSafeInteger(result.before) ||
          (result.before as number) <= 0 ||
          (before != null && (result.before as number) >= before) ||
          cursors.has(result.before as number)
        ) {
          complete = false;
          state.removalNotes!.add(
            'Archive pagination stalled for ' + kind + ' history; coverage is incomplete.'
          );
          break;
        }
        if (page === historyPages - 1) {
          complete = false;
          state.removalNotes!.add(
            'Archive ' + kind + ' history stopped at ' + historyPages + ' pages; coverage is incomplete.'
          );
          break;
        }
        before = result.before as number;
        cursors.add(before);
      }
      // This kind has nothing more to add in this run.
      (state.historyTail ||= {})[kind] = -Infinity;
    }
    state.historyComplete = complete && floor == null && !state.window && !state.archiveHistoryError;
    state.historyStartedAt = startedAt;
    if (added) this.renderOwnList();
  },

  // Your profile as a signed-out visitor sees it, newest first, read only as far back as the items being checked
  // (spec §18). Page 1 can be a cached copy, so newer items simply aren't seen and get direct checks instead.
  async visitorPages(this: Discovery, items: DiscoveryPost[], me: NativeIdentity, source = 'overview') {
    const state = this.listState!,
      visitors = (state.visitors ||= {}),
      v = (visitors[source] ||= {
        seen: new Set(),
        subs: new Set(),
        after: null,
        done: false,
        failed: false,
        tail: Infinity,
        pages: 0
      });
    const floor = Math.min(...items.map((p) => Number(p.created) || 0));
    while (
      !v.done &&
      !v.failed &&
      v.tail >= floor &&
      v.pages < (this.removedVisitorPages ?? removedVisitorPages)
    ) {
      try {
        const r = await this.request({
          action: 'removal-public-profile',
          owner: me.owner,
          username: me.username,
          ...(source === 'posts' ? { source } : {}),
          ...(v.after ? { after: v.after } : {})
        });
        if (this.listState !== state) return v;
        v.pages++;
        const list = r?.items || [];
        for (const item of list)
          if (item?.fullname) {
            v.seen.add(item.fullname);
            if (item.subreddit) v.subs.add(String(item.subreddit).toLowerCase());
          }
        // A page's last item is its oldest (pinned posts come first on page 1).
        const last = list.at(-1);
        if (last?.created) v.tail = Math.min(v.tail, last.created);
        if (!r?.after || !list.length) v.done = true;
        else v.after = r.after;
      } catch (error) {
        if (this.listState !== state) return v;
        v.failed = true;
        state.removalNotes ||= new Set();
        state.removalNotes.add(
          'The signed-out profile couldn’t be read (' +
            String((error as Error).message || 'request failed').replace(/\.$/, '') +
            '); items were checked one by one instead.'
        );
      }
    }
    return v;
  },

  // Removed counts follow the selected tab (All, Posts, Comments) and the applied filters, like the rows below them.
  removedScope(this: Discovery, post: DiscoveryPost) {
    const comment = post.kind === 'comment',
      type = this.context?.type || 'all';
    if (type === 'comments' ? !comment : type !== 'all' && comment) return false;
    const state = {
      ...this.rtFilters!,
      types: comment && type === 'comments' ? [] : this.rtFilters?.types || []
    };
    return (
      this.ownListDateMatch(post) &&
      (!this.rtFilters ||
        globalThis.RTFeedFilters!.predicate(state)({
          created: post.created,
          kind: post.kind,
          subreddit: post.subreddit,
          postType: post.postType
        }))
    );
  },

  removedCounts(this: Discovery) {
    const counts = {
      checked: 0,
      removed: 0,
      unknownComments: 0,
      unknownPosts: 0,
      deleted: 0,
      publicVisible: 0,
      observed: 0
    };
    for (const post of this.listState?.items.values() || []) {
      const r = post.removal;
      if (!r || !this.removedScope(post)) continue;
      counts.observed++;
      if (r.removed && !post.approved) counts.removed++;
      if (r.state === 'visible' && post.publicStatus === 'visible') counts.publicVisible++;
      if (r.state === 'deleted') counts.deleted++;
      if (r.state !== 'unknown') counts.checked++;
      else if (post.kind === 'comment') counts.unknownComments++;
      else counts.unknownPosts++;
    }
    return counts;
  },

  summarizeRemoved(this: Discovery, error?: string) {
    const state = this.listState!,
      counts = this.removedCounts(),
      n = (value: number) => value.toLocaleString('en-US');
    if (this.context!.section && this.discover) this.discover.hidden = !this.settingsError;
    if (state.storeOpen && !state.fullWalk) {
      const scoped = globalThis.RTFeedFilters?.isActive?.(this.rtFilters!);
      const shown = state.localPage?.next ? Math.max(counts.removed, state.scanned) : counts.removed;
      this.setStatus(
        error ||
          n(shown) +
            ' removed' +
            (scoped ? ' in this view' : '') +
            (state.checking ? ' · Checking your newest items…' : ''),
        Boolean(error)
      );
      const notes = [...(state.removalNotes || [])],
        line: string[] = [];
      if (state.storeEmpty) line.push('No saved checks yet');
      if (notes.length) line.push(notes[0]);
      if (this.notice) {
        this.notice.textContent = line.join(' · ');
        this.notice.title = [
          'Removed shows the stored results of checks made while you browse Reddit: your newest items about every 15 minutes, one older window each time, and your items on screen. Each card says how old its result is. Check everything reads through your profile within the same request limits.',
          ...notes
        ].join('\n');
        this.notice.hidden = !line.length;
      }
      this.status!.title =
        'Shows your posts and comments that others can’t see, as far as Reddit and the archive tell us. Nothing is edited or reported.';
      return;
    }
    // On the Posts or Comments tab, or with filters, the counts describe only what that view lists.
    const type = this.context?.type || 'all',
      scoped = type !== 'all' || globalThis.RTFeedFilters?.isActive?.(this.rtFilters!),
      what = type === 'posts' ? 'posts' : type === 'comments' ? 'comments' : 'posts and comments';
    this.setStatus(
      error ||
        (state.native ? 'Observed ' : 'Checked your newest ') +
          n(scoped || state.native ? counts.observed : state.scanned) +
          ' ' +
          what +
          (scoped && type === 'all' ? ' in this view' : '') +
          ' · ' +
          n(counts.removed) +
          ' removed' +
          (state.publicChecks ? ' · ' + n(counts.publicVisible) + ' readable signed out' : '') +
          (state.walkPaused
            ? ' · Checks paused until ' + new Date(state.walkPaused.retryAt).toLocaleTimeString()
            : state.loading
              ? ' · Loading…'
              : ''),
      Boolean(error)
    );
    const notes: string[] = [];
    if (this.searchParsed!.invalid) notes.push(error!);
    if (counts.unknownComments)
      notes.push(
        n(counts.unknownComments) +
          ' ' +
          (counts.unknownComments === 1 ? 'comment' : 'comments') +
          (state.publicChecks
            ? ' couldn’t be checked: the signed-out item view was unavailable or unreadable'
            : ' couldn’t be checked: a signed-out item check is unavailable' +
              (this.settings.archiveDiscovery
                ? ''
                : '. Turn on “Use the archive” to catch removals the archive saw'))
      );
    if (counts.unknownPosts)
      notes.push(
        counts.unknownPosts.toLocaleString('en-US') +
          ' ' +
          (counts.unknownPosts === 1 ? 'post' : 'posts') +
          (state.publicChecks
            ? ' couldn’t be checked: the signed-out item view was unavailable or unreadable'
            : ' couldn’t be checked: native metadata does not establish public visibility')
      );
    for (const note of state.removalNotes || []) notes.push(note);
    // U3: exact-item reads do not establish account-wide profile visibility.
    notes.push(
      'Couldn’t check whether others can see your profile: account-level verification is not implemented'
    );
    // A walk that reached the end of your profile covers everything Reddit lists; only a safety stop is incomplete.
    if (state.capped)
      notes.push(
        'Stopped after ' +
          n(state.scanned) +
          ' profile items (a safety limit); older items were checked through your Posts tab and the archive only'
      );
    // Removed has no refresh button (spec §27): reloading the page shows the saved list at once and checks again.
    if (state.error)
      notes.push(
        this.context!.section
          ? 'The check is incomplete. Reload the page to retry.'
          : 'The check is incomplete. Select Refresh to retry.'
      );
    // One short line; every reason is in its tooltip.
    const unknown = counts.unknownComments + counts.unknownPosts,
      line: string[] = [];
    if (this.searchParsed!.invalid && error) line.push(error);
    if (unknown) line.push(n(unknown) + ' couldn’t be checked');
    if (state.capped) line.push('stopped at ' + n(state.scanned) + ' items');
    if (state.error)
      line.push(this.context!.section ? 'incomplete · reload to retry' : 'incomplete · Refresh to retry');
    if (this.notice) {
      this.notice.textContent = line.join(' · ');
      this.notice.title = notes.join('\n');
      this.notice.hidden = !line.length;
    }
    this.status!.title =
      'Shows your posts and comments that others can’t see, as far as Reddit and the archive tell us. Nothing is edited or reported.';
  },

  removedEmptyText(this: Discovery) {
    const counts = this.removedCounts();
    return (
      'No removals found in the ' +
      counts.checked.toLocaleString('en-US') +
      ' ' +
      (counts.checked === 1 ? 'item' : 'items') +
      ' that could be checked.'
    );
  }
};
