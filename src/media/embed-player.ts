/* Runs in allowlisted player frames after the user grants optional host access. */
import type { EmbedHostApi } from './embed-player-hosts';

interface EmbedAuth {
  authorized: boolean;
  holdFeed: boolean;
}

interface ResumeRequest {
  time: number;
  muted: boolean;
}

interface SeekRequest {
  time: number;
  paused?: boolean;
  muted?: boolean | null;
  restore?: boolean;
}

interface SeekHold {
  time: number;
  paused: boolean;
  until: number;
}

interface VideoLevel {
  volume: number;
  muted: boolean;
}

interface Hold2x {
  video: HTMLVideoElement;
  x: number;
  y: number;
  rate: number;
  engaged: boolean;
  pill: HTMLElement | null;
  timer: number | null;
}

(() => {
  'use strict';
  const { redditOrigins, wrapperOrigin, playerOrigin } = globalThis.RTEmbedHosts as EmbedHostApi;
  const ancestors = location.ancestorOrigins,
    top = ancestors?.length ? ancestors[ancestors.length - 1] : '';
  if (
    window.parent === window ||
    !playerOrigin(location.href) ||
    (ancestors?.length && !redditOrigins.includes(top))
  )
    return;
  const wrapper = location.origin === wrapperOrigin;
  const parents = window.parent === window.top ? redditOrigins : [wrapperOrigin];
  // The worker checks the browser-supplied tab URL and returns {authorized, holdFeed} (or bare true in unit tests).
  const authorize = (): Promise<EmbedAuth> =>
    (globalThis.browser || globalThis.chrome).runtime.sendMessage({ scope: 'rt-embed-player' }).then(
      (res) => {
        if (res === true) return { authorized: true, holdFeed: true };
        if (res && typeof res === 'object')
          return { authorized: res.authorized === true, holdFeed: res.holdFeed === true };
        return { authorized: false, holdFeed: false };
      },
      () => ({ authorized: false, holdFeed: false })
    );
  let ready = authorize();
  let discoveryObserver: MutationObserver | null = null,
    discoveryTimer: number | null = null;
  let allowed = false,
    parentOrigin = '',
    block = false,
    child: Window | null = null,
    childOrigin = '',
    childState: { playing?: boolean; rendered?: boolean } = {},
    playback = '',
    sound = '',
    announced = false;
  let waitingForVideo = false,
    pendingResume: ResumeRequest | null = null,
    pendingSeek: SeekRequest | null = null,
    childResume: ResumeRequest | null = null,
    childSeek: SeekRequest | null = null,
    seekHold: SeekHold | null = null,
    restoreUntil = -Infinity;
  let targetVolume: number | null = null,
    targetMuted = false,
    applied: HTMLVideoElement | null = null,
    commandAt = -Infinity,
    levelTimer: number | null = null,
    baseline = '',
    loopPolicy = 'default',
    hold2xEnabled = false,
    activeHold2x: Hold2x | null = null,
    suppressClickUntil = -Infinity;
  // While the Reddit page previews this player (preview on), a click on the video surface is reported as a tap instead
  // of toggling playback, and a click on the player's own controls as the viewer taking the player.
  let previewOn = false,
    lastInput = -Infinity,
    pressed = false,
    lastKept = -Infinity;
  // YouTube's mute and volume are its own (see embed-player-main.js): never its element, never a button.
  const ownSound = /(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname);
  const own = (command: string) =>
    !document.dispatchEvent(new CustomEvent('rt-player-own', { detail: command, cancelable: true }));
  const viewerActing = () => pressed || performance.now() - lastInput < 1500;
  // Muted by the page until the viewer, or the page, turns the sound on.
  // Once the viewer has pressed this player, its sound is theirs: a mute asked for earlier (sound) or remembered from
  // another player (targetMuted) is no longer imposed on its later play, load or volume events. Re-imposing it while a
  // YouTube video was still loading undid the viewer's unmute two or three times, and each re-mute was then recorded
  // as their own choice (measured in Brave 2026-12-03). A new preview hands it back.
  let owned = false;
  const keptMuted = () => allowed && (previewOn || (sound === 'mute' && !owned));
  const CONTROLS =
    'button,input,select,[role="button"]:not(a[href]),[role="slider"],[role="menu"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"],[role="dialog"],[role="listbox"],[role="option"]';
  // Player chrome of the common embed players (YouTube, video.js, Plyr, JW Player): a click there is the viewer using
  // the player, never a tap on the video.
  const CHROME =
    '.ytp-chrome-bottom,.ytp-chrome-top,.ytp-popup,.ytp-ce-element,.ytp-cards-teaser,.ytp-pause-overlay,.ytp-endscreen-content,.ytp-large-play-button,.ytp-watermark,.vjs-control-bar,.vjs-menu,.vjs-big-play-button,.plyr__controls,.plyr__menu,.jw-controls-backdrop~.jw-controlbar,.jw-controlbar,.jw-settings-menu,.jw-display-icon-container';
  const media = (): HTMLVideoElement | null => document?.querySelector?.('video') || null;
  // A player that starts by itself (RedGIFs) waits on its first frame until the Reddit page says play or pause, so an
  // idle feed card shows the real first frame instead of an image or a blank box. Without an answer within 3 s — or
  // immediately when holdFeed is false (passive default) — it plays as it would have; viewer input is never held back.
  let eligible = ancestors ? redditOrigins.includes(top) : true,
    acted = false,
    instructed = false,
    heldOnce = false,
    soundRevision = 0;
  // YouTube's embed UI (ytdVolumeControlsMuteIconButton) draws the unmuted speaker icon while a muted video is still
  // loading/buffering and flips to the muted icon only after playback starts (measured in Chrome 2026-12-03). Calling
  // mute() or syncVolume() there inverts YouTube's internal UI toggle; a CSS icon mask on the button's icon keeps the
  // muted glyph shown whenever the player is genuinely muted without mutating YouTube's DOM or reactive state.
  const initialMuted = ownSound && /(?:^|[?&])mute=1(?:&|$)/.test(location.search);
  const YT_MUTE_ICON_CSS =
    'html[data-rt-yt-muted="1"] button.ytdVolumeControlsMuteIconButton c3-icon.ytdVolumeControlsMuteIcon{position:relative!important}' +
    'html[data-rt-yt-muted="1"] button.ytdVolumeControlsMuteIconButton c3-icon.ytdVolumeControlsMuteIcon>*{visibility:hidden!important}' +
    'html[data-rt-yt-muted="1"] button.ytdVolumeControlsMuteIconButton c3-icon.ytdVolumeControlsMuteIcon::after{' +
    'content:""!important;position:absolute!important;inset:0!important;background:currentColor!important;pointer-events:none!important;' +
    "-webkit-mask:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M11.485 2.143 3.913 6.687A6 6 0 001 11.832v.338a6 6 0 002.913 5.144l7.572 4.543A1 1 0 0013 21V3a1.001 1.001 0 00-1.515-.857Zm9.808 6.15L19 10.586l-2.293-2.293a1 1 0 10-1.414 1.414L17.586 12l-2.293 2.293a1 1 0 101.414 1.414L19 13.414l2.293 2.293a1 1 0 101.414-1.414L20.414 12l2.293-2.293a1 1 0 10-1.414-1.414Z'/%3E%3C/svg%3E\") center/contain no-repeat!important;" +
    "mask:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M11.485 2.143 3.913 6.687A6 6 0 001 11.832v.338a6 6 0 002.913 5.144l7.572 4.543A1 1 0 0013 21V3a1.001 1.001 0 00-1.515-.857Zm9.808 6.15L19 10.586l-2.293-2.293a1 1 0 10-1.414 1.414L17.586 12l-2.293 2.293a1 1 0 101.414 1.414L19 13.414l2.293 2.293a1 1 0 101.414-1.414L20.414 12l2.293-2.293a1 1 0 10-1.414-1.414Z'/%3E%3C/svg%3E\") center/contain no-repeat!important;}";
  function ensureMuteIconStyle() {
    if (!ownSound) return;
    const root = document.documentElement;
    if (!root || document.querySelector('style[data-rt-yt-mute-icon]')) return;
    const style = document.createElement('style');
    style.dataset.rtYtMuteIcon = '';
    style.textContent = YT_MUTE_ICON_CSS;
    (document.head || root).append(style);
  }
  function clearMuteIcon() {
    if (!ownSound) return;
    if (document.documentElement) delete document.documentElement.dataset.rtYtMuted;
    document.querySelector('style[data-rt-yt-mute-icon]')?.remove();
  }
  function syncMutedIcon(video: HTMLVideoElement | null = media()) {
    if (!ownSound) return;
    const root = document.documentElement;
    if (!root) return;
    if (!allowed) {
      clearMuteIcon();
      return;
    }
    const level = video ? levelNow(video) : null;
    const muted = level ? level.muted === true : keptMuted() || (video ? video.muted === true : initialMuted);
    if (muted) {
      ensureMuteIconStyle();
      root.dataset.rtYtMuted = '1';
    } else delete root.dataset.rtYtMuted;
  }
  if (ownSound && eligible && initialMuted && document.documentElement) {
    ensureMuteIconStyle();
    document.documentElement.dataset.rtYtMuted = '1';
  }
  const holdUntil = performance.now() + 3000;
  const holding = () =>
    eligible && !acted && (instructed ? playback === 'pause' : performance.now() < holdUntil);
  function hold(video: HTMLVideoElement) {
    if (!holding()) return;
    video.pause();
    if (!heldOnce) {
      heldOnce = true;
      try {
        if (video.currentTime > 0.25) video.currentTime = 0;
      } catch {}
    }
  }
  function desiredLoop(video: HTMLVideoElement): boolean | null {
    if (loopPolicy === 'always') return true;
    if (loopPolicy === 'never') return false;
    if (loopPolicy === 'short')
      return Number.isFinite(video.duration) && video.duration > 0 && video.duration < 30;
    return null;
  }
  const loopOriginal = new WeakMap<HTMLVideoElement, boolean>();
  function applyLoop(video: HTMLVideoElement | null = media()) {
    if (!video) return;
    const want = desiredLoop(video);
    // Back to the player's own loop setting when the policy returns to Default.
    if (want === null) {
      if (loopOriginal.has(video)) {
        video.loop = loopOriginal.get(video)!;
        loopOriginal.delete(video);
      }
      return;
    }
    if (!loopOriginal.has(video)) loopOriginal.set(video, video.loop);
    video.loop = want;
  }
  function applyVolume(video: HTMLVideoElement | null = media()) {
    if (!video || !(targetVolume! > 0) || keptMuted()) return;
    // Once for each player and remembered level: from then on the viewer's own change on it stays.
    if (applied === video) return;
    commandAt = performance.now();
    // Not ready: at its next start.
    if (ownSound ? !own('volume ' + targetVolume) : ((video.volume = targetVolume!), false)) return;
    applied = video;
    if (targetMuted && sound !== 'unmute' && !owned) setSound(video, true);
  }
  function levelNow(video: HTMLVideoElement | null = media()): VideoLevel | null {
    if (!video) return null;
    if (!ownSound) return { volume: video.volume, muted: video.muted };
    try {
      return own('level') ? JSON.parse(document.documentElement.dataset.rtOwnLevel!) : null;
    } catch {
      return null;
    } finally {
      delete document.documentElement.dataset.rtOwnLevel;
    }
  }
  // The viewer is about to act. A change of theirs still waiting to be told keeps its own starting point.
  function notePress() {
    if (!levelTimer) {
      const level = levelNow();
      baseline = level ? JSON.stringify(level) : '';
    }
  }
  // The viewer's own change of volume or mute, told to the page. The page's commands and a preview's are not theirs.
  function noteLevel() {
    const video = media();
    if (!video || !parentOrigin || previewOn || !viewerActing() || performance.now() - commandAt < 400)
      return;
    clearTimeout(levelTimer!);
    levelTimer = setTimeout(() => {
      if (!allowed || previewOn || media() !== video) return;
      levelTimer = null;
      // Only a change from what it was when the viewer touched the player: one that merely starts also reports its volume.
      const level = levelNow(video);
      if (!level || !baseline || JSON.stringify(level) === baseline) return;
      applied = video;
      baseline = JSON.stringify(level);
      if (level.volume > 0) targetVolume = level.volume;
      targetMuted = level.muted || !(level.volume > 0);
      up('level', level);
    }, 150);
  }
  function endHold2x(swallowClick = false) {
    if (!activeHold2x) return;
    const h = activeHold2x;
    activeHold2x = null;
    clearTimeout(h.timer!);
    if (h.engaged) {
      try {
        h.video.playbackRate = h.rate;
      } catch {}
      h.pill?.remove();
      if (swallowClick) suppressClickUntil = performance.now() + 120;
    }
  }
  function startHold2x(event: PointerEvent) {
    if (!hold2xEnabled || (!event.isTrusted && !globalThis.__rtEmbedHold2xTest) || event.button > 0) return;
    const path = event.composedPath(),
      video = media();
    if (!video || video.paused || video.ended || !path.includes(video)) return;
    if (
      path.some((node) =>
        (node as Element).matches?.('button,input,select,[role="button"]:not(a[href]),[role="slider"]')
      )
    )
      return;
    const isTouch = event.pointerType === 'touch' || event.pointerType === 'pen';
    const rect = video.getBoundingClientRect();
    if (video.controls && rect.height > 0 && rect.bottom - event.clientY < 52) return;
    if (isTouch && rect.width > 0 && event.clientX - rect.left < rect.width * 0.6) return;
    endHold2x(false);
    const state: Hold2x = {
      video,
      x: event.clientX,
      y: event.clientY,
      rate: video.playbackRate || 1,
      engaged: false,
      pill: null,
      timer: null
    };
    state.timer = setTimeout(
      () => {
        if (activeHold2x !== state || !video.isConnected || video.paused || video.ended) return;
        state.engaged = true;
        state.rate = video.playbackRate || 1;
        video.playbackRate = 2;
        const pill = document.createElement('div');
        pill.dataset.rtSpeedPill = '';
        pill.textContent = '2× ▶▶';
        Object.assign(pill.style, {
          position: 'fixed',
          top: '12px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: '2147483647',
          padding: '4px 10px',
          borderRadius: '999px',
          background: 'rgba(0,0,0,.78)',
          color: '#fff',
          font: '600 12px/16px system-ui,sans-serif',
          pointerEvents: 'none',
          letterSpacing: '0.02em'
        });
        (document.body || document.documentElement)?.append(pill);
        state.pill = pill;
      },
      isTouch ? 350 : 300
    );
    activeHold2x = state;
  }
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (event.isTrusted) {
        acted = true;
        seekHold = null;
        soundRevision++;
      }
      if (event.isTrusted || globalThis.__rtEmbedPreviewTest) {
        notePress();
        lastInput = performance.now();
        pressed = true;
        owned = true;
      }
      startHold2x(event);
    },
    true
  );
  window.addEventListener(
    'pointermove',
    (event) => {
      if (!activeHold2x || activeHold2x.engaged) return;
      if (Math.hypot(event.clientX - activeHold2x.x, event.clientY - activeHold2x.y) > 10) endHold2x(false);
    },
    true
  );
  for (const type of ['pointerup', 'pointercancel', 'blur'])
    window.addEventListener(
      type,
      () => {
        if (pressed) {
          pressed = false;
          lastInput = performance.now();
        }
        endHold2x(type === 'pointerup');
      },
      true
    );
  window.addEventListener(
    'contextmenu',
    (event) => {
      if (activeHold2x?.engaged) event.preventDefault();
    },
    true
  );
  for (const type of ['keydown', 'touchstart'])
    window.addEventListener(
      type,
      (event) => {
        if (event.isTrusted || globalThis.__rtEmbedPreviewTest) {
          if (event.isTrusted) {
            acted = true;
            seekHold = null;
            soundRevision++;
          }
          notePress();
          lastInput = performance.now();
          owned = true;
        }
      },
      true
    );
  function enforceSeekHold(video: HTMLVideoElement): boolean {
    if (!seekHold || video !== media()) return false;
    if (viewerActing() || performance.now() > seekHold.until) {
      seekHold = null;
      return false;
    }
    const target =
      Number.isFinite(video.duration) && video.duration > 0
        ? Math.min(seekHold.time, Math.max(0, video.duration - 0.1))
        : seekHold.time;
    if (video.readyState >= 1 && Math.abs(video.currentTime - target) > 0.25) {
      try {
        video.currentTime = target;
      } catch {}
    }
    if (seekHold.paused && !video.paused) video.pause();
    return true;
  }
  document.addEventListener(
    'loadstart',
    (event) => {
      if ((event.target as HTMLVideoElement).matches?.('video')) {
        keepMuted(event.target as HTMLVideoElement);
        syncMutedIcon(event.target as HTMLVideoElement);
      }
    },
    true
  );
  document.addEventListener(
    'play',
    (event) => {
      if ((event.target as HTMLVideoElement).matches?.('video')) {
        if (!enforceSeekHold(event.target as HTMLVideoElement)) hold(event.target as HTMLVideoElement);
        applyLoop(event.target as HTMLVideoElement);
        keepMuted(event.target as HTMLVideoElement);
        applyVolume(event.target as HTMLVideoElement);
        syncMutedIcon(event.target as HTMLVideoElement);
      }
    },
    true
  );
  document.addEventListener(
    'playing',
    (event) => {
      if ((event.target as HTMLVideoElement).matches?.('video'))
        syncMutedIcon(event.target as HTMLVideoElement);
    },
    true
  );
  document.addEventListener(
    'loadedmetadata',
    (event) => {
      if ((event.target as HTMLVideoElement).matches?.('video')) {
        enforceSeekHold(event.target as HTMLVideoElement);
        applyLoop(event.target as HTMLVideoElement);
        keepMuted(event.target as HTMLVideoElement);
        applyVolume(event.target as HTMLVideoElement);
        syncMutedIcon(event.target as HTMLVideoElement);
      }
    },
    true
  );
  document.addEventListener(
    'volumechange',
    (event) => {
      if ((event.target as HTMLVideoElement).matches?.('video')) {
        keepMuted(event.target as HTMLVideoElement);
        syncMutedIcon(event.target as HTMLVideoElement);
        if ((event.target as HTMLVideoElement) === media()) noteLevel();
      }
    },
    true
  );
  document.addEventListener(
    'durationchange',
    (event) => {
      if ((event.target as HTMLVideoElement).matches?.('video')) applyLoop(event.target as HTMLVideoElement);
    },
    true
  );
  document.addEventListener(
    'ended',
    (event) => {
      const video = event.target as HTMLVideoElement;
      if (!video.matches?.('video')) return;
      if (desiredLoop(video) === true) {
        video.currentTime = 0;
        video.play()?.catch(() => {});
      }
    },
    true
  );
  document.addEventListener(
    'loadeddata',
    (event) => {
      const video = event.target as HTMLVideoElement;
      if (!video.matches?.('video')) return;
      enforceSeekHold(video);
      syncMutedIcon(video);
      if (holding()) {
        video.preload = 'auto';
        if (!video.paused) hold(video);
      }
    },
    true
  );
  document.addEventListener(
    'canplay',
    (event) => {
      if ((event.target as HTMLVideoElement).matches?.('video')) {
        enforceSeekHold(event.target as HTMLVideoElement);
        syncMutedIcon(event.target as HTMLVideoElement);
      }
    },
    true
  );
  setTimeout(() => {
    if (!instructed && heldOnce && eligible && !acted)
      media()
        ?.play()
        ?.catch(() => {});
  }, 3050);
  // At most 960 px, as a JPEG. Always returns currentTime/paused/muted when a video exists, even if its picture can't be read.
  function frameOf(video: HTMLVideoElement | null) {
    if (!video) return {};
    const time = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const meta = { time, paused: Boolean(video.paused), muted: Boolean(video.muted) };
    if (video.readyState < 2 || !video.videoWidth || !(time > 0.05)) return meta;
    try {
      const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight)),
        canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', 0.86);
      return url.startsWith('data:image/jpeg;base64,') ? { url, ...meta } : meta;
    } catch {
      return meta;
    }
  }
  const up = (rtMedia: string, fields?: object) => {
    if (!allowed) return;
    if (parentOrigin) window.parent.postMessage({ rtMedia, ...fields }, parentOrigin);
    else for (const origin of parents) window.parent.postMessage({ rtMedia, ...fields }, origin);
  };
  const down = (rtMedia: string, fields?: object) => child?.postMessage({ rtMedia, ...fields }, childOrigin);
  function stopDiscovery() {
    clearTimeout(discoveryTimer!);
    discoveryTimer = null;
    discoveryObserver?.disconnect();
    discoveryObserver = null;
  }
  window.addEventListener('pagehide', stopDiscovery);
  function flushPending(video: HTMLVideoElement | null) {
    if (!video) return;
    if (waitingForVideo) {
      waitingForVideo = false;
      if (sound) apply(sound, video);
      if (playback === 'play' || playback === 'pause') apply(playback, video);
    }
    if (keptMuted()) keepMuted(video);
    syncMutedIcon(video);
    if (pendingResume) {
      const req = pendingResume;
      pendingResume = null;
      resumeAt(req);
    }
    if (pendingSeek) {
      const req = pendingSeek;
      pendingSeek = null;
      seekAt(req);
    }
    if (announced && !waitingForVideo && !pendingResume && !pendingSeek) stopDiscovery();
  }
  function ensureDiscovery() {
    if (discoveryObserver || !allowed) return;
    discoveryObserver = new MutationObserver(() => {
      const video = media();
      if (!video) return;
      if (!announced) hello();
      else flushPending(video);
    });
    discoveryObserver.observe(document, { childList: true, subtree: true });
    clearTimeout(discoveryTimer!);
    discoveryTimer = setTimeout(stopDiscovery, 15000);
  }
  const hello = () => {
    const video = media();
    if (allowed && (video || child)) {
      announced = true;
      if (video) flushPending(video);
      else if (!waitingForVideo && !pendingResume && !pendingSeek) stopDiscovery();
      up(
        'hello',
        video ? { playing: !video.paused && !video.ended, rendered: video.readyState >= 2 } : childState
      );
    }
  };
  // An advert, a new source or the player itself turned the sound on: off again. The viewer's own choice stays.
  function keepMuted(video: HTMLVideoElement | null) {
    if (!video || !keptMuted() || video !== media()) return;
    if (viewerActing()) {
      if (!video.muted) sound = '';
      return;
    }
    if (ownSound ? own('mute') : video.muted) return;
    // A provider that keeps unmuting is answered a few times a second at most; setSound checks again by itself.
    const now = performance.now();
    if (now - lastKept < 250) return;
    lastKept = now;
    setSound(video, true);
  }
  // The player's own sound button, so its icon and its own sound state follow (it re-mutes a video changed behind it).
  const soundButton = () =>
    [...document.querySelectorAll<HTMLElement>('button,[role="button"]')].find((node) =>
      /\b(mute|unmute|sound|volume|audio)\b/i.test(
        [
          node.getAttribute('aria-label'),
          node.getAttribute('title'),
          node.getAttribute('data-testid'),
          typeof node.className === 'string' ? node.className : ''
        ].join(' ')
      )
    );
  function setSound(video: HTMLVideoElement, muted: boolean) {
    commandAt = performance.now();
    const revision = ++soundRevision,
      keepPlaying = !video.paused && !video.ended;
    if (!ownSound && video.muted !== muted) {
      // A button that names the other state is out of step with its video: pressing it would undo what is wanted.
      const button = soundButton(),
        label = [button?.getAttribute('aria-label'), button?.getAttribute('title')].join(' ');
      if (!(muted ? /\bunmute\b/i : /\bmute\b/i).test(label)) button?.click();
    }
    const force = () => {
      if (revision !== soundRevision || media() !== video) return;
      if (ownSound) own(muted ? 'mute' : 'unmute ' + (targetVolume! > 0 ? targetVolume : 0.5));
      else if (video.muted !== muted) {
        video.muted = muted;
        if (!muted) {
          video.defaultMuted = false;
          if (video.volume === 0) video.volume = targetVolume! > 0 ? targetVolume! : 0.5;
        }
      }
      if (!muted) applyVolume(video);
      syncMutedIcon(video);
      if (keepPlaying && playback !== 'pause' && video.paused && !video.ended) video.play()?.catch(() => {});
    };
    force();
    for (const delay of ownSound ? [120, 600, 1500] : [120, 600]) setTimeout(force, delay);
  }
  function apply(method: string, video: HTMLVideoElement | null = media()) {
    if (!video) return;
    if (method === 'mute') setSound(video, true);
    if (method === 'unmute') setSound(video, false);
    if (method === 'play') video.play()?.catch(() => {});
    if (method === 'pause') video.pause();
  }
  function resumeAt({ time, muted }: ResumeRequest) {
    if (!Number.isFinite(time) || time < 0 || time > 86400 || typeof muted !== 'boolean') return;
    const video = media();
    if (!video) {
      pendingResume = { time, muted };
      ensureDiscovery();
      return;
    }
    pendingResume = null;
    heldOnce = true;
    seekHold = null;
    const resume = () => {
      if (playback !== 'resume' || media() !== video) return;
      video.currentTime = Number.isFinite(video.duration)
        ? Math.min(time, Math.max(0, video.duration - 0.1))
        : time;
      setSound(video, muted);
      apply('play', video);
    };
    if (video.readyState) resume();
    else video.addEventListener('loadedmetadata', resume, { once: true });
  }
  function seekAt({ time, paused = true, muted = null, restore = false }: SeekRequest) {
    if (!Number.isFinite(time) || time < 0 || time > 86400) return;
    const video = media();
    if (!video) {
      pendingSeek = {
        time,
        paused: paused !== false,
        muted: typeof muted === 'boolean' ? muted : null,
        restore: restore === true
      };
      ensureDiscovery();
      return;
    }
    pendingSeek = null;
    heldOnce = true;
    if (restore) restoreUntil = performance.now() + 2000;
    const applySeek = () => {
      if (media() !== video || playback !== 'seek') return;
      if (restore) restoreUntil = performance.now() + 2500;
      const target =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.min(time, Math.max(0, video.duration - 0.1))
          : time;
      try {
        if (Math.abs(video.currentTime - target) > 0.25) video.currentTime = target;
      } catch {}
      if (paused !== false) {
        seekHold = { time: target, paused: true, until: performance.now() + 2500 };
        if (muted === true) {
          if (ownSound) own('mute');
          else video.muted = true;
        }
        video.pause();
      } else {
        seekHold = null;
        if (typeof muted === 'boolean') setSound(video, muted);
        apply('play', video);
      }
    };
    if (paused !== false) seekHold = { time, paused: true, until: performance.now() + 2500 };
    if (video.readyState) applySeek();
    else video.addEventListener('loadedmetadata', applySeek, { once: true });
  }
  window.addEventListener('message', async (event) => {
    const method = event.data?.rtMedia;
    if (
      ![
        'hello',
        'play',
        'pause',
        'mute',
        'unmute',
        'policy',
        'rendered',
        'release',
        'progress',
        'resume',
        'seek',
        'volume',
        'loop',
        'hold2x',
        'preview',
        'tap',
        'take',
        'level',
        'attach',
        'detach',
        'frame',
        'frame-data'
      ].includes(method)
    )
      return;
    if (method === 'attach' || method === 'detach') {
      if (event.source !== window.parent || !parents.includes(event.origin)) return;
      parentOrigin = event.origin;
      if (method === 'detach') detach();
      else await attach();
      return;
    }
    if (!(await ready).authorized || !allowed) return;
    // The picture the player is showing, for a search with it. Only this frame can read it: the Reddit page may not.
    if (method === 'frame' && event.source === window.parent && parents.includes(event.origin)) {
      parentOrigin = event.origin;
      const id = String(event.data.id || '').slice(0, 40);
      if (child) {
        down('frame', { id });
        return;
      }
      up('frame-data', { id, ...frameOf(media()) });
      return;
    }
    if (method === 'frame-data') {
      if (wrapper && event.source === child)
        up('frame-data', {
          id: String(event.data.id || '').slice(0, 40),
          url: event.data.url,
          time: event.data.time,
          paused: event.data.paused,
          muted: event.data.muted
        });
      return;
    }
    if (
      event.source === window.parent &&
      parents.includes(event.origin) &&
      !['hello', 'rendered', 'progress', 'tap', 'take', 'level'].includes(method)
    ) {
      // The page registers frames on its own schedule: a hello sent before that is dropped there, and the retries
      // stop at the first page message. Announce again on first contact so the page can always control this player.
      if (!parentOrigin) setTimeout(hello, 0);
      parentOrigin = event.origin;
      if (method === 'preview') {
        previewOn = event.data.on === true;
        if (previewOn) {
          seekHold = null;
          owned = false;
          keepMuted(media());
        }
        syncMutedIcon(media());
        down(method, { on: previewOn });
        return;
      }
      if (method === 'policy') {
        block = event.data.block === true;
        document.documentElement.toggleAttribute('data-rt-block-links', block);
      } else if (method === 'volume') {
        const vol = Number(event.data.volume);
        if (Number.isFinite(vol) && vol >= 0 && vol <= 1) {
          targetVolume = vol > 0 ? vol : null;
          targetMuted = event.data.muted === true;
          applied = null;
          // A level that changed on another video waits for this one's next start.
          const video = media();
          if (event.data.later !== true || video?.paused !== false) applyVolume();
        }
        down(method, { volume: targetVolume ?? 0, muted: targetMuted, later: event.data.later === true });
        return;
      } else if (method === 'loop') {
        if (['default', 'always', 'never', 'short'].includes(event.data.policy)) {
          loopPolicy = event.data.policy;
          applyLoop();
        }
        down(method, { policy: loopPolicy });
        return;
      } else if (method === 'hold2x') {
        hold2xEnabled = event.data.enabled === true;
        if (!hold2xEnabled) endHold2x(false);
        down(method, { enabled: hold2xEnabled });
        return;
      } else if (method === 'release') {
        seekHold = null;
        pendingSeek = null;
        childSeek = null;
        if (!instructed && heldOnce && !acted) apply('play');
        instructed = true;
      } else if (method === 'resume') {
        playback = method;
        instructed = true;
        heldOnce = true;
        seekHold = null;
        pendingSeek = null;
        childSeek = null;
        childResume = { time: event.data.time, muted: event.data.muted };
        // Its own sound choice replaces an earlier mute, which would silence it again as it starts.
        if (typeof event.data.muted === 'boolean') sound = event.data.muted ? 'mute' : 'unmute';
        resumeAt(event.data);
        down(method, childResume);
        return;
      } else if (method === 'seek') {
        const payload = {
          time: event.data.time,
          paused: event.data.paused !== false,
          muted: typeof event.data.muted === 'boolean' ? event.data.muted : null,
          restore: event.data.restore === true
        };
        playback = method;
        instructed = true;
        heldOnce = true;
        pendingResume = null;
        childResume = null;
        childSeek = payload;
        if (!payload.restore && typeof payload.muted === 'boolean') sound = payload.muted ? 'mute' : 'unmute';
        seekAt(payload);
        down(method, payload);
        return;
      } else {
        // A preview's end gives the sound back, which is not the viewer asking for it.
        if (method === 'mute' || method === 'unmute') sound = event.data.restore === true ? '' : method;
        else {
          seekHold = null;
          pendingResume = null;
          pendingSeek = null;
          childResume = null;
          childSeek = null;
          instructed = true;
          if (method === 'play') {
            playback = 'play';
            heldOnce = true;
          } else if (method === 'pause') {
            if (event.data.freeze === true) {
              playback = '';
              heldOnce = true;
            } else {
              playback = 'pause';
              eligible = true;
            }
          }
        }
        const video = media();
        if (video) apply(method, video);
        else {
          waitingForVideo = true;
          ensureDiscovery();
        }
      }
      down(
        method,
        method === 'policy'
          ? { block }
          : event.data.restore === true
            ? { restore: true }
            : event.data.freeze === true
              ? { freeze: true }
              : undefined
      );
      return;
    }
    if (
      !wrapper ||
      !['hello', 'play', 'pause', 'rendered', 'progress', 'tap', 'take', 'level'].includes(method)
    )
      return;
    const frame = [...document.querySelectorAll<HTMLIFrameElement>('iframe[src]')].find(
      (frame) => frame.contentWindow === event.source && playerOrigin(frame.src) === event.origin
    );
    if (!frame) return;
    if (method === 'hello') {
      child = event.source as Window | null;
      childOrigin = event.origin;
      childState = { playing: event.data.playing === true, rendered: event.data.rendered === true };
      down('policy', { block });
      if (previewOn) down('preview', { on: true });
      if (Number.isFinite(targetVolume))
        down('volume', { volume: targetVolume, muted: targetMuted, later: false });
      if (loopPolicy !== 'default') down('loop', { policy: loopPolicy });
      if (hold2xEnabled) down('hold2x', { enabled: true });
      if (sound) down(sound);
      if (playback === 'resume' && childResume) down('resume', childResume);
      else if (playback === 'seek' && childSeek) down('seek', childSeek);
      else if (playback) down(playback);
      hello();
    } else if (event.source === child && method === 'progress') {
      up(method, { time: event.data.time, muted: event.data.muted });
    } else if (event.source === child && method === 'level') {
      up(method, { volume: event.data.volume, muted: event.data.muted });
    } else if (event.source === child && (method === 'tap' || method === 'take')) {
      if (method === 'take') previewOn = false;
      up(method);
    } else if (event.source === child) {
      if (method === 'rendered') childState.rendered = true;
      else childState.playing = method === 'play';
      up(
        method,
        method === 'play'
          ? { user: event.data.user === true, ...(event.data.restore === true ? { restore: true } : {}) }
          : undefined
      );
    }
  });
  function intercept(event: MouseEvent) {
    if (event.type === 'click' && performance.now() < suppressClickUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.defaultPrevented) return;
    const path = event.composedPath(),
      target = path[0] as Element | undefined,
      link = path.find((node) => (node as Element).matches?.('a[href],area[href]')) as
        | HTMLAnchorElement
        | undefined;
    const video = target?.matches?.('video') ? (target as HTMLVideoElement) : link?.querySelector('video');
    // The bottom 52 px of a player is its control strip, whether native controls or the provider's own overlay.
    const inStrip = (node: HTMLVideoElement | null | undefined) => {
      if (!node) return false;
      const box = node.getBoundingClientRect();
      return (
        (node.controls || box.height > 80) && box.bottom - event.clientY < 52 && event.clientY <= box.bottom
      );
    };
    const control =
      path.some((node) => (node as Element).matches?.(CONTROLS) || (node as Element).matches?.(CHROME)) ||
      inStrip(video);
    // Preview: the video surface is the Reddit page's (tap); the player's own controls or links hand it the player (take).
    if (
      previewOn &&
      event.type === 'click' &&
      event.button === 0 &&
      (event.isTrusted || globalThis.__rtEmbedPreviewTest)
    ) {
      if (control || inStrip(media()) || (link && !video)) {
        previewOn = false;
        up('take');
      } else {
        event.preventDefault();
        event.stopImmediatePropagation();
        up('tap');
        return;
      }
    }
    // YouTube's mute button can show "Mute" while a muted video is still loading; a click then only flips YouTube's
    // own label without unmuting (measured in Brave 2026-12-03). Complete the viewer's unmute if it stayed muted.
    if (
      ownSound &&
      allowed &&
      event.type === 'click' &&
      event.button === 0 &&
      (event.isTrusted || globalThis.__rtEmbedPreviewTest) &&
      path.some((node) => (node as Element).matches?.('.ytdVolumeControlsMuteIconButton'))
    ) {
      const current = media(),
        before = current ? levelNow(current) : null;
      if (before?.muted === true) {
        const rev = soundRevision;
        setTimeout(() => {
          if (!allowed || rev !== soundRevision || media() !== current) return;
          if (levelNow(current)?.muted === true) {
            own('unmute ' + (targetVolume! > 0 ? targetVolume : 0.5));
            syncMutedIcon(current);
          }
        }, 80);
      } else setTimeout(() => syncMutedIcon(current), 0);
    }
    if (!block) return;
    const webLink =
      link && /^https?:/.test(link.href) && link.href.split('#')[0] !== location.href.split('#')[0];
    if (control || (!webLink && !video)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (video && event.button === 0) {
      if (video.paused) apply('play', video);
      else video.pause();
    }
  }
  for (const type of ['click', 'auxclick']) window.addEventListener(type, intercept as EventListener, true);
  // Access was taken away while this player is on the page: everything the page set goes, and the script stays silent.
  function detach() {
    down('detach');
    if (!allowed) return;
    allowed = false;
    eligible = false;
    previewOn = false;
    hold2xEnabled = false;
    endHold2x(false);
    block = false;
    document.documentElement.toggleAttribute('data-rt-block-links', false);
    clearMuteIcon();
    loopPolicy = 'default';
    applyLoop();
    targetVolume = null;
    targetMuted = false;
    applied = null;
    clearTimeout(levelTimer!);
    levelTimer = null;
    baseline = '';
    sound = '';
    owned = false;
    playback = '';
    waitingForVideo = false;
    pendingResume = null;
    pendingSeek = null;
    childResume = null;
    childSeek = null;
    seekHold = null;
    restoreUntil = -Infinity;
    stopDiscovery();
  }
  // Access is back: the background decides again whether this player may act. It never holds a player already running.
  async function attach() {
    if (!allowed) {
      ready = authorize();
      if (!(await ready).authorized || allowed) return;
      allowed = true;
      eligible = false;
      instructed = true;
      listen();
      syncMutedIcon();
    }
    hello();
    down('attach');
  }
  let listening = false;
  function listen() {
    if (listening) return;
    listening = true;
    // A start that follows the viewer's own input inside the player is theirs (user), so the page never pauses it.
    for (const type of ['play', 'pause', 'ended'])
      document.addEventListener(
        type,
        (event) => {
          if ((event.target as HTMLVideoElement).matches?.('video') && parentOrigin)
            up(
              type === 'ended' ? 'pause' : type,
              type === 'play'
                ? {
                    user: performance.now() - lastInput < 1500,
                    ...(performance.now() < restoreUntil ? { restore: true } : {})
                  }
                : undefined
            );
        },
        true
      );
    document.addEventListener(
      'loadeddata',
      (event) => {
        if ((event.target as HTMLVideoElement) === media()) up('rendered');
      },
      true
    );
    let lastProgress = -Infinity;
    document.addEventListener(
      'timeupdate',
      (event) => {
        const video = event.target as HTMLVideoElement,
          now = performance.now();
        if (!parentOrigin || video.paused || now - lastProgress < 750 || video !== media()) return;
        lastProgress = now;
        up('progress', { time: video.currentTime, muted: video.muted });
      },
      true
    );
  }
  ready.then(({ authorized, holdFeed }) => {
    if (!authorized) {
      clearMuteIcon();
      // Not a Reddit player after all: let a held video play as it would have.
      const wasHeld = eligible && heldOnce && !acted;
      eligible = false;
      if (wasHeld)
        media()
          ?.play()
          ?.catch(() => {});
      return;
    }
    if (!holdFeed) {
      const wasHeld = eligible && heldOnce && !acted && !instructed;
      eligible = false;
      if (wasHeld)
        media()
          ?.play()
          ?.catch(() => {});
    }
    allowed = true;
    listen();
    syncMutedIcon();
    hello();
    if (!announced) {
      ensureDiscovery();
      // A player that builds its video only when pressed still announces itself then.
      document.addEventListener(
        'pointerdown',
        () => {
          if (!announced)
            for (const delay of [300, 1500])
              setTimeout(() => {
                if (!announced) hello();
              }, delay);
        },
        true
      );
    }
    // An already-loaded player can announce before Reddit's document-idle script starts.
    if (!parentOrigin)
      for (const delay of [300, 1000, 3000])
        setTimeout(() => {
          if (!parentOrigin) hello();
        }, delay);
  });
})();
