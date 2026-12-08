'use strict';
// Shared builders for the tests/video-control-*.test.cjs files (docs/video-control-spec.md).
const { withRuntime } = require('./runtime.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { installClock } = require('./clock.cjs');
// Virtual time: page() installs a fake clock on its window; sleep() advances the most recent page's clock.
let activeClock = null;
const clockNow = () => activeClock.now;
const sleep = (ms) => activeClock.tickAsync(ms);
const flush = async () => {
  for (let i = 0; i < 6; i++) await sleep(0);
};
const postPath = '/r/videos/comments/test/test_video/';
const continuationKey = 'rt-video-continue-v1';
function page(t, { owner = 't2_alice', detail = false } = {}) {
  const dom = new JSDOM(
      '<!doctype html><body><shreddit-app user-logged-in="' +
        Boolean(owner) +
        '" logged-in-user-id="' +
        owner +
        '"></shreddit-app><shreddit-post id="t3_test"><a slot="title" href="' +
        postPath +
        '">Video title</a><a href="/user/example/">Author</a><shreddit-player id="p1" post-id="t3_test" player-type="' +
        (detail ? 'post_detail_screen' : 'in_feed_player') +
        '"></shreddit-player></shreddit-post></body>',
      {
        url: 'https://www.reddit.com' + (detail ? postPath : '/r/videos/'),
        runScripts: 'outside-only',
        pretendToBeVisual: true
      }
    ),
    W = dom.window;
  t.after(() => W.close());
  // Later pages in one test start no earlier than the previous page's virtual time (storage handoffs compare ages).
  const clock = installClock(t, W, { now: Math.max(Date.now(), activeClock?.now ?? 0) });
  activeClock = clock;
  // jsdom has no media playback: a playing flag stands in for it.
  Object.defineProperty(W.HTMLMediaElement.prototype, 'paused', {
    get() {
      return !this._playing;
    },
    configurable: true
  });
  W.HTMLMediaElement.prototype.pause = function () {
    this._playing = false;
  };
  const io = { cb: null, observed: [], unobserved: [] };
  W.IntersectionObserver = class {
    constructor(cb, o) {
      this.probe = o.rootMargin ? (io.posters = { cb, options: o, observed: [], unobserved: [] }) : io;
      this.probe.cb = cb;
      this.probe.options = o;
    }
    observe(player) {
      this.probe.observed.push(player);
    }
    unobserve(player) {
      this.probe.unobserved.push(player);
    }
    disconnect() {}
  };
  const player = W.document.getElementById('p1'),
    root = player.attachShadow({ mode: 'open' });
  root.innerHTML =
    '<button id="play" class="play-pause-button">Play</button><button id="mute" class="mute-button">Mute</button><button id="cc">Captions</button><video></video>';
  W.__rtVideoControlTest = true;
  for (const file of ['post-model.js', 'embed-player-hosts.js', 'video-overlay.js', 'video-control.js'])
    W.eval(withRuntime(fs.readFileSync('extension/' + file, 'utf8')));
  // Defaults are passive (Reddit/Provider Default); behaviour tests opt into the features they exercise unless they say otherwise.
  const Raw = W.RTVideoControl;
  W.RTVideoControlRaw = Raw;
  W.RTVideoControl = {
    ...Raw,
    Videos: class extends Raw.Videos {
      constructor(options = {}) {
        const read = options.readSettings;
        super({
          ...options,
          readSettings: async () => {
            const extra = read ? await read() : {};
            const base = {
              videoStart: 'preview',
              embedStart: 'preview',
              gifStart: 'autoplay',
              mediaClickAction: 'open',
              clickAudio: 'unmute',
              singleVideo: true,
              videoOpenPost: 'position',
              videoScrollAway: 'pause'
            };
            if ('videoStart' in extra || 'videoStartTouch' in extra || 'videoPreviewsInView' in extra)
              delete base.videoStart;
            if ('embedStart' in extra || 'embedStartTouch' in extra) delete base.embedStart;
            if ('gifStart' in extra || 'gifStartTouch' in extra) delete base.gifStart;
            if (
              'mediaClickAction' in extra ||
              'videoPreviewClick' in extra ||
              'videoPreviewClickPlays' in extra
            )
              delete base.mediaClickAction;
            if ('clickAudio' in extra || 'videoPreviewClick' in extra || 'videoUnmutePreview' in extra)
              delete base.clickAudio;
            if ('videoOpenPost' in extra || 'videoPreviewFrom' in extra || 'videoPreviewRestart' in extra)
              delete base.videoOpenPost;
            return { ...base, ...extra };
          }
        });
      }
    }
  };
  const video = root.querySelector('video'),
    start = () => {
      video._playing = true;
      video.dispatchEvent(new W.Event('play'));
    };
  const click = (target, options) =>
    target.dispatchEvent(
      new W.MouseEvent('click', { bubbles: true, cancelable: true, composed: true, ...options })
    );
  const title = W.document.querySelector('[slot="title"]');
  W.document.addEventListener('click', (event) => event.preventDefault());
  const startFromControl = () => {
    root.getElementById('play').dispatchEvent(new W.Event('pointerdown', { bubbles: true, composed: true }));
    start();
  };
  return { W, d: W.document, player, root, video, start, startFromControl, click, title, io };
}
const settingsHtml = (disabled) =>
  '<settings-preferences initialstate="{&quot;isNsfwMediaBlocked&quot;:true,&quot;isVideoAutoplayDisabled&quot;:' +
  disabled +
  ',&quot;language&quot;:&quot;en&quot;}"></settings-preferences>';
function nativeMove(p) {
  for (const name of ['post-model.js', 'post-page-bridge.js'])
    p.W.eval(withRuntime(fs.readFileSync('extension/' + name, 'utf8')));
  const main = p.d.createElement('main');
  p.d.body.append(main);
  main.append(p.player.closest('shreddit-post'));
  const calls = [];
  p.player.mediaFbpController = {
    shouldPreserveMedia() {
      return false;
    },
    beginDomReparent() {
      calls.push('begin');
    },
    endDomReparent() {
      calls.push('end');
    }
  };
  p.player.pause = function () {
    p.video.pause();
  };
  p.player.getBoundingClientRect = () => ({ left: 100, top: 160, width: 640, height: 360 });
  return calls;
}
function pointer(p, type = 'pointerover', pointerType = 'mouse', { target = p.player, related = null } = {}) {
  const event = new p.W.MouseEvent(type, { bubbles: true, composed: true, relatedTarget: related });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  target.dispatchEvent(event);
}
async function hoverController(p, settings = {}) {
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  Object.defineProperty(p.video, 'readyState', { value: 1, configurable: true });
  const controller = new p.W.RTVideoControl.Videos({
    readSettings: async () => settings,
    readPreference: async () => true,
    observe: false
  });
  await controller.ready;
  await flush();
  return controller;
}
const waitForHover = () => sleep(330);
function surfaceClick(p) {
  let toggled = 0,
    opened = 0;
  p.video.addEventListener('click', () => toggled++);
  p.title.addEventListener('click', () => opened++);
  return { count: () => ({ toggled, opened }) };
}
function phone(p, coarse = true, top = 200) {
  p.W.matchMedia = (query) => ({ matches: coarse && /hover: none.*pointer: coarse/.test(query) });
  const box = { top, height: 300 };
  p.player.getBoundingClientRect = () => ({
    top: box.top,
    bottom: box.top + box.height,
    height: box.height,
    left: 0,
    width: 390
  });
  return box;
}
const settle = () => sleep(650);
const scroll = (p) => p.W.dispatchEvent(new p.W.Event('scroll'));
// YouTube embeds (lite-youtube in shreddit-embed), driven through page-bridge events.
const embedKey = 'rt-embed-continue-v1';
function embed(p, { state = 'playing', time = 12.5, muted = false } = {}) {
  const node = p.d.createElement('shreddit-embed');
  node.setAttribute('providername', 'YouTube');
  const lite = node.attachShadow({ mode: 'open' }).appendChild(p.d.createElement('lite-youtube'));
  p.player.closest('shreddit-post').append(node);
  const calls = [];
  for (const type of ['rt-embed-preview', 'rt-embed-stop', 'rt-embed-sound', 'rt-embed-continue'])
    node.addEventListener(type, (event) => {
      calls.push(type);
      event.preventDefault();
    });
  node.addEventListener('rt-embed-snapshot', () => {
    Object.assign(node.dataset, {
      rtEmbedState: state,
      rtEmbedTime: String(time),
      rtEmbedMuted: String(muted)
    });
  });
  const over = (type = 'pointerover', target = lite, related = null) => {
    const event = new p.W.MouseEvent(type, { bubbles: true, composed: true, relatedTarget: related });
    Object.defineProperty(event, 'pointerType', { value: 'mouse' });
    target.dispatchEvent(event);
  };
  return { node, lite, calls, over, layer: () => lite.querySelector('[data-rt-embed-layer]') };
}
// Other providers: Reddit renders their oEmbed iframe directly in the shreddit-embed shadow root.
function frameEmbed(p, src = 'https://streamable.com/e/abc') {
  const node = p.d.createElement('shreddit-embed');
  node.setAttribute('providername', 'Streamable');
  const frame = node.attachShadow({ mode: 'open' }).appendChild(p.d.createElement('iframe'));
  frame.setAttribute('src', src);
  p.player.closest('shreddit-post').append(node);
  const frameWindow = p.d.body.appendChild(p.d.createElement('iframe')).contentWindow;
  Object.defineProperty(frame, 'contentWindow', { value: frameWindow });
  const over = (type = 'pointerover', target = frame, related = null) => {
    const event = new p.W.MouseEvent(type, { bubbles: true, composed: true, relatedTarget: related });
    Object.defineProperty(event, 'pointerType', { value: 'mouse' });
    target.dispatchEvent(event);
  };
  return { node, frame, over, layer: () => node.shadowRoot.querySelector('[data-rt-embed-layer]') };
}
// Players with a control protocol: Embedly's player.js wrapper (Streamable, Vimeo, Twitch), YouTube's iframe API.
const embedly =
  'https://cdn.embedly.com/widgets/media.html?src=https%3A%2F%2Fstreamable.com%2Fo%2Fabc&display_name=Streamable';
async function controlled(p, settings = {}, src = embedly) {
  const e = frameEmbed(p, src);
  const controller = await hoverController(p, settings);
  const sent = [];
  controller.post = (frame, data) => sent.push(JSON.parse(data));
  controller.frames.clear();
  controller.scan();
  const commands = () =>
    sent
      .filter((m) => (m.method && !['addEventListener', 'getPaused'].includes(m.method)) || m.func)
      .map((m) => m.method || m.func);
  return { ...e, controller, sent, commands };
}
// Post opened directly (docs/video-control-spec.md): the post the tab first loaded follows videoDirectOpen.
function directPage(t, options) {
  const p = page(t, { detail: true, ...options });
  const calls = { plays: 0, sound: 0, prepare: 0 };
  p.W.HTMLMediaElement.prototype.play = function () {
    calls.plays++;
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  p.player.addEventListener('rt-video-sound', () => calls.sound++);
  p.player.addEventListener('rt-prepare-detail-video', () => calls.prepare++);
  // Reddit's own autoplay: it starts the player by script, muted unless sound was chosen this session.
  p.redditAutoplay = (muted = true) => {
    p.video.muted = muted;
    p.video._playing = true;
    p.video.dispatchEvent(new p.W.Event('play'));
  };
  p.calls = calls;
  return p;
}
async function directController(p, settings, { wrapped = false, landing } = {}) {
  const Videos = (wrapped ? p.W.RTVideoControl : p.W.RTVideoControlRaw).Videos;
  const control = new Videos({
    readSettings: async () => settings,
    readPreference: async () => false,
    observe: false,
    ...(landing === undefined ? {} : { landing })
  });
  await control.ready;
  await flush();
  return control;
}
// Media playback fixes (docs/video-control-spec.md): frames driven from inside keep their own picture, the post's own
// embed follows Post opened directly, and Autoplay/Preview leave a post's own video to Reddit.
const frameSays = (p, e, rtMedia, data = {}) =>
  p.W.dispatchEvent(
    new p.W.MessageEvent('message', {
      source: e.frame.contentWindow,
      origin: new URL(e.frame.getAttribute('src')).origin,
      data: { rtMedia, ...data }
    })
  );
const frameHello = (p, e, data = {}) => frameSays(p, e, 'hello', data);
async function directControls(p, settings) {
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => settings,
    readPreference: async () => true,
    readDirect: async () => true,
    observe: false
  });
  await c.ready;
  await flush();
  return c;
}
function detailEmbedPage(t, src) {
  const p = page(t, { detail: true });
  const e = src ? frameEmbed(p, src) : null;
  p.player.remove();
  return { p, e };
}
function ytDetail(p) {
  const node = p.d.createElement('shreddit-embed');
  node.setAttribute('providername', 'YouTube');
  node.attachShadow({ mode: 'open' }).appendChild(p.d.createElement('lite-youtube'));
  p.d.querySelector('shreddit-post').append(node);
  const calls = [],
    state = { state: 'playing', muted: 'true', time: '2' };
  for (const type of ['rt-embed-stop', 'rt-embed-sound', 'rt-embed-continue'])
    node.addEventListener(type, (event) => {
      calls.push([type, node.dataset.rtStart, node.dataset.rtMuted]);
      event.preventDefault();
    });
  node.addEventListener('rt-embed-snapshot', () =>
    Object.assign(node.dataset, {
      rtEmbedState: state.state,
      rtEmbedTime: state.time,
      rtEmbedMuted: state.muted
    })
  );
  return { node, calls, state };
}
const activate = (p, value) =>
  Object.defineProperty(p.W.navigator, 'userActivation', { value, configurable: true });
