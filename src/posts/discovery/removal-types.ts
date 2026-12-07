// Removed-list, removal-check and search-view types (type-only: no runtime code).

import type {
  DiscoveryPost,
  FeedNode,
  ParkedViewState,
  ReadResponse,
  RedditRead,
  RemovalProofReply
} from './types';

// One verdict of RTRemovalModel.classify (extension/removal-model.js).
export interface RemovalVerdict {
  state: string;
  label: string;
  confidence: string;
  why: string;
  flags: string[];
  removed: boolean;
}

// What the signed-in author's own view says about an item (moderation facts read from native markup).
export interface RemovalModeration {
  authorBody?: string;
  category?: string | null;
  removalReason?: string | null;
  locked?: boolean;
  subredditType?: string;
  quarantined?: boolean;
  visibilityKnown?: boolean;
  nativeRemoved?: boolean;
  native?: boolean;
}

// The fields discovery adds to posts and comments while it checks them for removal.
export interface RemovalFields {
  moderation?: RemovalModeration;
  removal?: RemovalVerdict;
  approved?: boolean;
  checking?: boolean;
  checkedAt?: number;
  checkFailedAt?: number;
  publicStatus?: string;
  saved?: boolean;
  fromStore?: boolean;
  factsUnknown?: boolean;
  archiveDeletedLater?: boolean;
}

// A stored check result (the worker's removal store).
export interface StoredRemoval {
  fullname: string;
  state: string;
  confidence: string;
  why?: string;
  flags?: string[];
  checkedAt: number;
  failedAt?: number;
  created?: number;
  kind?: string;
  sub?: string;
  permalink?: string;
  proof?: string;
}

// A signed-out check of one item, as the worker answers or the cache keeps it.
export type PublicProof = RemovalProofReply;

export interface SavedRemovalVerdict {
  state: string;
  confidence: string;
  why: string;
  flags: string[];
}

// A removed item saved in the account's Removed list.
export interface SavedRemoved {
  fullname: string;
  kind: string;
  id: string;
  created: number;
  subreddit: string;
  permalink: string;
  title: string;
  body: string;
  source: string;
  postType: string;
  score: number;
  comments: number;
  postScore?: number;
  postComments?: number;
  thumbnail: string;
  over18: boolean;
  spoiler: boolean;
  removal?: SavedRemovalVerdict;
}

interface RemovalAccount {
  owner: string;
  username: string;
}

// One page of the stored Removed list: a saved snapshot, a stored verdict, or both.
export interface StoredListEntry {
  snapshot?: SavedRemoved;
  verdict?: StoredRemoval;
}

export interface RemovalCacheStatus {
  ok?: boolean;
}

// The worker's removal cache, one signature per action.
export interface RemovalCacheRequest {
  (
    message: { action: 'proofs-load' } & RemovalAccount
  ): Promise<{
    proofs?: Record<string, { status: string; checkedAt: number }>;
  }>;
  (message: { action: 'list-seen' } & RemovalAccount): Promise<RemovalCacheStatus>;
  (
    message: { action: 'lookup'; fullnames: string[] } & RemovalAccount
  ): Promise<RemovalCacheStatus & { since?: number; items?: Record<string, StoredRemoval> }>;
  (
    message: { action: 'list-page'; params: string; after: string | null } & RemovalAccount
  ): Promise<
    RemovalCacheStatus & {
      error?: string;
      since?: number;
      total?: number;
      next?: string | null;
      communities?: LocalCommunity[];
      items?: StoredListEntry[];
    }
  >;
  (
    message: { action: 'list-load' } & RemovalAccount
  ): Promise<{ items?: SavedRemoved[]; historyAt?: number }>;
  (
    message: { action: 'list-save'; items: SavedRemoved[]; historyAt: number | undefined } & RemovalAccount
  ): Promise<RemovalCacheStatus>;
  (message: { action: 'walk-record'; records: WalkRecord[] } & RemovalAccount): Promise<RemovalCacheStatus>;
}

// One classified item of a profile walk, saved for the account's stored results.
export interface WalkRecord {
  fullname: string;
  kind: string;
  sub: string;
  created: number;
  permalink: string;
  state: string;
  confidence: string;
  why: string;
  flags: string[];
  checkedAt: number;
  proof: string;
}

export interface LocalCommunity {
  key: string;
  count: number;
  name?: string;
}

