import type { Discovery } from './controller';
import { FEED_TRIGGER, MENU_LABEL } from './constants';
import { make, pageMain } from './dom-helpers';
import type { DropdownHost } from './types';

type E = Element;
type H = HTMLElement;

export const phoneSheetMethods = {
  phoneLayout(this: Discovery) {
    return Boolean(globalThis.matchMedia?.('(max-width: 767.98px)')?.matches);
  },

  // Below 768 px (Reddit's phone layout) the Sort & filter popup is a bottom sheet over a dimmed backdrop, like the
  // filter sheets profile search opens. The backdrop sits beside the popup (same stacking context) and closes it.
  syncFeedSheet(this: Discovery, dropdown?: DropdownHost | null) {
    if (!dropdown) return;
    dropdown.toggleAttribute('data-rt-feed-sheet', !this.isSearch());
    if (this.feedSheetDropdown !== dropdown) {
      this.feedSheetObserver?.disconnect();
      this.feedSheetScrim?.remove();
      this.feedSheetScrim = null;
      this.feedSheetDropdown = dropdown;
      this.feedSheetObserver = new MutationObserver(() => this.updateFeedSheetScrim());
      this.feedSheetObserver.observe(dropdown, { attributes: true, attributeFilter: ['open'] });
    }
    this.updateFeedSheetScrim();
  },

  updateFeedSheetScrim(this: Discovery) {
    const dropdown = this.feedSheetDropdown,
      open = Boolean(
        dropdown?.isConnected &&
          dropdown.hasAttribute('open') &&
          dropdown.hasAttribute('data-rt-feed-sheet') &&
          this.phoneLayout()
      );
    if (!open) {
      this.feedSheetScrim?.remove();
      this.feedSheetScrim = null;
      return;
    }
    if (this.feedSheetScrim?.isConnected) return;
    const scrim = (this.feedSheetScrim = make('div', 'rt-inline-sheet-scrim'));
    scrim.dataset.rtUi = 'feed-sheet-scrim';
    scrim.setAttribute('aria-hidden', 'true');
    scrim.style.cssText = 'position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.6)';
    scrim.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if ('open' in dropdown!) dropdown!.open = false;
      dropdown!.removeAttribute('open');
    });
    (dropdown!.shadowRoot || document.body).append(scrim);
  },

  // The phone sheet follows the same live menus as the desktop control. Navigation stays inside the sheet.
  phoneSheetOn(this: Discovery) {
    return (
      this.phoneLayout() &&
      !this.isSearch() &&
      this.context?.kind === 'profile' &&
      !this.context.section &&
      Boolean(this.activityMain?.isConnected && globalThis.RTFeedSheet)
    );
  },

  hookPhoneSheet(this: Discovery, dropdown?: DropdownHost | null) {
    if (!dropdown || dropdown.rtPhoneSheetHook) return;
    const handler = (event: Event) => {
      const button = (event.target as E)?.closest?.(FEED_TRIGGER);
      if (!button || !this.phoneSheetOn() || this.activityDropdown !== dropdown) return;
      if (event.type === 'keydown' && !['Enter', ' '].includes((event as KeyboardEvent).key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === 'pointerdown') return;
      this.openPhoneSheet(dropdown, button);
    };
    dropdown.rtPhoneSheetHook = handler;
    for (const type of ['pointerdown', 'click', 'keydown']) dropdown.addEventListener(type, handler, true);
  },

  openPhoneSheet(this: Discovery, dropdown: DropdownHost, button?: Element | null) {
    if ('open' in dropdown) dropdown.open = false;
    dropdown.removeAttribute('open');
    globalThis.RTFeedSheet!.open({
      title: MENU_LABEL,
      returnFocus: button,
      build: (body, ui) => this.buildPhoneSheet(ui)
    });
  },

  buildPhoneSheet(this: Discovery, ui: RTFeedSheetUi) {
    if (!this.activityMain?.isConnected) {
      ui.close();
      return;
    }
    const f = globalThis.RTFeedFilters,
      m = this.rtMenu,
      content = this.activityMain.parentElement!;
    f?.appliedRow?.(ui, this.rtChips);
    const label = (el?: Element | null) =>
      (
        el?.getAttribute('aria-label') ||
        el?.querySelector('.rt-menu-caption')?.textContent ||
        el?.textContent ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim();
    const picked = (el: Element) =>
      el.matches('[aria-checked="true"],[aria-current="true"],[aria-current="page"]') ||
      Boolean(el.querySelector('[icon-name="checkmark"],[data-rt-check]'));
    const icon = (el?: Element | null) =>
      el?.querySelector('.rt-menu-lead,svg[icon-name]:not([icon-name="checkmark"])')?.cloneNode(true);
    const current = (el?: Element | null) => el?.querySelector('[data-rt-menu-value]')?.textContent?.trim();
    const visible = (el: H) => !el.hidden && el.dataset.rtSearchSortHidden === undefined;
    const linkOrClick = (el: H) =>
      el.hasAttribute('href') ? { href: el.getAttribute('href')! } : { onSelect: () => el.click() };
    const group = (
      title: string,
      source: Element | null | undefined,
      subtitle: string,
      build: (body: HTMLElement, ui: RTFeedSheetUi) => void
    ) => {
      ui.row({
        label: title,
        icon: icon(source),
        subtitle,
        chevron: true,
        keepOpen: true,
        onSelect: () => ui.push({ title, build })
      });
    };
    const options = (page: RTFeedSheetUi, items: H[]) => {
      for (const item of items.filter(visible))
        page.row({ label: label(item), icon: icon(item), selected: picked(item), ...linkOrClick(item) });
    };

    const [sort, view] = this.menuGroups || [];
    const sorts = (sort?.items || []).filter(visible);
    const old = m?.old,
      oldSelected = Boolean(old && picked(old));
    const times = [
      ...(content.querySelector('.submenu-container')?.querySelectorAll<H>('rpl-menu-item[href]') || [])
    ];
    const selectedRange = times.find(picked);
    const range = label(selectedRange),
      sortValue = oldSelected ? 'Old' : label(sorts.find(picked)) || current(sort?.row) || 'Sort';
    if (sorts.length || old)
      group(
        'Sort',
        sort?.row,
        [sortValue, sortValue === 'Top' && range].filter(Boolean).join(' · '),
        (_body, page) => {
          for (const item of sorts) {
            const name = label(item),
              selected = !oldSelected && picked(item);
            const glyph = selected ? f?.svgIcon(name.toLowerCase() + '-fill', 20) || icon(item) : icon(item);
            if (name === 'Top' && times.length) {
              page.row({
                label: name,
                subtitle: selected ? range : '',
                icon: glyph,
                chevron: true,
                keepOpen: true,
                onSelect: () =>
                  page.push({
                    title: 'Time range',
                    build: (_timeBody, timePage) => options(timePage, times)
                  })
              });
            } else page.row({ label: name, icon: glyph, selected, ...linkOrClick(item) });
          }
          if (old)
            page.row({
              label: 'Old',
              subtitle: 'From the archive',
              icon: icon(old),
              selected: oldSelected,
              onSelect: () => old.click()
            });
        }
      );
    if (view?.items?.length)
      group('View', view.row, label(view.items.find(picked)) || current(view.row) || 'Card', (_body, page) =>
        options(page, view.items)
      );

    const activity = [...(this.activityMenu?.querySelectorAll<H>('[data-rt-activity-filter]') || [])];
    const activityRow = this.activityMain.querySelector('[data-rt-activity-value]')?.closest('rpl-menu-item');
    if (activity.length)
      group(
        'Activity',
        activityRow,
        label(activity.find(picked)) || current(activityRow) || 'All activity',
        (_body, page) => options(page, activity)
      );
    if (m?.date?.size)
      group('Date', m.groups.date!.el, current(m.groups.date!.el) || 'Any time', (_body, page) =>
        options(page, [...m.date.values()])
      );
    if (m?.typeList)
      group('Post type', m.groups.type!.el, current(m.groups.type!.el) || 'All types', (_body, page) => {
        globalThis.RTFeedSheet!.postTypeRows(page, {
          selected: this.rtFilters?.types || [],
          onClear: () => this.rtMenu?.all?.click(),
          onToggle: (type) => this.rtMenu?.types.get(type)?.click()
        });
      });
    if (m?.sub?.panel)
      group('Community', m.groups.sub!.el, current(m.groups.sub!.el) || 'All', (_body, page) => {
        const panel = this.rtMenu?.sub?.panel;
        if (!panel) return;
        const home = panel.el.parentElement,
          next = panel.el.nextSibling;
        panel.reset?.();
        this.loadSubredditCounts?.();
        page.lend(panel.el, () => {
          if (home?.isConnected) home.insertBefore(panel.el, next?.parentNode === home ? next : null);
        });
      });
    const refresh = this.activityMenu?.querySelector<H>('[data-rt-ui="activity-refresh"]');
    if (refresh) {
      ui.divider();
      ui.row({ label: label(refresh), icon: icon(refresh), onSelect: () => refresh.click() });
    }
  },

  /* Your own lists take the profile's Date, Post type and Community filters (docs/feed-controls-ux-plan.md §18), in a
       Filter pill beside Reddit's View pill, the only control Reddit puts on them. Removed and History (ours) only choose
       among the items their walk has read; Reddit's own lists are judged card by card (list-filters.js NativeList). */
  syncSectionFilters(this: Discovery) {
    const L = globalThis.RTListFilters,
      f = globalThis.RTFeedFilters;
    if (!L || !f || !this.context?.section || !this.host?.isConnected) return;
    const c = (this.sectionFilters ||= new L.Controls({
      read: () => this.rtFilters || f.empty(),
      apply: (next) => this.setFilters(next),
      communities: () => this.subredditCounts(),
      dateLabel: 'Filter your list by date'
    }));
    if (this.rtChips !== c.chips) {
      if (this.rtChips) globalThis.RTFeedFilters?.releaseRail?.(this.rtChips);
      this.rtChips?.remove();
      this.rtChips = c.chips;
    }
    const main = this.feed?.closest('main');
    // A Filter pill left by the list this page showed before (Saved, Hidden…) is not this view's.
    for (const stale of main?.querySelectorAll(
      '[data-rt-ui="list-filters"],[data-rt-ui="list-filter-row"]'
    ) || [])
      if (!c.owns(stale) && !stale.contains(c.bar)) stale.remove();
    const row = L.viewRow(main);
    if (row) c.place(row);
    else c.place(null, { parent: this.host });
    L.carryParams(main, this.rtFilters);
  },

  syncListFilters(this: Discovery, feed?: HTMLElement | null) {
    const L = globalThis.RTListFilters;
    if (!L) return;
    if (this.dead || !this.settings.postDiscovery || this.settingsPending || this.settingsError) {
      this.listFilters?.detach();
      return;
    }
    this.listFilters ||= new L.NativeList({
      reload: () => this.reloadPage(),
      holdMs: this.outgoingHoldMs ?? 6000
    });
    if (feed) this.listFilters.attach({ feed, main: pageMain() });
  }
};
