const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  clockNow,
  sleep,
  flush,
  postPath,
  continuationKey,
  page,
  pointer,
  hoverController,
  waitForHover,
  phone,
  embedKey,
  embed,
  frameEmbed,
  controlled,
  directPage,
  directController,
  frameSays,
  frameHello,
  directControls,
  detailEmbedPage,
  ytDetail,
  activate,
  directOpen
} = require('../helpers/video-control.cjs');

test('Post opened directly: Reddit Default leaves the landing post untouched and attaches nothing', async (t) => {
  const p = directPage(t);
  const control = await directController(p, { videoDirectOpen: 'default' });
  assert.equal(control.active, false, 'passive with every option at its default');
  p.redditAutoplay(false);
  assert.equal(p.video.paused, false);
  assert.equal(p.video.muted, false, 'Reddit decides the sound');
  assert.equal(
    control.isPassive({ ...control.choice, videoDirectOpen: 'muted' }),
    false,
    'any other choice activates the control'
  );
});
test('Post opened directly: Play muted keeps Reddit’s autoplay muted and starts it when Reddit would not', async (t) => {
  const p = directPage(t);
  const control = await directController(p, { videoDirectOpen: 'muted', videoStart: 'play' });
  assert.equal(control.landing, 'test');
  p.redditAutoplay(false);
  assert.equal(p.video.paused, false, 'the feed start option does not block the landing post');
  assert.equal(p.video.muted, true, 'sound Reddit brought back is turned off');
  p.video.muted = false;
  p.video.dispatchEvent(new p.W.Event('volumechange'));
  assert.equal(p.video.muted, true, 'Reddit re-applying its volume stays muted');
  p.root.getElementById('mute').addEventListener('click', () => {
    p.video.muted = false;
    p.video.dispatchEvent(new p.W.Event('volumechange'));
  });
  p.root
    .getElementById('mute')
    .dispatchEvent(new p.W.Event('pointerdown', { bubbles: true, composed: true }));
  p.click(p.root.getElementById('mute'));
  assert.equal(p.video.muted, false, 'the reader’s own sound button works');
  // Reddit's autoplay is off: nothing starts it, so the extension does, through Reddit's player, once it has metadata.
  const q = directPage(t);
  let viaReddit = 0;
  q.player.addEventListener('rt-play-video', () => viaReddit++);
  Object.defineProperty(q.video, 'readyState', { value: 0, configurable: true });
  await directController(q, { videoDirectOpen: 'muted' });
  assert.equal(q.video.paused, true, 'waits for metadata');
  Object.defineProperty(q.video, 'readyState', { value: 1, configurable: true });
  q.video.dispatchEvent(new q.W.Event('loadedmetadata'));
  assert.equal(q.video.paused, false);
  assert.equal(q.video.muted, true);
  assert.equal(viaReddit, 1, 'started through Reddit’s own play');
  q.video.pause();
  q.video.dispatchEvent(new q.W.Event('pause'));
  q.video.dispatchEvent(new q.W.Event('loadedmetadata'));
  assert.equal(q.calls.plays, 1, 'started once; a later pause is not undone');
});
test('Post opened directly: a lazy player is asked to load only when nothing arrives', async (t) => {
  const p = directPage(t);
  Object.defineProperty(p.video, 'readyState', { value: 0, configurable: true });
  const control = await directController(p, { videoDirectOpen: 'muted' });
  control.scan();
  assert.equal(p.calls.prepare, 0, 'Reddit loads its own source first');
  await sleep(1600);
  assert.equal(p.calls.prepare, 1, 'Reddit’s own loader is asked once after the wait');
});
test('Post opened directly: Stay paused stops every start the reader did not make, until Play', async (t) => {
  const p = directPage(t);
  const control = await directController(p, { videoDirectOpen: 'paused' });
  p.redditAutoplay();
  assert.equal(p.video.paused, true, 'Reddit’s autoplay is stopped');
  p.redditAutoplay();
  assert.equal(p.video.paused, true, 'and again when it retries');
  assert.equal(p.player.dataset.rtAutoplayBlocked, 'true');
  assert.equal(p.calls.plays, 0, 'nothing starts it');
  p.startFromControl();
  assert.equal(p.video.paused, false, 'the reader’s Play plays');
  p.video.pause();
  p.redditAutoplay();
  assert.equal(p.video.paused, false, 'after that, Reddit’s own behaviour returns');
  assert.equal(control.direct.ended, true);
  // A video Reddit already started before the settings arrived is paused at once.
  const q = directPage(t);
  q.redditAutoplay();
  await directController(q, { videoDirectOpen: 'paused' });
  assert.equal(q.video.paused, true);
});
test('Post opened directly: Play with sound unmutes when the browser allows it, through Reddit’s volume state', async (t) => {
  const p = directPage(t);
  await directController(p, { videoDirectOpen: 'sound' });
  p.video.volume = 0.4;
  p.redditAutoplay();
  assert.equal(p.video.muted, false);
  assert.equal(p.video.paused, false);
  await sleep(300);
  assert.equal(p.video.muted, false);
  assert.equal(p.calls.sound, 1, 'Reddit’s controls are told the sound is on');
  // A video without audio just plays.
  const q = directPage(t);
  q.player.setAttribute('has-audio', 'false');
  const control = await directController(q, { videoDirectOpen: 'sound' });
  q.redditAutoplay();
  assert.equal(q.video.muted, true);
  assert.equal(q.video.paused, false);
  assert.equal(control.direct.phase, 'playing');
});
test('Post opened directly: refused sound falls back to muted playback, and sound comes at the first click', async (t) => {
  const refuse = (p) => {
    // Chrome without user activation: unmuting a playing video pauses it.
    let muted = true;
    Object.defineProperty(p.video, 'muted', {
      configurable: true,
      get: () => muted,
      set(value) {
        muted = value;
        p.video.dispatchEvent(new p.W.Event('volumechange'));
        if (!value && !p.allowed && p.video._playing) {
          p.video._playing = false;
          p.video.dispatchEvent(new p.W.Event('pause'));
        }
      }
    });
  };
  const p = directPage(t);
  refuse(p);
  const control = await directController(p, { videoDirectOpen: 'sound' });
  p.redditAutoplay();
  assert.equal(p.video.paused, false, 'playing again at once');
  assert.equal(p.video.muted, true, 'muted');
  assert.equal(control.direct.phase, 'fallback');
  assert.equal(p.calls.sound, 0);
  p.allowed = true;
  p.d.body.dispatchEvent(new p.W.Event('pointerdown', { bubbles: true }));
  assert.equal(p.video.muted, true, 'a pointerdown alone is not an activation');
  p.click(p.d.body);
  assert.equal(p.video.muted, false, 'the first click on the page turns the sound on');
  assert.equal(p.calls.sound, 1);
  await sleep(250);
  assert.ok(p.video.volume > 0, 'faded in');
  // Using the player's own controls first leaves the sound to them.
  const q = directPage(t);
  refuse(q);
  await directController(q, { videoDirectOpen: 'sound' });
  q.redditAutoplay();
  q.allowed = true;
  q.click(q.root.getElementById('cc'));
  q.click(q.d.body);
  assert.equal(q.video.muted, true, 'no sound after the reader used the player');
  // Firefox answers before trying.
  const f = directPage(t);
  let unmutes = 0;
  f.video.addEventListener('volumechange', () => {
    if (!f.video.muted) unmutes++;
  });
  f.W.navigator.getAutoplayPolicy = () => 'allowed-muted';
  const ff = await directController(f, { videoDirectOpen: 'sound' });
  f.redditAutoplay();
  assert.equal(unmutes, 0);
  assert.equal(ff.direct.phase, 'fallback');
  assert.equal(f.video.paused, false);
});
test('Post opened directly: posts reached in-app or by a feed continuation are never managed', async (t) => {
  // Feed → post in the same tab: the continuation keeps its moment and sound, whatever the direct-open choice.
  const p = page(t);
  const controller = await directController(p, { videoDirectOpen: 'paused' }, { wrapped: true });
  assert.equal(controller.landing, '', 'the tab first loaded a feed');
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  p.video.currentTime = 8;
  p.startFromControl();
  p.video.muted = false;
  p.click(p.title);
  p.W.history.pushState({}, '', postPath);
  const detail = p.player.cloneNode();
  detail.setAttribute('player-type', 'post_detail_screen');
  p.player.after(detail);
  const video = p.d.createElement('video');
  detail.attachShadow({ mode: 'open' }).append(video);
  Object.defineProperty(video, 'readyState', { value: 1 });
  controller.scan();
  assert.equal(video.paused, false, 'the continuation plays');
  assert.equal(video.currentTime, 8);
  assert.equal(video.muted, false);
  // A full page load that continues a feed video is not a direct open either.
  const q = page(t, { detail: true });
  q.W.sessionStorage.setItem(
    continuationKey,
    JSON.stringify({
      id: 'test',
      owner: 't2_alice',
      at: clockNow(),
      time: 3,
      muted: false,
      volume: 0.5,
      rate: 1
    })
  );
  const restored = new q.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ videoDirectOpen: 'paused' }),
    readPreference: async () => false,
    observe: false
  });
  await restored.ready;
  assert.equal(restored.landing, '');
  // Leaving the landing post in-app ends it: coming back is not a direct open.
  const r = directPage(t);
  const back = await directController(r, { videoDirectOpen: 'paused' });
  r.W.history.pushState({}, '', '/r/videos/');
  r.W.dispatchEvent(new r.W.PopStateEvent('popstate'));
  assert.equal(back.landing, '');
  r.W.history.pushState({}, '', postPath);
  back.scan();
  r.redditAutoplay();
  assert.equal(r.video.paused, false, 'Reddit decides on the in-app visit');
});
test('Post opened directly: changing the choice with the post open applies to the next direct open only', async (t) => {
  const p = directPage(t);
  const control = await directController(p, { videoDirectOpen: 'muted' });
  p.redditAutoplay();
  assert.equal(p.video.muted, true);
  control.configure({ videoDirectOpen: 'paused' });
  assert.equal(p.video.paused, false, 'not paused on the open tab');
  p.redditAutoplay();
  assert.equal(p.video.paused, false);
  control.configure({ videoDirectOpen: 'default' });
  assert.equal(control.active, false, 'back to passive');
});
test('Post opened directly: a video scrolled out of view waits until it is seen', async (t) => {
  const p = directPage(t);
  Object.defineProperty(p.video, 'readyState', { value: 1, configurable: true });
  let top = 1200;
  p.player.getBoundingClientRect = () => ({ top, bottom: top + 300, height: 300, left: 0, width: 400 });
  const control = await directController(p, { videoDirectOpen: 'muted' });
  control.scan();
  assert.equal(p.video.paused, true, 'not started off screen');
  top = 200;
  p.io.cb([{ target: p.player, intersectionRatio: 0.6 }]);
  assert.equal(p.video.paused, false);
  assert.equal(p.video.muted, true);
});