export interface WalkPause {
  retryAt: number;
}

export interface RemovalRun {
  records?: StoredRemoval[];
  granted?: boolean;
  reason?: string;
  retryAt?: number;
  refused?: boolean;
  unchecked?: number;
}

export interface RemovalCheckResult {
  denied?: { reason?: string; retryAt?: number };
  record?: StoredRemoval;
  refused?: boolean;
  retryAt?: number;
}

// The monitor's checker (extension/own-removal.js), as discovery uses it.
export interface RemovalChecker {
  runNow(purpose: string, options: { view: boolean; signal: AbortSignal }): Promise<RemovalRun | null>;
  checkItem(
    item: {
      fullname: string;
      kind: string;
      created: number;
      subreddit: string;
      permalink: string;
      knownState: string;
      flags: string[];
      moderation?: RemovalModeration;
    },
    options: { view: boolean; stored: boolean; signal: AbortSignal }
  ): Promise<RemovalCheckResult>;
  itemRead?(
    parameters: object,
    options: {
      signal: AbortSignal;
      manual: boolean;
      wait: boolean;
      read: RedditRead;
      onPause: (grant?: WalkPause) => void;
    }
  ): Promise<ReadResponse>;
}

// A signed-out view of your profile read page by page (spec §18).
export interface VisitorPages {
  seen: Set<string>;
  subs: Set<string>;
  after: string | null;
  done: boolean;
  failed: boolean;
  tail: number;
  pages: number;
}

export interface RecheckState {
  done: number;
  limit: number;
  near: Map<string, WeakRef<HTMLElement>>;
  observed: WeakSet<Element>;
  busy?: boolean;
  controller?: AbortController | null;
  post?: DiscoveryPost | null;
  pausedUntil?: number;
}

export interface LocalPage {
  next: string | null;
  ready: boolean;
  pending?: boolean;
  hasDrawn?: boolean;
  error?: string;
  communities?: LocalCommunity[];
}

// The removal members of the own-list state (the rest belongs to ListState).
export interface RemovedListState {
  items: Map<string, DiscoveryPost>;
  scanned: number;
  loading: boolean;
  done: boolean;
  capped: boolean;
  error: string;
  after: string | null;
  removalNotes?: Set<string>;
  publicChecks?: boolean;
  cache?: Map<string, { status: string; checkedAt: number }>;
  directChecks?: number;
  hiddenChecks?: number;
  directStopped?: boolean;
  lastDirect?: number;
  archiveLookups?: Promise<void>[];
  visitors?: Record<string, VisitorPages>;
  localPage?: LocalPage;
  storeOpen?: boolean;
  storeSince?: number;
  storeEmpty?: boolean;
  opened?: boolean;
  checking?: boolean;
  openCheck?: AbortController | null;
  interrupted?: boolean;
  native?: boolean;
  archiveHistory?: Map<string, DiscoveryPost>;
  liveTail?: Record<string, number>;
  historyTail?: Record<string, number>;
  historyPending?: boolean;
  liveDone?: boolean;
  savedHistoryAt?: number;
  historyFloor?: number | null;
  historyComplete?: boolean;
  historyStartedAt?: number;
  archiveHistoryError?: boolean;
  window?: { after: number; before: number | null } | null;
  fullWalk?: boolean;
  walkPaused?: WalkPause | null;
  pausedReads?: number;
  rechecks?: RecheckState | null;
}

export interface TabPages {
  group: HTMLElement;
  native: number;
  index: number;
}

export interface SelectedTabState {
  cls: string;
  index: number;
  selected: boolean;
  current: string | null;
  style: string | null;
}

export interface SearchPark {
  state: ParkedViewState;
  feed: FeedNode | null;
}

export interface BlockedProbeInFlight {
  path: string;
  owner: string;
  revision: number;
}

// What the page bridge read of a blocked profile's public page.
export interface BlockedProfileMeta {
  username?: string;
  displayName?: string;
  bio?: string;
  avatar?: string;
  banner?: string;
  postKarma?: number | null;
  commentKarma?: number | null;
  cakeDay?: string;
}

export interface BlockedProbe {
  blocked: boolean;
  reason: string;
  profile: BlockedProfileMeta | null;
  owner: string;
  archived?: boolean;
  checked?: boolean;
}

// A submenu the search view reopens after a restart.
export interface ResumeMenu {
  key: string;
  height: string;
}
