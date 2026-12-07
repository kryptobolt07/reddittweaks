// Shapes shared by the Videos controller and its method groups. Types only: nothing here exists at runtime.
import type { FrameCommand, FrameEvent, FrameKind } from '../embed-protocol';
import type { readPosters } from '../embed-posters';
import type { readAutoplayDisabled } from './stores';

export type MediaKind = 'video' | 'gif' | 'embed';
/** shreddit-player, shreddit-player-2, or a bare <video> (comments). */
export type Player = HTMLElement & { hasAudio?: boolean };
/** A shreddit-embed element. */
export type Embed = HTMLElement;
export type Frame = HTMLIFrameElement;
export type Win = Window & typeof globalThis;
export type VideoEl = HTMLVideoElement & { mozHasAudio?: boolean; webkitEnterFullscreen?(): void };
/** composedPath() entries: elements, plus the shadow roots and window an event also passes through. */
export type EventPath = HTMLElement[];
/** A handler typed for the event it expects, yet still assignable where addEventListener wants an EventListener. */
export type Listener = { bivarianceHack(event: Event): void }['bivarianceHack'];
export type ActivationEvent = PointerEvent & KeyboardEvent;
export type HoverEvent = Pick<
  PointerEvent,
  'type' | 'pointerType' | 'isTrusted' | 'buttons' | 'relatedTarget' | 'composedPath'
>;

export interface SavedVolume {
  volume: number;
  muted: boolean;
}
export interface LevelReport {
  volume?: number;
  muted?: boolean;
}
export interface Layout {
  box: DOMRect;
  embedPosition: string;
  litePosition: string | null;
}
export type DirectAccess = boolean | { core?: boolean; origins?: unknown } | null | undefined;
export type DirectGrant = { core?: boolean; origins: unknown[] };

export interface VideosOptions {
  doc?: Document;
  readSettings?: () => Promise<Partial<RTSettings> | null> | Partial<RTSettings> | null | undefined;
  readPreference?: typeof readAutoplayDisabled;
  readDirect?: (() => Promise<DirectAccess> | DirectAccess) | null;
  readVolume?: (() => Promise<SavedVolume | null> | SavedVolume | null) | null;
  saveVolume?: ((value: SavedVolume | null) => void) | null;
  observe?: boolean;
  landing?: string;
}

export interface FrameProgress {
  time: number;
  muted: boolean;
}
export interface SeekRequest {
  time: number;
  paused: boolean;
  muted: boolean;
  restore: boolean;
}
export interface FrameState {
  kind: FrameKind;
  queue: Map<string, string[]>;
  frame: Frame;
  load?: () => void;
  block?: boolean;
  direct?: boolean;
  lapsed?: boolean;
  noHello?: boolean;
  rendered?: boolean;
  readySeen?: boolean;
  probe?: boolean;
  playing?: boolean;
  played?: boolean;
  reported?: 'play' | 'pause';
  progress?: FrameProgress | null;
  level?: { volume?: number; muted: boolean };
  commandAt?: number;
  restoringUntil?: number;
  restoringPaused?: boolean;
  helloTimer?: number | null;
  drawTimer?: number | null;
  flushTimer?: number;
  probeTimer?: number;
  pendingStart?: { src: string | null; sound: boolean } | null;
  directSound?: FrameCommand | '';
  directPlayback?: FrameCommand | '';
  directSeek?: SeekRequest | null;
}

export interface Preview {
  video: VideoEl;
  muted: boolean;
  active: boolean;
  played: boolean;
  resumeTime: number;
  requested?: boolean;
}
export interface PreviewFrame {
  frame: Frame;
  src: string;
  kind: FrameKind | 'direct';
  position: string;
}
export interface EmbedPreview {
  embed: Embed;
  card: HTMLElement;
  view?: boolean;
  timer?: number;
  leave?: number;
  active?: boolean;
  playing?: boolean;
  direct?: boolean;
  ytDirect?: boolean;
  ytFrame?: Frame | null;
  frame?: PreviewFrame;
  layer?: HTMLElement | null;
  sound?: HTMLButtonElement | null;
  startedBeforeActivation?: boolean;
  reloadedAfterActivation?: boolean;
}

