import type { SearchItem } from './types';

// One record shape for search predicates, whether backed by API/archive data
// or a native card. Comment parent titles must never become comment body text.
export function searchNativeFacts(native: Element) {
  const attr = (...names: string[]) => {
    for (const name of names) {
      const value = native.getAttribute(name);
      if (value != null) return value;
    }
    return undefined;
  };
  const flag = (...names: string[]) => {
    const value = attr(...names);
    return value == null ? undefined : !['false', 'no', '0'].includes(value.toLowerCase());
  };
  const comment = native.matches('shreddit-profile-comment'),
    type = globalThis.RTFeedFilters?.inferType(native);
  return {
    comment,
    type,
    title: comment ? '' : attr('post-title') || native.querySelector('[slot="title"]')?.textContent,
    body: native.querySelector('[slot="text-body"],[slot="comment-body"],[id$="-post-rtjson-content"],.md')
      ?.textContent,
    author: attr('author'),
    subreddit: attr('subreddit-name', 'subreddit-prefixed-name'),
    url: attr('content-href', 'url'),
    domain: attr('domain'),
    flair: native.querySelector('[slot="post-flair"],.linkflairlabel')?.textContent,
    isSelf:
      flag('is-self') ??
      (['text', 'textmedia'].includes(type!)
        ? true
        : ['link', 'image', 'gif', 'video', 'gallery', 'embed'].includes(type!)
          ? false
          : undefined),
    nsfw: flag('nsfw', 'is-nsfw'),
    spoiler: flag('spoiler', 'is-spoiler'),
    created: attr('created-timestamp')
  };
}
export function searchRecord(item: SearchItem = {}, native: Element | RTSearchNativeFacts | null = null) {
  if (item?.nodeType === 1) {
    native = item as Element;
    item = {};
  }
  const facts =
      (native as Element | null)?.nodeType === 1
        ? searchNativeFacts(native as Element)
        : (native as RTSearchNativeFacts | null),
    comment = item.kind === 'comment' || facts?.comment;
  const url = item.url || facts?.url,
    type = facts?.type || globalThis.RTFeedFilters?.inferType(item) || item.postType;
  let domain = item.domain || facts?.domain;
  if (!domain && url)
    try {
      domain = new URL(url).hostname;
    } catch {}
  return {
    title: comment ? '' : item.title || facts?.title,
    body: item.body || item.selftext || facts?.body || '',
    author: item.author || facts?.author,
    subreddit: item.subreddit || facts?.subreddit,
    url,
    domain,
    flair: item.flair || item.link_flair_text || facts?.flair,
    isSelf: item.isSelf ?? item.is_self ?? facts?.isSelf,
    nsfw: item.nsfw ?? item.over_18 ?? item.over18 ?? facts?.nsfw,
    spoiler: item.spoiler ?? facts?.spoiler,
    type: comment ? undefined : type,
    created: item.created ?? item.created_utc ?? facts?.created
  };
}
