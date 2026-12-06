const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM, ResourceLoader } = require('jsdom');
const read = (file) => fs.readFileSync('extension/' + file, 'utf8');
const reddit = 'https://www.reddit.com';

// A player like YouTube's, measured 2026-12-01: its own mute and volume drive the element, and not the other way round.
function youTube(W, video, { muted = true, volume = 100, ready = true } = {}) {
  const own = { muted, volume, calls: [] },
    apply = () => {
      video.muted = own.muted;
      video.volume = own.volume / 100;
    },
    api = W.document.createElement('div');
  Object.assign(api, {
    isMuted: () => own.muted,
    getVolume: () => own.volume,
    mute() {
      own.calls.push('mute');
      own.muted = true;
      apply();
    },
    unMute() {
      own.calls.push('unMute');
      if (!own.muted) return;
      own.muted = false;
      if (own.volume === 0) own.volume = 5;
      apply();
    },
    setVolume(v) {
      own.calls.push('setVolume ' + v);
      own.volume = v;
      apply();
    }
  });
  const start = () => {
    api.id = 'movie_player';
    W.document.body.append(api);
    apply();
  };
  if (ready) start();
  return {
    own,
    start,
    get state() {
      return [own.muted, own.volume, video.muted, Math.round(video.volume * 100)];
    }
  };
}
const later = (ms) => new Promise((r) => setTimeout(r, ms));
async function player(
  t,
  { authorized = true, deferVideo = false, frameUrl = 'https://www.redgifs.com/ifr/demo' } = {}
) {
  const html = '<a href="https://www.redgifs.com/watch/demo"><video></video></a><button>Volume</button>';
  const resources = new ResourceLoader();
  resources.fetch = async () => Buffer.from(html);
  const dom = new JSDOM('<iframe src="' + frameUrl + '"></iframe>', {
    url: reddit,
    runScripts: 'outside-only',
    resources
  });
  t.after(() => dom.window.close());
  const parent = dom.window,
    frame = parent.document.querySelector('iframe');
  await new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  const W = frame.contentWindow,
    video = W.document.querySelector('video'),
    messages = [];
  if (deferVideo) video.remove();
  parent.postMessage = (data, origin) => messages.push({ data, origin });
  const access = { authorized, asked: 0 };
  W.chrome = {
    runtime: {
      sendMessage: async () => {
        access.asked++;
        return access.authorized;
      }
    }
  };
  W.eval(read('embed-player-hosts.js'));
  W.eval(read('embed-player-main.js'));
  W.eval(read('embed-player.js'));
  await new Promise((resolve) => setImmediate(resolve));
  let paused = false;
  video.muted = true;
  video.currentTime = 9;
  Object.defineProperty(video, 'paused', { get: () => paused });
  video.play = () => {
    paused = false;
    return Promise.resolve();
  };
  video.pause = () => {
    paused = true;
  };
  const send = async (rtMedia, fields = {}, origin = reddit, source = parent) => {
    W.dispatchEvent(new W.MessageEvent('message', { data: { rtMedia, ...fields }, origin, source }));
    await new Promise((resolve) => setImmediate(resolve));
  };
  const click = (target) =>
    target.dispatchEvent(new W.MouseEvent('click', { bubbles: true, cancelable: true }));
  return { W, video, messages, send, click, access };
}

test('a Reddit-embedded player unmutes in place and can block its source link without swallowing controls', async (t) => {
  const { W, video, messages, send, click } = await player(t);
  await send('policy', { block: true });
  assert.ok(messages.some(({ data, origin }) => data.rtMedia === 'hello' && origin === reddit));
  await send('unmute');
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(video.muted, false, 'unmuted, by the player’s own button or directly');
  assert.equal(video.currentTime, 9);
  assert.equal(click(video), false);
  assert.equal(video.paused, true);
  assert.equal(click(video), false);
  assert.equal(video.paused, false);
  assert.equal(click(W.document.querySelector('button')), true);
  W.addEventListener('click', (event) => {
    if (event.target === video) event.preventDefault();
  });
  await send('policy', { block: false });
  click(video);
  assert.equal(video.paused, false, 'the preferred behavior updates without reloading');
});

test('an unauthorized frame or a message from another origin cannot change the player', async (t) => {
  const blocked = await player(t, { authorized: false });
  await blocked.send('policy', { block: true });
  await blocked.send('unmute');
  assert.equal(blocked.video.muted, true);
  const allowed = await player(t);
  await allowed.send('policy', { block: true }, 'https://unrelated.example');
  await allowed.send('unmute', {}, 'https://unrelated.example');
  assert.equal(allowed.video.muted, true);
});

test('viewport requests are ignored now that the player is not resized', async (t) => {
  const { messages, send } = await player(t);
  await send('viewport', { request: 3 });
  assert.equal(
    messages.some(({ data }) => data.rtMedia === 'viewport'),
    false
  );
});

test('a player that starts by itself waits on its first frame until the Reddit page says play, and never holds the viewer back', async (t) => {
  const { W, video, send } = await player(t);
  const started = () => video.dispatchEvent(new W.Event('play'));
  video.currentTime = 3;
  started();
  assert.equal(video.paused, true, 'held before any instruction');
  assert.equal(video.currentTime, 0, 'on its first frame');
  await send('pause');
  video.play();
  started();
  assert.equal(video.paused, true, 'an idle feed card stays on its first frame');
  W.dispatchEvent(new W.Event('pointerdown'));
  video.play();
  started();
  assert.equal(video.paused, true, 'an untrusted event does not count as the viewer');
  await send('play');
  assert.equal(video.paused, false, 'the page chose it: it plays');
  started();
  assert.equal(video.paused, false);
});
test('a player outside Reddit is let go at once', async (t) => {
  const { W, video } = await player(t, { authorized: false });
  video.dispatchEvent(new W.Event('play'));
  assert.equal(video.paused, false);
});
test('a late provider video applies the preview’s muted play before announcing itself', async (t) => {
  const { W, video, send, messages } = await player(t, { deferVideo: true });
  video.pause();
  video.muted = false;
  await send('mute');
  await send('play');
  assert.equal(video.paused, true);
  W.document.querySelector('a').append(video);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(video.muted, true);
  assert.equal(video.paused, false);
  assert.ok(messages.some(({ data }) => data.rtMedia === 'hello' && data.playing));
});

test('a provider sound button that pauses its current video keeps it playing at the same time', async (t) => {
  const { W, video, send } = await player(t),
    button = W.document.querySelector('button');
  button.setAttribute('aria-label', 'Turn sound on');
  button.addEventListener('click', () => {
    video.pause();
    video.muted = false;
  });
  await send('unmute');
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(video.muted, false);
  assert.equal(video.paused, false);
  assert.equal(video.currentTime, 9);
});

test('link blocking leaves provider buttons inside a linked player usable', async (t) => {
  const { W, send, click } = await player(t);
  const control = W.document.querySelector('button');
  W.document.querySelector('a').append(control);
  await send('policy', { block: true });
  let used = 0;
  control.addEventListener('click', () => used++);
  assert.equal(click(control), true);
  assert.equal(used, 1);
});

test('the frame announces its available picture before it starts playing', async (t) => {
  const { W, video, messages, send } = await player(t);
  await send('policy', { block: false });
  video.pause();
  Object.defineProperty(video, 'readyState', { value: 2 });
  video.dispatchEvent(new W.Event('loadeddata'));
  assert.ok(messages.some(({ data }) => data.rtMedia === 'rendered'));
  assert.equal(video.paused, true);
});

