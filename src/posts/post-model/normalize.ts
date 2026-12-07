import { noticeStatus } from './dom-status';
import { bodyMedia, normalizeMedia, postTypeOf } from './media';
import type { PostInput, PostOptions, RedditMedia } from './types';
import {
  avatarUrl,
  flairTone,
  hexColor,
  idOf,
  redditAssetUrl,
  retrievedAt,
  safeUrl,
  str,
  validateCommentId,
  validateId,
  validateUsername
} from './validators';

export function normalizeFlairRichtext(list: unknown): RTFlairRichtextItem[] | null {
  if (!Array.isArray(list)) return null;
  const out: RTFlairRichtextItem[] = [];
  for (const entry of list.slice(0, 20)) {
    if (entry?.e === 'text') {
      const t = str(entry.t, 200);
      if (t) out.push({ e: 'text', t });
    } else if (entry?.e === 'emoji') {
      const u = redditAssetUrl(entry.u);
      if (u) out.push({ e: 'emoji', u });
    }
  }
  return out.length ? out : null;
}
export function normalizeCrosspost(raw: PostInput | null | undefined): RTCrosspost | null {
  raw = raw?.data || raw;
  if (!raw || typeof raw !== 'object') return null;
  const id = idOf(raw.id || raw.name || raw.fullname),
    author = str(raw.author, 20),
    created = Number(raw.created_utc ?? raw.created);
  if (
    !id ||
    !(validateUsername(author) || author === '[deleted]') ||
    !Number.isFinite(created) ||
    created <= 0 ||
    created > 32503680000
  )
    return null;
  const score = Number(raw.score),
    comments = Number(raw.num_comments ?? raw.numComments ?? raw.comments);
  return {
    id,
    subreddit: str(raw.subreddit, 100),
    author,
    title: str(raw.title, 1000),
    permalink: safeUrl(raw.permalink, true) || 'https://www.reddit.com/comments/' + id + '/',
    created: Math.floor(created),
    score: Number.isFinite(score) ? Math.max(-1e9, Math.min(1e9, score)) : 0,
    numComments: Number.isFinite(comments) ? Math.max(0, Math.min(1e9, Math.floor(comments))) : 0,
    media: normalizeMedia(raw)
  };
}
export function normalizePoll(raw: Record<string, unknown> | null | undefined): RTPoll | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.options)) return null;
  const options = [];
  for (const opt of raw.options.slice(0, 20)) {
    const text = str(opt?.text, 300).trim();
    if (!text) continue;
    const rawVotes = opt?.vote_count ?? opt?.votes,
      n = Number(rawVotes);
    const votes =
      rawVotes != null && rawVotes !== '' && Number.isFinite(n) && n >= 0
        ? Math.min(1e9, Math.floor(n))
        : null;
    options.push({ text, votes });
  }
  if (!options.length) return null;
  const rawTotal = raw.total_vote_count ?? raw.totalVotes,
    totalNum = Number(rawTotal);
  const totalVotes =
    rawTotal != null && rawTotal !== '' && Number.isFinite(totalNum) && totalNum >= 0
      ? Math.min(1e9, Math.floor(totalNum))
      : 0;
  let closed = false;
  if (typeof raw.closed === 'boolean') closed = raw.closed;
  else {
    const end = Number(raw.voting_end_timestamp);
    if (Number.isFinite(end) && end > 0) closed = (end < 1e12 ? end * 1000 : end) <= Date.now();
  }
  return { options, totalVotes, closed };
}
export function normalizeOembed(raw: Record<string, unknown> | null | undefined): RTOembed | null {
  if (!raw || typeof raw !== 'object') return null;
  const provider = str(raw.provider_name ?? raw.provider, 100).trim();
  const title = str(raw.title, 300).trim();
  const thumbnail = redditAssetUrl(raw.thumbnail_url ?? raw.thumbnail);
  return provider || title || thumbnail ? { provider, title, thumbnail } : null;
}
export function snapshotStatus(raw: PostInput, body: string): RTNormalizedPost['status'] {
  if (body === '[deleted]' || raw.removed_by_category === 'deleted' || raw.status === 'deleted')
    return 'deleted';
  if (body === '[removed]' || raw.removed_by_category || raw.status === 'removed') return 'removed';
  return raw.status === 'unknown' ? 'unknown' : 'available';
}
export function normalizePost(
  raw: PostInput | null | undefined,
  { source = 'reddit' }: PostOptions = {}
): RTNormalizedPost | null {
  raw = raw?.data || raw;
  if (!raw || typeof raw !== 'object' || !['reddit', 'arctic-shift'].includes(source)) return null;
  const id = idOf(raw.id || raw.name || raw.fullname),
    author = str(raw.author, 20),
    created = Number(raw.created_utc ?? raw.created);
  if (
    !id ||
    !(validateUsername(author) || author === '[deleted]') ||
    !Number.isFinite(created) ||
    created <= 0 ||
    created > 32503680000
  )
    return null;
  const body = str(raw.selftext ?? raw.body, 40000),
    status = snapshotStatus(raw, body);
  const result: RTNormalizedPost = {
    id,
    fullname: 't3_' + id,
    author,
    subreddit: str(raw.subreddit, 100),
    title: str(raw.title, 1000),
    body,
    created: Math.floor(created),
    permalink: safeUrl(raw.permalink, true) || 'https://www.reddit.com/comments/' + id + '/',
    url: safeUrl(raw.url),
    thumbnail: safeUrl(raw.thumbnail),
    media: normalizeMedia(raw),
    over18: raw.over_18 === true || raw.over18 === true,
    spoiler: raw.spoiler === true,
    score: Number.isFinite(Number(raw.score)) ? Math.max(-1e9, Math.min(1e9, Number(raw.score))) : 0,
    comments: Number.isFinite(Number(raw.num_comments ?? raw.comments))
      ? Math.max(0, Math.min(1e9, Math.floor(Number(raw.num_comments ?? raw.comments))))
      : 0,
    status: source === 'arctic-shift' ? 'unknown' : status,
    source,
    bodySource: source,
    postType: postTypeOf(raw)
  };
  // Retain public search metadata across page-world and archive normalization.
  result.flair = str(raw.link_flair_text ?? raw.flair, 1000);
  const flairBg = hexColor(raw.link_flair_background_color ?? raw.flairBg);
  if (flairBg) result.flairBg = flairBg;
  const flairTextColor = flairTone(raw.link_flair_text_color ?? raw.flairTextColor);
  if (flairTextColor) result.flairTextColor = flairTextColor;
  const flairRichtext = normalizeFlairRichtext(raw.link_flair_richtext ?? raw.flairRichtext);
  if (flairRichtext) result.flairRichtext = flairRichtext;
  if (raw.stickied === true) result.stickied = true;
  if (raw.locked === true) result.locked = true;
  if (raw.distinguished === 'moderator' || raw.distinguished === 'admin')
    result.distinguished = raw.distinguished;
  const crosspost = normalizeCrosspost(
    (Array.isArray(raw.crosspost_parent_list) ? raw.crosspost_parent_list[0] : raw.crosspost) as
      | PostInput
      | undefined
  );
  if (crosspost) result.crosspost = crosspost;
  const poll = normalizePoll((raw.poll_data ?? raw.poll) as Record<string, unknown> | undefined);
  if (poll) result.poll = poll;
  const oembed = normalizeOembed(
    raw.secure_media?.oembed ??
      (raw.media as RedditMedia | undefined)?.oembed ??
      (raw.oembed as Record<string, unknown> | undefined)
  );
  if (oembed) result.oembed = oembed;
  result.domain = str(raw.domain, 255);
  // Search-row facts: the community icon (Reddit's image hosts only) and, for comments, the parent post's counts.
  const icon = avatarUrl(raw.subredditIcon);
  if (icon && /(?:^|\.)(?:redditmedia\.com|redditstatic\.com|redd\.it)$/.test(new URL(icon).hostname))
    result.subredditIcon = icon;
  if (typeof raw.subredditColor === 'string' && /^#[0-9a-f]{6}$/i.test(raw.subredditColor))
    result.subredditColor = raw.subredditColor;
  for (const key of ['postScore', 'postComments'] as const) {
    const n = Number(raw[key]);
    if (raw[key] != null && raw[key] !== '' && Number.isFinite(n))
      result[key] = Math.max(-1e9, Math.min(1e9, Math.floor(n)));
  }
  const inline = bodyMedia(raw, body);
  if (inline.length) result.bodyMedia = inline;
  if (typeof (raw.is_self ?? raw.isSelf) === 'boolean')
    result.isSelf = (raw.is_self ?? raw.isSelf) as boolean;
  if (source === 'arctic-shift') {
    result.archiveStatus = ['available', 'deleted', 'removed', 'unknown'].includes(
      raw.archiveStatus as string
    )
      ? (raw.archiveStatus as RTNormalizedPost['archiveStatus'])
      : status;
    // Who removed it, at Arctic Shift's first capture or its later re-check, and whether the author deleted it later.
    const removedBy = (value: unknown): RTNormalizedPost['archiveRemovedBy'] =>
        ['moderator', 'reddit', 'automod_filtered'].includes(value as string)
          ? (value as RTNormalizedPost['archiveRemovedBy'])
          : '',
      meta = raw._meta && typeof raw._meta === 'object' ? raw._meta : {};
    // Reddit also retitles a removed post "[ Removed by moderator ]", which the archive's re-check can record.
    const retitled =
      /^\[\s*Removed by (moderator|Reddit)s?\s*\]$/i
        .exec(String(meta.edited_title || '').trim())?.[1]
        ?.toLowerCase() || '';
    result.archiveRemovedBy =
      removedBy(raw.archiveRemovedBy) ||
      removedBy(meta.removal_type) ||
      removedBy(raw.removed_by_category) ||
      removedBy(retitled);
    result.archiveDeletedLater =
      raw.archiveDeletedLater === true || meta.was_deleted_later === true || meta.removal_type === 'deleted';
    const retrieved = retrievedAt(raw.retrieved_on ?? raw.retrieved);
    if (retrieved) result.retrieved = retrieved;
    // Server-rendered markdown from the archive. Untrusted: pages must sanitize before display.
    const html = str(raw.bodyHtml ?? raw.selftext_html ?? raw.body_html, 120000);
    if (html) result.bodyHtml = html;
  }
  return result;
}
export function normalizeComment(
  raw: PostInput | null | undefined,
  { source = 'reddit' }: PostOptions = {}
): RTNormalizedComment | null {
  raw = raw?.data || raw;
  if (!raw || typeof raw !== 'object' || !['reddit', 'arctic-shift'].includes(source)) return null;
  const input = raw.id || raw.name || raw.fullname;
  if (!validateCommentId(input)) return null;
  const id = input.toLowerCase().replace(/^t1_/, ''),
    linkId = idOf(raw.link_id || raw.linkId);
  const base = normalizePost({ ...raw, id: 'comment', selftext: raw.body, permalink: undefined }, { source });
  if (!base || !linkId) return null;
  // Comment image metadata is independent of post galleries. Only accept
  // entries referenced by the body, and validate their Reddit-hosted source.
  if (!base.media.length) base.media = bodyMedia(raw, raw.body);
  const parent = str(raw.parent_id ?? raw.parentId, 40).toLowerCase();
  let parentId = '';
  if (/^t1_[a-z0-9]{1,32}$/.test(parent) || /^t3_[a-z0-9]{1,10}$/.test(parent)) parentId = parent;
  else if (/^[a-z0-9]{1,32}$/.test(parent)) parentId = (parent === linkId ? 't3_' : 't1_') + parent;
  else if (Object.hasOwn(raw, 'parent_id') && (raw.parent_id == null || raw.parent_id === ''))
    parentId = 't3_' + linkId;
  delete base.postType;
  delete base.flairBg;
  delete base.flairTextColor;
  delete base.flairRichtext;
  delete base.crosspost;
  delete base.poll;
  delete base.oembed;
  const extra: Partial<RTNormalizedComment> = {};
  if (raw.is_submitter === true || raw.isSubmitter === true) extra.isSubmitter = true;
  if (raw.edited === true) extra.edited = true;
  else if (
    typeof raw.edited === 'number' &&
    Number.isFinite(raw.edited) &&
    raw.edited > 0 &&
    raw.edited <= 32503680000
  )
    extra.edited = Math.floor(raw.edited);
  const authorFlair = str(raw.author_flair_text ?? raw.authorFlair, 200).trim();
  if (authorFlair) extra.authorFlair = authorFlair;
  const authorFlairBg = hexColor(raw.author_flair_background_color ?? raw.authorFlairBg);
  if (authorFlairBg) extra.authorFlairBg = authorFlairBg;
  const authorFlairTextColor = flairTone(raw.author_flair_text_color ?? raw.authorFlairTextColor);
  if (authorFlairTextColor) extra.authorFlairTextColor = authorFlairTextColor;
  return {
    ...base,
    ...extra,
    kind: 'comment',
    id,
    fullname: 't1_' + id,
    linkId,
    title: str(raw.link_title ?? raw.title, 1000),
    permalink:
      safeUrl(raw.permalink, true) || 'https://www.reddit.com/comments/' + linkId + '/comment/' + id + '/',
    parentId
  };
}
// Minimal parent-post facts for comment titles and restriction flags. Only the requested ID set is trusted by callers.
export function normalizeLinkInfo(raw: PostInput | null | undefined): RTLinkInfo | null {
  raw = raw?.data || raw;
  if (!raw || typeof raw !== 'object' || !validateId(raw.id)) return null;
  return {
    id: idOf(raw.id),
    title: str(raw.title, 1000),
    subreddit: str(raw.subreddit, 100),
    over18: raw.over_18 === true || raw.over18 === true,
    spoiler: raw.spoiler === true
  };
}
export const normalizeItem = (raw?: PostInput | null, options?: PostOptions) =>
  raw?.kind === 'comment' || /^t1_/i.test((raw?.name || raw?.fullname || raw?.id || '') as string)
    ? normalizeComment(raw, options)
    : normalizePost(raw, options);
export function mergePosts(
  livePosts: readonly PostInput[],
  archivePosts: readonly PostInput[],
  {
    username,
    visibleIds = [],
    sort = 'new',
    range = 'all',
    now = Date.now() / 1000
  }: {
    username?: string;
    visibleIds?: Iterable<string>;
    sort?: string;
    range?: string;
    now?: number;
  } = {}
): Array<RTNormalizedPost | RTNormalizedComment> {
  if (!validateUsername(username)) return [];
  const same = (post: RTNormalizedPost) => post.author.toLowerCase() === username.toLowerCase();
  const visible = new Set(Array.from(visibleIds, (value) => String(value).toLowerCase())),
    posts = new Map<string, RTNormalizedPost | RTNormalizedComment>(),
    rank = new Map<string, number>();
  for (const raw of Array.isArray(archivePosts) ? archivePosts : []) {
    const post = normalizeItem(raw, { source: 'arctic-shift' });
    if (post && same(post)) posts.set(post.fullname, { ...post, archiveAvailable: true });
  }
  for (const raw of Array.isArray(livePosts) ? livePosts : []) {
    const post = normalizeItem(raw, { source: 'reddit' });
    if (!post) continue;
    if (!rank.has(post.fullname)) rank.set(post.fullname, rank.size);
    const archived = posts.get(post.fullname);
    if (!same(post) && !(post.author === '[deleted]' && archived)) continue;
    const merged: RTNormalizedPost | RTNormalizedComment = {
      ...post,
      over18: post.over18 || archived?.over18 === true,
      spoiler: post.spoiler || archived?.spoiler === true,
      archiveAvailable: Boolean(archived)
    };
    if (
      archived &&
      ['deleted', 'removed'].includes(post.status) &&
      archived.body &&
      !noticeStatus(archived.body)
    ) {
      merged.archivedBody = archived.body;
      merged.archivedBodySource = 'arctic-shift';
      merged.archiveAuthor = archived.author;
      if (archived.bodyHtml) merged.archivedBodyHtml = archived.bodyHtml;
    }
    posts.set(post.fullname, merged);
  }
  const duration = (
      { hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 } as Record<string, number>
    )[range],
    cutoff = sort === 'top' && duration ? now - duration : -Infinity;
  return [...posts.values()]
    .filter((post) => post.created >= cutoff)
    .map((post) => ({
      ...post,
      visible: visible.has(post.fullname) || (post.kind !== 'comment' && visible.has(post.id)),
      outsideVisibleFeed: !visible.has(post.fullname) && !(post.kind !== 'comment' && visible.has(post.id))
    }))
    .sort(
      (a, b) =>
        (sort === 'top'
          ? b.score - a.score
          : sort === 'comments'
            ? (b.comments || 0) - (a.comments || 0)
            : sort === 'hot' || sort === 'relevance'
              ? (rank.get(a.fullname) ?? Infinity) - (rank.get(b.fullname) ?? Infinity)
              : 0) ||
        b.created - a.created ||
        a.fullname.localeCompare(b.fullname)
    );
}
