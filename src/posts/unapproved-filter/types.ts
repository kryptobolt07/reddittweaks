export type Source = 'modqueue' | 'archive';
export type Settings = Partial<RTSettings>;
export type FilterState = Omit<RTUnapprovedState, 'subreddit'> & {
  subreddit: string | null;
  pending?: boolean;
};
export type StatusListener = (state: FilterState) => void;

export interface ApprovalStatus {
  id: string;
  category?: string | null;
  post?: unknown;
}

export interface RedditResult {
  ok?: boolean;
  error?: string;
  deferred?: boolean;
  retryAfterMs?: number;
  moderator?: boolean;
  signedIn?: boolean;
  posts?: unknown[];
  hasMore?: boolean;
  after?: string | null;
  refused?: boolean;
  statuses?: ApprovalStatus[];
}

export type RedditRequest =
  | { action: 'mod-status'; subreddit: string }
  | { action: 'unapproved'; subreddit: string; after: string | null }
  | { action: 'awaiting-status'; subreddit: string; ids: string[] };

export type RedditRead = (request: RedditRequest) => Promise<RedditResult | undefined>;

export interface ArchiveRequest {
  action: 'archive-search';
  kind: 'post';
  subreddit: string;
  sort: 'desc';
  after: number;
  before?: number;
}

export interface ArchiveResult {
  ok?: boolean;
  code?: string;
  error?: string;
  posts?: unknown[];
  cursor?: number | string | null;
  cursorStalled?: boolean;
  hasMore?: boolean;
}

export type ArchiveRead = (request: ArchiveRequest) => Promise<ArchiveResult | undefined>;

export interface StatusEntry {
  pending: boolean;
  at: number;
  moderator: boolean;
  signedIn: boolean | null;
  failed: boolean;
  done?: Promise<void>;
}

export interface ApprovalView {
  name: string;
  source: Source;
  feed: Element;
  root: HTMLElement;
  summary: HTMLParagraphElement;
  note: HTMLParagraphElement;
  list: HTMLDivElement;
  more: HTMLButtonElement;
  retry: HTMLButtonElement;
  items: Map<string, RTNormalizedPost>;
  renderedIds: Set<string>;
  after: string | null;
  cursors: Set<string>;
  loading: boolean;
  done: boolean;
  error: string;
  generation: number;
  cutoff: number;
  cursor: number | null;
  pages: number;
  pending: RTNormalizedPost[];
  seen: Set<string>;
  last: boolean;
  partial: '' | 'stalled' | 'cap';
  unchecked: number;
  recorded?: boolean;
}

export interface SettingsMessage {
  scope?: string;
  action?: string;
  settings?: Settings;
}

export interface FilterOptions {
  reddit?: RedditRead;
  archive?: ArchiveRead;
  readSettings?: () => Promise<Settings | null>;
  observe?: boolean;
  menu?: boolean;
  now?: () => number;
}
