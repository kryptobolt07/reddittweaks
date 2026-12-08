const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  sleep,
  flush,
  postPath,
  continuationKey,
  page,
  pointer,
  hoverController,
  waitForHover,
  surfaceClick,
  phone,
  settle,
  scroll,
  embed,
  frameEmbed,
  directPage,
  directController,
  activate,
  searchTile
} = require('../helpers/video-control.cjs');

// Phase 2 new media architecture tests: Passive Default, Click Interaction Matrix, and all 7 Enhancements.
test('passive default attaches zero observers/wrappers and live-toggling on and back off cleanly tears down', async (t) => {
  const p = page(t);
  const e = frameEmbed(p, 'https://www.redgifs.com/ifr/passive');
  let managed = 0;
  p.player.addEventListener('rt-manage-media-viewport', (ev) => {
    managed++;
    ev.preventDefault();
  });
  const c = new p.W.RTVideoControlRaw.Videos({ readSettings: async () => ({}), observe: false });
  await c.ready;
  await flush();
  assert.equal(c.active, false);
  assert.equal(p.io.observed.length, 0);
  assert.equal(managed, 0);
  assert.equal(e.frame.getAttribute('src'), 'https://www.redgifs.com/ifr/passive', 'raw embed is untouched');
  assert.equal(e.node.shadowRoot.querySelector('[data-rt-parked-cover]'), null);
  assert.equal(p.d.documentElement.hasAttribute('data-rt-embed-override'), false);
  assert.equal(p.d.documentElement.hasAttribute('data-rt-stream-quality'), false);
  // Live activate
  c.configure({ embedStart: 'play', streamQuality: 'saver' });
  assert.equal(c.active, true);
  assert.equal(e.frame.getAttribute('src'), 'about:blank');
  assert.equal(p.d.documentElement.hasAttribute('data-rt-embed-override'), true);
  assert.equal(p.d.documentElement.getAttribute('data-rt-stream-quality'), 'saver');
  // Live return to passive default
  c.configure({});
  assert.equal(c.active, false);
  assert.equal(e.frame.getAttribute('src'), 'https://www.redgifs.com/ifr/passive', 'parked embed restored');
  assert.equal(e.node.shadowRoot.querySelector('[data-rt-parked-cover]'), null);
  assert.equal(p.d.documentElement.hasAttribute('data-rt-embed-override'), false);
  assert.equal(p.d.documentElement.hasAttribute('data-rt-stream-quality'), false);
});

test('click matrix: inline + unmute unmutes first without pausing and lets the second click pause; silent videos pass through', async (t) => {
  const p = page(t);
  await hoverController(p, { videoStart: 'default', mediaClickAction: 'inline', clickAudio: 'unmute' });
  const c = surfaceClick(p);
  p.video.muted = true;
  p.video.volume = 0.6;
  p.start();
  // 1st click on playing muted video: unmutes in place, does NOT reach native pause toggle
  p.click(p.video);
  assert.deepEqual(c.count(), { toggled: 0, opened: 0 });
  assert.equal(p.video.muted, false);
  assert.equal(p.video.paused, false);
  // 2nd click while playing & unmuted: passes through to native pause toggle
  p.click(p.video);
  assert.deepEqual(c.count(), { toggled: 1, opened: 0 });
  // Silent video (has-audio="false"): 1st click passes through without trapping
  const q = page(t);
  q.player.setAttribute('has-audio', 'false');
  await hoverController(q, { videoStart: 'default', mediaClickAction: 'inline', clickAudio: 'unmute' });
  const qc = surfaceClick(q);
  q.video.muted = true;
  q.start();
  q.click(q.video);
  assert.deepEqual(qc.count(), { toggled: 1, opened: 0 });
});

