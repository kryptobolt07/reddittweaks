export type RestoreStatus = 'deleted' | 'removed' | 'blocked';
export type RestoredSource = 'archive' | 'signed-out';
export type Timer = ReturnType<typeof setTimeout>;
export type Settings = Partial<RTSettings>;

export type ArchiveRequest =
  | { action: 'get-settings' }
  | { action: 'archive-comments'; postId: string; ids: string[] }
  | { action: 'archive-ids'; ids: string[] }
  | { action: 'archive-feed-authors'; subreddit: string; ids: string[] };

export interface ArchiveReply {
  ok?: boolean;
  settings?: Settings | null;
  error?: string;
  code?: string;
  retryAt?: number;
  posts?: { id?: string; subreddit?: string; author?: string }[];
}

export interface ArchiveError extends Error {
  code?: string;
  retryAt?: number;
}

export interface AuthorRecord {
  id: string;
  author: string;
  body?: string;
  bodyHtml?: string;
  source: 'reddit' | 'arctic-shift' | 'signed-out';
  media?: RTMediaItem[];
  avatar?: string;
  over18?: boolean;
  spoiler?: boolean;
  retrieved?: number;
}

export type RedditRequest =
  | { action: 'blocked-thread-items'; postId: string; post?: boolean; ids: string[] }
  | { action: 'user-avatar'; username: string };

export interface RedditReply {
  comments?: (AuthorRecord & { body: string })[];
  post?: RTNormalizedPost;
  deferred?: boolean;
  avatar?: string;
  retryAfterMs?: number;
}

export type RedditRead = (request: RedditRequest, signal?: AbortSignal) => Promise<RedditReply> | undefined;
export type ArchiveRead = (request: ArchiveRequest) => Promise<ArchiveReply>;

export interface RestoreOptions {
  archive?: ArchiveRead;
  reddit?: RedditRead;
  settings?: () => Promise<Settings | null | undefined>;
  observe?: boolean;
  retryMs?: number;
  pendingMs?: number;
}

export interface AuthorPatch {
  label: Element;
  link: HTMLAnchorElement;
  trigger?: HTMLElement;
  attribute?: { comment: Element; value: string };
}

export interface CommentPatch {
  original: ChildNode[];
  comment: Element;
  body: Element;
  authorOnly: boolean;
  author?: AuthorPatch;
  avatar?: { slot: Element; original: ChildNode[] };
  opened?: HTMLDetailsElement;
  badge?: HTMLElement;
}

export interface PostPatch {
  native: Element;
  added: HTMLElement[];
  title: { node: Element; original: ChildNode[] } | null;
  author: AuthorPatch | null;
}

export interface PostState {
  native: Element;
  status: 'removed' | 'deleted' | null;
  signedOut?: 'pending' | 'found' | 'none';
  started?: boolean;
  archivedAuthor?: string | null;
  authorLabel?: Element | null;
  authorShown?: boolean;
  skeleton?: HTMLElement;
  reserved?: HTMLElement | null;
  patch?: PostPatch;
}

export interface FeedAuthors {
  subreddit: string;
  patches: RTWeakElementMap<Element, AuthorPatch>;
  watching: Set<Element>;
  wanted: Map<string, Element>;
  timer: Timer | null;
  busy: boolean;
  pausedUntil: number;
  observer?: IntersectionObserver;
}

export interface SettingsMessage {
  scope?: string;
  action?: string;
  settings?: Settings;
}

declare global {
  var RTThreadRestoreDisabled: boolean | undefined;
}