test('a continuation waits for metadata and applies its time before playing', async (t) => {
  const { W, video, send } = await player(t);
  let readiness = 0;
  Object.defineProperty(video, 'readyState', { get: () => readiness });
  video.pause();
  await send('resume', { time: 14, muted: true });
  assert.equal(video.currentTime, 9);
  assert.equal(video.paused, true);
  readiness = 1;
  video.dispatchEvent(new W.Event('loadedmetadata'));
  assert.equal(video.currentTime, 14);
  assert.equal(video.muted, true);
  assert.equal(video.paused, false);
});

test('missing player scripts are restored only for already approved provider access', async (t) => {
  const { W } = await player(t),
    registered = new Map();
  let permitted = false;
  const api = {
    permissions: { contains: async () => permitted },
    scripting: {
      getRegisteredContentScripts: async () => [...registered.values()],
      registerContentScripts: async (scripts) => {
        for (const script of scripts) registered.set(script.id, script);
      }
    }
  };
  assert.equal(await W.RTEmbedHosts.ensureScripts(api), false);
  assert.equal(registered.size, 0);
  permitted = true;
  assert.equal(await W.RTEmbedHosts.ensureScripts(api), true);
  assert.deepEqual([...registered.keys()], ['rt-embed-player', 'rt-embed-player-main']);
  assert.equal(registered.get('rt-embed-player').runAt, 'document_start');
  assert.equal(registered.get('rt-embed-player-main').world, 'MAIN');
  assert.equal(await W.RTEmbedHosts.ensureScripts(api), true);
  assert.equal(registered.size, 2);
});

test('a blocked player cannot open its own site from script', async () => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<iframe></iframe>', { runScripts: 'outside-only' });
  const W = dom.window.frames[0];
  let opened = 0;
  W.open = () => {
    opened++;
    return {};
  };
  W.eval(fs.readFileSync('extension/embed-player-main.js', 'utf8'));
  W.open('https://example.test/watch');
  assert.equal(opened, 1, 'allowed by default');
  W.document.documentElement.setAttribute('data-rt-block-links', '');
  assert.equal(W.open('https://example.test/watch'), null);
  assert.equal(opened, 1, 'blocked while the page asks');
  dom.window.close();
});

test('when holdFeed is false (passive default), a direct player never stalls on its first frame', async (t) => {
  const { W, video } = await player(t, { authorized: { authorized: true, holdFeed: false } });
  video.dispatchEvent(new W.Event('play'));
  assert.equal(video.paused, false, 'passive default does not hold playback');
});

test('a direct player applies volume, loop policy, and hold-for-2x enhancements', async (t) => {
  const { W, video, send, click } = await player(t);
  W.__rtEmbedHold2xTest = true;
  Object.defineProperty(video, 'duration', { value: 18, configurable: true });
  video.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 240, bottom: 240 });
  await send('volume', { volume: 0.4 });
  assert.equal(video.volume, 0.4);
  await send('loop', { policy: 'short' });
  assert.equal(video.loop, true, '<30s video loops under short policy');
  Object.defineProperty(video, 'duration', { value: 45, configurable: true });
  video.dispatchEvent(new W.Event('durationchange'));
  assert.equal(video.loop, false, '>=30s video does not loop under short policy');
  await send('loop', { policy: 'always' });
  assert.equal(video.loop, true);
  await send('hold2x', { enabled: true });
  const down = new W.MouseEvent('pointerdown', {
    bubbles: true,
    composed: true,
    button: 0,
    clientX: 200,
    clientY: 100
  });
  Object.defineProperty(down, 'pointerType', { value: 'mouse' });
  video.dispatchEvent(down);
  await new Promise((r) => setTimeout(r, 330));
  assert.equal(video.playbackRate, 2);
  assert.ok(W.document.querySelector('[data-rt-speed-pill]'));
  W.dispatchEvent(new W.MouseEvent('pointerup', { bubbles: true }));
  assert.equal(video.playbackRate, 1);
  assert.equal(W.document.querySelector('[data-rt-speed-pill]'), null);
  assert.equal(click(video), false, 'trailing click after 2x hold is swallowed');
});
test('while the page previews it, a click on the video is a tap for the page and a click on its controls hands it over', async (t) => {
  const { W, video, messages, send, click } = await player(t);
  W.__rtEmbedPreviewTest = true;
  await send('policy', { block: false });
  await send('play');
  const told = () =>
    messages.map(({ data }) => data.rtMedia).filter((method) => method === 'tap' || method === 'take');
  assert.equal(click(video), true, 'no preview: the player handles its own click');
  await send('preview', { on: true });
  const before = video.paused;
  assert.equal(click(video), false, 'the video surface click is the page’s');
  assert.equal(video.paused, before, 'the player does not toggle');
  assert.deepEqual(told(), ['tap']);
  assert.equal(click(W.document.querySelector('button')), true, 'its own controls stay usable');
  assert.deepEqual(told(), ['tap', 'take']);
  assert.equal(click(video), true, 'once taken, clicks are the player’s again');
  assert.deepEqual(told(), ['tap', 'take']);
});
test('a start that follows input inside the player is reported as the viewer’s', async (t) => {
  const { W, video, messages, send } = await player(t);
  await send('policy', { block: false });
  const plays = () => messages.filter(({ data }) => data.rtMedia === 'play').map(({ data }) => data.user);
  video.dispatchEvent(new W.Event('play'));
  assert.deepEqual(plays(), [false]);
  W.__rtEmbedPreviewTest = true;
  W.dispatchEvent(new W.MouseEvent('pointerdown', { bubbles: true }));
  video.dispatchEvent(new W.Event('play'));
  assert.deepEqual(plays(), [false, true]);
});

