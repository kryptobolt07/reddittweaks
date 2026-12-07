import { installMethods } from '../../core/install-methods';
import { routeMethods } from './route-methods';
import { hostMethods } from './host-methods';
import { restoreMethods } from './restore-methods';
import { loadMethods } from './load-methods';
import { uploadMethods } from './upload-methods';
import { hostViewMethods } from './host-view-methods';
import { resultMethods } from './result-methods';
import { previewMethods } from './preview-methods';
import { pointerMethods } from './pointer-methods';
import { lightboxMethods } from './lightbox-methods';
import { searchTabMethods } from './search-tab-methods';
import { postMethods } from './post-methods';
import { prepareImageBlob } from '../image-preparation';
import { MasonryGrid } from '../masonry-grid';
import { env } from './env';
import type {
  HoldState,
  LightboxState,
  NativeLookup,
  NativeTabBackup,
  OpenDropdown,
  Outgoing,
  Park,
  PlayerEntry,
  PreparedImage,
  PreviewEntry,
  ReadSettings,
  RestoreState,
  SettingsMessage,
  UploadPopover,
  VideoBlob,
  VisualSend,
  VisualState
} from './types';
import { defaultReadSettings, defaultSend, icon, isPhone, urlKey } from './helpers';

type RouteMethods = typeof routeMethods;
type HostMethods = typeof hostMethods;
type RestoreMethods = typeof restoreMethods;
type LoadMethods = typeof loadMethods;
type UploadMethods = typeof uploadMethods;
type HostViewMethods = typeof hostViewMethods;
type ResultMethods = typeof resultMethods;
type PreviewMethods = typeof previewMethods;
type PointerMethods = typeof pointerMethods;
type LightboxMethods = typeof lightboxMethods;
type SearchTabMethods = typeof searchTabMethods;
type PostMethods = typeof postMethods;

export interface VisualSearchController
  extends RouteMethods,
    HostMethods,
    RestoreMethods,
    LoadMethods,
    UploadMethods,
    HostViewMethods,
    ResultMethods,
    PreviewMethods,
    PointerMethods,
    LightboxMethods,
    SearchTabMethods,
    PostMethods {}
