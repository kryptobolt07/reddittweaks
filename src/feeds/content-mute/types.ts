export type MuteSettings = Pick<
  RTSettings,
  | 'contentMuting'
  | 'muteCommentAction'
  | 'muteCommentReplies'
  | 'muteShowPeek'
  | 'muteHidePostBody'
  | 'muteSelection'
  | 'muteHome'
  | 'muteSubreddits'
  | 'muteProfiles'
  | 'muteSearch'
  | 'muteComments'
>;
export interface MuteWhere {
  ctxSub: string;
  profileUser: string;
  openPostId: string;
  permCid: string;
}
export interface ManagerPopup {
  name?: string;
  button?: HTMLElement;
  sheet?: RTFeedSheetHandle;
  el?: HTMLElement;
  place?: () => void;
  outside?: (event: Event) => void;
  onKey?: (event: KeyboardEvent) => void;
  searchTimer?: ReturnType<typeof setTimeout>;
}
export type CommunityEntry = RTContentMuteCommunity;
export interface MuteManager {
  dialog: HTMLDialogElement;
  card: HTMLElement;
  media: MediaQueryList | undefined;
  onMedia: () => void;
  controller: AbortController;
  patternInput: HTMLInputElement;
  popup: ManagerPopup | null;
  controls: Record<string, { button: HTMLButtonElement; caption: HTMLElement; wrap: HTMLElement }>;
  historyEntries: CommunityEntry[] | null;
  sync(): void;
  start(options?: RTContentMuteManagerStart): void;
}
export interface MuteChoices {
  list: HTMLElement;
  undo(): void;
}
