import type { UnifiedSearch } from './controller';
import type { ChatRecord, SearchParameters } from './types';
import { C } from './helpers';

export const controlsMethods = {
  updateControls(this: UnifiedSearch, peopleRecords?: ChatRecord[] | null) {
    if (this.queryPending && !this.contextInvalidated) {
      this.updateTypingControls();
      return;
    }
    this.results.setAttribute('aria-busy', String(Boolean(this.searching)));
    const query = this.input.value,
      parsed = C().parseQuery(this.queryValue()),
      people = peopleRecords ? peopleRecords.length : this.countPeople(query)!,
      messages = this.messageScope(),
      showCounts = Boolean(query.trim() || this.filtersActive() || this.scope === 'messages'),
      known = this.countKey === JSON.stringify(this.parameters()),
      count = (value: number) => (value > 999 ? '999+' : value.toLocaleString());
    this.clear.hidden = !query;
    this.shortcut.hidden = true;
    const scopeHidden =
      this.searchDismissed || !(this.focused || query || this.scope !== 'people' || this.filtersActive());
    if (this.scopeBar.hidden !== scopeHidden) {
      this.scopeBar.hidden = scopeHidden;
      this.updateLayout();
    }
    // A tab's count describes its remembered filters, not the active tab's rows.
    const peopleState =
        this.scope === 'people'
          ? this
          : this.tabStates?.people || { filter: 'all', chatType: 'all', sort: 'newest' },
      peopleCount = (
        this.scope === 'people'
          ? people
          : this.countPeople(query, {
              filter: peopleState.filter,
              chatType: peopleState.chatType || 'all',
              ignoreFields: true
            })
      )!;
    const messageState =
        this.scope === 'messages' ? this : this.tabStates?.messages || { filter: 'all', chatType: 'all' },
      messageContextMatches =
        (messageState.filter || 'all') === this.filter &&
        (messageState.chatType || 'all') === (this.chatType || 'all');
    const countContext = (key: string | SearchParameters | undefined) => {
        if (!key) return '';
        const { sort, ...criteria } = typeof key === 'string' ? JSON.parse(key) : key;
        return JSON.stringify(criteria);
      },
      currentCountContext = countContext(this.parameters()),
      messageKnown = messageContextMatches && countContext(this.countKey) === currentCountContext,
      messagePending =
        messageContextMatches && this.searching && countContext(this.inFlightKey) === currentCountContext,
      messageCount = messageKnown ? count(this.savedTotal) : messagePending ? '…' : '';
    for (const [value, el] of Object.entries(this.scopeButtons)) {
      const state = value === this.scope ? this : this.tabStates?.[value],
        badge =
          (state?.filter && state.filter !== 'all' ? 1 : 0) +
          (state?.chatType && state.chatType !== 'all' ? 1 : 0) +
          (state?.sort && state.sort !== 'newest' ? 1 : 0) +
          (value !== 'people'
            ? this.queryState.filters.filter((item) => !['before', 'after'].includes(item.kind)).length
            : 0);
      el.dataset.filterCount = (badge || '') as string;
      el.title = badge ? `${badge} applied ${badge === 1 ? 'filter' : 'filters'}` : '';
      if (this.scopeCounts[value])
        this.scopeCounts[value].textContent = showCounts
          ? value === 'people'
            ? count(peopleCount)
            : messageCount
          : '';
      el.classList.toggle('active', this.scope === value);
      el.setAttribute('aria-selected', String(this.scope === value));
      el.setAttribute(
        'aria-label',
        (value === 'all' ? 'All' : value === 'people' ? 'People' : 'Messages') +
          (showCounts && value !== 'all' && (value === 'people' || messageCount)
            ? ` (${value === 'people' ? peopleCount.toLocaleString() : messageKnown ? this.savedTotal.toLocaleString() : 'updating'})`
            : '')
      );
    }
    const filter = this.controlButtons.filter,
      date = this.controlButtons.date,
      filterActive = this.filterIsActive(),
      dateActive = Boolean(this.dates.from || this.dates.to || parsed.after.length || parsed.before.length);
    filter.classList.toggle('active', filterActive);
    filter.setAttribute('aria-pressed', String(filterActive));
    date.hidden = !messages;
    date.disabled = !messages;
    date.title = messages ? 'Filter messages by date' : 'Date filters are available in Messages and All';
    date.classList.toggle('active', messages && dateActive);
    date.setAttribute('aria-pressed', String(messages && dateActive));
    this.updateFilterIndicator();
    this.renderAppliedFilters();
    const activeBf = this.activeBackfillState(),
      bs = activeBf?.bs || null;
    const directoryBusy = this.loading && (this.scope === 'people' || !this.savedHits.length),
      backfillRunning = bs?.state === 'running',
      busy =
        !this.contextInvalidated &&
        Boolean(
          directoryBusy ||
            (this.searching && !this.loadingMore && !this.backgroundSearch) ||
            this.summaryLoading ||
            this.importing ||
            this.savingPending ||
            backfillRunning
        );
    this.refresh.disabled = Boolean(
      this.contextInvalidated || this.loading || (this.searching && !this.loadingMore) || this.summaryLoading
    );
    this.refresh.classList.toggle('busy', busy);
    this.refresh.setAttribute('aria-busy', String(busy));
    this.refresh.title = this.contextInvalidated
      ? 'Refresh this Reddit tab to reconnect'
      : this.loading
        ? 'Checking conversations…'
        : this.importing
          ? 'Checking Reddit’s local cache…'
          : backfillRunning
            ? 'Searching older messages…'
            : this.savingPending
              ? 'Saving captured messages…'
              : this.searching && !this.loadingMore && !this.backgroundSearch
                ? 'Searching saved messages…'
                : this.summaryLoading
                  ? 'Reading saved previews…'
                  : 'Refresh saved results';
    this.refresh.setAttribute('aria-label', this.refresh.title);
    const moreButton = this.rowCache.get('more')?.node as HTMLButtonElement | undefined;
    if (moreButton) {
      moreButton.textContent = this.loadingMore ? 'Loading more saved matches…' : 'Load more saved matches';
      moreButton.disabled = Boolean(this.loadingMore);
      moreButton.setAttribute('aria-busy', String(Boolean(this.loadingMore)));
    }
    const paramsKey = JSON.stringify(this.parameters()),
      appliedCurrent = this.appliedKey === paramsKey;
    const displayTotal = this.savedTotal,
      displayRooms = this.savedRooms;
    const plusMark = Boolean(bs && (bs.state === 'paused' || bs.state === 'running') && displayTotal > 0)
      ? '+'
      : '';
    const watermarkMode = Boolean(bs && (bs.state === 'running' || bs.state === 'paused'));
    this.status.textContent =
      messages && this.searchingMode()
        ? known
          ? watermarkMode
            ? `${displayTotal.toLocaleString()}${plusMark} ${displayTotal === 1 && !plusMark ? 'match' : 'matches'}`
            : `${displayTotal.toLocaleString()} ${displayTotal === 1 ? 'match' : 'matches'} · ${displayRooms.toLocaleString()} ${displayRooms === 1 ? 'chat' : 'chats'}`
          : 'Searching saved messages…'
        : `${people.toLocaleString()} ${this.filter === 'requests' ? 'requests' : 'chats'}`;
    if (this.scope === 'all' && this.searchingMode())
      this.status.textContent = `${people.toLocaleString()} ${people === 1 ? 'chat' : 'chats'} · ${known ? displayTotal.toLocaleString() + plusMark : '…'} ${watermarkMode ? (known && displayTotal === 1 && !plusMark ? 'match' : 'matches') : 'message ' + (known && displayTotal === 1 && !plusMark ? 'match' : 'matches')}`;
    // Missing or partial coverage is never reported as complete.
    // Kept out of the status line so compact and floating chat do not truncate the counts.
    const backfillComplete = Boolean(
      bs &&
        (bs.state === 'complete' || bs.state === 'window-complete') &&
        !(bs.inaccessibleCount > 0) &&
        !(bs.unreadableCount > 0)
    );
    this.coverageNote.hidden = !(
      messages &&
      this.searchingMode() &&
      known &&
      displayTotal > 0 &&
      !this.savedComplete &&
      !backfillComplete &&
      !watermarkMode
    );
    let backfillDetailTitle = '';
    if (bs && !this.valuePicker() && !parsed.invalid && !this.contextInvalidated) {
      const wm = bs.watermark > 0 ? C().dayLabel(bs.watermark) : '';
      const baseCount = known && (displayTotal > 0 || this.scope === 'all') ? this.status.textContent : '';
      const join = (prefix: string, detail: string) => (prefix ? `${prefix} · ${detail}` : detail);
      const partialSuffix =
        (bs.inaccessibleCount > 0
          ? ` · ${bs.inaccessibleCount.toLocaleString()} ${bs.inaccessibleCount === 1 ? 'chat' : 'chats'} couldn’t be searched`
          : '') + (bs.unreadableCount > 0 ? ' · Some messages couldn’t be read' : '');
      if (bs.totalRooms > 0)
        backfillDetailTitle =
          ` · Checked ${Number(bs.searchedRooms || 0).toLocaleString()} of ${Number(bs.totalRooms).toLocaleString()} chats` +
          (wm ? ` back to ${wm}` : '');
      if (bs.state === 'running') {
        const detail = bs.rateLimited
          ? 'Paused for Reddit’s rate limit…'
          : wm
            ? `Searching back to ${wm}…`
            : 'Searching older messages…';
        this.status.textContent = join(baseCount, detail);
      } else if (bs.state === 'paused') {
        const detail = wm ? `Back to ${wm} · Scroll for older` : 'Scroll for older messages';
        this.status.textContent = join(baseCount, detail) + partialSuffix;
      } else if (bs.state === 'window-complete' && !partialSuffix) {
        this.status.textContent = join(this.status.textContent, 'All chats searched for these dates');
      } else if (bs.state === 'complete' && !partialSuffix) {
        this.status.textContent = join(this.status.textContent, 'All chats searched');
      } else if (bs.state === 'other-tab') {
        this.status.textContent = join(baseCount, 'Searching in another tab…');
      } else if (bs.state === 'partial' || partialSuffix) {
        this.status.textContent = this.status.textContent + partialSuffix;
      }
    }
    if (directoryBusy)
      this.status.textContent = this.cache.size
        ? 'Checking saved conversations…'
        : 'Connecting to conversations…';
    if (!this.loading && this.importing && !backfillRunning) this.status.textContent += ' · Checking cache…';
    else if (
      !this.loading &&
      this.searching &&
      !this.loadingMore &&
      !this.backgroundSearch &&
      known &&
      !backfillRunning
    )
      this.status.textContent += ' · Updating…';
    if (this.cacheError && !this.importing) this.status.textContent += ' · Cache check paused';
    if (this.navigationNotice || this.notice)
      this.status.textContent += ` · ${this.navigationNotice || this.notice}`;
    if (this.valuePicker()) this.status.textContent = 'Choose a sender';
    else if (parsed.invalid)
      this.status.textContent =
        RCSGlobalSearchModel.queryFeedback(parsed) || 'Complete the filter expression';
    this.input.setAttribute('aria-invalid', String(parsed.invalid));
    if (this.contextInvalidated)
      this.status.textContent = 'Extension updated. Refresh this Reddit tab to reconnect.';
    this.status.title =
      this.savingError ||
      this.cacheError ||
      this.status.textContent +
        backfillDetailTitle +
        (messages && this.hasMore && appliedCurrent
          ? ` · ${this.savedHits.length.toLocaleString()} loaded`
          : '') +
        (this.importing
          ? ' · Checking Reddit’s local cache in the background' +
            (this.cacheProgress
              ? ' · ' + this.cacheProgress.scanned.toLocaleString() + ' records checked'
              : '')
          : '');
  },
  render(this: UnifiedSearch): void {
    if (this.destroyed || this.suspended) return;
    if (this.queryPending) {
      this.updateTypingControls();
      return;
    }
    this.resetSearchPosition();
    if (this.layoutDirty) this.updateLayout(true);
    if (this.changedMedia?.size) this.invalidateMediaMeasurements();
    if (
      !this.directoryStarted &&
      !(globalThis.RCSDirectory as RCSDirectorySearchApi | undefined)?.getStartup?.().pending
    )
      this.ensureData(false, true);
    this.query = this.queryValue();
    const people = this.scope === 'messages' ? null : this.people();
    this.updateControls(people);
    this.makeItems(people);
    this.renderWindow();
    if (!this.queryPending && this.shouldSearchMessages()) this.searchSaved();
    if (!this.queryPending) this.syncBackfill();
  }
};