test('click matrix: strict click-target isolation preserves title, controls, and GIF independence', async (t) => {
  const p = page(t);
  const slider = p.d.createElement('input');
  slider.type = 'range';
  slider.setAttribute('role', 'slider');
  p.root.append(slider);
  await hoverController(p, { videoStart: 'preview', mediaClickAction: 'open', clickAudio: 'unmute' });
  let titleClicks = 0,
    sliderClicks = 0,
    ccClicks = 0;
  p.title.addEventListener('click', () => titleClicks++);
  slider.addEventListener('click', () => sliderClicks++);
  p.root.getElementById('cc').addEventListener('click', () => ccClicks++);
  pointer(p);
  await waitForHover();
  p.click(slider);
  p.click(p.root.getElementById('cc'));
  assert.equal(sliderClicks, 1, 'scrubber slider is never hijacked');
  assert.equal(ccClicks, 1, 'captions button is never hijacked');
  assert.equal(titleClicks, 0);
  // GIF ignores video click/audio/open rules
  const g = page(t);
  g.player.setAttribute('post-type', 'gif');
  await hoverController(g, { gifStart: 'autoplay', mediaClickAction: 'open', clickAudio: 'unmute' });
  let gifOpened = 0;
  g.title.addEventListener('click', () => gifOpened++);
  g.video.muted = true;
  g.start();
  g.click(g.video);
  assert.equal(gifOpened, 0, 'GIF never inherits video mediaClickAction');
  assert.equal(g.video.muted, true, 'GIF never inherits clickAudio');
});

test('click matrix: fullscreen action invokes native fullscreen button and applies clickAudio', async (t) => {
  const p = page(t);
  const fsBtn = p.d.createElement('button');
  fsBtn.className = 'fullscreen-button';
  let fsClicks = 0;
  fsBtn.addEventListener('click', () => fsClicks++);
  p.root.append(fsBtn);
  await hoverController(p, { videoStart: 'play', mediaClickAction: 'fullscreen', clickAudio: 'unmute' });
  p.video.muted = true;
  p.video.volume = 0.7;
  p.click(p.video);
  assert.equal(fsClicks, 1, 'uses native fullscreen button');
  assert.equal(p.video.paused, false);
  assert.equal(p.video.muted, false);
});

test('click matrix: open action with videoOpenPost=default opens permalink without DOM reparenting', async (t) => {
  const p = page(t);
  await hoverController(p, {
    videoStart: 'preview',
    mediaClickAction: 'open',
    clickAudio: 'unmute',
    videoOpenPost: 'default'
  });
  let opened = 0,
    held = 0;
  p.title.addEventListener('click', () => opened++);
  p.player.addEventListener('rt-hold-feed-video', (ev) => {
    held++;
    ev.preventDefault();
  });
  pointer(p);
  await waitForHover();
  p.click(p.video);
  assert.equal(opened, 1, 'opens post permalink');
  assert.equal(held, 0, 'no DOM reparenting when videoOpenPost is default');
  assert.equal(p.W.sessionStorage.getItem(continuationKey), null);
});

test('enhancement: singleVideo defaults to off (allows concurrent play) and pauses competitors when enabled', async (t) => {
  const setupTwo = async (singleVideo) => {
    const p = page(t);
    const second = p.player.cloneNode();
    second.id = 'p2';
    const root2 = second.attachShadow({ mode: 'open' });
    root2.innerHTML = '<button class="play-pause-button">Play</button><video></video>';
    const post2 = Object.assign(p.d.createElement('shreddit-post'), { id: 't3_two' });
    post2.append(second);
    p.player.closest('shreddit-post').after(post2);
    const c = new p.W.RTVideoControlRaw.Videos({
      readSettings: async () => ({ singleVideo, mediaClickAction: 'inline' }),
      observe: false
    });
    await c.ready;
    await flush();
    c.scan();
    const other = root2.querySelector('video');
    p.startFromControl();
    root2
      .querySelector('button')
      .dispatchEvent(new p.W.Event('pointerdown', { bubbles: true, composed: true }));
    other._playing = true;
    other.dispatchEvent(new p.W.Event('play'));
    return { v1: p.video, v2: other };
  };
  const off = await setupTwo(false);
  assert.equal(off.v1.paused, false, 'singleVideo=false allows concurrent playback');
  assert.equal(off.v2.paused, false);
  const on = await setupTwo(true);
  assert.equal(on.v1.paused, true, 'singleVideo=true pauses earlier video');
  assert.equal(on.v2.paused, false);
});