// Every embed provider (docs/video-control-spec.md, Direct embed controls for all providers).
test('every embed provider is a player address; only its embed page counts', async (t) => {
  const { W } = await player(t),
    H = W.RTEmbedHosts;
  for (const url of [
    'https://www.youtube.com/embed/abc?enablejsapi=1',
    'https://www.youtube-nocookie.com/embed/abc',
    'https://www.dailymotion.com/embed/video/x1',
    'https://www.tiktok.com/embed/v2/123',
    'https://rumble.com/embed/v1abc/',
    'https://player.kick.com/channel',
    'https://platform.twitter.com/embed/Tweet.html?id=1',
    'https://www.facebook.com/plugins/video.php?href=x'
  ])
    assert.ok(H.playerOrigin(url), url);
  for (const url of [
    'https://www.youtube.com/watch?v=abc',
    'https://www.facebook.com/someone',
    'http://www.youtube.com/embed/abc',
    'https://evil.example/embed/abc'
  ])
    assert.equal(H.playerOrigin(url), '', url);
  assert.equal(H.isExtra('https://www.youtube.com'), true);
  assert.equal(H.isExtra('https://player.vimeo.com'), false);
  assert.ok(
    H.origins.every((origin) => H.allOrigins.includes(origin)) &&
      H.extraOrigins.every((origin) => H.allOrigins.includes(origin))
  );
  assert.ok(
    !H.origins.some((origin) => origin.includes('youtube')),
    'an existing grant stays complete without the new providers'
  );
  const manifest = JSON.parse(read('manifest.json'));
  for (const origin of H.allOrigins) assert.ok(manifest.optional_host_permissions.includes(origin), origin);
});
test('an existing grant keeps its players; granting a provider adds its frames to the registered scripts', async (t) => {
  const { W } = await player(t),
    H = W.RTEmbedHosts,
    registered = new Map(),
    granted = new Set(H.origins);
  const updates = [];
  const api = {
    permissions: { contains: async ({ origins }) => origins.every((origin) => granted.has(origin)) },
    scripting: {
      getRegisteredContentScripts: async () => [...registered.values()],
      registerContentScripts: async (scripts) => {
        for (const script of scripts) registered.set(script.id, { ...script });
      },
      updateContentScripts: async (scripts) => {
        for (const script of scripts) {
          updates.push(script.id);
          registered.get(script.id).matches = script.matches;
        }
      }
    }
  };
  assert.equal(await H.ensureScripts(api), true);
  assert.equal(
    registered.get('rt-embed-player').matches.some((match) => match.includes('youtube')),
    false
  );
  assert.deepEqual(
    [...H.missingProviders((await H.access(api)).hosts).slice(0, 2)],
    ['YouTube', 'Dailymotion']
  );
  granted.add('https://www.youtube.com/*');
  assert.equal(await H.ensureScripts(api), true);
  assert.ok(registered.get('rt-embed-player').matches.includes('https://www.youtube.com/embed/*'));
  assert.deepEqual(updates, ['rt-embed-player', 'rt-embed-player-main']);
  assert.equal(await H.ensureScripts(api), true);
  assert.equal(updates.length, 2, 'unchanged matches are left alone');
});
test('during a preview, YouTube’s own player chrome and menus hand the player over instead of tapping', async (t) => {
  const { W, video, messages, send, click } = await player(t);
  W.__rtEmbedPreviewTest = true;
  const bar = W.document.createElement('div');
  bar.className = 'ytp-chrome-bottom';
  const inner = W.document.createElement('span');
  bar.append(inner);
  W.document.body.append(bar);
  const menu = W.document.createElement('div');
  menu.setAttribute('role', 'menuitem');
  W.document.body.append(menu);
  await send('preview', { on: true });
  const told = () =>
    messages.map(({ data }) => data.rtMedia).filter((method) => method === 'tap' || method === 'take');
  assert.equal(click(inner), true);
  assert.deepEqual(told(), ['take']);
  await send('preview', { on: true });
  assert.equal(click(menu), true);
  assert.deepEqual(told(), ['take', 'take']);
  await send('preview', { on: true });
  assert.equal(click(video), false);
  assert.deepEqual(told(), ['take', 'take', 'tap']);
});

test("a player announces again on the page's first message, so a hello sent before the page knew the frame is not lost", async (t) => {
  const { messages, send } = await player(t);
  const hellos = () => messages.filter(({ data }) => data.rtMedia === 'hello').length;
  const early = hellos();
  assert.ok(early >= 1, 'announced on load');
  await send('policy', { block: false });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(hellos(), early + 1, 're-announced once on first contact');
  await send('pause');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(hellos(), early + 1, 'not on later messages');
});

test('detach clears everything the page set and the player goes silent; attach asks the background again', async (t) => {
  const { W, video, messages, send, click, access } = await player(t);
  video.loop = true;
  await send('policy', { block: true });
  await send('loop', { policy: 'never' });
  await send('volume', { volume: 0.2 });
  await send('preview', { on: true });
  assert.equal(W.document.documentElement.hasAttribute('data-rt-block-links'), true);
  assert.equal(video.loop, false);
  await send('detach');
  assert.equal(W.document.documentElement.hasAttribute('data-rt-block-links'), false);
  assert.equal(video.loop, true, 'the player’s own looping is back');
  messages.length = 0;
  W.__rtEmbedPreviewTest = true;
  const link = W.document.querySelector('a');
  let prevented = null;
  W.document.addEventListener('click', (event) => {
    prevented = event.defaultPrevented;
    event.preventDefault();
  });
  click(link);
  assert.equal(prevented, false, 'its links work');
  for (const method of ['pause', 'policy', 'loop', 'volume', 'preview', 'unmute'])
    await send(method, { block: true, policy: 'always', volume: 0.9, on: true });
  assert.equal(W.document.documentElement.hasAttribute('data-rt-block-links'), false);
  assert.equal(video.paused, false);
  assert.equal(video.muted, true);
  video.dispatchEvent(new W.Event('play'));
  assert.deepEqual(messages, [], 'nothing reaches the page');
  access.authorized = false;
  const asked = access.asked;
  await send('attach');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(access.asked, asked + 1);
  assert.deepEqual(messages, [], 'the background refused');
  await send('pause');
  assert.equal(video.paused, false);
  access.authorized = true;
  await send('attach');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(messages.filter((m) => m.data.rtMedia === 'hello').length, 1);
  await send('pause');
  assert.equal(video.paused, true, 'controlled again');
  await send('attach');
  await new Promise((resolve) => setTimeout(resolve, 10));
  messages.length = 0;
  video.dispatchEvent(new W.Event('play'));
  assert.equal(
    messages.filter((m) => m.data.rtMedia === 'play').length,
    1,
    'one set of listeners after detach and attach'
  );
});
test('only the Reddit page around a player can detach or attach it', async (t) => {
  const { W, send } = await player(t);
  await send('policy', { block: true });
  await send('detach', {}, 'https://evil.test');
  assert.equal(W.document.documentElement.hasAttribute('data-rt-block-links'), true);
  const { messages, send: say, access } = await player(t, { authorized: false });
  await say('attach', {}, 'https://evil.test');
  assert.equal(access.asked, 1);
  assert.deepEqual(messages, []);
});
test('sync removes the scripts when access is gone and restores them when it is back', async (t) => {
  const { W } = await player(t),
    H = W.RTEmbedHosts,
    registered = new Map();
  let granted = true;
  const api = {
    permissions: {
      contains: async ({ origins }) => granted && origins.every((origin) => H.origins.includes(origin))
    },
    scripting: {
      getRegisteredContentScripts: async () => [...registered.values()],
      registerContentScripts: async (scripts) => {
        for (const script of scripts) {
          if (registered.has(script.id)) throw Error('Duplicate');
          registered.set(script.id, { ...script });
        }
      },
      unregisterContentScripts: async ({ ids }) => {
        for (const id of ids) {
          if (!registered.has(id)) throw Error('Nonexistent');
          registered.delete(id);
        }
      }
    }
  };
  for (const on of [true, false, false, true, true]) {
    granted = on;
    const result = await H.sync(api);
    assert.equal(result.core, on);
    assert.equal(registered.size, on ? 2 : 0);
  }
});

