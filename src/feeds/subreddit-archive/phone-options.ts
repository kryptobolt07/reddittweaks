import type { SubredditArchive } from './controller';
import { make } from './dom';

export const phoneOptionsMethods = {
  // Reddit's phone community row (measured on a live subreddit, 412 px): Feed / About pill tabs on the left, Feed
  // options and the view switch on the right, one 40 px row with 8 px above and below. Sort, Date and Post type live
  // in the Sort & filter sheet, as on live subreddits; desktop keeps its own control row.
  buildMobileTabs(this: SubredditArchive) {
    const bar = make('div', 'rt-sra-mobile-tabs flex justify-between flex-wrap mb-xs mt-xs');
    bar.dataset.rtUi = 'archive-mobile-tabs';
    const left = make('div', 'rt-sra-tab-group'),
      list = make('div', 'flex mx-md shrink-0');
    list.setAttribute('role', 'tablist');
    list.setAttribute('aria-label', 'Community sections');
    left.append(list);
    const tabClass =
      'rt-sra-mobile-tab inline-flex flex-col text-secondary-plain-weak text-body-2 relative rounded-full hover:no-underline hover:text-secondary-plain ps-md pe-md hover:bg-secondary-background-hover hover:text-secondary-content active:bg-secondary-background';
    const tabs: HTMLButtonElement[] = [];
    const select = (key: string) => {
      this.mobileTab = key;
      for (const tab of tabs) {
        const on = tab.dataset.rtTab === key;
        tab.setAttribute('aria-selected', String(on));
        tab.classList.toggle('bg-secondary-background-selected', on);
        tab.classList.toggle('!text-neutral-content-strong', on);
      }
      if (this.mainEl) this.mainEl.hidden = key === 'about';
      if (this.mobileAboutEl) this.mobileAboutEl.hidden = key !== 'about';
      if (right) right.hidden = key === 'about';
    };
    for (const [key, label] of [
      ['feed', 'Feed'],
      ['about', 'About']
    ]) {
      const tab = make('button', tabClass),
        outer = make('span', 'inline-flex'),
        inner = make('span', 'inline-flex flex-row items-center gap-xs py-[0.625rem]');
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.dataset.rtTab = key;
      inner.append(make('span', '', label));
      outer.append(inner);
      tab.append(outer);
      tab.addEventListener('click', () => select(key));
      tabs.push(tab);
      list.append(tab);
    }
    const f = globalThis.RTFeedFilters;
    let right: HTMLElement | null = null;
    if (globalThis.RTFeedSheet && f) {
      right = make('div', 'rt-sra-phone-options flex me-md ms-auto');
      const options = (this.phoneOptionsBtn = make(
        'button',
        'rt-search-inline-filter rt-community-button',
        'Sort & filter'
      ));
      options.type = 'button';
      options.dataset.rtUi = 'archive-feed-options';
      options.setAttribute('aria-haspopup', 'dialog');
      options.setAttribute('aria-expanded', 'false');
      options.prepend(f.svgIcon('filter', 16)!);
      options.append(f.svgIcon('caret-down', 16)!);
      options.addEventListener('click', (event) => {
        event.preventDefault();
        this.openPhoneOptions();
      });
      const view = (this.phoneViewBtn = make('button', 'rt-sra-phone-view rt-search-inline-filter'));
      view.type = 'button';
      view.dataset.rtUi = 'archive-phone-view';
      view.addEventListener('click', (event) => {
        event.preventDefault();
        this.setViewType(this.viewType === 'compactView' ? 'cardView' : 'compactView');
      });
      const wrap = make('div', 'flex items-center');
      wrap.append(options);
      right.append(wrap, view);
    }
    bar.append(left, ...(right ? [right] : []));
    select(this.mobileTab || 'feed');
    if (this.menuRows) this.syncMenu();
    return bar;
  },

  // The phone Sort & filter sheet: one row per option with its current value; each opens its own page.
  openPhoneOptions(this: SubredditArchive) {
    const sheet = globalThis.RTFeedSheet,
      f = globalThis.RTFeedFilters,
      button = this.phoneOptionsBtn;
    if (!sheet || !f || !this.phoneChoices) return;
    button?.setAttribute('aria-expanded', 'true');
    const { sorts, dates, custom, types } = this.phoneChoices;
    sheet.open({
      title: 'Sort & filter',
      returnFocus: button,
      onClose: () => button?.setAttribute('aria-expanded', 'false'),
      build: (_body, ui) => {
        const mode = this.sortMode(),
          state = this.filterState(),
          labels = f.valueLabels
            ? f.valueLabels(state)
            : ({} as Partial<ReturnType<RTFeedFiltersApi['valueLabels']>>);
        f.appliedRow?.(ui, this.chipsEl);
        const sortNow = sorts.find((choice) => choice.key === mode);
        ui.row({
          label: 'Sort by',
          icon: f.svgIcon('sort', 20),
          subtitle: sortNow?.label || 'New',
          chevron: true,
          keepOpen: true,
          onSelect: () => {
            ui.push({
              title: 'Sort by',
              build: (_b, page) => {
                for (const choice of sorts)
                  page.row({
                    label: choice.label,
                    subtitle: choice.subtitle || '',
                    selected: choice.key === this.sortMode(),
                    onSelect: () => choice.apply()
                  });
              }
            });
            return { stay: true };
          }
        });
        ui.row({
          label: 'Date',
          icon: f.svgIcon('calendar', 20),
          subtitle: state.date ? labels.date || 'Custom range' : 'All time',
          chevron: true,
          keepOpen: true,
          onSelect: () => {
            ui.push({
              title: 'Date',
              build: (_b, page) => {
                const now = this.filterState().date;
                for (const choice of dates)
                  page.row({
                    label: choice.label,
                    selected: choice.key === 'any' ? !now : now?.preset === choice.key,
                    onSelect: () => choice.apply()
                  });
                page.row({
                  label: 'Custom range…',
                  selected: Boolean((now as { from?: string } | null)?.from),
                  onSelect: () => {
                    page.close();
                    custom();
                  }
                });
              }
            });
            return { stay: true };
          }
        });
        const picked = state.types,
          [one, ...more] = picked;
        ui.row({
          label: 'Post type',
          icon: f.svgIcon(
            one && !more.length ? (one === 'gif' ? 'gif-post-outline' : f.typeIcons[one]) : 'text-post',
            20
          ),
          subtitle: picked.length ? labels.type || picked.length + ' types' : 'All types',
          chevron: true,
          keepOpen: true,
          onSelect: () => {
            ui.push({
              title: 'Post type',
              build: (_b, page) => {
                sheet.postTypeRows(page, {
                  selected: this.filterState().types,
                  onClear: () => types.clear(),
                  onToggle: (type) => types.toggle(type)
                });
              }
            });
            return { stay: true };
          }
        });
      }
    });
  }
};