test('enhancement: volumeMemory persists user volume changes and restores via rt-video-volume', async (t) => {
  const p = page(t);
  const saved = [],
    synced = [];
  p.player.addEventListener('rt-video-volume', () => synced.push(p.player.dataset.rtTargetVolume));
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ volumeMemory: true }),
    readVolume: async () => ({ volume: 0.42, muted: false }),
    saveVolume: (val) => saved.push(val),
    observe: false
  });
  await c.ready;
  await flush();
  assert.equal(p.video.volume, 0.42, 'restored saved volume on attach');
  assert.deepEqual(synced, ['0.42'], 'synced to Reddit volumeController');
  p.startFromControl();
  p.video.volume = 0.75;
  p.video.muted = false;
  p.video.dispatchEvent(new p.W.Event('volumechange'));
  await sleep(200);
  assert.deepEqual(JSON.parse(JSON.stringify(saved)), [{ volume: 0.75, muted: false }]);
});

test('enhancement: volumeMemory falls back to localStorage when chrome.storage.local rejects (TRUSTED_CONTEXTS)', async (t) => {
  const p = page(t);
  p.W.chrome = {
    storage: {
      local: {
        get: () => Promise.reject(new Error('Access to storage is not allowed from this context')),
        set: () => Promise.reject(new Error('Access to storage is not allowed from this context'))
      }
    }
  };
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ volumeMemory: true }),
    observe: false
  });
  await c.ready;
  await flush();
  p.startFromControl();
  p.video.volume = 0.64;
  p.video.muted = false;
  p.video.dispatchEvent(new p.W.Event('volumechange'));
  await sleep(220);
  assert.deepEqual(
    JSON.parse(p.W.localStorage.getItem('rt-video-volume-v1')),
    { volume: 0.64, muted: false },
    'persists to localStorage on storage.local rejection'
  );
  // Fresh controller on same origin reads back from localStorage despite rejecting storage.local
  const p2 = page(t);
  p2.W.localStorage.setItem('rt-video-volume-v1', JSON.stringify({ volume: 0.64, muted: false }));
  p2.W.chrome = p.W.chrome;
  const c2 = new p2.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ volumeMemory: true }),
    observe: false
  });
  await c2.ready;
  await flush();
  assert.equal(p2.video.volume, 0.64, 'restores from localStorage fallback on storage.local rejection');
});

test('enhancement: videoScrollAway=mini floats detail video offscreen, docks back on scroll return, and falls back to pause if unsupported', async (t) => {
  const p = page(t, { detail: true });
  const events = [];
  let slot = null;
  p.player.addEventListener('rt-mini-enter', (ev) => {
    events.push('enter');
    slot = p.d.createElement('div');
    slot.dataset.rtMiniSlot = '';
    p.player.before(slot);
    ev.preventDefault();
  });
  p.d.addEventListener('rt-mini-exit', () => events.push('exit'));
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ videoScrollAway: 'mini' }),
    observe: false
  });
  await c.ready;
  await flush();
  p.startFromControl();
  p.io.cb([{ target: p.player, intersectionRatio: 0 }]);
  assert.deepEqual(events, ['enter']);
  assert.equal(p.video.paused, false, 'keeps playing in mini-player');
  assert.ok(p.io.observed.includes(slot));
  p.io.cb([{ target: slot, intersectionRatio: 0.6 }]);
  assert.deepEqual(events, ['enter', 'exit'], 'docks back when slot returns');
  // Dismissed mini-player does not re-open on same post until manually replayed
  p.io.cb([{ target: p.player, intersectionRatio: 0 }]);
  p.player.dispatchEvent(new p.W.Event('rt-mini-dismissed', { bubbles: true }));
  p.io.cb([{ target: p.player, intersectionRatio: 0 }]);
  assert.equal(events.filter((e) => e === 'enter').length, 2, 'does not re-open after user dismissed');
  // Fallback to pause when rt-mini-enter is not handled (e.g. Firefox embed without moveBefore)
  const q = page(t, { detail: true });
  const e = embed(q, { state: 'playing' });
  let paused = 0;
  e.node.addEventListener('rt-embed-offscreen', () => paused++);
  const c2 = new q.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ videoScrollAway: 'mini' }),
    observe: false
  });
  await c2.ready;
  await flush();
  q.io.cb([{ target: e.node, intersectionRatio: 0 }]);
  assert.equal(paused, 1, 'falls back to pause when rt-mini-enter is unhandled');
});

