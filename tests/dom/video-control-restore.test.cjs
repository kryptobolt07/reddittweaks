const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { withRuntime } = require('../helpers/runtime.cjs');
const {
  clockNow,
  sleep,
  flush,
  page,
  pointer,
  hoverController,
  waitForHover,
  phone,
  scroll,
  embed,
  frameEmbed,
  embedly,
  controlled,
  frameSays,
  frameHello,
  directControls,
  grantedEmbed,
  memory
} = require('../helpers/video-control.cjs');

test('removing access lets every controlled player go at once, and what it says afterwards is ignored', async (t) => {
  const s = await grantedEmbed(t);
  assert.equal(s.state().direct, true);
  s.told.length = 0;
  s.c.setDirect({ core: false, origins: [] });
  assert.ok(s.told.includes('detach'));
  assert.equal(s.state().direct, false);
  assert.equal(s.c.held(s.state()), false);
  assert.equal(s.c.expectDirect(s.e.frame), false);
  const progress = s.state().progress;
  s.say('progress', { time: 5, muted: true });
  assert.equal(s.state().progress, progress);
  s.told.length = 0;
  s.c.setDirect({ core: false, origins: [] });
  assert.deepEqual(s.told, [], 'told once');
});
test('a running preview stops when access is removed', async (t) => {
  const s = await grantedEmbed(t);
  s.c.ePreview = {
    embed: s.e.node,
    card: s.e.node.closest('shreddit-post'),
    active: true,
    direct: true,
    frame: { frame: s.e.frame, src: s.e.frame.getAttribute('src'), kind: 'direct', position: '' }
  };
  s.c.setDirect({ core: false, origins: [] });
  assert.equal(s.c.ePreview, null);
  assert.ok(
    s.told.indexOf('pause') >= 0 && s.told.indexOf('pause') < s.told.indexOf('detach'),
    'paused while it still listens'
  );
});
test('allowing again asks players on the page to answer; one without the script is not waited for, and nothing old is replayed', async (t) => {
  const s = await grantedEmbed(t);
  s.c.setDirect({ core: false, origins: [] });
  s.c.command(s.e.frame, 'play');
  s.told.length = 0;
  s.c.setDirect({ core: true, origins: [] });
  assert.deepEqual(s.told, ['attach']);
  assert.equal(s.c.held(s.state()), false, 'until it answers it is treated as a player without the script');
  s.told.length = 0;
  s.say('hello', { playing: false, rendered: true });
  assert.equal(s.state().direct, true);
  assert.equal(s.c.held(s.state()), true);
  assert.equal(s.told.includes('play'), false, 'a command from while it was off is gone');
  for (let i = 0; i < 4; i++) {
    s.c.setDirect({ core: false, origins: [] });
    s.c.setDirect({ core: true, origins: [] });
  }
  s.told.length = 0;
  s.say('hello');
  assert.equal(s.state().direct, true);
  assert.equal(s.told.filter((x) => x.startsWith('policy')).length, 1, 'one answer, one set of instructions');
});
test('removing only the newer players lets those go and keeps the others; no answer from the background changes nothing', async (t) => {
  const s = await grantedEmbed(t);
  s.told.length = 0;
  s.c.setDirect(null);
  s.c.setDirect(undefined);
  assert.equal(s.state().direct, true);
  assert.deepEqual(s.told, []);
  s.c.setDirect({ core: true, origins: ['https://www.youtube.com'] });
  s.c.setDirect({ core: true, origins: [] });
  assert.equal(s.state().direct, true);
  assert.deepEqual(s.told, []);
});
test('the first answer about access is a starting point: players already on the page are not treated as given back', async (t) => {
  const p = page(t),
    e = frameEmbed(p, 'https://www.redgifs.com/ifr/example');
  let answer;
  const c = new p.W.RTVideoControl.Videos({
    readSettings: async () => ({ embedStart: 'preview' }),
    readPreference: async () => true,
    readDirect: () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
    observe: false
  });
  c.frameState(e.frame);
  const told = [];
  e.frame.contentWindow.postMessage = (data) => told.push(data.rtMedia);
  answer({ core: true, origins: [] });
  await c.ready;
  await flush();
  assert.equal(told.includes('attach'), false);
  assert.equal(c.held(c.frames.get(e.frame)), true);
});

