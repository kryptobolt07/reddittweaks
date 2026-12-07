export interface RemovalAccountKey {
  owner: string;
  username: string;
}

export interface RemovalObservation {
  fullname: string;
  state: string;
  checkedAt: number;
  failedAt?: number;
  confidence?: string;
  created?: number;
  sub?: string;
  subreddit?: string;
  permalink?: string;
  why?: string;
  flags?: string[];
  sig?: string;
  proof?: string;
}

export interface RemovalStoredItem extends Omit<RemovalObservation, 'fullname'> {
  kind: 'post' | 'comment';
  confidence: string;
}

export interface RemovalStoredVerdict extends RemovalStoredItem {
  fullname: string;
  removed: boolean;
  flags: string[];
  why: string;
}

export interface RemovalStoredChange {
  fullname: string;
  type: string;
  kind: 'post' | 'comment';
  sub: string;
  state: string;
  confidence: string;
  why: string;
  flags: string[];
  permalink: string;
  checkedAt: number;
  unread: boolean;
}

export interface RemovalStoredView extends RemovalAccountKey {
  changes: RemovalStoredChange[];
  unread: number;
  since: number;
  items?: Record<string, RemovalStoredVerdict>;
  lastChecked?: number;
}

export interface RemovedPageCursor {
  fullname: string;
  created: number;
}

export interface RemovedSnapshot extends RemovedPageCursor {
  kind: 'post' | 'comment';
  id: string;
  subreddit: string;
  permalink: string;
  title: string;
  body: string;
  source: 'arctic-shift' | 'reddit';
  postType: string;
  over18: boolean;
  spoiler: boolean;
  score?: number;
  comments?: number;
  postScore?: number;
  postComments?: number;
  thumbnail?: string;
  removal: { state: string; confidence: string; why?: string; flags?: string[] };
}

export interface RemovalStorePage {
  items: { snapshot?: RemovedSnapshot; verdict?: RemovalStoredVerdict }[];
  next: RemovedPageCursor | null;
  total: number;
  since: number;
  communities: { key: string; count: number }[];
}

export interface FollowUpItem {
  fullname: string;
  created: number;
}

export interface LeaseTicket extends RemovalAccountKey {
  tabId: number;
  leaseId?: string;
}

export interface RemovalLease extends LeaseTicket {
  purpose?: string;
  checkRecent?: boolean;
  checkOlder?: boolean;
  queueFollowUps?: boolean;
}

export interface RemovalReport extends LeaseTicket {
  requests?: number;
  refused?: boolean;
  success?: boolean;
  shownSubs?: string[];
  done?: string[];
  end?: boolean | null;
  skipAnchor?: string;
}

interface StoredLease {
  id: string;
  tabId: number;
  purpose: string;
  at: number;
  until: number;
  allow: number;
}

export interface RemovalSchedule {
  username: string;
  lease: StoredLease | null;
  lastRecentRun: number;
  lastOpenRun: number;
  backoffUntil: number;
  backoffMs: number;
  requests: number[];
  queue: (FollowUpItem & { at: number })[];
  shownSubs: string[];
  end: boolean;
  skipped: { anchor: string; at: number }[];
}

export interface RemovalRecordOptions extends RemovalAccountKey {
  records: RemovalObservation[];
  notify?: boolean;
  includeItems?: boolean;
  queueFollowUps?: boolean;
}

export interface RemovalSavedList {
  items: RemovedSnapshot[];
  savedAt: number;
  historyAt: number;
}

export interface RemovalSavedListWrite extends RemovalAccountKey {
  items: RemovedSnapshot[];
  historyAt?: number;
}

export interface RemovalProof {
  status: 'visible' | 'removed' | 'deleted';
  checkedAt: number;
  created?: number;
}

export interface RemovalPageOptions {
  after?: RemovedPageCursor | null;
  includeArchive?: boolean;
  params?: string;
}

export interface RemovalLookupOptions {
  fullnames?: string[] | null;
  removed?: boolean;
}

export interface RemovalRunPlan {
  followUps: (FollowUpItem & { known: { state: string; restricted: boolean } | null })[];
  checkRecent?: boolean;
  recent?: Record<
    string,
    { state: string; checkedAt: number; created: number; sub: string; restricted: boolean }
  >;
  bootstrap?: boolean;
  sweep?: ReturnType<import('./removal-model').RemovalModelApi['chooseWindow']>;
  shownSubs?: string[];
}

export interface RemovalLeaseResult {
  granted: boolean;
  reason?: string;
  retryAt?: number;
  nextFollowUp?: number;
  leaseId?: string;
  allow?: number;
  until?: number;
  plan?: RemovalRunPlan;
}

export interface RemovalStoreOptions {
  storage?: RTStorageArea & { getKeys?: () => Promise<string[]> };
  now?: () => number;
  limit?: number;
  changesLimit?: number;
}

export interface RemovalStoreApi {
  read(owner: string, username: string): Promise<RemovalStoredView>;
  lookup(
    owner: string,
    username: string,
    options?: RemovalLookupOptions
  ): Promise<{ items: Record<string, RemovalStoredVerdict>; since: number }>;
  record(
    options: RemovalRecordOptions
  ): Promise<RemovalStoredView & { fresh: RemovalStoredChange[]; bootstrap: boolean }>;
  seen(owner: string, username: string, options?: { includeItems?: boolean }): Promise<RemovalStoredView>;
  clear(owner: string): Promise<void>;
  accounts(): Promise<Record<string, { username: string; items: number }>>;
  readProofs(owner: string, username: string): Promise<Record<string, RemovalProof>>;
  readList(owner: string, username: string): Promise<RemovalSavedList>;
  readPage(owner: string, username: string, options?: RemovalPageOptions): Promise<RemovalStorePage>;
  saveList(options: RemovalSavedListWrite): Promise<unknown>;
  enqueue(
    options: RemovalAccountKey & { items: FollowUpItem[] }
  ): Promise<{ queued: number; nextFollowUp: number }>;
  lease(options: RemovalLease): Promise<RemovalLeaseResult>;
  report(
    options: RemovalReport
  ): Promise<{ ok: boolean; backoffUntil: number; used: number; nextFollowUp?: number }>;
  release(ticket: LeaseTicket): Promise<boolean>;
  activePurpose(ticket: LeaseTicket): Promise<string | null>;
  budget(owner: string, username: string): Promise<RemovalSchedule>;
}
