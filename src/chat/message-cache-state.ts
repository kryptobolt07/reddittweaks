/* Shared mutable state of the isolated-world chat message cache client. */
import type {
  CacheProgress,
  CacheRuntime,
  DimensionPatch,
  ImportResult,
  MemoryStore,
  NativeSelfIdentity,
  PendingItem,
  TaggedError
} from './message-cache-types';
import type { Identity } from './message-store/types';
import type { CacheStatusEvent } from './message-cache-types';

export interface CacheEnv {
  subscribers: Set<(value: CacheStatusEvent) => void>;
  initializations: Map<string, Promise<{ owner: string }>>;
  preparing: Set<string>;
  imports: Map<string, ImportResult>;
  importRequests: Map<string, { promise: Promise<ImportResult>; cancel?(): void }>;
  attachments: Map<string, string>;
  clearedAccounts: Set<string>;
  captureGaps: Set<string>;
  pending: PendingItem[];
  dimensionPatches: Map<string, DimensionPatch>;
  dimensionTimer: ReturnType<typeof setTimeout> | null;
  dimensionsRunning: boolean;
  cacheErrors: Map<string, string>;
  cacheProgress: Map<string, CacheProgress>;
  cacheActivity: Map<string, () => void>;
  contextError: TaggedError | null;
  healthProbe: Promise<boolean> | null;
  owner: string | null;
  selfIdentity: Identity | null;
  nativeSelfIdentity: NativeSelfIdentity | null;
  readRevision: number;
  queue: Promise<void>;
  draining: boolean;
  writeError: Error | null;
  overflowError: TaggedError | null;
  chatSearchEnabled: boolean;
  runtime: CacheRuntime | undefined;
  memory: MemoryStore | null | undefined;
  ownerOK: (value: unknown) => value is string;
}

export const env: CacheEnv = {
  subscribers: new Set<(value: CacheStatusEvent) => void>(),
  initializations: new Map<string, Promise<{ owner: string }>>(),
  preparing: new Set<string>(),
  imports: new Map<string, ImportResult>(),
  importRequests: new Map<string, { promise: Promise<ImportResult>; cancel?(): void }>(),
  attachments: new Map<string, string>(),
  clearedAccounts: new Set<string>(),
  captureGaps: new Set<string>(),
  pending: [],
  dimensionPatches: new Map<string, DimensionPatch>(),
  dimensionTimer: null,
  dimensionsRunning: false,
  cacheErrors: new Map<string, string>(),
  cacheProgress: new Map<string, CacheProgress>(),
  cacheActivity: new Map<string, () => void>(),
  contextError: null,
  healthProbe: null,
  owner: null,
  selfIdentity: null,
  nativeSelfIdentity: null,
  readRevision: 0,
  queue: undefined as unknown as Promise<void>,
  draining: false,
  writeError: null,
  overflowError: null,
  chatSearchEnabled: true,
  runtime: undefined,
  memory: undefined,
  ownerOK: (_value: unknown): _value is string => false
};
