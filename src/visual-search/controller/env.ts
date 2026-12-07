import type { CommunityIconsApi, FeedSheetApi, PostMenuDomApi, VisualSearchModelApi } from './types';

// Values the original IIFE computed at load time from page globals. The entry assigns them before anything runs.
export interface VisualSearchEnv {
  Model: VisualSearchModelApi;
  Filters: typeof RTFeedFilters;
  Sheet: FeedSheetApi | undefined;
  MenuDOM: PostMenuDomApi | undefined;
  DownloadModel: typeof RTDownloadModel;
  CommunityIcons: CommunityIconsApi | undefined;
  Overlay: typeof RTVideoOverlay;
  SETTINGS_KEY: string;
  MAX_RESULTS: number;
  NATIVE_MEDIA_TILE: string;
}

export const env = {} as VisualSearchEnv;
