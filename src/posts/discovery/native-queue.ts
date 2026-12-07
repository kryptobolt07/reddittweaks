import type { Discovery } from './controller';
import { env } from './env';
import { nativeQueueLimit } from './constants';
import { button, link, make } from './dom-helpers';
import { defaultAvatar } from './icons';
import { pageRoute } from './route-identity';
import type { BlockedProbe, CardNode, NativeBatch, PostStatus } from './types';

export const nativeQueueMethods = {
  feedLoader(this: Discovery) {
    // Search pages load like Reddit's search: three result skeletons, not the profile feed's halo.
    if (this.context && this.isSearch()) {
      const loader = make('div', 'rt-native-loading rt-search-loading');
      loader.dataset.rtLoader = 'search';
      loader.append(this.searchSkeleton(), this.searchSkeleton(), this.searchSkeleton());
      return loader;
    }
    const loader = make('shreddit-feed-page-loading', 'rt-native-loading');
    loader.setAttribute(
      'page-type',
      this.context?.view === 'comments'
        ? 'profile_comments'
        : this.context?.view === 'posts'
          ? 'profile_posts'
          : 'profile_overview'
    );
    return loader;
  },

  observeNativeLoading(this: Discovery) {
    const feed = this.feed;
    if (!feed) return;
    // The native feed/continuation can render a linear progress track as
    // well as its Snoo halo. Keep only the halo; never style card/media roots.
    const loaders = this.shellQuery('shreddit-feed-page-loading', { deep: true }),
      own = this.loading?.querySelector('shreddit-feed-page-loading');
    // Reddit discards a loader once its page arrives; forget our style with it, or each page leaves one behind.
    for (const style of this.nativeLoadingStyles)
      if (!style.isConnected && style.dataset.rtUi === 'loading-style')
        this.nativeLoadingStyles.delete(style);
    for (const root of [
      feed.shadowRoot,
      ...(own ? [...loaders, own] : loaders).map((node) => node.shadowRoot)
    ].filter(Boolean) as ShadowRoot[]) {
      if ([...this.nativeLoadingStyles].some((style) => style.parentNode === root)) continue;
      const style = make('style');
      style.dataset.rtUi = 'loading-style';
      style.textContent = 'faceplate-progress,progress{display:none!important}';
      root.append(style);
      this.nativeLoadingStyles.add(style);
    }
    const roots = [feed, feed.shadowRoot, ...loaders.map((n) => n.shadowRoot)].filter(Boolean) as (
      | HTMLElement
      | ShadowRoot
    )[];
    if (
      this.nativeLoadingRoot?.feed === feed &&
      roots.length === this.nativeLoadingRoot.roots.length &&
      roots.every((root, i) => root === this.nativeLoadingRoot!.roots[i])
    )
      return;
    this.nativeLoadingObserver?.disconnect();
    this.nativeLoadingRoot = { feed, roots };
    this.nativeLoadingObserver = new MutationObserver((records) => {
      // Viewport preservation writes and restores these inline feed styles.
      // Observing our own transaction would enqueue another transaction in
      // every mutation microtask and starve rendering/input indefinitely.
      if (
        this.loading &&
        records.some(
          (r) =>
            !this.ownsMutation(r) &&
            !(r.type === 'attributes' && r.target === feed && r.attributeName === 'style')
        )
      )
        this.updateProfileLoading();
    });
    for (const root of roots)
      this.nativeLoadingObserver!.observe(root, {
        childList: true,
        subtree: root !== feed,
        attributes: true,
        attributeFilter: ['hidden', 'class', 'style']
      });
  },

  nativeFeedLoading(this: Discovery) {
    const visible = (node: HTMLElement) => {
      if (
        this.loading?.contains(node) ||
        this.feed?.hasAttribute('data-rt-merge-waiting') ||
        node.closest('[data-rt-ui="activity-item"],[data-rt-filter-hidden],[data-rt-order-pending]')
      )
        return false;
      if (
        node.matches('shreddit-feed-page-loading') &&
        node.shadowRoot &&
        !node.shadowRoot.querySelector('shreddit-loading')
      )
        return false;
      // Computed style once for the loader itself; its ancestors are checked by
      // attribute, class and inline style, which is what hides them in practice.
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      for (
        let parent: HTMLElement | undefined = node;
        parent;
        parent =
          parent.parentElement ||
          ((parent.getRootNode() as ShadowRoot | undefined)?.host as HTMLElement | undefined)
      )
        if (
          parent.hidden ||
          parent.classList?.contains('hidden') ||
          parent.style?.display === 'none' ||
          parent.style?.visibility === 'hidden'
        )
          return false;
      return true;
    };
    if (!this.feed) return false;
    return [
      ...(this.feed.shadowRoot?.querySelectorAll<HTMLElement>('shreddit-loading') || []),
      ...this.shellQuery('shreddit-feed-page-loading,shreddit-loading', { deep: true })
    ].some(visible);
  },

  profilePostAvatar(this: Discovery, username: string) {
    const avatar = make('span', 'inline-flex items-center justify-center w-lg h-lg relative shrink-0');
    avatar.setAttribute('avatar', '');
    // Only profile-hosted posts use account artwork. Never modify Reddit's
    // server-rendered author/community markup or borrow another user's photo.
    const same = username.toLowerCase() === this.context!.username!.toLowerCase(),
      url = same
        ? env.M.avatarUrl(
            this.avatarSlot?.querySelector('img')?.getAttribute('src') ||
              document.querySelector('#profile-icon')?.getAttribute('src')
          )
        : '';
    const image = make('img', 'mb-0 rounded-full object-contain w-full h-full');
    if (same && this.accountState) {
      avatar.append(defaultAvatar('[deleted]', 24));
      return avatar;
    }
    image.src = url || 'https://www.redditstatic.com/avatars/defaults/v2/avatar_default_0.png';
    image.alt = '';
    image.width = image.height = 24;
    image.loading = 'lazy';
    avatar.append(image);
    return avatar;
  },

  rememberBlockedProbe(this: Discovery, key: string, result: BlockedProbe) {
    const probes = (this.blockedProbes ||= new Map());
    probes.delete(key);
    probes.set(key, { ...result, at: Date.now() });
    if (probes.size > 50) probes.delete(probes.keys().next().value!);
  },

  observeNativeCards(this: Discovery) {
    if (typeof IntersectionObserver !== 'function') return;
    const observer = (this.nativeObserver = new IntersectionObserver(
      (entries) => {
        if (observer !== this.nativeObserver) return;
        for (const entry of entries)
          if (entry.isIntersecting) {
            observer.unobserve(entry.target);
            this.queueNative(entry.target as CardNode);
          }
      },
      { rootMargin: '400px' }
    ));
  },

  nativeQueueOrder(this: Discovery, a: CardNode, b: CardNode, group?: CardNode[]) {
    const ai = group?.indexOf(a) ?? -1,
      bi = group?.indexOf(b) ?? -1;
    if (ai !== bi && (ai >= 0 || bi >= 0)) return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi);
    const position = a.compareDocumentPosition(b);
    return position & 4 ? -1 : position & 2 ? 1 : 0;
  },

  enqueueNative(this: Discovery, batch: NativeBatch, node: CardNode) {
    node.dataset.rtNativeState = 'queued';
    if (batch.queue.length < nativeQueueLimit) {
      batch.queue.push(node);
      return;
    }
    // Overflow is represented by the state on the existing card. Nothing
    // beyond the queue holds a second reference to that card.
    batch.overflow = true;
    if (batch.overflowCursor) batch.overflowRescan = true;
    const group = this.activeProfileBatch?.nodes;
    let last = 0;
    for (let i = 1; i < batch.queue.length; i++)
      if (this.nativeQueueOrder(batch.queue[last], batch.queue[i], group) < 0) last = i;
    if (this.nativeQueueOrder(node, batch.queue[last], group) < 0) batch.queue[last] = node;
  },

  refillNativeQueue(this: Discovery, batch: NativeBatch) {
    if (!batch.overflow || batch.queue.length > nativeQueueLimit / 2) return;
    const admitted = new Set(batch.queue);
    while (batch.queue.length < nativeQueueLimit) {
      batch.overflowCursor ||= this.nodes.values();
      const { value: node, done } = batch.overflowCursor.next();
      if (done) {
        batch.overflowCursor = null;
        if (batch.overflowRescan) {
          batch.overflowRescan = false;
          continue;
        }
        batch.overflow = false;
        return;
      }
      if (node.dataset.rtNativeState === 'queued' && !admitted.has(node)) batch.queue.push(node);
    }
  },

  queueNative(this: Discovery, node: CardNode) {
    if (
      (node.hidden && !this.activeProfileBatch?.nodes.includes(node)) ||
      !node.isConnected ||
      node.dataset.rtNativeState !== 'idle'
    )
      return;
    const batch = this.nativeBatch;
    this.enqueueNative(batch, node);
    // Collect the whole visibility notification before choosing the first card.
    if (!batch.scheduled) {
      batch.scheduled = true;
      queueMicrotask(() => {
        batch.scheduled = false;
        this.drainNative(batch);
      });
    }
  },

  drainNative(this: Discovery, batch: NativeBatch) {
    if (batch !== this.nativeBatch || batch.blocked || pageRoute()?.key !== this.context?.key) return;
    if (batch.resumeAt! > Date.now()) {
      clearTimeout(this.nativeResumeTimer!);
      this.nativeResumeTimer = setTimeout(() => {
        this.nativeResumeTimer = null;
        this.drainNative(batch);
      }, batch.resumeAt! - Date.now());
      return;
    }
    // Comments use four bounded slots; heavier posts keep two. Publish the
    // ready prefix so parallel completions never reorder the visible feed.
    const group = this.activeProfileBatch?.nodes,
      sort = () => batch.queue.sort((a, b) => this.nativeQueueOrder(a, b, group));
    this.refillNativeQueue(batch);
    sort();
    while (batch.queue.length) {
      if (batch.overflow && batch.queue.length <= nativeQueueLimit / 2) {
        this.refillNativeQueue(batch);
        sort();
      }
      // Removed draws three at once at most, leaving one of the page bridge's four request slots for its profile walk.
      const next = this.postMetadata.get(batch.queue[0].dataset.key!),
        limit = this.batchedProfile
          ? next?.kind === 'comment'
            ? 4
            : 2
          : this.context?.section
            ? next?.kind === 'comment'
              ? 3
              : 2
            : 1;
      if (batch.active >= limit) break;
      const node = batch.queue.shift()!,
        post = this.postMetadata.get(node.dataset.key!),
        generation = this.generation;
      if (!post || (node.hidden && !this.activeProfileBatch?.nodes.includes(node)) || !node.isConnected) {
        node.dataset.rtNativeState = 'idle';
        continue;
      }
      if (this.nativeObserver && !this.context?.section && !this.activeProfileBatch?.nodes.includes(node)) {
        const rect = node.getBoundingClientRect();
        if (rect.top > innerHeight + 400 || rect.bottom < -400) {
          node.dataset.rtNativeState = 'idle';
          this.nativeObserver.observe(node);
          continue;
        }
      }
      if (this.isSearch() && !this.needsTypeProof(post)) {
        this.showSearchUnit(post, node);
        continue;
      }
      if (!node.firstChild) node.append(this.placeholder());
      batch.active++;
      node.dataset.rtNativeState = 'loading';
      const controller = new AbortController();
      batch.requests.set(node, controller);
      const operation = this.nativeRenderer
        ? this.nativeRenderer(post, node)
        : this.request(
            {
              action: 'render-card',
              username: this.context!.username,
              kind: post.kind === 'comment' ? 'comment' : 'post',
              postId: post.id,
              target: node.id,
              ...(this.blockedProfile ? { anonymous: true } : {})
            },
            controller
          );
      Promise.resolve(operation)
        .then(
          (result) => {
            if (
              controller.signal.aborted ||
              generation !== this.generation ||
              pageRoute()?.key !== this.context?.key
            )
              return;
            if (
              !node.isConnected &&
              (this.feedSlot(node) === node || !node.querySelector('shreddit-post,shreddit-profile-comment'))
            ) {
              if (this.feedSlot(node) !== node) node.dataset.rtNativeState = 'idle';
              return;
            }
            if (result?.deferred) {
              this.enqueueNative(batch, node);
              const now = Date.now(),
                retryAt = now + Math.max(100, Math.min(3600000, Number(result.retryAfterMs) || 1000));
              batch.resumeAt = Math.max(batch.resumeAt || 0, retryAt);
              if (result.reason === 'rate-limit') {
                if (batch.serverRetryAt && now >= batch.serverRetryAt) {
                  batch.blocked = true;
                  this.setStatus('Reddit is limiting card requests. Select Refresh activity to retry.', true);
                  this.updateProfileLoading();
                } else batch.serverRetryAt = retryAt;
              }
              return;
            }
            if (result?.duplicate) {
              node.dataset.rtNativeState = 'idle';
              node.replaceChildren();
              node.removeAttribute('aria-busy');
              this.deduplicate();
              return;
            }
            if (
              ['available', 'deleted', 'removed'].includes(result?.status!) &&
              result.fullname === post.fullname
            )
              this.postStatuses.set(post.fullname, result.status as PostStatus);
            node.dataset.rtNativeState = 'ready';
            this.nativeRetries.delete(node);
            node.removeAttribute('aria-busy');
            this.decorateNative(this.postMetadata.get(node.dataset.key!) || post, node);
            if (this.isSearch()) this.showSearchUnit(this.postMetadata.get(node.dataset.key!) || post, node);
          },
          (error: Error | undefined) => {
            if (
              controller.signal.aborted ||
              generation !== this.generation ||
              pageRoute()?.key !== this.context?.key
            )
              return;
            if (!node.isConnected) {
              if (this.feedSlot(node) !== node) node.dataset.rtNativeState = 'idle';
              return;
            }
            const transient =
              /^(Native card loading timed out\.|Public posts took too long to load\. Try again\.|Reddit could not render this card \(HTTP 50[0234]\)\.|Failed to fetch)$/.test(
                error?.message || ''
              );
            if (transient && !this.nativeRetries.has(node)) {
              this.nativeRetries.set(node, 1);
              this.enqueueNative(batch, node);
              return;
            }
            // Reddit no longer serves this item (deleted comments commonly 404).
            // With an archive snapshot, show it in Reddit's own card layout rather
            // than a bare link; the cue states where the text came from.
            // Reddit answers a comment its author deleted with no card at all (removed ones keep a "[removed]" card).
            const gone = error?.message === 'Reddit no longer has this comment.';
            if (gone) this.postStatuses.set(post.fullname, 'deleted');
            const latest = this.postMetadata.get(node.dataset.key!) || post,
              snapshot = this.snapshotText(latest);
            if (this.isSearch()) {
              this.showSearchUnit(gone ? { ...latest, status: 'deleted' } : latest, node);
              return;
            }
            if (
              (this.archiveOnly && latest.source === 'arctic-shift') ||
              (this.blockedProfile && (latest.source === 'arctic-shift' || latest.body || latest.title)) ||
              (!transient && snapshot)
            ) {
              const shown = { ...latest, archivedBody: snapshot || latest.archivedBody || latest.body };
              this.renderArchivedNative(shown, node);
              this.decorateNative(shown, node);
              return;
            }
            node.dataset.rtNativeState = 'failed';
            node.removeAttribute('aria-busy');
            node.replaceChildren();
            const fallback = make('div', 'rt-native-unavailable px-md py-sm'),
              copy = make('div', 'min-w-0 flex flex-col');
            copy.append(
              link(
                latest.title ||
                  (latest.kind === 'comment' ? 'View comment on Reddit' : 'View post on Reddit'),
                latest.permalink,
                'text-14 font-semibold text-neutral-content-strong no-underline hover:underline'
              ),
              make('span', 'text-12 text-neutral-content-weak', 'Reddit couldn’t load this item right now.')
            );
            fallback.append(copy);
            const retry = button('Retry', () => {
              this.nativeRetries.delete(node);
              node.dataset.rtNativeState = 'idle';
              this.queueNative(node);
            });
            retry.className = 'button button-small button-bordered';
            retry.title = error?.message || 'Reddit could not load this card.';
            fallback.append(retry);
            node.append(fallback);
            this.ensureCardRule(node);
          }
        )
        .finally(() => {
          batch.active--;
          batch.requests.delete(node);
          // A render from a parked or replaced view must not reconcile the current one.
          if (batch !== this.nativeBatch) return;
          const page = this.listState?.localPage;
          if (page) {
            if (
              node.isConnected &&
              !node.hidden &&
              ['ready', 'failed'].includes(node.dataset.rtNativeState!)
            ) {
              page.hasDrawn = true;
              const next = node.nextElementSibling as CardNode | null;
              if (!node.rtShown && next?.rtShown) this.animateEntrance([node], new Set([next]));
              node.rtShown = true;
            }
          } else {
            this.reconcileFeed();
            this.revealRemovedPrefix();
          }
          this.drainNative(batch);
          this.updateProfileLoading();
        });
    }
  }
};