// ---- Sound in embedded players (docs/video-control-spec.md, M1–M8). State: [player muted, player volume, element muted, element volume]. ----
const YT = 'https://www.youtube.com/embed/abc?enablejsapi=1';
test('YouTube: previews, their ends and the next previews go through its own mute, and its volume is never touched', async (t) => {
  const { W, video, send } = await player(t, { frameUrl: YT }),
    yt = youTube(W, video, { muted: false, volume: 80 });
  let pressed = 0;
  W.document.querySelector('button').addEventListener('click', () => pressed++);
  for (let n = 1; n <= 4; n++) {
    await send('mute');
    await send('play');
    assert.deepEqual(yt.state, [true, 80, true, 80], 'preview ' + n);
    await later(130);
    assert.deepEqual(yt.state, [true, 80, true, 80], 'preview ' + n + ', a moment later');
    await send('pause');
    await send('unmute');
    assert.deepEqual(yt.state, [false, 80, false, 80], 'after preview ' + n);
    await later(130);
    assert.deepEqual(yt.state, [false, 80, false, 80]);
  }
  assert.equal(pressed, 0, 'no button is pressed');
  assert.equal(
    yt.own.calls.some((c) => c.startsWith('setVolume')),
    false,
    'the volume is left alone'
  );
});
test('YouTube: a player and an element that disagree are brought together, whichever is wrong', async (t) => {
  for (const [own, element] of [
    [false, true],
    [true, false],
    [false, false],
    [true, true]
  ])
    for (const want of ['mute', 'unmute']) {
      const { W, video, send } = await player(t, { frameUrl: YT }),
        yt = youTube(W, video, { muted: own, volume: 60 });
      video.muted = element;
      await send(want);
      assert.deepEqual(
        yt.state,
        [want === 'mute', 60, want === 'mute', 60],
        JSON.stringify([own, element, want])
      );
    }
});
test('YouTube: sound on a player left at 0 is audible, and never by way of unmuted-at-0', async (t) => {
  for (const [memory, expected] of [
    [0, 50],
    [0.3, 30]
  ]) {
    const { W, video, send } = await player(t, { frameUrl: YT }),
      yt = youTube(W, video, { muted: true, volume: 0 }),
      seen = [];
    video.addEventListener('volumechange', () => {});
    const api = W.document.getElementById('movie_player');
    for (const name of ['mute', 'unMute', 'setVolume']) {
      const real = api[name];
      api[name] = (...a) => {
        real(...a);
        seen.push(yt.state);
      };
    }
    await send('volume', { volume: memory });
    await send('unmute');
    assert.deepEqual(yt.state, [false, expected, false, expected]);
    assert.equal(
      seen.some(([muted, volume]) => !muted && volume === 0),
      false
    );
  }
});
test('YouTube: a command before its API exists presses and forces nothing, and is applied once it is there', async (t) => {
  for (const [command, muted] of [
    ['mute', true],
    ['unmute', false]
  ]) {
    const { W, video, send } = await player(t, { frameUrl: YT }),
      yt = youTube(W, video, { muted: !muted, volume: 70, ready: false });
    let pressed = 0;
    W.document.querySelector('button').addEventListener('click', () => pressed++);
    video.muted = !muted;
    await send(command);
    assert.equal(video.muted, !muted, 'the element is not forced');
    assert.equal(pressed, 0);
    yt.start();
    await later(140);
    assert.deepEqual(yt.state, [muted, 70, muted, 70]);
  }
});
test('YouTube: whatever turns a preview’s sound on is undone, except the viewer, whose choice stays', async (t) => {
  const { W, video, send } = await player(t, { frameUrl: YT }),
    yt = youTube(W, video, { muted: true, volume: 90 }),
    api = W.document.getElementById('movie_player');
  const event = (name) => video.dispatchEvent(new W.Event(name, { bubbles: true }));
  await send('preview', { on: true });
  for (const name of ['volumechange', 'play', 'loadedmetadata']) {
    api.unMute();
    event(name);
    assert.deepEqual(yt.state, [true, 90, true, 90], 'undone on ' + name);
  }
  video.muted = false;
  event('volumechange');
  assert.deepEqual(yt.state, [true, 90, true, 90], 'the element alone too');
  api.unMute();
  await send('preview', { on: true });
  assert.deepEqual(yt.state, [true, 90, true, 90], 'and one already unmuted as the preview starts');
  // The viewer, pressing and holding its volume slider for longer than the grace time.
  const now = W.performance.now;
  let shift = 0;
  W.performance.now = () => now.call(W.performance) + shift;
  W.__rtEmbedPreviewTest = true;
  W.dispatchEvent(new W.Event('pointerdown'));
  shift = 5000;
  api.unMute();
  event('volumechange');
  assert.equal(yt.own.muted, false, 'while held');
  W.dispatchEvent(new W.Event('pointerup'));
  shift = 5500;
  event('volumechange');
  assert.equal(yt.own.muted, false, 'and just after');
  await send('preview', { on: false });
  shift = 20000;
  event('play');
  assert.deepEqual(yt.state, [false, 90, false, 90], 'and later: theirs');
});
test('a viewer who turns the sound on after “stays muted” keeps it', async (t) => {
  const { W, video, send } = await player(t, { frameUrl: YT }),
    yt = youTube(W, video, { muted: true, volume: 90 }),
    event = (name) => video.dispatchEvent(new W.Event(name, { bubbles: true }));
  await send('mute');
  W.document.getElementById('movie_player').unMute();
  event('play');
  assert.equal(yt.own.muted, true, 'not the viewer');
  const now = W.performance.now;
  let shift = 0;
  W.performance.now = () => now.call(W.performance) + shift;
  W.__rtEmbedPreviewTest = true;
  W.dispatchEvent(new W.Event('pointerdown'));
  W.dispatchEvent(new W.Event('pointerup'));
  W.document.getElementById('movie_player').unMute();
  event('volumechange');
  shift = 60000;
  event('play');
  event('volumechange');
  assert.deepEqual(yt.state, [false, 90, false, 90]);
});
test('volume memory: never 0, never on a muted preview, once a start, and through YouTube’s own volume', async (t) => {
  const { W, video, send } = await player(t, { frameUrl: YT }),
    yt = youTube(W, video, { muted: false, volume: 80 }),
    play = () => video.dispatchEvent(new W.Event('play', { bubbles: true }));
  await send('volume', { volume: 0, muted: false });
  play();
  assert.deepEqual(yt.state, [false, 80, false, 80], '0 is not applied');
  await send('volume', { volume: 0.4, muted: false });
  assert.deepEqual(yt.state, [false, 40, false, 40], 'the player agrees with its element');
  yt.own.volume = 70;
  video.volume = 0.7;
  play();
  play();
  assert.deepEqual(yt.state, [false, 70, false, 70], 'a later play leaves the viewer’s own volume');
  await send('mute');
  await send('volume', { volume: 0.25, muted: false });
  play();
  assert.deepEqual(yt.state, [true, 70, true, 70], 'not while muted');
  await send('unmute');
  assert.deepEqual(yt.state, [false, 25, false, 25], 'applied with the sound');
  video.pause();
  await send('volume', { volume: 0.6, muted: false, later: true });
  assert.deepEqual(yt.state, [false, 60, false, 60], 'it is paused, so now');
});
test('volume memory: another video’s change waits while this one plays', async (t) => {
  const { W, video, send } = await player(t, { frameUrl: YT }),
    yt = youTube(W, video, { muted: false, volume: 80 });
  await send('volume', { volume: 0.3, muted: false, later: true });
  assert.deepEqual(yt.state, [false, 80, false, 80]);
  video.dispatchEvent(new W.Event('play', { bubbles: true }));
  assert.deepEqual(yt.state, [false, 30, false, 30]);
});
test('volume memory: a remembered mute is the player’s own, at a start, not after the viewer asked for sound, and a preview’s end is not asking', async (t) => {
  const start = async () => {
    const s = await player(t, { frameUrl: YT });
    return {
      ...s,
      yt: youTube(s.W, s.video, { muted: false, volume: 80 }),
      play: () => s.video.dispatchEvent(new s.W.Event('play', { bubbles: true }))
    };
  };
  const a = await start();
  await a.send('volume', { volume: 0.4, muted: true });
  assert.deepEqual(a.yt.state, [true, 40, true, 40]);
  const b = await start();
  await b.send('mute');
  await b.send('volume', { volume: 0.4, muted: true });
  await b.send('unmute');
  b.play();
  assert.deepEqual(b.yt.state, [false, 40, false, 40]);
  const c = await start();
  await c.send('mute');
  await c.send('volume', { volume: 0.4, muted: true });
  await c.send('unmute', { restore: true });
  c.play();
  await later(10);
  assert.deepEqual(c.yt.state, [true, 40, true, 40]);
  const d = await start();
  d.yt.own.muted = false;
  W_notready(d);
  await d.send('volume', { volume: 0.4, muted: false });
  assert.deepEqual(d.yt.state.slice(0, 2), [false, 80]);
  d.W.document.querySelector('[data-api]').id = 'movie_player';
  d.play();
  assert.deepEqual(d.yt.state, [false, 40, false, 40], 'not ready when it came: at the next start');
});
function W_notready(s) {
  const api = s.W.document.getElementById('movie_player');
  api.id = '';
  api.dataset.api = '';
}
test('the viewer’s own volume and mute inside a player are told to the page, with the player’s numbers; ours and a preview’s are not', async (t) => {
  const { W, video, send, messages } = await player(t, { frameUrl: YT }),
    yt = youTube(W, video, { muted: false, volume: 80 }),
    api = W.document.getElementById('movie_player'),
    change = () => video.dispatchEvent(new W.Event('volumechange', { bubbles: true }));
  const now = W.performance.now;
  let shift = 0;
  W.performance.now = () => now.call(W.performance) + shift;
  W.__rtEmbedPreviewTest = true;
  const press = () => {
    W.dispatchEvent(new W.Event('pointerdown'));
    W.dispatchEvent(new W.Event('pointerup'));
  };
  const told = async () => {
    await later(170);
    return messages
      .splice(0)
      .filter((m) => m.data.rtMedia === 'level')
      .map((m) => [m.data.volume, m.data.muted, m.origin]);
  };
  await send('policy', { block: false });
  await told();
  shift += 5000;
  api.setVolume(33);
  change();
  assert.deepEqual(await told(), [], 'not by the viewer');
  press();
  api.setVolume(20);
  change();
  api.setVolume(45);
  change();
  assert.deepEqual(await told(), [[0.45, false, reddit]], 'once, the last');
  press();
  change();
  assert.deepEqual(await told(), [], 'the same again');
  press();
  api.mute();
  change();
  assert.deepEqual(await told(), [[0.45, true, reddit]]);
  press();
  api.unMute();
  api.setVolume(0);
  change();
  assert.deepEqual(await told(), [[0, false, reddit]]);
  shift += 5000;
  press();
  await send('unmute');
  api.setVolume(60);
  change();
  assert.deepEqual(await told(), [], 'just after a command of ours');
  shift += 5000;
  await send('preview', { on: true });
  press();
  api.setVolume(70);
  change();
  assert.deepEqual(await told(), [], 'in a preview');
  await send('preview', { on: false });
  shift += 5000;
  press();
  api.setVolume(10);
  change();
  await send('detach');
  assert.deepEqual(await told(), [], 'nor after access was removed');
  await send('policy', { block: false });
  assert.equal('rtOwnLevel' in W.document.documentElement.dataset, false);
});
test('starting a player, or touching it, tells nothing: only a change does, through quick key presses too', async (t) => {
  for (const frameUrl of [YT, undefined]) {
    const { W, video, send, messages } = await player(t, frameUrl ? { frameUrl } : {}),
      yt = frameUrl ? youTube(W, video, { muted: false, volume: 100 }) : null;
    if (!yt) video.muted = false;
    W.__rtEmbedPreviewTest = true;
    const change = () => video.dispatchEvent(new W.Event('volumechange', { bubbles: true })),
      key = () => W.dispatchEvent(new W.Event('keydown')),
      set = (v) => {
        if (yt) {
          yt.own.volume = v * 100;
          video.volume = v;
        } else video.volume = v;
      };
    const told = async () => {
      await later(170);
      return messages
        .splice(0)
        .filter((m) => m.data.rtMedia === 'level')
        .map((m) => m.data.volume);
    };
    await send('policy', { block: false });
    await told();
    W.dispatchEvent(new W.Event('pointerdown'));
    W.dispatchEvent(new W.Event('pointerup'));
    video.dispatchEvent(new W.Event('play', { bubbles: true }));
    change();
    assert.deepEqual(await told(), [], 'started');
    for (const v of [0.9, 0.8, 0.7]) {
      key();
      set(v);
      change();
    }
    assert.deepEqual(await told(), [0.7]);
    key();
    change();
    assert.deepEqual(await told(), []);
    W.dispatchEvent(new W.Event('pointerdown'));
    set(0.2);
    change();
    await later(170);
    set(0.4);
    change();
    W.dispatchEvent(new W.Event('pointerup'));
    assert.deepEqual(await told(), [0.2, 0.4], 'a slow drag');
  }
  {
    const { W, video, send, messages } = await player(t),
      change = () => video.dispatchEvent(new W.Event('volumechange', { bubbles: true })),
      told = async () => {
        await later(170);
        return messages
          .splice(0)
          .filter((m) => m.data.rtMedia === 'level')
          .map((m) => m.data.volume);
      };
    W.__rtEmbedPreviewTest = true;
    video.muted = false;
    const now = W.performance.now;
    let shift = 0;
    W.performance.now = () => now.call(W.performance) + shift;
    const key = () => W.dispatchEvent(new W.Event('keydown'));
    await send('policy', { block: false });
    await told();
    key();
    video.volume = 0.5;
    change();
    key();
    assert.deepEqual(await told(), [0.5], 'a press right after a change does not lose it');
    W.dispatchEvent(new W.Event('pointerdown'));
    video.volume = 0.2;
    change();
    assert.deepEqual(await told(), [0.2]);
    video.volume = 0.5;
    change();
    assert.deepEqual(await told(), [0.5], 'back where it was');
    W.dispatchEvent(new W.Event('pointerup'));
    shift += 5000;
    video.volume = 0.9;
    change();
    assert.deepEqual(await told(), [], 'long after the viewer’s last touch');
    key();
    change();
    assert.deepEqual(await told(), [], 'and a touch does not make that change theirs');
  }
  const late = await player(t, { frameUrl: YT }),
    yt = youTube(late.W, late.video, { muted: false, volume: 100, ready: false });
  late.W.__rtEmbedPreviewTest = true;
  await late.send('policy', { block: false });
  late.W.dispatchEvent(new late.W.Event('pointerdown'));
  yt.start();
  late.video.dispatchEvent(new late.W.Event('volumechange', { bubbles: true }));
  await later(170);
  assert.equal(
    late.messages.some((m) => m.data.rtMedia === 'level'),
    false,
    'a player that appears after the press has no starting point yet'
  );
});
test('YouTube’s own numbers are told, not its element’s, which it lowers for loud videos', async (t) => {
  const { W, video, send, messages } = await player(t, { frameUrl: YT });
  youTube(W, video, { muted: false, volume: 80 });
  const api = W.document.getElementById('movie_player');
  W.__rtEmbedPreviewTest = true;
  await send('policy', { block: false });
  W.dispatchEvent(new W.Event('pointerdown'));
  api.setVolume(50);
  video.volume = 0.31;
  video.dispatchEvent(new W.Event('volumechange', { bubbles: true }));
  await later(170);
  assert.deepEqual(
    messages.filter((m) => m.data.rtMedia === 'level').map((m) => m.data.volume),
    [0.5]
  );
});
test('YouTube: an unmute that lands late, while the video still loads, stays the viewer’s, and the next preview is muted again', async (t) => {
  const { W, video, send } = await player(t, { frameUrl: YT }),
    yt = youTube(W, video, { muted: true, volume: 48 }),
    api = W.document.getElementById('movie_player');
  const event = (name) => video.dispatchEvent(new W.Event(name, { bubbles: true }));
  // Asked to mute, and a remembered mute from another player.
  await send('mute');
  await send('volume', { volume: 0.48, muted: true });
  const now = W.performance.now;
  let shift = 0;
  W.performance.now = () => now.call(W.performance) + shift;
  W.__rtEmbedPreviewTest = true;
  W.dispatchEvent(new W.Event('pointerdown'));
  W.dispatchEvent(new W.Event('pointerup'));
  // YouTube applies the unmute only once it has loaded, well after the press.
  shift = 3000;
  api.unMute();
  event('volumechange');
  event('play');
  event('loadedmetadata');
  shift = 8000;
  event('play');
  event('volumechange');
  assert.deepEqual(yt.state, [false, 48, false, 48], 'not muted again');
  // A new preview is the page's again: muted whatever happens.
  await send('preview', { on: true });
  api.unMute();
  event('play');
  assert.equal(yt.own.muted, true);
});
test('the viewer’s own change is kept through a later play, also in players without an API of their own', async (t) => {
  const { W, video, send, messages } = await player(t);
  W.document.querySelector('button').remove();
  const change = () => video.dispatchEvent(new W.Event('volumechange', { bubbles: true }));
  const now = W.performance.now;
  let shift = 0;
  W.performance.now = () => now.call(W.performance) + shift;
  W.__rtEmbedPreviewTest = true;
  video.muted = false;
  await send('volume', { volume: 0.4, muted: false });
  assert.equal(video.volume, 0.4);
  shift += 5000;
  W.dispatchEvent(new W.Event('pointerdown'));
  W.dispatchEvent(new W.Event('pointerup'));
  video.volume = 0.9;
  change();
  await later(170);
  assert.deepEqual(
    messages.filter((m) => m.data.rtMedia === 'level').map((m) => [m.data.volume, m.data.muted]),
    [[0.9, false]]
  );
  video.dispatchEvent(new W.Event('play', { bubbles: true }));
  assert.equal(video.volume, 0.9);
  video.dispatchEvent(new W.Event('loadedmetadata', { bubbles: true }));
  assert.equal(video.volume, 0.9);
});
test('a resume with sound is not silenced by an earlier mute, and a muted one stays muted', async (t) => {
  for (const muted of [false, true]) {
    const { W, video, send } = await player(t, { frameUrl: YT }),
      yt = youTube(W, video, { muted: !muted, volume: 60 });
    Object.defineProperty(video, 'readyState', { value: 4 });
    Object.defineProperty(video, 'duration', { value: 100 });
    await send(muted ? 'unmute' : 'mute');
    await send('resume', { time: 5, muted });
    video.dispatchEvent(new W.Event('play', { bubbles: true }));
    assert.deepEqual(yt.state, [muted, 60, muted, 60]);
  }
});
test('other players: a sound button that names the other state is left alone, and sound is never left at 0', async (t) => {
  const is = async (label, state, command, presses) => {
    const { W, video, send } = await player(t),
      button = W.document.querySelector('button');
    let pressed = 0;
    button.addEventListener('click', () => {
      pressed++;
      video.muted = !video.muted;
    });
    button.setAttribute('aria-label', label);
    video.muted = state;
    await send(command);
    assert.equal(pressed, presses, label + ' ' + command);
    assert.equal(video.muted, command === 'mute');
  };
  await is('Unmute', false, 'mute', 0);
  await is('Mute', false, 'mute', 1);
  await is('Mute', true, 'unmute', 0);
  await is('Unmute', true, 'unmute', 1);
  await is('Volume', false, 'mute', 1);
  const { W, video, send } = await player(t);
  W.document.querySelector('button').remove();
  video.muted = true;
  video.volume = 0;
  await send('unmute');
  assert.deepEqual([video.muted, video.volume], [false, 0.5]);
});
test('a player that keeps unmuting itself is answered without a loop', async (t) => {
  const { W, video, send } = await player(t);
  W.document.querySelector('button').remove();
  let turns = 0;
  await send('preview', { on: true });
  const fight = () => {
    if (turns++ > 200) return;
    video.muted = false;
    video.dispatchEvent(new W.Event('volumechange', { bubbles: true }));
  };
  for (let i = 0; i < 50; i++) fight();
  assert.ok(turns <= 51);
  await later(140);
  assert.equal(video.muted, true);
});
test('YouTube’s page script answers only what it did, refuses a volume of 0, and is silent without a player', async (t) => {
  const { W, video } = await player(t, { frameUrl: YT }),
    errors = [];
  W.addEventListener('error', (event) => {
    errors.push(event.message);
    event.preventDefault();
  });
  const ask = (detail) =>
    !W.document.dispatchEvent(new W.CustomEvent('rt-player-own', { detail, cancelable: true }));
  for (const command of ['mute', 'unmute', 'volume 0.4'])
    assert.equal(ask(command), false, command + ' without a player');
  const yt = youTube(W, video, { muted: false, volume: 80 });
  assert.equal(ask('mute'), true);
  assert.equal(ask('unmute'), true);
  assert.deepEqual(yt.state, [false, 80, false, 80]);
  for (const bad of ['volume 0', 'volume -1', 'volume 1.5', 'volume x', 'volume', 'other', ''])
    assert.equal(ask(bad), false, bad);
  assert.deepEqual(yt.state, [false, 80, false, 80]);
  assert.equal(ask('volume 0.4'), true);
  assert.deepEqual(yt.state, [false, 40, false, 40]);
  assert.deepEqual(errors, []);
});
test('YouTube: a labelled sound button is never pressed, and a silent change of its own state is undone as it plays or is previewed', async (t) => {
  const { W, video, send } = await player(t, { frameUrl: YT }),
    yt = youTube(W, video, { muted: false, volume: 80 }),
    button = W.document.querySelector('button');
  let pressed = 0;
  button.setAttribute('aria-label', 'Volume');
  button.addEventListener('click', () => pressed++);
  for (const command of ['mute', 'unmute', 'mute', 'unmute']) {
    await send(command);
    await later(5);
  }
  assert.equal(pressed, 0);
  // Its own state only: the element does not change, so it reports nothing.
  await later(20);
  await send('preview', { on: true });
  for (const name of ['play', 'loadedmetadata']) {
    yt.own.muted = false;
    video.dispatchEvent(new W.Event(name, { bubbles: true }));
    assert.equal(yt.own.muted, true, name);
  }
  await send('preview', { on: false });
  await send('unmute');
  await later(20);
  yt.own.muted = false;
  await send('preview', { on: true });
  assert.deepEqual(yt.state, [true, 80, true, 80]);
});
test('a provider that keeps unmuting is answered a few times a second, not every time', async (t) => {
  const { W, video, send } = await player(t),
    button = W.document.querySelector('button');
  let pressed = 0;
  button.setAttribute('aria-label', 'Volume');
  button.addEventListener('click', () => pressed++);
  await send('preview', { on: true });
  pressed = 0;
  for (let i = 0; i < 40; i++) {
    video.muted = false;
    video.dispatchEvent(new W.Event('volumechange', { bubbles: true }));
  }
  assert.ok(pressed >= 1 && pressed <= 2, String(pressed));
});