test('Direct controls: an idle On Play card keeps its own first frame and controls, with no still or cover over it', async (t) => {
  const p = page(t),
    e = frameEmbed(p, 'https://streamable.com/e/abc');
  e.node.setAttribute('thumbnail-url', 'https://cdn.example.test/still.jpg');
  e.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const c = await directControls(p, { embedStart: 'play', singleVideo: true });
  c.scan();
  assert.equal(
    e.frame.getAttribute('src'),
    'https://streamable.com/e/abc',
    'not unloaded behind Reddit’s still'
  );
  assert.equal(e.node.shadowRoot.querySelector('[data-rt-parked-cover]'), null);
  const told = [];
  e.frame.contentWindow.postMessage = (data) => told.push(data.rtMedia);
  frameHello(p, e);
  assert.ok(told.includes('pause'), 'held on its first frame');
  told.length = 0;
  frameSays(p, e, 'play');
  assert.deepEqual(told, ['pause'], 'a start nobody chose is paused');
  assert.equal(e.node.shadowRoot.querySelector('[data-rt-parked-cover]'), null, 'and nothing is put over it');
  told.length = 0;
  frameSays(p, e, 'play', { user: true });
  assert.deepEqual(told, [], 'its own Play button is the reader’s');
  assert.equal(e.node.dataset.rtEmbedUsed, '1');
  // Something else starting rests it: paused through the frame, its own paused picture stays.
  c.exclusive(p.video);
  assert.ok(told.includes('pause'));
  assert.equal(e.node.shadowRoot.querySelector('[data-rt-parked-cover]'), null);
});
test('Direct controls: a frame that never announces itself falls back to the still after the wait', async (t) => {
  const p = page(t),
    e = frameEmbed(p, 'https://streamable.com/e/abc');
  e.node.setAttribute('thumbnail-url', 'https://cdn.example.test/still.jpg');
  e.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const c = await directControls(p, { embedStart: 'play' });
  c.scan();
  assert.equal(e.frame.getAttribute('src'), 'https://streamable.com/e/abc');
  c.frameState(e.frame).noHello = true;
  c.syncIdleEmbed(e.node);
  assert.equal(e.frame.getAttribute('src'), 'about:blank', 'parked behind the still like any player');
  assert.ok(e.node.shadowRoot.querySelector('[data-rt-parked-cover]'));
  // Without the permission nothing is expected from inside: today’s still.
  const q = page(t),
    f = frameEmbed(q, 'https://streamable.com/e/abc');
  f.node.setAttribute('thumbnail-url', 'https://cdn.example.test/still.jpg');
  f.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const d = await hoverController(q, { embedStart: 'play' });
  d.scan();
  assert.equal(f.frame.getAttribute('src'), 'about:blank');
});
test('Direct controls: a frame unloaded off screen loads idle once in view instead of staying behind a still', async (t) => {
  const p = page(t),
    e = frameEmbed(p, 'https://www.redgifs.com/ifr/demo');
  e.node.setAttribute('thumbnail-url', 'https://cdn.example.test/still.jpg');
  let top = 2400;
  e.node.getBoundingClientRect = () => ({ top, bottom: top + 300, height: 300 });
  const c = await directControls(p, { embedStart: 'autoplay' });
  c.scan();
  assert.equal(e.frame.getAttribute('src'), 'about:blank', 'unloaded while far away');
  top = 100;
  c.paintPoster(e.node);
  assert.equal(e.frame.getAttribute('src'), 'https://www.redgifs.com/ifr/demo');
  assert.equal(e.node.shadowRoot.querySelector('[data-rt-parked-cover]'), null);
});
test('Direct controls: a preview has no click layer; the frame reports taps on its picture and takes on its controls', async (t) => {
  for (const [action, expectUnmute] of [
    ['tap', true],
    ['take', false]
  ]) {
    const p = page(t),
      e = frameEmbed(p, 'https://streamable.com/e/abc');
    e.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
    const c = await directControls(p, {
      embedStart: 'preview',
      mediaClickAction: 'inline',
      clickAudio: 'unmute'
    });
    const told = [];
    e.frame.contentWindow.postMessage = (data) => told.push(data);
    frameHello(p, e);
    e.over();
    await waitForHover();
    assert.equal(e.layer(), null, 'no layer over a frame driven from inside');
    assert.ok(told.some((data) => data.rtMedia === 'preview' && data.on === true));
    assert.ok(
      told.some((data) => data.rtMedia === 'mute') && told.some((data) => data.rtMedia === 'play'),
      'previews muted in place'
    );
    told.length = 0;
    frameSays(p, e, action);
    assert.equal(c.ePreview, null, 'the preview became the reader’s');
    assert.ok(told.some((data) => data.rtMedia === 'preview' && data.on === false));
    assert.equal(
      told.some((data) => data.rtMedia === 'unmute'),
      expectUnmute,
      action === 'take' ? 'its own sound control decides' : 'Video click audio unmutes'
    );
    assert.equal(e.node.dataset.rtEmbedUsed, '1');
  }
});
test('Post opened directly: the post’s own YouTube embed plays muted, or tries sound and falls back to muted', async (t) => {
  const { p } = detailEmbedPage(t),
    y = ytDetail(p);
  const c = await directOpen(p, { videoDirectOpen: 'muted' });
  assert.deepEqual(y.calls, [['rt-embed-continue', '0', 'true']]);
  c.scan();
  assert.equal(y.calls.length, 1, 'started once');
  const q = detailEmbedPage(t).p,
    z = ytDetail(q);
  const d = await directOpen(
    q,
    { videoDirectOpen: 'sound' },
    { activation: { hasBeenActive: true, isActive: false } }
  );
  assert.deepEqual(z.calls, [['rt-embed-continue', '0', 'false']]);
  z.state.state = 'paused';
  d.directEmbedCheck(d.directEmbed);
  assert.deepEqual(
    z.calls[1],
    ['rt-embed-continue', '2', 'true'],
    'refused: kept playing muted where it was'
  );
  z.state.state = 'playing';
  activate(q, { hasBeenActive: true, isActive: true });
  q.click(q.d.body);
  assert.equal(z.calls[2]?.[0], 'rt-embed-sound', 'sound at the first click on the page');
});
test('Post opened directly: when the browser says sound would be refused, an embed starts muted and the first click elsewhere brings the sound', async (t) => {
  const { p } = detailEmbedPage(t),
    y = ytDetail(p);
  p.W.navigator.getAutoplayPolicy = () => 'allowed-muted';
  const c = await directOpen(
    p,
    { videoDirectOpen: 'sound' },
    { activation: { hasBeenActive: false, isActive: false } }
  );
  assert.deepEqual(y.calls, [['rt-embed-continue', '0', 'true']]);
  assert.equal(c.directEmbed.phase, 'fallback');
  activate(p, { hasBeenActive: true, isActive: true });
  p.click(p.d.body);
  assert.equal(y.calls.at(-1)[0], 'rt-embed-sound');
  assert.equal(c.directEmbed.ended, true, 'once');
  const q = detailEmbedPage(t).p,
    z = ytDetail(q);
  q.W.navigator.getAutoplayPolicy = () => 'allowed-muted';
  await directOpen(
    q,
    { videoDirectOpen: 'sound' },
    { activation: { hasBeenActive: false, isActive: false } }
  );
  activate(q, { hasBeenActive: true, isActive: true });
  q.click(z.node.shadowRoot.querySelector('lite-youtube'));
  assert.equal(
    z.calls.some(([type]) => type === 'rt-embed-sound'),
    false,
    'a click into the player leaves the sound to it'
  );
});
test('Post opened directly: Stay paused stops a YouTube start the reader did not make, until they press Play', async (t) => {
  const { p } = detailEmbedPage(t),
    y = ytDetail(p);
  const c = await directOpen(p, { videoDirectOpen: 'paused' });
  assert.deepEqual(y.calls, [], 'Reddit does not start it; nothing to do');
  y.node.dispatchEvent(new p.W.Event('rt-embed-playing', { bubbles: true }));
  assert.deepEqual(
    y.calls.map(([type]) => type),
    ['rt-embed-stop']
  );
  p.click(y.node.shadowRoot.querySelector('lite-youtube'));
  y.node.dispatchEvent(new p.W.Event('rt-embed-playing', { bubbles: true }));
  assert.equal(y.calls.length, 1, 'the reader’s Play is left alone');
  assert.equal(c.directEmbed.ended, true);
});
test('Post opened directly: a frame driven from inside gets the choice on its hello; Stay paused holds it until the reader plays', async (t) => {
  const { p, e } = detailEmbedPage(t, 'https://www.redgifs.com/ifr/demo');
  const told = [];
  e.frame.contentWindow.postMessage = (data) => told.push(data.rtMedia);
  await directOpen(p, { videoDirectOpen: 'muted', direct: true });
  frameHello(p, e, { playing: false });
  assert.ok(told.includes('mute') && told.includes('play'), told.join());
  const q = detailEmbedPage(t, 'https://www.redgifs.com/ifr/demo'),
    qt = [];
  q.e.frame.contentWindow.postMessage = (data) => qt.push(data.rtMedia);
  const d = await directOpen(q.p, { videoDirectOpen: 'paused', direct: true });
  frameHello(q.p, q.e, { playing: false });
  assert.ok(qt.includes('pause'));
  assert.equal(qt.includes('play'), false);
  qt.length = 0;
  frameSays(q.p, q.e, 'play');
  assert.deepEqual(qt, ['pause'], 'a start nobody chose is paused');
  qt.length = 0;
  frameSays(q.p, q.e, 'play', { user: true });
  assert.deepEqual(qt, [], 'the reader’s Play inside the player');
  assert.equal(d.directEmbed.ended, true);
});
test('Post opened directly: Play with sound refused inside a frame keeps it playing muted, then unmutes at the first click', async (t) => {
  const { p, e } = detailEmbedPage(t, 'https://www.redgifs.com/ifr/demo');
  const told = [];
  e.frame.contentWindow.postMessage = (data) => told.push(data.rtMedia);
  const c = await directOpen(
    p,
    { videoDirectOpen: 'sound', direct: true },
    { activation: { hasBeenActive: true, isActive: false } }
  );
  frameHello(p, e, { playing: false });
  assert.ok(told.includes('unmute') && told.includes('play'));
  told.length = 0;
  frameSays(p, e, 'pause');
  assert.deepEqual(told, ['mute', 'play'], 'the browser paused it for sound: muted playback');
  assert.equal(c.directEmbed.phase, 'fallback');
  frameSays(p, e, 'play');
  told.length = 0;
  activate(p, { hasBeenActive: true, isActive: true });
  p.click(p.d.body);
  assert.deepEqual(told, ['unmute', 'play']);
});
test('Post opened directly: a self-starting player that cannot be driven stays behind its still with Stay paused', async (t) => {
  const { p, e } = detailEmbedPage(t, 'https://www.redgifs.com/ifr/demo');
  await directOpen(p, { videoDirectOpen: 'paused' });
  assert.equal(e.frame.getAttribute('src'), 'about:blank');
  const cover = e.node.shadowRoot.querySelector('[data-rt-parked-cover]');
  assert.ok(cover);
  cover.click();
  assert.match(e.frame.getAttribute('src'), /^https:\/\/www\.redgifs\.com\/ifr\/demo/, 'a tap loads it');
});
test('Post opened directly: an embed reached in-app, or carried over from the feed, is not managed', async (t) => {
  const { p } = detailEmbedPage(t),
    y = ytDetail(p);
  const c = await directOpen(p, { videoDirectOpen: 'muted' }, { landing: '' });
  c.scan();
  assert.deepEqual(y.calls, [], 'reached in-app');
  const q = detailEmbedPage(t).p;
  q.W.sessionStorage.setItem(
    embedKey,
    JSON.stringify({
      id: 'test',
      owner: 't2_alice',
      at: clockNow(),
      time: 4,
      muted: true,
      generic: true
    })
  );
  const d = new q.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ videoDirectOpen: 'muted' }),
    readPreference: async () => false,
    observe: false
  });
  assert.equal(d.landing, '', 'an embed continuation is not a direct open');
});
test('Autoplay and Preview leave a post’s own video to Reddit; Only when I press Play still stops it', async (t) => {
  for (const [mode, stopped] of [
    ['autoplay', false],
    ['preview', false],
    ['play', true]
  ]) {
    const p = page(t, { detail: true });
    await hoverController(p, { videoStart: mode });
    p.video.muted = true;
    p.start();
    assert.equal(p.video.paused, stopped, mode);
  }
  const q = page(t);
  await hoverController(q, { videoStart: 'play' });
  q.start();
  assert.equal(q.video.paused, true, 'a feed video Reddit starts is still stopped');
});
// First load (docs/feed-controls-ux-plan.md, 11): no stuck hover or in-view state.
test('a preview that cannot start yet (no video element) leaves no stuck hover, and the next hover starts it', async (t) => {
  const p = page(t);
  const controller = await hoverController(p);
  const video = p.video;
  video.remove();
  pointer(p);
  await waitForHover();
  assert.equal(controller.hovered, null, 'a failed start clears the hovered player');
  p.root.append(video);
  pointer(p);
  await waitForHover();
  assert.equal(video.paused, false, 'a later pointerover in the same player starts the preview');
});
test('a pointer already resting on a video starts its preview once settings arrive, without moving', async (t) => {
  const p = page(t);
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  Object.defineProperty(p.video, 'readyState', { value: 1, configurable: true });
  p.d.elementFromPoint = () => p.player;
  const controller = new p.W.RTVideoControl.Videos({
    readSettings: async () => ({}),
    readPreference: async () => true,
    observe: false
  });
  controller.pointer = { x: 100, y: 200 };
  await controller.ready;
  await flush();
  await waitForHover();
  assert.equal(p.video.paused, false, 'previewing under the resting pointer');
  assert.equal(p.video.muted, true);
});
test('a stalled preview is dropped so a later pick can try again', async (t) => {
  const p = page(t);
  const controller = await hoverController(p);
  p.W.HTMLMediaElement.prototype.play = function () {
    return new Promise(() => {});
  }; // never plays
  const watch = [];
  const setTimeout0 = p.W.setTimeout;
  p.W.setTimeout = (fn, ms) => {
    if (ms === 4000) {
      watch.push(fn);
      return 0;
    }
    return setTimeout0(fn, ms);
  };
  pointer(p);
  await waitForHover();
  assert.equal(controller.hovered, p.player);
  assert.equal(watch.length, 1, 'a stall watch is armed');
  watch[0]();
  assert.equal(controller.hovered, null, 'the stalled preview is released');
});
test('phone preview retries a refused native start synchronously on the next page tap', async (t) => {
  const p = page(t);
  phone(p, true, 130);
  activate(p, { hasBeenActive: true, isActive: false });
  const controller = await hoverController(p);
  let attempts = 0,
    inGesture = false;
  p.video.play = () => {
    attempts++;
    assert.equal(p.video.muted, true);
    if (!inGesture) return Promise.reject(new p.W.DOMException('Autoplay blocked', 'NotAllowedError'));
    p.start();
    return Promise.resolve();
  };
  controller.pickInView(true);
  await flush();
  assert.equal(attempts, 1);
  assert.equal(p.video.paused, true);
  pointer(p, 'click', 'touch');
  assert.equal(attempts, 1, 'tapping media is left to its own controls');
  inGesture = true;
  pointer(p, 'click', 'touch', { target: p.d.body });
  inGesture = false;
  assert.equal(attempts, 2);
  assert.equal(p.video.paused, false);
});
test('desktop autoplay recovers after the page click that unlocks muted playback', async (t) => {
  const p = page(t);
  phone(p, false, 130);
  const controller = await hoverController(p, { videoStart: 'autoplay' });
  let attempts = 0,
    allowed = false;
  p.video.play = () => {
    attempts++;
    assert.equal(p.video.muted, true);
    if (!allowed) return Promise.reject(new p.W.DOMException('Autoplay blocked', 'NotAllowedError'));
    p.start();
    return Promise.resolve();
  };
  controller.pickInView(true);
  await flush();
  assert.equal(attempts, 1);
  assert.equal(p.video.paused, true);
  pointer(p, 'pointerup', 'mouse', { target: p.d.body });
  assert.equal(attempts, 1, 'lifting the pointer does not request a retry');
  allowed = true;
  pointer(p, 'click', 'mouse', { target: p.d.body });
  assert.equal(attempts, 2);
  assert.equal(p.video.paused, false);
});
test('a blocked phone GIF retries muted on a page tap with or without an active embed', async (t) => {
  for (const withEmbed of [false, true]) {
    const p = page(t);
    phone(p, true, 130);
    p.player.setAttribute('gif', '');
    const e = withEmbed ? embed(p) : null;
    if (e) e.node.getBoundingClientRect = () => ({ top: 100, height: 300, bottom: 400 });
    const controller = await hoverController(p, { gifStart: 'preview' });
    let attempts = 0,
      inGesture = false;
    p.video.play = () => {
      attempts++;
      assert.equal(p.video.muted, true);
      assert.equal(p.video.loop, true);
      if (!inGesture) return Promise.reject(new p.W.DOMException('Autoplay blocked', 'NotAllowedError'));
      p.start();
      return Promise.resolve();
    };
    controller.pickInView(true);
    await flush();
    assert.equal(attempts, 1);
    assert.equal(p.video.paused, true);
    if (e) e.node.dispatchEvent(new p.W.Event('rt-embed-playing', { bubbles: true }));
    inGesture = true;
    pointer(p, 'click', 'touch', { target: p.d.body });
    inGesture = false;
    assert.equal(attempts, 2);
    assert.equal(p.video.paused, false);
    if (e) {
      assert.equal(controller.ePreview.embed, e.node);
      assert.deepEqual(e.calls, ['rt-embed-preview']);
    }
  }
});
test('phone preview retries an unconfirmed embed in place and leaves playing embeds alone', async (t) => {
  const p = page(t);
  phone(p, true, -900);
  const e = embed(p);
  e.node.getBoundingClientRect = () => ({ top: 100, height: 300, bottom: 400 });
  const controller = await hoverController(p);
  controller.pickInView(true);
  assert.deepEqual(e.calls, ['rt-embed-preview']);
  pointer(p, 'click', 'touch', { target: p.d.body });
  assert.deepEqual(e.calls, ['rt-embed-preview', 'rt-embed-preview']);
  e.node.dispatchEvent(new p.W.Event('rt-embed-playing', { bubbles: true }));
  pointer(p, 'click', 'touch', { target: p.d.body });
  assert.deepEqual(e.calls, ['rt-embed-preview', 'rt-embed-preview']);
});
test('a flag-only phone preview gets one muted retry after its first page activation', async (t) => {
  const p = page(t);
  phone(p, true, -900);
  activate(p, { hasBeenActive: false });
  const e = frameEmbed(p, 'https://www.redgifs.com/ifr/example');
  e.node.getBoundingClientRect = () => ({ top: 100, height: 300, bottom: 400 });
  const controller = await hoverController(p);
  controller.pickInView(true);
  const loads = [],
    setAttribute = e.frame.setAttribute.bind(e.frame);
  e.frame.setAttribute = (name, value) => {
    if (name === 'src') loads.push(value);
    setAttribute(name, value);
  };
  activate(p, { hasBeenActive: true, isActive: true });
  pointer(p, 'click', 'touch', { target: p.d.body });
  pointer(p, 'click', 'touch', { target: p.d.body });
  assert.equal(loads.length, 1);
  assert.equal(new URL(loads[0]).searchParams.get('muted'), '1');
});
test('slow iframe protocols receive the muted start again after readiness', async (t) => {
  const p = page(t);
  phone(p, true, -900);
  const c = await controlled(p);
  c.node.getBoundingClientRect = () => ({ top: 100, height: 300, bottom: 400 });
  c.controller.pickInView(true);
  assert.equal(c.controller.ePreview?.embed, c.node);
  assert.deepEqual(c.commands(), ['mute', 'play']);
  c.frame.dispatchEvent(new p.W.Event('load'));
  await sleep(320);
  assert.equal(c.controller.frameState(c.frame).readySeen, undefined);
  assert.equal(c.controller.frameState(c.frame).queue.size, 2);
  const before = c.commands().length;
  p.W.dispatchEvent(
    new p.W.MessageEvent('message', {
      data: JSON.stringify({ context: 'player.js', event: 'ready' }),
      source: c.frame.contentWindow
    })
  );
  assert.deepEqual(c.commands().slice(before), ['mute', 'play']);
  pointer(p, 'click', 'touch', { target: p.d.body });
  assert.deepEqual(c.commands().slice(before), ['mute', 'play', 'mute', 'play']);
});
test('an extra provider’s frame is expected to drive itself only once that provider is granted', async (t) => {
  const p = page(t);
  const controller = await hoverController(p);
  const frame = p.d.createElement('iframe');
  frame.setAttribute('src', 'https://www.youtube.com/embed/abc?enablejsapi=1');
  p.d.body.append(frame);
  const vimeo = p.d.createElement('iframe');
  vimeo.setAttribute('src', 'https://player.vimeo.com/video/1');
  p.d.body.append(vimeo);
  controller.setDirect(true);
  assert.equal(controller.grantedFrame(frame), false, 'the original grant does not cover YouTube');
  assert.equal(controller.grantedFrame(vimeo), true);
  assert.equal(controller.expectDirect(frame), false);
  controller.setDirect({ core: true, origins: ['https://www.youtube.com'] });
  assert.equal(controller.grantedFrame(frame), true);
  assert.equal(controller.expectDirect(frame), false, 'already loaded without the script: not waited for');
  frame.dispatchEvent(new p.W.Event('load'));
  assert.equal(controller.expectDirect(frame), true, 'it has the script once it loads again');
  controller.setDirect({ core: false, origins: [] });
  assert.equal(controller.directReady, false);
  assert.equal(controller.expectDirect(vimeo), false);
});

