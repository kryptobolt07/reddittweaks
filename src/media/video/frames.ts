import { env } from './env';
import { ANY_EMBED, allowAutoplay, embedOfFrame } from '../embed-frames';
import { flagged, frameKind, frameMessage } from '../embed-protocol';
import { HELLO_MS, PROBE_MS } from './constants';
import type { Videos } from './controller';
import type { Embed, Frame, FrameCommand, FrameEvent, FrameState, Layout, LevelReport } from './types';

export const framesMethods = {
  post(this: Videos, frame: Frame, data: string) {
    try {
      frame.contentWindow?.postMessage(
        data,
        new URL(frame.getAttribute('src') || '', this.win.location.href).origin
      );
    } catch {}
  },
  embedOrigin(this: Videos, frame: Frame) {
    return env.embedHosts?.playerOrigin(frame.getAttribute('src')) || '';
  },
  postDirect(this: Videos, frame: Frame, rtMedia: string, fields?: object) {
    const origin = this.embedOrigin(frame);
    if (origin) frame.contentWindow?.postMessage({ rtMedia, ...fields }, origin);
  },
  held(this: Videos, state: FrameState) {
    return Boolean(
      state.direct ||
        (this.directReady &&
          state.kind === 'flags' &&
          !state.lapsed &&
          state.frame &&
          this.grantedFrame(state.frame))
    );
  },
  // A supported player address whose provider is covered by the current grant (the original players, or an extra
  // provider granted host by host).
  grantedFrame(this: Videos, frame: Frame) {
    const src = frame.dataset.rtParked ? frame.dataset.rtSrc : frame.getAttribute('src');
    return this.originGranted(env.embedHosts?.playerOrigin(src || ''));
  },
  originGranted(this: Videos, origin?: string) {
    return Boolean(origin && (!env.embedHosts?.isExtra?.(origin) || this.directOrigins.has(origin)));
  },
  // Reddit's own lite-youtube creates its iframe only when activated, inside its shadow root: the scan never registers
  // it, so its hello is matched here.
  findFrame(this: Videos, source: MessageEventSource) {
    for (const embed of this.doc.querySelectorAll<HTMLElement>(ANY_EMBED)) {
      const lite = embed.shadowRoot?.querySelector('lite-youtube');
      for (const frame of [
        ...(embed.shadowRoot?.querySelectorAll('iframe') || []),
        ...(lite?.shadowRoot?.querySelectorAll('iframe') || []),
        ...(lite?.querySelectorAll('iframe') || [])
      ])
        if (frame.contentWindow === source) return frame;
    }
    return null;
  },
  // A frame the extension can drive from inside (its frame script said hello), or one expected to (Direct embed controls
  // granted and a supported player address) until it says hello or HELLO_MS pass without one. Such a player keeps its
  // own picture and controls: no still, cover or click layer is put over it.
  expectDirect(this: Videos, frame: Frame) {
    const state = this.frameState(frame);
    if (state.direct) return true;
    if (!this.directReady || state.noHello || state.lapsed) return false;
    if (!this.grantedFrame(frame)) return false;
    if (!frame.dataset.rtParked && !state.helloTimer)
      state.helloTimer = this.win.setTimeout(() => {
        state.helloTimer = null;
        if (state.direct || !frame.isConnected || frame.dataset.rtParked || this.dead) return;
        state.noHello = true;
        const embed = embedOfFrame(frame);
        if (
          this.active &&
          embed?.matches?.(ANY_EMBED) &&
          this.feedEmbed(embed) &&
          this.startMode('embed') !== 'default'
        )
          this.syncIdleEmbed(embed);
      }, HELLO_MS);
    return true;
  },
  dropCover(this: Videos, embed: Embed) {
    embed.shadowRoot?.querySelector('[data-rt-parked-cover]')?.remove();
  },
  // What a player that just loaded should do: feed players wait (on their first frame) unless chosen; others play.
  idleChoice(this: Videos, frame: Frame) {
    const embed = embedOfFrame(frame);
    if (!embed?.matches?.(ANY_EMBED) || !this.feedEmbed(embed)) return 'play';
    return this.ePreview?.embed === embed || embed.dataset.rtEmbedUsed === '1' ? 'play' : 'pause';
  },
  framePolicy(this: Videos, frame: Frame, block?: boolean, force = false) {
    const state = this.frameState(frame);
    if (!force && state.block === block) return;
    state.block = block;
    this.postDirect(frame, 'policy', { block });
  },
  framePlayback(
    this: Videos,
    frame: Frame,
    state: FrameState,
    kind?: FrameEvent,
    user = false,
    restore = false
  ) {
    const embed = embedOfFrame(frame),
      pending = this.embedPending;
    if (kind === 'play' || kind === 'pause') {
      state.reported = kind;
      if (this.ePreview?.embed === embed) this.ePreview!.playing = kind === 'play';
    }
    if (kind === 'pause') {
      state.playing = false;
      if (this.directEmbed?.frame === frame && this.directEmbed.phase === 'trial')
        this.directEmbedFallback(this.directEmbed);
    }
    if (kind !== 'play') return;
    if (restore || (state.restoringUntil && this.win.performance.now() < state.restoringUntil)) {
      if (
        state.restoringPaused &&
        !user &&
        this.ePreview?.embed !== embed &&
        embed?.dataset.rtEmbedUsed !== '1'
      ) {
        if (!state.direct) this.command(frame, 'pause');
        state.playing = false;
        return;
      }
      state.playing = true;
      return;
    }
    state.played = true;
    state.playing = true;
    if (this.directEmbedBlocks(embed, user)) {
      this.command(frame, 'pause');
      return;
    }
    if (pending?.held) {
      if (pending.frame === frame) return;
      if (this.isDetailEmbed(embed)) {
        this.command(frame, 'pause');
        return;
      }
    }
    if (!embed?.matches?.(ANY_EMBED) || this.ePreview?.embed === embed) return;
    if (this.feedEmbed(embed) && embed.dataset.rtEmbedUsed !== '1' && !user) {
      if (this.startMode('embed') === 'play') {
        this.command(frame, 'pause');
        if (!this.expectDirect(frame)) this.cover(embed, true, true);
        return;
      }
      if (this.startMode('embed') === 'preview' && state.direct) {
        this.command(frame, 'pause');
        this.ensureShield(embed);
        return;
      }
    }
    embed.dataset.rtEmbedUsed = '1';
    this.dropShield(embed);
    if (this.feedEmbed(embed) && this.startMode('embed') !== 'default') this.watchFeedSound(embed);
    this.exclusive(embed);
    this.rememberedFrameVolume(frame);
  },
  // A player without our script reports its level. Ours and a preview's are not the viewer's.
  frameLevelReport(this: Videos, frame: Frame, state: FrameState, level: LevelReport) {
    const before = state.level;
    state.level = { volume: level.volume ?? before?.volume, muted: level.muted ?? before?.muted ?? false };
    if (!before || (before.volume === state.level.volume && before.muted === state.level.muted)) return;
    if (
      this.win.performance.now() - (state.commandAt ?? -Infinity) < 700 ||
      this.ePreview?.embed === embedOfFrame(frame)
    )
      return;
    this.recordEmbedLevel(frame, state.level);
  },
  frameState(this: Videos, frame: Frame) {
    let state: FrameState = this.frames.get(frame)!;
    if (!state) {
      state = { kind: frameKind(frame), queue: new Map(), frame };
      this.frames.set(frame, state);
      if (state.kind !== 'flags') this.subscribe(frame, state);
      state.load = () => {
        if (!this.active || this.frames.get(frame) !== state) return;
        if (frame.contentWindow) this.frameSources.set(frame.contentWindow, new WeakRef(frame));
        if (frame.dataset.rtParked) return;
        state.lapsed = false;
        this.framePolicy(frame, state.block, true);
        if (frame.dataset.rtWaiting === '1') {
          this.win.clearTimeout(state.drawTimer!);
          state.drawTimer = this.win.setTimeout(
            () => this.finishEmbedDraw(frame),
            this.held(state) ? 1800 : 400
          );
        }
        if (state.direct || state.kind === 'flags') return;
        this.subscribe(frame, state);
        this.win.clearTimeout(state.flushTimer);
        state.flushTimer = this.win.setTimeout(() => {
          state.flushTimer = 0;
          this.flushFrameCommands(frame, state, Boolean(state.readySeen));
        }, 300);
      };
      frame.addEventListener('load', state.load);
    }
    const source = frame.contentWindow;
    if (source && this.frameSources.get(source)?.deref() !== frame)
      this.frameSources.set(source, new WeakRef(frame));
    return state;
  },
  dropFrameState(this: Videos, frame?: Frame | null) {
    const state = frame && this.frames.get(frame);
    if (!state) return;
    for (const timer of [state.helloTimer, state.drawTimer, state.flushTimer, state.probeTimer])
      this.win.clearTimeout(timer!);
    frame.removeEventListener('load', state.load!);
    delete frame.dataset.rtDirect;
    this.frames.delete(frame);
    if (frame.contentWindow) this.frameSources.delete(frame.contentWindow);
  },
  flushFrameCommands(this: Videos, frame: Frame, state: FrameState, clear = true) {
    for (const messages of state.queue.values()) for (const data of messages) this.post(frame, data);
    if (clear) state.queue.clear();
  },
  subscribe(this: Videos, frame: Frame, state: FrameState) {
    if (state.kind === 'playerjs')
      for (const value of ['ready', 'play', 'pause', 'ended'])
        this.post(
          frame,
          JSON.stringify({
            context: 'player.js',
            version: '0.0.11',
            method: 'addEventListener',
            value,
            listener: 'rt-' + value
          })
        );
    else if (state.kind === 'vimeo')
      for (const value of ['ready', 'play', 'pause', 'ended', 'volumechange'])
        this.post(frame, JSON.stringify({ method: 'addEventListener', value }));
    else if (state.kind === 'youtube') this.post(frame, JSON.stringify({ event: 'listening', id: 'rt' }));
  },
  // Sends now and again once the player says it is ready (commands before that are dropped by these players).
  command(this: Videos, frame: Frame, method: FrameCommand, fields?: object) {
    const state = this.frameState(frame),
      sound = method === 'mute' || method === 'unmute';
    if (!state.direct && this.embedOrigin(frame)) {
      if (sound) state.directSound = method;
      else state.directPlayback = method;
    }
    if (!state.direct && state.kind === 'flags') return false;
    if (method === 'play') {
      state.played = true;
      state.playing = true;
    } else if (method === 'pause') {
      state.playing = false;
      state.pendingStart = null;
    }
    if (state.direct) {
      this.postDirect(frame, method, fields);
      return true;
    }
    if (sound) state.commandAt = this.win.performance.now();
    const messages = ([] as string[]).concat(frameMessage(state.kind, method)),
      channel = sound ? 'sound' : 'playback';
    for (const data of messages) this.post(frame, data);
    state.queue.delete(channel);
    state.queue.set(channel, messages);
    // Embedly relays player.js only for some providers: a player that never answers is driven by address flags instead.
    if (state.kind === 'playerjs' && !state.readySeen && !state.probe) {
      state.probe = true;
      this.post(
        frame,
        JSON.stringify({
          context: 'player.js',
          version: '0.0.11',
          method: 'getPaused',
          listener: 'rt-probe'
        })
      );
      state.probeTimer = this.win.setTimeout(() => {
        state.probeTimer = 0;
        if (state.readySeen || state.direct || !frame.isConnected) return;
        state.kind = 'flags';
        state.queue.clear();
        const preview = this.ePreview;
        if (preview?.active && preview.frame?.frame === frame) {
          preview.frame.kind = 'flags';
          this.labelEmbedSound(preview);
        }
        if (state.pendingStart && !frame.dataset.rtParked) {
          const { src, sound } = state.pendingStart;
          allowAutoplay(frame);
          frame.setAttribute('src', flagged(src!, sound));
        }
        state.pendingStart = null;
      }, PROBE_MS);
    }
    return true;
  },
  // Like Reddit's own YouTube and Vimeo placeholders: the post's preview image with a play button stands in for a
  // player that is not the one chosen to play. A player with no control protocol (RedGIFs plays itself, muted and
  // looping, as soon as it loads) is also unloaded, so it never downloads or plays unseen; one with controls stays
  // loaded and paused under the image (as YouTube's phone feed returns to the thumbnail), so it resumes where it was.
  park(this: Videos, embed: Embed, frame: Frame, keepCover = false, layout?: Layout | null) {
    if (frame.dataset.rtParked) return;
    delete frame.dataset.rtWaiting;
    delete frame.dataset.rtDirect;
    this.dropShield(embed);
    const state = this.frameState(frame);
    this.win.clearTimeout(state.helloTimer!);
    state.helloTimer = null;
    this.win.clearTimeout(state.drawTimer!);
    state.drawTimer = null;
    state.queue.clear();
    Object.assign(state, {
      rendered: false,
      direct: false,
      readySeen: false,
      probe: false,
      directSound: '',
      directPlayback: '',
      directSeek: null,
      pendingStart: null
    });
    frame.dataset.rtSrc = frame.getAttribute('src') || '';
    frame.dataset.rtParked = '1';
    frame.setAttribute('src', 'about:blank');
    this.cover(embed, false, keepCover, layout);
  }
};
