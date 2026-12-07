// Shapes shared by the unread-comments modules. The values are kept in memory or session storage only.

export type UnreadSettings = Pick<
  RTSettings,
  | 'unreadComments'
  | 'unreadFeedBadge'
  | 'unreadDimVisited'
  | 'unreadUnvisitedTheme'
  | 'unreadBadgeHome'
  | 'unreadBadgeSubreddits'
  | 'unreadBadgeProfiles'
  | 'unreadBadgeSearch'
  | 'unreadMarkHome'
  | 'unreadMarkSubreddits'
  | 'unreadMarkProfiles'
  | 'unreadMarkSearch'
  | 'unreadDefaultMode'
  | 'unreadTheme'
  | 'unreadSkipOwn'
  | 'unreadTrackPrivate'
  | 'unreadRetentionDays'
  | 'unreadVisitLimit'
>;

export type UnreadSettingsInput = (Partial<RTSettings> & Record<string, unknown>) | null | undefined;

export type UnreadWindow = Window & typeof globalThis;

export type UnreadCutoffMode = 'visit' | 'preset' | 'off';

/** The highlight choice a thread keeps for the tab: which visit or window counts as the cutoff. */
export interface UnreadUiState {
  mode: UnreadCutoffMode;
  presetId: string;
  cutoffMs: number;
  onlyNew: boolean;
  manualCutoff: boolean;
  updatedAt: number;
}

/** One open thread: what the ledger knew when it was opened, and the choices made since. */
export interface UnreadSession {
  postId: string;
  owner: string;
  previousVisit: number;
  previousCount: number | null;
  previousVisits: number[];
  entry: RTThreadVisitEntry | null;
  incognitoSkipped: boolean;
  mode: UnreadCutoffMode;
  presetId: string;
  cutoffMs: number;
  onlyNew: boolean;
  manualCutoff?: boolean;
}

/** Looking for new comments among Reddit's "more comments" buttons, a few at a time. */
export interface UnreadSearch {
  key: string;
  left: number;
  clicked: WeakSet<Element>;
  waiting: WeakRef<Element> | null;
  since: number;
  timer: number;
}

export interface UnreadMoreButton {
  partial: Element;
  btn: HTMLButtonElement;
}

export interface UnreadBarParts {
  trigger: HTMLButtonElement;
  triggerText: HTMLSpanElement;
  triggerShort: HTMLSpanElement;
  countPill: HTMLSpanElement;
  actions: HTMLDivElement;
  onlyNewBtn: HTMLButtonElement;
  stepper: HTMLDivElement;
  prevBtn: HTMLButtonElement;
  nextBtn: HTMLButtonElement;
  markBtn: HTMLButtonElement;
  searchBtn: HTMLButtonElement;
  searchIcon: SVGSVGElement;
  searchText: HTMLSpanElement;
}

export interface UnreadMenuPopup {
  sheet?: RTFeedSheetHandle;
  el?: HTMLElement;
  place?: () => void;
  outside?: (event: Event) => void;
  onKey?: (event: KeyboardEvent) => void;
}

export interface UnreadCutoffItem {
  value: string;
  label: string;
  shortLabel: string;
  timestamp?: number;
  disabled?: boolean;
  hint?: string;
  tail?: string;
}

export interface UnreadCutoffOptions {
  latestVisit: UnreadCutoffItem;
  earlierVisits?: UnreadCutoffItem[];
  visitItems?: UnreadCutoffItem[];
  presets: UnreadCutoffItem[];
  offItem: UnreadCutoffItem;
  currentVal: string;
  currentLabel: string;
  timeSummary: string;
}

/** Where a feed card's comment count sits: in its shadow root, or in plain markup. */
export interface UnreadAnchor {
  root: ShadowRoot | null;
  container: Element;
  shadow: boolean;
}

export interface UnreadCardRef {
  id: string;
  ref: WeakRef<Element>;
}

export interface UnreadOptions {
  win?: UnreadWindow;
  doc?: Document;
  send?: (message: RTThreadVisitsMessage) => Promise<RTThreadVisitsReply | undefined>;
  readSettings?: () => Promise<Partial<RTSettings> | null> | Partial<RTSettings> | null;
  observe?: boolean;
}

export interface UnreadConfigureOptions {
  provisional?: boolean;
}

export interface UnreadBroadcast {
  scope?: string;
  action?: string;
  owner?: string;
  postId?: string;
  entry?: RTThreadVisitEntry | null;
}
