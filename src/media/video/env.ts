// Values of the original closure that are computed when the script runs; the entry assigns them before anything reads them.
export interface VideoEnv {
  Overlay: typeof RTVideoOverlay;
  SEARCH_TILE: string;
  SEARCH_RESULT: string;
  embedHosts: NonNullable<typeof RTEmbedHosts>;
  videoSettings: RTPostModel['videoSettings'];
  owner: (doc?: Document) => string;
}

export const env = {} as VideoEnv;
