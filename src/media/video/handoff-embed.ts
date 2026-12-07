import { env } from './env';
import { ANY_EMBED, EMBED, controlFrame, liteYouTube, youTubeLite } from '../embed-frames';
import { BLURRED, CONTINUE_MS, EMBED_KEY, NSFW_GATE, POST_MEDIA } from './constants';
import { nativeRevealButton, postId } from './helpers';
import type { Videos } from './controller';
import type { Embed, EmbedPending, EmbedResume, PendingMedia } from './types';

export const handoffEmbedMethods = {
  // Opening a post whose YouTube embed plays (or previews) continues it in the post's embed at the same second.
  rememberEmbed(this: Videos, embed: Embed, id: string) {
    const preview = this.ePreview?.embed === embed && this.ePreview.active ? this.ePreview : null;
    const reveal = this.revealedMediaGates.has(embed.closest(NSFW_GATE));
    const handoff = {
      id,
      from: this.win.location.pathname,
      source: embed,
      sourceCard: embed.closest<HTMLElement>('shreddit-post'),
      reveal,
      owner: env.owner(this.doc)
    };
    // Other providers: no position to read, but the same iframe (previewing, or one you clicked into) moves into the post.
    if (!liteYouTube(embed)) {
      const frame = controlFrame(embed),
        state = this.frames.get(frame!);
      if (
        !preview &&
        embed.dataset.rtEmbedUsed !== '1' &&
        !(this.startMode('embed') === 'default' && state?.playing)
      )
        return false;
      if (!preview && state?.playing === false) return false;
      const progress = state?.progress;
      const wantSound = this.wantOpenSound(preview ? true : (progress?.muted ?? true), {
        isPreview: Boolean(preview)
      });
      if (preview) {
        this.ePreview = null;
        this.win.clearTimeout(preview.timer);
        this.win.clearTimeout(preview.leave);
        this.dropLayer(preview);
        this.restoreHost(preview);
        if (wantSound) this.frameSound(preview.frame!, false);
      }
      this.clearEmbedHandoff();
      if (!this.continueOnOpen) return false;
      const resume: EmbedResume | null = progress
        ? {
            id,
            owner: env.owner(this.doc),
            at: Date.now(),
            generic: true,
            time: this.restartPreview ? 0 : progress.time,
            muted: !wantSound
          }
        : null;
      if (resume)
        try {
          this.win.sessionStorage.setItem(EMBED_KEY, JSON.stringify(resume));
        } catch {}
      const held = !embed.dispatchEvent(
        new this.win.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true })
      );
      const sound = wantSound ? preview?.frame : null;
      if (!held && !sound && !resume && !reveal) return false;
      this.stopWatchingFeedSound(embed);
      this.watchEmbedHandoff({ ...handoff, held, generic: true, sound, frame, resume });
      return true;
    }
    if (!this.continueOnOpen) return false;
    embed.dispatchEvent(new this.win.Event('rt-embed-snapshot', { bubbles: true }));
    const time = Number(embed.dataset.rtEmbedTime);
    if (!preview && (embed.dataset.rtEmbedState !== 'playing' || !Number.isFinite(time) || time < 0))
      return false;
    const wasMuted = preview ? true : embed.dataset.rtEmbedMuted === 'true';
    const muted = !this.wantOpenSound(wasMuted, { isPreview: Boolean(preview) });
    const restart = Boolean(this.restartPreview);
    this.clearEmbedHandoff();
    try {
      this.win.sessionStorage.setItem(
        EMBED_KEY,
        JSON.stringify({
          id,
          owner: env.owner(this.doc),
          at: Date.now(),
          time: restart || !Number.isFinite(time) || time < 0 ? 0 : time,
          muted
        })
      );
    } catch {}
    if (preview) {
      this.ePreview = null;
      this.win.clearTimeout(preview.timer);
      this.win.clearTimeout(preview.leave);
      this.dropLayer(preview);
    }
    // The same YouTube player moves into the post (page bridge); without it, the post's embed starts at this second.
    const frame = youTubeLite(embed)?.querySelector('iframe');
    const held = !embed.dispatchEvent(
      new this.win.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true })
    );
    this.stopWatchingFeedSound(embed);
    this.watchEmbedHandoff({ ...handoff, held, restart, frame });
    if (held && wasMuted && !muted) this.embedSound(embed);
    if (!held) embed.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
    return true;
  },
  watchEmbedHandoff(this: Videos, pending: EmbedPending) {
    this.embedPending = pending;
    const watch = () => {
      if (this.embedPending !== pending || this.dead) return;
      this.embedHandoff();
      if (this.embedPending === pending) this.win.requestAnimationFrame(watch);
    };
    this.win.requestAnimationFrame(watch);
    this.embedExpiry = this.win.setTimeout(() => this.clearEmbedHandoff(), CONTINUE_MS);
  },
  readyPostMedia(
    this: Videos,
    target: HTMLElement | undefined,
    pending: PendingMedia | null | undefined,
    id: string
  ): target is HTMLElement {
    // Reddit can mount its blur before the player, or replace the blur's button during hydration.
    const post = (!target &&
      (pending?.held || pending?.reveal) &&
      [...this.doc.querySelectorAll('shreddit-post[id="t3_' + id + '"]')].find(
        (card) => card !== pending.sourceCard && !card.closest('shreddit-feed,shreddit-comment')
      )) as HTMLElement | undefined; // `false` when no card is looked for
    const gate = target?.closest(BLURRED) || post?.querySelector?.(POST_MEDIA + ' ' + BLURRED);
    if (
      gate?.matches(NSFW_GATE) &&
      gate.closest(POST_MEDIA) &&
      !gate.parentElement?.closest(BLURRED) &&
      pending?.reveal &&
      (pending.saved?.owner ?? pending.owner) === env.owner(this.doc)
    ) {
      const button = nativeRevealButton(gate);
      if (button && button.checkVisibility?.({ visibilityProperty: true }) !== false) {
        const attempted = (pending.revealButtons ??= new WeakSet());
        if (!attempted.has(button)) {
          attempted.add(button);
          button.click();
        }
      }
    } else if (gate && pending?.held) {
      this.doc.dispatchEvent(new this.win.Event('rt-conceal-held-media'));
    }
    return Boolean(target?.isConnected && !target.closest(BLURRED));
  },
  detailEmbedForHandoff(this: Videos, selector: string, pending?: EmbedPending | null) {
    const source = pending?.source,
      media = source?.closest(POST_MEDIA);
    return [...this.doc.querySelectorAll<HTMLElement>(selector)].find(
      (embed) => embed !== source && this.isDetailEmbed(embed) && (!media || embed.closest(POST_MEDIA))
    );
  },
  embedHandoff(this: Videos) {
    const pending = this.embedPending;
    if (pending && this.win.location.pathname === pending.from) return;
    if (pending?.held && !(pending.frame || pending.source).isConnected) this.releaseHeldEmbed();
    const generic = pending?.generic ? pending : null;
    if (generic) {
      const id = postId(this.win.location.pathname);
      if (id !== generic.id) {
        if (this.win.location.pathname !== generic.from) this.clearEmbedHandoff();
        return;
      }
      const target = this.detailEmbedForHandoff(ANY_EMBED, pending);
      if (!this.readyPostMedia(target, pending, id)) return;
      if (generic.held) {
        if (!('rtIncoming' in target.dataset)) {
          target.dataset.rtIncoming = target.style.visibility;
          target.style.visibility = 'hidden';
        }
        if (
          target.dispatchEvent(new this.win.Event('rt-place-held-embed', { bubbles: true, cancelable: true }))
        )
          return;
        target.style.visibility = target.dataset.rtIncoming!;
        delete target.dataset.rtIncoming;
        this.trackDetailEmbed(target);
        if (generic.frame?.isConnected) this.framePolicy(generic.frame, this.blockEmbedLinks(false));
        if (generic.sound?.frame.isConnected) this.frameSound(generic.sound, false);
      } else if (generic.resume) {
        if (!this.restoreEmbedPosition(target, generic.resume)) return;
      } else if (generic.sound) {
        const frame = controlFrame(target, 'audible');
        if (!frame) return;
        this.framePolicy(frame, this.blockEmbedLinks(false));
        this.frameSound({ frame, src: frame.src }, false);
      }
      this.embedPending = null;
      this.clearEmbedHandoff();
      return;
    }
    let saved;
    try {
      saved = JSON.parse(this.win.sessionStorage.getItem(EMBED_KEY) || 'null');
    } catch {}
    if (!saved) return;
    const id = postId(this.win.location.pathname),
      age = Date.now() - saved.at;
    if (!this.continueOnOpen || !(age >= 0 && age < CONTINUE_MS) || saved.owner !== env.owner(this.doc)) {
      this.clearEmbedHandoff();
      return;
    }
    if (saved.id !== id) {
      if (pending && this.win.location.pathname !== pending.from) this.clearEmbedHandoff();
      return;
    }
    // Reddit keeps the outgoing feed (with this post's card) in the page: only the post's own embed continues.
    const embed = this.detailEmbedForHandoff(saved.generic ? ANY_EMBED : EMBED, pending);
    if (!this.readyPostMedia(embed, pending, id)) return;
    if (saved.generic) {
      if (
        Number.isFinite(saved.time) &&
        saved.time >= 0 &&
        saved.time <= 86400 &&
        typeof saved.muted === 'boolean' &&
        this.restoreEmbedPosition(embed, saved)
      )
        this.clearEmbedHandoff();
      return;
    }
    if (pending?.held) {
      // Waits until Reddit has laid out the post's embed; its own thumbnail and play button stay hidden meanwhile.
      if (!('rtIncoming' in embed.dataset)) {
        embed.dataset.rtIncoming = embed.style.visibility;
        embed.style.visibility = 'hidden';
      }
      if (embed.dispatchEvent(new this.win.Event('rt-place-held-embed', { bubbles: true, cancelable: true })))
        return;
      embed.style.visibility = embed.dataset.rtIncoming!;
      delete embed.dataset.rtIncoming;
      this.trackDetailEmbed(embed);
      this.embedPending = null;
      this.clearEmbedHandoff();
      if (pending.restart) {
        embed.dataset.rtStart = '0';
        embed.dataset.rtMuted = String(saved.muted === true);
        embed.dispatchEvent(new this.win.Event('rt-embed-continue', { bubbles: true, cancelable: true }));
      }
      return;
    }
    embed.dataset.rtStart = String(saved.time);
    embed.dataset.rtMuted = String(saved.muted === true);
    if (!embed.dispatchEvent(new this.win.Event('rt-embed-continue', { bubbles: true, cancelable: true })))
      this.clearEmbedHandoff();
  },
  restoreEmbedPosition(this: Videos, embed: Embed, { time, muted }: { time: number; muted: boolean }) {
    const frame = controlFrame(embed, 'muted');
    if (!frame || !this.frameState(frame).direct) return false;
    this.postDirect(frame, 'resume', { time, muted });
    return true;
  },
  clearEmbedHandoff(this: Videos) {
    this.win.clearTimeout(this.embedExpiry);
    for (const embed of this.doc.querySelectorAll<HTMLElement>('[data-rt-incoming]')) {
      embed.style.visibility = embed.dataset.rtIncoming!;
      delete embed.dataset.rtIncoming;
    }
    this.releaseHeldEmbed();
    this.embedPending = null;
    try {
      this.win.sessionStorage.removeItem(EMBED_KEY);
    } catch {}
  },
  releaseHeldEmbed(this: Videos) {
    if (!this.embedPending?.held) return;
    this.embedPending.held = false;
    this.doc.dispatchEvent(new this.win.Event('rt-release-feed-embed'));
  }
};