test('one video at a time also pauses a player Reddit inserted after the last scan', async (t) => {
  const p = page(t);
  const controller = await hoverController(p, { videoStart: 'reddit' });
  controller.scan();
  const late = p.player.cloneNode();
  late.id = 'late';
  const root = late.attachShadow({ mode: 'open' });
  root.innerHTML = '<video></video>';
  p.d.body.append(Object.assign(p.d.createElement('shreddit-post'), { id: 't3_late' }));
  p.d.getElementById('t3_late').append(late);
  const lateVideo = root.querySelector('video');
  lateVideo._playing = true;
  p.startFromControl();
  assert.equal(lateVideo.paused, true, 'not yet registered, still paused');
  assert.equal(p.video.paused, false);
});

test("opening a post pauses feed media left playing in the outgoing feed, but not the post's own video", async (t) => {
  const p = page(t);
  const controller = await hoverController(p, { videoStart: 'reddit', videoOpenPost: 'reddit' });
  controller.scan();
  const other = p.player.cloneNode();
  other.id = 'p2';
  const root = other.attachShadow({ mode: 'open' });
  root.innerHTML = '<video></video>';
  p.d.body.append(Object.assign(p.d.createElement('shreddit-post'), { id: 't3_two' }));
  p.d.getElementById('t3_two').append(other);
  const otherVideo = root.querySelector('video');
  p.video._playing = true;
  otherVideo._playing = true;
  p.W.history.pushState({}, '', '/r/example/comments/two/title/');
  p.d.dispatchEvent(new p.W.Event('reddit:route'));
  await sleep(20);
  assert.equal(p.video.paused, true, "the outgoing feed's video stops");
  assert.equal(otherVideo.paused, false, "the destination post's video keeps playing");
  controller.destroy();
});

