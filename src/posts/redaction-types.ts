// Contracts of the bulk redaction model and dialog (src/posts/redaction-model.ts, redaction-ui.ts). Type-only.

// One of the signed-in user's own posts or comments, as the page bridge reads it.
export interface RedactionItem {
  fullname: string;
  kind: 'post' | 'comment';
  created: number;
  subreddit?: string;
  score?: number;
  title?: string;
  body?: string;
  permalink?: string;
  deleted?: boolean;
  isSelf?: boolean;
  pinned?: boolean;
}

// The normalised filter rules a run is previewed and executed with.
export interface RedactionRules {
  kinds: string;
  operation: string;
  olderThanDays: number | null;
  from: number | null;
  to: number | null;
  onlyIn: string[];
  neverIn: string[];
  keepScoreAtLeast: number | null;
  onlyContaining: string;
  keepContaining: string;
  keep: Set<string>;
  text: string;
}

export interface RedactionSelection {
  rules: RedactionRules;
  matches: RedactionItem[];
  skipped: Record<string, number>;
  posts: number;
  comments: number;
  found: number;
  oldest: number | null;
}

// What one write (an overwrite or a delete) answered.
export interface RedactionWriteResult {
  ok: boolean;
  error?: string;
  retryAfterMs?: number;
  rateLimited?: boolean;
}

export interface RedactionFailure {
  item: RedactionItem;
  error: string | undefined;
}

export interface RedactionRunResult {
  done: RedactionItem[];
  failed: RedactionFailure[];
  overwrittenOnly: RedactionFailure[];
  stopped: string;
  remaining: number;
}

export interface RedactionRunOptions {
  write(item: RedactionItem, step: 'overwrite' | 'delete', text: string): Promise<RedactionWriteResult>;
  sleep(ms: number, signal: AbortSignal | null): Promise<void>;
  now?: () => number;
  signal?: AbortSignal | null;
  onProgress?: ((progress: { done: number; failed: number; total: number }) => void) | null;
}
