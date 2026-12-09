import type { Controller } from './controller';
import type { OptionsHost, PanelHandle, PanelParts, SearchRow } from './types';
import { isPhone, make, mediaTypes, menuLabel, searchDates, searchSorts, sortGlyph } from './helpers';
import { setSearchOption } from '../feed-url-filters';
import { env } from './env';

export const menusMethods = {
  openFeedMenu(this: Controller, anchor: HTMLElement = (this as OptionsHost).options!): void {
    const root = make('div', 'rt-inline-menu rt-community-feed-menu');
    root.dataset.rtUi = 'community-filter-menu';
    root.dataset.rtFeedOptions = '';
    root.setAttribute('role', 'menu');
    root.setAttribute('aria-label', menuLabel);
    const ctx = env.filters.plainContext((name) => env.filters.svgIcon(name, 16)!, { role: 'menuitem' });
    const choices = env.filters.plainContext((name) => env.filters.svgIcon(name, 16)!);
    let section = '';
    let menu: PanelHandle | undefined;
    const back = () => {
      if (!section) return false;
      const previous = section;
      render(previous === 'Time range' ? 'Sort' : '');
      root
        .querySelector<HTMLElement>('[aria-label="' + (previous === 'Time range' ? 'Top' : previous) + '"]')
        ?.focus({ preventScroll: true });
      return true;
    };
    const render = (view = '') => {
      section = view;
      root.replaceChildren();
      root.toggleAttribute('data-rt-drill', Boolean(view));
      const entry = (
        list: HTMLElement,
        label: string,
        icon: Node | string | null,
        value: string | HTMLElement
      ) => {
        const row = ctx.row(label, icon);
        row.setAttribute('aria-haspopup', 'menu');
        const trailing = make('span', 'rt-menu-value text-12 text-neutral-content-weak');
        trailing.append(value);
        trailing.dataset.rtMenuValue = '';
        row.firstElementChild!.append(trailing, env.filters.svgIcon('chevron-right', 16)!);
        ctx.activate(row, () => render(label));
        list.append(row);
      };
      if (view === 'Sort' || view === 'Time range' || view === 'Country' || view === 'State') {
        const header = env.filters.submenuHeader(view, back);
        const list = make('div', 'rt-community-menu-body');
        root.append(header.head, list);
        const { sorting, range, country, state } = this.feedSorts || {};
        const group =
          view === 'Sort' ? sorting : view === 'Time range' ? range : view === 'Country' ? country : state;
        const radios = env.filters.plainContext((name) => env.filters.svgIcon(name, 16)!, {
          role: 'menuitemradio'
        });
        for (const choice of group?.choices || []) {
          const timed = view === 'Sort' && choice.key === 'top' && range;
          const row = env.filters.menuOption(radios, {
            label: choice.label,
            icon:
              view === 'Country' || view === 'State'
                ? env.filters.svgIcon('browser', 16)
                : sortGlyph(choice, 16),
            checked: choice.selected,
            slot: true,
            onSelect: () => {
              if (timed) render('Time range');
              else {
                this.chooseFeedSort(choice);
                menu!.close();
              }
            }
          });
          if (timed) {
            row.setAttribute('aria-haspopup', 'menu');
            row.firstElementChild!.append(env.filters.svgIcon('chevron-right', 16)!);
          }
          list.append(row);
        }
        menu?.place();
        header.back.focus({ preventScroll: true });
        return;
      }
      if (view === 'View') {
        const header = env.filters.submenuHeader(view, back);
        const list = make('div', 'rt-community-menu-body');
        root.append(header.head, list);
        const radios = env.filters.plainContext((name) => env.filters.svgIcon(name, 16)!, {
          role: 'menuitemradio'
        });
        for (const choice of this.feedView?.choices || [])
          list.append(
            env.filters.menuOption(radios, {
              label: choice.label,
              icon: this.viewIcon(choice, 16),
              checked: choice.selected,
              slot: true,
              onSelect: () => {
                menu!.close(false);
                this.chooseView(choice);
              }
            })
          );
        menu?.place();
        header.back.focus({ preventScroll: true });
        return;
      }
      if (view === 'Community') {
        const panel = this.communityPanel({ onBack: back });
        root.append(panel.panel);
        menu?.place();
        panel.search.focus({ preventScroll: true });
        return;
      }
      if (view === 'Post type') {
        const header = env.filters.submenuHeader(view, back);
        const list = make('div', 'rt-community-menu-body');
        root.append(header.head, list);
        const types = env.filters.typeOptions(choices, {
          append: (el) => list.append(el),
          iconSize: 16,
          outline: true,
          allIcon: 'show',
          onToggle: (type) => {
            this.toggleType(type);
            types.sync(this.selectedTypes());
          },
          onClear: () => {
            this.applyTypes([]);
            types.sync(this.selectedTypes());
          }
        });
        types.sync(this.selectedTypes());
        const awaiting = this.awaitingOption();
        if (awaiting) {
          list.append(env.filters.sectionLabel('Moderation'));
          const toggle = env.filters.plainContext((name) => env.filters.svgIcon(name, 16)!, {
            role: 'menuitemcheckbox'
          });
          const row = env.filters.menuOption(toggle, {
            label: 'Awaiting approval',
            icon: 'activity',
            subtitle: '',
            checked: awaiting.active,
            slot: true,
            value: 'awaiting',
            onSelect: () => {
              if (awaiting.disabled) return;
              menu!.close(false);
              awaiting.toggle();
            }
          });
          row.dataset.rtAwaiting = '';
          // The source goes in the tooltip; only an unavailable option says why, in two words.
          row.title = awaiting.note;
          if (awaiting.disabled)
            row.firstElementChild!.firstElementChild?.append(
              make('span', 'rt-awaiting-note text-12 text-neutral-content-weak', 'Needs archive')
            );
          if (awaiting.disabled) {
            row.setAttribute('aria-disabled', 'true');
            row.classList.add('rt-awaiting-disabled');
          }
          list.append(row);
        }
        menu?.place();
        header.back.focus({ preventScroll: true });
        return;
      }
      if (view === 'Flair') {
        const panel = this.flairPanel({
          active: this.activeFlair(),
          onBack: back,
          onChoose: (label) => {
            this.applyFlair(label);
            menu!.close();
          }
        });
        root.append(panel.panel);
        menu?.place();
        panel.search.focus({ preventScroll: true });
        return;
      }
      const list = make('div', 'rt-community-menu-body');
      root.append(list);
      root.prepend(env.filters.sectionLabel(menuLabel));
      const sorting = this.feedSorts?.sorting;
      if (sorting) entry(list, 'Sort', 'sort', sorting.current);
      if (this.feedSorts?.country) entry(list, 'Country', 'browser', this.feedSorts.country.current);
      if (this.feedSorts?.state) entry(list, 'State', 'browser', this.feedSorts.state.current);
      if (this.feedView)
        entry(
          list,
          'View',
          this.viewIcon(
            this.feedView.choices.find((choice) => choice.selected),
            16
          ),
          this.feedView.current || 'Card'
        );
      entry(list, 'Post type', 'text-post', this.typeLabel() || 'All');
      if (this.hasCommunities()) entry(list, 'Community', 'community', this.communitySummary() || 'All');
      if (!this.scope!.global) entry(list, 'Flair', 'tag', this.flairSummary() || 'All');
      menu?.place();
    };
    render();
    menu = this.openPanel(anchor, root, { back });
    root.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  },

  openSearchMenu(this: Controller, button: HTMLButtonElement, key: string, title: string): void {
    if (this.panel?.root.dataset.rtSearchMenu === key) {
      this.panel.close();
      return;
    }
    const phone = isPhone();
    const root = make(
      'div',
      'rt-inline-menu rt-community-search-menu' +
        (phone ? ' rt-inline-sheet' : '') +
        (key === 'flair' ? ' rt-community-flair-menu' : '')
    );
    root.dataset.rtUi = 'community-filter-menu';
    root.dataset.rtSearchMenu = key;
    root.setAttribute('role', phone ? 'dialog' : 'menu');
    root.setAttribute('aria-label', title);
    let closeButton: HTMLButtonElement | undefined;
    if (phone) {
      root.setAttribute('aria-modal', 'true');
      closeButton = make('button', 'rt-inline-sheet-close');
      closeButton.type = 'button';
      closeButton.setAttribute('aria-label', 'Close');
      closeButton.append(env.filters.svgIcon('close', 16)!);
      const header = make('div', 'rt-inline-sheet-head');
      const heading = make('span');
      heading.append(make('span', '', title));
      header.append(heading);
      root.append(closeButton, header);
    }
    let flair: PanelParts | undefined;
    let list: HTMLElement | undefined;
    if (key === 'flair') {
      flair = this.flairPanel({
        active: this.activeFlair(),
        onChoose: (label) => {
          this.applyFlair(label);
          this.panel?.close();
        }
      });
      root.append(flair.panel);
    } else {
      list = make('ul', 'rt-inline-menu-list');
      list.setAttribute('role', 'menu');
      list.setAttribute('aria-label', title);
      root.append(list);
    }
    const row = ({ label, selected, onSelect, check = false, value, icon = '' }: SearchRow) => {
      const item = make('li', 'relative list-none mt-0');
      item.setAttribute('role', 'presentation');
      const choice = make('div', 'rt-inline-menu-item');
      choice.tabIndex = -1;
      choice.setAttribute('role', check ? 'menuitemcheckbox' : 'menuitemradio');
      choice.setAttribute('aria-label', label);
      choice.setAttribute('aria-checked', String(Boolean(selected)));
      const mark = make('span', 'rt-inline-mark');
      mark.append(
        check
          ? make('span', 'rt-inline-check')
          : env.filters.svgIcon(selected ? 'radio-button-fill' : 'radio-button', phone ? 20 : 16)!
      );
      const lead = make('span', 'rt-community-search-lead');
      lead.append(mark);
      if (icon) lead.append(env.filters.svgIcon(icon, 16)!);
      lead.append(make('span', 'rt-inline-menu-label', label));
      choice.append(lead);
      const choose = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        onSelect();
        if (!check) {
          this.panel?.close();
          button.focus({ preventScroll: true });
        } else {
          renderMedia();
          list!
            .querySelector<HTMLElement>('[data-rt-media-type="' + value + '"]')
            ?.focus({ preventScroll: true });
        }
      };
      choice.addEventListener('click', choose);
      choice.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') choose(event);
      });
      if (check) choice.dataset.rtMediaType = value;
      item.append(choice);
      list!.append(item);
    };
    const renderMedia = () => {
      if (!list) return;
      list.replaceChildren();
      const types = this.selectedTypes();
      row({
        label: 'All media',
        value: 'all',
        icon: 'show',
        selected: !types.length,
        check: true,
        onSelect: () => this.applyTypes([])
      });
      for (const [value, label] of mediaTypes) {
        row({
          label,
          value,
          icon: value === 'gif' ? 'gif-post-outline' : env.filters.typeIcons[value],
          selected: types.includes(value),
          check: true,
          onSelect: () => this.toggleType(value)
        });
      }
    };
    if (key === 'media') renderMedia();
    else if (key !== 'flair') {
      const sort = key === 'sort';
      const param = sort ? 'sort' : 't';
      const selected = this.url!.searchParams.get(param) || (sort ? 'relevance' : 'all');
      for (const [value, label] of sort ? searchSorts : searchDates) {
        row({
          label,
          selected: selected === value,
          onSelect: () => this.go(setSearchOption(this.url!, param, value))
        });
      }
      if (!sort && this.isMedia())
        root.append(env.filters.sectionLabel('Media dates are handled by Reddit.'));
    }
    const menu = this.openPanel(button, root, { phone });
    closeButton?.addEventListener('click', () => menu!.close());
    (
      list?.querySelector<HTMLElement>('[aria-checked="true"]') ||
      list?.querySelector<HTMLElement>('.rt-inline-menu-item') ||
      flair?.search ||
      closeButton
    )?.focus({ preventScroll: true });
  },

  buildPhoneFeed(this: Controller, ui: RTFeedSheetUi): void {
    const { sorting, range, country, state } = this.feedSorts || {};
    env.filters.appliedRow?.(ui, this.chips);
    const top = sorting?.choices.find((choice) => choice.key === 'top');
    const ranges = () => ({
      title: 'Time range',
      build: (_body: HTMLElement, page: RTFeedSheetUi) => {
        for (const choice of range!.choices)
          page.row({
            label: choice.label,
            selected: choice.selected,
            onSelect: () => this.chooseFeedSort(choice)
          });
      }
    });
    const sorts = () => ({
      title: 'Sort by',
      build: (_body: HTMLElement, page: RTFeedSheetUi) => {
        for (const choice of sorting!.choices) {
          const timed = choice === top && range;
          page.row({
            label: choice.label,
            icon: sortGlyph(choice, 20),
            selected: choice.selected && !timed,
            subtitle: timed && choice.selected ? range.current : '',
            chevron: Boolean(timed),
            keepOpen: Boolean(timed),
            onSelect: () => {
              if (!timed) return this.chooseFeedSort(choice);
              page.push(ranges());
              return { stay: true };
            }
          });
        }
      }
    });
    if (sorting) {
      const current = sorting.choices.find((choice) => choice.selected);
      ui.row({
        label: 'Sort by',
        icon: current ? sortGlyph(current, 20) : env.filters.svgIcon('sort', 20)!,
        subtitle: [sorting.current, current === top && range?.current].filter(Boolean).join(' · '),
        chevron: true,
        keepOpen: true,
        onSelect: () => {
          ui.push(sorts());
          return { stay: true };
        }
      });
    }
    for (const [label, group] of [
      ['Country', country],
      ['State', state]
    ] as const) {
      if (!group) continue;
      ui.row({
        label,
        icon: env.filters.svgIcon('browser', 20)!,
        subtitle: group.current || (label === 'State' ? 'All' : 'Everywhere'),
        chevron: true,
        keepOpen: true,
        onSelect: () => {
          ui.push({
            title: label,
            build: (_body, page) => {
              for (const choice of group.choices)
                page.row({
                  label: choice.label,
                  icon: env.filters.svgIcon('browser', 20)!,
                  selected: choice.selected,
                  onSelect: () => this.chooseFeedSort(choice)
                });
            }
          });
          return { stay: true };
        }
      });
    }
    if (this.feedView) {
      const current = this.feedView.choices.find((choice) => choice.selected);
      ui.row({
        label: 'View',
        icon: this.viewIcon(current, 20),
        subtitle: this.feedView.current || 'Card',
        chevron: true,
        keepOpen: true,
        onSelect: () => {
          ui.push({
            title: 'View',
            build: (_body, page) => {
              for (const choice of this.feedView?.choices || [])
                page.row({
                  label: choice.label,
                  icon: this.viewIcon(choice, 20),
                  selected: choice.selected,
                  onSelect: () => this.chooseView(choice)
                });
            }
          });
          return { stay: true };
        }
      });
    }
    ui.row({
      label: 'Post type',
      icon: (() => {
        const [one, ...more] = this.selectedTypes();
        return env.filters.svgIcon(
          one && !more.length
            ? one === 'gif'
              ? 'gif-post-outline'
              : env.filters.typeIcons[one]
            : 'text-post',
          20
        )!;
      })(),
      subtitle: this.typeLabel() || 'All types',
      chevron: true,
      keepOpen: true,
      onSelect: () => {
        ui.push({
          title: 'Post type',
          build: (_body, page) => {
            env.sheet.postTypeRows(page, {
              selected: this.selectedTypes(),
              onClear: () => this.applyTypes([]),
              onToggle: (type) => this.toggleType(type)
            });
            const awaiting = this.awaitingOption();
            if (awaiting) {
              page.title?.('Moderation');
              page.row({
                label: 'Awaiting approval',
                subtitle: awaiting.disabled ? 'Needs archive' : '',
                icon: env.filters.svgIcon('activity', 20)!,
                selected: awaiting.active,
                toggle: true,
                keepOpen: false,
                onSelect: () => {
                  if (!awaiting.disabled) awaiting.toggle();
                }
              });
            }
          }
        });
        return { stay: true };
      }
    });
    if (this.hasCommunities())
      ui.row({
        label: 'Community',
        icon: env.filters.svgIcon('community', 20)!,
        subtitle: this.communitySummary() || 'All communities',
        chevron: true,
        keepOpen: true,
        onSelect: () => {
          ui.push({
            title: 'Community',
            build: (body) => {
              body.append(this.communityPanel().panel);
              return { stay: true };
            }
          });
          return { stay: true };
        }
      });
    if (!this.scope!.global)
      ui.row({
        label: 'Flair',
        icon: env.filters.svgIcon('tag', 20)!,
        subtitle: this.flairSummary() || 'All flairs',
        chevron: true,
        keepOpen: true,
        onSelect: () => {
          ui.push({
            title: 'Flair',
            build: (body, page) => {
              const panel = this.flairPanel({
                active: this.activeFlair(),
                onChoose: (label) => {
                  this.applyFlair(label);
                  page.close();
                }
              });
              body.append(panel.panel);
              return { stay: true };
            }
          });
          return { stay: true };
        }
      });
  }
};
