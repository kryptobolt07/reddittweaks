import type { Discovery } from './controller';
import { env } from './env';
import { deletionNotice, itemKey, link, make, sensitive } from './dom-helpers';
import type { DiscoveryPost } from './types';

export const archivedNativeMethods = {
  renderArchivedNative(this: Discovery, post: DiscoveryPost, node: HTMLElement): HTMLElement {
    // Reddit may no longer serve a fragment for this identity. Reuse its own
    // card components, layout classes and action row with historical values.
    // Archive strings are always text, never server HTML or executable markup.
    const archived = this.archived.get(itemKey(post)),
      owned =
        archived?.author?.toLowerCase() === this.context?.username?.toLowerCase() &&
        archived!.fullname === post.fullname,
      media = post.archivedMedia || (post.media?.length ? post.media : owned ? archived!.media : []) || [];
    const viewType = post.rtViewType === 'compactView' ? 'compactView' : 'cardView';
    // Compare the original text strings without serializing a second copy of every body.
    const signature = [
      post.fullname,
      post.title,
      post.archivedBody || post.body,
      post.archivedBodyHtml || post.bodyHtml,
      JSON.stringify(media),
      post.over18,
      post.spoiler,
      post.score,
      post.comments,
      post.parentId,
      post.archiveAuthor || post.author,
      viewType,
      post.flair,
      post.flairBg
    ];
    this.archiveRenderSignatures ||= new WeakMap();
    const existing = node.querySelector<HTMLElement>('shreddit-post,shreddit-profile-comment'),
      previous = this.archiveRenderSignatures.get(node);
    if (existing && previous && signature.every((value, index) => Object.is(value, previous[index])))
      return existing;
    this.archiveRenderSignatures.set(node, signature);
    // Retire only this card's previous media bookkeeping before a data change.
    if (this.recoveredMedia)
      for (const figure of node.querySelectorAll('[data-rt-recovered-media]'))
        this.recoveredMedia.delete(figure);
    node.replaceChildren();
    node.dataset.rtArchiveFallback = 'true';
    node.dataset.rtNativeState = 'ready';
    node.removeAttribute('aria-busy');
    const listSnapshot = this.isOwnList(),
      isComment = post.kind === 'comment',
      native = make(isComment ? 'shreddit-profile-comment' : 'shreddit-post');
    const restrictedText =
        (post.over18 || post.spoiler) &&
        Boolean(post.archivedBody || post.body) &&
        !deletionNotice((post.archivedBody || post.body).trim()),
      snapshotText =
        !post.over18 &&
        !post.spoiler &&
        Boolean(post.archivedBody || post.body) &&
        !deletionNotice((post.archivedBody || post.body).trim()),
      body =
        snapshotText || restrictedText
          ? post.archivedBody || post.body
          : listSnapshot
            ? 'Open this item on Reddit to view its content.'
            : 'The archive has no original text for this item.';
    const date = make('faceplate-timeago');
    date.setAttribute('ts', new Date(post.created * 1000).toISOString());
    date.setAttribute('short', '');
    const archiveAuthor = () =>
      env.M.validateUsername(post.author)
        ? link(
            'u/' + post.author,
            '/user/' + encodeURIComponent(post.author) + '/',
            'font-semibold text-12 text-neutral-content-strong no-underline hover:underline'
          )
        : make('span', 'text-12 text-neutral-content-weak', post.author || '[deleted]');
    const profileName = /^u_([\w-]{1,20})$/i.exec(post.subreddit)?.[1],
      community = link(
        profileName ? 'u/' + profileName : 'r/' + post.subreddit,
        profileName
          ? '/user/' + profileName + '/'
          : '/r/' +
              encodeURIComponent(post.subreddit) +
              '/' +
              (this.context!.kind === 'archive' ? '?rt_view=archive' : ''),
        'font-semibold text-12 text-neutral-content-strong no-underline hover:underline'
      );
    community.classList.add('inline-flex', 'items-center', 'gap-xs');
    community.prepend(
      profileName ? this.profilePostAvatar(profileName) : this.communityAvatar(post.subreddit)
    );
    native.setAttribute('data-feed-element-id', post.fullname);
    if (!isComment && this.context!.kind === 'archive') {
      this.renderSubredditArchivePost(post, native, {
        date,
        media,
        body,
        snapshotText,
        thread: post.rtThread === true,
        viewType
      });
      node.append(native);
      return native;
    }
    if (isComment) {
      const desktop = !this.phoneLayout();
      native.className = 'w-full nd:visible rounded-4 my-2xs';
      native.setAttribute('comment-id', post.fullname);
      native.setAttribute('href', post.permalink);
      const inner = make('div', 'hover:bg-neutral-background-hover relative rounded-4'),
        padding = make('div', 'px-md py-sm'),
        credit = make('div', 'text-12 relative w-fit'),
        context = make('div', 'flex items-start rt-archive-comment-head');
      // Reddit's own header: the community name stays on one line and the post title wraps in the remaining width
      // (a shrinking name broke one letter per line on phones).
      const heading = make('h2', 'm-0 min-w-0');
      heading.append(
        link(
          post.title || 'View post',
          post.permalink,
          'text-neutral-content-strong font-normal hover:underline'
        )
      );
      community.classList.add('whitespace-nowrap', 'shrink-0');
      context.append(community, make('span', 'px-2xs shrink-0', ' • '), heading);
      const identity = make('div', 'text-neutral-content-weak inline-block ms-xl mt-2xs');
      const info = make('span');
      info.id = 'poster-info-' + post.fullname;
      info.dataset.rtReplyInfo = 'true';
      if (this.context!.kind === 'archive') {
        info.append(archiveAuthor(), document.createTextNode(' commented'));
      }
      identity.append(info, document.createTextNode(' '), date);
      credit.append(context, identity);
      const content = make('div', 'ms-[22px] mt-2xs ps-[10px] md'),
        text = make('div', 'md pt-xs pb-2xs break-words');
      text.append(
        snapshotText
          ? this.archivedText(body, post.archivedBodyHtml || post.bodyHtml, media)
          : restrictedText
            ? sensitive(
                this.archivedText(body, post.archivedBodyHtml || post.bodyHtml),
                post.over18 ? 'View NSFW content' : 'View spoiler',
                { media: false }
              )
            : make('p', '', body)
      );
      content.append(text);
      const actions = make('div', 'block ms-lg relative'),
        row = make('shreddit-comment-action-row', 'block');
      row.setAttribute('comment-id', post.fullname);
      row.setAttribute('score', String(post.score));
      row.setAttribute('permalink', post.permalink);
      row.setAttribute('telemetry-source', 'profile');
      row.setAttribute('vote-state', 'NONE');
      if (desktop) row.setAttribute('is-desktop-viewport', 'true');
      row.setAttribute('inert', '');
      row.setAttribute('aria-disabled', 'true');
      row.title = listSnapshot
        ? 'List snapshot · Open the item for current actions'
        : 'Archived values · Current actions unavailable';
      const reply = link(
        '',
        post.permalink,
        'button rpl-cab border-sm text-label-2 button-plain-weak inline-flex items-center px-sm py-xs'
      );
      reply.slot = 'comment-reply';
      reply.style.height = 'var(--size-button-sm-h)';
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [key, value] of Object.entries({
        rpl: '',
        'aria-hidden': 'true',
        fill: 'currentColor',
        height: '16',
        width: '16',
        viewBox: '0 0 20 20',
        'icon-name': 'comment'
      }))
        icon.setAttribute(key, value);
      const path = document.createElementNS(icon.namespaceURI, 'path');
      path.setAttribute(
        'd',
        'M10 1a9 9 0 00-9 9c0 1.947.79 3.58 1.935 4.957L.231 17.661A.784.784 0 00.785 19H10a9 9 0 009-9 9 9 0 00-9-9Zm0 16.2H6.162c-.994.004-1.907.053-3.045.144l-.076-.188a36.981 36.981 0 002.328-2.087l-1.05-1.263C3.297 12.576 2.8 11.331 2.8 10c0-3.97 3.23-7.2 7.2-7.2s7.2 3.23 7.2 7.2-3.23 7.2-7.2 7.2Z'
      );
      icon.append(path);
      const leading = make('span', 'flex text-body-1 me-2xs');
      leading.append(icon);
      reply.append(leading, make('span', 'rpl-cab--content', 'Reply'));
      const share = make('shreddit-comment-share-button');
      share.setAttribute('slot', 'comment-share');
      share.setAttribute('permalink', post.permalink);
      if (desktop) share.setAttribute('is-desktop-viewport', 'true');
      row.append(reply, share);
      actions.append(row);
      padding.append(credit, content, actions);
      inner.append(padding);
      native.append(inner);
    } else {
      native.className =
        'block relative cursor-pointer group bg-neutral-background focus-within:bg-neutral-background-hover hover:bg-neutral-background-hover xs:rounded-4 px-md py-2xs my-2xs nd:visible' +
        (viewType === 'compactView' ? ' rt-compact-view' : '');
      native.id = post.fullname;
      const linkUrl =
        post.isSelf === true ||
        !post.url ||
        /^https:\/\/(?:www\.|old\.|new\.)?reddit\.com\/(?:r\/[^/]+\/)?comments\//i.test(post.url)
          ? ''
          : post.url;
      const primaryHref = (media as RTMediaImageItem[]).find((m) => m?.url)?.url || linkUrl;
      for (const [key, value] of Object.entries({
        permalink: post.permalink,
        'view-context': 'ProfileFeed2',
        'view-type': viewType,
        'post-type': listSnapshot ? post.postType : post.postType || 'text',
        'post-title': post.title,
        author: post.author,
        'subreddit-name': post.subreddit,
        'subreddit-prefixed-name': profileName ? 'u_' + profileName : 'r/' + post.subreddit,
        score: post.score,
        'comment-count': post.comments,
        'created-timestamp': new Date(post.created * 1000).toISOString(),
        ...(primaryHref ? { 'content-href': primaryHref } : {})
      }))
        native.setAttribute(key, String(value));
      if (post.author === '[deleted]') native.setAttribute('is-author-deleted', '');
      const credit = make('span', 'flex justify-between text-12 min-h-[32px] mb-2xs -mt-2xs');
      credit.slot = 'credit-bar';
      const identity = make('span', 'flex items-center gap-xs');
      identity.append(community, document.createTextNode(' · '), date);
      if (this.context!.kind === 'archive') {
        identity.classList.add('flex-wrap');
        identity.append(document.createTextNode(' · '), archiveAuthor());
      }
      credit.append(identity);
      const title = link(
        post.title,
        post.permalink,
        'block text-neutral-content-strong m-0 visited:text-neutral-content-weak font-semibold text-16-scalable xs:text-18-scalable mb-2xs xs:mb-xs overflow-hidden'
      );
      title.slot = 'title';
      const content = make('div', 'md break-words');
      content.slot = 'text-body';
      const rawText = (post.archivedBody || post.body || '').trim();
      if (snapshotText) content.append(this.archivedText(body, post.archivedBodyHtml || post.bodyHtml));
      else if (restrictedText)
        content.append(
          sensitive(
            this.archivedText(body, post.archivedBodyHtml || post.bodyHtml),
            post.over18 ? 'View NSFW content' : 'View spoiler',
            { media: false }
          )
        );
      else if (!media.length && linkUrl) {
        // Link posts show their destination, as Reddit's own cards do, not a missing-text note.
        let host = '';
        try {
          host = new URL(linkUrl).hostname.replace(/^www\./, '');
        } catch {}
        const out = link(post.domain || host || linkUrl, linkUrl, 'rt-archive-link text-12 hover:underline');
        out.target = '_blank';
        out.rel = 'noopener noreferrer';
        content.append(out);
      } else if (!media.length && (listSnapshot || (rawText && deletionNotice(rawText))))
        content.append(make('p', '', body));
      const flairNode = this.renderFlairPill(post);
      if (media.length && !post.over18 && !post.spoiler) {
        const grid = make('div', 'grid grid-cols-[1fr_min-content] grid-rows-[auto_auto_auto] gap-x-2xs'),
          header = make('div', 'col-start-1 col-end-3 row-start-1 row-end-2'),
          copy = make('div', 'col-start-1 col-end-2 row-start-2 row-end-3 overflow-hidden'),
          preview = make('div', 'col-start-2 col-end-3 row-start-2 row-end-3');
        header.append(credit);
        copy.append(title, ...(flairNode ? [flairNode] : []), content);
        grid.append(header, copy, preview);
        native.setAttribute('post-type', 'link');
        native.append(grid);
        this.recoverImage({ ...post, media }, native);
      } else native.append(credit, title, ...(flairNode ? [flairNode] : []), content);
      // Keep the card inert until the native action bar is isolated. This
      // avoids even a frame of actionable voting on unverified snapshots.
      native.setAttribute('inert', '');
      const disable = () => {
        const bar = native.shadowRoot?.querySelector<HTMLElement>('rpl-action-bar');
        if (!bar) return false;
        bar.setAttribute('inert', '');
        bar.setAttribute('aria-disabled', 'true');
        bar.title = listSnapshot
          ? 'List snapshot · Open the item for current actions'
          : 'Archived values · Current actions unavailable';
        native.removeAttribute('inert');
        return true;
      };
      if (this.context!.kind === 'archive') native.removeAttribute('inert');
      else if (!listSnapshot && !disable())
        requestAnimationFrame(() => {
          if (!disable()) requestAnimationFrame(disable);
        });
    }
    node.append(native);
    return native;
  }
};
