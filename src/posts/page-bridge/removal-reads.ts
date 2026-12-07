/* Own removal reads: public and native removed lists. */

import { env } from './env';
import { boundedText } from './listings';
import { pageKey, parseHtml, publicBrowserRead } from './page-reads';
import type {
  NativeIdentity,
  PostRequest,
  RemovalItem,
  RemovalPost,
  RemovalProof,
  RemovalProofEntry
} from './types';

// Removed reads Overview, then the Posts tab, which reaches posts older than Overview's newest 1,000 items.
export const removalSource = (input: PostRequest) => {
  if (input.source != null && !['overview', 'posts'].includes(input.source))
    throw Error('Invalid native profile source.');
  return input.source || 'overview';
};

export const removalFirstPage = (me: NativeIdentity, source: string) =>
  '/user/' + encodeURIComponent(me.username) + '/' + (source === 'posts' ? 'submitted/' : '') + '?sort=new';

export const removalPublicCursors = new Map<string, string>();

export const removalCursors = new Map<string, string>();

export const removalItems = new Map<string, RemovalItem>();

export const removalProofs = new Map<string, RemovalProofEntry>();

export const removalPending = new Map<
  string,
  { operation: Promise<{ proof: RemovalProof }>; signal?: AbortSignal }
>();

export const removalTemplates = new Map<string, string>();

export function removalScope(me: NativeIdentity) {
  const key = me.owner + ':' + me.username.toLowerCase();
  if (env.removalOwner !== key) {
    removalCursors.clear();
    removalPublicCursors.clear();
    removalItems.clear();
    removalProofs.clear();
    removalTemplates.clear();
    env.removalOwner = key;
  }
  return key;
}

/* Incremental sweep (spec §35): Reddit's Overview continuation cursor is base64(fullname) without padding (measured
     2026-12-03: dDFfcDgzd29kYw = t1_p83wodc), and a cursor built from any of your items returns the 25 items after it.
     Only an own item's fullname is accepted (observed in your native activity on this page); the rest of the address is Reddit's continuation captured on this
     page (one template per side: signed in, signed out) or the known path with name=<you>. Never a caller's URL. */
export const removalAnchorPattern = /^t[13]_[a-z0-9]{1,32}$/;

export function removalAnchorUrl(me: NativeIdentity, input: PostRequest, side: string) {
  if (
    typeof input.anchor !== 'string' ||
    !removalAnchorPattern.test(input.anchor) ||
    input.after != null ||
    (input.source != null && input.source !== 'overview')
  )
    throw Error('Invalid own-item cursor.');
  const seen = removalItems.get(input.anchor);
  if (!seen || seen.owner !== me.owner) throw Error('This item was not observed in your native activity.');
  const template = removalTemplates.get(side),
    url = new URL(
      template || '/svc/shreddit/profiles/profile_overview-more-posts/new/?sort=new',
      location.origin
    );
  url.searchParams.set('name', me.username);
  url.searchParams.set('after', btoa(input.anchor).replace(/=+$/, ''));
  return url;
}

export const rememberTemplate = (side: string, after: unknown) => {
  if (
    typeof after === 'string' &&
    after.startsWith('/svc/shreddit/profiles/profile_overview-more-posts/new/') &&
    after.length <= 4096
  )
    removalTemplates.set(side, after);
};

// Every item the signed-in walk read stays checkable for the whole Removed walk (up to 20,000 items, its own bound).
// Direct checks run about one a second behind the walk; a 1,000-item memory forgot most items before their turn and
// refused them as "not observed" (measured 2026-12-03: 149 of 2,100 left unchecked). An entry keeps a short hash of
// the body, not the text, so 20,000 entries stay a few MB.
export const removalItemLimit = 20000;

export function revisionHash(value: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return value.length.toString(36) + ':' + (h >>> 0).toString(36);
}

