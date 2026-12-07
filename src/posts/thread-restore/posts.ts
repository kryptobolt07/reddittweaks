import type { ThreadRestore } from './controller';
import { env } from './env';
import {
  authorGone,
  blockedLabel,
  contentGone,
  cueOf,
  make,
  pendingAuthor,
  postAuthorLabel,
  retryable,
  unmarkAuthor
} from './helpers';
import type { ArchiveError, AuthorPatch, PostPatch, PostState, RestoredSource } from './types';

export const postMethods = {
  // The open post itself: deleted/removed posts get their archived title,
  // formatted body and (image posts) image inside Reddit's own post element.
  restorePost(this: ThreadRestore) {
    const postId = this.postId,
      native = [...document.querySelectorAll('main shreddit-post[id="t3_' + postId + '"]')].find(
        (node) => !node.closest('[data-rt-ui],shreddit-feed')
      );
    if (!native || document.documentElement.hasAttribute('data-rt-subreddit-archive')) return;
    const state: PostState =
      this.postState?.native === native
        ? this.postState
        : (this.postState = {
            native,
            status: env.M.domStatus(native) || (contentGone(native) ? 'deleted' : null)
          });
    const { status } = state;
    // An account that blocked the reader: its post shows [deleted] without body or media. Ask Reddit's
    // signed-out view first; the archive is asked only when that shows no live author.
    if (state.signedOut === 'pending' || state.signedOut === 'found') return;
    if (
      !state.signedOut &&
      !state.started &&
      this.signedOutEnabled() &&
      (authorGone(native) || postAuthorLabel(native))
    ) {
      state.signedOut = 'pending';
      native.setAttribute('data-rt-pending', '');
      this.holdPostAuthor(state);
      const settle = () => {
        if (this.postState === state) {
          this.releasePostAuthor(state);
          native.removeAttribute('data-rt-pending');
          native.setAttribute('data-rt-settled', '');
        }
      };
      this.later(() => {
        if (state.signedOut === 'pending') settle();
      });
      return Promise.resolve()
        .then(() => this.reddit({ action: 'blocked-thread-items', postId, post: true, ids: [] }))
        .then(
          (result) => {
            if (this.postState !== state) return;
            const found = result?.post;
            if (found && found.id === postId && env.M.validateUsername(found.author)) {
              state.signedOut = 'found';
              this.applySignedOutPost(state, found);
              settle();
              return;
            }
            state.signedOut = 'none';
            native.removeAttribute('data-rt-pending');
            this.restorePost();
          },
          () => {
            if (this.postState !== state) return;
            state.signedOut = 'none';
            native.removeAttribute('data-rt-pending');
            this.restorePost();
          }
        );
    }
    if (!this.enabled()) {
      if (state.signedOut === 'none' || !this.signedOutEnabled()) {
        this.releasePostAuthor(state);
        native.setAttribute('data-rt-settled', '');
      }
      return;
    }
    if (state.started) {
      this.applyPostAuthor(state);
      return;
    }
    if (!status) {
      // A deleted account's post keeps its content; only its [deleted] author is looked up, with no deletion cues.
      if (!authorGone(native) && !postAuthorLabel(native)) {
        native.setAttribute('data-rt-settled', '');
        return;
      }
      state.started = true;
      if (this.postAuthors.has(postId)) {
        state.archivedAuthor = this.postAuthors.get(postId);
        this.applyPostAuthor(state);
        this.releasePostAuthor(state);
        native.setAttribute('data-rt-settled', '');
        return;
      }
      this.holdPostAuthor(state);
      return this.lookupPost(postId, state)
        .then((result) => {
          if (this.postState !== state || !this.enabled()) return;
          const found = (result?.posts || [])
            .map((raw) => env.M.normalizePost(raw, { source: 'arctic-shift' }))
            .find((post) => post?.id === postId);
          state.archivedAuthor = env.M.validateUsername(found?.author) ? found!.author : null;
          this.cachePostAuthor(postId, state.archivedAuthor);
          this.applyPostAuthor(state);
        })
        .catch(() => {})
        .finally(() => {
          if (this.postState === state) {
            this.releasePostAuthor(state);
            native.setAttribute('data-rt-settled', '');
          }
        });
    }
    state.started = true;
    native.setAttribute('data-rt-pending', '');
    this.holdPostAuthor(state);
    // What Reddit's own notice says decides whether the cue may name the author.
    const reason = [
      native.getAttribute('post-title'),
      native.querySelector('[slot="title"]')?.textContent,
      ...[...native.querySelectorAll('[slot="post-removed-banner"],[slot="text-body"] p')].map(
        (node) => node.textContent
      )
    ].join(' ');
    // Skeleton lines where the body goes while the archive is asked.
    const skeleton = globalThis.RTArchiveView?.skeleton({ lines: 3 });
    if (skeleton) {
      native.append(skeleton);
      for (const slot of ['text-body', 'post-recovery-section', 'post-removed-banner']) {
        skeleton.slot = slot;
        if (!native.shadowRoot || skeleton.assignedSlot) break;
      }
    }
    state.skeleton = skeleton;
    // The cue's space is reserved now (invisible) so the credit bar does not shift when it appears.
    const badge = (state.reserved = this.makeBadge(status, 'rt-post-indicator'));
    badge.dataset.rtReserved = 'true';
    badge.setAttribute('aria-hidden', 'true');
    const credit = native.querySelector('[slot="credit-bar"]') || native;
    let actions = credit.querySelector('shreddit-post-overflow-menu');
    while (actions && actions.parentElement !== credit) actions = actions.parentElement;
    if (actions) actions.prepend(badge);
    else {
      badge.style.marginInlineStart = 'auto';
      credit.append(badge);
    }
    const settle = () => {
      skeleton?.remove();
      this.releasePostAuthor(state);
      native.removeAttribute('data-rt-pending');
      native.setAttribute('data-rt-settled', '');
    };
    this.later(() => {
      if (this.postState === state) settle();
    });
    return this.lookupPost(postId, state)
      .then((result) => {
        if (this.postState !== state || !this.enabled()) return;
        const found = (result?.posts || [])
          .map((raw) => env.M.normalizePost(raw, { source: 'arctic-shift' }))
          .find((post) => post?.id === postId);
        const author = native.getAttribute('author') || '',
          archived =
            found &&
            (!author || author === '[deleted]' || author.toLowerCase() === found.author.toLowerCase())
              ? found
              : null;
        const restricted =
          archived?.over18 ||
          archived?.spoiler ||
          native.matches('[nsfw],[spoiler],[is-nsfw],[over-18]') ||
          Boolean(native.querySelector('shreddit-content-gate,[slot="nsfw-blocker"]'));
        const patch: PostPatch = (state.patch = { native, added: [], title: null, author: null });
        const title = native.querySelector('[slot="title"]');
        if (
          archived &&
          title &&
          archived.title &&
          env.M.noticeStatus(title.textContent) &&
          !env.M.noticeStatus(archived.title)
        ) {
          patch.title = { node: title, original: [...title.childNodes] };
          const text = make('span', '', archived.title);
          text.dataset.rtRecoveredText = 'true';
          title.replaceChildren(text);
        }
        const place = (node: HTMLElement, slots: string[]) => {
          native.append(node);
          patch.added.push(node);
          for (const slot of slots) {
            node.slot = slot;
            if (!native.shadowRoot || node.assignedSlot) return;
          }
          if (native.shadowRoot && !node.assignedSlot) node.removeAttribute('slot');
        };
        const text = archived?.body?.trim();
        if (
          !restricted &&
          text &&
          !env.M.noticeStatus(text) &&
          !native.querySelector('[slot="text-body"] [data-rt-recovered-text]')
        ) {
          const body = make('div', 'md text-14 pb-xs rt-recovered-md');
          body.dataset.rtRecoveredText = 'true';
          const rendered =
            globalThis.RTMarkdown?.fromHtml(archived!.bodyHtml!) || globalThis.RTMarkdown?.render(text);
          if (rendered) body.append(rendered);
          else body.append(make('p', '', text));
          place(body, ['text-body', 'post-recovery-section', 'post-removed-banner']);
        }
        if (
          !restricted &&
          archived?.media?.length &&
          !native.querySelector('[slot="post-media-container"] img,[slot="post-media-container"] video')
        ) {
          const subreddit = native.getAttribute('subreddit-prefixed-name') || '',
            alt = (subreddit ? subreddit + ' - ' : '') + (archived.title || '');
          let figure = globalThis.RTArchiveView?.media(archived.media, { alt, postId: archived.id });
          // Minimal fallback for environments where the shared view is unavailable.
          if (!figure) {
            const safe = archived.media.filter((item) =>
              env.M.mediaUrl((item as RTMediaItem & { url?: string }).url)
            );
            if (safe.length) {
              figure = make('div', 'rt-archive-media-group rt-archived-media');
              figure.dataset.rtRecoveredText = 'true';
              for (const item of safe) {
                const img = make('img');
                img.src = env.M.mediaUrl((item as RTMediaItem & { url?: string }).url);
                img.alt = alt;
                img.loading = 'lazy';
                img.referrerPolicy = 'no-referrer';
                if (item.kind !== 'image') {
                  img.className = 'rt-archive-link-thumbnail';
                  img.style.cssText = 'width: 140px; height: 100px; object-fit: cover;';
                }
                figure.append(img);
              }
            }
          }
          if (figure) place(figure, ['post-media-container', 'text-body', 'post-recovery-section']);
        }
        // Deleted posts show [deleted] as their author; the snapshot still names them.
        if (archived && env.M.validateUsername(archived.author)) {
          state.archivedAuthor = archived.author;
          this.cachePostAuthor(postId, archived.author);
          this.applyPostAuthor(state);
        }
        // The status cue always shows, even when the snapshot adds nothing else.
        const when = archived?.retrieved
          ? ' from ' +
            new Date(archived.retrieved * 1000).toLocaleDateString(undefined, {
              year: 'numeric',
              month: 'short',
              day: 'numeric'
            })
          : '';
        const restored = Boolean(patch.title || patch.added.length);
        const detail = !archived
          ? 'Not in the Arctic Shift archive'
          : restored
            ? 'Restored from an Arctic Shift snapshot' + when
            : 'The Arctic Shift snapshot has nothing more' + when;
        const label =
          cueOf(status, reason) +
          ' · ' +
          detail +
          (archived && env.M.validateUsername(archived.author)
            ? ' · Originally posted by u/' + archived.author
            : '');
        this.labelBadge(badge, label);
        patch.added.push(badge);
        state.reserved = null;
      })
      .catch(() => {})
      .finally(() => {
        if (this.postState === state) {
          state.reserved?.remove();
          settle();
        }
      });
  },

  // Fill a blocked account's post from Reddit's signed-out view: its author, its text and its media, inside
  // Reddit's own post element, with a cue saying where they came from.
  applySignedOutPost(this: ThreadRestore, state: PostState, post: RTNormalizedPost) {
    const { native } = state,
      patch = (state.patch ||= { native, added: [], title: null, author: null });
    const place = (node: HTMLElement, slots: string[]) => {
      native.append(node);
      patch.added.push(node);
      for (const slot of slots) {
        node.slot = slot;
        if (!native.shadowRoot || node.assignedSlot) return;
      }
      if (native.shadowRoot && !node.assignedSlot) node.removeAttribute('slot');
    };
    const restricted =
      native.matches('[nsfw],[spoiler],[is-nsfw],[over-18]') ||
      Boolean(native.querySelector('shreddit-content-gate,[slot="nsfw-blocker"]'));
    const text = typeof post.body === 'string' ? post.body.trim() : '';
    // Like restorePost: an NSFW or spoiler post's text stays behind Reddit's own gate.
    if (
      !restricted &&
      text &&
      !env.M.noticeStatus(text) &&
      !native.querySelector('[slot="text-body"] [data-rt-recovered-text]')
    ) {
      const body = make('div', 'md text-14 pb-xs rt-recovered-md');
      body.dataset.rtRecoveredText = 'true';
      const rendered = globalThis.RTMarkdown?.fromHtml(post.bodyHtml!) || globalThis.RTMarkdown?.render(text);
      if (rendered) body.append(rendered);
      else body.append(make('p', '', text));
      place(body, ['text-body', 'post-recovery-section', 'post-removed-banner']);
    }
    if (
      !restricted &&
      Array.isArray(post.media) &&
      post.media.length &&
      !native.querySelector(
        '[slot="post-media-container"] img,[slot="post-media-container"] video,[data-rt-recovered-text].rt-archive-media-group'
      )
    ) {
      const subreddit = native.getAttribute('subreddit-prefixed-name') || '',
        alt = (subreddit ? subreddit + ' - ' : '') + (post.title || native.getAttribute('post-title') || '');
      let figure = globalThis.RTArchiveView?.media(post.media, { alt, postId: post.id, href: post.url });
      if (!figure) {
        const safe = post.media
          .map((item) => env.M.mediaUrl(item.kind === 'video' ? item.poster : item.url))
          .filter(Boolean);
        if (safe.length) {
          figure = make('div', 'rt-archive-media-group rt-archived-media');
          figure.dataset.rtRecoveredText = 'true';
          for (const url of safe) {
            const img = make('img');
            img.src = url;
            img.alt = alt;
            img.loading = 'lazy';
            img.referrerPolicy = 'no-referrer';
            figure.append(img);
          }
        }
      }
      if (figure) place(figure, ['post-media-container', 'text-body', 'post-recovery-section']);
    }
    state.archivedAuthor = post.author;
    this.cachePostAuthor(state.native.id.slice(3).toLowerCase(), post.author);
    if (!patch.author?.link.isConnected)
      patch.author = this.restorePostAuthor(native, post.author, 'signed-out');
    const badge = this.labelBadge(this.makeBadge('blocked', 'rt-post-indicator'), blockedLabel(post.author));
    const credit = native.querySelector('[slot="credit-bar"]') || native;
    let actions = credit.querySelector('shreddit-post-overflow-menu');
    while (actions && actions.parentElement !== credit) actions = actions.parentElement;
    if (actions) actions.prepend(badge);
    else {
      badge.style.marginInlineStart = 'auto';
      credit.append(badge);
    }
    patch.added.push(badge);
  },

  // The post header's [deleted] author while the signed-out view, then the archive, is asked: one skeleton
  // for both, shown at most pendingMs in all.
  holdPostAuthor(this: ThreadRestore, state: PostState) {
    if (state.authorShown) return;
    const label = postAuthorLabel(state.native);
    if (!label) return;
    if (state.authorLabel !== label) unmarkAuthor(state.authorLabel);
    state.authorLabel = label;
    if (label.hasAttribute(pendingAuthor)) return;
    label.setAttribute(pendingAuthor, '');
    this.later(() => {
      if (this.postState === state && label.hasAttribute(pendingAuthor)) {
        state.authorShown = true;
        this.releasePostAuthor(state);
      }
    });
  },

  releasePostAuthor(this: ThreadRestore, state: PostState) {
    unmarkAuthor(state.authorLabel);
    state.authorLabel = null;
  },

  // The post's archive lookup retries transient failures, bounded like the comments'.
  async lookupPost(this: ThreadRestore, postId: string, state: PostState) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.archive({ action: 'archive-ids', ids: [postId] });
      } catch (error) {
        if (
          !retryable((error as ArchiveError | null)?.code) ||
          attempt > 3 ||
          this.postState !== state ||
          !this.enabled()
        )
          throw error;
        const wait = Math.min(
          120000,
          Math.max(
            this.retryMs * attempt,
            Number.isFinite((error as ArchiveError).retryAt)
              ? (error as ArchiveError).retryAt! - Date.now() + 500
              : 0
          )
        );
        await new Promise((resolve) => setTimeout(resolve, wait));
        if (this.postState !== state || !this.enabled()) throw error;
      }
    }
  },

  cachePostAuthor(this: ThreadRestore, id: string, author: string | null) {
    if (this.postAuthors.size >= 200 && !this.postAuthors.has(id))
      this.postAuthors.delete(this.postAuthors.keys().next().value!);
    this.postAuthors.set(id, author);
  },

  applyPostAuthor(this: ThreadRestore, state: PostState) {
    if (!state.archivedAuthor || state.patch?.author?.link.isConnected) return;
    const patch = (state.patch ||= { native: state.native, added: [], title: null, author: null });
    patch.author = this.restorePostAuthor(state.native, state.archivedAuthor);
  },

  // Replace the post header's [deleted] author with the archived username,
  // keeping Reddit's element classes; the dotted underline marks it archived.
  restorePostAuthor(
    this: ThreadRestore,
    native: Element,
    author: string,
    source: RestoredSource = 'archive'
  ): AuthorPatch | null {
    const label = postAuthorLabel(native);
    if (!label) return null;
    unmarkAuthor(label);
    const original = label.textContent!,
      name = (original.trim().startsWith('u/') ? 'u/' : '') + author;
    const accessible = 'u/' + author + (source === 'signed-out' ? ' (signed-out view)' : ' (from archive)'),
      link = make('a', (label.className || '') + ' rt-archived-author', name);
    link.href = 'https://www.reddit.com/user/' + author + '/';
    link.dataset.rtArchivedAuthor = 'true';
    link.title =
      source === 'signed-out'
        ? 'Author from Reddit’s signed-out view'
        : 'Original author from an Arctic Shift snapshot';
    link.setAttribute('aria-label', accessible);
    link.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const from = location.href;
      link.textContent = original;
      link.setAttribute('aria-label', original.trim());
      link.classList.remove('rt-archived-author');
      this.later(() => {
        if (location.href === from && link.isConnected) {
          link.textContent = name;
          link.setAttribute('aria-label', accessible);
          link.classList.add('rt-archived-author');
        }
      });
    });
    label.replaceWith(link);
    return { label, link };
  }
};
