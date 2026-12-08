const { compactCss } = require('../helpers/css.cjs');
const { injectStyle, computed } = require('../helpers/computed-style-ui.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { installClock, clockFor } = require('../helpers/clock.cjs');
function setup(
  t,
  {
    url = 'https://www.reddit.com/user/Example/',
    fetcher,
    intersection = false,
    before,
    signedOut = true
  } = {}
) {
  const dom = new JSDOM('<body></body>', { url, runScripts: 'outside-only' }),
    W = dom.window,
    calls = [];
  installClock(t, W);
  t.after(() => W.close());
  W.AbortController = AbortController;
  before?.(W);
  // Chromium: the signed-out transport exists. Tests that use it replace it.
  if (signedOut)
    W.RTPublicBrowser = {
      isSupported: () => true,
      hasSession: () => false,
      read: () => Promise.reject(Error('Reddit blocked logged-out search (HTTP 403).'))
    };
  // jsdom has no IntersectionObserver; feed tests install a controllable one before the bridge loads.
  if (intersection) {
    W.__observers = [];
    W.IntersectionObserver = class {
      constructor(callback, options) {
        this.callback = callback;
        this.options = options;
        this.targets = new Set();
        W.__observers.push(this);
      }
      observe(target) {
        this.targets.add(target);
      }
      unobserve(target) {
        this.targets.delete(target);
      }
      disconnect() {
        this.targets.clear();
      }
    };
  }
  W.fetch = async (...args) => {
    calls.push(args);
    return fetcher
      ? fetcher(...args)
      : {
          ok: true,
          status: 200,
          headers: new Headers(),
          text: async () =>
            new URL(args[0]).pathname === '/svc/shreddit/search/'
              ? nativePostHtml()
              : JSON.stringify({
                  data: {
                    children: [
                      {
                        kind: 't3',
                        data: { id: 'abc12', author: 'Example', title: 'Public', created_utc: 1700000000 }
                      }
                    ],
                    after: 't3_abc12'
                  }
                })
        };
  };
  for (const file of ['post-model.js', 'post-page-bridge.js'])
    W.eval(fs.readFileSync('extension/' + file, 'utf8'));
  function send(input) {
    return new Promise((resolve) => {
      const id = crypto.randomUUID(),
        channel = 'test';
      const listener = (e) => {
        const r = JSON.parse(e.detail);
        if (r.id !== id) return;
        W.document.removeEventListener('rt-post-response', listener);
        resolve(r);
      };
      W.document.addEventListener('rt-post-response', listener);
      W.document.dispatchEvent(
        new W.CustomEvent('rt-post-request', { detail: JSON.stringify({ channel, id, ...input }) })
      );
    });
  }
  return { W, calls, send };
}
test('community state uses verified Shreddit metadata without reading a community page', async (t) => {
  const { calls, send } = setup(t, {
    url: 'https://www.reddit.com/r/example/search/?q=search',
    before(W) {
      W.TextDecoder = TextDecoder;
      W.document.body.innerHTML =
        '<shreddit-app user-logged-in="true" logged-in-user-id="t2_test"></shreddit-app>';
      W.document.cookie = 'csrf_token=fixture; Path=/';
    },
    fetcher: async () =>
      new Response(
        JSON.stringify({
          data: {
            subredditInfoByName: {
              __typename: 'Subreddit',
              prefixedName: 'r/Example'
            }
          }
        })
      )
  });
  const result = await send({ action: 'community-state', name: 'Example' });
  assert.equal(result.live, true);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0][0]).pathname, '/svc/shreddit/graphql');
  const options = calls[0][1];
  assert.equal(options.method, 'POST');
  assert.equal(options.credentials, 'same-origin');
  assert.deepEqual(JSON.parse(options.body), {
    operation: 'SubredditByName',
    variables: { name: 'example' },
    csrf_token: 'fixture'
  });
  assert.doesNotMatch(JSON.stringify(result), /csrf_token|fixture/);
  assert.equal((await send({ action: 'community-state', name: 'another' })).title, undefined);
  assert.equal(calls.length, 1, 'another community cannot be queried from this search route');
});

test('community state reads an exact native guard and honors Reddit rate limits', async (t) => {
  const { W, calls, send } = setup(t, {
    url: 'https://www.reddit.com/r/example/search/',
    before(W) {
      W.TextDecoder = TextDecoder;
      W.document.body.innerHTML =
        '<shreddit-app user-logged-in="true" logged-in-user-id="t2_test"></shreddit-app>';
      W.document.cookie = 'csrf_token=fixture; Path=/';
    },
    fetcher: async (url) => {
      switch (new URL(url).pathname) {
        case '/svc/shreddit/graphql':
          return new Response(JSON.stringify({ data: { subredditInfoByName: {} } }));
        case '/r/example/':
          return new Response(
            '<guard-community-modal subredditname="other"><span slot="title">r/other is banned</span></guard-community-modal><guard-community-modal subredditname="Example"><span slot="title">r/example is a private community</span></guard-community-modal>'
          );
        case '/r/limit/':
          return new Response('', { status: 429, headers: { 'Retry-After': '2' } });
        default:
          throw Error('Unexpected response');
      }
    }
  });
  const result = await send({ action: 'community-state', name: 'example' });
  assert.equal(result.title, 'r/example is a private community');
  assert.deepEqual(
    calls.map(([url]) => new URL(url).pathname),
    ['/svc/shreddit/graphql', '/r/example/']
  );
  W.history.pushState({}, '', '/r/limit/search/');
  assert.equal((await send({ action: 'community-state', name: 'limit' })).title, undefined);
  W.history.pushState({}, '', '/r/example/search/');
  assert.equal((await send({ action: 'community-state', name: 'example' })).title, undefined);
  assert.equal(calls.length, 4, 'the cooldown prevents both network stages');
});

test('community state drops a page-world read when the account changes', async (t) => {
  let complete;
  const { W, calls, send } = setup(t, {
    url: 'https://www.reddit.com/r/example/search/',
    before(W) {
      W.TextDecoder = TextDecoder;
      W.document.body.innerHTML =
        '<shreddit-app user-logged-in="true" logged-in-user-id="t2_first"></shreddit-app>';
      W.document.cookie = 'csrf_token=fixture; Path=/';
    },
    fetcher: async () =>
      new Promise((resolve) => {
        complete = resolve;
      })
  });
  const request = send({ action: 'community-state', name: 'example' });
  W.document.querySelector('shreddit-app').setAttribute('logged-in-user-id', 't2_second');
  complete(new Response(JSON.stringify({ data: { subredditInfoByName: {} } })));
  assert.equal((await request).title, undefined);
  assert.equal(calls.length, 1, 'an old account cannot initiate the HTML request');
});

