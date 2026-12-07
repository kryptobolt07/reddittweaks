import type { ArchiveItem, ArchiveSearchCore, ArchiveState } from '../subreddit-archive-types';
import { defaultAvatar } from './avatars';
import type { SubredditArchive } from './controller';
import { ago, compact, day, make } from './dom';
import { hold } from './notice';
import { searchRoute } from './routes';

export const searchRenderMethods = {
  renderSearch(this: SubredditArchive) {
    const search = this.search;
    if (!search?.host) return;
    const state = this.searchState(),
      route = search.route,
      items = this.visibleItems(state);
    const notes = [];
    if (state.parsed?.invalid) notes.push(state.parsed.errors[0]);
    else {
      const words = this.unrankedWords(route);
      if (words) notes.push("Archive results, newest first · The archive can't sort by " + words[0]);
      else if (route.sort === 'top') notes.push('Archive results, sorted by votes among loaded results');
      else if (route.sort === 'comments' && state.tab === 'posts')
        notes.push('Archive results, sorted by comments among loaded results');
      else notes.push('Archive results');
    }
    search.notice!.textContent = notes.join(' · ');
    search.notice!.hidden = false;
    search.notice!.classList.toggle('rt-sra-error-text', Boolean(state.parsed?.invalid));
    // Media is Reddit's tile grid; posts and comments are rows separated by rules.
    search.list!.classList.toggle('rt-sra-media-grid', state.media);
    if (search.renderedItems !== items || search.renderedCount !== items.length) {
      const nodes = [],
        rules = (search.rules ||= new WeakMap());
      state.cardWindow ||= globalThis.RTArchiveView?.createScrollWindow?.(search.list!, state.cards);
      for (const [index, item] of items.entries()) {
        const build = () => (state.media ? this.searchTile(state, item) : this.searchUnit(state, item));
        const node = state.cards.get(item!.fullname) || build();
        state.cardWindow?.track(node, item!.fullname, () => {
          state.cards.delete(item!.fullname);
          return build();
        });
        if (index && !state.media) {
          let rule = rules.get(item);
          if (!rule) {
            rule = make('hr', 'rt-sra-result-rule');
            rules.set(item, rule);
          }
          nodes.push(rule);
        }
        nodes.push(node);
      }
      this.syncNodes(search.list!, nodes);
      search.renderedItems = items;
      search.renderedCount = items.length;
    }
    const foot = search.foot;
    foot!.replaceChildren();
    if (state.loading) foot!.append(this.loadingHalo());
    if (!state.error && !state.loading) state.autoRetries = 0;
    if (state.error)
      foot!.append(
        this.errorNote(
          state,
          () => this.search === search && JSON.stringify(searchRoute()) === search.key,
          () => {
            if (!state.loading) this.fill(state, () => this.renderSearch());
          }
        )
      );
    if (!state.loading && !state.error && !state.parsed?.invalid && state.started) {
      const label = state.tab === 'comments' ? 'comments' : 'posts';
      if (!items.length)
        foot!.append(
          this.emptyState(
            route.q,
            state.hasMore
              ? 'No archived ' + label + ' matched yet.'
              : 'No archived ' + label + ' matched. The archive may not hold every record.'
          )
        );
      if (state.stalled)
        foot!.append(make('p', 'rt-sra-note', 'The archive stopped paging here; older records may exist.'));
      else if (!state.hasMore && items.length)
        foot!.append(make('p', 'rt-sra-note', 'End of what the archive returned · Coverage may be partial'));
    }
    const line = this.statusLine(state);
    if (line) foot!.append(make('p', 'rt-sra-searched', line));
    if (!state.loading && !state.error && state.hasMore && state.started) {
      const more = make('button', 'button button-small button-secondary', 'Search older');
      more.type = 'button';
      more.dataset.rtMore = 'true';
      more.addEventListener('click', () => this.loadMoreSearch());
      foot!.append(more);
    }
  },

  emptyState(this: SubredditArchive, query: string, text: string) {
    const box = make('div', 'rt-sra-empty');
    box.dataset.rtUi = 'archive-search-empty';
    box.append(
      make('div', 'rt-sra-empty-title', query ? 'No archived results for ' + query : 'No archived results'),
      make('div', 'rt-sra-empty-text', text)
    );
    return box;
  },

  // Reddit's search-row markup, so archive rows read exactly like native results.
  highlight(this: SubredditArchive, text: string, parsed: RCSParsedQuery | null) {
    const out = document.createDocumentFragment(),
      ranges =
        parsed && (globalThis.RCSCore as ArchiveSearchCore | undefined)?.highlightRanges
          ? (globalThis.RCSCore as ArchiveSearchCore).highlightRanges!(text, parsed)
          : [];
    let at = 0;
    for (const [start, end] of ranges) {
      if (start > at) out.append(text.slice(at, start));
      out.append(make('span', 'font-bold', text.slice(start, end)));
      at = end;
    }
    if (at < text.length) out.append(text.slice(at));
    return out;
  },

  communityLink(this: SubredditArchive, name: string) {
    const a = make('a', 'rt-sra-unit-community');
    a.href = '/r/' + encodeURIComponent(name) + '/?rt_view=archive';
    const icon = make('span', 'rt-sra-unit-icon');
    icon.append(this.avatar(24));
    a.append(icon, make('span', 'truncate', 'r/' + name));
    return a;
  },

  // Search units show Reddit's relative time ("8y ago") in faceplate-timeago's own <time> markup.
  searchTime(this: SubredditArchive, created: number) {
    const iso = new Date(created * 1000).toISOString(),
      t = make('faceplate-timeago'),
      time = make('time', '', ago(created));
    t.setAttribute('ts', iso);
    t.setAttribute('format', 'narrow');
    time.setAttribute('datetime', iso);
    time.title = new Date(created * 1000).toLocaleString(undefined, {
      dateStyle: 'full',
      timeStyle: 'short'
    });
    t.append(time);
    return t;
  },

  searchRawImage(this: SubredditArchive, item: ArchiveItem) {
    const media = (item.media as (RTMediaItem & { url?: string; poster?: string })[])?.find?.(
      (m) => m?.url || m?.poster
    );
    return media?.url || media?.poster || (/^https:\/\//.test(item.thumbnail || '') ? item.thumbnail : '');
  },

  searchImage(this: SubredditArchive, item: ArchiveItem) {
    if (item.over18 || item.spoiler) return '';
    return this.searchRawImage(item);
  },

  // Reddit's media tab: a grid of image tiles, thumbnail first.
  searchTile(this: SubredditArchive, state: ArchiveState, item: ArchiveItem) {
    let node = state.cards.get(item.fullname);
    if (node) return node;
    const parsed = state.parsed && !state.parsed.invalid ? state.parsed : null,
      f = globalThis.RTFeedFilters,
      type = f?.inferType?.(item) || '';
    node = make('a', 'rt-sra-tile');
    (node as HTMLAnchorElement).href = item.permalink || '#';
    node.dataset.testid = 'search-media-unit';
    node.dataset.rtUi = 'archive-search-unit';
    node.dataset.fullname = item.fullname;
    node.setAttribute('aria-label', item.title || 'Open post');
    const frame = make('div', 'rt-sra-tile-media'),
      src = this.searchImage(item),
      rawSrc = this.searchRawImage(item);
    const placeholder = () => {
      const box = make('div', 'rt-sra-tile-placeholder'),
        icon = f?.svgIcon?.(f.typeIcons?.[type], 24);
      if (icon) box.append(icon);
      if (item.over18 || item.spoiler) box.append(make('span', '', item.over18 ? 'NSFW' : 'Spoiler'));
      return box;
    };
    const mountImg = (url: string) => {
      const img = make('img');
      img.src = url;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => img.replaceWith(placeholder()), { once: true });
      frame.replaceChildren(img);
      if (['gallery', 'video', 'gif'].includes(type)) {
        const badge = f?.svgIcon?.(f.typeIcons?.[type], 16);
        if (badge) {
          const tag = make('span', 'rt-sra-tile-badge');
          tag.append(badge);
          frame.append(tag);
        }
      }
    };
    if (src) mountImg(src);
    else {
      frame.append(placeholder());
      if ((item.over18 || item.spoiler) && rawSrc) {
        node.dataset.rtSensitiveTile = 'true';
        node.addEventListener(
          'click',
          (event) => {
            if (node.classList.contains('rt-revealed')) return;
            event.preventDefault();
            event.stopPropagation();
            node.classList.add('rt-revealed');
            mountImg(rawSrc);
          },
          true
        );
      }
    }
    if (['gallery', 'video', 'gif'].includes(type)) {
      const badge = f?.svgIcon?.(f.typeIcons?.[type], 16);
      if (badge) {
        const tag = make('span', 'rt-sra-tile-badge');
        tag.append(badge);
        frame.append(tag);
      }
    }
    const title = make('div', 'rt-sra-tile-title');
    title.append(this.highlight(item.title || '', parsed));
    const meta = make('div', 'rt-sra-tile-meta');
    meta.append(
      make('span', '', compact(item.score || 0) + ' votes'),
      make('span', 'mx-2xs', '·'),
      this.searchTime(item.created)
    );
    node.append(frame, title, meta);
    state.cards.set(item.fullname, node);
    return node;
  },

  time(this: SubredditArchive, created: number) {
    const t = make('faceplate-timeago');
    t.setAttribute('ts', new Date(created * 1000).toISOString());
    t.setAttribute('format', 'narrow');
    t.textContent = day(created);
    return t;
  },

  searchUnit(this: SubredditArchive, state: ArchiveState, item: ArchiveItem) {
    let node = state.cards.get(item.fullname);
    if (node) return node;
    const parsed = state.parsed && !state.parsed.invalid ? state.parsed : null,
      permalink = item.permalink || '#';
    if (item.kind === 'comment') {
      node = make('div', 'rt-sra-unit');
      node.dataset.testid = 'search-sdui-comment-unit';
      node.dataset.rtUi = 'archive-search-unit';
      node.dataset.fullname = item.fullname;
      const cover = make('a', 'rt-sra-unit-cover');
      // The thread itself: from the post id when there is one (a fallback permalink ends in /comment/<id>/, and trimming
      // its last segment leaves /comment/, which is not a page).
      cover.href =
        item.linkId && /^[a-z0-9]{1,10}$/i.test(item.linkId)
          ? (item.subreddit ? '/r/' + encodeURIComponent(item.subreddit) : '') +
            '/comments/' +
            item.linkId +
            '/'
          : permalink.replace(/\/[a-z0-9]+\/?$/i, '/') || permalink;
      cover.setAttribute('aria-label', item.title || 'Open thread');
      const body = make('div', 'rt-sra-unit-body'),
        credit = make('div', 'rt-sra-unit-credit');
      credit.append(
        this.communityLink(item.subreddit),
        make('span', 'mx-2xs', '·'),
        this.searchTime(item.created)
      );
      body.append(credit);
      if (item.title) body.append(make('h2', 'rt-sra-unit-thread', item.title));
      // Native comment units: 24px avatar beside the plain username. Archive records carry no avatar, so Reddit's default one.
      const box = make('div', 'rt-sra-comment-box'),
        who = make('div', 'rt-sra-unit-credit'),
        valid = globalThis.RTPostModel.validateUsername(item.author),
        author = make(valid ? 'a' : 'span', 'rt-sra-comment-author');
      if (valid) (author as HTMLAnchorElement).href = '/user/' + encodeURIComponent(item.author) + '/';
      author.append(defaultAvatar(item.author, 24), make('span', 'truncate', item.author || '[deleted]'));
      who.append(author, make('span', 'mx-2xs', '·'), this.searchTime(item.created));
      const open = make('a', 'rt-sra-comment-link');
      open.href = permalink;
      open.setAttribute('aria-label', 'Open comment');
      const text = make('div', 'rt-sra-comment-text');
      for (const part of String(item.body || '')
        .split(/\n{2,}/)
        .slice(0, 6)) {
        const p = make('p');
        p.append(this.highlight(part, parsed));
        text.append(p);
      }
      box.append(who, open, text, make('p', 'rt-sra-unit-counts', compact(item.score || 0) + ' votes'));
      const thread = make('a', 'rt-sra-thread-link', 'Go To Thread');
      thread.href = cover.href;
      body.append(box, thread);
      node.append(cover, body);
    } else {
      node = make('div', 'rt-sra-unit');
      node.dataset.testid = 'search-post-unit';
      node.dataset.rtUi = 'archive-search-unit';
      node.dataset.fullname = item.fullname;
      const cover = make('a', 'rt-sra-unit-cover');
      cover.href = permalink;
      cover.setAttribute('aria-label', item.title || 'Open post');
      // Native post units show community and relative time only (no author).
      const body = make('div', 'rt-sra-unit-body'),
        credit = make('div', 'rt-sra-unit-credit');
      credit.append(
        this.communityLink(item.subreddit),
        make('span', 'mx-2xs', '·'),
        this.searchTime(item.created)
      );
      const title = make('a', 'rt-sra-unit-title');
      title.href = permalink;
      title.append(this.highlight(item.title || '', parsed));
      const counts = make('div', 'rt-sra-unit-counts');
      counts.append(
        make('span', '', compact(item.score || 0) + ' votes'),
        make('span', 'mx-2xs', '·'),
        make('span', '', compact(item.comments || 0) + ' comments')
      );
      body.append(credit, title, counts);
      node.append(cover, body);
      const thumb = this.searchImage(item);
      if (thumb) {
        const frame = make('div', 'rt-sra-unit-thumb'),
          img = make('img');
        img.src = thumb;
        img.alt = '';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => frame.remove(), { once: true });
        frame.append(img);
        node.append(frame);
      }
    }
    state.cards.set(item.fullname, node);
    return node;
  }
};
