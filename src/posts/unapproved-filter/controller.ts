import { watchDocumentChildren } from '../../core/document-observer';
import type { loaderMethods } from './loader';
import type { renderMethods, viewMethods } from './view';
import { env } from './env';
import type {
  Settings,
  FilterState,
  StatusListener,
  RedditResult,
  RedditRead,
  ArchiveRequest,
  ArchiveResult,
  ArchiveRead,
  StatusEntry,
  ApprovalView,
  SettingsMessage,
  FilterOptions
} from './types';
import { STATUS_TTL, MAX_STATUS, MENU_ATTR } from './constants';
import { feedRoute, requested, setParam } from './routing';

type LoaderMethods = typeof loaderMethods;
type ViewMethods = typeof viewMethods;
type RenderMethods = typeof renderMethods;
export interface UnapprovedFilter extends LoaderMethods, ViewMethods, RenderMethods {}

export async function defaultSettings(): Promise<Settings | null> {
  const response = await (globalThis.RTCore?.settings.getResponse() ||
    chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
  if (!response?.ok) throw Error('Settings unavailable.');
  return response.settings;
}
// The worker's archive path (post-broker.js archive-search): its slot, cooldown, backoff and opt-in check apply.
export async function defaultArchive(message: ArchiveRequest): Promise<ArchiveResult | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      chrome.runtime.sendMessage({ scope: 'rt-posts', ...message, pageUrl: location.href }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Arctic Shift took too long. Try again.')), 16000);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export const defaultReddit: RedditRead = (...args) => {
  const read = globalThis.RTPostDiscovery?.redditRead;
  if (!read) return Promise.reject(Error('Reddit Tweaks is still starting. Try again.'));
  // These moderation actions return queue entries rather than discovery status evidence.
  return read(...args) as unknown as Promise<RedditResult>;
};
export class UnapprovedFilter {
  declare reddit: RedditRead;
  declare readSettings: NonNullable<FilterOptions['readSettings']>;
  declare archive: ArchiveRead;
  declare now: () => number;
  declare status: Map<string, StatusEntry>;
  declare enabled: boolean;
  declare archiveOn: boolean;
  declare menu: boolean;
  declare listeners: Set<StatusListener>;
  declare snapshot: string;
  declare dead: boolean;
  declare view: ApprovalView | null;
  declare button: HTMLButtonElement | null;
  declare generation: number;
  declare observeEnabled: boolean;
  declare onRoute: () => void;
  declare onRecords?: (records: MutationRecord[]) => void;
  declare queued?: boolean;
  declare stopWatching?: () => void;
  declare identityObserver?: MutationObserver;
  declare observedApp?: Element | null;
  declare settingsRetry?: ReturnType<typeof setTimeout>;
  declare owner?: string;
  declare onSettings?: (changes: Record<string, RTStorageChange>, area: string) => void;
  declare onSettingsMessage?: (message: SettingsMessage) => void;
  declare ready: Promise<void>;
  declare unsubSettings?: () => void;

  constructor({
    reddit = defaultReddit,
    archive = defaultArchive,
    readSettings = defaultSettings,
    observe = true,
    menu = false,
    now = () => Date.now()
  }: FilterOptions = {}) {
    // The page bridge answers "deferred" while it is busy; wait and ask again (bounded).
    this.reddit = async (args) => {
      for (let attempt = 0; ; attempt++) {
        const result = await reddit(args);
        if (!result?.deferred || attempt >= 20) return result;
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(2000, Number(result.retryAfterMs) || 250))
        );
      }
    };
    this.readSettings = readSettings;
    this.archive = archive;
    this.now = now;
    this.status = new Map();
    this.enabled = false;
    this.archiveOn = false;
    this.menu = Boolean(menu);
    this.listeners = new Set();
    this.snapshot = '';
    this.dead = false;
    this.view = null;
    this.button = null;
    this.generation = 0;
    this.observeEnabled = Boolean(observe);
    env.primary = this;
    this.onRoute = () => this.sync();
    const useCoreSettings = readSettings === defaultSettings && Boolean(globalThis.RTCore?.settings);
    if (observe) {
      this.onRecords = (records) => {
        if (globalThis.RTPostMenuDOM?.onlyMenuChanges(records)) return;
        if (!this.queued) {
          this.queued = true;
          queueMicrotask(() => {
            this.queued = false;
            this.sync();
          });
        }
      };
      addEventListener('popstate', this.onRoute);
      document.addEventListener('reddit:route', this.onRoute);
      window.navigation?.addEventListener?.('currententrychange', this.onRoute);
      if (!useCoreSettings) {
        this.onSettings = (changes, area) => {
          if (area === 'local' && changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY]?.newValue)
            this.applySettings(changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY].newValue);
        };
        this.onSettingsMessage = (message) => {
          if (message?.scope === 'rt-posts' && message.action === 'settings-changed' && message.settings)
            this.applySettings(message.settings);
        };
        try {
          chrome.storage?.onChanged?.addListener(this.onSettings);
        } catch {}
        try {
          chrome.runtime?.onMessage?.addListener(this.onSettingsMessage);
        } catch {}
      }
    }
    if (useCoreSettings) {
      let resolveReady: (() => void) | undefined;
      this.ready = new Promise<void>((resolve) => {
        resolveReady = resolve;
      });
      this.unsubSettings = globalThis.RTCore.settings.subscribe((raw, meta) => {
        if (this.dead) return;
        if (raw) this.applySettings(raw);
        else if (!meta?.sync) {
          this.applySettings({});
        }
        if (!meta?.sync || meta.source === 'worker' || meta.source === 'cache') resolveReady?.();
      });
    } else this.ready = this.loadSettings();
  }
  applySettings(raw: Settings | null) {
    if (this.dead) return;
    const settings = env.M.normalizeSettings(raw);
    this.enabled = Boolean(settings.modUnapprovedFilter);
    this.archiveOn = settings.archiveDiscovery === true;
    this.sync();
  }
  updateObserver(active: boolean, app: Element | null = null) {
    if (!this.onRecords) return;
    if (!active) {
      this.stopWatching?.();
      this.stopWatching = undefined;
      this.identityObserver?.disconnect();
      this.identityObserver = undefined;
      this.observedApp = null;
      return;
    }
    this.stopWatching ||= watchDocumentChildren(this.onRecords);
    if (this.observedApp === app) return;
    this.identityObserver?.disconnect();
    this.observedApp = app;
    if (app) {
      this.identityObserver ||= new MutationObserver(this.onRecords);
      this.identityObserver.observe(app, {
        attributes: true,
        attributeFilter: ['user-logged-in', 'logged-in-user-id']
      });
    }
  }
  // A failed settings read keeps the default and retries with backoff, instead of disabling the filter for the page.
  async loadSettings(attempt = 0) {
    clearTimeout(this.settingsRetry);
    let settings: RTSettings | null = null;
    try {
      settings = env.M.normalizeSettings(await this.readSettings());
    } catch {}
    if (this.dead) return;
    if (settings) {
      this.enabled = Boolean(settings.modUnapprovedFilter);
      this.archiveOn = settings.archiveDiscovery === true;
    } else {
      const fallback = env.M.normalizeSettings({});
      this.enabled = fallback.modUnapprovedFilter;
      this.archiveOn = fallback.archiveDiscovery;
      if (attempt < 6)
        this.settingsRetry = setTimeout(
          () => this.loadSettings(attempt + 1),
          Math.min(30000, 1000 * 2 ** attempt)
        );
    }
    this.sync();
  }
  destroy() {
    this.dead = true;
    clearTimeout(this.settingsRetry);
    this.updateObserver(false);
    this.unsubSettings?.();
    removeEventListener('popstate', this.onRoute);
    document.removeEventListener('reddit:route', this.onRoute);
    window.navigation?.removeEventListener?.('currententrychange', this.onRoute);
    try {
      chrome.storage?.onChanged?.removeListener!(this.onSettings!);
    } catch {}
    try {
      chrome.runtime?.onMessage?.removeListener!(this.onSettingsMessage!);
    } catch {}
    this.unmount();
    this.removeButton();
    this.status.clear();
    this.listeners.clear();
    if (env.primary === this) env.primary = null;
  }
  syncOwner(app = document.querySelector('shreddit-app')) {
    const owner =
      (app?.getAttribute('logged-in-user-id') || '') + '|' + (app?.getAttribute('user-logged-in') || '');
    if (owner === this.owner) return;
    this.owner = owner;
    this.status.clear();
    this.unmount();
    this.removeButton();
  }
  // Moderator answer per community for the current account (B1), at most 10 minutes; a failed check is asked
  // again after 30 s. Returns the entry; entry.done settles once the answer is in.
  check(name: string) {
    const key = name.toLowerCase(),
      saved = this.status.get(key);
    if (saved && (saved.pending || Date.now() - saved.at < STATUS_TTL)) {
      this.status.delete(key);
      this.status.set(key, saved);
      return saved;
    }
    for (const [sub, entry] of this.status)
      if (!entry.pending && Date.now() - entry.at >= STATUS_TTL) this.status.delete(sub);
    const entry: StatusEntry = {
      pending: true,
      at: Date.now(),
      moderator: false,
      signedIn: null,
      failed: false
    };
    this.status.set(key, entry);
    while (this.status.size > MAX_STATUS) this.status.delete(this.status.keys().next().value!);
    entry.done = this.reddit({ action: 'mod-status', subreddit: name })
      .then((result) => {
        if (result?.ok === false || result?.deferred)
          throw Error(result.error || 'Moderator check unavailable.');
        entry.moderator = result?.moderator === true;
        entry.signedIn = typeof result?.signedIn === 'boolean' ? result.signedIn : null;
      })
      .catch(() => {
        entry.moderator = false;
        entry.failed = true;
      })
      .finally(() => {
        entry.pending = false;
        entry.at = Date.now() - (entry.failed ? STATUS_TTL - 30000 : 0);
        if (!this.dead && this.status.get(key) === entry) this.sync();
      });
    return entry;
  }
  moderator(name: string) {
    const entry = this.check(name);
    return entry.pending ? null : entry.moderator;
  }
  // Which list this community gets now: 'modqueue', 'archive', or null (pending, unavailable or failed check).
  source(name: string) {
    const entry = this.check(name);
    if (entry.pending || entry.failed) return null;
    if (entry.moderator) return 'modqueue';
    return entry.signedIn !== false && this.archiveOn ? 'archive' : null;
  }
  describe(entry: StatusEntry): RTUnapprovedState {
    if (entry.failed) return { available: false, source: null, reason: 'error' };
    if (entry.moderator) return { available: true, source: 'modqueue' };
    if (entry.signedIn === false) return { available: false, source: null, reason: 'signed-out' };
    return this.archiveOn
      ? { available: true, source: 'archive' }
      : { available: false, source: 'archive', reason: 'archive-off' };
  }
  // Public (B7): what the feed menu can offer in the current community.
  async availability(subreddit?: string): Promise<RTUnapprovedState> {
    await this.ready;
    this.syncOwner();
    const name = feedRoute();
    if (this.dead || !this.enabled) return { available: false, source: null, reason: 'disabled' };
    if (!name || (subreddit != null && String(subreddit).toLowerCase() !== name.toLowerCase()))
      return { available: false, source: null, reason: 'not-community' };
    const entry = this.check(name);
    await entry.done;
    this.syncOwner();
    if (this.dead || !this.enabled) return { available: false, source: null, reason: 'disabled' };
    if (this.status.get(name.toLowerCase()) !== entry || feedRoute()?.toLowerCase() !== name.toLowerCase())
      return { available: false, source: null, reason: 'error' };
    return this.describe(entry);
  }
  active() {
    return requested();
  }
  // Public: turn the filtered view on or off in the current community. One replaceState (F3); resolves to the new state.
  async setActive(on: boolean) {
    if (this.dead) return false;
    if (on) {
      const state = await this.availability();
      if (!state.available || this.dead) return requested();
    }
    setParam(Boolean(on));
    this.sync();
    if (on) this.view?.summary?.focus?.({ preventScroll: true });
    return requested();
  }
  useMenu(on = true) {
    this.menu = Boolean(on);
    this.sync();
  }
  menuActive() {
    return this.menu || document.documentElement.hasAttribute(MENU_ATTR);
  }
  onChange(fn: StatusListener) {
    if (typeof fn !== 'function') return () => {};
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  // Tells subscribers once per real change of {subreddit, active, available, source, reason, pending}.
  emit(name: string | null) {
    let state: FilterState = {
      subreddit: name || null,
      active: Boolean(name) && requested(),
      available: false,
      source: null
    };
    if (name && this.enabled) {
      const entry = this.check(name);
      state = entry.pending ? { ...state, pending: true } : { ...state, ...this.describe(entry) };
    } else if (!this.enabled) state.reason = 'disabled';
    else state.reason = 'not-community';
    const key = JSON.stringify(state);
    if (key === this.snapshot) return;
    this.snapshot = key;
    for (const fn of [...this.listeners])
      try {
        fn(state);
      } catch {}
  }
  sortControl() {
    return (
      [...document.querySelectorAll('shreddit-sort-dropdown')].find(
        (el) => !el.closest('shreddit-comment-tree,shreddit-post,[data-rt-unapproved]')
      ) || null
    );
  }
  sync() {
    if (this.dead) return;
    const app = document.querySelector('shreddit-app');
    this.syncOwner(app);
    const name = this.enabled ? feedRoute() : null;
    if (!name) {
      if (!this.enabled) this.status.clear();
      this.updateObserver(false);
      this.unmount();
      this.removeButton();
      this.emit(null);
      return;
    }
    if (this.view && this.view.name.toLowerCase() !== name.toLowerCase()) this.unmount();
    const source = this.source(name);
    const active = requested();
    const menuOn = this.menuActive();
    // Only observe subreddit DOM mutations when maintaining the standalone button or the mounted unapproved list.
    this.updateObserver(Boolean(active || (source === 'modqueue' && !menuOn)), app);
    // The standalone button is for moderators only, and only while no feed menu offers the filter (B2).
    if (source === 'modqueue' && !menuOn) this.ensureButton(name);
    else this.removeButton();
    if (source && active) this.mount(name, source);
    else this.unmount();
    this.emit(name);
  }
}
