import type {
  ChatRecord,
  TabState,
  SenderChoice,
  BackfillState,
  VirtualItem,
  ViewportSnapshot,
  RowCacheEntry,
  SuggestionOption,
  RoomControlTarget,
  DecoratedRoomTools
} from './types';
import { make, blockOutsideMenuActivation, button, icon, refreshButton, loadingSkeleton } from './helpers';
import type { viewportMethods } from './viewport';
import type { lifecycleMethods } from './lifecycle';
import type { layoutMethods } from './layout';
import type { queryMethods } from './query';
import type { controlsMethods } from './controls';
import type { backfillMethods } from './backfill';
import type { savedSearchMethods } from './saved-search';
import type { resultModelMethods } from './result-model';
import type { resultRowsMethods } from './result-rows';
import type { resultWindowMethods } from './result-window';
import type { keyboardMethods } from './keyboard';
import type { filtersMethods } from './filters';
import type { suggestionsMethods } from './suggestions';
import type { menusMethods } from './menus';
import type { navigationMethods } from './navigation';
import type { dataMethods } from './data';

type ViewportMethods = typeof viewportMethods;
type LifecycleMethods = typeof lifecycleMethods;
type LayoutMethods = typeof layoutMethods;
type QueryMethods = typeof queryMethods;
type ControlsMethods = typeof controlsMethods;
type BackfillMethods = typeof backfillMethods;
type SavedSearchMethods = typeof savedSearchMethods;
type ResultModelMethods = typeof resultModelMethods;
type ResultRowsMethods = typeof resultRowsMethods;
type ResultWindowMethods = typeof resultWindowMethods;
type KeyboardMethods = typeof keyboardMethods;
type FiltersMethods = typeof filtersMethods;
type SuggestionsMethods = typeof suggestionsMethods;
type MenusMethods = typeof menusMethods;
type NavigationMethods = typeof navigationMethods;
type DataMethods = typeof dataMethods;

