export const STORAGE_KEY = 'rt-mute-rules-v1';
export const MAX_RULES = 500;
export const MAX_PATTERN_LEN = 200;
export const MAX_UNLESS_LEN = 200;
export const MAX_SUBS_PER_RULE = 50;
export const MAX_ALLOWLIST_SUBS = 100;
export const MAX_SCAN_CHARS = 12000;
export const MAX_REGEX_CHARS = 2000;
export const SLOW_REGEX_MS = 50;

export const KINDS: readonly RTMuteKind[] = Object.freeze([
  'keyword',
  'user',
  'subreddit',
  'domain',
  'flair'
]);
export const MATCH_MODES: readonly RTMuteMatchMode[] = Object.freeze(['word', 'contains', 'regex']);
export const TARGETS: readonly RTMuteTarget[] = Object.freeze(['title', 'body', 'comment']);
export const SCOPES: readonly RTMuteScope[] = Object.freeze(['everywhere', 'onlyOn', 'everywhereBut']);
export const EXPIRY_PRESETS: readonly RTMuteExpiryPreset[] = Object.freeze([
  Object.freeze({ id: 'never', label: 'Permanent', ms: 0 }),
  Object.freeze({ id: '24h', label: '24 hours', ms: 24 * 60 * 60 * 1000 }),
  Object.freeze({ id: '7d', label: '7 days', ms: 7 * 24 * 60 * 60 * 1000 }),
  Object.freeze({ id: '30d', label: '30 days', ms: 30 * 24 * 60 * 60 * 1000 })
]);

export const SUB_RE = /^[a-z0-9_]{2,21}$/i;
export const USER_RE = /^[a-z0-9_-]{1,20}$/i;
export const DOMAIN_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$|^self\.[a-z0-9_]{2,21}$/i;