test("Direct controls for YouTube: a granted preview has no layer, and its frame's taps and takes reach the page", async (t) => {
  const p = page(t),
    e = embed(p);
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ embedStart: 'preview', mediaClickAction: 'inline', clickAudio: 'unmute' }),
    readPreference: async () => true,
    readDirect: async () => ({ core: true, origins: ['https://www.youtube.com'] }),
    observe: false
  });
  await c.ready;
  await flush();
  e.over();
  await waitForHover();
  assert.deepEqual(e.calls, ['rt-embed-preview']);
  assert.equal(e.layer(), null, 'no layer over YouTube once it is granted');
  // Reddit's lite-youtube creates its iframe on activation; its frame script announces itself.
  const frame = p.d.createElement('iframe');
  frame.setAttribute('src', 'https://www.youtube.com/embed/abc?enablejsapi=1');
  e.lite.append(frame);
  Object.defineProperty(frame, 'contentWindow', {
    value: p.d.body.appendChild(p.d.createElement('iframe')).contentWindow
  });
  const told = [];
  frame.contentWindow.postMessage = (data) => told.push(data);
  const says = (rtMedia, data = {}) =>
    p.W.dispatchEvent(
      new p.W.MessageEvent('message', {
        source: frame.contentWindow,
        origin: 'https://www.youtube.com',
        data: { rtMedia, ...data }
      })
    );
  says('hello', { playing: true });
  assert.ok(
    told.some((data) => data?.rtMedia === 'preview' && data.on === true),
    'tap reporting turned on'
  );
  says('tap');
  assert.equal(c.ePreview, null, "the preview became the reader's");
  assert.ok(e.calls.includes('rt-embed-sound'), 'Video click audio unmutes');

  // With only the original grant, YouTube keeps the layer.
  const q = page(t),
    f = embed(q);
  const d = new q.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ embedStart: 'preview' }),
    readPreference: async () => true,
    readDirect: async () => true,
    observe: false
  });
  await d.ready;
  await flush();
  f.over();
  await waitForHover();
  assert.ok(f.layer(), 'the layer stays without the YouTube grant');
});