test('YouTube sound requested before API readiness is applied to the same player', async (t) => {
  const { W } = setup(t),
    embed = W.document.createElement('shreddit-embed');
  embed.setAttribute('providername', 'YouTube');
  const lite = W.document.createElement('lite-youtube');
  embed.liteYoutubeElement = lite;
  W.document.body.append(embed);
  let ready,
    activations = 0,
    unmutes = 0,
    plays = 0;
  const player = {
    getVolume: () => 50,
    setVolume() {},
    unMute() {
      unmutes++;
    },
    playVideo() {
      plays++;
    }
  };
  const pending = new Promise((resolve) => (ready = resolve));
  lite.activate = () => {
    activations++;
    lite.classList.add('lyt-activated');
  };
  lite.getYTPlayer = () => pending;
  embed.dataset.rtEmbedPreview = 'on';
  embed.dispatchEvent(new W.Event('rt-embed-preview', { bubbles: true, cancelable: true }));
  delete embed.dataset.rtEmbedPreview;
  embed.dispatchEvent(new W.Event('rt-embed-sound', { bubbles: true }));
  ready(player);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual({ activations, unmutes, plays }, { activations: 1, unmutes: 1, plays: 1 });
  embed.dispatchEvent(new W.Event('rt-embed-sound', { bubbles: true }));
  assert.equal(unmutes, 2, 'ready players get the command in the gesture handler');
});
test('a ready YouTube player can retry a muted preview during the activation handler', async (t) => {
  const { W } = setup(t),
    embed = W.document.createElement('shreddit-embed'),
    lite = W.document.createElement('lite-youtube');
  embed.setAttribute('providername', 'YouTube');
  W.document.body.append(embed);
  embed.liteYoutubeElement = lite;
  const calls = [],
    player = {
      mute() {
        calls.push('mute');
      },
      playVideo() {
        calls.push('play');
      },
      getPlayerState: () => 2
    };
  lite.activate = () => lite.classList.add('lyt-activated');
  lite.getYTPlayer = () => Promise.resolve(player);
  const preview = () =>
    embed.dispatchEvent(new W.Event('rt-embed-preview', { bubbles: true, cancelable: true }));
  embed.dataset.rtEmbedPreview = 'on';
  preview();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(new URLSearchParams(lite.getAttribute('params')).get('mute'), '1');
  assert.deepEqual(calls.splice(0), ['mute', 'play']);
  preview();
  assert.deepEqual(calls.splice(0), ['mute', 'play']);
  delete embed.dataset.rtEmbedPreview;
  embed.dataset.rtEmbedUsed = '1';
  embed.dispatchEvent(new W.Event('rt-embed-use-muted', { bubbles: true }));
  assert.deepEqual(calls, ['mute', 'play']);
});
// A YouTube API player as measured 2026-12-01: setVolume leaves mute alone, unMute at 0 gives 5.
function ytPage(W, { muted = false, volume = 100 } = {}) {
  const embed = W.document.createElement('shreddit-embed'),
    lite = W.document.createElement('lite-youtube');
  embed.setAttribute('providername', 'YouTube');
  W.document.body.append(embed);
  embed.liteYoutubeElement = lite;
  const own = { muted, volume, playing: false },
    seen = [],
    note = () => seen.push([own.muted, own.volume]),
    listeners = [];
  const player = {
    isMuted: () => own.muted,
    getVolume: () => own.volume,
    mute() {
      own.muted = true;
      note();
    },
    unMute() {
      if (own.muted) {
        own.muted = false;
        if (own.volume === 0) own.volume = 5;
      }
      note();
    },
    setVolume(v) {
      own.volume = v;
      note();
    },
    playVideo() {
      own.playing = true;
      note();
    },
    pauseVideo() {
      own.playing = false;
      note();
    },
    getPlayerState: () => (own.playing ? 1 : 2),
    addEventListener: (n, f) => listeners.push(f)
  };
  let ready;
  const gate = new Promise((r) => (ready = r));
  lite.activate = () => {
    lite.classList.add('lyt-activated');
    if (new URLSearchParams(lite.getAttribute('params') || '').get('mute') === '1') own.muted = true;
  };
  lite.getYTPlayer = () => gate.then(() => player);
  const send = (name, cancelable = true) =>
      embed.dispatchEvent(new W.Event(name, { bubbles: true, cancelable })),
    start = () => {
      embed.dataset.rtEmbedPreview = 'on';
      send('rt-embed-preview');
    },
    stop = () => {
      delete embed.dataset.rtEmbedPreview;
      send('rt-embed-stop');
    };
  return {
    embed,
    lite,
    own,
    seen,
    player,
    send,
    start,
    stop,
    ready: () => ready(),
    state: () => [own.muted, own.volume, own.playing],
    changed: (data) => listeners.forEach((f) => f({ data })),
    settle: async () => {
      for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
    }
  };
}
test('YouTube previews: muted by its own mute every time, volume untouched, and left muted afterwards (only the viewer turns sound on)', async (t) => {
  const { W } = setup(t),
    y = ytPage(W, { volume: 70 });
  y.ready();
  for (let n = 0; n < 4; n++) {
    y.start();
    await y.settle();
    assert.deepEqual(y.state(), [true, 70, true], 'preview ' + n);
    y.stop();
    await y.settle();
    assert.deepEqual(y.state(), [true, 70, false], 'after preview ' + n);
  }
  assert.equal(
    y.seen.some(([muted, volume]) => !muted && volume === 0),
    false
  );
  assert.equal(y.seen.filter(([muted]) => !muted).length, 0, 'never unmuted and muted again around previews');
});
test('a YouTube player the viewer had muted stays muted after a preview', async (t) => {
  const { W } = setup(t),
    y = ytPage(W, { volume: 70 });
  y.ready();
  y.start();
  await y.settle();
  y.stop();
  await y.settle();
  y.own.muted = true;
  y.start();
  await y.settle();
  y.stop();
  await y.settle();
  assert.deepEqual(y.state(), [true, 70, false]);
  y.send('rt-embed-stop');
  await y.settle();
  assert.equal(y.own.muted, true, 'a stop without a preview changes no sound');
});
test('a YouTube preview unmuted by anything while it starts is muted again; outside a preview it is not', async (t) => {
  const { W } = setup(t),
    y = ytPage(W);
  y.ready();
  y.start();
  await y.settle();
  y.own.muted = false;
  y.changed(1);
  assert.equal(y.own.muted, true);
  y.stop();
  await y.settle();
  assert.equal(y.own.muted, true, 'left muted');
  y.own.muted = false;
  y.changed(1);
  assert.equal(y.own.muted, false, 'the viewer’s unmute stays');
});
test('a YouTube player ready only after its preview ended is paused and stays muted, unless the viewer took it', async (t) => {
  const { W } = setup(t),
    gone = ytPage(W);
  gone.start();
  gone.own.playing = true;
  gone.stop();
  gone.ready();
  await gone.settle();
  assert.deepEqual(gone.state(), [true, 100, false]);
  const back = ytPage(W);
  back.start();
  back.stop();
  back.start();
  back.ready();
  await back.settle();
  assert.deepEqual(back.state(), [true, 100, true], 'hovered again before it was ready');
  back.stop();
  await back.settle();
  assert.deepEqual(back.state(), [true, 100, false]);
  const taken = ytPage(W);
  taken.start();
  delete taken.embed.dataset.rtEmbedPreview;
  taken.embed.dataset.rtEmbedUsed = '1';
  taken.send('rt-embed-sound');
  taken.ready();
  await taken.settle();
  assert.deepEqual(taken.state(), [false, 100, true]);
  const muted = ytPage(W);
  muted.start();
  delete muted.embed.dataset.rtEmbedPreview;
  muted.embed.dataset.rtEmbedUsed = '1';
  muted.send('rt-embed-use-muted');
  muted.ready();
  await muted.settle();
  assert.deepEqual(muted.state(), [true, 100, true]);
  muted.send('rt-embed-stop');
  await muted.settle();
  assert.equal(muted.own.muted, true, 'handed over muted: the viewer’s from then on');
});
test('YouTube sound: its own unmute at its own volume, never a moment unmuted at 0, and 0 becomes audible', async (t) => {
  for (const [volume, expected] of [
    [70, 70],
    [0, 50]
  ]) {
    const { W } = setup(t),
      y = ytPage(W, { volume });
    y.ready();
    y.start();
    await y.settle();
    y.seen.length = 0;
    y.send('rt-embed-sound');
    await clockFor(W).tickAsync(60);
    assert.deepEqual(y.state(), [false, expected, true]);
    assert.equal(
      y.seen.some(([muted, v]) => !muted && v !== expected),
      false,
      JSON.stringify(y.seen)
    );
    // A preview right after: nothing is still changing its volume.
    y.start();
    await y.settle();
    await clockFor(W).tickAsync(60);
    assert.deepEqual(y.state(), [true, expected, true]);
  }
});
test('a YouTube preview runs muted at the remembered level, so its own unmute brings that level and not 100', async (t) => {
  const { W } = setup(t),
    y = ytPage(W, { volume: 100 });
  y.ready();
  y.embed.dataset.rtPreviewLevel = '0.51';
  y.start();
  await y.settle();
  assert.deepEqual(y.state(), [true, 51, true], 'muted, at the remembered level');
  assert.equal('rtPreviewLevel' in y.embed.dataset, false);
  y.player.unMute();
  assert.deepEqual(y.state(), [false, 51, true], 'YouTube’s own unmute: the remembered level');
  const plain = ytPage(W, { volume: 70 });
  plain.ready();
  plain.start();
  await plain.settle();
  assert.deepEqual(plain.state(), [true, 70, true], 'nothing remembered: its own level');
});
test('a remembered volume of 0 or out of range never reaches a YouTube player', async (t) => {
  const { W } = setup(t),
    y = ytPage(W, { volume: 70 });
  y.ready();
  y.start();
  await y.settle();
  for (const [value, expected] of [
    ['0', 70],
    ['-1', 70],
    ['1.5', 70],
    ['x', 70],
    ['0.4', 40]
  ]) {
    y.embed.dataset.rtTargetVolume = value;
    y.send('rt-embed-volume');
    await y.settle();
    assert.equal(y.own.volume, expected, value);
    assert.equal('rtTargetVolume' in y.embed.dataset, false);
  }
});
test('a muted YouTube continuation is muted by its own mute', async (t) => {
  const { W } = setup(t, { url: 'https://www.reddit.com/r/example/comments/abc12/title/' }),
    y = ytPage(W, { volume: 70 }),
    card = W.document.createElement('shreddit-post');
  card.id = 't3_abc12';
  W.document.body.append(card);
  card.append(y.embed);
  y.player.seekTo = () => {};
  y.ready();
  y.embed.dataset.rtStart = '3';
  y.embed.dataset.rtMuted = 'true';
  y.send('rt-embed-continue');
  await y.settle();
  assert.deepEqual(y.state(), [true, 70, true]);
});
test('without signed-out frames no signed-out request leaves the page, comments, blocked posts and continuations included', async (t) => {
  for (const W_ of [
    (w) => {
      w.RTPublicBrowser = { isSupported: () => false, read: () => assert.fail('read') };
    },
    () => {}
  ]) {
    const e = setup(t, { signedOut: false, before: W_, fetcher: async () => assert.fail('requested') });
    const none = (r) =>
      assert.deepEqual(
        [r.ok, r.unsupported, r.posts.length, r.hasMore, r.after],
        [true, true, 0, false, null]
      );
    none(await e.send({ action: 'profile', kind: 'comment', username: 'Example', stream: 'public' }));
    e.W.document.body.innerHTML =
      '<aside id="right-sidebar-container"><faceplate-tracker source="profile" noun="unblock_user"></faceplate-tracker></aside>';
    none(await e.send({ action: 'profile', username: 'Example' }));
    assert.equal(
      (await e.send({ action: 'profile', kind: 'comment', username: 'Other', stream: 'public' })).ok,
      false,
      'an invalid request is still refused as one'
    );
    assert.equal(e.calls.length, 0);
  }
  const signedIn = setup(t, { signedOut: false, fetcher: async () => nativeResponse(nativeCommentHtml()) });
  assert.equal(
    (await signedIn.send({ action: 'profile', kind: 'comment', username: 'Example' })).posts.length,
    1,
    'signed-in search is untouched'
  );
});
test('a cookie-free search that fails as a network error is read in the signed-out frame, as a 403 is; other failures are not', async (t) => {
  const net = () => {
    throw new TypeError('NetworkError when attempting to fetch resource.');
  };
  const e = setup(t, { fetcher: async () => net() }),
    reads = publicBrowserMock(e, () => nativeCommentHtml());
  const r = await e.send({ action: 'profile', kind: 'comment', username: 'Example', stream: 'public' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.posts.length, 1);
  const refused = setup(t, { fetcher: async () => net() });
  const bad = await refused.send({
    action: 'profile',
    kind: 'comment',
    username: 'Example',
    stream: 'public'
  });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /HTTP 403/);
  assert.doesNotMatch(bad.error, /NetworkError/);
  const signedIn = setup(t, { fetcher: async () => net() });
  publicBrowserMock(signedIn, () => assert.fail('signed-in search never uses the frame'));
  assert.equal((await signedIn.send({ action: 'profile', kind: 'comment', username: 'Example' })).ok, false);
  const other = setup(t, {
    fetcher: async () => {
      throw Error('other');
    }
  });
  publicBrowserMock(other, () => assert.fail('not a network error'));
  assert.equal(
    (await other.send({ action: 'profile', kind: 'comment', username: 'Example', stream: 'public' })).ok,
    false
  );
});
test('a remembered mute reaches a YouTube player as its own mute', async (t) => {
  const { W } = setup(t),
    y = ytPage(W, { volume: 70 });
  y.ready();
  y.start();
  await y.settle();
  y.send('rt-embed-sound');
  await y.settle();
  y.embed.dataset.rtTargetVolume = '0.4';
  y.embed.dataset.rtTargetMuted = 'true';
  y.send('rt-embed-volume');
  await y.settle();
  assert.deepEqual(y.state().slice(0, 2), [true, 40]);
  y.embed.dataset.rtTargetVolume = '0';
  y.embed.dataset.rtTargetMuted = 'false';
  y.send('rt-embed-volume');
  await y.settle();
  assert.deepEqual(y.state().slice(0, 2), [true, 40]);
  assert.equal('rtTargetMuted' in y.embed.dataset, false);
});
test('a YouTube player’s reported level is the viewer’s unless we asked for it, it is a preview’s, or it did not change', async (t) => {
  const { W } = setup(t),
    y = ytPage(W, { volume: 70 }),
    frame = W.document.createElement('iframe'),
    told = [];
  W.document.body.append(frame);
  y.player.getIframe = () => frame;
  y.embed.addEventListener('rt-embed-level', () => {
    told.push(y.embed.dataset.rtLevel);
    delete y.embed.dataset.rtLevel;
  });
  const now = W.performance.now;
  let shift = 0;
  W.performance.now = () => now.call(W.performance) + shift;
  const say = (
    info,
    { origin = 'https://www.youtube.com', source = frame.contentWindow, event = 'infoDelivery' } = {}
  ) =>
    W.dispatchEvent(new W.MessageEvent('message', { data: JSON.stringify({ event, info }), origin, source }));
  const got = () => told.splice(0).map((x) => JSON.parse(x));
  y.ready();
  y.start();
  await y.settle();
  say({ volume: 70, muted: true }, { event: 'initialDelivery' });
  assert.deepEqual(got(), [], 'the first report is only where it starts');
  shift += 5000;
  say({ volume: 60, muted: false });
  assert.deepEqual(got(), [], 'in a preview');
  y.stop();
  await y.settle();
  say({ muted: false });
  assert.deepEqual(got(), [], 'just after ours');
  shift += 1500;
  say({ volume: 60, muted: true });
  say({ volume: 60, muted: false });
  shift += 5000;
  got();
  say({ volume: 60, muted: false });
  assert.deepEqual(got(), [], 'unchanged');
  say({ currentTime: 4 });
  assert.deepEqual(got(), []);
  say({ volume: 35 });
  assert.deepEqual(got(), [{ volume: 0.35, muted: false }]);
  say({ muted: true });
  assert.deepEqual(got(), [{ volume: 0.35, muted: true }]);
  for (const other of [{ origin: 'https://evil.example' }, { source: W }])
    say({ volume: 10, muted: false }, other);
  W.dispatchEvent(
    new W.MessageEvent('message', {
      data: '{"volume":',
      origin: 'https://www.youtube.com',
      source: frame.contentWindow
    })
  );
  assert.deepEqual(got(), []);
  y.embed.dataset.rtTargetVolume = '0.8';
  y.send('rt-embed-volume');
  await y.settle();
  shift += 1500;
  say({ volume: 80 });
  assert.deepEqual(got(), [], 'ours, reported late');
  shift += 100;
  say({ volume: 55 });
  assert.deepEqual(got(), [{ volume: 0.55, muted: true }], 'not what we asked');
  y.embed.dataset.rtTargetVolume = '0.8';
  y.send('rt-embed-volume');
  await y.settle();
  shift += 1500;
  say({ volume: 80 });
  assert.deepEqual(got(), []);
  say({ muted: false });
  assert.deepEqual(
    got(),
    [{ volume: 0.8, muted: false }],
    'the viewer’s unmute, while only a volume was ours'
  );
});
test('a YouTube player’s first report, and one that crosses a command of ours, are not the viewer’s', async (t) => {
  const { W } = setup(t),
    y = ytPage(W, { volume: 70 }),
    frame = W.document.createElement('iframe'),
    told = [];
  W.document.body.append(frame);
  y.player.getIframe = () => frame;
  y.embed.addEventListener('rt-embed-level', () => told.push(y.embed.dataset.rtLevel));
  const say = (info) =>
    W.dispatchEvent(
      new W.MessageEvent('message', {
        data: JSON.stringify({ event: 'infoDelivery', info }),
        origin: 'https://www.youtube.com',
        source: frame.contentWindow
      })
    );
  y.lite.classList.add('lyt-activated');
  y.ready();
  y.embed.dispatchEvent(new W.MouseEvent('click', { bubbles: true, composed: true }));
  await clockFor(W).tickAsync(5);
  await y.settle();
  say({ volume: 70, muted: false });
  assert.deepEqual(told, []);
  y.embed.dataset.rtTargetVolume = '0.4';
  y.send('rt-embed-volume');
  await y.settle();
  say({ volume: 65 });
  assert.deepEqual(told, [], 'on its way to what we asked');
});
test('Reddit’s requests are wrapped only while a stream quality is chosen', async (t) => {
  const native = (W) => {
      W.__native = W.fetch;
      W.__open = W.XMLHttpRequest.prototype.open;
    },
    text = Object.getOwnPropertyDescriptor;
  const plain = setup(t, {
    before: (W) => {
      W.__open = W.XMLHttpRequest.prototype.open;
      W.__text = text(W.XMLHttpRequest.prototype, 'responseText').get;
    }
  }).W;
  assert.equal(plain.fetch.name === '' || !/streamManifestUrl/.test(String(plain.fetch)), true);
  assert.equal(/streamManifestUrl/.test(String(plain.fetch)), false, 'fetch is Reddit’s own');
  assert.equal(plain.XMLHttpRequest.prototype.open, plain.__open);
  assert.equal(text(plain.XMLHttpRequest.prototype, 'responseText').get, plain.__text);
  for (const mirror of ['{"streamQuality":"auto"}', 'not json', 'null', '[]', '{"streamQuality":"4k"}'])
    assert.equal(
      /streamManifestUrl/.test(
        String(setup(t, { before: (W) => W.localStorage.setItem('rt-boot-cfg-v1', mirror) }).W.fetch)
      ),
      false,
      mirror
    );
  for (const q of ['max', 'saver'])
    assert.equal(
      /streamManifestUrl/.test(
        String(
          setup(t, {
            before: (W) => W.localStorage.setItem('rt-boot-cfg-v1', JSON.stringify({ streamQuality: q }))
          }).W.fetch
        )
      ),
      true,
      q + ' known from the start'
    );
  plain.document.documentElement.setAttribute('data-rt-stream-quality', 'max');
  await new Promise((r) => setImmediate(r));
  const wrapped = plain.fetch;
  assert.equal(/streamManifestUrl/.test(String(wrapped)), true, 'chosen while the page is open');
  plain.document.documentElement.setAttribute('data-rt-stream-quality', 'saver');
  await new Promise((r) => setImmediate(r));
  assert.equal(plain.fetch, wrapped, 'wrapped once');
});
test('the detail YouTube player starts a saved continuation with sound', async (t) => {
  const { W } = setup(t, { url: 'https://www.reddit.com/r/example/comments/abc12/title/' });
  const card = W.document.createElement('shreddit-post');
  card.id = 't3_abc12';
  W.document.body.append(card);
  const embed = W.document.createElement('shreddit-embed');
  embed.setAttribute('providername', 'YouTube');
  card.append(embed);
  const lite = W.document.createElement('lite-youtube');
  embed.liteYoutubeElement = lite;
  const calls = [],
    player = {
      seekTo(time) {
        calls.push(time);
      },
      getVolume: () => 50,
      setVolume() {},
      unMute() {
        calls.push('sound');
      },
      playVideo() {
        calls.push('play');
      }
    };
  lite.activate = () => lite.classList.add('lyt-activated');
  lite.getYTPlayer = async () => player;
  embed.dataset.rtStart = '12';
  embed.dataset.rtMuted = 'false';
  assert.equal(
    embed.dispatchEvent(new W.Event('rt-embed-continue', { bubbles: true, cancelable: true })),
    false
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [12, 'sound', 'play']);
});
test('video preload only asks the current post detail player to load metadata', (t) => {
  const { W, calls } = setup(t, { url: 'https://www.reddit.com/r/example/comments/abc12/title/' });
  const players = [];
  for (const [type, id] of [
    ['in_feed_player', 'abc12'],
    ['post_detail_screen', 'other'],
    ['post_detail_screen', 'abc12']
  ]) {
    const player = W.document.createElement('shreddit-player');
    player.setAttribute('player-type', type);
    player.setAttribute('post-id', 't3_' + id);
    player.load = async (mode) => players.push([type, id, mode]);
    W.document.body.append(player);
    player.dispatchEvent(new W.Event('rt-prepare-detail-video', { bubbles: true }));
  }
  assert.deepEqual(players, [['post_detail_screen', 'abc12', 'metadata']]);
  assert.equal(calls.length, 0);
});
test('Media viewer calls only the native Media continuation and shares an in-flight load', async (t) => {
  const { W, calls } = setup(t, { url: 'https://www.reddit.com/search/?q=cat&type=media' });
  const d = W.document,
    main = d.body.appendChild(d.createElement('main'));
  main.innerHTML =
    '<search-media-feed></search-media-feed><faceplate-loader></faceplate-loader><faceplate-partial loading="lazy" src="/svc/shreddit/search/?type=media&amp;cursor=next"></faceplate-partial>';
  const partial = main.lastElementChild;
  let loads = 0,
    release;
  partial.loadContent = () => {
    loads++;
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const request = () =>
    partial.dispatchEvent(new W.Event('rt-load-media-page', { bubbles: true, cancelable: true }));
  assert.equal(request(), true);
  d.documentElement.setAttribute('data-rt-vs-viewer', '');
  assert.equal(request(), false);
  assert.equal(request(), false);
  await Promise.resolve();
  assert.equal(loads, 1);
  release();
  await new Promise((resolve) => setImmediate(resolve));
  partial.setAttribute('src', 'https://example.test/svc/shreddit/search/?type=media&cursor=next');
  assert.equal(request(), true);
  assert.equal(calls.length, 0, 'pagination stays with the native loader');
});
test('comment preview asks Reddit to prepare only media in open threads of the current post', (t) => {
  const { W } = setup(t, { url: 'https://www.reddit.com/r/example/comments/abc12/title/' });
  const loads = [];
  for (const [postid, open] of [
    ['t3_abc12', false],
    ['t3_other', true],
    ['t3_abc12', true]
  ]) {
    const comment = W.document.createElement('shreddit-comment');
    comment.setAttribute('postid', postid);
    const details = comment.appendChild(W.document.createElement('details'));
    details.open = open;
    const player = details.appendChild(W.document.createElement('shreddit-player'));
    W.document.body.append(comment);
    player.attachShadow({ mode: 'open' }).append(W.document.createElement('video'));
    player.load = async (mode) => loads.push(mode);
    player.dispatchEvent(new W.Event('rt-prepare-feed-preview', { bubbles: true }));
  }
  assert.deepEqual(loads, ['metadata']);
});
test('the current detail media can take over native viewport pause and restores the instance on cleanup', (t) => {
  const { W } = setup(t, { url: 'https://www.reddit.com/r/example/comments/abc12/title/' });
  const d = W.document,
    post = d.createElement('shreddit-post');
  post.id = 't3_abc12';
  d.body.append(post);
  const video = post.appendChild(d.createElement('shreddit-player')),
    embed = post.appendChild(d.createElement('shreddit-embed'));
  video.setAttribute('post-id', 't3_abc12');
  video.setAttribute('player-type', 'post_detail_screen');
  video.playOutOfViewport = false;
  let pauses = 0;
  embed.pausePlayback = () => pauses++;
  const action = (node, type) => node.dispatchEvent(new W.Event(type, { bubbles: true, cancelable: true }));
  for (const node of [video, embed]) assert.equal(action(node, 'rt-manage-media-viewport'), false);
  assert.equal(video.playOutOfViewport, true);
  embed.pausePlayback();
  assert.equal(pauses, 0);
  for (const node of [video, embed]) action(node, 'rt-restore-media-viewport');
  assert.equal(video.playOutOfViewport, false);
  embed.pausePlayback();
  assert.equal(pauses, 1);
  video.setAttribute('player-type', 'in_feed_player');
  assert.equal(action(video, 'rt-manage-media-viewport'), true);
  assert.equal(video.playOutOfViewport, false);
});
test('raw feed embeds keep native observer by default and limit to viewport edge only when embed override is active', (t) => {
  const { W } = setup(t, {
    intersection: true,
    url: 'https://www.reddit.com/r/videos/',
    before: (win) => {
      win.customElements.define(
        'shreddit-embed',
        class extends win.HTMLElement {
          loadObserverIntersectionCallback = () => {};
          setupLoadObserver() {
            this.loadObserver = new win.IntersectionObserver(this.loadObserverIntersectionCallback, {
              rootMargin: '200px'
            });
            this.loadObserver.observe(this);
          }
        }
      );
    }
  });
  const post = W.document.createElement('shreddit-post');
  post.id = 't3_abc12';
  W.document.body.append(post);
  const add = (provider) => {
    const embed = post.appendChild(W.document.createElement('shreddit-embed'));
    embed.setAttribute('providername', provider);
    embed.setupLoadObserver();
    return embed;
  };
  assert.equal(
    add('RedGIFs').loadObserver.options.rootMargin,
    '200px',
    'passive default keeps native observer'
  );
  W.document.documentElement.setAttribute('data-rt-embed-override', '');
  assert.equal(add('RedGIFs').loadObserver.options.rootMargin, '0px');
  assert.equal(add('YouTube').loadObserver.options.rootMargin, '200px');
  W.history.pushState(null, '', '/r/videos/comments/abc12/title/');
  assert.equal(add('RedGIFs').loadObserver.options.rootMargin, '200px');
});
test('the remembered volume sets the level only: never a change of mute, never 0, and Reddit keeps its own sound choice', (t) => {
  const { W } = setup(t, { url: 'https://www.reddit.com/r/videos/' });
  W.localStorage.setItem(
    '@reddit/shreddit-player-media-volume',
    JSON.stringify({ volume: 0.5, muted: true })
  );
  const player = W.document.createElement('shreddit-player');
  const video = player.attachShadow({ mode: 'open' }).appendChild(W.document.createElement('video'));
  // Reddit's setVolume also unmutes; it must not be used for this.
  const levels = [];
  player.volumeController = {
    setVolume(v) {
      levels.push(v);
      video.muted = !v;
    }
  };
  const sync = { _suppressVolumeSync: false };
  player.mediaSyncController = sync;
  W.document.body.append(player);
  video.muted = true;
  player.dataset.rtTargetVolume = '0.36';
  player.dispatchEvent(new W.Event('rt-video-volume', { bubbles: true }));
  assert.equal(video.volume, 0.36);
  assert.equal(video.muted, true, 'an idle muted player stays muted');
  assert.deepEqual(levels, [], 'not through Reddit’s setVolume');
  assert.equal(sync._suppressVolumeSync, true, 'out of Reddit’s volume sync');
  assert.deepEqual(
    JSON.parse(W.localStorage.getItem('@reddit/shreddit-player-media-volume')),
    { volume: 0.36, muted: true },
    'Reddit’s level follows; its mute choice stays'
  );
  assert.equal(player.dataset.rtTargetVolume, undefined);
  player.dataset.rtTargetVolume = '0';
  player.dispatchEvent(new W.Event('rt-video-volume', { bubbles: true }));
  assert.equal(video.volume, 0.36, '0 is never set: silence is a mute');
});
test('floating mini-player docks detail video with placeholder slot, restores on exit, and dismisses cleanly', (t) => {
  const { W } = setup(t, { url: 'https://www.reddit.com/r/videos/comments/abc12/title/' });
  const d = W.document,
    post = d.createElement('shreddit-post');
  post.id = 't3_abc12';
  d.body.append(post);
  const player = post.appendChild(d.createElement('shreddit-player'));
  player.setAttribute('player-type', 'post_detail_screen');
  player.setAttribute('post-id', 't3_abc12');
  const video = player.attachShadow({ mode: 'open' }).appendChild(d.createElement('video'));
  let paused = false;
  Object.defineProperty(video, 'paused', { get: () => paused });
  video.pause = () => {
    paused = true;
  };
  player.getBoundingClientRect = () => ({ left: 0, top: -400, width: 640, height: 360 });
  const reparent = [];
  player.mediaFbpController = {
    beginDomReparent() {
      reparent.push('begin');
    },
    endDomReparent() {
      reparent.push('end');
    }
  };
  assert.equal(
    player.dispatchEvent(new W.Event('rt-mini-enter', { bubbles: true, cancelable: true })),
    false
  );
  const dock = d.querySelector('[data-rt-mini-dock]'),
    slot = d.querySelector('[data-rt-mini-slot]');
  assert.ok(dock && slot);
  assert.equal(player.parentElement, dock);
  assert.equal(slot.style.height, '360px');
  assert.deepEqual(reparent, ['begin']);
  d.dispatchEvent(new W.Event('rt-mini-exit'));
  assert.equal(d.querySelector('[data-rt-mini-dock]'), null);
  assert.equal(player.parentElement, post);
  assert.deepEqual(reparent, ['begin', 'end']);
  // Re-enter and dismiss via close button
  let dismissed = 0;
  player.addEventListener('rt-mini-dismissed', () => dismissed++);
  assert.equal(
    player.dispatchEvent(new W.Event('rt-mini-enter', { bubbles: true, cancelable: true })),
    false
  );
  d.querySelector('[data-rt-mini-close]').click();
  assert.equal(dismissed, 1);
  assert.equal(video.paused, true);
  assert.equal(player.parentElement, post);
});
test('stream quality filters v.redd.it HLS and DASH manifests only when html[data-rt-stream-quality] is max or saver', async (t) => {
  const hls =
    '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="HLS_AUDIO.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=426x240,AUDIO="a"\nHLS_240.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480,AUDIO="a"\nHLS_480.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080,AUDIO="a"\nHLS_1080.m3u8\n';
  const dash =
    '<MPD><Period><AdaptationSet contentType="video"><Representation id="1" height="240" bandwidth="400000"></Representation><Representation id="2" height="480" bandwidth="1000000"></Representation><Representation id="3" height="1080" bandwidth="4000000"></Representation></AdaptationSet><AdaptationSet contentType="audio"><Representation id="a1" bandwidth="128000"></Representation></AdaptationSet></Period></MPD>';
  const { W } = setup(t, {
    fetcher: async (url) => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      url: String(url),
      headers: new Headers(),
      text: async () => (String(url).endsWith('.m3u8') ? hls : dash)
    })
  });
  const hlsUrl = 'https://v.redd.it/abc123/HLSPlaylist.m3u8',
    dashUrl = 'https://v.redd.it/abc123/DASHPlaylist.mpd';
  // Passive default ('auto'): untouched
  assert.equal(await (await W.fetch(hlsUrl)).text(), hls);
  // Max quality
  W.document.documentElement.setAttribute('data-rt-stream-quality', 'max');
  await new Promise((r) => setImmediate(r));
  const hlsMaxRes = await W.fetch(hlsUrl);
  assert.equal(hlsMaxRes.url, hlsUrl, 'preserves response.url for relative HLS segment resolution');
  const hlsMax = await hlsMaxRes.text();
  assert.match(hlsMax, /HLS_1080\.m3u8/);
  assert.doesNotMatch(hlsMax, /HLS_240\.m3u8/);
  assert.match(hlsMax, /HLS_AUDIO\.m3u8/);
  const dashMaxRes = await W.fetch(dashUrl);
  assert.equal(dashMaxRes.url, dashUrl, 'preserves response.url for relative DASH segment resolution');
  const dashMax = await dashMaxRes.text();
  assert.match(dashMax, /height="1080"/);
  assert.doesNotMatch(dashMax, /height="240"/);
  assert.match(dashMax, /id="a1"/);
  // Data saver (<=480p)
  W.document.documentElement.setAttribute('data-rt-stream-quality', 'saver');
  const hlsSaverRes = await W.fetch(hlsUrl);
  assert.equal(hlsSaverRes.url, hlsUrl);
  const hlsSaver = await hlsSaverRes.text();
  assert.match(hlsSaver, /HLS_240\.m3u8/);
  assert.match(hlsSaver, /HLS_480\.m3u8/);
  assert.doesNotMatch(hlsSaver, /HLS_1080\.m3u8/);
  const dashSaverRes = await W.fetch(dashUrl);
  assert.equal(dashSaverRes.url, dashUrl);
  const dashSaver = await dashSaverRes.text();
  assert.match(dashSaver, /height="480"/);
  assert.doesNotMatch(dashSaver, /height="1080"/);
  assert.match(dashSaver, /id="a1"/);
});
test('archive comment bootstrap uses only current shell descriptors and rejects late route changes', async (t) => {
  const e = setup(t, { url: 'https://www.reddit.com/r/example/comments/abc12/title/' }),
    w = e.W;
  w.document.body.innerHTML =
    '<div data-rt-ui="archive-subreddit" data-rt-subreddit="example"></div><faceplate-loader name="PdpStandardClientAssets_fixture" src="concat:chunkA,chunkB" data-prefix="en-US/"></faceplate-loader>';
  let finish;
  const calls = [];
  w.SML = {
    load: (chunks, prefix) => {
      calls.push([Array.from(chunks), prefix]);
      return new Promise((resolve) => (finish = resolve));
    }
  };
  const pending = e.send({ action: 'load-archive-comment-modules', postId: 'abc12' });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, [[['chunkA', 'chunkB'], 'en-US/']]);
  assert.equal(e.calls.length, 0);
  w.history.pushState({}, '', '/r/example/comments/other/title/');
  finish();
  assert.match((await pending).error, /Page changed/);
});
test('archive comment bootstrap reports missing native components and allows retry', async (t) => {
  const e = setup(t, { url: 'https://www.reddit.com/r/example/comments/abc12/title/' }),
    w = e.W;
  w.document.body.innerHTML = '<div data-rt-ui="archive-subreddit" data-rt-subreddit="example"></div>';
  assert.match(
    (await e.send({ action: 'load-archive-comment-modules', postId: 'abc12' })).error,
    /unavailable/
  );
  for (const name of [
    'shreddit-comment',
    'shreddit-comment-action-row',
    'shreddit-comment-share-button',
    'faceplate-progress'
  ])
    w.customElements.define(name, class extends w.HTMLElement {});
  assert.equal((await e.send({ action: 'load-archive-comment-modules', postId: 'abc12' })).loaded, true);
  assert.equal(e.calls.length, 0);
});
test("archive comment bootstrap times out when Reddit's loader hangs", async (t) => {
  const e = setup(t, { url: 'https://www.reddit.com/r/example/comments/abc12/title/' }),
    w = e.W;
  w.document.body.innerHTML =
    '<div data-rt-ui="archive-subreddit" data-rt-subreddit="example"></div><faceplate-loader name="PdpStandardClientAssets_fixture" src="concat:chunkA" data-prefix="en-US/"></faceplate-loader>';
  w.SML = { load: () => new Promise(() => {}) };
  const timer = w.setTimeout.bind(w);
  w.setTimeout = (fn, ms, ...args) => timer(fn, ms === 10000 ? 10 : ms, ...args);
  const sent = e.send({ action: 'load-archive-comment-modules', postId: 'abc12' });
  await clockFor(w).tickAsync(10);
  assert.match((await sent).error, /timed out/);
  assert.equal(e.calls.length, 0);
});
test('archive comment bootstrap loads the matching comment partial descriptor only', async (t) => {
  const e = setup(t, {
      url: 'https://www.reddit.com/r/example/comments/abc12/title/',
      fetcher: async () =>
        nativeResponse(
          '<faceplate-loader name="Comment$1_fixture" src="concat:chunkA,chunkB" data-prefix="en-US/"></faceplate-loader><faceplate-loader name="Other_fixture" src="concat:ignored" data-prefix="en-US/"></faceplate-loader>'
        )
    }),
    w = e.W;
  w.document.body.innerHTML =
    '<div data-rt-ui="archive-subreddit" data-rt-subreddit="example"><shreddit-comment id="t1_com123" data-rt-ui="archive-thread-comment" thingid="t1_com123" postid="t3_abc12"></shreddit-comment></div>';
  const calls = [];
  w.SML = {
    load: async (chunks, prefix) => {
      calls.push([Array.from(chunks), prefix]);
      for (const name of [
        'shreddit-comment',
        'shreddit-comment-action-row',
        'shreddit-comment-share-button',
        'faceplate-progress'
      ])
        w.customElements.define(name, class extends w.HTMLElement {});
    }
  };
  assert.equal((await e.send({ action: 'load-archive-comment-modules', postId: 'abc12' })).loaded, true);
  assert.deepEqual(calls, [[['chunkA', 'chunkB'], 'en-US/']]);
  const [url, options] = e.calls[0];
  assert.equal(new URL(url).pathname, '/svc/shreddit/comment/t1_com123');
  assert.equal(new URL(url).search, '?depth=0&subredditName=example');
  assert.equal(options.headers.Accept, 'text/vnd.reddit.partial+html');
  assert.equal(options.redirect, 'error');
});
test('archive comment bootstrap refuses mismatched records and invalid descriptors', async (t) => {
  const e = setup(t, {
      url: 'https://www.reddit.com/r/example/comments/abc12/title/',
      fetcher: async () =>
        nativeResponse(
          '<faceplate-loader name="Comment$1_fixture" src="concat:bad/path" data-prefix="en-US/"></faceplate-loader>'
        )
    }),
    w = e.W;
  w.document.body.innerHTML =
    '<div data-rt-ui="archive-subreddit" data-rt-subreddit="example"><shreddit-comment id="t1_com123" data-rt-ui="archive-thread-comment" thingid="t1_com123" postid="t3_other"></shreddit-comment></div>';
  w.SML = { load: () => assert.fail('invalid loader') };
  assert.match(
    (await e.send({ action: 'load-archive-comment-modules', postId: 'abc12' })).error,
    /unavailable/
  );
  assert.equal(e.calls.length, 0);
  w.document.querySelector('shreddit-comment').setAttribute('postid', 't3_abc12');
  assert.match(
    (await e.send({ action: 'load-archive-comment-modules', postId: 'abc12' })).error,
    /unavailable/
  );
  assert.equal(e.calls.length, 1);
});
test('cancelling archive comment bootstrap aborts its partial fetch', async (t) => {
  let fetchSignal;
  const e = setup(t, {
      url: 'https://www.reddit.com/r/example/comments/abc12/title/',
      fetcher: async (_url, options) => {
        fetchSignal = options.signal;
        return new Promise((_, reject) =>
          fetchSignal.addEventListener('abort', () => reject(Error('aborted')), { once: true })
        );
      }
    }),
    w = e.W;
  w.document.body.innerHTML =
    '<div data-rt-ui="archive-subreddit" data-rt-subreddit="example"><shreddit-comment id="t1_com123" data-rt-ui="archive-thread-comment" thingid="t1_com123" postid="t3_abc12"></shreddit-comment></div>';
  w.SML = { load: () => assert.fail('cancelled before loading') };
  const result = new Promise((resolve) =>
    w.document.addEventListener('rt-post-response', (event) => resolve(JSON.parse(event.detail)), {
      once: true
    })
  );
  w.document.dispatchEvent(
    new w.CustomEvent('rt-post-request', {
      detail: JSON.stringify({
        channel: 'test',
        id: 'cancel-me',
        action: 'load-archive-comment-modules',
        postId: 'abc12'
      })
    })
  );
  await new Promise((r) => setImmediate(r));
  w.document.dispatchEvent(
    new w.CustomEvent('rt-post-request', {
      detail: JSON.stringify({ channel: 'test', id: 'cancel-me', action: 'cancel' })
    })
  );
  assert.match((await result).error, /cancelled/);
  assert.equal(fetchSignal.aborted, true);
});
test('Reddit reads use a fixed same-origin GET and return only compact public posts', async (t) => {
  const e = setup(t),
    r = await e.send({ action: 'profile', username: 'Example' });
  assert.equal(r.ok, true);
  assert.equal(r.posts[0].id, 'abc12');
  const [url, options] = e.calls[0];
  assert.equal(new URL(url).pathname, '/svc/shreddit/search/');
  assert.equal(new URL(url).searchParams.get('type'), 'posts');
  assert.equal(new URL(url).searchParams.get('q'), 'author:"Example"');
  assert.equal(options.credentials, 'include');
  assert.equal(options.method, 'GET');
  assert.equal(r.cookie, undefined);
  assert.equal(r.posts[0].body, '');
  assert.equal(r.posts[0].status, 'unknown');
});
function virtualFeed(t, { owned = true } = {}) {
  const { W, calls } = setup(t, { intersection: true });
  if (owned) W.document.documentElement.setAttribute('data-rt-profile-discovery', '');
  W.document.body.innerHTML = `<main><shreddit-feed${owned ? ' data-rt-loading-owner="extension"' : ''}></shreddit-feed></main>`;
  const feed = W.document.querySelector('shreddit-feed'),
    frames = [],
    nativeCalls = [];
  W.requestAnimationFrame = (callback) => {
    frames.push(callback);
    return frames.length;
  };
  const observers = W.__observers;
  const intersect = (targets) => {
    for (const o of observers)
      o.callback(
        targets.filter((t) => o.targets.has(t)).map((target) => ({ target, isIntersecting: true })),
        o
      );
  };
  Object.defineProperty(W, 'innerHeight', { value: 600, configurable: true });
  W.scrollBy = () => {};
  const controller = {
    host: feed,
    topStack: [],
    topPadding: 0,
    _virtualizeTop(distance) {
      nativeCalls.push(distance);
    }
  };
  feed.virtualization = controller;
  const at = (element, top, height) => {
    element.getBoundingClientRect = () => ({ top, bottom: top + height, height });
    return element;
  };
  const card = (name, top, height) => {
    const node = W.document.createElement('article');
    node.id = name;
    return at(node, top, height);
  };
  const held = (name, top, height) => {
    const placeholder = at(W.document.createElement('div'), top, height);
    placeholder.className = 'virtualized-placeholder';
    const node = card(name, top, height);
    feed.append(placeholder);
    return { node, placeholder, height };
  };
  const run = () => {
    while (frames.length) frames.shift()();
  };
  const idle = () => clockFor(W).tickAsync(W.__rtFeedIdleMs * 2 + 20);
  W.__rtFeedIdleMs = 30;
  return { W, calls, feed, controller, nativeCalls, at, card, held, run, observers, intersect, idle };
}
test('owned profile feeds restore any placeholder near the viewport, whatever its stack order', async (t) => {
  const { W, feed, controller, held, card, run, idle } = virtualFeed(t);
  // Discovery reordered the feed: the entry nearest the viewport is buried
  // under entries for placeholders far above, which stopped Reddit's own pop loop.
  const near = held('near', -300, 500),
    far = held('far', -9000, 400),
    beyond = held('beyond', -8000, 400);
  const dup = held('dup', 100, 200);
  feed.append(dup.node); // card already back in the feed
  const detachedPlaceholder = W.document.createElement('div');
  const detached = { node: card('detached', 0, 100), placeholder: detachedPlaceholder, height: 100 };
  controller.topStack.push(near, detached, dup, far, beyond);
  W.document.dispatchEvent(new W.Event('scroll'));
  run();
  await idle();
  run();
  assert.equal(near.node.parentElement, feed, 'the visible card returns to its own position');
  assert.equal(near.placeholder.isConnected, false);
  assert.equal(dup.placeholder.isConnected, false, 'a duplicate placeholder is dropped, its card stays');
  assert.equal(feed.querySelectorAll('#dup').length, 1);
  assert.deepEqual(
    controller.topStack.map((entry) => entry.node.id),
    ['far', 'beyond'],
    'far entries and nothing stale remain'
  );
  assert.equal(controller.topPadding, 800);
});
test("owned feeds virtualize only cards far above the viewport, in Reddit's entry shape", async (t) => {
  const { W, feed, controller, nativeCalls, card, run } = virtualFeed(t);
  const old = card('old', -4000, 500),
    recent = card('recent', -900, 400),
    visible = card('visible', 0, 500),
    loader = card('loader', -5000, 50);
  loader.dataset.rtUi = 'profile-loading';
  feed.append(loader, old, recent, visible);
  await new Promise((resolve) => setTimeout(resolve, 0));
  run();
  for (const held of controller.topStack)
    held.placeholder.getBoundingClientRect = () => ({ top: -4000, bottom: -3500, height: held.height }); // a real placeholder sits where its card was
  controller._virtualizeTop(5000);
  assert.deepEqual(nativeCalls, [], 'native virtualization is replaced while discovery owns the feed');
  run();
  assert.equal(old.isConnected, false);
  assert.equal(controller.topStack.length, 1);
  const [entry] = controller.topStack;
  assert.equal(entry.node, old);
  assert.equal(entry.height, 500);
  assert.equal(entry.placeholder.className, 'virtualized-placeholder');
  assert.equal(entry.placeholder.style.height, '500px');
  assert.ok(
    recent.isConnected && visible.isConnected && loader.isConnected,
    'nearby cards and extension UI stay mounted'
  );
});
test('ordinary feeds keep native virtualization, and releasing a feed restores what it holds', async (t) => {
  const plain = virtualFeed(t, { owned: false });
  plain.held('x', -200, 100);
  plain.controller.topStack.push({
    node: plain.card('x', 0, 1),
    placeholder: plain.feed.firstElementChild,
    height: 100
  });
  plain.W.document.dispatchEvent(new plain.W.Event('scroll'));
  plain.run();
  assert.equal(
    plain.feed.firstElementChild.className,
    'virtualized-placeholder',
    'an ordinary feed is untouched'
  );
  assert.equal(plain.calls.length, 0);
  const { W, feed, controller, nativeCalls, held, run, idle } = virtualFeed(t);
  const entry = held('kept', -9000, 300);
  controller.topStack.push(entry);
  W.document.dispatchEvent(new W.Event('scroll'));
  run();
  await idle();
  run();
  assert.equal(entry.placeholder.isConnected, true);
  W.document.documentElement.removeAttribute('data-rt-profile-discovery');
  controller._virtualizeTop(-50);
  assert.equal(entry.node.parentElement, feed, 'held cards return before Reddit resumes');
  assert.equal(controller.topStack.length, 0);
  assert.equal(controller.topPadding, 0);
  assert.deepEqual(nativeCalls, [-50]);
});
test('a feed sync measures first, then writes, and does not wake itself', async (t) => {
  const { W, feed, controller, card, at, run } = virtualFeed(t);
  let frames = 0;
  const log = [],
    raf = W.requestAnimationFrame;
  W.requestAnimationFrame = (callback) => {
    frames++;
    return raf(callback);
  };
  const tall = (name, top, height) => {
    const node = card(name, top, height),
      measure = node.getBoundingClientRect;
    node.getBoundingClientRect = () => {
      log.push('read');
      return measure();
    };
    return node;
  };
  const old = tall('old', -4000, 500),
    older = tall('older', -4600, 500),
    visible = tall('visible', 0, 500);
  feed.append(old, older, visible);
  const replace = feed.replaceChild.bind(feed);
  feed.replaceChild = (placeholder, node) => {
    log.push('write');
    return replace(placeholder, node);
  };
  await new Promise((resolve) => setTimeout(resolve, 0));
  run();
  assert.equal(controller.topStack.length, 2, 'both far cards were virtualized');
  // Every measurement of the pass precedes every change, apart from the one that keeps the reader in place.
  assert.match(log.join(), /^(read,)+write,write(,read)?$/);
  frames = 0;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(frames, 0, 'its own changes schedule no further pass');
  at(visible, 0, 500);
  feed.append(tall('later', 600, 300));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(frames > 0, true, 'a change by someone else still does');
});
function nativePostHtml({
  id = 'abc12',
  author = 'Example',
  crosspost = false,
  embedded = '',
  next = '/svc/shreddit/search/?q=author%3A%22Example%22&type=posts&sort=new&cursor=opaque_post_cursor'
} = {}) {
  const context = JSON.stringify({
    post: { id: 't3_' + id, title: 'Public', nsfw: false, spoiler: false },
    profile: { name: author },
    subreddit: { name: 'example' }
  });
  const tracker = `<search-telemetry-tracker data-faceplate-tracking-context='${context}'><a data-testid="post-title" href="/r/example/comments/${id}/public/">Public</a></search-telemetry-tracker>`;
  return (
    `<search-telemetry-tracker view-events="search/view/post" data-faceplate-tracking-context='${crosspost ? JSON.stringify({ post: { id: 't3_' + id, title: 'Public' }, subreddit: { name: 'example' } }) : context}'><div data-testid="${crosspost ? 'search-crosspost-unit' : 'search-post-unit'}">${tracker}<faceplate-timeago ts="2026-08-07T20:51:48.364000+0000"></faceplate-timeago>${embedded}<div data-testid="search-counter-row"><faceplate-number number="42"></faceplate-number><faceplate-number number="3"></faceplate-number></div></div></search-telemetry-tracker>` +
    (next ? `<faceplate-partial loading="lazy" src='${next}'></faceplate-partial>` : '')
  );
}
test('native post search reads outer crosspost metadata without importing embedded originals', async (t) => {
  const embedded = nativePostHtml({ id: 'other', author: 'Example', next: '' }).replace(
      'view-events="search/view/post"',
      'click-events="search/click/post"'
    ),
    e = setup(t, { fetcher: async () => nativeResponse(nativePostHtml({ crosspost: true, embedded })) });
  const result = await e.send({ action: 'profile', username: 'Example' });
  assert.equal(result.ok, true);
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].id, 'abc12');
  assert.equal(result.posts[0].score, 42);
  assert.equal(result.posts[0].comments, 3);
  assert.equal(result.posts[0].created, 1786135908);
  await e.send({ action: 'profile', username: 'Example', after: result.after });
  assert.equal(new URL(e.calls[1][0]).searchParams.get('cursor'), 'opaque_post_cursor');
  for (const input of [
    { username: 'Example', sort: 'top' },
    { username: 'Example', range: 'day' }
  ])
    assert.match((await e.send({ action: 'profile', ...input, after: result.after })).error, /cursor/);
});
test('post continuations stay bound to transport, author, sort and time range', async (t) => {
  const e = setup(t),
    first = await e.send({ action: 'profile', username: 'Example' });
  e.W.document.body.innerHTML =
    '<aside id="right-sidebar-container"><faceplate-tracker source="profile" noun="unblock_user"></faceplate-tracker></aside>';
  await e.send({ action: 'profile', username: 'Example', after: first.after });
  assert.equal(new URL(e.calls[1][0]).pathname, '/svc/shreddit/search/');
  for (const patch of [{ username: 'other' }, { transport: 'external' }, { cursor: 'bad\nvalue' }]) {
    const page = { ...JSON.parse(first.after.slice(15)), ...patch };
    assert.equal(
      (
        await e.send({
          action: 'profile',
          username: 'Example',
          after: 'rt-post-search:' + JSON.stringify(page)
        })
      ).ok,
      false
    );
  }
  for (const next of [
    'https://evil.test/?cursor=bad',
    '/svc/shreddit/search/?q=author%3A%22Other%22&type=posts&sort=new&cursor=bad',
    '/svc/shreddit/search/?q=author%3A%22Example%22&type=comments&sort=new&cursor=bad'
  ]) {
    const foreign = setup(t, { fetcher: async () => nativeResponse(nativePostHtml({ next })) });
    assert.equal((await foreign.send({ action: 'profile', username: 'Example' })).after, null);
  }
});
test('a native page is not truncated at the old JSON page size', async (t) => {
  const html = Array.from({ length: 27 }, (_, i) => nativePostHtml({ id: 'post' + i, next: '' })).join(''),
    e = setup(t, { fetcher: async () => nativeResponse(html) });
  const result = await e.send({ action: 'profile', username: 'Example' });
  assert.equal(result.ok, true);
  assert.equal(result.posts.length, 27);
});
test('explicitly blocked profiles use credential-free native search because signed-in search omits them and legacy JSON is refused', async (t) => {
  const empty =
    '<search-telemetry-tracker view-events="search/view/no_results" data-faceplate-tracking-context=\'{"action_info":{"reason":"empty"}}\'></search-telemetry-tracker>';
  const e = setup(t, { fetcher: async () => nativeResponse(empty) });
  e.W.document.body.innerHTML =
    '<aside id="right-sidebar-container"><faceplate-tracker source="profile" noun="unblock_user"><button>Blocked</button></faceplate-tracker></aside>';
  const result = await e.send({ action: 'profile', username: 'Example' });
  assert.equal(result.ok, true);
  const [url, options] = e.calls[0];
  assert.equal(new URL(url).pathname, '/svc/shreddit/search/');
  assert.equal(new URL(url).searchParams.get('type'), 'posts');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.cache, 'no-store');
  e.W.document.body.replaceChildren();
  await e.send({ action: 'profile', username: 'Example' });
  assert.equal(e.calls[1][1].credentials, 'include', 'unblocked profiles keep signed-in search');
});
test('native post search distinguishes genuine empty results from changed or unsafe HTML', async (t) => {
  for (const html of [
    nativePostHtml({ author: 'Other' }),
    nativePostHtml().replace('/r/example/comments/abc12/public/', 'https://evil.test/comments/abc12/'),
    '<h1>Sign in</h1>',
    nativePostHtml().replace('number="42"', 'number="bad"')
  ]) {
    const e = setup(t, { fetcher: async () => nativeResponse(html) });
    assert.equal((await e.send({ action: 'profile', username: 'Example' })).ok, false);
  }
  const empty = setup(t, {
    fetcher: async () =>
      nativeResponse(
        '<search-telemetry-tracker view-events="search/view/no_results" data-faceplate-tracking-context=\'{"action_info":{"reason":"empty"}}\'></search-telemetry-tracker>'
      )
  });
  const result = await empty.send({ action: 'profile', username: 'Example' });
  assert.equal(result.ok, true);
  assert.equal(result.posts.length, 0);
  assert.equal(result.hasMore, false);
  assert.equal(result.incomplete, true);
});
test('invalid routes, usernames, cursors and arbitrary operations never fetch', async (t) => {
  const e = setup(t);
  for (const input of [
    { action: 'profile', username: 'Other' },
    { action: 'profile', username: 'Example', after: 'https://evil.test' },
    { action: 'fetch', url: 'https://evil.test' },
    { action: 'info', ids: ['../bad'] }
  ])
    assert.equal((await e.send(input)).ok, false);
  assert.equal(e.calls.length, 0);
});
test('detail lookup IDs must match the current post, including profile-hosted posts', async (t) => {
  const e = setup(t, { url: 'https://www.reddit.com/user/Example/comments/abc12/title/' });
  assert.equal((await e.send({ action: 'info', ids: ['other'] })).ok, false);
  assert.equal((await e.send({ action: 'info', ids: ['abc12'] })).ok, true);
  assert.equal(new URL(e.calls[0][0]).pathname, '/svc/shreddit/partial-feed-post/t3_abc12');
});
test('rate limits cool down future reads without an automatic retry loop', async (t) => {
  const e = setup(t, {
    fetcher: async () => ({ ok: false, status: 429, headers: new Headers({ 'Retry-After': '60' }) })
  });
  assert.match((await e.send({ action: 'profile', username: 'Example' })).error, /rate limit/);
  assert.match((await e.send({ action: 'profile', username: 'Example' })).error, /asked us to wait/);
  assert.equal(e.calls.length, 1);
});
test('a response from a previous SPA route is not returned as current data', async (t) => {
  let resolve;
  const e = setup(t, { fetcher: () => new Promise((r) => (resolve = r)) }),
    request = e.send({ action: 'profile', username: 'Example' });
  e.W.history.pushState({}, '', '/user/Other/');
  resolve({
    ok: true,
    status: 200,
    headers: new Headers(),
    text: async () => JSON.stringify({ data: { children: [] } })
  });
  assert.match((await request).error, /Page changed/);
});
test("native search keeps each row's thumbnail, community icon and, for comments, the post's counts", async (t) => {
  const context = JSON.stringify({
    post: { id: 't3_abc12', title: 'Public', nsfw: false, spoiler: false },
    profile: { name: 'Example' },
    subreddit: { name: 'example' }
  });
  const card = `<search-telemetry-tracker view-events="search/view/post" data-faceplate-tracking-context='${context}'><div data-testid="search-post-unit"><h2><a data-testid="post-title" href="/r/example/comments/abc12/public/">Public</a></h2><div data-testid="sdui-post-unit"><div class="post-credit-row"><span avatar=""><img src="https://styles.redditmedia.com/t5_x/styles/communityIcon_a.png"></span></div><faceplate-timeago ts="2026-08-07T20:51:48.364000+0000"></faceplate-timeago><a data-testid="post-title-text" href="/r/example/comments/abc12/public/">Public</a><div data-testid="search-counter-row"><faceplate-number number="2"></faceplate-number><faceplate-number number="1"></faceplate-number></div></div><a><faceplate-img data-testid="search_post_thumbnail" src="https://preview.redd.it/thumb.png?width=140"></faceplate-img></a></div></search-telemetry-tracker>`;
  const e = setup(t, { fetcher: async () => nativeResponse(card) });
  const result = await e.send({ action: 'profile', username: 'Example' });
  assert.equal(result.ok, true, result.error);
  assert.equal(
    result.posts[0].subredditIcon,
    'https://styles.redditmedia.com/t5_x/styles/communityIcon_a.png'
  );
  assert.equal(result.posts[0].media[0].url, 'https://preview.redd.it/thumb.png?width=140');
  const html = nativeCommentHtml().replace(
    '</div></div></search-telemetry-tracker>',
    '</div><div data-testid="search-counter-row"><faceplate-number number="867"></faceplate-number><faceplate-number number="100"></faceplate-number></div></div></search-telemetry-tracker>'
  );
  const c = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    fetcher: async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => html })
  });
  const comments = await c.send({ action: 'profile', username: 'Example', kind: 'comment' });
  assert.equal(comments.ok, true, comments.error);
  assert.equal(comments.posts[0].postScore, 867);
  assert.equal(comments.posts[0].postComments, 100);
  assert.equal(comments.posts[0].score, 4);
});
function nativeCommentHtml({
  author = 'Example',
  next = '/svc/shreddit/search/?q=author%3A%22Example%22&type=comments&sort=new&cursor=opaque_cursor'
} = {}) {
  const context = JSON.stringify({
    comment: { id: 't1_19rktoupyflj9', post_id: 't3_abc12' },
    post: { id: 't3_abc12', title: 'Parent post', nsfw: false, spoiler: false },
    subreddit: { name: 'example' }
  });
  return `<search-telemetry-tracker data-faceplate-tracking-context='${context}'><div data-testid="search-sdui-comment-unit"><a href="#">${author}</a><a aria-labelledby="comment-content-one" href="/r/example/comments/abc12/title/19rktoupyflj9/"></a><div data-testid="search-comment-content"><div id="search-comment-one-post-rtjson-content"><p>Public &lt;img onerror=bad()&gt; comment</p><a href="/user/Other/">A mentioned user</a></div><faceplate-timeago ts="2026-10-23T14:56:27Z"></faceplate-timeago><faceplate-number number="4"></faceplate-number></div></div></search-telemetry-tracker><faceplate-partial loading="lazy" src='${next}'></faceplate-partial>`;
}
test('native comment search parses inert public cards and follows only its opaque cursor', async (t) => {
  const e = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    fetcher: async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => nativeCommentHtml()
    })
  });
  const result = await e.send({ action: 'profile', kind: 'comment', username: 'Example' });
  assert.equal(result.ok, true);
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].fullname, 't1_19rktoupyflj9');
  assert.equal(result.posts[0].body, 'Public <img onerror=bad()> comment');
  assert.equal(JSON.parse(result.after.slice(18)).cursor, 'opaque_cursor');
  await e.send({ action: 'profile', kind: 'comment', username: 'Example', after: result.after });
  const u = new URL(e.calls[1][0]);
  assert.equal(u.pathname, '/svc/shreddit/search/');
  assert.equal(u.searchParams.get('cursor'), 'opaque_cursor');
  assert.equal(u.searchParams.get('type'), 'comments');
});
test('comment search reads absolute profile links and u/ prefixes as the author, ignoring mentions in the text', async (t) => {
  const html = nativeCommentHtml().replace(
    '<a href="#">Example</a>',
    '<a href="https://www.reddit.com/user/Example/">u/Example</a>'
  );
  assert.notEqual(html, nativeCommentHtml(), 'fixture uses the old author link');
  const e = setup(t, {
    fetcher: async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => html })
  });
  const r = await e.send({ action: 'profile', kind: 'comment', username: 'Example' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.posts.length, 1);
  assert.equal(r.posts[0].author, 'Example');
});
test('native comment search refuses foreign authors and external pagination', async (t) => {
  const foreign = setup(t, {
    fetcher: async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => nativeCommentHtml({ author: 'Other' })
    })
  });
  const refused = await foreign.send({ action: 'profile', kind: 'comment', username: 'Example' });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /other people’s comments/, 'not misreported as a format change');
  const e = setup(t, {
    fetcher: async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => nativeCommentHtml({ next: 'https://evil.test/?cursor=bad' })
    })
  });
  assert.equal((await e.send({ action: 'profile', kind: 'comment', username: 'Example' })).after, null);
});
test('public comment discovery omits credentials and separates HTTP cache and cursors from signed-in search', async (t) => {
  const e = setup(t, { fetcher: async () => nativeResponse(nativeCommentHtml()) });
  const pub = await e.send({ action: 'profile', kind: 'comment', username: 'Example', stream: 'public' });
  assert.equal(pub.ok, true);
  assert.equal(pub.posts.length, 1);
  assert.equal(e.calls[0][1].credentials, 'omit');
  assert.equal(e.calls[0][1].cache, 'no-store');
  assert.equal(e.calls[0][1].referrerPolicy, 'no-referrer');
  assert.equal(JSON.parse(pub.after.slice(18)).stream, 'public');
  for (const extra of [
    { stream: 'authenticated' },
    { stream: 'public', sort: 'hot' },
    { stream: 'public', range: 'day' }
  ])
    assert.equal(
      (await e.send({ action: 'profile', kind: 'comment', username: 'Example', after: pub.after, ...extra }))
        .ok,
      false
    );
  assert.equal(e.calls.length, 1);
  await e.send({
    action: 'profile',
    kind: 'comment',
    username: 'Example',
    stream: 'public',
    after: pub.after
  });
  assert.equal(new URL(e.calls[1][0]).searchParams.get('cursor'), 'opaque_cursor');
  const auth = await e.send({ action: 'profile', kind: 'comment', username: 'Example' });
  assert.equal(e.calls[2][1].credentials, 'include');
  assert.equal(e.calls[2][1].cache, 'no-store');
  assert.equal(JSON.parse(auth.after.slice(18)).stream, 'authenticated');
  assert.equal(
    (
      await e.send({
        action: 'profile',
        kind: 'comment',
        username: 'Example',
        stream: 'public',
        after: auth.after
      })
    ).ok,
    false
  );
  assert.equal(
    (await e.send({ action: 'profile', kind: 'post', username: 'Example', stream: 'public' })).ok,
    false
  );
});
test('comment discovery distinguishes empty searches from failed HTML and does not truncate native pages', async (t) => {
  for (const stream of ['authenticated', 'public']) {
    const e = setup(t, { fetcher: async () => nativeResponse('<h1>Try again later</h1>') });
    assert.equal(
      (await e.send({ action: 'profile', kind: 'comment', username: 'Example', stream })).ok,
      false
    );
  }
  const empty = setup(t, {
    fetcher: async () =>
      nativeResponse(
        '<search-telemetry-tracker view-events="search/view/no_results" data-faceplate-tracking-context=\'{"action_info":{"reason":"empty"}}\'></search-telemetry-tracker>'
      )
  });
  const result = await empty.send({
    action: 'profile',
    kind: 'comment',
    username: 'Example',
    stream: 'public'
  });
  assert.equal(result.ok, true);
  assert.equal(result.posts.length, 0);
  assert.equal(result.hasMore, false);
  const page = setup(t, {
    fetcher: async () =>
      nativeResponse(
        Array.from({ length: 27 }, (_, i) =>
          nativeCommentHtml().replaceAll('19rktoupyflj9', 'cmnt' + i)
        ).join('')
      )
  });
  assert.equal(
    (await page.send({ action: 'profile', kind: 'comment', username: 'Example', stream: 'public' })).posts
      .length,
    27
  );
});
test('native card publication waits for its component definition and first render', async (t) => {
  const e = setup(t, {
      fetcher: async () => nativeResponse('<shreddit-post id="t3_abc12">Native content</shreddit-post>')
    }),
    slot = nativeTarget(e, { defineCard: false });
  slot.dataset.rtNativeState = 'loading';
  let settled = false,
    finish;
  const result = e
    .send({ action: 'render-card', username: 'Example', kind: 'post', postId: 'abc12', target: slot.id })
    .then((value) => {
      settled = true;
      return value;
    });
  await new Promise((r) => setImmediate(r));
  assert.ok(slot.querySelector('shreddit-post'));
  assert.equal(settled, false);
  assert.equal(slot.dataset.rtNativeState, 'loading');
  e.W.customElements.define(
    'shreddit-post',
    class extends e.W.HTMLElement {
      constructor() {
        super();
        this.updateComplete = new Promise((resolve) => (finish = resolve));
      }
    }
  );
  await new Promise((r) => setImmediate(r));
  assert.equal(settled, false);
  finish(true);
  assert.equal((await result).rendered, true);
  assert.equal(slot.dataset.rtNativeState, 'ready');
});
test('native component readiness cannot publish into another route and a missing module times out', async (t) => {
  for (const mode of ['route', 'timeout']) {
    const e = setup(t, {
        fetcher: async () => nativeResponse('<shreddit-post id="t3_abc12">Native content</shreddit-post>')
      }),
      slot = nativeTarget(e, { defineCard: false });
    if (mode === 'timeout') {
      const nativeTimer = e.W.setTimeout.bind(e.W);
      e.W.setTimeout = (cb, ms, ...args) => nativeTimer(cb, ms === 10000 ? 10 : ms, ...args);
    }
    const pending = e.send({
      action: 'render-card',
      username: 'Example',
      kind: 'post',
      postId: 'abc12',
      target: slot.id
    });
    await new Promise((r) => setImmediate(r));
    if (mode === 'route') {
      e.W.history.pushState({}, '', '/user/Other/');
      e.W.customElements.define('shreddit-post', class extends e.W.HTMLElement {});
    } else await clockFor(e.W).tickAsync(10);
    const result = await pending;
    assert.equal(result.ok, false);
    assert.notEqual(slot.dataset.rtNativeState, 'ready');
    assert.match(result.error, mode === 'route' ? /Page changed/ : /timed out/);
  }
});
test('public comment status lookups use t1 identities and cannot escape post-detail scope', async (t) => {
  const e = setup(t, { url: 'https://www.reddit.com/user/Example/comments/' });
  await e.send({ action: 'info', kind: 'comment', ids: ['19rktoupyflj9'] });
  assert.equal(new URL(e.calls[0][0]).pathname, '/svc/shreddit/comment/t1_19rktoupyflj9');
  const detail = setup(t, { url: 'https://www.reddit.com/comments/abc12/title/' });
  assert.equal((await detail.send({ action: 'info', kind: 'comment', ids: ['19rktoupyflj9'] })).ok, false);
  assert.equal(detail.calls.length, 0);
});
// Synthetic copies of the markup /svc/shreddit/comment/<t1> and /svc/shreddit/partial-feed-post/<t3> return (shape measured 2026-12-06).
const detailComment = (id, { parent = '', author = 'Example', body = 'Synthetic reply', extra = '' } = {}) =>
  `<shreddit-comment thingid="t1_${id}" author="${author}" created="2026-10-20T12:00:00.000000+0000" postid="t3_abc12"${parent ? ` parentid="${parent}"` : ''} depth="${parent ? 1 : 0}" permalink="/r/Example/comments/abc12/title/${id}/" score="4" ${extra}><div slot="comment" id="t1_${id}-post-rtjson-content"><p>${body}</p></div><shreddit-comment thingid="t1_child" author="Nested" created="2026-10-20T12:00:00Z" postid="t3_abc12" parentid="t1_${id}"><div slot="comment" id="t1_child-post-rtjson-content"><p>Nested</p></div></shreddit-comment></shreddit-comment>`;
