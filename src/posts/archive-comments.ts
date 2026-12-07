/* Archive handlers for restoration, parents, recovery and removal evidence. */
import {
  BrokerMessage,
  BrokerResponse,
  BrokerSender,
  CommentContextScope,
  PostItem,
  archiveFetch,
  authorized,
  cached,
  commentContexts,
  disabled,
  enabled,
  env,
  fail,
  limit,
  ownArchiveAccount,
  ownArchiveAllowed,
  ownArchiveQueue,
  paceOwnArchive,
  pending,
  rememberCached,
  removalWanted,
  request,
  titles,
  ttl
} from './archive-http';
import { cachedSearch, redditSender, validTime } from './archive-search';
// Thread restoration: archived text for deleted/removed comments shown on the
// open post page. Only that post's own page may ask, only for its comments.
export async function archiveComments(message: BrokerMessage, sender: BrokerSender): Promise<BrokerResponse> {
  if (
    !env.Model.validateId(message.postId) ||
    !Array.isArray(message.ids) ||
    !message.ids.length ||
    message.ids.length > 100 ||
    !message.ids.every(env.Model.validateCommentId)
  )
    return fail('Invalid comment IDs.', 'invalid-request');
  const postId = (message.postId as string).toLowerCase().replace(/^t3_/, ''),
    ids = [...new Set((message.ids as string[]).map((id) => id.toLowerCase().replace(/^t1_/, '')))].sort();
  if (!authorized(sender, '', [postId]))
    return fail('Comment recovery requires the matching Reddit post.', 'forbidden');
  if (!(await enabled(true))) return disabled();
  const key = 'thread:' + postId + ':' + ids.join(','),
    saved = cached(key);
  if (saved?.expires! > Date.now()) return saved!.value;
  if (pending.has(key)) return pending.get(key)!;
  if (pending.size >= 50) return fail('Too many archive requests.', 'busy');
  const operation = request('', null, ids, 'comment', { titles: false }).then(async (value) => {
    if (!(await enabled(true))) return disabled();
    if (value.ok) {
      value = {
        ...value,
        posts: value.posts!.filter((post) => (post as RTNormalizedComment).linkId === postId)
      };
      rememberCached(key, value, ttl);
    }
    return value;
  });
  pending.set(key, operation);
  try {
    return await operation;
  } finally {
    pending.delete(key);
  }
}
// Browsing a banned/private community's archived thread. Only the current
// post is allowed; every returned comment is checked against that identity.
export async function archiveThreadComments(
  message: BrokerMessage,
  sender: BrokerSender
): Promise<BrokerResponse> {
  const sort = (message.sort == null ? 'desc' : message.sort) as string,
    query = message.query;
  if (
    !env.Model.validateId(message.postId) ||
    !['desc', 'asc'].includes(sort) ||
    (message.before != null && !validTime(message.before)) ||
    (message.after != null && !validTime(message.after)) ||
    (message.focusId != null && !env.Model.validateCommentId(message.focusId))
  )
    return fail('Invalid thread page.', 'invalid-request');
  if (
    query != null &&
    (typeof query !== 'string' || query.length > 256 || /[\u0000-\u001f\u007f]/.test(query))
  )
    return fail('Invalid search text.', 'invalid-request');
  const id = (message.postId as string).toLowerCase().replace(/^t3_/, ''),
    focus = (message.focusId as string | undefined)?.toLowerCase().replace(/^t1_/, ''),
    body = (query as string | undefined)?.trim() || '';
  if (!redditSender(sender) || !authorized(sender, '', [id]))
    return fail('Open the matching Reddit post.', 'forbidden');
  const key = JSON.stringify([
    'thread-page',
    id,
    sort,
    message.after ?? '',
    message.before ?? '',
    body,
    focus || ''
  ]);
  return cachedSearch(key, () =>
    archiveFetch(
      'comments/search',
      {
        link_id: id,
        ...(body ? { body } : {}),
        after: message.after,
        before: message.before,
        sort,
        limit,
        md2html: 'true'
      },
      (data) => {
        const posts = data
          .map((raw) => env.Model.normalizeComment(raw, { source: 'arctic-shift' }))
          .filter(
            (post): post is RTNormalizedComment =>
              post?.linkId === id &&
              (message.before == null || post.created < (message.before as number)) &&
              (message.after == null || post.created > (message.after as number))
          );
        const hasMore = data.length >= limit,
          times = posts.map((post) => post.created);
        const edge = times.length ? (sort === 'asc' ? Math.max(...times) - 1 : Math.min(...times) + 1) : null,
          bound = (sort === 'asc' ? message.after : message.before) as number | undefined;
        const cursor = hasMore && edge != null && edge > 0 ? edge : null,
          cursorStalled =
            hasMore &&
            (cursor == null || (bound != null && (sort === 'asc' ? cursor <= bound : cursor >= bound)));
        return {
          ok: true,
          posts,
          hasMore,
          cursor,
          cursorStalled,
          sort,
          incomplete: true,
          source: 'arctic-shift'
        };
      }
    ).then((value) =>
      value.ok === false && body && ['timeout', 'text-search-unavailable'].includes(value.code!)
        ? fail('Text search is unavailable for this thread.', 'text-search-unavailable')
        : value
    )
  ).then(async (value) => {
    if (value?.ok && focus && !value.posts!.some((post) => post.id === focus)) {
      const extra = await request('', null, [focus], 'comment', { titles: false }).catch(() => null);
      if (extra?.ok)
        value = {
          ...value,
          posts: [
            ...value.posts!,
            ...extra.posts!.filter((post) => (post as RTNormalizedComment).linkId === id)
          ]
        };
    }
    return value;
  });
}
export const contextKey = (sender: BrokerSender, username: string) =>
  sender.tab!.id + ':' + username.toLowerCase();
