import type { UnifiedSearch } from './controller';
import type { ChatRecord, SenderChoice, VirtualItem } from './types';
import { C, make, loadingSkeleton, direct } from './helpers';

export const resultWindowMethods = {
  // While older messages are searched (or Reddit's cache is read) and nothing has matched yet, each new batch reruns the
  // saved search. Once "No matches yet" has shown for this query, it stays instead of trading places with skeleton
  // rows (and the scrollbar they bring) on every batch.
  emptyKey(this: UnifiedSearch) {
    return (
      this.scope +
      '\n' +
      this.queryValue() +
      '\n' +
      JSON.stringify(this.dates || {}) +
      '\n' +
      this.filter +
      '\n' +
      this.chatType +
      '\n' +
      this.from
    );
  },
  holdingEmpty(this: UnifiedSearch) {
    return Boolean(
      this.emptyShownFor &&
        this.emptyShownFor === this.emptyKey() &&
        this.scope !== 'people' &&
        (this.importing || this.backfillState?.state === 'running') &&
        !(this.visibleMessageCount ?? this.savedHits?.length)
    );
  },
  showLoadingResults(this: UnifiedSearch) {
    // Reuse one bounded placeholder while input, captures and queries overlap.
    // Cached result nodes remain available for the debounced virtual render.
    if (!this.loadingSkeleton) this.loadingSkeleton = loadingSkeleton();
    if (this.loadingSkeleton.parentNode !== this.results) {
      this.results.replaceChildren(this.loadingSkeleton);
      this.results.scrollTop = 0;
      this.anchoredTop = undefined;
    }
    this.renderedWindow = 'loading';
  },
  renderWindow(this: UnifiedSearch, measured = false, viewportTop?: number): void {
    if (this.destroyed || this.suspended || this.queryPending) return;
    if (C().parseQuery(this.queryValue()).invalid && !this.valuePicker()) {
      this.results.replaceChildren();
      this.renderedWindow = 'invalid';
      return;
    }
    if (
      this.scope !== 'people' &&
      !this.valuePicker() &&
      this.searching &&
      (this.inFlightPositionRevision !== this.positionRevision ||
        this.appliedKey !== this.inFlightKey ||
        !this.savedHits.length) &&
      (this.scope === 'messages' || (this.searchingMode() && !this.visiblePeopleCount) || !this.cache.size) &&
      !this.holdingEmpty()
    ) {
      this.showLoadingResults();
      return;
    }

    this.railKey = this.itemsByKey?.has(this.active)
      ? this.active
      : (this.itemsByKey?.get(this.selectedKey) || this.itemsByKey?.get('chat:' + this.selectedRoomId))
          ?.key || '';
    const top = (
        Number.isFinite(viewportTop)
          ? viewportTop
          : Number.isFinite(this.anchoredTop)
            ? this.anchoredTop
            : this.results.scrollTop
      )!,
      bottom = top + (this.results.clientHeight || 520),
      overscan = 240;
    this.anchoredTop = undefined;
    const lower = (value: number, ends = false) => {
      let lo = 0,
        hi = this.items.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1,
          item = this.items[mid];
        if ((ends ? item.offset + item.height : item.offset) < value) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    const start = Math.min(lower(top! - overscan, true), Math.max(0, this.items.length - 1)),
      end = lower(bottom + overscan);
    const signature = `${this.itemsRevision}:${start}:${end}:${this.active}:${this.selectedKey}:${this.selectedRoomId || ''}:${this.navigating}`;
    if (this.renderedWindow === signature) {
      this.syncActiveDescendant();
      return;
    }
    this.renderedWindow = signature;
    const wanted: HTMLElement[] = [],
      visible = this.items.slice(start, end),
      spacer = (height: number) => {
        const el = make('div', 'virtual-spacer');
        el.style.height = height + 'px';
        el.setAttribute('aria-hidden', 'true');
        return el;
      };
    const day =
      this.sort === 'relevant' || visible[0]?.kind === 'day' ? null : this.items[visible[0]?.dayIndex];
    // Keep the scroll track tall while reconciling nodes; browsers clamp
    // scrollTop if spacers disappear before their replacements are mounted.
    this.topSpacer ||= spacer(0);
    this.bottomSpacer ||= spacer(0);
    this.bottomSpacer.style.height =
      Math.max(this.totalHeight, parseFloat(this.bottomSpacer.style.height) || 0) + 'px';
    if (!this.bottomSpacer.isConnected) this.results.append(this.bottomSpacer);
    this.topSpacer.style.height = Math.max(0, (visible[0]?.offset || 0) - (day?.height || 0)) + 'px';
    wanted.push(this.topSpacer);
    if (day) {
      this.carriedDay ||= make('h3', 'day-heading carried-day');
      this.carriedDay.textContent = day.text!;
      this.carriedDay.style.height = day.height + 'px';
      wanted.push(this.carriedDay);
    }
    this.dayRows ||= new Map();
    for (const item of visible) {
      if (item.kind === 'day') {
        const key = item.text + ':' + item.offset;
        let heading = this.dayRows.get(key);
        if (!heading) {
          heading = this.buildItem(item);
          this.dayRows.set(key, heading);
        }
        heading.style.height = item.height + 'px';
        wanted.push(heading);
        continue;
      }
      const content = this.renderItem(item),
        row = this.rowCache.get(item.key!)?.wrapper || make('div', 'virtual-item');
      row.style.height = item.height + 'px';
      row.dataset.itemKind = item.kind;
      if (row.firstChild !== content) row.replaceChildren(content);
      if (item.kind === 'day') {
        const heading = row.firstChild as HTMLElement;
        heading.style.height = item.height + 'px';
        wanted.push(heading);
      } else wanted.push(row);
    }
    while (this.dayRows.size > 80) this.dayRows.delete(this.dayRows.keys().next().value!);
    const last = visible.at(-1);
    const tail = last ? this.totalHeight - last.offset - last.height : 0;
    wanted.push(this.bottomSpacer);
    const keep = new Set<Element>(wanted);
    for (const child of [...this.results.children]) if (!keep.has(child)) child.remove();
    let position = this.results.firstChild;
    for (const child of wanted) {
      if (child !== position) this.results.insertBefore(child, position);
      position = child.nextSibling;
    }
    this.bottomSpacer.style.height = tail + 'px';
    if (Math.abs(this.results.scrollTop - top!) > 0.5) this.results.scrollTop = top!;
    this.lastScrollTop = this.results.scrollTop;
    this.syncActiveDescendant();
    this.reportVisibleAccounts(visible);
    if (!measured) this.measureMessageRows(visible, top!);
  },
  // Only people whose rows are drawn are looked up; the page world decides what still needs a request.
  reportVisibleAccounts(this: UnifiedSearch, visible: VirtualItem[]) {
    const ids: string[] = [];
    for (const item of visible) {
      const chat =
        item.kind === 'chat'
          ? (item.record as ChatRecord)
          : item.kind === 'message'
            ? item.chat
            : item.kind === 'value'
              ? (item.record as SenderChoice)?.chat
              : null;
      if (
        chat?.accountUnavailable &&
        chat.historicalName &&
        !chat.accountState &&
        direct(chat) &&
        chat.participantIds?.length === 1
      )
        ids.push(chat.participantIds[0]);
    }
    (globalThis.RCSDirectory as RCSDirectorySearchApi | undefined)?.classify?.('search', ids);
  },
  measureMessageRows(this: UnifiedSearch, visible: VirtualItem[], scrollTop: number): void {
    const updates = new Map<string, number>();
    for (const item of visible) {
      if (item.kind !== 'message' || this.messageHeights.has(item.renderKey!)) continue;
      const height = Math.ceil(this.rowCache.get(item.key!)?.node.getBoundingClientRect().height || 0);
      if (!height) continue;
      this.messageHeights.delete(item.renderKey!);
      this.messageHeights.set(item.renderKey!, height);
      (this.keyHeights ||= new Map()).delete(item.key!);
      this.keyHeights.set(item.key!, height);
      if (height !== item.height) updates.set(item.key!, height);
    }
    while (this.messageHeights.size > 320)
      this.messageHeights.delete(this.messageHeights.keys().next().value!);
    while (this.keyHeights?.size! > 2000) this.keyHeights!.delete(this.keyHeights!.keys().next().value!);
    if (!updates.size) return;
    const anchor = this.items.find((item) => item.offset + item.height > scrollTop),
      within = anchor ? scrollTop - anchor.offset : 0;
    let offset = 0;
    for (const item of this.items) {
      item.offset = offset;
      item.height = updates.get(item.key!) || item.height;
      offset += item.height;
    }
    this.totalHeight = offset;
    this.itemsStamp = '';
    this.itemsRevision!++;
    this.renderedWindow = '';
    let nextTop = scrollTop;
    if (anchor) {
      const next = this.items.find(
        (item) => item.key === anchor.key && item.kind === anchor.kind && item.text === anchor.text
      );
      if (next) nextTop = Math.max(0, next.offset + within);
    }
    if (this.revealAfterMeasure) {
      const active = this.items.find((item) => item.key === this.active);
      if (active) nextTop = this.revealOffset(active, nextTop);
    }
    // Commit the new track before applying the corrected viewport offset.
    this.renderWindow(true, nextTop);
  },
  syncActiveDescendant(this: UnifiedSearch) {
    if (!this.suggestions.hidden && this.suggestionIndex >= 0)
      this.input.setAttribute('aria-activedescendant', 'rcs-suggestion-' + this.suggestionIndex);
    else if (this.active && this.shadow.getElementById('rcs-active-search-result'))
      this.input.setAttribute('aria-activedescendant', 'rcs-active-search-result');
    else this.input.removeAttribute('aria-activedescendant');
  },
  move(this: UnifiedSearch, direction: number) {
    if (this.panel.hidden) {
      this.searchDismissed = false;
      this.focused = true;
      this.panel.hidden = false;
      this.render();
    }
    if (this.loadingSkeleton?.parentNode === this.results) {
      this.pendingNavigation = direction > 0 ? 'ArrowDown' : 'ArrowUp';
      return;
    }
    this.pendingNavigation = '';
    const items = this.items.filter((item) => item.key && item.kind !== 'loading-more');
    if (!items.length) return;
    const index = items.findIndex((item) => item.key === this.active),
      item =
        items[
          Math.max(
            0,
            Math.min(items.length - 1, index < 0 ? (direction > 0 ? 0 : items.length - 1) : index + direction)
          )
        ];
    this.active = item.key!;
    this.navigating = true;
    this.revealAfterMeasure = true;
    this.revealItem(item);
    this.renderWindow();
    this.revealAfterMeasure = false;
    const row = this.shadow.getElementById('rcs-active-search-result');
    (row?.matches('button') ? row : row?.querySelector('button'))?.focus({ preventScroll: true });
  },
  revealItem(this: UnifiedSearch, item: VirtualItem) {
    this.results.scrollTop = this.revealOffset(item, this.results.scrollTop);
  },
  revealOffset(this: UnifiedSearch, item: VirtualItem, top: number) {
    const height = this.results.clientHeight || 520;
    let inset = 0;
    if (item.kind === 'message' && this.sort !== 'relevant') {
      for (let i = this.items.indexOf(item) - 1; i >= 0; i--) {
        if (this.items[i].kind === 'day') {
          inset = this.items[i].height;
          break;
        }
      }
    }
    if (item.offset < top + inset) return Math.max(0, item.offset - inset);
    if (item.offset + item.height > top + height) return item.offset + Math.min(height, item.height) - height;
    return top;
  }
};
