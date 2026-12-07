// Type-only shapes for the download model that the page UI, worker broker and Visual Search share. No runtime code.
export interface DownloadItem {
  kind: 'image' | 'video';
  url: string;
  width?: number;
  height?: number;
  bitrate?: number;
}

export interface ImageDimensions {
  width?: number;
  height?: number;
}

export type SizedImage = Element & {
  currentSrc?: string;
  naturalWidth?: number;
  naturalHeight?: number;
};

export interface ArchiveSource {
  url?: string;
  kind?: string;
  width?: unknown;
  height?: unknown;
}

export interface DownloadFileEntry {
  url: string;
  filename: string;
}

export interface DownloadMediaPlan {
  type: string;
  items: DownloadItem[];
}

export interface DownloadModelApi {
  readonly MAX_FILES: number;
  safeDownloadUrl(value: unknown): string;
  isRedditPage(value: unknown): boolean;
  safeFilename(value: unknown, fallback?: string): string;
  hasMediaSource(post: Element, type: string): boolean;
  mediaFor(post: Element | null | undefined): DownloadMediaPlan | null;
  labelFor(item: DownloadItem, index: number, total: number): string;
  galleryCurrent(post: Element | null | undefined): ({ index: number; url: string } & ImageDimensions) | null;
  captionFor(item: DownloadItem): string;
  filenameFor(post: Element | null | undefined, item: DownloadItem, index: number, total: number): string;
  filesFor(post: Element | null | undefined, items: unknown): { files: DownloadFileEntry[] };
  extensionOf(value: unknown): string;
}