export class VisualSearchController {
  declare activeKey: string;
  declare activeSpecKey: string;
  declare baseNativeUrl: string;
  declare candidateRoot: HTMLElement | null | undefined;
  declare clickChoice: { visualClick: string; clickAudio: string; videoOpenPost: string };
  declare dead: boolean;
  declare dispatchingRoute: boolean;
  declare enabled: boolean;
  declare fileInput: HTMLInputElement | null;
  declare framePlayback: boolean | null;
  declare gen: number;
  declare hiddenNodes: Map<HTMLElement, HTMLElement['hidden']>;
  declare hold: HoldState | null;
  declare holdingOutgoing: boolean;
  declare host: HTMLElement | null;
  declare hoveredPreview: PreviewEntry | null;
  declare lastUrl: string;
  declare leavingTimer: number;
  declare leavingToVisual: string;
  declare lensTimer: number;
  declare lightbox: LightboxState | null;
  declare localPreviewUrls: Set<string>;
  declare masonry: MasonryGrid;
  declare mediaChoice: { video: string; gif: string };
  declare mediaLensEnabled: boolean;
  declare moreIO: IntersectionObserver | null;
  declare mountedMain: HTMLElement | null;
  declare nativeMain: WeakRef<HTMLElement> | null | undefined;
  declare nativePosterPreviews: HTMLElement | null | undefined;
  declare nativePreviewByTile: WeakMap<Element, HTMLElement>;
  declare nativeTabBackup: WeakMap<Element, NativeTabBackup>;
  declare nativeTabLinks: WeakMap<Element, string>;
  declare nativeUrl: string | undefined;
  declare nativeVideoLookups: Map<string, NativeLookup>;
  declare nsfwDefault: boolean;
  declare onDocClick: (event: MouseEvent) => void;
  declare onDocKeydown: (event: KeyboardEvent) => void;
  declare onDocOut: (event: PointerEvent) => void;
  declare onDocOver: (event: PointerEvent) => void;
  declare onDocPaste: (event: ClipboardEvent) => void;
  declare onDocPointerDown: (event: PointerEvent) => void;
  declare onDocSubmit: (event: Event) => void;
  declare onHoldEnd: (event: Event) => void;
  declare onHoldMenu: (event: Event) => void;
  declare onHoldMove: (event: PointerEvent) => void;
  declare onMediaChange: () => void;
  declare onPageShow: (event: PageTransitionEvent) => void;
  declare onPlayerMessage: (event: MessageEvent) => void;
  declare onRecords: ((records: MutationRecord[]) => void) | undefined;
  declare onRoute: (event?: Event) => void;
  declare onScrollPause: () => void;
  declare onSettingsMsg: (message: SettingsMessage, sender?: RTMessageSender) => void;
  declare onStorage: (changes: Record<string, RTStorageChange>, area: string) => void;
  declare onVisibility: () => void;
  declare openDropdown: OpenDropdown | null;
  declare outgoing: Outgoing | null;
  declare parkExpiry: number;
  declare parks: Map<string, Park>;
  declare pendingPostScrollReset: boolean;
  declare pendingUpload: string;
  declare phoneMedia: MediaQueryList | undefined;
  declare playerSeq: number;
  declare players: Map<string, PlayerEntry>;
  declare pollTimer: number;
  declare postMenuEnabled: boolean;
  declare postScrollTimer: number;
  declare prepareImage: (blob: Blob | null | undefined) => Promise<PreparedImage>;
  declare previewCandidates: Set<HTMLElement>;
  declare previewScrollFrame: number;
  declare previewVisibility: IntersectionObserver | null | undefined;
  declare progressBar: HTMLElement | null;
  declare progressTimer: number;
  declare queued: boolean;
  declare queuedFrame: number;
  declare readSettings: ReadSettings;
  declare ready: Promise<void>;
  declare restoreFrame: number;
  declare restoreState: RestoreState | null;
  declare restoreTimer: number;
  declare restoreToken: number;
  declare returnInputHandler: () => void;
  declare returningFromOther: boolean;
  declare reverseSettings: Partial<RTSettings> | undefined;
  declare reverseSig: string;
  declare scheduleEpoch: number;
  declare scrollTimer: number;
  declare send: VisualSend;
  declare settingsRetry: number;
  declare settingsRevision: number;
  declare settleTimer: number;
  declare state: VisualState | null;
  declare stopDocumentObservation: (() => void) | undefined;
  declare stylesAdopted: boolean;
  declare suppressClickTarget: EventTarget | null;
  declare suppressClickTimer: number;
  declare suppressClickUntil: number;
  declare tabOriginals: WeakMap<Element, Map<Element, string | null>>;
  declare tabShadowObserver: MutationObserver | null;
  declare tabShadowTarget: ShadowRoot | null;
  declare uploadPopover: UploadPopover | null;
  declare uploadPreviews: Map<string, string>;
  declare userScrolledRecently: boolean;
  declare videoBlobBytes: number;
  declare videoBlobs: Map<string, VideoBlob>;
  declare videoFetches: Map<string, Promise<string>>;
  declare videoIO: IntersectionObserver | null;
  declare visualTabScrolled: HTMLElement | null;
  declare waitingForReplacedMain: HTMLElement | null;
  declare waitingTimer: number;

