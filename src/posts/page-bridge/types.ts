/* Type-only shapes shared by the page bridge modules (Reddit's MAIN world elements, held media, records). */

// --- Geometry ---

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

// --- Reddit's custom elements (members the bridge reads or patches) ---

export interface MediaController {
  beginDomReparent(): void;
  endDomReparent(): void;
  shouldPreserveMedia?(): boolean;
}

export interface RedditPlayer extends HTMLElement {
  mediaFbpController?: MediaController;
  mediaActionsController?: object;
  mediaVisibilityController?: { isVideoInView?(): boolean };
  mediaSyncController?: { _suppressVolumeSync?: boolean; muteForAutoplayRetry?(): void };
  volumeController?: { setVolume?(level: number): void };
  forceMuted?: boolean;
  playOutOfViewport?: boolean;
  pause?: (reason?: string, ...rest: unknown[]) => unknown;
  play?: () => unknown;
  load?: (mode: string) => Promise<unknown> | undefined;
}

export interface YTStateChange {
  data?: number;
}

export interface YTPlayer {
  getIframe(): HTMLIFrameElement | null;
  addEventListener(name: string, listener: (change: YTStateChange) => void): void;
  getPlayerState(): number;
  getCurrentTime(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  pauseVideo(): void;
  playVideo(): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  getVolume(): number;
  setVolume(volume: number): void;
}

export interface LiteYouTube extends HTMLElement {
  activate(): Promise<unknown> | void;
  getYTPlayer?(): Promise<YTPlayer | null | undefined>;
  playerPromise?: Promise<YTPlayer | null | undefined>;
}

export interface RedditEmbed extends HTMLElement {
  liteYoutubeElement?: LiteYouTube;
  hasActivatedYouTubePlayer?: boolean;
  pausePlayback?: (...args: unknown[]) => unknown;
  pauseYouTubePlayback?(): void;
  setupLoadObserver?: (...args: unknown[]) => unknown;
  loadObserver?: IntersectionObserver;
  loadObserverIntersectionCallback?: IntersectionObserverCallback;
  __rtSetupWrapped?: boolean;
  __rtPauseWrapped?: boolean;
}

export interface RedditPartial extends HTMLElement {
  isLoading?: boolean;
  loadContent?: () => unknown;
}

// --- YouTube and held-media records ---

export interface YTLevel {
  at?: number;
  asked?: { volume?: number; muted?: boolean };
  seen?: { volume?: number; muted?: boolean };
}

export interface RestoringYouTube {
  time: number;
  paused: boolean;
  muted: boolean;
  until: number;
}

export interface PendingYouTube {
  lite: LiteYouTube;
  promise: Promise<YTPlayer | null | undefined>;
}

export interface HeldMuted {
  level: number;
  onVolume: (event: Event) => void;
}

interface HeldBase {
  id: string;
  stage: HTMLElement;
  rect: Box;
  corner: number;
  scrollY: number;
  pinned: boolean;
  concealed: boolean;
  restorePause: () => void;
}

export interface HeldVideo extends HeldBase {
  player: RedditPlayer;
  slot: HTMLElement;
  controller: MediaController;
  lite?: undefined;
  vimeo?: undefined;
  embed?: undefined;
}

export interface HeldEmbed extends HeldBase {
  embed: RedditEmbed;
  lite: LiteYouTube | null;
  vimeo: HTMLElement | null;
  ifr: HTMLIFrameElement;
  player: YTPlayer | null;
  slot: HTMLElement | null;
  style: string | null;
  liteStyle: string | null;
  vimeoStyle: string | null;
  home: ParentNode | null;
  next: ChildNode | null;
}

export interface MiniMedia {
  node: RedditEmbed | RedditPlayer;
  player?: RedditPlayer;
  ifr?: HTMLIFrameElement;
  slot?: HTMLElement;
  dock: HTMLElement;
  controller?: MediaController;
  restorePause?: () => void;
  style: string | null;
  lite?: LiteYouTube | null;
  vimeo?: HTMLElement | null;
  liteStyle?: string | null;
  vimeoStyle?: string | null;
  home?: ParentNode | null;
  next?: ChildNode | null;
}

// --- Feed virtualization (Reddit's shreddit-feed controller) ---

export interface FeedEntry {
  node: HTMLElement;
  placeholder: HTMLElement;
  height: number;
}

export interface FeedVirtualization {
  host: RedditFeed;
  topStack: FeedEntry[];
  topPadding: number;
  _virtualizeTop?: (distance: number) => unknown;
}

export interface RedditFeed extends HTMLElement {
  virtualization?: FeedVirtualization;
}

export interface FeedRow {
  child: HTMLElement;
  top: number;
  bottom: number;
  height: number;
  placeholder: boolean;
}
