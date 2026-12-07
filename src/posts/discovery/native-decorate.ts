import type { Discovery } from './controller';
import { env } from './env';
import { itemKey, make, sensitive } from './dom-helpers';
import { pageRoute } from './route-identity';
import type { DiscoveryPost } from './types';

export const nativeDecorateMethods = {
  decorateNative(this: Discovery, post: DiscoveryPost, node: HTMLElement) {
    node.querySelector('[data-rt-archive]')?.remove();
    this.ensureCardRule(node);
    const native = node.matches('shreddit-post,shreddit-profile-comment')
      ? node
      : node.querySelector<HTMLElement>('shreddit-post,shreddit-profile-comment');
    if (!native) return;
    post = { ...post, status: this.verifiedStatus(post, native) };
    if (this.context!.section) {
      this.repairReplyInfo(post, native);
      node.querySelector('[data-rt-source]')?.remove();
      for (const pill of node.querySelectorAll('.rt-removal-pill')) pill.remove();
      // One icon, right after the time, as profile search places its status icons.
      if (post.removal) {
        const pill = this.removalPill(post.removal, post),
          time = native.querySelector('faceplate-timeago');
        if (time) time.after(pill);
        else (native.querySelector('[slot="commentMeta"],[slot="credit-bar"]') || native).append(pill);
      }
      return;
    }
    // Public cards in the blocked view and native search results do not need
    // a hidden-activity label. Keep status cues for archived or removed items.
    if (
      (this.isSearch() || this.blockedProfile) &&
      post.source === 'reddit' &&
      !['deleted', 'removed'].includes(post.status) &&
      node.dataset.rtArchiveFallback !== 'true'
    ) {
      this.repairReplyInfo(post, native);
      node.querySelector('[data-rt-source]')?.remove();
      return;
    }
    // Discovery-only HTML has no full body/deletion proof. Once the actual
    // native card proves deletion, a separately obtained archive can restore
    // its text even though the search record itself still has unknown status.
    const archive = this.archived.get(itemKey(post));
    const owned =
      this.context!.kind === 'profile' &&
      ['deleted', 'removed'].includes(post.status) &&
      archive?.source === 'arctic-shift' &&
      archive.fullname === post.fullname &&
      archive.author.toLowerCase() === this.context!.username.toLowerCase();
    if (owned)
      post = {
        ...post,
        archivedBody: post.archivedBody || archive!.body,
        archivedBodyHtml: post.archivedBodyHtml || archive!.bodyHtml,
        archivedMedia: archive!.media,
        over18: post.over18 || archive!.over18,
        spoiler: post.spoiler || archive!.spoiler
      };
    const fallback = node.dataset?.rtArchiveFallback === 'true',
      fallbackMedia =
        fallback &&
        archive?.fullname === post.fullname &&
        archive.author?.toLowerCase() === this.context!.username?.toLowerCase()
          ? archive
          : post;
    this.repairReplyInfo(post, native);
    const recovered = this.recoverBody(post, native),
      titled =
        owned &&
        post.kind !== 'comment' &&
        !post.over18 &&
        !post.spoiler &&
        this.recoverTitle(archive!.title, native),
      pictured =
        (owned || fallback) &&
        post.kind !== 'comment' &&
        !post.over18 &&
        !post.spoiler &&
        this.recoverImage(owned ? archive! : fallbackMedia, native),
      label = this.indicator(post);
    const titleShown = titled || Boolean(this.recoveredTitles?.has(native.querySelector('[slot="title"]')!));
    if (recovered) label.title += ' · Text recovered from Arctic Shift';
    else if (titleShown) label.title += ' · Title recovered from Arctic Shift';
    else if (fallback && post.source !== 'arctic-shift')
      label.title += ' · Text from an Arctic Shift snapshot';
    const retrieved = archive?.retrieved || post.retrieved;
    if (retrieved && (recovered || titleShown || fallback || post.source === 'arctic-shift'))
      label.title +=
        ' · Snapshot from ' +
        new Date(retrieved * 1000).toLocaleDateString(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric'
        });
    label.setAttribute('aria-label', label.title);
    let badge = node.querySelector<HTMLElement>('[data-rt-source]');
    if (!badge || badge.title !== label.title) {
      if (badge) badge.replaceWith(label);
      badge = label;
      badge.dataset.rtSource = 'true';
    }
    if (native.matches('shreddit-profile-comment')) {
      const host = native.firstElementChild || native,
        credit = host.querySelector('.text-12.relative') || host.firstElementChild;
      host.classList.add('rt-comment-source-host');
      credit?.classList.add('rt-comment-source-credit');
      if (badge.parentElement !== host) host.append(badge);
    } else {
      const credit = native.querySelector('[slot="credit-bar"]') || native;
      // Reddit's credit slot is display:contents, so anything appended to it
      // becomes its own grid item on a new line. Join the inner credit row
      // (subreddit, time, pin) as its last inline item instead.
      const row =
          credit.querySelector(
            ':scope > [id^="feed-post-credit-bar-"], :scope > * > [id^="feed-post-credit-bar-"]'
          ) || (credit.matches('.contents') ? credit.querySelector(':scope > .flex') : null),
        scope = row || credit;
      let actions = scope.querySelector('shreddit-post-overflow-menu');
      while (actions && actions.parentElement !== scope) actions = actions.parentElement;
      if (actions) {
        if (badge.parentElement !== actions) actions.prepend(badge);
      } else if (row) {
        if (badge.parentElement !== row || badge !== row.lastElementChild) {
          badge.style.marginInlineStart = '';
          row.append(badge);
        }
      } else if (badge.parentElement !== credit) {
        badge.style.marginInlineStart = 'auto';
        credit.append(badge);
      }
    }
  },

  maybeRestoreDetail(this: Discovery) {
    if (
      !this.autoDiscover ||
      this.context?.kind !== 'post' ||
      !this.settings.archiveDiscovery ||
      !this.settings.restoreDeletedContent ||
      this.detailRecoveryStarted
    )
      return;
    const context = this.context,
      native = document.querySelector<HTMLElement>('main shreddit-post[id="t3_' + context.id + '"]');
    if (
      !['deleted', 'removed'].includes(
        this.verifiedStatus({ fullname: 't3_' + context.id, status: 'unknown' }, native)
      )
    )
      return;
    this.detailRecoveryStarted = true;
    const generation = this.generation;
    queueMicrotask(() => {
      if (generation === this.generation && pageRoute()?.key === context.key && this.host?.isConnected)
        this.loadDetail();
    });
  },

  loadDetail(this: Discovery) {
    if (!this.settings.archiveDiscovery) return;
    return this.run(async (current) => {
      const id = this.context!.id!,
        result = await this.archive({ action: 'archive-ids', ids: [id] });
      if (!current()) return;
      const archived = (result.posts || [])
        .map((p) => env.M.normalizePost(p, { source: 'arctic-shift' }))
        .find((p) => p?.id === id) as DiscoveryPost | undefined;
      if (!archived) {
        this.setStatus('No archived snapshot is available for this post.');
        return;
      }
      const native = document.querySelector<HTMLElement>('shreddit-post[id="t3_' + id + '"]'),
        status = this.verifiedStatus({ fullname: 't3_' + id, status: 'unknown' }, native);
      const restrictions = this.nativeRestrictions(native);
      let live: DiscoveryPost | null | undefined = ['deleted', 'removed'].includes(status)
        ? {
            ...archived,
            status,
            source: 'reddit',
            over18: archived.over18 || restrictions.over18,
            spoiler: archived.spoiler || restrictions.spoiler
          }
        : null;
      try {
        if (!live) {
          const response = await this.request({ action: 'info', ids: [id] });
          live = response.posts
            ?.map((p) => env.M.normalizePost(p, { source: 'reddit' }))
            .find((p) => p?.id === id) as DiscoveryPost | undefined;
        }
      } catch {
        /* An archive is never proof of current removal. */
      }
      if (!current()) return;
      this.results!.replaceChildren();
      if (live?.status === 'available') {
        this.setStatus('This post is available on Reddit. Its live content is unchanged.');
        return;
      }
      // Restore inside Reddit's own post element when the snapshot belongs to the same author.
      const nativeAuthor = native?.getAttribute('author') || '',
        sameAuthor =
          !nativeAuthor ||
          nativeAuthor === '[deleted]' ||
          nativeAuthor.toLowerCase() === archived.author.toLowerCase();
      if (native && live && sameAuthor && this.settings.restoreDeletedContent) {
        const shown = {
            ...live,
            archivedBody: archived.body,
            archivedBodyHtml: archived.bodyHtml,
            over18: live.over18 || archived.over18,
            spoiler: live.spoiler || archived.spoiler
          },
          safe = !shown.over18 && !shown.spoiler && !restrictions.restricted;
        const body = this.recoverBody(shown, native),
          titled = safe && this.recoverTitle(archived.title, native);
        if (body || titled) {
          this.nativeDecorations.set(native, true);
          this.decorateNative(
            { ...live, archivedBody: archived.body, retrieved: archived.retrieved },
            native
          );
          this.setStatus(body ? 'Available archived text restored.' : 'Archived title restored.');
          return;
        }
      }
      const note = make('div', 'rt-post-snapshot');
      note.append(this.indicator(live || archived));
      const hasText = archived.body && !['[deleted]', '[removed]'].includes(archived.body),
        nsfw = archived.over18 || live?.over18;
      if (hasText && (nsfw || archived.spoiler || live?.spoiler || restrictions.restricted))
        note.append(
          sensitive(
            this.snapshot(archived.body),
            nsfw ? 'View NSFW content' : archived.spoiler || live?.spoiler ? 'View spoiler' : 'View content',
            { media: false }
          )
        );
      else if (hasText) note.append(this.snapshot(archived.body));
      else note.append(make('p', 'rt-post-source', 'The archive has no original text for this post.'));
      this.results!.append(note);
      this.setStatus(
        live
          ? `${live.status === 'deleted' ? 'Deleted' : 'Removed'} on Reddit · Separate archived snapshot`
          : 'Archived snapshot · Current Reddit status unknown'
      );
    });
  },

  destroy(this: Discovery) {
    this.dead = true;
    this.unsubscribeRoute?.();
    this.clearProfileArrival();
    if (this.onOwnListLink) window.removeEventListener('click', this.onOwnListLink, true);
    this.stopRemovedRechecks();
    this.pagerPacer?.destroy();
    this.pagerPacer = null;
    this.listFilters?.detach();
    this.listFilters = null;
    this.syncRemovedTab('');
    if (this.onRemovedTab) {
      window.removeEventListener('click', this.onRemovedTab, true);
      window.removeEventListener('keydown', this.onRemovedTab, true);
    }
    document.querySelector('[data-rt-ui="removed-tab"]')?.remove();
    if (this.onHeaderResize) removeEventListener('resize', this.onHeaderResize);
    this.ownIdentityController?.abort();
    this.clearOwnListHeader();
    this.clearHeaderFilters();
    this.ownIdentityError?.remove();
    document.removeEventListener('submit', this.onOwnSubmit, true);
    document.removeEventListener('focusin', this.onOwnFocus, true);
    this.discardAllParked();
    this.avatarUnsubscribe?.();
    clearTimeout(this.timer!);
    this.stopDiscoveryObservation?.();
    this.stopDiscoveryObservation = undefined;
    // An orphaned script can no longer reach its extension's APIs.
    try {
      globalThis.chrome?.runtime?.onMessage?.removeListener?.(this.onWorkerSettings);
    } catch {}
    try {
      globalThis.chrome?.storage?.onChanged?.removeListener?.(this.onSettings);
    } catch {}
    document.documentElement.removeAttribute('data-rt-smooth-feed');
    window.removeEventListener('popstate', this.onRoute);
    if (this.onUserScroll) window.removeEventListener('scroll', this.onUserScroll);
    if (this.onFeedClick) document.removeEventListener('click', this.onFeedClick, true);
    clearTimeout(this.scrollDeferTimer!);
    document.removeEventListener('reddit:route', this.onRoute);
    document.removeEventListener('keydown', this.onEmptyProfileSearch, true);
    this.reset({ retainNavigation: false });
    globalThis.RTProfileNoticeGuard?.setEnabled(false);
    document.documentElement.removeAttribute('data-rt-profile-discovery');
  }
};