test('enhancement: holdFor2x speeds up playing native video on desktop hold and touch right-40% long-press, swallowing trailing click', async (t) => {
  const p = page(t);
  p.video.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300 });
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ holdFor2x: true }),
    observe: false
  });
  await c.ready;
  await flush();
  p.startFromControl();
  const clicks = surfaceClick(p);
  const down = (pointerType, clientX) => {
    const ev = new p.W.MouseEvent('pointerdown', {
      bubbles: true,
      composed: true,
      button: 0,
      clientX,
      clientY: 150
    });
    Object.defineProperty(ev, 'pointerType', { value: pointerType });
    p.video.dispatchEvent(ev);
  };
  // Touch left side (25% < 60%): ignored
  down('touch', 100);
  await sleep(380);
  assert.equal(p.video.playbackRate, 1, 'left zone on touch does not trigger 2x');
  // Touch right side (80% >= 60%): triggers 2x
  down('touch', 320);
  await sleep(380);
  assert.equal(p.video.playbackRate, 2);
  assert.ok(p.root.querySelector('[data-rt-speed-pill]'));
  const ctx = new p.W.Event('contextmenu', { bubbles: true, cancelable: true, composed: true });
  p.video.dispatchEvent(ctx);
  assert.equal(ctx.defaultPrevented, true, 'suppresses mobile contextmenu while holding');
  p.W.dispatchEvent(new p.W.MouseEvent('pointerup', { bubbles: true }));
  assert.equal(p.video.playbackRate, 1, 'restores original speed');
  assert.equal(p.root.querySelector('[data-rt-speed-pill]'), null);
  p.click(p.video);
  assert.equal(clicks.count().toggled, 0, 'trailing click after release is swallowed');
  // Desktop mouse hold (300ms)
  down('mouse', 100);
  await sleep(330);
  assert.equal(p.video.playbackRate, 2);
  p.W.dispatchEvent(new p.W.MouseEvent('pointerup', { bubbles: true }));
  assert.equal(p.video.playbackRate, 1);
});

test('enhancement: loopPolicy supports always, never, and short (<30s) while excluding GIFs', async (t) => {
  const p = page(t);
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  Object.defineProperty(p.video, 'duration', { value: 15, configurable: true });
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ loopPolicy: 'short' }),
    observe: false
  });
  await c.ready;
  await flush();
  assert.equal(p.video.loop, true, '15s video loops under short policy');
  Object.defineProperty(p.video, 'duration', { value: 45, configurable: true });
  p.video.dispatchEvent(new p.W.Event('durationchange'));
  assert.equal(p.video.loop, false, '45s video does not loop under short policy');
  // Under never, immediate unsolicited restart right after ended is paused
  c.configure({ loopPolicy: 'never' });
  assert.equal(p.video.loop, false);
  p.video.dispatchEvent(new p.W.Event('ended'));
  p.video._playing = true;
  p.video.dispatchEvent(new p.W.Event('play'));
  assert.equal(p.video.paused, true, 'unsolicited loop restart blocked under never');
  // Under always, ended replays from 0
  c.configure({ loopPolicy: 'always' });
  assert.equal(p.video.loop, true);
  p.video.currentTime = 45;
  p.video._playing = false;
  p.video.dispatchEvent(new p.W.Event('ended'));
  assert.equal(p.video.currentTime, 0);
  assert.equal(p.video.paused, false);
  // GIF is never forced to never-loop
  const g = page(t);
  g.player.setAttribute('post-type', 'gif');
  g.video.loop = true;
  const cg = new g.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ loopPolicy: 'never' }),
    observe: false
  });
  await cg.ready;
  await flush();
  assert.equal(g.video.loop, true, 'GIF ignores video loopPolicy');
});