export interface UnifiedSearch
  extends ViewportMethods,
    LifecycleMethods,
    LayoutMethods,
    QueryMethods,
    ControlsMethods,
    BackfillMethods,
    SavedSearchMethods,
    ResultModelMethods,
    ResultRowsMethods,
    ResultWindowMethods,
    KeyboardMethods,
    FiltersMethods,
    SuggestionsMethods,
    MenusMethods,
    NavigationMethods,
    DataMethods {
  chatRowHeight(chat?: ChatRecord): number;
}
export class UnifiedSearch {
  declare container: Element;
  declare cache: Map<string, ChatRecord>;
  declare adapter: RCSAdapterApi;
  declare kind: string;
  declare scope: string;
  declare filter: string;
  declare chatType: string;
  declare tabStates: Record<string, TabState>;
  declare from: string;
  declare sort: string;
  declare wholeWord: boolean;
  declare dates: { from?: string; to?: string };
  declare complete: boolean;
  declare loading: boolean;
  declare stoppedByUser: boolean;
  declare focused: boolean;
  declare searchDismissed: boolean;
  declare notice: string;
  declare query: string;
  declare owner: string;
  declare recent: string[];
  declare savedHits: RCSMessageRecord[];
  declare savedTotal: number;
  declare savedRooms: number;
  declare savedComplete: boolean;
  declare hasMore: boolean;
  declare searching: boolean;
  declare dirty: boolean;
  declare destroyed: boolean;
  declare suspended?: boolean;
  declare generation: number;
  declare active: string;
  declare navigating: boolean;
  declare selectedKey: string;
  declare selectedRoomId?: string;
  declare railKey?: string;
  declare dateLabel: string;
  declare imageCache: Map<string, { source: string; element: HTMLImageElement }>;
  declare summaries: Map<string, RCSMessageSummary>;
  declare senderChoicesCache: SenderChoice[] | null;
  declare senderSelfKey?: string;
  declare items: VirtualItem[];
  declare itemsByKey?: Map<string, VirtualItem>;
  declare itemsStamp?: string;
  declare itemsRevision?: number;
  declare totalHeight: number;
  declare renderedWindow?: string;
  declare rowCache: Map<string, RowCacheEntry>;
  declare dayRows?: Map<string, HTMLElement>;
  declare messageHeights: Map<string, number>;
  declare keyHeights?: Map<string, number>;
  declare messagePayloadRevision?: number;
  declare backfillTask: RCSDataTask<Partial<BackfillState>> | null;
  declare backfillState: BackfillState | null;
  declare backfillPlanKey: string;
  declare backfillCoverageKey: string;
  declare backfillStoppedKey: string;
  declare backfillPausedKey: string;
  declare backfillDoneKey: string;
  declare backfillTarget: number;
  declare backfillGeneration: number;
  declare backfillRefreshHeads?: boolean;
  declare mediaView: RCSMediaPreviewView | null;
  declare queryState: RCSGlobalSearchQueryState;
  declare availableMediaTypes: Set<string>;
  declare host: HTMLDivElement;
  declare shadow: ShadowRoot;
  declare bar: HTMLDivElement;
  declare field: HTMLDivElement;
  declare input: HTMLInputElement;
  declare clear: HTMLButtonElement;
  declare shortcut: HTMLElement;
  declare scopeBar: HTMLDivElement;
  declare scopeButtons: Record<string, HTMLButtonElement>;
  declare scopeCounts: Record<string, HTMLElement>;
  declare controls: HTMLDivElement;
  declare controlButtons: Record<string, HTMLButtonElement>;
  declare chips: HTMLDivElement;
  declare senderChips: HTMLElement;
  declare popover: HTMLDivElement;
  declare suggestions: HTMLDivElement;
  declare suggestionIndex: number;
  declare suggestionOptions?: SuggestionOption[];
  declare suggestionsAtBoundary?: boolean;
  declare suggestionPrefix?: string;
  declare toolbar: HTMLDivElement;
  declare datePicker?: RCSDatePickerInstance | null;
  declare panel: HTMLElement;
  declare status: HTMLElement;
  declare refresh: HTMLButtonElement;
  declare retryWrites?: boolean;
  declare summaryDirty?: boolean;
  declare summaryLoading?: boolean;
  declare coverageNote: HTMLElement;
  declare results: HTMLDivElement;
  declare composing: boolean;
  declare suppressNextSuggest: boolean;
  declare suggestionDismissedPrefix: string | null;
  declare pendingNavigation?: string;
  declare senderPickerDismissed?: boolean;
  declare queryPending?: boolean;
  declare queryTimer?: ReturnType<typeof setTimeout>;
  declare captureTimer?: ReturnType<typeof setTimeout> | null;
  declare previewTimer?: ReturnType<typeof setTimeout> | null;
  declare jumpRetry?: ReturnType<typeof setTimeout> | null;
  declare keyHandler: (event: KeyboardEvent) => void;
  declare shortcutHandler: (event: KeyboardEvent) => void;
  declare outside: (event: PointerEvent) => void;
  declare menuOutsideGuard: () => void;
  declare focusOutside: (event: FocusEvent) => void;
  declare lastScrollTop?: number;
  declare lastScrollAt?: number;
  declare scrollFrame?: number;
  declare mediaFrame?: number;
  declare ensureFrame?: number;
  declare savedUnsubscribe?: () => void;
  declare contextInvalidated?: boolean;
  declare importing?: boolean;
  declare savingPending?: boolean;
  declare cacheProgress?: RCSCacheProgress | null;
  declare cacheError?: string;
  declare savingError?: string;
  declare searchError?: string;
  declare directoryStarted?: boolean;
  declare resizeObserver?: ResizeObserver;
  declare nativeStyleChange: () => void;
  declare nativeStyleQueued?: boolean;
  declare nativeThemeObserver: MutationObserver | null;
  declare mountHeader?: Element | null;
  declare cacheVersion?: number;
  declare appearanceSignature?: string;
  declare appearanceReadAt?: number;
  declare nativeAppearance?: Record<string, string>;
  declare nativeRowHeight?: number;
  declare layoutViewport?: ViewportSnapshot | null;
  declare layoutDirty?: boolean;
  declare lastListHeight?: string;
  declare lastCalendarHeight?: string;
  declare messageWidth?: number;
  declare snippetMax?: number;
  declare visibleMessageCount?: number;
  declare visiblePeopleCount?: number;
  declare savedRefreshCost?: number;
  declare positionKey?: string;
  declare positionRevision?: number;
  declare returnViewport?: ViewportSnapshot | null;
  declare resumeViewport?: ViewportSnapshot | null;
  declare pendingResumeViewport?: ViewportSnapshot | null;
  declare anchoredTop?: number;
  declare topSpacer?: HTMLDivElement | null;
  declare bottomSpacer?: HTMLDivElement | null;
  declare carriedDay?: HTMLElement | null;
  declare loadingSkeleton?: HTMLDivElement | null;
  declare peopleCountCache?: Map<string, number>;
  declare countKey?: string;
  declare appliedKey?: string;
  declare inFlightKey?: string;
  declare inFlightPositionRevision?: number;
  declare inFlightRecords?: boolean;
  declare failedKey?: string;
  declare queued?: boolean;
  declare loadingMore?: boolean;
  declare backgroundSearch?: boolean;
  declare searchRevision?: number;
  declare savedMediaCounts?: Record<string, number> | null;
  declare mediaCountKey?: string;
  declare navigationNotice?: string;
  declare navigationGeneration?: number;
  declare jumpTask?: RCSDataTask | null;
  declare stopJumpScroll?: (() => void) | null;
  declare dataTask?: { promise: Promise<RCSDirectoryRenderedRecord[]>; cancel(): void } | null;
  declare previewTried?: Set<string>;
  declare previewResults?: Map<string, string>;
  declare previewQueue?: Set<string>;
  declare previewBusy?: boolean;
  declare changedMedia?: Set<string>;
  declare emptyShownFor?: string;
  declare revealAfterMeasure?: boolean;
  declare menuName?: string;
  declare filterSection?: string;
  declare pendingDateOperator?: { kind: string; prefix: string } | null;
  declare roomOnly?: boolean;
  declare room?: string;
  declare onProgrammaticInput?: () => void;
  declare messageFilterCounts?: () => Record<string, number> | null | undefined;
  declare static decorateMessageControl: (
    control: RoomControlTarget,
    options?: { cache?: Map<string, ChatRecord>; adapter?: RCSAdapterApi }
  ) => DecoratedRoomTools;
  declare static createRefreshButton: typeof refreshButton;
  declare static createLoadingSkeleton: typeof loadingSkeleton;
  constructor(
    container: Element,
    {
      cache = new Map(),
      adapter = globalThis.RCSAdapter as unknown as RCSAdapterApi,
      version = ''
    }: { cache?: Map<string, ChatRecord>; adapter?: RCSAdapterApi; version?: string } = {}
  ) {
    Object.assign(this, {
      container,
      cache,
      adapter,
      kind: 'list',
      scope: 'people',
      filter: 'all',
      chatType: 'all',
      tabStates: {},
      from: 'all',
      sort: 'newest',
      wholeWord: false,
      dates: { from: '', to: '' },
      complete: false,
      loading: false,
      stoppedByUser: false,
      focused: false,
      searchDismissed: false,
      notice: '',
      query: '',
      owner: '',
      recent: [],
      savedHits: [],
      savedTotal: 0,
      savedRooms: 0,
      hasMore: false,
      searching: false,
      dirty: false,
      destroyed: false,
      generation: 0,
      active: '',
      navigating: false,
      selectedKey: '',
      dateLabel: '',
      imageCache: new Map(),
      summaries: new Map(),
      senderChoicesCache: null,
      items: [],
      rowCache: new Map(),
      messageHeights: new Map(),
      backfillTask: null,
      backfillState: null,
      backfillPlanKey: '',
      backfillCoverageKey: '',
      backfillStoppedKey: '',
      backfillPausedKey: '',
      backfillDoneKey: '',
      backfillTarget: 20,
      backfillGeneration: 0
    });
    this.mediaView = globalThis.RCSMediaPreview
      ? new (RCSMediaPreview as RCSMediaPreviewApi).View({
          onResize: (record) => this.mediaResized(record)
        })
      : null;
    this.queryState = new RCSGlobalSearchModel.QueryState();
    this.availableMediaTypes = new Set(['image', 'gif', 'link']);
    this.host = make('div');
    this.host.dataset.rcsUi = 'list';
    this.host.dataset.rcsVersion = version;
    this.shadow = this.host.attachShadow({ mode: 'open' });
    this.shadow.append(
      make('style', '', globalThis.RCSUnifiedStyles || ''),
      make('style', '', globalThis.RCSDatePicker?.styles || '')
    );
    this.bar = make('div', 'bar unified-search');
    this.field = make('div', 'field search-input-row');
    const searchIcon = icon('Choose search scope', 'search', () => this.open());
    searchIcon.className = 'search-icon';
    this.input = make('input');
    this.input.type = 'search';
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;
    this.input.placeholder = 'Search chats';
    this.input.setAttribute('aria-label', 'Search chats and messages');
    this.input.setAttribute('aria-controls', 'rcs-unified-results');
    this.input.setAttribute('aria-describedby', 'rcs-unified-help');
    this.clear = icon('Clear search', 'close', () => this.clearQuery());
    this.clear.hidden = true;
    this.shortcut = make('kbd', 'search-shortcut', '/');
    this.field.append(searchIcon, this.input, this.clear, this.shortcut);
    const help = make(
      'span',
      'sr-only',
      'Search saved chats and messages. Use AND, OR, NOT, parentheses, a quoted phrase or from:me; Search tips are in Filters; the calendar filters message dates. Arrow keys navigate, Enter opens, Escape closes search.'
    );
    help.id = 'rcs-unified-help';
    this.scopeBar = make('div', 'scope scope-tabs');
    this.scopeBar.setAttribute('role', 'tablist');
    this.scopeBar.setAttribute('aria-label', 'Search scope');
    this.scopeButtons = {};
    this.scopeCounts = {};
    for (const [value, label] of [
      ['people', 'People'],
      ['all', 'All'],
      ['messages', 'Messages']
    ]) {
      const el = button('', 'scope-tab', () => this.setScope(value));
      el.append(make('span', 'scope-label', label));
      if (value !== 'all') {
        const count = make('small', 'scope-count');
        count.setAttribute('aria-hidden', 'true');
        el.append(count);
        this.scopeCounts[value] = count;
      }
      el.dataset.scope = value;
      el.setAttribute('role', 'tab');
      this.scopeButtons[value] = el;
      this.scopeBar.append(el);
    }
    this.controls = make('div', 'search-controls');
    this.controlButtons = {};
    for (const [name, label, shape] of [
      ['filter', 'Search filters', 'filter'],
      ['date', 'Filter messages by date', 'calendar']
    ]) {
      const el = icon(label, shape, () => (name === 'date' ? this.toggleDate() : this.showMenu(name)));
      el.className = 'control-pill ' + (name === 'date' ? 'date-icon' : 'filter-icon');
      el.dataset.control = name;
      el.setAttribute('aria-haspopup', name === 'date' ? 'dialog' : 'menu');
      el.setAttribute('aria-expanded', 'false');
      this.controlButtons[name] = el;
      this.controls.append(el);
    }
    this.chips = make('div', 'global-filter-rail active-filters');
    this.chips.hidden = true;
    this.chips.tabIndex = 0;
    this.chips.setAttribute('aria-label', 'Applied filters');
    this.senderChips = this.chips;
    this.popover = make('div', 'popover menu-popover');
    this.popover.hidden = true;
    this.suggestions = make('div', 'popover operator-suggestions');
    this.suggestions.id = 'rcs-operator-suggestions';
    this.suggestions.hidden = true;
    this.suggestions.setAttribute('role', 'listbox');
    this.suggestions.setAttribute('aria-label', 'Search operators and senders');
    this.suggestionIndex = -1;
    this.field.append(this.controls);
    this.toolbar = make('div', 'search-toolbar');
    this.toolbar.append(this.field);
    this.bar.append(this.toolbar, help, this.scopeBar, this.chips, this.popover, this.suggestions);
    if (globalThis.RCSDatePicker) {
      this.datePicker = new RCSDatePicker!({
        getAnchor: () => this.controlButtons.date.getBoundingClientRect(),
        getBounds: () => {
          const rect = this.container.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
        },
        onChange: (dates, label, selection) => {
          if (this.completeDateOperator(selection)) return;
          this.dates = dates;
          this.dateLabel = label;
          this.invalidate();
        },
        onClose: (restore) => {
          this.controlButtons.date.setAttribute('aria-expanded', 'false');
          if (restore) this.controlButtons.date.focus({ preventScroll: true });
        }
      });
      this.bar.append(this.datePicker.element);
    }
    this.panel = make('section', 'panel');
    this.panel.hidden = true;
    this.panel.setAttribute('aria-label', 'Chat and saved message search');
    const statusBar = make('div', 'results-status');
    this.status = make('span', 'status');
    this.status.setAttribute('role', 'status');
    this.status.setAttribute('aria-live', 'polite');
    this.refresh = refreshButton('Refresh saved results', () => {
      this.retryWrites = true;
      this.dirty = true;
      this.summaryDirty = true;
      this.stopBackfill(false);
      this.backfillDoneKey = this.backfillPausedKey = this.backfillStoppedKey = '';
      this.backfillRefreshHeads = true;
      this.loadSummaries();
      if (!this.searchingMode() || this.scope === 'people') this.ensureData(true);
      this.invalidate();
    });
    this.coverageNote = make('span', 'coverage-note');
    this.coverageNote.hidden = true;
    this.coverageNote.textContent = 'Partial history';
    this.coverageNote.title = 'Saved messages only: some conversation history may be missing.';
    statusBar.append(this.status, this.coverageNote, this.refresh);
    this.results = make('div', 'results results-viewport');
    this.results.id = 'rcs-unified-results';
    this.results.setAttribute('aria-label', 'Search results');
    this.results.tabIndex = -1;
    this.panel.append(statusBar, this.results);
    this.shadow.append(this.bar, this.panel);
    this.composing = false;
    this.suppressNextSuggest = false;
    this.suggestionDismissedPrefix = null;
    this.input.addEventListener('compositionstart', () => {
      this.composing = true;
      this.closeSuggestions();
    });
    this.input.addEventListener('compositionend', () => {
      this.composing = false;
    });
    this.input.addEventListener('paste', () => {
      this.suppressNextSuggest = true;
    });
    this.input.addEventListener('input', (event) => {
      if (this.searchDismissed) {
        this.searchDismissed = false;
        delete this.chips.dataset.filters;
      }
      this.pendingNavigation = '';
      this.senderPickerDismissed = false;
      this.queryPending = true;
      this.input.value = this.queryState.ingestDraft(this.input.value);
      this.query = this.queryValue();
      this.resetSearchPosition();
      this.active = '';
      this.input.removeAttribute('aria-activedescendant');
      clearTimeout(this.queryTimer);
      this.panel.hidden = !this.shouldShowResults();
      this.updateTypingControls();
      const suppress = Boolean(
        this.composing ||
          event?.isComposing ||
          this.suppressNextSuggest ||
          (typeof event?.inputType === 'string' &&
            /^(?:delete|insertFromPaste|insertFromDrop|history)/.test(event.inputType))
      );
      this.suppressNextSuggest = false;
      if (suppress) this.closeSuggestions();
      else this.suggest();
      this.queryTimer = setTimeout(() => {
        this.queryPending = false;
        this.invalidate();
      }, 180);
    });
    this.input.addEventListener('click', () => {
      this.senderPickerDismissed = false;
      this.focused = true;
      this.open(false);
    });
    this.input.addEventListener('focus', () => {
      this.senderPickerDismissed = false;
      this.focused = true;
      this.open(false);
    });
    this.keyHandler = (event) => this.onKey(event);
    this.shadow.addEventListener('keydown', this.keyHandler as EventListener, true);
    this.shortcutHandler = (event) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const path = event.composedPath(),
        target = path[0];
      if (
        path.some((node) =>
          (node as Element).matches?.(
            'input,textarea,select,[contenteditable]:not([contenteditable="false"])'
          )
        ) ||
        !this.adapter.visible?.(this.container)
      )
        return;
      if (
        !path.includes(this.container) &&
        !this.adapter.chatRoots?.().some((root) => root.contains?.(target as Node))
      )
        return;
      event.preventDefault();
      this.open();
    };
    document.addEventListener('keydown', this.shortcutHandler);
    this.outside = (event) => {
      const path = event.composedPath(),
        inPicker =
          path.includes(this.input) ||
          path.includes(this.field) ||
          path.includes(this.suggestions) ||
          path.includes(this.popover) ||
          path.includes(this.chips) ||
          path.includes(this.results);
      if (!inPicker && this.editingSender()) {
        this.senderPickerDismissed = true;
        this.panel.hidden = true;
        this.dismissSuggestions();
      }
      if (!path.includes(this.host)) {
        this.clearResultFocus();
        if (!this.suggestions.hidden) this.dismissSuggestions();
        this.closeMenu();
        if (this.datePicker?.open) this.datePicker.close(false);
        if (!this.inChatList(path)) this.dismissBrowse();
      }
    };
    document.addEventListener('pointerdown', this.outside);
    this.menuOutsideGuard = blockOutsideMenuActivation(
      () => !this.popover.hidden || Boolean(this.datePicker?.open),
      (path) => path.includes(this.popover) || path.includes(this.datePicker?.element!),
      () => {
        this.closeMenu();
        if (!this.suggestions.hidden) this.dismissSuggestions();
        if (this.datePicker?.open) this.datePicker.close(false);
      }
    );
    this.focusOutside = (event) => {
      const path = event.composedPath();
      if (!path.includes(this.host)) {
        this.clearResultFocus();
        if (!this.input.value.trim() && !this.inChatList(path)) this.dismissBrowse();
      }
    };
    document.addEventListener('focusin', this.focusOutside);
    this.results.addEventListener(
      'scroll',
      () => {
        if (this.suspended || this.destroyed) return;
        this.lastScrollTop = this.results.scrollTop;
        this.lastScrollAt = Date.now();
        if (this.scrollFrame) return;
        this.scrollFrame = requestAnimationFrame(() => {
          this.scrollFrame = 0;
          this.renderWindow();
          this.checkScrollLoad();
        });
      },
      { passive: true }
    );
    this.results.addEventListener(
      'wheel',
      (event) => {
        if (
          event.deltaY > 0 &&
          this.results.scrollTop + this.results.clientHeight >= this.totalHeight - 300
        ) {
          if (this.hasMore) this.searchSaved(true);
          else this.maybeLoadOlderOnScroll();
        }
      },
      { passive: true }
    );
    this.savedUnsubscribe = globalThis.RCSMessages?.subscribe((value) => {
      if (value?.contextInvalidated) {
        this.contextInvalidated = true;
        this.importing = this.savingPending = false;
        this.notice = value.error!;
        this.pendingNavigation = '';
        clearTimeout(this.captureTimer!);
        this.captureTimer = null;
        this.stopBackfill(false);
        this.updateControls();
        return;
      }
      if (value?.chatSearchEnabled === false) {
        this.stopBackfill(false);
        this.updateControls();
        return;
      }
      if (value?.owner && this.owner && value.owner !== this.owner && value.statusOnly) return;
      if (value?.importing !== undefined) this.importing = value.importing;
      if (value?.cacheProgress !== undefined) this.cacheProgress = value.cacheProgress;
      if (value?.cacheError !== undefined) this.cacheError = value.cacheError;
      if (value?.savingPending !== undefined) this.savingPending = value.savingPending;
      if (value?.statusOnly) {
        this.updateControls();
        return;
      }
      if (
        value?.owner &&
        ((this.owner && value.owner !== this.owner) ||
          (globalThis.RCSDirectory?.getOwner?.() && globalThis.RCSDirectory.getOwner() !== value.owner))
      ) {
        this.cache.clear();
        this.input.value = this.query = '';
        this.resetSaved();
        this.directoryStarted = false;
        this.stoppedByUser = false;
        this.render();
      } else if (value?.cleared) {
        this.recent = [];
        this.resetSaved();
        this.render();
      }
      this.summaryDirty = true;
      const filterRoomIds = this.parameters().roomIds;
      if (
        !value?.coverageChanged &&
        filterRoomIds &&
        Array.isArray(value?.roomIds) &&
        value.roomIds.length &&
        !value.roomIds.some((id) => filterRoomIds.includes(id))
      ) {
        if (this.shouldLoadSummaries()) this.loadSummaries();
        return;
      }
      this.dirty = true;
      this.scheduleSavedRefresh();
    });
    if (globalThis.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed || this.suspended) return;
        if (this.host.hidden && this.adapter.visible(this.container)) {
          this.sync();
          return;
        }
        this.updateLayout(true);
        this.makeItems();
        this.renderWindow();
      });
      this.resizeObserver.observe(container);
    }
    this.nativeStyleChange = () => {
      if (this.destroyed || this.suspended || this.nativeStyleQueued) return;
      this.nativeStyleQueued = true;
      queueMicrotask(() => {
        this.nativeStyleQueued = false;
        if (this.destroyed || this.suspended) return;
        this.updateLayout(true);
        this.makeItems();
        this.renderWindow();
      });
    };
    document.fonts?.addEventListener?.('loadingdone', this.nativeStyleChange);
    this.nativeThemeObserver = globalThis.MutationObserver
      ? new MutationObserver(this.nativeStyleChange)
      : null;
    this.nativeThemeObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style']
    });
    if (document.body)
      this.nativeThemeObserver?.observe(document.body, {
        attributes: true,
        attributeFilter: ['class', 'style']
      });
    this.sync();
    this.render();
    this.loadSummaries();
  }
}