test('frame capture always returns time, paused and muted even on tainted canvas or at frame 0', async (t) => {
  const { W, video, messages, send } = await player(t);
  Object.defineProperty(video, 'readyState', { value: 4, configurable: true });
  Object.defineProperty(video, 'videoWidth', { value: 640, configurable: true });
  Object.defineProperty(video, 'videoHeight', { value: 360, configurable: true });
  const realCreate = W.document.createElement.bind(W.document);
  W.document.createElement = (tag) => {
    const el = realCreate(tag);
    if (tag === 'canvas') {
      el.getContext = () => ({ drawImage() {} });
      el.toDataURL = () => {
        throw new W.DOMException('Tainted', 'SecurityError');
      };
    }
    return el;
  };
  video.currentTime = 12.4;
  video.muted = false;
  video.pause();
  messages.length = 0;
  await send('frame', { id: 'req-tainted' });
  const tainted = messages.find((m) => m.data.rtMedia === 'frame-data')?.data;
  assert.equal(tainted?.id, 'req-tainted');
  assert.equal(tainted?.url, undefined, 'tainted canvas omits url');
  assert.equal(tainted?.time, 12.4, 'preserves playback time');
  assert.equal(tainted?.paused, true);
  assert.equal(tainted?.muted, false);
  video.currentTime = 0;
  messages.length = 0;
  await send('frame', { id: 'req-zero' });
  const zero = messages.find((m) => m.data.rtMedia === 'frame-data')?.data;
  assert.equal(zero?.url, undefined, 'frame 0 omits url');
  assert.equal(zero?.time, 0);
  assert.equal(zero?.paused, true);
});

