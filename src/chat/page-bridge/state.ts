/* Shared mutable state of the chat page bridge. */
import type {
  BridgeJob,
  ConversationRecord,
  FreshRoomMeta,
  MatrixClient,
  NativeCaptureState,
  RawRoom,
  RsHostElement,
  WatchBinding,
  WeakOrDirectEventRef
} from './types';

export interface BridgeEnv {
  running: Map<string, BridgeJob>;
  knownConversations: Map<string, ConversationRecord>;
  knownOwner: string;
  watchedClient: MatrixClient | null;
  watchedHost: RsHostElement | null;
  watchBinding: WatchBinding | null;
  lastWatchedClient: WeakRef<MatrixClient> | undefined;
  watchedOwner: string;
  captureSignatures: Map<string, string>;
  capturedIdentities: Map<string, string>;
  capturedCoverage: Map<string, string>;
  clearBaselines: WeakMap<MatrixClient, { owner: string; rooms: Map<string, WeakOrDirectEventRef[]> }>;
  nativeCapture: NativeCaptureState | null | undefined;
  cacheConsumerReady: boolean;
  watchedSignature: string;
  knownRoomStates: Map<string, RawRoom>;
  changedRooms: Set<string>;
  profileChangedRooms: Set<string>;
  metadataVersion: number;
  histories: RCSHistoryStoreApi;
  matrixHint: WeakRef<RsHostElement> | undefined;
  backfillFreshnessAt: Map<string, { at: number; rooms: Map<string, FreshRoomMeta> }>;
  classifier: {
    wanted: Map<string, string[]>;
    running: boolean;
    nextAt: number;
    pausedUntil: number;
    strikes: number;
  };
}

export const env = {
  running: new Map<string, BridgeJob>(),
  knownConversations: new Map<string, ConversationRecord>(),
  knownOwner: '',
  watchedClient: null,
  watchedHost: null,
  watchBinding: null,
  lastWatchedClient: undefined,
  watchedOwner: '',
  captureSignatures: new Map<string, string>(),
  capturedIdentities: new Map<string, string>(),
  capturedCoverage: new Map<string, string>(),
  clearBaselines: new WeakMap<MatrixClient, { owner: string; rooms: Map<string, WeakOrDirectEventRef[]> }>(),
  nativeCapture: undefined,
  cacheConsumerReady: false,
  watchedSignature: '',
  knownRoomStates: new Map<string, RawRoom>(),
  changedRooms: new Set<string>(),
  profileChangedRooms: new Set<string>(),
  metadataVersion: 0,
  histories: undefined,
  matrixHint: undefined,
  backfillFreshnessAt: new Map<string, { at: number; rooms: Map<string, FreshRoomMeta> }>(),
  classifier: {
    wanted: new Map<string, string[]>(),
    running: false,
    nextAt: 0,
    pausedUntil: 0,
    strikes: 0
  }
} as unknown as BridgeEnv;
