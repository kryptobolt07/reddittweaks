import { adoptCss } from '../../core/adopt-css';
import type { VisualSearchController } from './controller';
import type { Outgoing, RouteEvent } from './types';
import { watchDocumentChildren } from '../../core/document-observer';
import {
  BOOT_STYLE_ID,
  ENABLED_SESSION_KEY,
  HEADER_SEARCH,
  OUTGOING_HOLD_MS,
  PLAYER_KEY,
  POST_DETAIL,
  POST_MENU_SHEET,
  SEARCH_DOM,
  STYLE_ID
} from './constants';
import { env } from './env';
import { urlKey } from './helpers';
import { sameReturnUrl, savedPlayer } from './player-state';

export const routeMethods = {
  applySettings(this: VisualSearchController, raw?: Partial<RTSettings> | null) {
    if (this.dead) return;
    const postModel = globalThis.RTPostModel;
    const s = postModel?.normalizeSettings ? postModel.normalizeSettings(raw) : raw || {};
    const nextEnabled = s.visualSearch === true;
    const nextMenu = nextEnabled && s.visualSearchPostMenu !== false;
    this.mediaChoice = { video: s.videoStart || 'default', gif: s.gifStart || 'default' };
    this.clickChoice = {
      visualClick: s.visualClick || 'post',
      clickAudio: s.clickAudio || 'muted',
      videoOpenPost: s.videoOpenPost || 'default'
    };
    if (
      this.hoveredPreview &&
      !this.hoveredPreview.manual &&
      this.previewMode(this.hoveredPreview.media) === 'none'
    )
      this.stopVideoPreview();
    this.reverseSettings = s;
    const revProviders = globalThis.RTReverseSites?.PROVIDERS || [];
    const nextReverseSig = [
      s.reverseImageSearch === true ? '1' : '0',
      ['menu', 'lens'].includes(s.reverseEntry as string) ? s.reverseEntry : 'both',
      ...revProviders.map((p) => ((typeof s[p.setting] === 'boolean' ? s[p.setting] : p.on) ? '1' : '0'))
    ].join(':');
    const reverseChanged = nextReverseSig !== this.reverseSig;
    this.reverseSig = nextReverseSig;
    const nextLens = nextEnabled && s.visualSearchMediaButton === true;
    const nsfwChanged = (s.visualNsfw === true) !== this.nsfwDefault;
    this.nsfwDefault = s.visualNsfw === true;
    env.Model.setNsfwDefault?.(this.nsfwDefault);
    if (nsfwChanged && this.host && this.state?.parsed) {
      const reparsed = env.Model.parseVisualUrl(location.href);
      if (reparsed?.active && reparsed.filters.nsfw !== this.state.parsed.filters?.nsfw) {
        this.activeKey = '';
      }
    }
    const postEntriesChanged =
      nextEnabled !== this.enabled || nextMenu !== this.postMenuEnabled || nextLens !== this.mediaLensEnabled;
    const changed = postEntriesChanged || nsfwChanged || reverseChanged;
    this.enabled = nextEnabled;
    this.postMenuEnabled = nextMenu;
    this.mediaLensEnabled = nextLens;
    this.settingsRevision++;
    try {
      sessionStorage.setItem(ENABLED_SESSION_KEY, nextEnabled ? '1' : '0');
    } catch {}

    if (!nextEnabled) {
      this.teardownActive();
      return;
    }
    this.syncStyles(true);
    this.syncObserver();
    if (!nextMenu) this.teardownPostMenus();
    if (!nextLens) this.teardownMediaLenses();
    if (this.onRecords && postEntriesChanged) this.syncPostEntries();
    if (changed) this.sync();
    else if (this.host?.isConnected || this.nativePosterPreviews) this.settlePreviews();
  },

  async loadSettings(this: VisualSearchController, attempt = 0) {
    if (this.dead) return;
    clearTimeout(this.settingsRetry);
    let settings = null;
    try {
      settings = await this.readSettings();
    } catch {}
    if (this.dead) return;
    if (settings) {
      this.applySettings(settings);
    } else {
      // Default OFF until confirmed enabled; retry quietly if service worker was waking/reloading.
      this.enabled = false;
      this.postMenuEnabled = false;
      this.teardownActive();
      if (attempt < 6) {
        this.settingsRetry = setTimeout(
          () => this.loadSettings(attempt + 1),
          Math.min(30_000, 1000 * 2 ** attempt)
        );
      }
    }
  },

  syncObserver(this: VisualSearchController) {
    if (this.enabled && this.onRecords) {
      this.stopDocumentObservation ||= watchDocumentChildren(this.onRecords, [
        'blurred',
        'post-type',
        'src',
        'srcset',
        'poster',
        'html'
      ]);
    } else {
      this.stopDocumentObservation?.();
      this.stopDocumentObservation = undefined;
    }
  },

  handleMutations(this: VisualSearchController, records: MutationRecord[]) {
    if (this.dead || !this.enabled) return;
    const posts = new Set<HTMLElement>();
    const tiles = new Set<Element>();
    const watchPosts = this.postMenuEnabled || this.mediaLensEnabled || Boolean(this.restoreState);
    const postSelector = watchPosts ? 'shreddit-post, shreddit-post-overflow-menu, ' : '';
    const selector = `${postSelector}${env.NATIVE_MEDIA_TILE}, ${HEADER_SEARCH}, ${POST_MENU_SHEET}, main, ${SEARCH_DOM}, ${POST_DETAIL}`;
    let shell = false,
      tabs = false,
      header = false,
      sheet = false,
      nativeFeed = false,
      wholeFeed = false;
    const scanNode = (node: Element) => {
      if (node.matches('shreddit-post')) {
        if (watchPosts && node.isConnected) posts.add(node as HTMLElement);
        if (this.outgoing && node.matches(POST_DETAIL)) shell = true;
      } else if (node.matches('shreddit-post-overflow-menu')) {
        const post = node.closest<HTMLElement>('shreddit-post');
        if (post) posts.add(post);
      } else if (node.matches(env.NATIVE_MEDIA_TILE)) {
        nativeFeed = true;
        tiles.add(node);
      } else if (node.matches(`main, ${SEARCH_DOM}`)) {
        if (node.matches('#search-results-page-tabgroup')) tabs = true;
        if (node.matches('search-media-feed')) wholeFeed = true;
        if (node.matches('main') || this.outgoing || this.waitingForReplacedMain) shell = true;
      } else if (node.matches(HEADER_SEARCH)) header = true;
      else if (node.matches(POST_MENU_SHEET)) sheet = true;
    };
    for (const record of records) {
      const target = record.target as HTMLElement;
      if (target.closest?.('[data-rt-ui]')) continue;
      if (target.closest?.(POST_MENU_SHEET)) sheet = true;
      const menu = target.closest?.(env.MenuDOM?.inline || 'shreddit-post-overflow-menu');
      if (menu && this.postMenuEnabled) {
        const post = menu.closest<HTMLElement>('shreddit-post');
        if (post) posts.add(post);
      }
      if (env.MenuDOM?.isMenuMutation?.(record)) continue;
      const attribute = record.type === 'attributes';
      const nodes = (attribute ? [target] : [...record.addedNodes, ...record.removedNodes]) as Element[];
      const relevant = nodes.filter((node) => node.nodeType === 1 && !node.hasAttribute('data-rt-ui'));
      if (!relevant.length) continue;
      if (target.matches?.('main') && (this.mountedMain || this.outgoing || this.waitingForReplacedMain))
        shell = true;
      if (target.closest?.('#search-results-page-tabgroup')) tabs = true;
      if (target.closest?.(HEADER_SEARCH)) header = true;
      const tile = target.closest?.(env.NATIVE_MEDIA_TILE);
      if (tile) {
        nativeFeed = true;
        tiles.add(tile);
      }
      if (watchPosts) {
        const post = target.closest?.<HTMLElement>('shreddit-post');
        if (post && (target === post || target.closest?.('[slot="post-media-container"]'))) posts.add(post);
      }
      for (const node of relevant) {
        if (node.matches(selector) || node.matches(POST_DETAIL)) scanNode(node);
        if (!attribute) for (const child of node.querySelectorAll(selector)) scanNode(child);
      }
    }
    if (shell) this.sync(false);
    else if (
      this.restoreState &&
      [...posts].some(
        (post) => (post.id || post.getAttribute('post-id'))?.replace(/^t3_/, '') === this.restoreState!.postId
      )
    ) {
      this.restoreState.tryNow();
    }
    if (tabs) this.syncSearchTabGroup(env.Model.parseVisualUrl(location.href));
    if (header && !globalThis.RTVisualLens) this.syncHeaderTriggers();
    if (this.postMenuEnabled && (posts.size || sheet)) this.syncPostMenus(posts);
    if (this.mediaLensEnabled && posts.size) this.syncMediaLenses(posts);
    if (wholeFeed || nativeFeed) this.syncNativeMediaViewer(wholeFeed ? undefined : tiles);
  },

  schedule(this: VisualSearchController, urgent = true) {
    if (this.dead || !this.enabled) return;
    if (this.queued && !(urgent && this.queuedFrame)) return;
    if (this.queuedFrame) cancelAnimationFrame(this.queuedFrame);
    this.queued = true;
    const epoch = ++this.scheduleEpoch;
    const run = () => {
      if (epoch !== this.scheduleEpoch) return;
      this.queued = false;
      this.queuedFrame = 0;
      if (!this.dead && this.enabled) this.sync();
    };
    if (
      !urgent &&
      (globalThis.requestAnimationFrame as typeof requestAnimationFrame | undefined) &&
      document.visibilityState !== 'hidden'
    ) {
      this.queuedFrame = requestAnimationFrame(run);
    } else {
      this.queuedFrame = 0;
      queueMicrotask(run);
    }
  },

  cancelRestore(this: VisualSearchController) {
    this.restoreToken++;
    clearTimeout(this.restoreTimer);
    this.restoreTimer = 0;
    const prev = this.restoreState;
    this.restoreState = null;
    try {
      prev?.releasePrepared?.();
    } catch {}
  },

  markLeavingToVisual(this: VisualSearchController) {
    this.leavingToVisual = urlKey();
    clearTimeout(this.leavingTimer);
    this.leavingTimer = setTimeout(() => {
      this.leavingToVisual = '';
      this.leavingTimer = 0;
    }, 5000);
  },

  handleRoute(this: VisualSearchController, event?: RouteEvent) {
    if (this.dead || !this.enabled || this.dispatchingRoute) return;
    const curUrl = location.href;
    const curKey = urlKey(curUrl);
    const prevUrl = this.lastUrl;
    const prevKey = urlKey(prevUrl);
    // Reddit's router calls navigation.updateCurrentEntry() right before pushing a new route
    // (navigationType: null or 'replace' with the same URL). That is departure bookkeeping, not a Back return.
    if (
      event?.type === 'currententrychange' &&
      event.navigationType !== 'traverse' &&
      event.navigationType !== 'push' &&
      sameReturnUrl(curKey, prevKey)
    ) {
      this.lastUrl = curUrl;
      return;
    }
    if (event?.navigationType === 'replace' && curKey === this.activeKey) {
      this.lastUrl = curUrl;
      return;
    }
    const parsed = env.Model.parseVisualUrl(curUrl);
    const prevParsed = prevUrl ? env.Model.parseVisualUrl(prevUrl) : null;
    const main = document.querySelector('main');
    this.lastUrl = curUrl;
    const departing = Boolean(this.leavingToVisual && sameReturnUrl(this.leavingToVisual, curKey));
    let isReturn = false;
    if (parsed?.active) {
      this.leavingToVisual = '';
      clearTimeout(this.leavingTimer);
      this.leavingTimer = 0;
      this.cancelRestore();
      document.documentElement?.setAttribute('data-rt-visual-active', '');
      const isPostMain = Boolean(main?.querySelector?.('shreddit-post[view-context="CommentsPage"]'));
      const cameFromNonSearch = Boolean(prevUrl && !env.Model.searchScopeFromUrl(prevUrl));
      if (
        (event?.type === 'popstate' || event?.navigationType === 'traverse') &&
        (isPostMain || cameFromNonSearch)
      ) {
        if (main && !main.contains(this.host) && this.waitingForReplacedMain !== main) {
          this.waitingForReplacedMain = main;
          clearTimeout(this.waitingTimer);
          this.waitingTimer = setTimeout(() => {
            if (this.waitingForReplacedMain === main) {
              this.waitingForReplacedMain = null;
              this.waitingTimer = 0;
              this.schedule(true);
            }
          }, 3000);
        }
      }
    } else {
      if (!departing) {
        this.leavingToVisual = '';
        clearTimeout(this.leavingTimer);
        this.leavingTimer = 0;
      }
      isReturn =
        !departing &&
        (event?.type === 'popstate' ||
          event?.navigationType === 'traverse' ||
          Boolean(prevParsed?.active) ||
          Boolean(this.host?.isConnected));
      if (!isReturn && !departing && !prevParsed?.active && !sameReturnUrl(curKey, prevKey)) {
        const saved = savedPlayer();
        if (saved && !sameReturnUrl(saved.url, curKey)) {
          try {
            sessionStorage.removeItem(PLAYER_KEY);
          } catch {}
        }
      }
      if (this.holdingOutgoing) this.finishProgress();
      this.waitingForReplacedMain = null;
      this.holdingOutgoing = false;
      clearTimeout(this.waitingTimer);
      this.waitingTimer = 0;
    }
    if (this.pendingUpload && curKey !== this.pendingUpload) this.cancelSearch();
    // Sync before restoring so leaving Visual Search marks this.outgoing before restorePlayer inspects the DOM.
    this.sync();
    if (isReturn) this.restorePlayer();
    else if (!sameReturnUrl(curKey, prevKey)) this.cancelRestore();
  },

  // Main synchronization pass: handles departures, Back returns, search tabs, header camera trigger, and post menus.
  sync(this: VisualSearchController, scanEntries = true) {
    if (this.dead || !this.enabled) return;
    const parsed = env.Model.parseVisualUrl(location.href);
    const activeVisual = Boolean(parsed?.active);
    if (activeVisual && this.leavingToVisual) {
      this.leavingToVisual = '';
      clearTimeout(this.leavingTimer);
      this.leavingTimer = 0;
    }
    const main = document.querySelector('main');
    if (this.lightbox && this.lightbox.route !== urlKey()) this.closeLightbox({ restoreFocus: false });

    // Track the latest native URL rendered inside <main> so Visual <-> Media fast swap knows if hidden native Media matches.
    if (main && main !== this.mountedMain && !activeVisual) {
      this.baseNativeUrl = urlKey(location.href);
    }

    // Track leaving Visual without a click inside host (e.g., browser Back/Forward from Visual to Media/Posts/Home).
    // Returning to baseNativeUrl (same <main> with hidden native Media) unmounts right away; real <main> transitions hold until swapped.
    if (!activeVisual && !this.outgoing && this.host?.isConnected && this.mountedMain?.isConnected) {
      if (urlKey(location.href) === this.baseNativeUrl) {
        this.cancelSearch();
        this.savePark();
        this.unmountVisualHost();
      } else {
        this.startDeparture();
      }
    }

    // 1. Outgoing Visual View: user clicked a result tile or switched to another search tab while <main> hasn't swapped yet.
    if (this.outgoing) {
      if (activeVisual) {
        this.releaseOutgoing({ keepHost: true });
      } else {
        const sameMain = this.outgoing.main && this.outgoing.main.isConnected;
        const postArrivedInsideSameMain =
          sameMain && Boolean(this.outgoing.main.querySelector('shreddit-post[view-context="CommentsPage"]'));
        if (!sameMain || postArrivedInsideSameMain) {
          this.releaseOutgoing({ keepHost: false });
          if (this.pendingPostScrollReset && !this.userScrolledRecently) {
            this.scrollOpenedPostToTop();
          }
        } else {
          // Still transitioning inside Reddit's outgoing <main>: keep our grid mounted and native content suppressed!
          document.documentElement?.setAttribute('data-rt-visual-active', '');
          document.documentElement?.setAttribute('data-rt-visual-ready', '');
          return;
        }
      }
    }

    // Opened from a page that isn't search results: Reddit changes the address first and keeps that page on screen while
    // it fetches (F1). Mounting there would hide its feed, shorten the document and so move the page's scroll, which
    // Reddit then remembers for Back. Reddit's own page stays until the new one is there.
    if (activeVisual) this.holdForOutgoingPage(main);
    else {
      this.nativeMain = main ? new WeakRef(main) : null;
      this.nativeUrl = location.href;
    }

    // If returning via Back to Visual while the outgoing page's <main> hasn't swapped out yet, hold off mounting until search DOM or a new <main> arrives.
    if (
      activeVisual &&
      main &&
      main === this.waitingForReplacedMain &&
      main.isConnected &&
      !main.querySelector(SEARCH_DOM)
    ) {
      if (!this.holdingOutgoing) document.documentElement?.setAttribute('data-rt-visual-active', '');
      return;
    }
    if (this.waitingForReplacedMain) {
      this.waitingForReplacedMain = null;
      this.holdingOutgoing = false;
      clearTimeout(this.waitingTimer);
      this.waitingTimer = 0;
    }

    // 2. Active Visual Search route inside <main>
    if (activeVisual) {
      this.ensureActiveVisual(parsed!, main);
    } else {
      this.unmountVisualHost();
      if (document.documentElement?.hasAttribute('data-rt-visual-active')) {
        document.documentElement.removeAttribute('data-rt-visual-active');
        document.documentElement.removeAttribute('data-rt-visual-ready');
        this.notifyOtherModules();
      }
      if (this.restoreState) this.restoreState.tryNow();
    }

    // 3. Route chrome. Native mutations reconcile post entries as the new cards arrive.
    if (scanEntries) {
      this.syncSearchTabGroup(parsed);
      this.syncHeaderTriggers();
      if (!this.onRecords) this.syncPostEntries();
      this.syncNativeMediaViewer();
    }
  },

  holdForOutgoingPage(this: VisualSearchController, main: HTMLElement | null) {
    const native = this.nativeMain?.deref();
    if (!main || main !== native || this.waitingForReplacedMain === main || this.mountedMain === main) return;
    this.nativeMain = null; // Once per visit.
    if (env.Model.searchScopeFromUrl(this.nativeUrl) || main.querySelector(SEARCH_DOM)) return;
    this.waitingForReplacedMain = main;
    this.holdingOutgoing = true;
    document.documentElement?.removeAttribute('data-rt-visual-active');
    this.startProgress();
    clearTimeout(this.waitingTimer);
    this.waitingTimer = setTimeout(() => {
      if (this.waitingForReplacedMain !== main) return;
      this.waitingForReplacedMain = null;
      this.holdingOutgoing = false;
      this.waitingTimer = 0;
      this.schedule(true);
    }, OUTGOING_HOLD_MS);
  },

  notifyOtherModules(this: VisualSearchController) {
    this.dispatchingRoute = true;
    try {
      document.dispatchEvent(new Event('reddit:route'));
    } catch {
    } finally {
      this.dispatchingRoute = false;
    }
  },

  handleVisibility(this: VisualSearchController) {
    if (document.visibilityState === 'hidden') {
      this.stopVideoPreview();
      this.stopPolling();
    } else if (
      this.state?.status === 'embedding' &&
      this.state.pollHash &&
      this.host?.isConnected &&
      env.Model.parseVisualUrl(location.href)?.active
    ) {
      this.runPollStep(this.gen);
    }
  },

  syncStyles(this: VisualSearchController, active?: boolean) {
    const on = Boolean(active);
    if (on) {
      const css = globalThis.RTVisualSearchStyles || '';
      if (!css || this.stylesAdopted) return;
      this.stylesAdopted = true;
      adoptCss(document, STYLE_ID, css);
      adoptCss(document, BOOT_STYLE_ID, '');
      return;
    }
    if (this.stylesAdopted) {
      this.stylesAdopted = false;
      adoptCss(document, STYLE_ID, '');
    }
    adoptCss(document, BOOT_STYLE_ID, '');
  }
};
