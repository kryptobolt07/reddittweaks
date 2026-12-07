import { installMethods } from '../../core/install-methods';
import type {
  ArchiveDropdown,
  ArchiveFeedState,
  ArchiveGlobal,
  ArchiveOptions,
  ArchiveRead,
  ArchiveRedditRead,
  ArchiveSearch,
  ArchiveThreadState,
  ArchiveTimer,
  CommunityKind,
  CommunityMeta,
  FeedView,
  NsfwFilter,
  PhoneChoice,
  ThreadRoute
} from '../subreddit-archive-types';
import { avatarsMethods } from './avatars';
import { chipsMethods } from './chips';
import { commentSearchMethods } from './comment-search';
import { commentToolbarMethods } from './comment-toolbar';
import { commentTreeMethods } from './comment-tree';
import { communityMetaMethods } from './community-meta';
import { AUTO_RETRIES, AUTO_RETRY_WAITS } from './constants';
import { controlsMethods } from './controls';
import { archiveRead, defaultCommunityState, defaultSettings } from './data';
import { compact } from './dom';
import { feedLoadMethods } from './feed-load';
import { feedPositionMethods } from './feed-position';
import { feedRenderMethods } from './feed-render';
import { feedStateMethods } from './feed-state';
import { type FilterStateMethods, filterStateMethods } from './filter-state';
import { headerMethods } from './header';
import { lifecycleMethods } from './lifecycle';
import { mountMethods } from './mount';
import { navigationMethods } from './navigation';
import { noticeMethods } from './notice';
import { phoneOptionsMethods } from './phone-options';
import { threadRoute } from './routes';
import { searchPageMethods } from './search-page';
import { searchQueryMethods } from './search-query';
import { searchRenderMethods } from './search-render';
import { sidebarMethods } from './sidebar';
import { threadLoadMethods } from './thread-load';
import { threadRenderMethods } from './thread-render';

type LifecycleMethods = typeof lifecycleMethods;
type NoticeMethods = typeof noticeMethods;
type CommunityMetaMethods = typeof communityMetaMethods;
type MountMethods = typeof mountMethods;
type ThreadLoadMethods = typeof threadLoadMethods;
type ThreadRenderMethods = typeof threadRenderMethods;
type AvatarsMethods = typeof avatarsMethods;
type FeedPositionMethods = typeof feedPositionMethods;
type CommentToolbarMethods = typeof commentToolbarMethods;
type CommentSearchMethods = typeof commentSearchMethods;
type CommentTreeMethods = typeof commentTreeMethods;
type NavigationMethods = typeof navigationMethods;
type PhoneOptionsMethods = typeof phoneOptionsMethods;
type HeaderMethods = typeof headerMethods;
type SidebarMethods = typeof sidebarMethods;
type ControlsMethods = typeof controlsMethods;
type ChipsMethods = typeof chipsMethods;
type SearchPageMethods = typeof searchPageMethods;
type SearchRenderMethods = typeof searchRenderMethods;
type SearchQueryMethods = typeof searchQueryMethods;
type FeedStateMethods = typeof feedStateMethods;
type FeedLoadMethods = typeof feedLoadMethods;
type FeedRenderMethods = typeof feedRenderMethods;

export interface SubredditArchive
  extends LifecycleMethods,
    NoticeMethods,
    CommunityMetaMethods,
    MountMethods,
    ThreadLoadMethods,
    ThreadRenderMethods,
    AvatarsMethods,
    FeedPositionMethods,
    CommentToolbarMethods,
    CommentSearchMethods,
    CommentTreeMethods,
    NavigationMethods,
    PhoneOptionsMethods,
    HeaderMethods,
    SidebarMethods,
    FilterStateMethods,
    ControlsMethods,
    ChipsMethods,
    SearchPageMethods,
    SearchRenderMethods,
    SearchQueryMethods,
    FeedStateMethods,
    FeedLoadMethods,
    FeedRenderMethods {}