test('L3/L4/L5 a YouTube player takes the remembered level at its start, once, and again only after another video changed it', async (t) => {
  for (const [saved, first] of [
    [{ volume: 0.4, muted: false }, ['0.4 false']],
    [{ volume: 0.4, muted: true }, ['0.4 true']],
    [{ volume: 0, muted: false }, ['0 true']],
    [null, []]
  ]) {
    const s = await memory(t, {}, saved);
    s.playing();
    assert.deepEqual(s.log, first, JSON.stringify(saved));
    s.playing();
    s.playing();
    assert.deepEqual(s.log, first, 'not on a later play');
    s.c.destroy?.();
  }
  const s = await memory(t, {}, { volume: 0.4, muted: false });
  s.playing();
  s.log.length = 0;
  s.says({ volume: 0.7, muted: false });
  s.playing();
  assert.deepEqual(s.log, [], 'its own change is not applied back to it');
  s.c.recordVolume({ volume: 0.2, muted: false });
  assert.deepEqual(s.log, [], 'another video’s change waits');
  s.playing();
  assert.deepEqual(s.log, ['0.2 false']);
});
test('L1/L2 a change inside a YouTube player is remembered; 0 is a mute that keeps the last audible volume', async (t) => {
  const s = await memory(t, {}, { volume: 0.4, muted: false });
  s.says({ volume: 0.7, muted: false });
  assert.deepEqual(s.saved(), { volume: 0.7, muted: false });
  s.says({ volume: 0, muted: false });
  assert.deepEqual(s.saved(), { volume: 0.7, muted: true });
  s.says({ volume: 0.3, muted: true });
  assert.deepEqual(s.saved(), { volume: 0.3, muted: true });
  for (const bad of [
    'nonsense',
    'null',
    '{}',
    '{"volume":2,"muted":false}',
    '{"volume":0.5}',
    '{"volume":"1","muted":false}'
  ])
    s.says(bad);
  assert.deepEqual(s.saved(), { volume: 0.3, muted: true });
  assert.equal('rtLevel' in s.e.node.dataset, false);
  await sleep(200);
  assert.deepEqual(
    JSON.parse(JSON.stringify(s.stored)),
    [{ volume: 0.3, muted: true }],
    'stored once, the last'
  );
  const none = await memory(t);
  none.says({ volume: 0, muted: false });
  assert.deepEqual(none.saved(), { volume: 1, muted: true });
});
test('L6/L7 a preview takes and tells nothing; its sound comes on at the remembered volume and ends a remembered mute', async (t) => {
  for (const [saved, log, after] of [
    [{ volume: 0.4, muted: false }, ['0.4 false', 'sound'], { volume: 0.4, muted: false }],
    [{ volume: 0.4, muted: true }, ['0.4 false', 'sound'], { volume: 0.4, muted: false }],
    [{ volume: 0, muted: false }, ['0.5 false', 'sound'], { volume: 0.5, muted: false }],
    [null, ['sound'], null]
  ]) {
    const s = await memory(t, {}, saved);
    s.e.over();
    await waitForHover();
    s.playing();
    s.says({ volume: 0.9, muted: false });
    assert.deepEqual(s.log, []);
    assert.deepEqual(s.saved(), saved);
    s.p.click(s.e.layer().querySelector('button'));
    assert.deepEqual(s.log, log, JSON.stringify(saved));
    assert.deepEqual(s.saved(), after);
    s.c.destroy?.();
  }
});
test('L9 another tab’s change is taken, and L10 off records and applies nothing', async (t) => {
  const s = await memory(t, {}, { volume: 0.4, muted: false });
  s.playing();
  s.log.length = 0;
  const other = (key, newValue) => {
    const e = new s.p.W.Event('storage');
    Object.assign(e, { key, newValue });
    s.p.W.dispatchEvent(e);
  };
  for (const [key, value] of [
    ['other', '{"volume":0.9,"muted":false}'],
    ['rt-video-volume-v1', 'nonsense'],
    ['rt-video-volume-v1', null],
    ['rt-video-volume-v1', '{"volume":7}']
  ])
    other(key, value);
  assert.deepEqual(s.saved(), { volume: 0.4, muted: false });
  other('rt-video-volume-v1', '{"volume":0.9,"muted":false}');
  assert.deepEqual(s.saved(), { volume: 0.9, muted: false });
  s.playing();
  assert.deepEqual(s.log, ['0.9 false']);
  s.log.length = 0;
  other('rt-video-volume-v1', '{"volume":0.9,"muted":false}');
  s.playing();
  assert.deepEqual(s.log, [], 'the same again changes nothing');
  const off = await memory(t, { volumeMemory: false }, { volume: 0.4, muted: false });
  off.playing();
  off.says({ volume: 0.8, muted: false });
  off.c.recordVolume({ volume: 0.1, muted: false });
  assert.deepEqual(off.log, []);
  assert.deepEqual(off.saved(), { volume: 0.4, muted: false });
});
test('a controlled frame is told the level, and one that reports the viewer’s change is not told it back', async (t) => {
  for (const [on, saved, expected] of [
    [true, { volume: 0.4, muted: false }, [{ volume: 0.4, muted: false, later: false }]],
    [true, { volume: 0.4, muted: true }, [{ volume: 0.4, muted: true, later: false }]],
    [true, { volume: 0, muted: false }, [{ volume: 0, muted: true, later: false }]],
    [true, null, [{ volume: 0, muted: false, later: false }]],
    [false, { volume: 0.4, muted: false }, []]
  ]) {
    const s = await grantedEmbed(t),
      sent = [];
    s.c.choice = { ...s.c.choice, volumeMemory: on };
    s.c.savedVolume = saved;
    s.e.frame.contentWindow.postMessage = (data) => {
      if (data.rtMedia === 'volume') sent.push({ volume: data.volume, muted: data.muted, later: data.later });
    };
    s.c.syncDirectEnhancements(s.e.frame);
    assert.deepEqual(sent, expected, JSON.stringify(saved));
    sent.length = 0;
    s.say('level', { volume: 0.6, muted: false });
    assert.deepEqual(sent, []);
    assert.deepEqual(JSON.parse(JSON.stringify(s.c.savedVolume)), on ? { volume: 0.6, muted: false } : saved);
    if (!on) continue;
    s.c.recordVolume({ volume: 0.25, muted: false });
    assert.deepEqual(
      sent,
      [{ volume: 0.25, muted: false, later: true }],
      'another video’s change, for its next start'
    );
    const before = s.c.savedVolume;
    s.c.ePreview = { embed: s.e.node };
    s.say('level', { volume: 0.9, muted: false });
    assert.equal(s.c.savedVolume, before, 'nothing from a preview');
    s.c.ePreview = null;
    for (const bad of [{ volume: 2, muted: false }, { volume: 0.5 }, { volume: 'x', muted: false }])
      s.say('level', bad);
    assert.equal(s.c.savedVolume, before);
  }
});
test('players without our script take the level in their own protocol once, and report the viewer’s changes', async (t) => {
  const said = (raw) => {
    const d = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return [d.method || d.func, d.value ?? d.args?.[0]].filter((x) => x !== undefined).join(' ');
  };
  for (const [src, origin, volume, mute, play, changed] of [
    [
      'https://player.vimeo.com/video/123',
      'https://player.vimeo.com',
      'setVolume 0.4',
      'setMuted true',
      { event: 'play' },
      (v) => ({ event: 'volumechange', data: { volume: v } })
    ],
    [
      'https://www.youtube.com/embed/abc?enablejsapi=1',
      'https://www.youtube.com',
      'setVolume 40',
      'mute',
      { event: 'infoDelivery', info: { playerState: 1 } },
      (v) => ({ event: 'infoDelivery', info: { volume: v * 100, muted: false } })
    ],
    [
      embedly,
      'https://cdn.embedly.com',
      'setVolume 40',
      'mute',
      { context: 'player.js', event: 'play' },
      null
    ]
  ])
    for (const muted of [false, true]) {
      const p = page(t),
        e = frameEmbed(p, src),
        c = await hoverController(p, { volumeMemory: true, embedStart: 'default' });
      c.savedVolume = { volume: 0.4, muted };
      c.saveVolume = () => {};
      c.scan();
      const sent = [];
      e.frame.contentWindow.postMessage = (data) => sent.push(said(data));
      const state = c.frameState(e.frame);
      const say = (data) =>
        p.W.dispatchEvent(
          new p.W.MessageEvent('message', {
            data: JSON.stringify(data),
            origin,
            source: e.frame.contentWindow
          })
        );
      const level = () => sent.filter((x) => /^(setVolume|setMuted|mute)\b/.test(x));
      say(play);
      assert.deepEqual(level(), muted ? [volume, mute] : [volume], src + ' ' + muted);
      if (changed) {
        say(changed(0.9));
        assert.equal(c.savedVolume.volume, 0.4, 'where it starts');
        say(changed(0.6));
        assert.equal(c.savedVolume.volume, 0.4, 'just after the level we gave it');
      }
      sent.length = 0;
      say(play);
      assert.deepEqual(level(), [], 'once');
      const other = frameEmbed(p, src),
        otherState = c.frameState(other.frame),
        otherSent = [];
      other.frame.contentWindow.postMessage = (data) => otherSent.push(data);
      for (const set of [{ direct: true }, { direct: false, kind: 'flags' }]) {
        Object.assign(otherState, set);
        otherSent.length = 0;
        c.rememberedFrameVolume(other.frame);
        assert.deepEqual(otherSent, [], JSON.stringify(set));
      }
      if (changed) {
        say(changed(0.4));
        state.commandAt = -Infinity;
        const before = c.savedVolume;
        say(changed(0.4));
        assert.equal(c.savedVolume, before, 'unchanged');
        say(changed(0.75));
        assert.deepEqual(JSON.parse(JSON.stringify(c.savedVolume)), { volume: 0.75, muted: false }, src);
        state.commandAt = p.W.performance.now();
        say(changed(0.2));
        assert.equal(c.savedVolume.volume, 0.75, 'just after our own command');
        state.commandAt = -Infinity;
        c.ePreview = { embed: e.node };
        say(changed(0.1));
        assert.equal(c.savedVolume.volume, 0.75, 'in a preview');
        c.ePreview = null;
      }
      sent.length = 0;
      c.recordVolume({ volume: 0.3, muted: true });
      c.soundOn(e.frame);
      assert.equal(c.savedVolume.muted, false);
      assert.ok(
        sent.some((x) => x === (src.includes('vimeo') ? 'setVolume 0.3' : 'setVolume 30')),
        sent.join()
      );
      assert.equal(
        sent.some((x) => x === mute),
        false
      );
      c.destroy?.();
    }
});

