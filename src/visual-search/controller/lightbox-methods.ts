import type { VisualSearchController } from './controller';
import type { LightboxState, PlayerEntry, PlayerFrameOptions, VisualItem } from './types';
import { nativeMediaContinuation, nativeTileTime } from '../native-media';
import { env } from './env';
import { canHover, icon, isPhone, make, urlKey } from './helpers';

export const lightboxMethods = {
  closeLightbox(this: VisualSearchController, { restoreFocus = true } = {}) {
    const cur = this.lightbox;
    if (!cur) return;
    this.lightbox = null;
    if (cur.player) this.dropPlayer(cur.player);
    this.stopViewerVideo(cur);
    env.Overlay.loading(cur.dialog.querySelector('.rt-vs-viewer-stage > [data-rt-video-play]'), false);
    document.removeEventListener('keydown', cur.onKey!, true);
    try {
      cur.dialog?.close?.();
    } catch {}
    cur.dialog?.remove();
    const root = document.documentElement;
    root.removeAttribute('data-rt-vs-viewer');
    if (restoreFocus) {
      const tile = cur.nativeTile?.();
      tile?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
      const target = tile?.querySelector<HTMLElement>('.rt-vs-native-expand') || cur.returnFocus;
      if (target?.isConnected) target.focus({ preventScroll: true });
    }
    document.dispatchEvent(new Event('rt-media-viewer-state'));
    if (this.host?.isConnected || this.nativePosterPreviews) this.settlePreviews();
  },

  stopViewerVideo(this: VisualSearchController, st: LightboxState) {
    const video = st.video;
    if (!video) return;
    st.video = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
  },

  // Full-screen viewer: the media as large as the screen allows, the community and title above it, and the result's
  // actions; ← / → (or a swipe) move through the results. Clips stream with controls from the tile's moment.
  openLightbox(
    this: VisualSearchController,
    item: VisualItem,
    returnFocus: HTMLElement | null = null,
    { list = null }: { list?: (() => VisualItem[]) | null } = {}
  ) {
    // The Media grid can replace or reorder tiles while paging. Keep the viewed order and merge new results by ID.
    const items = list ? [] : this.state?.items?.length ? this.state.items : [item];
    const nativeIndices = new Map();
    const mergeNative = (fresh: VisualItem[]) => {
      for (const it of fresh) {
        const known = nativeIndices.get(it.uuid);
        if (known === undefined) {
          nativeIndices.set(it.uuid, items.length);
          items.push(it);
        } else {
          const previous = items[known];
          items[known] = {
            ...it,
            src: it.src || previous.src,
            isVideo: it.isVideo || previous.isVideo,
            isGif: it.isVideo ? it.isGif : previous.isGif,
            sources: it.sources!.length ? it.sources : previous.sources
          };
        }
      }
      for (const it of items) if (it.tile && !it.tile.isConnected) it.tile = null;
    };
    if (list) {
      mergeNative(list());
      if (!nativeIndices.has(item.uuid)) mergeNative([item]);
    }
    let index = Math.max(
      0,
      items.findIndex((it) => it.uuid === item.uuid)
    );
    const startMedia = this.hoveredPreview?.media;
    const startTime = item.native
      ? nativeTileTime(item.tile)
      : startMedia?.closest<HTMLElement>('.rt-vs-tile')?.dataset.uuid === item.uuid
        ? this.previewTime(startMedia)
        : null;
    this.stopVideoPreview();
    this.closeLightbox({ restoreFocus: false });

    const dialog = make('dialog', 'rt-vs-viewer');
    dialog.dataset.rtUi = 'visual-lightbox';
    dialog.setAttribute('aria-label', 'Media viewer');
    const top = make('div', 'rt-vs-viewer-top');
    const who = make('div', 'rt-vs-viewer-who');
    const titleEl = make('h2', 'rt-vs-viewer-title');
    const subEl = make('a', 'rt-vs-viewer-sub');
    who.append(subEl, titleEl);
    const tools = make('div', 'rt-vs-viewer-tools');
    const tool = (
      name: Parameters<typeof icon>[0],
      label: string,
      onClick: () => void,
      cls = 'rt-vs-viewer-btn'
    ) => {
      const b = make('button', cls);
      b.type = 'button';
      b.title = label;
      b.setAttribute('aria-label', label);
      b.append(icon(name, 20));
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick();
      });
      return b;
    };
    const current = () => items[index];
    const simBtn = tool('similar', 'Find visually similar', () => this.findSimilar(current()));
    const dlBtn = tool('download', 'Download', () => this.downloadItem(current()));
    const openBtn = make('button', 'rt-vs-viewer-open');
    openBtn.type = 'button';
    openBtn.append(make('span', '', 'Open post'));
    openBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const st = this.lightbox;
      const video = st?.video;
      const time = video ? video.currentTime || 0 : (st?.player?.time ?? 0);
      this.openResultPost(current(), {
        time,
        source: 'viewer',
        muted: video ? video.muted : st?.player?.muted !== false
      });
    });
    const closeBtn = tool('close', 'Close', () => this.closeLightbox());
    tools.append(simBtn, dlBtn, openBtn, closeBtn);
    top.append(who, tools);

    const stage = make('div', 'rt-vs-viewer-stage');
    const prev = tool('caret', 'Previous', () => go(-1), 'rt-vs-viewer-nav rt-vs-viewer-prev');
    const next = tool('caret', 'Next', () => go(1), 'rt-vs-viewer-nav rt-vs-viewer-next');
    const count = make('span', 'rt-vs-viewer-count');
    // Phones: the side arrows would sit on the media, so Previous and Next live in a bar under it with the count.
    const bar = make('div', 'rt-vs-viewer-bar');
    const barPrev = tool('caret', 'Previous', () => go(-1), 'rt-vs-viewer-btn rt-vs-viewer-bar-prev');
    const barNext = tool('caret', 'Next', () => go(1), 'rt-vs-viewer-btn rt-vs-viewer-bar-next');
    const barCount = make('span', 'rt-vs-viewer-bar-count');
    bar.append(barPrev, barCount, barNext);
    dialog.append(stage, top, prev, next, count, bar);

    const st: LightboxState = { dialog, returnFocus, player: null, onKey: null, route: urlKey() };
    const continuation = () => list && nativeMediaContinuation(document.querySelector('search-media-feed'));
    const syncNav = () => {
      const more = continuation() || (!list && items === this.state?.items && this.state.hasMore);
      count.textContent = items.length > 1 || more ? index + 1 + ' / ' + items.length : '';
      prev.hidden = items.length < 2 || index === 0;
      next.hidden = index === items.length - 1 && !more;
      barPrev.disabled = prev.hidden;
      barNext.disabled = next.hidden;
      barCount.textContent = count.textContent;
      bar.hidden = prev.hidden && next.hidden;
    };
    let requestedLoader: Element | null = null;
    let requestedSrc = '';
    let requestedAt = -Infinity;
    let pagedIndex = -1;
    const pageNative = (retry = false) => {
      if (!list || index < items.length - 3 || (index === pagedIndex && !retry)) return;
      const loader = continuation();
      if (!loader) return;
      const src = loader.getAttribute('src');
      if (loader === requestedLoader && src === requestedSrc && performance.now() - requestedAt < 6000)
        return;
      requestedLoader = loader;
      requestedSrc = src as string;
      requestedAt = performance.now();
      pagedIndex = index;
      // Ask the same Reddit partial that infinite scrolling uses, without moving the feed behind the dialog.
      if (loader.dispatchEvent(new Event('rt-load-media-page', { bubbles: true, cancelable: true }))) {
        loader.scrollIntoView?.({ block: 'center', behavior: 'instant' });
      }
    };
    if (list) {
      st.nativeTile = () => current()?.tile;
      st.refreshNative = () => {
        mergeNative(list());
        syncNav();
        pageNative();
      };
    }
    const pageVisual = () => {
      if (items === this.state?.items && index >= items.length - 3) {
        Promise.resolve(this.loadMore()).then(
          () => {
            if (this.lightbox === st) syncNav();
          },
          () => {}
        );
      }
    };
    const show = (it: VisualItem, time: number | null = null) => {
      if (st.player) {
        this.dropPlayer(st.player);
        st.player = null;
      }
      this.stopViewerVideo(st);
      dlBtn.hidden = Boolean(it.native);
      titleEl.textContent = it.title || 'Untitled Reddit post';
      const isUser = it.subreddit?.startsWith('u_');
      subEl.replaceChildren();
      if (it.subreddit) {
        if (!isUser) subEl.append(this.buildSubIcon(it.subreddit));
        subEl.append(make('span', '', isUser ? 'u/' + it.subreddit.slice(2) : 'r/' + it.subreddit));
        subEl.href = isUser
          ? '/user/' + encodeURIComponent(it.subreddit.slice(2)) + '/'
          : '/r/' + encodeURIComponent(it.subreddit) + '/';
      } else subEl.removeAttribute('href');
      syncNav();
      env.Overlay.loading(stage.querySelector('[data-rt-video-play]'), false);
      stage.replaceChildren();
      delete stage.dataset.playing;
      delete stage.dataset.frameInteraction;
      if (it.src || it.thumb) {
        const poster = make('img', 'rt-vs-viewer-img');
        poster.src = (it.src || it.thumb) as string;
        poster.alt = it.title || '';
        poster.referrerPolicy = 'no-referrer';
        poster.decoding = 'async';
        stage.append(poster);
      }
      if (it.native ? it.isVideo : it.videoUrl) this.showViewerClip(stage, it, st, time, go);
      if (it.native) pageNative();
    };
    const go = (step: number) => {
      if (list && index + step >= items.length) st.refreshNative!();
      const nextIndex = index + step;
      if (nextIndex < 0 || nextIndex >= items.length) {
        if (step > 0) {
          if (list) pageNative(true);
          else pageVisual();
        }
        return;
      }
      index = nextIndex;
      show(items[index]);
      if (!list) pageVisual();
    };
    st.onKey = (e: KeyboardEvent) => {
      if (this.lightbox !== st) return;
      if (e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      e.stopPropagation();
      go(e.key === 'ArrowLeft' ? -1 : 1);
    };
    // Swipe left / right on touch; swipe down closes.
    let touch: { x: number; y: number } | null = null;
    stage.addEventListener(
      'touchstart',
      (e) => {
        const t = e.touches.length === 1 ? e.touches[0] : null;
        touch = t ? { x: t.clientX, y: t.clientY } : null;
      },
      { passive: true }
    );
    stage.addEventListener('touchend', (e) => {
      const t = e.changedTouches[0];
      if (!touch || !t) return;
      const dx = t.clientX - touch.x,
        dy = t.clientY - touch.y;
      touch = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        e.preventDefault();
        go(dx < 0 ? 1 : -1);
      } else if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.5) {
        e.preventDefault();
        this.closeLightbox();
      }
    });
    stage.addEventListener('touchcancel', () => {
      touch = null;
    });
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      this.closeLightbox();
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog || e.target === stage) this.closeLightbox();
    });
    subEl.addEventListener('click', () => this.closeLightbox({ restoreFocus: false }));
    document.addEventListener('keydown', st.onKey, true);
    document.body.append(dialog);
    document.documentElement.setAttribute('data-rt-vs-viewer', '');
    this.lightbox = st;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    document.dispatchEvent(new Event('rt-media-viewer-state'));
    if (item.native) {
      item.tile?.querySelector(env.Overlay.searchPlayer)?.shadowRoot?.querySelector('video')?.pause();
    }
    show(items[index], startTime);
    if (!list) pageVisual();
    if (
      globalThis.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches ||
      (isPhone() && !canHover())
    ) {
      dialog.tabIndex = -1;
      dialog.focus({ preventScroll: true });
    } else {
      closeBtn.focus({ preventScroll: true });
    }
  },

  showViewerClip(
    this: VisualSearchController,
    stage: HTMLElement,
    item: VisualItem,
    st: LightboxState,
    time: number | null,
    go: (step: number) => void
  ) {
    const control = env.Overlay.button(document, item.isGif);
    const note = make('span', 'rt-vs-viewer-note');
    note.setAttribute('role', 'status');
    const sound = () => this.clickChoice.clickAudio === 'unmute' && !item.isGif;
    const active = () => this.lightbox === st && control.isConnected;
    let requested = this.mediaChoice[item.isGif ? 'gif' : 'video'] !== 'play' || time !== null;
    let painted = false,
      pressed = false,
      start: (() => void) | null = null;
    const begin = () => {
      if (active() && requested && (painted || pressed) && start) {
        env.Overlay.loading(control, true);
        start();
      }
    };
    const playing = () => {
      if (stage.dataset.playing === 'true' && control.hidden) return;
      stage.dataset.playing = 'true';
      delete stage.dataset.frameInteraction;
      env.Overlay.loading(control, false);
      env.Overlay.show(control, false);
      note.remove();
    };
    const failure = () => {
      env.Overlay.loading(control, false);
      env.Overlay.show(control, true);
      delete stage.dataset.playing;
      delete stage.dataset.frameInteraction;
      note.textContent = 'Couldn’t play this video. Try again or open the post.';
      stage.append(note);
    };

    control.addEventListener('click', () => {
      pressed = true;
      requested = true;
      begin();
    });
    stage.append(control);
    // Commit the poster and Play overlay to the screen before starting a warm clip.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        painted = true;
        begin();
      })
    );

    const direct = (sources: string[], fallback: () => void) => {
      const video = make('video', 'rt-vs-viewer-video');
      video.controls = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = 'none';
      if (item.src) video.poster = item.src;
      video.muted = !sound();
      st.video = video;
      let sourceIndex = 0;
      const current = () => active() && st.video === video;
      const nextSource = () => {
        if (!current()) return;
        delete stage.dataset.playing;
        env.Overlay.show(control, true);
        if (++sourceIndex < sources.length) {
          video.src = sources[sourceIndex];
          begin();
        } else {
          this.stopViewerVideo(st);
          video.remove();
          fallback();
        }
      };
      start = () => {
        const src = video.src;
        video.play()?.catch((error) => {
          if (!current() || video.src !== src) return;
          if (error?.name === 'NotAllowedError' && !video.muted) {
            video.muted = true;
            video.play()?.catch(() => {
              if (current()) env.Overlay.loading(control, false);
            });
          } else if (error?.name === 'NotSupportedError' && !video.error) nextSource();
          else env.Overlay.loading(control, false);
        });
      };
      video.addEventListener('loadedmetadata', () => {
        if (time! > 0 && time! < video.duration) video.currentTime = time!;
      });
      video.addEventListener('playing', () => {
        if (current()) playing();
      });
      video.addEventListener('timeupdate', () => {
        if (current() && !video.paused && !video.seeking && video.readyState >= 2) playing();
      });
      video.addEventListener('pause', () => {
        if (current() && video.paused) {
          env.Overlay.loading(control, false);
          env.Overlay.show(control, true);
        }
      });
      video.addEventListener('error', nextSource);
      stage.append(video);
      video.src = sources[0];
      begin();
    };

    const framed = (src: string, fallback: (reason: string) => void) => {
      const player = this.makePlayerFrame(src, {
        mode: 'viewer',
        time,
        sound: sound(),
        deferred: true,
        gif: item.isGif,
        onMessage: (msg) => {
          if (!active() || st.player !== player) return;
          if (msg.type === 'hello') begin();
          else if (
            msg.type === 'playing' ||
            (msg.type === 'time' && msg.rendered === true && msg.paused === false)
          )
            playing();
          else if (msg.type === 'blocked') {
            // A click inside the player frame carries user activation even when the browser blocks autoplay.
            stage.dataset.frameInteraction = 'true';
            env.Overlay.loading(control, false);
            if (document.activeElement === control) this.commandPlayer(player, 'focus-play');
            env.Overlay.show(control, false);
          } else if (msg.type === 'swipe' || msg.type === 'navigate') {
            if (msg.direction === 'next') go(1);
            else if (msg.direction === 'previous') go(-1);
            else if (msg.direction === 'down') this.closeLightbox();
          } else if (msg.type === 'unavailable' || msg.type === 'error') {
            this.dropPlayer(player);
            st.player = null;
            env.Overlay.show(control, true);
            delete stage.dataset.playing;
            delete stage.dataset.frameInteraction;
            fallback(msg.type);
          }
        }
      });
      if (!player) {
        fallback('unavailable');
        return;
      }
      st.player = player;
      start = () => {
        if (player.hello) this.commandPlayer(player, 'play');
      };
      stage.append(player.frame);
    };

    const blob = async () => {
      start = null;
      note.textContent = 'Loading video…';
      stage.append(note);
      try {
        const url = await this.getVideoBlobUrl(item.videoUrl!);
        if (!active()) return;
        note.remove();
        direct([url], () => {
          start = blob;
          failure();
        });
      } catch {
        if (active()) {
          start = blob;
          failure();
        }
      }
    };

    let frameSource = 0;
    let sources = item.sources;
    const nativeFrame = () => {
      framed(sources![frameSource], (reason: string) => {
        if (reason !== 'unavailable' && ++frameSource < sources!.length) nativeFrame();
        else {
          start = native;
          failure();
        }
      });
    };
    const native = () => {
      note.remove();
      frameSource = 0;
      direct(sources!, nativeFrame);
    };
    if (!item.native) framed(item.videoUrl!, blob);
    else if (item.sources!.length) native();
    else {
      const lookup = async () => {
        start = null;
        note.textContent = 'Loading video…';
        stage.append(note);
        const clip = await this.resolveNativeClip(item);
        if (!active()) return;
        if (clip?.isGif) {
          this.markNativeGif(item);
          env.Overlay.setKind(control, true);
          requested = pressed || time !== null || this.mediaChoice.gif !== 'play';
          if (!requested) env.Overlay.loading(control, false);
        }
        if (clip) {
          sources = clip.sources;
          native();
        } else {
          start = lookup;
          failure();
        }
      };
      start = lookup;
    }
  },

  // ---- Lightbox & Video Preview (CSP-compliant blob: transport) ---------------------------------------------

  // ---- Clip player frames ---------------------------------------------------------------------------------
  // Reddit's media-src blocks video.infini.wtf, so clips stream inside visual-player.html (an extension page the
  // page's CSP does not govern): no download first, no size cap. If a frame never says hello (a browser that will
  // not frame extension pages), clips fall back to the worker's bounded blob: download.
  playerBase(this: VisualSearchController) {
    if (this.framePlayback === false) return '';
    try {
      return (globalThis.browser || globalThis.chrome)?.runtime?.getURL?.('visual-player.html') || '';
    } catch {
      return '';
    }
  },

  makePlayerFrame(
    this: VisualSearchController,
    videoUrl: string,
    {
      mode = 'preview',
      time = 0,
      sound = false,
      deferred = false,
      preload = false,
      gif = false,
      onMessage = null
    }: PlayerFrameOptions = {}
  ) {
    const base = this.playerBase();
    if (!base) return null;
    const id = 'vp' + ++this.playerSeq;
    const params = new URLSearchParams({ src: videoUrl, mode, id, origin: location.origin });
    if (time! > 0) params.set('t', time!.toFixed(2));
    if (sound) params.set('sound', '1');
    if (deferred) params.set('deferred', '1');
    if (preload) params.set('preload', '1');
    if (gif) params.set('gif', '1');
    const frame = make('iframe', mode === 'viewer' ? 'rt-vs-viewer-frame' : 'rt-vs-frame');
    frame.src = base + '#' + params.toString();
    frame.setAttribute('allow', 'autoplay; fullscreen');
    frame.referrerPolicy = 'origin';
    frame.title = mode === 'viewer' ? 'Video' : 'Preview';
    if (mode !== 'viewer') {
      frame.tabIndex = -1;
      frame.setAttribute('aria-hidden', 'true');
    }
    const entry: PlayerEntry = {
      id,
      frame,
      mode,
      time,
      origin: /^[a-z][a-z0-9+.-]*:\/\/[^/]+/i.exec(base)?.[0] || '',
      hello: false,
      onMessage
    };
    this.players.set(id, entry);
    // No hello within 2.5 s: frames are not usable here; later clips use blob: downloads.
    entry.helloTimer = setTimeout(() => {
      if (!entry.hello && this.players.get(id) === entry && frame.isConnected) {
        this.framePlayback = false;
        onMessage?.({ type: 'unavailable' });
      }
    }, 2500);
    return entry;
  },

  handlePlayerMessage(this: VisualSearchController, event: MessageEvent) {
    const msg = event.data;
    if (!msg || msg.rt !== 'visual-player') return;
    const entry = this.players.get(msg.id);
    if (!entry || event.origin !== entry.origin || event.source !== entry.frame.contentWindow) return;
    if (!entry.hello) {
      entry.hello = true;
      clearTimeout(entry.helloTimer);
      this.framePlayback = true;
    }
    if (Number.isFinite(msg.time)) entry.time = msg.time;
    entry.paused = msg.paused;
    entry.muted = msg.muted;
    entry.onMessage?.(msg);
  },

  commandPlayer(
    this: VisualSearchController,
    entry: PlayerEntry | null | undefined,
    cmd: string,
    extra: Record<string, unknown> = {}
  ) {
    if (!entry?.frame?.isConnected) return;
    try {
      entry.frame.contentWindow?.postMessage(
        { rt: 'visual-player', id: entry.id, cmd, ...extra },
        entry.origin
      );
    } catch {}
  },

  dropPlayer(this: VisualSearchController, entry?: PlayerEntry | null) {
    if (!entry) return;
    clearTimeout(entry.helloTimer);
    this.commandPlayer(entry, 'stop');
    this.players.delete(entry.id);
    entry.frame.remove();
  }
};