test('Media search tab videos follow the start choice: the one you stop on previews on phones', async (t) => {
  const p = page(t);
  searchTile(p);
  phone(p);
  const controller = await hoverController(p, { videoStart: 'preview' });
  assert.equal(controller.previewable(p.player), true);
  scroll(p);
  await settle();
  assert.equal(p.video.paused, false, 'the settled tile previews');
  assert.equal(p.video.muted, true);
  // A search_results player outside a Media tile is not feed media.
  const q = page(t);
  q.player.setAttribute('player-type', 'search_results');
  const other = await hoverController(q, { videoStart: 'preview' });
  assert.equal(other.previewable(q.player), false);
});
test('Media search tiles preview from the poster and the center Play control starts the clip in place', async (t) => {
  const p = page(t),
    tile = searchTile(p),
    link = p.d.createElement('a'),
    poster = p.d.createElement('img');
  link.href = postPath;
  tile.append(link);
  link.append(p.player, poster);
  const control = await hoverController(p, { videoStart: 'preview' });
  const play = p.root.querySelector('button[data-rt-video-play]');
  assert.ok(play && !play.hidden);
  p.video.addEventListener('play', () => p.video.dispatchEvent(new p.W.Event('playing')));
  pointer(p, 'pointerover', 'mouse', { target: poster });
  await waitForHover();
  assert.equal(p.video.paused, false);
  assert.equal(p.video.muted, true);
  assert.equal(play.hidden, true);
  control.stopHover();
  p.video.dispatchEvent(new p.W.Event('pause'));
  assert.equal(play.hidden, false);
  control.configure({ videoStart: 'play' });
  let cardClicks = 0;
  link.addEventListener('click', () => cardClicks++);
  p.click(play);
  assert.equal(p.video.paused, false);
  assert.equal(cardClicks, 0);
  assert.equal(control.resultOpen, undefined);
});
test('a mouse can preview a Media tile on a touch-capable desktop when Reddit’s play command stalls', async (t) => {
  const p = page(t);
  searchTile(p);
  phone(p);
  const control = await hoverController(p, { videoStart: 'preview' });
  p.video.src = 'https://v.redd.it/test/DASH_480.mp4';
  let handled = 0;
  p.player.addEventListener('rt-play-video', (event) => {
    handled++;
    event.preventDefault();
  });
  const setTimer = p.W.setTimeout.bind(p.W);
  p.W.setTimeout = (fn, ms) => setTimer(fn, ms === 1500 ? 20 : ms);
  pointer(p);
  await waitForHover();
  assert.equal(handled, 1);
  assert.equal(p.video.paused, false, 'the same video can start directly when the native command stalls');
  assert.equal(p.video.muted, true);
  control.stopHover();
  assert.equal(p.video.paused, true);
});
test('a paused feed video can use the shared Play control before Reddit draws its poster button', async (t) => {
  const p = page(t);
  await hoverController(p, { videoStart: 'play' });
  const play = p.root.querySelector('button[data-rt-video-play]');
  assert.equal(play.hidden, false);
  p.video.addEventListener('play', () => p.video.dispatchEvent(new p.W.Event('playing')));
  let cardClicks = 0;
  p.player.closest('shreddit-post').addEventListener('click', () => cardClicks++);
  p.click(play);
  assert.equal(p.video.paused, false);
  assert.equal(play.hidden, true);
  assert.equal(cardClicks, 0);
});
test('Post opened directly also covers a post opened from a search result tile', async (t) => {
  for (const [fromResult, expectMuted] of [
    [true, true],
    [false, false]
  ]) {
    const p = directPage(t);
    p.W.history.replaceState({}, '', '/search/?q=ice+cream&type=media');
    const control = await directController(p, { videoDirectOpen: 'muted' });
    assert.equal(control.landing, '', 'a search page is not a landing post');
    const tile = p.d.createElement('div');
    if (fromResult) tile.dataset.id = 'search-media-post-unit';
    const link = p.d.createElement('a');
    link.href = postPath;
    tile.append(link);
    p.d.body.append(tile);
    p.click(link);
    p.W.history.pushState({}, '', postPath);
    p.d.dispatchEvent(new p.W.Event('reddit:route'));
    await flush();
    control.scan();
    p.redditAutoplay(false);
    assert.equal(control.landing, fromResult ? 'test' : '');
    assert.equal(
      p.video.muted,
      expectMuted,
      fromResult ? 'the result post follows Play muted' : 'other in-app opens keep Reddit’s start'
    );
  }
});

