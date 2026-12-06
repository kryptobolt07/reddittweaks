// Values of the original closure that are computed when the script runs; the entry assigns them before anything reads them.
export interface VideoEnv {
  Overlay: any;
  SEARCH_TILE: string;
  SEARCH_RESULT: string;
  embedHosts: any;
  videoSettings: RTPostModel['videoSettings'];
  owner: (doc?: any) => string;
}

export const env = {} as VideoEnv;