test('seek restores paused position without locking mute, tags restore plays, and yields to play or preview', async (t) => {
  const { W, video, messages, send } = await player(t);
  Object.defineProperty(video, 'readyState', { value: 4, configurable: true });
  Object.defineProperty(video, 'duration', { value: 60, configurable: true });
  video.muted = false;
  video.currentTime = 0;
  await send('policy', { block: false });
  messages.length = 0;
  await send('seek', { time: 18.5, paused: true, muted: true, restore: true });
  assert.equal(video.currentTime, 18.5);
  assert.equal(video.paused, true);
  assert.equal(video.muted, true);
  // Provider tries to autoplay and reset to 0 during the restore window.
  video.currentTime = 0;
  video.play();
  video.dispatchEvent(new W.Event('play', { bubbles: true }));
  assert.equal(video.paused, true, 're-paused during seekHold');
  assert.equal(video.currentTime, 18.5, 're-seeked to saved position');
  const playMsg = messages.find((m) => m.data.rtMedia === 'play');
  assert.equal(playMsg?.data.restore, true, 'transient restore play is tagged');
  // Subsequent play command clears seekHold and does not keep sound locked muted.
  await send('play');
  assert.equal(video.paused, false);
  video.muted = false;
  video.dispatchEvent(new W.Event('volumechange', { bubbles: true }));
  assert.equal(video.muted, false, 'restore seek did not permanently lock sound=mute');
});

