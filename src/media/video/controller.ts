import { installMethods } from '../../core/install-methods';
import { env } from './env';
import { ANY_EMBED, EMBED, embedOfFrame } from '../embed-frames';
import { readPosters } from '../embed-posters';
import { frameEvent, frameLevel } from '../embed-protocol';
import {
  MEDIA_NODES,
  NSFW_GATE,
  PLAYERS,
  POST_MEDIA,
  SOUND_CONTROL,
  UI_CONTROL_SEL,
  VOLUME_KEY
} from './constants';
import { closedThread, commentOf, landingPost, mediaKind, nativeRevealButton, postId } from './helpers';
import { parseSavedVolume, readAutoplayDisabled, readStoredVolume, writeStoredVolume } from './stores';
import { lifecycleMethods } from './lifecycle';
import { policyMethods } from './policy';
import { gesturesMethods } from './gestures';
import { scanMethods } from './scan';
import { previewMethods } from './preview';
import { framesMethods } from './frames';
import { coverMethods } from './cover';
import { postersMethods } from './posters';
import { embedMethods } from './embed';
import { handoffEmbedMethods } from './handoff-embed';
import { handoffMethods } from './handoff';
import { directMethods } from './direct';
import { visibilityMethods } from './visibility';
import { postHoldMethods } from './post-hold';
import { postRestoreMethods } from './post-restore';
import type {
  ActivationEvent,
  AwayRecord,
  DirectEmbed,
  DirectVideo,
  Embed,
  EmbedPending,
  EmbedPreview,
  EventPath,
  Frame,
  FrameState,
  Hold2x,
  HoldPreview,
  LevelReport,
  Listener,
  MediaKind,
  LooseElementSet,
  Mini,
  PendingHandoff,
  Player,
  PlayerRestore,
  PostRestore,
  Preview,
  SavedVolume,
  SoundPrompt,
  VideoEl,
  VideosOptions,
  VisualContinue,
  WarmedPoster,
  Win
} from './types';

type LifecycleMethods = typeof lifecycleMethods;
type PolicyMethods = typeof policyMethods;
type GesturesMethods = typeof gesturesMethods;
type ScanMethods = typeof scanMethods;
type PreviewMethods = typeof previewMethods;
type FramesMethods = typeof framesMethods;
type CoverMethods = typeof coverMethods;
type PostersMethods = typeof postersMethods;
type EmbedMethods = typeof embedMethods;
type HandoffEmbedMethods = typeof handoffEmbedMethods;
type HandoffMethods = typeof handoffMethods;
type DirectMethods = typeof directMethods;
type VisibilityMethods = typeof visibilityMethods;
type PostHoldMethods = typeof postHoldMethods;
type PostRestoreMethods = typeof postRestoreMethods;

export interface Videos
  extends LifecycleMethods,
    PolicyMethods,
    GesturesMethods,
    ScanMethods,
    PreviewMethods,
    FramesMethods,
    CoverMethods,
    PostersMethods,
    EmbedMethods,
    HandoffEmbedMethods,
    HandoffMethods,
    DirectMethods,
    VisibilityMethods,
    PostHoldMethods,
    PostRestoreMethods {}
