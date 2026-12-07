/* Evidence, proof and record helpers shared by the checker and monitor. */
import type { CheckItemInput, PublicProofPayload, RemovalRecord } from './types';
import type { RemovalVerdict } from '../discovery/removal-types';
import { env } from './env';

export const SCAN_GAP = 300,
  IDENTITY_TTL = 2000,
  MINUTE = 60000;

export const REFUSED = /HTTP (?:403|429)|rate.?limit|blocked|challenge|humanity/i;
export const cards = 'shreddit-post,shreddit-profile-comment,shreddit-comment';
export const observedAttributes = [
  'user-logged-in',
  'logged-in-user-id',
  'author',
  'author-id',
  'author-name',
  'id',
  'comment-id',
  'thingid',
  'created-timestamp',
  'comment-created-timestamp',
  'ts',
  'permalink',
  'href',
  'slot',
  'post-title',
  'subreddit-name',
  'subreddit-type',
  'quarantined',
  'item-state',
  'removed-by-category',
  'locked',
  'is-locked',
  'hidden',
  'collapsed',
  'data-rt-recovered-text'
];
export const inRemoved = (card: Element) =>
  card.closest('[data-rt-ui="removed-feed"],[data-rt-ui="search-feed"]');
export const confirmedVisible = (p: CheckItemInput, proof: PublicProofPayload) =>
  proof.status === 'visible'
    ? { ...author(p), visibilityKnown: false, nativeRemoved: false, removed_by_category: null }
    : { ...author(p), visibilityKnown: false };
export const restrictedSub = (p: CheckItemInput | null | undefined) =>
  ['private', 'employees_only', 'gold_restricted'].includes(
    String(p?.moderation?.subredditType || '').toLowerCase()
  ) || p?.moderation?.quarantined === true;
export function revisionHash(value: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return value.length.toString(36) + ':' + (h >>> 0).toString(36);
}
export const sigOf = (p: CheckItemInput | null | undefined) =>
  p?.moderation
    ? revisionHash(
        JSON.stringify([
          p.moderation.category || '',
          p.moderation.nativeRemoved === true,
          p.moderation.locked === true,
          p.body || ''
        ])
      )
    : '';
export const author = (p: CheckItemInput): RTRemovalEvidenceInput => {
  const m = p.moderation || {};
  return {
    kind: p.kind,
    name: p.fullname,
    ...(p.kind === 'post' ? { title: p.title, selftext: p.body } : { body: p.body }),
    created_utc: p.created,
    removed_by_category: m.category,
    locked: m.locked,
    subreddit_type: m.subredditType,
    quarantine: m.quarantined,
    visibilityKnown: p.kind === 'post',
    nativeRemoved: m.nativeRemoved
  };
};
export const pathOf = (raw: string | undefined) => {
  try {
    const path = new URL(raw!, 'https://www.reddit.com').pathname;
    return /^\/(?:r|user)\/[\w-]+\/comments\/[a-z0-9]+\//i.test(path) && path.length <= 300 ? path : '';
  } catch {
    return '';
  }
};
export const minimal = (fullname: string, created = 0): CheckItemInput => ({
  fullname,
  kind: fullname.startsWith('t1_') ? 'comment' : 'post',
  created,
  moderation: {}
});
// What the signed-in author view settles without a request: posts carry Reddit's removal category (no category means
// others see it); a deleted item or a private or quarantined community is settled for both kinds. Comments otherwise
// need a signed-out read.
export function authorVerdict(p: CheckItemInput | null | undefined) {
  if (!p?.moderation || !env.R) return null;
  const v = env.R.classify({ author: author(p), archiveStatus: 'off' });
  if (v.state === 'deleted') return v;
  if (restrictedSub(p))
    return {
      ...v,
      state: 'unknown',
      confidence: 'unknown',
      why: 'Can’t check signed out: private or quarantined community.',
      flags: [
        ...new Set([
          ...(v.flags || []),
          p.moderation.quarantined ? 'quarantined-community' : 'private-community'
        ])
      ]
    };
  return p.kind === 'post' && v.state !== 'unknown' ? v : null;
}
export function record(
  p: CheckItemInput,
  verdict: Pick<RemovalVerdict, 'state' | 'confidence' | 'why' | 'flags'>,
  proof: string,
  checkedAt: number
): RemovalRecord {
  return {
    fullname: p.fullname,
    kind: p.kind === 'comment' ? 'comment' : 'post',
    ...(p.subreddit ? { sub: p.subreddit } : {}),
    ...(p.created ? { created: p.created } : {}),
    ...(pathOf(p.permalink) ? { permalink: pathOf(p.permalink) } : {}),
    state: verdict.state,
    confidence: verdict.confidence,
    why: verdict.why || '',
    flags: verdict.flags || [],
    checkedAt,
    sig: p.sig || sigOf(p),
    proof
  };
}
export function fragmentVerdict(
  p: CheckItemInput,
  proof: PublicProofPayload,
  archive: RTRemovalEvidenceInput | null = null,
  archiveStatus = 'off'
) {
  return env.R.classify({
    author: confirmedVisible(p, proof),
    publicView: { verified: true, visibility: proof.status, moderation: proof.moderation },
    archive,
    archiveStatus
  });
}
export class Stop extends Error {}

export const checkedAgo = (at: number, now?: number) => env.R.checkedAgo(at, now);