test('pause with freeze freezes on the current frame without trapping future plays or resetting to 0', async (t) => {
  const { W, video, send } = await player(t);
  video.currentTime = 11.2;
  video.play();
  await send('pause', { freeze: true });
  assert.equal(video.paused, true);
  assert.equal(video.currentTime, 11.2, 'frozen frame kept without resetting to 0');
  // A subsequent play without extra release is NOT held back by holding().
  video.play();
  video.dispatchEvent(new W.Event('play', { bubbles: true }));
  assert.equal(video.paused, false, 'freeze did not lock holding()');
  assert.equal(video.currentTime, 11.2);
});

test('pending seek and resume queue when no video element exists yet and apply after replacement', async (t) => {
  const { W, video, send } = await player(t);
  // First video existed and announced, then player swaps it out.
  video.remove();
  await send('seek', { time: 23, paused: true, muted: true, restore: true });
  const replacement = W.document.createElement('video');
  let paused = false;
  Object.defineProperty(replacement, 'paused', { get: () => paused });
  Object.defineProperty(replacement, 'readyState', { value: 4, configurable: true });
  Object.defineProperty(replacement, 'duration', { value: 90, configurable: true });
  replacement.play = () => {
    paused = false;
    return Promise.resolve();
  };
  replacement.pause = () => {
    paused = true;
  };
  replacement.currentTime = 0;
  W.document.querySelector('a').append(replacement);
  await later(20);
  assert.equal(replacement.currentTime, 23, 'queued seek applied to replaced video');
  assert.equal(replacement.paused, true);
});

test('Embedly wrapper preserves full resume and seek payloads on late child hello and relays frame-data metadata', async (t) => {
  const html = '<iframe src="https://streamable.com/e/demo"></iframe>';
  const resources = new ResourceLoader();
  resources.fetch = async (url) =>
    Buffer.from(String(url).includes('embedly.com') ? html : '<video></video>');
  const dom = new JSDOM(
    '<iframe src="https://cdn.embedly.com/widgets/media.html?src=https%3A%2F%2Fstreamable.com%2Fe%2Fdemo"></iframe>',
    { url: reddit, runScripts: 'outside-only', resources }
  );
  t.after(() => dom.window.close());
  const parent = dom.window,
    outer = parent.document.querySelector('iframe');
  await new Promise((resolve) => outer.addEventListener('load', resolve, { once: true }));
  const W = outer.contentWindow,
    inner = W.document.querySelector('iframe');
  const upMsgs = [],
    downMsgs = [];
  parent.postMessage = (data, origin) => upMsgs.push({ data, origin });
  inner.contentWindow.postMessage = (data, origin) => downMsgs.push({ data, origin });
  W.chrome = { runtime: { sendMessage: async () => ({ authorized: true, holdFeed: true }) } };
  W.eval(read('embed-player-hosts.js'));
  W.eval(read('embed-player.js'));
  await new Promise((resolve) => setImmediate(resolve));
  const fromParent = async (rtMedia, fields = {}) => {
    W.dispatchEvent(
      new W.MessageEvent('message', { data: { rtMedia, ...fields }, origin: reddit, source: parent })
    );
    await new Promise((resolve) => setImmediate(resolve));
  };
  const fromChild = async (rtMedia, fields = {}) => {
    W.dispatchEvent(
      new W.MessageEvent('message', {
        data: { rtMedia, ...fields },
        origin: 'https://streamable.com',
        source: inner.contentWindow
      })
    );
    await new Promise((resolve) => setImmediate(resolve));
  };
  await fromParent('seek', { time: 14.2, paused: true, muted: true, restore: true });
  downMsgs.length = 0;
  await fromChild('hello', { playing: false, rendered: true });
  const forwardedSeek = downMsgs.find((m) => m.data.rtMedia === 'seek');
  assert.deepEqual(JSON.parse(JSON.stringify(forwardedSeek?.data)), {
    rtMedia: 'seek',
    time: 14.2,
    paused: true,
    muted: true,
    restore: true
  });
  await fromChild('play', { user: false, restore: true });
  assert.equal(upMsgs.find((m) => m.data.rtMedia === 'play')?.data.restore, true);
  await fromChild('frame-data', { id: 'f1', url: '', time: 14.2, paused: true, muted: true });
  assert.deepEqual(JSON.parse(JSON.stringify(upMsgs.find((m) => m.data.rtMedia === 'frame-data')?.data)), {
    rtMedia: 'frame-data',
    id: 'f1',
    url: '',
    time: 14.2,
    paused: true,
    muted: true
  });
  // Also check resume payload forwarding on a fresh child hello.
  await fromParent('resume', { time: 9.5, muted: false });
  downMsgs.length = 0;
  await fromChild('hello', { playing: false, rendered: true });
  assert.deepEqual(JSON.parse(JSON.stringify(downMsgs.find((m) => m.data.rtMedia === 'resume')?.data)), {
    rtMedia: 'resume',
    time: 9.5,
    muted: false
  });
});