const detailPost = (id, extra = '', body = 'Synthetic body') =>
  `<shreddit-post id="t3_${id}" author="Example" author-id="t2_example" post-title="Synthetic title" created-timestamp="2026-10-20T12:00:00.000000+0000" permalink="/r/Example/comments/${id}/title/" content-href="https://www.reddit.com/r/Example/comments/${id}/title/" subreddit-name="Example" post-type="text" score="7" comment-count="3" ${extra}><div slot="text-body"><div id="t3_${id}-post-rtjson-content"><p>${body}</p></div></div><input name="csrf_token" value="synthetic-private"></shreddit-post>`;
test('item details read comments from their Shreddit partial with parent, post and author, ignoring nested replies', async (t) => {
  const e = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    fetcher: async (url) => {
      const id = new URL(url).pathname.split('_').pop();
      return id === 'gone'
        ? nativeResponse('', 404)
        : id === 'other'
          ? nativeResponse(detailComment('elsewhere'))
          : nativeResponse(detailComment(id, { parent: id === 'reply' ? 't1_top' : '' }));
    }
  });
  const result = await e.send({ action: 'info', kind: 'comment', ids: ['reply', 'top', 'gone', 'other'] });
  assert.equal(result.ok, true);
  assert.equal(result.incomplete, true);
  const by = Object.fromEntries(result.posts.map((p) => [p.fullname, p]));
  assert.deepEqual(Object.keys(by).sort(), ['t1_reply', 't1_top']);
  assert.equal(by.t1_reply.parentId, 't1_top');
  assert.equal(by.t1_top.parentId, 't3_abc12');
  assert.equal(by.t1_reply.linkId, 'abc12');
  assert.equal(by.t1_reply.author, 'Example');
  assert.equal(by.t1_reply.body, 'Synthetic reply');
  assert.equal(by.t1_reply.status, 'available');
  for (const [url, options] of e.calls) {
    assert.match(new URL(url).pathname, /^\/svc\/shreddit\/comment\/t1_[a-z0-9]+$/);
    assert.equal(new URL(url).search, '');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'same-origin');
  }
  assert.equal(e.calls.length, 4);
});
test('item details read posts from the feed partial with removal status and no authenticated markup', async (t) => {
  const e = setup(t, {
    fetcher: async (url) => {
      const id = new URL(url).pathname.split('_').pop();
      return nativeResponse(
        id === 'removed'
          ? detailPost(id, 'item-state="REMOVED"', '[removed]')
          : id === 'deleted'
            ? detailPost(id, 'deleted', '[deleted]')
            : detailPost(id)
      );
    }
  });
  for (const [id, status] of [
    ['live', 'available'],
    ['removed', 'removed'],
    ['deleted', 'deleted']
  ]) {
    const result = await e.send({ action: 'info', ids: [id] });
    assert.equal(result.ok, true);
    assert.equal(result.posts.length, 1);
    const [post] = result.posts;
    assert.equal(post.fullname, 't3_' + id);
    assert.equal(post.status, status, id);
    assert.equal(post.title, 'Synthetic title');
    assert.equal(post.subreddit, 'Example');
    assert.equal(JSON.stringify(result).includes('synthetic-private'), false);
  }
  assert.deepEqual(
    e.calls.map(([url]) => new URL(url).pathname),
    [
      '/svc/shreddit/partial-feed-post/t3_live',
      '/svc/shreddit/partial-feed-post/t3_removed',
      '/svc/shreddit/partial-feed-post/t3_deleted'
    ]
  );
});
test('item details keep three reads in flight, cache answers for five minutes and bound the cache', async (t) => {
  let running = 0,
    maximum = 0;
  const pending = [],
    e = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/',
      fetcher: (url) => {
        running++;
        maximum = Math.max(maximum, running);
        const id = new URL(url).pathname.split('_').pop();
        return new Promise((resolve) =>
          pending.push(() => {
            running--;
            resolve(nativeResponse(detailComment(id)));
          })
        );
      }
    });
  let now = 10000;
  e.W.Date.now = () => now;
  const ids = ['a1', 'a2', 'a3', 'a4', 'a5'],
    read = e.send({ action: 'info', kind: 'comment', ids });
  await new Promise((r) => setImmediate(r));
  assert.equal(pending.length, 3);
  while (pending.length) {
    pending.shift()();
    await new Promise((r) => setImmediate(r));
  }
  assert.equal((await read).posts.length, 5);
  assert.equal(maximum, 3);
  assert.equal((await e.send({ action: 'info', kind: 'comment', ids })).posts.length, 5);
  assert.equal(e.calls.length, 5, 'cached answers cost no read');
  now += 300001;
  const again = e.send({ action: 'info', kind: 'comment', ids: ['a1'] });
  await new Promise((r) => setImmediate(r));
  pending.shift()();
  assert.equal((await again).posts.length, 1);
  assert.equal(e.calls.length, 6, 'expired answers are read again');
});
test('item details stop every worker at a rate limit and report a failed batch as an error', async (t) => {
  const e = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    fetcher: async () => ({ ok: false, status: 429, headers: new Headers({ 'Retry-After': '30' }) })
  });
  const limited = await e.send({ action: 'info', kind: 'comment', ids: ['b1', 'b2', 'b3', 'b4', 'b5'] });
  assert.equal(limited.ok, false);
  assert.match(limited.error, /rate limit/);
  assert.ok(e.calls.length <= 3, 'no read starts after Reddit asked us to wait');
  const before = e.calls.length;
  assert.match((await e.send({ action: 'info', kind: 'comment', ids: ['b6'] })).error, /asked us to wait/);
  assert.equal(e.calls.length, before);
  const refused = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    fetcher: async () => nativeResponse('', 403)
  });
  assert.match(
    (await refused.send({ action: 'info', kind: 'comment', ids: ['c1', 'c2'] })).error,
    /HTTP 403/
  );
  const missing = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    fetcher: async () => nativeResponse('', 404)
  });
  const none = await missing.send({ action: 'info', kind: 'comment', ids: ['d1'] });
  assert.equal(none.ok, true, 'an item Reddit no longer has is simply not answered');
  assert.deepEqual(none.posts, []);
});
function nativeTarget(
  e,
  { kind = 'post', id = 'abc12', target = 'rt-native-fixture', defineCard = true } = {}
) {
  const w = e.W,
    tag = kind === 'comment' ? 'shreddit-profile-comment' : 'shreddit-post';
  if (defineCard && !w.customElements.get(tag)) w.customElements.define(tag, class extends w.HTMLElement {});
  let main = w.document.querySelector('main');
  if (!main) {
    main = w.document.createElement('main');
    w.document.body.append(main);
  }
  const slot = w.document.createElement('div');
  slot.id = target;
  slot.dataset.rtUi = 'activity-item';
  slot.dataset.rtNativeFullname = (kind === 'comment' ? 't1_' : 't3_') + id;
  main.append(slot);
  if (!w.customElements.get('faceplate-partial'))
    w.customElements.define(
      'faceplate-partial',
      class extends w.HTMLElement {
        _renderContent(text) {
          this.innerHTML = text;
        }
      }
    );
  return slot;
}
const nativeResponse = (html, status = 200) => ({
  ok: status === 200,
  status,
  headers: new Headers({ 'content-type': 'text/vnd.reddit.partial+html' }),
  text: async () => html
});
test('native feed cards use the first-party profile renderer without returning authenticated HTML', async (t) => {
  const e = setup(t, {
    fetcher: async () =>
      nativeResponse(
        '<article><shreddit-post id="t3_abc12"><span slot="credit-bar">Native metadata</span><button aria-label="Upvote">↑</button><button>Share</button><img src="https://i.redd.it/synthetic.png"><input name="csrf_token" value="synthetic-only"></shreddit-post></article><hr>'
      )
  });
  const slot = nativeTarget(e);
  const result = await e.send({
    action: 'render-card',
    username: 'Example',
    kind: 'post',
    postId: 'abc12',
    target: slot.id
  });
  assert.equal(result.ok, true);
  assert.equal(result.rendered, true);
  assert.equal(result.html, undefined);
  assert.equal(JSON.stringify(result).includes('synthetic-only'), false);
  assert.ok(slot.querySelector('[aria-label=Upvote]'));
  assert.ok(slot.querySelector('img'));
  const u = new URL(e.calls[0][0]);
  assert.equal(u.pathname, '/svc/shreddit/partial-feed-post/t3_abc12');
  assert.equal(u.searchParams.get('pvc'), 'ProfileFeed2');
  assert.equal(u.searchParams.get('fvt'), 'cardView');
  assert.equal(slot.dataset.rtNativeState, 'ready');
});
test('a rendered card reports the status it proves, and a gone comment reports deleted', async (t) => {
  const card = `<shreddit-profile-comment comment-id="t1_19rktoupyflj9" author="Example"><faceplate-timeago ts="2026-10-20T12:00:00Z"></faceplate-timeago><div class="md">Synthetic public comment</div></shreddit-profile-comment>`;
  const e = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/',
      fetcher: async () => nativeResponse(card)
    }),
    slot = nativeTarget(e, { kind: 'comment', id: '19rktoupyflj9' });
  const r = await e.send({
    action: 'render-card',
    username: 'Example',
    kind: 'comment',
    postId: '19rktoupyflj9',
    target: slot.id
  });
  assert.equal(r.rendered, true);
  assert.equal(r.status, 'available');
  const gone = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/',
      fetcher: async () => nativeResponse('<faceplate-loader></faceplate-loader>')
    }),
    goneSlot = nativeTarget(gone, { kind: 'comment', id: '19rktoupyflj9' });
  // Current cards name the author only in the poster line.
  const linked = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/',
      fetcher: async () =>
        nativeResponse(
          `<shreddit-profile-comment comment-id="t1_19rktoupyflj9" item-state="UNMODERATED"><div id="poster-info-t1_19rktoupyflj9"><a href="/user/Example/">Example</a></div><faceplate-timeago ts="2026-10-20T12:00:00Z"></faceplate-timeago><div class="md">Synthetic public comment</div></shreddit-profile-comment>`
        )
    }),
    linkedSlot = nativeTarget(linked, { kind: 'comment', id: '19rktoupyflj9' });
  assert.equal(
    (
      await linked.send({
        action: 'render-card',
        username: 'Example',
        kind: 'comment',
        postId: '19rktoupyflj9',
        target: linkedSlot.id
      })
    ).status,
    'available'
  );
  const foreign = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/',
      fetcher: async () =>
        nativeResponse(
          `<shreddit-profile-comment comment-id="t1_19rktoupyflj9"><div id="poster-info-t1_19rktoupyflj9"><a href="/user/Other/">Other</a></div><faceplate-timeago ts="2026-10-20T12:00:00Z"></faceplate-timeago><div class="md">Synthetic public comment</div></shreddit-profile-comment>`
        )
    }),
    foreignSlot = nativeTarget(foreign, { kind: 'comment', id: '19rktoupyflj9' });
  assert.equal(
    (
      await foreign.send({
        action: 'render-card',
        username: 'Example',
        kind: 'comment',
        postId: '19rktoupyflj9',
        target: foreignSlot.id
      })
    ).status,
    undefined
  );
  const g = await gone.send({
    action: 'render-card',
    username: 'Example',
    kind: 'comment',
    postId: '19rktoupyflj9',
    target: goneSlot.id
  });
  assert.equal(g.ok, false);
  assert.match(g.error, /no longer has this comment/);
});
test('native comment cards use the observed profile-comment endpoint and preserve native actions', async (t) => {
  const e = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/',
      fetcher: async () =>
        nativeResponse(
          '<article><shreddit-profile-comment comment-id="t1_19rktoupyflj9"><button aria-label="Downvote">↓</button><button>Share</button></shreddit-profile-comment></article>'
        )
    }),
    slot = nativeTarget(e, { kind: 'comment', id: '19rktoupyflj9' });
  const r = await e.send({
    action: 'render-card',
    username: 'Example',
    kind: 'comment',
    postId: '19rktoupyflj9',
    target: slot.id
  });
  assert.equal(r.rendered, true);
  const u = new URL(e.calls[0][0]);
  assert.equal(u.pathname, '/svc/shreddit/comment/t1_19rktoupyflj9');
  assert.equal(u.searchParams.get('isProfile'), 'true');
  assert.ok(slot.querySelector('[aria-label=Downvote]'));
});
test('native renderer rejects arbitrary targets, identities and unrelated fragments', async (t) => {
  const e = setup(t, { fetcher: async () => nativeResponse('<article>not a matching card</article>') }),
    slot = nativeTarget(e);
  for (const input of [
    { target: 'main' },
    { username: 'Other' },
    { postId: '../bad' },
    { kind: 'video' },
    { target: 'rt-native-missing' }
  ])
    assert.equal(
      (
        await e.send({
          action: 'render-card',
          username: 'Example',
          kind: 'post',
          postId: 'abc12',
          target: slot.id,
          ...input
        })
      ).ok,
      false
    );
  assert.equal(e.calls.length, 0);
  assert.equal(
    (
      await e.send({
        action: 'render-card',
        username: 'Example',
        kind: 'post',
        postId: 'abc12',
        target: slot.id
      })
    ).ok,
    false
  );
  assert.equal(slot.childElementCount, 0);
});
test('native hydration skips an identity already present in Reddit and rejects stale routes', async (t) => {
  let resolve;
  const e = setup(t, { fetcher: () => new Promise((r) => (resolve = r)) }),
    slot = nativeTarget(e),
    native = e.W.document.createElement('shreddit-post');
  native.id = 't3_abc12';
  e.W.document.querySelector('main').append(native);
  const duplicate = await e.send({
    action: 'render-card',
    username: 'Example',
    kind: 'post',
    postId: 'abc12',
    target: slot.id
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(e.calls.length, 0);
  native.remove();
  const pending = e.send({
    action: 'render-card',
    username: 'Example',
    kind: 'post',
    postId: 'abc12',
    target: slot.id
  });
  e.W.history.pushState({}, '', '/user/Other/');
  resolve(nativeResponse('<shreddit-post id="t3_abc12"></shreddit-post>'));
  assert.equal((await pending).ok, false);
  assert.equal(slot.childElementCount, 0);
});

test('native cards follow the client’s existing profile view mode', async (t) => {
  const e = setup(t, {
      fetcher: async () => nativeResponse('<article><shreddit-post id="t3_abc12"></shreddit-post></article>')
    }),
    slot = nativeTarget(e);
  const feed = e.W.document.createElement('shreddit-feed');
  feed.innerHTML =
    '<shreddit-post id="t3_existing" view-type="compactView" view-context="ProfileFeed2"></shreddit-post>';
  e.W.document.querySelector('main').append(feed);
  await e.send({
    action: 'render-card',
    username: 'Example',
    kind: 'post',
    postId: 'abc12',
    target: slot.id
  });
  assert.equal(new URL(e.calls[0][0]).searchParams.get('fvt'), 'compactView');
});

test('profile search forwards validated sort and time range and rejects obsolete same-path responses', async (t) => {
  const e = setup(t);
  await e.send({ action: 'profile', username: 'Example', sort: 'top', range: 'month' });
  let url = new URL(e.calls[0][0]);
  assert.equal(url.searchParams.get('sort'), 'top');
  assert.equal(url.searchParams.get('t'), 'month');
  await e.send({ action: 'profile', username: 'Example', sort: 'hot' });
  assert.equal(new URL(e.calls[1][0]).searchParams.get('sort'), 'hot');
  assert.equal((await e.send({ action: 'profile', username: 'Example', sort: 'arbitrary' })).ok, false);
  let resolve;
  const stale = setup(t, { fetcher: () => new Promise((r) => (resolve = r)) }),
    pending = stale.send({ action: 'profile', username: 'Example' });
  stale.W.history.pushState({}, '', '?sort=top');
  resolve({
    ok: true,
    status: 200,
    headers: new Headers(),
    text: async () => JSON.stringify({ data: { children: [] } })
  });
  assert.match((await pending).error, /Page changed/);
});

test('sequential native cards remain demand-driven across page boundaries without a thirty-card stall', async (t) => {
  const e = setup(t, {
    fetcher: async (url) =>
      nativeResponse(`<shreddit-post id="${new URL(url).pathname.split('/').pop()}"></shreddit-post>`)
  });
  const now = e.W.Date.now();
  e.W.Date.now = () => now;
  for (let i = 0; i < 55; i++) {
    const slot = nativeTarget(e, { id: 'item' + i, target: 'rt-native-' + i });
    assert.equal(
      (
        await e.send({
          action: 'render-card',
          username: 'Example',
          kind: 'post',
          postId: 'item' + i,
          target: slot.id
        })
      ).rendered,
      true
    );
  }
  assert.equal(e.calls.length, 55);
});
test('native card server cooldown still defers requests until Retry-After expires', async (t) => {
  let requests = 0;
  const limited = setup(t, {
      fetcher: async () =>
        ++requests === 1
          ? { ok: false, status: 429, headers: new Headers({ 'Retry-After': '42' }) }
          : nativeResponse('<shreddit-post id="t3_abc12"></shreddit-post>')
    }),
    slot = nativeTarget(limited),
    input = { action: 'render-card', username: 'Example', kind: 'post', postId: 'abc12', target: slot.id };
  let now = limited.W.Date.now();
  limited.W.Date.now = () => now;
  const response = await limited.send(input);
  assert.equal(response.deferred, true);
  assert.equal(response.reason, 'rate-limit');
  assert.equal(response.retryAfterMs, 42000);
  assert.equal(limited.calls.length, 1);
  now += 41000;
  const waiting = await limited.send(input);
  assert.equal(waiting.deferred, true);
  assert.equal(waiting.retryAfterMs, 1000);
  assert.equal(limited.calls.length, 1);
  now += 1000;
  assert.equal((await limited.send(input)).rendered, true);
  assert.equal(limited.calls.length, 2);
});

function navigationTarget(e, { controllerReady = true } = {}) {
  if (controllerReady && !e.W.customElements.get('flex-left-nav-container'))
    e.W.customElements.define('flex-left-nav-container', class extends e.W.HTMLElement {});
  const root = e.W.document.createElement('div');
  root.dataset.rtUi = 'archive-profile';
  const target = e.W.document.createElement('div');
  target.id = 'rt-nav-fixture';
  target.dataset.rtUi = 'profile-navigation';
  root.append(target);
  e.W.document.body.append(root);
  if (!e.W.customElements.get('faceplate-partial'))
    e.W.customElements.define(
      'faceplate-partial',
      class extends e.W.HTMLElement {
        _renderContent(text) {
          this.innerHTML = text;
        }
      }
    );
  return target;
}
test('native navigation attaches only Reddit sidebar markup from a fixed same-origin page read', async (t) => {
  const e = setup(t, {
      fetcher: async () =>
        nativeResponse(
          '<main id="home">Synthetic unrelated feed</main><flex-left-nav-container id="left-sidebar-container"><reddit-sidebar-nav><a href="/">Home</a></reddit-sidebar-nav></flex-left-nav-container>'
        )
    }),
    target = navigationTarget(e);
  const result = await e.send({ action: 'render-navigation', username: 'Example', target: target.id });
  assert.equal(result.ok, true);
  assert.equal(result.rendered, true);
  assert.equal(result.html, undefined);
  assert.ok(target.querySelector('flex-left-nav-container'));
  assert.equal(target.querySelector('#home'), null);
  assert.equal(target.textContent.includes('unrelated'), false);
  const [url, options] = e.calls[0];
  assert.equal(new URL(url).pathname, '/');
  assert.equal(options.credentials, 'include');
  assert.equal(options.redirect, 'error');
});
test('the navigation read started alongside a blocked-profile check is the one the mounted page renders', async (t) => {
  const e = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    fetcher: async () =>
      nativeResponse(
        '<flex-left-nav-container id="left-sidebar-container"><reddit-sidebar-nav><a href="/">Home</a></reddit-sidebar-nav></flex-left-nav-container>'
      )
  });
  for (const bad of [{ username: 'Other' }, { username: 'Example', url: 'https://evil.example/' }])
    assert.equal((await e.send({ action: 'prefetch-navigation', ...bad })).ok, false);
  assert.equal(e.calls.length, 0);
  const early = await e.send({ action: 'prefetch-navigation', username: 'Example' });
  assert.equal(early.ok, true);
  assert.equal(early.started, true);
  assert.equal(e.calls.length, 1);
  const target = navigationTarget(e);
  const result = await e.send({
    action: 'render-navigation',
    username: 'Example',
    target: target.id,
    navigationLease: 'lease-after-mount'
  });
  assert.equal(result.rendered, true);
  assert.equal(e.calls.length, 1, 'no second navigation read');
  assert.ok(target.querySelector('flex-left-nav-container'));
  // A page that already has Reddit's navigation needs no early read.
  const native = setup(t, { url: 'https://www.reddit.com/user/Example/' });
  native.W.document.body.insertAdjacentHTML(
    'beforeend',
    '<flex-left-nav-container id="left-sidebar-container"></flex-left-nav-container>'
  );
  const skipped = await native.send({ action: 'prefetch-navigation', username: 'Example' });
  assert.equal(skipped.started, false);
  assert.equal(native.calls.length, 0);
});
test('navigation rejects foreign targets and profile changes but survives same-profile tab changes', async (t) => {
  let resolve;
  const e = setup(t, { fetcher: () => new Promise((r) => (resolve = r)) }),
    target = navigationTarget(e);
  for (const input of [{ username: 'Other' }, { target: 'main' }, { target: 'rt-nav-missing' }])
    assert.equal(
      (await e.send({ action: 'render-navigation', username: 'Example', target: target.id, ...input })).ok,
      false
    );
  assert.equal(e.calls.length, 0);
  const pending = e.send({ action: 'render-navigation', username: 'Example', target: target.id });
  e.W.history.pushState({}, '', '/user/Example/comments/');
  resolve(
    nativeResponse('<flex-left-nav-container id="left-sidebar-container">Native</flex-left-nav-container>')
  );
  assert.equal((await pending).rendered, true);
  const stale = e.send({ action: 'render-navigation', username: 'Example', target: target.id });
  e.W.history.pushState({}, '', '/user/Other/');
  resolve(
    nativeResponse(
      '<flex-left-nav-container id="left-sidebar-container">Wrong scope</flex-left-nav-container>'
    )
  );
  assert.equal((await stale).ok, false);
  assert.equal(target.textContent.includes('Wrong scope'), false);
});
test('navigation reads reuse cached responses across profile targets sharing a lease', async (t) => {
  const e = setup(t, {
    fetcher: async () =>
      nativeResponse(
        '<flex-left-nav-container id="left-sidebar-container"><a href="/">Home</a></flex-left-nav-container>'
      )
  });
  const first = navigationTarget(e),
    second = navigationTarget(e, { controllerReady: false });
  second.id = 'rt-nav-second';
  const r1 = await e.send({
    action: 'render-navigation',
    username: 'Example',
    target: first.id,
    navigationLease: 'lease-1'
  });
  assert.equal(r1.rendered, true);
  const r2 = await e.send({
    action: 'render-navigation',
    username: 'Example',
    target: second.id,
    navigationLease: 'lease-1'
  });
  assert.equal(r2.rendered, true);
  assert.equal(e.calls.length, 1);
});

