import { watchDocumentChildren } from '../../core/document-observer';
import { installMethods } from '../../core/install-methods';
import { commentMethods } from './comments';
import { env } from './env';
import { feedAuthorMethods } from './feed-authors';
import {
  authorGone,
  make,
  pendingAuthor,
  postIdOf,
  readSettings,
  send,
  signedIn,
  unmarkAuthor
} from './helpers';
import { postMethods } from './posts';
import type {
  ArchiveRead,
  AuthorRecord,
  CommentPatch,
  FeedAuthors,
  PostState,
  RedditRead,
  RedditReply,
  RestoreOptions,
  RestoreStatus,
  Settings,
  SettingsMessage,
  Timer
} from './types';

type CommentMethods = typeof commentMethods;
type PostMethods = typeof postMethods;
type FeedAuthorMethods = typeof feedAuthorMethods;

export interface ThreadRestore extends CommentMethods, PostMethods, FeedAuthorMethods {}

export class ThreadRestore {
  declare reddit: RedditRead;
  declare avatars: Map<string, string | Promise<string>>;
  declare sharePatches: RTWeakElementMap<Element, [string, string | null][]>;
  declare shareComments: WeakSet<Element>;
  declare retryAt: number;
  declare archive: ArchiveRead;
  declare retryMs: number;
  declare settings: RTSettings | null;
  declare postId: string;
  declare patches: RTWeakElementMap<Element, CommentPatch>;
  declare requested: Set<string>;
  declare queue: Set<string>;
  declare attempts: Map<string, number>;
  declare timer: Timer | null;
  declare pendingMs: number;
  declare records: Map<string, AuthorRecord>;
  declare done: Set<string>;
  declare shown: Set<string>;
  declare holdTimers: Set<Timer>;
  declare timed: WeakSet<Element>;
  declare checked: WeakSet<Element>;
  declare postAuthors: Map<string, string | null>;
  declare signedOutQueue: Set<string>;
  declare signedOutAsked: Set<string>;
  declare signedOutPending: Set<string>;
  declare observe: boolean;
  declare onRecords?: (records: MutationRecord[]) => void;
  declare onRoute?: () => void;
  declare unsubscribeRoute?: () => void;
  declare onMessage?: (message: SettingsMessage, sender: RTMessageSender) => void;
  declare ready: Promise<void>;
  declare postState?: PostState | null;
  declare observing?: boolean;
  declare stopDocumentObservation?: () => void;
  declare retryTimer?: Timer;
  declare signedOutFlushing?: boolean;
  declare flushing?: boolean;
  declare feedAuthors?: FeedAuthors | null;

  constructor({
    archive = send,
    reddit = (...args) =>
      globalThis.RTPostDiscovery?.redditRead?.(...args) as Promise<RedditReply> | undefined,
    settings = readSettings,
    observe = true,
    retryMs = 15000,
    pendingMs = 5000
  }: RestoreOptions = {}) {
    this.reddit = reddit;
    this.avatars = new Map();
    this.sharePatches = new env.M.WeakElementMap();
    this.shareComments = new WeakSet();
    this.retryAt = 0;
    this.archive = archive;
    this.retryMs = retryMs;
    this.settings = null;
    this.postId = '';
    this.patches = new env.M.WeakElementMap();
    this.requested = new Set();
    this.queue = new Set();
    this.attempts = new Map();
    this.timer = null;
    this.pendingMs = pendingMs;
    this.records = new Map();
    this.done = new Set();
    this.shown = new Set();
    this.holdTimers = new Set();
    this.timed = new WeakSet();
    this.checked = new WeakSet();
    this.postAuthors = new Map();
    this.signedOutQueue = new Set();
    this.signedOutAsked = new Set();
    this.signedOutPending = new Set();
    this.observe = observe;
    if (observe) {
      // Only added elements can bring new comments or a new post.
      this.onRecords = (records) => {
        const shares = new Set<Element>();
        for (const record of records) {
          const comment = (record.target as Element).closest?.('shreddit-comment');
          if (this.shareComments.has(comment!)) shares.add(comment!);
        }
        if (postIdOf() === this.postId)
          for (const comment of shares)
            this.restoreShare(comment, comment.getAttribute('thingid')!.toLowerCase());
        if (
          records.some(
            (r) =>
              (r.type === 'attributes' &&
                r.attributeName !== 'disabled' &&
                r.attributeName !== 'aria-disabled') ||
              (!this.ownsMutation(r) &&
                r.addedNodes.length &&
                [...r.addedNodes].some((node) => node.nodeType === 1))
          )
        )
          this.schedule();
      };
      this.onRoute = () => {
        this.syncObserver();
        this.schedule();
      };
      this.unsubscribeRoute = globalThis.RTCore?.routes?.subscribe(this.onRoute);
      if (!this.unsubscribeRoute) {
        window.addEventListener('popstate', this.onRoute);
        document.addEventListener('reddit:route', this.onRoute);
      }
      this.onMessage = (message, sender) => {
        if (
          message?.scope === 'rt-posts' &&
          message.action === 'settings-changed' &&
          sender?.id === chrome.runtime.id
        )
          this.setSettings(message.settings);
      };
      chrome.runtime.onMessage?.addListener(this.onMessage);
    }
    this.ready = Promise.resolve()
      .then(settings)
      .then(
        (value) => this.setSettings(value),
        () => this.setSettings(null)
      );
  }

