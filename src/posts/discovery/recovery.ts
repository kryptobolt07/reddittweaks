import type { Discovery } from './controller';
import { env } from './env';
import { deletionNotice, itemKey, link, make } from './dom-helpers';
import { pageRoute } from './route-identity';
import type { Current, DiscoveryPost, ReplyAuthor, SourceError } from './types';

type H = HTMLElement;

export const recoveryMethods = {
  forgetRecoveredBodies(this: Discovery) {
    this.replyPatches = new env.M.WeakElementMap();
    this.recoveredTitles = new env.M.WeakElementMap();
    this.recoveredMedia = new env.M.WeakElementMap();
    this.recoveredBodies = new env.M.WeakElementMap();
    this.nativeDecorations = new env.M.WeakElementMap();
  },

  restoreRecoveredBodies(this: Discovery) {
    for (const [info, original] of this.replyPatches || [])
      if (info.hasAttribute('data-rt-reply-info')) {
        info.replaceChildren(...original);
        delete (info as H).dataset.rtReplyInfo;
        delete (info as H).dataset.rtReplySignature;
      }
    this.replyPatches = new env.M.WeakElementMap();
    for (const [body, patch] of this.recoveredBodies || [])
      if (body.contains(patch.recovered)) {
        if (patch.created) body.remove();
        else body.replaceChildren(...patch.original);
      }
    for (const [node, original] of this.recoveredTitles || [])
      if (node.querySelector('[data-rt-recovered-text]')) node.replaceChildren(...original);
    this.recoveredTitles = new env.M.WeakElementMap();
    for (const [figure] of this.recoveredMedia || []) figure.remove();
    this.recoveredMedia = new env.M.WeakElementMap();
    for (const [native] of this.nativeDecorations || []) {
      native.querySelector('[data-rt-source]')?.remove();
      native.querySelector('.rt-comment-source-credit')?.classList.remove('rt-comment-source-credit');
      native.querySelector('.rt-comment-source-host')?.classList.remove('rt-comment-source-host');
    }
    this.recoveredBodies = new env.M.WeakElementMap();
    this.nativeDecorations = new env.M.WeakElementMap();
  },

  // Show archived text where Reddit shows a deletion notice. The body can be
  // Reddit's rich-text block, a plain notice paragraph (current comments) or
  // missing entirely (removed posts), in which case Reddit's own text-body
  // slot receives it. Live text is never replaced.
  recoverBody(this: Discovery, post: DiscoveryPost, native?: HTMLElement | null) {
    const text = post.archivedBody || (post.source === 'arctic-shift' ? post.body : ''),
      html = post.archivedBody
        ? post.archivedBodyHtml || ''
        : post.source === 'arctic-shift'
          ? post.bodyHtml || ''
          : '',
      media = post.kind === 'comment' ? post.archivedMedia || post.media || [] : undefined,
      mediaKey = JSON.stringify(media || []);
    if (
      !native ||
      !text ||
      deletionNotice(text.trim()) ||
      post.over18 ||
      post.spoiler ||
      this.nativeRestrictions(native).restricted
    )
      return false;
    // An earlier restore in this card: keep it (the notice it replaced is gone).
    for (const prior of native.querySelectorAll<H>('[data-rt-recovered-text]')) {
      if (prior.closest('[slot="title"]')) continue;
      const patch = this.recoveredBodies.get(prior.parentElement!);
      if (patch?.recovered === prior) {
        if (prior.dataset.rtSourceText !== text || prior.dataset.rtSourceMedia !== mediaKey) {
          const next = this.archivedText(text, html, media);
          next.dataset.rtOriginalText = prior.dataset.rtOriginalText || '';
          prior.replaceWith(next);
          patch.recovered = next;
        }
        return true;
      }
    }
    let body = native.querySelector<H>(
        post.kind === 'comment' ? '[id$="-post-rtjson-content"],.md' : '[slot="text-body"]'
      ),
      created = false;
    const noticeParagraph = [...native.querySelectorAll('p')].find(
      (p) =>
        !p.closest(
          '[data-rt-recovered-text],summary,[slot="commentMeta"],[slot="post-removed-banner"],[slot="title"]'
        ) && deletionNotice(p.textContent!.trim())
    );
    if (noticeParagraph && (!body || !body.textContent!.trim())) body = noticeParagraph.parentElement;
    if (!body && post.kind !== 'comment' && ['deleted', 'removed'].includes(post.status)) {
      body = make('div', 'md text-14 pb-xs');
      body.slot = 'text-body';
      created = true;
    }
    if (!body) return false;
    const copied = body.querySelector<H>('[data-rt-recovered-text][data-rt-original-text]');
    if (copied && !this.recoveredBodies.has(body))
      this.recoveredBodies.set(body, {
        original: [document.createTextNode(copied.dataset.rtOriginalText!)],
        recovered: copied
      });
    const existing = this.recoveredBodies.get(body);
    if (existing && body.contains(existing.recovered)) return true;
    const current = body.textContent!.trim();
    if (
      !created &&
      !deletionNotice(current) &&
      !(current === '' && ['deleted', 'removed'].includes(post.status))
    )
      return false;
    if (created) {
      native.append(body);
      // Link-post layouts don't render text-body; use the next native slot that renders.
      for (const slot of ['post-recovery-section', 'post-removed-banner']) {
        if (!native.shadowRoot || body.assignedSlot) break;
        body.slot = slot;
      }
      if (native.shadowRoot && !body.assignedSlot) body.removeAttribute('slot');
    }
    const recovered = this.archivedText(text, html, media);
    recovered.dataset.rtOriginalText = current;
    this.recoveredBodies.set(body, { original: [...body.childNodes], recovered, created });
    body.replaceChildren(recovered);
    return true;
  },

  // Archived markdown rendered like Reddit's body text (DOM nodes only).
  // Prefer the archive's server-rendered markdown (sanitized), then local rendering, then plain text.
  archivedText(this: Discovery, text: string, html = '', media?: RTMediaItem[]) {
    const el = make('div', 'rt-recovered-md');
    el.dataset.rtRecoveredText = 'true';
    el.dataset.rtSourceText = text;
    el.dataset.rtSourceMedia = JSON.stringify(media || []);
    const rendered = Array.isArray(media)
      ? globalThis.RTMarkdown?.renderComment(text, html, media)
      : globalThis.RTMarkdown?.fromHtml(html) || globalThis.RTMarkdown?.render(text);
    if (rendered) el.append(rendered);
    else el.append(make('p', 'whitespace-pre-wrap break-words', text));
    return el;
  },

  // Removed image posts lose their media in the card; Reddit-hosted images
  // usually remain, so show them where Reddit puts post media.
  trackRecoveredMedia(this: Discovery, figure: HTMLElement) {
    figure.dataset.rtRecoveredMedia = '';
    (this.recoveredMedia ||= new env.M.WeakElementMap()).set(figure, true);
  },

  recoverImage(
    this: Discovery,
    value: DiscoveryPost | string | null | undefined,
    native?: HTMLElement | null
  ) {
    if (
      !native ||
      this.nativeRestrictions(native).restricted ||
      native.querySelector(
        '[slot="post-media-container"] img,[slot="post-media-container"] video,[slot="thumbnail"] img,.rt-archived-media,.rt-archive-media-group'
      )
    )
      return false;
    const post = typeof value === 'object' ? value : null,
      items: RTMediaItem[] =
        post?.media ||
        (env.M.mediaUrl(value) ? [{ kind: 'image' as const, url: env.M.mediaUrl(value) }] : []);
    if (!items.length) return false;
    // Modern profile link cards render their thumbnail in a light-DOM grid,
    // not a named shadow slot. Put the archive preview in that existing cell.
    const grid = [...native.children].find(
        (n) => n.classList.contains('grid') && n.className.includes('grid-cols-[1fr_min-content]')
      ),
      cell =
        grid &&
        [...grid.children].find(
          (n) => n.className.includes('col-start-2') && n.className.includes('row-start-2')
        );
    const compact = Boolean(cell) || items.every((item) => ['preview', 'thumbnail'].includes(item.kind));
    let figure = globalThis.RTArchiveView?.media(items, {
      alt: native.getAttribute('post-title') || post?.title || '',
      compact,
      postId: post?.id || native.id,
      href: post?.url || post?.permalink || ''
    });
    if (!figure) {
      const image = items.find((item) => item.kind === 'image' && env.M.mediaUrl(item.url)) as
        | RTMediaImageItem
        | undefined;
      if (!image) return false;
      figure = make('figure', 'rt-archived-media');
      figure.dataset.rtRecoveredText = 'true';
      const img = make('img');
      img.src = env.M.mediaUrl(image.url);
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      figure.append(img);
    }
    if (cell) cell.append(figure);
    else {
      native.append(figure);
      for (const slot of compact
        ? ['thumbnail', 'post-media-container', 'post-recovery-section']
        : ['post-media-container', 'post-recovery-section', 'text-body']) {
        figure.slot = slot;
        if (!native.shadowRoot || figure.assignedSlot) break;
      }
      if (native.shadowRoot && !figure.assignedSlot) figure.removeAttribute('slot');
    }
    this.trackRecoveredMedia(figure);
    return true;
  },

  // Removed posts show "[ Removed by moderator ]" as their title.
  recoverTitle(this: Discovery, title: string, native?: HTMLElement | null) {
    const node = native?.querySelector('[slot="title"]');
    if (!node || !title || deletionNotice(title.trim()) || !deletionNotice(node.textContent!.trim()))
      return false;
    this.recoveredTitles ||= new env.M.WeakElementMap();
    if (!this.recoveredTitles.has(node)) this.recoveredTitles.set(node, [...node.childNodes]);
    const text = make('span', '', title);
    text.dataset.rtRecoveredText = 'true';
    node.replaceChildren(text);
    return true;
  },

  replyAuthor(this: Discovery, id?: string): DiscoveryPost | ReplyAuthor | undefined {
    const archived = this.archived.get(id!);
    if (archived?.kind === 'comment' && env.M.validateUsername(archived.author)) return archived;
    const live = this.live?.get(id!);
    return live?.kind === 'comment' && env.M.validateUsername(live.author)
      ? live
      : this.replyAuthors?.get(id!);
  },

  async enrichReplyContexts(this: Discovery, posts: DiscoveryPost[], current: Current = () => true) {
    const comments = posts.filter((p) => {
      if (p.kind !== 'comment') return false;
      const info = this.nodes.get(itemKey(p))?.querySelector('[id^="poster-info-"]');
      return !info?.textContent!.trim() || info.hasAttribute('data-rt-reply-info');
    });
    if (!comments.length) return;
    const missing = comments.filter((p) => !p.parentId && !this.replyContexts.has(p.fullname));
    if (missing.length) {
      try {
        const result = await this.request({
          action: 'info',
          kind: 'comment',
          ids: missing.slice(0, 25).map((p) => p.id)
        });
        if (!current()) return;
        for (const raw of result.posts || []) {
          const p = env.M.normalizeComment(raw),
            original = missing.find((c) => c.fullname === p?.fullname && c.linkId === p.linkId);
          if (original) this.replyContexts.set(p!.fullname, { parentId: p!.parentId, linkId: p!.linkId });
        }
      } catch {
        if (!current()) return;
      }
    }
    const parents = new Set<string>();
    for (const p of comments) {
      const parentId = p.parentId || this.replyContexts.get(p.fullname)?.parentId;
      if (/^t1_[a-z0-9]{1,32}$/i.test(parentId || '') && !this.replyAuthor(parentId)) parents.add(parentId!);
    }
    if (parents.size) {
      try {
        const ids = [...parents].slice(0, 25),
          result = await this.request({ action: 'info', kind: 'comment', ids });
        if (!current()) return;
        for (const id of ids) this.replyAuthors.set(id, { author: '', linkId: '' });
        for (const raw of result.posts || []) {
          const p = env.M.normalizeComment(raw);
          if (p && parents.has(p.fullname) && (env.M.validateUsername(p.author) || p.author === '[deleted]'))
            this.replyAuthors.set(p.fullname, { author: p.author, linkId: p.linkId });
        }
      } catch {
        if (!current()) return;
      }
    }
    for (const id of parents)
      if (!this.replyAuthors.has(id)) this.replyAuthors.set(id, { author: '', linkId: '' });
    if (this.settings.archiveDiscovery) {
      const unresolved = comments.filter((p) => {
        const id = p.parentId || this.replyContexts.get(p.fullname)?.parentId;
        return (
          /^t1_[a-z0-9]{1,32}$/.test(id || '') &&
          !env.M.validateUsername(this.replyAuthor(id)?.author) &&
          !this.replyArchiveChecked.has(id!)
        );
      });
      if (unresolved.length) {
        const asked = unresolved.slice(0, 25),
          parentOf = (p: DiscoveryPost) => p.parentId || this.replyContexts.get(p.fullname)?.parentId,
          markChecked = () => {
            for (const p of asked) this.replyArchiveChecked.add(parentOf(p)!);
          };
        try {
          const result = await this.archive({
            action: 'archive-parents',
            username: this.context!.username,
            children: asked.map((p) => p.id)
          });
          if (!current()) return;
          markChecked();
          this.clearSourceRetries((name) => name === 'replies');
          for (const raw of result.posts || []) {
            const p = env.M.normalizeComment(raw, { source: 'arctic-shift' });
            if (
              p &&
              unresolved.some(
                (child) =>
                  (child.parentId || this.replyContexts.get(child.fullname)?.parentId) === p.fullname &&
                  child.linkId === p.linkId
              ) &&
              env.M.validateUsername(p.author)
            )
              this.replyAuthors.set(p.fullname, { author: p.author, linkId: p.linkId });
          }
        } catch (error) {
          if (!current()) return;
          // Unanswered requests stay unchecked while a quiet retry is pending.
          if (
            !(
              this.transientFailure(error as SourceError, 'archive') &&
              this.scheduleSourceRetry('replies', error as SourceError, 'archive')
            )
          )
            markChecked();
        }
      }
    }
    if (current())
      for (const p of comments) {
        const node = this.nodes.get(itemKey(p));
        if (node) this.repairReplyInfo(p, node.querySelector<H>('shreddit-profile-comment'));
      }
  },

  retryReplyEnrichment(this: Discovery) {
    const generation = this.generation,
      current = () =>
        generation === this.generation && pageRoute()?.key === this.context?.key && this.host?.isConnected;
    const comments = (this.renderedPosts || []).filter(
      (p) => p.kind === 'comment' && this.publishedCards.has(itemKey(p))
    );
    return (this.replyEnrichment = Promise.resolve(this.replyEnrichment)
      .catch(() => {})
      .then(() => (current() ? this.enrichReplyContexts(comments, current) : undefined)));
  },

  repairReplyInfo(this: Discovery, post: DiscoveryPost, native?: HTMLElement | null) {
    if (post.kind !== 'comment' || !native) return;
    const info = native.querySelector<H>('[id^="poster-info-"]');
    if (!info || (info.textContent!.trim() && !info.hasAttribute('data-rt-reply-info'))) return;
    const parentId = post.parentId || this.replyContexts.get(post.fullname)?.parentId,
      parent = this.replyAuthor(parentId),
      replyTo = parent && parent.linkId === post.linkId ? parent.author : '',
      author = post.archiveAuthor || post.author;
    if (!env.M.validateUsername(author) && author !== '[deleted]') return;
    const signature = [author, parentId, replyTo].join(':');
    if (info.dataset.rtReplySignature === signature) return;
    this.replyPatches ||= new env.M.WeakElementMap();
    if (!this.replyPatches.has(info)) this.replyPatches.set(info, [...info.childNodes]);
    const identity = (username: string) =>
      env.M.validateUsername(username)
        ? link(
            username,
            '/user/' + username + '/',
            'font-bold text-12 hover:underline text-tone-1 inline-flex items-center'
          )
        : document.createTextNode('[deleted]');
    const reply = /^t1_[a-z0-9]{1,32}$/i.test(parentId || '');
    info.replaceChildren(
      identity(author),
      document.createTextNode(reply ? (replyTo ? ' replied to ' : ' replied') : ' commented')
    );
    if (reply && replyTo) info.append(identity(replyTo));
    info.dataset.rtReplyInfo = 'true';
    info.dataset.rtReplySignature = signature;
  }
};