test('native reload contracts follow compatible Reddit endpoint changes without recreating card markup', async (t) => {
  const e = setup(t, {
      fetcher: async () =>
        nativeResponse(
          '<shreddit-profile-comment comment-id="t1_abc12"><span data-native-layout="new">Native community metadata</span></shreddit-profile-comment>'
        )
    }),
    slot = nativeTarget(e, { kind: 'comment' });
  const sample = e.W.document.createElement('shreddit-profile-comment');
  sample.setAttribute('comment-id', 't1_native');
  sample.setAttribute('reload-url', '/svc/shreddit/profile-comment/card/t1_native?isProfile=true');
  e.W.document.querySelector('main').append(sample);
  const result = await e.send({
    action: 'render-card',
    username: 'Example',
    kind: 'comment',
    postId: 'abc12',
    target: slot.id
  });
  assert.equal(result.rendered, true);
  const url = new URL(e.calls[0][0]);
  assert.equal(url.pathname, '/svc/shreddit/profile-comment/card/t1_abc12');
  assert.equal(url.searchParams.get('isProfile'), 'true');
  assert.equal(slot.querySelector('[data-native-layout]').textContent, 'Native community metadata');
});
test('native reload discovery rejects foreign, credential-bearing and unrelated endpoint templates', async (t) => {
  for (const reload of [
    'https://evil.test/svc/shreddit/comment/t1_native?isProfile=true',
    'https://name:pass@www.reddit.com/svc/shreddit/comment/t1_native',
    '/api/private/t1_native',
    '/svc/shreddit/comment/t1_other',
    '/svc/shreddit/comment/t1_native?token=private'
  ]) {
    const e = setup(t, {
        fetcher: async () =>
          nativeResponse('<shreddit-profile-comment comment-id="t1_abc12"></shreddit-profile-comment>')
      }),
      slot = nativeTarget(e, { kind: 'comment' }),
      sample = e.W.document.createElement('shreddit-profile-comment');
    sample.setAttribute('comment-id', 't1_native');
    sample.setAttribute('reload-url', reload);
    e.W.document.querySelector('main').append(sample);
    assert.equal(
      (
        await e.send({
          action: 'render-card',
          username: 'Example',
          kind: 'comment',
          postId: 'abc12',
          target: slot.id
        })
      ).rendered,
      true
    );
    assert.equal(
      new URL(e.calls[0][0]).href,
      'https://www.reddit.com/svc/shreddit/comment/t1_abc12?isProfile=true'
    );
  }
});
test('native renderer startup defers cards without requests or fallback and fails within a bounded interval', async (t) => {
  const e = setup(t, {
    fetcher: async () => nativeResponse('<shreddit-post id="t3_abc12"></shreddit-post>')
  });
  e.W.document.body.innerHTML =
    '<main><div id="rt-native-fixture" data-rt-ui="activity-item" data-rt-native-fullname="t3_abc12"></div></main>';
  const input = {
      action: 'render-card',
      username: 'Example',
      kind: 'post',
      postId: 'abc12',
      target: 'rt-native-fixture'
    },
    now = e.W.Date.now();
  e.W.Date.now = () => now;
  const waiting = await e.send(input);
  assert.equal(waiting.deferred, true);
  assert.equal(waiting.reason, 'renderer-startup');
  assert.equal(e.calls.length, 0);
  e.W.Date.now = () => now + 10001;
  assert.match((await e.send(input)).error, /did not become ready/);
  assert.equal(e.calls.length, 0);
  e.W.customElements.define(
    'faceplate-partial',
    class extends e.W.HTMLElement {
      _renderContent(html) {
        this.innerHTML = html;
      }
    }
  );
  e.W.customElements.define('shreddit-post', class extends e.W.HTMLElement {});
  assert.equal((await e.send(input)).rendered, true);
  assert.equal(e.calls.length, 1);
});

test('missing navigation controller loads only validated bootstrap chunks supplied by the native grid', async (t) => {
  const html =
    '<main>Unrelated homepage</main><faceplate-loader src="concat:NativeGrid_1,NavController-2" data-prefix="en-US/"></faceplate-loader><div class="grid-container"><flex-left-nav-container id="left-sidebar-container"><button>Collapse Navigation</button></flex-left-nav-container></div>';
  const e = setup(t, { fetcher: async () => nativeResponse(html) }),
    target = navigationTarget(e, { controllerReady: false }),
    loads = [];
  e.W.SML = {
    load: async (...args) => {
      loads.push(args);
      e.W.customElements.define('flex-left-nav-container', class extends e.W.HTMLElement {});
    }
  };
  assert.equal(
    (await e.send({ action: 'render-navigation', username: 'Example', target: target.id })).rendered,
    true
  );
  assert.deepEqual(Array.from(loads[0][0]), ['NativeGrid_1', 'NavController-2']);
  assert.equal(loads[0][1], 'en-US/');
  assert.equal(target.querySelector('main,faceplate-loader'), null);
  assert.equal(target.textContent, 'Collapse Navigation');
});
test('invalid native navigation bootstrap cannot execute arbitrary scripts or report a functional controller', async (t) => {
  for (const [src, prefix] of [
    ['https://evil.test/code.js', 'en-US/'],
    ['concat:../bad', 'en-US/'],
    ['concat:Native', '../../'],
    ['concat:Native', 'en-US/']
  ]) {
    const e = setup(t, {
        fetcher: async () =>
          nativeResponse(
            `<faceplate-loader src="${src}" data-prefix="${prefix}"><script>bad()</script></faceplate-loader><div class="grid-container"><flex-left-nav-container id="left-sidebar-container"></flex-left-nav-container></div>`
          )
      }),
      target = navigationTarget(e, { controllerReady: false });
    let calls = 0;
    e.W.SML = {
      load: async () => {
        calls++;
      }
    };
    const result = await e.send({ action: 'render-navigation', username: 'Example', target: target.id });
    assert.equal(result.ok, false);
    assert.equal(target.childElementCount, 0);
    assert.equal(calls, src === 'concat:Native' && prefix === 'en-US/' ? 1 : 0);
  }
});

test('navigation preloads native eager modules before attaching sidebar text and never re-executes response scripts', async (t) => {
  let release;
  const e = setup(t, {
      fetcher: async () =>
        nativeResponse(
          '<flex-left-nav-container id="left-sidebar-container"><faceplate-loader loading="eager" src="concat:CommonNav_1,Section-2" data-prefix="en-US/"><script>bad()</script></faceplate-loader><a href="/">Home</a></flex-left-nav-container>'
        )
    }),
    target = navigationTarget(e),
    calls = [];
  e.W.SML = {
    load: (chunks, prefix) => {
      calls.push({ chunks: Array.from(chunks), prefix });
      return new Promise((r) => (release = r));
    }
  };
  const pending = e.send({
    action: 'render-navigation',
    username: 'Example',
    target: target.id,
    navigationLease: 'test'
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(target.childElementCount, 0);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].chunks, ['CommonNav_1', 'Section-2']);
  release();
  assert.equal((await pending).rendered, true);
  assert.equal(target.querySelector('script'), null);
  assert.equal(target.textContent, 'Home');
});
test('navigation leases and expiry prevent stale cache reuse beyond the current scope', async (t) => {
  const e = setup(t, {
      fetcher: async () =>
        nativeResponse(
          '<flex-left-nav-container id="left-sidebar-container">Native</flex-left-nav-container>'
        )
    }),
    target = navigationTarget(e);
  let now = 10000;
  e.W.Date.now = () => now;
  const input = {
    action: 'render-navigation',
    username: 'Example',
    target: target.id,
    navigationLease: 'first'
  };
  await e.send(input);
  await e.send(input);
  assert.equal(e.calls.length, 1);
  await e.send({ ...input, navigationLease: 'second' });
  assert.equal(e.calls.length, 2);
  now += 30001;
  await e.send({ ...input, navigationLease: 'second' });
  assert.equal(e.calls.length, 3);
});

function controlsTarget(e, id = 'rt-controls-fixture') {
  const main =
      e.W.document.querySelector('main') || e.W.document.body.appendChild(e.W.document.createElement('main')),
    target = e.W.document.createElement('div');
  target.id = id;
  target.dataset.rtUi = 'profile-controls';
  main.append(target);
  if (!e.W.customElements.get('faceplate-partial'))
    e.W.customElements.define(
      'faceplate-partial',
      class extends e.W.HTMLElement {
        _renderContent(html) {
          this.innerHTML = html;
        }
      }
    );
  return target;
}
test('missing native controls reuse only the first-party menu fragment and retarget current profile links', async (t) => {
  const html =
      fs
        .readFileSync('tests/fixtures/native-profile-controls.html', 'utf8')
        .replace('</svg></button>', '</svg>Feed options</button>') + '<main>Unrelated private feed</main>',
    e = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/?sort=top&t=day&feedViewType=compactView',
      fetcher: async () => nativeResponse(html)
    }),
    target = controlsTarget(e);
  const result = await e.send({ action: 'render-controls', username: 'Example', target: target.id });
  assert.equal(result.rendered, true);
  assert.equal(result.html, undefined);
  assert.equal(JSON.stringify(result).includes('private'), false);
  assert.equal(target.textContent.includes('Unrelated'), false);
  assert.ok(target.querySelector('shreddit-layout-event-setter rpl-dropdown[placement="bottom-start"]'));
  assert.equal(target.querySelector('button').getAttribute('aria-label'), 'Feed options');
  assert.ok(
    target.querySelector('button svg[icon-name="filter"]'),
    'Comments keeps the Feed options icon like Posts'
  );
  assert.equal(
    target.querySelector('button').textContent.trim(),
    'Feed options',
    'not replaced by the sort label'
  );
  assert.equal(target.querySelector('.main-menu-container > div').textContent.trim(), 'Feed options');
  const source = new URL(e.calls[0][0]);
  assert.equal(source.pathname, '/user/reddit/submitted/');
  assert.equal(source.searchParams.get('feedViewType'), 'compactView');
  for (const row of target.querySelectorAll('rpl-menu-item[href]'))
    assert.equal(
      new URL(row.getAttribute('href'), 'https://www.reddit.com').pathname,
      '/user/Example/comments/'
    );
  const second = controlsTarget(e, 'rt-controls-second');
  assert.equal(
    (await e.send({ action: 'render-controls', username: 'Example', target: second.id })).rendered,
    true
  );
  assert.equal(e.calls.length, 1);
});
test('native controls reject foreign targets, unsafe destinations and stale profile responses', async (t) => {
  let release;
  const e = setup(t, { fetcher: () => new Promise((r) => (release = r)) }),
    target = controlsTarget(e),
    input = { action: 'render-controls', username: 'Example', target: target.id };
  for (const value of [{ username: 'Other' }, { target: 'main' }, { target: 'rt-controls-missing' }])
    assert.equal((await e.send({ ...input, ...value })).ok, false);
  assert.equal(e.calls.length, 0);
  const pending = e.send(input);
  e.W.history.pushState({}, '', '/user/Other/');
  release(nativeResponse(fs.readFileSync('tests/fixtures/native-profile-controls.html', 'utf8')));
  assert.equal((await pending).ok, false);
  assert.equal(target.childElementCount, 0);
  const bad = setup(t, {
      fetcher: async () =>
        nativeResponse(
          fs
            .readFileSync('tests/fixtures/native-profile-controls.html', 'utf8')
            .replace('/user/reddit/submitted/?sort=new', 'https://evil.test/')
        )
    }),
    slot = controlsTarget(bad);
  assert.equal((await bad.send({ ...input, target: slot.id })).ok, false);
  assert.equal(slot.childElementCount, 0);
});
test('unavailable native cards honor the selected compact view without borrowing another card', async (t) => {
  const e = setup(t, {
      url: 'https://www.reddit.com/user/Example/submitted/?feedViewType=compactView',
      fetcher: async () => nativeResponse('<shreddit-post id="t3_abc12"></shreddit-post>')
    }),
    target = nativeTarget(e);
  await e.send({
    action: 'render-card',
    username: 'Example',
    kind: 'post',
    postId: 'abc12',
    target: target.id
  });
  assert.equal(new URL(e.calls[0][0]).searchParams.get('fvt'), 'compactView');
});

test('demand-driven profile reads do not pause at the former eight-read window', async (t) => {
  const e = setup(t);
  const now = e.W.Date.now();
  e.W.Date.now = () => now;
  for (let i = 0; i < 16; i++)
    assert.equal(
      (await e.send({ action: 'profile', username: 'Example', kind: 'post', sort: 'new' })).ok,
      true
    );
  assert.equal(e.calls.length, 16);
});
test("Comments keeps the fetched Feed options trigger and menu, leaving Reddit's sort button alone", async (t) => {
  const html = fs.readFileSync('tests/fixtures/native-profile-controls.html', 'utf8'),
    e = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/?feedViewType=compactView',
      fetcher: async () => nativeResponse(html)
    }),
    target = controlsTarget(e),
    sort = e.W.document.createElement('shreddit-sort-dropdown');
  sort.attachShadow({ mode: 'open' }).innerHTML =
    '<button aria-label="Sort by: New" class="button button-small button-plain"><span>New</span><svg icon-name="caret-down"></svg></button>';
  target.before(sort);
  const result = await e.send({ action: 'render-controls', username: 'Example', target: target.id });
  assert.equal(result.rendered, true);
  const trigger = target.querySelector('button');
  assert.equal(trigger.getAttribute('aria-label'), 'Feed options');
  assert.ok(trigger.querySelector('svg[icon-name="filter"]'));
  assert.equal(trigger.getAttribute('aria-expanded'), null);
  assert.equal(sort.shadowRoot.querySelector('button').getAttribute('aria-label'), 'Sort by: New');
  const menu = target.querySelector('.main-menu-container');
  assert.deepEqual(
    [...menu.children].map((n) => n.getAttribute('aria-label') || n.textContent.trim()),
    ['Feed options', 'New', 'Top'],
    'the View section does not apply to Comments'
  );
  const sortLink = menu.querySelector('rpl-menu-item[href]');
  assert.equal(
    new URL(sortLink.getAttribute('href'), 'https://www.reddit.com').pathname,
    '/user/Example/comments/'
  );
});
test("Comments keeps Reddit's View section when the page shows its own layout control", async (t) => {
  const html = fs.readFileSync('tests/fixtures/native-profile-controls.html', 'utf8'),
    e = setup(t, {
      url: 'https://www.reddit.com/user/Example/comments/',
      fetcher: async () => nativeResponse(html)
    }),
    target = controlsTarget(e),
    layout = e.W.document.createElement('shreddit-layout-switcher');
  target.before(layout);
  await e.send({ action: 'render-controls', username: 'Example', target: target.id });
  assert.deepEqual(
    [...target.querySelector('.main-menu-container').children].map(
      (n) => n.getAttribute('aria-label') || n.textContent.trim()
    ),
    ['Feed options', 'New', 'Top', 'View', 'Compact']
  );
});

const statusPost = (id = 'abc12', extra = '', body = 'Public text', author = 'Example') =>
  `<shreddit-post id="t3_${id}" author="${author}" post-title="Synthetic public title" created-timestamp="2026-10-20T12:00:00Z" ${extra}><div slot="text-body">${body}</div><input name="csrf_token" value="synthetic-private"></shreddit-post>`;
test('archive status uses authenticated native fragments, returning only compact evidence', async (t) => {
  const e = setup(t, {
    fetcher: async () => nativeResponse(statusPost('abc12', 'item-state="REMOVED"', '[removed]'))
  });
  const result = await e.send({ action: 'status', username: 'Example', kind: 'post', ids: ['abc12'] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.statuses, [
    { fullname: 't3_abc12', status: 'removed', author: 'Example', over18: false, spoiler: false }
  ]);
  assert.deepEqual(result.unknownIds, []);
  assert.equal(result.incomplete, false);
  assert.equal(JSON.stringify(result).includes('synthetic-private'), false);
  assert.equal(JSON.stringify(result).includes('Public text'), false);
  assert.equal(result.via, 'native');
  const [url, options] = e.calls[0];
  assert.equal(new URL(url).pathname, '/svc/shreddit/partial-feed-post/t3_abc12');
  assert.equal(options.credentials, 'include');
  assert.equal(options.redirect, 'error');
  assert.equal(options.method, 'GET');
  assert.equal(e.calls.length, 1, 'no legacy /api/info.json read precedes the fragment');
});
test('status batches keep missing, denied, mismatched and gated fragments unknown without treating empty or link posts as deleted', async (t) => {
  const e = setup(t, {
    fetcher: async (url) => {
      const id = new URL(url).pathname.split('_').pop();
      return id === 'denied'
        ? nativeResponse('', 403)
        : nativeResponse(
            id === 'missing'
              ? '<div>No item</div>'
              : id === 'foreign'
                ? statusPost(id, '', '', 'Other')
                : id === 'gated'
                  ? statusPost(id, 'item-state="blocked"', '')
                  : id === 'link'
                    ? statusPost(id, 'post-type="link"', '')
                    : id === 'account'
                      ? statusPost(id, 'is-author-deleted', '')
                      : statusPost(id, 'deleted', '[deleted]', '[deleted]')
          );
    }
  });
  const result = await e.send({
    action: 'status',
    username: 'Example',
    kind: 'post',
    ids: ['denied', 'missing', 'foreign', 'gated', 'link', 'account', 'deleted']
  });
  assert.equal(result.ok, true);
  assert.equal(result.incomplete, true);
  assert.deepEqual(
    new Set(result.unknownIds),
    new Set(['t3_denied', 't3_missing', 't3_foreign', 't3_gated'])
  );
  assert.equal(result.statuses.find((p) => p.fullname === 't3_link').status, 'available');
  assert.equal(result.statuses.find((p) => p.fullname === 't3_account').status, 'available');
  assert.equal(result.statuses.find((p) => p.fullname === 't3_deleted').status, 'deleted');
});
test('status identity and route validation refuses arbitrary destinations and post-detail requests before any fetch', async (t) => {
  const e = setup(t);
  for (const input of [
    { username: 'Other' },
    { ids: ['../bad'] },
    { ids: [] },
    { ids: Array(26).fill('abc12') },
    { kind: 'anything' },
    { username: 'https://evil.test' }
  ])
    assert.equal(
      (await e.send({ action: 'status', username: 'Example', kind: 'post', ids: ['abc12'], ...input })).ok,
      false
    );
  assert.equal(e.calls.length, 0);
  const detail = setup(t, { url: 'https://www.reddit.com/comments/abc12/title/' });
  assert.equal(
    (await detail.send({ action: 'status', username: 'Example', kind: 'post', ids: ['abc12'] })).ok,
    false
  );
  assert.equal(detail.calls.length, 0);
});
test('status checks share native render evidence, deduplicate IDs and expire their bounded cache', async (t) => {
  const e = setup(t, { fetcher: async () => nativeResponse(statusPost()) }),
    slot = nativeTarget(e);
  let now = 10000;
  e.W.Date.now = () => now;
  assert.equal(
    (
      await e.send({
        action: 'render-card',
        username: 'Example',
        kind: 'post',
        postId: 'abc12',
        target: slot.id
      })
    ).rendered,
    true
  );
  const input = { action: 'status', username: 'Example', kind: 'post', ids: ['abc12', 't3_abc12'] };
  assert.equal((await e.send(input)).statuses.length, 1);
  assert.equal(e.calls.length, 1);
  now += 30001;
  assert.equal((await e.send(input)).statuses[0].status, 'available');
  assert.equal(e.calls.length, 2);
});
test('native comment status checks require their exact t1 identity and accept explicit tombstones with no archived body', async (t) => {
  const e = setup(t, {
    fetcher: async () =>
      nativeResponse(
        '<shreddit-profile-comment comment-id="t1_19rktoupyflj9" author="[deleted]" item-state="DELETED"><div class="md">[deleted]</div></shreddit-profile-comment>'
      )
  });
  const result = await e.send({
    action: 'status',
    username: 'Example',
    kind: 'comment',
    ids: ['19rktoupyflj9']
  });
  assert.equal(result.statuses[0].fullname, 't1_19rktoupyflj9');
  assert.equal(result.statuses[0].status, 'deleted');
  assert.equal(new URL(e.calls[0][0]).pathname, '/svc/shreddit/comment/t1_19rktoupyflj9');
  assert.equal(new URL(e.calls[0][0]).searchParams.get('isProfile'), 'true');
});
test('status batch limits concurrent native requests to two and abandons a changed route', async (t) => {
  let running = 0,
    maximum = 0;
  const pending = [],
    e = setup(t, {
      fetcher: (url) => {
        running++;
        maximum = Math.max(maximum, running);
        return new Promise((resolve) =>
          pending.push(() => {
            running--;
            resolve(nativeResponse(statusPost(new URL(url).pathname.split('_').pop())));
          })
        );
      }
    });
  const read = e.send({ action: 'status', username: 'Example', kind: 'post', ids: ['one', 'two', 'three'] });
  await new Promise((r) => setImmediate(r));
  assert.equal(pending.length, 2);
  pending.shift()();
  await new Promise((r) => setImmediate(r));
  assert.equal(pending.length, 2);
  assert.equal(maximum, 2);
  e.W.history.pushState({}, '', '/user/Other/');
  for (const finish of pending) finish();
  assert.match((await read).error, /Page changed/);
  assert.equal(e.calls.length, 3);
});
test('native status rate limiting stops the batch without automatic retries and preserves unknown evidence', async (t) => {
  const e = setup(t, {
    fetcher: async () => ({ ok: false, status: 429, headers: new Headers({ 'Retry-After': '30' }) })
  });
  const result = await e.send({
    action: 'status',
    username: 'Example',
    kind: 'post',
    ids: ['one', 'two', 'three', 'four']
  });
  assert.equal(result.ok, true);
  assert.equal(result.statuses.length, 0);
  assert.equal(result.unknownIds.length, 4);
  assert.ok(e.calls.length <= 2);
  assert.match(
    (await e.send({ action: 'status', username: 'Example', kind: 'post', ids: ['one'] })).error,
    /asked us to wait/
  );
});
test('status reuses genuine native DOM but never trusts archive-generated cards as current evidence', async (t) => {
  const e = setup(t, { fetcher: async () => nativeResponse('', 403) });
  e.W.document.body.innerHTML =
    '<main>' +
    statusPost('native', 'item-state="removed"', '[removed]') +
    '<div data-rt-ui="activity-item">' +
    statusPost('archive', 'deleted', '[deleted]') +
    '</div></main>';
  const result = await e.send({
    action: 'status',
    username: 'Example',
    kind: 'post',
    ids: ['native', 'archive']
  });
  assert.equal(result.statuses.length, 1);
  assert.equal(result.statuses[0].fullname, 't3_native');
  assert.deepEqual(result.unknownIds, ['t3_archive']);
  assert.equal(e.calls.length, 1);
  assert.equal(new URL(e.calls[0][0]).pathname, '/svc/shreddit/partial-feed-post/t3_archive');
});
test('a stalled native status batch returns unknown IDs and aborts its unshared authenticated reads', async (t) => {
  const signals = [],
    e = setup(t, {
      fetcher: (url, options) => {
        signals.push(options.signal);
        return new Promise((resolve, reject) =>
          options.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true })
        );
      }
    });
  e.W.setTimeout = (fn, delay) => {
    if (delay === 4000) return 0;
    assert.equal(delay, 10000);
    queueMicrotask(fn);
    return 1;
  };
  const result = await e.send({
    action: 'status',
    username: 'Example',
    kind: 'post',
    ids: ['one', 'two', 'three']
  });
  assert.equal(result.ok, true);
  assert.equal(result.timedOut, true);
  assert.deepEqual(result.statuses, []);
  assert.deepEqual(result.unknownIds, ['t3_one', 't3_two', 't3_three']);
  assert.equal(result.incomplete, true);
  assert.equal(signals.length, 2, 'two status workers were reading when the deadline passed');
  assert.ok(signals.every((signal) => signal.aborted));
  assert.equal(e.calls.length, 2);
});
test('archive status joins both busy native renders and waits for remaining capacity without false unknown results', async (t) => {
  const pending = [],
    e = setup(t, {
      fetcher: (url) =>
        new Promise((resolve) =>
          pending.push({
            id: new URL(url).pathname.split('_').pop(),
            finish: () => resolve(nativeResponse(statusPost(new URL(url).pathname.split('_').pop())))
          })
        )
    });
  const one = nativeTarget(e, { id: 'one', target: 'rt-native-one' }),
    two = nativeTarget(e, { id: 'two', target: 'rt-native-two' }),
    render = (id) =>
      e.send({
        action: 'render-card',
        username: 'Example',
        kind: 'post',
        postId: id,
        target: id === 'one' ? one.id : two.id
      });
  const r1 = render('one'),
    r2 = render('two'),
    status = e.send({ action: 'status', username: 'Example', kind: 'post', ids: ['one', 'two', 'three'] });
  assert.equal(e.calls.length, 2);
  assert.equal(pending.length, 2);
  pending.splice(0).forEach((read) => read.finish());
  await new Promise((r) => setImmediate(r));
  assert.equal(pending.length, 1);
  assert.equal(pending[0].id, 'three');
  pending.shift().finish();
  assert.equal((await r1).rendered, true);
  assert.equal((await r2).rendered, true);
  const result = await status;
  assert.equal(result.statuses.length, 3);
  assert.deepEqual(result.unknownIds, []);
  assert.equal(e.calls.length, 3);
});
test('status fetched fragments render through Reddit native components without a second endpoint read', async (t) => {
  const e = setup(t, { fetcher: async () => nativeResponse(statusPost()) }),
    result = await e.send({ action: 'status', username: 'Example', kind: 'post', ids: ['abc12'] });
  assert.equal(result.statuses[0].status, 'available');
  const target = nativeTarget(e);
  assert.equal(
    (
      await e.send({
        action: 'render-card',
        username: 'Example',
        kind: 'post',
        postId: 'abc12',
        target: target.id
      })
    ).rendered,
    true
  );
  assert.equal(e.calls.length, 1);
  assert.equal(
    target.querySelector('faceplate-partial').src,
    '/svc/shreddit/partial-feed-post/t3_abc12?pvc=ProfileFeed2&fvt=cardView'
  );
  assert.equal(target.querySelector('shreddit-post').getAttribute('author'), 'Example');
});
test('a comment Reddit answers with an empty shell is deleted; removed comments still get a card', async (t) => {
  // Reddit renders a comment its author deleted exactly like an ID that never existed: no card at all.
  const shell =
    '<faceplate-loader></faceplate-loader><ac-dispatch></ac-dispatch><script>SML.load([])</script>';
  const card = (id, body) =>
    `<shreddit-profile-comment comment-id="${id}" author="[deleted]"><faceplate-timeago ts="2026-10-20T12:00:00Z"></faceplate-timeago><div class="md">${body}</div></shreddit-profile-comment>`;
  const e = setup(t, {
    fetcher: async (url) => {
      const id = new URL(url).pathname.split('/').pop();
      return id === 't1_gone'
        ? nativeResponse(shell)
        : id === 't1_modded'
          ? nativeResponse(card(id, '[removed]'))
          : id === 't1_other'
            ? nativeResponse(card('t1_elsewhere', 'Synthetic'))
            : nativeResponse('', 403);
    }
  });
  const result = await e.send({
    action: 'status',
    username: 'Example',
    kind: 'comment',
    ids: ['gone', 'modded', 'other', 'denied']
  });
  const by = (id) => result.statuses.find((p) => p.fullname === id)?.status;
  assert.equal(by('t1_gone'), 'deleted');
  assert.equal(by('t1_modded'), 'removed');
  // A card for another comment, or a refused read, proves nothing about this one.
  assert.deepEqual(new Set(result.unknownIds), new Set(['t1_other', 't1_denied']));
});
test('observed UNMODERATED comment state verifies available content, retaining unknown for unfamiliar states', async (t) => {
  const e = setup(t, {
    fetcher: async (url) =>
      nativeResponse(
        `<shreddit-profile-comment comment-id="${new URL(url).pathname.split('/').pop()}" author="Example" item-state="${new URL(url).pathname.includes('normal') ? 'UNMODERATED' : 'GATED_NEW_STATE'}"><faceplate-timeago ts="2026-10-20T12:00:00Z"></faceplate-timeago><div class="md">Synthetic public comment</div></shreddit-profile-comment>`
      )
  });
  const result = await e.send({
    action: 'status',
    username: 'Example',
    kind: 'comment',
    ids: ['normal', 'unknown']
  });
  assert.equal(result.statuses.length, 1);
  assert.equal(result.statuses[0].status, 'available');
  assert.deepEqual(result.unknownIds, ['t1_unknown']);
});
test('status workers wait for unrelated busy native cards instead of skipping all remaining IDs', async (t) => {
  const pending = [],
    e = setup(t, {
      fetcher: (url) =>
        new Promise((resolve) =>
          pending.push(() => resolve(nativeResponse(statusPost(new URL(url).pathname.split('_').pop()))))
        )
    });
  const one = nativeTarget(e, { id: 'one', target: 'rt-native-one' }),
    two = nativeTarget(e, { id: 'two', target: 'rt-native-two' }),
    r1 = e.send({ action: 'render-card', username: 'Example', kind: 'post', postId: 'one', target: one.id }),
    r2 = e.send({ action: 'render-card', username: 'Example', kind: 'post', postId: 'two', target: two.id }),
    status = e.send({ action: 'status', username: 'Example', kind: 'post', ids: ['three', 'four'] });
  assert.equal(e.calls.length, 2);
  pending.splice(0).forEach((finish) => finish());
  await new Promise((r) => setImmediate(r));
  assert.equal(e.calls.length, 4);
  pending.splice(0).forEach((finish) => finish());
  await Promise.all([r1, r2]);
  const result = await status;
  assert.equal(result.statuses.length, 2);
  assert.deepEqual(result.unknownIds, []);
});
test('a status timeout releases its consumer without aborting a native render sharing the same request', async (t) => {
  let finish, physicalSignal;
  const e = setup(t, {
      fetcher: (url, options) => {
        physicalSignal = options.signal;
        return new Promise((resolve) => (finish = () => resolve(nativeResponse(statusPost()))));
      }
    }),
    timers = [];
  e.W.setTimeout = (fn, ms) => (ms === 4000 ? 0 : timers.push(fn));
  e.W.clearTimeout = () => {};
  const status = e.send({ action: 'status', username: 'Example', kind: 'post', ids: ['abc12'] }),
    target = nativeTarget(e),
    render = e.send({
      action: 'render-card',
      username: 'Example',
      kind: 'post',
      postId: 'abc12',
      target: target.id
    });
  assert.equal(e.calls.length, 1);
  await new Promise((r) => setImmediate(r));
  timers[0]();
  const result = await status;
  assert.equal(result.ok, true);
  assert.equal(result.timedOut, true);
  assert.deepEqual(result.unknownIds, ['t3_abc12']);
  assert.equal(physicalSignal.aborted, false);
  finish();
  assert.equal((await render).rendered, true);
  assert.equal(e.calls.length, 1);
});
test('a render timeout cannot abort the status consumer that joined its native fragment request', async (t) => {
  let finish, physicalSignal;
  const e = setup(t, {
      fetcher: (url, options) => {
        physicalSignal = options.signal;
        return new Promise((resolve) => (finish = () => resolve(nativeResponse(statusPost()))));
      }
    }),
    target = nativeTarget(e),
    timers = [];
  e.W.setTimeout = (fn, ms) => (ms === 4000 ? 0 : timers.push(fn));
  e.W.clearTimeout = () => {};
  const render = e.send({
      action: 'render-card',
      username: 'Example',
      kind: 'post',
      postId: 'abc12',
      target: target.id
    }),
    status = e.send({ action: 'status', username: 'Example', kind: 'post', ids: ['abc12'] });
  assert.equal(e.calls.length, 1);
  await new Promise((r) => setImmediate(r));
  timers[0]();
  assert.match((await render).error, /timed out/);
  assert.equal(physicalSignal.aborted, false);
  finish();
  const result = await status;
  assert.equal(result.statuses[0].status, 'available');
  assert.deepEqual(result.unknownIds, []);
  assert.equal(target.childElementCount, 0);
  assert.equal(e.calls.length, 1);
});
test('a status batch timeout retains finished proofs and reports every unresolved or unstarted ID as unknown', async (t) => {
  const signals = [],
    e = setup(t, {
      fetcher: (url, options) => {
        if (new URL(url).pathname.endsWith('t3_one')) return nativeResponse(statusPost('one'));
        signals.push(options.signal);
        return new Promise((resolve, reject) =>
          options.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true })
        );
      }
    }),
    timers = [];
  e.W.setTimeout = (fn, ms) => (ms === 4000 ? 0 : timers.push(fn));
  e.W.clearTimeout = () => {};
  const status = e.send({
    action: 'status',
    username: 'Example',
    kind: 'post',
    ids: ['one', 'two', 'three', 'four']
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(e.calls.length, 3);
  timers[0]();
  const result = await status;
  assert.equal(result.ok, true);
  assert.equal(result.timedOut, true);
  assert.deepEqual(
    result.statuses.map((p) => p.fullname),
    ['t3_one']
  );
  assert.deepEqual(result.unknownIds, ['t3_two', 't3_three', 't3_four']);
  assert.ok(signals.every((signal) => signal.aborted));
  assert.equal(e.calls.length, 3);
});
test('a changed route never receives partial status proofs when a batch deadline expires', async (t) => {
  const e = setup(t, {
      fetcher: (url, options) =>
        new URL(url).pathname.endsWith('t3_one')
          ? nativeResponse(statusPost('one'))
          : new Promise((resolve, reject) =>
              options.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true })
            )
    }),
    timers = [];
  e.W.setTimeout = (fn, ms) => (ms === 4000 ? 0 : timers.push(fn));
  e.W.clearTimeout = () => {};
  const status = e.send({ action: 'status', username: 'Example', kind: 'post', ids: ['one', 'two'] });
  await new Promise((resolve) => setImmediate(resolve));
  e.W.history.pushState({}, '', '/user/Other/');
  timers[0]();
  const result = await status;
  assert.equal(result.ok, false);
  assert.match(result.error, /Page changed/);
  assert.equal(result.statuses, undefined);
});

