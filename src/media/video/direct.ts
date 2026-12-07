import { ANY_EMBED, controlFrame, liteYouTube, youTubeLite } from '../embed-frames';
import {
  BLURRED,
  DETAIL_PLAYER,
  DIRECT_PREPARE_MS,
  DIRECT_TRIAL_MS,
  EMBED_TRIAL_MS,
  GESTURE_MS,
  PLAYERS
} from './constants';
import { mediaKind, postId } from './helpers';
import type { Videos } from './controller';
import type {
  DirectAccess,
  DirectEmbed,
  DirectGrant,
  DirectVideo,
  Embed,
  EventPath,
  Frame,
  Player,
  VideoEl
} from './types';

export const directMethods = {
  refreshDirect(this: Videos) {
    if (!this.readDirect) return;
    Promise.resolve(this.readDirect()).then(
      (value) => this.setDirect(value),
      () => {}
    );
  },
  // true (original players only) or {core, origins}: extra providers count only once granted.
  // Unknown (the background did not answer) changes nothing.
  setDirect(this: Videos, value?: DirectAccess) {
    if (value == null) return;
    const covers = (frame: Frame) => Boolean(this.directReady && this.grantedFrame(frame)),
      before = new Map([...this.frames].map(([frame]) => [frame, covers(frame)]));
    this.directReady = value === true || (value as DirectGrant | null)?.core === true;
    this.directOrigins = new Set(
      Array.isArray((value as DirectGrant | null)?.origins)
        ? (value as DirectGrant).origins.filter((origin): origin is string => typeof origin === 'string')
        : []
    );
    // The first answer is where the page starts from: nothing was taken or given back yet.
    const first = !this.directKnown;
    this.directKnown = true;
    if (first) return;
    if (this.ePreview?.ytDirect && !(this.directReady && this.originGranted('https://www.youtube.com')))
      this.stopEmbed();
    for (const [frame, state] of [...this.frames]) {
      const now = covers(frame);
      if (now === before.get(frame) || !frame.isConnected) continue;
      if (now) this.takeBack(frame, state);
      else this.letGo(frame, state);
    }
  },
  // Post opened directly (docs/video-control-spec.md): the post's own native video on the tab's first page follows
  // videoDirectOpen until the reader uses its controls. Posts reached in-app or by continuation are never managed.
  directPlayer(this: Videos) {
    if (!this.landing) return null;
    const id = postId(this.win.location.pathname);
    if (id !== this.landing) {
      this.landing = '';
      this.endDirect();
      return null;
    }
    if (this.directOpen === 'default' || this.direct?.ended || this.pending?.saved?.id === id) return null;
    return ([
      ...this.doc.querySelectorAll(`[player-type="${DETAIL_PLAYER}"][post-id="t3_${id}"]:is(${PLAYERS})`)
    ].find((node) => !node.closest('shreddit-comment') && mediaKind(node) !== 'gif') ||
      null) as Player | null;
  },
  directState(this: Videos, player: Player) {
    const state = this.direct;
    return state && !state.ended && state.player === player && this.landing && this.directPlayer() === player
      ? state
      : null;
  },
  directManaged(this: Videos, video: VideoEl) {
    const state = this.direct;
    return Boolean(state && !state.ended && state.mode !== 'paused' && state.video === video);
  },
  endDirect(this: Videos) {
    const state = this.direct;
    if (!state || state.ended) return;
    state.ended = true;
    this.win.clearTimeout(state.prepareTimer);
    this.hideSoundPrompt(state.player);
  },
  applyDirect(this: Videos) {
    const player = this.directPlayer();
    if (!player) return;
    let state = this.direct;
    if (!state || state.player !== player) {
      this.win.clearTimeout(state?.prepareTimer);
      state = this.direct = { player, video: null, mode: this.directOpen, phase: 'start', ended: false };
    }
    this.attach(player);
    const video = this.video(player);
    if (!video) return;
    if (state.video !== video) {
      state.video = video;
      state.requested = false;
      state.phase = 'start';
    }
    if (state.mode === 'paused') {
      if (!video.paused && !this.started.has(video)) this.block(player, video);
      return;
    }
    if (!video.paused) {
      this.directPlay(player, video);
      return;
    }
    // Like Reddit's own autoplay, a video scrolled out of view (a reload keeps the scroll position) waits until it is seen.
    if (state.requested || this.outsideViewport(player)) return;
    if (video.readyState < 1) {
      // Reddit loads the source itself as it starts; ask its own loader only if nothing has arrived after a moment.
      if (!state.prepareTimer)
        state.prepareTimer = this.win.setTimeout(() => {
          if (this.direct === state && !state.ended && state.video?.readyState! < 1)
            player.dispatchEvent(new this.win.Event('rt-prepare-detail-video', { bubbles: true }));
        }, DIRECT_PREPARE_MS);
      return;
    }
    state.requested = true;
    delete player.dataset.rtAutoplayBlocked;
    video.muted = true;
    this.play(player, video)?.catch?.(() => {
      if (this.direct === state) state.requested = false;
    });
  },
  // A play of the managed video: Stay paused stops anything the reader did not start; the other choices let it run
  // whatever the feed start option says, muted or trying for sound.
  directPlay(this: Videos, player: Player, video: VideoEl) {
    const state = this.directState(player);
    if (!state || state.video !== video) return false;
    if (state.mode === 'paused') {
      if (this.userStarted(player)) {
        this.endDirect();
        return false;
      }
      this.block(player, video);
      return true;
    }
    delete player.dataset.rtAutoplayBlocked;
    if (state.mode === 'muted') {
      if (!video.muted) video.muted = true;
      state.phase = 'playing';
    } else if (state.phase === 'start') this.directSound(state);
    this.exclusive(video);
    return true;
  },
  directKeepsMuted(this: Videos, player: Player, video: VideoEl) {
    const state = this.directState(player);
    if (!state || state.mode !== 'muted' || state.video !== video || video.muted || this.userStarted(player))
      return false;
    video.muted = true;
    return true;
  },
  // Before any interaction the browser decides whether sound may play (measured: Chrome pauses a playing video that is
  // unmuted, and refuses an unmuted play()). Try it on the playing video; if refused, play muted and turn the sound on at
  // the first click, tap or key press on the page.
  directSound(this: Videos, state: DirectVideo) {
    const { player, video } = state as DirectVideo & { video: VideoEl };
    if (!this.hasAudio(player, video)) {
      state.phase = 'playing';
      return;
    }
    const policy = this.win.navigator?.getAutoplayPolicy?.(video);
    if (policy === 'allowed-muted' || policy === 'disallowed') {
      this.directFallback(state);
      return;
    }
    state.phase = 'trial';
    video.volume = this.targetVolume(video);
    video.muted = false;
    if (video.paused) {
      this.directFallback(state);
      return;
    }
    this.win.setTimeout(() => {
      if (this.direct !== state || state.phase !== 'trial') return;
      if (video.paused || video.muted) {
        this.directFallback(state);
        return;
      }
      state.phase = 'playing';
      // Reddit's own volume state follows, as its sound button does, so its controls show the sound on.
      player.dispatchEvent(new this.win.Event('rt-video-sound', { bubbles: true }));
    }, DIRECT_TRIAL_MS);
  },
  directFallback(this: Videos, state: DirectVideo) {
    if (state.ended || state.phase === 'fallback') return;
    state.phase = 'fallback';
    const { player, video } = state as DirectVideo & { video: VideoEl };
    video.muted = true;
    if (video.paused) this.play(player, video)?.catch?.(() => {});
    if (state.mode === 'sound') this.showSoundPrompt(player);
  },
  // Browsers refuse sound until the reader has interacted with the page (a new tab, a typed address, a link from another
  // site). Play with sound then plays muted, and says so the way YouTube does: a button on the player. Its click (like
  // any click or key away from the player) is the interaction that lets the sound on (directGesture).
  showSoundPrompt(this: Videos, target: HTMLElement) {
    this.hideSoundPrompt();
    const doc = this.doc,
      win = this.win,
      button = doc.createElement('button');
    button.type = 'button';
    button.dataset.rtUi = 'direct-sound';
    button.setAttribute('aria-label', 'Turn on sound');
    button.innerHTML =
      '<svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M9.2 3.2 5.3 6.6H2.6a.9.9 0 0 0-.9.9v5a.9.9 0 0 0 .9.9h2.7l3.9 3.4a.9.9 0 0 0 1.5-.7V3.9a.9.9 0 0 0-1.5-.7Zm9 4.1-1.3-1.3-2.1 2.2-2.1-2.2-1.3 1.3 2.1 2.2-2.1 2.1 1.3 1.3 2.1-2.1 2.1 2.1 1.3-1.3-2.1-2.1 2.1-2.2Z"/></svg><span>Turn on sound</span>';
    Object.assign(button.style, {
      position: 'fixed',
      zIndex: '2147482000',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
      height: '32px',
      padding: '0 12px',
      border: '0',
      borderRadius: '999px',
      background: 'rgba(0,0,0,.72)',
      color: '#fff',
      font: '600 13px/1 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
      cursor: 'pointer',
      boxShadow: '0 1px 4px rgba(0,0,0,.3)'
    });
    const place = () => {
      if (!target.isConnected) {
        this.hideSoundPrompt();
        return;
      }
      const box = target.getBoundingClientRect(),
        shown = box.height > 0 && box.bottom > 40 && box.top < win.innerHeight - 40;
      button.hidden = !shown;
      button.style.left = Math.round(box.left + 12) + 'px';
      button.style.top = Math.round(Math.max(box.top, 0) + 12) + 'px';
    };
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.hideSoundPrompt();
    });
    win.addEventListener('scroll', place, { passive: true, capture: true });
    win.addEventListener('resize', place, { passive: true });
    (doc.body || doc.documentElement).append(button);
    place();
    this.soundPrompt = { button, target, place };
  },
  hideSoundPrompt(this: Videos, target: HTMLElement | null = null) {
    const prompt = this.soundPrompt;
    if (!prompt || (target && prompt.target !== target)) return;
    this.soundPrompt = null;
    prompt.button.remove();
    this.win.removeEventListener('scroll', prompt.place, { capture: true });
    this.win.removeEventListener('resize', prompt.place);
  },
  directGesture(this: Videos, event: PointerEvent, path: EventPath) {
    const state = this.direct;
    if (!state || state.ended) return;
    if (path.includes(state.player)) {
      this.endDirect();
      return;
    }
    if (state.phase !== 'fallback' || !(event.type === 'click' || event.type === 'keydown')) return;
    const activation = this.win.navigator?.userActivation;
    if (activation && !activation.isActive) return;
    const { player, video } = state as DirectVideo & { video: VideoEl };
    this.endDirect();
    if (!player.isConnected || video.paused || !video.muted || this.outsideViewport(player)) return;
    this.started.add(video);
    this.fadeIn(video, this.targetVolume(video), player);
  },
  // Post opened directly, for the post's own embedded player (docs/video-control-spec.md, Media playback fixes): the
  // same landing as the native video, driven through the page bridge (YouTube), the provider's protocol, or the frame
  // script, until the reader uses that player.
  directEmbedTarget(this: Videos) {
    if (!this.landing || this.directOpen === 'default' || this.directEmbed?.ended) return null;
    const id = postId(this.win.location.pathname);
    if (id !== this.landing || this.embedPending || this.pending?.saved?.id === id) return null;
    return (
      [...this.doc.querySelectorAll<HTMLElement>(`shreddit-post[id="t3_${id}"] ${ANY_EMBED}`)].find(
        (embed) => this.isDetailEmbed(embed) && !embed.closest(BLURRED)
      ) || null
    );
  },
  applyDirectEmbed(this: Videos, fromScroll = false) {
    if (this.dead || !this.active) return;
    if (!fromScroll) this.directEmbedNone = false;
    const embed = this.directEmbedTarget();
    if (!embed) {
      if (fromScroll) this.directEmbedNone = true;
      return;
    }
    let st = this.directEmbed;
    if (!st || st.embed !== embed) {
      this.endDirectEmbed();
      st = this.directEmbed = { embed, frame: null, mode: this.directOpen, phase: 'start', ended: false };
    }
    if (st.mode === 'paused') {
      this.directEmbedHold(st);
      return;
    }
    if (st.phase !== 'start' || this.doc.hidden || this.outsideViewport(embed)) return;
    // Sound is tried unless the browser says up front that it would refuse (Firefox's getAutoplayPolicy); refused, it
    // plays muted and the sound comes with the first click, tap or key press.
    const policy = this.win.navigator?.getAutoplayPolicy?.('mediaelement');
    const sound = st.mode === 'sound' && policy !== 'allowed-muted' && policy !== 'disallowed';
    if (liteYouTube(embed)) {
      if (!youTubeLite(embed)) return;
      embed.dataset.rtStart = '0';
      embed.dataset.rtMuted = String(!sound);
      if (embed.dispatchEvent(new this.win.Event('rt-embed-continue', { bubbles: true, cancelable: true })))
        return;
    } else {
      const frame = controlFrame(embed, sound ? 'audible' : 'muted');
      if (!frame || frame.dataset.rtParked) return;
      st.frame = frame;
      const state = this.frameState(frame);
      if (state.kind !== 'flags' || this.expectDirect(frame)) {
        if (state.kind === 'playerjs' && !state.readySeen && !state.direct)
          state.pendingStart = { src: frame.getAttribute('src'), sound };
        if (sound) this.soundOn(frame);
        else this.command(frame, 'mute');
        this.command(frame, 'play');
      }
    }
    st.phase = sound ? 'trial' : st.mode === 'sound' ? 'fallback' : 'playing';
    if (sound) st.trialTimer = this.win.setTimeout(() => this.directEmbedCheck(st), EMBED_TRIAL_MS);
  },
  // Stay paused: Reddit does not start a YouTube embed; a frame is told to wait on its first frame, or paused when it
  // reports a start; a player that starts by itself and cannot be driven stays unloaded behind its still until tapped.
  directEmbedHold(this: Videos, st: DirectEmbed) {
    if (st.held) return;
    const embed = st.embed;
    if (liteYouTube(embed)) {
      st.held = true;
      return;
    }
    const frame = controlFrame(embed);
    if (!frame) return;
    st.frame = frame;
    st.held = true;
    if (this.expectDirect(frame)) {
      this.command(frame, 'pause');
      return;
    }
    if (this.frameState(frame).kind === 'flags' && !frame.dataset.rtParked) this.park(embed, frame);
  },
  directEmbedCheck(this: Videos, st: DirectEmbed) {
    if (this.directEmbed !== st || st.ended || st.phase !== 'trial') return;
    const embed = st.embed;
    if (liteYouTube(embed)) {
      embed.dispatchEvent(new this.win.Event('rt-embed-snapshot', { bubbles: true }));
      if (embed.dataset.rtEmbedState === 'playing' && embed.dataset.rtEmbedMuted === 'false') {
        st.phase = 'playing';
        return;
      }
    } else {
      const state = st.frame && this.frames.get(st.frame);
      if (state?.reported === 'play' && state.progress?.muted !== true) {
        st.phase = 'playing';
        return;
      }
    }
    this.directEmbedFallback(st);
  },
  directEmbedFallback(this: Videos, st: DirectEmbed) {
    if (st.ended || st.phase === 'fallback') return;
    st.phase = 'fallback';
    this.win.clearTimeout(st.trialTimer);
    const embed = st.embed;
    if (liteYouTube(embed)) {
      const time = Number(embed.dataset.rtEmbedTime);
      embed.dataset.rtStart = String(Number.isFinite(time) && time >= 0 ? time : 0);
      embed.dataset.rtMuted = 'true';
      embed.dispatchEvent(new this.win.Event('rt-embed-continue', { bubbles: true, cancelable: true }));
    } else if (st.frame?.isConnected) {
      this.command(st.frame, 'mute');
      this.command(st.frame, 'play');
    }
    if (st.mode === 'sound') this.showSoundPrompt(embed);
  },
  directEmbedBlocks(this: Videos, embed?: Embed, user = false) {
    const st = this.directEmbed;
    if (!st || st.ended || st.mode !== 'paused' || st.embed !== embed) return false;
    if (user || (performance.now() - this.gesture.at < GESTURE_MS && this.gesture.path.includes(embed))) {
      this.endDirectEmbed();
      return false;
    }
    return true;
  },
  directEmbedGesture(this: Videos, event: PointerEvent, path: EventPath) {
    const st = this.directEmbed;
    if (!st || st.ended) return;
    if (
      path.includes(st.embed) ||
      !st.embed.isConnected ||
      postId(this.win.location.pathname) !== this.landing
    ) {
      this.endDirectEmbed();
      return;
    }
    if (st.phase !== 'fallback' || !(event.type === 'click' || event.type === 'keydown')) return;
    const activation = this.win.navigator?.userActivation;
    if (activation && !activation.isActive) return;
    this.endDirectEmbed();
    if (this.outsideViewport(st.embed)) return;
    if (liteYouTube(st.embed)) {
      st.embed.dispatchEvent(new this.win.Event('rt-embed-snapshot', { bubbles: true }));
      if (st.embed.dataset.rtEmbedState === 'playing') this.embedSound(st.embed);
    } else if (st.frame?.isConnected && this.frames.get(st.frame)?.reported !== 'pause') {
      this.soundOn(st.frame);
      this.command(st.frame, 'play');
    }
  },
  endDirectEmbed(this: Videos) {
    const st = this.directEmbed;
    if (!st || st.ended) return;
    st.ended = true;
    this.win.clearTimeout(st.trialTimer);
    this.hideSoundPrompt(st.embed);
  }
};