export class Videos {
  declare _lastAttached?: Set<Player> | null;
  declare active: boolean;
  declare activeRestores: Set<PostRestore>;
  declare attached: WeakSet<Player>;
  declare autoplayDisabled: boolean | null;
  declare away: WeakMap<Player, AwayRecord>;
  declare cardOpen?: boolean;
  declare choice: RTVideoSettings;
  declare configured?: boolean;
  declare continued: WeakSet<VideoEl>;
  declare dead: boolean;
  declare detailEmbeds: Set<Embed>;
  declare direct: DirectVideo | null;
  declare directEmbed: DirectEmbed | null;
  declare directEmbedNone?: boolean;
  declare directKnown?: boolean;
  declare directOrigins: Set<string>;
  declare directReady: boolean;
  declare directScrollFrame?: number;
  declare doc: Document;
  declare dwellTimer?: number;
  declare ePreview?: EmbedPreview | null;
  declare embedAway: Set<Embed>;
  declare embedExpiry?: number;
  declare embedPending?: EmbedPending | null;
  declare endedAt: WeakMap<Player, number>;
  declare expiry?: number;
  declare fading: WeakMap<VideoEl, number>;
  declare feedEmbeds: Set<Embed>;
  declare feedSoundEmbeds: Set<Embed>;
  declare frameSources: WeakMap<object, WeakRef<Frame>>;
  declare frames: RTWeakElementMap<Frame, FrameState>;
  declare gesture: { at: number; path: EventPath };
  declare hold2x: Hold2x | null;
  declare holdPreview?: HoldPreview | null;
  declare hoverTimer?: number;
  declare hovered?: Player | null;
  declare io?: IntersectionObserver | null;
  declare landing: string;
  declare leaveTimer?: number;
  declare leftBehindTimers?: number[];
  declare levelRevision: number;
  declare levelled: WeakMap<object, number>;
  declare loadingPosters?: boolean;
  declare loopNeedsActivation?: boolean;
  declare loopOriginal?: WeakMap<VideoEl, boolean>;
  declare loops: Map<Player, VideoEl>;
  declare managedViewport: Set<HTMLElement>;
  declare menuHeldPosts: LooseElementSet;
  declare mini: Mini | null;
  declare miniDismissed: WeakSet<HTMLElement>;
  declare observe: boolean;
  declare onBack: () => void;
  declare onCommentToggle: (event: Event) => void;
  declare onContextMenu: Listener;
  declare onEmbedLevel: (event: Event) => void;
  declare onEmbedLink: Listener;
  declare onEmbedPaused: (event: Event) => void;
  declare onEmbedPlaying: (event: Event) => void;
  declare onFrameFocus: () => void;
  declare onFrameMessage: Listener;
  declare onGesture: Listener;
  declare onHover: Listener;
  declare onMiniDismissed: (event: Event) => void;
  declare onPageExit: () => void;
  declare onPointerEnd: Listener;
  declare onPointerMove: Listener;
  declare onPreviewActivation: Listener;
  declare onRemember: Listener;
  declare onRoute: () => void;
  declare onScroll: () => void;
  declare onTabVisibility: () => void;
  declare onViewerState: () => void;
  declare onVisualContinue: Listener;
  declare onVolumeStored: Listener;
  declare opening?: HTMLAnchorElement | null;
  declare pending?: PendingHandoff | null;
  declare playerRestores: WeakMap<Player, PlayerRestore>;
  declare players: Set<Player>;
  declare pointer?: { x: number; y: number };
  declare pointerTimer?: number;
  declare postRestores: WeakMap<HTMLElement, PostRestore>;
  declare posterDeferred: Set<Embed>;
  declare posterEpoch: number;
  declare posterFlush?: Promise<void> | null;
  declare posterIO?: IntersectionObserver | null;
  declare posterNodes: Set<HTMLElement>;
  declare posterQuality: Map<string, boolean>;
  declare posterTimer?: number | null;
  declare posterWanted: Map<string, string | null | undefined>;
  declare posters: Map<string, string[]>;
  declare preference: boolean | null;
  declare preparedPosters: WeakSet<HTMLElement>;
  declare previewNeedsActivation?: false | 'hover' | 'view';
  declare previewWatch?: number;
  declare previews: WeakMap<Player, Preview>;
  declare providerPosters: Set<string>;
  declare readDirect: VideosOptions['readDirect'];
  declare readPosters: typeof readPosters;
  declare readPreference: typeof readAutoplayDisabled;
  declare readVolume: () => Promise<SavedVolume | null> | SavedVolume | null;
  declare ready: Promise<void>;
  declare resultOpen?: { id: string; at: number } | null;
  declare retryPreview?: Player | null;
  declare revealedMediaGates: LooseElementSet;
  declare saveVolume: (value: SavedVolume | null) => void;
  declare savedVolume: SavedVolume | null;
  declare scanTimer?: number;
  declare settings: Partial<RTSettings>;
  declare settleTimer?: number;
  declare soundPrompt?: SoundPrompt | null;
  declare started: WeakSet<VideoEl>;
  declare stopDocumentObservation?: (() => void) | undefined;
  declare suppressClickTarget: HTMLElement | null;
  declare suppressClickUntil: number;
  declare touchQuery?: MediaQueryList;
  declare viewing?: boolean;
  declare visibilityReady: WeakMap<Player, number>;
  declare volumeSaveTimer: number | null;
  declare waitingForMediaDefinitions?: boolean;
  declare warmedPosters: Map<string, WarmedPoster>;
  declare watchedEmbeds: RTWeakElementMap<Embed, MutationObserver>;
  declare win: Win;
  constructor({
    doc = document,
    readSettings,
    readPreference = readAutoplayDisabled,
    readDirect = null,
    readVolume = null,
    saveVolume = null,
    observe = true,
    landing
  }: VideosOptions = {}) {
    this.doc = doc;
    this.win = doc.defaultView!;
    this.settings = {};
    this.autoplayDisabled = null;
    this.players = new Set();
    this.attached = new WeakSet();
    this.previews = new WeakMap();
    this.started = new WeakSet();
    this.continued = new WeakSet();
    this.gesture = { at: -Infinity, path: [] };
    this.dead = false;
    this.active = false;
    this.observe = observe;
    this.visibilityReady = new WeakMap();
    this.fading = new WeakMap();
    this.away = new WeakMap();
    this.loops = new Map();
    this.detailEmbeds = new Set();
    this.embedAway = new Set();
    this.feedEmbeds = new Set();
    this.feedSoundEmbeds = new Set();
    this.managedViewport = new Set();
    this.menuHeldPosts = new WeakSet();
    this.postRestores = new WeakMap();
    this.playerRestores = new WeakMap();
    this.activeRestores = new Set();
    this.revealedMediaGates = new WeakSet();
    this.miniDismissed = new WeakSet();
    this.mini = null;
    this.landing = landing ?? landingPost(this.win);
    this.direct = null;
    this.directEmbed = null;
    this.endedAt = new WeakMap();
    this.hold2x = null;
    this.suppressClickUntil = -Infinity;
    this.suppressClickTarget = null;
    this.savedVolume = null;
    this.volumeSaveTimer = null;
    this.levelRevision = 0;
    this.levelled = new WeakMap();
    this.readVolume = readVolume || (() => readStoredVolume(this.win));
    this.saveVolume = saveVolume || ((val) => writeStoredVolume(this.win, val));
    this.choice = env.videoSettings({});
    this.frames = new RTPostModel.WeakElementMap();
    this.frameSources = new WeakMap();
    this.posters = new Map();
    this.providerPosters = new Set();
    this.posterWanted = new Map();
    this.watchedEmbeds = new RTPostModel.WeakElementMap();
    this.posterNodes = new Set();
    this.preparedPosters = new WeakSet();
    this.warmedPosters = new Map();
    this.posterQuality = new Map();
    this.posterDeferred = new Set();
    this.posterEpoch = 0;
    this.readPosters = readPosters;
    this.onGesture = (event: PointerEvent) => {
      if (!this.active || this.dead) return;
      if (!event.isTrusted && !globalThis.__rtVideoControlTest) return;
      const path = event.composedPath() as EventPath;
      this.gesture = { at: performance.now(), path };
      if (this.direct) this.directGesture(event, path);
      if (this.directEmbed) this.directEmbedGesture(event, path);
      if (event.type === 'pointerdown') {
        // A press on a preview's own sound controls (mute button, volume slider) makes it the viewer's before the slider
        // moves, so the level set is kept (and remembered) instead of muted again by the preview.
        if (event.button === 0 && path.some((node) => node.matches?.(SOUND_CONTROL))) {
          const player = path.find((node) => node.matches?.(PLAYERS)),
            preview = player && this.previews.get(player);
          if (preview?.active && mediaKind(player) !== 'gif') this.promotePreview(player!, 'control');
        }
        if (this.holdFor2x) this.startHold2x(event, path);
        if (event.pointerType === 'touch' || event.pointerType === 'pen') this.startHoldPreview(event, path);
        return;
      }
      if (event.type === 'click' && event.button === 0) {
        if (
          performance.now() < this.suppressClickUntil &&
          (!this.suppressClickTarget || path.includes(this.suppressClickTarget))
        ) {
          this.suppressClickUntil = -Infinity;
          this.suppressClickTarget = null;
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        const gate = path.find((node) => node.matches?.(NSFW_GATE + '[blurred]'));
        const card = gate?.closest('shreddit-post[id]');
        if (
          card &&
          gate!.closest(POST_MEDIA) &&
          nativeRevealButton(gate!) &&
          (path as EventTarget[]).includes(gate!.shadowRoot!) &&
          card.id !== 't3_' + postId(this.win.location.pathname)
        ) {
          this.revealedMediaGates.add(gate!);
        }
      }
      const lite = path.find((node) => node.matches?.('lite-youtube,lite-vimeo')),
        embed = path.find((node) => node.matches?.(ANY_EMBED));
      if (
        event.type === 'click' &&
        event.button === 0 &&
        lite &&
        this.feedEmbed(embed) &&
        this.ePreview?.embed !== embed
      ) {
        embed!.dataset.rtEmbedUsed = '1';
        if (this.startMode('embed') !== 'default') this.watchFeedSound(embed!);
      }
      const player = path.find((node) => node.matches?.(MEDIA_NODES));
      if (!player || closedThread(player)) return;
      this.attach(player);
      const video = this.video(player);
      if (event.type === 'click' && event.button === 0) {
        this.handleVideoClick(player, video, event, path);
      } else if (video && !video.paused && this.previews.get(player)?.video !== video) {
        this.started.add(video);
      }
    };
    this.onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') this.pointer = { x: event.clientX, y: event.clientY };
      const held = this.holdPreview;
      if (held && !held.engaged && Math.hypot(event.clientX - held.x, event.clientY - held.y) > 10)
        this.endHoldPreview(false);
      if (!this.hold2x || this.hold2x.engaged) return;
      if (Math.hypot(event.clientX - this.hold2x.x, event.clientY - this.hold2x.y) > 10)
        this.endHold2x(false);
    };
    this.onPointerEnd = (event: PointerEvent) => {
      this.endHold2x(event.type === 'pointerup');
      this.endHoldPreview(event.type === 'pointerup');
    };
    this.onPreviewActivation = (event: ActivationEvent) => {
      if (!this.active || this.doc.hidden || (!event.isTrusted && !globalThis.__rtVideoControlTest)) return;
      if (
        event.type === 'keydown' &&
        (event.repeat || event.key === 'Escape' || event.metaKey || event.ctrlKey || event.altKey)
      )
        return;
      if (event.button > 0 || event.isPrimary === false || this.holdPreview || this.hold2x) return;
      // Taps on the selected player or on header/search/dialog/button UI controls are left alone.
      const activationPath = event.composedPath() as EventPath;
      if (activationPath.some((node) => node.matches?.(MEDIA_NODES + ',' + ANY_EMBED))) return;
      if (activationPath.some((node) => node.matches?.(UI_CONTROL_SEL))) return;
      const retryHover = this.previewNeedsActivation === 'hover';
      const retryInView =
        this.previewNeedsActivation === 'view' ||
        this.loopNeedsActivation ||
        [...this.loops.values()].some((video) => video.paused) ||
        (this.viewing && this.video(this.hovered!)?.paused);
      this.previewNeedsActivation = false;
      this.loopNeedsActivation = false;
      if (retryInView) this.pickInView(true, true);
      if (retryHover) this.recheckPointer();
      const preview = this.ePreview;
      if (
        preview?.active &&
        (preview.view || preview.startedBeforeActivation) &&
        !this.outsideViewport(preview.embed)
      )
        this.retryEmbedPreview(preview);
    };
    this.onViewerState = () => {
      if (this.doc.documentElement.hasAttribute('data-rt-vs-viewer')) {
        this.endHoldPreview(false);
        this.stopHover();
        for (const player of [...this.loops.keys()]) this.stopLoop(player);
      } else if (this.inView) this.settle();
      else this.recheckPointer();
    };
    this.onContextMenu = (event: MouseEvent) => {
      if (this.hold2x?.engaged || this.holdPreview) event.preventDefault();
    };
    this.onHover = (event: PointerEvent) => this.hover(event);
    this.onTabVisibility = () => {
      if (this.doc.hidden) {
        this.stopHover();
        this.endHold2x(false);
        for (const player of [...this.loops.keys()]) this.stopLoop(player);
        return;
      }
      // Granting Direct embed controls happens in the popup, away from this tab.
      this.refreshDirect();
      if (this.inView) this.settle();
      else this.recheckPointer();
    };
    this.onCommentToggle = (event) => {
      if (commentOf(event.target as Element | null)) this.syncCommentVisibility();
    };
    // Phones, like YouTube's feed: a preview starts once scrolling has stopped for a moment.
    this.onScroll = () => {
      if (this.hold2x && !this.hold2x.engaged) this.endHold2x(false);
      if (this.holdPreview && !this.holdPreview.engaged) this.endHoldPreview(false);
      if (
        this.ePreview?.embed &&
        (!this.ePreview.embed.isConnected || this.outsideViewport(this.ePreview.embed))
      )
        this.stopEmbed();
      if (this.inView) this.settle();
      else if (this.pointer) {
        this.win.clearTimeout(this.pointerTimer);
        this.pointerTimer = this.win.setTimeout(() => this.recheckPointer(), 150);
      }
      // At most once a frame, and not at all once a scan found no embed to start on this post.
      if (
        this.landing &&
        this.directOpen !== 'default' &&
        !this.directEmbedNone &&
        !this.directScrollFrame &&
        (!this.directEmbed || (this.directEmbed.phase === 'start' && !this.directEmbed.ended))
      )
        this.directScrollFrame = this.win.requestAnimationFrame(() => {
          this.directScrollFrame = 0;
          this.applyDirectEmbed(true);
        });
    };
    this.onRemember = (event: MouseEvent) => this.remember(event);
    this.onVisualContinue = (event: CustomEvent<VisualContinue>) => this.continueFromVisual(event.detail);
    this.onEmbedLink = (event: MouseEvent) => {
      const path = event.composedPath() as EventPath,
        embed = path.find((node) => node.matches?.(ANY_EMBED)),
        link = path.find((node) => node.matches?.('a[href]')) as HTMLAnchorElement | undefined;
      if (!embed || !link || !this.blockEmbedLinks(!this.isDetailEmbed(embed))) return;
      if (/^https?:/.test(link.href) && new URL(link.href).origin !== this.win.location.origin) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    this.onRoute = () => {
      this.previewNeedsActivation = this.loopNeedsActivation = false;
      this.hideSoundPrompt();
      this.endHoldPreview(false);
      this.stopHover();
      this.endHold2x(false);
      this.exitMini(false);
      this.clearPostRestores(true);
      this.handoff();
      this.adoptResultOpen();
      this.schedule();
      this.queueLeftBehind();
    };
    this.onBack = () => {
      this.previewNeedsActivation = this.loopNeedsActivation = false;
      this.stopHover();
      this.endHold2x(false);
      this.exitMini(false);
      this.clearPostRestores(true);
      this.clearHandoff();
      this.clearEmbedHandoff();
      this.directPlayer();
    };
    this.onMiniDismissed = (event) => {
      const node = event.target as HTMLElement | null;
      if (node) this.miniDismissed.add(node);
      if (this.mini?.slot) this.io?.unobserve(this.mini.slot);
      this.mini = null;
    };
    this.onPageExit = () => {
      const pending = this.activeHandoff();
      if (pending?.sourceVideo) {
        this.updatePlayback(pending);
        this.saveHandoff();
      }
      this.win.clearTimeout(this.expiry);
      this.pending?.layoutObserver?.disconnect();
      this.releaseHeldVideo();
      this.releaseHeldEmbed();
      this.exitMini(false);
      this.endHold2x(false);
      this.stopHover();
      this.pending = null;
    };
    // The page bridge reports a YouTube player that started (by its own controls, a preview or a continuation).
    this.onEmbedPlaying = (event) => {
      const embed = event.target as HTMLElement | null;
      if (!embed?.matches?.(EMBED)) return;
      if (this.embedPending?.held) {
        if (this.embedPending.source === embed) return;
        if (this.isDetailEmbed(embed)) {
          embed.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
          return;
        }
      }
      if (this.directEmbedBlocks(embed)) {
        embed.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
        return;
      }
      if (this.startMode('embed') === 'play' && this.feedEmbed(embed) && embed.dataset.rtEmbedUsed !== '1') {
        embed.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
        this.cover(embed, true);
        return;
      }
      if (this.ePreview?.embed === embed) this.ePreview.playing = true;
      if (this.ePreview?.embed !== embed) this.rememberedEmbedVolume(embed);
      this.exclusive(embed);
    };
    this.onEmbedPaused = (event) => {
      const embed = event.target as HTMLElement | null;
      if (embed?.matches?.(EMBED) && this.ePreview?.embed === embed) this.ePreview.playing = false;
    };
    // The page bridge reports a level the viewer set in a YouTube player.
    this.onEmbedLevel = (event) => {
      const embed = event.target as HTMLElement | null;
      if (!embed?.matches?.(EMBED)) return;
      let level: LevelReport | null = null;
      try {
        level = JSON.parse(embed.dataset.rtLevel!);
      } catch {}
      delete embed.dataset.rtLevel;
      if (level && this.ePreview?.embed !== embed) this.recordEmbedLevel(embed, level);
    };
    this.onVolumeStored = (event: StorageEvent) => {
      if (event.key === VOLUME_KEY) {
        try {
          this.takeSaved(parseSavedVolume(JSON.parse(event.newValue!)));
        } catch {}
      }
    };
    // Clicking into an embed's player moves focus into its iframe (the page sees a blur): that embed is in use, so other
    // videos pause (when singleVideo is on), and opening its post carries it over (when videoOpenPost is on).
    this.onFrameFocus = () =>
      this.win.setTimeout(() => {
        if (!this.active || this.dead) return;
        const active = this.doc.activeElement as HTMLElement | null;
        if (!active?.matches?.(ANY_EMBED)) return;
        if (this.directEmbed?.embed === active) this.endDirectEmbed();
        active.dataset.rtEmbedUsed = '1';
        this.dropShield(active);
        if (this.feedEmbed(active) && this.startMode('embed') !== 'default') this.watchFeedSound(active);
        this.exclusive(active);
      }, 0);
    this.onFrameMessage = (event: MessageEvent) => {
      if (!this.active || !event.source) return;
      let frame = this.frameSources.get(event.source)?.deref();
      if (
        !frame &&
        event.data?.rtMedia === 'hello' &&
        env.embedHosts?.allOrigins.includes(event.origin + '/*')
      ) {
        const candidate = this.findFrame(event.source);
        if (candidate && event.origin === this.embedOrigin(candidate)) frame = candidate;
      }
      if (!frame?.isConnected || frame.contentWindow !== event.source) return;
      const state = this.frameState(frame);
      if (event.data?.rtMedia && event.origin === this.embedOrigin(frame)) {
        const method = event.data.rtMedia;
        if (method === 'hello') {
          const first = !state.direct,
            embed = embedOfFrame(frame);
          state.direct = true;
          state.lapsed = false;
          state.pendingStart = null;
          state.queue.clear();
          // Visual search asks only a player whose script answers (visual-search.js, embedFrame).
          frame.dataset.rtDirect = 'true';
          if (typeof event.data.playing === 'boolean') state.playing = event.data.playing;
          if (state.playing) state.played = true;
          if (this.ePreview?.embed === embed && typeof event.data.playing === 'boolean')
            this.ePreview!.playing = event.data.playing;
          if (this.ePreview?.frame?.frame === frame) {
            // A preview that began behind the click layer continues layerless: the frame reports taps itself.
            const preview = this.ePreview;
            if (preview.active && !preview.direct) {
              preview.layer?.remove();
              preview.layer = null;
              preview.sound = null;
              preview.direct = true;
              this.postDirect(frame, 'preview', { on: true });
            }
            this.labelEmbedSound(preview);
          } else if (this.ePreview?.ytDirect && this.ePreview.embed === embed) {
            this.ePreview.ytFrame = frame;
            this.postDirect(frame, 'preview', { on: true });
          }
          this.win.clearTimeout(state.helloTimer!);
          state.helloTimer = null;
          this.framePolicy(frame, state.block, true);
          this.applyDirectEmbed();
          this.syncDirectEnhancements(frame);
          if (state.directSound) {
            this.postDirect(frame, state.directSound);
            state.directSound = '';
          }
          if (state.directSeek) {
            const req = state.directSeek;
            state.directSeek = null;
            this.postDirect(frame, 'seek', req);
          } else if (state.directPlayback) {
            this.postDirect(frame, state.directPlayback);
            state.directPlayback = '';
          } else if (this.embedPending?.frame !== frame) {
            if (this.embedPending?.held && this.isDetailEmbed(embed)) this.postDirect(frame, 'pause');
            else if (this.feedEmbed(embed) && this.startMode('embed') !== 'default')
              this.postDirect(frame, this.idleChoice(frame));
            else if (first) this.postDirect(frame, 'release');
          }
          if (this.isDetailEmbed(embed) && this.scrollAway !== 'default') this.manageViewport(embed!, true);
          if (event.data.rendered === true) this.embedRendered(frame, state);
          this.embedHandoff();
        } else if (state.direct && method === 'rendered') this.embedRendered(frame, state);
        else if (state.direct && method === 'progress') {
          const { time, muted } = event.data;
          if (Number.isFinite(time) && time >= 0 && time <= 86400 && typeof muted === 'boolean')
            state.progress = { time, muted };
        } else if (state.direct && method === 'level') {
          if (!(this.ePreview?.embed === embedOfFrame(frame)))
            this.recordEmbedLevel(frame, { volume: event.data.volume, muted: event.data.muted });
        } else if (state.direct && ['play', 'pause'].includes(method))
          this.framePlayback(frame, state, method, event.data.user === true, event.data.restore === true);
        else if (state.direct && (method === 'tap' || method === 'take')) {
          const preview = this.ePreview;
          if (preview?.active && (preview.frame?.frame === frame || preview.ytFrame === frame)) {
            if (method === 'tap') this.useEmbed(preview, false);
            // A press on the player's own controls: it is the viewer's as it stands, with whatever that press did to it.
            else this.promoteEmbed(preview, false, false, true);
          }
        }
        return;
      }
      if (state.direct) return;
      const level = frameLevel(state.kind, event.data);
      if (level) this.frameLevelReport(frame, state, level);
      const kind = frameEvent(state.kind, event.data);
      if (kind && !state.readySeen) {
        state.readySeen = true;
        state.pendingStart = null;
        this.flushFrameCommands(frame, state);
        this.subscribe(frame, state);
      }
      this.framePlayback(frame, state, kind);
    };
    this.readPreference = readPreference;
    this.preference = null;
    // Whether direct embed controls are on: then a player that starts by itself is held on its first frame, not unloaded.
    this.directReady = false;
    this.readDirect = readDirect;
    this.directOrigins = new Set();
    const direct = Promise.resolve(readDirect?.()).then(
      (value) => this.setDirect(value),
      () => {}
    );
    const vol = Promise.resolve(this.readVolume?.()).then(
      (value) => {
        if (value && typeof value === 'object') this.savedVolume = value;
      },
      () => {}
    );
    this.ready = Promise.all([readSettings?.(), direct, vol]).then(
      ([s]) => {
        this.configure(s || {});
      },
      () => this.configure({})
    );
  }
  isPassive(c: RTVideoSettings = this.choice): boolean {
    return (
      c.videoStart === 'default' &&
      c.embedStart === 'default' &&
      c.gifStart === 'default' &&
      c.mediaClickAction === 'default' &&
      c.embedBlockLinks === 'off' &&
      !c.singleVideo &&
      !c.volumeMemory &&
      c.videoScrollAway === 'default' &&
      c.videoOpenPost === 'default' &&
      !c.holdFor2x &&
      c.loopPolicy === 'default' &&
      c.streamQuality === 'auto' &&
      (c.videoDirectOpen || 'default') === 'default'
    );
  }
  startMode(kind: MediaKind, settings: RTVideoSettings = this.choice): RTMediaStartMode {
    return settings[(kind + 'Start') as `${MediaKind}Start`];
  }
}

installMethods(
  Videos,
  lifecycleMethods,
  policyMethods,
  gesturesMethods,
  scanMethods,
  previewMethods,
  framesMethods,
  coverMethods,
  postersMethods,
  embedMethods,
  handoffEmbedMethods,
  handoffMethods,
  directMethods,
  visibilityMethods,
  postHoldMethods,
  postRestoreMethods
);