// ---- Bug 1: embed hover-to-play after scroll-away, exposed-iframe shield, YT Direct Controls, RC4/RC5 hygiene ----
test('Bug 1 RC1: embed preview clears on scroll-away, disconnect, and aborted hover delay so re-hover starts cleanly', async (t) => {
  const p = page(t),
    e = embed(p);
  let top = 120;
  e.node.getBoundingClientRect = () => ({ top, bottom: top + 300, height: 300 });
  const c = await hoverController(p, { embedStart: 'preview' });
  c.scan();
  // 1. Hover -> scroll < 0.5 in IntersectionObserver -> scroll back -> re-hover works.
  e.over();
  await waitForHover();
  assert.equal(c.ePreview?.embed, e.node);
  assert.deepEqual(e.calls, ['rt-embed-preview']);
  p.io.cb([{ target: e.node, intersectionRatio: 0.2 }]);
  assert.equal(c.ePreview, null, 'scroll-away clears ePreview');
  assert.deepEqual(e.calls, ['rt-embed-preview', 'rt-embed-stop']);
  e.over();
  await waitForHover();
  assert.equal(c.ePreview?.embed, e.node, 're-hover after scroll-back starts preview again');
  assert.deepEqual(e.calls, ['rt-embed-preview', 'rt-embed-stop', 'rt-embed-preview']);
  // 2. Scroll completely outside viewport triggers onScroll cleanup even before IO fires.
  top = 2400;
  p.W.dispatchEvent(new p.W.Event('scroll'));
  assert.equal(c.ePreview, null, 'onScroll clears out-of-view ePreview');
  // 3. Aborted 300ms hover timer when embed moves offscreen clears ePreview instead of leaving it stuck.
  top = 120;
  e.over();
  assert.equal(c.ePreview?.embed, e.node);
  top = 2400;
  await waitForHover();
  assert.equal(c.ePreview, null, 'aborted delayed startEmbed clears ePreview');
  // 4. Disconnect during preview is cleared by scan().
  top = 120;
  e.over();
  await waitForHover();
  assert.equal(c.ePreview?.embed, e.node);
  const parent = e.node.parentElement;
  e.node.remove();
  c.scan();
  assert.equal(c.ePreview, null, 'disconnected ePreview cleared by scan');
  parent.append(e.node);
  // 5. rt-embed-paused resets ePreview.playing so phone tap retry can re-trigger preview.
  e.over();
  await waitForHover();
  e.node.dispatchEvent(new p.W.Event('rt-embed-playing', { bubbles: true }));
  assert.equal(c.ePreview?.playing, true);
  e.node.dispatchEvent(new p.W.Event('rt-embed-paused', { bubbles: true }));
  assert.equal(c.ePreview?.playing, false);
});