export function rememberRemovalItem(post: RemovalPost, me: NativeIdentity) {
  const entry: RemovalItem = {
    fullname: post.fullname,
    username: me.username,
    owner: me.owner,
    kind: post.kind === 'comment' ? 'comment' : 'post',
    expectsBody: Boolean(post.body?.trim()),
    originalNotice: env.M.noticeStatus(post.body),
    restricted:
      ['private', 'employees_only', 'gold_restricted'].includes(post.moderation?.subredditType) ||
      post.moderation?.quarantined === true,
    revision: revisionHash(JSON.stringify([post.moderation, post.body]))
  };
  // Re-inserting moves a refreshed item to the newest end, so eviction drops the longest-unseen item.
  removalItems.delete(post.fullname);
  if (removalItems.size >= removalItemLimit) removalItems.delete(removalItems.keys().next().value!);
  removalItems.set(post.fullname, entry);
  return entry;
}

export async function readRemovalPublic(input: PostRequest, signal: AbortSignal) {
  const N = globalThis.RTNativeRemoval,
    me = N?.identity(document),
    path = pageKey();
  if (
    !me ||
    input.owner !== me.owner ||
    input.username?.toLowerCase() !== me.username.toLowerCase() ||
    !/^t(?:1_[a-z0-9]{1,32}|3_[a-z0-9]{1,10})$/.test(input.fullname || '') ||
    (['url', 'origin', 'method', 'headers'] as const).some((k) => input[k] !== undefined)
  )
    throw Error('Invalid own-item public check.');
  const scope = removalScope(me);
  for (const node of document.querySelectorAll('shreddit-post,shreddit-profile-comment,shreddit-comment')) {
    if (![node.id, node.getAttribute('comment-id'), node.getAttribute('thingid')].includes(input.fullname))
      continue;
    const post = N.item(node, me);
    if (post) rememberRemovalItem(post, me);
  }
  const item = removalItems.get(input.fullname);
  if (!item || item.owner !== me.owner || item.username.toLowerCase() !== me.username.toLowerCase())
    throw Error('This item was not observed in your native activity.');
  if (item.restricted)
    return {
      proof: {
        fullname: item.fullname,
        status: 'unknown',
        verified: false,
        source: 'signed-out-native',
        why: 'Public visibility cannot be checked for this private or quarantined community.',
        checkedAt: Date.now()
      }
    };
  const key = scope + ':' + item.fullname,
    saved = removalProofs.get(key);
  if (input.refresh !== true && (saved?.expires as number) > Date.now() && saved!.revision === item.revision)
    return { proof: saved!.proof };
  const pendingKey = key + ':' + path + ':' + item.revision,
    running = removalPending.get(pendingKey);
  if (running && !running.signal?.aborted) return running.operation;
  const current = () => {
    const value = N.identity(document);
    return (
      !signal?.aborted &&
      pageKey() === path &&
      value?.owner === me.owner &&
      value?.username.toLowerCase() === me.username.toLowerCase()
    );
  };
  const operation = env.removalQueue
    .catch(() => {})
    .then(async () => {
      if (!current()) throw Error('Account or page changed. Try again.');
      const url = new URL(
        '/svc/shreddit/' + (item.kind === 'comment' ? 'comment/' : 'partial-feed-post/') + item.fullname,
        location.origin
      );
      url.searchParams.set('isProfile', 'true');
      let proof: RemovalProof;
      try {
        const html = await publicBrowserRead(url.href, signal, input.refresh === true);
        proof = N.publicItem(parseHtml(html), item);
      } catch (error) {
        if (!current()) throw Error('Account or page changed. Try again.');
        proof = {
          fullname: item.fullname,
          status: 'unknown',
          verified: false,
          source: 'signed-out-native',
          why:
            'Signed-out check unavailable: ' +
            String((error as Error).message || 'request failed').slice(0, 200)
        };
      }
      if (!current()) throw Error('Account or page changed. Try again.');
      proof.checkedAt = Date.now();
      if (removalProofs.size >= 1000 && !removalProofs.has(key))
        removalProofs.delete(removalProofs.keys().next().value!);
      removalProofs.set(key, {
        proof,
        revision: item.revision,
        expires: Date.now() + (proof.verified ? 600000 : 60000)
      });
      return { proof };
    });
  const pending = { operation, signal };
  env.removalQueue = operation;
  removalPending.set(pendingKey, pending);
  try {
    return await operation;
  } finally {
    if (removalPending.get(pendingKey) === pending) removalPending.delete(pendingKey);
  }
}