test('Direct controls for YouTube: a press on its own controls hands the preview over as it stands, with no play or mute forced on it', async (t) => {
  const p = page(t),
    e = embed(p);
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ embedStart: 'preview', mediaClickAction: 'inline', clickAudio: 'unmute' }),
    readPreference: async () => true,
    readDirect: async () => ({ core: true, origins: ['https://www.youtube.com'] }),
    observe: false
  });
  await c.ready;
  await flush();
  e.over();
  await waitForHover();
  const frame = p.d.createElement('iframe');
  frame.setAttribute('src', 'https://www.youtube.com/embed/abc?enablejsapi=1');
  e.lite.append(frame);
  Object.defineProperty(frame, 'contentWindow', {
    value: p.d.body.appendChild(p.d.createElement('iframe')).contentWindow
  });
  const told = [];
  frame.contentWindow.postMessage = (data) => told.push(data);
  const says = (rtMedia, data = {}) =>
    p.W.dispatchEvent(
      new p.W.MessageEvent('message', {
        source: frame.contentWindow,
        origin: 'https://www.youtube.com',
        data: { rtMedia, ...data }
      })
    );
  says('hello', { playing: true });
  told.length = 0;
  e.calls.length = 0;
  // The viewer pressed YouTube's own unmute while it was still loading.
  says('take');
  assert.equal(c.ePreview, null, 'the preview became the reader’s');
  assert.equal(e.node.dataset.rtEmbedUsed, '1');
  assert.equal(e.calls.includes('rt-embed-use-muted'), false, 'not muted again');
  assert.equal(
    told.some((data) => data?.rtMedia === 'play'),
    false,
    'not played over its own controls'
  );
  assert.ok(
    told.some((data) => data?.rtMedia === 'preview' && data.on === false),
    'the frame stops reporting taps'
  );
});

