import type { UnapprovedFilter } from './controller';
import { env } from './env';
import type { Source, ApprovalView } from './types';
import { ARCHIVE_PAGES, ARCHIVE_DAYS, hiddenAttr, NOTES } from './constants';
import { requested } from './routing';
// Reddit's custom elements reject createElement once defined; parse once and clone an inert prototype (contract F7).
const customPrototypes = new Map<string, Element>();
const make = <Tag extends string>(tag: Tag, cls?: string, text?: string) => {
  let el;
  if (tag.includes('-')) {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(tag)) throw Error('Invalid custom element name.');
    let proto = customPrototypes.get(tag);
    if (!proto) {
      proto = globalThis.RTRuntime.parseElement(document, '<' + tag + '></' + tag + '>')!;
      customPrototypes.set(tag, proto);
    }
    el = document.adoptNode(proto.cloneNode(false)) as HTMLElement;
  } else el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null && text !== '') el.textContent = text;
  return el as Tag extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[Tag] : HTMLElement;
};
const link = (text: string, href: string, cls: string) => {
  const a = make('a', cls, text);
  a.href = href;
  return a;
};
const glyph = (kind: string) =>
  globalThis.RTFeedFilters?.svgIcon?.(kind, 16) ||
  globalThis.RTPostDiscovery?.glyph?.(kind) ||
  document.createElementNS('http://www.w3.org/2000/svg', 'svg');
const number = (n: unknown) => env.compactNumber.format(Number(n) || 0);

export const viewMethods = {
  ensureButton(this: UnapprovedFilter, name: string) {
    const sort = this.sortControl();
    if (!sort) return;
    let button = this.button;
    if (!button) {
      // Reddit's plain small feed-control button (measured: 32 px, pill radius, 12 px/600, weak content colour).
      button = this.button = make(
        'button',
        'rt-unapproved-button text-neutral-content-weak button-small button-plain items-center justify-center button inline-flex'
      );
      button.type = 'button';
      button.dataset.rtUi = 'unapproved-filter';
      button.dataset.rtUnapproved = 'button';
      button.append(make('span', 'flex items-center gap-2xs', 'Not yet approved'));
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.setActive(!requested());
      });
    }
    const on = requested();
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? 'Show the whole feed' : 'Show only posts no moderator has approved yet in r/' + name;
    const label = button.firstElementChild!;
    if (on && !label.querySelector('svg')) label.prepend(glyph('checkmark'));
    if (!on) label.querySelector('svg')?.remove();
    if (sort.nextElementSibling !== button) sort.after(button);
  },
  removeButton(this: UnapprovedFilter) {
    this.button?.remove();
  },
  mount(this: UnapprovedFilter, name: string, source: Source = 'modqueue') {
    const feed = document.querySelector('shreddit-feed');
    if (!feed) return;
    if (this.view?.feed === feed && this.view.source === source && this.view.root.isConnected) return;
    this.unmount();
    const generation = ++this.generation,
      root = make('section', 'rt-unapproved');
    root.dataset.rtUi = 'unapproved-list';
    root.dataset.rtUnapproved = 'list';
    root.dataset.rtUnapprovedSource = source;
    root.setAttribute(
      'aria-label',
      (source === 'archive' ? 'Posts awaiting approval in r/' : 'Posts not yet approved in r/') + name
    );
    const summary = make('p', 'rt-unapproved-summary text-12 text-neutral-content-weak m-0 px-md pt-sm');
    summary.setAttribute('role', 'status');
    summary.tabIndex = -1;
    const note = make(
      'p',
      'rt-unapproved-source text-12 text-neutral-content-weak m-0 px-md pb-sm',
      NOTES[source]
    );
    const list = make('div', 'rt-unapproved-rows'),
      more = make(
        'button',
        'rt-unapproved-more button-secondary button-small button inline-flex items-center justify-center',
        'Show more'
      );
    more.type = 'button';
    more.hidden = true;
    const retry = make(
      'button',
      'rt-unapproved-retry button-secondary button-small button inline-flex items-center justify-center',
      'Retry'
    );
    retry.type = 'button';
    retry.hidden = true;
    const actions = make('div', 'rt-unapproved-actions flex justify-center gap-sm py-md');
    actions.append(more, retry);
    root.append(summary, note, list, actions);
    feed.before(root);
    feed.setAttribute(hiddenAttr, '');
    // Archive state: the 7-day cutoff, Arctic Shift cursor, pages read, posts read but not yet checked with Reddit,
    // IDs seen, why the check stopped short of 7 days ('cap' or 'stalled'), and posts Reddit didn't answer for.
    const cutoff = Math.floor(this.now() / 60000) * 60 - ARCHIVE_DAYS * 86400;
    this.view = {
      name,
      source,
      feed,
      root,
      summary,
      note,
      list,
      more,
      retry,
      items: new Map(),
      renderedIds: new Set(),
      after: null,
      cursors: new Set(),
      loading: false,
      done: false,
      error: '',
      generation,
      cutoff,
      cursor: null,
      pages: 0,
      pending: [],
      seen: new Set(),
      last: false,
      partial: '',
      unchecked: 0
    };
    more.addEventListener('click', () => this.load());
    retry.addEventListener('click', () => this.load());
    this.load();
  },
  unmount(this: UnapprovedFilter) {
    const view = this.view;
    if (!view) return;
    this.view = null;
    this.generation++;
    view.root.remove();
    if (view.feed.isConnected) view.feed.removeAttribute(hiddenAttr);
  }
};

