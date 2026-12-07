// Values the original IIFE computed at load time from page globals. The entry assigns them before anything runs.
export interface VisualSearchEnv {
  Model: any;
  Filters: any;
  Sheet: any;
  MenuDOM: any;
  DownloadModel: any;
  CommunityIcons: any;
  Overlay: any;
  SETTINGS_KEY: any;
  MAX_RESULTS: any;
  NATIVE_MEDIA_TILE: any;
}

export const env = {} as VisualSearchEnv;