  setSettings(value: Settings | null | undefined) {
    const signedOut = this.signedOutEnabled();
    this.settings = value ? env.M.normalizeSettings(value) : null;
    // Off while the archive stays on: what the signed-out view showed goes back, and the archive is asked afresh.
    if (signedOut && !this.signedOutEnabled() && this.active()) {
      this.restoreAll();
      this.requested.clear();
      this.attempts.clear();
      this.signedOutPending.clear();
      this.signedOutQueue.clear();
      this.signedOutAsked.clear();
      this.postState = null;
    }
    if (!this.active()) {
      this.restoreAll();
      this.requested.clear();
      this.queue.clear();
      this.postAuthors.clear();
      this.signedOutQueue.clear();
      this.signedOutAsked.clear();
    }
    this.syncObserver();
    this.syncRootFlag();
    this.scan();
  }

  syncObserver() {
    if (!this.observe) return;
    const active = Boolean(
      this.active() && (postIdOf() || (this.enabled() && env.M.filteredCommunity(new URL(location.href))))
    );
    if (active === this.observing) return;
    this.observing = active;
    if (active)
      this.stopDocumentObservation = watchDocumentChildren(this.onRecords!, [
        'author',
        'is-author-deleted',
        'user-logged-in',
        'logged-in-user-id',
        'data-rt-community-filtered',
        'disabled',
        'aria-disabled'
      ]);
    else {
      this.stopDocumentObservation?.();
      this.stopDocumentObservation = undefined;
      clearTimeout(this.timer!);
      this.timer = null;
    }
  }

  // Lets CSS show a skeleton (instead of Reddit's removal title) before scripts finish.
  syncRootFlag() {
    if (globalThis.RTProfileNoticeGuard?.setRestoreEnabled)
      RTProfileNoticeGuard!.setRestoreEnabled!(this.active());
    else document.documentElement.toggleAttribute('data-rt-restore', this.active() && Boolean(postIdOf()));
  }

  enabled() {
    const s = this.settings;
    return Boolean(s?.postDiscovery && s.archiveDiscovery && s.restoreDeletedContent);
  }

  // Accounts that blocked the reader: checked against Reddit's signed-out view, archive or not.
  signedOutEnabled() {
    const s = this.settings;
    return Boolean(s?.postDiscovery && s.blockedAuthors !== false) && env.M.signedOutReads() && signedIn();
  }

  active() {
    return this.enabled() || this.signedOutEnabled();
  }

  // Where a [deleted]-looking comment is asked first: Reddit's signed-out view, then the archive.
  want(id: string, status?: string) {
    if (status !== 'removed' && this.signedOutEnabled() && !this.signedOutAsked.has(id)) {
      this.signedOutQueue.add(id);
      return true;
    }
    if (this.enabled()) {
      this.queue.add(id);
      return true;
    }
    return false;
  }

  ownsMutation(record: MutationRecord) {
    return (
      [...record.addedNodes, ...record.removedNodes].every(
        (node) =>
          node.nodeType === 1 &&
          (node as Element).matches(
            '[data-rt-recovered-text],[data-rt-source],[data-rt-skeleton],[data-rt-archived-author]'
          )
      ) && record.addedNodes.length + record.removedNodes.length > 0
    );
  }

  schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.scan();
    }, 200);
  }

  scan() {
    const postId = postIdOf();
    if (postId !== this.postId) {
      clearTimeout(this.retryTimer);
      this.retryAt = 0;
      this.restoreAll();
      this.requested.clear();
      this.queue.clear();
      this.attempts.clear();
      this.signedOutQueue.clear();
      this.signedOutAsked.clear();
      this.signedOutPending.clear();
      this.postId = postId;
      this.postState = null;
      this.syncRootFlag();
    }
    if (!this.active()) return;
    if (!postId) return this.enabled() ? this.scanFeedAuthors() : undefined;
    this.restorePost();
    for (const comment of document.querySelectorAll('main shreddit-comment[thingid]')) {
      if (this.checked.has(comment)) continue;
      // Archived reader text is a snapshot, not current Reddit deletion evidence.
      if (comment.closest('[data-rt-ui="archive-thread-comment"],[data-rt-ui="archive-subreddit"]')) continue;
      const id = comment.getAttribute('thingid')!.toLowerCase(),
        post = comment.getAttribute('postid')?.toLowerCase();
      // Comments already examined (no notice) are not re-read on every change.
      if (!/^t1_[a-z0-9]{1,32}$/.test(id)) continue;
      if (post && post !== 't3_' + postId) {
        comment.setAttribute('data-rt-settled', '');
        continue;
      }
      const notice = this.noticeParagraph(comment),
        status = env.M.domStatus(comment, notice);
      if (status) {
        this.shareComments.add(comment);
        this.restoreShare(comment, id);
      }
      // Reddit can re-create an answered comment: restore it again from the kept record, with no new request.
      if (this.done.has(id)) {
        this.reapply(id, comment);
        this.settleNode(comment);
        continue;
      }
      // Asked of the signed-out view and not answered yet: the archive must not answer first.
      if (this.requested.has(id) || this.signedOutQueue.has(id) || this.signedOutPending.has(id)) {
        // Re-created by Reddit while its author is still being asked: the same skeleton, within the same limit.
        if (status === 'removed') {
          this.settleNode(comment);
          continue;
        }
        if (authorGone(comment) && !notice) {
          this.holdAuthor(comment, id);
          this.checked.add(comment);
        }
        continue;
      }
      // A moderator removal is already proven by Reddit. Keep its notice in
      // place and recover the text independently, without a signed-out check.
      if (status === 'removed') {
        this.want(id, status);
        this.settleNode(comment);
        continue;
      }
      // Skeleton instead of Reddit's notice while the archive is asked.
      if (!notice) {
        // A deleted account keeps its text but shows [deleted] as the author: ask for the author only (same
        // batched request). The text is already there, so only the author slot shows a skeleton.
        if (authorGone(comment)) {
          if (this.want(id)) this.holdAuthor(comment, id);
          this.checked.add(comment);
          continue;
        }
        comment.setAttribute('data-rt-settled', '');
        this.checked.add(comment);
        continue;
      }
      if (!this.want(id)) {
        comment.setAttribute('data-rt-settled', '');
        this.checked.add(comment);
        continue;
      }
      // Already waited the visible limit once: show Reddit's notice, keep trying quietly.
      if (this.shown.has(id)) {
        this.settleNode(comment);
        continue;
      }
      notice.dataset.rtNotice = 'true';
      notice.dataset.rtHold = '';
      comment.setAttribute('data-rt-pending', '');
      if (!env.M.ownElements(comment, '[data-rt-skeleton]').next().value) {
        const skeleton = globalThis.RTArchiveView?.skeleton({ lines: 2 });
        if (skeleton) notice.after(skeleton);
      }
      if (!this.timed.has(comment)) {
        this.timed.add(comment);
        this.later(() => {
          if (comment.hasAttribute('data-rt-pending') && !this.done.has(id)) {
            this.shown.add(id);
            this.settleNode(comment);
          }
        });
      }
    }
    this.flushSignedOut();
    return this.flush();
  }

  // Visible pending states last at most pendingMs; CSS has its own longer fail-safe.
  later(fn: () => void) {
    const timer = setTimeout(() => {
      this.holdTimers.delete(timer);
      fn();
    }, this.pendingMs);
    this.holdTimers.add(timer);
  }

  commentNode(id: string) {
    return [...document.querySelectorAll('main shreddit-comment[thingid]')].find(
      (node) => node.getAttribute('thingid')!.toLowerCase() === id
    );
  }

  commentNodes(ids: string[]) {
    const wanted = new Set(ids),
      found = new Map<string, Element[]>();
    for (const node of document.querySelectorAll('main shreddit-comment[thingid]')) {
      const id = node.getAttribute('thingid')!.toLowerCase();
      if (wanted.has(id)) {
        if (!found.has(id)) found.set(id, []);
        found.get(id)!.push(node);
      }
    }
    return found;
  }

  // The comment's own body paragraph showing Reddit's deletion notice.
  noticeParagraph(comment: Element) {
    return env.M.noticeParagraph(comment) as HTMLParagraphElement | null;
  }

  // Status cue: keyboard focusable, named for assistive tech, glyph or (if the glyph
  // is unavailable) a short text mark instead of an empty box.
  makeBadge(status: RestoreStatus, cls: string) {
    const badge = make('span', cls);
    badge.dataset.rtSource = 'true';
    badge.dataset.state = status;
    const icon = globalThis.RTPostDiscovery?.glyph?.(
      status === 'removed' ? 'removed' : status === 'blocked' ? 'hidden' : 'deleted'
    );
    if (icon) badge.append(icon);
    else {
      const mark = make('span', 'rt-badge-fallback', 'i');
      mark.setAttribute('aria-hidden', 'true');
      badge.append(mark);
    }
    return badge;
  }

  labelBadge(badge: HTMLElement, label: string) {
    badge.removeAttribute('data-rt-reserved');
    badge.removeAttribute('aria-hidden');
    badge.setAttribute('role', 'img');
    badge.tabIndex = 0;
    badge.setAttribute('aria-label', label);
    badge.title = label;
    return badge;
  }

  restoreAll() {
    this.clearFeedAuthors();
    clearTimeout(this.retryTimer);
    this.retryAt = 0;
    for (const timer of this.holdTimers) clearTimeout(timer);
    this.holdTimers.clear();
    this.timed = new WeakSet();
    this.checked = new WeakSet();
    this.records.clear();
    this.done.clear();
    this.shown.clear();
    for (const [node, attrs] of this.sharePatches) {
      for (const [name, value] of attrs)
        if (value === null) node.removeAttribute(name);
        else node.setAttribute(name, value);
    }
    this.sharePatches.clear();
    this.shareComments = new WeakSet();
    this.postState?.reserved?.remove();
    const post = this.postState?.patch;
    if (post) {
      for (const node of post.added) node.remove();
      if (post.title) post.title.node.replaceChildren(...post.title.original);
      if (post.author?.link.isConnected) post.author.link.replaceWith(post.author.label);
    }
    if (this.postState?.native) {
      this.postState.native.removeAttribute('data-rt-pending');
      this.postState.native.removeAttribute('data-rt-settled');
    }
    this.postState = null;
    for (const [body, patch] of this.patches) {
      if (!patch.authorOnly && (body.isConnected || patch.original.length))
        body.replaceChildren(...patch.original);
      patch.badge?.remove();
      if (patch.opened) patch.opened.open = false;
      if (patch.author?.trigger?.isConnected) patch.author.trigger.replaceWith(patch.author.link);
      if (patch.author?.link.isConnected) patch.author.link.replaceWith(patch.author.label);
      if (patch.author?.attribute)
        patch.author.attribute.comment.setAttribute('author', patch.author.attribute.value);
      if (patch.avatar) patch.avatar.slot.replaceChildren(...patch.avatar.original);
    }
    this.patches.clear();
    for (const node of document.querySelectorAll(
      'shreddit-comment[data-rt-pending],shreddit-comment[data-rt-settled]'
    )) {
      node.removeAttribute('data-rt-pending');
      node.removeAttribute('data-rt-settled');
    }
    for (const node of document.querySelectorAll('[data-rt-avatar-pending]'))
      node.removeAttribute('data-rt-avatar-pending');
    for (const node of document.querySelectorAll<HTMLElement>('[data-rt-notice]')) {
      delete node.dataset.rtNotice;
      node.removeAttribute('data-rt-hold');
    }
    for (const node of document.querySelectorAll('main [data-rt-skeleton]')) node.remove();
    for (const label of document.querySelectorAll('[' + pendingAuthor + ']')) unmarkAuthor(label);
  }

  destroy() {
    this.stopDocumentObservation?.();
    this.stopDocumentObservation = undefined;
    this.unsubscribeRoute?.();
    clearTimeout(this.timer!);
    clearTimeout(this.retryTimer);
    window.removeEventListener('popstate', this.onRoute!);
    document.removeEventListener('reddit:route', this.onRoute!);
    chrome.runtime.onMessage?.removeListener?.(this.onMessage!);
    this.restoreAll();
  }
}

installMethods(ThreadRestore, commentMethods, postMethods, feedAuthorMethods);