test('Deleted can check Reddit fragments without a render target or legacy info read', async (t) => {
  const e = setup(t, {
    fetcher: async (url) => nativeResponse(statusPost(new URL(url).pathname.split('_').pop()))
  });
  const result = await e.send({
    action: 'status',
    username: 'Example',
    kind: 'post',
    ids: ['one', 'two'],
    nativeOnly: true
  });
  assert.deepEqual(
    e.calls.map(([url]) => new URL(url).pathname),
    ['/svc/shreddit/partial-feed-post/t3_one', '/svc/shreddit/partial-feed-post/t3_two']
  );
  assert.equal(result.statuses.length, 2);
  assert.equal(e.W.document.querySelector('[data-rt-ui="activity-item"]'), null);
});
test('blocked-profile Deleted checks use the signed-out fragment without attaching it', async (t) => {
  const e = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  const browser = publicBrowserMock(
    e,
    () => '<shreddit-post id="t3_gone" author="BlockedUser" item-state="removed"></shreddit-post>'
  );
  const result = await e.send({
    action: 'status',
    username: 'BlockedUser',
    kind: 'post',
    ids: ['gone'],
    nativeOnly: true,
    anonymous: true
  });
  assert.equal(result.statuses[0].status, 'removed');
  assert.equal(browser.length, 1);
  assert.equal(e.calls.length, 0);
  assert.equal(e.W.document.getElementById('t3_gone'), null);
});
function stalledNativeReads(t) {
  const pending = [];
  let running = 0,
    maximum = 0;
  const e = setup(t, {
    fetcher: (url) => {
      running++;
      maximum = Math.max(maximum, running);
      const fullname = new URL(url).pathname.split('/').pop(),
        comment = fullname.startsWith('t1_');
      return new Promise((resolve) =>
        pending.push(() => {
          running--;
          resolve(
            nativeResponse(
              comment
                ? `<shreddit-profile-comment comment-id="${fullname}" author="Example"><faceplate-timeago ts="2026-10-20T12:00:00Z"></faceplate-timeago><div class="md">Synthetic comment</div></shreddit-profile-comment>`
                : statusPost(fullname.slice(3))
            )
          );
        })
      );
    }
  });
  const render = (kind, id) => {
    const target = nativeTarget(e, { kind, id, target: 'rt-native-' + kind + '-' + id });
    return e.send({ action: 'render-card', username: 'Example', kind, postId: id, target: target.id });
  };
  return { e, pending, render, maximum: () => maximum };
}
test('four native comment renders can load together while a fifth request defers', async (t) => {
  const { e, pending, render, maximum } = stalledNativeReads(t),
    reads = ['one', 'two', 'three', 'four'].map((id) => render('comment', id));
  assert.equal(e.calls.length, 4);
  assert.equal((await render('comment', 'five')).deferred, true);
  assert.equal(e.calls.length, 4);
  assert.equal(maximum(), 4);
  pending.splice(0).forEach((finish) => finish());
  for (const result of await Promise.all(reads)) {
    assert.equal(result.rendered, true);
    assert.equal(result.html, undefined);
  }
});
test('post renders retain two physical slots while comments can use the remaining shared capacity', async (t) => {
  const { e, pending, render, maximum } = stalledNativeReads(t),
    posts = [render('post', 'one'), render('post', 'two')];
  assert.equal((await render('post', 'three')).deferred, true);
  assert.equal(e.calls.length, 2);
  const comments = [render('comment', 'four'), render('comment', 'five')];
  assert.equal(e.calls.length, 4);
  assert.equal((await render('comment', 'six')).deferred, true);
  assert.equal(maximum(), 4);
  pending.splice(0).forEach((finish) => finish());
  for (const result of await Promise.all([...posts, ...comments])) assert.equal(result.rendered, true);
});
test('two status workers and native comment renders share a four-read physical budget', async (t) => {
  const { e, pending, render, maximum } = stalledNativeReads(t),
    status = e.send({ action: 'status', username: 'Example', kind: 'comment', ids: ['one', 'two', 'three'] }),
    cards = [render('comment', 'four'), render('comment', 'five')];
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(e.calls.length, 4);
  assert.equal((await render('comment', 'six')).deferred, true);
  assert.equal(maximum(), 4);
  pending.splice(0).forEach((finish) => finish());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(e.calls.length, 5, 'the next status item starts only after capacity is released');
  assert.equal(pending.length, 1);
  pending.splice(0).forEach((finish) => finish());
  assert.equal((await status).statuses.length, 3);
  for (const result of await Promise.all(cards)) assert.equal(result.rendered, true);
  assert.equal(maximum(), 4);
});
test('a status worker waits when three comment renders leave only one physical slot', async (t) => {
  const { e, pending, render, maximum } = stalledNativeReads(t),
    cards = ['one', 'two', 'three'].map((id) => render('comment', id)),
    status = e.send({ action: 'status', username: 'Example', kind: 'comment', ids: ['four', 'five'] });
  assert.equal(e.calls.length, 4);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(e.calls.length, 4, 'three renders and one status read fill the budget');
  pending.shift()();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(e.calls.length, 5);
  assert.equal(maximum(), 4);
  pending.splice(0).forEach((finish) => finish());
  assert.equal((await status).statuses.length, 2);
  for (const result of await Promise.all(cards)) assert.equal(result.rendered, true);
  assert.equal(maximum(), 4);
});
test('native status recognizes Reddit’s current deletion notices, removal banners and removed titles', async (t) => {
  const comment = (id, flags, text) =>
    `<shreddit-profile-comment comment-id="t1_${id}" author="[deleted]" ${flags} created-timestamp="2026-10-20T12:00:00Z"><div><div><p>${text}</p></div></div></shreddit-profile-comment>`;
  const pages = {
    t1_cdel: comment('cdel', 'is-comment-deleted', 'Comment deleted by user'),
    t1_crem: comment('crem', 'is-comment-deleted', 'Comment removed by moderator'),
    t3_prem: `<shreddit-post id="t3_prem" author="Example" post-title="[ Removed by moderator ]" post-type="link" created-timestamp="2026-10-20T12:00:00Z"><h1 slot="title">[ Removed by moderator ]</h1><div slot="post-removed-banner">Sorry, this post has been removed by the moderators.</div></shreddit-post>`
  };
  const e = setup(t, {
    fetcher: async (url) => {
      const u = new URL(url);
      return nativeResponse(pages[u.pathname.split('/').pop()] || '<div></div>');
    }
  });
  const comments = await e.send({
      action: 'status',
      username: 'Example',
      kind: 'comment',
      ids: ['cdel', 'crem']
    }),
    post = await e.send({ action: 'status', username: 'Example', kind: 'post', ids: ['prem'] });
  const status = Object.fromEntries(
    [...comments.statuses, ...post.statuses].map((s) => [s.fullname, s.status])
  );
  assert.equal(status.t1_cdel, 'deleted');
  assert.equal(status.t1_crem, 'removed');
  assert.equal(status.t3_prem, 'removed');
});
test('user hover cards supply only a Reddit-hosted https profile picture, cached per name', async (t) => {
  const card = (src) => `<div><span avatar><img src="${src}" alt="User avatar"></span><p>karma</p></div>`;
  let src = 'https://styles.redditmedia.com/t5_1/styles/profileIcon_x.png';
  const e = setup(t, { fetcher: async (url) => nativeResponse(card(src)) });
  const first = await e.send({ action: 'user-avatar', username: 'Someone' });
  assert.equal(first.avatar, 'https://styles.redditmedia.com/t5_1/styles/profileIcon_x.png');
  assert.equal(new URL(e.calls[0][0]).pathname, '/svc/shreddit/user-hover-card/Someone');
  assert.equal(e.calls[0][1].credentials, 'include');
  assert.equal(e.calls[0][1].redirect, 'error');
  assert.match(e.calls[0][1].headers.Accept, /text\/vnd\.reddit\.partial\+html/);
  assert.equal(e.calls.length, 1);
  await e.send({ action: 'user-avatar', username: 'someone' });
  assert.equal(e.calls.length, 1, 'cached per username');
  src = 'https://evil.example/track.png';
  assert.equal(
    (await e.send({ action: 'user-avatar', username: 'Other' })).avatar,
    '',
    'foreign image hosts are rejected'
  );
  assert.equal((await e.send({ action: 'user-avatar', username: 'bad name!' })).ok, false);
});

test('comment avatar lookup uses the hover card headshot and reuses exact native signed SVG URLs', async (t) => {
  const head =
      'https://styles.redditmedia.com/t5_1/styles/profileIcon_example.png?width=256&height=256&crop=256:256,smart&s=synthetic',
    body = 'https://i.redd.it/snoovatar/avatars/example.png';
  const card = `<div class="hover-card"><span avatar><img alt="User avatar" src="${head}"></span><img alt="avatar body" src="${body}"><p>1,234 karma</p></div>`;
  const e = setup(t, { fetcher: async () => nativeResponse(card) });
  assert.equal((await e.send({ action: 'user-avatar', username: 'Example' })).avatar, head);
  assert.equal(e.calls.length, 1);
  assert.equal(e.calls[0][1].redirect, 'error');
  const signed =
    'https://cf.preview.redd.it/snoovatar/avatars/example-headshot.png?width=64&height=64&crop=smart&auto=webp&s=synthetic';
  const comment = e.W.document.createElement('shreddit-comment');
  comment.setAttribute('author', 'Example');
  comment.innerHTML = '<div slot="commentAvatar"><svg><image></image></svg></div>';
  comment.querySelector('image').setAttribute('href', signed);
  e.W.document.body.append(comment);
  assert.equal((await e.send({ action: 'user-avatar', username: 'example' })).avatar, signed);
  assert.equal(e.calls.length, 1, 'native signed URL needs no lookup');
});

test('avatar lookup never requests about.json and prefers the [avatar] headshot over other images', async (t) => {
  const head = 'https://styles.redditmedia.com/t5_1/styles/profileIcon_example.png',
    other = 'https://i.redd.it/awards/gold.png';
  const e = setup(t, {
    fetcher: async () =>
      nativeResponse(
        `<div><img alt="avatar badge" src="${other}"><span avatar><img src="${head}" alt=""></span></div>`
      )
  });
  assert.equal((await e.send({ action: 'user-avatar', username: 'Example' })).avatar, head);
  for (const name of ['Deleted1', 'Suspended1']) await e.send({ action: 'user-avatar', username: name });
  assert.equal(
    e.calls.every(
      ([url]) =>
        !/about\.json/.test(url) && new URL(url).pathname.startsWith('/svc/shreddit/user-hover-card/')
    ),
    true
  );
});

test('deleted and suspended hover cards have no headshot and keep the native default', async (t) => {
  const cards = {
    Gone: '<div class="p-md"><p>This account has been deleted.</p></div>',
    Banned: '<div class="p-md"><p>u/Banned has been suspended.</p></div>'
  };
  const e = setup(t, {
    fetcher: async (url) => nativeResponse(cards[decodeURIComponent(new URL(url).pathname.split('/').pop())])
  });
  for (const name of Object.keys(cards))
    assert.equal((await e.send({ action: 'user-avatar', username: name })).avatar, '');
  await e.send({ action: 'user-avatar', username: 'Gone' });
  assert.equal(e.calls.length, 2, 'a missing headshot is cached too');
});

test('a failed hover card read returns no avatar and is retried after a short cache', async (t) => {
  let ok = false;
  const head = 'https://styles.redditmedia.com/t5_1/styles/profileIcon_late.png';
  const e = setup(t, {
    fetcher: async () =>
      ok ? nativeResponse('<span avatar><img src="' + head + '"></span>') : nativeResponse('', 503)
  });
  assert.equal((await e.send({ action: 'user-avatar', username: 'Late' })).avatar, '');
  const now = e.W.Date.now();
  e.W.Date.now = () => now + 61000;
  ok = true;
  assert.equal((await e.send({ action: 'user-avatar', username: 'Late' })).avatar, head);
  assert.equal(e.calls.length, 2);
});

test('avatar lookup turns a full-body Snoovatar into its headshot, rejects foreign hosts and respects cooldowns', async (t) => {
  // The hover card lists a custom avatar as the full-body image; Reddit's comments use <id>-headshot.png.
  const full = 'https://i.redd.it/snoovatar/avatars/0a1b2c3d-4e5f-6789-abcd-ef0123456789.png?width=380';
  const e = setup(t, {
    fetcher: async () => nativeResponse('<img class="m-0" alt="u/Example avatar" src="' + full + '">')
  });
  assert.equal(
    (await e.send({ action: 'user-avatar', username: 'Example' })).avatar,
    'https://i.redd.it/snoovatar/avatars/0a1b2c3d-4e5f-6789-abcd-ef0123456789-headshot.png'
  );
  assert.equal(e.calls.length, 1);
  const foreign = setup(t, {
    fetcher: async () =>
      nativeResponse('<img alt="u/Example avatar" src="https://evil.example/snoovatar/avatars/x.png">')
  });
  assert.equal((await foreign.send({ action: 'user-avatar', username: 'Example' })).avatar, '');
  const rate = setup(t, { fetcher: async () => nativeResponse('', 429, { 'retry-after': '60' }) });
  const result = await rate.send({ action: 'user-avatar', username: 'Example' });
  assert.equal(result.deferred, true);
  assert.equal(rate.calls.length, 1);
  await rate.send({ action: 'user-avatar', username: 'Other' });
  assert.equal(rate.calls.length, 1);
});

test('changing an extension filter (rt_* params) mid-read is not a page change; other params still are', async (t) => {
  let resolve;
  const e = setup(t, { fetcher: () => new Promise((r) => (resolve = r)) });
  const pending = e.send({ action: 'status', username: 'Example', kind: 'post', ids: ['abc12'] });
  await new Promise((r) => setImmediate(r));
  e.W.history.replaceState(e.W.history.state, '', '/user/Example/?rt_date=year&rt_type=image');
  resolve(nativeResponse(statusPost('abc12', 'deleted', '[deleted]', '[deleted]')));
  const result = await pending;
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.doesNotMatch(String(result.error || ''), /Page changed/);
  let again;
  const f = setup(t, { fetcher: () => new Promise((r) => (again = r)) }),
    other = f.send({ action: 'status', username: 'Example', kind: 'post', ids: ['abc12'] });
  await new Promise((r) => setImmediate(r));
  f.W.history.replaceState(f.W.history.state, '', '/user/Example/?sort=top');
  again(nativeResponse(statusPost()));
  assert.equal((await other).ok, false);
});
test('profile search view: words join the author query, relevance sorts, and cursors stay bound to the query', async (t) => {
  const next = (q) =>
    '/svc/shreddit/search/?q=' +
    encodeURIComponent(q) +
    '&type=posts&sort=relevance&cursor=opaque_search_cursor';
  const e = setup(t, {
    url: 'https://www.reddit.com/user/Example/search/?q=cats',
    fetcher: async (url) => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => nativePostHtml({ next: next(new URL(url).searchParams.get('q')) })
    })
  });
  const first = await e.send({
    action: 'profile',
    username: 'Example',
    kind: 'post',
    query: 'cats "big dogs"',
    sort: 'relevance'
  });
  assert.equal(first.ok, true);
  const url = new URL(e.calls[0][0]);
  assert.equal(url.searchParams.get('q'), 'author:"Example" cats "big dogs"');
  assert.equal(url.searchParams.get('sort'), 'relevance');
  assert.equal(url.searchParams.has('t'), false);
  assert.ok(first.after, 'a relevance page continues');
  const second = await e.send({
    action: 'profile',
    username: 'Example',
    kind: 'post',
    query: 'cats "big dogs"',
    sort: 'relevance',
    after: first.after
  });
  assert.equal(second.ok, true);
  assert.equal(new URL(e.calls[1][0]).searchParams.get('cursor'), 'opaque_search_cursor');
  const other = await e.send({
    action: 'profile',
    username: 'Example',
    kind: 'post',
    query: 'dogs',
    sort: 'relevance',
    after: first.after
  });
  assert.equal(other.ok, false);
  assert.match(other.error, /Invalid Reddit page cursor/);
  const timed = await e.send({
    action: 'profile',
    username: 'Example',
    kind: 'post',
    query: 'cats',
    sort: 'comments',
    range: 'week'
  });
  assert.equal(timed.ok, true);
  assert.equal(new URL(e.calls[2][0]).searchParams.get('t'), 'week');
  assert.equal(new URL(e.calls[2][0]).searchParams.get('sort'), 'comments');
  const empty = await e.send({
    action: 'profile',
    username: 'Example',
    kind: 'post',
    query: '',
    sort: 'new'
  });
  assert.equal(empty.ok, true);
  assert.equal(new URL(e.calls[3][0]).searchParams.get('q'), 'author:"Example"');
});
test('profile search view rejects control characters, oversized words and relevance outside search mode', async (t) => {
  const e = setup(t, { url: 'https://www.reddit.com/user/Example/search/' });
  for (const input of [{ query: 'a\nb' }, { query: 'x'.repeat(301) }, { query: 5 }]) {
    const r = await e.send({ action: 'profile', username: 'Example', kind: 'post', ...input });
    assert.equal(r.ok, false);
  }
  const r = await e.send({ action: 'profile', username: 'Example', kind: 'post', sort: 'relevance' });
  assert.equal(r.ok, false);
  assert.equal(e.calls.length, 0);
});

test('search Feed options accepts relevance and keeps the search state in native View links', async (t) => {
  const html = fs.readFileSync('tests/fixtures/native-profile-controls.html', 'utf8'),
    e = setup(t, {
      url: 'https://www.reddit.com/user/Example/search/?q=synthetic&type=media&sort=relevance&t=week&rt_sub=Alpha',
      fetcher: async () => nativeResponse(html)
    }),
    target = controlsTarget(e);
  const result = await e.send({ action: 'render-controls', username: 'Example', target: target.id });
  assert.equal(result.rendered, true);
  const href = new URL(
    target.querySelector('rpl-menu-item[href*="feedViewType"]').getAttribute('href'),
    'https://www.reddit.com'
  );
  assert.equal(href.pathname, '/user/Example/search/');
  for (const [key, value] of Object.entries({
    q: 'synthetic',
    type: 'media',
    sort: 'relevance',
    t: 'week',
    rt_sub: 'Alpha',
    feedViewType: 'compactView'
  }))
    assert.equal(href.searchParams.get(key), value);
});
test('native card rendering ignores original cards hidden by the merged search view', async (t) => {
  const e = setup(t, {
      url: 'https://www.reddit.com/user/Example/search/',
      fetcher: async () =>
        nativeResponse(
          '<shreddit-post id="t3_abc12"><span slot="credit-bar">Native synthetic card</span></shreddit-post>'
        )
    }),
    slot = nativeTarget(e),
    original = e.W.document.createElement('div');
  original.setAttribute('data-rt-search-hidden', '');
  original.innerHTML = '<shreddit-post id="t3_abc12"></shreddit-post>';
  slot.before(original);
  const result = await e.send({
    action: 'render-card',
    username: 'Example',
    kind: 'post',
    postId: 'abc12',
    target: slot.id
  });
  assert.equal(result.rendered, true);
  assert.ok(slot.querySelector('shreddit-post'));
  assert.equal(original.isConnected, true);
});
test('scoped post search accepts the current post-title-text unit with the same identity checks', async (t) => {
  const html = nativePostHtml({ next: '' }).replace(
      'data-testid="post-title"',
      'data-testid="post-title-text"'
    ),
    e = setup(t, {
      url: 'https://www.reddit.com/user/Example/search/?q=synthetic',
      fetcher: async () => nativeResponse(html)
    });
  const result = await e.send({
    action: 'profile',
    username: 'Example',
    query: 'synthetic',
    sort: 'relevance'
  });
  assert.equal(result.ok, true);
  assert.equal(result.posts[0].fullname, 't3_abc12');
});

test('archived communities reuse native navigation without exposing homepage HTML', async (t) => {
  const e = setup(t, {
      url: 'https://www.reddit.com/r/gone/',
      fetcher: async () =>
        nativeResponse(
          '<main>Unrelated feed</main><flex-left-nav-container id="left-sidebar-container"><nav><a href="/">Home</a></nav></flex-left-nav-container>'
        )
    }),
    target = navigationTarget(e);
  target.dataset.rtUi = 'community-navigation';
  target.parentElement.dataset.rtUi = 'archive-subreddit';
  target.parentElement.dataset.rtSubreddit = 'gone';
  assert.equal(
    (await e.send({ action: 'render-navigation', subreddit: 'other', target: target.id })).ok,
    false
  );
  assert.equal(e.calls.length, 0);
  const result = await e.send({ action: 'render-navigation', subreddit: 'gone', target: target.id });
  assert.equal(result.rendered, true);
  assert.ok(target.querySelector('nav a'));
  assert.equal(target.querySelector('main'), null);
  assert.equal(result.html, undefined);
});
test('community navigation cannot attach a late response after switching communities', async (t) => {
  let resolve;
  const e = setup(t, {
      url: 'https://www.reddit.com/r/gone/',
      fetcher: () => new Promise((r) => (resolve = r))
    }),
    target = navigationTarget(e);
  target.dataset.rtUi = 'community-navigation';
  target.parentElement.dataset.rtUi = 'archive-subreddit';
  target.parentElement.dataset.rtSubreddit = 'gone';
  const answer = e.send({ action: 'render-navigation', subreddit: 'gone', target: target.id });
  e.W.history.pushState({}, '', '/r/other/');
  resolve(
    nativeResponse(
      '<flex-left-nav-container id="left-sidebar-container">Old sidebar</flex-left-nav-container>'
    )
  );
  assert.equal((await answer).ok, false);
  assert.equal(target.textContent.includes('Old sidebar'), false);
});
test('archived community navigation drops the home page’s server-rendered selection so no item is active', async (t) => {
  const html =
    '<flex-left-nav-container id="left-sidebar-container"><nav><left-nav-top-section home="" selectedpagetype="home"><template shadowrootmode="open"><a aria-current="page" class="selected">Home</a></template></left-nav-top-section></nav></flex-left-nav-container>';
  for (const defined of [true, false]) {
    const e = setup(t, { url: 'https://www.reddit.com/r/gone/', fetcher: async () => nativeResponse(html) }),
      target = navigationTarget(e);
    target.dataset.rtUi = 'community-navigation';
    target.parentElement.dataset.rtUi = 'archive-subreddit';
    target.parentElement.dataset.rtSubreddit = 'gone';
    if (defined) e.W.customElements.define('left-nav-top-section', class extends e.W.HTMLElement {});
    assert.equal(
      (await e.send({ action: 'render-navigation', subreddit: 'gone', target: target.id })).rendered,
      true
    );
    const top = target.querySelector('left-nav-top-section');
    assert.equal(top.getAttribute('selectedpagetype'), 'community');
    // Only a defined element can re-render itself; otherwise the snapshot is all there is.
    assert.equal(Boolean(top.querySelector('template')), !defined);
  }
});

test('community navigation seeds the native collapsed controller before connecting its markup', async (t) => {
  const e = setup(t, {
      url: 'https://www.reddit.com/r/example/comments/abc12/title/',
      fetcher: async () =>
        nativeResponse(
          '<flex-left-nav-container expanded="1" id="left-sidebar-container"><nav>Native sidebar</nav></flex-left-nav-container>'
        )
    }),
    target = navigationTarget(e);
  target.dataset.rtUi = 'community-navigation';
  const shell = target.parentElement;
  shell.dataset.rtUi = 'archive-subreddit';
  shell.dataset.rtSubreddit = 'example';
  shell.className = 'grid-container flex-nav-collapsed';
  const result = await e.send({ action: 'render-navigation', subreddit: 'example', target: target.id });
  assert.equal(result.rendered, true);
  const native = target.querySelector('flex-left-nav-container');
  assert.equal(native.getAttribute('expanded'), '0');
  assert.equal(native.getAttribute('parent-grid-selector'), '[data-rt-ui="archive-subreddit"]');
  assert.equal(native.hasAttribute('no-animate'), true);
});
test("native post search reads Reddit's newer content-preview cards and skips one unreadable card", async (t) => {
  // Live shape (2026-11): search-post-with-content-preview > sdui-post-unit holds the title and counters.
  const context = (id) =>
    JSON.stringify({
      post: { id: 't3_' + id, title: 'Public', nsfw: false, spoiler: false },
      profile: { name: 'Example' },
      subreddit: { name: 'example' }
    });
  const card = (id) =>
    `<search-telemetry-tracker view-events="search/view/post" data-faceplate-tracking-context='${context(id)}'><div data-testid="search-post-with-content-preview"><search-telemetry-tracker data-faceplate-tracking-context='${context(id)}'><h2><a data-testid="post-title" href="/r/example/comments/${id}/public/">Public</a></h2></search-telemetry-tracker><faceplate-timeago ts="2026-08-07T20:51:48.364000+0000"></faceplate-timeago><div data-testid="sdui-post-unit"><a data-testid="post-title-text" href="/r/example/comments/${id}/public/">Public</a><div data-testid="search-counter-row"><faceplate-number number="42"></faceplate-number><faceplate-number number="3"></faceplate-number></div></div></div></search-telemetry-tracker>`;
  const broken = `<search-telemetry-tracker view-events="search/view/post" data-faceplate-tracking-context='${context('zzz99')}'><div data-testid="something-new"></div></search-telemetry-tracker>`;
  const e = setup(t, {
    fetcher: async () =>
      nativeResponse(
        card('abc12') +
          broken +
          card('def34') +
          `<faceplate-partial loading="lazy" src='/svc/shreddit/search/?q=author%3A%22Example%22&type=posts&sort=new&cursor=opaque_post_cursor'></faceplate-partial>`
      )
  });
  const result = await e.send({ action: 'profile', username: 'Example' });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(
    result.posts.map((p) => p.id),
    ['abc12', 'def34']
  );
  assert.equal(result.posts[0].score, 42);
  assert.equal(result.posts[0].comments, 3);
  const none = setup(t, { fetcher: async () => nativeResponse(broken) });
  assert.match(
    (await none.send({ action: 'profile', username: 'Example' })).error,
    /format changed/,
    'a page with no readable card still reports it'
  );
});

test('Google referrer rule applies only to explicitly marked credential-free extension searches', async (t) => {
  const manifest = JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8'));
  assert.ok(manifest.permissions.includes('declarativeNetRequestWithHostAccess'));
  const all = manifest.declarative_net_request.rule_resources;
  assert.deepEqual(all.map((r) => r.id).sort(), ['logged_out_search_referrer', 'raffler_referer']);
  const resources = all.filter((r) => r.id === 'logged_out_search_referrer');
  assert.equal(resources[0].enabled, true);
  const rules = JSON.parse(fs.readFileSync('extension/' + resources[0].path, 'utf8'));
  assert.equal(rules.length, 1, 'the rule of the removed Firefox workaround is gone');
  const rule = rules[0],
    matches = new RegExp(rule.condition.regexFilter);
  assert.deepEqual(rule.action, {
    type: 'modifyHeaders',
    requestHeaders: [{ header: 'Referer', operation: 'set', value: 'https://www.google.com/' }]
  });
  assert.deepEqual(rule.condition.initiatorDomains, ['reddit.com']);
  assert.deepEqual(rule.condition.resourceTypes, ['xmlhttprequest']);
  assert.deepEqual(rule.condition.requestMethods, ['get']);
  assert.equal(rule.condition.isUrlFilterCaseSensitive, true);
  for (const host of ['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com']) {
    assert.ok(manifest.host_permissions.includes('https://' + host + '/*'));
    assert.equal(matches.test('https://' + host + '/svc/shreddit/search/?rt_public_search=1'), true);
    assert.equal(
      matches.test('https://' + host + '/svc/shreddit/search/?q=cats&rt_public_search=1&cursor=next'),
      true
    );
  }
  for (const url of [
    'https://www.reddit.com/svc/shreddit/search/?q=cats',
    'https://www.reddit.com/svc/shreddit/search/?q=rt_public_search%3D1',
    'https://www.reddit.com/svc/shreddit/search/?not_rt_public_search=1',
    'https://www.reddit.com/svc/shreddit/search/?rt_public_search=10',
    'https://www.reddit.com/svc/shreddit/search/?rt_public_search=1evil',
    'https://www.reddit.com/svc/shreddit/user-hover-card/Example?rt_public_search=1',
    'https://www.reddit.com/r/example/?rt_public_search=1',
    'https://www.reddit.com/search.json?rt_public_search=1',
    'https://evilreddit.com/svc/shreddit/search/?rt_public_search=1',
    'https://www.reddit.com.evil.test/svc/shreddit/search/?rt_public_search=1',
    'https://old.reddit.com/svc/shreddit/search/?rt_public_search=1',
    'http://www.reddit.com/svc/shreddit/search/?rt_public_search=1'
  ])
    assert.equal(matches.test(url), false, url);
  const e = setup(t, { fetcher: async () => nativeResponse(nativeCommentHtml()) });
  const first = await e.send({ action: 'profile', kind: 'comment', username: 'Example', stream: 'public' });
  assert.equal(first.ok, true);
  await e.send({
    action: 'profile',
    kind: 'comment',
    username: 'Example',
    stream: 'public',
    after: first.after
  });
  await e.send({ action: 'profile', kind: 'comment', username: 'Example' });
  for (const [url, options] of e.calls) {
    assert.equal(matches.test(url), options.credentials === 'omit', url);
    assert.equal(new URL(url).searchParams.has('rt_public_search'), options.credentials === 'omit');
  }
  const blocked = setup(t);
  blocked.W.document.body.innerHTML =
    '<aside id="right-sidebar-container"><faceplate-tracker source="profile" noun="unblock_user"></faceplate-tracker></aside>';
  assert.equal((await blocked.send({ action: 'profile', username: 'Example' })).ok, true);
  assert.equal(matches.test(blocked.calls[0][0]), true);
  assert.equal(blocked.calls[0][1].credentials, 'omit');
  blocked.W.document.body.replaceChildren();
  await blocked.send({ action: 'profile', username: 'Example' });
  assert.equal(matches.test(blocked.calls[1][0]), false);
  assert.equal(blocked.calls[1][1].credentials, 'include');
});

