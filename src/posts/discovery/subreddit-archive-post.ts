import type { Discovery } from './controller';
import { env } from './env';
import { compactCount, deletionNotice, link, make, sensitive } from './dom-helpers';
import { defaultAvatar, redditIcon } from './icons';
import type { DiscoveryPost, Timer } from './types';

interface View {
  date: HTMLElement;
  media: RTMediaItem[];
  body: string;
  snapshotText: boolean;
  thread?: boolean;
  viewType?: string;
}

type XPost = RTCrosspost & { comments?: number };
type Oembed = RTOembed & { providerName?: string };
type H = HTMLElement;

export const subredditArchivePostMethods = {
  // Subreddit archive posts follow Reddit's own subreddit feed card (and post page when thread):
  // author avatar + name + time on the left, status and overflow on the right, title, flair,
  // then media by real post type. Read-only: no action may mutate a snapshot.
  renderSubredditArchivePost(
    this: Discovery,
    post: DiscoveryPost,
    native: HTMLElement,
    { date, media, body, snapshotText, thread = false, viewType = 'cardView' }: View
  ) {
    const type = post.postType || 'text',
      visual = ['image', 'gif', 'gallery', 'video'].includes(type),
      linkish = ['link', 'embed', 'crosspost'].includes(type),
      compact = !thread && viewType === 'compactView';
    let host = '';
    try {
      host = post.url ? new URL(post.url).hostname.replace(/^www\./, '') : '';
    } catch {}
    const linkUrl =
      linkish &&
      post.url &&
      !/^https:\/\/(?:www\.|old\.|new\.)?reddit\.com\/(?:r\/[^/]+\/)?comments\//i.test(post.url)
        ? post.url
        : '';
    const primaryHref = (media as RTMediaImageItem[]).find((m) => m?.url)?.url || linkUrl;
    native.className = thread
      ? 'block relative xs:mt-xs xs:-mx-xs xs:px-xs xs:rounded-[16px] pt-xs nd:visible'
      : 'block relative cursor-pointer group bg-neutral-background focus-within:bg-neutral-background-hover hover:bg-neutral-background-hover xs:rounded-4 px-md py-2xs my-2xs nd:visible' +
        (compact ? ' rt-compact-view' : '');
    native.id = post.fullname;
    for (const [key, value] of Object.entries({
      permalink: post.permalink,
      'view-context': thread ? 'CommentsPage' : 'SubredditFeed',
      'view-type': compact ? 'compactView' : 'cardView',
      'post-type': type,
      'post-title': post.title,
      author: post.author,
      'subreddit-name': post.subreddit,
      'subreddit-prefixed-name': 'r/' + post.subreddit,
      score: post.score,
      'comment-count': post.comments,
      'created-timestamp': new Date(post.created * 1000).toISOString(),
      domain: host || 'self.' + post.subreddit,
      ...(primaryHref ? { 'content-href': primaryHref } : {})
    }))
      native.setAttribute(key, String(value));
    if (post.author === '[deleted]') native.setAttribute('is-author-deleted', '');
    const validAuthor = env.M.validateUsername(post.author),
      authorLink = (cls?: string) => {
        if (!validAuthor)
          return make('span', 'text-12 text-neutral-content-weak', post.author || '[deleted]');
        const a = link('u/' + post.author, '/user/' + encodeURIComponent(post.author) + '/', cls);
        a.setAttribute('aria-label', 'Author: u/' + post.author);
        return a;
      };
    const credit = make(
      'span',
      thread
        ? 'flex justify-between text-12 relative pb-2xs pt-md'
        : 'flex justify-between text-12 min-h-[32px] mb-2xs -mt-2xs'
    );
    credit.slot = 'credit-bar';
    const left = make('span', 'flex flex-wrap text-12 gap-2xs items-center min-w-0 relative'),
      right = make('span', 'flex items-center gap-xs');
    right.dataset.rtCreditRight = 'true';
    if (thread) {
      const back = make(
        'button',
        'button button-plain icon inline-flex items-center justify-center rounded-full w-xl h-xl shrink-0 rt-sra-back'
      );
      back.type = 'button';
      back.setAttribute('aria-label', 'Back');
      back.title = 'Back';
      back.append(redditIcon('back', 16));
      const archiveRoute = '/r/' + encodeURIComponent(post.subreddit) + '/?rt_view=archive';
      back.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const navigation = window.navigation;
        const previous = navigation
          ? navigation.entries()[navigation.currentEntry?.index! - 1]?.url
          : document.referrer;
        if (history.length > 1 && previous && new URL(previous).origin === location.origin) history.back();
        else location.assign(archiveRoute);
      });
      const community = link(
        'r/' + post.subreddit,
        archiveRoute,
        'font-bold text-12 text-neutral-content-strong no-underline hover:underline'
      );
      const lines = make('div', 'flex gap-0 flex-col truncate'),
        top = make('span', 'flex items-center gap-2xs');
      top.append(community, make('span', 'text-neutral-content-weak', '•'), date);
      lines.append(top, authorLink('text-12 text-neutral-content no-underline hover:underline'));
      // The banned community has no icon worth showing; use the poster's picture (real one swapped in by the archive).
      const avatar = make(
        'span',
        'inline-flex items-center justify-center w-xl h-xl relative shrink-0 rt-archive-avatar rt-archive-avatar-lg'
      );
      avatar.append(defaultAvatar(post.author, 32));
      left.classList.add('gap-xs', 'rt-sra-thread-credit-start');
      left.append(back, avatar, lines);
    } else {
      const author = make('span', 'flex');
      author.slot = 'authorName';
      const inner = make('span', 'inline-flex items-center gap-2xs max-w-full rt-archive-author'),
        name = authorLink('flex items-center text-neutral-content font-bold no-underline hover:underline'),
        frame = make(
          'span',
          'inline-flex items-center justify-center w-lg h-lg relative shrink-0 rt-archive-avatar'
        );
      frame.append(defaultAvatar(post.author, 24));
      inner.append(frame, name);
      author.append(inner);
      left.append(author, make('span', 'inline-block my-0 text-neutral-content-weak', '•'), date);
    }
    if (post.stickied) left.append(make('span', 'rt-archive-badge rt-archive-badge-pinned', 'Pinned'));
    if (post.distinguished === 'moderator')
      left.append(make('span', 'rt-archive-badge rt-archive-badge-mod', 'MOD'));
    else if (post.distinguished === 'admin')
      left.append(make('span', 'rt-archive-badge rt-archive-badge-admin', 'ADMIN'));
    if (post.locked) left.append(make('span', 'rt-archive-badge rt-archive-badge-locked', 'Locked'));
    const more = make(
      'button',
      'button button-plain icon inline-flex items-center justify-center rounded-full w-xl h-xl rt-archive-overflow'
    );
    more.type = 'button';
    more.disabled = true;
    more.setAttribute('aria-label', 'Archived post · Actions unavailable');
    more.title = 'Archived post · Actions unavailable';
    more.append(redditIcon('overflow', 16));
    right.append(more);
    credit.append(left, right);
    const title = thread
      ? make(
          'h1',
          'font-semibold text-neutral-content-strong m-0 text-18 xs:text-24 mb-xs overflow-hidden rt-sra-thread-title',
          post.title
        )
      : link(
          post.title,
          post.permalink,
          'block text-neutral-content-strong m-0 visited:text-neutral-content-weak font-semibold text-16-scalable xs:text-18-scalable mb-2xs xs:mb-xs overflow-hidden'
        );
    title.slot = 'title';
    // Reddit's content tags (NSFW, Spoiler) sit in a row above the title; the flair pill sits below it.
    native.append(credit);
    if (post.over18 || post.spoiler) {
      const head = make('div', 'flex justify-between gap-xs rt-archive-content-header');
      head.slot = 'ssr-post-content-header';
      const wrap = make('div', 'inline-flex items-center'),
        tags = make('div', 'flex content-tags flex-wrap gap-xs whitespace-nowrap rt-archive-tags');
      const tag = (cls: string, label: string, icon?: string) => {
        const outer = make('span', 'h-lg inline-block'),
          inner = make(
            'span',
            'inline-flex items-center whitespace-nowrap gap-[var(--spacer-4xs)] rounded-full text-caption-1 rt-archive-tag ' +
              cls
          );
        if (icon) {
          const i = make('span', 'inline-flex shrink-0 leading-none');
          i.setAttribute('aria-hidden', 'true');
          i.append(redditIcon(icon, 12));
          inner.append(i);
        }
        inner.append(make('span', 'text-caption-1', label));
        outer.append(inner);
        return outer;
      };
      if (post.over18) tags.append(tag('text-tags-nsfw-content rt-archive-tag-nsfw', 'NSFW', 'nsfw'));
      if (post.spoiler) tags.append(tag('rt-archive-tag-spoiler', 'Spoiler'));
      wrap.append(tags);
      head.append(wrap);
      native.append(head);
    }
    native.append(title);
    const flairNode = this.renderFlairPill(post);
    if (flairNode) native.append(flairNode);
    const content = make('div', 'md break-words');
    content.slot = 'text-body';
    const rawBody = (post.archivedBody || post.body || '').trim(),
      sensitiveText = (post.over18 || post.spoiler) && rawBody && !deletionNotice(rawBody);
    // Images pasted into a text post (preview.redd.it links) show inline, as Reddit renders them.
    const inlineMedia =
      !visual && !linkish && Array.isArray(post.bodyMedia) && post.bodyMedia.length && rawBody
        ? post.bodyMedia
        : null;
    if (inlineMedia) {
      content.append(this.archivedText(rawBody, '', inlineMedia));
      for (const figure of content.querySelectorAll('.rt-comment-media')) {
        figure.classList.add('rt-archive-inline-media');
        if (post.over18 || post.spoiler)
          figure.replaceWith(
            sensitive(figure.cloneNode(true) as H, post.over18 ? 'View NSFW content' : 'View spoiler')
          );
      }
    } else if (snapshotText || sensitiveText) {
      content.append(this.archivedText(rawBody || body, post.archivedBodyHtml || post.bodyHtml));
      if (!thread && rawBody.length > 500) {
        content.classList.add('rt-archive-body-clamp');
        content.append(make('div', 'rt-archive-body-fade'));
      }
    } else if (!linkUrl && !visual && (thread || /^\[(?:deleted|removed)\]$/i.test((post.body || '').trim())))
      content.append(make('p', 'text-neutral-content-weak', body));
    if (post.crosspost && post.crosspost.title) {
      const xp = make('div', 'rt-archive-crosspost'),
        head = make(
          'div',
          'rt-archive-crosspost-head',
          'r/' + post.crosspost.subreddit + ' • u/' + (post.crosspost.author || '[deleted]')
        );
      const xpTitle = link(
        post.crosspost.title,
        post.crosspost.permalink || post.permalink,
        'rt-archive-crosspost-title hover:underline'
      );
      const xpMeta = make(
        'div',
        'rt-archive-crosspost-meta',
        compactCount(post.crosspost.score) +
          ' votes • ' +
          compactCount((post.crosspost as XPost).comments) +
          ' comments'
      );
      xp.append(head, xpTitle, xpMeta);
      content.append(xp);
    } else if (post.poll && Array.isArray(post.poll.options) && post.poll.options.length) {
      const poll = make('div', 'rt-archive-poll'),
        total = post.poll.totalVotes || post.poll.options.reduce((s, o) => s + (o.votes || 0), 0);
      for (const opt of post.poll.options) {
        const row = make('div', 'rt-archive-poll-option'),
          fill = make('div', 'rt-archive-poll-fill'),
          pct = total > 0 && opt.votes != null ? Math.round((opt.votes / total) * 100) : 0;
        fill.style.width = pct + '%';
        row.append(
          fill,
          make('span', 'rt-archive-poll-text', opt.text),
          make('span', 'rt-archive-poll-votes', opt.votes != null ? `${opt.votes} (${pct}%)` : '')
        );
        poll.append(row);
      }
      poll.append(
        make('div', 'rt-archive-poll-meta', total.toLocaleString('en-US') + ' votes • Poll closed')
      );
      content.append(poll);
    } else if (post.oembed && (post.oembed.title || (post.oembed as Oembed).providerName) && linkUrl) {
      const embed = link('', linkUrl, 'rt-archive-embed-card'),
        meta = make('div', 'rt-archive-embed-meta');
      embed.target = '_blank';
      embed.rel = 'noopener noreferrer nofollow ugc';
      meta.append(
        make('span', 'rt-archive-embed-domain', (post.oembed as Oembed).providerName || post.domain || host),
        make('span', 'rt-archive-embed-title', post.oembed.title || linkUrl)
      );
      embed.append(meta);
      content.append(embed);
    } else if (linkUrl) {
      const out = link(
        post.domain || host || linkUrl,
        linkUrl,
        'rt-archive-link block text-12 text-neutral-content-weak hover:underline truncate mt-2xs'
      );
      out.target = '_blank';
      out.rel = 'noopener noreferrer nofollow ugc';
      content.append(out);
    }
    // Spoiler text is blurred until revealed.
    if (!compact && content.childNodes.length)
      native.append(
        post.spoiler && sensitiveText && !inlineMedia
          ? sensitive(content, 'View spoiler', { media: false })
          : content
      );
    // Media by type: images/galleries/videos full width; link previews as the right-hand thumbnail; text posts never borrow a link preview.
    const usable = visual
      ? media
      : linkish
        ? media
        : type === 'textmedia'
          ? media.filter((item) => item.kind === 'image')
          : [];
    if (usable.length) {
      let view = globalThis.RTArchiveView?.media(usable, {
        alt: post.title,
        compact: linkish || compact,
        postId: post.id,
        href: linkish ? linkUrl || post.permalink : post.url || post.permalink,
        thread
      });
      if (view) {
        if (post.over18 || post.spoiler)
          view = sensitive(view, post.over18 ? 'View NSFW content' : 'View spoiler');
        view.slot = linkish || compact ? 'thumbnail' : 'post-media-container';
        native.append(view);
        this.trackRecoveredMedia(view);
      }
    }
    // A video or GIF post whose media the archive doesn't have says so, rather than showing nothing.
    else if (!compact && ['video', 'gif'].includes(type) && globalThis.RTArchiveView?.videoUnavailable) {
      const note = globalThis.RTArchiveView.videoUnavailable('', {});
      note.slot = 'post-media-container';
      native.append(note);
    }
    // Content scripts can't see Reddit's custom-element registry, so decide from the DOM: once the post has
    // rendered Reddit's own action bar (it has an open shadow root), our read-only row steps aside.
    if (!native.shadowRoot?.querySelector('rpl-action-bar'))
      native.append(this.archiveActionRow(post, native));
    this.disableArchiveVotes(native);
  },

  // Read-only action row for archived posts when Reddit's post component isn't loaded on the page.
  archiveActionRow(this: Discovery, post: DiscoveryPost, native?: HTMLElement | null) {
    const row = make('div', 'flex items-center gap-sm mt-xs rt-sra-action-row');
    row.dataset.rtUi = 'archive-action-row';
    const votes = make('span', 'rt-sra-pill rt-sra-vote-pill');
    votes.title = 'Archived score · Voting is unavailable';
    const vote = (name: string, label: string) => {
      const b = make('button', 'rt-sra-vote');
      b.type = 'button';
      b.disabled = true;
      b.setAttribute('aria-label', label + ' (unavailable on archived posts)');
      b.append(redditIcon(name, 16));
      return b;
    };
    votes.append(
      vote('upvote', 'Upvote'),
      make('span', 'rt-sra-pill-count', post.factsUnknown ? '' : compactCount(post.score)),
      vote('downvote', 'Downvote')
    );
    const comments = make('span', 'rt-sra-pill');
    comments.title = 'Comment count when archived';
    comments.append(
      redditIcon('comment', 16),
      make('span', 'rt-sra-pill-count', post.factsUnknown ? '' : compactCount(post.comments))
    );
    const share = make('button', 'rt-sra-pill rt-sra-share');
    share.type = 'button';
    share.append(redditIcon('share', 16), make('span', '', 'Share'));
    const label = share.lastElementChild!;
    label.className = 'rt-sra-share-label';
    label.setAttribute('aria-live', 'polite');
    let feedback: Timer | undefined;
    share.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const rawUrl = new URL(post.permalink, location.origin).href;
      const url =
        this.settings?.cleanShareLinks !== false && env.M.cleanShareUrl
          ? env.M.cleanShareUrl(rawUrl)
          : rawUrl;
      navigator.clipboard?.writeText(url).then(
        () => {
          label.textContent = 'Link copied';
          share.dataset.rtLinkCopied = '';
          clearTimeout(feedback);
          feedback = setTimeout(() => {
            label.textContent = 'Share';
            delete share.dataset.rtLinkCopied;
          }, 2000);
        },
        () => {}
      );
    });
    row.append(votes, comments, share);
    // If Reddit's own post component upgrades this post later, its action bar takes over.
    let checks = 0;
    const yield_ = () => {
      if (!row.isConnected && checks > 0) return;
      if (native?.shadowRoot?.querySelector('rpl-action-bar')) {
        row.remove();
        return;
      }
      if (checks === 0) globalThis.RTDownloadUI?.sync?.();
      if (++checks < 120) setTimeout(yield_, 250);
    };
    setTimeout(yield_, 0);
    return row;
  },

  // Reddit renders vote buttons inside the post's shadow root once it upgrades; mark them unavailable.
  disableArchiveVotes(this: Discovery, native: HTMLElement) {
    let tries = 0;
    const apply = () => {
      const buttons = native.shadowRoot
        ? [
            ...native.shadowRoot.querySelectorAll<HTMLButtonElement>(
              '.rpl-vote-button-group button,button[upvote],button[downvote]'
            )
          ]
        : [];
      for (const b of buttons) {
        b.disabled = true;
        b.setAttribute('aria-disabled', 'true');
        b.title = 'Voting is unavailable on archived posts';
        b.style.cursor = 'not-allowed';
        b.style.opacity = '0.5';
      }
      if (!buttons.length && native.isConnected !== false && ++tries < 40) requestAnimationFrame(apply);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(apply);
  }
};