  constructor({
    send = defaultSend,
    readSettings = defaultReadSettings,
    prepareImage = prepareImageBlob,
    observe = true
  } = {}) {
    this.send = send;
    this.readSettings = readSettings;
    this.prepareImage = prepareImage;
    this.dead = false;
    this.enabled = false;
    this.stylesAdopted = false;
    this.postMenuEnabled = false;
    this.mediaLensEnabled = false;
    this.settingsRevision = 0;
    this.settingsRetry = 0;
    this.gen = 0;
    this.pollTimer = 0;
    this.scrollTimer = 0;
    this.restoreFrame = 0;
    this.postScrollTimer = 0;
    this.progressTimer = 0;
    this.progressBar = null;
    this.restoreTimer = 0;
    this.restoreToken = 0;
    this.restoreState = null;
    this.leavingToVisual = '';
    this.leavingTimer = 0;
    this.reverseSig = '';
    this.queued = false;
    this.queuedFrame = 0;
    this.scheduleEpoch = 0;

    this.host = null;
    this.mountedMain = null;
    this.activeKey = '';
    this.activeSpecKey = '';
    this.lastUrl = location.href;
    this.state = null;
    this.hiddenNodes = new Map();
    this.tabOriginals = new WeakMap();
    this.tabShadowObserver = null;
    this.tabShadowTarget = null;
    this.visualTabScrolled = null;
    this.nativeTabBackup = new WeakMap();
    this.nativeTabLinks = new WeakMap();
    this.parks = new Map();
    this.uploadPreviews = new Map();
    this.outgoing = null;
    this.waitingForReplacedMain = null;
    this.waitingTimer = 0;
    this.dispatchingRoute = false;
    this.returningFromOther = false;
    this.pendingPostScrollReset = false;
    this.userScrolledRecently = false;
    this.baseNativeUrl = urlKey(location.href);

    this.openDropdown = null;
    this.uploadPopover = null;
    this.lightbox = null;
    this.hoveredPreview = null;
    this.videoBlobs = new Map();
    this.videoBlobBytes = 0;
    this.videoFetches = new Map();
    this.nativeVideoLookups = new Map();
    this.players = new Map();
    this.playerSeq = 0;
    this.framePlayback = null;
    this.clickChoice = { visualClick: 'post', clickAudio: 'muted', videoOpenPost: 'default' };
    this.mediaChoice = { video: 'default', gif: 'default' };
    this.settleTimer = 0;
    this.previewCandidates = new Set();
    this.nativePreviewByTile = new WeakMap();
    this.masonry = new MasonryGrid({
      isPhone,
      icon,
      playMark: () => env.Overlay.mark(document),
      gifMark: () => env.Filters?.svgIcon?.('gif-post-outline', 16),
      center: (node) => env.Overlay.center(node),
      renderCommunityIcon: (subreddit, node) => this.buildSubIcon(subreddit, node),
      isPreviewing: (media) => this.hoveredPreview?.media === media,
      observePreview: (media) => {
        if (this.candidateRoot === this.host) this.previewVisibility?.observe(media);
      },
      findSimilar: (item) => this.findSimilar(item),
      openLightbox: (item, anchor) => this.openLightbox(item, anchor),
      openTileOptions: (item, anchor) => this.openTileOptions(item, anchor)
    });
    this.localPreviewUrls = new Set();

    this.fileInput = null;
    this.returnInputHandler = () => {
      this.userScrolledRecently = true;
      this.stopScrollRestore();
      this.pendingPostScrollReset = false;
    };

    this.onDocClick = (event) => this.handleDocClick(event);
    this.onDocPointerDown = (event) => this.handlePointerDown(event);
    this.onHoldMove = (event) => {
      const hold = this.hold;
      if (hold && !hold.engaged && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 10)
        this.endHold(false);
    };
    this.onHoldEnd = (event) => this.endHold(event.type === 'pointerup');
    // A held clip is a preview, not a long press: no link menu or text selection.
    this.onHoldMenu = (event) => {
      if (this.hold) event.preventDefault();
    };
    this.onDocKeydown = (event) => this.handleKeydown(event);
    this.onDocOver = (event) => this.handlePointerOver(event);
    this.onDocOut = (event) => this.handlePointerOut(event);
    this.onDocSubmit = (event) => this.handleSearchSubmit(event);
    this.onDocPaste = (event) => this.handlePaste(event);
    this.onVisibility = () => this.handleVisibility();
    this.onRoute = (event) => this.handleRoute(event);
    this.onPageShow = (event) => {
      if (!event?.persisted || this.dead || !this.enabled || env.Model.parseVisualUrl(location.href)?.active)
        return;
      this.leavingToVisual = '';
      clearTimeout(this.leavingTimer);
      this.leavingTimer = 0;
      this.restorePlayer();
    };
    this.onPlayerMessage = (event) => this.handlePlayerMessage(event);
    this.onMediaChange = () => {
      this.closeDropdown();
      this.closeUploadPopover();
      if (this.host?.isConnected && this.state?.status === 'ready') this.renderHost();
    };
    this.onScrollPause = () => {
      if (this.hold && !this.hold.engaged) this.endHold(false);
      if (this.hoveredPreview && !this.videoIO && !this.previewScrollFrame) {
        this.previewScrollFrame = requestAnimationFrame(() => {
          this.previewScrollFrame = 0;
          if (this.enabled && this.hoveredPreview) this.checkVideoVisibility();
        });
      }
      if (this.host?.isConnected || this.nativePosterPreviews) this.settlePreviews();
    };

    this.phoneMedia = globalThis.matchMedia?.('(max-width: 767.98px)');
    this.phoneMedia?.addEventListener?.('change', this.onMediaChange);

    this.moreIO =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(
            (entries) => {
              if (entries.some((e) => e.isIntersecting)) this.loadMore();
            },
            { rootMargin: '600px 0px' }
          )
        : null;

    this.videoIO =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                if (!entry.isIntersecting || entry.intersectionRatio < 0.25) {
                  if (this.hoveredPreview?.media === entry.target) this.stopVideoPreview();
                }
              }
            },
            { threshold: [0, 0.25] }
          )
        : null;

    document.addEventListener('pointerdown', this.onDocPointerDown, true);
    document.addEventListener('pointermove', this.onHoldMove, true);
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, this.onHoldEnd, true);
    document.addEventListener('contextmenu', this.onHoldMenu, true);
    document.addEventListener('click', this.onDocClick, true);
    document.addEventListener('keydown', this.onDocKeydown, true);
    document.addEventListener('pointerover', this.onDocOver, true);
    document.addEventListener('pointerout', this.onDocOut, true);
    document.addEventListener('submit', this.onDocSubmit, true);
    document.addEventListener('paste', this.onDocPaste, true);
    document.addEventListener('visibilitychange', this.onVisibility);
    document.addEventListener('reddit:route', this.onRoute);
    window.addEventListener('message', this.onPlayerMessage);
    window.addEventListener('popstate', this.onRoute);
    window.addEventListener('pageshow', this.onPageShow);
    globalThis.navigation?.addEventListener('currententrychange', this.onRoute);
    window.addEventListener('scroll', this.onScrollPause, { passive: true });
    for (const evt of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      window.addEventListener(evt, this.returnInputHandler, { capture: true, passive: true });
    }

    if (observe) {
      this.onRecords = (records) => this.handleMutations(records);

      const runtime = (globalThis.browser || globalThis.chrome)?.runtime;
      const storage = (globalThis.browser || globalThis.chrome)?.storage;
      this.onStorage = (changes, area) => {
        if (area === 'local' && changes?.[env.SETTINGS_KEY])
          this.applySettings(changes[env.SETTINGS_KEY].newValue);
      };
      this.onSettingsMsg = (message, sender) => {
        if (sender?.id && runtime?.id && sender.id !== runtime.id) return;
        if (message?.scope === 'rt-posts' && message.action === 'settings-changed') {
          if (message.settings) this.applySettings(message.settings);
          else this.loadSettings();
        }
      };
      try {
        storage?.onChanged?.addListener(this.onStorage);
      } catch {}
      try {
        runtime?.onMessage?.addListener(this.onSettingsMsg);
      } catch {}
    }

    // A Back that loads the page afresh still finds the video where it was.
    this.ready = this.loadSettings().then(() => {
      if (!this.dead && this.enabled && !env.Model.parseVisualUrl(location.href)?.active)
        this.restorePlayer();
    });
  }
}

installMethods(
  VisualSearchController,
  routeMethods,
  hostMethods,
  restoreMethods,
  loadMethods,
  uploadMethods,
  hostViewMethods,
  resultMethods,
  previewMethods,
  pointerMethods,
  lightboxMethods,
  searchTabMethods,
  postMethods
);
