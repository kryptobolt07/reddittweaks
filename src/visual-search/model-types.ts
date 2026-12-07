// Type-only shapes for the Visual Search (infini.wtf) model that the worker broker and the page UI share. No runtime code.
import type {
  ParsedVisualUrl,
  PostSeedRef,
  VisualFilters,
  VisualScope,
  VisualUrlUpdates
} from './controller/types';

export interface NormalizedVisualFilters {
  nsfw: boolean;
  mediaType: string;
  time: string;
}

export interface NormalizedQuery {
  text: string;
  slug: string;
  stripped: string[];
  scopedSubreddit: string;
  scopedAuthor: string;
}

// What the endpoint and cache-key builders read from a request: every field is optional and checked at use.
export interface VisualEndpointSpec {
  kind?: string;
  page?: unknown;
  slug?: string;
  target?: string;
  query?: string;
  subreddit?: string;
  username?: string;
  viewId?: string;
  uuid?: string;
  postId?: string;
  hash?: string;
  filters?: VisualFilters | null;
}

export interface VisualPermalink {
  permalink: string;
  subreddit: string;
  postId: string;
}

export interface VisualTag {
  tag: string;
  attrs: Record<string, string>;
}

export type VisualTagVisitor = (
  tag: VisualTag,
  afterTag: number,
  tagStart: number,
  text: string
) => boolean | void;

export interface VisualGridItem {
  uuid: string;
  title: string;
  thumb: string;
  src: string;
  srcset: string;
  videoUrl: string;
  isVideo: boolean;
  isGif: boolean;
  width: number;
  height: number;
  aspectRatio: number;
  downloadUrl: string;
  permalink: string;
  subreddit: string;
  postId: string;
  viewId: string;
}

export interface VisualGridPage {
  items: VisualGridItem[];
  skippedCount: number;
  hasMore?: boolean;
  nextPage?: number;
}

export interface VisualSuggestion {
  label: string;
  slug: string;
}

export interface VisualSearchScope extends VisualScope {
  owner?: string;
}

export interface VisualUrlParse extends ParsedVisualUrl {
  scope: VisualSearchScope;
  queryInfo: NormalizedQuery;
  postSeed: PostSeedRef | null;
}

export interface VisualSearchModel {
  readonly BASE: string;
  readonly IMAGE_HOST: string;
  readonly VIDEO_HOST: string;
  readonly ORIGINS: readonly string[];
  readonly MEDIA_TYPES: readonly string[];
  readonly TIMES: readonly string[];
  readonly RESULT_LIMIT: number;
  readonly MAX_PAGE: number;
  readonly MAX_PAGE_ITEMS: number;
  readonly UUID_RE: RegExp;
  readonly VIEW_RE: RegExp;
  readonly HASH_RE: RegExp;
  readonly SUB_RE: RegExp;
  readonly USER_RE: RegExp;
  readonly POST_ID_RE: RegExp;
  decodeEntities(text: unknown): string;
  slugifyQuery(text: unknown): string;
  normalizeQuery(raw: unknown): NormalizedQuery;
  normalizeFilters(raw: VisualFilters | null | undefined): NormalizedVisualFilters;
  buildEndpoint(spec: VisualEndpointSpec | null | undefined): string;
  cacheKey(spec: VisualEndpointSpec | null | undefined): string;
  safeImageUrl(value: unknown): string;
  safeSrcset(value: unknown): string;
  safeVideoUrl(value: unknown): string;
  safeDownloadUrl(value: unknown, uuid?: string): string;
  safeRedditPermalink(value: unknown): VisualPermalink | null;
  parseViewUrl(value: unknown): string;
  parseNextPage(html: unknown, currentPage?: unknown): { hasMore: boolean; nextPage: number };
  parseGridCells(html: unknown, currentPage?: unknown): VisualGridPage;
  parseSuggestions(raw: unknown, currentQuery?: unknown, max?: number): VisualSuggestion[];
  searchScopeFromUrl(urlLike?: string | URL): VisualSearchScope | null;
  parseVisualUrl(urlLike?: string | URL): VisualUrlParse | null;
  stripVisualParams(urlLike: string | URL): URL;
  buildVisualUrl(baseUrl: string | URL, updates?: VisualUrlUpdates): URL;
  setNsfwDefault(value: unknown): void;
}

// The worker broker: the page's requests reach it through RTBackground, and the worker settings clear its cache.
export interface VisualSearchBroker {
  handle(
    message: { action?: string; [key: string]: unknown },
    sender: RTMessageSender
  ): Promise<{ ok: boolean; [key: string]: unknown }>;
  clearCache(options?: { nsfwOnly?: boolean }): void;
}
