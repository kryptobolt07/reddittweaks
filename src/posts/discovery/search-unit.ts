import type { Discovery } from './controller';
import type { CardNode, DiscoveryPost } from './types';
import { env } from './env';
import { searchProofs } from './constants';
import { clipFade, itemKey, link, make, sensitive } from './dom-helpers';
import { defaultAvatar, redditIcon } from './icons';

export const searchUnitMethods = {
  // Search pages show results as Reddit's own search rows (copied from its profile search page):
  // community · time, title, votes · comments and a thumbnail for posts; the post title, a grey comment
  // box and Go To Thread for comments. Every source (Reddit search, archive, own lists) uses the same row.
  searchUnit(this: Discovery, post: DiscoveryPost) {
    const wrap = make('div', 'rt-search-unit');
    wrap.dataset.rtSearchUnit = post.kind === 'comment' ? 'comment' : 'post';
    // Plain text: Reddit's faceplate-number would add its own copy of the number.
    const count = (n: number | undefined, one: string, many: string) =>
      make(
        'span',
        '',
        new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(
          Number(n) || 0
        ) +
          ' ' +
          (Number(n) === 1 ? one : many)
      );
    const dot = () => make('span', 'mx-2xs', '·');
    const time = (ts: number, format?: string) => {
      const t = make('faceplate-timeago');
      t.setAttribute('ts', new Date(ts * 1000).toISOString());
      if (format) t.setAttribute('format', format);
      else t.setAttribute('short', '');
      this.timeFallback(t, ts);
      return t;
    };
    const profileName = /^u_([\w-]{1,20})$/i.exec(post.subreddit || '')?.[1],
      communityHref = profileName
        ? '/user/' + profileName + '/'
        : '/r/' + encodeURIComponent(post.subreddit) + '/',
      communityLabel = profileName ? 'u/' + profileName : 'r/' + post.subreddit;
    const icon = () => {
      const outer = make('span', 'inline-flex items-center justify-center w-lg h-lg relative me-xs');
      outer.setAttribute('avatar', '');
      const inner = make('span', 'inline-block rounded-full relative h-full w-full overflow-hidden');
      outer.append(inner);
      if (profileName) {
        inner.append(this.profilePostAvatar(profileName));
        return outer;
      }
      const url = post.subredditIcon || this.communityAvatarUrl(post.subreddit || '');
      const show = (src: string) => {
        const img = make('img', 'mb-0 w-full h-full rounded-full');
        if (post.subredditColor && src === post.subredditIcon) img.style.background = post.subredditColor;
        img.src = src;
        img.alt = '';
        img.width = 24;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        inner.replaceChildren(img);
      };
      if (url) show(url);
      else {
        inner.append(this.communityAvatar(post.subreddit || ''));
        globalThis.RTCommunityIcons?.get?.(post.subreddit)?.then?.(
          (src) => {
            if (src && env.M.avatarUrl(src)) show(src);
          },
          () => {}
        );
      }
      return outer;
    };
    const tags = () => {
      const out: Node[] = [];
      if (post.over18) {
        const tag = make('span', 'rt-search-tag inline-flex items-center gap-2xs font-semibold');
        tag.style.color = 'var(--color-tags-nsfw-content,#b2007f)';
        tag.append(redditIcon('nsfw', 12), document.createTextNode('NSFW'));
        out.push(dot(), tag);
      }
      if (post.spoiler) {
        const tag = make('span', 'rt-search-tag font-semibold', 'Spoiler');
        out.push(dot(), tag);
      }
      if (post.removal && post.removal.state !== 'visible') {
        out.push(dot(), this.removalPill(post.removal));
      }
      // Archive results and Reddit status say where a result came from, as small cues after the time.
      if (post.source === 'arctic-shift' || ['deleted', 'removed'].includes(post.status)) {
        const cue = this.indicator(post);
        cue.classList.add('ms-xs');
        cue.dataset.rtRowSource = post.status || 'unknown';
        out.push(cue);
      }
      return out;
    };
    const thumbUrl =
      post.kind === 'comment'
        ? ''
        : (post.media || []).map((item) => (item.kind === 'video' ? item.poster : item.url)).find(Boolean) ||
          env.M.mediaUrl(post.thumbnail || '');
    if (post.kind !== 'comment') {
      const row = make(
        'div',
        'flex justify-between items-center hover:bg-neutral-background-hover xs:rounded-4 relative p-md my-2xs'
      );
      row.dataset.testid = 'search-post-unit';
      const h2 = make('h2', 'm-0'),
        cover = link('', post.permalink, 'absolute inset-0');
      cover.dataset.testid = 'post-title';
      cover.setAttribute('aria-label', post.title || 'Post');
      h2.append(cover);
      const body = make(
        'div',
        'w-full flex flex-col items-start min-w-0' + (thumbUrl ? ' pe-md overflow-hidden' : '')
      );
      body.dataset.testid = 'sdui-post-unit';
      const credit = make(
          'div',
          'post-credit-row flex items-center mb-xs relative overflow-hidden whitespace-nowrap w-auto max-w-full'
        ),
        meta = make('span', 'flex items-center text-neutral-content-weak text-12 overflow-hidden');
      const community = link(
        '',
        communityHref + (this.context?.kind === 'archive' && !profileName ? '?rt_view=archive' : ''),
        'flex items-center text-neutral-content-weak font-semibold relative'
      );
      const shrink = make('span', 'flex shrink-0 items-center');
      shrink.append(icon());
      community.append(shrink, make('span', 'truncate', communityLabel));
      meta.append(community, dot(), time(post.created, 'narrow'), ...tags());
      const creditWrap = make('div');
      credit.append(meta);
      creditWrap.append(credit);
      const title = link(
        post.title || '[untitled]',
        post.permalink,
        'xs:text-18 text-neutral-content-strong no-underline hover:no-underline visited:text-neutral-content-weak text-ellipsis mb-xs line-clamp-3 font-semibold text-16 relative'
      );
      title.dataset.testid = 'post-title-text';
      const counter = make('div', 'text-neutral-content-weak text-12');
      counter.dataset.testid = 'search-counter-row';
      counter.append(count(post.score, 'vote', 'votes'), dot(), count(post.comments, 'comment', 'comments'));
      body.append(creditWrap, title);
      if (!post.factsUnknown) body.append(counter);
      row.append(h2, body);
      if (thumbUrl) {
        const a = link('', post.permalink, 'relative');
        a.setAttribute('aria-label', (post.title || 'Post') + ' thumbnail image');
        const box = make('div', 'relative inline-block'),
          clip = make('div', 'rounded-2 overflow-hidden'),
          img = make('img', 'block rounded-2 object-cover h-[60px] w-[80px] xs:h-[90px] xs:w-[120px]');
        img.src = thumbUrl;
        img.alt = post.title || '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.dataset.testid = 'search_post_thumbnail';
        if (post.over18 || post.spoiler) img.style.filter = 'blur(12px)';
        clip.append(img);
        box.append(clip);
        a.append(box);
        row.append(a);
      }
      wrap.append(row);
    } else {
      const postHref = post.permalink.replace(/\/comment\/[a-z0-9]+\/?$|\/[a-z0-9]+\/?$/i, '/');
      const row = make(
        'div',
        'flex justify-between items-center p-md hover:bg-neutral-background-hover xs:rounded-4 my-2xs relative'
      );
      row.dataset.testid = 'search-sdui-comment-unit';
      const cover = link('', postHref, 'absolute inset-0');
      cover.setAttribute('aria-label', post.title || 'Post');
      const col = make('div', 'w-full flex justify-center flex-col items-start');
      const head = make('div', 'text-neutral-content-weak text-12 flex items-center mb-xs relative'),
        community = link(
          '',
          communityHref,
          'flex items-center text-neutral-content-weak font-semibold hover:underline'
        );
      community.append(icon(), document.createTextNode(communityLabel));
      head.append(community, ...tags());
      const title = make(
        'h2',
        'm-0 text-16 line-clamp-3 text-ellipsis text-neutral-content font-semibold mb-xs',
        post.title || ''
      );
      const box = make('div', 'bg-neutral-background-weak rounded-4 relative w-100 group mb-xs');
      box.dataset.testid = 'search-comment-content';
      box.style.width = '100%';
      const pad = make('div', 'p-md relative'),
        who = make('div', 'text-neutral-content-weak text-12 flex items-center relative');
      const valid = env.M.validateUsername(post.author),
        author = valid
          ? link(
              '',
              '/user/' + encodeURIComponent(post.author) + '/',
              'text-neutral-content-strong text-12 hover:underline flex items-center relative group-hover:z-1'
            )
          : make('span', 'text-neutral-content-strong text-12 flex items-center relative');
      const avatar = make('span', 'inline-flex items-center justify-center w-lg h-lg relative me-xs');
      avatar.setAttribute('avatar', ''); // The profile's own comments use its picture (or the snoo-back when the account is gone); others get Reddit's default.
      // Reddit's u/ pill in the header search carries the profile's headshot, as Reddit's own rows use.
      const self = valid && post.author.toLowerCase() === String(this.context?.username || '').toLowerCase(),
        own =
          self && !this.accountState
            ? env.M.avatarUrl(
                document
                  .querySelector('reddit-search-large')
                  ?.shadowRoot?.querySelector('#search-input-remove-filter image,#search-input-chip image')
                  ?.getAttribute('href') || ''
              )
            : '';
      if (own) {
        const img = make('img', 'rounded-full w-full h-full object-cover');
        img.style.background = 'var(--color-avatar-gradient)';
        img.src = own;
        img.alt = '';
        avatar.append(img);
      } else
        avatar.append(defaultAvatar(valid && !(self && this.accountState) ? post.author : '[deleted]', 24));
      author.append(avatar, document.createTextNode(post.author || '[deleted]'));
      who.append(author, dot(), time(post.created, 'narrow'));
      const commentLink = link('', post.permalink, 'absolute inset-0');
      commentLink.setAttribute('aria-label', 'Comment by ' + (post.author || '[deleted]'));
      const text = (post.archivedBody || post.body || '').trim(),
        content = make(
          'div',
          'relative max-h-[260px] overflow-hidden text-ellipsis text-neutral-content-strong [--emote-size:20px] text-14'
        );
      // Plain text: clicks go through to the comment link underneath (the text block otherwise stacks above it).
      content.style.pointerEvents = 'none';
      for (const para of (text || '[deleted]').split(/\n{2,}/).slice(0, 8))
        content.append(make('p', 'my-xs', para.replace(/\s+/g, ' ').trim()));
      const shown =
        post.over18 || post.spoiler
          ? sensitive(content, post.over18 ? 'View NSFW content' : 'View spoiler', { media: false })
          : content;
      const fade = make('div', 'h-[21px] mt-[-21px] bg-gradient-to-t isolate pointer-events-none relative');
      fade.style.backgroundImage = 'linear-gradient(to top,var(--color-neutral-background-weak),transparent)';
      fade.dataset.rtCommentFade = 'true';
      fade.hidden = true;
      const votes = make('p', 'text-neutral-content-weak text-12 m-0 relative');
      votes.append(count(post.score, 'vote', 'votes'));
      pad.append(who, commentLink, shown, fade, ...(post.factsUnknown ? [] : [votes]));
      box.append(pad);
      requestAnimationFrame?.(() => clipFade(content, fade));
      const thread = link(
        'Go To Thread',
        postHref,
        'text-12 font-semibold no-underline text-primary-plain mb-xs relative hover:underline'
      );
      col.append(head, title, box, thread);
      if (Number.isFinite(post.postScore) && Number.isFinite(post.postComments)) {
        const counter = make('div', 'text-neutral-content-weak text-12');
        counter.dataset.testid = 'search-counter-row';
        counter.append(
          count(post.postScore, 'vote', 'votes'),
          dot(),
          count(post.postComments, 'comment', 'comments')
        );
        col.append(counter);
      }
      row.append(cover, col);
      wrap.append(row);
    }
    wrap.append(
      make('hr', 'list-divider-line border-0 border-b-sm border-solid border-b-neutral-border-weak xs:mx-md')
    );
    return wrap;
  },

  // A native card supplies status and facts for the filters Reddit's search cannot apply.
  needsTypeProof(this: Discovery, post: DiscoveryPost | null | undefined) {
    if (!post || this.isOwnList()) return false;
    if (post.source === 'arctic-shift') return true;
    return (
      (post.kind !== 'comment' && (this.rtFilters?.types?.length! > 0 || this.context?.type === 'media')) ||
      Boolean(this.searchReddit?.residual)
    );
  },

  showSearchUnit(this: Discovery, post: DiscoveryPost, node: HTMLElement) {
    const native = node.querySelector('shreddit-post,shreddit-profile-comment');
    if (native) searchProofs.set(node, env.M.searchNativeFacts(native));
    const status =
      native || searchProofs.has(node)
        ? this.verifiedStatus(post, native)
        : this.postStatuses?.get(post.fullname);
    node.replaceChildren(this.searchUnit(status ? { ...post, status } : post));
    node.dataset.rtNativeState = 'ready';
    node.dataset.rtSearchRow = 'true';
    node.removeAttribute('aria-busy');
  },

  card(this: Discovery, post: DiscoveryPost, { staged = false }: { staged?: boolean } = {}): CardNode {
    const card: CardNode = make('div', 'rt-native-card');
    card.id = 'rt-native-' + crypto.randomUUID();
    card.dataset.rtUi = 'activity-item';
    card.dataset.postId = post.id;
    card.dataset.fullname = post.fullname;
    card.dataset.rtNativeFullname = post.fullname;
    card.dataset.rtNativeState = 'idle';
    card.dataset.key = itemKey(post);
    card.hidden = post.visible!;
    card.setAttribute('aria-busy', 'true');
    if (!staged) card.append(this.placeholder());
    return card;
  },

  // Reddit's search-result skeleton (its next-page placeholder, copied from the live page): a title line, a body
  // block with a thumbnail, three meta pills and the list divider.
  searchSkeleton(this: Discovery) {
    const article = make('div', 'rt-search-skeleton');
    article.setAttribute('role', 'article');
    article.setAttribute('aria-hidden', 'true');
    const shim = (cls: string) => make('div', 'shimmer-placeholder bg-shimmer rounded-2 ' + cls),
      body = make('div', 'flex flex-col p-md');
    const top = make('div', 'flex items-center mb-xs');
    top.append(shim('h-[21px] w-[112px] me-2xs'), shim('h-[21px] w-[90px]'));
    const mid = make('div', 'flex items-center justify-between mb-xs');
    mid.append(shim('h-[60px] xs:h-[90px] flex-1 me-md'), shim('h-[60px] w-[80px] xs:h-[90px] xs:w-[120px]'));
    const meta = make('div', 'flex items-center');
    meta.append(shim('h-md w-[70px] me-2xs'), shim('h-md w-[70px] me-2xs'), shim('h-md w-[70px] me-2xs'));
    body.append(top, mid, meta);
    article.append(
      body,
      make('hr', 'list-divider-line border-0 border-b-sm border-solid border-b-neutral-border-weak xs:mx-md')
    );
    return article;
  },

  placeholder(this: Discovery) {
    if (this.isSearch?.()) return this.searchSkeleton();
    // Cards use quiet native shimmer rows. The animated Snoo belongs to the
    // feed, never repeated for every pending item.
    const placeholder = make('div', 'rt-native-placeholder');
    placeholder.setAttribute('aria-hidden', 'true');
    const avatar = make('faceplate-shimmer', 'h-lg w-lg rounded-full shrink-0'),
      lines = make('div', 'grow');
    avatar.setAttribute('shape', 'circle');
    lines.append(
      make('faceplate-shimmer', 'block rounded-2 h-md w-[200px] max-w-full'),
      make('faceplate-shimmer', 'block rounded-2 h-xs w-[160px] max-w-full mt-2xs')
    );
    placeholder.append(avatar, lines);
    return placeholder;
  }
};
