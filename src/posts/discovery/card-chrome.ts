import type { Discovery } from './controller';
import { env } from './env';
import { avatarHints } from './constants';
import { itemKey, make } from './dom-helpers';
import { glyph } from './icons';
import type { CardNode, DiscoveryPost, NativeEntry } from './types';
import type { RemovalVerdict } from './removal-types';

type FlairPart = RTFlairRichtextItem & { a?: string };

export const cardChromeMethods = {
  // Animate only cards that land between cards Reddit had already shown;
  // cards at the feed end or alongside a new native page just appear.
  animateEntrance(this: Discovery, nodes: Iterable<CardNode>, shown: Set<Element>) {
    const entering = new Set<Element>(nodes);
    for (const node of nodes) {
      const slot = this.feedSlot(node);
      if (slot !== node || node.hidden || node.parentElement !== this.feed) continue;
      let next = node.nextElementSibling as HTMLElement | null;
      while (
        next &&
        (entering.has(next) ||
          next.hidden ||
          next.hasAttribute('data-rt-order-pending') ||
          next.hasAttribute('data-rt-filter-hidden'))
      )
        next = next.nextElementSibling as HTMLElement | null;
      if (!next || !shown.has(next)) continue;
      node.classList.add('rt-native-enter', 'rt-native-inserted');
      clearTimeout(node.rtEnterTimer!);
      node.rtEnterTimer = setTimeout(() => {
        node.rtEnterTimer = null;
        node.classList.remove('rt-native-enter', 'rt-native-inserted');
      }, 1500);
    }
  },

  // Reddit separates feed cards with one native rule after each card. Post
  // fragments bring theirs; comment fragments and our own fallbacks do not,
  // so add exactly one with Reddit's classes when the card has none.
  ensureCardRule(this: Discovery, node?: HTMLElement | null) {
    if (!node?.matches?.('.rt-native-card')) return;
    const own = node.querySelector(':scope > hr[data-rt-card-rule]'),
      native = [...node.querySelectorAll<HTMLElement>('hr')].filter(
        (rule) => rule !== own && !rule.closest('shreddit-post,shreddit-profile-comment')
      );
    if (this.blockedProfile) {
      // A partial's wrapper can contain multiple rules or reserve a
      // different width. Put the feed separator outside that wrapper.
      for (const rule of native)
        if (rule.matches('.border-b-neutral-border-weak,.list-divider-line'))
          rule.dataset.rtBlockedNativeRule = '';
    } else if (native.length) {
      own?.remove();
      return;
    }
    if (!own) {
      const rule = make('hr', 'border-0 border-b-sm border-solid border-b-neutral-border-weak');
      rule.dataset.rtCardRule = 'true';
      if (this.blockedProfile) rule.dataset.rtBlockedCardRule = '';
      node.append(rule);
    } else if (own !== node.lastElementChild) node.append(own);
  },

  // One compact state pill with its evidence as the tooltip (spec §3, U1/U2).
  // A removal is one red ban icon, like the status icons of profile search; its wording is in the tooltip (spec §27).
  removalPill(this: Discovery, removal: RemovalVerdict, post: DiscoveryPost | null = null) {
    const pill = make('span', 'rt-removal-pill rt-post-indicator');
    pill.dataset.rtRemoval = post?.approved ? 'approved' : removal.state;
    pill.dataset.rtConfidence = removal.confidence;
    pill.dataset.state = removal.state === 'deleted' ? 'deleted' : post?.approved ? 'approved' : 'removed';
    const label = post?.approved
        ? 'Approved — no longer removed'
        : removal.label +
          (removal.flags?.includes('deleted-later')
            ? ', then deleted by you'
            : removal.flags?.includes('gone')
              ? ', no longer on your profile'
              : '') +
          (removal.confidence === 'likely' && removal.state !== 'removed-unknown' ? ' (likely)' : ''),
      why = post?.approved
        ? 'A fresh signed-out check shows it again.'
        : [
            removal.why,
            removal.flags.includes('locked') ? 'Locked: no new replies.' : '',
            removal.flags.includes('approved-after-auto') ? 'Approved after an automatic removal.' : ''
          ]
            .filter(Boolean)
            .join(' ');
    // How old the result is (spec §35): "checked 3 h ago"; a failed recheck keeps the old result and says so.
    const ago = globalThis.RTRemovalModel?.checkedAgo,
      age = post?.checking
        ? 'Checking now…'
        : post?.checkedAt && ago
          ? ago(post.checkedAt) + (post.checkFailedAt! > post.checkedAt ? ' (the latest check failed)' : '')
          : '';
    if (post?.checking) {
      pill.dataset.rtChecking = '';
      pill.setAttribute('aria-busy', 'true');
    }
    pill.dataset.rtLabel = label;
    pill.setAttribute('role', 'img');
    pill.setAttribute('aria-label', label + (why ? '. ' + why : '') + (age ? '. ' + age : ''));
    pill.title = label + (why ? '\n' + why : '') + (age ? '\n' + age : '');
    pill.tabIndex = 0;
    pill.append(glyph(removal.state === 'deleted' ? 'deleted' : 'removed'));
    return pill;
  },

  // How far down Reddit's own New feed has paged: the oldest native date while a next page exists, -Infinity once
  // it ended. A pager swap can leave no continuation for a moment, so its loss counts only after 1.5 s.
  updateNativeReach(this: Discovery, continuation: Element | null, normal: NativeEntry[]) {
    if (this.context?.sort !== 'new' || this.isSearch() || this.context.section) {
      this.nativeReach = -Infinity;
      return;
    }
    const now = Date.now();
    let reach;
    if (continuation) {
      this.continuationSeenAt = now;
      reach = normal.reduce((min, entry) => Math.min(min, Math.floor(entry.timestamp)), Infinity);
    } else if (now - (this.continuationSeenAt ?? -Infinity) < 1500) {
      reach = this.nativeReach ?? Infinity;
      this.scheduleGate(1600);
    } else reach = -Infinity;
    if (reach === this.nativeReach) return;
    this.nativeReach = reach;
    // Relabel only the cards on screen; the label changes once per native page, not per mutation.
    for (const post of this.renderedPosts || []) {
      const node = this.nodes.get(itemKey(post));
      if (node && !node.hidden && node.dataset.rtNativeState === 'ready') this.decorateNative(post, node);
    }
  },

  // With a filter on New, archive and search matches show before Reddit's own feed has paged down to their date.
  // Until it has, nothing says the profile leaves them out, so they get a source label, not "Not shown" (eye-slash).
  notReachedYet(this: Discovery, post: DiscoveryPost) {
    return (
      !['deleted', 'removed'].includes(post.status) &&
      (post.source !== 'arctic-shift' || post.status === 'available') &&
      this.context?.kind === 'profile' &&
      !this.isSearch() &&
      !this.context.section &&
      Number(post.created) < (this.nativeReach ?? -Infinity)
    );
  },

  indicator(this: Discovery, post: DiscoveryPost) {
    if (this.notReachedYet(post)) {
      const label =
          (post.source === 'arctic-shift' ? 'Arctic Shift snapshot' : 'Found through public Reddit search') +
          ' · Reddit’s profile feed hasn’t loaded this far yet',
        badge = make('span', 'rt-post-indicator');
      badge.setAttribute('role', 'img');
      badge.setAttribute('aria-label', label);
      badge.title = label;
      badge.dataset.state = 'pending';
      badge.append(glyph(post.source === 'arctic-shift' ? 'archive' : 'search'));
      return badge;
    }
    const removed = ['deleted', 'removed'].includes(post.status),
      label = removed
        ? `${post.status === 'deleted' ? 'Deleted' : 'Removed'} on Reddit`
        : post.source === 'arctic-shift'
          ? post.status === 'available'
            ? this.isSearch()
              ? 'Not shown in Reddit’s loaded search results · Available on Reddit · Arctic Shift snapshot'
              : 'Not shown in this profile feed · Available on Reddit · Arctic Shift snapshot'
            : 'Arctic Shift snapshot · Current Reddit status unknown'
          : 'Not shown in this profile feed · Found through public Reddit search';
    const badge = make('span', 'rt-post-indicator');
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', label);
    badge.title = label;
    badge.dataset.state = post.status; // One icon per real state: trash (deleted), ban (removed by moderators),
    // eye-slash (available but hidden from the profile). Archive-only items
    // with unconfirmed status are not on Reddit's profile; they get the archive icon,
    // since nothing shows they were deleted.
    badge.append(
      glyph(
        removed
          ? post.status
          : post.source === 'arctic-shift' && post.status !== 'available'
            ? 'archive'
            : 'hidden'
      )
    );
    return badge;
  },

  // Archive text for this exact item and author, never a placeholder.
  snapshotText(this: Discovery, post: DiscoveryPost) {
    const archive = this.archived.get(itemKey(post)),
      own =
        archive?.source === 'arctic-shift' &&
        archive.fullname === post.fullname &&
        archive.author?.toLowerCase() === this.context?.username?.toLowerCase();
    const text =
      post.archivedBody || (post.source === 'arctic-shift' ? post.body : '') || (own ? archive!.body : '');
    return text && !['[deleted]', '[removed]'].includes(text) ? text : '';
  },

  snapshot(this: Discovery, text: string) {
    const details = make('details', 'rt-post-snapshot');
    details.title = 'Text recovered from Arctic Shift · May differ from the current post';
    details.open = this.settings.restoreDeletedContent === true;
    details.append(make('summary', '', 'Recovered text'), make('pre', '', text));
    return details;
  },

  // The page is searched once per community. A miss is kept while the page's links
  // and images are unchanged (and for at most half a minute).
  communityAvatarUrl(this: Discovery, subreddit: string) {
    const name = subreddit.toLowerCase(),
      cached = avatarHints.get(name),
      shape = document.links.length + ':' + document.images.length;
    if (cached && (cached.url || (cached.shape === shape && Date.now() - cached.at < 30000)))
      return cached.url;
    const href = '/r/' + name + '/',
      sample = [...document.querySelectorAll('shreddit-post[subreddit-name]')].find(
        (n) => n.getAttribute('subreddit-name')?.toLowerCase() === name
      ),
      hint =
        sample?.querySelector('[slot="credit-bar"] [avatar] img[src]') ||
        [...document.querySelectorAll('a[href]')]
          .find((a) => {
            try {
              return (
                new URL(a.getAttribute('href')!, location.origin).pathname.toLowerCase() === href &&
                a.querySelector('img[src]')
              );
            } catch {
              return false;
            }
          })
          ?.querySelector('img[src]'),
      url = env.M.avatarUrl(hint?.getAttribute('src')) || '';
    if (avatarHints.size >= 300) avatarHints.delete(avatarHints.keys().next().value!);
    avatarHints.set(name, { url, shape, at: Date.now() });
    return url;
  },

  communityAvatar(this: Discovery, subreddit: string) {
    const avatar = make('span', 'inline-flex items-center justify-center w-lg h-lg relative shrink-0');
    avatar.setAttribute('avatar', '');
    const url = this.communityAvatarUrl(subreddit);
    const show = (src: string) => {
      const image = make('img', 'mb-0 rounded-full overflow-hidden w-full h-full');
      image.src = src;
      image.alt = '';
      image.width = image.height = 24;
      image.loading = 'lazy';
      avatar.replaceChildren(image);
    };
    if (url) {
      show(url);
      return avatar;
    }
    // Not on this page yet: ask the shared icon lookup, as search rows do, and swap the placeholder when it answers.
    Promise.resolve(globalThis.RTCommunityIcons?.get?.(subreddit)).then(
      (src) => {
        if (src && env.M.avatarUrl(src)) show(src);
      },
      () => {}
    );
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [key, value] of Object.entries({
      rpl: '',
      fill: 'currentColor',
      height: '24',
      width: '24',
      viewBox: '0 0 20 20',
      'icon-name': 'community-fill',
      'aria-hidden': 'true'
    }))
      icon.setAttribute(key, value);
    const path = document.createElementNS(icon.namespaceURI, 'path');
    path.setAttribute(
      'd',
      'M11.977 13.79h-1.955l4.549-10.715a.81.81 0 00-.381-1.032C12.447 1.12 10.37.747 8.179 1.18c-3.612.716-6.471 3.68-7.059 7.316a9.01 9.01 0 0010.409 10.377c3.735-.616 6.741-3.635 7.347-7.371.453-2.8-.388-5.405-2.017-7.322a.505.505 0 00-.853.119l-4.029 9.49ZM9.98 8.118a1.752 1.752 0 00-1.148.167 1.664 1.664 0 00-.651.596 1.703 1.703 0 00-.258.948v3.96H5.998V6.322h1.876v1.074h.035c.251-.344.567-.628.948-.851a2.55 2.55 0 011.311-.335c.172 0 .335.014.488.042.153.028.267.058.342.09l-.774 1.849a.766.766 0 00-.244-.073Z'
    );
    icon.append(path);
    avatar.append(icon);
    return avatar;
  },

  renderFlairPill(this: Discovery, post?: DiscoveryPost | null) {
    const rich = Array.isArray(post?.flairRichtext) ? post.flairRichtext : [];
    if (!post?.flair && !rich.length) return null;
    const flair = make('span', 'rt-archive-flair');
    flair.slot = 'post-flair';
    const pill = make(
      'span',
      'bg-tone-4 inline-block truncate max-w-full text-12 font-normal align-text-bottom box-border px-[6px] rounded-5 leading-4 text-secondary relative -top-2xs xs:top-[-2px] my-2xs xs:mb-sm py-0 rt-archive-flair-pill'
    );
    if (post!.flair) pill.dataset.rtFlair = post!.flair;
    if (post!.flairBg && /^#[0-9a-f]{3,8}$/i.test(post!.flairBg)) {
      pill.style.backgroundColor = post!.flairBg;
      pill.classList.add('rt-flair-colored');
    }
    if (post!.flairTextColor === 'light' || post!.flairTextColor === 'dark')
      pill.classList.add('rt-flair-' + post!.flairTextColor);
    const text = make('div', 'flair-content max-w-full overflow-hidden whitespace-nowrap text-ellipsis');
    if (post!.flair) text.setAttribute('aria-label', 'Flair: ' + post!.flair);
    text.dir = 'auto';
    if (rich.length && rich.some((p) => p.e === 'emoji' && p.u)) {
      for (const part of rich) {
        if (part.e === 'emoji' && env.M.mediaUrl(part.u)) {
          const em = make('img', 'rt-flair-emoji');
          em.src = env.M.mediaUrl(part.u);
          em.alt = (part as FlairPart).a || '';
          em.width = em.height = 16;
          em.loading = 'lazy';
          em.decoding = 'async';
          em.referrerPolicy = 'no-referrer';
          text.append(em);
        } else if (part.t) text.append(document.createTextNode(part.t));
      }
    } else text.textContent = post!.flair || '';
    pill.append(text);
    flair.append(pill);
    return flair;
  }
};
