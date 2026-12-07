import { env } from './env';
import type { MuteSettings, MuteManager, MuteChoices } from './types';
import { normalizeSettings, defaultSend } from './settings';
import type { settingsMethods } from './settings-methods';
import type { applicationMethods } from './application';
import type { commentsMethods } from './comments';
import type { peekMethods } from './peek';
import type { quickMuteMethods } from './quick-mute';
import type { selectionToastMethods } from './selection-toast';
import type { managerLifecycleMethods } from './manager-lifecycle';
import type { managerMethods } from './manager';
import type { brokerMethods } from './broker';
import type { lifecycleMethods } from './lifecycle';

type SettingsMethods = typeof settingsMethods;
type ApplicationMethods = typeof applicationMethods;
type CommentsMethods = typeof commentsMethods;
type PeekMethods = typeof peekMethods;
type QuickMuteMethods = typeof quickMuteMethods;
type SelectionToastMethods = typeof selectionToastMethods;
type ManagerLifecycleMethods = typeof managerLifecycleMethods;
type ManagerMethods = typeof managerMethods;
type BrokerMethods = typeof brokerMethods;
type LifecycleMethods = typeof lifecycleMethods;

export interface Controller
  extends SettingsMethods,
    ApplicationMethods,
    CommentsMethods,
    PeekMethods,
    QuickMuteMethods,
    SelectionToastMethods,
    ManagerLifecycleMethods,
    ManagerMethods,
    BrokerMethods,
    LifecycleMethods {}

export class Controller {
  declare win: Window & typeof globalThis;
  declare doc: Document;
  declare stylesAdopted: boolean;
  declare send: RTContentMuteSend;
  declare readStoreFn: () => Promise<RTMuteStore | null>;
  declare dead: boolean;
  declare settings: MuteSettings;
  declare store: RTMuteStore;
  declare compiled: RTMuteCompiled;
  declare storeLoaded: boolean;
  declare storePromise: Promise<boolean> | null;
  declare nextExpiry: number;
  declare applied: WeakSet<Element>;
  declare openPost: { card: Element; hit: RTMuteHit } | null;
  declare hiddenPending: boolean;
  declare peekSync: number;
  declare peekActive: boolean;
  declare revealedComments: WeakSet<Element>;
  declare autoCollapsedComments: WeakSet<Element>;
  declare dismissedBanners: Set<string>;
  declare peekBar: HTMLElement | null;
  declare openPostBanner: HTMLElement | null;
  declare toast: HTMLElement | null;
  declare toastTimer: ReturnType<typeof setTimeout> | 0;
  declare mutedUnits: WeakSet<Element>;
  declare mutedCounts: RTContentMuteCounts;
  declare manager: MuteManager | null;
  declare lastRouteKey: string;
  declare scanFrame: number;
  declare unsubs: (() => void)[];
  declare onRouteChange: () => void;
  declare onHashChange: () => void;
  declare onDetailsToggle: (event: Event) => void;
  declare onPointerDownMenu: (event: Event) => void;
  declare onRuntimeMessage: RTMessageListener;
  declare onVisible: () => void;
  declare onPageShow: (event?: PageTransitionEvent) => void;
  declare observe: boolean;
  declare ready: Promise<MuteSettings>;
  declare watchingDom: boolean | undefined;
  declare mo: MutationObserver | undefined;
  declare peekLeaving: Element | null | undefined;
  declare shownSurface: RTSurface | undefined;
  declare arrivalAgain: (() => void) | undefined;
  declare here: boolean;
  declare muteChoices: MuteChoices | null | undefined;
  declare selectionTimer: ReturnType<typeof setTimeout> | undefined;
  declare selectionButton: HTMLButtonElement | null | undefined;
  declare onSelection: (() => void) | null | undefined;
  declare pagerPacer: RTFeedPagerPacer | undefined;
  declare seenPages: WeakSet<Element> | undefined;
  constructor({
    win = window as Window & typeof globalThis,
    doc = document,
    send = defaultSend,
    readSettings,
    readStore,
    observe = true
  }: RTContentMuteOptions = {}) {
    this.win = win;
    this.doc = doc;
    this.stylesAdopted = false;
    this.send = send;
    this.readStoreFn =
      readStore || (() => send({ action: 'get' }).then((r) => (r?.ok ? (r.store as RTMuteStore) : null)));
    this.dead = false;
    this.settings = normalizeSettings({});
    this.store = env.Model.normalizeStore(null);
    this.compiled = env.Model.compileRules(this.store);

    this.storeLoaded = false;
    this.storePromise = null;
    this.nextExpiry = 0;
    this.applied = new WeakSet(); // comments carrying anything of ours
    this.openPost = null;
    this.hiddenPending = false;
    this.peekSync = 0;

    this.peekActive = false;
    this.revealedComments = new WeakSet();
    this.autoCollapsedComments = new WeakSet();
    this.dismissedBanners = new Set(); // postId
    this.peekBar = null;
    this.openPostBanner = null;
    this.toast = null;
    this.toastTimer = 0;
    this.mutedUnits = new WeakSet();
    this.mutedCounts = { mutedPostCount: 0, mutedCommentCount: 0 };
    this.manager = null;
    this.lastRouteKey = (win.location?.pathname || '') + (win.location?.search || '');
    this.scanFrame = 0;
    this.unsubs = [];

    this.onRouteChange = () => this.onRoute();
    this.onHashChange = () => this.checkManagerFragment();
    this.onDetailsToggle = (event) => this.handleDetailsToggle(event);
    this.onPointerDownMenu = (event) => this.handleMenuOpen(event);
    this.onRuntimeMessage = (message, sender, respond) => this.handleBrokerMessage(message, sender, respond);

    win.addEventListener('hashchange', this.onHashChange);
    this.onVisible = () => {
      if (!this.doc.hidden && this.hiddenPending) {
        this.hiddenPending = false;
        this.scheduleScan();
      }
    };
    // A page kept for Back missed every change to the rules while it was away.
    this.onPageShow = (event?: PageTransitionEvent) => {
      if (event?.persisted && this.settings.contentMuting)
        this.loadStore(true).then(() => this.scheduleScan());
    };

    if (globalThis.chrome?.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(this.onRuntimeMessage);
    }

    this.observe = observe;
    const loadSettings = readSettings
      ? Promise.resolve(readSettings()).catch(() => ({}))
      : Promise.resolve({});
    this.ready = loadSettings.then(async (s) => {
      const configured = this.configure(s || {});
      if (this.settings.contentMuting) await this.loadStore();
      this.checkManagerFragment();
      return configured;
    });
  }
}