// Your profile as a signed-out visitor sees it (spec §18), through the anonymous transport only: which items it
// lists, for the Removed view's bulk visibility comparison. Continuations are only those this read handed out.
export async function readRemovalPublicProfile(input: PostRequest, signal: AbortSignal) {
  const N = globalThis.RTNativeRemoval,
    me = N?.identity(document),
    path = pageKey();
  if (
    !me ||
    input.owner !== me.owner ||
    input.username?.toLowerCase() !== me.username.toLowerCase() ||
    (['url', 'origin', 'method', 'headers'] as const).some((k) => input[k] !== undefined)
  )
    throw Error('Invalid own signed-out profile read.');
  const source = removalSource(input),
    key = removalScope(me) + ':' + source;
  if (
    input.after != null &&
    (typeof input.after !== 'string' || removalPublicCursors.get(input.after) !== key)
  )
    throw Error('Invalid signed-out profile continuation.');
  const url =
    input.anchor != null
      ? removalAnchorUrl(me, input, 'public')
      : new URL(input.after || removalFirstPage(me, source), location.origin);
  const html = await publicBrowserRead(url.href, signal, false),
    now = N.identity(document);
  if (
    signal?.aborted ||
    pageKey() !== path ||
    now?.owner !== me.owner ||
    now?.username.toLowerCase() !== me.username.toLowerCase()
  )
    throw Error('Account or page changed. Try again.');
  const value = N.publicListing(parseHtml(html), me, {
    continuation: Boolean(input.after || input.anchor),
    source
  });
  if (source === 'overview') rememberTemplate('public', value.after);
  if (value.after === input.after && value.after)
    throw Error('Reddit repeated the signed-out profile continuation.');
  if (value.after) {
    if (removalPublicCursors.size >= 1000)
      removalPublicCursors.delete(removalPublicCursors.keys().next().value!);
    removalPublicCursors.set(value.after, key);
  }
  return value;
}

export async function nativeRemovedList(input: PostRequest, signal: AbortSignal) {
  const N = globalThis.RTNativeRemoval,
    me = N?.identity(document),
    path = pageKey();
  if (!me) throw Error('Reddit’s signed-in account is not ready. Refresh this tab to retry.');
  const scope = removalScope(me);
  if (input.action === 'own-list-identity') return { username: me.username };
  if (
    input.username?.toLowerCase() !== me.username.toLowerCase() ||
    (input.owner != null && input.owner !== me.owner) ||
    (['url', 'origin', 'method', 'headers'] as const).some((k) => input[k] !== undefined)
  )
    throw Error('You can only check your own removed items.');
  const source = removalSource(input),
    key = scope + ':' + source;
  if (input.after != null && (typeof input.after !== 'string' || removalCursors.get(input.after) !== key))
    throw Error('Invalid native profile continuation.');
  const url =
      input.anchor != null
        ? removalAnchorUrl(me, input, 'signed-in')
        : new URL(input.after || removalFirstPage(me, source), location.origin),
    partial = Boolean(input.after || input.anchor);
  const response = await fetch(url.href, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
    redirect: 'error',
    headers: { Accept: partial ? 'text/vnd.reddit.partial+html, text/html;q=0.9' : 'text/html' },
    signal
  });
  if (!response.ok) throw Error('Reddit could not load your native profile (HTTP ' + response.status + ').');
  const text = await boundedText(response, 6000000),
    now = N.identity(document);
  if (
    signal?.aborted ||
    pageKey() !== path ||
    now?.owner !== me.owner ||
    now?.username.toLowerCase() !== me.username.toLowerCase()
  )
    throw Error('Account or page changed. Try again.');
  const value = N.listing(parseHtml(text), me, source, {
    continuation: partial
  });
  for (const post of value.posts) rememberRemovalItem(post, me);
  if (source === 'overview') rememberTemplate('signed-in', value.after);
  if (value.after === input.after && value.after)
    throw Error('Reddit repeated the native profile continuation.');
  if (value.after) {
    if (removalCursors.size >= 1000) removalCursors.delete(removalCursors.keys().next().value!);
    removalCursors.set(value.after, key);
  }
  return value;
}
