import type { Controller } from './controller';
import { env } from './env';
import type { MuteWhere } from './types';
import {
  UNITS,
  contextSubredditFromPath,
  profileUserFromPath,
  postIdFromPath,
  permalinkCommentId,
  extractPostMeta,
  extractCommentMeta,
  extractProfileCommentMeta
} from './dom';

export const applicationMethods = {
  onRoute(this: Controller) {
    if (this.dead) return;
    const nextKey = (this.win.location?.pathname || '') + (this.win.location?.search || '');
    if (nextKey !== this.lastRouteKey) {
      this.lastRouteKey = nextKey;
      // Muted posts being shown stay on screen with the outgoing feed until Reddit replaces it.
      const outgoing = this.peekActive && this.peekBar?.isConnected ? this.peekBar : null;
      if (
        outgoing &&
        this.doc.querySelector('shreddit-feed [data-rt-muted="true"]') &&
        postIdFromPath(this.win.location?.pathname || '')
      )
        this.peekLeaving = this.doc.querySelector('shreddit-feed');
      else this.setPeek(false, { rescan: false });
      this.openPost = null;
      this.openPostBanner?.remove();
      this.openPostBanner = null;
      this.peekBar?.remove();
      this.peekBar = null;
      this.dismissedBanners.clear();
    }
    if (this.settings.contentMuting) this.scheduleScan();
  },

  onMutations(this: Controller, added: Element[] | undefined, removed: Element[] | undefined) {
    if (this.dead || !this.settings.contentMuting) return;
    if (this.peekLeaving && !this.peekLeaving.isConnected) {
      this.peekLeaving = null;
      this.setPeek(false, { rescan: false });
    }
    let gone = false;
    const marker = '[data-rt-muted="true"], [data-rt-muted-comment]';
    for (const root of this.mutedCounts.mutedPostCount || this.mutedCounts.mutedCommentCount || this.peekBar
      ? removed || []
      : []) {
      if (root.isConnected) continue;
      if (root.matches?.(marker)) gone = this.trackMuted(root, false) || gone;
      for (const unit of root.querySelectorAll?.(marker) || []) gone = this.trackMuted(unit, false) || gone;
      if (this.peekBar && (root === this.peekBar || root.contains?.(this.peekBar))) gone = true;
    }
    if (this.doc.hidden) {
      this.hiddenPending = true;
      return;
    }
    if (this.nextExpiry && Date.now() >= this.nextExpiry) {
      this.applyAll();
      return;
    }
    if (!this.compiled.active.length || (!this.surfaceOn() && !this.peekBar)) return;
    const found = new Set<Element>();
    for (const root of added || []) {
      // A post or comment, what is inside one that was already here (its text arriving later), or a batch of them.
      const host = root.closest?.(UNITS);
      if (host && !root.closest('[data-rt-ui="mute-placeholder"], .rt-mute-meta-chip')) found.add(host);
      if (root.firstElementChild) for (const unit of root.querySelectorAll(UNITS)) found.add(unit);
      if (
        root.matches?.(
          'shreddit-comment-tree, shreddit-feed, .rt-community-controls, [data-rt-ui="unread-bar"]'
        ) ||
        root.querySelector?.('shreddit-comment-tree, shreddit-feed, .rt-community-controls')
      )
        gone = true;
    }
    if (found.size) this.applyTo(found);
    else if (gone) this.refreshPeekBar();
  },

  scheduleScan(this: Controller) {
    if (this.dead || !this.settings.contentMuting) return;
    if (this.doc.hidden) {
      this.hiddenPending = true;
      return;
    }
    if (this.scanFrame) return;
    const raf = this.win.requestAnimationFrame || ((fn: () => void) => this.win.setTimeout(fn, 16));
    this.scanFrame = raf(() => {
      this.scanFrame = 0;
      if (!this.dead && this.settings.contentMuting) this.applyAll();
    });
  },

  // Every post and comment on the page: a new page, rule or setting. Changes to the page go through applyTo().
  applyAll(this: Controller) {
    if (this.dead || !this.settings.contentMuting) return;
    if (this.nextExpiry && Date.now() >= this.nextExpiry) {
      this.store = env.Model.normalizeStore(this.store, { pruneExpired: true, now: Date.now() });
      this.compileStore();
    }
    const any =
      this.compiled.active.length ||
      this.peekBar ||
      this.openPostBanner ||
      this.mutedCounts.mutedPostCount ||
      this.mutedCounts.mutedCommentCount;
    if (!any) return;
    this.openPost = null;
    this.applyTo(this.doc.querySelectorAll(UNITS));
  },

  // Where the posts on screen are. While Reddit still shows the old page for a new address, they are where they were.
  surfaceOn(this: Controller) {
    if (
      !this.shownSurface ||
      !globalThis.RTPageArrival?.leaving((this.arrivalAgain ||= () => this.scheduleScan()))
    ) {
      this.shownSurface = env.PostModel?.surfaceOf
        ? env.PostModel.surfaceOf(this.win.location?.pathname || '/')
        : 'home';
    }
    return env.PostModel?.surfaceOn
      ? env.PostModel.surfaceOn(this.settings, 'mute', this.shownSurface)
      : true;
  },

  applyTo(this: Controller, units: Iterable<Element>) {
    this.here = this.surfaceOn();
    const pathname = this.win.location?.pathname || '';
    const where = {
      ctxSub: contextSubredditFromPath(pathname),
      profileUser: profileUserFromPath(pathname),
      openPostId: postIdFromPath(pathname),
      permCid: permalinkCommentId(pathname)
    };
    let changed = false;
    for (const unit of units) {
      if (!unit.isConnected) continue;
      const did =
        unit.localName === 'shreddit-comment'
          ? this.applyComment(unit, where)
          : unit.localName === 'shreddit-profile-comment'
            ? this.applyProfileComment(unit, where)
            : this.applyPost(unit, where);
      if (did) changed = true;
    }
    this.syncOpenPostBanner(this.openPost?.card, where.openPostId, this.openPost?.hit);
    const counts = this.refreshPeekBar();
    if (changed) this.doc.dispatchEvent(new this.win.CustomEvent('rt:mutes-applied', { detail: counts }));
  },

  setHidden(this: Controller, unit: Element, hit: RTMuteHit | null | false | undefined) {
    this.trackMuted(unit, Boolean(hit));
    if (hit) {
      if (this.peekActive) globalThis.RTSmoothScroll?.reveal?.(unit);
      if (
        unit.getAttribute('data-rt-muted') === 'true' &&
        unit.getAttribute('data-rt-muted-reason') === hit.reason
      )
        return false;
      unit.setAttribute('data-rt-muted', 'true');
      unit.setAttribute('data-rt-muted-reason', hit.reason);
      return true;
    }
    if (!unit.hasAttribute('data-rt-muted')) return false;
    unit.removeAttribute('data-rt-muted');
    unit.removeAttribute('data-rt-muted-reason');
    globalThis.RTSmoothScroll?.reveal?.(unit);
    return true;
  },

  applyPost(this: Controller, card: Element, { ctxSub, profileUser, openPostId }: MuteWhere) {
    const meta = extractPostMeta(card, this.settings.muteHidePostBody, profileUser);
    const hit =
      this.here &&
      env.Model.matchPost(this.compiled, meta, {
        includeBody: this.settings.muteHidePostBody,
        contextSubreddit: ctxSub,
        contextUser: profileUser
      });
    if (openPostId && meta.id === openPostId && !card.closest('shreddit-feed')) {
      // NEVER hide the currently open post page! Show a non-destructive notice instead.
      this.openPost = hit && !this.dismissedBanners.has(openPostId) ? { card, hit } : null;
      return this.setHidden(card.closest('article') || card, null);
    }
    return this.setHidden((card.tagName === 'SHREDDIT-POST' && card.closest('article')) || card, hit);
  },

  applyProfileComment(this: Controller, el: Element, { ctxSub, profileUser }: MuteWhere) {
    const hit =
      this.here &&
      env.Model.matchComment(this.compiled, extractProfileCommentMeta(el, profileUser, ctxSub), {
        contextSubreddit: ctxSub,
        contextUser: profileUser
      });
    return this.setHidden(el.closest('article') || el, hit);
  },

  applyComment(this: Controller, comment: Element, { ctxSub, permCid }: MuteWhere) {
    const meta =
      this.here &&
      this.compiled.hasCommentRules &&
      extractCommentMeta(comment, ctxSub, this.compiled.hasCommentBodyRules);
    const hit = meta && env.Model.matchComment(this.compiled, meta, { contextSubreddit: ctxSub });
    if (!hit || this.revealedComments.has(comment)) {
      // Most comments match nothing and carry nothing of ours: there is nothing to look for in them.
      return this.applied.has(comment) ? this.restoreComment(comment) : false;
    }
    this.applied.add(comment);
    const changed = this.applyCommentMute(comment, hit, {
      isTargetPermalink: Boolean(permCid && meta.thingId === permCid)
    });
    this.trackMuted(comment, true);
    return changed;
  },

  trackMuted(this: Controller, unit: Element, muted: boolean) {
    if (this.mutedUnits.has(unit) === muted) return false;
    const count = unit.localName === 'shreddit-comment' ? 'mutedCommentCount' : 'mutedPostCount';
    if (muted) this.mutedUnits.add(unit);
    else this.mutedUnits.delete(unit);
    this.mutedCounts[count] += muted ? 1 : -1;
    return true;
  },

  refreshPeekBar(this: Controller) {
    const onPost = Boolean(postIdFromPath(this.win.location?.pathname || ''));
    const { mutedPostCount, mutedCommentCount } = this.mutedCounts;
    this.syncPeekBar(onPost ? mutedCommentCount : mutedPostCount, onPost);
    return { mutedPostCount, mutedCommentCount };
  }
};