test('Direct controls: a granted frame previewing before its hello gets no layer, and the hello turns tap reporting on', async (t) => {
  const p = page(t),
    e = frameEmbed(p, 'https://streamable.com/e/abc');
  e.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const c = await directControls(p, { embedStart: 'preview', mediaClickAction: 'inline' });
  const told = [];
  e.frame.contentWindow.postMessage = (data) => told.push(data);
  e.over();
  await waitForHover();
  assert.equal(e.layer(), null, 'no layer while the hello is on its way');
  assert.ok(c.ePreview?.active);
  frameHello(p, e);
  assert.ok(told.some((data) => data.rtMedia === 'preview' && data.on === true));
});

test("a loop policy puts each video's own loop setting back when set to Default", async (t) => {
  const p = page(t);
  let settings = { videoStart: 'reddit', loopPolicy: 'always' };
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    return Promise.resolve();
  };
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => settings,
    readPreference: async () => true,
    observe: false
  });
  await c.ready;
  await flush();
  c.scan();
  p.video.loop = false;
  c.configure({ ...settings });
  assert.equal(p.video.loop, true, 'Always loop');
  c.configure({ videoStart: 'reddit', loopPolicy: 'default' });
  assert.equal(p.video.loop, false, "Default gives Reddit's own value back");
});

