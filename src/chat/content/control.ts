import { installMethods } from '../../core/install-methods';
import { css } from './constants';
import { controlLayoutMethods } from './control-layout';
import { env } from './env';
import { icon, node, releaseSavedRoom, svgIcon } from './helpers';
import { navigationMethods } from './navigation';
import { renderResultsMethods } from './render-results';
import { savedSearchMethods } from './saved-search';
import type {
  ChatKind,
  ChatRecord,
  DateRange,
  HiddenHeader,
  ImageViewport,
  KeyShadowRoot,
  QueryOptions,
  ResultRow,
  RoomItem,
  RoomMeasurement,
  RoomSavedRead,
  RoomSnapshot,
  SearchScope,
  ChatTools
} from './types';

type SavedSearchMethods = typeof savedSearchMethods;
type ControlLayoutMethods = typeof controlLayoutMethods;
type RenderResultsMethods = typeof renderResultsMethods;
type NavigationMethods = typeof navigationMethods;

export interface SearchControl
  extends SavedSearchMethods,
    ControlLayoutMethods,
    RenderResultsMethods,
    NavigationMethods {}

export class SearchControl {
  declare container: HTMLElement;
  declare kind: ChatKind;
  declare room: string;
  declare cache: Map<string, ChatRecord>;
  declare active: number;
  declare hits: ChatRecord[];
  declare loading: boolean;
  declare complete: boolean;
  declare rows: Map<string, ResultRow>;
  declare browseOpen: boolean;
  declare renderLimit: number;
  declare lastQuery: string | undefined;
  declare scope: SearchScope;
  declare savedHits: ChatRecord[];
  declare savedTotal: number;
  declare savedGeneration: number;
  declare savedOwner: string | null | undefined;
  declare savedLoading: boolean;
  declare mediaView: RCSMediaPreviewView | null;
  declare pendingAvatarSources: Map<Element, string>;
  declare host: HTMLElement;
  declare toggle: HTMLButtonElement;
  declare bar: HTMLElement;
  declare back?: HTMLButtonElement;
  declare appliedFilters: HTMLElement;
  declare input: HTMLInputElement;
  declare clear: HTMLButtonElement;
  declare resultsDismissed: boolean;
  declare dates: DateRange | undefined;
  declare datePicker: RCSDatePickerInstance;
  declare dateToggle: HTMLButtonElement;
  declare dateChip: HTMLElement;
  declare dateChipLabel: HTMLButtonElement;
  declare dateRemove: HTMLButtonElement;
  declare dateLabel: string | undefined;
  declare dateCompleteKey: string | undefined;
  declare panel: HTMLElement;
  declare status: HTMLElement;
  declare meta: HTMLElement;
  declare load: HTMLButtonElement;
  declare results: HTMLElement;
  declare coverage: HTMLElement;
  declare scopeBar: HTMLElement;
  declare triggerHost?: HTMLElement;
  declare trigger?: HTMLButtonElement;
  declare headerActions?: RCSRoomHeaderActionsInstance;
  declare avatarObserver: IntersectionObserver;
  declare lastScrollAt?: number;
  declare scrollFrame?: number;
  declare shortcut: (event: KeyboardEvent) => void;
  declare outside: (event: Event) => void;
  declare resizeObserver?: ResizeObserver;
  declare savedUnsubscribe?: () => void;
  declare tools?: ChatTools;
  declare count?: HTMLElement;
  declare prev?: HTMLButtonElement;
  declare next: HTMLButtonElement;
  declare inputPending: boolean | undefined;
  declare inputTimer: ReturnType<typeof setTimeout> | null | undefined;
  declare preparingSearch: number | undefined;
  declare loadingSkeleton?: HTMLElement;
  declare resultsUpdateTimer: ReturnType<typeof setTimeout> | null | undefined;
  declare imageViewport: ImageViewport | null | undefined;
  declare savedKey: string | undefined;
  declare savedTimer: ReturnType<typeof setTimeout> | undefined;
  declare savedDirty: boolean | undefined;
  declare savedHasMore: boolean | undefined;
  declare savedStats: { rooms?: number; messages?: number } | undefined;
  declare savedImporting: boolean | undefined;
  declare savedSavingError: string | undefined;
  declare savedPersistent: boolean | undefined;
  declare savedCaptureIncomplete: boolean | undefined;
  declare roomSavedKey: string | undefined;
  declare roomSavedRead: RoomSavedRead | null | undefined;
  declare roomSavedPromise: Promise<void> | undefined;
  declare roomReadTimer: ReturnType<typeof setTimeout> | null | undefined;
  declare roomReadDirty: boolean | undefined;
  declare roomDiskMode: boolean;
  declare roomDiskSnapshot: RoomSnapshot | null | undefined;
  declare roomDiskFailure: string | undefined;
  declare roomItems: RoomItem[] | null | undefined;
  declare roomMeasurements: Map<string, RoomMeasurement>;
  declare roomTotalHeight: number;
  declare roomWindowContext: string | undefined;
  declare roomTopSpacer: HTMLElement;
  declare roomBottomSpacer: HTMLElement;
  declare queryOptions: QueryOptions | undefined;
  declare contextInvalidated: boolean | undefined;
  declare notice: string | undefined;
  declare progress: string;
  declare refreshing: boolean | undefined;
  declare stoppedByUser: boolean | undefined;
  declare dataTask:
    | (Pick<RCSDataTask, 'promise' | 'cancel'> & Partial<Pick<RCSDataTask, 'setDates'>>)
    | null
    | undefined;
  declare jumpTask: RCSDataTask<unknown> | null | undefined;
  declare jumpRetry: ReturnType<typeof setTimeout> | null | undefined;
  declare stopJumpScroll: (() => void) | null | undefined;
  declare navigationGeneration: number | undefined;
  declare hiddenHeader: HiddenHeader | null | undefined;
  declare layoutWidth: number | undefined;
  declare nativeAppearance: Record<string, string> | undefined;
  declare listContext?: HTMLElement;
  declare cacheVersion?: number;
  declare owner?: string;
  declare suspended?: boolean;
  declare suspend?: () => void;
  declare resume: (container: HTMLElement) => void;
  constructor(container: HTMLElement, kind: ChatKind) {
    if (kind === 'list' && globalThis.RCSUnifiedSearch)
      return new RCSUnifiedSearch!(container, {
        cache: env.directory as unknown as Map<string, RCSDirectoryRenderedRecord>,
        adapter: env.A as unknown as RCSAdapterApi,
        version: '0.72.6'
      }) as unknown as SearchControl;
    this.container = container;
    this.kind = kind;
    this.room = '';
    this.cache = env.directory;
    this.active = -1;
    this.hits = [];
    this.loading = false;
    this.complete = kind === 'list' && env.directoryComplete;
    this.rows = new Map();
    this.browseOpen = false;
    this.renderLimit = 50;
    this.lastQuery = undefined;
    this.scope = 'people';
    this.savedHits = [];
    this.savedTotal = 0;
    this.savedGeneration = 0;
    this.savedOwner = undefined;
    this.savedLoading = false;
    this.mediaView = globalThis.RCSMediaPreview
      ? new RCSMediaPreview!.View({
          onBeforeResize: () => this.captureImageViewport(),
          onResize: () => this.restoreImageViewport()
        })
      : null;
    this.pendingAvatarSources = new Map();
    this.host = node('div');
    this.host.setAttribute('data-rcs-ui', kind);
    this.host.setAttribute('data-rcs-version', '0.73.1');
    const shadow = this.host.attachShadow({ mode: 'open' }) as KeyShadowRoot;
    const style = node(
      'style',
      '',
      css +
        (globalThis.RCSRefreshStyles || '') +
        (globalThis.RCSLoadingStyles || '') +
        (globalThis.RCSMediaPreview?.styles || '')
    );
    shadow.append(style);
    this.toggle = node('button', 'toggle', 'Search messages');
    this.toggle.type = 'button';
    this.toggle.prepend(icon('search', 'Search this conversation', () => this.open()));
    // Avoid a nested button in the toggle.
    this.toggle.firstChild!.replaceWith(this.toggle.firstChild!.firstChild!);
    this.toggle.setAttribute('aria-expanded', 'false');
    this.toggle.addEventListener('click', () => this.open());
    this.bar = node('div', 'bar');
    if (kind === 'messages') {
      this.back = icon('back', 'Back to conversation', () => this.close());
      this.back.classList.add('room-search-back');
      this.bar.append(this.back);
      this.appliedFilters = node('div', 'room-applied-filters');
      this.appliedFilters.hidden = true;
      this.appliedFilters.setAttribute('aria-label', 'Applied message filters');
    }
    const field = node('div', 'field');
    const searchIcon = icon('search', 'Search', () => {
      this.input.focus();
      this.showResults();
    });
    searchIcon.tabIndex = -1;
    this.input = node('input');
    this.input.type = 'search';
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;
    const label = kind === 'list' ? 'Search usernames' : 'Search in this chat';
    this.input.placeholder = label;
    this.input.setAttribute('aria-label', label);
    this.input.setAttribute('aria-controls', 'rcs-results');
    this.input.setAttribute('aria-expanded', 'false');
    this.clear = icon('close', 'Clear search', () => {
      this.resultsDismissed = false;
      this.cancelInput();
      this.input.value = '';
      if (this.kind === 'messages' && !this.dates?.from && !this.dates?.to) this.cancelLoad();
      this.render();
      if (this.isGlobal) this.ensureData();
      this.input.focus();
    });
    this.clear.hidden = true;
    field.append(searchIcon, this.input, this.clear);
    this.bar.append(field);
    if (kind === 'messages' || kind === 'list') {
      this.dates = { from: '', to: '' };
      this.datePicker = new RCSDatePicker!({
        chatMode: kind === 'messages',
        getAnchor: () => {
          const anchor = this.dateToggle.hidden ? this.tools?.controlButtons?.filter : this.dateToggle;
          return (anchor || this.input.closest('.field') || this.dateChip).getBoundingClientRect();
        },
        getAvailability: () => {
          const days = new Set(this.roomDiskSnapshot?.days);
          for (const message of env.index.rooms.get(this.room)?.values() || []) {
            const date = new Date(message.timestamp!);
            if (Number.isFinite(date.getTime()))
              days.add(
                `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
              );
          }
          return { days: [...days] };
        },
        getBounds: () => {
          const rect = this.container.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          return {
            left: rect.left,
            right: rect.right,
            top: Math.max(
              rect.top,
              this.host.getBoundingClientRect().bottom,
              env.A.query(env.A.selectors.header, this.container)?.getBoundingClientRect().bottom || rect.top
            ),
            bottom: rect.bottom
          };
        },
        onChange: (dates, label, selection) => {
          if (this.tools?.completeDateOperator?.(selection)) return;
          this.cancelInput();
          this.resultsDismissed = false;
          this.dates = dates;
          this.dateLabel = label;
          this.dateCompleteKey = '';
          this.active = -1;
          this.dataTask?.setDates?.(dates);
          if (!this.bar.hidden) this.ensureData();
          this.render();
        },
        onClose: (restoreFocus) => {
          this.dateToggle.setAttribute('aria-expanded', 'false');
          this.render();
          if (restoreFocus)
            (this.dateToggle.hidden ? this.dateChipLabel : this.dateToggle).focus({ preventScroll: true });
        }
      });
      this.dateToggle = icon('calendar', 'Filter by date', () => {
        if (this.datePicker.open) this.datePicker.close();
        else {
          this.datePicker.show();
          this.dateToggle.setAttribute('aria-expanded', 'true');
          this.render();
        }
      });
      this.dateToggle.setAttribute('aria-expanded', 'false');
      if (kind === 'messages') field.append(this.dateToggle);
      else {
        this.bar.append(this.dateToggle);
        this.dateToggle.hidden = true;
      }
      this.dateChip = node('span', 'date-chip');
      this.dateChip.hidden = true;
      this.dateChipLabel = node('button', 'date-chip-edit');
      this.dateChipLabel.type = 'button';
      this.dateChipLabel.addEventListener('click', () => this.dateToggle.click());
      this.dateRemove = icon('close', 'Remove date filter', () => {
        this.datePicker.reset();
        this.render();
        this.dateToggle.focus({ preventScroll: true });
      });
      this.dateRemove.classList.add('date-remove');
      this.dateChip.append(this.dateChipLabel, this.dateRemove);
    }
    this.panel = node('section', 'panel');
    this.panel.setAttribute('aria-label', `${label} results`);
    const meta = node('div', 'meta');
    this.status = node('span');
    this.status.setAttribute('role', 'status');
    this.status.setAttribute('aria-live', 'polite');
    this.meta = meta;
    meta.append(this.status);
    this.load =
      kind === 'messages' && globalThis.RCSUnifiedSearch?.createRefreshButton
        ? RCSUnifiedSearch!.createRefreshButton!('Refresh messages', null)
        : node('button', 'load', 'Refresh');
    this.load.classList.add('load');
    this.load.type = 'button';
    this.updateLoad();
    this.load.addEventListener('click', () => {
      this.cancelInput();
      this.loading ? this.cancelLoad(true) : this.ensureData(true);
    });
    if (this.dateChip) {
      if (kind === 'messages') this.appliedFilters.append(this.dateChip);
      else meta.append(this.dateChip);
    }
    meta.append(this.load);
    if (kind === 'list') this.panel.classList.add('conversation-panel');
    else this.panel.classList.add('message-panel');
    this.results = node('div', 'results');
    this.results.id = 'rcs-results';
    this.panel.append(meta, this.results);
    if (kind === 'messages') {
      this.coverage = node('div', 'room-coverage', 'Saved messages only · History may be incomplete');
      this.panel.append(this.coverage);
    }
    shadow.append(this.toggle, this.bar);
    if (this.appliedFilters) shadow.append(this.appliedFilters);
    if (kind === 'list') {
      this.scopeBar = node('div', 'scope');
      this.scopeBar.setAttribute('aria-label', 'Search scope');
      for (const [value, label] of [
        ['people', 'People'],
        ['all', 'All chats']
      ]) {
        const button = node('button', '', label);
        button.type = 'button';
        button.dataset.scope = value;
        button.setAttribute('aria-pressed', String(value === this.scope));
        button.addEventListener('click', () => this.setScope(value as SearchScope));
        this.scopeBar.append(button);
      }
      shadow.append(this.scopeBar);
    }
    if (this.datePicker) shadow.append(this.datePicker.element, node('style', '', RCSDatePicker!.styles));
    shadow.append(this.panel);
    this.toggle.hidden = kind === 'list';
    this.bar.hidden = kind === 'messages';
    this.panel.hidden = true;
    if (kind === 'messages') {
      const header = env.A.query(env.A.selectors.header, container);
      if (header) {
        this.triggerHost = node('span');
        this.triggerHost.setAttribute('data-rcs-ui', 'message-trigger');
        this.triggerHost.style.cssText = 'display:inline-flex;flex-shrink:0;align-items:center;';
        const triggerRoot = this.triggerHost.attachShadow({ mode: 'open' });
        this.trigger = icon('search', 'Search messages', () =>
          this.bar.hidden ? this.open() : this.close()
        );
        this.trigger.setAttribute('aria-expanded', 'false');
        triggerRoot.append(node('style', '', css), this.trigger);
        const actions = header.lastElementChild;
        (actions?.classList.contains('flex') ? actions : header).prepend(this.triggerHost);
        this.toggle.hidden = true;
        this.host.hidden = true;
      }
    }
    if (kind === 'messages')
      this.headerActions = globalThis.RCSRoomHeaderActions?.attach(container, { adapter: env.A });
    this.input.addEventListener('input', () => {
      this.resultsDismissed = false;
      this.active = -1;
      if (this.kind === 'messages') {
        this.queueInput();
        return;
      }
      this.browseOpen = true;
      this.render();
      if (this.isGlobal) this.ensureData();
    });
    this.input.addEventListener('focus', () => this.showResults());
    this.input.addEventListener('click', () => this.showResults());
    if (globalThis.IntersectionObserver)
      this.avatarObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries)
            if (entry.isIntersecting) {
              const source = this.pendingAvatarSources.get(entry.target);
              if (source && entry.target.isConnected) (entry.target as HTMLImageElement).src = source;
              this.pendingAvatarSources.delete(entry.target);
              this.avatarObserver.unobserve(entry.target);
            }
        },
        { root: this.results, rootMargin: '100px' }
      );
    this.results.addEventListener(
      'scroll',
      () => {
        this.lastScrollAt = Date.now();
        if (this.scrollFrame) return;
        this.scrollFrame = requestAnimationFrame(() => {
          this.scrollFrame = 0;
          if (!this.host.isConnected || this.inputPending) return;
          if (this.kind === 'messages') {
            this.renderResults();
            return;
          }
          if (
            this.renderLimit < this.hits.length &&
            this.results.scrollTop + this.results.clientHeight >= this.results.scrollHeight - 160
          ) {
            this.renderLimit += 50;
            this.render();
          } else if (
            this.isGlobal &&
            this.savedHasMore &&
            !this.savedLoading &&
            this.results.scrollTop + this.results.clientHeight >= this.results.scrollHeight - 160
          )
            this.querySaved(true);
        });
      },
      { passive: true }
    );
    shadow.addEventListener('keydown', (event) => {
      if (
        event.target === this.input &&
        this.inputPending &&
        ['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)
      )
        this.flushInput();
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (this.datePicker?.open) this.datePicker.close();
        else if (this.isGlobal) this.input.blur();
        else if (this.kind === 'messages' && !this.panel.hidden) {
          this.input.focus({ preventScroll: true });
          this.dismiss();
        } else this.kind === 'list' ? this.dismiss() : this.close();
        return;
      }
      const inResults = this.results.contains(event.target as Node | null),
        arrow = ['ArrowDown', 'ArrowUp'].includes(event.key);

      if (
        !this.panel.hidden &&
        ((arrow && (this.bar.contains(event.target as Node | null) || inResults)) ||
          (event.key === 'Enter' && (event.target === this.input || inResults)))
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Enter') {
          if (this.active < 0) this.move(1);
          this.activate(this.active);
        } else {
          this.move(event.key === 'ArrowUp' ? -1 : 1);
          if (this.results.contains(event.target as Node | null))
            this.hits[this.active] &&
              this.rows.get(this.rowKey(this.hits[this.active]))?.result.focus({ preventScroll: true });
        }
      }
    });
    this.shortcut = (event) => {
      if (
        this.kind !== 'messages' ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.key.toLowerCase() !== 'f' ||
        !event.composedPath().includes(this.container)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      this.open();
    };
    if (kind === 'messages') document.addEventListener('keydown', this.shortcut, true);
    this.outside = (event) => {
      if (!event.composedPath().includes(this.host)) {
        if (this.datePicker?.open) this.datePicker.close(false);
        this.dismiss();
      }
    };
    document.addEventListener('pointerdown', this.outside);
    const point = env.A.mountPoint(
      container,
      kind === 'messages' ? env.A.selectors.header : 'rs-room-list-header'
    );
    this.host.hidden = point.ready === false;
    point.parent.insertBefore(this.host, point.before);
    if (globalThis.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(() => {
        this.updateLayout();
        if (!this.bar.hidden) this.render();
      });
      this.resizeObserver.observe(container);
    }
    this.savedUnsubscribe = globalThis.RCSMessages?.subscribe((value) => this.savedChanged(value));
    if (kind === 'messages')
      this.tools = globalThis.RCSUnifiedSearch?.decorateMessageControl?.(
        this as unknown as Record<string, unknown>,
        {
          cache: this.cache as unknown as Map<string, RCSDirectoryRenderedRecord>,
          adapter: env.A as unknown as RCSAdapterApi
        }
      ) as ChatTools | undefined;
    this.sync();
    if (kind === 'list') this.ensureData(false, true);
  }
  updateLoad() {
    if (this.kind !== 'messages') {
      this.load.textContent = this.loading ? 'Stop' : 'Refresh';
      return;
    }
    const label = this.loading
      ? 'Stop searching messages'
      : this.inputPending || this.preparingSearch
        ? 'Searching messages…'
        : 'Refresh messages';
    this.load.title = label;
    this.load.setAttribute('aria-label', label);
    this.load.classList.add('room-refresh', 'rcs-refresh');
    this.load.classList.toggle(
      'busy',
      this.loading || this.inputPending || (this.preparingSearch as unknown as boolean)
    );
    this.load.setAttribute(
      'aria-busy',
      String(Boolean(this.loading || this.inputPending || this.preparingSearch))
    );
    if (!this.load.querySelector('svg')) {
      const motion = node('span', 'refresh-motion');
      motion.append(
        svgIcon('refresh', {
          width: '18',
          height: '18',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '1.8',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        })
      );
      this.load.replaceChildren(motion);
    }
  }
  cancelInput() {
    clearTimeout(this.inputTimer!);
    this.inputTimer = null;
    this.inputPending = false;
    this.results?.setAttribute('aria-busy', 'false');
    if (this.load) this.updateLoad();
  }
  queueInput() {
    this.cancelJump();
    this.cancelInput();
    this.clear.hidden = !this.input.value.trim();
    this.results.scrollTop = 0;
    this.imageViewport = null;
    if (!this.queryValue().trim() && !this.dates?.from && !this.dates?.to) {
      this.cancelLoad();
      this.render();
      return;
    }
    this.inputPending = true;
    if (this.meta) this.meta.hidden = false;
    this.updateLoad();
    this.results.setAttribute('aria-busy', 'true');
    this.panel.hidden = Boolean(this.datePicker?.open);
    this.input.setAttribute('aria-expanded', 'true');
    if (!this.panel.hidden) {
      this.status.textContent = 'Searching messages…';
      this.showLoadingResults();
    }
    this.inputTimer = setTimeout(() => {
      if (this.host.isConnected) this.flushInput();
      else this.cancelInput();
    }, 150);
  }
  showLoadingResults() {
    if (!globalThis.RCSUnifiedSearch?.createLoadingSkeleton) return;
    if (!this.loadingSkeleton) this.loadingSkeleton = RCSUnifiedSearch!.createLoadingSkeleton!();
    if (this.loadingSkeleton.parentNode !== this.results) {
      this.results.replaceChildren(this.loadingSkeleton);
      this.results.scrollTop = 0;
    }
    this.results.setAttribute('aria-busy', 'true');
  }
  flushInput() {
    this.cancelInput();
    this.ensureData();
    this.render();
  }
  scheduleResultsUpdate() {
    if (this.kind !== 'messages' || Date.now() - (this.lastScrollAt || 0) >= 200) {
      clearTimeout(this.resultsUpdateTimer!);
      this.resultsUpdateTimer = null;
      this.render();
      return;
    }
    if (this.resultsUpdateTimer) return;
    this.resultsUpdateTimer = setTimeout(() => {
      this.resultsUpdateTimer = null;
      if (!this.host.isConnected || this.bar.hidden) return;
      if (Date.now() - (this.lastScrollAt || 0) < 200) {
        this.scheduleResultsUpdate();
        return;
      }
      this.render();
    }, 80);
  }
  captureImageViewport() {
    this.imageViewport = null;
    if (!this.results?.isConnected || this.panel.hidden) return;
    const top = this.results.getBoundingClientRect().top,
      element = [...this.results.querySelectorAll<HTMLElement>('.result')].find(
        (row) => !row.hidden && row.getBoundingClientRect().bottom > top
      );
    if (element)
      this.imageViewport = {
        element,
        offset: element.getBoundingClientRect().top - top,
        scrollTop: this.results.scrollTop
      };
  }
  restoreImageViewport() {
    const anchor = this.imageViewport;
    this.imageViewport = null;
    if (!anchor?.element.isConnected || this.panel.hidden) return;
    const offset = anchor.element.getBoundingClientRect().top - this.results.getBoundingClientRect().top;
    this.results.scrollTop = anchor.scrollTop + offset - anchor.offset;
    if (this.kind === 'messages')
      this.renderResults(this.queryValue().trim(), env.C.dateBounds(this.dates || {}), false, true);
  }
  queryValue() {
    return this.tools?.queryValue?.() ?? this.input.value;
  }
  get isGlobal() {
    return this.kind === 'list' && this.scope === 'all';
  }
  get messageMode() {
    return this.kind === 'messages' || this.isGlobal;
  }
  rowKey(hit: ChatRecord | undefined) {
    return `${this.isGlobal ? hit?.roomId : this.room}:${hit?.id}`;
  }
  setScope(scope: SearchScope) {
    if (this.scope === scope) {
      this.showResults();
      return;
    }
    this.cancelLoad();
    this.scope = scope;
    this.savedKey = '';
    this.active = -1;
    this.clearRows();
    this.browseOpen = true;
    const label = this.isGlobal ? 'Search saved messages' : 'Search usernames';
    this.input.placeholder = label;
    this.input.setAttribute('aria-label', label);
    this.panel.setAttribute('aria-label', `${label} results`);
    this.dateToggle.hidden = !this.isGlobal;
    this.dateChip.hidden = !this.isGlobal;
    for (const button of this.scopeBar.children as HTMLCollectionOf<HTMLElement>)
      button.setAttribute('aria-pressed', String(button.dataset.scope === scope));
    if (!this.isGlobal) this.datePicker.close(false);
    this.render();
    this.ensureData();
    this.input.focus();
  }
  formatTime(value: number | string) {
    if (env.C.compactTime) return env.C.compactTime(value);
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? value
      : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }
  clearRows() {
    this.roomItems = null;
    this.roomMeasurements?.clear();
    this.avatarObserver?.disconnect();
    this.pendingAvatarSources.clear();
    this.rows.clear();
    this.results.replaceChildren();
  }
  destroy() {
    clearTimeout(this.resultsUpdateTimer!);
    clearTimeout(this.roomReadTimer!);
    this.roomReadTimer = null;
    this.restoreHeaderSearch();
    cancelAnimationFrame(this.scrollFrame!);
    this.headerActions?.destroy();
    this.cancelJump();
    document.removeEventListener('keydown', this.shortcut, true);
    this.datePicker?.close(false);
    this.imageViewport = null;
    this.mediaView?.clear();
    env.A.releaseSearchLayer?.(this.host);
    this.tools?.destroy?.();
    this.savedUnsubscribe?.();
    this.cancelLoad();
    this.resizeObserver?.disconnect();
    this.avatarObserver?.disconnect();
    this.pendingAvatarSources.clear();
    document.removeEventListener('pointerdown', this.outside);
    if (this.kind === 'messages') {
      releaseSavedRoom(this);
      this.hits = [];
      this.clearRoomSnapshot();
      this.clearRows();
    }
    this.host.remove();
    this.triggerHost?.remove();
  }
}

installMethods(
  SearchControl,
  savedSearchMethods,
  controlLayoutMethods,
  renderResultsMethods,
  navigationMethods
);