test('Bug 1 #8: idle activated embeds in preview mode keep a transparent hover shield that re-hovers and plays on one click', async (t) => {
  const p = page(t),
    e = embed(p);
  e.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const ytIframe = p.d.createElement('iframe');
  ytIframe.src = 'https://www.youtube.com/embed/abc?enablejsapi=1';
  e.node.addEventListener('rt-embed-preview', () => {
    e.lite.classList.add('lyt-activated');
    if (!ytIframe.isConnected) e.lite.append(ytIframe);
  });
  const c = await hoverController(p, {
    embedStart: 'preview',
    mediaClickAction: 'inline',
    clickAudio: 'unmute'
  });
  c.scan();
  assert.equal(
    e.lite.querySelector('[data-rt-embed-shield]'),
    null,
    'unactivated lite-youtube needs no shield'
  );
  // 1st hover activates lite-youtube; leaving rests it and installs transparent shield (not parked cover).
  e.over();
  await waitForHover();
  assert.equal(e.lite.querySelector('[data-rt-embed-shield]'), null, 'no shield during active preview');
  c.stopEmbed();
  const shield = e.lite.querySelector('[data-rt-embed-shield]');
  assert.ok(shield, 'transparent shield covers idle activated YouTube iframe');
  assert.equal(
    e.node.shadowRoot.querySelector('[data-rt-parked-cover]'),
    null,
    'does not put opaque cover over frozen frame'
  );
  // Re-hovering the shield restarts preview and drops the shield; detaching shield does not trigger leave cancel.
  e.over('pointerover', shield);
  await waitForHover();
  assert.equal(c.ePreview?.embed, e.node);
  assert.equal(e.lite.querySelector('[data-rt-embed-shield]'), null);
  assert.equal(shield.isConnected, false);
  e.over('pointerout', shield, null);
  await sleep(280);
  assert.equal(c.ePreview?.embed, e.node, 'detaching shield does not cancel active preview');
  // Leaving restores shield; clicking shield plays in one click with sound and watches feed sound.
  c.stopEmbed();
  const shield2 = e.lite.querySelector('[data-rt-embed-shield]');
  assert.ok(shield2);
  e.calls.length = 0;
  shield2.click();
  assert.equal(e.node.dataset.rtEmbedUsed, '1');
  assert.ok(c.feedSoundEmbeds.has(e.node));
  assert.ok(e.calls.includes('rt-embed-sound'));
  assert.equal(e.lite.querySelector('[data-rt-embed-shield]'), null);
  // Hovering while user-owned (rtEmbedUsed==='1') does not hijack back to muted preview.
  e.over('pointerover', e.lite);
  await waitForHover();
  assert.equal(c.ePreview, null);
  // Also verify non-YouTube idle direct embed gets shield only in preview mode, removed when switching to play mode.
  const q = page(t),
    f = frameEmbed(q, 'https://streamable.com/e/abc');
  f.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const d = await directControls(q, { embedStart: 'preview' });
  d.scan();
  frameHello(q, f, { playing: false, rendered: true });
  assert.ok(
    f.node.shadowRoot.querySelector('[data-rt-embed-shield]'),
    'direct feed embed in preview mode gets shield'
  );
  d.configure({ embedStart: 'play' });
  assert.equal(
    f.node.shadowRoot.querySelector('[data-rt-embed-shield]'),
    null,
    'shield removed outside preview mode'
  );
});

test('Bug 1 RC2: YouTube Direct Controls 2nd hover after exclusive() sends play + preview to the YouTube iframe', async (t) => {
  const p = page(t),
    e = embed(p);
  e.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const ytIframe = p.d.createElement('iframe');
  ytIframe.src = 'https://www.youtube.com/embed/abc?enablejsapi=1';
  e.lite.classList.add('lyt-activated');
  e.lite.append(ytIframe);
  const told = [],
    fakeWin = { postMessage: (data) => told.push(data) };
  Object.defineProperty(ytIframe, 'contentWindow', { value: fakeWin, configurable: true });
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ embedStart: 'preview', singleVideo: true }),
    readPreference: async () => true,
    readDirect: async () => ({ core: true, origins: ['https://www.youtube.com'] }),
    observe: false
  });
  await c.ready;
  await flush();
  c.scan();
  p.W.dispatchEvent(
    new p.W.MessageEvent('message', {
      source: fakeWin,
      origin: 'https://www.youtube.com',
      data: { rtMedia: 'hello', playing: false, rendered: true }
    })
  );
  // Another video plays -> exclusive pauses the YT frame.
  c.exclusive(p.video);
  assert.ok(told.some((m) => m.rtMedia === 'pause'));
  told.length = 0;
  // Next hover sends play + preview:{on:true} directly to the YT iframe so embed-player.js does not trap it.
  const shield = e.lite.querySelector('[data-rt-embed-shield]') || e.lite;
  e.over('pointerover', shield);
  await waitForHover();
  assert.equal(c.ePreview?.embed, e.node);
  assert.ok(
    told.some((m) => m.rtMedia === 'play'),
    'syncs direct YT iframe with play'
  );
  assert.ok(
    told.some((m) => m.rtMedia === 'preview' && m.on === true),
    'enables tap/take reporting on reuse'
  );
  c.destroy();
});