test("a start handed to Reddit's own player that never plays is reported as failed", async (t) => {
  const p = page(t);
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ videoStart: 'reddit' }),
    readPreference: async () => true,
    observe: false
  });
  await c.ready;
  await flush();
  p.player.addEventListener('rt-play-video', (event) => event.preventDefault());
  const refused = assert.rejects(c.play(p.player, p.video), /did not start/);
  await sleep(5000); // the extension's start watchdog, on virtual time
  await refused;
  p.player.addEventListener('rt-play-video', () => {
    setTimeout(() => {
      p.video._playing = true;
      p.video.dispatchEvent(new p.W.Event('playing'));
    }, 20);
  });
  await c.play(p.player, p.video);
});

test('Post opened directly with sound: a refused start says so with a Turn on sound button that brings the sound', async (t) => {
  const refuse = (p) => {
    p.allowed = false;
    Object.defineProperty(p.video, 'muted', {
      configurable: true,
      get() {
        return this._muted !== false;
      },
      set(value) {
        if (value === false && !p.allowed) {
          this._playing = false;
          this.dispatchEvent(new p.W.Event('pause'));
          return;
        }
        this._muted = value;
        this.dispatchEvent(new p.W.Event('volumechange'));
      }
    });
  };
  const p = directPage(t);
  refuse(p);
  const control = await directController(p, { videoDirectOpen: 'sound' });
  p.redditAutoplay();
  assert.equal(control.direct.phase, 'fallback');
  const button = p.d.querySelector('[data-rt-ui="direct-sound"]');
  assert.ok(button, 'a visible prompt instead of silent muted playback');
  assert.equal(button.getAttribute('aria-label'), 'Turn on sound');
  p.allowed = true;
  p.click(button);
  assert.equal(p.video.muted, false, 'its click is the interaction that turns the sound on');
  assert.equal(p.d.querySelector('[data-rt-ui="direct-sound"]'), null, 'and it goes away');
  // Using the player's own controls also removes it.
  const q = directPage(t);
  refuse(q);
  await directController(q, { videoDirectOpen: 'sound' });
  q.redditAutoplay();
  assert.ok(q.d.querySelector('[data-rt-ui="direct-sound"]'));
  q.click(q.root.getElementById('cc'));
  assert.equal(q.d.querySelector('[data-rt-ui="direct-sound"]'), null);
  // Muted on purpose: no prompt.
  const m = directPage(t);
  await directController(m, { videoDirectOpen: 'muted' });
  m.redditAutoplay();
  assert.equal(m.d.querySelector('[data-rt-ui="direct-sound"]'), null);
});