export const renderMethods = {
  // Never "complete": the archive can lag or miss posts (spec L5-L7). A short check says why.
  archiveSummary(this: UnapprovedFilter, view: ApprovalView, count: number, label: string) {
    const where = ' in r/' + view.name;
    if (view.error)
      return (
        (count ? 'Showing ' + label + ' held for review' + where + ' · ' : '') +
        'Couldn’t check posts awaiting approval: ' +
        view.error +
        '.'
      );
    if (view.loading)
      return count
        ? 'Showing ' + label + ' held for review' + where + ' · Checking…'
        : 'Checking recent posts' + where + '…';
    const notes = [];
    if (view.recorded) notes.push('status when posted');
    if (view.partial === 'cap')
      notes.push(
        'only the newest ' +
          ARCHIVE_PAGES * 100 +
          ' posts were checked; older posts from the last 7 days weren’t'
      );
    if (view.partial === 'stalled')
      notes.push('the archive listing stopped early; older posts weren’t checked');
    if (view.unchecked)
      notes.push(
        view.unchecked.toLocaleString('en-US') +
          ' ' +
          (view.unchecked === 1 ? 'post' : 'posts') +
          ' couldn’t be checked with Reddit'
      );
    const tail = notes.length ? ' · ' + notes.join(' · ') : '';
    if (!count)
      return notes.length
        ? 'No posts found waiting for approval' + where + tail + '.'
        : 'No posts are waiting for approval' + where + ' in the last 7 days.';
    return label + ' held for review' + where + (tail || ' in the last 7 days');
  },
  render(this: UnapprovedFilter) {
    const view = this.view;
    if (!view) return;
    const count = view.items.size,
      label = count.toLocaleString('en-US') + ' ' + (count === 1 ? 'post' : 'posts');
    let frag: DocumentFragment | null = null;
    for (const post of view.items.values()) {
      if (view.renderedIds.has(post.id)) continue;
      view.renderedIds.add(post.id);
      if (!frag) frag = document.createDocumentFragment();
      frag.append(this.row(post));
    }
    if (frag) view.list.append(frag);
    if (view.source === 'archive') {
      view.summary.textContent = this.archiveSummary(view, count, label);
      if (view.error) view.summary.dataset.error = 'true';
      else delete view.summary.dataset.error;
      view.more.hidden = true;
      view.retry.hidden = !view.error || view.loading;
      view.root.setAttribute('aria-busy', String(view.loading));
      return;
    }
    if (view.error) {
      view.summary.textContent =
        (count ? 'Showing ' + label + ' not yet approved in r/' + view.name + ' · ' : '') +
        'Couldn’t load the moderation queue: ' +
        view.error.replace(/\.$/, '') +
        '.';
      view.summary.dataset.error = 'true';
    } else {
      delete view.summary.dataset.error;
      view.summary.textContent =
        view.loading && !count
          ? 'Loading posts not yet approved in r/' + view.name + '…'
          : !count
            ? 'No posts are waiting for approval in r/' + view.name + '.'
            : (view.done
                ? label + ' not yet approved in r/' + view.name
                : 'Showing the newest ' + label + ' not yet approved in r/' + view.name) +
              (view.loading ? ' · Loading…' : '');
    }
    view.more.hidden = view.done || view.loading || Boolean(view.error);
    view.retry.hidden = !view.error || view.loading;
    view.root.setAttribute('aria-busy', String(view.loading));
  },
  // Reddit's search post row (the same markup as our list searches), without any action that writes.
  row(this: UnapprovedFilter, post: RTNormalizedPost) {
    const wrap = make('div', 'rt-search-unit');
    wrap.dataset.rtSearchUnit = 'post';
    wrap.dataset.rtUnapprovedId = post.id;
    const dot = () => make('span', 'mx-2xs', '·'),
      time = make('faceplate-timeago');
    time.setAttribute('ts', new Date(post.created * 1000).toISOString());
    time.setAttribute('format', 'narrow');
    const row = make(
      'div',
      'flex justify-between items-center hover:bg-neutral-background-hover xs:rounded-4 relative p-md my-2xs'
    );
    row.dataset.testid = 'search-post-unit';
    const h2 = make('h2', 'm-0'),
      cover = link('', post.permalink, 'absolute inset-0');
    cover.setAttribute('aria-label', post.title || 'Post');
    h2.append(cover);
    const thumb =
      (post.media || []).map((item) => (item.kind === 'video' ? item.poster : item.url)).find(Boolean) ||
      env.M.mediaUrl?.(post.thumbnail || '') ||
      '';
    const body = make(
      'div',
      'w-full flex flex-col items-start min-w-0' + (thumb ? ' pe-md overflow-hidden' : '')
    );
    const credit = make(
        'div',
        'post-credit-row flex items-center mb-xs relative overflow-hidden whitespace-nowrap w-auto max-w-full'
      ),
      meta = make('span', 'flex items-center text-neutral-content-weak text-12 overflow-hidden');
    const author = link(
      'u/' + post.author,
      '/user/' + encodeURIComponent(post.author) + '/',
      'text-neutral-content-weak font-semibold relative hover:underline'
    );
    meta.append(author, dot(), time);
    if (post.over18) {
      meta.append(dot(), make('span', 'rt-search-tag font-semibold', 'NSFW'));
    }
    if (post.spoiler) {
      meta.append(dot(), make('span', 'rt-search-tag font-semibold', 'Spoiler'));
    }
    credit.append(meta);
    const title = link(
      post.title || '[untitled]',
      post.permalink,
      'xs:text-18 text-neutral-content-strong no-underline hover:no-underline visited:text-neutral-content-weak text-ellipsis mb-xs line-clamp-3 font-semibold text-16 relative'
    );
    title.dataset.testid = 'post-title-text';
    const counter = make('div', 'text-neutral-content-weak text-12');
    counter.dataset.testid = 'search-counter-row';
    counter.append(
      make('span', '', number(post.score) + ' ' + (Number(post.score) === 1 ? 'vote' : 'votes')),
      dot(),
      make('span', '', number(post.comments) + ' ' + (Number(post.comments) === 1 ? 'comment' : 'comments'))
    );
    body.append(credit, title, counter);
    row.append(h2, body);
    if (thumb) {
      const a = link('', post.permalink, 'relative');
      a.setAttribute('aria-label', (post.title || 'Post') + ' thumbnail image');
      const img = make('img', 'block rounded-2 object-cover h-[60px] w-[80px] xs:h-[90px] xs:w-[120px]');
      img.src = thumb;
      img.alt = post.title || '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      if (post.over18 || post.spoiler) img.style.filter = 'blur(12px)';
      a.append(img);
      row.append(a);
    }
    wrap.append(
      row,
      make('hr', 'list-divider-line border-0 border-b-sm border-solid border-b-neutral-border-weak xs:mx-md')
    );
    return wrap;
  }
};