test('Bug 1 RC4/RC5: unsolicited direct play in preview mode and restore play never set rtEmbedUsed; park/unpark resets frame state cleanly', async (t) => {
  const p = page(t),
    e = frameEmbed(p, 'https://streamable.com/e/abc');
  e.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const c = await directControls(p, { embedStart: 'preview', singleVideo: true });
  c.scan();
  const told = [];
  e.frame.contentWindow.postMessage = (data) => told.push(data);
  frameHello(p, e, { playing: false, rendered: true });
  assert.equal(e.frame.dataset.rtDirect, 'true');
  told.length = 0;
  // Unsolicited non-user play in preview mode is paused and does NOT mark rtEmbedUsed.
  frameSays(p, e, 'play', { user: false });
  assert.equal(e.node.dataset.rtEmbedUsed, undefined);
  assert.ok(told.some((m) => m.rtMedia === 'pause'));
  // Restore play event is ignored without marking rtEmbedUsed or calling exclusive().
  told.length = 0;
  frameSays(p, e, 'play', { user: false, restore: true });
  assert.equal(e.node.dataset.rtEmbedUsed, undefined);
  assert.deepEqual(told, []);
  // User-initiated play marks rtEmbedUsed, drops shield, and registers feedSoundEmbeds.
  frameSays(p, e, 'play', { user: true });
  assert.equal(e.node.dataset.rtEmbedUsed, '1');
  assert.ok(c.feedSoundEmbeds.has(e.node));
  assert.equal(e.node.shadowRoot.querySelector('[data-rt-embed-shield]'), null);
  // park() clears rtDirect, helloTimer, queue, directSeek; unpark() resets noHello.
  const state = c.frameState(e.frame);
  state.noHello = true;
  state.directSeek = { time: 5, paused: true, muted: true, restore: true };
  c.park(e.node, e.frame);
  assert.equal(e.frame.dataset.rtDirect, undefined);
  assert.equal(state.direct, false);
  assert.equal(state.directSeek, null);
  assert.equal(state.noHello, true, 'park preserves noHello so paintPoster does not immediately unpark');
  c.unpark(e.node, e.frame);
  assert.equal(state.noHello, false, 'unpark clears noHello for fresh load');
});

// ---- Shared Visual Search media contract: snapshotPostMedia / holdPostMedia / releasePostMediaHold / restorePostMedia ----
test('contract (native video, active + passive): snapshot, menu hold/release, Back restore survives readyState dip and replacement, and hands off to hover', async (t) => {
  // 1. Active preview mode: snapshot -> holdPostMedia(keepMenuOpen) -> releasePostMediaHold -> restorePostMedia -> early hover.
  const p = page(t),
    post = p.d.querySelector('shreddit-post');
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  const c = await hoverController(p, { videoStart: 'preview' });
  let ready = 4;
  Object.defineProperty(p.video, 'readyState', { get: () => ready, configurable: true });
  Object.defineProperty(p.video, 'duration', { value: 60, configurable: true });
  const plain = (v) => JSON.parse(JSON.stringify(v));
  // Frame 0 paused is NOT played.
  assert.deepEqual(plain(c.snapshotPostMedia(post)), {
    kind: 'native',
    played: false,
    time: 0,
    paused: true,
    muted: false
  });
  assert.equal(c.holdPostMedia(post), null, 'unplayed frame 0 returns null');
  // Start hover preview and advance to 14.5s.
  pointer(p);
  await waitForHover();
  p.video.currentTime = 14.5;
  assert.equal(p.video.paused, false);
  const held = c.holdPostMedia(post, { keepMenuOpen: true });
  assert.deepEqual(plain(held), {
    kind: 'native',
    played: true,
    time: 14.5,
    paused: false,
    wasPlaying: true,
    muted: true
  });
  assert.equal(p.video.paused, true, 'frozen on current frame');
  assert.equal(c.hovered, null, 'hover cleanly suspended');
  // Hovering while menu is open does not unfreeze.
  pointer(p);
  await waitForHover();
  assert.equal(p.video.paused, true, 'menu hold blocks hover restart');
  // Closing menu releases hold so hover resumes cleanly.
  c.releasePostMediaHold(post);
  pointer(p);
  await waitForHover();
  assert.equal(p.video.paused, false, 'hover works immediately after releasePostMediaHold');
  c.stopHover();

  // 2. Back restore on lazy/dipping/replaced native video with unsolicited Reddit autoplay.
  const prepares = [];
  p.player.addEventListener('rt-prepare-feed-preview', () => prepares.push('prepare'));
  p.player.addEventListener('rt-release-feed-preview', () => prepares.push('release'));
  p.video.currentTime = 0;
  ready = 0;
  c.started.add(p.video);
  assert.equal(
    c.restorePostMedia(post, {
      url: p.W.location.href,
      postId: 'test',
      kind: 'native',
      time: 14.5,
      wasPlaying: true,
      paused: true,
      muted: true,
      at: clockNow()
    }),
    true
  );
  assert.equal(c.started.has(p.video), false, 'stale started cleared');
  assert.deepEqual(prepares, ['prepare'], 'proactively requests metadata when readyState=0');
  // Metadata arrives -> seeks to 14.5 and stays paused.
  ready = 2;
  p.video.dispatchEvent(new p.W.Event('loadedmetadata'));
  assert.equal(p.video.currentTime, 14.5);
  assert.equal(p.video.paused, true);
  // Unsolicited Reddit autoplay resets time to 0 and calls play -> suppressed without previewNeedsActivation.
  p.video.currentTime = 0;
  p.start();
  assert.equal(p.video.paused, true, 'unsolicited autoplay suppressed');
  assert.equal(p.video.currentTime, 14.5, 're-seeked after unsolicited autoplay');
  assert.equal(Boolean(c.previewNeedsActivation), false, 'never triggers previewNeedsActivation');
  // Reddit unparks/dips readyState to 0 then reloads -> re-prepares and re-seeks!
  ready = 0;
  p.video.dispatchEvent(new p.W.Event('emptied'));
  assert.equal(prepares.filter((x) => x === 'prepare').length, 2, 're-prepares after emptied dip');
  ready = 3;
  p.video.currentTime = 0;
  p.video.dispatchEvent(new p.W.Event('canplay'));
  assert.equal(p.video.currentTime, 14.5);
  assert.equal(p.video.paused, true);
  // Early hover during restore disposes pause-hold and plays smoothly from 14.5s!
  pointer(p);
  await waitForHover();
  assert.equal(p.video.paused, false, 'hover preview plays cleanly instead of fighting restore');
  assert.equal(p.video.currentTime, 14.5, 'resumes from restored time');
  assert.ok(prepares.includes('release'), 'releases feed muted hold on handoff');
  c.stopHover();

  // 3. Passive default mode (c.active === false): restorePostMedia still works and suppresses unsolicited autoplay.
  const q = page(t),
    qPost = q.d.querySelector('shreddit-post');
  Object.defineProperty(q.video, 'readyState', { value: 4, configurable: true });
  Object.defineProperty(q.video, 'duration', { value: 60, configurable: true });
  const passive = new q.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({}),
    readPreference: async () => false,
    observe: false
  });
  await passive.ready;
  await flush();
  assert.equal(passive.active, false);
  assert.equal(
    passive.restorePostMedia(qPost, {
      url: q.W.location.href,
      postId: 'test',
      kind: 'native',
      time: 22,
      wasPlaying: true,
      paused: true,
      muted: false,
      at: clockNow()
    }),
    true
  );
  assert.equal(q.video.currentTime, 22);
  assert.equal(q.video.paused, true);
  q.video.currentTime = 0;
  q.start();
  assert.equal(q.video.paused, true, 'passive mode restore still suppresses unsolicited autoplay');
  assert.equal(q.video.currentTime, 22);
  passive.destroy();
});

