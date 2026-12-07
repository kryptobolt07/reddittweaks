/* Viewed-posts History recorder (docs/viewed-history-spec.md). When the History limit is above Reddit's own 20, the
   post you open (the card whose ID is the post in the address bar) is sent to the worker once per visit, for the
   account signed in to this tab. Reddit's 20 records nothing, except NSFW posts while those are kept (Reddit's own list leaves
   them out). */
import { watchDocumentChildren } from '../core/document-observer';

type HistorySettings = Partial<RTSettings> | null;

interface RecordViewedPost {
  action: 'record';
  owner: string;
  item: {
    fullname: string;
    id: string;
    title: string;
    subreddit: string;
    author: string;
    permalink: string;
    created: number;
    postType: string;
    score?: number;
    comments?: number;
    over18: boolean;
    spoiler: boolean;
  };
}

interface RecorderOptions {
  readSettings?: () => Promise<HistorySettings>;
  send?: (request: RecordViewedPost) => Promise<{ ok?: boolean; recorded?: boolean } | undefined>;
  observe?: boolean;
  doc?: Document;
  retryMs?: number;
}

interface HistorySettingsMessage {
  scope?: string;
  action?: string;
  settings?: HistorySettings;
}

(() => {
  'use strict';
  if ((globalThis as ViewedHistoryGlobal).RTViewedHistory) return;
  const M = globalThis.RTPostModel;
  const postId = (path = location.pathname) =>
    path.match(/^\/(?:r|user)\/[\w-]+\/comments\/([a-z0-9]{1,10})(?:\/|$)/i)?.[1]?.toLowerCase() || null;
  // Content scripts can't read extension storage; normalized settings come from the worker, which also pushes changes.
  const settingsRead = async (): Promise<HistorySettings> => {
    const response: RTSettingsResponse | undefined = await (globalThis.RTCore?.settings.getResponse() ||
      chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
    return response?.ok ? response.settings : {};
  };
  const number = (value: string | null) => {
    const n = Number(value);
    return value != null && value !== '' && Number.isFinite(n) ? n : undefined;
  };
  class Recorder {
    declare doc: Document;
    declare send: NonNullable<RecorderOptions['send']>;
    declare limit: RTHistoryLimit;
    declare path: string | null;
    declare done: boolean;
    declare timer: ReturnType<typeof setTimeout> | null;
    declare active: boolean;
    declare settingsRevision: number;
    declare retryMs: number;
    declare schedule: () => void;
    declare observePost?: boolean;
    declare identityObserver?: MutationObserver;
    declare beforeNavigate?: (event: MouseEvent) => void;
    declare unsubscribeRoute?: () => void;
    declare onSettings?: (message: HistorySettingsMessage, sender: RTMessageSender) => void;
    declare ready: Promise<void>;
    declare nsfw?: boolean;
    declare recent?: boolean;
    declare visit?: string | null;
    declare pending?: { visit: string } | null;
    declare identityApp?: Element | null;
    declare observing?: boolean;
    declare stopWatching?: () => void;
    declare attempts: number;

    constructor({
      readSettings = settingsRead,
      send = (message) => chrome.runtime.sendMessage({ scope: 'rt-viewed', ...message }),
      observe = true,
      doc = document,
      retryMs = 5000
    }: RecorderOptions = {}) {
      this.doc = doc;
      this.send = send;
      this.limit = 20;
      this.path = null;
      this.done = false;
      this.timer = null;
      this.active = false;
      this.settingsRevision = 0;
      this.retryMs = retryMs;
      this.schedule = () => {
        if (this.timer || !this.active || (!postId() && this.path === location.pathname)) return;
        this.timer = setTimeout(() => {
          this.timer = null;
          this.scan();
        }, 0);
      };
      if (observe) {
        this.observePost = true;
        this.identityObserver = new MutationObserver(this.schedule);
        this.beforeNavigate = (event) => {
          if (event.composedPath().some((node) => (node as Element | null)?.matches?.('a[href]')))
            this.scan();
        };
        doc.addEventListener('click', this.beforeNavigate, true);
        for (const name of ['popstate', 'pageshow']) window.addEventListener(name, this.schedule);
        doc.addEventListener('reddit:route', this.schedule);
        this.unsubscribeRoute = globalThis.RTCore?.routes.subscribe(this.schedule);
        this.onSettings = (message, sender) => {
          if (
            message?.scope === 'rt-posts' &&
            message.action === 'settings-changed' &&
            sender?.id === chrome.runtime.id
          )
            this.configure(message.settings);
        };
        chrome.runtime.onMessage?.addListener(this.onSettings);
      }
      const revision = this.settingsRevision;
      this.ready = readSettings().then(
        (settings) => {
          if (revision === this.settingsRevision) this.configure(settings);
        },
        () => {
          if (revision === this.settingsRevision) this.configure({});
        }
      );
    }
    configure(settings?: HistorySettings) {
      const normalized = M.normalizeSettings(settings),
        active = normalized.postDiscovery && (normalized.historyLimit !== 20 || normalized.historyNsfw);
      this.settingsRevision++;
      this.limit = normalized.historyLimit;
      this.nsfw = normalized.historyNsfw;
      this.recent = normalized.historyNsfw && normalized.historyNsfwRecent;
      if (!active || !this.active) {
        this.visit = null;
        this.done = false;
        this.pending = null;
        clearTimeout(this.timer!);
        this.timer = null;
      }
      this.active = active;
      if (active) this.schedule();
      else this.watch(false);
    }
    watch(active: boolean, app: Element | null = null) {
      if (this.identityApp !== app) {
        this.identityObserver?.disconnect();
        this.identityApp = app;
        if (app)
          this.identityObserver?.observe(app, {
            attributes: true,
            attributeFilter: ['logged-in-user-id', 'user-logged-in']
          });
      }
      if (this.observing === active) return;
      this.observing = active;
      if (active && this.observePost) {
        this.stopWatching ||= watchDocumentChildren(
          this.schedule,
          ['id', 'created-timestamp', 'post-title', 'permalink'],
          this.doc
        );
      } else {
        this.stopWatching?.();
        this.stopWatching = undefined;
      }
    }
    async scan() {
      if (!this.active) return;
      const path = location.pathname;
      if (path !== this.path) {
        this.path = path;
        this.visit = null;
        this.done = false;
        this.pending = null;
      }
      const id = postId(path);
      if (!id) {
        this.watch(false);
        return;
      }
      const app = this.doc.querySelector('shreddit-app');
      this.watch(!this.done, app);
      const card = this.doc.querySelector('shreddit-post[id="t3_' + id + '" i]');
      if (!card) return;
      // Post pages carry Reddit's logged-in account ID but no username; views are kept per account ID.
      const owner = globalThis.RTRuntime.accountFromApp(app);
      if (!owner) return;
      const visit = owner + '|' + path;
      if (visit !== this.visit) {
        this.visit = visit;
        this.path = path;
        this.done = false;
        this.pending = null;
        this.attempts = 0;
      }
      if (this.done || this.pending || this.attempts >= 3) return;
      this.watch(true, app);
      const created = Date.parse(card.getAttribute('created-timestamp') || '') / 1000;
      if (!Number.isFinite(created) || created <= 0) return;
      const item = {
        fullname: 't3_' + id,
        id,
        title: card.getAttribute('post-title') || '',
        subreddit: card.getAttribute('subreddit-name') || '',
        author: card.getAttribute('author') || '',
        permalink: card.getAttribute('permalink') || path,
        created: Math.floor(created),
        postType: card.getAttribute('post-type') || '',
        score: number(card.getAttribute('score')),
        comments: number(card.getAttribute('comment-count')),
        over18: ['nsfw', 'is-nsfw', 'over-18'].some(
          (name) => card.hasAttribute(name) && !['false', '0'].includes(card.getAttribute(name)!)
        ),
        spoiler: card.hasAttribute('spoiler')
      };
      // For Recent Posts the order of the other posts is needed too: the worker keeps only their times, for this session.
      if (item.over18 ? !this.nsfw : this.limit === 20 && !this.recent) {
        this.watch(false, app);
        return;
      }
      const pending = { visit };
      this.pending = pending;
      this.attempts++;
      try {
        const result = await this.send({ action: 'record', owner, item });
        if (this.pending === pending) this.done = result?.ok === true && result.recorded !== false;
      } catch {
      } finally {
        if (this.pending === pending) {
          this.pending = null;
          if (this.done || this.attempts >= 3) this.watch(false, app);
          if (!this.done && this.active && this.attempts < 3) {
            clearTimeout(this.timer!);
            this.timer = setTimeout(() => {
              this.timer = null;
              this.scan();
            }, this.retryMs);
          }
        }
      }
    }
    destroy() {
      this.active = false;
      this.pending = null;
      clearTimeout(this.timer!);
      this.watch(false);
      this.unsubscribeRoute?.();
      for (const name of ['popstate', 'pageshow']) window.removeEventListener(name, this.schedule);
      this.doc.removeEventListener('reddit:route', this.schedule);
      if (this.beforeNavigate) this.doc.removeEventListener('click', this.beforeNavigate, true);
      if (this.onSettings) chrome.runtime.onMessage?.removeListener!(this.onSettings);
    }
  }
  type ViewedHistoryGlobal = typeof globalThis & {
    RTViewedHistory?: Readonly<{ Recorder: typeof Recorder; postId: typeof postId }>;
  };
  (globalThis as ViewedHistoryGlobal).RTViewedHistory = Object.freeze({ Recorder, postId });
  if (window.top === window && globalThis.chrome?.runtime?.id) new Recorder();
})();