async function directOpen(p, settings, { activation = null, landing } = {}) {
  if (activation) activate(p, activation);
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => settings,
    readPreference: async () => false,
    readDirect: async () => settings.direct === true,
    observe: false,
    ...(landing === undefined ? {} : { landing })
  });
  await c.ready;
  await flush();
  return c;
}
// Reddit's Media search tab: tiles play through search_results players inside search-media-post-unit.
function searchTile(p) {
  const unit = p.d.createElement('div');
  unit.dataset.id = 'search-media-post-unit';
  p.player.closest('shreddit-post').replaceWith(unit);
  unit.append(p.player);
  p.player.setAttribute('player-type', 'search_results');
  return unit;
}
// Allow → revoke → allow again while the page stays open (docs/popup-settings-spec.md, A5 and A6).
async function grantedEmbed(t) {
  const p = page(t),
    e = frameEmbed(p, 'https://www.redgifs.com/ifr/example'),
    told = [];
  const c = new p.W.RTVideoControl.Videos({
    readSettings: async () => ({ embedStart: 'preview', embedBlockLinks: 'both', loopPolicy: 'never' }),
    readPreference: async () => true,
    readDirect: async () => ({ core: true, origins: [] }),
    observe: false
  });
  t.after(() => c.destroy?.());
  await c.ready;
  await flush();
  c.scan();
  e.frame.contentWindow.postMessage = (data) =>
    told.push(data.rtMedia + (data.block === undefined ? '' : ' ' + data.block));
  const say = (rtMedia, fields = {}) =>
    p.W.dispatchEvent(
      new p.W.MessageEvent('message', {
        data: { rtMedia, ...fields },
        origin: 'https://www.redgifs.com',
        source: e.frame.contentWindow
      })
    );
  say('hello', { playing: false, rendered: true });
  return { p, e, c, told, say, state: () => c.frames.get(e.frame) };
}
// ---- Volume memory in embedded players (docs/video-control-spec.md, L1–L10). ----
async function memory(t, settings = {}, saved = null) {
  const p = page(t),
    e = embed(p),
    c = await hoverController(p, { volumeMemory: true, ...settings }),
    log = [],
    stored = [];
  c.savedVolume = saved;
  c.saveVolume = (v) => stored.push(v);
  e.node.addEventListener('rt-embed-volume', () => {
    log.push([e.node.dataset.rtTargetVolume, e.node.dataset.rtTargetMuted].join(' '));
    delete e.node.dataset.rtTargetVolume;
    delete e.node.dataset.rtTargetMuted;
  });
  e.node.addEventListener('rt-embed-sound', () => log.push('sound'));
  return {
    p,
    e,
    c,
    log,
    stored,
    playing: () => e.node.dispatchEvent(new p.W.Event('rt-embed-playing', { bubbles: true })),
    says: (level) => {
      e.node.dataset.rtLevel = typeof level === 'string' ? level : JSON.stringify(level);
      e.node.dispatchEvent(new p.W.Event('rt-embed-level', { bubbles: true }));
    },
    saved: () => JSON.parse(JSON.stringify(c.savedVolume))
  };
}
module.exports = {
  clockNow,
  sleep,
  flush,
  postPath,
  continuationKey,
  page,
  settingsHtml,
  nativeMove,
  pointer,
  hoverController,
  waitForHover,
  surfaceClick,
  phone,
  settle,
  scroll,
  embedKey,
  embed,
  frameEmbed,
  embedly,
  controlled,
  directPage,
  directController,
  frameSays,
  frameHello,
  directControls,
  detailEmbedPage,
  ytDetail,
  activate,
  directOpen,
  searchTile,
  grantedEmbed,
  memory
};
