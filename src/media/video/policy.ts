import { env } from './env';
import { ANY_EMBED, youTubeFrame } from '../embed-frames';
import { levelMessages } from '../embed-protocol';
import { DETAIL_PLAYER, PLAYERS, kinds } from './constants';
import { mediaKind, viewMode } from './helpers';
import type { Videos } from './controller';
import type { Embed, Frame, LevelReport, MediaKind, Player, Preview, SavedVolume, VideoEl } from './types';

export const policyMethods = {
  syncDirectEnhancements(this: Videos, frame: Frame) {
    if (!this.frames.get(frame)?.direct) return;
    this.postDirect(frame, 'loop', { policy: this.loopPolicy });
    this.postDirect(frame, 'hold2x', { enabled: this.holdFor2x });
    this.postLevel(frame);
  },
  configure(this: Videos, settings?: Partial<RTSettings> | null) {
    const before = this.choice;
    this.settings = settings || {};
    this.choice = env.videoSettings(this.settings);
    if (this.configured && this.directOpen !== (before.videoDirectOpen || 'default')) {
      this.endDirect();
      this.endDirectEmbed();
      this.landing = '';
    }
    const root = this.doc.documentElement;
    root?.toggleAttribute?.('data-rt-embed-override', this.startMode('embed') !== 'default');
    if (this.streamQuality === 'auto') root?.removeAttribute?.('data-rt-stream-quality');
    else root?.setAttribute?.('data-rt-stream-quality', this.streamQuality);
    if (this.isPassive()) {
      this.deactivate();
      this.configured = true;
      return;
    }
    const reactivating = !this.active && this.configured;
    if (!this.active) this.activate();
    const active = this.hovered || this.ePreview?.embed,
      kind = mediaKind(active);
    if (active && this.startMode(kind, before) !== this.startMode(kind)) this.stopHover();
    if (this.startMode('gif', before) !== this.startMode('gif'))
      for (const player of [...this.loops.keys()]) this.stopLoop(player);
    if (this.startMode('embed') !== 'preview' && this.startMode('embed', before) === 'preview') {
      for (const embed of this.doc.querySelectorAll<HTMLElement>(ANY_EMBED)) this.dropShield(embed);
    }
    if (this.startMode('embed') === 'default' && this.startMode('embed', before) !== 'default') {
      for (const [embed, obs] of this.watchedEmbeds) {
        obs.disconnect();
        this.watchedEmbeds.delete(embed);
      }
      this.releaseParkedEmbeds();
    }
    if (!this.holdFor2x) this.endHold2x(false);
    if (this.scrollAway !== 'mini') this.exitMini(false);
    if (this.scrollAway === 'default') {
      this.embedAway.clear();
      this.away = new WeakMap();
      for (const node of [...this.managedViewport]) this.manageViewport(node, false);
    }
    if (!this.continueOnOpen) {
      this.clearHandoff();
      this.clearEmbedHandoff();
    } else if (!this.configured) this.restoreHandoff();
    if (this.pending?.saved?.id && this.pending.saved.id === this.landing) this.landing = '';
    for (const [frame, state] of this.frames)
      if (frame.isConnected && state.direct) this.syncDirectEnhancements(frame);
    this.configured = true;
    this.scan();
    if (reactivating && this.directReady) {
      for (const [frame] of this.frames) if (this.grantedFrame(frame)) this.postDirect(frame, 'attach');
    }
    // Visibility reports that arrived before the settings did still choose the in-view preview.
    if (this.inView) this.settle();
    else if (this.viewing || this.ePreview?.view) this.stopHover();
    this.recheckPointer();
    for (const player of this.players) {
      const video = this.video(player);
      if (!video) continue;
      if (mediaKind(player) !== 'gif') {
        this.applyLoopPolicy(player, video);
        if (
          this.volumeMemory &&
          this.savedVolume &&
          !this.previews.get(player)?.active &&
          !this._lastAttached?.has(player)
        )
          this.applySavedVolume(player, video, false);
      }
      if (
        this.blocksStart(player) &&
        !video.paused &&
        !this.started.has(video) &&
        !this.continued.has(video) &&
        !this.loops.has(player) &&
        !this.directManaged(video)
      ) {
        this.block(player, video);
      }
    }
  },
  get touch() {
    this.touchQuery ||= this.win.matchMedia?.('(hover: none) and (pointer: coarse)');
    return this.touchQuery?.matches === true;
  },
  // Whether a start Reddit makes by itself is stopped. Autoplay and Preview choose among feed and comment media only,
  // so a post's own video or GIF keeps Reddit's start there (blocking it left it paused for good, measured
  // 2026-11-23); Only when I press Play stops it everywhere.
  blocksStart(this: Videos, player: Player, kind: MediaKind = mediaKind(player)) {
    const mode = this.startMode(kind);
    return mode !== 'default' && (mode === 'play' || player.getAttribute?.('player-type') !== DETAIL_PLAYER);
  },
  get clickAction() {
    return this.choice.mediaClickAction;
  },
  get clickAudio() {
    return this.choice.clickAudio;
  },
  get singleVideo() {
    return this.choice.singleVideo === true;
  },
  get volumeMemory() {
    return this.choice.volumeMemory === true;
  },
  get scrollAway() {
    return this.choice.videoScrollAway;
  },
  get pauseAway() {
    return this.choice.videoScrollAway === 'pause';
  },
  get unmutePreview() {
    return this.choice.clickAudio === 'unmute';
  },
  get continueOnOpen() {
    return this.choice.videoOpenPost === 'position' || this.choice.videoOpenPost === 'start';
  },
  get restartPreview() {
    return this.choice.videoOpenPost === 'start';
  },
  get cardClickAudio() {
    return this.choice.cardClickAudio || 'keep';
  },
  get directOpen() {
    return this.choice.videoDirectOpen || 'default';
  },
  // Whether media carried into its post should have sound. A click on the video itself (openPost sets this.opening)
  // follows clickAudio; a click on the card around it (title, body, whitespace) follows cardClickAudio.
  wantOpenSound(this: Videos, wasMuted?: boolean, { isPreview = false } = {}) {
    if (this.opening || !this.cardOpen) return wasMuted ? this.unmutePreview : true;
    const policy = this.cardClickAudio;
    if (policy === 'unmute') return true;
    if (policy === 'muted') return false;
    return isPreview ? this.unmutePreview : !wasMuted;
  },
  get holdFor2x() {
    return this.choice.holdFor2x === true;
  },
  get loopPolicy() {
    return this.choice.loopPolicy;
  },
  get streamQuality() {
    return this.choice.streamQuality;
  },
  blockEmbedLinks(this: Videos, feed?: boolean) {
    return (
      this.choice.embedBlockLinks === 'both' || this.choice.embedBlockLinks === (feed ? 'feed' : 'posts')
    );
  },
  get inView() {
    return kinds.some((kind) => viewMode(this.startMode(kind), this.touch));
  },
  playback(this: Videos, video: VideoEl) {
    return {
      time: video.currentTime,
      muted: video.muted,
      volume: this.fading.get(video) ?? video.volume,
      rate: video.playbackRate
    };
  },
  targetVolume(this: Videos, video: VideoEl) {
    if (this.volumeMemory && this.savedVolume && this.savedVolume.volume > 0) return this.savedVolume.volume;
    return video.volume > 0 ? video.volume : 0.5;
  },
  hasAudio(this: Videos, player?: Player | null, video?: VideoEl | null) {
    if (player?.hasAudio === false || player?.getAttribute?.('has-audio') === 'false') return false;
    if (video && video.mozHasAudio === false) return false;
    const muteBtn = player?.shadowRoot?.querySelector?.<HTMLButtonElement>('.mute-button');
    if (muteBtn && (muteBtn.disabled || muteBtn.getAttribute('aria-disabled') === 'true')) return false;
    return true;
  },
  // What volume memory has for an embedded player (docs/video-control-spec.md, L1–L10). Its volume is never 0, which a
  // player would show as unmuted at 0: silence is always the player's own mute.
  get embedLevel() {
    if (!this.volumeMemory || !this.savedVolume) return null;
    const { volume, muted } = this.savedVolume;
    return { volume: volume > 0 ? volume : 0, muted: muted === true || !(volume > 0) };
  },
  // Each player takes the remembered level once, and again only after another video changed it.
  takesLevel(this: Videos, player: object) {
    if (!this.embedLevel || this.levelled.get(player) === this.levelRevision) return false;
    this.levelled.set(player, this.levelRevision);
    return true;
  },
  rememberedEmbedVolume(this: Videos, embed: Embed) {
    if (!this.takesLevel(embed)) return;
    const { volume, muted } = this.embedLevel!;
    embed.dataset.rtTargetVolume = String(volume);
    embed.dataset.rtTargetMuted = String(muted);
    embed.dispatchEvent(new this.win.Event('rt-embed-volume', { bubbles: true }));
  },
  // The same for other providers' frames. A frame with our script applies it by itself.
  rememberedFrameVolume(this: Videos, frame: Frame) {
    const state = this.frameState(frame);
    if (state.direct || state.kind === 'flags' || !this.takesLevel(frame)) return;
    const { volume, muted } = this.embedLevel!;
    state.commandAt = this.win.performance.now();
    for (const data of levelMessages(state.kind, { volume, muted })) this.post(frame, data);
  },
  // A YouTube preview plays muted at the remembered level, so its own unmute button (or ours) brings that level, not
  // YouTube's 100, which would then be remembered as the viewer's (measured in Brave 2026-12-03).
  markPreviewLevel(this: Videos, embed: Embed) {
    const level = this.volumeMemory && this.savedVolume?.volume! > 0 ? this.savedVolume!.volume : null;
    if (level !== null) embed.dataset.rtPreviewLevel = String(level);
    else delete embed.dataset.rtPreviewLevel;
  },
  // The viewer asked for sound: a remembered mute ends.
  wantsSound(this: Videos) {
    if (this.embedLevel?.muted) this.keepLevel({ volume: this.embedLevel.volume || 0.5, muted: false });
  },
  // A YouTube player plays with sound: at its own volume, or the remembered one.
  embedSound(this: Videos, embed: Embed) {
    this.wantsSound();
    this.rememberedEmbedVolume(embed);
    const ytFrame = youTubeFrame(embed);
    if (ytFrame && this.frames.get(ytFrame)?.direct) this.postDirect(ytFrame, 'play');
    embed.dispatchEvent(new this.win.Event('rt-embed-sound', { bubbles: true }));
  },
  // The viewer changed the level inside an embed. 0 is a mute: the last audible volume is kept for when sound returns.
  recordEmbedLevel(this: Videos, player: HTMLElement, { volume, muted }: LevelReport) {
    if (
      !this.volumeMemory ||
      !Number.isFinite(volume) ||
      volume! < 0 ||
      volume! > 1 ||
      typeof muted !== 'boolean'
    )
      return;
    const audible = volume! > 0 ? volume! : this.savedVolume?.volume! > 0 ? this.savedVolume!.volume : 1,
      next = { volume: audible, muted: muted || volume === 0 };
    if (this.savedVolume?.volume !== next.volume || this.savedVolume?.muted !== next.muted)
      this.keepLevel(next, player);
    this.levelled.set(player, this.levelRevision);
  },
  keepLevel(this: Videos, value: SavedVolume, source: HTMLElement | null = null) {
    this.savedVolume = value;
    this.levelRevision++;
    this.win.clearTimeout(this.volumeSaveTimer!);
    this.volumeSaveTimer = this.win.setTimeout(() => this.saveVolume(this.savedVolume), 150);
    this.shareLevel(source);
  },
  // Controlled frames keep the level themselves, for their next start.
  shareLevel(this: Videos, source: HTMLElement | null = null) {
    for (const [frame, state] of this.frames)
      if (state.direct && frame !== source) this.postLevel(frame, true);
  },
  postLevel(this: Videos, frame: Frame, later = false) {
    if (!this.volumeMemory) return;
    const level = this.embedLevel || { volume: 0, muted: false };
    this.postDirect(frame, 'volume', { ...level, later });
  },
  // Another tab (or window) changed it.
  takeSaved(this: Videos, value?: SavedVolume | null) {
    if (!value || (value.volume === this.savedVolume?.volume && value.muted === this.savedVolume?.muted))
      return;
    this.savedVolume = value;
    this.levelRevision++;
    this.shareLevel();
  },
  applySavedVolume(this: Videos, player: Player, video: VideoEl | null, allowUnmute = false) {
    if (!this.volumeMemory || !this.savedVolume || !video || mediaKind(player) === 'gif') return;
    const { volume, muted } = this.savedVolume;
    // The level only: never 0 (silence is a mute) and never a change of mute, which stays Reddit's or the viewer's.
    if (Number.isFinite(volume) && volume > 0 && volume <= 1) {
      if (player?.matches?.(PLAYERS)) {
        player.dataset.rtTargetVolume = String(volume);
        player.dispatchEvent(new this.win.Event('rt-video-volume', { bubbles: true }));
      }
      if (video.volume !== volume) video.volume = volume;
    }
    if (allowUnmute && !muted && volume > 0 && this.hasAudio(player, video)) {
      video.muted = false;
    } else if (allowUnmute && muted) {
      video.muted = true;
    }
  },
  recordVolume(this: Videos, video: VideoEl | null) {
    if (!this.volumeMemory || !video || !Number.isFinite(video.volume)) return;
    const next = { volume: Math.max(0, Math.min(1, video.volume)), muted: Boolean(video.muted) };
    if (next.volume !== this.savedVolume?.volume || next.muted !== this.savedVolume?.muted)
      this.keepLevel(next);
  }
} satisfies ThisType<Videos>;
