import type { ThreadRestore } from './controller';
import { env } from './env';
import {
  authorGone,
  blockedLabel,
  commentAuthorLabel,
  cueOf,
  make,
  pendingAuthor,
  retryable,
  safeAvatar,
  unmarkAuthor
} from './helpers';
import type { ArchiveError, AuthorRecord, CommentPatch, RedditReply, RestoredSource } from './types';

export const commentMethods = {
  // Comments that look deleted, asked of Reddit's signed-out view ten at a time. What it shows with a live
  // author is an account that blocked the reader; the rest go on to the archive when that is enabled.
  async flushSignedOut(this: ThreadRestore): Promise<void> {
    if (this.signedOutFlushing || !this.signedOutQueue.size) return;
    this.signedOutFlushing = true;
    const postId = this.postId;
    try {
      while (this.signedOutQueue.size && postId === this.postId && this.signedOutEnabled()) {
        const ids = [...this.signedOutQueue].slice(0, 10);
        for (const id of ids) {
          this.signedOutQueue.delete(id);
          this.signedOutAsked.add(id);
          this.signedOutPending.add(id);
        }
        let result: RedditReply | null | undefined = null;
        try {
          result = await this.reddit({ action: 'blocked-thread-items', postId, ids });
        } catch {}
        for (const id of ids) this.signedOutPending.delete(id);
        // Turned off meanwhile: nothing of it is shown.
        if (postId !== this.postId || !this.signedOutEnabled()) return;
        const found = new Set(),
          nodes = this.commentNodes(ids);
        for (const raw of result?.comments || []) {
          const id = 't1_' + String(raw?.id || '').toLowerCase();
          if (
            !ids.includes(id) ||
            !env.M.validateUsername(raw.author) ||
            typeof raw.body !== 'string' ||
            !raw.body.trim()
          )
            continue;
          const record: AuthorRecord = {
            id: raw.id.toLowerCase(),
            author: raw.author,
            body: raw.body,
            bodyHtml: typeof raw.bodyHtml === 'string' ? raw.bodyHtml : '',
            avatar: raw.avatar,
            source: 'signed-out'
          };
          found.add(id);
          this.remember(record);
          this.done.add(id);
          const avatar = safeAvatar(raw.avatar);
          if (avatar && !this.avatars.has(raw.author.toLowerCase()))
            this.avatars.set(raw.author.toLowerCase(), avatar);
          for (const node of nodes.get(id) || [])
            try {
              this.apply(record, node);
              this.settleNode(node);
            } catch {}
        }
        for (const id of ids) {
          if (found.has(id)) continue;
          if (this.enabled()) this.queue.add(id);
          else {
            this.done.add(id);
            for (const node of nodes.get(id) || []) this.settleNode(node);
          }
        }
      }
    } finally {
      this.signedOutFlushing = false;
    }
    if (postId === this.postId) this.flush();
  },

  // Skeleton in a deleted account's author slot while it is asked, for at most pendingMs: after that
  // Reddit's plain [deleted] shows (a later answer still restores the author).
  holdAuthor(this: ThreadRestore, comment: Element, id: string): void {
    const label = commentAuthorLabel(comment);
    if (!label || this.shown.has(id) || label.hasAttribute(pendingAuthor)) return;
    label.setAttribute(pendingAuthor, '');
    this.later(() => {
      if (label.hasAttribute(pendingAuthor)) {
        this.shown.add(id);
        unmarkAuthor(label);
      }
    });
  },

  // End a comment's pending look: skeleton, held notice and masks go; Reddit's content shows.
  settleNode(this: ThreadRestore, node: Element): void {
    for (const label of env.M.ownElements(node, '[' + pendingAuthor + ']')) unmarkAuthor(label);
    for (const skeleton of env.M.ownElements(node, '[data-rt-skeleton]')) skeleton.remove();
    for (const held of env.M.ownElements(node, '[data-rt-hold]')) held.removeAttribute('data-rt-hold');
    node.removeAttribute('data-rt-pending');
    node.setAttribute('data-rt-settled', '');
    this.checked.add(node);
  },

  reapply(this: ThreadRestore, id: string, node: Element): void {
    const record = this.records.get(id);
    if (record)
      try {
        this.apply(record, node);
      } catch {}
  },

  // Keep what the archive answered (bounded) so a re-created element is restored synchronously.
  remember(this: ThreadRestore, archived: AuthorRecord): void {
    if (
      !(
        (Boolean(archived.body?.trim()) && !env.M.noticeStatus(archived.body!.trim())) ||
        env.M.validateUsername(archived.author)
      )
    )
      return;
    if (this.records.size >= 500) this.records.delete(this.records.keys().next().value!);
    this.records.set('t1_' + archived.id, archived);
  },

  async flush(this: ThreadRestore): Promise<void> {
    if (this.flushing || !this.queue.size || Date.now() < this.retryAt) return;
    this.flushing = true;
    const postId = this.postId;
    try {
      while (this.queue.size && postId === this.postId && this.enabled()) {
        const ids = [...this.queue].slice(0, 100);
        for (const id of ids) {
          this.queue.delete(id);
          this.requested.add(id);
        }
        // Every asked id always settles, whatever happens to one record.
        const settle = () => {
          if (postId !== this.postId) return;
          const nodes = this.commentNodes(ids);
          for (const id of ids) {
            this.done.add(id);
            for (const node of nodes.get(id) || []) this.settleNode(node);
          }
          // Nothing restored for the permalinked comment: Reddit's own toast plays (a no-op once resolved).
          const linked = 't1_' + (globalThis.RTProfileNoticeGuard?.permalinkComment?.() || '');
          if (ids.includes(linked)) globalThis.RTProfileNoticeGuard!.resolveCommentAlert!(linked, '');
        };
        let result;
        try {
          result = await this.archive({ action: 'archive-comments', postId, ids });
        } catch (error) {
          // Rate limits and timeouts retry later; anything else leaves Reddit's notice in place.
          const attempts = (this.attempts.get(postId) || 0) + 1;
          if (retryable((error as ArchiveError | null)?.code) && attempts <= 3) {
            this.attempts.set(postId, attempts);
            for (const id of ids) {
              this.requested.delete(id);
              this.queue.add(id);
            }
            const wait = Math.max(
              this.retryMs * attempts,
              Number.isFinite((error as ArchiveError).retryAt)
                ? (error as ArchiveError).retryAt! - Date.now() + 500
                : 0
            );
            this.retryAt = Date.now() + wait;
            clearTimeout(this.retryTimer);
            this.retryTimer = setTimeout(() => {
              this.retryAt = 0;
              if (postId === this.postId) this.flush();
            }, wait);
            return;
          }
          settle();
          continue;
        }
        if (postId !== this.postId || !this.enabled()) return;
        try {
          const asked = new Set(ids),
            nodes = this.commentNodes(ids);
          for (const raw of result?.posts || []) {
            try {
              const comment = env.M.normalizeComment(raw, { source: 'arctic-shift' });
              if (!comment || comment.linkId !== postId || !asked.has('t1_' + comment.id)) continue;
              this.remember(comment);
              for (const node of nodes.get('t1_' + comment.id) || [])
                try {
                  this.apply(comment, node);
                } catch {}
            } catch {}
          }
        } catch {
        } finally {
          settle();
        }
      }
    } finally {
      this.flushing = false;
    }
  },

  apply(
    this: ThreadRestore,
    archived: AuthorRecord,
    comment: Element | undefined = this.commentNode('t1_' + archived.id)
  ): void {
    // A snapshot taken after deletion has no text (or only Reddit's own notice), but still names the author.
    const text = archived.body?.trim(),
      hasText = Boolean(text) && !env.M.noticeStatus(text),
      author = env.M.validateUsername(archived.author) ? archived.author : '';
    if (!hasText && !author) return;
    if (!comment) return;
    const p = this.noticeParagraph(comment);
    // Author only: the text is intact (a deleted account), so only the name changes.
    if (!p) {
      if (!author || !authorGone(comment) || this.patches.has(comment)) return;
      const patch: CommentPatch = { original: [], comment, body: comment, authorOnly: true };
      this.patches.set(comment, patch);
      this.restoreAuthor(comment, author, patch, archived.source === 'signed-out' ? 'signed-out' : 'archive');
      return;
    }
    const body = p.parentElement;
    if (!body || this.patches.has(body)) return;
    const blocked = archived.source === 'signed-out',
      status = blocked ? 'blocked' : env.M.noticeStatus(p.textContent) || 'deleted',
      cue = cueOf(status, p.textContent);
    this.patches.set(body, {
      original: hasText
        ? [...body.childNodes].filter(
            (node) => !(node as ChildNode & Partial<Element>).hasAttribute?.('data-rt-skeleton')
          )
        : [],
      comment,
      body,
      authorOnly: !hasText
    });
    if (hasText) {
      // Reuse Reddit's own comment-body classes from a normal comment on this page.
      const sample = [
        ...document.querySelectorAll('main shreddit-comment [id$="-post-rtjson-content"]')
      ].find((node) => !node.closest('[data-rt-recovered-text]'));
      const recovered = make('div', (sample?.className || 'md text-14') + ' rt-recovered-md');
      recovered.dataset.rtRecoveredText = 'true';
      const post = comment.closest('main')?.querySelector('shreddit-post[id="t3_' + this.postId + '"]');
      const restricted =
        archived.over18 ||
        archived.spoiler ||
        comment.matches('[nsfw],[spoiler],[is-nsfw],[over-18]') ||
        post?.matches('[nsfw],[spoiler],[is-nsfw],[over-18]') ||
        Boolean(
          comment.querySelector('shreddit-content-gate,[slot="nsfw-blocker"]') ||
            post?.querySelector('shreddit-content-gate,[slot="nsfw-blocker"]')
        );
      const rendered = globalThis.RTMarkdown?.renderComment(text!, archived.bodyHtml, archived.media, {
        restricted
      });
      if (rendered) recovered.append(rendered);
      else
        for (const part of text!.split(/\n{2,}/)) {
          const para = make('p', '', part);
          para.style.whiteSpace = 'pre-wrap';
          recovered.append(para);
        }
      const pClass = sample?.querySelector('p')?.className;
      if (pClass) for (const para of recovered.querySelectorAll(':scope > p')) para.className = pClass;
      body.replaceChildren(recovered);
      // Reddit collapses deleted comments; open restored ones so the text is visible.
      const details = comment.querySelector<HTMLDetailsElement>(':scope > details');
      if (details && !details.open) {
        details.open = true;
        this.patches.get(body)!.opened = details;
      }
    }
    const meta = comment.querySelector('[slot="commentMeta"]');
    if (meta && !meta.querySelector('[data-rt-source]')) {
      const when = archived.retrieved
        ? ' from ' +
          new Date(archived.retrieved * 1000).toLocaleDateString(undefined, {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
          })
        : '';
      const by = env.M.validateUsername(archived.author)
        ? ' · Originally posted by u/' + archived.author
        : '';
      const label = blocked
        ? blockedLabel(archived.author)
        : cue +
          ' · ' +
          (hasText ? 'Text from an Arctic Shift snapshot' + when : 'The Arctic Shift snapshot has no text') +
          by;
      const badge = this.labelBadge(this.makeBadge(status, 'rt-post-indicator rt-thread-indicator'), label);
      (meta.querySelector('shreddit-comment-badges')?.parentElement || meta).append(badge);
      this.patches.get(body)!.badge = badge;
    }
    if (author)
      this.restoreAuthor(comment, author, this.patches.get(body)!, blocked ? 'signed-out' : 'archive');
    // On this comment's own permalink, Reddit's "no longer exists" toast now says where the text came from.
    if (hasText) globalThis.RTProfileNoticeGuard?.resolveCommentAlert?.(archived.id, status);
  },

  // Show the archived author where Reddit shows [deleted], built like a
  // native comment author: a nameplate profile link and Reddit's avatar
  // markup (snoovatar headshot on the avatar gradient, or a plain rounded
  // image). A dotted underline and tooltip mark the identity as archived.
  restoreAuthor(
    this: ThreadRestore,
    comment: Element,
    author: string,
    patch: CommentPatch,
    source: RestoredSource = 'archive'
  ): Promise<void> | undefined {
    const where = source === 'signed-out' ? 'Reddit’s signed-out view' : 'an Arctic Shift snapshot';
    const label = comment.querySelector('.author-name-meta span[dir],[slot="commentMeta"] span[dir]');
    if (label && label.textContent!.trim() === '[deleted]' && !patch.author) {
      const link = make(
        'a',
        'truncate font-bold text-neutral-content-strong text-12 focus-visible:-outline-offset-1 hover:underline rt-archived-author'
      );
      link.href = 'https://www.reddit.com/user/' + author + '/';
      link.dir = 'auto';
      link.dataset.rtArchivedAuthor = 'true';
      link.setAttribute(
        'aria-label',
        'u/' + author + (source === 'signed-out' ? ' (signed-out view)' : ' (from archive)')
      );
      link.title = 'Author from ' + where;
      const plate = make('span', 'inline-flex items-center max-w-full whitespace-nowrap');
      plate.dir = 'auto';
      plate.dataset.testid = 'nameplate';
      plate.append(make('span', 'truncate', author));
      link.append(plate);
      unmarkAuthor(label);
      patch.author = { label, link };
      label.replaceWith(link);
      // Reddit opens its profile card from an author-hovercard-trigger, for the comment's author
      // attribute. Give the restored name both, so its card shows like a native author's.
      if (!link.closest('.author-hovercard-trigger')) {
        const trigger = make('span', 'author-hovercard-trigger cursor-pointer');
        link.replaceWith(trigger);
        trigger.append(link);
        patch.author.trigger = trigger;
      }
      if (comment.getAttribute('author') === '[deleted]') {
        patch.author.attribute = { comment, value: '[deleted]' };
        comment.setAttribute('author', author);
      }
    }
    const slot = comment.querySelector('[slot="commentAvatar"]');
    if (!slot || patch.avatar) return;
    const show = (url?: string) => {
      url = safeAvatar(url);
      if (!url || !slot.isConnected || patch.avatar || this.patches.get(patch.body) !== patch) return;
      const anchor = make('a', 'flex items-center mt-2xs');
      anchor.href = 'https://www.reddit.com/user/' + author + '/';
      anchor.setAttribute('aria-label', author + "'s profile --- avatar");
      anchor.title = 'Profile picture of u/' + author;
      const holder = make('span', 'inline-flex items-center justify-center w-xl h-xl relative');
      holder.setAttribute('rpl', '');
      holder.setAttribute('avatar', '');
      const img = make('img', 'h-full w-full');
      img.src = url;
      img.alt = 'u/' + author + ' avatar';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      if (/snoovatar|-headshot/i.test(url)) {
        const ring = make(
            'span',
            'inline-flex snoovatar relative fp-avatar-container rounded-full w-xl h-xl min-w-[2rem] min-h-[2rem] isolate box-content'
          ),
          frame = make(
            'span',
            'absolute start-0 end-0 bottom-0 mx-auto inline-flex shrink-0 justify-center box-border h-full w-full'
          );
        frame.append(
          make(
            'span',
            'rounded-full absolute h-full w-full inline-flex justify-center bg-[image:var(--color-avatar-gradient)]'
          )
        );
        const ns = 'http://www.w3.org/2000/svg',
          svg = document.createElementNS(ns, 'svg'),
          defs = document.createElementNS(ns, 'defs'),
          clip = document.createElementNS(ns, 'clipPath'),
          path = document.createElementNS(ns, 'path'),
          image = document.createElementNS(ns, 'image'),
          clipId = 'rt-avatar-' + crypto.randomUUID();
        svg.setAttribute('viewBox', '0 0 121 122');
        svg.setAttribute('class', 'overflow-hidden absolute bottom-0 w-xl h-xl');
        clip.id = clipId;
        path.setAttribute(
          'd',
          'M0 0V79L28.1628 105.5C35.013 115.465 46.4934 122 59.5 122C72.5066 122 83.987 115.465 90.8372 105.5L120.5 79V0H0Z'
        );
        clip.append(path);
        defs.append(clip);
        image.setAttribute('href', url);
        image.setAttribute('alt', 'u/' + author + ' avatar');
        image.setAttribute('clip-path', 'url(#' + clipId + ')');
        image.setAttribute('height', '100%');
        image.setAttribute('width', '100%');
        svg.append(defs, image);
        frame.append(svg);
        ring.append(frame);
        holder.append(ring);
      } else {
        const round = make('span', 'inline-block rounded-full relative h-full w-full overflow-hidden');
        round.setAttribute('rpl', '');
        round.append(img);
        holder.append(round);
      }
      anchor.append(holder);
      const row = make('div', 'flex flex-row items-center');
      row.append(anchor);
      patch.avatar = { slot, original: [...slot.childNodes] };
      slot.replaceChildren(row);
    };
    slot.setAttribute('data-rt-avatar-pending', '');
    this.later(() => slot.removeAttribute('data-rt-avatar-pending'));
    const finish = (url?: string) => {
      show(url);
      if (slot.isConnected && this.patches.get(patch.body) === patch)
        slot.removeAttribute('data-rt-avatar-pending');
    };
    // Only a definitive answer (a picture, or "no picture") is cached; deferral or errors are retried next time.
    const key = author.toLowerCase();
    if (!this.avatars.has(key)) {
      const lookup = (async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const result = await this.reddit({ action: 'user-avatar', username: author });
            if (!result?.deferred) return { url: safeAvatar(result?.avatar), final: true };
            await new Promise((r) => setTimeout(r, Math.min(5000, result.retryAfterMs || 500)));
          } catch {
            return { url: '', final: false };
          }
        }
        return { url: '', final: false };
      })();
      const shared = lookup.then((answer) => {
        if (answer.final) this.avatars.set(key, answer.url);
        else if (this.avatars.get(key) === shared) this.avatars.delete(key);
        return answer.url;
      });
      if (this.avatars.size >= 200) this.avatars.delete(this.avatars.keys().next().value!);
      this.avatars.set(key, shared);
    }
    return Promise.resolve(this.avatars.get(key)).then(finish);
  },

  // Keep Reddit's native share menu; restore only its missing identity and
  // disabled trigger. The action row stays disabled for votes and replies.
  restoreShare(this: ThreadRestore, comment: Element, id: string): void {
    const prefix = location.pathname.match(/^\/(?:r\/[^/]+\/|user\/[^/]+\/)?comments\/[a-z0-9]{1,10}/i)?.[0];
    if (!prefix) return;
    for (const share of env.M.ownElements(comment, 'shreddit-comment-share-button')) {
      const save = (node: Element, names: string[]) => {
        if (!this.sharePatches.has(node))
          this.sharePatches.set(
            node,
            names.map((name) => [name, node.getAttribute(name)])
          );
      };
      save(share, ['permalink', 'source-id', 'disabled', 'aria-disabled']);
      if (!share.getAttribute('permalink'))
        share.setAttribute('permalink', prefix + '/comment/' + id.slice(3) + '/');
      if (share.getAttribute('source-id') !== id) share.setAttribute('source-id', id);
      share.removeAttribute('disabled');
      if (share.getAttribute('aria-disabled') === 'true') share.removeAttribute('aria-disabled');
      const trigger =
        'button[disabled],button[aria-disabled="true"],rpl-dropdown[disabled],rpl-dropdown[aria-disabled="true"]';
      for (const root of [share, share.shadowRoot]) {
        for (const button of root?.querySelectorAll(trigger) || []) {
          save(button, ['disabled', 'aria-disabled']);
          button.removeAttribute('disabled');
          button.removeAttribute('aria-disabled');
        }
      }
    }
  }
};