export class SubredditArchive {
  declare anchorFrame?: number;
  declare archive: ArchiveRead;
  declare autoRetries: number;
  declare autoRetryWaits: readonly number[];
  declare automatic?: boolean;
  declare avatarCandidates: Set<HTMLImageElement>;
  declare avatarIO?: IntersectionObserver;
  declare avatarRescan?: boolean;
  declare avatarSweep?: number;
  declare avatarUrls?: Map<string, Promise<string | null>>;
  declare avatarWatching: Set<HTMLImageElement>;
  declare cancelFeedRestore?: (() => void) | null;
  declare chipsEl: HTMLElement | null;
  declare chipsMedia?: MediaQueryList | null;
  declare communityState: NonNullable<ArchiveOptions['communityState']>;
  declare coverageEl?: HTMLElement | null;
  declare dateMenu: ArchiveDropdown | null;
  declare dead: boolean;
  declare enabled: boolean | null;
  declare feedScrollY?: number;
  declare feedStash?: {
    name: string;
    states: Map<string, ArchiveFeedState>;
    scrollY?: number;
    at: number;
  } | null;
  declare feedStashTimer?: ArchiveTimer;
  declare filters: RTFeedFilterState | null;
  declare flairFilter: string;
  declare footEl: HTMLElement | null;
  declare fx: RTFeedMenuContext;
  declare getOwner: () => string;
  declare headerEl: HTMLElement | null;
  declare initialHref: string;
  declare io?: IntersectionObserver | null;
  declare keptNavigation?: HTMLElement | null;
  declare keptNavigationController?: AbortController | null;
  declare kind: CommunityKind;
  declare layout: HTMLElement | null;
  declare listEl: HTMLElement | null;
  declare mainEl: HTMLElement | null;
  declare menuRows: { sort: Map<string, HTMLElement>; date: Map<string, HTMLElement> } | null;
  declare menuScrim?: HTMLElement | null;
  declare meta: CommunityMeta | null;
  declare metaName: string;
  declare mobileAboutEl: HTMLElement | null;
  declare mobileTab: string;
  declare mobileTabsEl: HTMLElement | null;
  declare mounted: {
    modal: HTMLElement;
    kind: CommunityKind;
    name: string;
    thread: ThreadRoute | null;
  } | null;
  declare mountedBefore?: boolean;
  declare name: string;
  declare navigation?: HTMLElement | null;
  declare navigationController?: AbortController | null;
  declare nsfwFilter: NsfwFilter;
  declare onChipsMedia: () => void;
  declare onDocClick: (event: MouseEvent) => void;
  declare onKey: (event: KeyboardEvent) => void;
  declare onRecords?: (records: MutationRecord[]) => void;
  declare onRoute: (event?: Partial<RTRouteDetail>) => void;
  declare onScroll: () => void;
  declare onSettings?: (changes: Record<string, RTStorageChange>, area: string) => void;
  declare onSettingsMessage?: (message: { scope?: string; action?: string }) => void;
  declare onThreadViewport: () => void;
  declare openMenuEl: HTMLElement | null;
  declare pendingRecords?: MutationRecord[] | null;
  declare phoneChoices?: {
    sorts: PhoneChoice[];
    dates: PhoneChoice[];
    types: { clear(): void; toggle(name: string): void };
    custom: () => void;
  };
  declare phoneOptionsBtn: HTMLButtonElement | null;
  declare phoneViewBtn: HTMLButtonElement | null;
  declare picker?: RCSDatePickerInstance | null;
  declare postersEl?: HTMLElement | null;
  declare readSettings: NonNullable<ArchiveOptions['readSettings']>;
  declare ready: Promise<void>;
  declare recentPosts?: Map<string, RTNormalizedPost>;
  declare reddit: ArchiveRedditRead;
  declare restoringFeed?: boolean;
  declare savedFeedAnchor?: {
    key: string;
    fullname?: string;
    offset: number;
    count: number;
    y: number;
  } | null;
  declare scanQueued?: boolean;
  declare scrollKeeper?: { pick(): void; check(): void; stop(): void } | null;
  declare search: ArchiveSearch | null;
  declare sentinel: HTMLElement | null;
  declare settingsRevision?: number;
  declare sidebarEl: HTMLElement | null;
  declare sidebarThread?: boolean;
  declare sortMenu: ArchiveDropdown | null;
  declare states: Map<string, ArchiveFeedState>;
  declare statsSignature?: string | null;
  declare statusTop: HTMLElement | null;
  declare stopPageObservation?: () => void;
  declare stylesAdopted: boolean;
  declare threadState?: ArchiveThreadState | null;
  declare threadViewport?: MediaQueryList | null;
  declare top: boolean;
  declare typeList?: RTTypeOptions;
  declare typeMenu: ArchiveDropdown | null;
  declare unsubscribeRoute?: () => void;
  declare viewBtn: HTMLButtonElement | null;
  declare viewType: FeedView;