test('contract (YouTube + Vimeo + Direct embeds): snapshot, hold/release, and restore never mark rtEmbedUsed and keep hover working', async (t) => {
  // 1. YouTube embed contract (with & without lite-youtube mounted yet).
  const p = page(t),
    post = p.d.querySelector('shreddit-post'),
    e = embed(p, { state: 'paused', time: 0, muted: true });
  p.player.remove();
  e.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const ytCalls = [];
  e.node.addEventListener('rt-embed-pause', (ev) => {
    ytCalls.push('pause');
    ev.preventDefault();
  });
  e.node.addEventListener('rt-embed-restore', (ev) => {
    ytCalls.push({
      restore: e.node.dataset.rtStart,
      muted: e.node.dataset.rtMuted,
      paused: e.node.dataset.rtPaused
    });
    ev.preventDefault();
    e.lite.classList.add('lyt-activated');
  });
  const plain = (v) => JSON.parse(JSON.stringify(v));
  const c = await hoverController(p, { embedStart: 'preview' });
  c.scan();
  assert.deepEqual(plain(c.snapshotPostMedia(post)), {
    kind: 'youtube',
    played: false,
    time: 0,
    paused: true,
    muted: true
  });
  assert.equal(c.holdPostMedia(post), null, 'unplayed YouTube returns null');
  // Now playing at 16.2s via preview: holdPostMedia freezes via rt-embed-pause without covering or marking rtEmbedUsed.
  e.node.addEventListener('rt-embed-snapshot', () => {
    Object.assign(e.node.dataset, { rtEmbedState: 'playing', rtEmbedTime: '16.2', rtEmbedMuted: 'true' });
  });
  e.lite.classList.add('lyt-activated');
  e.over();
  await waitForHover();
  const held = c.holdPostMedia(post, { keepMenuOpen: true });
  assert.deepEqual(plain(held), {
    kind: 'youtube',
    played: true,
    time: 16.2,
    paused: false,
    wasPlaying: true,
    muted: true
  });
  assert.ok(ytCalls.includes('pause'));
  assert.equal(e.node.dataset.rtEmbedUsed, undefined);
  assert.equal(e.node.shadowRoot.querySelector('[data-rt-parked-cover]'), null, 'no cover over frozen frame');
  assert.ok(e.lite.querySelector('[data-rt-embed-shield]'), 'hover shield retained');
  // Hover blocked while menu open, resumes immediately after releasePostMediaHold.
  e.over('pointerover', e.lite.querySelector('[data-rt-embed-shield]'));
  await waitForHover();
  assert.equal(c.ePreview, null, 'blocked while menu open');
  c.releasePostMediaHold(post);
  e.over('pointerover', e.lite.querySelector('[data-rt-embed-shield]'));
  await waitForHover();
  assert.equal(c.ePreview?.embed, e.node, 'hover works after releasePostMediaHold');
  c.stopEmbed();
  // Paused at the start (an ad reads as 0) on a player not yet loaded: handled, and the player is not woken.
  e.lite.classList.remove('lyt-activated');
  ytCalls.length = 0;
  assert.equal(
    c.restorePostMedia(post, {
      url: p.W.location.href,
      postId: 'test',
      kind: 'youtube',
      time: 0,
      wasPlaying: true,
      paused: true,
      muted: true,
      at: clockNow()
    }),
    true
  );
  assert.deepEqual(ytCalls, [], 'no restore sent for a paused start');
  e.lite.classList.add('lyt-activated');
  // restorePostMedia returns false if lite-youtube is not mounted yet, then engages once mounted.
  e.lite.remove();
  assert.equal(
    c.restorePostMedia(post, {
      url: p.W.location.href,
      postId: 'test',
      kind: 'youtube',
      time: 16.2,
      wasPlaying: true,
      paused: true,
      muted: true,
      at: clockNow()
    }),
    false,
    'waits for lite-youtube mount'
  );
  e.node.shadowRoot.append(e.lite);
  ytCalls.length = 0;
  assert.equal(
    c.restorePostMedia(post, {
      url: p.W.location.href,
      postId: 'test',
      kind: 'youtube',
      time: 16.2,
      wasPlaying: true,
      paused: true,
      muted: true,
      at: clockNow()
    }),
    true
  );
  assert.deepEqual(ytCalls, [{ restore: '16.2', muted: 'true', paused: 'true' }]);
  assert.equal(e.node.dataset.rtEmbedUsed, undefined);
  assert.ok(e.lite.querySelector('[data-rt-embed-shield]'), 'hover shield ready after restore');

  // 2. Vimeo (lite-vimeo.shadowRoot) restore activates lite-vimeo paused & muted and sends setCurrentTime + pause.
  const vPage = page(t),
    vPost = vPage.d.querySelector('shreddit-post');
  vPage.player.remove();
  const vEmbed = vPage.d.createElement('shreddit-embed');
  vEmbed.setAttribute('providername', 'Vimeo');
  const vLite = vEmbed.attachShadow({ mode: 'open' }).appendChild(vPage.d.createElement('lite-vimeo'));
  vLite.setAttribute('videoid', '456');
  vLite.attachShadow({ mode: 'open' });
  vPost.append(vEmbed);
  vEmbed.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const vMsgs = [];
  let vFrame = null;
  vLite.addEventListener('click', () => {
    if (vFrame) return;
    vFrame = vLite.shadowRoot.appendChild(vPage.d.createElement('iframe'));
    vFrame.src = 'https://player.vimeo.com/video/456?dnt=1';
    Object.defineProperty(vFrame, 'contentWindow', {
      value: { postMessage: (data) => vMsgs.push(typeof data === 'string' ? JSON.parse(data) : data) },
      configurable: true
    });
  });
  const vc = await hoverController(vPage, { embedStart: 'preview' });
  vc.scan();
  assert.equal(vc.snapshotPostMedia(vPost).played, false, 'unactivated Vimeo is unplayed');
  assert.equal(
    vc.restorePostMedia(vPost, {
      url: vPage.W.location.href,
      postId: 'test',
      kind: 'embed',
      time: 27.3,
      wasPlaying: true,
      paused: true,
      muted: true,
      at: clockNow()
    }),
    true
  );
  assert.ok(vFrame, 'lite-vimeo activated');
  const vUrl = new URL(vFrame.getAttribute('src'));
  assert.equal(vUrl.searchParams.get('autoplay'), '0', 'paused Vimeo restore loads without autoplay=1');
  assert.equal(vUrl.searchParams.get('muted'), '1');
  assert.ok(vMsgs.some((m) => m.method === 'setCurrentTime' && m.value === 27.3));
  assert.ok(vMsgs.some((m) => m.method === 'pause'));
  assert.equal(vEmbed.dataset.rtEmbedUsed, undefined);
  assert.ok(vEmbed.shadowRoot.querySelector('[data-rt-embed-shield]'), 'Vimeo restore keeps hover shield');

  // 3. Direct Controls embed (unplayed frame-0 check, freeze pause, and restore seek).
  const dPage = page(t),
    dPost = dPage.d.querySelector('shreddit-post');
  const dEmb = frameEmbed(dPage, 'https://streamable.com/e/demo');
  dPage.player.remove();
  dEmb.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const dc = await directControls(dPage, { embedStart: 'preview' });
  dc.scan();
  const dTold = [];
  dEmb.frame.contentWindow.postMessage = (data) => dTold.push(data);
  frameHello(dPage, dEmb, { playing: false, rendered: true });
  assert.deepEqual(
    plain(dc.snapshotPostMedia(dPost)),
    { kind: 'embed', played: false, time: 0, paused: true, muted: false },
    'idle frame-0 direct embed is not played'
  );
  frameSays(dPage, dEmb, 'progress', { time: 8.4, muted: true });
  dc.frameState(dEmb.frame).playing = true;
  dTold.length = 0;
  const dHeld = dc.holdPostMedia(dPost, { keepMenuOpen: true });
  assert.deepEqual(plain(dHeld), {
    kind: 'embed',
    played: true,
    time: 8.4,
    paused: false,
    wasPlaying: true,
    muted: true
  });
  assert.ok(
    dTold.some((m) => m.rtMedia === 'pause' && m.freeze === true),
    'freezes direct embed without locking holding()'
  );
  assert.equal(dEmb.node.dataset.rtEmbedUsed, undefined);
  dTold.length = 0;
  assert.equal(
    dc.restorePostMedia(dPost, {
      url: dPage.W.location.href,
      postId: 'test',
      kind: 'embed',
      time: 8.4,
      wasPlaying: true,
      paused: true,
      muted: true,
      at: clockNow()
    }),
    true
  );
  assert.ok(
    dTold.some(
      (m) =>
        m.rtMedia === 'seek' && m.time === 8.4 && m.paused === true && m.muted === true && m.restore === true
    )
  );
  assert.equal(dEmb.node.dataset.rtEmbedUsed, undefined);
  assert.ok(dEmb.node.shadowRoot.querySelector('[data-rt-embed-shield]'));
});

