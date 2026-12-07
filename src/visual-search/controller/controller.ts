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
  declare activeKey: any;
  declare activeSpecKey: any;
  declare baseNativeUrl: any;
  declare candidateRoot: any;
  declare clickChoice: any;
  declare dead: any;
  declare dispatchingRoute: any;
  declare enabled: any;
  declare fileInput: any;
  declare framePlayback: any;
  declare gen: any;
  declare hiddenNodes: any;
  declare hold: any;
  declare holdingOutgoing: any;
  declare host: any;
  declare hoveredPreview: any;
  declare lastUrl: any;
  declare leavingTimer: any;
  declare leavingToVisual: any;
  declare lensTimer: any;
  declare lightbox: any;
  declare localPreviewUrls: any;
  declare masonry: any;
  declare mediaChoice: any;
  declare mediaLensEnabled: any;
  declare moreIO: any;
  declare mountedMain: any;
  declare nativeMain: any;
  declare nativePosterPreviews: any;
  declare nativePreviewByTile: any;
  declare nativeTabBackup: any;
  declare nativeTabLinks: any;
  declare nativeUrl: any;
  declare nativeVideoLookups: any;
  declare nsfwDefault: any;
  declare onDocClick: any;
  declare onDocKeydown: any;
  declare onDocOut: any;
  declare onDocOver: any;
  declare onDocPaste: any;
  declare onDocPointerDown: any;
  declare onDocSubmit: any;
  declare onHoldEnd: any;
  declare onHoldMenu: any;
  declare onHoldMove: any;
  declare onMediaChange: any;
  declare onPageShow: any;
  declare onPlayerMessage: any;
  declare onRecords: any;
  declare onRoute: any;
  declare onScrollPause: any;
  declare onSettingsMsg: any;
  declare onStorage: any;
  declare onVisibility: any;
  declare openDropdown: any;
  declare outgoing: any;
  declare parkExpiry: any;
  declare parks: any;
  declare pendingPostScrollReset: any;
  declare pendingUpload: any;
  declare phoneMedia: any;
  declare playerSeq: any;
  declare players: any;
  declare pollTimer: any;
  declare postMenuEnabled: any;
  declare postScrollTimer: any;
  declare prepareImage: any;
  declare previewCandidates: any;
  declare previewScrollFrame: any;
  declare previewVisibility: any;
  declare progressBar: any;
  declare progressTimer: any;
  declare queued: any;
  declare queuedFrame: any;
  declare readSettings: any;
  declare ready: any;
  declare restoreFrame: any;
  declare restoreState: any;
  declare restoreTimer: any;
  declare restoreToken: any;
  declare returnInputHandler: any;
  declare returningFromOther: any;
  declare reverseSettings: any;
  declare reverseSig: any;
  declare scheduleEpoch: any;
  declare scrollTimer: any;
  declare send: any;
  declare settingsRetry: any;
  declare settingsRevision: any;
  declare settleTimer: any;
  declare state: any;
  declare stopDocumentObservation: any;
  declare stylesAdopted: any;
  declare suppressClickTarget: any;
  declare suppressClickTimer: any;
  declare suppressClickUntil: any;
  declare tabOriginals: any;
  declare tabShadowObserver: any;
  declare tabShadowTarget: any;
  declare uploadPopover: any;
  declare uploadPreviews: any;
  declare userScrolledRecently: any;
  declare videoBlobBytes: any;
  declare videoBlobs: any;
  declare videoFetches: any;
  declare videoIO: any;
  declare visualTabScrolled: any;
  declare waitingForReplacedMain: any;
  declare waitingTimer: any;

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
