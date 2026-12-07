import type { SubredditArchive } from './controller';
import { compact, glyph, make } from './dom';
import { redditCaret } from './icons';

export const controlsMethods = {
  // Phones (below Reddit's 768 px layout): each menu opens as Reddit's bottom sheet (dimmed backdrop, 48 px title row,
  // round close button), like profile search's filter sheets; desktop keeps the popover.
  dropdown(this: SubredditArchive, label: string, build: (menu: HTMLElement) => void, { title = '' } = {}) {
    // Same classes and chevron as Reddit's sort dropdown button (text plus caret, no leading icon).
    const wrap = make('div', 'rt-sra-dropdown'),
      button = make(
        'button',
        'rt-sra-dropdown-button text-neutral-content-weak button-small button-plain items-center justify-center button inline-flex'
      );
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('rpl', '');
    const text = make('span', 'flex items-center gap-xs', label),
      caret = make('span', 'flex ms-2xs me-[-2px]');
    caret.append(redditCaret());
    button.append(text, caret);
    const menu = make('div', 'rt-sra-menu');
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    menu.dataset.rtUi = 'subreddit-menu';
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const open = menu.hidden;
      this.closeMenus();
      if (open) {
        this.syncMenu();
        const sheet = Boolean(globalThis.matchMedia?.('(max-width: 767.98px)')?.matches);
        menu.classList.toggle('rt-sra-sheet', sheet);
        if (sheet) {
          if (!menu.querySelector(':scope>.rt-inline-sheet-head')) {
            const head = make('div', 'rt-inline-sheet-head'),
              name = make(
                'span',
                'text-16 text-neutral-content-strong font-bold',
                title || text.textContent.trim()
              );
            head.append(name);
            const close = make('button', 'rt-inline-sheet-close');
            close.type = 'button';
            close.setAttribute('aria-label', 'Close');
            close.append(glyph('close'));
            close.addEventListener('click', (event) => {
              event.preventDefault();
              event.stopPropagation();
              this.closeMenus();
              button.focus();
            });
            menu.prepend(close, head);
          }
          const scrim = (this.menuScrim = make('div', 'rt-sra-sheet-scrim'));
          scrim.dataset.rtUi = 'subreddit-menu-scrim';
          scrim.setAttribute('aria-hidden', 'true');
          scrim.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.closeMenus();
          });
          wrap.insertBefore(scrim, menu);
        }
        menu.hidden = false;
        button.setAttribute('aria-expanded', 'true');
        this.openMenuEl = menu;
      }
    });
    wrap.append(button, menu);
    build(menu);
    return { wrap, button, text, menu };
  },

  closeMenus(this: SubredditArchive) {
    this.menuScrim?.remove();
    this.menuScrim = null;
    if (!this.openMenuEl) return;
    this.openMenuEl.hidden = true;
    this.openMenuEl.parentElement?.querySelector('button')?.setAttribute('aria-expanded', 'false');
    this.openMenuEl = null;
  },

  buildControls(this: SubredditArchive) {
    const f = globalThis.RTFeedFilters,
      wrap = make('div', 'rt-sra-controls');
    wrap.dataset.rtUi = 'subreddit-controls';
    const fx = (this.fx = f!.plainContext(glyph, { role: 'menuitemradio' })),
      current = () => f!.clone(this.filterState());
    this.menuRows = { sort: new Map(), date: new Map() };
    const close = () => this.closeMenus();
    const option = (menu: HTMLElement, group: 'sort' | 'date', key: string, options: RTFeedMenuOption) => {
      const el = f!.menuOption(fx, options);
      el.dataset.rtUi = 'filter-option';
      menu!.append(el);
      this.menuRows![group].set(key, el);
      return el;
    };
    const apply = (change: (next: RTFeedFilterState) => void, options?: { top?: boolean }) => {
      const next = current();
      change(next);
      this.applyFilters(next, options);
    };
    this.phoneChoices = {
      sorts: [
        {
          key: 'new',
          label: 'New',
          apply: () =>
            apply(
              (next) => {
                next.sort = null;
              },
              { top: false }
            )
        },
        {
          key: 'old',
          label: 'Old',
          apply: () =>
            apply(
              (next) => {
                next.sort = 'old';
              },
              { top: false }
            )
        },
        {
          key: 'top',
          label: 'Top',
          subtitle: 'Among loaded posts',
          apply: () =>
            apply(
              (next) => {
                next.sort = null;
              },
              { top: true }
            )
        },
        {
          key: 'comments',
          label: 'Most commented',
          subtitle: 'Among loaded posts',
          apply: () =>
            apply(
              (next) => {
                next.sort = 'comments';
              },
              { top: false }
            )
        }
      ],
      dates: [
        {
          key: 'any',
          label: 'All time',
          apply: () =>
            apply((next) => {
              next.date = null;
            })
        },
        ...f!.presets.map((preset) => ({
          key: preset.id,
          label: preset.label,
          apply: () =>
            apply((next) => {
              next.date = { preset: preset.id };
            })
        }))
      ],
      custom: () => this.openDatePicker(this.phoneOptionsBtn),
      types: {
        clear: () =>
          apply((next) => {
            next.types = [];
          }),
        toggle: (name) =>
          apply((next) => {
            next.types = next.types.includes(name)
              ? next.types.filter((x) => x !== name)
              : [...next.types, name];
          })
      }
    };
    this.sortMenu = this.dropdown(
      'New',
      (menu) => {
        option(menu, 'sort', 'new', {
          label: 'New',
          icon: false,
          value: 'new',
          onSelect: () => {
            const next = current();
            next.sort = null;
            this.applyFilters(next, { top: false });
            close();
          }
        });
        option(menu, 'sort', 'old', {
          label: 'Old',
          icon: false,
          value: 'old',
          onSelect: () => {
            const next = current();
            next.sort = 'old';
            this.applyFilters(next, { top: false });
            close();
          }
        });
        option(menu, 'sort', 'top', {
          label: 'Top',
          subtitle: 'Among loaded posts',
          icon: false,
          value: 'top',
          onSelect: () => {
            const next = current();
            next.sort = null;
            this.applyFilters(next, { top: true });
            close();
          }
        });
        option(menu, 'sort', 'comments', {
          label: 'Most commented',
          subtitle: 'Among loaded posts',
          icon: false,
          value: 'comments',
          onSelect: () => {
            const next = current();
            next.sort = 'comments';
            this.applyFilters(next, { top: false });
            close();
          }
        });
      },
      { title: 'Sort' }
    );
    this.dateMenu = this.dropdown(
      'All time',
      (menu) => {
        option(menu, 'date', 'any', {
          label: 'All time',
          icon: false,
          value: 'any',
          onSelect: () => {
            const next = current();
            next.date = null;
            this.applyFilters(next);
            close();
          }
        });
        for (const preset of f!.presets)
          option(menu, 'date', preset.id, {
            label: preset.label,
            icon: false,
            value: preset.id,
            onSelect: () => {
              const next = current();
              next.date = { preset: preset.id };
              this.applyFilters(next);
              close();
            }
          });
        option(menu, 'date', 'custom', {
          label: 'Custom range…',
          icon: false,
          value: 'custom',
          onSelect: () => {
            close();
            this.openDatePicker();
          }
        });
      },
      { title: 'Date' }
    );
    this.typeMenu = this.dropdown(
      'All posts',
      (menu) => {
        this.typeList = f!.typeOptions(fx, {
          iconSize: 16,
          outline: true,
          allIcon: 'show',
          append: (el) => menu.append(el),
          onClear: () => {
            const next = current();
            next.types = [];
            this.applyFilters(next);
          },
          onToggle: (name) => {
            const next = current();
            next.types = next.types.includes(name)
              ? next.types.filter((x) => x !== name)
              : [...next.types, name];
            this.applyFilters(next);
          }
        });
        for (const el of this.typeList.elements)
          el.setAttribute('role', el.dataset.rtSection ? 'presentation' : 'menuitemcheckbox');
      },
      { title: 'Post type' }
    );
    this.chipsEl = make('div', 'rt-filter-chips');
    this.chipsEl.hidden = true;
    this.viewBtn = make(
      'button',
      'rt-sra-view-btn button-small button-plain items-center justify-center button inline-flex ms-auto'
    );
    this.viewBtn.type = 'button';
    this.viewBtn.dataset.rtUi = 'archive-view-toggle';
    this.viewBtn.addEventListener('click', (event) => {
      event.preventDefault();
      this.setViewType(this.viewType === 'compactView' ? 'cardView' : 'compactView');
    });
    const row = make('div', 'rt-sra-control-row');
    row.append(this.sortMenu.wrap, this.dateMenu.wrap, this.typeMenu.wrap, this.chipsEl, this.viewBtn);
    wrap.append(row);
    return wrap;
  },

  syncMenu(this: SubredditArchive) {
    const f = globalThis.RTFeedFilters;
    if (!f || !this.menuRows) return;
    const state = this.filterState(),
      mode = this.sortMode();
    for (const [key, el] of this.menuRows.sort) f.markChecked(this.fx, el, key === mode);
    for (const [key, el] of this.menuRows.date)
      f.markChecked(
        this.fx,
        el,
        key === 'any'
          ? !state.date
          : key === 'custom'
            ? Boolean((state.date as { from?: string } | null)?.from)
            : state.date?.preset === key
      );
    this.typeList!.sync(state.types);
    this.sortMenu!.text.textContent = { new: 'New', old: 'Old', top: 'Top', comments: 'Most commented' }[
      mode
    ];
    const labels = f.valueLabels
      ? f.valueLabels(state)
      : ({} as Partial<ReturnType<RTFeedFiltersApi['valueLabels']>>);
    this.dateMenu!.text.textContent = state.date ? labels.date || 'Custom range' : 'All time';
    this.typeMenu!.text.textContent = state.types.length
      ? labels.type || state.types.length + ' types'
      : 'All posts';
    if (this.viewBtn) {
      const compact = this.viewType === 'compactView';
      this.viewBtn.dataset.viewType = this.viewType || 'cardView';
      this.viewBtn.setAttribute(
        'aria-label',
        compact ? 'View: Compact (switch to Card)' : 'View: Card (switch to Compact)'
      );
      this.viewBtn.title = compact ? 'Switch to Card view' : 'Switch to Compact view';
      const icon = f.svgIcon?.(compact ? 'classic' : 'card', 16) || glyph(compact ? 'classic' : 'card');
      this.viewBtn.replaceChildren(icon, make('span', 'rt-sra-view-label', compact ? 'Compact' : 'Card'));
    }
    if (this.phoneViewBtn) {
      const compact = this.viewType === 'compactView';
      this.phoneViewBtn.setAttribute(
        'aria-label',
        compact ? 'View: Compact (switch to Card)' : 'View: Card (switch to Compact)'
      );
      this.phoneViewBtn.replaceChildren(
        f.svgIcon?.(compact ? 'classic' : 'card', 16) || glyph(compact ? 'classic' : 'card'),
        f.svgIcon?.('caret-down', 16) || glyph('caret')
      );
    }
  }
};
