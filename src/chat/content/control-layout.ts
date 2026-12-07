import type { SearchControl } from './control';
import { env } from './env';
import { releaseSavedRoom } from './helpers';
import type { ComposedRoot } from './types';

export const controlLayoutMethods = {
  open(this: SearchControl) {
    this.resultsDismissed = false;
    this.stoppedByUser = false;
    this.browseOpen = this.kind === 'list';
    this.host.hidden = false;
    this.bar.hidden = false;
    this.toggle.hidden = true;
    this.toggle.setAttribute('aria-expanded', 'true');
    this.trigger?.setAttribute('aria-expanded', 'true');
    this.syncHeaderSearch();
    this.tools?.sync?.();
    this.ensureData();
    this.render();
    this.input.focus({ preventScroll: true });
  },
  showResults(this: SearchControl) {
    if (this.resultsDismissed && this.stopJumpScroll) this.cancelJump();
    this.resultsDismissed = false;
    this.stoppedByUser = false;
    if (this.kind === 'list') this.browseOpen = true;
    this.ensureData();
    this.render();
  },
  dismiss(this: SearchControl) {
    // All chats is the selected sidebar view, rather than a transient menu.
    // Keep it mounted when focus moves to the room or a result is opened.
    if (this.isGlobal) return;
    this.cancelInput();
    this.resultsDismissed = true;
    this.browseOpen = false;
    this.panel.hidden = true;
    this.input.setAttribute('aria-expanded', 'false');
  },
  close(this: SearchControl, focus = true) {
    this.tools?.closeMenu?.();
    this.tools?.closeSuggestions?.();
    this.tools?.queryState?.clear();
    this.cancelJump();
    this.cancelLoad();
    if (this.appliedFilters) {
      this.appliedFilters.hidden = true;
      globalThis.RCSFilterRail?.release?.(this.appliedFilters);
    }
    this.input.value = '';
    if (this.datePicker) {
      this.datePicker.close(false);
      this.datePicker.applied = { mode: this.kind === 'messages' ? 'On' : 'Between', start: '', end: '' };
      this.dates = { from: '', to: '' };
      this.dateLabel = '';
      this.dateChip.hidden = true;
      this.dateToggle.setAttribute('aria-expanded', 'false');
    }
    this.bar.hidden = true;
    this.syncHeaderSearch();
    this.toggle.hidden = Boolean(this.trigger);
    this.host.hidden = Boolean(this.trigger);
    this.toggle.setAttribute('aria-expanded', 'false');
    this.trigger?.setAttribute('aria-expanded', 'false');
    this.dismiss();
    if (this.kind === 'messages') {
      releaseSavedRoom(this);
      this.hits = [];
      this.clearRoomSnapshot();
      this.clearRows();
    }
    if (focus) (this.trigger || this.toggle).focus({ preventScroll: true });
  },
  restoreHeaderSearch(this: SearchControl) {
    const saved = this.hiddenHeader;
    if (!saved) return;
    const { header, display, priority } = saved;
    if (
      header.style.getPropertyValue('display') === 'none' &&
      header.style.getPropertyPriority('display') === 'important'
    ) {
      if (display) header.style.setProperty('display', display, priority);
      else header.style.removeProperty('display');
    }
    this.hiddenHeader = null;
    this.host.removeAttribute('data-header-search');
  },
  syncHeaderSearch(this: SearchControl) {
    if (this.kind !== 'messages') return;
    const header = env.A.query(env.A.selectors.header, this.container)!,
      active = !this.bar.hidden && Boolean(header);
    if (this.hiddenHeader && (!active || this.hiddenHeader.header !== header)) this.restoreHeaderSearch();
    if (!active) return;
    if (this.hiddenHeader && this.hiddenHeader.width !== this.layoutWidth) {
      const { display, priority } = this.hiddenHeader;
      if (display) header.style.setProperty('display', display, priority);
      else header.style.removeProperty('display');
      const height = env.A.searchToolbarHeight?.(this.container) || header.getBoundingClientRect().height;
      if (height > 0) this.host.style.setProperty('--rcs-native-header-height', height + 'px');
      this.hiddenHeader.width = this.layoutWidth;
      header.style.setProperty('display', 'none', 'important');
    }
    if (!this.hiddenHeader) {
      const height = env.A.searchToolbarHeight?.(this.container) || header.getBoundingClientRect().height;
      if (height > 0) this.host.style.setProperty('--rcs-native-header-height', height + 'px');
      this.hiddenHeader = {
        header,
        width: this.layoutWidth,
        display: header.style.getPropertyValue('display'),
        priority: header.style.getPropertyPriority('display')
      };
      header.style.setProperty('display', 'none', 'important');
    }
    this.host.setAttribute('data-header-search', '');
    this.host.hidden = false;
    if (this.host.parentNode !== header.parentNode || this.host.nextSibling !== header)
      header.parentNode!.insertBefore(this.host, header);
  },
  updateLayout(this: SearchControl) {
    let compact = false;
    for (
      let current = this.container;
      current;
      current =
        current.parentElement || ((current as unknown as ComposedRoot).getRootNode()?.host as HTMLElement)
    ) {
      if (current.id === 'resizable') {
        compact = true;
        break;
      }
    }
    const width = this.container.getBoundingClientRect().width;
    this.layoutWidth = width;
    if (this.hiddenHeader) this.syncHeaderSearch();
    if (this.kind === 'messages' && width > 0 && width <= 440) compact = true;
    if (this.host.hasAttribute('data-rcs-compact') !== compact)
      this.host.toggleAttribute('data-rcs-compact', compact);
    if (this.triggerHost && this.triggerHost.hasAttribute('data-rcs-compact') !== compact)
      this.triggerHost.toggleAttribute('data-rcs-compact', compact);
    this.headerActions?.sync(width);
    if (this.kind === 'messages') {
      const appearance = [
        ...env.controls.values(),
        ...[...env.retainedLists.values()].map((value) => value.control)
      ].find(
        (control) => control.host?.getAttribute('data-rcs-ui') === 'list' && control.nativeAppearance
      )?.nativeAppearance;
      if (appearance && appearance !== this.nativeAppearance) {
        for (const key of Object.keys(this.nativeAppearance || {}))
          if (!(key in appearance)) this.host.style.removeProperty(key);
        for (const [key, value] of Object.entries(appearance)) this.host.style.setProperty(key, value);
        this.nativeAppearance = appearance;
      }
    }
  },
  sync(this: SearchControl) {
    this.updateLayout();
    // Hydration can finish after document_idle; align the search bar once the
    // real header and virtual scroller arrive instead of leaving it above Chats.
    this.syncHeaderSearch();
    const point = env.A.mountPoint(
      this.container,
      this.kind === 'messages' ? env.A.selectors.header : 'rs-room-list-header'
    );
    if (this.hiddenHeader) {
      point.before = this.hiddenHeader.header;
      point.ready = true;
    }
    const nextHidden = point.ready === false || Boolean(this.trigger && this.bar.hidden);
    if (this.host.hidden !== nextHidden) this.host.hidden = nextHidden;
    if (
      point.before !== this.host &&
      (this.host.parentNode !== point.parent || this.host.nextSibling !== point.before)
    )
      point.parent.insertBefore(this.host, point.before);
    env.A.syncSearchLayer?.(
      this.container,
      this.host,
      this.kind === 'messages' ? env.A.selectors.header : 'rs-room-list-header, rs-rooms-nav-filter'
    );
    if (this.kind === 'list') {
      if (globalThis.RCSDirectory?.getStartup?.().pending) return;
      for (const row of env.A.queryAll(env.A.selectors.row, this.container)) {
        const entry = env.A.conversation(row);
        if (entry.name && entry.id) {
          const previous = this.cache.get(entry.id);
          this.cache.set(entry.id, {
            ...previous,
            ...(env.A.retainConversation?.(entry) || entry),
            name: previous?.participantIds?.length || previous?.historicalName ? previous.name : entry.name,
            avatar: previous?.avatar || entry.avatar || ''
          });
        }
      }
    } else {
      const room = env.A.roomKey(this.container);
      if (this.room !== room) {
        this.cancelJump();
        releaseSavedRoom(this);
        this.cancelLoad();
        this.hits = [];
        this.clearRoomSnapshot();
        this.clearRows();
        this.room = room;
        this.dateCompleteKey = '';
        this.input.value = '';
        this.active = -1;
        this.notice = '';
        this.complete = env.completeRooms.has(room) && env.index.rooms.has(room);
        if (!this.bar.hidden) this.close(false);
      }
      this.complete = env.completeRooms.has(this.room) && env.index.rooms.has(this.room);
      env.index.upsert(
        this.room,
        env.A.messages(this.container).map(({ element, ...message }) => message),
        { dom: true }
      );
    }
    if (!this.panel.hidden) this.scheduleResultsUpdate();
  },
  messageFilterCounts(this: SearchControl) {
    const records = env.index.rooms.get(this.room);
    if (!records) return null;
    const counts = env.C.countMediaTypes(records.values(), this.queryValue(), {
      ...this.queryOptions,
      dates: this.dates
    });
    if (this.roomDiskSnapshot?.key !== this.roomQueryKey()) return counts;
    const redacted = env.index.redacted.get(this.room);
    const mediaEntries = Object.entries(env.C.mediaKinds);
    for (const [id, flags] of this.roomDiskSnapshot.media)
      if (!records.has(id) && !redacted?.has(id)) {
        for (const [type, bit] of mediaEntries) if (flags & bit) counts[type]++;
      }
    return counts;
  }
};
