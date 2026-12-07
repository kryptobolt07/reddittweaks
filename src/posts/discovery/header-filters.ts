import type { Discovery } from './controller';
import { FEED_TRIGGER, MENU_LABEL } from './constants';
import { make } from './dom-helpers';
import { glyph } from './icons';
import type { FeedFilterState } from './types';

// One filter pill in the header search (chip) and the state it was drawn from.
interface HeaderChip {
  chip: RTFeedFilterChip;
  shown: FeedFilterState;
  all?: HeaderChip[];
}

type ChipRemover = Pick<RTFeedFilterChip, 'remove'>;
type E = Element;
type H = HTMLElement;

interface HeaderFiltersMethods {
  relabelTrigger(this: Discovery, dropdown?: HTMLElement | null): void;
  placeFilterChips(this: Discovery): void;
  renderFilterChips(this: Discovery): void;
  headerFilterChips(this: Discovery): HeaderChip[];
  syncHeaderFilters(this: Discovery): void;
  fitHeaderChips(this: Discovery): void;
  removeHeaderChip(this: Discovery, chip: ChipRemover, shown: FeedFilterState): void;
  headerPillsCrowd(this: Discovery, items: HeaderChip[], host: HTMLElement | null): boolean;
  toggleHeaderFilterCard(this: Discovery, anchor: HTMLElement, all: HeaderChip[]): void;
  openHeaderFilterCard(this: Discovery, anchor: HTMLElement, all: HeaderChip[]): void;
  closeHeaderFilterCard(this: Discovery, focus?: boolean): void;
  clearHeaderFilters(this: Discovery, options?: { keepRow?: boolean; keepElements?: boolean }): void;
}

