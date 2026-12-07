import { adoptCss } from '../../core/adopt-css';
import { watchDocumentChildren } from '../../core/document-observer';
import type { ArchiveGlobal } from '../subreddit-archive-types';
import { holdAttr, STYLE_ID } from './constants';
import type { SubredditArchive } from './controller';
import { communityCache } from './data';
import { hold, release, unavailable } from './notice';
import { searchCommunity, searchRoute, threadRoute, viewRequested } from './routes';

export const lifecycleMethods = {
  async loadSettings(this: SubredditArchive) {
    const revision = (this.settingsRevision = (this.settingsRevision || 0) + 1);
    let settings;
    try {
      settings = await this.readSettings();
    } catch {}
    if (this.dead || revision !== this.settingsRevision) return;
    this.enabled = settings?.enabled === true;
    this.automatic = this.enabled && settings?.automatic === true;
    this.scan();
    if (!this.enabled) {
      this.syncStyles(false);
      this.clearFeedStash();
      this.recentPosts?.clear();
      communityCache.clear();
    }
  },

  observePage(this: SubredditArchive, active: boolean) {
    if (active && this.onRecords) this.stopPageObservation ||= watchDocumentChildren(this.onRecords);
    else {
      this.stopPageObservation?.();
      this.stopPageObservation = undefined;
      this.pendingRecords = [];
    }
  },

  syncStyles(this: SubredditArchive, active: boolean) {
    const on = Boolean(active);
    const css = (globalThis as ArchiveGlobal).RTSubredditArchiveStyles || '';
    if (on && !css) return;
    if (this.stylesAdopted === on) return;
    this.stylesAdopted = on;
    adoptCss(document, STYLE_ID, on ? css : '');
  },

  syncIdleStyles(this: SubredditArchive) {
    if (
      !this.mounted &&
      (!this.search || this.search.inactive) &&
      !document.querySelector('[data-rt-ui="subreddit-archive-action"]')
    ) {
      this.syncStyles(false);
    }
  },

  destroy(this: SubredditArchive) {
    this.chipsMedia?.removeEventListener?.('change', this.onChipsMedia);
    this.chipsMedia = null;
    if (this.dead) return;
    this.dead = true;
    this.observePage(false);
    this.stopAvatarObservation();
    this.unsubscribeRoute?.();
    window.removeEventListener('popstate', this.onRoute as EventListener);
    document.removeEventListener('reddit:route', this.onRoute as EventListener);
    removeEventListener('scroll', this.onScroll);
    document.removeEventListener('click', this.onDocClick, true);
    document.removeEventListener('keydown', this.onKey, true);
    try {
      chrome.storage?.onChanged?.removeListener!(this.onSettings!);
      chrome.runtime?.onMessage?.removeListener!(this.onSettingsMessage!);
    } catch {}
    this.unmount();
    this.unmountSearch();
    this.syncStyles(false);
    this.clearFeedStash();
    this.recentPosts?.clear();
    this.keptNavigationController?.abort();
    this.keptNavigation = this.keptNavigationController = null;
  },

  // Called on every relevant change. Until settings are known nothing is added (an early hold may stay).
  scan(this: SubredditArchive, records?: MutationRecord[]) {
    if (this.dead || this.enabled === null) return;
    const route = this.enabled ? searchRoute() : null;
    const routeName = location.pathname.match(
      /^\/r\/([A-Za-z0-9_]{2,21})(?:\/comments\/[a-z0-9]{1,10}(?:\/.*)?)?\/?$/i
    )?.[1];
    const eligible = this.enabled && Boolean(routeName || searchCommunity());
    if (eligible) this.queueAvatars(records);
    else this.stopAvatarObservation();
    this.observePage(eligible);
    if (route) {
      this.unmount();
      this.scanSearch(route, records);
      return;
    }
    this.unmountSearch();
    const modal = document.querySelector<HTMLElement>('guard-community-modal[subredditname]'),
      kind =
        this.enabled && routeName?.toLowerCase() === modal?.getAttribute('subredditname')?.toLowerCase()
          ? unavailable(modal)
          : '',
      thread = this.enabled ? threadRoute() : null,
      wanted = this.automatic || viewRequested() || Boolean(thread);
    if (
      this.mounted &&
      (!kind ||
        modal !== this.mounted.modal ||
        !wanted ||
        JSON.stringify(this.mounted.thread) !== JSON.stringify(thread))
    ) {
      this.unmount();
    }
    if (!modal) {
      this.syncIdleStyles();
      return;
    }
    if (!kind) {
      modal.querySelector('[data-rt-ui="subreddit-archive-action"]')?.remove();
      release(modal);
      this.syncIdleStyles();
      return;
    }
    this.ensureButton(modal, kind);
    if (wanted && !this.mounted) this.mount(modal, kind, thread);
    else if (!wanted && !this.mounted && modal.hasAttribute(holdAttr)) release(modal);
  }
};
