import type { ArchiveError, ArchiveItem, ArchiveState, ArchiveThreadState } from '../subreddit-archive-types';
import type { SubredditArchive } from './controller';
import { day, make } from './dom';
import { hold, unavailable } from './notice';
import { viewRequested } from './routes';

export const feedRenderMethods = {
  // ---- rendering the feed ----------------------------------------------------------------------------------------
  buildFeedCard(this: SubredditArchive, item: ArchiveItem) {
    let node;
    try {
      node = globalThis.RTPostDiscovery?.archiveCard?.(item, { viewType: this.viewType || 'cardView' });
    } catch {
      node = null;
    }
    if (item.kind === 'comment') node?.querySelector('[data-rt-source]')?.remove();
    if (!node) {
      node = make('div', 'rt-native-card');
      node.dataset.rtUi = 'archive-item';
      const a = make('a', '', item.title || item.body || item.fullname);
      a.href = item.permalink || '#';
      node.append(a);
    }
    node.dataset.fullname ||= item.fullname;
    return node;
  },

  statusLine(this: SubredditArchive, state: ArchiveState) {
    const when = state.searchedBackTo,
      parts = [];
    if (when != null) parts.push((state.asc ? 'Searched up to ' : 'Searched back to ') + day(when));
    if (state.mode === 'local') parts.push('Matched by scanning archived pages');
    if (state.plan?.residual || state.mode === 'local')
      parts.push('Matches filtered locally · Results may be incomplete');
    return parts.join(' · ');
  },

  loadingHalo(this: SubredditArchive, label = 'Loading archived results') {
    // One Snoo halo per loading group, never per card. Reddit's own shreddit-loading draws the logo,
    // the halo and its animation (shreddit-feed-page-loading can draw skeleton rows instead).
    // CSS draws a plain halo while the element is undefined.
    const wrap = make('div', 'rt-sra-loading rt-sra-halo-wrap');
    wrap.dataset.rtUi = 'archive-loading';
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-label', label);
    const halo = make('shreddit-loading', 'rt-sra-halo');
    halo.setAttribute('aria-hidden', 'true');
    const fallback = make('span', 'rt-sra-halo-fallback'),
      logo = make('shreddit-logo');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 64 64');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', 'M34 22l4-13 12 3M10 32a6 6 0 1 0 2 10m42-10a6 6 0 1 1-2 10');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '3');
    const head = document.createElementNS(svg.namespaceURI, 'ellipse');
    for (const [key, value] of Object.entries({
      cx: 32,
      cy: 39,
      rx: 23,
      ry: 17,
      fill: 'white',
      stroke: 'currentColor',
      'stroke-width': 3
    }))
      head.setAttribute(key, value as string);
    svg.append(path, head);
    for (const [cx, cy, r, fill] of [
      [23, 37, 3, '#ff4500'],
      [41, 37, 3, '#ff4500'],
      [52, 12, 5, 'white']
    ]) {
      const dot = document.createElementNS(svg.namespaceURI, 'circle');
      for (const [key, value] of Object.entries({ cx, cy, r, fill, stroke: 'currentColor' }))
        dot.setAttribute(key, value as string);
      svg.append(dot);
    }
    const smile = document.createElementNS(svg.namespaceURI, 'path');
    smile.setAttribute('d', 'M23 46q9 7 18 0');
    smile.setAttribute('fill', 'none');
    smile.setAttribute('stroke', 'currentColor');
    smile.setAttribute('stroke-width', '2');
    svg.append(smile);
    logo.append(svg);
    fallback.append(logo);
    halo.append(fallback);
    wrap.append(halo);
    return wrap;
  },

  // Reddit's small inline spinner (the comment tree's "more replies" loading), not the page halo.
  spinner(this: SubredditArchive) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [k, v] of Object.entries({
      fill: 'currentColor',
      height: '16',
      width: '16',
      viewBox: '0 0 20 20',
      'aria-hidden': 'true',
      'icon-name': 'load',
      class: 'animate-spin leading-[0] rt-sra-spinner'
    }))
      svg.setAttribute(k, v);
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute(
      'd',
      'M18.1 10.9h-3a.9.9 0 010-1.8h3a.9.9 0 010 1.8ZM5.8 10a.9.9 0 00-.9-.9h-3a.9.9 0 000 1.8h3a.9.9 0 00.9-.9Zm5.1 8.1v-3a.9.9 0 00-1.8 0v3a.9.9 0 001.8 0Zm0-13.2v-3a.9.9 0 00-1.8 0v3a.9.9 0 001.8 0Zm5.464-1.264a.9.9 0 00-1.273 0L12.97 5.757a.901.901 0 001.273 1.273l2.121-2.121a.901.901 0 000-1.273ZM7.03 12.97a.9.9 0 00-1.273 0l-2.121 2.121a.901.901 0 001.273 1.273l2.121-2.121a.901.901 0 000-1.273Zm9.334 2.121-2.121-2.121a.9.9 0 00-1.273 1.273l2.121 2.121a.9.9 0 001.273-1.273ZM7.03 5.758 4.909 3.637A.9.9 0 003.636 4.91l2.121 2.121A.9.9 0 007.03 5.758Z'
    );
    svg.append(path);
    return svg;
  },

  // Shown when a scan ends (or pauses) without a single matching post: the coverage date is explicit.
  feedEmpty(this: SubredditArchive, state: ArchiveState) {
    const filters = this.filterState(),
      filtered = Boolean(filters.types?.length || filters.date),
      when = state.searchedBackTo != null ? day(state.searchedBackTo) : '';
    const box = make('div', 'rt-sra-empty');
    box.dataset.rtUi = 'archive-feed-empty';
    box.setAttribute('role', 'status');
    const reach = when
      ? (state.asc ? 'Searched the archive up to ' : 'Searched the archive back to ') + when + '. '
      : '';
    box.append(
      make(
        'div',
        'rt-sra-empty-title',
        filtered ? 'No archived posts match these filters' : 'No archived posts found'
      ),
      make(
        'div',
        'rt-sra-empty-text',
        reach +
          (state.paused && state.hasMore
            ? (state.asc ? 'Newer' : 'Older') + ' posts may still match.'
            : 'The archive may not hold every record.')
      )
    );
    return box;
  },

  // Temporary archive failures (timeouts, rate limits, maintenance) retry by themselves a few times with
  // growing waits (or the server's requested wait) before the reader is asked to press Retry.
  errorNote(
    this: SubredditArchive,
    state: ArchiveState | ArchiveThreadState,
    isCurrent: () => boolean,
    retry: () => void
  ) {
    const error = state.error,
      message = String((error as ArchiveError)?.message || 'The archive is unavailable.'),
      missing = /not in the archive|not found|isn't available/i.test(message);
    const note = make('div', 'rt-sra-error text-12 text-neutral-content-weak');
    note.setAttribute('role', 'status');
    if (!missing && (state.autoRetries || 0) < this.autoRetries) {
      if (state.autoRetryFor !== error) {
        this.cancelAutoRetry(state);
        state.autoRetryFor = error;
        state.autoRetryAt = Math.max(
          Date.now() + (this.autoRetryWaits[state.autoRetries || 0] ?? 0),
          error?.retryAt || 0
        );
      }
      if (state.autoRetryTimer == null) {
        const generation = state.gen;
        const timer = setTimeout(
          () => {
            if (state.autoRetryTimer !== timer) return;
            state.autoRetryTimer = null;
            if (!isCurrent() || state.error !== error || state.gen !== generation) return;
            state.autoRetries = (state.autoRetries || 0) + 1;
            retry();
          },
          Math.max(0, state.autoRetryAt! - Date.now())
        );
        state.autoRetryTimer = timer;
      }
      note.append(
        this.spinner(),
        make('span', '', 'The archive is slow to respond · Retrying automatically…')
      );
      return note;
    }
    note.append(make('span', '', message));
    if (error?.retryAt) {
      const wait = Math.max(0, Math.ceil((error.retryAt - Date.now()) / 1000));
      if (wait > 0) note.append(make('span', '', ' Try again in about ' + wait + ' s.'));
    }
    const button = make('button', 'button button-small button-secondary rt-sra-retry', 'Retry');
    button.type = 'button';
    button.dataset.rtRetry = 'true';
    button.addEventListener('click', () => {
      if (isCurrent()) {
        state.autoRetries = 0;
        retry();
      }
    });
    note.append(button);
    return note;
  },

  renderList(this: SubredditArchive) {
    if (!this.mounted) return;
    const state = this.current(),
      items = this.visibleItems(state),
      shown = items.slice(0, state.want);
    const hold = this.restoringFeed ? null : this.holdScroll();
    this.syncList(state, shown);
    hold?.();
    this.statusTop!.hidden = false;
    this.statusTop!.textContent =
      'Archived results from Arctic Shift · Coverage may be partial.' +
      (state.sortMode === 'top'
        ? ' Sorted by votes among loaded posts only.'
        : state.sortMode === 'comments'
          ? ' Sorted by comment count among loaded posts only.'
          : '');
    const foot = this.footEl;
    foot!.replaceChildren();
    // More is coming while pages wait in memory or the archive has older ones: Reddit keeps its halo
    // at the end of the feed while it pages. A paused scan shows "Search older" instead.
    const more = shown.length < items.length || (state.hasMore && !state.paused),
      idle = !state.loading && !state.error && state.started;
    const scanning = state.loading && !shown.length && this.localFilter();
    if (state.loading || (this.io && more && idle))
      foot!.append(
        this.loadingHalo(scanning ? 'Searching the archive for matching posts' : 'Loading archived posts')
      );
    if (scanning)
      foot!.append(
        make(
          'p',
          'rt-sra-note rt-sra-scan-note text-12 text-neutral-content-weak',
          'Searching older archived posts for matches…'
        )
      );
    if (!state.error && !state.loading) state.autoRetries = 0;
    if (state.error)
      foot!.append(
        this.errorNote(
          state,
          () =>
            this.activeFeed(state) &&
            location.pathname.replace(/\/+$/, '').toLowerCase() ===
              '/r/' + this.mounted!.name.toLowerCase() &&
            (this.automatic || viewRequested()),
          () => this.retry()
        )
      );
    if (idle) {
      if (!items.length) {
        if (!state.hasMore || state.paused) foot!.append(this.feedEmpty(state));
        else
          foot!.append(
            make(
              'p',
              'rt-archive-empty text-14 text-neutral-content-weak',
              'No archived posts loaded yet for these settings.'
            )
          );
      }
      if (state.stalled)
        foot!.append(
          make(
            'p',
            'rt-sra-note text-12 text-neutral-content-weak',
            'The archive stopped paging here; older records may exist.'
          )
        );
      else if (!state.hasMore && items.length && shown.length === items.length)
        foot!.append(
          make(
            'p',
            'rt-sra-note text-12 text-neutral-content-weak',
            'End of what the archive returned · Coverage may be partial'
          )
        );
    }
    const line = this.statusLine(state);
    if (line) foot!.append(make('p', 'rt-sra-searched text-12 text-neutral-content-weak', line));
    if (idle && state.paused && state.hasMore) {
      const older = make(
        'button',
        'button button-small button-secondary',
        state.asc ? 'Search newer' : 'Search older'
      );
      older.type = 'button';
      older.dataset.rtMore = 'true';
      older.addEventListener('click', () => this.loadMore());
      foot!.append(older);
    }
    // The feed keeps paging on scroll; a button covers environments where scrolling cannot trigger it.
    else if (idle && more && !this.io) {
      const button = make('button', 'button button-small button-secondary', 'Load more');
      button.type = 'button';
      button.dataset.rtMore = 'true';
      button.addEventListener('click', () => this.loadMore());
      foot!.append(button);
    }
    this.renderArchiveStats();
  },

  // Reconcile in place: cards that stay keep their identity and position (Reddit's components are not
  // disconnected and reconnected on every render), stale ones leave, and none is ever listed twice.
  syncList(this: SubredditArchive, state: ArchiveState, items: ArchiveItem[]) {
    state.cardWindow ||= globalThis.RTArchiveView?.createScrollWindow?.(this.listEl!, state.cards);
    const shown = new Set();
    this.syncNodes(
      this.listEl!,
      items.map((item) => {
        const id = item.fullname;
        shown.add(id);
        let node = state.cards.get(id);
        if (!node) {
          node = this.buildFeedCard(item);
          state.cards.set(id, node);
        }
        state.cardWindow?.track(node, id, () => this.buildFeedCard(item));
        return node;
      })
    );
    for (const [id, card] of state.cards)
      if (!shown.has(id)) {
        state.cardWindow?.forget(card);
        state.cards.delete(id);
      }
  },

  syncNodes(this: SubredditArchive, list: HTMLElement, nodes: HTMLElement[]) {
    for (const [index, node] of nodes.entries()) {
      const at = list.children[index];
      if (at !== node) list.insertBefore(node, at || null);
    }
    while (list.children.length > nodes.length) list.lastElementChild!.remove();
  },

  syncAll(this: SubredditArchive) {
    if (!this.mounted) return;
    this.syncMenu();
    this.renderChips();
  }
};
