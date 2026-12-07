import type { UnifiedSearch } from './controller';

export interface MessagePreview {
  text?: string | null;
  timestamp?: number | string | null;
  seq?: number;
  stale?: boolean;
  authorSelf?: boolean | null;
  author?: string | null;
  groupName?: string;
  attachmentType?: string | null;
  attachmentPreview?: unknown;
  attachmentMime?: string | null;
  attachmentWidth?: number;
  attachmentHeight?: number;
}
export interface ChatRecord {
  id: string;
  name: string;
  type?: string;
  avatar?: string;
  href?: string;
  element?: Element;
  timestamp?: number | string;
  membership?: string;
  status?: string;
  unread?: boolean;
  isUnread?: boolean;
  unreadCount?: unknown;
  lastSeq?: string;
  lastPreview?: MessagePreview;
  participantIds?: string[];
  participants?: string[];
  aliases?: string[];
  identities?: RCSDirectoryIdentity[];
  identityPending?: boolean;
  historicalName?: boolean;
  accountUnavailable?: boolean;
  accountState?: RCSAccountState;
}
export interface TabState {
  filter: string;
  chatType: string;
  sort: string;
}
export interface SenderChoice {
  name: string;
  avatar: string;
  token: string;
  label: string;
  help: string;
  icon?: string;
  chat?: ChatRecord;
}
export interface SenderFilterItem {
  key?: string;
  value: string;
  token?: string;
  start?: number;
  end?: number;
}
export interface SearchParameters {
  query: string;
  from: string;
  wholeWord: boolean;
  sort?: string;
  dates: { from?: string; to?: string };
  roomIds?: string[];
}
export interface BackfillPlan {
  roomIds: string[] | null;
  excludeRoomIds: string[] | null;
  start: number;
  end: number;
  coverageKey: string;
  queryKey: string;
  earlyStop: boolean;
  queryCriteria: SearchParameters;
}
export interface BackfillState {
  queryKey: string;
  coverageKey: string;
  state: string;
  reason?: string;
  label?: string;
  watermark: number;
  searchedRooms: number;
  totalRooms: number;
  inaccessibleCount: number;
  unreadableCount: number;
  requestsUsed: number;
  rateLimited: boolean;
  certifiedCount?: number;
}
export interface VirtualItem {
  kind: string;
  key?: string;
  text?: string;
  query?: string;
  record?: ChatRecord | RCSMessageRecord | SenderChoice;
  chat?: ChatRecord;
  preview?: MessagePreview | null;
  height: number;
  offset: number;
  dayIndex: number;
  lastMessageIndex: number;
  messagePayload?: { text: string | null | undefined; preview: unknown; revision: number };
  renderKey?: string;
}
export interface ViewportSnapshot {
  top: number;
  key?: string;
  kind?: string;
  text?: string;
  within: number;
}
export interface RowCacheEntry {
  signature: string;
  node: HTMLElement;
  wrapper: HTMLElement;
}
export interface SuggestionOption {
  token: string;
  label: string;
  icon?: string;
  insert?: string;
  example?: string;
  dateMode?: string;
}
export interface RoomControlTarget {
  host: HTMLElement;
  input: HTMLInputElement;
  bar: HTMLElement;
  room: string;
  hits?: RCSMessageRecord[];
  dates?: { from?: string; to?: string };
  queryOptions?: { from?: string; wholeWord?: boolean; sort?: string };
  datePicker?: RCSDatePickerInstance | null;
  dateToggle?: HTMLButtonElement | null;
  dateChip?: HTMLElement | null;
  appliedFilters?: HTMLElement | null;
  results?: HTMLElement | null;
  status: HTMLElement;
  count?: HTMLElement | null;
  prev?: HTMLButtonElement | null;
  next?: HTMLButtonElement | null;
  active?: number;
  resultsDismissed?: boolean;
  inputPending?: boolean;
  tools?: DecoratedRoomTools;
  cancelInput?: () => void;
  flushInput?: () => void;
  ensureData: () => void;
  render: () => void;
  messageFilterCounts?: () => Record<string, number> | null;
}
export interface DecoratedRoomTools extends UnifiedSearch {
  overlay: HTMLDivElement;
  senderChips: HTMLElement;
  filterButton: HTMLButtonElement;
  valueOptions: SenderChoice[];
  valueIndex: number;
  roomRecord: ChatRecord | undefined;
  messageFilterCounts: () => Record<string, number> | null | undefined;
  renderValueChoices: () => boolean;
  onProgrammaticInput: () => void;
  onCompStart: () => void;
  onCompEnd: () => void;
  onPaste: () => void;
  onInput: (event: InputEvent) => void;
  onKeyboard: (event: KeyboardEvent) => void;
  onOutside: (event: PointerEvent) => void;
  onDate: () => void;
  destroy: () => void;
}
