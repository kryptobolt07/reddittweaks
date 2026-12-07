import { watchDocumentChildren } from '../../core/document-observer';
import type { Discovery } from './controller';
import type { DiscoveryRoute, ProfileRoute } from './types';
import { env } from './env';
import { make, pageMain } from './dom-helpers';
import { ownHistoryKey, pageRoute, signedOutReads } from './route-identity';

type K = keyof RTSettings;
type H = HTMLElement;

interface SettingsArrivalMethods {
  loadSettings(this: Discovery): Promise<void>;
  syncSmoothFeed(this: Discovery): void;
  applySettings(this: Discovery, next: RTSettings): void;
  signedOutOn(this: Discovery, settings?: RTSettings | null): boolean;
  restoreSettingChanged(this: Discovery): void;
  orphaned(this: Discovery): boolean;
  syncDiscoveryWatch(this: Discovery, route?: DiscoveryRoute | null): void;
  idleRoute(this: Discovery): boolean;
  watchProfileArrival(this: Discovery, route: DiscoveryRoute | null): void;
  blankProfileArrival(this: Discovery): boolean;
  syncProfileArrival(this: Discovery): void;
  clearProfileArrival(this: Discovery): void;
  syncProfileNotice(this: Discovery, fromMutation?: boolean): void;
  ownsMutation(this: Discovery, record: MutationRecord): boolean;
  schedule(this: Discovery, cheap?: boolean): void;
}

