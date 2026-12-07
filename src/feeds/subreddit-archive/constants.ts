import { day } from './dom';
import { hold } from './notice';

export const STYLE_ID = 'rt-subreddit-archive';
export const holdAttr = 'data-rt-subreddit-hold',
  mountedAttr = 'data-rt-subreddit-mounted',
  hiddenAttr = 'data-rt-archive-hidden';
// Feed paging: the archive is read 100 posts per request, but revealed in Reddit-sized pages.
// A local type filter can hide whole requests: scan older pages at most SCAN_FILLS times per page
// asked for, then pause with an explicit state.
export const PAGE_SIZE = 25,
  SCAN_FILLS = 8,
  FEED_STASH_TTL = 30 * 60 * 1000;
export const postFields = [
  'title',
  'body',
  'author',
  'site',
  'url',
  'flair',
  'self',
  'nsfw',
  'spoiler',
  'type'
];
export const commentFields = ['body', 'author'];
export const mediaTypes = ['image', 'gif', 'video', 'gallery'];
export const windows = { hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 };
// Search paging: keep scanning (bounded) until a first screen of results is loaded.
export const SEARCH_TARGET = 25,
  SEARCH_PAGES = 10,
  SEARCH_BUDGET_MS = 20000,
  SEARCH_SETTLE_MS = 1000;
// Reddit's search sorts the archive cannot rank. Their results are shown newest first, so the control says New.
export const unrankedSorts = { relevance: ['Relevance'], hot: ['Hot'] },
  unrankedComments = ['Comment count', 'Most comments'];
// Reddit's comment thresholds (approximation of its default "Best" view): top-level batch, extra replies per click, deepest level.
export const TOP_BATCH = 20,
  REPLY_BATCH = 10,
  MAX_DEPTH = 6;
// Automatic retries for temporary archive failures: attempts and the wait before each (ms).
export const AUTO_RETRIES = 3,
  AUTO_RETRY_WAITS = [2000, 5000, 12000];
