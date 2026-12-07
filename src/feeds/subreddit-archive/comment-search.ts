import type { ArchiveThreadState } from '../subreddit-archive-types';
import { defaultAvatar } from './avatars';
import { commentFields } from './constants';
import type { SubredditArchive } from './controller';
import { ago, compact, make, srOnly } from './dom';
import { pdpIcon } from './icons';

export const commentSearchMethods = {
  // Reddit's comment search results: "All Comments" (back to the tree), then one grey card per matching comment
  // linking to its permalink; no count line. No matches: Reddit's telescope box.
  renderCommentSearch(this: SubredditArchive, state: ArchiveThreadState) {
    const raw = (state.commentQuery || '').trim();
    state.commentsEl!.hidden = Boolean(raw);
    if (!raw) {
      state.searchEl?.remove();
      state.searchEl = null;
      return;
    }
    const results = (state.searchEl ||= make('div', 'w-full rt-sra-comment-results'));
    results.dataset.rtUi = 'archive-comment-results';
    if (!results.isConnected) state.commentsEl!.after(results);
    const back = make(
      'button',
      'm-xs border-none button-small px-[calc(var(--rem10)-var(--button-border-width,0px))] button-plain items-center justify-center button inline-flex rt-sra-cs-back'
    );
    back.type = 'button';
    back.setAttribute('rpl', '');
    back.setAttribute('aria-label', 'Back');
    back.title = 'Navigate to all comments';
    {
      const outer = make('span', 'flex items-center justify-center'),
        icon = make('span', 'flex ms-[-2px] me-xs');
      icon.append(pdpIcon('arrow-back'));
      outer.append(icon, make('span', 'flex items-center gap-xs', 'All Comments'));
      back.append(outer, srOnly('Show all Comments tree'));
    }
    back.addEventListener('click', () => {
      state.closeCommentSearch?.({ focus: false });
      const top = state.toolbarEl?.getBoundingClientRect().top;
      if (top! < 0) state.toolbarEl!.scrollIntoView({ block: 'start' });
    });
    const closeRow = make('div', 'w-full rt-sra-cs-close');
    closeRow.append(back);
    // The same query language as every other search box: words, "phrases", OR, NOT/-word, ( ), author:/u/ and body:.
    const core = globalThis.RCSCore,
      parsed = core?.parseQuery ? core.parseQuery(raw, { fields: commentFields }) : null;
    if (parsed?.invalid) {
      results.replaceChildren(
        closeRow,
        this.commentSearchEmpty(raw, (parsed.errors || []).join(' · ') || 'Check the search.')
      );
      return;
    }
    const record = (item: RTNormalizedComment): RTSearchRecord =>
      globalThis.RTPostModel?.searchRecord?.({ ...item, kind: 'comment' }) ||
      ({ body: item.body, author: item.author } as RTSearchRecord);
    const query = raw.toLowerCase(),
      hits = state.items.filter((item) =>
        parsed && (core as { matchRecord?: NonNullable<typeof RCSCore>['matchRecord'] }).matchRecord
          ? core!.matchRecord(parsed, record(item))
          : String(item.body || '')
              .toLowerCase()
              .includes(query) ||
            String(item.author || '')
              .toLowerCase()
              .includes(query)
      );
    state.searchedCount = state.items.length;
    if (!hits.length) {
      results.replaceChildren(
        closeRow,
        state.loading && !state.items.length
          ? this.loadingHalo('Loading archived comments')
          : this.commentSearchEmpty(raw)
      );
      return;
    }
    const list = make('div', 'mt-md mx-xs xs:mx-0 rt-sra-cs-list');
    list.setAttribute('role', 'feed');
    hits.slice(0, 100).forEach((item, index) => list.append(this.commentSearchCard(state, item, index)));
    results.replaceChildren(closeRow, list);
  },

  commentSearchCard(
    this: SubredditArchive,
    state: ArchiveThreadState,
    item: RTNormalizedComment,
    index: number
  ) {
    const article = make('div', 'rt-sra-cs-article');
    article.setAttribute('role', 'article');
    article.setAttribute('aria-posinset', String(index + 1));
    article.setAttribute('aria-setsize', '-1');
    article.tabIndex = -1;
    article.dataset.rtUi = 'archive-comment-hit';
    const card = make(
        'div',
        'bg-neutral-background-weak rounded-4 relative w-100 group mb-md hover:bg-neutral-background-hover rt-sra-cs-hit'
      ),
      pad = make('div', 'p-md relative');
    card.append(pad);
    article.append(card);
    const head = make('div', 'text-neutral-content-weak text-12 flex items-center rt-sra-cs-hit-head'),
      valid = globalThis.RTPostModel?.validateUsername?.(item.author);
    const who = make(
      valid ? 'a' : 'span',
      'text-neutral-content-strong text-12 hover:no-underline flex items-center relative group-hover:z-1 a no-visited hover:underline cursor-pointer'
    );
    if (valid) (who as HTMLAnchorElement).href = '/user/' + encodeURIComponent(item.author) + '/';
    const avatar = make(
      'span',
      'inline-flex items-center justify-center w-lg h-lg relative pointer-events-auto me-xs rt-sra-cs-avatar'
    );
    avatar.append(defaultAvatar(item.author, 24));
    who.append(avatar, document.createTextNode(item.author || '[deleted]'));
    const date = make('faceplate-timeago');
    date.setAttribute('ts', new Date(item.created * 1000).toISOString());
    date.setAttribute('short', '');
    date.textContent = ago(item.created);
    head.append(who, make('span', 'mx-2xs', '·'), date);
    const link = make(
      'a',
      'hover:no-underline no-underline no-visited absolute inset-0 a hover:underline cursor-pointer rt-sra-cs-link'
    );
    link.href =
      '/r/' + encodeURIComponent(this.name) + '/comments/' + state.route.postId + '/_/' + item.id + '/';
    link.setAttribute('aria-labelledby', 'rt-sra-cs-content-' + index);
    const content = make('span');
    content.id = 'rt-sra-cs-content-' + index;
    const body = make(
      'div',
      'i18n-search-comment-content max-h-[260px] overflow-hidden text-ellipsis text-neutral-content-strong hover:no-underline no-underline no-visited [--emote-size:20px] rt-sra-cs-hit-body'
    );
    body.dir = 'auto';
    const rendered =
      globalThis.RTMarkdown?.fromHtml?.(item.bodyHtml!) || globalThis.RTMarkdown?.render?.(item.body || '');
    if (rendered) body.append(rendered);
    else for (const para of String(item.body || '').split(/\n{2,}/)) body.append(make('p', '', para.trim()));
    content.append(body);
    const fade = make(
      'div',
      'h-[21px] mt-[-21px] from-[color:var(--color-neutral-background-weak)] bg-gradient-to-t isolate pointer-events-none group-hover:from-[color:var(--color-neutral-background-hover)] rt-sra-cs-fade'
    );
    fade.hidden = true;
    requestAnimationFrame?.(() => globalThis.RTPostDiscovery?.clipFade?.(body, fade));
    const score = Number(item.score) || 0,
      votes = make('p', 'text-neutral-content-weak text-12 rt-sra-cs-hit-votes');
    votes.append(make('span', '', compact(score) + ' ' + (Math.abs(score) === 1 ? 'vote' : 'votes')));
    pad.append(head, link, content, fade, votes);
    return article;
  },

  commentSearchEmpty(this: SubredditArchive, raw: string, problem?: string) {
    const box = make('div', 'flex mt-md p-md bg-neutral-background-weak rounded-2 rt-sra-cs-empty');
    box.dataset.testid = 'search-no-results';
    const img = make('img', 'me-md w-[52px] h-2xl xs:w-[68px] xs:h-3xl rt-sra-cs-empty-img');
    img.src = 'https://www.redditstatic.com/shreddit/assets/telescope-snoo.svg';
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    const text = make('div'),
      title = make(
        'div',
        'text-neutral-content font-semibold text-16 xs:text-18 mb-xs rt-sra-cs-empty-title',
        problem ? problem : 'Hm... we couldn’t find any results for “' + raw + '”'
      );
    const hint = make('div', 'text-neutral-content-weak text-12 xs:text-14 rt-sra-cs-empty-hint');
    const adjust = make('button', 'rt-sra-cs-adjust', 'adjust your search');
    adjust.type = 'button';
    adjust.addEventListener('click', () => {
      const field = this.threadState?.commentField;
      (field?.shadowRoot?.querySelector<HTMLElement>('textarea,input') || field)?.focus?.({
        preventScroll: true
      });
    });
    hint.append(
      problem
        ? 'Check the search syntax (Ctrl+/ for tips) or '
        : 'Double-check your spelling or try different keywords to ',
      adjust,
      '. Archived comments may be incomplete.'
    );
    text.append(title, hint);
    box.append(img, text);
    return box;
  }
};