test('verifier fixes: same-URL route keeps restore, pickInView respects menuHeldPosts, YT direct play precedes rt-embed-preview, and detail restore disarms videoDirectOpen', async (t) => {
  // 1. clearPostRestores(true) keeps active restore when saved.url is pathname-only ("/r/videos" vs "https://www.reddit.com/r/videos/"), and disposes on different URL.
  const p = page(t),
    post = p.d.querySelector('shreddit-post');
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  const c = await hoverController(p, { videoStart: 'autoplay' });
  let ready = 0;
  Object.defineProperty(p.video, 'readyState', { get: () => ready, configurable: true });
  Object.defineProperty(p.video, 'duration', { value: 60, configurable: true });
  assert.equal(
    c.restorePostMedia(post, {
      url: '/r/videos',
      postId: 'test',
      kind: 'native',
      time: 17.5,
      wasPlaying: true,
      paused: true,
      muted: true,
      at: clockNow()
    }),
    true
  );
  p.d.dispatchEvent(new p.W.Event('reddit:route'));
  p.W.dispatchEvent(new p.W.Event('popstate'));
  assert.equal(
    c.activeRestores.size,
    1,
    'same-URL pathname/trailing-slash match does not kill active restore'
  );
  ready = 2;
  p.video.dispatchEvent(new p.W.Event('loadedmetadata'));
  assert.equal(p.video.currentTime, 17.5);
  assert.equal(p.video.paused, true);
  // Navigating to a different route disposes it cleanly.
  p.W.history.pushState(null, '', '/r/other/');
  p.d.dispatchEvent(new p.W.Event('reddit:route'));
  assert.equal(c.activeRestores.size, 0, 'different-URL route disposes restore');

  // 2. pickInView() skips posts held in menuHeldPosts (autoplay / mobile dwell cannot unfreeze behind open sheet/menu).
  p.W.history.pushState(null, '', '/r/videos/');
  p.player.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  p.video.currentTime = 10;
  p.video.pause();
  c.holdPostMedia(post, { keepMenuOpen: true });
  c.pickInView(true);
  assert.equal(p.video.paused, true, 'pickInView skips menuHeldPosts candidate');
  c.releasePostMediaHold(post);
  c.pickInView(true);
  assert.equal(p.video.paused, false, 'pickInView resumes once menu hold is released');
  c.stopHover();

  // 3. YouTube Direct Controls: postDirect(play) is sent BEFORE rt-embed-preview and stale directPlayback="pause" is cleared.
  const yPage = page(t),
    ye = embed(yPage);
  ye.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const ytIframe = yPage.d.createElement('iframe');
  ytIframe.src = 'https://www.youtube.com/embed/abc?enablejsapi=1';
  ye.lite.classList.add('lyt-activated');
  ye.lite.append(ytIframe);
  const order = [],
    fakeWin = { postMessage: (data) => order.push('direct:' + data.rtMedia) };
  Object.defineProperty(ytIframe, 'contentWindow', { value: fakeWin, configurable: true });
  ye.node.addEventListener('rt-embed-preview', () => order.push('bridge:rt-embed-preview'));
  const yc = new yPage.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ embedStart: 'preview' }),
    readPreference: async () => true,
    readDirect: async () => ({ core: true, origins: ['https://www.youtube.com'] }),
    observe: false
  });
  await yc.ready;
  await flush();
  yc.scan();
  yPage.W.dispatchEvent(
    new yPage.W.MessageEvent('message', {
      source: fakeWin,
      origin: 'https://www.youtube.com',
      data: { rtMedia: 'hello', playing: false, rendered: true }
    })
  );
  order.length = 0;
  const ytShield = ye.lite.querySelector('[data-rt-embed-shield]') || ye.lite;
  ye.over('pointerover', ytShield);
  await waitForHover();
  assert.ok(
    order.indexOf('direct:play') >= 0 &&
      order.indexOf('direct:play') < order.indexOf('bridge:rt-embed-preview'),
    'direct play sent before rt-embed-preview: ' + JSON.stringify(order)
  );
  // retryEmbedPreview also sends direct:play before bridge:rt-embed-preview.
  order.length = 0;
  yc.ePreview.playing = false;
  yc.retryEmbedPreview(yc.ePreview);
  assert.ok(
    order.indexOf('direct:play') >= 0 &&
      order.indexOf('direct:play') < order.indexOf('bridge:rt-embed-preview'),
    'retryEmbedPreview orders direct:play first: ' + JSON.stringify(order)
  );
  // Unhandled rt-embed-restore cleans up dataset attributes.
  ye.node.addEventListener('rt-embed-restore', (ev) => {});
  const noBridge = page(t),
    nbPost = noBridge.d.querySelector('shreddit-post');
  noBridge.player.remove();
  const nbEmb = noBridge.d.createElement('shreddit-embed');
  nbEmb.setAttribute('providername', 'YouTube');
  nbEmb.attachShadow({ mode: 'open' }).append(noBridge.d.createElement('lite-youtube'));
  nbPost.append(nbEmb);
  const nbc = await hoverController(noBridge, { embedStart: 'preview' });
  assert.equal(
    nbc.restorePostMedia(nbPost, {
      url: noBridge.W.location.href,
      postId: 'test',
      kind: 'youtube',
      time: 9,
      wasPlaying: true,
      paused: true,
      muted: true,
      at: clockNow()
    }),
    false
  );
  assert.equal('rtStart' in nbEmb.dataset, false, 'unhandled rt-embed-restore cleans dataset.rtStart');
  assert.equal('rtMuted' in nbEmb.dataset, false);
  assert.equal('rtPaused' in nbEmb.dataset, false);
  yc.destroy();
  nbc.destroy();

  // 4. Full-reload Back on detail post with videoDirectOpen='muted' disarms landing/direct so paused restore is not overwritten.
  const dPage = page(t, { detail: true }),
    dPost = dPage.d.querySelector('shreddit-post');
  dPage.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new dPage.W.Event('play'));
    return Promise.resolve();
  };
  Object.defineProperty(dPage.video, 'readyState', { value: 4, configurable: true });
  Object.defineProperty(dPage.video, 'duration', { value: 60, configurable: true });
  dPage.player.getBoundingClientRect = () => ({ top: 100, bottom: 400, height: 300 });
  const dc = new dPage.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ videoDirectOpen: 'muted' }),
    readPreference: async () => true,
    observe: false,
    landing: 'test'
  });
  await dc.ready;
  await flush();
  assert.equal(
    dc.restorePostMedia(dPost, {
      url: dPage.W.location.pathname,
      postId: 'test',
      kind: 'native',
      time: 19,
      wasPlaying: true,
      paused: true,
      muted: true,
      at: clockNow()
    }),
    true
  );
  assert.equal(dc.landing, '', 'disarms landing direct-open on detail restore');
  dc.applyDirect();
  assert.equal(dPage.video.paused, true, 'videoDirectOpen does not restart restored detail video');
  assert.equal(dPage.video.currentTime, 19);
  dc.destroy();
});

test('originGranted handles missing RTEmbedHosts without throwing', async (t) => {
  const { W } = page(t);
  delete W.RTEmbedHosts;
  delete W.RTVideoControl;
  W.eval(withRuntime(fs.readFileSync('extension/video-control.js', 'utf8')));
  const vc = new W.RTVideoControl.Videos({
    readSettings: async () => ({}),
    readPreference: async () => true,
    observe: false
  });
  t.after(() => vc.destroy());
  await vc.ready;
  assert.equal(vc.originGranted('https://www.youtube.com'), true);
  assert.equal(vc.originGranted(''), false);
});