export function rememberCommentContexts(
  message: BrokerMessage,
  sender: BrokerSender,
  value: BrokerResponse | undefined
) {
  if (
    message.action !== 'archive-profile' ||
    message.kind !== 'comment' ||
    !Number.isInteger(sender.tab?.id) ||
    !value?.ok
  )
    return;
  const now = Date.now();
  for (const [key, scope] of commentContexts) if (scope.expires <= now) commentContexts.delete(key);
  const key = contextKey(sender, message.username as string),
    scope = commentContexts.get(key) || ({ children: new Map() } as CommentContextScope);
  scope.expires = now + 600000;
  for (const post of value.posts || [])
    scope.children.set(post.id, {
      parentId: (post as RTNormalizedComment).parentId,
      linkId: (post as RTNormalizedComment).linkId!
    });
  while (scope.children.size > 200) scope.children.delete(scope.children.keys().next().value!);
  commentContexts.delete(key);
  commentContexts.set(key, scope);
  while (commentContexts.size > 30) commentContexts.delete(commentContexts.keys().next().value!);
}
export async function archiveParents(message: BrokerMessage, sender: BrokerSender): Promise<BrokerResponse> {
  if (
    !env.Model.validateUsername(message.username) ||
    !Array.isArray(message.children) ||
    !message.children.length ||
    message.children.length > 25 ||
    !message.children.every(env.Model.validateCommentId)
  )
    return fail('Invalid reply-context IDs.', 'invalid-request');
  const username = (message.username as string).toLowerCase();
  if (!Number.isInteger(sender.tab?.id) || !authorized(sender, username, null))
    return fail('Reply context requires the matching profile.', 'forbidden');
  if (!(await enabled())) return disabled();
  const scope = commentContexts.get(contextKey(sender, username)),
    children = (message.children as string[]).map((id) => id.toLowerCase().replace(/^t1_/, ''));
  if (!scope || scope.expires <= Date.now() || children.some((id) => !scope.children.has(id)))
    return fail('Reload profile activity before looking up its reply context.', 'forbidden');
  const links = new Map<string, Set<string>>();
  for (const child of children) {
    const p = scope.children.get(child)!;
    if (/^t1_[a-z0-9]{1,32}$/.test(p.parentId || '')) {
      const id = p.parentId!.slice(3);
      if (!links.has(id)) links.set(id, new Set());
      links.get(id)!.add(p.linkId);
    }
  }
  const ids = [...links.keys()].sort();
  if (!ids.length) return { ok: true, posts: [], incomplete: true, source: 'arctic-shift' };
  const key = 'parents:' + contextKey(sender, username) + ':' + ids.join(','),
    saved = cached(key);
  if (saved?.expires! > Date.now()) return saved!.value;
  if (pending.has(key)) return pending.get(key)!;
  if (pending.size >= 50) return fail('Too many archive requests.', 'busy');
  const operation = request(username, null, ids, 'comment', { contextOnly: true }).then((value) => {
    if (value.ok) {
      value = {
        ...value,
        posts: value.posts!.filter((p) => links.get(p.id)?.has((p as RTNormalizedComment).linkId!))
      };
      rememberCached(key, value, ttl);
    }
    return value;
  });
  pending.set(key, operation);
  try {
    return await operation;
  } finally {
    pending.delete(key);
  }
}
export async function archiveRecover(message: BrokerMessage, sender: BrokerSender): Promise<BrokerResponse> {
  const kind = message.kind as 'post' | 'comment',
    validId = kind === 'comment' ? env.Model.validateCommentId : env.Model.validateId;
  if (
    !['post', 'comment'].includes(kind) ||
    !env.Model.validateUsername(message.username) ||
    !Array.isArray(message.ids) ||
    !message.ids.length ||
    message.ids.length > 25 ||
    !message.ids.every(validId)
  )
    return fail('Invalid recovery IDs.', 'invalid-request');
  const username = (message.username as string).toLowerCase(),
    ids = [
      ...new Set(
        (message.ids as string[]).map((id) =>
          id.toLowerCase().replace(kind === 'comment' ? /^t1_/ : /^t3_/, '')
        )
      )
    ].sort();
  if (!authorized(sender, username, null))
    return fail('Archive recovery requires the matching Reddit profile.', 'forbidden');
  if (!(await enabled(true))) return disabled();
  const key = 'recover:' + username + ':' + kind + ':' + ids.join(','),
    saved = cached(key);
  if (saved?.expires! > Date.now()) return saved!.value;
  if (pending.has(key)) return pending.get(key)!;
  if (pending.size >= 50) return fail('Too many archive requests.', 'busy');
  const operation = request(username, null, ids, kind, { recoverSender: sender }).then(async (value) => {
    if (!(await enabled(true))) return disabled();
    if (!authorized(sender, username, null))
      return fail('Archive recovery requires the matching Reddit profile.', 'forbidden');
    if (value.ok) {
      value = { ...value, posts: value.posts!.filter((post) => post.author.toLowerCase() === username) };
      rememberCached(key, value, ttl);
    }
    return value;
  });
  pending.set(key, operation);
  try {
    return await operation;
  } finally {
    pending.delete(key);
  }
}
// Removal evidence for your own items (docs/own-removal-detection-spec.md §4.1 E3): the archive's first capture
// (body or [removed], retrieved_on). Needs only "Use the archive"; restoring deleted text is a separate setting.
export async function archiveRemoval(message: BrokerMessage, sender: BrokerSender): Promise<BrokerResponse> {
  const kind = message.kind as 'post' | 'comment',
    validId = kind === 'comment' ? env.Model.validateCommentId : env.Model.validateId;
  // Up to 100 IDs per Arctic Shift request (its ID endpoints accept 500; responses here are bounded to 100 records).
  if (
    !['post', 'comment'].includes(kind) ||
    !env.Model.validateUsername(message.username) ||
    !Array.isArray(message.ids) ||
    !message.ids.length ||
    message.ids.length > 100 ||
    !message.ids.every(validId)
  )
    return fail('Invalid removal-check IDs.', 'invalid-request');
  const username = (message.username as string).toLowerCase(),
    ids = [
      ...new Set(
        (message.ids as string[]).map((id) =>
          id.toLowerCase().replace(kind === 'comment' ? /^t1_/ : /^t3_/, '')
        )
      )
    ].sort();
  if (message.monitor === true) {
    const me = await globalThis.RTRemovalBroker?.verify(sender, username);
    if (!me || me.owner !== message.owner) return fail('The signed-in account changed.', 'forbidden');
  } else if (!authorized(sender, username, null))
    return fail('Removal checks require your own Reddit profile.', 'forbidden');
  if (!(await enabled(false, message.monitor === true))) return disabled();
  const me = await ownArchiveAccount(message, sender, username);
  if (message.owner && !me) return fail('The signed-in account changed.', 'forbidden');
  if (me && env.ownMemo) {
    // Arctic Shift is community-run. Lookups for the same account and kind wait in one paced queue; whichever runs
    // first also takes the IDs the others are waiting on, so a profile walk costs one request per 100 IDs.
    const epoch = env.ownArchiveEpoch,
      group = me.owner + ':' + username + ':' + kind,
      wanted = removalWanted.get(group) || new Set<string>();
    removalWanted.set(group, wanted);
    for (const id of ids) wanted.add(id);
    return ownArchiveQueue(async () => {
      if (!(await ownArchiveAllowed(message, sender, me, epoch)))
        return fail('The archive preference or signed-in account changed.', 'forbidden');
      const key = (id: string) => me.owner + ':' + username + ':' + kind + ':' + id,
        stored = (await env.ownMemo!.get(ids.map(key))) as Record<string, { posts: PostItem[] }>,
        missing = ids.filter((id) => !Object.hasOwn(stored, key(id)));
      if (missing.length) {
        const others = [...wanted].filter((id) => !missing.includes(id)),
          othersStored = others.length ? await env.ownMemo!.get(others.map(key)) : {},
          batch = [...missing, ...others.filter((id) => !Object.hasOwn(othersStored, key(id)))].slice(0, 100);
        const value = await paceOwnArchive(async () =>
          (await ownArchiveAllowed(message, sender, me, epoch))
            ? request(username, null, batch, kind, { titles: false, monitor: message.monitor === true })
            : fail('The archive preference or signed-in account changed.', 'forbidden')
        );
        if (!(await ownArchiveAllowed(message, sender, me, epoch)))
          return fail('The archive preference or signed-in account changed.', 'forbidden');
        if (!value.ok) return value;
        const owned = value.posts!.filter((post) => post.author.toLowerCase() === username),
          records = batch.map((id) => {
            const post = owned.find((p) => p.id === id);
            return { key: key(id), value: { posts: post ? [post] : [] }, ttl: post ? 86400000 : 3600000 };
          });
        await env.ownMemo!.put(records, epoch);
        for (const record of records) stored[record.key] = record.value;
      }
      if (!(await ownArchiveAllowed(message, sender, me, epoch)))
        return fail('The archive preference or signed-in account changed.', 'forbidden');
      return {
        ok: true,
        posts: ids.flatMap((id) => stored[key(id)]!.posts),
        source: 'arctic-shift',
        incomplete: true
      };
    }).finally(() => {
      for (const id of ids) wanted.delete(id);
      if (!wanted.size && removalWanted.get(group) === wanted) removalWanted.delete(group);
    });
  }
  const key = 'removal:' + username + ':' + kind + ':' + ids.join(','),
    saved = cached(key);
  if (saved?.expires! > Date.now()) return saved!.value;
  if (pending.has(key)) return pending.get(key)!;
  if (pending.size >= 50) return fail('Too many archive requests.', 'busy');
  const operation = request(username, null, ids, kind, {
    titles: false,
    monitor: message.monitor === true
  }).then((value) => {
    if (value.ok) {
      value = { ...value, posts: value.posts!.filter((post) => post.author.toLowerCase() === username) };
      rememberCached(key, value, ttl);
    }
    return value;
  });
  pending.set(key, operation);
  try {
    return await operation;
  } finally {
    pending.delete(key);
  }
}
