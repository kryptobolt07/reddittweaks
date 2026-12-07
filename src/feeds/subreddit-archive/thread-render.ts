import type { ArchiveViewApi } from '../subreddit-archive-types';
import { defaultAvatar } from './avatars';
import type { SubredditArchive } from './controller';
import { compact, make } from './dom';
import { hold, unavailable } from './notice';
import { threadRoute } from './routes';

export const threadRenderMethods = {
  threadComment(this: SubredditArchive, comment: RTNormalizedComment) {
    // Reddit's comment element can render its own layout from light-DOM slots.
    // Request its native shadow renderer rather than reproducing the SSR grid.
    const node = make('shreddit-comment', 'col-start-2 rt-sra-thread-comment');
    node.id = comment.fullname;
    node.dataset.fullname = comment.fullname;
    node.dataset.rtUi = 'archive-thread-comment';
    const path =
      '/r/' + encodeURIComponent(this.name) + '/comments/' + comment.linkId + '/_/' + comment.id + '/';
    for (const [name, value] of Object.entries({
      'slot-config': 'shadow',
      thingid: comment.fullname,
      postid: 't3_' + comment.linkId,
      parentid: comment.parentId || 't3_' + comment.linkId,
      author: comment.author,
      permalink: path,
      depth: 0
    }))
      node.setAttribute(name, String(value));
    const author = make(
      'div',
      'flex relative ps-xs py-[2px] min-w-0 max-w-full text-body-2 tracking-normal items-start'
    );
    author.slot = 'commentMeta';
    const identity = make('div', 'flex items-center pe-xs overflow-hidden'),
      name = make('div', 'flex flex-none flex-row flex-nowrap items-center author-name-meta');
    if (globalThis.RTPostModel.validateUsername(comment.author)) {
      const link = make(
        'a',
        'truncate font-bold text-neutral-content-strong text-12 hover:underline',
        comment.author
      );
      link.href = '/user/' + encodeURIComponent(comment.author) + '/';
      name.append(link);
    } else name.append(make('span', 'text-neutral-content-weak text-12', comment.author || '[deleted]'));
    const postAuthor = this.threadState?.post?.author;
    if (
      comment.isSubmitter ||
      (postAuthor &&
        globalThis.RTPostModel.validateUsername(comment.author) &&
        comment.author.toLowerCase() === postAuthor.toLowerCase())
    )
      name.append(make('span', 'rt-sra-badge rt-sra-badge-op', 'OP'));
    if (comment.distinguished === 'moderator')
      name.append(make('span', 'rt-sra-badge rt-sra-badge-mod', 'MOD'));
    else if (comment.distinguished === 'admin')
      name.append(make('span', 'rt-sra-badge rt-sra-badge-admin', 'ADMIN'));
    if (comment.stickied) name.append(make('span', 'rt-sra-badge rt-sra-badge-pinned', 'Pinned'));
    if (comment.authorFlair) {
      const af = make('span', 'rt-sra-author-flair', comment.authorFlair);
      if (comment.authorFlairBg && /^#[0-9a-f]{3,8}$/i.test(comment.authorFlairBg)) {
        af.style.backgroundColor = comment.authorFlairBg;
        af.classList.add('rt-flair-colored');
      }
      if (comment.authorFlairTextColor === 'light' || comment.authorFlairTextColor === 'dark')
        af.classList.add('rt-flair-' + comment.authorFlairTextColor);
      name.append(af);
    }
    const timeLink = make('a', 'text-neutral-content-weak text-12 hover:no-underline');
    timeLink.href = path;
    timeLink.append(this.time(comment.created));
    name.append(make('span', 'inline-block my-0 mx-2xs text-12 text-neutral-content-weak', '•'), timeLink);
    if (comment.edited)
      name.append(make('span', 'rt-sra-edited text-12 text-neutral-content-weak', '• Edited'));
    identity.append(name);
    author.append(identity);
    const body = make('div', 'md text-14-scalable rounded-2 pb-2xs overflow-hidden pt-2xs');
    body.slot = 'comment';
    const text = make('div', 'py-0 xs:mx-xs mx-2xs max-w-full scalable-text');
    text.dir = 'auto';
    {
      const rendered =
        globalThis.RTMarkdown?.fromHtml?.(comment.bodyHtml!) ||
        globalThis.RTMarkdown?.render?.(comment.body || '');
      if (rendered) text.append(rendered);
      else text.append(make('p', '', comment.body || 'The archive has no original text for this comment.'));
    }
    body.append(text);
    const actions = make('shreddit-comment-action-row', 'block min-h-xl');
    actions.slot = 'actionRow';
    for (const [key, value] of Object.entries({
      'comment-id': comment.fullname,
      score: comment.score,
      'vote-state': 'NONE',
      'view-only': '',
      'comment-archived': '',
      permalink: path
    }))
      actions.setAttribute(key, String(value));
    const share = make('shreddit-comment-share-button');
    share.slot = 'comment-share';
    share.setAttribute('permalink', path);
    share.setAttribute('source-id', comment.fullname);
    for (const control of [actions, share])
      control.toggleAttribute('is-desktop-viewport', !this.threadViewport?.matches);
    actions.append(share);
    const avatar = make('div', 'flex flex-row items-center rt-sra-comment-avatar');
    avatar.slot = 'commentAvatar';
    avatar.append(
      defaultAvatar(
        comment.author,
        (comment as RTNormalizedComment & { depth?: number }).depth ? 24 : 32,
        globalThis.RTPostModel.validateUsername(comment.author)
          ? '/user/' + encodeURIComponent(comment.author) + '/'
          : ''
      )
    );
    node.append(avatar, author, body, actions);
    // Reddit can render snapshot scores but no action may mutate a snapshot.
    for (const type of ['click', 'keydown'])
      actions.addEventListener(
        type,
        (event) => {
          if (event.type === 'keydown' && !['Enter', ' '].includes((event as KeyboardEvent).key)) return;
          if (
            !event.composedPath().some((part) => (part as Element).matches?.('shreddit-comment-share-button'))
          ) {
            event.preventDefault();
            event.stopImmediatePropagation();
          }
        },
        true
      );
    return node;
  },

  renderThread(this: SubredditArchive) {
    const state = this.threadState;
    if (!state || !this.mounted) return;
    if (!state.commentsEl) {
      this.listEl!.replaceChildren();
      state.nodes = new Map();
      state.commentsEl = make('section', 'rt-sra-thread-comments');
      state.commentsEl.setAttribute('aria-label', 'Archived comments');
      this.listEl!.append(state.commentsEl);
      state.parkedCollapsed = new Set();
      state.commentWindow = (globalThis.RTArchiveView as ArchiveViewApi | undefined)?.createScrollWindow?.(
        state.commentsEl,
        state.nodes,
        (changed) => {
          if (this.threadState !== state) return;
          const ids = new Set();
          const add = (node: Element | null) => {
            if (node?.matches('shreddit-comment[data-rt-ui="archive-thread-comment"]')) ids.add(node.id);
          };
          for (const node of changed) {
            add(node.parentElement);
            add(node);
            for (const comment of node.querySelectorAll(
              'shreddit-comment[data-rt-ui="archive-thread-comment"]'
            ))
              add(comment);
          }
          const pending = [...ids];
          for (let index = 0; index < pending.length; index += 100)
            this.reddit({
              action: 'refresh-archive-thread',
              postId: state.route.postId,
              ids: pending.slice(index, index + 100)
            }).catch(() => {});
        }
      );
    }
    if (state.post && !state.postEl) {
      const card = (state.postEl = globalThis.RTPostDiscovery!.archiveCard(state.post, { thread: true })),
        native = card.querySelector('shreddit-post');
      if (native) {
        native.classList.add('rt-sra-thread-post');
        native.toggleAttribute('compact-ui', this.threadViewport?.matches === true);
        native.querySelector('[data-rt-source]')?.remove();
      }
      this.listEl!.insertBefore(card, state.commentsEl);
    }
    // Reddit renders the comment toolbar with the post, never before it: it arrives in the same frame as the post
    // (or with the first comments when the archive has no post record).
    if (!state.toolbarEl && (state.postEl || (state.missing && state.items.length))) {
      state.toolbarEl = this.commentToolbar(state);
      this.listEl!.insertBefore(state.toolbarEl, state.commentsEl);
    }
    const comments = state.commentsEl,
      nodes = state.nodes,
      items = new Map(state.items.map((item) => [item.fullname, item]));
    const hold = this.holdScroll();
    const changed = this.placeComments(state, items, nodes!, comments);
    hold?.();
    // An open comment search covers comments that arrive after it ran.
    if (state.commentQuery && state.searchedCount !== state.items.length) this.renderCommentSearch(state);
    if (state.items.length && !state.nativeModulesRequested && !state.nativeModulesError) {
      state.nativeModulesRequested = true;
      state.modulesController = new AbortController();
      this.reddit(
        { action: 'load-archive-comment-modules', postId: state.route.postId },
        state.modulesController.signal
      ).catch((error) => {
        if (this.threadState !== state) return;
        state.nativeModulesRequested = false;
        state.nativeModulesError = error.message || 'Reddit comment components are unavailable.';
        this.renderThread();
      });
    }
    if (changed)
      this.reddit({ action: 'refresh-archive-thread', postId: state.route.postId }).catch(() => {});
    this.statusTop!.hidden = true;
    this.statusTop!.textContent = '';
    this.footEl!.replaceChildren();
    if (state.nativeModulesError) {
      const note = make('p', 'rt-sra-note', state.nativeModulesError + ' '),
        retry = make('button', 'button button-small button-secondary', 'Retry Reddit components');
      retry.type = 'button';
      retry.addEventListener('click', () => {
        state.nativeModulesError = null;
        this.renderThread();
      });
      note.append(retry);
      this.footEl!.append(note);
    }
    // Reddit's page halo continues the top-level list; only nested reply controls use the small spinner.
    if (
      state.loading ||
      (this.io && !state.error && !state.stalled && (state.hiddenTop! > 0 || state.hasMore))
    )
      this.footEl!.append(this.loadingHalo('Loading archived comments'));
    if (!state.error && !state.loading) state.autoRetries = 0;
    if (state.error)
      this.footEl!.append(
        this.errorNote(
          state,
          () => this.threadState === state && JSON.stringify(threadRoute()) === JSON.stringify(state.route),
          () => this.loadThread({ more: Boolean(state.post && state.cursor) })
        )
      );
    if (!state.loading && !state.error) {
      if (state.missing)
        this.footEl!.append(
          make('p', 'rt-sra-note', 'This post is not in the archive. Coverage may be partial.')
        );
      else if (state.stalled)
        this.footEl!.append(
          make('p', 'rt-sra-note', 'The archive stopped paging here; more comments may exist.')
        );
      else if (!state.hasMore && !state.hiddenTop)
        this.footEl!.append(
          make(
            'p',
            'rt-sra-note',
            state.items.length
              ? 'End of what the archive returned · Coverage may be partial'
              : 'No archived comments returned. This does not establish that the post had no comments.'
          )
        );
      // A comment permalink, as Reddit shows it: the comment's thread first, the comment highlighted, and the page
      // scrolled so the comment toolbar sits just under Reddit's header.
      if (state.route.focusId && !state.focused) {
        const target = nodes!.get('t1_' + state.route.focusId);
        if (target?.isConnected) {
          state.focused = true;
          target.classList.add('rt-sra-highlighted');
          target.setAttribute('is-current-permalink', '');
          target.setAttribute('highlight-variant', 'reply');
          target.setAttribute('is-highlighted', '');
          const anchor = state.toolbarEl || state.commentsEl,
            headerBottom = () =>
              Math.max(
                0,
                document.querySelector('reddit-header-large,header')?.getBoundingClientRect().bottom || 0
              );
          const place = () => {
            if (!anchor.isConnected || this.threadState !== state) return;
            const delta = anchor.getBoundingClientRect().top - headerBottom();
            if (Math.abs(delta) >= 1) scrollBy(0, delta);
          };
          place();
          let moved = false;
          const stop = () => {
            moved = true;
          };
          addEventListener('wheel', stop, { passive: true, once: true });
          addEventListener('touchstart', stop, { passive: true, once: true });
          addEventListener('keydown', stop, { once: true });
          for (const ms of [150, 600, 1500])
            setTimeout(() => {
              if (!moved) place();
            }, ms);
        } else if (!state.loading)
          this.footEl!.append(
            make('p', 'rt-sra-note', 'The requested comment is not in the loaded archive records.')
          );
      }
    }
  }
};
