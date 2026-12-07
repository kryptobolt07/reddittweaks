// Type-only shapes for the cache broker: directory leases, request traffic and saved-message statistics. No runtime code.

export interface TrafficPermit {
  token: string;
  holder: string;
  priority: 'interactive' | 'background';
  expires: number;
}

export interface TrafficEntry {
  permits: TrafficPermit[];
  cooldownUntil: number;
}

// A request from the page or popup. Each handler validates the fields it reads.
export interface CacheMessage {
  scope?: string;
  action?: string;
  op?: string;
  owner?: string;
  token?: string;
  priority?: string;
  until?: number;
  states?: unknown;
  records?: unknown;
  identities?: RCSDirectoryIdentitySource[];
  full?: boolean;
  discoveryComplete?: boolean;
  activityComplete?: boolean;
  revision?: string;
  nativeRevision?: string;
  directoryCursor?: string | null;
  activityCursor?: string | null;
  searchSince?: unknown;
  roomId?: string;
  roomIds?: string[];
  status?: unknown;
  heads?: unknown;
  from?: string;
  query?: unknown;
  ids?: unknown;
}

export type CacheReply = Record<string, unknown>;

export interface MessageStats {
  messages: number;
  rooms: number;
  completeRooms: number;
  approxBytes: number;
}

export interface MessageStatsAccount {
  name?: string;
  stats: MessageStats;
}

export interface MessageStatsLedger {
  accounts: Record<string, MessageStatsAccount>;
}

export interface MessageStatsDelta extends Partial<MessageStats> {
  clearAll?: boolean;
  removed?: boolean;
  owner?: string;
}

export interface MessageNotice {
  rooms: Set<string> | null;
  coverageChanged: boolean;
}

export interface SearchWrite {
  sequence: number;
  rooms: string[] | null;
}

export interface SearchState {
  epoch: string;
  sequence: number;
  writes: SearchWrite[];
  identities: unknown;
}
