const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const { withRuntime } = require('../helpers/runtime.cjs');
const {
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
  embed
} = require('../helpers/video-control.cjs');

test('video discovery registers changed media, ignores unrelated DOM, and releases removed players', async (t) => {
  const { W, d, player } = page(t);
  const controller = new W.RTVideoControlRaw.Videos({ readSettings: async () => ({ videoStart: 'play' }) });
  await controller.ready;
  const rescans = [];
  const scanMedia = controller.scanMedia.bind(controller);
  controller.scanMedia = (players, embeds) => {
    rescans.push([...players, ...embeds].map((node) => node.id));
    scanMedia(players, embeds);
  };
  const chat = d.createElement('aside');
  chat.innerHTML = '<div>Chat update</div>';
  d.body.append(chat);
  await flush();
  assert.deepEqual(rescans, []);
  const second = d.createElement('shreddit-player');
  second.id = 'p2';
  second.setAttribute('player-type', 'in_feed_player');
  second.attachShadow({ mode: 'open' }).append(d.createElement('video'));
  player.parentElement.append(second);
  await flush();
  assert.deepEqual(rescans, [['p2']]);
  assert.equal(controller.players.has(second), true);
  second.remove();
  await flush();
  assert.equal(controller.players.has(second), false);
  assert.equal(controller.players.has(player), true);
  controller.destroy();
});
test('Reddit’s autoplay preference is read from its settings page once per session and account', async (t) => {
  const { W, d } = page(t),
    store = new Map(),
    storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  let fetches = 0;
  const fetcher = async (url) => {
    fetches++;
    assert.equal(url, '/settings/preferences');
    return { text: async () => settingsHtml(true) };
  };
  assert.equal(await W.RTVideoControl.readAutoplayDisabled({ doc: d, fetcher, store: storage }), true);
  assert.equal(await W.RTVideoControl.readAutoplayDisabled({ doc: d, fetcher, store: storage }), true);
  assert.equal(fetches, 1, 'cached');
  d.querySelector('shreddit-app').setAttribute('logged-in-user-id', 't2_bob');
  assert.equal(
    await W.RTVideoControl.readAutoplayDisabled({
      doc: d,
      fetcher: async () => ({ text: async () => settingsHtml(false) }),
      store: storage
    }),
    false,
    'another account reads its own'
  );
  d.querySelector('shreddit-app').setAttribute('user-logged-in', 'false');
  assert.equal(
    await W.RTVideoControl.readAutoplayDisabled({ doc: d, fetcher, store: storage }),
    null,
    'signed out: nothing is enforced'
  );
});
test('default settings are genuinely passive, while Autoplay plays in-view muted and Play only starts nothing', async (t) => {
  const passive = page(t);
  let asked = 0;
  passive.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new passive.W.Event('play'));
    return Promise.resolve();
  };
  Object.defineProperty(passive.video, 'readyState', { value: 1, configurable: true });
  passive.player.getBoundingClientRect = () => ({ top: 100, bottom: 400, height: 300, left: 0, width: 390 });
  const c0 = new passive.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({}),
    readPreference: async () => {
      asked++;
      return false;
    },
    observe: false
  });
  await c0.ready;
  await flush();
  assert.equal(c0.active, false, 'fresh install attaches zero observers/listeners');
  assert.equal(passive.io.observed.length, 0, 'zero IntersectionObserver entries in passive default');
  passive.start();
  assert.equal(passive.video.paused, false, 'Reddit native autoplay is never blocked in passive default');
  assert.equal(asked, 0, 'Reddit preference is never fetched');
  const p = page(t);
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  Object.defineProperty(p.video, 'readyState', { value: 1, configurable: true });
  p.player.getBoundingClientRect = () => ({ top: 100, bottom: 400, height: 300, left: 0, width: 390 });
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ videoStart: 'autoplay' }),
    readPreference: async () => false,
    observe: false
  });
  await c.ready;
  await flush();
  c.scan();
  p.start();
  assert.equal(p.video.paused, true, 'Autoplay mode replaces Reddit native autoplay');
  p.W.dispatchEvent(new p.W.Event('scroll'));
  await sleep(250);
  assert.equal(p.video.paused, false, 'Autoplay plays the video in view');
  assert.equal(p.video.muted, true);
  const q = page(t);
  const d = new q.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ videoStart: 'play' }),
    readPreference: async () => false,
    observe: false
  });
  await d.ready;
  await flush();
  q.start();
  q.W.dispatchEvent(new q.W.Event('scroll'));
  await sleep(250);
  assert.equal(q.video.paused, true, 'Only when I press Play');
  q.startFromControl();
  assert.equal(q.video.paused, false, 'your own Play still plays');
});
test('video choices default to passive Reddit/Provider defaults, and legacy opt-ins migrate cleanly', () => {
  const W = new JSDOM('', { runScripts: 'outside-only' }).window;
  W.eval(withRuntime(fs.readFileSync('extension/post-model.js', 'utf8')));
  const v = (raw) => W.RTPostModel.videoSettings(raw);
  assert.deepEqual(
    JSON.parse(JSON.stringify(v({}))),
    {
      videoStart: 'default',
      embedStart: 'default',
      gifStart: 'default',
      mediaClickAction: 'default',
      clickAudio: 'muted',
      embedBlockLinks: 'off',
      singleVideo: false,
      volumeMemory: false,
      videoScrollAway: 'default',
      videoOpenPost: 'default',
      cardClickAudio: 'keep',
      videoDirectOpen: 'default',
      holdFor2x: false,
      loopPolicy: 'default',
      streamQuality: 'auto'
    },
    '100% passive defaults on fresh install'
  );
  for (const value of ['default', 'muted', 'sound', 'paused'])
    assert.equal(v({ videoDirectOpen: value }).videoDirectOpen, value);
  assert.equal(
    v({ videoDirectOpen: 'loud' }).videoDirectOpen,
    'default',
    'unknown direct-open choices fall back to Reddit Default'
  );
  const migrated = v({
    videoPreviewsInView: true,
    videoPreviewClickPlays: true,
    videoPreviewRestart: true,
    videoUnmutePreview: false,
    videoOpenPost: 'continue',
    videoScrollAway: 'reddit'
  });
  assert.equal(migrated.videoStart, 'preview');
  assert.equal(migrated.mediaClickAction, 'inline');
  assert.equal(migrated.clickAudio, 'muted');
  assert.equal(migrated.videoOpenPost, 'start');
  assert.equal(migrated.videoScrollAway, 'default');
  assert.equal(v({ videoPreviewClick: 'here', videoUnmutePreview: true }).clickAudio, 'unmute');
  assert.equal(v({ videoStart: 'hover' }).videoStart, 'preview');
  assert.equal(v({ videoStart: 'reddit', videoStartTouch: 'reddit' }).videoStart, 'default');
  W.close();
});
test('GIFs and embeds are independent of videoStart and default to passive', () => {
  const W = new JSDOM('', { runScripts: 'outside-only' }).window;
  try {
    W.eval(withRuntime(fs.readFileSync('extension/post-model.js', 'utf8')));
    const normalize = W.RTPostModel.normalizeSettings;
    const onlyVideo = normalize({ videoStart: 'preview' });
    assert.equal(onlyVideo.videoStart, 'preview');
    assert.equal(onlyVideo.embedStart, 'default');
    assert.equal(onlyVideo.gifStart, 'default');
    const chosen = normalize({ videoStart: 'preview', embedStart: 'play', gifStart: 'autoplay' });
    assert.equal(chosen.videoStart, 'preview');
    assert.equal(chosen.embedStart, 'play');
    assert.equal(chosen.gifStart, 'autoplay');
  } finally {
    W.close();
  }
});
test('automatic GIF loops keep playing alongside one video and stop out of view', async (t) => {
  const p = page(t),
    gif = p.player.cloneNode();
  gif.id = 'p2';
  gif.setAttribute('post-type', 'gif');
  gif.attachShadow({ mode: 'open' }).append(p.d.createElement('video'));
  p.player.after(gif);
  const media = gif.shadowRoot.querySelector('video');
  for (const node of [gif, p.player]) node.getBoundingClientRect = () => ({ top: 160, height: 300 });
  for (const video of [media, p.video]) Object.defineProperty(video, 'readyState', { value: 1 });
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  const control = new p.W.RTVideoControl.Videos({
    readSettings: async () => ({ videoStart: 'play', embedStart: 'play' }),
    observe: false
  });
  await control.ready;
  control.pickInView();
  assert.equal(media.paused, false);
  assert.equal(media.muted, true);
  assert.equal(media.loop, true);
  assert.equal(p.video.paused, true);
  p.startFromControl();
  assert.equal(p.video.paused, false);
  assert.equal(media.paused, false);
  p.io.cb([{ target: gif, intersectionRatio: 0.2 }]);
  assert.equal(media.paused, true);
});
test('embeds in Play only mode do not preview when video Autoplay is on', async (t) => {
  const p = page(t),
    e = embed(p);
  e.node.getBoundingClientRect = () => ({ top: 180, height: 330 });
  const control = await hoverController(p, { videoStart: 'autoplay', embedStart: 'play' });
  control.pickInView();
  assert.deepEqual(e.calls, []);
});
test('a native comment GIF follows its mode and never loads or plays in a collapsed thread', async (t) => {
  const p = page(t, { detail: true }),
    thread = p.d.createElement('shreddit-comment');
  thread.innerHTML =
    '<details><figure class="rte-media"><shreddit-player gif></shreddit-player></figure></details>';
  p.d.body.append(thread);
  const details = thread.querySelector('details'),
    player = thread.querySelector('shreddit-player');
  const media = player.attachShadow({ mode: 'open' }).appendChild(p.d.createElement('video'));
  player.getBoundingClientRect = () => ({ top: 200, height: 250 });
  Object.defineProperty(media, 'readyState', { value: 1 });
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  const control = new p.W.RTVideoControl.Videos({
    readSettings: async () => ({ gifStart: 'autoplay' }),
    observe: false
  });
  await control.ready;
  control.pickInView();
  assert.equal(media.paused, true);
  details.open = true;
  control.pickInView();
  assert.equal(media.paused, false);
  assert.equal(media.muted, true);
  details.open = false;
  details.dispatchEvent(new p.W.Event('toggle'));
  assert.equal(media.paused, true);
});
test('a tapped direct comment video preview plays in place with sound', async (t) => {
  const p = page(t, { detail: true }),
    thread = p.d.createElement('shreddit-comment');
  thread.innerHTML = '<details open><figure class="rte-media"><video></video></figure></details>';
  p.d.body.append(thread);
  const media = thread.querySelector('video');
  media.getBoundingClientRect = () => ({ top: 220, height: 300 });
  Object.defineProperty(media, 'readyState', { value: 1 });
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  const control = new p.W.RTVideoControl.Videos({
    readSettings: async () => ({ videoStart: 'autoplay', videoUnmutePreview: true }),
    observe: false
  });
  await control.ready;
  control.pickInView();
  assert.equal(media.paused, false);
  assert.equal(media.muted, true);
  p.click(media);
  assert.equal(media.paused, false);
  assert.equal(media.muted, false);
  assert.equal(media.controls, true);
});
test('a playing video pauses once less than half of it is on screen, and stays paused', async (t) => {
  const { W, player, video, io } = page(t);
  const v = new W.RTVideoControl.Videos({
    readSettings: async () => ({}),
    readPreference: async () => false,
    observe: false
  });
  await v.ready;
  await flush();
  assert.deepEqual([...io.options.threshold], [0, 0.5, 0.6, 1]);
  video._playing = true;
  io.cb([{ target: player, intersectionRatio: 0.8 }]);
  assert.equal(video.paused, false);
  io.cb([{ target: player, intersectionRatio: 0.3 }]);
  assert.equal(video.paused, true);
  assert.equal(player.dataset.rtPausedAway, 'true');
  const off = page(t);
  const v2 = new off.W.RTVideoControl.Videos({
    readSettings: async () => ({ videoScrollAway: 'reddit' }),
    readPreference: async () => false,
    observe: false
  });
  await v2.ready;
  off.video._playing = true;
  off.io.cb([{ target: off.player, intersectionRatio: 0 }]);
  assert.equal(off.video.paused, false, 'switch off');
});
test('a playing feed video carries its position into its post, and the scroll-away knob still pauses it', async (t) => {
  const a = page(t);
  a.video.currentTime = 12.5;
  a.video.muted = false;
  const va = new a.W.RTVideoControl.Videos({
    readSettings: async () => ({}),
    readPreference: async () => false,
    observe: false
  });
  await va.ready;
  await flush();
  a.startFromControl();
  a.click(a.title);
  a.video.currentTime = 13.75;
  a.video.volume = 0.4;
  a.video.playbackRate = 1.5;
  a.W.dispatchEvent(new a.W.Event('pagehide'));
  const saved = a.W.sessionStorage.getItem(continuationKey);
  assert.ok(saved, 'the click remembers the playing position');
  const b = page(t, { detail: true });
  b.W.sessionStorage.setItem(continuationKey, saved);
  let plays = 0;
  b.W.HTMLMediaElement.prototype.play = function () {
    plays++;
    this._playing = true;
    return Promise.resolve();
  };
  Object.defineProperty(b.video, 'duration', { value: 30, configurable: true });
  Object.defineProperty(b.video, 'readyState', { value: 1, configurable: true });
  const v = new b.W.RTVideoControl.Videos({
    readSettings: async () => ({ videoOpenPost: 'continue' }),
    readPreference: async () => true,
    observe: false
  });
  await v.ready;
  await flush();
  assert.equal(
    b.video.currentTime,
    13.75,
    'the post resumes at the position reached when the feed page left'
  );
  assert.equal(b.video.muted, false);
  assert.ok(b.video.volume < 0.4, 'sound fades in');
  await sleep(260);
  assert.equal(b.video.volume, 0.4);
  assert.equal(b.video.playbackRate, 1.5);
  assert.equal(b.video._playing, true);
  assert.equal(plays, 1);
  assert.equal(b.W.sessionStorage.getItem(continuationKey), null, 'the handoff is used once');
  b.io.cb([{ target: b.player, intersectionRatio: 0.2 }]);
  assert.equal(b.video.paused, false, 'a post video plays on while partly visible');
  b.io.cb([{ target: b.player, intersectionRatio: 0 }]);
  assert.equal(b.video.paused, true, 'scrolling it fully away pauses it');
  const c = page(t, { detail: true });
  c.W.sessionStorage.setItem(continuationKey, saved);
  Object.defineProperty(c.video, 'duration', { value: 30, configurable: true });
  Object.defineProperty(c.video, 'readyState', { value: 1, configurable: true });
  const off = new c.W.RTVideoControl.Videos({
    readSettings: async () => ({ videoOpenPost: 'reddit' }),
    readPreference: async () => false,
    observe: false
  });
  await off.ready;
  await flush();
  assert.equal(c.video.currentTime, 0, 'switch off');
});
test('only opening the playing video’s own post in the same tab prepares continuation', async (t) => {
  const p = page(t);
  const controller = new p.W.RTVideoControl.Videos({ readPreference: async () => false, observe: false });
  await controller.ready;
  p.video.currentTime = 4;
  p.start();
  p.click(p.title);
  assert.equal(
    p.W.sessionStorage.getItem(continuationKey),
    null,
    'native autoplay did not start with a media gesture'
  );
  p.startFromControl();
  for (const [target, options] of [
    [p.root.querySelector('button'), {}],
    [p.d.querySelector('a[href^="/user"]'), {}],
    [p.title, { ctrlKey: true }],
    [p.title, { button: 1 }]
  ]) {
    p.click(target, options);
    assert.equal(p.W.sessionStorage.getItem(continuationKey), null);
  }
  p.title.target = '_blank';
  p.click(p.title);
  assert.equal(p.W.sessionStorage.getItem(continuationKey), null);
  p.title.removeAttribute('target');
  p.video.pause();
  p.click(p.title);
  assert.equal(p.W.sessionStorage.getItem(continuationKey), null);
});
test('a late detail video takes over at its first metadata event while the SPA feed keeps playing', async (t) => {
  const p = page(t);
  const controller = new p.W.RTVideoControl.Videos({ readPreference: async () => true, observe: false });
  await controller.ready;
  p.video.currentTime = 8;
  p.startFromControl();
  p.click(p.title);
  p.W.history.pushState({}, '', postPath);
  const duplicate = p.player.cloneNode();
  duplicate.attachShadow({ mode: 'open' }).append(p.d.createElement('video'));
  p.player.after(duplicate);
  controller.scan();
  assert.ok(p.W.sessionStorage.getItem(continuationKey), 'a feed player on the new URL does not consume it');
  const detail = p.player.cloneNode();
  detail.setAttribute('player-type', 'post_detail_screen');
  p.player.after(detail);
  const root = detail.attachShadow({ mode: 'open' });
  controller.scan();
  assert.equal(p.video.paused, false, 'opening the post leaves the feed player running');
  p.io.cb([{ target: p.player, intersectionRatio: 0 }]);
  assert.equal(p.video.paused, false, 'a transient layout collapse does not pause the outgoing player');
  p.video.currentTime = 9.25;
  p.video.dispatchEvent(new p.W.Event('timeupdate'));
  const video = p.d.createElement('video');
  root.append(video);
  let preloads = 0;
  detail.addEventListener('rt-prepare-detail-video', () => preloads++);
  controller.scan();
  controller.scan();
  assert.equal(preloads, 1, 'a lazy detail player is asked to load metadata once');
  let playedAt;
  video.play = function () {
    playedAt = this.currentTime;
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  Object.defineProperty(video, 'readyState', { value: 1 });
  video.dispatchEvent(new p.W.Event('loadedmetadata'));
  assert.equal(playedAt, 9.25);
  assert.equal(video.paused, false, 'continuation is allowed with native autoplay disabled');
  assert.equal(p.video.paused, true, 'only one player continues');
  assert.equal(p.W.sessionStorage.getItem(continuationKey), null);
});
test('returning to the feed before metadata arrives cancels the pending detail playback', async (t) => {
  const p = page(t);
  const controller = new p.W.RTVideoControl.Videos({ readPreference: async () => false, observe: false });
  await controller.ready;
  p.video.currentTime = 8;
  p.startFromControl();
  p.click(p.title);
  p.W.history.pushState({}, '', postPath);
  const detail = p.player.cloneNode();
  detail.setAttribute('player-type', 'post_detail_screen');
  p.player.after(detail);
  const video = p.d.createElement('video');
  detail.attachShadow({ mode: 'open' }).append(video);
  controller.scan();
  p.W.history.replaceState({}, '', '/r/videos/');
  p.W.dispatchEvent(new p.W.PopStateEvent('popstate'));
  Object.defineProperty(video, 'readyState', { value: 1 });
  video.dispatchEvent(new p.W.Event('loadedmetadata'));
  assert.equal(video.currentTime, 0);
  assert.equal(p.W.sessionStorage.getItem(continuationKey), null);
});
test('a post video pauses once fully out of view and resumes at the same time when half of it is back', async (t) => {
  const p = page(t, { detail: true });
  const v = new p.W.RTVideoControl.Videos({
    readSettings: async () => ({}),
    readPreference: async () => false,
    observe: false
  });
  await v.ready;
  await flush();
  let plays = 0;
  p.W.HTMLMediaElement.prototype.play = function () {
    plays++;
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  p.startFromControl();
  p.video.currentTime = 20;
  p.io.cb([{ target: p.player, intersectionRatio: 0.3 }]);
  assert.equal(p.video.paused, false);
  p.io.cb([{ target: p.player, intersectionRatio: 0 }]);
  assert.equal(p.video.paused, true);
  p.io.cb([{ target: p.player, intersectionRatio: 0.3 }]);
  assert.equal(p.video.paused, true, 'a sliver does not restart it');
  // Reddit unloaded the source while it was far away.
  p.video.currentTime = 0;
  Object.defineProperty(p.video, 'readyState', { value: 0, configurable: true });
  let loads = 0;
  p.player.addEventListener('rt-prepare-detail-video', () => loads++);
  p.io.cb([{ target: p.player, intersectionRatio: 0.6 }]);
  p.io.cb([{ target: p.player, intersectionRatio: 1 }]);
  assert.equal(loads, 1);
  assert.equal(p.video.paused, true);
  Object.defineProperty(p.video, 'readyState', { value: 1, configurable: true });
  p.video.dispatchEvent(new p.W.Event('loadedmetadata'));
  assert.equal(p.video.currentTime, 20);
  assert.equal(p.video.paused, false);
  assert.equal(plays, 1);
  assert.equal(p.player.dataset.rtPausedAway, undefined);
  p.video.pause();
  p.io.cb([{ target: p.player, intersectionRatio: 0 }]);
  p.io.cb([{ target: p.player, intersectionRatio: 1 }]);
  assert.equal(p.video.paused, true, 'a video the user paused stays paused');
  const f = page(t);
  const vf = new f.W.RTVideoControl.Videos({
    readSettings: async () => ({}),
    readPreference: async () => false,
    observe: false
  });
  await vf.ready;
  f.video._playing = true;
  f.io.cb([{ target: f.player, intersectionRatio: 0.3 }]);
  f.io.cb([{ target: f.player, intersectionRatio: 1 }]);
  assert.equal(f.video.paused, true, 'feed videos pause at half and stay paused');
  const off = page(t, { detail: true });
  const vo = new off.W.RTVideoControl.Videos({
    readSettings: async () => ({ videoScrollAway: 'reddit' }),
    readPreference: async () => false,
    observe: false
  });
  await vo.ready;
  off.video._playing = true;
  off.io.cb([{ target: off.player, intersectionRatio: 0 }]);
  assert.equal(off.video.paused, false, 'switch off');
});
test('the same playing media survives feed removal and moves into the detail slot without another play', async (t) => {
  const p = page(t),
    calls = nativeMove(p);
  const controller = new p.W.RTVideoControl.Videos({ readPreference: async () => false, observe: false });
  await controller.ready;
  p.startFromControl();
  p.video.currentTime = 8;
  const feed = p.player.parentElement;
  const surface = feed.closest('main');
  const before = surface.outerHTML.length;
  p.click(p.title);
  assert.notEqual(p.player.parentElement, feed);
  assert.equal(
    p.d.documentElement.hasAttribute('data-rt-media-moving'),
    true,
    'filtered feeds stay visible while it moves'
  );
  // structural: absence of a retired selector in the stylesheet text has no runtime counterpart
  assert.equal(
    fs.readFileSync('extension/post-discovery.css', 'utf8').includes('data-rt-video-outgoing'),
    false
  );
  assert.equal([...surface.attributes].length, 0, 'the feed stays on screen as Reddit leaves it');
  assert.ok(surface.outerHTML.length < before, 'only the player left the card');
  assert.equal(
    p.player.parentElement.style.position,
    'absolute',
    'the video stays at its card place in document coordinates above the feed'
  );
  assert.deepEqual(calls, ['begin']);
  p.player.pause('background');
  assert.equal(p.video.paused, false, 'Reddit’s navigation pause leaves the held player running');
  p.W.history.pushState({}, '', postPath);
  feed.remove();
  p.io.cb([{ target: p.player, intersectionRatio: 0 }]);
  assert.equal(p.video.isConnected, true, 'the departed feed does not disconnect its video');
  assert.equal(p.video.paused, false);
  p.video.currentTime = 9.25;
  const detail = p.d.createElement('shreddit-post');
  detail.id = 't3_test';
  const shell = p.player.cloneNode();
  shell.setAttribute('player-type', 'post_detail_screen');
  shell.className = 'detail-layout';
  detail.append(shell);
  p.d.body.append(detail);
  controller.scan();
  assert.equal(detail.querySelector('shreddit-player'), p.player);
  assert.equal(p.player.shadowRoot.querySelector('video'), p.video);
  assert.equal(p.video.currentTime, 9.25);
  assert.equal(p.video.paused, false);
  assert.equal(p.player.className, 'detail-layout');
  assert.equal(
    feed.querySelector('shreddit-player').getAttribute('player-type'),
    'in_feed_player',
    'a cached feed still has its player when restored'
  );
  assert.deepEqual(calls, ['begin', 'end']);
  assert.equal(p.d.documentElement.hasAttribute('data-rt-media-moving'), false);
  assert.equal(p.W.sessionStorage.getItem(continuationKey), null);
  p.player.pause('background');
  assert.equal(p.video.paused, true, 'normal pause behavior resumes after placement');
});
test('cancelling before the detail slot mounts restores the playing player to its original feed', async (t) => {
  const p = page(t),
    calls = nativeMove(p);
  const controller = new p.W.RTVideoControl.Videos({ readPreference: async () => false, observe: false });
  await controller.ready;
  p.startFromControl();
  const feed = p.player.parentElement;
  p.click(p.title);
  assert.notEqual(p.player.parentElement, feed);
  p.W.dispatchEvent(new p.W.PopStateEvent('popstate'));
  assert.equal(p.player.parentElement, feed);
  assert.equal(p.video.paused, false);
  assert.deepEqual(calls, ['begin', 'end']);
});

test('a wheel scroll during the move stays free instead of pausing or cancelling playback', async (t) => {
  const p = page(t),
    calls = nativeMove(p);
  const controller = new p.W.RTVideoControl.Videos({ readPreference: async () => false, observe: false });
  await controller.ready;
  p.startFromControl();
  p.video.currentTime = 8;
  const feed = p.player.parentElement;
  p.click(p.title);
  assert.notEqual(p.player.parentElement, feed);
  const wheel = new p.W.WheelEvent('wheel', { deltaY: 20, bubbles: true, cancelable: true });
  p.W.dispatchEvent(wheel);
  assert.equal(wheel.defaultPrevented, false, 'scrolling is never frozen');
  assert.equal(
    p.player.parentElement.style.position,
    'absolute',
    'the player stays anchored in document coordinates'
  );
  assert.equal(p.video.paused, false, 'playback does not pause');
  assert.deepEqual(calls, ['begin']);
  assert.equal(p.d.documentElement.hasAttribute('data-rt-media-moving'), true);
  p.W.history.pushState({}, '', postPath);
  const post = p.d.createElement('shreddit-post');
  post.id = 't3_test';
  p.d.body.append(post);
  const detail = p.player.cloneNode();
  detail.setAttribute('player-type', 'post_detail_screen');
  post.append(detail);
  detail.attachShadow({ mode: 'open' }).appendChild(p.d.createElement('video'));
  controller.handoff();
  assert.equal(p.player.parentElement, post, 'still lands seamlessly in the post');
  assert.equal(p.video.paused, false);
  assert.equal(p.d.documentElement.hasAttribute('data-rt-media-moving'), false);
});
test('Back before the detail slot mounts releases the native pause override', async (t) => {
  const p = page(t),
    calls = nativeMove(p);
  const controller = new p.W.RTVideoControl.Videos({ readPreference: async () => false, observe: false });
  await controller.ready;
  p.startFromControl();
  const feed = p.player.parentElement;
  p.click(p.title);
  p.W.dispatchEvent(new p.W.PopStateEvent('popstate'));
  assert.equal(p.player.parentElement, feed);
  assert.equal(p.video.paused, false);
  assert.deepEqual(calls, ['begin', 'end']);
  assert.equal(p.W.sessionStorage.getItem(continuationKey), null);
});
test('the native video keeps playing across feed removal', async (t) => {
  const p = page(t),
    calls = nativeMove(p);
  const controller = await hoverController(p);
  p.startFromControl();
  p.video.currentTime = 8;
  const card = p.player.closest('shreddit-post');
  p.click(p.title);
  p.W.history.pushState({}, '', postPath);
  card.remove();
  p.video.currentTime = 9;
  assert.equal(p.video.isConnected, true);
  const post = p.d.createElement('shreddit-post');
  post.id = 't3_test';
  p.d.body.append(post);
  const detail = p.player.cloneNode();
  detail.setAttribute('player-type', 'post_detail_screen');
  post.append(detail);
  const video = detail.attachShadow({ mode: 'open' }).appendChild(p.d.createElement('video'));
  Object.defineProperty(video, 'readyState', { value: 1 });
  controller.scan();
  assert.equal(detail.isConnected, false);
  assert.equal(post.querySelector('shreddit-player'), p.player);
  assert.equal(p.video.currentTime, 9);
  assert.equal(p.video.paused, false);
  assert.deepEqual(calls, ['begin', 'end']);
});
test('placement ignores old visibility readings and observes the painted post for scroll-away pauses', async (t) => {
  const p = page(t);
  nativeMove(p);
  const controller = new p.W.RTVideoControl.Videos({ readPreference: async () => false, observe: false });
  await controller.ready;
  const frames = [];
  p.W.requestAnimationFrame = (callback) => frames.push(callback);
  p.startFromControl();
  p.click(p.title);
  p.W.history.pushState({}, '', postPath);
  const detail = p.player.cloneNode();
  detail.setAttribute('player-type', 'post_detail_screen');
  p.d.querySelector('main shreddit-post').append(detail);
  controller.scan();
  assert.equal(p.player.getAttribute('player-type'), 'post_detail_screen');
  assert.equal(p.io.unobserved.at(-1), p.player);
  const stale = { target: p.player, intersectionRatio: 0, time: p.W.performance.now() };
  p.io.cb([stale]);
  assert.equal(p.video.paused, false);
  await sleep(1); // the painted frame lands after the stale reading, as on the wall clock
  while (frames.length) frames.shift()();
  assert.equal(p.io.observed.filter((player) => player === p.player).length, 2);
  p.io.cb([stale]);
  assert.equal(p.video.paused, false, 'a queued feed entry cannot pause the detail player');
  p.io.cb([{ target: p.player, intersectionRatio: 0, time: p.W.performance.now() }]);
  assert.equal(p.video.paused, true, 'fresh geometry still pauses real scroll-away');
});
test('the native player carries its sound into the detail slot', async (t) => {
  const p = page(t),
    calls = nativeMove(p);
  const controller = new p.W.RTVideoControl.Videos({ readPreference: async () => false, observe: false });
  await controller.ready;
  const sound = [];
  p.player.volumeController = {
    setVolume(position) {
      sound.push(position);
    }
  };
  p.video.muted = false;
  p.video.volume = 0.36;
  p.startFromControl();
  p.click(p.title);
  p.W.history.pushState({}, '', postPath);
  const detail = p.player.cloneNode();
  detail.setAttribute('player-type', 'post_detail_screen');
  const post = p.d.createElement('shreddit-post');
  post.id = 't3_test';
  post.append(detail);
  p.d.querySelector('main').append(post);
  controller.scan();
  assert.deepEqual(sound, [0.6], 'the post re-applies Reddit’s sound state');
  assert.equal(post.querySelector('shreddit-player'), p.player);
  assert.equal(detail.isConnected, false);
  assert.deepEqual(calls, ['begin', 'end']);
});
test('previews start through Reddit’s own player so its controls show them playing', async (t) => {
  const p = page(t);
  nativeMove(p);
  await hoverController(p);
  let plays = 0;
  p.player.mediaActionsController = {};
  p.player.play = function () {
    plays++;
    p.video._playing = true;
    p.video.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  pointer(p);
  await waitForHover();
  assert.equal(plays, 1);
  assert.equal(p.video.paused, false);
  assert.equal(p.video.muted, true);
});
test('sound for a preview goes through Reddit’s own volume state', async (t) => {
  const p = page(t);
  nativeMove(p);
  await hoverController(p, { videoPreviewClickPlays: true });
  const set = [];
  p.player.volumeController = {
    setVolume(position) {
      set.push(position);
    }
  };
  p.video.volume = 0.25;
  pointer(p);
  await waitForHover();
  p.click(p.video);
  assert.deepEqual(set, [0.5], 'Reddit squares its slider position');
  assert.equal(p.video.muted, false);
});
test('the held video stays visible until Reddit lays out the detail slot', async (t) => {
  const p = page(t);
  nativeMove(p);
  const controller = new p.W.RTVideoControl.Videos({ readPreference: async () => false, observe: false });
  await controller.ready;
  let notify,
    visible = false;
  p.W.ResizeObserver = class {
    constructor(callback) {
      notify = callback;
    }
    observe() {}
    disconnect() {}
  };
  p.startFromControl();
  p.click(p.title);
  p.W.history.pushState({}, '', postPath);
  const detail = p.player.cloneNode();
  detail.setAttribute('player-type', 'post_detail_screen');
  detail.getBoundingClientRect = () => ({
    left: 0,
    top: 90,
    width: visible ? 700 : 0,
    height: visible ? 390 : 0
  });
  p.d.querySelector('main shreddit-post').append(detail);
  controller.scan();
  assert.equal(p.player.getAttribute('player-type'), 'in_feed_player');
  assert.equal(p.player.parentElement.style.position, 'absolute');
  assert.equal(p.video.paused, false);
  visible = true;
  notify();
  assert.equal(p.player.getAttribute('player-type'), 'post_detail_screen');
  assert.equal(p.video.paused, false);
});
test('only hovering a paused feed video previews it, and play continues with audio from the current position', async (t) => {
  const p = page(t);
  await hoverController(p);
  p.start();
  assert.equal(p.video.paused, true, 'idle autoplay stays paused');
  pointer(p, 'pointerover', 'touch');
  await waitForHover();
  assert.equal(p.video.paused, true);
  pointer(p);
  await waitForHover();
  assert.equal(p.video.paused, false);
  assert.equal(p.video.muted, true);
  p.video.currentTime = 4.25;
  p.root.getElementById('play').addEventListener('click', () => p.video.pause());
  p.click(p.root.getElementById('play'));
  pointer(p, 'pointerout');
  assert.equal(p.video.currentTime, 4.25);
  assert.equal(p.video.muted, false);
  assert.equal(p.video.paused, false, 'the first play click cannot become pause');
});
test('leaving pauses the preview at its playhead and opening the post keeps that position and the chosen mute setting', async (t) => {
  const p = page(t);
  await hoverController(p, { videoUnmutePreview: false });
  pointer(p);
  await waitForHover();
  p.video.currentTime = 6.5;
  pointer(p, 'pointerout');
  assert.equal(p.video.paused, false, 'a short grace after leaving the card');
  await sleep(260);
  assert.equal(p.video.paused, true);
  assert.equal(p.video.currentTime, 6.5);
  p.click(p.title);
  const saved = JSON.parse(p.W.sessionStorage.getItem(continuationKey));
  assert.equal(saved.time, 6.5);
  assert.equal(saved.muted, true);
});
test('captions keep preview mode and the native mute button can promote playback without a second toggle', async (t) => {
  const p = page(t);
  await hoverController(p);
  pointer(p);
  await waitForHover();
  p.click(p.root.getElementById('cc'));
  assert.equal(p.video.muted, true);
  p.root.getElementById('mute').addEventListener('click', () => {
    p.video.muted = !p.video.muted;
  });
  let opened = 0;
  p.title.addEventListener('click', () => opened++);
  p.click(p.root.getElementById('mute'));
  pointer(p, 'pointerout');
  assert.equal(opened, 0, 'sound acts in place');
  assert.equal(p.video.muted, false);
  assert.equal(p.video.paused, false);
});
test('moving from a playing preview to its title keeps it; leaving the card pauses after 250 ms unless the pointer returns', async (t) => {
  const p = page(t);
  await hoverController(p);
  pointer(p);
  await waitForHover();
  pointer(p, 'pointerout', 'mouse', { related: p.title });
  pointer(p, 'pointerover', 'mouse', { target: p.title, related: p.player });
  await sleep(300);
  assert.equal(p.video.paused, false, 'the title is part of the card');
  assert.equal(p.video.muted, true);
  pointer(p, 'pointerout', 'mouse', { target: p.title, related: p.d.body });
  await sleep(100);
  pointer(p, 'pointerover', 'mouse', { target: p.title, related: p.d.body });
  await sleep(300);
  assert.equal(p.video.paused, false, 'returning within the grace keeps it');
  pointer(p, 'pointerout', 'mouse', { target: p.title, related: p.d.body });
  await sleep(260);
  assert.equal(p.video.paused, true);
});
test('a preview stays muted when Reddit re-applies a saved unmuted volume', async (t) => {
  const p = page(t);
  await hoverController(p);
  pointer(p);
  await waitForHover();
  p.video.muted = false;
  p.video.dispatchEvent(new p.W.Event('volumechange'));
  assert.equal(p.video.muted, true);
  p.root.getElementById('mute').addEventListener('click', () => {
    p.video.muted = false;
    p.video.dispatchEvent(new p.W.Event('volumechange'));
  });
  p.click(p.root.getElementById('mute'));
  assert.equal(p.video.muted, false, 'the user’s own sound button still works');
});
test('a volume set on a preview’s own slider is the viewer’s: kept unmuted and remembered', async (t) => {
  const p = page(t);
  const c = await hoverController(p, { volumeMemory: true });
  const slider = p.root.appendChild(p.d.createElement('div'));
  slider.className = 'volume-slider';
  pointer(p);
  await waitForHover();
  assert.equal(p.video.muted, true, 'previewing muted');
  // Reddit's slider sets the level as the press starts, before any click.
  slider.dispatchEvent(new p.W.MouseEvent('pointerdown', { bubbles: true, composed: true, button: 0 }));
  p.video.volume = 0.8;
  p.video.muted = false;
  p.video.dispatchEvent(new p.W.Event('volumechange'));
  assert.equal(p.video.muted, false, 'not muted again by the preview');
  assert.deepEqual({ ...c.savedVolume }, { volume: 0.8, muted: false }, 'remembered');
});
test('a pointer that leaves the player before the preview starts cancels it', async (t) => {
  const p = page(t);
  await hoverController(p);
  pointer(p);
  pointer(p, 'pointerout', 'mouse', { related: p.title });
  await waitForHover();
  assert.equal(p.video.paused, true);
});
test('clicking a preview opens its post by default, carrying the preview on with sound faded in', async (t) => {
  const p = page(t);
  await hoverController(p);
  const c = surfaceClick(p);
  p.video.volume = 0.8;
  pointer(p);
  await waitForHover();
  p.video.currentTime = 3.5;
  p.click(p.video);
  assert.deepEqual(
    c.count(),
    { toggled: 0, opened: 1 },
    'Reddit’s player does not see the click; its permalink does'
  );
  const saved = JSON.parse(p.W.sessionStorage.getItem(continuationKey));
  assert.equal(saved.time, 3.5);
  assert.equal(saved.muted, false);
  assert.equal(saved.volume, 0.8, 'the target volume, not the fade');
  assert.equal(p.video.paused, false);
  assert.equal(p.video.muted, false);
  assert.ok(p.video.volume < 0.8);
  await sleep(260);
  assert.equal(p.video.volume, 0.8);
});
test('Play here plays a clicked preview in place, and Start from beginning restarts on post open', async (t) => {
  const p = page(t);
  await hoverController(p, { mediaClickAction: 'inline', clickAudio: 'unmute' });
  const c = surfaceClick(p);
  pointer(p);
  await waitForHover();
  p.video.currentTime = 3.5;
  p.click(p.video);
  assert.deepEqual(c.count(), { toggled: 0, opened: 0 });
  assert.equal(p.video.currentTime, 3.5);
  assert.equal(p.video.paused, false);
  assert.equal(p.video.muted, false);
  pointer(p, 'pointerout');
  await sleep(260);
  assert.equal(p.video.paused, false, 'it is no longer a preview');
});
test('an opened preview can start from the beginning and keep its sound off', async (t) => {
  const p = page(t);
  await hoverController(p, { videoOpenPost: 'start', clickAudio: 'muted' });
  pointer(p);
  await waitForHover();
  p.video.currentTime = 3.5;
  p.click(p.video);
  const saved = JSON.parse(p.W.sessionStorage.getItem(continuationKey));
  assert.equal(saved.time, 0);
  assert.equal(saved.muted, true);
  assert.equal(p.video.muted, true);
});
test('on phones a muted preview starts once scrolling stops on a video, and a tap opens its post', async (t) => {
  const p = page(t);
  const box = phone(p);
  await hoverController(p, { videoPreviewsInView: true });
  scroll(p);
  await sleep(300);
  scroll(p);
  await sleep(300);
  assert.equal(p.video.paused, true, 'nothing starts while scrolling');
  await sleep(400);
  assert.equal(p.video.paused, false);
  assert.equal(p.video.muted, true);
  box.top = -60;
  scroll(p);
  await sleep(100);
  assert.equal(p.video.paused, false, 'a playing preview keeps going while scrolling');
  const c = surfaceClick(p);
  p.click(p.video);
  assert.deepEqual(c.count(), { toggled: 0, opened: 1 }, 'a tap opens the post');
});
test('a phone preview stops when it scrolls half away and the next settled video takes over', async (t) => {
  const p = page(t);
  const box = phone(p);
  await hoverController(p, { videoPreviewsInView: true });
  scroll(p);
  await settle();
  assert.equal(p.video.paused, false);
  box.top = -200;
  p.io.cb([{ target: p.player, intersectionRatio: 0.3 }]);
  assert.equal(p.video.paused, true);
  scroll(p);
  await settle();
  assert.equal(p.video.paused, true, 'below 60 % it is not chosen again');
});
test('a video already in view when the settings arrive previews after the pause', async (t) => {
  const p = page(t);
  phone(p);
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  Object.defineProperty(p.video, 'readyState', { value: 1, configurable: true });
  let finish;
  const controller = new p.W.RTVideoControl.Videos({
    readSettings: () => new Promise((r) => (finish = r)),
    readPreference: async () => true,
    observe: false
  });
  controller.scan();
  finish({ videoPreviewsInView: true });
  await controller.ready;
  await settle();
  assert.equal(p.video.paused, false);
  assert.equal(p.video.muted, true);
  controller.configure({});
  assert.equal(p.video.paused, true, 'turning the option off stops it');
});
test('a phone preview starts for a video that loads into view without a scroll', async (t) => {
  const p = page(t);
  phone(p);
  const post = p.player.parentElement,
    player = p.player;
  player.remove();
  const controller = await hoverController(p, { videoPreviewsInView: true });
  await settle();
  post.append(player);
  controller.scan();
  await settle();
  assert.equal(p.video.paused, false);
  assert.equal(p.video.muted, true);
});
test('each device follows its start mode: Play starts nothing, Smart Preview adapts to hover vs touch stop', async (t) => {
  for (const [coarse, settings, plays] of [
    [true, { videoStart: 'play' }, false],
    [false, { videoStart: 'preview' }, false],
    [false, { videoStart: 'autoplay' }, true],
    [true, { videoStart: 'preview' }, true]
  ]) {
    const p = page(t);
    phone(p, coarse);
    await hoverController(p, settings);
    scroll(p);
    await settle();
    assert.equal(p.video.paused, !plays, JSON.stringify(settings));
  }
});
test('a hover that ends during metadata loading cannot start playback later', async (t) => {
  const p = page(t);
  await hoverController(p);
  Object.defineProperty(p.video, 'readyState', { value: 0, configurable: true });
  let loads = 0;
  p.player.addEventListener('rt-prepare-feed-preview', () => loads++);
  pointer(p);
  await waitForHover();
  assert.equal(loads, 1);
  pointer(p, 'pointerout');
  Object.defineProperty(p.video, 'readyState', { value: 1, configurable: true });
  p.video.dispatchEvent(new p.W.Event('loadedmetadata'));
  assert.equal(p.video.paused, true);
});
test('native Play pressed before preview metadata arrives takes control immediately', async (t) => {
  const p = page(t);
  await hoverController(p);
  Object.defineProperty(p.video, 'readyState', { value: 0, configurable: true });
  pointer(p);
  await waitForHover();
  p.root.getElementById('play').addEventListener('click', p.start);
  p.click(p.root.getElementById('play'));
  pointer(p, 'pointerout');
  assert.equal(p.video.paused, false);
  assert.equal(p.video.muted, false);
});
