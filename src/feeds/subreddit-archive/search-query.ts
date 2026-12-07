import type { ArchiveItem, ArchiveSearchCore } from '../subreddit-archive-types';
import { commentFields, postFields } from './constants';
import type { SubredditArchive } from './controller';

export const searchQueryMethods = {
  // ---- queries ---------------------------------------------------------------------------------------------------
  parseSearch(this: SubredditArchive, text: string, tab: string, name: string) {
    const fields = tab === 'comments' ? commentFields : postFields,
      parsed = globalThis.RCSCore!.parseQuery(text, { fields: [...fields, 'subreddit'] });
    parsed.errors = parsed.errors.map((error) =>
      error.replace("isn't available in this search", "isn't available for " + tab)
    );
    const check = (node: RCSQueryNode) => {
      if (node.type === 'field') {
        if (node.field === 'subreddit' && node.value!.toLowerCase() !== name.toLowerCase())
          parsed.errors.unshift(
            'This search is scoped to r/' + name + "; another subreddit isn't available here."
          );
        if (
          ![...fields, 'subreddit', 'before', 'after'].includes(node.field!) &&
          !parsed.errors.some((error) => error.includes("isn't available for " + tab))
        )
          parsed.errors.push(node.field + ": isn't available for " + tab);
      }
      if (node.child) check(node.child);
      for (const child of node.children || []) check(child);
    };
    check(parsed.expr);
    parsed.invalid = parsed.errors.length > 0;
    return parsed;
  },

  searchPlan(this: SubredditArchive, parsed: RCSParsedQuery) {
    const core = globalThis.RCSCore as ArchiveSearchCore,
      authors = new Set<string>();
    // Only unconditional positive authors may narrow the request. OR/NOT stay local.
    const collect = (node: RCSQueryNode) => {
      if (node.type === 'field' && node.field === 'author') authors.add(node.value!.toLowerCase());
      else if (node.type === 'and') node.children!.forEach(collect);
    };
    collect(parsed.expr);
    const author = authors.size === 1 ? [...authors][0] : undefined;
    const strip = (node: RCSQueryNode): RCSQueryNode | null =>
      node.type === 'and'
        ? { ...node, children: node.children!.map(strip).filter(Boolean) as RCSQueryNode[] }
        : node.type === 'field' && node.field === 'author' && author
          ? null
          : node;
    const input = { ...parsed, expr: strip(parsed.expr)! },
      split = core!.splitQuery(input, ['and', 'or', 'not', 'term', 'phrase']);
    // Distribution has a bounded size; an untranslatable text expression must also scan locally.
    const untranslatable =
      (split.server.terms.length || split.server.phrases.length || split.server.excluded.length) &&
      !core!.toArchiveQuery(split.server);
    return {
      author,
      server: untranslatable ? core!.parseQuery('', { fields: [] }) : split.server,
      residual: split.residual || Boolean(untranslatable)
    };
  },

  recordFor(this: SubredditArchive, item: ArchiveItem) {
    let domain = item.domain;
    try {
      domain ||= new URL(item.url).hostname;
    } catch {}
    const type = globalThis.RTFeedFilters?.inferType(item),
      self = item.isSelf ?? item.is_self;
    return {
      title: item.kind === 'comment' ? undefined : item.title,
      body: item.body ?? item.selftext,
      author: item.author,
      subreddit: item.subreddit,
      url: item.url,
      domain,
      flair: item.flair ?? item.link_flair_text,
      isSelf:
        typeof self === 'boolean'
          ? self
          : item.postType
            ? ['self', 'text', 'textmedia', 'poll'].includes(item.postType)
            : undefined,
      nsfw: item.nsfw ?? item.over18 ?? item.over_18,
      spoiler: item.spoiler,
      type,
      created: item.created ?? item.created_utc
    };
  }
};