test('restore seek refreshes restoreUntil when loadedmetadata arrives late (>2s)', async (t) => {
  const { W, video, messages, send } = await player(t);
  let ready = 0;
  Object.defineProperty(video, 'readyState', { get: () => ready, configurable: true });
  Object.defineProperty(video, 'duration', { value: 60, configurable: true });
  const realNow = W.performance.now;
  let shift = 0;
  W.performance.now = () => realNow.call(W.performance) + shift;
  await send('policy', { block: false });
  await send('seek', { time: 15, paused: true, muted: true, restore: true });
  // Metadata arrives 3 seconds later (> initial 2s window).
  shift = 3000;
  ready = 4;
  messages.length = 0;
  video.dispatchEvent(new W.Event('loadedmetadata'));
  assert.equal(video.currentTime, 15);
  assert.equal(video.paused, true);
  // Transient play right after late loadedmetadata is still tagged restore:true.
  video.play();
  video.dispatchEvent(new W.Event('play', { bubbles: true }));
  assert.equal(messages.find((m) => m.data.rtMedia === 'play')?.data.restore, true);
});

test('YouTube muted load keeps the muted icon state on from startup through loading, clears on unmute, and cleans up on detach/unauthorized', async (t) => {
  // Muted YouTube embed (?mute=1): marked muted immediately at startup before player API is ready.
  const { W, video, send } = await player(t, {
    frameUrl: 'https://www.youtube.com/embed/abc?mute=1&autoplay=1&enablejsapi=1'
  });
  assert.equal(W.document.documentElement.dataset.rtYtMuted, '1', 'marked muted from startup while loading');
  assert.ok(W.document.querySelector('style[data-rt-yt-mute-icon]'), 'mute icon stylesheet injected');
  const yt = youTube(W, video, { muted: true, volume: 50 });
  video.dispatchEvent(new W.Event('loadstart', { bubbles: true }));
  assert.equal(W.document.documentElement.dataset.rtYtMuted, '1', 'stays muted on loadstart');
  // Unmuting clears data-rt-yt-muted immediately.
  await send('unmute');
  assert.equal(W.document.documentElement.dataset.rtYtMuted, undefined, 'cleared when unmuted');
  assert.deepEqual(yt.state, [false, 50, false, 50]);
  // Re-muting restores data-rt-yt-muted.
  await send('mute');
  assert.equal(W.document.documentElement.dataset.rtYtMuted, '1', 'restored when muted again');
  // Detach removes both attribute and stylesheet.
  await send('detach');
  assert.equal(W.document.documentElement.dataset.rtYtMuted, undefined, 'cleared on detach');
  assert.equal(W.document.querySelector('style[data-rt-yt-mute-icon]'), null, 'stylesheet removed on detach');
  // Unauthorized frame also clears startup mute icon state.
  const unauth = await player(t, {
    frameUrl: 'https://www.youtube.com/embed/abc?mute=1&enablejsapi=1',
    authorized: false
  });
  assert.equal(unauth.W.document.documentElement.dataset.rtYtMuted, undefined, 'cleared when unauthorized');
  assert.equal(
    unauth.W.document.querySelector('style[data-rt-yt-mute-icon]'),
    null,
    'stylesheet removed when unauthorized'
  );
  // Unmuted YouTube embed (no mute=1) never sets data-rt-yt-muted while unmuted.
  const audible = await player(t, { frameUrl: 'https://www.youtube.com/embed/abc?enablejsapi=1' });
  youTube(audible.W, audible.video, { muted: false, volume: 80 });
  audible.video.dispatchEvent(new audible.W.Event('play', { bubbles: true }));
  assert.equal(audible.W.document.documentElement.dataset.rtYtMuted, undefined, 'not set on unmuted load');
});

test('YouTube: clicking an out-of-sync mute button while loading completes unmute in one click without interfering when already in sync', async (t) => {
  // Case 1: YouTube button is out of sync during loading (click only flips its label and leaves player muted).
  const { W, video, send } = await player(t, {
    frameUrl: 'https://www.youtube.com/embed/abc?mute=1&enablejsapi=1'
  });
  const yt = youTube(W, video, { muted: true, volume: 50 });
  W.__rtEmbedPreviewTest = true;
  const btn = W.document.createElement('button');
  btn.className = 'ytdVolumeControlsMuteIconButton';
  btn.setAttribute('aria-label', 'Mute');
  btn.addEventListener('click', () => {
    btn.setAttribute('aria-label', 'Unmute');
  });
  W.document.body.append(btn);
  await send('preview', { on: true });
  W.dispatchEvent(new W.Event('pointerdown'));
  btn.dispatchEvent(new W.MouseEvent('click', { bubbles: true, composed: true, button: 0 }));
  await later(110);
  assert.deepEqual(
    yt.state,
    [false, 50, false, 50],
    'unmuted automatically when YouTube button click left it muted'
  );
  assert.equal(W.document.documentElement.dataset.rtYtMuted, undefined, 'mute icon cleared after unmute');

  // Case 2: Clicking while unmuted (to mute) is never undone.
  btn.addEventListener('click', () => {
    W.document.getElementById('movie_player').mute();
  });
  W.dispatchEvent(new W.Event('pointerdown'));
  btn.dispatchEvent(new W.MouseEvent('click', { bubbles: true, composed: true, button: 0 }));
  await later(110);
  assert.deepEqual(yt.state, [true, 50, true, 50], 'muting by click stays muted');
  assert.equal(W.document.documentElement.dataset.rtYtMuted, '1', 'mute icon restored on mute');
});

test('Embedly wrapper forwards preview before volume and playback on child hello', async (t) => {
  const html = '<iframe src="https://www.youtube.com/embed/videoseries?list=PLx"></iframe>';
  const resources = new ResourceLoader();
  resources.fetch = async (url) =>
    Buffer.from(String(url).includes('embedly.com') ? html : '<video></video>');
  const dom = new JSDOM(
    '<iframe src="https://cdn.embedly.com/widgets/media.html?src=https%3A%2F%2Fwww.youtube.com%2Fembed%2Fvideoseries%3Flist%3DPLx"></iframe>',
    { url: reddit, runScripts: 'outside-only', resources }
  );
  t.after(() => dom.window.close());
  const parent = dom.window,
    outer = parent.document.querySelector('iframe');
  await new Promise((resolve) => outer.addEventListener('load', resolve, { once: true }));
  const W = outer.contentWindow,
    inner = W.document.querySelector('iframe');
  const downMsgs = [];
  parent.postMessage = () => {};
  inner.contentWindow.postMessage = (data, origin) => downMsgs.push({ data, origin });
  W.chrome = { runtime: { sendMessage: async () => ({ authorized: true, holdFeed: true }) } };
  W.eval(read('embed-player-hosts.js'));
  W.eval(read('embed-player.js'));
  await new Promise((resolve) => setImmediate(resolve));
  const fromParent = async (rtMedia, fields = {}) => {
    W.dispatchEvent(
      new W.MessageEvent('message', { data: { rtMedia, ...fields }, origin: reddit, source: parent })
    );
    await new Promise((resolve) => setImmediate(resolve));
  };
  await fromParent('volume', { volume: 0.4, muted: false, later: false });
  await fromParent('mute');
  await fromParent('play');
  await fromParent('preview', { on: true });
  downMsgs.length = 0;
  W.dispatchEvent(
    new W.MessageEvent('message', {
      data: { rtMedia: 'hello', playing: false, rendered: true },
      origin: 'https://www.youtube.com',
      source: inner.contentWindow
    })
  );
  await new Promise((resolve) => setImmediate(resolve));
  const order = downMsgs.map((m) => m.data.rtMedia);
  assert.ok(
    order.indexOf('preview') !== -1 && order.indexOf('preview') < order.indexOf('volume'),
    'preview arrives before volume'
  );
  assert.ok(order.indexOf('preview') < order.indexOf('play'), 'preview arrives before play');
});
