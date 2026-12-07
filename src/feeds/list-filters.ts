/* Filters on your own lists (docs/feed-controls-ux-plan.md §18): Saved, Hidden, Upvoted, Downvoted and History as Reddit
   draws them, and the Removed and viewed-posts History sections we draw. The same Date, Post type and Community filters
   as the profile's Overview, Posts and Comments, in a Filter pill beside Reddit's View pill (the only control Reddit puts
   on these pages), with the applied-filter chip and count badge, and the rt_date / rt_type / rt_sub address parameters so
   Back and reload keep them. Lists have no sort of ours: rt_sort is ignored here.

   Controls is the pill, its menu (a popover on computers, Reddit's bottom sheet on phones) and the chips. NativeList
   judges the cards of a list Reddit draws itself, as the profile does (post-discovery.js filterNativeEntries): every
   card inside Reddit's faceplate-batch pages, at most 15 filtered-out cards kept, Reddit's pager paced while a filter
   hides cards. It reads nothing from the network. */
(() => {
  'use strict';
  if (globalThis.RTListFilters) return;
  const F = () => globalThis.RTFeedFilters as RTFeedFiltersApi;
  const LABEL = 'Filter';
  const FILTERED = 'data-rt-list-filtered';
  // Reddit's View (Card / Compact) pill row on its list pages (measured on Saved 2026-12-03).
  const VIEW_ROW = 'shreddit-async-loader[bundlename="shreddit_sort_dropdown"]>div.flex.h-xl';
  const VIEW_LINKS = 'shreddit-sort-dropdown[sort-event="layout-view-change"] a[href]';
  const CARD = 'shreddit-post,shreddit-profile-comment';
  const PAGER = 'faceplate-partial[slot="load-after"],shreddit-feed-load-more-observer';
  const OURS = '[data-rt-ui="list-filters"],[data-rt-ui="list-filter-row"]';
  const params = ['rt_date', 'rt_type', 'rt_sub', 'rt_sort'];
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string | null
  ): HTMLElementTagNameMap[K] => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  const icon = (name: string, size = 16) => F()?.svgIcon(name, size) || document.createDocumentFragment();
  const isPhone = () => Boolean(globalThis.matchMedia?.('(max-width: 767.98px)')?.matches);
  const now = () => globalThis.performance?.now?.() ?? Date.now();
  const children = (element: Element | null | undefined): Element[] => {
    const out: Element[] = [];
    for (let node = element?.firstElementChild; node; node = node.nextElementSibling) out.push(node);
    return out;
  };

  // The filters a list can use, from an address: everything the profile reads, without a sort.
  function readState(loc: Pick<Location, 'search'> = location): RTFeedFilterState {
    const state = F().read(loc);
    state.sort = null;
    return state;
  }
  function cleanState(state?: RTFeedFilterState | null): RTFeedFilterState {
    const f = F(),
      next = f.clone(state || f.empty());
    next.sort = null;
    next.subreddits = next.subreddits.slice(0, f.maxSubreddits);
    return next;
  }

  // Reddit's View pill row on this page, if it shows one.
  function viewRow(main: Element | null | undefined): HTMLElement | null {
    for (const row of main?.querySelectorAll<HTMLElement>(VIEW_ROW) || [])
      if (!row.closest('[hidden],[data-rt-search-hidden]')) return row;
    return null;
  }

  // Reddit's View links reload the list; they carry the filters so a layout change keeps them.
  function carryParams(root: Element | null | undefined, state: RTFeedFilterState | null | undefined) {
    const f = F();
    if (!f || !root) return;
    const values = Object.entries(f.serialize(cleanState(state)));
    for (const link of root.querySelectorAll(VIEW_LINKS)) {
      let url: URL;
      try {
        url = new URL(link.getAttribute('href')!, location.href);
      } catch {
        continue;
      }
      if (url.origin !== location.origin) continue;
      const before = url.search;
      for (const name of params) url.searchParams.delete(name);
      for (const [name, value] of values) url.searchParams.set(name, value);
      if (url.search !== before)
        link.setAttribute('href', url.pathname + url.search.replace(/%2C/gi, ',') + url.hash);
    }
  }

  // Facts of a card that never change (kind, date, community, post type), kept with the card.
  const facts = new WeakMap<Element, RTFeedFilterItem>();
  function cardOf(node: Element): Element | null {
    return node.matches(CARD) ? node : node.querySelector(CARD);
  }
  function itemOf(card: Element): RTFeedFilterItem {
    let item = facts.get(card);
    if (item) return item;
    const f = F(),
      comment = card.matches('shreddit-profile-comment');
    const stamp =
      card.getAttribute('created-timestamp') ||
      card.querySelector('faceplate-timeago[ts]')?.getAttribute('ts') ||
      '';
    const created = Date.parse(stamp) / 1000;
    const href = card.querySelector('a[href^="/r/"]')?.getAttribute('href') || '';
    const subreddit =
      card.getAttribute('subreddit-name') ||
      (card.getAttribute('subreddit-prefixed-name') || '').replace(/^r\//i, '').replace(/^u\//i, 'u_') ||
      href.match(/^\/r\/([^/]+)/)?.[1] ||
      '';
    item = {
      kind: comment ? 'comment' : 'post',
      created,
      subreddit,
      postType: comment ? '' : f.inferType(card) || card.getAttribute('post-type') || ''
    };
    // A card that has not drawn its date yet is judged again later.
    if (Number.isFinite(created)) facts.set(card, item);
    return item;
  }

  /* The Filter pill, its menu and the applied-filter chips. read() gives the current filters, apply(next) changes them,
     communities() gives {entries:[{key,count}],source} for the Community list. */
  interface ListMenu {
    root: HTMLElement;
    view: string;
    rows: Map<string, HTMLElement> | null;
    types: RTTypeOptions | null;
    panel: RTSubredditPanel | null;
    values: Map<string, HTMLElement> | null;
    sync(): void;
    close(focus?: boolean): void;
  }
  interface ControlsOptions {
    read: () => RTFeedFilterState;
    apply: (next: RTFeedFilterState) => void;
    communities?: () => { entries: RTSubredditCount[]; source: string };
    dateLabel?: string;
  }
  interface Controls {
    placed?: boolean;
  }
  class Controls {
    declare read: () => RTFeedFilterState;
    declare apply: (next: RTFeedFilterState) => void;
    declare communities: () => { entries: RTSubredditCount[]; source: string };
    declare dateLabel: string;
    declare bar: HTMLElement;
    declare button: HTMLButtonElement;
    declare chips: HTMLElement;
    declare menu: ListMenu | null;
    declare sheet: RTFeedSheetHandle | null;
    declare sheetPanel: RTSubredditPanel | null;
    declare picker: RCSDatePickerInstance | null;
    declare row: HTMLElement | null;
    constructor({
      read,
      apply,
      communities = () => ({ entries: [], source: 'loaded' }),
      dateLabel = 'Filter by date'
    }: ControlsOptions) {
      this.read = read;
      this.apply = apply;
      this.communities = communities;
      this.dateLabel = dateLabel;
      const bar = (this.bar = make('span', 'rt-list-filter-bar'));
      bar.dataset.rtUi = 'list-filters';
      const button = (this.button = make(
        'button',
        'rt-search-inline-filter rt-community-button rt-list-filter-button'
      ));
      button.type = 'button';
      button.dataset.rtListFilter = '';
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
      button.setAttribute('aria-label', LABEL);
      button.append(icon('filter'), make('span', '', LABEL), icon('caret-down'));
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.toggle();
      });
      const chips = (this.chips = make('div', 'rt-filter-chips rt-list-filter-chips'));
      chips.dataset.rtUi = 'list-filter-chips';
      chips.hidden = true;
      bar.append(button, chips);
      this.menu = null;
      this.sheet = null;
      this.picker = null;
      this.row = null;
    }
    owns(node: Node) {
      return node === this.bar || node === this.row;
    }
    // Beside Reddit's View pill when the page has its row; otherwise in a row of our own, right before `before`, or
    // first in `parent`.
    place(
      row: Element | null,
      { parent = null, before = null }: { parent?: Element | null; before?: Element | null } = {}
    ) {
      let moved = !this.placed;
      if (row) {
        if (this.bar.parentElement !== row) {
          row.append(this.bar);
          moved = true;
        }
        if (this.row) {
          this.row.remove();
          this.row = null;
        }
      } else if (parent) {
        let own = this.row;
        if (!own) {
          own = this.row = make('div', 'rt-list-filter-row flex items-center h-xl my-xs');
          own.dataset.rtUi = 'list-filter-row';
        }
        if (this.bar.parentElement !== own) {
          own.append(this.bar);
          moved = true;
        }
        if (before?.parentNode === parent) {
          if (own.nextSibling !== before) {
            parent.insertBefore(own, before);
            moved = true;
          }
        } else if (parent.firstChild !== own) {
          parent.prepend(own);
          moved = true;
        }
      }
      this.placed = true;
      if (!this.chips.hasAttribute('data-rt-rail')) this.chips.setAttribute('data-rt-rail', 'true');
      // Moved or new: the chip summary measures its new row.
      if (moved) this.renderChips();
    }
    renderChips() {
      const f = F();
      if (!f) return;
      const state = cleanState(this.read());
      f.renderChips(this.chips, state, {
        make,
        glyph: (name?: string) => icon(name!) as Element,
        onChange: (next) => this.apply(cleanState(next))
      });
      f.fitRail?.(this.chips, { badgeFor: this.button });
    }
    // After any change of filters: chips, badge and whatever menu is open.
    sync() {
      this.renderChips();
      const menu = this.menu;
      if (menu) menu.sync();
      // Sheet rows rebuild themselves after a choice; the Community page is a panel and renders here.
      if (this.sheetPanel?.el.isConnected) this.sheetPanel.render(this.communityData());
    }
    refreshCommunities() {
      if (this.menu?.panel) this.menu.panel.render(this.communityData());
      if (this.sheetPanel?.el.isConnected) this.sheetPanel.render(this.communityData());
    }
    communityData() {
      const { entries = [], source = 'loaded' } = this.communities() || {};
      return { entries, source, picked: cleanState(this.read()).subreddits };
    }
    choose(change: (next: RTFeedFilterState) => void, { close = false }: { close?: boolean } = {}) {
      const next = cleanState(this.read());
      change(next);
      if (close) this.close(false);
      this.apply(next);
    }
    toggleType(type: string) {
      this.choose((next) => {
        next.types = next.types.includes(type) ? next.types.filter((x) => x !== type) : [...next.types, type];
      });
    }
    toggleCommunity(name: string) {
      const f = F();
      this.choose((next) => {
        const at = next.subreddits.findIndex((x) => x.toLowerCase() === String(name).toLowerCase());
        if (at >= 0) next.subreddits.splice(at, 1);
        else if (next.subreddits.length < f.maxSubreddits) next.subreddits.push(name);
      });
    }
    communityPanel(onBack: (() => void) | null) {
      const f = F();
      const panel = f.subredditPanel({
        ctx: f.plainContext((name) => icon(name) as Element),
        nativeHeader: Boolean(onBack),
        onBack,
        onClear: () =>
          this.choose((next) => {
            next.subreddits = [];
          }),
        onToggle: (name) => this.toggleCommunity(name)
      });
      panel.render(this.communityData());
      return panel;
    }
    openDatePicker() {
      const Picker = globalThis.RCSDatePicker;
      if (!Picker?.hosted) return;
      this.picker?.close(false);
      const picker: RCSDatePickerInstance = (this.picker = Picker.hosted({
        label: this.dateLabel,
        anchor: () => this.button,
        onChange: (bounds) =>
          this.choose((next) => {
            next.date = Picker.toRange(bounds);
          }),
        onClose: () => {
          if (this.picker === picker) this.picker = null;
        }
      }));
      picker.applied = Picker.fromRange(cleanState(this.read()).date);
      picker.show();
    }
    toggle() {
      if (this.menu || this.sheet) {
        this.close();
        return;
      }
      this.open();
    }
    open() {
      if (!this.button.isConnected) return;
      this.close(false);
      if (isPhone() && globalThis.RTFeedSheet) {
        this.openSheet();
        return;
      }
      this.openMenu();
    }
    close(focus = true) {
      const menu = this.menu,
        sheet = this.sheet;
      this.menu = null;
      this.sheet = null;
      this.sheetPanel = null;
      menu?.close(focus);
      sheet?.close?.();
      this.button.setAttribute('aria-expanded', 'false');
    }
    // Computers: the community feeds' Sort & filter popover, with Date, Post type and Community drill-ins.
    openMenu() {
      const f = F(),
        root = make('div', 'rt-inline-menu rt-community-feed-menu rt-list-filter-menu');
      root.dataset.rtUi = 'list-filter-menu';
      root.setAttribute('role', 'menu');
      root.setAttribute('aria-label', LABEL);
      const ctx = f.plainContext((name) => icon(name) as Element, { role: 'menuitem' });
      const radios = f.plainContext((name) => icon(name) as Element, { role: 'menuitemradio' });
      const checks = f.plainContext((name) => icon(name) as Element);
      const button = this.button;
      const menu = {
        root,
        view: '',
        rows: null,
        types: null,
        panel: null,
        values: null
      } as unknown as ListMenu;
      const back = () => {
        if (!menu.view) return false;
        const from = menu.view;
        render('');
        root.querySelector<HTMLElement>('[aria-label="' + from + '"]')?.focus({ preventScroll: true });
        return true;
      };
      const header = (view: string) => {
        const head = f.submenuHeader(view, back);
        const list = make('div', 'rt-community-menu-body');
        root.append(head.head, list);
        return { head, list };
      };
      const render = (view: string) => {
        menu.view = view;
        menu.rows = null;
        menu.types = null;
        menu.panel = null;
        menu.values = null;
        root.replaceChildren();
        root.toggleAttribute('data-rt-drill', Boolean(view));
        const state = cleanState(this.read());
        if (view === 'Date') {
          const { head, list } = header(view);
          menu.rows = new Map();
          const add = (key: string, label: string, glyph: string, run: () => void) => {
            const row = f.menuOption(radios, { label, icon: glyph, value: key, slot: true, onSelect: run });
            row.dataset.rtUi = 'filter-option';
            list.append(row);
            menu.rows!.set(key, row);
          };
          add('any', 'Any time', 'show', () =>
            this.choose(
              (next) => {
                next.date = null;
              },
              { close: true }
            )
          );
          for (const preset of f.presets)
            add(preset.id, preset.label, 'calendar', () =>
              this.choose(
                (next) => {
                  next.date = next.date?.preset === preset.id ? null : { preset: preset.id };
                },
                { close: true }
              )
            );
          if (globalThis.RCSDatePicker?.hosted)
            add('custom', 'Custom…', 'calendar', () => {
              this.close(false);
              this.openDatePicker();
            });
          menu.sync();
          place();
          head.back.focus({ preventScroll: true });
          return;
        }
        if (view === 'Post type') {
          const { head, list } = header(view);
          menu.types = f.typeOptions(checks, {
            append: (el) => list.append(el),
            iconSize: 16,
            outline: true,
            allIcon: 'show',
            onClear: () =>
              this.choose((next) => {
                next.types = [];
              }),
            onToggle: (type) => this.toggleType(type)
          });
          menu.sync();
          place();
          head.back.focus({ preventScroll: true });
          return;
        }
        if (view === 'Community') {
          const panel = (menu.panel = this.communityPanel(back));
          root.append(panel.el);
          place();
          panel.input.focus({ preventScroll: true });
          return;
        }
        const list = make('div', 'rt-community-menu-body');
        root.append(f.sectionLabel(LABEL), list);
        const labels = f.valueLabels(state);
        menu.values = new Map();
        const entry = (label: string, glyph: string, value: string) => {
          const row = ctx.row(label, glyph);
          row.setAttribute('aria-haspopup', 'menu');
          row.dataset.rtFilterGroup = label;
          const trailing = make('span', 'rt-menu-value text-12 text-neutral-content-weak', value);
          trailing.dataset.rtMenuValue = '';
          row.firstElementChild!.append(trailing, icon('chevron-right'));
          ctx.activate(row, () => render(label));
          list.append(row);
          menu.values!.set(label, trailing);
        };
        entry('Date', 'calendar', labels.date);
        entry('Post type', 'text-post', labels.type);
        entry('Community', 'community', labels.sub);
        place();
      };
      menu.sync = () => {
        const state = cleanState(this.read());
        if (menu.rows)
          for (const [key, row] of menu.rows)
            f.markChecked(
              radios,
              row,
              key === 'any'
                ? !state.date
                : key === 'custom'
                  ? Boolean(state.date && !state.date.preset)
                  : state.date?.preset === key
            );
        menu.types?.sync(state.types);
        if (menu.panel) menu.panel.render(this.communityData());
        if (menu.values) {
          const labels = f.valueLabels(state);
          for (const [label, key] of [
            ['Date', 'date'],
            ['Post type', 'type'],
            ['Community', 'sub']
          ] as const) {
            const el = menu.values.get(label);
            if (el && el.textContent !== labels[key]) el.textContent = labels[key];
          }
        }
      };
      const place = () => {
        if (!button.isConnected) return;
        const box = button.getBoundingClientRect(),
          width = root.getBoundingClientRect().width;
        const vw = document.documentElement.clientWidth || innerWidth,
          vh = document.documentElement.clientHeight || innerHeight;
        const below = vh - box.bottom - 16,
          above = box.top - 16,
          flip = below < 200 && above > below;
        root.style.left = Math.max(8, Math.min(box.left, vw - width - 8)) + 'px';
        root.style.maxHeight = Math.max(90, flip ? above : below) + 'px';
        root.style.top = flip ? 'auto' : box.bottom + 8 + 'px';
        root.style.bottom = flip ? vh - box.top + 8 + 'px' : 'auto';
      };
      const outside = (event: Event) => {
        const path = event.composedPath();
        if (!path.includes(root) && !path.includes(button)) this.close(false);
      };
      const keys = (event: KeyboardEvent) => {
        if (
          event.key === 'Escape' &&
          (root.contains(document.activeElement) || document.activeElement === button)
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (!back()) this.close();
          return;
        }
        if (
          !['ArrowDown', 'ArrowUp'].includes(event.key) ||
          !root.contains(document.activeElement) ||
          document.activeElement!.matches('input,textarea')
        )
          return;
        const rows = [
          ...root.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([hidden]),[data-rt-sub-back]')
        ];
        if (!rows.length) return;
        const index = rows.indexOf(document.activeElement as HTMLElement);
        event.preventDefault();
        rows[(index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus({
          preventScroll: true
        });
      };
      const resize = () => {
        if (isPhone()) this.close(false);
        else place();
      };
      menu.close = (focus?: boolean) => {
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', keys, true);
        removeEventListener('resize', resize);
        removeEventListener('scroll', place);
        root.remove();
        if (focus && button.isConnected) button.focus({ preventScroll: true });
      };
      this.menu = menu;
      button.setAttribute('aria-expanded', 'true');
      document.body.append(root);
      render('');
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', keys, true);
      addEventListener('resize', resize);
      addEventListener('scroll', place, { passive: true });
      root.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    }
    // Phones: Reddit's bottom sheet, the profile's rows (Applied filters, Date, Post type, Community).
    openSheet() {
      const f = F(),
        S = globalThis.RTFeedSheet!,
        button = this.button;
      button.setAttribute('aria-expanded', 'true');
      const sheet: RTFeedSheetHandle = (this.sheet = S.open({
        title: LABEL,
        returnFocus: button,
        className: 'rt-community-sheet',
        onClose: () => {
          if (this.sheet === sheet) {
            this.sheet = null;
            this.sheetPanel = null;
          }
          button.setAttribute('aria-expanded', 'false');
        },
        build: (_body, ui) => {
          const state = cleanState(this.read()),
            labels = f.valueLabels(state);
          f.appliedRow?.(ui, this.chips);
          ui.row({
            label: 'Date',
            icon: icon('calendar', 20),
            subtitle: labels.date,
            chevron: true,
            keepOpen: true,
            onSelect: () => {
              ui.push({
                title: 'Date',
                build: (_page, page) => {
                  const now = cleanState(this.read());
                  page.row({
                    label: 'Any time',
                    icon: icon('show', 20),
                    selected: !now.date,
                    onSelect: () =>
                      this.choose((next) => {
                        next.date = null;
                      })
                  });
                  for (const preset of f.presets)
                    page.row({
                      label: preset.label,
                      icon: icon('calendar', 20),
                      selected: now.date?.preset === preset.id,
                      onSelect: () =>
                        this.choose((next) => {
                          next.date = { preset: preset.id };
                        })
                    });
                  if (globalThis.RCSDatePicker?.hosted)
                    page.row({
                      label: 'Custom…',
                      icon: icon('calendar', 20),
                      selected: Boolean(now.date && !now.date.preset),
                      onSelect: () => {
                        queueMicrotask(() => this.openDatePicker());
                      }
                    });
                }
              });
              return { stay: true };
            }
          });
          ui.row({
            label: 'Post type',
            icon: icon('text-post', 20),
            subtitle: state.types.length ? labels.type : 'All types',
            chevron: true,
            keepOpen: true,
            onSelect: () => {
              ui.push({
                title: 'Post type',
                build: (_page, page) =>
                  S.postTypeRows(page, {
                    selected: cleanState(this.read()).types,
                    onClear: () =>
                      this.choose((next) => {
                        next.types = [];
                      }),
                    onToggle: (type) => this.toggleType(type)
                  })
              });
              return { stay: true };
            }
          });
          ui.row({
            label: 'Community',
            icon: icon('community', 20),
            subtitle: state.subreddits.length ? labels.sub : 'All communities',
            chevron: true,
            keepOpen: true,
            onSelect: () => {
              ui.push({
                title: 'Community',
                build: (body) => {
                  const panel = (this.sheetPanel = this.communityPanel(null));
                  body.append(panel.el);
                }
              });
              return { stay: true };
            }
          });
        }
      }));
    }
    destroy() {
      this.close(false);
      this.picker?.close(false);
      this.picker = null;
      F()?.releaseRail?.(this.chips);
      this.bar.remove();
      this.row?.remove();
      this.row = null;
    }
  }

  /* A list Reddit draws itself (Saved, Hidden, Upvoted, Downvoted, or History when ours is off). attach() is called on
     every pass while such a list is the page; it is cheap once attached. Each change judges only the cards it adds. */
  interface NativeListOptions {
    keepLimit?: number;
    holdMs?: number;
    reload?: () => void;
  }
  class NativeList {
    declare keepLimit: number;
    declare holdMs: number;
    declare reload: () => void;
    declare feed: HTMLElement | null;
    declare controls: Controls | null;
    declare state: RTFeedFilterState | null;
    declare search: string;
    declare path: string;
    declare pathAt: number;
    declare hidden: RTWeakElementMap<Element, boolean> | Map<Element, boolean> | null;
    declare released: number;
    declare releasedCommunities: Map<string, RTSubredditCount>;
    declare left: { controls: WeakRef<Controls>; feed: WeakRef<HTMLElement> } | null;
    declare seenPages: WeakSet<Element> | null;
    declare observer: MutationObserver | null;
    declare pacer: RTFeedPagerPacer | null;
    constructor({ keepLimit = 15, holdMs = 6000, reload = () => location.reload() }: NativeListOptions = {}) {
      this.keepLimit = keepLimit;
      this.holdMs = holdMs;
      this.reload = reload;
      this.feed = null;
      this.controls = null;
      this.state = null;
      this.search = '';
      this.path = '';
      this.pathAt = 0;
      this.hidden = null;
      this.released = 0;
      this.releasedCommunities = new Map();
      this.left = null;
    }
    active() {
      return Boolean(this.state && F()?.isActive(this.state));
    }
    pacingActive() {
      return Boolean(this.feed?.isConnected && this.active());
    }
    attach({ feed, main }: { feed: HTMLElement; main: HTMLElement | null }) {
      const f = F();
      if (!f || !feed?.isConnected) return;
      const path = location.pathname.toLowerCase();
      if (this.feed === feed) {
        if (this.path !== path) {
          // Between Reddit's own lists the old one stays on screen until the next has arrived (lifecycle contract F1).
          if (!this.pathAt) this.pathAt = now();
          if (now() - this.pathAt < this.holdMs) return;
          this.path = path;
          this.pathAt = 0;
          this.state = readState();
          this.search = location.search;
          this.judgeAll();
          this.controls?.sync();
        } else {
          this.pathAt = 0;
          this.syncFromUrl();
        }
        this.placeControls(main);
        return;
      }
      if (this.feed) this.leave();
      this.sweep();
      this.feed = feed;
      this.path = path;
      this.pathAt = 0;
      this.state = readState();
      this.search = location.search;
      const Weak = globalThis.RTPostModel?.WeakElementMap;
      this.hidden = Weak ? new Weak<Element, boolean>() : new Map();
      this.released = 0;
      this.releasedCommunities = new Map();
      this.seenPages = new WeakSet();
      this.observer = new MutationObserver((records) => this.onMutations(records));
      this.observer.observe(feed, { childList: true, subtree: true });
      this.pacer =
        f.createPagerPacer?.({ scope: () => this.feed, active: () => this.pacingActive() }) || null;
      // A page Reddit kept for Back comes with the controls made for it.
      const kept = this.left?.controls.deref();
      this.controls = kept && main?.contains(kept.bar) ? kept : null;
      this.left = null;
      this.controls ||= new Controls({
        read: () => this.state!,
        apply: (next) => this.setFilters(next),
        communities: () => this.communityCounts()
      });
      this.placeControls(main);
      this.judgeAll();
    }
    placeControls(main: Element | null | undefined) {
      const c = this.controls;
      if (!c || !this.feed) return;
      for (const stale of main?.querySelectorAll(OURS) || [])
        if (!c.owns(stale) && !stale.contains(c.bar)) stale.remove();
      const row = viewRow(main);
      if (row) {
        if (c.bar.parentElement !== row) c.place(row);
      } else if (
        !c.row?.isConnected ||
        c.bar.parentElement !== c.row ||
        c.row.nextElementSibling !== this.feed
      )
        c.place(null, { parent: this.feed.parentNode as Element | null, before: this.feed });
      carryParams(main, this.state);
    }
    syncFromUrl() {
      if (this.search === location.search) return;
      this.search = location.search;
      const next = readState();
      if (F().equal(next, this.state!)) return;
      this.state = next;
      this.judgeAll();
      this.controls?.sync();
    }
    setFilters(next: RTFeedFilterState) {
      const f = F();
      if (!this.feed?.isConnected) return;
      next = cleanState(next);
      if (f.equal(next, this.state!)) return;
      // Cards let go while filtering are gone from the page; only Reddit can bring them back, once.
      if (this.released) {
        this.released = 0;
        f.write(next);
        this.reload();
        return;
      }
      const change = () => {
        this.state = next;
        f.write(next);
        this.search = location.search;
        this.judgeAll();
        this.controls?.sync();
        carryParams(this.feed?.closest('main'), this.state);
      };
      const start = this.controls?.button;
      if (f.keepFeedStart && start?.isConnected) f.keepFeedStart(start, change);
      else change();
    }
    // Every card of the list in page order: Reddit's later pages are faceplate-batch wrappers of about 25 cards each.
    entries() {
      const out: Element[] = [];
      const add = (node: Element) => {
        if (node.nodeType === 1 && !node.hasAttribute('data-rt-ui') && cardOf(node)) out.push(node);
      };
      for (const node of children(this.feed)) {
        if (node.localName === 'faceplate-batch') {
          for (const child of children(node)) add(child);
          continue;
        }
        add(node);
      }
      return out;
    }
    judge(nodes: Element[], predicate: ((item: RTFeedFilterItem) => boolean) | null) {
      for (const node of nodes) {
        const card = cardOf(node);
        if (!card) continue;
        const hide = Boolean(predicate) && !predicate!(itemOf(card));
        if (node.hasAttribute(FILTERED) !== hide) node.toggleAttribute(FILTERED, hide);
        if (hide) this.hidden!.set(node, true);
        else this.hidden!.delete(node);
      }
    }
    // One pass over the whole list: at attach and when the filters change.
    judgeAll() {
      if (!this.feed) return;
      const f = F(),
        predicate = this.active() ? f.predicate(this.state!) : null;
      this.hidden!.clear?.();
      this.judge(this.entries(), predicate);
      // A card already gone to Reddit's batches (or a page restored for Back) never keeps a stale mark.
      if (!predicate)
        for (const node of this.feed.querySelectorAll('[' + FILTERED + ']')) node.removeAttribute(FILTERED);
      this.release();
      this.pacer?.sync();
    }
    onMutations(records: MutationRecord[]) {
      if (!this.feed) return;
      this.notePageArrival(records);
      const added: Element[] = [];
      for (const record of records) {
        const target = record.target as Element,
          batch = target.localName === 'faceplate-batch' && target.parentElement === this.feed;
        if (target !== this.feed && !batch) continue;
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1 || (node as Element).hasAttribute('data-rt-ui')) continue;
          if (!batch && (node as Element).localName === 'faceplate-batch')
            added.push(...children(node as Element));
          else added.push(node as Element);
        }
      }
      if (!added.length) return;
      // Without a filter only a returning card that still carries a mark is touched.
      if (!this.active()) {
        for (const node of added) if (node.hasAttribute(FILTERED)) node.removeAttribute(FILTERED);
        return;
      }
      this.judge(added, F().predicate(this.state!));
      this.release();
      this.pacer?.sync();
    }
    // While a filter hides Reddit's cards its pager is paced (RTFeedFilters.createPagerPacer), as on profiles: a page is
    // noted in the mutation callback that delivers it, before Reddit's observer can see the next pager.
    notePageArrival(records: MutationRecord[]) {
      if (!this.pacer) return;
      let arrived = false;
      for (const record of records)
        for (const node of record.addedNodes) {
          if (
            node.nodeType !== 1 ||
            this.seenPages!.has(node as Element) ||
            (node as Element).closest?.('[data-rt-ui]') ||
            !(node as Element).matches('faceplate-batch,faceplate-partial[slot="load-after"]')
          )
            continue;
          this.seenPages!.add(node as Element);
          if (record.removedNodes.length !== 1) arrived = true;
        }
      if (arrived) this.pacer.page();
    }
    /* A sparse filter hides most of what Reddit loads, and hidden cards take no space, so Reddit keeps loading. Only the
       newest keepLimit filtered-out cards stay; older ones leave the page with their rule (nothing shifts: they had no
       height), and their communities are remembered for the Community list. Changing the filter after a release
       reloads the page once, as on profiles. The card holding focus and the pager Reddit continues from stay. */
    release() {
      const kept: Element[] = [];
      for (const [node] of this.hidden!) {
        if (!node.hasAttribute(FILTERED)) {
          this.hidden!.delete(node);
          continue;
        }
        if (node.isConnected) kept.push(node);
      }
      if (kept.length <= this.keepLimit) return;
      const focus = document.activeElement;
      for (const node of kept.slice(0, kept.length - this.keepLimit)) {
        if (node.contains(focus) || node.querySelector(PAGER)) continue;
        const card = cardOf(node),
          name = card ? F().subName(itemOf(card).subreddit) : '';
        if (name) {
          const key = name.toLowerCase(),
            entry = this.releasedCommunities.get(key) || { key: name, count: 0 };
          entry.count++;
          this.releasedCommunities.set(key, entry);
        }
        const rule = node.nextElementSibling;
        if (rule?.matches('hr')) rule.remove();
        node.remove();
        this.hidden!.delete(node);
        this.released++;
      }
    }
    // Communities in this list: its cards on the page and those let go, counted when the list is opened.
    communityCounts() {
      const counts = new Map<string, RTSubredditCount>();
      const add = (name: unknown, count = 1) => {
        const n = F().subName(name);
        if (!n) return;
        const key = n.toLowerCase(),
          entry = counts.get(key);
        if (entry) entry.count += count;
        else counts.set(key, { key: n, count });
      };
      if (this.feed)
        for (const node of this.entries()) {
          const card = cardOf(node);
          if (card) add(itemOf(card).subreddit);
        }
      for (const entry of this.releasedCommunities.values()) add(entry.key, entry.count);
      return {
        entries: [...counts.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)),
        source: 'loaded'
      };
    }
    // Leaving the list: work stops and nothing of it is held. Its marks and controls stay on the outgoing page, which
    // Reddit either drops or keeps for Back (restored filtered in its first frame, then judged again by attach()).
    leave() {
      if (!this.feed) return;
      this.observer?.disconnect();
      this.observer = null;
      // A paced pager stays paced on the outgoing page: an unjudged page must not arrive into it while it is shown.
      const paced = this.feed.hasAttribute('data-rt-filter-paced');
      this.pacer?.destroy();
      this.pacer = null;
      if (paced) this.feed.setAttribute('data-rt-filter-paced', '');
      this.controls?.close(false);
      this.controls?.picker?.close(false);
      this.left = this.controls
        ? { controls: new WeakRef(this.controls), feed: new WeakRef(this.feed) }
        : null;
      this.feed = null;
      this.controls = null;
      this.hidden = null;
      this.state = null;
      this.search = '';
      this.path = '';
      this.pathAt = 0;
      this.released = 0;
      this.releasedCommunities = new Map();
      this.seenPages = null;
    }
    // Controls left on a page that is still shown while its list is gone (Reddit replaced only the feed) go. Controls
    // that left with their page stay with it, for Back.
    sweep() {
      const left = this.left;
      if (!left) return;
      const feed = left.feed.deref(),
        controls = left.controls.deref();
      if (!controls) {
        this.left = null;
        return;
      }
      if (feed?.isConnected || !(controls.bar.isConnected || controls.row?.isConnected)) return;
      controls.destroy();
      this.left = null;
    }
    // Turning the feature off, or the script going away: everything of ours leaves the page.
    detach() {
      if (!this.feed && !this.left) return;
      const feeds = [this.feed, this.left?.feed.deref()].filter(Boolean) as HTMLElement[],
        main = this.feed?.closest('main');
      this.controls?.destroy();
      this.left?.controls.deref()?.destroy();
      this.leave();
      this.left = null;
      for (const feed of feeds) {
        feed.removeAttribute('data-rt-filter-paced');
        for (const node of feed.querySelectorAll('[' + FILTERED + ']')) node.removeAttribute(FILTERED);
      }
      for (const node of document.querySelectorAll('[' + FILTERED + ']')) node.removeAttribute(FILTERED);
      if (main) carryParams(main, F()?.empty());
    }
  }

  globalThis.RTListFilters = Object.freeze({
    Controls,
    NativeList,
    viewRow,
    carryParams,
    readState,
    LABEL,
    FILTERED
  });
})();
