import { env } from './env';
import {
  ANY_EMBED,
  controlFrame,
  embedAddress,
  embedOfFrame,
  sourceAddress,
  vimeoLite,
  youTubeLite
} from '../embed-frames';
import { embedPosters, posterOK, thumbAttrs } from '../embed-posters';
import { idleSource } from '../embed-protocol';
import { dropPreStill } from './helpers';
import type { Videos } from './controller';
import type { Embed, Frame, FrameState, Layout, WarmedPoster } from './types';

export const postersMethods = {
  preparePosters(this: Videos) {
    this.posterFlush = null;
    if (this.dead || !this.active) return;
    const middle = (this.win.innerHeight || 800) / 2;
    const nodes = [];
    for (const node of this.posterNodes) {
      if (!node.isConnected) continue;
      const layout = node.matches(ANY_EMBED) ? this.measureEmbed(node) : null;
      const box = layout?.box || node.getBoundingClientRect();
      nodes.push({ node, layout, distance: Math.abs(box.top + box.height / 2 - middle) });
    }
    nodes.sort((a, b) => a.distance - b.distance);
    this.posterNodes.clear();
    for (const { node, layout } of nodes) {
      this.preparedPosters.add(node);
      this.preparePoster(node, layout);
    }
  },
  preparePoster(this: Videos, node: HTMLElement, layout?: Layout | null) {
    if (node.matches(ANY_EMBED)) {
      this.paintPoster(node, layout);
      return;
    }
    const card = node.closest('shreddit-post');
    const image = card?.querySelector<HTMLImageElement>('img[slot="thumbnail"],img[data-post-media-primary]');
    const url = [
      this.video(node)?.getAttribute('poster'),
      ...thumbAttrs(node),
      image?.currentSrc || image?.src
    ].find(posterOK);
    if (url) this.warmPoster(url);
  },
  warmPoster(this: Videos, url: string, embed?: Embed) {
    if (this.dead || !this.active || this.posterQuality.has(url)) return;
    const current = this.warmedPosters.get(url);
    if (current) {
      if (embed) current.consumers.set(embed, true);
      return;
    }
    if (this.warmedPosters.size >= 48) return;
    const image = new this.win.Image();
    const consumers = new RTPostModel.WeakElementMap<Embed, boolean>(),
      pending = { image, consumers } as WarmedPoster;
    if (embed) consumers.set(embed, true);
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    // Update only the embeds that tried this image. Keep its settled result when discarding the preload object.
    const repaint = (event?: Event) => {
      if (this.warmedPosters.get(url) !== pending || this.dead || !this.active) return;
      pending.cancel();
      this.warmedPosters.delete(url);
      this.posterQuality.set(
        url,
        event?.type !== 'error' && image.naturalWidth >= 160 && image.naturalHeight >= 90
      );
      if (this.posterQuality.size > 512) this.posterQuality.delete(this.posterQuality.keys().next().value!);
      for (const [node] of consumers) if (node.isConnected) this.paintPoster(node);
    };
    const timer = this.win.setTimeout(() => {
      pending.cancel(true);
      if (this.warmedPosters.get(url) === pending) this.warmedPosters.delete(url);
    }, 8000);
    pending.cancel = (abort?: boolean) => {
      this.win.clearTimeout(timer);
      image.removeEventListener?.('load', repaint);
      image.removeEventListener?.('error', repaint);
      if (abort) image.removeAttribute?.('src');
    };
    image.addEventListener?.('load', repaint);
    image.addEventListener?.('error', repaint);
    this.warmedPosters.set(url, pending);
    image.src = url;
    image.decode?.().catch(() => {});
  },
  queuePoster(this: Videos, id: string, src?: string | null) {
    if (!/^t3_[a-z0-9]+$/i.test(id || '')) return;
    if (this.posters.has(id)) {
      if (!this.providerPosters.delete(id)) return;
      src = null; // The provider image failed; try Reddit's post data without repeating the metadata request.
    }
    if (this.posterWanted.has(id)) return;
    this.posterWanted.set(id, src);
    if (!this.posterTimer && !this.loadingPosters)
      this.posterTimer = this.win.setTimeout(() => this.loadPosters(), 60);
  },
  // A still is used once it has loaded at a real size (at least 160×90); until it loads it is assumed fine.
  posterUsable(this: Videos, url: string, embed?: Embed): boolean {
    if (this.posterQuality.has(url)) return this.posterQuality.get(url)!;
    this.warmPoster(url, embed);
    const seen = this.warmedPosters.get(url)?.image;
    if (!seen?.complete) return true;
    return seen.naturalWidth >= 160 && seen.naturalHeight >= 90;
  },
  nativePoster(this: Videos, embed: Embed) {
    const image = embed
      .closest('shreddit-post')
      ?.querySelector<HTMLImageElement>('img[slot="thumbnail"],img[data-post-media-primary]');
    return [...embedPosters(embed), image?.currentSrc || image?.src].find(
      (url) => posterOK(url) && this.posterUsable(url, embed)
    );
  },
  stopDeferringPoster(this: Videos, embed: HTMLElement) {
    if (this.posterDeferred.delete(embed)) this.posterIO?.unobserve(embed);
  },
  requestPoster(this: Videos, embed: Embed, id: string, layout?: Layout | null) {
    const screen = this.win.innerHeight || 800,
      box = layout?.box || embed.getBoundingClientRect();
    if (this.posterIO && (box.top > screen * 6 || (box.bottom ?? box.top + box.height) < -screen * 1.5)) {
      if (!this.posterDeferred.has(embed)) {
        this.posterDeferred.add(embed);
        this.posterIO.observe(embed);
      }
      return;
    }
    this.stopDeferringPoster(embed);
    this.queuePoster(id, sourceAddress(embedAddress(embed)));
  },
  // Until Reddit's player for a card has drawn (Reddit inserts it only near the screen), the card shows its still, so
  // it never scrolls in as a black box. Players with Reddit's own placeholder (YouTube, Vimeo) already show one.
  preStill(this: Videos, embed: Embed, found?: string, layout?: Layout | null) {
    const root = embed.shadowRoot,
      id = embed.closest('shreddit-post')?.id;
    if (!root || !id) return;
    // A poster batch that lands after embed overrides were turned off must not cover a player nothing manages now.
    if (!this.active || this.startMode('embed') === 'default') {
      dropPreStill(root);
      return;
    }
    const frame = controlFrame(embed);
    const waiting = frame?.dataset.rtWaiting === '1';
    const idle = !vimeoLite(embed) && !frame && !embed.dataset.rtEmbedPreview && !embed.dataset.rtEmbedUsed;
    const wanted =
      found &&
      !youTubeLite(embed) &&
      !root.querySelector('[data-rt-parked-cover]') &&
      (waiting || idle) &&
      this.stillWanted(embed);
    let still = root.querySelector<HTMLImageElement>('[data-rt-pre-still]');
    if (!wanted) {
      dropPreStill(root);
      return;
    }
    if (!still) {
      if ((layout?.embedPosition ?? this.win.getComputedStyle(embed).position) === 'static')
        embed.style.position = 'relative';
      still = this.doc.createElement('img');
      still.dataset.rtPreStill = '';
      still.alt = '';
      still.referrerPolicy = 'no-referrer';
      still.decoding = 'async';
      Object.assign(still.style, {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        backgroundColor: 'var(--color-neutral-background-weak,#f6f8f9)',
        zIndex: '3',
        pointerEvents: 'none'
      });
      const mark = env.Overlay.center(this.doc.createElement('span'));
      mark.dataset.rtPreMark = '';
      mark.hidden = true;
      mark.style.zIndex = '3';
      mark.style.pointerEvents = 'none';
      mark.append(env.Overlay.mark(this.doc));
      still.addEventListener('load', () => {
        mark.hidden = false;
      });
      still.addEventListener('error', () => {
        mark.hidden = true;
      });
      root.append(still, mark);
    }
    if (still.getAttribute('src') !== found) {
      still.src = found;
      const mark = root.querySelector<HTMLElement>('[data-rt-pre-mark]');
      if (mark) mark.hidden = !(still.complete && still.naturalWidth);
    }
  },
  // A player Reddit inserts keeps the still over it until it has loaded and had a moment to draw.
  awaitDraw(this: Videos, frame: Frame) {
    if (frame.dataset.rtWaiting) return;
    frame.dataset.rtWaiting = '1';
    this.frameState(frame).rendered = false;
  },
  embedRendered(this: Videos, frame: Frame, state: FrameState) {
    state.rendered = true;
    this.finishEmbedDraw(frame);
  },
  finishEmbedDraw(this: Videos, frame: Frame) {
    if (frame.dataset.rtWaiting !== '1' || frame.dataset.rtParked) return;
    frame.dataset.rtWaiting = '0';
    const embed = embedOfFrame(frame);
    if (embed?.matches(ANY_EMBED)) this.paintPoster(embed);
  },
  paintPoster(this: Videos, embed: Embed, layout?: Layout | null) {
    const id = embed.closest('shreddit-post')?.id;
    if (!id) return;
    const native = this.nativePoster(embed),
      cached = this.posters.get(id);
    const found = native || cached?.find((url) => this.posterUsable(url, embed));
    if (!found && this.stillWanted(embed)) this.requestPoster(embed, id, layout);
    else this.stopDeferringPoster(embed);
    this.preStill(embed, found, layout);
    const cover = embed.shadowRoot?.querySelector<HTMLElement>('[data-rt-parked-cover]'),
      frame = controlFrame(embed);
    if (!cover) {
      if (
        found &&
        !frame &&
        vimeoLite(embed) &&
        !embed.dataset.rtEmbedPreview &&
        !embed.dataset.rtEmbedUsed &&
        this.stillWanted(embed)
      ) {
        this.cover(embed, false, false, layout);
      }
      return;
    }
    const url = found && !('rtLoaded' in cover.dataset) ? found : '';
    if (!url && !frame && vimeoLite(embed)) {
      cover.remove();
      return;
    }
    // An <img> without a referrer: RedGIFs serves its stills only then (a CSS background sends Reddit as referrer).
    let still = cover.querySelector<HTMLImageElement>('[data-rt-parked-still]');
    if (url && !still) {
      still = this.doc.createElement('img');
      still.dataset.rtParkedStill = '';
      still.alt = '';
      still.referrerPolicy = 'no-referrer';
      still.decoding = 'async';
      Object.assign(still.style, {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        pointerEvents: 'none'
      });
      cover.prepend(still);
    }
    if (url) {
      if (still!.getAttribute('src') !== url) still!.src = url;
    } else still?.remove();
    cover.dataset.rtStill = url || '';
    cover.toggleAttribute('data-rt-placeholder', !url && !('rtLoaded' in cover.dataset));
    const label = cover.querySelector<HTMLElement>('[data-rt-parked-label]');
    if (label) label.hidden = !cover.hasAttribute('data-rt-placeholder');
    // A player driven from inside that was unloaded off screen loads idle once in view, its own first frame showing.
    if (
      frame?.dataset.rtParked &&
      !('rtKeepCover' in cover.dataset) &&
      this.feedEmbed(embed) &&
      !this.outsideViewport(embed, layout?.box) &&
      this.expectDirect(frame)
    ) {
      this.unpark(embed, frame, idleSource(frame.dataset.rtSrc!), layout);
      return;
    }
    // No usable image for an unloaded player with controls: load it idle, so its own first frame or poster shows.
    if (
      !url &&
      frame?.dataset.rtParked &&
      this.frameState(frame).kind !== 'flags' &&
      this.feedEmbed(embed) &&
      !this.outsideViewport(embed, layout?.box)
    ) {
      this.unpark(embed, frame, idleSource(frame.dataset.rtSrc!), layout);
      return;
    }
    // No usable image for a loaded player: its own paused first frame or poster shows instead.
    if ('rtLoaded' in cover.dataset && !('rtKeepCover' in cover.dataset)) {
      cover.remove();
      this.ensureShield(embed, layout);
      return;
    }
  },
  paintPosters(this: Videos, ids: string[]) {
    if (!ids.length) return;
    const wanted = new Set(ids);
    const selector = ids.every((id) => /^t3_[a-z0-9]+$/i.test(id))
      ? ids.map((id) => 'shreddit-post[id="' + id + '"] ' + ANY_EMBED).join(',')
      : ANY_EMBED;
    for (const embed of this.doc.querySelectorAll<HTMLElement>(selector))
      if (wanted.has(embed.closest('shreddit-post')?.id!)) this.paintPoster(embed);
  },
  // Missing images are requested in small batches after their cards approach the viewport.
  async loadPosters(this: Videos) {
    this.posterTimer = null;
    if (this.dead || !this.active) return;
    const epoch = this.posterEpoch;
    const sources = new Map();
    for (const [id, src] of this.posterWanted) {
      sources.set(id, src);
      if (sources.size === 8) break;
    }
    const ids = [...sources.keys()];
    if (!ids.length) return;
    for (const id of ids) this.posterWanted.delete(id);
    for (const id of ids) this.posters.set(id, []);
    this.loadingPosters = true;
    // Each still is painted the moment it's found, not when the whole batch is done.
    const paint = (id: string, value: unknown, provider = false) => {
      const urls = ([] as string[]).concat((value || []) as string[]).filter(posterOK);
      if (this.dead || epoch !== this.posterEpoch || !urls.length || this.posters.get(id)?.length) return;
      this.posters.set(id, urls);
      if (provider) this.providerPosters.add(id);
      this.paintPosters([id]);
    };
    let found: Record<string, unknown> = {};
    try {
      found = await this.readPosters(ids, sources, paint);
    } catch {}
    if (this.dead || epoch !== this.posterEpoch) return;
    this.loadingPosters = false;
    for (const [id, urls] of Object.entries(found || {})) paint(id, urls);
    // Keep settled misses in the same bound as successful lookups.
    while (this.posters.size > 512) {
      const oldest = this.posters.keys().next().value!;
      this.posters.delete(oldest);
      this.providerPosters.delete(oldest);
    }
    if (this.posterWanted.size && !this.posterTimer)
      this.posterTimer = this.win.setTimeout(() => this.loadPosters(), 60);
    this.paintPosters(ids);
  }
};
