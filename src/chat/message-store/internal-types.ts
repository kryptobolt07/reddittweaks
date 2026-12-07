import type { MessageRecord, MsgRow, PersonRow, QueryDates, RoomRow, SearchFrom, StatsDelta } from './types';
import type { AccountProjection } from './projection';

/** The parts of Reddit Tweaks' search core this store reads. */
export interface MessageCore {
  foldedValue?(text: string): string;
  parseQuery(query: string): unknown;
  prepareQuery(parsed: unknown, options: object): (message: MessageRecord) => boolean;
  mediaKinds: Record<string, number>;
  mediaFlags(message: MessageRecord): number;
  relevanceScore(text: string, parsed: unknown, options?: { wholeWord?: boolean }): number;
  matches(text: string, wanted: string): boolean;
  wordAt(folded: string, needle: string, bounded: boolean): boolean;
  compilePlan(
    query: string,
    options: { from: SearchFrom; wholeWord: boolean; dates: QueryDates }
  ): SearchPlan;
}
export interface SenderInfo {
  self: boolean;
  sender: string;
  author: string;
  aliases: string[];
}
export interface SearchPlan {
  invalid?: boolean;
  impossible?: boolean;
  needsSenderInfo: boolean;
  needsSenderIdentity: boolean;
  fromMode: SearchFrom;
  anySenders?: string[] | null;
  timeRange: { start: number; end: number; active: boolean };
  requiredNeedles: Array<{ needle: string; bounded: boolean }>;
  structured: boolean;
  requiredMediaMask: number;
  parsed: unknown;
  matchIgnoreMedia(folded: string, time: number, flags: number, sender: SenderInfo | null): boolean;
  matchFinal(folded: string, time: number, flags: number, sender: SenderInfo | null): boolean;
}
/** A change applied to the cached column projection once a save has committed. */
export type ProjectionUpdate =
  | { kind: 'person'; person: PersonRow }
  | { kind: 'room'; room: RoomRow }
  | { kind: 'msg'; msg: MsgRow }
  | { kind: 'delete'; n: number; e: string };
export interface RankEntry {
  ordinal: number;
  id: string;
  roomId: string;
  time: number;
  score: number;
}
export type StoreTx = IDBTransaction | null | undefined;

export type ProjectionPatch = (projection: AccountProjection) => void;
export interface ProjectionLog extends Array<ProjectionPatch> {
  dropped?: boolean;
}
export interface StoreOptions {
  indexedDB?: IDBFactory | null;
  name?: string;
  legacyName?: string | null;
  legacy?: RCSLegacyV1BridgeInstance | null;
  onStatsDelta?: ((delta: StatsDelta) => void) | null;
  owner?: string;
  migrateLegacy?: boolean;
  trackChanges?: boolean;
  keepProjection?: (owner: string) => boolean;
  projectionBudget?: number;
}