function publicBrowserMock(e, reply) {
  const calls = [];
  e.W.RTPublicBrowser = {
    read: (url, { signal, refresh }) =>
      new Promise((resolve, reject) => {
        const input = { action: 'read', url, refresh };
        calls.push(input);
        const cancel = () => {
          calls.push({ action: 'cancel' });
          reject(Error('Post request cancelled.'));
        };
        signal.addEventListener('abort', cancel, { once: true });
        Promise.resolve()
          .then(() => reply(input))
          .then(
            (value) => {
              if (value !== null) {
                signal.removeEventListener('abort', cancel);
                resolve(value);
              }
            },
            (error) => {
              signal.removeEventListener('abort', cancel);
              reject(error);
            }
          );
      })
  };
  return calls;
}
test('refused anonymous comment searches use isolated browser HTML and preserve public pagination', async (t) => {
  const e = setup(t, { fetcher: async () => nativeResponse('', 403) });
  const browser = publicBrowserMock(e, () => nativeCommentHtml());
  const first = await e.send({ action: 'profile', kind: 'comment', username: 'Example', stream: 'public' });
  assert.equal(first.ok, true, first.error);
  assert.equal(first.posts.length, 1);
  assert.equal(JSON.parse(first.after.slice(18)).stream, 'public');
  const next = await e.send({
    action: 'profile',
    kind: 'comment',
    username: 'Example',
    stream: 'public',
    after: first.after
  });
  assert.equal(next.ok, true, next.error);
  assert.equal(browser.length, 2);
  assert.equal(new URL(browser[1].url).searchParams.get('cursor'), JSON.parse(first.after.slice(18)).cursor);
  assert.ok(
    e.calls.every(([, init]) => init.credentials === 'omit'),
    'the owner session is never used for the initial public reads'
  );
});
test('signed-in refusals and public rate limits never start a browser fallback', async (t) => {
  const e = setup(t, { fetcher: async () => nativeResponse('', 403) }),
    browser = publicBrowserMock(e, () => assert.fail('signed-in browser fallback'));
  assert.equal((await e.send({ action: 'profile', kind: 'comment', username: 'Example' })).ok, false);
  assert.equal(browser.length, 0);
  const limited = setup(t, { fetcher: async () => nativeResponse('', 429) }),
    reads = publicBrowserMock(limited, () => assert.fail('rate-limit fallback'));
  assert.match(
    (await limited.send({ action: 'profile', kind: 'comment', username: 'Example', stream: 'public' })).error,
    /rate limit/
  );
  assert.equal(reads.length, 0);
});
test('browser checks still pass through the existing safe parser', async (t) => {
  for (const reply of ['<html><body>Prove your humanity</body></html>', '<shreddit-app></shreddit-app>']) {
    const e = setup(t, { fetcher: async () => nativeResponse('', 403) });
    publicBrowserMock(e, () => reply);
    const result = await e.send({
      action: 'profile',
      kind: 'comment',
      username: 'Example',
      stream: 'public'
    });
    assert.equal(result.ok, false);
    assert.equal(result.posts, undefined);
  }
});
test('a browser response from a previous profile cannot populate the current page', async (t) => {
  const e = setup(t, { fetcher: async () => nativeResponse('', 403) });
  publicBrowserMock(e, () => {
    e.W.history.pushState({}, '', '/user/Other/');
    return nativeCommentHtml();
  });
  assert.match(
    (await e.send({ action: 'profile', kind: 'comment', username: 'Example', stream: 'public' })).error,
    /Page changed/
  );
});
test('cancelling the parent search also cancels its hidden browser read', async (t) => {
  const e = setup(t, { fetcher: async () => nativeResponse('', 403) });
  let started;
  const ready = new Promise((resolve) => (started = resolve)),
    browser = publicBrowserMock(e, () => {
      started();
      return null;
    });
  const response = new Promise((resolve) =>
    e.W.document.addEventListener('rt-post-response', (event) => resolve(JSON.parse(event.detail)), {
      once: true
    })
  );
  const dispatch = (input) =>
    e.W.document.dispatchEvent(
      new e.W.CustomEvent('rt-post-request', {
        detail: JSON.stringify({ channel: 'test', id: 'cancel-browser', ...input })
      })
    );
  dispatch({ action: 'profile', kind: 'comment', username: 'Example', stream: 'public' });
  await ready;
  dispatch({ action: 'cancel' });
  assert.match((await response).error, /cancelled/);
  assert.equal(browser.at(-1).action, 'cancel');
});
test('explicit activity refresh reaches the anonymous session without changing its public stream', async (t) => {
  const e = setup(t, { fetcher: async () => nativeResponse('', 403) }),
    browser = publicBrowserMock(e, () => nativeCommentHtml());
  assert.equal(
    (
      await e.send({
        action: 'profile',
        kind: 'comment',
        username: 'Example',
        stream: 'public',
        refresh: true
      })
    ).ok,
    true
  );
  assert.equal(browser[0].refresh, true);
});
test('public requests honor an HTTP-date Retry-After without starting alternate transports', async (t) => {
  let now = Math.floor(Date.now() / 1000) * 1000;
  const e = setup(t, {
    fetcher: async () => ({
      ok: false,
      status: 429,
      headers: new Headers({ 'Retry-After': new Date(now + 120000).toUTCString() })
    })
  });
  e.W.Date.now = () => now;
  const browser = publicBrowserMock(e, () => assert.fail('rate-limit fallback'));
  const input = { action: 'profile', kind: 'comment', username: 'Example', stream: 'public' };
  assert.match((await e.send(input)).error, /rate limit/);
  now += 60000;
  assert.match((await e.send({ ...input, refresh: true })).error, /asked us to wait/);
  assert.equal(e.calls.length, 1);
  assert.equal(browser.length, 0);
  now += 60000;
  assert.match((await e.send(input)).error, /rate limit/);
  assert.equal(e.calls.length, 2);
});
test('a verified anonymous session skips redundant cookie-free requests without caching results', async (t) => {
  const e = setup(t, { fetcher: async () => nativeResponse(nativeCommentHtml()) }),
    browser = publicBrowserMock(e, () => nativeCommentHtml());
  e.W.RTPublicBrowser.hasSession = () => true;
  const input = { action: 'profile', kind: 'comment', username: 'Example', stream: 'public' };
  assert.equal((await e.send(input)).ok, true);
  assert.equal((await e.send(input)).ok, true);
  assert.equal(browser.length, 2);
  assert.equal(e.calls.length, 0);
  assert.equal((await e.send({ ...input, stream: 'authenticated' })).ok, true);
  assert.equal(e.calls.length, 1);
  assert.equal(e.calls[0][1].credentials, 'include');
});
test('profile navigation seeds the native collapsed controller too, so a collapsed layout never widens', async (t) => {
  const e = setup(t, {
      fetcher: async () =>
        nativeResponse(
          '<flex-left-nav-container expanded="1" id="left-sidebar-container"><nav>Native sidebar</nav></flex-left-nav-container>'
        )
    }),
    target = navigationTarget(e);
  target.parentElement.classList.add('grid-container', 'flex-nav-collapsed');
  const result = await e.send({ action: 'render-navigation', username: 'Example', target: target.id });
  assert.equal(result.rendered, true);
  const native = target.querySelector('flex-left-nav-container');
  assert.equal(native.getAttribute('expanded'), '0');
  assert.equal(native.getAttribute('parent-grid-selector'), '[data-rt-ui="archive-profile"]');
  assert.equal(native.hasAttribute('no-animate'), true);
});

// Measured 2026-11-17 (your Chrome, phone emulation, 4x CPU, user scrolling u/EmployeeFeisty6589): measuring every feed
// child on every scroll frame forced ~10 s of layout in 90 s, and the 1.5-screen restore window let fast flicks up
// reach unrestored placeholders (blank screens for ~0.9 s).
test('scrolling never measures the whole feed; one full pass runs after scrolling pauses', async (t) => {
  const { W, feed, controller, card, run, idle } = virtualFeed(t);
  let reads = 0;
  const counted = (name, top, height) => {
    const node = card(name, top, height),
      m = node.getBoundingClientRect;
    node.getBoundingClientRect = () => {
      reads++;
      return m();
    };
    return node;
  };
  const old = counted('old', -5000, 500),
    visible = counted('visible', 0, 500);
  feed.append(old, visible);
  await new Promise((r) => setTimeout(r, 0));
  run();
  await idle();
  run();
  reads = 0;
  for (let i = 0; i < 20; i++) {
    W.document.dispatchEvent(new W.Event('scroll'));
    run();
  }
  assert.equal(reads, 0, 'no layout reads while the reader is scrolling');
  await idle();
  run();
  assert.ok(reads > 0, 'the full pass runs once scrolling stops');
});
test('placeholders are swapped back as they come within four screens, from the observer alone, without measuring', async (t) => {
  const { W, feed, controller, held, run, observers, intersect } = virtualFeed(t);
  const ahead = held('ahead', -2000, 400),
    far = held('far', -9000, 400);
  controller.topStack.push(ahead, far);
  W.document.dispatchEvent(new W.Event('scroll'));
  run();
  const io = observers.find((o) => o.targets.has(ahead.placeholder));
  assert.ok(io, 'placeholders are observed');
  assert.match(io.options.rootMargin, /400%/);
  let reads = 0;
  for (const el of feed.children) {
    const m = el.getBoundingClientRect;
    el.getBoundingClientRect = () => {
      reads++;
      return m.call(el);
    };
  }
  intersect([ahead.placeholder]);
  run();
  assert.equal(ahead.node.parentElement, feed, 'restored ahead of the reader');
  assert.equal(ahead.placeholder.isConnected, false);
  assert.equal(far.placeholder.isConnected, true);
  assert.deepEqual(
    controller.topStack.map((e) => e.node.id),
    ['far']
  );
  assert.equal(controller.topPadding, 400);
  assert.equal(reads, 0);
});
// Smooth long feeds (setting, default on): loaded posts stay in the page and the browser skips drawing those far off
// screen (content-visibility), instead of swapping them for placeholders that must be rebuilt while flicking.
test('with smooth feeds, nearby-far posts stay mounted; only very distant ones are swapped out', async (t) => {
  const { W, feed, controller, card, run } = virtualFeed(t);
  W.document.documentElement.setAttribute('data-rt-smooth-feed', '');
  const old = card('old', -4000, 500),
    ancient = card('ancient', -40000, 500),
    visible = card('visible', 0, 500);
  feed.append(ancient, old, visible);
  await new Promise((r) => setTimeout(r, 0));
  run();
  assert.equal(old.isConnected, true, '5+ screens above stays in the page');
  assert.equal(ancient.isConnected, false, 'beyond the safety distance it is still swapped out');
  assert.deepEqual(
    controller.topStack.map((e) => e.node.id),
    ['ancient']
  );
});
test('with smooth feeds, posts beyond two screens skip drawing at their measured height and draw again as they near', async (t) => {
  const { W, feed, card, run, observers } = virtualFeed(t);
  W.document.documentElement.setAttribute('data-rt-smooth-feed', '');
  const far = card('far', -3000, 480),
    near = card('near', 0, 300),
    loader = card('loader', 900, 40);
  loader.dataset.rtUi = 'profile-loading';
  feed.append(far, near, loader);
  await new Promise((r) => setTimeout(r, 0));
  run();
  const skip = observers.find((o) => o.targets.has(far));
  assert.ok(skip, 'feed posts are observed');
  assert.match(skip.options.rootMargin, /200%/);
  assert.equal(skip.targets.has(loader), false, 'extension UI is left alone');
  skip.callback(
    [
      { target: far, isIntersecting: false, boundingClientRect: { height: 480 } },
      { target: near, isIntersecting: true, boundingClientRect: { height: 300 } }
    ],
    skip
  );
  run();
  assert.equal(far.hasAttribute('data-rt-skip'), true);
  assert.equal(far.style.containIntrinsicSize, 'auto 480px');
  assert.equal(near.hasAttribute('data-rt-skip'), false);
  skip.callback([{ target: far, isIntersecting: true, boundingClientRect: { height: 480 } }], skip);
  run();
  assert.equal(far.hasAttribute('data-rt-skip'), false, 'drawn again as it nears');
  W.document.documentElement.removeAttribute('data-rt-smooth-feed');
  W.document.dispatchEvent(new W.Event('scroll'));
  await clockFor(W).tickAsync(W.__rtFeedIdleMs * 2 + 20);
  run();
  assert.equal(skip.targets.has(far), false, 'turning the setting off releases observed cards');
  assert.equal(far.style.containIntrinsicSize, '');
  skip.callback([{ target: far, isIntersecting: false, boundingClientRect: { height: 480 } }], skip);
  run();
  assert.equal(far.hasAttribute('data-rt-skip'), false, 'off: nothing is skipped');
});
test('the skip rule hides drawing only, keeping the remembered height', (t) => {
  const { window } = new JSDOM(
    '<shreddit-feed data-rt-loading-owner><article data-rt-skip></article><article></article></shreddit-feed>'
  );
  t.after(() => window.close());
  window.document.documentElement.setAttribute('data-rt-smooth-feed', '');
  injectStyle(window.document, fs.readFileSync('extension/post-discovery.css', 'utf8'));
  const [skipped, drawn] = window.document.querySelectorAll('article');
  assert.equal(computed(window, skipped, 'content-visibility'), 'hidden');
  assert.equal(computed(window, drawn, 'content-visibility'), '');
  assert.notEqual(
    computed(window, skipped, 'display'),
    'none',
    'the card keeps its box and remembered height'
  );
});

test('new profile navigation starts in the saved collapsed state before native upgrade', async (t) => {
  const { W } = setup(t);
  W.document.documentElement.setAttribute('data-rt-profile-discovery', '');
  W.document.cookie = 'hui_flex_nav_expanded_state=0; path=/';
  const grid = W.document.createElement('div');
  grid.className = 'grid-container flex-nav-expanded';
  grid.innerHTML =
    '<flex-left-nav-container id="left-sidebar-container" expanded="1"></flex-left-nav-container>';
  W.document.body.append(grid);
  await Promise.resolve();
  const nav = grid.querySelector('flex-left-nav-container');
  assert.equal(nav.getAttribute('expanded'), '0');
  assert.equal(grid.classList.contains('flex-nav-collapsed'), true);
  assert.equal(grid.classList.contains('flex-nav-expanded'), false);
  W.customElements.define(
    'flex-left-nav-container',
    class extends W.HTMLElement {
      connectedCallback() {
        this.closest('.grid-container').classList.toggle(
          'flex-nav-expanded',
          this.getAttribute('expanded') === '1'
        );
      }
    }
  );
  assert.equal(grid.classList.contains('flex-nav-expanded'), false);
  const next = grid.cloneNode(false);
  next.className = 'grid-container flex-nav-expanded';
  next.innerHTML =
    '<flex-left-nav-container id="left-sidebar-container" expanded="1"></flex-left-nav-container>';
  grid.replaceWith(next);
  await Promise.resolve();
  assert.equal(next.querySelector('flex-left-nav-container').getAttribute('expanded'), '0');
  assert.equal(next.classList.contains('flex-nav-collapsed'), true);
  const current = next.querySelector('flex-left-nav-container');
  current.setAttribute('expanded', '1');
  next.classList.replace('flex-nav-collapsed', 'flex-nav-expanded');
  current.append(W.document.createElement('span'));
  await Promise.resolve();
  assert.equal(current.getAttribute('expanded'), '1');
  assert.equal(next.classList.contains('flex-nav-expanded'), true, 'a later native user toggle is respected');
});

test('profile navigation seeding leaves invalid preference and disabled discovery alone', async (t) => {
  const { W } = setup(t);
  W.document.cookie = 'hui_flex_nav_expanded_state=invalid; path=/';
  W.document.documentElement.setAttribute('data-rt-profile-discovery', '');
  const grid = W.document.createElement('div');
  grid.className = 'grid-container flex-nav-expanded';
  grid.innerHTML =
    '<flex-left-nav-container id="left-sidebar-container" expanded="1"></flex-left-nav-container>';
  W.document.body.append(grid);
  await Promise.resolve();
  assert.equal(grid.querySelector('flex-left-nav-container').getAttribute('expanded'), '1');
  assert.equal(grid.className, 'grid-container flex-nav-expanded');
  W.document.documentElement.removeAttribute('data-rt-profile-discovery');
  W.document.cookie = 'hui_flex_nav_expanded_state=0; path=/';
  const other = grid.cloneNode(true);
  W.document.body.append(other);
  await Promise.resolve();
  assert.equal(other.querySelector('flex-left-nav-container').getAttribute('expanded'), '1');
  assert.equal(other.className, 'grid-container flex-nav-expanded');
});

test('a type-filtered community feed swaps cards out only far above, so Reddit rebuilds their embeds rarely', async (t) => {
  const { W } = setup(t, { url: 'https://www.reddit.com/r/india/?rt_type=video' });
  Object.defineProperty(W, 'innerHeight', { value: 800, configurable: true });
  W.document.body.innerHTML = '<main><shreddit-feed></shreddit-feed></main>';
  const feed = W.document.querySelector('shreddit-feed'),
    nativeCalls = [];
  const controller = {
    host: feed,
    topStack: [],
    topPadding: 0,
    _virtualizeTop(distance) {
      nativeCalls.push(distance);
    }
  };
  feed.virtualization = controller;
  W.dispatchEvent(new W.Event('scroll'));
  await clockFor(W).tickAsync(5);
  controller._virtualizeTop(5000);
  assert.deepEqual(nativeCalls, [5000 - 9 * 800], 'Reddit swaps out only beyond about ten screens');
  W.history.replaceState({}, '', '/r/india/');
  controller._virtualizeTop(5000);
  assert.deepEqual(nativeCalls, [5000 - 9 * 800, 5000], 'without a type filter Reddit virtualizes as usual');
});

test('while smooth scrolling is on, window size reads answer from a value refreshed on resize', async (t) => {
  let reads = 0,
    width = 400;
  const { W } = setup(t, {
    url: 'https://www.reddit.com/r/pics/',
    before: (W) => {
      for (const key of ['innerWidth', 'innerHeight'])
        Object.defineProperty(W, key, {
          configurable: true,
          enumerable: true,
          get() {
            reads++;
            return key === 'innerWidth' ? width : 900;
          }
        });
    }
  });
  const d = W.document.documentElement;
  assert.equal(W.innerWidth, 400);
  assert.equal(W.innerWidth, 400);
  assert.equal(reads, 2, 'off: every read is real');
  d.setAttribute('data-rt-smooth-site', '');
  reads = 0;
  assert.equal(W.innerWidth, 400);
  assert.equal(W.innerHeight, 900);
  assert.equal(W.innerWidth, 400);
  assert.equal(reads, 2, 'on: one real read per size until the window resizes');
  width = 500;
  W.dispatchEvent(new W.Event('resize'));
  assert.equal(W.innerWidth, 500, 'a resize refreshes it');
  d.removeAttribute('data-rt-smooth-site');
  width = 600;
  assert.equal(W.innerWidth, 600, 'off again: real');
});

test('while smooth scrolling is on, the header height Reddit reads per ad post is re-read at most once a second', async (t) => {
  let reads = 0;
  const { W } = setup(t, {
    url: 'https://www.reddit.com/r/pics/',
    before: (W) => {
      W.getComputedStyle = () => ({
        getPropertyValue(name) {
          reads++;
          return name === '--shreddit-header-height' ? '56px' : 'block';
        },
        display: 'block'
      });
    }
  });
  W.document.body.innerHTML = '<shreddit-app></shreddit-app><div id="other"></div>';
  const app = W.document.querySelector('shreddit-app');
  W.document.documentElement.setAttribute('data-rt-smooth-site', '');
  for (let i = 0; i < 5; i++)
    assert.equal(W.getComputedStyle(app).getPropertyValue('--shreddit-header-height'), '56px');
  assert.equal(reads, 1, 'one real read for five');
  assert.equal(W.getComputedStyle(app).getPropertyValue('display'), 'block');
  assert.equal(W.getComputedStyle(app).display, 'block');
  W.getComputedStyle(W.document.getElementById('other')).getPropertyValue('--shreddit-header-height');
  assert.equal(reads, 3, 'other properties and elements are real reads');
  W.document.documentElement.removeAttribute('data-rt-smooth-site');
  W.getComputedStyle(app).getPropertyValue('--shreddit-header-height');
  assert.equal(reads, 4, 'off: real');
});

test('another provider’s iframe is held at its card, then replaces the post’s own iframe of the same video', async (t) => {
  const { W } = setup(t, {
    url: 'https://www.reddit.com/r/soccer/',
    before: (W) => {
      W.Element.prototype.moveBefore = function (node, ref) {
        return this.insertBefore(node, ref);
      };
    }
  });
  const d = W.document;
  d.body.innerHTML = '<shreddit-feed><shreddit-post id="t3_abc"></shreddit-post></shreddit-feed>';
  const embed = d.createElement('shreddit-embed');
  d.querySelector('shreddit-post').append(embed);
  const frame = embed.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  frame.src = 'https://streamable.com/e/abc?autoplay=1';
  frame.getBoundingClientRect = () => ({ left: 10, top: 100, width: 360, height: 203 });
  const hold = new W.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true });
  embed.dispatchEvent(hold);
  assert.equal(hold.defaultPrevented, true);
  assert.equal(frame.parentElement.style.position, 'absolute');
  assert.equal(d.documentElement.hasAttribute('data-rt-media-moving'), true);
  W.history.pushState({}, '', '/r/soccer/comments/abc/goal/');
  d.querySelector('shreddit-feed').remove();
  assert.equal(frame.isConnected, true);
  const post = d.createElement('shreddit-post');
  post.id = 't3_abc';
  d.body.append(post);
  const target = d.createElement('shreddit-embed');
  post.append(target);
  const own = target.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  own.getBoundingClientRect = () => ({ left: 0, top: 60, width: 390, height: 220 });
  const place = new W.Event('rt-place-held-embed', { bubbles: true, cancelable: true });
  target.dispatchEvent(place);
  assert.equal(place.defaultPrevented, true);
  assert.equal(frame.parentNode, target.shadowRoot, 'the playing iframe is in the post');
  assert.equal(own.isConnected, false);
  assert.equal(d.documentElement.hasAttribute('data-rt-media-moving'), false);
});

test('scrolling stays free while an embed is held in document coordinates, tracks its card, and unclips tight wrappers during flight', async (t) => {
  const finishes = [];
  const frames = [];
  const { W } = setup(t, {
    url: 'https://www.reddit.com/r/soccer/',
    before: (W) => {
      W.Element.prototype.moveBefore = function (node, ref) {
        return this.insertBefore(node, ref);
      };
      W.Element.prototype.animate = function (keys) {
        frames.push(keys);
        return {
          finished: new Promise((r) => {
            finishes.push(r);
          })
        };
      };
    }
  });
  const d = W.document;
  d.body.innerHTML = '<shreddit-feed><shreddit-post id="t3_abc"></shreddit-post></shreddit-feed>';
  const embed = d.createElement('shreddit-embed');
  d.querySelector('shreddit-post').append(embed);
  const frame = embed.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  frame.src = 'https://streamable.com/e/abc';
  Object.defineProperty(W, 'scrollY', { value: 400, writable: true, configurable: true });
  frame.getBoundingClientRect = () => ({ left: 10, top: 260, width: 360, height: 203 });
  embed.dispatchEvent(new W.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true }));
  const stage = frame.parentElement;
  assert.equal(
    stage.style.position,
    'absolute',
    'anchored in document coordinates so scrolling stays native'
  );
  assert.equal(stage.style.top, '660px', 'top = viewport top + scrollY');
  // User scrolls down 120 px on the feed while the post is still loading: never blocked, never cancels!
  const wheel = new W.WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
  d.dispatchEvent(wheel);
  assert.equal(wheel.defaultPrevented, false, 'wheel scrolling is never frozen');
  W.scrollY = 520;
  const slot = embed.shadowRoot.querySelector('div[aria-hidden="true"]');
  slot.getBoundingClientRect = () => ({ left: 10, top: 140, width: 360, height: 203 });
  stage.getBoundingClientRect = () => ({ left: 10, top: 140, width: 360, height: 203 });
  W.dispatchEvent(new W.Event('scroll'));
  assert.equal(stage.style.position, 'absolute', 'still glued to the feed card');
  // Now Reddit swaps to the post with tight overflow:hidden wrappers around the embed.
  W.history.pushState({}, '', '/r/soccer/comments/abc/goal/');
  const post = d.createElement('shreddit-post');
  post.id = 't3_abc';
  d.body.append(post);
  const wrap = d.createElement('div');
  wrap.style.overflow = 'hidden';
  wrap.getBoundingClientRect = () => ({ left: 0, top: 60, width: 390, height: 220 });
  post.append(wrap);
  const target = d.createElement('shreddit-embed');
  wrap.append(target);
  const own = target.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  own.setAttribute('style', 'width:390px;height:220px');
  own.getBoundingClientRect = () => ({ left: 0, top: 60, width: 390, height: 220 });
  frame.getBoundingClientRect = () => ({ left: 0, top: 60, width: 390, height: 220 });
  target.dispatchEvent(new W.Event('rt-place-held-embed', { bubbles: true, cancelable: true }));
  assert.equal(frame.parentNode, target.shadowRoot, 'the embed lands in the post');
  assert.equal(frame.style.width, '390px', 'the post iframe style is preserved');
  assert.equal(frame.style.height, '220px');
  assert.equal(
    wrap.style.overflow,
    'visible',
    'tight overflow:hidden wrapper is temporarily unclipped during flight'
  );
  assert.ok(
    frames.some((k) => k[0].transform && k[0].transform.includes('71.5px')),
    'flight starts from the live scrolled card position (top=140), not stale top=260'
  );
  for (const done of finishes) done();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(wrap.style.overflow, 'hidden', 'wrapper overflow is cleanly restored after flight');
  assert.equal(frame.style.zIndex, '', 'temporary flight z-index is cleaned up');
});

test('a held stage stays on its card when scroll anchoring scrolls the page for rows Reddit adds above it', async (t) => {
  const { W } = setup(t, {
    url: 'https://www.reddit.com/r/soccer/',
    before: (W) => {
      W.Element.prototype.moveBefore = function (node, ref) {
        return this.insertBefore(node, ref);
      };
    }
  });
  const d = W.document;
  d.body.innerHTML = '<shreddit-feed><shreddit-post id="t3_abc"></shreddit-post></shreddit-feed>';
  const embed = d.createElement('shreddit-embed');
  d.querySelector('shreddit-post').append(embed);
  const frame = embed.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  frame.src = 'https://streamable.com/e/abc';
  Object.defineProperty(W, 'scrollY', { value: 3664, writable: true, configurable: true });
  frame.getBoundingClientRect = () => ({ left: 312, top: 168, width: 588, height: 331 });
  embed.dispatchEvent(new W.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true }));
  const stage = frame.parentElement;
  assert.equal(stage.style.top, '3832px');
  // 16 px of rows appear above the card; scroll anchoring scrolls 16 px so the card stays at 168, while the
  // document-anchored stage rose with the scroll (measured in Brave 2026-12-08).
  W.scrollY = 3680;
  const slot = embed.shadowRoot.querySelector('div[aria-hidden="true"]');
  slot.getBoundingClientRect = () => ({ left: 312, top: 168, width: 588, height: 331 });
  stage.getBoundingClientRect = () => ({ left: 312, top: 152, width: 588, height: 331 });
  W.dispatchEvent(new W.Event('scroll'));
  assert.equal(stage.style.top, '3848px', 'moved down 16 px, back onto the card');
  assert.equal(stage.style.left, '312px', 'no sideways move');
  assert.equal(stage.style.position, 'absolute', 'still in document coordinates');
});

test('feed removal pins the stage at its last on-screen rect, and user scrolling while pinned conceals it without pausing', async (t) => {
  const { W } = setup(t, {
    url: 'https://www.reddit.com/r/soccer/',
    before: (W) => {
      W.Element.prototype.moveBefore = function (node, ref) {
        return this.insertBefore(node, ref);
      };
    }
  });
  const d = W.document;
  d.body.innerHTML = '<shreddit-feed><shreddit-post id="t3_abc"></shreddit-post></shreddit-feed>';
  const embed = d.createElement('shreddit-embed');
  d.querySelector('shreddit-post').append(embed);
  const frame = embed.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  frame.src = 'https://streamable.com/e/abc';
  Object.defineProperty(W, 'scrollY', { value: 800, writable: true, configurable: true });
  frame.getBoundingClientRect = () => ({ left: 10, top: 200, width: 360, height: 203 });
  embed.dispatchEvent(new W.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true }));
  const stage = frame.parentElement;
  // Reddit removes the feed and resets scrollY to 0 (programmatic, no user scroll gesture).
  W.history.pushState({}, '', '/r/soccer/comments/abc/goal/');
  d.querySelector('shreddit-feed').remove();
  W.scrollY = 0;
  W.dispatchEvent(new W.Event('scroll'));
  assert.equal(stage.style.position, 'fixed', 'pinned at last viewport rect once feed disappears');
  assert.equal(stage.style.top, '200px');
  assert.notEqual(stage.style.visibility, 'hidden');
  // User scrolls while pinned before the post slot hydrates: stage conceals, iframe stays alive.
  d.dispatchEvent(new W.WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }));
  W.scrollY = 40;
  W.dispatchEvent(new W.Event('scroll'));
  assert.equal(stage.style.visibility, 'hidden', 'never floats as an overlay when scrolling while pinned');
  assert.equal(frame.isConnected, true, 'live iframe stays connected');
});

test('rt-place-held-embed does not deadlock against data-rt-incoming visibility hidden in real browsers', async (t) => {
  const { W } = setup(t, {
    url: 'https://www.reddit.com/r/soccer/',
    before: (W) => {
      W.Element.prototype.moveBefore = function (node, ref) {
        return this.insertBefore(node, ref);
      };
    }
  });
  const d = W.document;
  d.body.innerHTML = '<shreddit-feed><shreddit-post id="t3_abc"></shreddit-post></shreddit-feed>';
  const embed = d.createElement('shreddit-embed');
  d.querySelector('shreddit-post').append(embed);
  const frame = embed.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  frame.src = 'https://streamable.com/e/abc';
  frame.getBoundingClientRect = () => ({ left: 10, top: 100, width: 360, height: 203 });
  embed.dispatchEvent(new W.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true }));
  W.history.pushState({}, '', '/r/soccer/comments/abc/goal/');
  const post = d.createElement('shreddit-post');
  post.id = 't3_abc';
  d.body.append(post);
  const target = d.createElement('shreddit-embed');
  post.append(target);
  const own = target.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  own.getBoundingClientRect = () => ({ left: 0, top: 60, width: 390, height: 220 });
  // Simulate Chrome's checkVisibility({visibilityProperty:true}) returning false because video-control hid target.
  target.dataset.rtIncoming = '';
  target.style.visibility = 'hidden';
  own.checkVisibility = (opts) => (opts?.visibilityProperty ? false : true);
  post.checkVisibility = () => true;
  const place = new W.Event('rt-place-held-embed', { bubbles: true, cancelable: true });
  target.dispatchEvent(place);
  assert.equal(
    place.defaultPrevented,
    true,
    'places immediately instead of deadlocking on our own visibility:hidden'
  );
  assert.equal(frame.parentNode, target.shadowRoot);
});

