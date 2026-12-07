export interface DiscoveryEnv {
  M: RTPostModel;
  key: string;
  listIcons: Record<string, string>;
  loggedInOwner: (doc?: Document) => string;
  signedInName: string;
  viewedHistoryOn: boolean;
  earlySettingsUsed: boolean;
  REDDIT_ICONS: Record<string, string>;
  commentFadeObserver: ResizeObserver | undefined;
  tipsCard: {
    card: HTMLElement;
    input: HTMLInputElement | HTMLTextAreaElement;
    cleanup: () => void;
  } | null;
  generationSeq: number;
}

// Closure values of the former single-file script that are computed at runtime or reassigned.
export const env = {} as DiscoveryEnv;