export const settingsArrivalMethods: SettingsArrivalMethods = {
  async loadSettings(this: Discovery) {
    const revision = this.settingsRevision;
    try {
      const saved = await this.readSettings();
      if (revision !== this.settingsRevision) return;
      this.settingsPending = false;
      this.settingsError = false;
      this.settings = env.M.normalizeSettings(saved?.[env.key]);
      this.syncSmoothFeed();
      env.viewedHistoryOn = this.settings.postDiscovery && ownHistoryKey(this.settings) !== '20';
      this.scan();
    } catch {
      if (revision !== this.settingsRevision) return;
      this.settingsPending = false;
      this.settingsError = true;
      this.scan();
    }
  },

  // Storage and the worker both announce a settings change; only the first one
  // differs. Turning discovery or the archive on or off rebuilds the view; a
  // change to restoring deleted text only adjusts what is already mounted.
  // Smooth long feeds (setting): the page-world feed bridge keeps posts mounted and skips drawing far ones.
  syncSmoothFeed(this: Discovery) {
    const on =
      !this.dead &&
      Boolean(this.settings?.postDiscovery) &&
      this.settings?.smoothFeeds !== false &&
      this.settings?.smoothProfiles !== false;
    document.documentElement.toggleAttribute('data-rt-smooth-feed', on);
  },

  applySettings(this: Discovery, next: RTSettings) {
    if (this.dead) return;
    document.documentElement.toggleAttribute(
      'data-rt-smooth-feed',
      Boolean(next?.postDiscovery) && next?.smoothFeeds !== false && next?.smoothProfiles !== false
    );
    const previous = this.settings,
      fresh = this.settingsPending || this.settingsError,
      names = ['postDiscovery', 'archiveDiscovery', 'restoreDeletedContent', 'blockedProfiles'],
      historyChanged = ownHistoryKey(previous) !== ownHistoryKey(next),
      signedOut = ['signedOutSearch', 'signedOutOverview', 'signedOutComments'].some(
        (name) => previous?.[name as K] !== next?.[name as K]
      );
    if (!fresh && !historyChanged && names.every((name) => previous[name as K] === next[name as K])) {
      const beforeOpen = this.removedCheckOn('removalCheckOnOpen', previous),
        beforeScroll = this.removedCheckOn('removalCheckOnScroll', previous);
      this.settings = next;
      const state = this.listState;
      if (this.context?.list === 'removed' && state?.storeOpen) {
        if (beforeOpen && !this.removedCheckOn('removalCheckOnOpen')) {
          state.openCheck?.abort();
          state.checking = false;
          this.summarizeOwnList();
        }
        const scroll = this.removedCheckOn('removalCheckOnScroll');
        if (beforeScroll && !scroll) this.stopRemovedRechecks();
        if (!beforeScroll && scroll && state.opened && !state.checking)
          this.startRemovedRechecks(state, this.context as ProfileRoute);
      }
      if (!signedOut) return;
      // A view kept for Back was loaded under the old choice. The open one reloads only if its own tab is affected.
      const affected =
        this.context?.kind === 'profile' &&
        !this.blockedProfile &&
        !this.isSearch() &&
        !this.isOwnList() &&
        this.kinds().includes('comment') &&
        this.signedOutOn(previous) !== this.signedOutOn(next);
      this.discardAllParked();
      this.settingsRevision++;
      this.settings = next;
      if (affected) {
        this.reset();
        this.scan();
      }
      return;
    }
    env.viewedHistoryOn = Boolean(next.postDiscovery) && ownHistoryKey(next) !== '20';
    const rebuild =
      fresh ||
      previous.postDiscovery !== next.postDiscovery ||
      previous.archiveDiscovery !== next.archiveDiscovery ||
      historyChanged ||
      previous.blockedProfiles !== next.blockedProfiles;
    if (rebuild) this.discardAllParked();
    this.settingsRevision++;
    this.settingsPending = false;
    this.settingsError = false;
    this.settings = next;
    // A History limit change on this page swaps between Reddit's own History and the extension's: restore at once.
    if (rebuild) {
      this.reset({ restoreImmediately: historyChanged });
      this.scan();
      return;
    }
    this.syncProfileNotice();
    this.restoreSettingChanged();
  },

  // Comments read as a signed-out visitor (docs/popup-settings-spec.md §6): a choice of its own for each profile tab.
  signedOutOn(this: Discovery, settings: RTSettings | null | undefined = this.settings) {
    return (
      signedOutReads() &&
      settings?.signedOutSearch === true &&
      (this.context?.view === 'comments' ? settings.signedOutComments : settings.signedOutOverview) !== false
    );
  },

  restoreSettingChanged(this: Discovery) {
    this.clearSourceRetries((key) => key === 'recovery');
    if (this.sourceErrors) delete this.sourceErrors.recovery;
    if (this.context?.kind !== 'profile' || !this.host) return;
    if (this.settings.restoreDeletedContent) {
      this.scheduleRecovery();
      return;
    }
    // Off: stop pending work, drop the text fetched only for recovery and put
    // Reddit's notices back, without rebuilding the view.
    clearTimeout(this.recoveryTimer!);
    this.recoveryTimer = null;
    this.recoveryObserver?.disconnect();
    this.recoveryObserver = null;
    this.recoveryObserved = new WeakSet();
    for (const key of this.recoveredKeys || []) this.archived.delete(key);
    this.recoveredKeys = new Set();
    this.recoveryChecked.clear();
    this.restoreRecoveredBodies();
    this.render({ reuseCards: true });
  },

  // After an extension reload this script keeps running without its extension.
  orphaned(this: Discovery) {
    if (this.dead) return true;
    if (!this.runtimeId) return false;
    let id;
    try {
      id = globalThis.chrome?.runtime?.id;
    } catch {}
    if (id) return false;
    try {
      this.destroy();
    } catch {}
    return true;
  },

  // Nothing is mounted and the page is not one discovery acts on.
  syncDiscoveryWatch(this: Discovery, route: DiscoveryRoute | null = pageRoute()) {
    if (!this.onDocumentRecords) return;
    const active =
      !this.dead &&
      !this.settingsPending &&
      (Boolean(this.host) ||
        (this.settings.postDiscovery &&
          (route?.kind === 'profile' || (route?.kind === 'post' && !globalThis.RTThreadRestore))));
    if (Boolean(active) === Boolean(this.watchingDiscovery)) return;
    this.watchingDiscovery = Boolean(active);
    if (active) {
      this.stopDiscoveryObservation = watchDocumentChildren(this.onDocumentRecords, [
        'user-logged-in',
        'logged-in-user-id'
      ]);
      window.addEventListener('scroll', this.onUserScroll, { passive: true });
      document.addEventListener('click', this.onFeedClick, true);
      document.addEventListener('submit', this.onOwnSubmit, true);
      document.addEventListener('focusin', this.onOwnFocus, true);
      document.addEventListener('keydown', this.onEmptyProfileSearch, true);
    } else {
      this.stopDiscoveryObservation?.();
      this.stopDiscoveryObservation = undefined;
      window.removeEventListener('scroll', this.onUserScroll);
      document.removeEventListener('click', this.onFeedClick, true);
      document.removeEventListener('submit', this.onOwnSubmit, true);
      document.removeEventListener('focusin', this.onOwnFocus, true);
      document.removeEventListener('keydown', this.onEmptyProfileSearch, true);
    }
  },

  idleRoute(this: Discovery) {
    if (this.host || this.context) return false;
    const route = pageRoute();
    return route?.kind !== 'profile' && !(route?.kind === 'post' && !globalThis.RTThreadRestore);
  },

  watchProfileArrival(this: Discovery, route: DiscoveryRoute | null) {
    if (this.profileArrival?.href === location.href) return;
    this.clearProfileArrival();
    if (
      !this.settings.postDiscovery ||
      location.hostname === 'old.reddit.com' ||
      route?.kind !== 'profile' ||
      !['overview', 'posts', 'comments'].includes(route.view)
    )
      return;
    const pending = (this.profileArrival = { href: location.href, show: 0, retry: 0, loader: null });
    pending.show = setTimeout(() => {
      pending.show = 0;
      this.syncProfileArrival();
    }, 350);
    // A single normal reload can recover a stalled SPA swap. Direct page
    // loads do not arm this timer, so errors cannot enter a reload loop.
    pending.retry = setTimeout(() => {
      const retry = this.blankProfileArrival();
      this.clearProfileArrival();
      if (retry) this.reloadPage();
    }, this.outgoingHoldMs ?? 6000);
  },

  blankProfileArrival(this: Discovery) {
    if (
      !this.profileArrival ||
      this.profileArrival.href !== location.href ||
      this.dead ||
      !this.settings.postDiscovery
    )
      return false;
    const main = pageMain();
    return (
      !main?.querySelector(
        'h1,shreddit-feed,#profile-feed-tabgroup,shreddit-post,shreddit-comment-tree,[role="alert"],shreddit-loading:not([data-rt-ui="profile-arrival"] *),shreddit-feed-page-loading,faceplate-progress'
      ) &&
      !document.querySelector(
        '#shreddit-forbidden,#challenge-form,[data-rt-ui="blocked-profile-loader"],shreddit-app > div > img[alt="Deleted user"]'
      ) &&
      !globalThis.RTProfileNoticeGuard?.unavailableNotice?.()
    );
  },

  syncProfileArrival(this: Discovery) {
    const pending = this.profileArrival;
    if (!pending) return;
    if (!this.settings.postDiscovery || pending.href !== location.href) {
      this.clearProfileArrival();
      return;
    }
    if (!this.blankProfileArrival()) {
      pending.loader?.remove();
      pending.loader = null;
      return;
    }
    if (pending.show || pending.loader?.isConnected) return;
    const parent = pageMain() || document.querySelector('shreddit-app');
    if (!parent) return;
    const loader = make('div', 'rt-sra-halo-wrap');
    loader.dataset.rtUi = 'profile-arrival';
    loader.setAttribute('role', 'status');
    loader.setAttribute('aria-label', 'Loading profile');
    const halo = make('shreddit-loading', 'rt-sra-halo');
    halo.setAttribute('aria-hidden', 'true');
    loader.append(halo);
    parent.append(loader);
    pending.loader = loader;
  },

  clearProfileArrival(this: Discovery) {
    const pending = this.profileArrival;
    if (!pending) return;
    clearTimeout(pending.show);
    clearTimeout(pending.retry);
    pending.loader?.remove();
    this.profileArrival = null;
  },

  syncProfileNotice(this: Discovery, fromMutation = false) {
    // The independent early guard needs no shared model. Discovery itself
    // retains its established document_idle registration in the isolated world.
    const guard = globalThis.RTProfileNoticeGuard;
    if (guard) {
      if (this.settingsPending) {
        if (!fromMutation || !guard.syncEnabled) guard.refresh();
      } else {
        const route = pageRoute(),
          discover = this.settings.postDiscovery;
        const enable = (fromMutation && guard.syncEnabled) || guard.setEnabled;
        enable(
          discover &&
            (route?.view !== 'search' ||
              route?.list ||
              this.blockedProfile ||
              this.settings.archiveDiscovery),
          discover && this.settings.blockedProfiles !== false
        );
      }
      return;
    }
    document.documentElement.toggleAttribute(
      'data-rt-profile-discovery',
      pageRoute()?.kind === 'profile' &&
        location.hostname !== 'old.reddit.com' &&
        ((this.settingsPending ||
          (this.settings.postDiscovery &&
            (pageRoute()?.view !== 'search' ||
              pageRoute()?.list ||
              this.settings.archiveDiscovery))) as boolean)
    );
  },

  ownsMutation(this: Discovery, record: MutationRecord) {
    if (
      this.host?.contains(record.target) ||
      (record.target as Element).closest?.(
        '[data-rt-ui=activity-item],[data-rt-ui=activity-slot],[data-rt-profile-handoff]'
      )
    )
      return true;
    const nodes = [...record.addedNodes, ...record.removedNodes];
    return nodes.length > 0 && nodes.every((n) => n.nodeType === 1 && Boolean((n as H).dataset?.rtUi));
  },

  // cheap: a page-level mutation, which only needs a full pass if the mounted page changed.
  schedule(this: Discovery, cheap = false) {
    if (this.dead) return;
    if (!cheap) this.scanFull = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const full = this.scanFull;
      this.scanFull = false;
      this.scan({ cheap: !full });
    }, 60);
  }
};
