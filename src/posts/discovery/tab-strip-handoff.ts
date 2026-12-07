import type { Discovery } from './controller';
import type { DiscoveryRoute, FeedViewport, ProfileHandoff, ProfileRoute, Timer } from './types';
import { profileHandoffMs, publishedProfileCard } from './constants';
import { make, pageMain } from './dom-helpers';
import { selectProfileTab } from './profile-tabs';
import { pageRoute } from './route-identity';

type H = HTMLElement;

interface StripList extends HTMLElement {
  rtStrip?: boolean;
}

export const tabStripHandoffMethods = {
  // Between your own tabs Reddit changes the address first and keeps the old tab on screen until the new one has
  // arrived (docs/interaction-lifecycle-contract.md, F1). Leaving early hid or emptied what was still on screen:
  // History drew itself into Overview's page, and Back to Overview then found its feed hidden and its cards gone.
  holdsOutgoingTab(this: Discovery, context: DiscoveryRoute | null) {
    const at = this.context,
      stop = () => {
        clearTimeout(this.holdTimer!);
        this.holdTimer = null;
        this.holdKey = '';
        return false;
      };
    if (
      !at ||
      !context ||
      this.dead ||
      !this.settings.postDiscovery ||
      this.archiveOnly ||
      this.blockedProfile ||
      at.kind !== 'profile' ||
      context.kind !== 'profile' ||
      at.key === context.key ||
      at.username.toLowerCase() !== context.username.toLowerCase()
    )
      return stop();
    const own = context.view === 'list-tab' || context.section,
      shown = at.section
        ? (own || context.view !== 'search') && this.sectionShown()
        : at.view !== 'search' && own && this.presentedProfileVisible();
    if (!shown) return stop();
    const now = performance.now();
    if (this.holdKey !== context.key) {
      stop();
      this.holdKey = context.key;
      this.holdSince = now;
    }
    const remaining = (this.outgoingHoldMs ?? 6000) - (now - this.holdSince);
    if (remaining <= 0) {
      clearTimeout(this.holdTimer!);
      this.holdTimer = null;
      return false;
    }
    // A timer can wake just before the deadline. Keep a scan armed until it expires.
    if (this.holdTimer == null)
      this.holdTimer = setTimeout(() => {
        this.holdTimer = null;
        if (!this.dead) this.scan();
      }, Math.ceil(remaining));
    return true;
  },

  // The same from a list Reddit draws itself (Saved, Upvoted…): its page is not the new tab's, so nothing is mounted on
  // it or hidden in it.
  holdsListTab(this: Discovery, context: DiscoveryRoute | null) {
    const at = this.listTab;
    if (
      !at?.feed ||
      this.context ||
      this.dead ||
      !this.settings.postDiscovery ||
      context?.kind !== 'profile' ||
      context.view === 'list-tab' ||
      (context.view === 'search' && !context.section) ||
      context.username.toLowerCase() !== at.user
    )
      return false;
    // The same address: the feature was just turned on there, and nothing is on its way.
    if (
      at.path === location.pathname + location.search ||
      !at.feed.isConnected ||
      pageMain()?.querySelector('shreddit-feed:not([data-rt-ui])') !== at.feed
    )
      return false;
    if (at.to !== context.key) {
      at.to = context.key;
      at.since = Date.now();
      setTimeout(() => {
        if (!this.dead) this.scan();
      }, this.outgoingHoldMs ?? 6000);
    }
    return Date.now() - at.since < (this.outgoingHoldMs ?? 6000);
  },

  // Reddit builds a new tab strip with each page. Removed joins it in the same checkpoint, and it starts where the old
  // strip was scrolled to: left alone it shows its start for a frame, then jumps.
  syncTabStrip(this: Discovery) {
    const group = document.getElementById('profile-feed-tabgroup');
    if (group === this.stripGroup) return;
    this.stripGroup = group;
    if (!group) return;
    const user = pageRoute()?.username?.toLowerCase() || '',
      left = user && user === this.stripUser ? this.stripLeft || 0 : 0;
    this.stripUser = user;
    this.stripLeft = left;
    if (this.removedTabOwner && this.settings.postDiscovery && !this.settingsPending)
      this.syncRemovedTab(this.removedTabOwner);
    // The pressed tab was already scrolled into view in the old strip. The new one starts at 0 and is sent somewhere
    // else by Reddit's own first scroll, so the old position is kept while it settles, as long as it shows the
    // selected tab and nobody touches the strip.
    let frames = 0,
      touched = false;
    const keep = (list: StripList) => {
      if (touched || this.dead || this.stripGroup !== group || !list.isConnected || frames++ > 18) return;
      if (Math.abs(list.scrollLeft - left) > 1) {
        const was = list.scrollLeft;
        if (typeof list.scrollTo === 'function') list.scrollTo({ left, behavior: 'instant' });
        else list.scrollLeft = left;
        const at = group
            .querySelector(':scope > a.tab-selected,:scope > a[faceplate-tab-selected]')
            ?.getBoundingClientRect(),
          box = list.getBoundingClientRect();
        if (at && box.width && (at.left < box.left - 1 || at.right > box.right + 1)) {
          if (typeof list.scrollTo === 'function') list.scrollTo({ left: was, behavior: 'instant' });
          return;
        }
      }
      requestAnimationFrame(() => keep(list));
    };
    // Scrolled along, the new strip would first be drawn from its start: the tabs before the arrow showed for a frame.
    // It stays unseen until it is where the old one was, a few frames at most.
    const shown = () => {
      clearTimeout(this.stripShowTimer!);
      group.removeAttribute('data-rt-strip-placing');
    };
    if (left > 0) {
      group.setAttribute('data-rt-strip-placing', '');
      clearTimeout(this.stripShowTimer!);
      this.stripShowTimer = setTimeout(shown, 400);
    }
    const attach = () => {
      const list =
        group.isConnected && this.stripGroup === group
          ? group.shadowRoot?.querySelector<StripList>('.tablist')
          : null;
      if (!list) return false;
      if (list.rtStrip) return true;
      list.rtStrip = true;
      if (left > 0) {
        if (typeof list.scrollTo === 'function') list.scrollTo({ left, behavior: 'instant' });
        else list.scrollLeft = left;
        const at = group
            .querySelector(':scope > a.tab-selected,:scope > a[faceplate-tab-selected]')
            ?.getBoundingClientRect(),
          box = list.getBoundingClientRect();
        if (at && box.width && (at.left < box.left - 1 || at.right > box.right + 1)) {
          if (typeof list.scrollTo === 'function') list.scrollTo({ left: 0, behavior: 'instant' });
          else list.scrollLeft = 0;
        }
      }
      shown();
      this.stripLeft = list.scrollLeft || left;
      list.addEventListener(
        'scroll',
        () => {
          if (this.stripGroup === group) this.stripLeft = list.scrollLeft;
        },
        { passive: true }
      );
      for (const type of ['pointerdown', 'touchstart', 'wheel'])
        list.addEventListener(
          type,
          () => {
            touched = true;
          },
          { passive: true }
        );
      if (left > 0) keep(list);
      return true;
    };
    const waits = [60, 250, 800, 2000];
    const later = () => {
      const wait = waits.shift();
      if (wait !== undefined)
        setTimeout(() => {
          if (!this.dead && !attach()) later();
        }, wait);
    };
    // Reddit draws the strip's own part in a microtask after it arrives: tried then, before any frame.
    if (!attach())
      queueMicrotask(() => {
        if (!attach())
          queueMicrotask(() => {
            if (!attach())
              requestAnimationFrame(() => {
                if (!attach())
                  requestAnimationFrame(() => {
                    if (!attach()) later();
                  });
              });
          });
      });
  },

  // Our section's page is still Reddit's current one: neither our feed nor the feed it stands in for was replaced.
  sectionShown(this: Discovery) {
    return Boolean(
      this.host?.isConnected &&
        this.feed?.isConnected &&
        (this.sectionNative ? this.sectionNative.isConnected : this.feed.closest('main') === pageMain())
    );
  },

  // Coming back before Reddit replaced anything: a list read cut off by the address change carries on.
  resumeOwnList(this: Discovery) {
    const list = this.listState;
    if (!this.isOwnList() || !list?.interrupted) return;
    list.interrupted = false;
    list.loading = false;
    this.loadOwnList({ resume: this.context!.list !== 'history' });
  },

  // Reddit keeps the pages it takes out and puts them back on Back. Nothing of ours may stay hidden in one.
  releaseStrayHidden(this: Discovery, context: DiscoveryRoute | null) {
    if (context?.kind === 'profile' && context.view === 'search') return;
    const main = pageMain(),
      held = new WeakSet(this.leaveHidden?.keys() || []);
    for (const node of main?.querySelectorAll<H>('[data-rt-search-hidden]') || [])
      if (!held.has(node) && !this.searchHidden?.has(node)) {
        node.hidden = false;
        node.removeAttribute('data-rt-search-hidden');
      }
  },

  outgoingProfileVisible(this: Discovery, context: DiscoveryRoute | null) {
    if (
      this.context?.view === 'search' ||
      context?.view === 'search' ||
      this.archiveOnly ||
      this.blockedProfile ||
      context?.kind !== 'profile' ||
      this.context?.kind !== 'profile' ||
      this.context.key === context.key
    )
      return false;
    const other = this.context.username.toLowerCase() !== context.username.toLowerCase();
    if (!other && this.context.view === context.view) return false;
    if (other && !this.nativeEntries().length) {
      if (!this.host?.isConnected || !this.feed?.isConnected) return false;
      const main = pageMain();
      if (main?.querySelector('shreddit-feed') !== this.feed) return false;
      const empty = main.querySelector<H>('#empty-feed-content');
      if (empty && empty !== this.emptyFeed && !empty.hidden) return false;
      // A discovery-only profile still has a visible outgoing feed. Hold
      // its published cards until Reddit supplies the next profile's view.
      return Boolean(this.feed.querySelector(publishedProfileCard));
    }
    const tabs = this.feed?.closest('main')?.querySelector('#profile-feed-tabgroup');
    return Boolean(tabs && !tabs.closest('[data-rt-ui]') && this.presentedProfileVisible());
  },

  rememberProfileHandoff(
    this: Discovery,
    context: DiscoveryRoute,
    { blocked = false }: { blocked?: boolean } = {}
  ) {
    if (
      this.profileHandoff ||
      (!blocked && context.username!.toLowerCase() === this.context!.username!.toLowerCase()) ||
      (!this.feed!.querySelector(publishedProfileCard) && !(blocked && this.archiveEmpty?.hidden === false))
    )
      return;
    const main = this.feed!.closest<H>('main'),
      previousY = this.profileScrollY ?? scrollY;
    if (blocked) {
      const activity = this.feed!.closest<H>('[data-rt-profile-activity]');
      const fromTab = main!.querySelector('.rt-profile-tabs [aria-current="page"]')?.id;
      if (activity)
        this.profileHandoff = {
          key: context.key,
          sourceKey: this.context!.key!,
          main: main!,
          activity,
          fromTab,
          archiveParent: activity.parentNode,
          scrollY: previousY
        };
      return;
    }
    const rect = main?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return;
    this.profileHandoff = {
      key: context.key,
      sourceKey: this.context!.key!,
      main: main!,
      rect: { left: rect.left, width: rect.width, top: rect.top + scrollY - previousY },
      scrollY: previousY
    };
  },

  showProfileHandoff(this: Discovery, main: HTMLElement) {
    const handoff = this.profileHandoff;
    if (!handoff || (handoff.main.isConnected && !handoff.stage)) return;
    const incoming = handoff.activity ? main.querySelector<H>('[data-rt-profile-activity]') : main;
    if (!incoming || handoff.incoming === incoming) return;
    if (!handoff.stage) {
      const stage = (handoff.stage = make('div'));
      stage.dataset.rtUi = 'profile-handoff';
      stage.dataset.rtProfileHandoff = handoff.activity ? 'activity' : '';
      stage.setAttribute('inert', '');
      stage.setAttribute('aria-hidden', 'true');
      if (handoff.activity) stage.append(handoff.activity);
      else {
        // For a different profile, keep the detached main at its previous
        // viewport position while Reddit supplies the new layout.
        const { left, top, width } = handoff.rect!,
          visibleTop = Math.max(0, top);
        Object.assign(stage.style, { left: left + 'px', top: visibleTop + 'px', width: width + 'px' });
        stage.style.setProperty('--rt-profile-offset', top - visibleTop + 'px');
        stage.append(handoff.main);
        document.body.append(stage);
      }
      handoff.timer = setTimeout(() => this.clearProfileHandoff(), profileHandoffMs);
    }
    this.revealProfileHandoff(handoff);
    handoff.incoming = incoming;
    incoming.setAttribute('data-rt-profile-incoming', '');
    if (handoff.activity) {
      // Only the outgoing feed stays in flow. The destination's header,
      // tabs and controls stay visible while its activity loads behind it.
      incoming.setAttribute('inert', '');
      incoming.after(handoff.stage);
      const previous = handoff.fromTab && main.querySelector<H>('#' + handoff.fromTab);
      const next = main.querySelector<H>('.rt-profile-tabs [aria-current="page"]');
      if (previous && next && previous !== next) {
        selectProfileTab(previous);
        next.setAttribute('data-rt-profile-tab-pending', '');
        handoff.pendingTab = next;
      }
    }
  },

  revealProfileHandoff(this: Discovery, handoff: ProfileHandoff) {
    handoff.incoming?.removeAttribute('data-rt-profile-incoming');
    if (handoff.activity) handoff.incoming?.removeAttribute('inert');
    if (handoff.pendingTab) {
      selectProfileTab(handoff.pendingTab);
      handoff.pendingTab.removeAttribute('data-rt-profile-tab-pending');
      handoff.pendingTab = null;
    }
  },

  clearProfileHandoff(this: Discovery) {
    const handoff = this.profileHandoff;
    if (!handoff) return;
    this.profileHandoff = null;
    clearTimeout(handoff.timer);
    this.revealProfileHandoff(handoff);
    if (handoff.stage && handoff.activity) handoff.archiveParent!.prepend(handoff.activity);
    handoff.stage?.remove();
  },

  updateProfileHandoff(
    this: Discovery,
    { settled = false, ready = false }: { settled?: boolean; ready?: boolean } = {}
  ) {
    const handoff = this.profileHandoff;
    if (!handoff?.stage || this.context?.key !== handoff.key || pageRoute()?.key !== handoff.key) return;
    if (settled || (ready && this.hasProfileActivity())) this.clearProfileHandoff();
  },

  hasProfileActivity(this: Discovery) {
    const visible = (node: Element) =>
      !node.closest('[hidden],[data-rt-order-pending],[data-rt-filter-hidden]');
    return (
      [...this.feed!.querySelectorAll(publishedProfileCard)].some(visible) ||
      this.nativeEntries().some(({ node }) => visible(node))
    );
  },

  restoreProfileScroll(this: Discovery, y: number | undefined, anchor: FeedViewport | null = null) {
    if (y === undefined && !anchor) return;
    this.profileScrollRestore?.abort();
    const controller = (this.profileScrollRestore = new AbortController()),
      { signal } = controller;
    const key = this.context!.key,
      feed = this.feed!;
    const cancel = () => controller.abort();
    const timers: Timer[] = [];
    signal.addEventListener(
      'abort',
      () => {
        for (const timer of timers) clearTimeout(timer);
        if (this.profileScrollRestore === controller) this.profileScrollRestore = null;
      },
      { once: true }
    );
    const targetTop = () => {
      if (
        anchor?.node &&
        anchor.node.parentElement === feed &&
        !anchor.node.hidden &&
        !anchor.node.hasAttribute('data-rt-order-pending')
      ) {
        const rect = anchor.node.getBoundingClientRect();
        if (rect.height > 0) return Math.max(0, scrollY + (rect.top - anchor.top));
      }
      return y;
    };
    const restore = () => {
      if (signal.aborted || !feed.isConnected || this.feed !== feed || pageRoute()?.key !== key)
        return cancel();
      const target = targetTop();
      if (target !== undefined && Math.abs(scrollY - target) > 1)
        scrollTo({ top: target, behavior: 'instant' });
    };
    restore();
    if (signal.aborted) return;
    // Reddit may apply its own scroll after replacing main, and resumed loading
    // may add cards above the viewport. Keep the anchored card fixed and honour
    // any user input immediately.
    for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown'])
      window.addEventListener(event, cancel, { signal, passive: true, capture: true });
    timers.push(
      setTimeout(restore, 80),
      setTimeout(restore, 220),
      setTimeout(() => {
        restore();
        cancel();
      }, 500)
    );
  }
};