export const headerFiltersMethods: HeaderFiltersMethods = {
  // Pills sit on the Sort & filter row, right of the button (like the chat search filter rail).
  // The button can be wrapped in a narrow box (Comments tab), so climb to the full-width row first.
  relabelTrigger(this: Discovery, dropdown: HTMLElement | null = this.activityDropdown) {
    const button = dropdown?.querySelector?.<HTMLElement>(FEED_TRIGGER);
    if (!button) return;
    if (!('rtFeedTrigger' in button.dataset)) button.dataset.rtFeedTrigger = '';
    if (button.getAttribute('aria-label') !== MENU_LABEL) button.setAttribute('aria-label', MENU_LABEL);
    const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      if (node.nodeValue!.includes('Feed options'))
        node.nodeValue = node.nodeValue!.replace('Feed options', MENU_LABEL);
    // Reddit's menu heading too, so the menu reads the same as its button (docs/feed-controls-ux-plan.md, 1).
    for (const heading of dropdown!.querySelectorAll(
      '[slot="dropdown-items"] *:not(rpl-menu-item),rpl-menu > :not(rpl-menu-item)'
    ))
      for (const node of heading.childNodes)
        if (node.nodeType === 3 && node.nodeValue!.trim() === 'Feed options')
          node.nodeValue = node.nodeValue!.replace('Feed options', MENU_LABEL);
  },

  placeFilterChips(this: Discovery) {
    this.relabelTrigger();
    const chips = this.rtChips;
    if (!chips || this.sectionFilters?.chips === chips) return;
    for (const stale of document.querySelectorAll('[data-rt-ui="filter-chips"]'))
      if (stale !== chips) stale.remove();
    if (this.isSearch() && this.controlsTarget?.isConnected) {
      const row = this.controlsTarget;
      row.className = 'flex items-center gap-xs my-md';
      if (chips.parentNode !== row) row.append(chips);
      chips.dataset.rtRail = 'true';
      return;
    }
    const up = (node: HTMLElement) => {
      const root = node.getRootNode();
      return node.parentNode === root && root !== document ? (root as ShadowRoot).host : node.parentElement;
    };
    let node: HTMLElement | null = this.activityDropdown?.isConnected ? this.activityDropdown : null;
    if (node) {
      let guard = 0;
      node = node.closest?.<HTMLElement>('shreddit-layout-event-setter') || node;
      while (guard++ < 6) {
        const parent = up(node) as HTMLElement | null;
        if (!parent || parent === document.body) break;
        const style = getComputedStyle(parent),
          width = parent.getBoundingClientRect().width;
        if (style.display !== 'contents' && width >= 320 && /flex/.test(style.display)) break;
        node = parent;
      }
      // After every control in that row, so pills never move one (docs/filter-pills-spec.md).
      const parent = up(node!) as HTMLElement | null;
      if (parent && parent !== document.body && /flex/.test(getComputedStyle(parent).display)) {
        if (parent.lastElementChild !== chips) parent.append(chips);
        chips.dataset.rtRail = 'true';
        return;
      }
    }
    delete chips.dataset.rtRail;
    if (this.host && chips.parentNode !== this.host) this.host.prepend(chips);
  },

  renderFilterChips(this: Discovery) {
    const f = globalThis.RTFeedFilters;
    if (!f || !this.rtChips) return;
    if (this.sectionFilters?.chips === this.rtChips) {
      this.sectionFilters.sync();
      return;
    }
    this.placeFilterChips();
    const shown = { ...(this.rtFilters || f.empty()) };
    if (!this.oldSort()) shown.sort = null;
    f.renderChips(this.rtChips, shown, {
      make,
      glyph,
      onChange: (next: FeedFilterState) =>
        this.setFilters(shown.sort ? next : { ...next, sort: this.rtFilters?.sort ?? null })
    });
    f.fitRail?.(this.rtChips, {
      badgeFor: this.activityDropdown?.querySelector?.(FEED_TRIGGER) || null
    });
    this.syncHeaderFilters();
  },

  // Profile search on desktop: the filters sit in Reddit's header search as scope pills next to
  // u/name (and the list pill), like Reddit's own scope. The in-page pills stay for other layouts.
  headerFilterChips(this: Discovery): HeaderChip[] {
    const f = globalThis.RTFeedFilters;
    if (!f || !this.isSearch() || this.dead || !this.settings?.postDiscovery) return [];
    const shown = { ...(this.rtFilters || f.empty()) };
    if (!this.oldSort()) shown.sort = null;
    const chips = f.chipList(shown).filter((chip) => !chip.id.startsWith('sub:'));
    // Several communities share one pill so the search field keeps its room.
    if (shown.subreddits.length > 1)
      chips.push({
        id: 'subs',
        label: shown.subreddits.length + ' communities',
        icon: 'community-fill',
        remove: (state: FeedFilterState) => ({ ...state, subreddits: [] })
      });
    else chips.push(...f.chipList({ ...f.empty(), subreddits: shown.subreddits }));
    return chips.map((chip) => ({ chip, shown }));
  },

  syncHeaderFilters(this: Discovery) {
    const f = globalThis.RTFeedFilters,
      host = document.querySelector<HTMLElement>('reddit-search-large'),
      root = host?.shadowRoot || host;
    const native = root?.querySelector<HTMLElement>(
        '#search-input-remove-filter,rpl-input-chip.scoped-search-pill:not([data-rt-list-chip]):not([data-rt-header-filter])'
      ),
      field = root?.querySelector('faceplate-search-input[name="q"]');
    // Desktop layout decides; the field's width is 0 while Reddit hydrates it, which must not move the pills.
    const wide = Boolean(field) && globalThis.matchMedia?.('(min-width: 768px)')?.matches !== false;
    let items: HeaderChip[] = native && wide ? this.headerFilterChips() : [];
    // Many filters crowd the search field: fold them into one "N filters" pill that opens a card listing each.
    if (items.length > 1 && this.headerPillsCrowd(items, host)) {
      const all = items,
        shown = all[0].shown;
      items = [
        {
          chip: {
            id: 'filters',
            label: all.length + ' filters',
            icon: 'filter',
            remove: (state: FeedFilterState) => all.reduce((acc, { chip }) => chip.remove(acc), state)
          },
          shown,
          all
        }
      ];
    }
    const existing = [...(root?.querySelectorAll('[data-rt-header-filter]') || [])],
      sig = JSON.stringify(
        items.map(({ chip, all }) => [chip.id, chip.label, ...(all || []).map(({ chip }) => chip.label)])
      );
    const after = (root?.querySelector('[data-rt-list-chip]') || native)!;
    // Same pills after Reddit re-rendered the header: move the same elements back (no blank re-render).
    if (
      items.length &&
      this.headerFilterSig === sig &&
      this.headerPillEls?.length === items.length &&
      !existing.length
    ) {
      let at = after;
      for (const el of this.headerPillEls) {
        at.after(el);
        at = el;
      }
    } else if (
      !(
        items.length &&
        this.headerFilterSig === sig &&
        existing.length === items.length &&
        existing[0]?.previousElementSibling === after
      )
    ) {
      for (const el of existing) el.remove();
      this.headerFilterSig = sig;
      this.headerPillEls = [];
      let at = after;
      this.closeHeaderFilterCard();
      for (const { chip, shown, all } of items) {
        const el = f!.pill(chip, { make, glyph, onRemove: () => this.removeHeaderChip(chip, shown) });
        if (all) {
          el.setAttribute('aria-label', chip.label + ': ' + all.map(({ chip }) => chip.label).join(', '));
          el.setAttribute('aria-haspopup', 'dialog');
          el.querySelector('.rt-filter-chip-remove')?.setAttribute('aria-label', 'Clear all filters');
          // A click on the pill opens the list; only its × clears everything.
          el.addEventListener(
            'click',
            (event) => {
              if (
                event.composedPath().some((node) => (node as E).classList?.contains('rt-filter-chip-remove'))
              )
                return;
              event.preventDefault();
              event.stopImmediatePropagation();
              this.toggleHeaderFilterCard(el, all);
            },
            true
          );
        }
        el.dataset.rtHeaderFilter = chip.id;
        if (native!.hasAttribute('selected')) el.setAttribute('selected', '');
        el.setAttribute('slot', native!.getAttribute('slot') || 'chips');
        el.className = native!.className + ' rt-filter-chip';
        el.style.marginInlineStart = '4px';
        el.style.flex = 'none';
        // Our stylesheet doesn't reach Reddit's shadow root: size the icon and close control inline.
        for (const node of el.querySelectorAll<HTMLElement>(
          '.rt-filter-chip-icon,.rt-filter-chip-icon svg,.rt-filter-chip-icon img'
        ))
          Object.assign(node.style, {
            display: 'inline-flex',
            width: '16px',
            height: '16px',
            borderRadius: node.tagName === 'svg' ? '' : '50%',
            overflow: 'hidden',
            objectFit: 'cover',
            margin: '0'
          });
        const remove = el.querySelector<HTMLElement>('.rt-filter-chip-remove')!;
        Object.assign(remove.style, {
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '16px',
          height: '16px',
          padding: '0',
          border: '0',
          background: 'none',
          color: 'inherit',
          cursor: 'pointer'
        });
        for (const svg of remove.querySelectorAll<SVGElement>('svg'))
          Object.assign(svg.style, { width: '12px', height: '12px' });
        at.after(el);
        at = el;
        this.headerPillEls.push(el);
      }
    }
    // The header shows them, so the in-page row doesn't repeat them.
    if (this.rtChips) this.rtChips.toggleAttribute('data-rt-in-header', Boolean(items.length));
    if (items.length && this.rtChips) this.rtChips.hidden = true;
    if (items.length && root && !this.headerFilterObserver) {
      this.headerFilterObserver = new MutationObserver(() => {
        if (this.headerFilterQueued) return;
        this.headerFilterQueued = true;
        queueMicrotask(() => {
          this.headerFilterQueued = false;
          if (this.headerFilterObserver) this.syncHeaderFilters();
        });
      });
      this.headerFilterObserver.observe(root, { childList: true, subtree: true });
      this.headerFilterRoot = root;
      const form = root.querySelector('form');
      if (form) {
        this.headerFilterForm = form;
        form.addEventListener('submit', this.onOwnSubmit, true);
      }
    } else if (!items.length) this.clearHeaderFilters({ keepRow: true });
    this.fitHeaderChips();
  },

  /* All chips in the header search share its row with the text field (Reddit's u/ scope pill, our list pill and
       filter pills). When they take more than half the field, ours become compact (icon, plus a count such as "3"),
       with the full name as their tooltip, and Reddit's pill is capped, so typed text keeps most of the row. */
  fitHeaderChips(this: Discovery) {
    if (!this.onHeaderResize) {
      this.onHeaderResize = () => this.fitHeaderChips();
      addEventListener('resize', this.onHeaderResize);
    }
    const host = document.querySelector('reddit-search-large'),
      root = host?.shadowRoot;
    if (!root) return;
    const field = root.querySelector('faceplate-search-input[name="q"]'),
      bar = field?.getBoundingClientRect?.().width || 0;
    const ours = [...root.querySelectorAll<H>('[data-rt-list-chip],[data-rt-header-filter]')],
      native = root.querySelector('rpl-input-chip:not([data-rt-list-chip]):not([data-rt-header-filter])');
    // Full widths are measured only while a chip shows its full label, so deciding never flips the DOM back and forth
    // (the header observer would see each flip as a change and sync again).
    this.fullChipWidths ||= new WeakMap();
    const width = (el: Element | null) => {
      if ((el as H).dataset.rtCompact !== 'true' && !(el === native && (native as H).style.maxWidth))
        this.fullChipWidths.set(el!, el!.getBoundingClientRect?.().width || 0);
      return this.fullChipWidths.get(el!) || 0;
    };
    const used =
        bar && ours.length
          ? [native, ...ours].filter(Boolean).reduce((sum, el) => sum + width(el) + 4, 0)
          : 0,
      on = Boolean(bar) && used > bar * 0.5;
    for (const el of ours) {
      if (el.dataset.rtCompact === String(on)) continue;
      el.dataset.rtCompact = String(on);
      const label = el.querySelector<HTMLElement>('.rt-filter-chip-label');
      if (label) {
        if (label.dataset.rtFull == null) label.dataset.rtFull = label.textContent!;
        const full = label.dataset.rtFull,
          count = full.match(/^\d[\d,.]*(?=\s)/)?.[0],
          text = on ? count || full : full;
        if (label.textContent !== text) label.textContent = text;
        label.style.display = on && !count ? 'none' : '';
        if (on) el.title = full;
        else el.removeAttribute('title');
      } else {
        const text = el.querySelector<HTMLElement>('.text-label-2');
        if (text) {
          text.style.display = on ? 'none' : '';
          if (on) el.title = text.textContent!.trim();
          else el.removeAttribute('title');
        }
      }
    }
    if (native && ((native as H).style.maxWidth === '160px') !== on) {
      (native as H).style.maxWidth = on ? '160px' : '';
      (native as H).style.overflow = on ? 'hidden' : '';
    }
  },

  removeHeaderChip(this: Discovery, chip: ChipRemover, shown: FeedFilterState) {
    const f = globalThis.RTFeedFilters!,
      next = chip.remove(f.clone(shown));
    this.setFilters(shown.sort ? next : { ...next, sort: this.rtFilters?.sort ?? null });
  },

  // Estimated pill widths (Reddit's input chip: 11+16+5 before the 600 12px label, 4+16+5 after, 1px borders, 4px apart)
  // against 42% of the header search bar, so the text field keeps most of the room.
  headerPillsCrowd(this: Discovery, items: HeaderChip[], host: HTMLElement | null) {
    const width = host?.getBoundingClientRect?.().width || 0;
    if (!width) return items.length > 2;
    return items.reduce((sum, { chip }) => sum + 62 + 6.6 * String(chip.label).length, 0) > width * 0.42;
  },

  toggleHeaderFilterCard(this: Discovery, anchor: HTMLElement, all: HeaderChip[]) {
    if (this.headerFilterCard?.anchor === anchor) {
      this.closeHeaderFilterCard(true);
      return;
    }
    this.openHeaderFilterCard(anchor, all);
  },

  openHeaderFilterCard(this: Discovery, anchor: HTMLElement, all: HeaderChip[]) {
    this.closeHeaderFilterCard();
    const f = globalThis.RTFeedFilters!;
    const card = make('div', 'rt-header-filters');
    card.dataset.rtUi = 'header-filters';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Search filters');
    const head = make('div', 'rt-header-filters-head'),
      clear = make('button', 'rt-header-filters-clear', 'Clear all');
    clear.type = 'button';
    clear.addEventListener('click', (event) => {
      event.preventDefault();
      const shown = all[0].shown;
      this.closeHeaderFilterCard();
      this.removeHeaderChip(
        { remove: (state: FeedFilterState) => all.reduce((acc, { chip }) => chip.remove(acc), state) },
        shown
      );
    });
    head.append(make('span', 'rt-header-filters-title', 'Filters'), clear);
    const list = make('div', 'rt-header-filters-list');
    for (const { chip, shown } of all)
      list.append(
        f.pill(chip, {
          make,
          glyph,
          onRemove: () => {
            this.closeHeaderFilterCard();
            this.removeHeaderChip(chip, shown);
          }
        })
      );
    card.append(head, list);
    document.body.append(card);
    const box = anchor.getBoundingClientRect(),
      width = card.getBoundingClientRect().width || 320;
    card.style.left = Math.max(8, Math.min(box.left, innerWidth - width - 8)) + 'px';
    card.style.top = box.bottom + 8 + 'px';
    const outside = (event: PointerEvent) => {
      const path = event.composedPath();
      if (!path.includes(card) && !path.includes(anchor)) this.closeHeaderFilterCard();
    };
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.closeHeaderFilterCard(true);
      }
    };
    const away = () => this.closeHeaderFilterCard();
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', keys, true);
    addEventListener('scroll', away, { passive: true, once: true });
    addEventListener('resize', away, { once: true });
    anchor.setAttribute('aria-expanded', 'true');
    this.headerFilterCard = {
      card,
      anchor,
      cleanup: () => {
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', keys, true);
        removeEventListener('scroll', away);
        removeEventListener('resize', away);
      }
    };
    clear.focus({ preventScroll: true });
  },

  closeHeaderFilterCard(this: Discovery, focus = false) {
    const open = this.headerFilterCard;
    if (!open) return;
    this.headerFilterCard = null;
    open.cleanup();
    open.card.remove();
    open.anchor.setAttribute('aria-expanded', 'false');
    if (focus && open.anchor.isConnected) open.anchor.focus?.({ preventScroll: true });
  },

  clearHeaderFilters(
    this: Discovery,
    { keepRow = false, keepElements = false }: { keepRow?: boolean; keepElements?: boolean } = {}
  ) {
    this.closeHeaderFilterCard();
    this.headerFilterObserver?.disconnect();
    this.headerFilterObserver = null;
    this.headerFilterSig = '';
    this.headerPillEls = null;
    this.headerFilterRoot = null;
    this.headerFilterForm?.removeEventListener('submit', this.onOwnSubmit, true);
    this.headerFilterForm = null;
    if (!keepElements)
      for (const el of document
        .querySelector('reddit-search-large')
        ?.shadowRoot?.querySelectorAll('[data-rt-header-filter]') || [])
        el.remove();
    if (!keepRow && this.rtChips?.hasAttribute('data-rt-in-header')) {
      this.rtChips.removeAttribute('data-rt-in-header');
    }
  }
};
