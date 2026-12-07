import type { UnifiedSearch } from './controller';
import type { ChatRecord, SenderChoice, SenderFilterItem } from './types';
import { C, make, svg, filterShape, appliedGlyph, button, icon } from './helpers';

interface QueryMethods {
  queryValue(): string;
  editingSender(): RegExpMatchArray | null;
  shouldShowResults(): boolean;
  shouldSearchMessages(): boolean;
  clearQuery(): void;
  shouldLoadSummaries(): boolean;
  scheduleSavedRefresh(): void;
  invalidate(): void;
  setScope(value: string): void;
  messageScope(): boolean;
  chatScope(): boolean;
  effectiveSort(): string;
  filterIsActive(): boolean;
  filtersActive(): boolean;
  searchingMode(): boolean;
  roomAllowed(record: ChatRecord): boolean;
  valuePicker(): { operator: string; prefix: string; start?: number; space: string } | null;
  valueChoices(): SenderChoice[];
  setQuery(value: string): void;
  insertOperator(token: string): void;
  setMessageType(token: string): void;
  selectValue(choice: SenderChoice): void;
  senderFilters(): SenderFilterItem[];
  removeSender(item: SenderFilterItem | undefined): void;
  renderSenderChips(container: HTMLElement): void;
  people(): ChatRecord[];
  countPeople(
    query?: string,
    options?: { filter?: string; chatType?: string; ignoreFields?: boolean }
  ): number | undefined;
  renderAppliedFilters(): void;
  updateTypingControls(): void;
}

