import type { UnifiedSearch } from './controller';
import type { SenderChoice, SuggestionOption } from './types';
import { C, make, messageTypes, searchOperators, booleanOperators, svg, button, icon } from './helpers';

export const filtersMethods = {
  filterCount(this: UnifiedSearch) {
    return (
      (this.filter !== 'all' ? 1 : 0) +
      (this.chatType && this.chatType !== 'all' ? 1 : 0) +
      (this.effectiveSort() !== 'newest' ? 1 : 0) +
      (this.messageScope()
        ? this.queryState.filters.filter((item) => !['before', 'after'].includes(item.kind)).length +
          (this.from !== 'all' ? 1 : 0)
        : 0)
    );
  },
  updateFilterIndicator(this: UnifiedSearch) {
    const el = this.controlButtons.filter,
      count = this.filterCount();
    el.dataset.filterCount = (count || '') as string;
    el.classList.toggle('active', count > 0);
    el.setAttribute('aria-pressed', String(count > 0));
    el.title = count ? `Search filters (${count} applied)` : 'Search filters';
    el.setAttribute('aria-label', el.title);
    if (this.roomOnly) this.sync();
  },
  resetMenuFilters(this: UnifiedSearch) {
    this.filter = this.chatType = this.from = 'all';
    this.sort = 'newest';
    for (const item of [...this.queryState.filters])
      if (!['before', 'after'].includes(item.kind)) this.queryState.remove(item.key);
    this.closeMenu(true);
    this.invalidate();
  },
  filterSectionLabel(this: UnifiedSearch, section: string) {
    return (
      (
        {
          contains: 'Message contains',
          chatType: 'Chat type',
          status: 'Status',
          sort: 'Sort',
          from: 'From a person',
          tips: 'Search tips'
        } as Record<string, string>
      )[section] || 'Filters'
    );
  },
  showFilterSection(this: UnifiedSearch, section = '') {
    this.filterSection = section;
    this.popover.setAttribute('aria-label', section ? this.filterSectionLabel(section) : 'Search filters');
    this.popover.replaceChildren();
    this.buildFilters(section);
    this.positionMenu();
    this.popover.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  },
  backToFilters(this: UnifiedSearch) {
    const section = this.filterSection;
    this.showFilterSection();
    this.popover
      .querySelector<HTMLElement>(`[data-value="${section === 'from' ? 'from:' : section}"]`)
      ?.focus({ preventScroll: true });
  },
  dismissFilterLayer(this: UnifiedSearch) {
    if (this.filterSection) this.backToFilters();
    else this.closeMenu(true);
  },
  buildFilters(this: UnifiedSearch, section = '') {
    this.popover.classList.toggle('menu-popover-tips', section === 'tips');
    const header = make('div', 'filter-menu-header'),
      title = make('h3', 'menu-section-title menu-title', this.filterSectionLabel(section)),
      reset = button('Reset', 'menu-reset', () => this.resetMenuFilters());
    reset.setAttribute('aria-label', 'Reset filters');
    reset.title = 'Reset filters; keep search text and dates';
    reset.disabled = !this.filterCount();
    if (section === 'tips') reset.hidden = true;
    if (section) {
      const back = icon('Back to filters', 'chevron', () => this.backToFilters());
      back.classList.add('menu-back');
      header.append(back);
    }
    header.append(title, reset);
    this.popover.append(header);
    const action = (
      value: string,
      label: string,
      shape: string,
      summary?: string,
      active?: unknown,
      run?: () => void
    ) => {
      const el = button('', 'menu-option operator-option', run || (() => this.showFilterSection(value)));
      el.dataset.value = value;
      el.setAttribute('role', 'menuitem');
      el.setAttribute('aria-haspopup', value === 'from:' && !this.roomOnly ? 'listbox' : 'menu');
      el.append(svg(shape), make('span', 'operator-label', label));
      if (summary) el.append(make('span', 'menu-selection', summary));
      el.append(svg('chevron'));
      el.classList.toggle('active', Boolean(active));
      this.popover.append(el);
    };
    const option = (
      row: HTMLElement,
      value: string,
      label: string,
      shape: string,
      active: boolean,
      run: () => void,
      count?: number
    ) => {
      const el = button('', 'menu-choice', run);
      el.dataset.value = value;
      el.setAttribute('role', 'menuitemradio');
      el.setAttribute('aria-checked', String(active));
      el.append(svg(shape), make('span', 'menu-choice-label', label));
      if (Number.isFinite(count)) {
        el.append(make('span', 'menu-option-count', count!.toLocaleString()));
        el.title = `${count!.toLocaleString()} saved ${value.startsWith('has:') ? 'matches' : 'chats'}`;
        el.disabled = count === 0 && !active;
      }
      row.append(el);
      return el;
    };
    const sortOptions = [
        ['newest', 'Newest', 'sort'],
        ['oldest', 'Oldest', 'history'],
        ...(this.messageScope()
          ? [['relevant', 'Relevant', 'search']]
          : [
              ['alphabetical', 'A–Z', 'alphabetical'],
              ['unread', 'Unread first', 'unread']
            ])
      ],
      typeOptions = [
        ['all', 'Any', 'filter'],
        ['direct', 'Direct', 'user'],
        ['groups', 'Groups', 'group']
      ],
      statusOptions = [
        ['all', 'Any', 'filter'],
        ['unread', 'Unread', 'unread'],
        ['requests', 'Requests', 'request'],
        ['unavailable', 'Unavailable', 'unavailable']
      ];
    if (!section) {
      if (this.messageScope()) {
        action('from:', 'From a person', 'user', '', this.senderFilters().length, () =>
          this.roomOnly ? this.showFilterSection('from') : this.insertOperator('from:')
        );
        const selected = this.queryState.filters.find((item) => item.kind === 'has');
        action('contains', 'Message contains', 'file', selected?.label || 'Any', selected);
      }
      if (this.chatScope()) {
        action(
          'chatType',
          'Chat type',
          'group',
          typeOptions.find(([value]) => value === (this.chatType || 'all'))?.[1],
          this.chatType && this.chatType !== 'all'
        );
        action(
          'status',
          'Status',
          'unread',
          statusOptions.find(([value]) => value === this.filter)?.[1],
          this.filter !== 'all'
        );
      }
      action(
        'sort',
        'Sort',
        'sort',
        sortOptions.find(([value]) => value === this.effectiveSort())?.[1],
        this.effectiveSort() !== 'newest'
      );
      action('tips', 'Search tips', 'search');
      return;
    }
    if (section === 'tips') {
      const body = make('div', 'search-tips-body');
      const addGroup = (heading: string, items: SuggestionOption[]) => {
        body.append(make('div', 'search-tips-group-title', heading));
        for (const option of items) {
          const row = make('div', 'menu-option search-tip'),
            copy = make('span', 'search-tip-copy');
          row.append(make('code', 'operator-token', option.token));
          copy.append(
            make('span', 'search-tip-label', option.label),
            make('small', 'search-tip-example', option.example)
          );
          row.append(copy);
          body.append(row);
        }
      };
      if (this.messageScope())
        addGroup(
          'Fields',
          searchOperators.map(([word, label]) => ({
            token: word + ':',
            label,
            example: (
              {
                from: 'from:alice',
                has: 'has:image',
                before: 'before:2026-11-01',
                after: 'after:2026-10-01'
              } as Record<string, string>
            )[word]
          }))
        );
      addGroup('Combine & exclude', booleanOperators);
      if (!this.messageScope())
        body.append(
          make(
            'p',
            'search-tip-note',
            'People matches chat names. Message fields (from:, has:, before:, after:) work in Messages and All.'
          )
        );
      body.append(
        make(
          'p',
          'search-tip-note',
          'Words use AND. Precedence: NOT, then OR, then AND. Lowercase and/or/not are words. Group field alternatives: (from:alice OR from:bob). Add a positive word when using -exclude. Enter turns simple fields into chips; chips filter the whole query.'
        )
      );
      this.popover.append(body);
      return;
    }
    if (section === 'from') {
      const selected = new Set(this.senderFilters().map((item) => C().normalize(item.value))),
        add = (
          value: string,
          label: string,
          choice: SenderChoice | null,
          active: boolean,
          run: () => void
        ) => {
          const el = button('', 'menu-option room-menu-choice', run);
          el.dataset.value = value;
          el.setAttribute('role', 'menuitemcheckbox');
          el.setAttribute('aria-checked', String(active));
          el.append(
            choice?.avatar
              ? this.avatar({ name: label, avatar: choice.avatar }, 'room-option:' + value)
              : svg(value === 'from:them' ? 'group' : 'user'),
            make('span', 'menu-choice-label', label)
          );
          this.popover.append(el);
        };
      add('all', 'Any', null, !selected.size && this.from === 'all', () => {
        for (const item of this.senderFilters()) this.queryState.remove(item.key!);
        this.from = 'all';
        this.closeMenu();
        this.invalidate();
      });
      for (const choice of this.senderChoices())
        add(
          choice.token,
          choice.name === 'me' ? 'You' : choice.name === 'them' ? 'Other people' : choice.name,
          choice,
          selected.has(C().normalize(choice.name)),
          () => {
            this.closeMenu();
            if (selected.has(C().normalize(choice.name))) {
              this.removeSender(
                this.senderFilters().find((item) => C().normalize(item.value) === C().normalize(choice.name))
              );
              return;
            }
            this.queryState.apply('from', choice.token.slice(5));
            const pending = this.valuePicker();
            this.setQuery(pending ? this.input.value.slice(0, pending.start).trimEnd() : this.input.value);
          }
        );
      return;
    }
    const row = make('div', 'menu-choice-row' + (section === 'contains' ? ' media-choices' : ''));
    this.popover.append(row);
    if (section === 'contains') {
      const counts = this.roomOnly
        ? this.messageFilterCounts?.()
        : this.mediaCountKey === JSON.stringify(this.parameters())
          ? this.savedMediaCounts
          : null;
      option(
        row,
        'has:any',
        'Any',
        'filter',
        !this.queryState.filters.some((item) => item.kind === 'has'),
        () => {
          for (const item of [...this.queryState.filters])
            if (item.kind === 'has') this.queryState.remove(item.key);
          this.closeMenu(true);
          this.invalidate();
        }
      );
      for (const [type, label, shape] of messageTypes) {
        const token = 'has:' + type;
        option(
          row,
          token,
          label,
          shape,
          this.queryState.filters.some((item) => item.key === token),
          () => this.setMessageType(token),
          counts?.[type]
        );
      }
      return;
    }
    const counts =
      (section === 'chatType' || section === 'status') && this.chatScope()
        ? RCSGlobalSearchModel.chatFilterCounts?.(
            this.cache,
            this.scope === 'people' ? this.input.value : '',
            { chatType: this.chatType || 'all', status: this.filter }
          )
        : null;
    const [options, key, totals]: [
      string[][],
      'chatType' | 'filter' | 'sort',
      Record<string, number> | null | undefined
    ] =
      section === 'chatType'
        ? [typeOptions, 'chatType', counts?.types]
        : section === 'status'
          ? [statusOptions, 'filter', counts?.statuses]
          : [sortOptions, 'sort', null];
    for (const [value, label, shape] of options) {
      const el = option(
        row,
        value,
        label,
        shape,
        (key === 'sort' ? this.effectiveSort() : this[key] || 'all') === value,
        () => {
          this[key] = value;
          this.closeMenu(true);
          this.invalidate();
        },
        totals?.[value]
      );
      if (value === 'unavailable')
        el.title =
          'Deleted or suspended accounts. Does not mean blocked.' +
          (totals ? ` ${totals.unavailable} saved chats.` : '');
    }
  }
};
