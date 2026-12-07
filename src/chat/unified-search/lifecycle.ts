import type { UnifiedSearch } from './controller';

interface LifecycleMethods {
  suspend(): void;
  resume(container?: Element): void;
  open(focus?: boolean): void;
  dismissSearch(): void;
  clearResultFocus(): void;
  inChatList(path: EventTarget[]): boolean;
  dismissBrowse(): void;
  sync(): void;
}

export const lifecycleMethods: LifecycleMethods & ThisType<UnifiedSearch> = {
  suspend(): void {
    if (this.suspended) return;
    this.resumeViewport = this.returnViewport || {
      ...this.captureViewport(),
      top: this.lastScrollTop ?? this.results.scrollTop
    };
    this.suspended = true;
    clearTimeout(this.captureTimer!);
    this.captureTimer = null;
    clearTimeout(this.queryTimer);
    this.queryPending = false;
    cancelAnimationFrame(this.scrollFrame!);
    this.scrollFrame = 0;
    cancelAnimationFrame(this.mediaFrame!);
    this.mediaFrame = 0;
    this.changedMedia?.clear();
    this.closeSuggestions();
    this.closeMenu();
    this.datePicker?.close(false);
    globalThis.RCSFilterRail?.release?.(this.chips);
    this.releaseResultWindow();
  },
  resume(this: UnifiedSearch, container: Element = this.container): void {
    const viewport = this.resumeViewport;
    this.adapter.releaseSearchLayer?.(this.host);
    this.resizeObserver?.unobserve(this.container);
    this.container = container;
    this.resizeObserver?.observe(container);
    this.suspended = false;
    delete this.chips.dataset.filters;
    this.appearanceSignature = '';
    this.pendingResumeViewport = viewport;
    this.sync();
    if (this.summaryDirty && this.shouldLoadSummaries()) this.loadSummaries();
    if (this.dirty && this.shouldSearchMessages()) {
      clearTimeout(this.captureTimer!);
      this.captureTimer = null;
      this.searchSaved();
    }
    this.resumeViewport = null;
    this.returnViewport = null;
  },
  open(focus = true): void {
    if (this.searchDismissed) {
      this.searchDismissed = false;
      delete this.chips.dataset.filters;
    }
    this.panel.hidden = !this.shouldShowResults();
    this.bar.hidden = false;
    this.focused = true;
    this.updateControls();
    if (focus) this.input.focus({ preventScroll: true });
    this.render();
  },
  dismissSearch(): void {
    this.cancelJump();
    this.searchDismissed = true;
    this.focused = false;
    this.pendingNavigation = '';
    clearTimeout(this.queryTimer);
    this.queryPending = false;
    this.stopBackfill(false);
    this.panel.hidden = true;
    this.closeSuggestions();
    this.closeMenu();
    this.datePicker?.close(false);
    this.clearResultFocus();
    this.setItems([]);
    this.renderWindow();
    this.updateControls();
    this.chips.hidden = true;
    globalThis.RCSFilterRail?.release?.(this.chips);
    (this.shadow.activeElement as HTMLElement | null)?.blur();
  },
  clearResultFocus(): void {
    if (!this.active) return;
    this.active = '';
    this.navigating = false;
    this.input.removeAttribute('aria-activedescendant');
    this.renderWindow();
  },
  // Picking a conversation in the same chat list keeps an opened search bar open (its scope row stays); only a
  // click or focus elsewhere closes it.
  inChatList(path: EventTarget[]): boolean {
    return Boolean(this.container) && path.includes(this.container);
  },
  dismissBrowse(): void {
    if (this.input.value.trim() || this.searchingMode() || this.filtersActive()) return;
    this.focused = false;
    this.panel.hidden = true;
    this.closeSuggestions();
    this.closeMenu();
    if (this.datePicker?.open) this.datePicker.close(false);
    this.updateControls();
  },
  sync(): void {
    if (this.destroyed || this.suspended) return;
    let changed = false;
    const point = this.adapter.mountPoint(this.container, 'rs-room-list-header');
    if (point.header !== this.mountHeader) {
      if (this.mountHeader) this.resizeObserver?.unobserve(this.mountHeader);
      this.mountHeader = point.header;
      if (this.mountHeader) this.resizeObserver?.observe(this.mountHeader);
      changed = true;
    }
    const nextHidden = point.ready === false;
    if (this.host.hidden !== nextHidden) {
      this.host.hidden = nextHidden;
      changed = true;
    }
    if (
      (point.before as ChildNode | null) !== this.host &&
      (this.host.parentNode !== point.parent || this.host.nextSibling !== point.before)
    ) {
      const savedScroll = this.results.scrollTop || this.lastScrollTop || 0;
      point.parent.insertBefore(this.host, point.before);
      if (savedScroll > 0 && !this.pendingResumeViewport && this.results.scrollTop !== savedScroll)
        this.results.scrollTop = savedScroll;
      changed = true;
    }
    this.adapter.syncSearchLayer?.(this.container, this.host, 'rs-room-list-header, rs-rooms-nav-filter');
    if (point.ready === false) return;
    this.updateLayout();
    if (!(globalThis.RCSDirectory as RCSDirectorySearchApi | undefined)?.getStartup?.().pending) {
      let selected = '';
      for (const row of this.adapter.queryAll?.(this.adapter.selectors.row, this.container) || []) {
        const entry = this.adapter.conversation(row);
        if (entry.id && entry.name) {
          const old = this.cache.get(entry.id),
            name = old?.participantIds?.length || old?.historicalName ? old.name : entry.name,
            avatar = old?.avatar || entry.avatar || '';
          if (!old || old.name !== name || old.avatar !== avatar) this.senderChoicesCache = null;
          if (
            !old ||
            old.name !== name ||
            old.avatar !== avatar ||
            old.href !== entry.href ||
            (this.adapter.conversationNode?.(old) || old.element) !== entry.element
          ) {
            this.cache.set(entry.id, {
              ...old,
              ...(this.adapter.retainConversation?.(entry) || entry),
              name,
              avatar
            });
            this.cacheVersion = (this.cacheVersion || 0) + 1;
            changed = true;
          }
          if (
            row.matches?.(
              '[selected],[aria-selected="true"],[aria-current="page"],[data-selected="true"],[data-active="true"]'
            ) ||
            (row as { selected?: boolean }).selected === true
          )
            selected = entry.id;
        }
      }
      if (!selected) {
        for (const root of this.adapter.chatRoots?.() || [])
          for (const room of root.querySelectorAll?.(this.adapter.selectors.room) || []) {
            const id = this.adapter.roomKey(room);
            if (this.cache.has(id) && this.adapter.visible(room)) selected = id;
          }
      }
      if (selected && selected !== this.selectedRoomId) {
        this.selectedRoomId = selected;
        this.renderedWindow = '';
        this.renderWindow();
      }
    }
    if (
      !this.queryPending &&
      this.shadow.activeElement !== this.input &&
      (changed || !this.panel.hidden || !this.directoryStarted)
    )
      this.render();
    if (this.pendingResumeViewport && (point as RCSAdapterMountPoint).ready !== false) {
      const viewport = this.pendingResumeViewport;
      this.pendingResumeViewport = null;
      this.makeItems();
      this.restoreViewport(viewport);
    }
  }
};