test('opening a playing native Media tile carries its time into the post', async (t) => {
  for (const [isGif, videoOpenPost, expected] of [
    [false, 'position', 6.25],
    [true, 'position', 6.25],
    [false, 'start', 0]
  ]) {
    const p = page(t),
      tile = searchTile(p),
      link = p.d.createElement('a');
    p.W.history.replaceState({}, '', '/search/?q=sample&type=media');
    link.href = postPath;
    tile.append(link);
    link.append(p.player);
    if (isGif) p.player.setAttribute('src', 'https://preview.redd.it/sample.gif?format=mp4');
    const target = p.player.cloneNode();
    target.setAttribute('player-type', 'post_detail_screen');
    const targetVideo = target.attachShadow({ mode: 'open' }).appendChild(p.d.createElement('video'));
    Object.defineProperty(targetVideo, 'readyState', { value: 2 });
    p.W.HTMLMediaElement.prototype.play = function () {
      this._playing = true;
      return Promise.resolve();
    };
    const c = new p.W.RTVideoControlRaw.Videos({
      readSettings: async () => ({ videoOpenPost, clickAudio: 'unmute', videoDirectOpen: 'pause' }),
      observe: false
    });
    await c.ready;
    p.video._playing = true;
    p.video.currentTime = 6.25;
    p.click(p.video);
    assert.equal(c.pending.saved.time, expected);
    p.W.history.pushState({}, '', postPath);
    p.d.body.append(target);
    p.d.dispatchEvent(new p.W.Event('reddit:route'));
    assert.equal(targetVideo.currentTime, expected);
    assert.equal(targetVideo.paused, false);
    assert.equal(targetVideo.muted, isGif);
  }
});

test('a Visual search clip hands its moment to the opened post under Seamless post transition', async (t) => {
  for (const [videoOpenPost, source, expectTime, expectMuted] of [
    ['position', 'media', 7, true],
    ['start', 'media', 0, true],
    ['position', 'viewer', 9, false],
    ['default', 'media', null, null]
  ]) {
    const p = page(t, { detail: true });
    p.W.history.replaceState({}, '', '/search/?q=ice+cream&type=media&rt_visual=1');
    p.W.HTMLMediaElement.prototype.play = function () {
      this._playing = true;
      this.dispatchEvent(new p.W.Event('play'));
      return Promise.resolve();
    };
    Object.defineProperty(p.video, 'readyState', { value: 1, configurable: true });
    const c = new p.W.RTVideoControlRaw.Videos({
      readSettings: async () => ({ videoOpenPost, clickAudio: 'muted' }),
      readPreference: async () => false,
      observe: false
    });
    await c.ready;
    await flush();
    p.d.dispatchEvent(
      new p.W.CustomEvent('rt-visual-continue', {
        detail: { id: 'test', time: source === 'viewer' ? 9 : 7, source, muted: source !== 'viewer' }
      })
    );
    p.W.history.pushState({}, '', postPath);
    p.d.dispatchEvent(new p.W.Event('reddit:route'));
    await flush();
    c.scan();
    await flush();
    if (expectTime === null) {
      assert.ok(!c.pending, 'Reddit Default keeps Reddit’s own start');
      continue;
    }
    assert.equal(p.video.paused, false, videoOpenPost + '/' + source);
    assert.equal(p.video.currentTime, expectTime);
    assert.equal(p.video.muted, expectMuted);
  }
});