test('a Vimeo player made by Reddit’s lite-vimeo is held at its card and placed over the post’s lite-vimeo', async (t) => {
  const { W } = setup(t, {
    url: 'https://www.reddit.com/r/videos/',
    before: (W) => {
      W.Element.prototype.moveBefore = function (node, ref) {
        return this.insertBefore(node, ref);
      };
    }
  });
  const d = W.document;
  d.body.innerHTML = '<shreddit-feed><shreddit-post id="t3_vim"></shreddit-post></shreddit-feed>';
  const embed = d.createElement('shreddit-embed');
  d.querySelector('shreddit-post').append(embed);
  const lite = embed.attachShadow({ mode: 'open' }).appendChild(d.createElement('lite-vimeo'));
  const frame = lite.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  frame.src = 'https://player.vimeo.com/video/1?autoplay=1&muted=1';
  frame.getBoundingClientRect = () => ({ left: 10, top: 100, width: 360, height: 203 });
  const hold = new W.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true });
  embed.dispatchEvent(hold);
  assert.equal(hold.defaultPrevented, true, 'held');
  assert.equal(frame.parentElement.style.position, 'absolute');
  W.history.pushState({}, '', '/r/videos/comments/vim/clip/');
  const post = d.createElement('shreddit-post');
  post.id = 't3_vim';
  d.body.append(post);
  const target = d.createElement('shreddit-embed');
  post.append(target);
  const own = target.attachShadow({ mode: 'open' }).appendChild(d.createElement('lite-vimeo'));
  own.attachShadow({ mode: 'open' });
  own.getBoundingClientRect = () => ({ left: 0, top: 60, width: 390, height: 220 });
  const place = new W.Event('rt-place-held-embed', { bubbles: true, cancelable: true });
  target.dispatchEvent(place);
  assert.equal(place.defaultPrevented, true);
  assert.equal(frame.parentNode, target.shadowRoot, 'the playing player is in the post, not reloaded');
  assert.equal(own.style.visibility, 'hidden', 'Reddit’s thumbnail and play button stay under it');
  assert.equal(frame.style.position, 'absolute');
  assert.equal(d.documentElement.hasAttribute('data-rt-media-moving'), false);
});

test('an embed lands only after the native detail cover opens', (t) => {
  const { W } = setup(t, {
    url: 'https://www.reddit.com/r/soccer/',
    before: (W) => {
      W.Element.prototype.moveBefore = function (node, ref) {
        return this.insertBefore(node, ref);
      };
    }
  });
  const d = W.document;
  d.body.innerHTML =
    '<shreddit-feed><shreddit-post id="t3_abc"><shreddit-embed></shreddit-embed></shreddit-post></shreddit-feed>';
  const embed = d.querySelector('shreddit-embed');
  const frame = embed.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  frame.getBoundingClientRect = () => ({ left: 10, top: 100, width: 360, height: 203 });
  embed.dispatchEvent(new W.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true }));
  W.history.pushState({}, '', '/r/soccer/comments/abc/goal/');
  const post = d.createElement('shreddit-post');
  post.id = 't3_abc';
  d.body.append(post);
  post.innerHTML =
    '<div slot="post-media-container"><shreddit-blurred-container blurred reason="nsfw" mode="slot"><div slot="revealed"><shreddit-embed></shreddit-embed></div></shreddit-blurred-container></div>';
  const gate = post.querySelector('shreddit-blurred-container'),
    target = post.querySelector('shreddit-embed');
  const own = target.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  own.width = '390';
  own.getBoundingClientRect = () => ({ left: 0, top: 60, width: 390, height: 220 });
  const place = () =>
    target.dispatchEvent(new W.Event('rt-place-held-embed', { bubbles: true, cancelable: true }));
  assert.equal(place(), true, 'covered detail is never used');
  assert.equal(frame.parentElement.style.position, 'absolute');
  assert.equal(own.isConnected, true);
  gate.removeAttribute('blurred');
  assert.equal(place(), false, 'a laid-out post slot can receive its player once unblurred');
  assert.equal(frame.parentNode, target.shadowRoot);
  assert.equal(own.isConnected, false);
  assert.equal(frame.width, '390');
});

test('a moving player keeps the rounded corners Reddit gives the media in the feed and lands with the post’s', async (t) => {
  const frames = [];
  const { W } = setup(t, {
    url: 'https://www.reddit.com/r/soccer/',
    before: (W) => {
      W.Element.prototype.moveBefore = function (node, ref) {
        return this.insertBefore(node, ref);
      };
      W.Element.prototype.animate = function (keys) {
        frames.push(keys);
        return { finished: Promise.resolve() };
      };
    }
  });
  const d = W.document;
  d.body.innerHTML =
    '<shreddit-feed><shreddit-post id="t3_abc"><div id="wrap" style="border-top-left-radius:16px;overflow:hidden"></div></shreddit-post></shreddit-feed>';
  const embed = d.createElement('shreddit-embed');
  d.getElementById('wrap').append(embed);
  const frame = embed.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  frame.src = 'https://streamable.com/e/abc';
  const feedBox = { left: 10, top: 100, width: 360, height: 203 };
  frame.getBoundingClientRect = () => feedBox;
  embed.getBoundingClientRect = () => feedBox;
  d.getElementById('wrap').getBoundingClientRect = () => feedBox;
  embed.dispatchEvent(new W.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true }));
  assert.equal(frame.parentElement.style.borderRadius, '16px', 'held at its card with the same corners');
  W.history.pushState({}, '', '/r/soccer/comments/abc/goal/');
  const post = d.createElement('shreddit-post');
  post.id = 't3_abc';
  d.body.append(post);
  const target = d.createElement('shreddit-embed');
  post.append(target);
  const own = target.attachShadow({ mode: 'open' }).appendChild(d.createElement('iframe'));
  own.style.borderTopLeftRadius = '8px';
  own.getBoundingClientRect = () => ({ left: 0, top: 60, width: 390, height: 220 });
  frame.getBoundingClientRect = () => ({ left: 0, top: 60, width: 390, height: 220 });
  target.dispatchEvent(new W.Event('rt-place-held-embed', { bubbles: true, cancelable: true }));
  const clip = frames.find((keys) => keys[0].clipPath);
  assert.ok(clip, 'clipped while it moves');
  assert.match(clip[0].clipPath, /round [\d.]+px\)$/, 'rounded from the start');
  assert.equal(clip[1].clipPath, 'inset(0px 0px round 8px)', 'the post’s corners at the end');
  const scale = 360 / 390;
  assert.ok(
    Math.abs(parseFloat(/round ([\d.]+)px/.exec(clip[0].clipPath)[1]) * scale - 16) < 0.01,
    'looks 16 px round at the feed’s size'
  );
});

test('blocked-probe reports unsupported cleanly when RTPublicBrowser is absent or credentialless is unsupported', async (t) => {
  const missing = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/', signedOut: false });
  const r1 = await missing.send({ action: 'blocked-probe', username: 'BlockedUser' });
  assert.equal(r1.ok, true);
  assert.equal(r1.blocked, false);
  assert.equal(r1.reason, 'unsupported');
  assert.equal(missing.calls.length, 0);
  const firefox = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  firefox.W.RTPublicBrowser = {
    isSupported: () => false,
    read: () => assert.fail('must not read when unsupported')
  };
  const r2 = await firefox.send({ action: 'blocked-probe', username: 'BlockedUser' });
  assert.equal(r2.ok, true);
  assert.equal(r2.blocked, false);
  assert.equal(r2.reason, 'unsupported');
  assert.equal(firefox.calls.length, 0);
  const runtimeUnsupported = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  publicBrowserMock(runtimeUnsupported, () => {
    throw Object.assign(Error('unsupported'), { unsupported: true });
  });
  const r3 = await runtimeUnsupported.send({ action: 'blocked-probe', username: 'BlockedUser' });
  assert.equal(r3.ok, true);
  assert.equal(r3.blocked, false);
  assert.equal(r3.reason, 'unsupported');
});

test('blocked-probe classifies live blocked, nonexistent, suspended, deleted and unavailable hover cards via RTPublicBrowser only', async (t) => {
  const liveHtml = `<script>SML.load(["chunk"])</script><div data-testid="user-hover-card"><a href="/user/BlockedUser/"><span data-testid="nameplate"><span class="truncate">Blocked Display</span></span></a><span>u/BlockedUser</span><img alt="u/BlockedUser avatar" src="https://i.redd.it/snoovatar/avatars/11112222-3333-4444-5555-666677778888.png"><time datetime="2025-12-24T00:00:00Z">Dec 24, 2025</time><div><faceplate-number number="383"></faceplate-number><span>Post karma</span></div><div><faceplate-number number="538"></faceplate-number><span>Comment karma</span></div><button>Follow</button></div>`;
  const e = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  const browser = publicBrowserMock(e, () => liveHtml);
  const live = await e.send({ action: 'blocked-probe', username: 'BlockedUser' });
  assert.equal(live.ok, true);
  assert.equal(live.blocked, true);
  assert.equal(e.calls.length, 0, 'never uses signed-in fetch');
  assert.equal(new URL(browser[0].url).pathname, '/svc/shreddit/user-hover-card/BlockedUser');
  assert.deepEqual(live.profile, {
    username: 'BlockedUser',
    displayName: 'Blocked Display',
    avatar: 'https://i.redd.it/snoovatar/avatars/11112222-3333-4444-5555-666677778888-headshot.png',
    postKarma: 383,
    commentKarma: 538,
    cakeDay: 'Dec 24, 2025'
  });

  const cases = [
    ['not-found', '<script>SML.load(["empty"])</script>'],
    [
      'suspended',
      '<div data-testid="user-hover-card"><img src="https://www.redditstatic.com/shreddit/assets/suspended-snoo.png"><p>Account suspended</p></div>'
    ],
    [
      'deleted',
      '<div data-testid="user-hover-card"><img alt="Deleted user" src="https://www.redditstatic.com/avatars/deleted.png"><p>This account has been deleted.</p></div>'
    ],
    ['unavailable', '<html><body><form id="challenge-form">Prove your humanity</form></body></html>'],
    ['unavailable', '<div data-testid="user-hover-card"><a href="/user/OtherUser/">u/OtherUser</a></div>']
  ];
  for (const [expected, html] of cases) {
    const c = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
    publicBrowserMock(c, () => html);
    const res = await c.send({ action: 'blocked-probe', username: 'BlockedUser' });
    assert.equal(res.ok, true);
    assert.equal(res.blocked, false);
    assert.equal(res.reason, expected, expected);
    assert.equal(c.calls.length, 0);
  }
  const err404 = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  publicBrowserMock(err404, () => {
    throw Object.assign(Error('404'), { status: 404 });
  });
  assert.equal((await err404.send({ action: 'blocked-probe', username: 'BlockedUser' })).reason, 'not-found');
  const err403 = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  publicBrowserMock(err403, () => {
    throw Object.assign(Error('403'), { status: 403 });
  });
  assert.equal(
    (await err403.send({ action: 'blocked-probe', username: 'BlockedUser' })).reason,
    'unavailable'
  );
});

test('blocked-probe rejects foreign usernames, forbidden keys, and mid-flight route changes', async (t) => {
  const e = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  publicBrowserMock(e, () => {
    e.W.history.pushState({}, '', '/user/OtherUser/');
    return '<div data-testid="user-hover-card">u/BlockedUser</div>';
  });
  assert.equal((await e.send({ action: 'blocked-probe', username: 'OtherUser' })).ok, false);
  assert.equal(
    (await e.send({ action: 'blocked-probe', username: 'BlockedUser', url: 'https://evil.test' })).ok,
    false
  );
  assert.match((await e.send({ action: 'blocked-probe', username: 'BlockedUser' })).error, /Page changed/);
  assert.equal(e.calls.length, 0);
});

test('blocked-profile-page parses signed-out metadata, posts/comments, continuations, curated/gated states, and search mode via RTPublicBrowser', async (t) => {
  const moreUrl =
    '/svc/shreddit/profiles/profile_overview-more-posts/top/?sort=top&t=month&after=t3_post1&name=BlockedUser&feedLength=25';
  const profileHtml = `<main>
  <div data-testid="profile-banner"><img src="https://styles.redditmedia.com/t5_1/styles/bannerImage_synthetic.png"></div>
  <img id="profile-icon" src="https://styles.redditmedia.com/t5_1/styles/profileIcon_synthetic.png" alt="u/BlockedUser avatar">
  <h1>Blocked Display</h1>
  <shreddit-feed>
   <shreddit-post id="t3_post1" author="BlockedUser" post-title="Synthetic public post" subreddit-name="example" post-type="text" score="42" comment-count="7" created-timestamp="2026-10-01T12:00:00Z" permalink="/r/example/comments/post1/synthetic_public_post/" nsfw="false"><div slot="post-flair">Discussion</div><div slot="text-body"><p>Hello signed-out world</p></div></shreddit-post>
   <shreddit-post id="t3_foreign" author="OtherUser" post-title="Foreign post" subreddit-name="example" created-timestamp="2026-10-01T11:00:00Z" permalink="/r/example/comments/foreign/x/"></shreddit-post>
   <shreddit-profile-comment comment-id="t1_cmnt1" created-timestamp="2026-10-02T12:00:00Z" permalink="/r/example/comments/post1/synthetic_public_post/cmnt1/"><div id="poster-info-t1_cmnt1"><a href="/user/BlockedUser/">BlockedUser</a></div><a href="/r/example/comments/post1/synthetic_public_post/">Synthetic public post</a><div class="md"><p>Signed-out comment body</p></div><shreddit-comment-action-row score="15" permalink="/r/example/comments/post1/synthetic_public_post/cmnt1/"></shreddit-comment-action-row></shreddit-profile-comment>
   <faceplate-partial src="${moreUrl}"></faceplate-partial>
  </shreddit-feed>
 </main>
 <aside id="right-sidebar-container">
  <p data-testid="profile-description">Synthetic bio text</p>
  <span data-testid="karma-number">12,345</span>
  <div data-testid="post-karma">4,000</div>
  <div data-testid="comment-karma">8,345</div>
  <time data-testid="cake-day" datetime="2020-06-06T00:00:00.000Z">6 y</time>
 </aside>`;
  const nextHtml = `<shreddit-post id="t3_post2" author="BlockedUser" post-title="Page two post" subreddit-name="example" post-type="link" score="10" comment-count="1" created-timestamp="2026-09-01T12:00:00Z" permalink="/r/example/comments/post2/page_two_post/" content-href="https://example.org/article"></shreddit-post><faceplate-partial src="${moreUrl}"></faceplate-partial>`;
  const e = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  const browser = publicBrowserMock(e, (req) => (req.url.includes('more-posts') ? nextHtml : profileHtml));
  const page1 = await e.send({
    action: 'blocked-profile-page',
    username: 'BlockedUser',
    tab: 'overview',
    sort: 'top',
    t: 'month'
  });
  assert.equal(page1.ok, true, page1.error);
  assert.equal(e.calls.length, 0);
  assert.equal(browser[0].url, 'https://www.reddit.com/user/BlockedUser/?sort=top&t=month');
  assert.equal(page1.mode, 'profile');
  assert.equal(page1.signedOut, true);
  assert.deepEqual(page1.metadata, {
    username: 'BlockedUser',
    displayName: 'Blocked Display',
    bio: 'Synthetic bio text',
    avatar: 'https://styles.redditmedia.com/t5_1/styles/profileIcon_synthetic.png',
    banner: 'https://styles.redditmedia.com/t5_1/styles/bannerImage_synthetic.png',
    postKarma: 4000,
    commentKarma: 8345,
    karma: 12345,
    cakeDay: 'Jun 6, 2020',
    curated: false,
    gated: false
  });
  assert.deepEqual(
    page1.posts.map((p) => p.fullname),
    ['t3_post1', 't1_cmnt1'],
    'foreign author excluded'
  );
  assert.equal(page1.posts[0].body, 'Hello signed-out world');
  assert.equal(page1.posts[0].flair, 'Discussion');
  assert.equal(page1.posts[1].kind, 'comment');
  assert.equal(page1.posts[1].body, 'Signed-out comment body');
  assert.equal(page1.posts[1].score, 15);
  assert.equal(page1.nextUrl, moreUrl);
  assert.equal(page1.hasMore, true);

  const page2 = await e.send({
    action: 'blocked-profile-page',
    username: 'BlockedUser',
    moreUrl: page1.nextUrl
  });
  assert.equal(page2.ok, true, page2.error);
  assert.equal(page2.metadata, null);
  assert.deepEqual(
    page2.posts.map((p) => p.fullname),
    ['t3_post2']
  );
  assert.equal(page2.nextUrl, null, 'repeated continuation URL stops pagination');
  assert.equal(page2.hasMore, false);

  // Curated & gated detection
  const curatedEnv = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  publicBrowserMock(
    curatedEnv,
    () =>
      '<main><h1>BlockedUser</h1><div id="empty-feed-content"><img src="https://www.redditstatic.com/shreddit/assets/snoo_wave.png"><p>Welcome! u/BlockedUser likes to keep their posts hidden.</p></div></main>'
  );
  const curated = await curatedEnv.send({
    action: 'blocked-profile-page',
    username: 'BlockedUser',
    tab: 'submitted'
  });
  assert.equal(curated.ok, true);
  assert.equal(curated.metadata.curated, true);
  assert.equal(curated.metadata.gated, false);

  const gatedEnv = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  publicBrowserMock(
    gatedEnv,
    () =>
      '<shreddit-app><div id="shreddit-forbidden"><h1 id="shreddit-forbidden-title">Mature Content</h1></div></shreddit-app>'
  );
  const gated = await gatedEnv.send({ action: 'blocked-profile-page', username: 'BlockedUser' });
  assert.equal(gated.ok, true);
  assert.equal(gated.metadata.gated, true);
  assert.deepEqual(gated.posts, []);

  // Signed-out search mode (posts & comments with cursor pagination)
  const searchEnv = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  const searchBrowser = publicBrowserMock(searchEnv, (req) => {
    const u = new URL(req.url);
    return u.searchParams.get('type') === 'comments'
      ? nativeCommentHtml({
          author: 'BlockedUser',
          next: '/svc/shreddit/search/?q=author%3A%22BlockedUser%22&type=comments&sort=new&cursor=next_c'
        })
      : nativePostHtml({
          author: 'BlockedUser',
          next: '/svc/shreddit/search/?q=author%3A%22BlockedUser%22+cats&type=posts&sort=relevance&t=year&cursor=next_p'
        });
  });
  const sp = await searchEnv.send({
    action: 'blocked-profile-page',
    username: 'BlockedUser',
    type: 'posts',
    query: 'cats',
    sort: 'relevance',
    t: 'year'
  });
  assert.equal(sp.ok, true, sp.error);
  assert.equal(sp.mode, 'search');
  assert.equal(sp.posts.length, 1);
  assert.equal(sp.cursor, 'next_p');
  assert.equal(sp.hasMore, true);
  assert.equal(searchEnv.calls.length, 0);
  assert.equal(new URL(searchBrowser[0].url).searchParams.get('q'), 'author:"BlockedUser" cats');
  const sc = await searchEnv.send({
    action: 'blocked-profile-page',
    username: 'BlockedUser',
    type: 'comments',
    sort: 'new',
    cursor: 'prev_c'
  });
  assert.equal(sc.ok, true, sc.error);
  assert.equal(sc.posts[0].kind, 'comment');
  assert.equal(sc.cursor, 'next_c');
  assert.equal(new URL(searchBrowser[1].url).searchParams.get('cursor'), 'prev_c');

  // Validation rejections
  for (const bad of [
    { username: 'OtherUser' },
    { username: 'BlockedUser', tab: 'saved' },
    { username: 'BlockedUser', sort: 'controversial' },
    { username: 'BlockedUser', t: 'decade' },
    {
      username: 'BlockedUser',
      moreUrl: '/svc/shreddit/profiles/profile_posts-more-posts/new/?name=OtherUser&after=x'
    },
    {
      username: 'BlockedUser',
      moreUrl: 'https://evil.example/svc/shreddit/profiles/profile_posts-more-posts/new/?name=BlockedUser'
    },
    { username: 'BlockedUser', type: 'users' },
    { username: 'BlockedUser', url: 'https://evil.example' }
  ])
    assert.equal((await e.send({ action: 'blocked-profile-page', ...bad })).ok, false, JSON.stringify(bad));
});

test('signed-out profile pages supply their own native cards: render-card reuses them with the page module loader and reads nothing more', async (t) => {
  const loader =
    '<faceplate-loader name="Profile_synthetic" src="concat:aaa,bbb" data-prefix="shreddit/"></faceplate-loader>';
  const listing = `<html><body>${loader}<main><shreddit-feed>
  <article><shreddit-post id="t3_abc12" author="BlockedUser" post-title="Public post" view-context="ProfileFeed" created-timestamp="2026-10-20T12:00:00Z" permalink="/r/example/comments/abc12/public_post/"><a slot="full-post-link" href="/r/example/comments/abc12/public_post/">Public post</a></shreddit-post></article>
  <shreddit-profile-comment comment-id="t1_cmnt1" author="BlockedUser" created-timestamp="2026-10-19T12:00:00Z" permalink="/r/example/comments/abc12/public_post/cmnt1/"><div class="md"><p>Public reply</p></div><shreddit-comment-action-row comment-id="t1_cmnt1" score="3"></shreddit-comment-action-row></shreddit-profile-comment>
 </shreddit-feed></main></body></html>`;
  const e = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  const browser = publicBrowserMock(e, () => listing);
  const page = await e.send({
    action: 'blocked-profile-page',
    username: 'BlockedUser',
    tab: 'overview',
    sort: 'new'
  });
  assert.equal(page.ok, true, page.error);
  assert.deepEqual(
    page.posts.map((p) => p.fullname),
    ['t3_abc12', 't1_cmnt1'],
    'one interleaved overview stream'
  );
  assert.equal('cards' in page, false, 'card markup stays in the page world');
  assert.equal(browser.length, 1);
  const postSlot = nativeTarget(e, { kind: 'post', id: 'abc12', target: 'rt-native-post' }),
    commentSlot = nativeTarget(e, { kind: 'comment', id: 'cmnt1', target: 'rt-native-comment' });
  const rendered = [];
  const Partial = e.W.customElements.get('faceplate-partial'),
    original = Partial.prototype._renderContent;
  Partial.prototype._renderContent = function (text) {
    rendered.push(text);
    return original.call(this, text);
  };
  const post = await e.send({
    action: 'render-card',
    username: 'BlockedUser',
    kind: 'post',
    postId: 'abc12',
    target: postSlot.id,
    anonymous: true
  });
  const comment = await e.send({
    action: 'render-card',
    username: 'BlockedUser',
    kind: 'comment',
    postId: 'cmnt1',
    target: commentSlot.id,
    anonymous: true
  });
  assert.equal(post.ok, true, post.error);
  assert.equal(post.rendered, true);
  assert.equal(comment.ok, true, comment.error);
  assert.equal(comment.rendered, true);
  assert.equal(browser.length, 1, 'no per-card signed-out reads');
  assert.equal(e.calls.length, 0, 'no signed-in reads');
  assert.equal(
    postSlot.querySelector('shreddit-post').getAttribute('view-context'),
    'ProfileFeed',
    'the profile feed card itself'
  );
  assert.equal(postSlot.querySelector('shreddit-post').dataset.rtAnonymousCard, 'true');
  assert.equal(commentSlot.querySelector('shreddit-comment-action-row').hasAttribute('inert'), true);
  assert.ok(
    rendered.length === 2 &&
      rendered.every((text) => text.startsWith('<faceplate-loader name="Profile_synthetic"')),
    'each card carries the page module loader'
  );
  // A compact post card is still Reddit's compact fragment.
  const compact = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/?feedViewType=compactView' });
  const compactBrowser = publicBrowserMock(compact, (req) =>
    req.url.includes('partial-feed-post')
      ? '<shreddit-post id="t3_abc12" author="BlockedUser"></shreddit-post>'
      : listing
  );
  assert.equal(
    (
      await compact.send({
        action: 'blocked-profile-page',
        username: 'BlockedUser',
        tab: 'overview',
        sort: 'new'
      })
    ).ok,
    true
  );
  const compactSlot = nativeTarget(compact, { kind: 'post', id: 'abc12' });
  assert.equal(
    (
      await compact.send({
        action: 'render-card',
        username: 'BlockedUser',
        kind: 'post',
        postId: 'abc12',
        target: compactSlot.id,
        anonymous: true
      })
    ).ok,
    true
  );
  assert.ok(
    compactBrowser.some((req) => req.url.includes('/svc/shreddit/partial-feed-post/t3_abc12')),
    'compact view reads the compact fragment'
  );
});

test('blocked-thread-items returns only this thread’s items that Reddit shows signed out with a live author', async (t) => {
  const e = setup(t, { url: 'https://www.reddit.com/r/example/comments/abc12/a_title/' });
  e.W.document.body.insertAdjacentHTML('afterbegin', '<shreddit-app user-logged-in="true"></shreddit-app>');
  const comment = (id, author, post = 'abc12', body = 'Real words') =>
    `<shreddit-profile-comment comment-id="t1_${id}" author="${author}" permalink="/r/example/comments/${post}/a_title/${id}/"><div id="t1_${id}-comment-rtjson-content" class="md"><p>${body}</p><script>bad()</script></div></shreddit-profile-comment>`;
  const browser = publicBrowserMock(e, (req) => {
    if (req.url.includes('partial-feed-post'))
      return '<shreddit-post id="t3_abc12" author="Blocker" post-type="image" post-title="A title" content-href="https://i.redd.it/chair.png"><div slot="text-body"><div id="t3_abc12-post-rtjson-content"><p>Post words</p></div></div></shreddit-post>';
    if (req.url.includes('t1_live1')) return comment('live1', 'Blocker');
    if (req.url.includes('t1_gone1')) return comment('gone1', '[deleted]');
    if (req.url.includes('t1_else1')) return comment('else1', 'Blocker', 'zzz99');
    return '<main></main>';
  });
  const r = await e.send({
    action: 'blocked-thread-items',
    postId: 'abc12',
    post: true,
    ids: ['t1_live1', 't1_gone1', 't1_else1', 't1_none1']
  });
  assert.equal(r.ok, true, r.error);
  assert.equal(e.calls.length, 0, 'never a signed-in read');
  assert.deepEqual(
    r.comments.map((c) => [c.id, c.author, c.body]),
    [['live1', 'Blocker', 'Real words']]
  );
  assert.equal(r.comments[0].bodyHtml.includes('script'), false);
  assert.deepEqual(
    r.missing.sort(),
    ['t1_else1', 't1_gone1', 't1_none1'],
    'real deletions and other threads are not shown'
  );
  assert.deepEqual(
    { author: r.post.author, body: r.post.body, media: r.post.media },
    { author: 'Blocker', body: 'Post words', media: [{ kind: 'image', url: 'https://i.redd.it/chair.png' }] }
  );
  assert.ok(browser.every((c) => c.action !== 'read' || /isProfile=true/.test(c.url)));
  for (const bad of [
    { postId: 'zzz99' },
    { postId: 'abc12', ids: ['t3_abc12'] },
    { postId: 'abc12', ids: Array.from({ length: 11 }, (_, i) => 't1_a' + i) },
    { postId: 'abc12', url: 'https://evil.example/' }
  ])
    assert.equal((await e.send({ action: 'blocked-thread-items', ...bad })).ok, false, JSON.stringify(bad));
  const signedOut = setup(t, { url: 'https://www.reddit.com/r/example/comments/abc12/a_title/' });
  signedOut.W.document.body.insertAdjacentHTML(
    'afterbegin',
    '<shreddit-app user-logged-in="false"></shreddit-app>'
  );
  publicBrowserMock(signedOut, () => assert.fail('no read'));
  assert.equal(
    (await signedOut.send({ action: 'blocked-thread-items', postId: 'abc12', ids: ['t1_live1'] })).ok,
    false
  );
});

test('a busy signed-out transport delays a blocked-profile page instead of failing it', async (t) => {
  const e = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  let attempts = 0;
  e.W.RTPublicBrowser = {
    isSupported: () => true,
    read: async () => {
      attempts++;
      if (attempts < 3) throw Error('Public checks are busy. Try again shortly.');
      return '<main><shreddit-feed><shreddit-post id="t3_abc12" author="BlockedUser" post-title="Public" created-timestamp="2026-10-20T12:00:00Z" permalink="/r/example/comments/abc12/public/"></shreddit-post></shreddit-feed></main>';
    }
  };
  const sent = e.send({
    action: 'blocked-profile-page',
    username: 'BlockedUser',
    mode: 'profile',
    view: 'overview',
    sort: 'new'
  });
  await clockFor(e.W).tickAsync(400); // two busy answers, a 200 ms wait after each
  const page = await sent;
  assert.equal(page.ok, true, page.error);
  assert.equal(attempts, 3);
  assert.deepEqual(
    page.posts.map((p) => p.fullname),
    ['t3_abc12']
  );
});

test('a remount repeating a cancelled blocked-profile read joins the read in flight instead of starting over', async (t) => {
  let finish;
  const e = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/comments/' }),
    w = e.W;
  const browser = publicBrowserMock(
    e,
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const send = (id, input) =>
    new Promise((resolve) => {
      const listener = (event) => {
        const r = JSON.parse(event.detail);
        if (r.id !== id) return;
        w.document.removeEventListener('rt-post-response', listener);
        resolve(r);
      };
      w.document.addEventListener('rt-post-response', listener);
      w.document.dispatchEvent(
        new w.CustomEvent('rt-post-request', { detail: JSON.stringify({ channel: 'test', id, ...input }) })
      );
    });
  const request = {
    action: 'blocked-profile-page',
    username: 'BlockedUser',
    mode: 'profile',
    view: 'comments',
    sort: 'new'
  };
  const first = send('first', request);
  await new Promise((r) => setImmediate(r));
  w.document.dispatchEvent(
    new w.CustomEvent('rt-post-request', {
      detail: JSON.stringify({ channel: 'test', id: 'first', action: 'cancel' })
    })
  );
  assert.match((await first).error, /cancelled/);
  const second = send('second', request);
  await new Promise((r) => setImmediate(r));
  finish(
    '<main><shreddit-feed><shreddit-profile-comment comment-id="t1_cmnt1" author="BlockedUser" created-timestamp="2026-10-19T12:00:00Z" permalink="/r/example/comments/abc12/public_post/cmnt1/"><div class="md"><p>Reply</p></div></shreddit-profile-comment></shreddit-feed></main>'
  );
  const result = await second;
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(
    result.posts.map((p) => p.fullname),
    ['t1_cmnt1']
  );
  assert.deepEqual(
    browser.map((call) => call.action),
    ['read'],
    'one physical read, never aborted'
  );
  // Settled reads are not reused: the next request reads again.
  const third = send('third', request);
  await new Promise((r) => setImmediate(r));
  finish('<main><shreddit-feed></shreddit-feed></main>');
  await third;
  assert.equal(browser.filter((call) => call.action === 'read').length, 2);
});

test('render-card with anonymous:true uses RTPublicBrowser and marks vote/reply/overflow read-only while preserving permalinks, Share and Download', async (t) => {
  const postHtml = `<article><shreddit-post id="t3_abc12" author="BlockedUser" post-title="Public post" created-timestamp="2026-10-20T12:00:00Z"><a slot="full-post-link" href="/r/example/comments/abc12/public_post/">Public post</a><shreddit-post-overflow-menu><button>Save</button></shreddit-post-overflow-menu><rpl-action-bar><div data-testid="action-row"><span class="rpl-vote-button-group upvote"><button aria-label="Upvote" aria-pressed="true"><svg class="vote-icon-outline"></svg><svg class="vote-icon-fill"></svg></button><button aria-label="Downvote">↓</button></span><a href="/r/example/comments/abc12/public_post/">5 comments</a><button aria-label="Share">Share</button><button data-rt-download="action">Download</button></div></rpl-action-bar></shreddit-post></article>`;
  const e = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/?feedViewType=compactView' });
  const browser = publicBrowserMock(e, () => postHtml);
  const slot = nativeTarget(e, { kind: 'post', id: 'abc12' });
  const outgoing = e.W.document.createElement('div');
  outgoing.dataset.rtProfileHandoff = '';
  outgoing.innerHTML = '<main><shreddit-post id="t3_abc12"></shreddit-post></main>';
  e.W.document.body.append(outgoing);
  const r = await e.send({
    action: 'render-card',
    username: 'BlockedUser',
    kind: 'post',
    postId: 'abc12',
    target: slot.id,
    anonymous: true
  });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.rendered, true);
  assert.equal(r.anonymous, true);
  assert.equal(e.calls.length, 0, 'never uses signed-in fetch');
  const u = new URL(browser[0].url);
  assert.equal(u.pathname, '/svc/shreddit/partial-feed-post/t3_abc12');
  assert.equal(u.searchParams.get('isProfile'), 'true');
  assert.equal(u.searchParams.get('fvt'), 'compactView');
  const card = slot.querySelector('shreddit-post');
  assert.equal(card.dataset.rtAnonymousCard, 'true');
  assert.equal(card.querySelector('shreddit-post-overflow-menu').hasAttribute('inert'), true);
  assert.equal(card.querySelector('button[aria-label="Upvote"]').hasAttribute('inert'), true);
  assert.equal(card.querySelector('button[aria-label="Downvote"]').disabled, true);
  assert.equal(card.querySelector('button[aria-label="Upvote"]').getAttribute('aria-pressed'), 'false');
  assert.equal(card.querySelector('.rpl-vote-button-group').classList.contains('upvote'), false);
  assert.equal(card.querySelector('.vote-icon-fill').style.display, 'none');
  // Permalinks, Share, and Download stay interactive
  assert.equal(card.querySelector('rpl-action-bar').hasAttribute('inert'), false);
  assert.equal(card.querySelector('a[slot="full-post-link"]').hasAttribute('inert'), false);
  assert.equal(card.querySelector('button[aria-label="Share"]').hasAttribute('inert'), false);
  assert.equal(card.querySelector('[data-rt-download="action"]').hasAttribute('inert'), false);

  // Bare comment action row (no Share/Download inside) gets inert directly
  const commentHtml = `<article><shreddit-profile-comment comment-id="t1_cmnt1" author="BlockedUser" created-timestamp="2026-10-20T12:00:00Z"><a href="/r/example/comments/abc12/public_post/cmnt1/">Permalink</a><div class="md">Public reply</div><shreddit-comment-action-row comment-id="t1_cmnt1" score="3"></shreddit-comment-action-row></shreddit-profile-comment></article>`;
  const ce = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/comments/' });
  const cBrowser = publicBrowserMock(ce, () => commentHtml);
  const cSlot = nativeTarget(ce, { kind: 'comment', id: 'cmnt1' });
  const cr = await ce.send({
    action: 'render-card',
    username: 'BlockedUser',
    kind: 'comment',
    postId: 'cmnt1',
    target: cSlot.id,
    anonymous: true
  });
  assert.equal(cr.ok, true, cr.error);
  assert.equal(cr.rendered, true);
  assert.equal(ce.calls.length, 0);
  assert.equal(cBrowser[0].url, 'https://www.reddit.com/svc/shreddit/comment/t1_cmnt1?isProfile=true');
  assert.equal(cSlot.querySelector('shreddit-comment-action-row').hasAttribute('inert'), true);
  assert.equal(cSlot.querySelector('shreddit-comment-action-row').getAttribute('vote-state'), 'NONE');
  assert.equal(cSlot.querySelector('a[href*="/cmnt1/"]').hasAttribute('inert'), false);

  // Unsupported browser fails closed without signed-in fallback
  const unsupported = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  unsupported.W.RTPublicBrowser = { isSupported: () => false, read: () => assert.fail('must not read') };
  const uSlot = nativeTarget(unsupported, { kind: 'post', id: 'abc12' });
  const ur = await unsupported.send({
    action: 'render-card',
    username: 'BlockedUser',
    kind: 'post',
    postId: 'abc12',
    target: uSlot.id,
    anonymous: true
  });
  assert.equal(ur.ok, false);
  assert.equal(unsupported.calls.length, 0);
});

