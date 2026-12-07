/* Types shared by the own-removal checker and monitor (docs/own-removal-detection-spec.md). */
import type {
  RemovalCheckResult,
  RemovalChecker,
  RemovalRun,
  RemovalVerdict,
  StoredRemoval,
  WalkPause
} from '../discovery/removal-types';
import type { ReadResponse, RedditRead } from '../discovery/types';
import type { Checker } from './checker';

export interface CheckModeration {
  authorBody?: string;
  category?: string | null;
  removalReason?: string | boolean | null;
  locked?: boolean;
  subredditType?: string;
  quarantined?: boolean;
  visibilityKnown?: boolean;
  nativeRemoved?: boolean;
  native?: boolean;
}
export interface LastIndexSearch<T> {
  findLastIndex(predicate: (value: T) => boolean): number;
}
export interface CheckItemInput {
  fullname: string;
  kind: string;
  created: number;
  subreddit?: string;
  permalink?: string;
  title?: string;
  body?: string;
  sig?: string;
  knownState?: string;
  flags?: string[];
  stored?: boolean;
  moderation?: CheckModeration;
}
export interface CardFacts {
  fullname: string;
  kind: 'comment' | 'post';
  created: number;
  subreddit: string;
  permalink: string;
  sig: string;
  settled: RemovalVerdict | null;
  moderation: CheckModeration;
}
export interface RemovalRecord {
  fullname: string;
  kind: 'comment' | 'post';
  sub?: string;
  created?: number;
  permalink?: string;
  state: string;
  confidence: string;
  why: string;
  flags: string[];
  checkedAt: number;
  sig: string;
  proof: string;
}
export interface PublicProofPayload {
  fullname?: string;
  status: string;
  verified?: boolean;
  moderation?: string;
  why?: string;
}
export interface RedditResponse {
  deferred?: boolean;
  retryAfterMs?: number;
  proof?: PublicProofPayload;
  posts?: CheckItemInput[];
  items?: { fullname: string; created: number; subreddit?: string }[];
  after?: string | null;
  hasMore?: boolean;
  ok?: boolean;
  error?: string;
}
export type KnownItem = StoredRemoval & { restricted?: boolean; sig?: string };
export interface LeasePlan {
  checkRecent?: boolean;
  recent?: Record<string, KnownItem>;
  followUps?: { fullname: string; created: number; known?: KnownItem }[];
  shownSubs?: string[];
  sweep?: { anchor: string; extend?: boolean; ids?: string[] };
}
export interface BrokerReply {
  ok?: boolean;
  granted?: boolean;
  reason?: string;
  retryAt?: number;
  leaseId?: string;
  allow?: number;
  plan?: LeasePlan;
  nextFollowUp?: number;
  backoffUntil?: number;
  items?: Record<string, KnownItem>;
  settings?: Partial<RTSettings>;
  error?: string;
}
export type SendFn = (message: Record<string, unknown>) => Promise<BrokerReply>;
export type RedditFn = (params: Record<string, unknown>, signal?: AbortSignal) => Promise<RedditResponse>;
export type StoredReadFn = (params: Record<string, unknown>, signal?: AbortSignal) => Promise<RedditResponse>;
export interface ArchiveReply {
  ok?: boolean;
  posts?: {
    fullname?: string;
    id?: string;
    author?: string;
    archiveStatus?: string;
    status?: string;
    body?: string;
    title?: string;
    created?: number;
    created_utc?: number;
    retrieved?: number;
    retrieved_on?: number;
  }[];
}
export type ArchiveFn = (message: Record<string, unknown>) => Promise<ArchiveReply>;
export interface CheckerOptions {
  doc?: Document;
  send?: SendFn;
  reddit?: RedditFn;
  storedRead?: StoredReadFn | null;
  archive?: ArchiveFn;
  now?: () => number;
  identity?: () => RTNativeIdentity | null;
  settings?: () => Partial<RTSettings>;
  idle?: (run: () => void) => () => void;
  quietMs?: number;
  gapMs?: number;
}
export interface MonitorOptions {
  doc?: Document;
  readSettings?: () => Promise<Partial<RTSettings> | null>;
  send?: SendFn;
  reddit?: RedditFn;
  archive?: ArchiveFn;
  now?: () => number;
  visible?: (node?: Element) => boolean;
  observe?: boolean;
  checker?: Checker;
  gapMs?: number;
}