export const queryMethods: QueryMethods & ThisType<UnifiedSearch> = {
  queryValue(): string {
    return this.queryState ? this.queryState.query(this.input.value) : this.input.value;
  },
  editingSender(): RegExpMatchArray | null {
    return this.input.value.match(/(^|[\s(])from:(?:"([^"]*)|([^\s"]*))$/i);
  },
  shouldShowResults(): boolean {
    if (this.searchDismissed) return false;
    if (this.senderPickerDismissed && this.editingSender()) return false;
    return Boolean(
      this.valuePicker() ||
        this.input.value.trim() ||
        this.scope === 'messages' ||
        this.filter !== 'all' ||
        (this.chatType && this.chatType !== 'all') ||
        (this.scope === 'all' && (this.queryState.filters.length || this.dates.from || this.dates.to))
    );
  },
  shouldSearchMessages(): boolean {
    if (this.searchDismissed || this.suspended) return false;
    return Boolean(
      this.input.value.trim() ||
        this.scope === 'messages' ||
        this.filter !== 'all' ||
        (this.chatType && this.chatType !== 'all') ||
        this.queryState.filters.length ||
        this.dates.from ||
        this.dates.to
    );
  },
  clearQuery(): void {
    this.pendingNavigation = '';
    this.suggestionDismissedPrefix = null;
    this.closeSuggestions();
    clearTimeout(this.queryTimer);
    this.queryPending = false;
    this.input.value = this.query = '';
    this.senderPickerDismissed = false;
    this.active = '';
    this.input.removeAttribute('aria-activedescendant');
    this.invalidate();
    this.input.focus({ preventScroll: true });
  },
  shouldLoadSummaries(): boolean {
    return !(
      (this.scope === 'messages' && !this.valuePicker()) ||
      (this.backfillTask && this.scope === 'all' && this.searchingMode())
    );
  },
  scheduleSavedRefresh(): void {
    if (this.contextInvalidated || this.destroyed || this.suspended || this.captureTimer) return;
    const waitingForMatch = Boolean(this.backfillTask && !this.visibleMessageCount);
    // Give long cold searches breathing room if commits keep arriving faster than the index can answer.
    const delay = Math.max(waitingForMatch ? 250 : 750, Math.min(1500, this.savedRefreshCost || 0));
    this.captureTimer = setTimeout(() => {
      this.captureTimer = null;
      if (this.destroyed) return;
      if (
        this.queryPending ||
        this.searching ||
        (!waitingForMatch && Date.now() - (this.lastScrollAt || 0) < 250)
      ) {
        this.scheduleSavedRefresh();
        return;
      }
      this.senderChoicesCache = null;
      if (this.senderChips) this.senderChips.dataset.senders = '';
      if (this.shouldLoadSummaries()) this.loadSummaries();
      this.searchSaved();
    }, delay);
  },
  invalidate(): void {
    clearTimeout(this.queryTimer);
    this.queryPending = false;
    clearTimeout(this.captureTimer!);
    this.captureTimer = null;
    this.active = '';
    this.input.removeAttribute('aria-activedescendant');
    this.panel.hidden = !this.shouldShowResults();
    this.resetSearchPosition();
    this.render();
  },
  setScope(value: string): void {
    clearTimeout(this.queryTimer);
    this.queryPending = false;
    this.pendingNavigation = '';
    this.tabStates ||= {};
    this.tabStates[this.scope] = { filter: this.filter, chatType: this.chatType || 'all', sort: this.sort };
    Object.assign(this, this.tabStates[value] || { filter: 'all', chatType: 'all', sort: 'newest' });
    this.scope = value;
    this.resetSearchPosition();
    this.active = '';
    this.panel.hidden = !this.shouldShowResults();
    this.closeMenu();
    this.closeSuggestions();
    if (value === 'people') {
      this.datePicker?.close(false);
      this.stopBackfill(false);
    }
    this.render();
    if (this.summaryDirty && this.shouldLoadSummaries()) this.loadSummaries();
  },
  messageScope(): boolean {
    return this.scope !== 'people';
  },
  chatScope(): boolean {
    return !this.roomOnly && this.scope !== 'messages';
  },
  effectiveSort(): string {
    return !this.messageScope() && this.sort === 'relevant' ? 'newest' : this.sort;
  },
  filterIsActive(): boolean {
    return this.filterCount() > 0;
  },
  // Sender, attachment and date filters belong to Messages and All; on People they neither apply nor count.
  filtersActive(): boolean {
    return Boolean(
      this.effectiveSort() !== 'newest' ||
        this.filter !== 'all' ||
        (this.chatType && this.chatType !== 'all') ||
        (this.messageScope() &&
          (this.from !== 'all' || this.queryState?.filters.length || this.dates?.from || this.dates?.to))
    );
  },
  searchingMode(): boolean {
    return Boolean(
      this.queryValue().trim() || this.scope === 'messages' || this.dates?.from || this.dates?.to
    );
  },
  roomAllowed(record: ChatRecord): boolean {
    return RCSGlobalSearchModel.roomAllowed(record, {
      chatType: ['groups', 'direct'].includes(this.filter) ? this.filter : this.chatType || 'all',
      status: ['groups', 'direct'].includes(this.filter) ? 'all' : this.filter
    });
  },
  valuePicker(): { operator: string; prefix: string; start?: number; space: string } | null {
    if (this.senderPickerDismissed || !this.messageScope()) return null;
    const parsed = C().parseQuery(this.input.value);
    if (!parsed.invalid && (parsed.hasOperators || parsed.explicitBoolean)) return null;
    if (
      parsed.invalid &&
      parsed.errors.some(
        (error) =>
          ![
            'Add a value after from:',
            'Add a sender after from:',
            'Close the group with )',
            'Close the quoted phrase with "'
          ].includes(error)
      )
    )
      return null;
    const match = this.editingSender();
    return match
      ? { operator: 'from', prefix: match[2] ?? match[3] ?? '', start: match.index, space: match[1] }
      : null;
  },
  valueChoices(): SenderChoice[] {
    const picker = this.valuePicker();
    if (!picker) return [];
    const selected = new Set(this.senderFilters().map((item) => C().normalize(item.value))),
      matches = C().prepareQuery(picker.prefix, { shortTermsWholeWord: false });
    return this.senderChoices()
      .filter(
        (choice) =>
          !selected.has(C().normalize(choice.name)) &&
          matches({
            text: [
              choice.name,
              choice.name === 'me' ? 'You' : choice.name === 'them' ? 'Other people' : '',
              ...(choice.chat?.aliases || []),
              ...(choice.chat?.participants || []),
              ...(choice.chat?.accountUnavailable
                ? [
                    choice.chat.accountState === 'banned'
                      ? 'banned suspended unavailable retained username'
                      : 'deleted unavailable retained username'
                  ]
                : [])
            ].join(' ')
          })
      )
      .map((choice) => ({
        ...choice,
        name: choice.name === 'me' ? 'You' : choice.name === 'them' ? 'Other people' : choice.name
      }));
  },

  setQuery(value: string): void {
    this.queryPending = true;
    this.senderPickerDismissed = false;
    this.input.value = value;
    this.input.focus({ preventScroll: true });
    this.input.dispatchEvent(new Event('input', { bubbles: true }));
    if (this.onProgrammaticInput) this.onProgrammaticInput();
    else this.invalidate();
  },
  insertOperator(token: string): void {
    this.closeMenu();
    this.closeSuggestions();
    const query = this.input.value.trimEnd();
    this.setQuery((query ? query + ' ' : '') + token + (token.endsWith(':') ? '' : ' '));
  },
  setMessageType(token: string): void {
    if (this.queryState) {
      const value = token.slice(4),
        key = 'has:' + value;
      if (this.queryState.filters.some((filter) => filter.key === key)) this.queryState.remove(key);
      else this.queryState.apply('has', value);
      this.closeMenu();
      this.invalidate();
      this.input.focus({ preventScroll: true });
      return;
    }
    const active = this.input.value.toLowerCase().includes(token),
      query = this.input.value.replace(/\bhas:(?:image|file)\b/gi, '').trim();
    this.closeMenu();
    this.setQuery(query + (active ? ' ' : (query ? ' ' : '') + token + ' '));
  },
  selectValue(choice: SenderChoice): void {
    const picker = this.valuePicker();
    if (!picker) return;
    this.closeSuggestions();
    if (
      this.queryState &&
      !C().parseQuery(this.input.value).hasOperators &&
      !C().parseQuery(this.input.value).explicitBoolean
    ) {
      this.queryState.apply('from', choice.token.slice(5));
      this.setQuery(this.input.value.slice(0, picker.start).trimEnd());
    } else this.setQuery(this.input.value.slice(0, picker.start!) + picker.space + choice.token + ' ');
  },
  senderFilters(): SenderFilterItem[] {
    if (this.queryState) return this.queryState.filters.filter((item) => item.kind === 'from');
    const pending = this.valuePicker(),
      out: SenderFilterItem[] = [];
    for (const match of this.input.value.matchAll(/(^|\s)from:("[^"]+"|[^\s]+)/gi)) {
      if (pending && pending.start === match.index) continue;
      out.push({
        value: match[2].replace(/^"|"$/g, ''),
        start: match.index,
        end: match.index! + match[0].length
      });
    }
    return out;
  },
  removeSender(item: SenderFilterItem | undefined): void {
    if (this.queryState) {
      this.queryState.remove(item!.key!);
      this.invalidate();
      this.input.focus({ preventScroll: true });
      return;
    }
    const before = this.input.value.slice(0, item!.start).trimEnd(),
      after = this.input.value.slice(item!.end).trimStart();
    this.setQuery(before + (before && after ? ' ' : '') + after + ' ');
  },
  renderSenderChips(container: HTMLElement): void {
    const senders = this.senderFilters(),
      choices = this.senderChoices(),
      signature = JSON.stringify([
        senders,
        choices
          .filter((choice) =>
            senders.some((item) => C().normalize(item.value) === C().normalize(choice.name))
          )
          .map((choice) => [choice.name, choice.avatar])
      ]);
    if (container.dataset.senders === signature) return;
    container.dataset.senders = signature;
    container.replaceChildren();
    for (const item of senders) {
      const value = C().normalize(item.value),
        identity = this.senderChoices().find((choice) => C().normalize(choice.name) === value),
        chip = make('span', 'sender-chip');
      chip.setAttribute('aria-label', 'Messages from ' + item.value);
      if (!identity?.avatar) {
        const glyph = svg('user');
        glyph.classList.add('sender-chip-icon');
        chip.append(glyph);
      }
      if (identity?.avatar) {
        const avatar = this.avatar(identity, 'sender-chip:' + value);
        avatar.className = 'sender-chip-avatar';
        chip.append(avatar);
      }
      chip.append(
        make(
          'span',
          'sender-chip-value',
          value === 'me' ? 'You' : value === 'them' ? 'Other people' : identity?.name || item.value
        ),
        icon('Remove sender ' + item.value, 'close', () => this.removeSender(item))
      );
      container.append(chip);
    }
    if (senders.length)
      container.append(button('+ From', 'control-pill', () => this.insertOperator('from:')));
  },
  people(): ChatRecord[] {
    return RCSGlobalSearchModel.matchPeople(this.cache, this.input.value, {
      filter: this.filter,
      chatType: this.chatType || 'all',
      status: this.filter,
      sort: this.effectiveSort(),
      wholeWord: this.wholeWord,
      ignoreFields: this.scope === 'people'
    });
  },
  countPeople(
    this: UnifiedSearch,
    query: string = this.input.value,
    {
      filter = this.filter,
      chatType = this.chatType || 'all',
      ignoreFields = this.scope === 'people'
    }: { filter?: string; chatType?: string; ignoreFields?: boolean } = {}
  ): number | undefined {
    const key = JSON.stringify([
      this.cacheVersion || 0,
      this.cache.size,
      query,
      filter,
      chatType,
      this.wholeWord,
      ignoreFields
    ]);
    this.peopleCountCache ||= new Map();
    if (this.peopleCountCache.has(key)) return this.peopleCountCache.get(key);
    if (this.peopleCountCache.size > 16) this.peopleCountCache.clear();
    const count = RCSGlobalSearchModel.countPeople
      ? RCSGlobalSearchModel.countPeople(this.cache, query, {
          filter,
          chatType,
          status: filter,
          wholeWord: this.wholeWord,
          ignoreFields
        })
      : RCSGlobalSearchModel.matchPeople(this.cache, query, {
          filter,
          chatType,
          status: filter,
          wholeWord: this.wholeWord,
          ignoreFields
        }).length;
    this.peopleCountCache.set(key, count);
    return count;
  },
  renderAppliedFilters(): void {
    const filters = this.queryState.filters,
      senders = filters.filter((item) => item.kind === 'from'),
      choices = senders.length ? this.senderChoices() : [],
      signature = JSON.stringify([
        filters,
        this.filter,
        this.chatType,
        this.sort,
        this.scope,
        this.from,
        this.dates,
        this.dateLabel,
        choices
          .filter((choice) =>
            senders.some((item) => C().normalize(item.value) === C().normalize(choice.name))
          )
          .map((choice) => [choice.name, choice.avatar])
      ]);
    if (this.chips.dataset.filters === signature) return;
    this.chips.dataset.filters = signature;
    this.chips.replaceChildren();
    const add = (
      label: string,
      remove: () => void,
      aria: string,
      identity: { name: string; token?: string; avatar?: string } | undefined,
      shape = 'filter'
    ) => {
      const el = make('span', identity ? 'sender-chip' : 'filter-chip');
      if (identity) {
        el.setAttribute('aria-label', 'Messages from ' + identity.name);
        if (!identity.avatar) {
          const glyph = svg('user');
          glyph.classList.add('sender-chip-icon');
          el.append(glyph);
        }
        if (identity.avatar) {
          const avatar = this.avatar(identity, 'global-filter:' + identity.token);
          avatar.className = 'sender-chip-avatar';
          el.append(avatar);
        }
      } else el.append(appliedGlyph(shape));
      el.append(make('span', 'sender-chip-value', label), icon(aria, 'close', remove));
      this.chips.append(el);
    };
    for (const item of this.messageScope() ? filters : []) {
      if (item.kind === 'from') {
        const value = C().normalize(item.value),
          identity = choices.find((choice) => C().normalize(choice.name) === value) || {
            name: item.value,
            token: item.token
          };
        add(
          value === 'me' ? 'You' : value === 'them' ? 'Other people' : identity.name,
          () => this.removeSender(item),
          'Remove sender ' + item.value,
          identity
        );
      } else
        add(
          item.label,
          () => {
            this.queryState.remove(item.key);
            this.invalidate();
          },
          'Remove ' + item.value + ' filter',
          undefined,
          filterShape(item.kind, item.value)
        );
    }
    if (this.chatType && this.chatType !== 'all')
      add(
        this.chatType === 'groups' ? 'Groups' : 'Direct',
        () => {
          this.chatType = 'all';
          this.invalidate();
        },
        'Remove chat type filter',
        undefined,
        filterShape('chatType', this.chatType)
      );
    if (this.effectiveSort() !== 'newest')
      add(
        (
          { alphabetical: 'A–Z', unread: 'Unread first', relevant: 'Relevant', oldest: 'Oldest' } as Record<
            string,
            string
          >
        )[this.effectiveSort()],
        () => {
          this.sort = 'newest';
          this.invalidate();
        },
        'Remove sort filter',
        undefined,
        filterShape('sort', this.effectiveSort())
      );
    if (this.filter !== 'all')
      add(
        this.filter[0].toUpperCase() + this.filter.slice(1),
        () => {
          this.filter = 'all';
          this.invalidate();
        },
        'Remove conversation filter',
        undefined,
        filterShape('status', this.filter)
      );
    if (this.messageScope() && this.from !== 'all')
      add(
        'From: ' + this.from,
        () => {
          this.from = 'all';
          this.invalidate();
        },
        'Remove sender filter',
        undefined,
        'user'
      );
    if (this.messageScope() && (this.dates.from || this.dates.to))
      add(
        this.datePicker!.compactSummary(),
        () => this.datePicker!.reset(),
        'Remove date filter',
        undefined,
        'calendar'
      );
    if (this.messageScope() && senders.length) {
      const addSender = icon('Add sender', 'user', () => this.insertOperator('from:'));
      addSender.classList.add('global-filter-add');
      this.chips.append(addSender);
    }
    const hidden = this.searchDismissed || !this.chips.childElementCount;
    if (this.chips.hidden !== hidden) {
      this.chips.hidden = hidden;
      this.updateLayout();
    }
    globalThis.RCSFilterRail?.fit(this.chips);
  },
  updateTypingControls(): void {
    this.clear.hidden = !this.input.value;
    this.shortcut.hidden = true;
    const scopeHidden =
      this.searchDismissed ||
      !(this.focused || this.input.value || this.scope !== 'people' || this.filtersActive());
    if (this.scopeBar.hidden !== scopeHidden) {
      this.scopeBar.hidden = scopeHidden;
      this.updateLayout();
    }
    this.results.setAttribute('aria-busy', 'true');
    if (!this.panel.hidden && !this.contextInvalidated) this.showLoadingResults();
  }
};