test('blocked profile search enables the native scope once and keeps a user dismissal', async (t) => {
  const { W } = setup(t);
  const doc = W.document;
  W.customElements.define(
    'reddit-search-large',
    class extends W.HTMLElement {
      isSearchScopeEnabled = false;
    }
  );
  doc.body.innerHTML =
    '<reddit-search-large></reddit-search-large><div data-rt-account-state="blocked" data-rt-username="Example"></div><div id="shreddit-forbidden"></div>';
  const header = doc.querySelector('reddit-search-large'),
    notice = doc.querySelector('#shreddit-forbidden');
  header.setAttribute('scope', JSON.stringify({ type: 'profile', name: 'Example', path: '/user/Example/' }));
  header.attachShadow({ mode: 'open' }).innerHTML =
    '<rpl-input-chip class="scoped-search-pill"></rpl-input-chip>';
  doc.documentElement.setAttribute('data-rt-profile-scope-pending', '');
  await Promise.resolve();
  assert.equal(header.isSearchScopeEnabled, false);
  notice.dataset.rtArchiveNotice = 'true';
  await Promise.resolve();
  assert.equal(header.isSearchScopeEnabled, false, 'a confirmed shell is still loading');
  assert.equal(header.hasAttribute('data-rt-profile-scope-hidden'), true);
  assert.ok(header.shadowRoot.querySelector('style'));
  doc.documentElement.removeAttribute('data-rt-profile-scope-pending');
  await Promise.resolve();
  assert.equal(header.isSearchScopeEnabled, true);
  assert.equal(header.hasAttribute('data-rt-profile-scope-hidden'), false);
  header.isSearchScopeEnabled = false;
  doc.body.append(doc.createElement('span'));
  await Promise.resolve();
  assert.equal(header.isSearchScopeEnabled, false);
  const replacement = header.cloneNode();
  header.replaceWith(replacement);
  await Promise.resolve();
  assert.equal(replacement.isSearchScopeEnabled, true);
  notice.removeAttribute('data-rt-archive-notice');
  await Promise.resolve();
  assert.equal(replacement.isSearchScopeEnabled, false);
});

test('user-avatar with anonymous:true resolves headshot via RTPublicBrowser without signed-in cookies or cache mixing', async (t) => {
  const full = 'https://i.redd.it/snoovatar/avatars/abcdef01-2345-6789-abcd-ef0123456789.png';
  const expected = 'https://i.redd.it/snoovatar/avatars/abcdef01-2345-6789-abcd-ef0123456789-headshot.png';
  const e = setup(t, {
    url: 'https://www.reddit.com/user/BlockedUser/',
    fetcher: async () => nativeResponse('<div data-testid="user-hover-card"></div>')
  });
  const browser = publicBrowserMock(
    e,
    () => `<div data-testid="user-hover-card"><img alt="u/BlockedUser avatar" src="${full}"></div>`
  );
  // Signed-in lookup returns empty (blocked); anonymous lookup must NOT reuse that empty cache entry.
  assert.equal((await e.send({ action: 'user-avatar', username: 'BlockedUser' })).avatar, '');
  assert.equal(e.calls.length, 1);
  const anon = await e.send({ action: 'user-avatar', username: 'BlockedUser', anonymous: true });
  assert.equal(anon.ok, true);
  assert.equal(anon.avatar, expected);
  assert.equal(e.calls.length, 1, 'anonymous lookup never uses signed-in fetch');
  assert.equal(browser.length, 1);
  assert.equal(new URL(browser[0].url).pathname, '/svc/shreddit/user-hover-card/BlockedUser');
  // Cached per anonymous username
  assert.equal(
    (await e.send({ action: 'user-avatar', username: 'blockeduser', anonymous: true })).avatar,
    expected
  );
  assert.equal(browser.length, 1);
  // Unsupported browser returns empty safely with zero signed-in fetch
  const noBrowser = setup(t, { url: 'https://www.reddit.com/user/BlockedUser/' });
  const res = await noBrowser.send({ action: 'user-avatar', username: 'BlockedUser', anonymous: true });
  assert.equal(res.ok, true);
  assert.equal(res.avatar, '');
  assert.equal(noBrowser.calls.length, 0);
});

test('profile placeholder tracking handles mutations and releases detached feeds without scroll rescans', async (t) => {
  const { W, feed, held, controller, run, observers } = virtualFeed(t);
  const first = held('first', -9000, 400);
  controller.topStack.push(first);
  W.document.dispatchEvent(new W.Event('scroll'));
  run();
  const observer = observers.find((value) => value.targets.has(first.placeholder));
  assert.ok(observer);
  let searches = 0;
  const query = feed.querySelectorAll;
  feed.querySelectorAll = function (selector) {
    if (selector.includes('virtualized-placeholder')) searches++;
    return query.call(this, selector);
  };
  for (let i = 0; i < 12; i++) W.document.dispatchEvent(new W.Event('scroll'));
  assert.equal(searches, 0, 'scroll reads no placeholder list');
  const next = held('next', -9200, 400);
  await Promise.resolve();
  assert.ok(observer.targets.has(next.placeholder));
  next.placeholder.remove();
  await Promise.resolve();
  assert.equal(observer.targets.has(next.placeholder), false);
  W.history.pushState({}, '', '/r/example/comments/abc/title/');
  feed.parentElement.replaceChildren(W.document.createElement('shreddit-post'));
  await Promise.resolve();
  assert.equal(observer.targets.size, 0);
  assert.equal(controller.topStack[0], first, 'a feed kept by Reddit retains its original batch for Back');
});

test('switching the observed profile feed draws again the posts the old feed skipped', async (t) => {
  const { W, feed, card, run, observers } = virtualFeed(t);
  W.document.documentElement.setAttribute('data-rt-smooth-feed', '');
  const far = card('far', -3000, 480),
    near = card('near', 0, 300);
  feed.append(far, near);
  await new Promise((r) => setTimeout(r, 0));
  run();
  const skip = observers.find((o) => o.targets.has(far));
  skip.callback([{ target: far, isIntersecting: false, boundingClientRect: { height: 480 } }], skip);
  run();
  assert.equal(far.hasAttribute('data-rt-skip'), true);
  const next = W.document.createElement('shreddit-feed');
  next.setAttribute('data-rt-loading-owner', 'extension');
  next.virtualization = { host: next, topStack: [], topPadding: 0, _virtualizeTop() {} };
  feed.before(next);
  W.document.dispatchEvent(new W.Event('scroll'));
  await clockFor(W).tickAsync(W.__rtFeedIdleMs * 2 + 20);
  run();
  assert.equal(feed.isConnected, true);
  assert.equal(far.hasAttribute('data-rt-skip'), false, 'nothing is left to draw it again otherwise');
  assert.equal(far.style.containIntrinsicSize, '');
});

test('a 403 from a hover card pauses every avatar lookup instead of trying the next author', async (t) => {
  const e = setup(t, { fetcher: async () => nativeResponse('', 403) });
  const first = await e.send({ action: 'user-avatar', username: 'One' });
  assert.equal(first.deferred, true);
  const second = await e.send({ action: 'user-avatar', username: 'Two' });
  assert.equal(second.deferred, true);
  assert.equal(e.calls.length, 1, 'no second request to Reddit');
});

test('awaiting-status and status never call the refused /api/info.json', async (t) => {
  const e = setup(t, {
    url: 'https://www.reddit.com/r/Alpha/',
    fetcher: async (url) => nativeResponse(statusPost(new URL(url).pathname.split('_').pop()))
  });
  const r1 = await e.send({ action: 'awaiting-status', subreddit: 'Alpha', ids: ['aa'] });
  assert.equal(r1.ok, true);
  assert.equal(r1.refused, true);
  assert.deepEqual(r1.statuses, []);
  assert.equal(e.calls.length, 0, 'awaiting-status makes no request');
  assert.equal((await e.send({ action: 'awaiting-status', subreddit: 'Alpha', ids: ['../x'] })).ok, false);
  const e2 = setup(t, {
    fetcher: async (url) => nativeResponse(statusPost(new URL(url).pathname.split('_').pop()))
  });
  await e2.send({ action: 'status', username: 'Example', kind: 'post', ids: ['one'] });
  assert.deepEqual(
    e2.calls.map(([u]) => new URL(u).pathname),
    ['/svc/shreddit/partial-feed-post/t3_one']
  );
});
test('a preview holds Reddit’s player muted (out of its volume sync) and hands it back; Reddit’s own force-muted stays', (t) => {
  const { W } = setup(t, { url: 'https://www.reddit.com/r/example/' });
  const d = W.document,
    make = (id, forced = false) => {
      const post = d.createElement('shreddit-post');
      post.id = 't3_' + id;
      const player = post.appendChild(d.createElement('shreddit-player'));
      player.setAttribute('player-type', 'in_feed_player');
      player.setAttribute('post-id', 't3_' + id);
      player.forceMuted = forced;
      player.attachShadow({ mode: 'open' }).append(d.createElement('video'));
      d.body.append(post);
      return player;
    };
  const a = make('aaa1'),
    b = make('bbb2', true);
  for (const player of [a, b])
    player.dispatchEvent(new W.Event('rt-prepare-feed-preview', { bubbles: true }));
  assert.equal(a.forceMuted, true, 'held while previewing');
  assert.equal(b.forceMuted, true);
  for (const player of [a, b])
    player.dispatchEvent(new W.Event('rt-release-feed-preview', { bubbles: true }));
  assert.equal(a.forceMuted, false, 'handed back');
  assert.equal(b.forceMuted, true, 'Reddit’s own setting is left alone');
  // Untrusted presses (tests, pages) don't release it; only the reader's own does.
  a.dispatchEvent(new W.Event('rt-prepare-feed-preview', { bubbles: true }));
  a.dispatchEvent(new W.MouseEvent('pointerdown', { bubbles: true, composed: true }));
  assert.equal(a.forceMuted, true);
});

test('a held preview keeps its real level, muted, so nothing later shows it unmuted at 0', (t) => {
  const { W } = setup(t, { url: 'https://www.reddit.com/r/example/' });
  W.localStorage.setItem(
    '@reddit/shreddit-player-media-volume',
    JSON.stringify({ volume: 0.7, muted: false })
  );
  const d = W.document,
    make = (id, volume) => {
      const post = d.createElement('shreddit-post');
      post.id = 't3_' + id;
      const player = post.appendChild(d.createElement('shreddit-player'));
      player.setAttribute('player-type', 'in_feed_player');
      player.setAttribute('post-id', 't3_' + id);
      const video = d.createElement('video');
      video.volume = volume;
      video.muted = false;
      // Reddit's force-mute drops the volume to 0 (initializeVolume) and leaves it there when lifted.
      const zero = () => {
        video.volume = 0;
        video.muted = true;
        video.dispatchEvent(new W.Event('volumechange'));
      };
      let forced = false;
      Object.defineProperty(player, 'forceMuted', {
        get: () => forced,
        set: (v) => {
          forced = v;
          if (v) zero();
        },
        configurable: true
      });
      const sync = { _suppressVolumeSync: false, suppressedAt: [] };
      player.mediaSyncController = sync;
      video.addEventListener('volumechange', () => sync.suppressedAt.push(sync._suppressVolumeSync));
      player.attachShadow({ mode: 'open' }).append(video);
      d.body.append(post);
      return { player, video, zero, sync };
    };
  const a = make('aaa1', 0.5),
    z = make('zzz9', 0),
    fresh = make('fff3', 1);
  a.player.dataset.rtHoldLevel = '0.5';
  for (const { player } of [a, z, fresh])
    player.dispatchEvent(new W.Event('rt-prepare-feed-preview', { bubbles: true }));
  assert.deepEqual(
    [a.video.volume, a.video.muted],
    [0.5, true],
    'held: muted at the remembered level, not 0'
  );
  assert.equal('rtHoldLevel' in a.player.dataset, false);
  assert.deepEqual([z.video.volume, z.video.muted], [0.7, true], 'nothing remembered: Reddit’s saved level');
  assert.equal(
    fresh.video.volume,
    0.7,
    'a player Reddit hasn’t set up yet (1.0) takes Reddit’s level, not 100%'
  );
  W.localStorage.removeItem('@reddit/shreddit-player-media-volume');
  const bare = make('bbb4', 1);
  bare.player.dispatchEvent(new W.Event('rt-prepare-feed-preview', { bubbles: true }));
  assert.equal(bare.video.volume, 0.25, 'nothing saved anywhere: Reddit’s default');
  a.zero();
  assert.equal(a.video.volume, 0.5, 'Reddit re-initialising it while held is put back');
  assert.equal(a.sync._suppressVolumeSync, true, 'out of Reddit’s volume sync while it is put back');
  for (const { player } of [a, z])
    player.dispatchEvent(new W.Event('rt-release-feed-preview', { bubbles: true }));
  assert.equal(a.player.forceMuted, false);
  assert.equal(a.video.volume, 0.5);
  // Unmuted afterwards by anything: audible, never on at 0.
  a.video.muted = false;
  assert.equal(a.video.volume > 0, true);
  // After release Reddit's changes are its own again.
  a.zero();
  assert.equal(a.video.volume, 0, 'no longer held');
});

test('stale YouTube players are pruned after lite-youtube virtualization rebuild so preview re-activates cleanly', async (t) => {
  const { W } = setup(t, { url: 'https://www.reddit.com/r/videos/' });
  const embed = W.document.createElement('shreddit-embed');
  embed.setAttribute('providername', 'YouTube');
  const root = embed.attachShadow({ mode: 'open' });
  W.document.body.append(embed);
  const makeLite = () => {
    const lite = W.document.createElement('lite-youtube');
    const calls = [];
    let frame = null;
    const player = {
      mute() {
        calls.push('mute');
      },
      playVideo() {
        calls.push('play');
      },
      pauseVideo() {
        calls.push('pause');
      },
      isMuted: () => true,
      getPlayerState: () => 2,
      getIframe: () => frame
    };
    lite.activate = () => {
      lite.classList.add('lyt-activated');
      frame = W.document.createElement('iframe');
      lite.append(frame);
    };
    lite.getYTPlayer = async () => player;
    return { lite, calls, player };
  };
  const first = makeLite();
  root.append(first.lite);
  embed.dataset.rtEmbedPreview = 'on';
  embed.dispatchEvent(new W.Event('rt-embed-preview', { bubbles: true, cancelable: true }));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(first.calls, ['mute', 'play']);
  // Reddit virtualizes & rebuilds lite-youtube inside the same shreddit-embed host.
  first.lite.remove();
  const second = makeLite();
  root.append(second.lite);
  embed.dataset.rtEmbedPreview = 'on';
  embed.dispatchEvent(new W.Event('rt-embed-preview', { bubbles: true, cancelable: true }));
  await new Promise((r) => setImmediate(r));
  assert.equal(second.lite.classList.contains('lyt-activated'), true, 're-activates fresh lite-youtube');
  assert.deepEqual(second.calls, ['mute', 'play'], 'drives the new player instead of stale reference');
});

test('feed YouTube embed never arms Reddit auto-reactivation and clears hasActivatedYouTubePlayer on pause, stop, disconnect and reconnect', async (t) => {
  const { W } = setup(t, {
    intersection: true,
    url: 'https://www.reddit.com/r/videos/',
    before: (win) => {
      win.customElements.define(
        'shreddit-embed',
        class extends win.HTMLElement {
          setupLoadObserver() {
            this.loadObserver = new win.IntersectionObserver(() => {}, { rootMargin: '200px' });
          }
          pausePlayback() {
            this.pausedCalls = (this.pausedCalls || 0) + 1;
          }
          disconnectedCallback() {
            this.pausePlayback();
          }
        }
      );
    }
  });
  const post = W.document.createElement('shreddit-post');
  post.id = 't3_feed1';
  W.document.body.append(post);
  const embed = post.appendChild(W.document.createElement('shreddit-embed'));
  embed.setAttribute('providername', 'YouTube');
  const lite = W.document.createElement('lite-youtube');
  embed.liteYoutubeElement = lite;
  const own = { muted: false, playing: false };
  const player = {
    isMuted: () => own.muted,
    mute() {
      own.muted = true;
    },
    unMute() {
      own.muted = false;
    },
    playVideo() {
      own.playing = true;
    },
    pauseVideo() {
      own.playing = false;
    },
    getPlayerState: () => (own.playing ? 1 : 2)
  };
  lite.activate = () => lite.classList.add('lyt-activated');
  lite.getYTPlayer = async () => player;
  embed.dataset.rtEmbedPreview = 'on';
  embed.dispatchEvent(new W.Event('rt-embed-preview', { bubbles: true, cancelable: true }));
  await new Promise((r) => setImmediate(r));
  assert.equal(
    Boolean(embed.hasActivatedYouTubePlayer),
    false,
    'feed preview never arms Reddit auto-reactivation'
  );
  // Simulate Reddit native click having set hasActivatedYouTubePlayer=true; rt-embed-pause freezes WITHOUT unmuting and clears it.
  embed.hasActivatedYouTubePlayer = true;
  delete embed.dataset.rtEmbedPreview;
  assert.equal(
    embed.dispatchEvent(new W.Event('rt-embed-pause', { bubbles: true, cancelable: true })),
    false
  );
  assert.equal(own.playing, false);
  assert.equal(own.muted, true, 'pause freezes without unmuting');
  assert.equal(embed.hasActivatedYouTubePlayer, false);
  // rt-embed-stop also clears hasActivatedYouTubePlayer on feed embeds.
  embed.hasActivatedYouTubePlayer = true;
  embed.dispatchEvent(new W.Event('rt-embed-stop', { bubbles: true }));
  assert.equal(embed.hasActivatedYouTubePlayer, false);
  // Disconnecting a feed YouTube embed (pausePlayback invoked by disconnectedCallback) clears hasActivatedYouTubePlayer.
  embed.hasActivatedYouTubePlayer = true;
  embed.remove();
  assert.equal(embed.hasActivatedYouTubePlayer, false);
  assert.equal(embed.pausedCalls, 1);
  // Reconnecting an unactivated feed YouTube embed (setupLoadObserver) also clears stale hasActivatedYouTubePlayer.
  lite.classList.remove('lyt-activated');
  embed.hasActivatedYouTubePlayer = true;
  post.append(embed);
  embed.setupLoadObserver();
  assert.equal(embed.hasActivatedYouTubePlayer, false);
});

test('YouTube onStateChange dispatches rt-embed-paused on pause/end and rt-embed-restore stays paused/muted then yields to preview', async (t) => {
  const { W } = setup(t, { url: 'https://www.reddit.com/r/videos/' });
  const post = W.document.createElement('shreddit-post');
  post.id = 't3_feed2';
  W.document.body.append(post);
  const y = ytPage(W, { muted: false, volume: 80 });
  post.append(y.embed);
  let time = 0,
    seeks = [];
  y.player.getCurrentTime = () => time;
  y.player.seekTo = (tVal) => {
    seeks.push(tVal);
    time = tVal;
  };
  const events = [];
  for (const name of ['rt-embed-playing', 'rt-embed-paused'])
    y.embed.addEventListener(name, () => events.push(name));
  // Restore on an unactivated lite-youtube at 19.4s, paused & muted.
  y.embed.dataset.rtStart = '19.4';
  y.embed.dataset.rtMuted = 'true';
  y.embed.dataset.rtPaused = 'true';
  assert.equal(y.send('rt-embed-restore'), false, 'rt-embed-restore handled');
  y.ready();
  await y.settle();
  const params = new URLSearchParams(y.lite.getAttribute('params') || '');
  assert.equal(params.get('start'), '19');
  assert.equal(params.get('mute'), '1');
  assert.equal(params.get('autoplay'), '0');
  assert.equal(y.own.playing, false, 'paused after restore');
  assert.equal(y.own.muted, true, 'muted during paused restore');
  assert.equal(
    y.embed.hasActivatedYouTubePlayer,
    false,
    'feed restore does not arm Reddit auto-reactivation'
  );
  // YouTube's internal autoplay=1 fires state 1 at t=0: suppressed, re-seeked, re-paused, NO rt-embed-playing emitted.
  time = 0;
  y.own.playing = true;
  y.changed(1);
  assert.equal(y.own.playing, false, 'suppressed unsolicited autoplay');
  assert.equal(time, 19.4, 're-seeked to restored time');
  assert.deepEqual(events, [], 'no spurious rt-embed-playing during paused restore');
  // Hover preview cancels restore cleanly and plays from restored time.
  y.start();
  await y.settle();
  assert.equal(y.own.playing, true);
  assert.equal(y.own.muted, true);
  y.changed(1);
  y.changed(2);
  y.changed(0);
  assert.deepEqual(events, ['rt-embed-playing', 'rt-embed-paused', 'rt-embed-paused']);
});

test('a YouTube player held into its post is still its embed’s player: Unmute on open reaches it', async (t) => {
  const { W } = setup(t, {
    url: 'https://www.reddit.com/r/videos/',
    before: (W) => {
      W.Element.prototype.moveBefore = function (node, ref) {
        return this.insertBefore(node, ref);
      };
    }
  });
  const d = W.document;
  d.body.innerHTML = '<shreddit-feed><shreddit-post id="t3_abc"></shreddit-post></shreddit-feed>';
  const y = ytPage(W, { volume: 70 });
  d.querySelector('shreddit-post').append(y.embed);
  y.embed.attachShadow({ mode: 'open' }).append(y.lite);
  const frame = y.lite.appendChild(d.createElement('iframe'));
  frame.src = 'https://www.youtube.com/embed/x?enablejsapi=1';
  frame.getBoundingClientRect = () => ({ left: 10, top: 100, width: 360, height: 203 });
  y.player.getIframe = () => frame;
  y.ready();
  y.start();
  await y.settle();
  assert.deepEqual(y.state(), [true, 70, true], 'previewing muted');
  const hold = new W.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true });
  y.embed.dispatchEvent(hold);
  assert.equal(hold.defaultPrevented, true);
  assert.equal(y.lite.contains(frame), false, 'the iframe left its lite-youtube');
  delete y.embed.dataset.rtEmbedPreview;
  y.send('rt-embed-sound');
  await y.settle();
  assert.deepEqual(y.state(), [false, 70, true], 'sound on, at its own volume');
});

test('S07 own-list clears issued cursors on account switch and enforces 429 cooldown', async (t) => {
  const next = '/svc/shreddit/profiles/profile_upvoted-more-posts/new/?name=Example&after=u2';
  const card =
    '<main><shreddit-feed><shreddit-post id="t3_u1" author="Other" subreddit-name="Alpha" post-title="Upvoted" created-timestamp="2023-11-14T22:13:20.000Z" post-type="text" permalink="/r/Alpha/comments/u1/test/" score="5" comment-count="0"><div slot="text-body">Body</div></shreddit-post><faceplate-partial src="' +
    next.replaceAll('&', '&amp;') +
    '"></faceplate-partial></shreddit-feed></main>';
  let rateLimit = false;
  const s = setup(t, {
    url: 'https://www.reddit.com/user/Example/search/?rt_list=upvoted',
    before: (W) => {
      W.document.body.innerHTML =
        '<shreddit-app user-logged-in="true" logged-in-user-id="t2_one"></shreddit-app>';
    },
    fetcher: async (href) => {
      const u = new URL(href);
      if (u.pathname === '/user/me/')
        return {
          ok: true,
          status: 200,
          url: 'https://www.reddit.com/user/Example/',
          headers: new Headers(),
          text: async () => ''
        };
      if (rateLimit)
        return {
          ok: false,
          status: 429,
          headers: new Headers({ 'retry-after': '45' }),
          text: async () => ''
        };
      return { ok: true, status: 200, headers: new Headers(), text: async () => card };
    }
  });
  const p1 = await s.send({ action: 'own-list', username: 'Example', list: 'upvoted' });
  assert.equal(p1.ok, true, p1.error);
  assert.equal(p1.after, next);
  // Account switch invalidates previously issued cursors before any fetch.
  s.W.document.querySelector('shreddit-app').setAttribute('logged-in-user-id', 't2_two');
  const callsBefore = s.calls.length;
  const stale = await s.send({ action: 'own-list', username: 'Example', list: 'upvoted', after: p1.after });
  assert.equal(stale.ok, false);
  assert.equal(s.calls.length, callsBefore);
  // HTTP 429 starts shared cooldown and blocks immediate retries.
  rateLimit = true;
  const limited = await s.send({ action: 'own-list', username: 'Example', list: 'upvoted' });
  assert.equal(limited.ok, false);
  assert.match(limited.error, /rate limit/i);
  const callsAfter429 = s.calls.length;
  const blocked = await s.send({ action: 'own-list', username: 'Example', list: 'upvoted' });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /wait/i);
  assert.equal(s.calls.length, callsAfter429);
});

test('S08 redaction reuses live DOM only when sort and t=all match', async (t) => {
  const html =
    '<main><shreddit-feed><shreddit-post id="t3_top1" author="Example" post-title="Top post" permalink="/r/Alpha/comments/top1/slug/" created-timestamp="2023-05-02T00:00:00Z" post-type="text" score="42"><div slot="text-body"><p>Top body</p></div></shreddit-post></shreddit-feed></main>';
  const matching = setup(t, {
    url: 'https://www.reddit.com/user/Example/submitted/?sort=top&t=all',
    before: (W) => {
      W.document.body.innerHTML = html;
    },
    fetcher: async (href) => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () =>
        new URL(href).pathname === '/api/me.json'
          ? JSON.stringify({ data: { name: 'Example', modhash: 'abcdef1234567890' } })
          : html
    })
  });
  await matching.send({ action: 'redact-identity' });
  const reused = await matching.send({
    action: 'redact-list',
    username: 'Example',
    source: 'submitted',
    sort: 'top'
  });
  assert.equal(reused.ok, true, reused.error);
  assert.equal(reused.items[0].fullname, 't3_top1');
  assert.equal(matching.calls.length, 1, 'live DOM reused when sort=top&t=all matches');

  const wrongRange = setup(t, {
    url: 'https://www.reddit.com/user/Example/submitted/?sort=top&t=week',
    before: (W) => {
      W.document.body.innerHTML = html;
    },
    fetcher: async (href) => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () =>
        new URL(href).pathname === '/api/me.json'
          ? JSON.stringify({ data: { name: 'Example', modhash: 'abcdef1234567890' } })
          : html
    })
  });
  await wrongRange.send({ action: 'redact-identity' });
  const fetched = await wrongRange.send({
    action: 'redact-list',
    username: 'Example',
    source: 'submitted',
    sort: 'top'
  });
  assert.equal(fetched.ok, true, fetched.error);
  assert.equal(wrongRange.calls.length, 2, 't=week page is not reused for t=all discovery');
  assert.equal(new URL(wrongRange.calls[1][0]).searchParams.get('t'), 'all');
});

test('S09 mod-status validates unpacking-overflow-menu and unapproved parses shreddit-post items and rejects broken HTML', async (t) => {
  const s = setup(t, {
    url: 'https://www.reddit.com/r/Alpha/',
    before: (W) => {
      W.document.cookie = 'csrf_token=tok';
      W.document.body.innerHTML =
        '<shreddit-app user-logged-in="true" logged-in-user-id="t2_m1"></shreddit-app>' +
        '<div data-rt-ui="fake"><shreddit-post-overflow-menu is-moderator=""></shreddit-post-overflow-menu></div>' +
        '<shreddit-post subreddit-name="Other"><shreddit-post-overflow-menu is-moderator=""></shreddit-post-overflow-menu></shreddit-post>' +
        '<shreddit-post subreddit-name="Alpha"><unpacking-overflow-menu is-moderator=""></unpacking-overflow-menu></shreddit-post>';
    },
    fetcher: async (href) => {
      const u = new URL(href);
      if (u.pathname === '/svc/shreddit/graphql')
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          text: async () =>
            JSON.stringify({
              data: {
                identity: { isModerator: true },
                subredditInfoByName: { __typename: 'Subreddit', modPermissions: { posts: true } }
              },
              errors: []
            })
        };
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () =>
          '<div slot="mod-queue-feed"><shreddit-post id="t3_mq1" author="Poster" subreddit-name="Alpha" post-title="Queued Post" created-timestamp="2023-11-14T22:13:20.000Z" permalink="/r/Alpha/comments/mq1/slug/" score="2" comment-count="1"></shreddit-post></div>'
      };
    }
  });
  const fast = await s.send({ action: 'mod-status', subreddit: 'Alpha' });
  assert.equal(fast.ok, true);
  assert.equal(fast.moderator, true);
  assert.equal(s.calls.length, 0, 'unpacking-overflow-menu[is-moderator] confirms mod with 0 requests');
  // Unapproved still confirms ModPermissions via GQL before reading the mod queue partial.
  const queue = await s.send({ action: 'unapproved', subreddit: 'Alpha' });
  assert.equal(queue.ok, true, queue.error);
  assert.deepEqual(
    queue.posts.map((p) => p.id),
    ['mq1']
  );
  assert.deepEqual(
    s.calls.map((c) => new URL(c[0]).pathname),
    ['/svc/shreddit/graphql', '/svc/shreddit/mod/queue/Alpha/list']
  );
  // Unexpected non-queue HTML never masquerades as an empty queue.
  const broken = setup(t, {
    url: 'https://www.reddit.com/r/Alpha/',
    before: (W) => {
      W.document.cookie = 'csrf_token=tok';
      W.document.body.innerHTML =
        '<shreddit-app user-logged-in="true" logged-in-user-id="t2_m1"></shreddit-app>';
    },
    fetcher: async (href) => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () =>
        new URL(href).pathname === '/svc/shreddit/graphql'
          ? JSON.stringify({
              data: {
                identity: { isModerator: true },
                subredditInfoByName: { __typename: 'Subreddit', modPermissions: ['ALL'] }
              },
              errors: []
            })
          : '<html><body>Unexpected error page</body></html>'
    })
  });
  const bad = await broken.send({ action: 'unapproved', subreddit: 'Alpha' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /unexpected moderation queue/i);
});