  constructor({
    autoRetries = AUTO_RETRIES,
    autoRetryWaits = AUTO_RETRY_WAITS,
    readSettings = defaultSettings,
    getOwner = null,
    observe = true,
    communityState = defaultCommunityState,
    reddit = (...args: Parameters<ArchiveRedditRead>) =>
      globalThis.RTPostDiscovery?.redditRead?.(...args) as ReturnType<ArchiveRedditRead>,
    archive = archiveRead
  }: ArchiveOptions = {}) {
    this.autoRetries = autoRetries;
    this.autoRetryWaits = autoRetryWaits;
    this.readSettings = readSettings;
    this.communityState = communityState;
    this.reddit = reddit;
    this.archive = archive;
    this.getOwner =
      getOwner ||
      (() =>
        globalThis.RCSDirectory?.getOwner?.() ||
        (globalThis as ArchiveGlobal).RCSMessages?.getSelfIdentity?.()?.id ||
        '');
    this.enabled = null;
    this.stylesAdopted = false;
    this.mounted = null;
    this.search = null;
    this.states = new Map();
    this.top = false;
    this.openMenuEl = null;
    this.dead = false;
    this.meta = null;
    this.metaName = '';
    this.avatarCandidates = new Set();
    this.avatarWatching = new Set();
    this.onRoute = (event: Partial<RTRouteDetail> | undefined) => {
      if (event?.href && event.href === event.prevHref && event.navType !== 'pageshow') return;
      if (this.enabled || this.mounted || this.search) this.scan();
    };
    this.initialHref = location.href;
    this.onThreadViewport = () => {
      const mobile = this.threadViewport?.matches === true;
      this.threadState?.postEl?.querySelector('shreddit-post')?.toggleAttribute('compact-ui', mobile);
      const controls =
        this.threadState?.commentsEl?.querySelectorAll(
          'shreddit-comment-action-row, shreddit-comment-share-button'
        ) || [];
      for (const control of controls) control.toggleAttribute('is-desktop-viewport', !mobile);
    };
    // Record the feed position only while this community's feed path is showing (with or without rt_view:
    // the automatic preference opens the archive without it), never during navigation to a post.
    this.onScroll = () => {
      const m = this.mounted;
      if (
        m &&
        !m.thread &&
        !threadRoute() &&
        location.pathname.replace(/\/+$/, '').toLowerCase() === '/r/' + m.name.toLowerCase()
      ) {
        this.feedScrollY = scrollY;
        if (!this.anchorFrame)
          this.anchorFrame = requestAnimationFrame(() => {
            this.anchorFrame = 0;
            this.saveFeedAnchor();
          });
      }
    };
    addEventListener('scroll', this.onScroll, { passive: true });
    this.onDocClick = (event) => {
      if (this.openMenuEl && !this.openMenuEl.parentElement!.contains(event.target as Node))
        this.closeMenus();
    };
    this.onKey = (event) => {
      if (event.key === 'Escape' && this.openMenuEl) {
        const button = this.openMenuEl.parentElement!.querySelector('button');
        this.closeMenus();
        button?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('click', this.onDocClick, true);
    document.addEventListener('keydown', this.onKey, true);
    if (observe) {
      this.pendingRecords = [];
      this.scanQueued = false;
      this.onRecords = (records) => {
        if (this.dead || this.enabled === null) return;
        if (!this.enabled && !this.mounted && !this.search && !this.avatarWatching.size) return;
        let hasElement = false;
        for (const record of records) {
          if (record.addedNodes.length || record.removedNodes.length) {
            for (const node of record.addedNodes)
              if (node.nodeType === 1) {
                hasElement = true;
                break;
              }
            if (!hasElement)
              for (const node of record.removedNodes)
                if (node.nodeType === 1) {
                  hasElement = true;
                  break;
                }
          }
          if (hasElement) break;
        }
        if (!hasElement) return;
        if (this.pendingRecords && this.pendingRecords.length + records.length <= 200)
          this.pendingRecords.push(...records);
        else this.pendingRecords = null;
        if (this.scanQueued) return;
        this.scanQueued = true;
        queueMicrotask(() => {
          this.scanQueued = false;
          const batch = this.pendingRecords;
          this.pendingRecords = [];
          if (!this.dead) this.scan(batch || undefined);
        });
      };
      this.unsubscribeRoute = globalThis.RTCore?.routes?.subscribe(this.onRoute);
      if (!this.unsubscribeRoute) {
        window.addEventListener('popstate', this.onRoute as EventListener);
        document.addEventListener('reddit:route', this.onRoute as EventListener);
      }
      this.onSettings = (changes, area) => {
        if (area === 'local' && changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY]) this.loadSettings();
      };
      this.onSettingsMessage = (message) => {
        if (message?.scope === 'rt-posts' && message.action === 'settings-changed') this.loadSettings();
      };
      try {
        chrome.runtime?.onMessage?.addListener(this.onSettingsMessage);
      } catch {}
      try {
        chrome.storage?.onChanged?.addListener(this.onSettings);
      } catch {}
    }
    this.ready = this.loadSettings();
  }
}

installMethods(
  SubredditArchive,
  lifecycleMethods,
  noticeMethods,
  communityMetaMethods,
  mountMethods,
  threadLoadMethods,
  threadRenderMethods,
  avatarsMethods,
  feedPositionMethods,
  commentToolbarMethods,
  commentSearchMethods,
  commentTreeMethods,
  navigationMethods,
  phoneOptionsMethods,
  headerMethods,
  sidebarMethods,
  filterStateMethods,
  controlsMethods,
  chipsMethods,
  searchPageMethods,
  searchRenderMethods,
  searchQueryMethods,
  feedStateMethods,
  feedLoadMethods,
  feedRenderMethods
);