test('embed stills read directly from /svc/shreddit/partial-feed-post (YouTube, shreddit-player preview, and compactView fallback)', async (t) => {
  const p = page(t);
  const urls = [];
  p.W.fetch = async (url) => {
    const href = String(url);
    urls.push(href);
    const id = /t3_(\w+)/.exec(href)?.[1];
    if (id === 'ytpost') {
      return {
        ok: true,
        status: 200,
        text: async () =>
          '<shreddit-post id="t3_ytpost"><shreddit-embed html="&lt;iframe src=&quot;https://www.youtube.com/embed/dQw4w9WgXcQ&quot;&gt;&lt;/iframe&gt;"></shreddit-embed></shreddit-post>'
      };
    }
    if (id === 'compactpost') {
      if (href.includes('fvt=compactView')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            '<shreddit-post id="t3_compactpost"><div slot="thumbnail"><img src="https://external-preview.redd.it/compact-thumb.jpg?s=1"></div></shreddit-post>'
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          '<shreddit-post id="t3_compactpost"><shreddit-embed html="&lt;iframe src=&quot;https://www.redgifs.com/ifr/compact&quot;&gt;&lt;/iframe&gt;"></shreddit-embed></shreddit-post>'
      };
    }
    if (id === 'playerpost') {
      return {
        ok: true,
        status: 200,
        text: async () =>
          '<shreddit-post id="t3_playerpost"><shreddit-player preview="https://preview.redd.it/player-preview.jpg"></shreddit-player></shreddit-post>'
      };
    }
    if (id === 'player2post') {
      return {
        ok: true,
        status: 200,
        text: async () =>
          '<shreddit-post id="t3_player2post"><shreddit-player-2 preview="https://preview.redd.it/player2-preview.jpg"></shreddit-player-2></shreddit-post>'
      };
    }
    return { ok: false, status: 404, text: async () => '' };
  };
  const mkPost = (id, iframeSrc) => {
    const post = p.d.createElement('shreddit-post');
    post.id = 't3_' + id;
    p.d.body.append(post);
    const node = p.d.createElement('shreddit-embed');
    node.setAttribute('providername', 'RedGIFs');
    node.setAttribute('embed-html', `<iframe src="${iframeSrc}"></iframe>`);
    node.attachShadow({ mode: 'open' });
    post.append(node);
  };
  p.player.closest('shreddit-post').remove();
  mkPost('ytpost', 'https://www.youtube.com/embed/dQw4w9WgXcQ');
  mkPost('compactpost', 'https://www.redgifs.com/ifr/compact');
  mkPost('playerpost', 'https://www.redgifs.com/ifr/player');
  mkPost('player2post', 'https://www.redgifs.com/ifr/player2');
  const c = await hoverController(p, { embedStart: 'play' });
  c.scan();
  await flush();
  await sleep(900);
  assert.equal(c.posters.get('t3_ytpost')?.[0], 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  assert.equal(
    c.posters.get('t3_compactpost')?.[0],
    'https://external-preview.redd.it/compact-thumb.jpg?s=1'
  );
  assert.equal(c.posters.get('t3_playerpost')?.[0], 'https://preview.redd.it/player-preview.jpg');
  assert.equal(c.posters.get('t3_player2post')?.[0], 'https://preview.redd.it/player2-preview.jpg');
  assert.equal(urls.filter((u) => u.includes('.json')).length, 0, 'never requests legacy .json endpoints');
  assert.ok(
    urls.some((u) => u.includes('/svc/shreddit/partial-feed-post/t3_compactpost?fvt=compactView')),
    'falls back to compactView for pictureless embeds'
  );
  assert.equal(
    urls.some((u) => u.includes('/svc/shreddit/partial-feed-post/t3_ytpost?fvt=compactView')),
    false,
    'YouTube embed synthesizes still without compactView request'
  );
});
test('Media search tab on touch: holding a clip shows loading ring and preloads, latches playback on, scopes click suppression, and toggles off on second hold', async (t) => {
  const p = page(t);
  searchTile(p);
  phone(p);
  p.W.RTVideoOverlay.bindPlayer(p.player);
  const controller = await hoverController(p, { videoStart: 'play' });
  const playBtn = p.player.shadowRoot.querySelector('[data-rt-video-play]');
  let prepares = 0;
  p.player.addEventListener('rt-prepare-feed-preview', () => prepares++);
  const down = (x = 50) => {
    const ev = new p.W.MouseEvent('pointerdown', {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: x,
      clientY: 150
    });
    Object.defineProperty(ev, 'pointerType', { value: 'touch' });
    p.video.dispatchEvent(ev);
  };
  // A moving finger is a scroll.
  down();
  p.d.dispatchEvent(new p.W.MouseEvent('pointermove', { bubbles: true, clientX: 90, clientY: 150 }));
  await sleep(340);
  assert.equal(p.video.paused, true, 'a scroll starts nothing');
  p.W.dispatchEvent(new p.W.MouseEvent('pointerup', { bubbles: true }));
  // Early lift after ring/preload threshold cancels cleanly.
  down();
  await sleep(130);
  assert.ok(playBtn.querySelector('[data-rt-video-loading]'), 'loading ring shows while holding');
  assert.ok(prepares >= 1, 'video preloads in parallel during hold');
  p.W.dispatchEvent(new p.W.MouseEvent('pointerup', { bubbles: true }));
  assert.equal(playBtn.querySelector('[data-rt-video-loading]'), null, 'early lift clears loading ring');
  assert.equal(p.video.paused, true, 'early lift does not start playback');
  // Full hold latches muted playback ON and keeps playing after finger lifts.
  down();
  await sleep(340);
  await flush();
  assert.equal(p.video.paused, false, 'held clip plays even with Only when I press Play');
  assert.equal(p.video.muted, true);
  const ctx = new p.W.Event('contextmenu', { bubbles: true, cancelable: true, composed: true });
  p.video.dispatchEvent(ctx);
  assert.equal(ctx.defaultPrevented, true, 'no long-press menu');
  p.W.dispatchEvent(new p.W.MouseEvent('pointerup', { bubbles: true }));
  assert.equal(p.video.paused, false, 'lifting keeps the latched preview playing');
  assert.equal(controller.hovered, p.player);
  // Header/profile taps are NEVER swallowed by the held tile's click suppression.
  const profileBtn = p.d.createElement('button');
  profileBtn.id = 'expand-user-drawer-button';
  p.d.body.append(profileBtn);
  let profClicked = 0;
  profileBtn.addEventListener('click', () => profClicked++);
  profileBtn.dispatchEvent(
    new p.W.MouseEvent('click', { bubbles: true, cancelable: true, composed: true, button: 0 })
  );
  assert.equal(profClicked, 1, 'tapping profile icon right after hold is not swallowed');
  // Trailing click on the held tile itself IS swallowed.
  const click = new p.W.MouseEvent('click', { bubbles: true, cancelable: true, composed: true, button: 0 });
  p.video.dispatchEvent(click);
  assert.equal(click.defaultPrevented, true, 'the click on the held tile that ends a hold is swallowed');
  // Second hold toggles the playing preview off.
  down();
  await sleep(340);
  await flush();
  assert.equal(p.video.paused, true, 'second hold stops the playing preview');
  assert.equal(controller.hovered, null);
  p.W.dispatchEvent(new p.W.MouseEvent('pointerup', { bubbles: true }));
});
test('phone preview activation skips taps on header/search buttons so first tap registers cleanly', async (t) => {
  const p = page(t);
  phone(p, true, 130);
  activate(p, { hasBeenActive: true, isActive: false });
  const controller = await hoverController(p);
  let attempts = 0,
    inGesture = false;
  p.video.play = () => {
    attempts++;
    if (!inGesture) return Promise.reject(new p.W.DOMException('Autoplay blocked', 'NotAllowedError'));
    p.start();
    return Promise.resolve();
  };
  controller.pickInView(true);
  await flush();
  assert.equal(attempts, 1);
  const btn = p.d.createElement('button');
  btn.id = 'expand-user-drawer-button';
  p.d.body.append(btn);
  inGesture = true;
  pointer(p, 'click', 'touch', { target: btn });
  inGesture = false;
  assert.equal(attempts, 1, 'tapping profile/cancel button does not trigger background preview activation');
});
test('a preview that ends, or that the reader takes over, hands Reddit’s player its own mute state back', async (t) => {
  const p = page(t);
  searchTile(p);
  phone(p);
  const controller = await hoverController(p, { videoStart: 'preview' });
  const events = [];
  for (const type of ['rt-prepare-feed-preview', 'rt-release-feed-preview'])
    p.player.addEventListener(type, () => events.push(type));
  scroll(p);
  await settle();
  assert.equal(p.video.paused, false);
  controller.stopHover();
  assert.deepEqual(events, ['rt-prepare-feed-preview', 'rt-release-feed-preview']);
});