export interface AwayRecord {
  video: VideoEl;
  time: number;
  visible: boolean;
  loading?: boolean;
}
/** A WeakSet of elements that may also be asked about an element that was not found. */
export interface LooseElementSet {
  has(post: Element | null | undefined): boolean;
  add(post: Element): unknown;
  delete(post: Element): boolean;
}
export interface Mini {
  node: HTMLElement;
  slot: Element | null;
}
export interface SoundPrompt {
  button: HTMLButtonElement;
  target: HTMLElement;
  place: () => void;
}
export interface Hold2x {
  player: Player;
  video: VideoEl;
  x: number;
  y: number;
  rate: number;
  engaged: boolean;
  pill: HTMLElement | null;
  timer: number | null;
  host?: HTMLElement;
  hostPos?: string;
}
export interface HoldPreview {
  player: Player;
  overlayBtn: Element | null;
  x: number;
  y: number;
  engaged: boolean;
  wasPlaying: boolean;
  preloading: boolean;
  prevMuted: boolean | undefined;
  ringTimer: number;
  timer: number;
}
export interface WarmedPoster {
  image: HTMLImageElement;
  consumers: RTWeakElementMap<Embed, boolean>;
  cancel(abort?: boolean): void;
}

export type DirectPhase = 'start' | 'trial' | 'playing' | 'fallback';
export interface DirectVideo {
  player: Player;
  video: VideoEl | null;
  mode: RTVideoSettings['videoDirectOpen'];
  phase: DirectPhase;
  ended: boolean;
  requested?: boolean;
  prepareTimer?: number;
}
export interface DirectEmbed {
  embed: Embed;
  frame: Frame | null;
  mode: RTVideoSettings['videoDirectOpen'];
  phase: DirectPhase;
  ended: boolean;
  held?: boolean;
  trialTimer?: number;
}

export interface HandoffSaved {
  id: string;
  owner: string;
  at: number;
  time: number;
  muted: boolean;
  volume: number;
  rate: number;
}
/** What a handoff waiting for its post has in common, native video or embed. */
export interface PendingMedia {
  held?: boolean;
  reveal?: boolean;
  sourceCard?: HTMLElement | null;
  owner?: string;
  saved?: { owner: string };
  revealButtons?: WeakSet<HTMLElement>;
}
export interface PendingHandoff extends PendingMedia {
  saved: HandoffSaved;
  from?: string;
  reached: boolean;
  source?: Player;
  sourceVideo?: VideoEl;
  loadingVideo?: VideoEl;
  layoutTarget?: Player;
  layoutObserver?: ResizeObserver;
}
export interface EmbedResume {
  id: string;
  owner: string;
  at: number;
  generic: true;
  time: number;
  muted: boolean;
}
export interface EmbedPending extends PendingMedia {
  id: string;
  from: string;
  source: Embed;
  sourceCard: HTMLElement | null;
  reveal: boolean;
  owner: string;
  held?: boolean;
  generic?: boolean;
  sound?: PreviewFrame | null;
  frame?: Frame | null;
  resume?: EmbedResume | null;
  restart?: boolean;
}
export interface VisualContinue {
  id?: unknown;
  time?: unknown;
  source?: string;
  gif?: boolean;
  muted?: boolean;
}

export type PromoteAction = 'control' | 'here' | 'open' | 'inline';

export interface PostRestore {
  post: HTMLElement;
  url: string;
  disposed: boolean;
  dispose(): void;
}
export interface PlayerRestore extends PostRestore {
  player: Player;
  time: number;
  wantPaused: boolean;
  wantMuted: boolean;
  video: VideoEl | null;
  prepared: WeakSet<VideoEl>;
  heldFeedMuted: boolean;
  timer: number;
  obs: MutationObserver | null;
  suppressPlay(video: VideoEl): void;
}
export interface RestoreOptions {
  time: number;
  wantPaused: boolean;
  wantMuted: boolean;
  url: string;
}
export interface SavedMedia {
  kind?: string;
  time?: unknown;
  paused?: boolean;
  muted?: boolean;
  url?: string;
}
export type PostMediaTarget =
  | { kind: 'native'; player: Player; video: VideoEl | null }
  | { kind: 'youtube' | 'embed'; embed: Embed };
export interface PostMediaSnapshot {
  kind: 'native' | 'youtube' | 'embed';
  played: boolean;
  time: number;
  paused: boolean;
  muted: boolean;
}
export type { FrameCommand, FrameEvent, FrameKind };
