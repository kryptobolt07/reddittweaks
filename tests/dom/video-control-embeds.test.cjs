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
  surfaceClick,
  phone,
  settle,
  scroll,
  embedKey,
  embed,
  frameEmbed,
  embedly,
  controlled
} = require('../helpers/video-control.cjs');

test('hovering a feed YouTube embed previews it muted, the title keeps it, and leaving the card stops it after 250 ms', async (t) => {
  const p = page(t);
  const e = embed(p);
  await hoverController(p);
  e.over();
  await waitForHover();
  assert.deepEqual(e.calls, ['rt-embed-preview']);
  assert.ok(e.layer(), 'a layer takes clicks while it previews');
  e.over('pointerout', e.lite, p.title);
  e.over('pointerover', p.title, e.node);
  await sleep(300);
  assert.deepEqual(e.calls, ['rt-embed-preview']);
  e.over('pointerout', p.title, p.d.body);
  await sleep(260);
  assert.deepEqual(e.calls, ['rt-embed-preview', 'rt-embed-stop']);
  assert.equal(e.layer(), null);
});
test('clicking a YouTube preview opens its post and continues there at the same second with sound', async (t) => {
  const p = page(t);
  const e = embed(p, { muted: true });
  await hoverController(p);
  let opened = 0;
  p.title.addEventListener('click', () => opened++);
  e.over();
  await waitForHover();
  e.layer().dispatchEvent(new p.W.MouseEvent('click', { bubbles: true, composed: true, cancelable: true }));
  assert.equal(opened, 1);
  const saved = JSON.parse(p.W.sessionStorage.getItem(embedKey));
  assert.equal(saved.id, 'test');
  assert.equal(saved.time, 12.5);
  assert.equal(saved.muted, false, 'Sound when opening a preview');
  assert.deepEqual(e.calls, ['rt-embed-preview', 'rt-embed-stop']);
  assert.equal(e.layer(), null);
});
test('tapping a YouTube preview before its first position report saves sound and a zero-position fallback', async (t) => {
  const p = page(t);
  const e = embed(p, { state: '', time: undefined });
  await hoverController(p);
  e.node.addEventListener('rt-embed-snapshot', () => {
    delete e.node.dataset.rtEmbedTime;
  });
  e.over();
  await waitForHover();
  p.click(e.layer());
  const saved = JSON.parse(p.W.sessionStorage.getItem(embedKey));
  assert.equal(saved?.time, 0);
  assert.equal(saved?.muted, false);
});
test('the sound button unmutes a YouTube preview in place, and Play here does the same for a click', async (t) => {
  for (const settings of [{}, { videoPreviewClickPlays: true }]) {
    const p = page(t);
    const e = embed(p);
    await hoverController(p, settings);
    let opened = 0;
    p.title.addEventListener('click', () => opened++);
    e.over();
    await waitForHover();
    const target = settings.videoPreviewClickPlays ? e.layer() : e.layer().querySelector('button');
    target.dispatchEvent(new p.W.MouseEvent('click', { bubbles: true, composed: true, cancelable: true }));
    assert.equal(opened, 0);
    assert.deepEqual(e.calls, ['rt-embed-preview', 'rt-embed-sound']);
    assert.equal(e.layer(), null);
    e.over('pointerout', e.lite, p.d.body);
    await sleep(260);
    assert.deepEqual(e.calls, ['rt-embed-preview', 'rt-embed-sound'], 'it is the user’s now');
  }
});
test('a YouTube video the user plays continues into its post; a paused one does not', async (t) => {
  const p = page(t);
  const e = embed(p, { muted: false, time: 40 });
  await hoverController(p);
  p.click(p.title);
  assert.deepEqual(JSON.parse(p.W.sessionStorage.getItem(embedKey)), {
    ...JSON.parse(p.W.sessionStorage.getItem(embedKey)),
    id: 'test',
    time: 40,
    muted: false
  });
  const q = page(t);
  embed(q, { state: 'paused' });
  await hoverController(q);
  q.click(q.title);
  assert.equal(q.W.sessionStorage.getItem(embedKey), null);
});
test('the post page starts its YouTube embed at the saved second once it appears', async (t) => {
  const p = page(t, { detail: true });
  p.W.sessionStorage.setItem(
    embedKey,
    JSON.stringify({ id: 'test', owner: 't2_alice', at: clockNow(), time: 33.4, muted: false })
  );
  const controller = await hoverController(p);
  // Reddit keeps the outgoing feed, with this post's own card and embed, in the page.
  const feed = p.d.createElement('shreddit-feed'),
    cached = p.d.createElement('shreddit-post');
  cached.id = 't3_test';
  feed.append(cached);
  p.d.body.prepend(feed);
  const stale = p.d.createElement('shreddit-embed');
  stale.setAttribute('providername', 'YouTube');
  cached.append(stale);
  let wrong = 0;
  stale.addEventListener('rt-embed-continue', () => wrong++);
  const e = embed(p);
  controller.scan();
  assert.equal(wrong, 0, 'the cached feed copy is left alone');
  assert.deepEqual(e.calls, ['rt-embed-continue']);
  assert.equal(e.node.dataset.rtStart, '33.4');
  assert.equal(e.node.dataset.rtMuted, 'false');
  assert.equal(p.W.sessionStorage.getItem(embedKey), null);
  const q = page(t, { detail: true });
  q.W.sessionStorage.setItem(
    embedKey,
    JSON.stringify({ id: 'test', owner: 't2_bob', at: clockNow(), time: 3, muted: false })
  );
  const c2 = await hoverController(q);
  const e2 = embed(q);
  c2.scan();
  assert.deepEqual(e2.calls, [], 'another account’s handoff is dropped');
});
test('detail embeds pause only after leaving view and resume only when they were playing', async (t) => {
  for (const state of ['playing', 'paused']) {
    const p = page(t, { detail: true }),
      e = embed(p, { state }),
      control = await hoverController(p);
    const commands = [];
    for (const type of ['rt-embed-offscreen', 'rt-embed-return'])
      e.node.addEventListener(type, () => commands.push(type));
    assert.ok(p.io.observed.includes(e.node));
    p.io.cb([{ target: e.node, intersectionRatio: 0.25 }]);
    assert.deepEqual(commands, []);
    p.io.cb([{ target: e.node, intersectionRatio: 0 }]);
    p.io.cb([{ target: e.node, intersectionRatio: 0.4 }]);
    p.io.cb([{ target: e.node, intersectionRatio: 0.5 }]);
    assert.deepEqual(commands, state === 'playing' ? ['rt-embed-offscreen', 'rt-embed-return'] : []);
    control.configure({ videoScrollAway: 'reddit' });
    commands.length = 0;
    p.io.cb([
      { target: e.node, intersectionRatio: 0 },
      { target: e.node, intersectionRatio: 0.8 }
    ]);
    assert.deepEqual(commands, []);
  }
});
test('on phones a YouTube embed in view previews once scrolling stops', async (t) => {
  const p = page(t);
  phone(p, true, -900);
  const e = embed(p);
  e.node.getBoundingClientRect = () => ({ top: 200, bottom: 500, height: 300, left: 0, width: 390 });
  await hoverController(p, { videoPreviewsInView: true });
  scroll(p);
  await settle();
  assert.deepEqual(e.calls, ['rt-embed-preview']);
});

test('a playing YouTube embed keeps its player: held at its card, then placed in the post, with sound', async (t) => {
  const p = page(t);
  const e = embed(p, { muted: true });
  const controller = await hoverController(p);
  const card = e.node.closest('shreddit-post'),
    feed = p.d.createElement('shreddit-feed');
  card.before(feed);
  feed.append(card);
  e.node.addEventListener('rt-hold-feed-embed', (event) => {
    e.calls.push('hold');
    event.preventDefault();
  });
  e.over();
  await waitForHover();
  p.click(p.title);
  assert.deepEqual(
    e.calls,
    ['rt-embed-preview', 'hold', 'rt-embed-sound'],
    'held and unmuted during the click'
  );
  p.W.history.pushState({}, '', postPath);
  const post = p.d.createElement('shreddit-post');
  post.id = 't3_test';
  p.d.body.append(post);
  const target = p.d.createElement('shreddit-embed');
  target.setAttribute('providername', 'YouTube');
  post.append(target);
  const placed = [];
  let ready = false;
  target.addEventListener('rt-place-held-embed', (event) => {
    placed.push('place');
    if (ready) event.preventDefault();
  });
  target.addEventListener('rt-embed-sound', () => placed.push('sound'));
  controller.scan();
  assert.deepEqual(placed, ['place'], 'waits for the post embed');
  assert.equal(target.style.visibility, 'hidden', 'Reddit’s own embed UI stays hidden meanwhile');
  ready = true;
  controller.scan();
  assert.equal(target.style.visibility, '');
  assert.equal(target.dataset.rtIncoming, undefined);
  assert.deepEqual(placed, ['place', 'place'], 'placement does not repeat the sound change');
  assert.equal(p.W.sessionStorage.getItem(embedKey), null);
});
test('the same post inherits an explicit feed embed reveal, including when its native button hydrates late', async (t) => {
  for (const reason of ['nsfw', 'spoiler', 'no-click']) {
    const p = page(t),
      e = embed(p, { muted: true });
    const nativeGate = (parent, kind) => {
      const box = p.d.createElement('div');
      box.slot = 'post-media-container';
      parent.append(box);
      box.innerHTML =
        '<shreddit-blurred-container mode="slot" blurred><div slot="revealed"></div></shreddit-blurred-container>';
      const gate = box.firstElementChild;
      gate.setAttribute('reason', kind);
      return gate;
    };
    const addButton = (gate) => {
      const button = gate.attachShadow({ mode: 'open' }).appendChild(p.d.createElement('button'));
      button.addEventListener('click', () => gate.removeAttribute('blurred'));
      return button;
    };
    const card = e.node.closest('shreddit-post'),
      sourceGate = nativeGate(card, reason === 'spoiler' ? 'spoiler' : 'nsfw');
    sourceGate.firstElementChild.append(e.node);
    const control = await hoverController(p);
    const sourceButton = addButton(sourceGate);
    if (reason === 'no-click') sourceGate.removeAttribute('blurred');
    else p.click(sourceButton);
    assert.equal(control.revealedMediaGates.has(sourceGate), reason === 'nsfw');
    e.over();
    await waitForHover();
    e.node.addEventListener('rt-hold-feed-embed', (event) => event.preventDefault());
    p.click(p.title);
    p.W.history.pushState({}, '', postPath);
    const post = p.d.createElement('shreddit-post');
    post.id = 't3_test';
    p.d.body.append(post);
    const targetGate = nativeGate(post, reason === 'spoiler' ? 'spoiler' : 'nsfw');
    const target = p.d.createElement('shreddit-embed');
    target.setAttribute('providername', 'YouTube');
    targetGate.firstElementChild.append(target);
    let landed = 0;
    target.addEventListener('rt-place-held-embed', (event) => {
      landed++;
      event.preventDefault();
    });
    control.embedHandoff();
    assert.equal(landed, 0);
    addButton(targetGate);
    control.embedHandoff();
    assert.equal(targetGate.hasAttribute('blurred'), reason !== 'nsfw');
    assert.equal(landed, reason === 'nsfw' ? 1 : 0);
  }
});
test('Back before the post embed is ready returns the held YouTube player to its card', async (t) => {
  const p = page(t);
  const e = embed(p);
  await hoverController(p);
  e.node.addEventListener('rt-hold-feed-embed', (event) => event.preventDefault());
  let released = 0;
  p.d.addEventListener('rt-release-feed-embed', () => released++);
  p.click(p.title);
  p.W.dispatchEvent(new p.W.PopStateEvent('popstate'));
  assert.equal(released, 1);
  assert.equal(p.W.sessionStorage.getItem(embedKey), null);
});
test('an unrevealed post blur gate conceals a held YouTube overlay while keeping the handoff alive for manual reveal', async (t) => {
  const p = page(t);
  const e = embed(p);
  const control = await hoverController(p);
  e.node.addEventListener('rt-hold-feed-embed', (event) => event.preventDefault());
  let concealed = 0;
  p.d.addEventListener('rt-conceal-held-media', () => concealed++);
  p.click(p.title);
  assert.ok(p.W.sessionStorage.getItem(embedKey));
  p.W.history.pushState({}, '', postPath);
  const detail = p.d.createElement('shreddit-post');
  detail.id = 't3_test';
  detail.innerHTML =
    '<div slot="post-media-container"><shreddit-blurred-container blurred reason="spoiler"><div slot="revealed"></div></shreddit-blurred-container></div>';
  const target = embed(p).node;
  detail.querySelector('[slot="revealed"]').append(target);
  p.d.body.append(detail);
  control.embedHandoff();
  assert.equal(concealed, 1, 'the fixed stage is concealed so it never floats over the blurred gate');
  assert.ok(p.W.sessionStorage.getItem(embedKey), 'handoff stays ready if the user reveals the gate');
});
test('a disconnected YouTube feed preview falls back to the post’s own embed at the saved position', async (t) => {
  const p = page(t);
  const e = embed(p);
  const control = await hoverController(p);
  e.node.addEventListener('rt-hold-feed-embed', (event) => event.preventDefault());
  let released = 0;
  p.d.addEventListener('rt-release-feed-embed', () => released++);
  p.click(p.title);
  assert.ok(p.W.sessionStorage.getItem(embedKey));
  p.W.history.pushState({}, '', postPath);
  const target = embed(p).node;
  const detail = p.d.createElement('shreddit-post');
  detail.id = 't3_test';
  detail.append(target);
  p.d.body.append(detail);
  e.node.closest('shreddit-post').remove();
  control.embedHandoff();
  assert.equal(released, 1);
  assert.equal(target.dataset.rtStart, '12.5');
  assert.equal(p.W.sessionStorage.getItem(embedKey), null);
});

test('one video plays at a time: starting one pauses the others, a preview included, and YouTube players are told', async (t) => {
  const p = page(t);
  const second = p.player.cloneNode();
  second.id = 'p2';
  const root2 = second.attachShadow({ mode: 'open' });
  root2.innerHTML = '<button class="play-pause-button">Play</button><video></video>';
  p.player
    .closest('shreddit-post')
    .after(Object.assign(p.d.createElement('shreddit-post'), { id: 't3_two' }));
  p.d.getElementById('t3_two').append(second);
  const controller = await hoverController(p, { videoStart: 'reddit' });
  controller.scan();
  const other = root2.querySelector('video');
  let told = 0;
  p.d.addEventListener('rt-media-exclusive', () => told++);
  p.startFromControl();
  assert.equal(p.video.paused, false);
  root2
    .querySelector('button')
    .dispatchEvent(new p.W.Event('pointerdown', { bubbles: true, composed: true }));
  other._playing = true;
  other.dispatchEvent(new p.W.Event('play'));
  assert.equal(p.video.paused, true, 'the first video pauses');
  assert.equal(other.paused, false);
  assert.ok(told >= 2, 'the page bridge pauses YouTube players too');
  const e = embed(p);
  e.node.dispatchEvent(new p.W.Event('rt-embed-playing', { bubbles: true }));
  assert.equal(other.paused, true, 'a YouTube player starting pauses Reddit videos');
});

test('a YouTube playlist Reddit shows through Embedly (no lite-youtube) previews through its frame instead of being cancelled', async (t) => {
  const p = page(t),
    e = frameEmbed(
      p,
      'https://cdn.embedly.com/widgets/media.html?src=https%3A%2F%2Fwww.youtube.com%2Fembed%2Fvideoseries%3Flist%3DPLx&display_name=YouTube'
    );
  e.node.setAttribute('providername', 'YouTube');
  e.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const asked = [];
  e.node.addEventListener('rt-embed-preview', () => asked.push('rt-embed-preview'));
  const c = await hoverController(p, { embedStart: 'preview' });
  e.over();
  await waitForHover();
  assert.equal(c.ePreview?.embed, e.node, 'previewing');
  assert.ok(c.ePreview.active && c.ePreview.frame?.frame === e.frame, 'through its own frame');
  assert.deepEqual(asked, [], 'not handed to the YouTube player path');
  assert.equal(e.node.dataset.rtEmbedPreview, 'on');
});
test('a YouTube playlist preview through Embedly pauses and stays muted when the preview ends, and sends preview before mute/play when direct', async (t) => {
  const ytEmbedly =
    'https://cdn.embedly.com/widgets/media.html?src=https%3A%2F%2Fwww.youtube.com%2Fembed%2Fvideoseries%3Flist%3DPLx&display_name=YouTube';
  const p = page(t),
    c = await controlled(p, {}, ytEmbedly);
  c.over();
  await waitForHover();
  assert.deepEqual(c.commands(), ['mute', 'play']);
  c.over('pointerout', c.frame, p.d.body);
  await sleep(260);
  assert.deepEqual(
    c.commands(),
    ['mute', 'play', 'pause'],
    'YouTube Embedly stays muted on preview end instead of unmuting'
  );
  // With Direct embed controls active on the frame, preview:{on:true} is sent before mute and play.
  const q = page(t),
    e = frameEmbed(q, ytEmbedly);
  e.node.getBoundingClientRect = () => ({ top: 120, bottom: 420, height: 300 });
  const ctrl = await hoverController(q, { embedStart: 'preview' });
  const told = [];
  e.frame.contentWindow.postMessage = (data) => told.push(data);
  q.W.dispatchEvent(
    new q.W.MessageEvent('message', {
      source: e.frame.contentWindow,
      origin: 'https://cdn.embedly.com',
      data: { rtMedia: 'hello', playing: false, rendered: true }
    })
  );
  told.length = 0;
  e.over();
  await waitForHover();
  const kinds = told.map((m) => m.rtMedia);
  assert.ok(
    kinds.indexOf('preview') !== -1 && kinds.indexOf('preview') < kinds.indexOf('mute'),
    'preview precedes mute'
  );
  assert.ok(kinds.indexOf('preview') < kinds.indexOf('play'), 'preview precedes play');
  ctrl.destroy();
});
test('a preview surface opens a same-origin post even if the card has only an external content link', async (t) => {
  const p = page(t),
    e = frameEmbed(p),
    card = e.node.closest('shreddit-post');
  card.setAttribute('permalink', postPath);
  p.title.href = 'https://streamable.com/comments/test/external';
  await hoverController(p);
  e.over();
  await waitForHover();
  let opened;
  p.d.addEventListener('click', (event) => {
    if (event.target.matches('a')) {
      opened = event.target.href;
      event.preventDefault();
    }
  });
  e.layer().click();
  assert.equal(opened, 'https://www.reddit.com' + postPath);
});
test('On Play on a phone shows the provider thumbnail and requires a tap to load an Embedly player', async (t) => {
  const p = page(t);
  phone(p, true, -900);
  const thumbnail = 'https://cdn.example.test/poster.jpg';
  const address = embedly + '&autoplay=1&image=' + encodeURIComponent(thumbnail);
  const e = frameEmbed(p, address);
  e.node.getBoundingClientRect = () => ({ top: 205, height: 280 });
  const c = await hoverController(p, { videoStartTouch: 'autoplay', embedStartTouch: 'play' });
  c.pickInView();
  const cover = e.node.shadowRoot.querySelector('[data-rt-parked-cover]');
  assert.equal(e.frame.src, 'about:blank');
  assert.equal(e.layer(), null);
  assert.match(cover.dataset.rtStill, /cdn\.example\.test\/poster\.jpg/);
  assert.equal(cover.querySelector('[data-rt-parked-still]').referrerPolicy, 'no-referrer');
  cover.click();
  assert.equal(new URL(e.frame.src).origin, 'https://cdn.embedly.com');
  assert.equal(e.node.shadowRoot.querySelector('[data-rt-parked-cover]'), null);
});
test('a parked hover preview warms the thumbnail from its Embedly URL without starting the player', async (t) => {
  const p = page(t),
    image = 'https://cdn.example.test/ready.jpg';
  const e = frameEmbed(p, embedly + '&image=' + encodeURIComponent(image)),
    c = await hoverController(p);
  const warmed = [];
  c.warmPoster = (url) => warmed.push(url);
  c.preparedPosters = new WeakSet();
  c.posters.clear();
  c.warmedPosters.clear();
  c.scan();
  await flush();
  assert.ok(warmed.includes(image));
  assert.equal(e.layer(), null);
});
test('direct provider sound stays on the same frame for a feed tap and a post handoff', async (t) => {
  for (const open of [false, true]) {
    const p = page(t),
      e = frameEmbed(p, 'https://www.redgifs.com/ifr/example'),
      c = await hoverController(p, { embedBlockLinks: 'feed' });
    e.node.addEventListener('rt-hold-feed-embed', (event) => event.preventDefault());
    e.over();
    await waitForHover();
    const messages = [],
      src = e.frame.src,
      frame = e.frame.contentWindow;
    frame.postMessage = (data, origin) => messages.push({ data, origin });
    p.W.dispatchEvent(
      new p.W.MessageEvent('message', {
        source: frame,
        origin: new URL(src).origin,
        data: { rtMedia: 'hello' }
      })
    );
    // Once the frame announces itself the preview continues without the click layer: the frame reports taps.
    assert.equal(e.layer(), null);
    assert.ok(messages.some(({ data }) => data.rtMedia === 'preview' && data.on === true));
    p.W.dispatchEvent(
      new p.W.MessageEvent('message', {
        source: frame,
        origin: new URL(src).origin,
        data: { rtMedia: open ? 'tap' : 'take' }
      })
    );
    assert.equal(e.frame.src, src);
    assert.equal(c.ePreview, null, 'the preview became the reader’s');
    assert.ok(messages.some(({ data }) => data.rtMedia === 'preview' && data.on === false));
    // A tap follows Media click action (open, with sound); a click on the player's own sound control leaves sound to it.
    assert.equal(
      messages.some(({ data, origin }) => data.rtMedia === 'unmute' && origin === 'https://www.redgifs.com'),
      open
    );
    if (open) {
      p.W.history.pushState({}, '', postPath);
      const detail = p.d.createElement('shreddit-post');
      detail.id = 't3_test';
      p.d.body.append(detail);
      const target = detail.appendChild(p.d.createElement('shreddit-embed'));
      e.node.parentElement.removeAttribute('id');
      target.addEventListener('rt-place-held-embed', (event) => event.preventDefault());
      c.embedHandoff();
      assert.equal(messages.filter(({ data }) => data.rtMedia === 'policy').at(-1).data.block, false);
    } else assert.equal(p.W.location.pathname, '/r/videos/');
  }
});
test('another provider’s embed previews muted through its own autoplay flags and goes back when the pointer leaves the card', async (t) => {
  const p = page(t);
  const e = frameEmbed(p);
  await hoverController(p);
  e.over();
  await waitForHover();
  const url = new URL(e.frame.src);
  assert.equal(url.searchParams.get('autoplay'), '1');
  assert.equal(url.searchParams.get('muted'), '1');
  assert.ok(e.layer());
  e.over('pointerout', e.frame, p.d.body);
  await sleep(260);
  assert.equal(
    e.frame.getAttribute('src'),
    'about:blank',
    'a player with no controls is unloaded, not left playing'
  );
  assert.equal(e.frame.dataset.rtSrc, 'https://streamable.com/e/abc');
  assert.ok(e.node.shadowRoot.querySelector('[data-rt-parked-play]'), 'behind a play button');
  assert.equal(e.layer(), null);
  const twitch = page(t);
  const tw = frameEmbed(twitch, 'https://clips.twitch.tv/embed?clip=x&parent=www.reddit.com');
  await hoverController(twitch);
  tw.over();
  await waitForHover();
  const tu = new URL(tw.frame.src);
  assert.equal(tu.searchParams.get('autoplay'), 'true');
  assert.equal(tu.searchParams.get('muted'), 'true');
  assert.equal(tu.searchParams.get('parent'), 'www.reddit.com');
});
test('Play here keeps a flag-only preview loaded; opening its post carries the same iframe over at the same moment', async (t) => {
  const p = page(t);
  const e = frameEmbed(p);
  await hoverController(p, { videoPreviewClick: 'here' });
  e.over();
  await waitForHover();
  e.layer().dispatchEvent(new p.W.MouseEvent('click', { bubbles: true, composed: true, cancelable: true }));
  const url = new URL(e.frame.src);
  assert.equal(url.searchParams.get('autoplay'), '1');
  assert.equal(
    url.searchParams.get('muted'),
    '1',
    'a flag-only preview keeps its position and reveals the player controls'
  );
  assert.equal(e.layer(), null);
  const q = page(t);
  const f = frameEmbed(q);
  await hoverController(q);
  let held = 0;
  f.node.addEventListener('rt-hold-feed-embed', (event) => {
    held++;
    event.preventDefault();
  });
  f.over();
  await waitForHover();
  const playing = f.frame.getAttribute('src');
  f.layer().dispatchEvent(new q.W.MouseEvent('click', { bubbles: true, composed: true, cancelable: true }));
  assert.equal(held, 1, 'opening the post holds the playing iframe');
  assert.equal(
    f.frame.getAttribute('src'),
    playing,
    'not reloaded for sound, which would start it over: its own sound button works in the post'
  );
  assert.match(f.frame.getAttribute('allow') || '', /autoplay/, 'reloaded players may autoplay');
});
test('clicking into an embed’s player marks it in use, pauses other videos and carries it into its post', async (t) => {
  const p = page(t);
  const e = frameEmbed(p);
  await hoverController(p, { videoStart: 'reddit' });
  p.startFromControl();
  assert.equal(p.video.paused, false);
  e.frame.focus();
  p.W.dispatchEvent(new p.W.Event('blur'));
  await sleep(5);
  assert.equal(e.node.dataset.rtEmbedUsed, '1');
  assert.equal(p.video.paused, true, 'one video at a time');
  let held = 0;
  e.node.addEventListener('rt-hold-feed-embed', (event) => {
    held++;
    event.preventDefault();
  });
  p.click(p.title);
  assert.equal(held, 1);
  const q = page(t);
  const f = frameEmbed(q);
  await hoverController(q);
  let qheld = 0;
  f.node.addEventListener('rt-hold-feed-embed', () => qheld++);
  q.click(q.title);
  assert.equal(qheld, 0, 'an embed nobody touched stays put');
});

test('an Embedly-wrapped preview starts muted in place through player.js, then pauses and gets its sound back', async (t) => {
  const p = page(t);
  const c = await controlled(p);
  assert.ok(
    c.sent.some((m) => m.context === 'player.js' && m.method === 'addEventListener' && m.value === 'play'),
    'it listens for the player starting'
  );
  c.over();
  await waitForHover();
  assert.equal(c.frame.getAttribute('src'), embedly, 'no reload');
  assert.deepEqual(c.commands(), ['mute', 'play']);
  c.over('pointerout', c.frame, p.d.body);
  await sleep(260);
  assert.deepEqual(c.commands(), ['mute', 'play', 'pause', 'unmute']);
});
test('Play here unmutes an Embedly preview in place; YouTube’s own iframe gets its iframe-API commands', async (t) => {
  const p = page(t);
  const c = await controlled(p, { videoPreviewClick: 'here' });
  c.over();
  await waitForHover();
  c.layer().dispatchEvent(new p.W.MouseEvent('click', { bubbles: true, composed: true, cancelable: true }));
  assert.deepEqual(c.commands(), ['mute', 'play', 'unmute', 'play']);
  assert.equal(c.frame.getAttribute('src'), embedly);
  const q = page(t);
  const y = await controlled(q, {}, 'https://www.youtube.com/embed/abc?feature=oembed&enablejsapi=1');
  y.over();
  await waitForHover();
  assert.deepEqual(y.commands(), ['mute', 'playVideo']);
});
test('a provider player that starts by its own controls pauses Reddit videos; starting a Reddit video pauses it', async (t) => {
  const p = page(t);
  const c = await controlled(p, { videoStart: 'reddit' });
  p.startFromControl();
  assert.equal(p.video.paused, false);
  p.W.dispatchEvent(
    new p.W.MessageEvent('message', {
      data: JSON.stringify({ context: 'player.js', event: 'play' }),
      source: c.frame.contentWindow
    })
  );
  assert.equal(p.video.paused, true, 'one video at a time');
  assert.equal(c.node.dataset.rtEmbedUsed, '1');
  c.sent.length = 0;
  p.startFromControl();
  assert.deepEqual(c.commands(), ['pause'], 'the provider player is paused');
});
test('commands sent before a player is ready are sent again when it says so', async (t) => {
  const p = page(t);
  const c = await controlled(p);
  c.over();
  await waitForHover();
  const before = c.commands().length;
  p.W.dispatchEvent(
    new p.W.MessageEvent('message', {
      data: JSON.stringify({ context: 'player.js', event: 'ready' }),
      source: c.frame.contentWindow
    })
  );
  assert.deepEqual(c.commands().slice(before), ['mute', 'play']);
});

test('Reddit’s lite-vimeo is started muted through its own autoload and autoplay, then driven by Vimeo’s messages', async (t) => {
  const p = page(t);
  const node = p.d.createElement('shreddit-embed');
  node.setAttribute('providername', 'Vimeo');
  const lite = node.attachShadow({ mode: 'open' }).appendChild(p.d.createElement('lite-vimeo'));
  lite.setAttribute('videoid', '123');
  const inner = lite.attachShadow({ mode: 'open' });
  lite.addEventListener('click', () => {
    const url = new URL('https://player.vimeo.com/video/123');
    url.searchParams.set('dnt', '1');
    if (lite.hasAttribute('autoload') && lite.hasAttribute('autoplay')) url.searchParams.set('autoplay', '1');
    const f = p.d.createElement('iframe');
    f.setAttribute('src', url.href);
    inner.append(f);
  });
  p.player.closest('shreddit-post').append(node);
  const controller = await hoverController(p);
  const sent = [];
  controller.post = (frame, data) => sent.push(JSON.parse(data));
  const over = new p.W.MouseEvent('pointerover', { bubbles: true, composed: true });
  Object.defineProperty(over, 'pointerType', { value: 'mouse' });
  lite.dispatchEvent(over);
  await waitForHover();
  const frame = inner.querySelector('iframe');
  assert.ok(frame, 'the player was made');
  const url = new URL(frame.getAttribute('src'));
  assert.equal(url.searchParams.get('autoplay'), '1');
  assert.equal(url.searchParams.get('muted'), '1');
  assert.match(
    frame.getAttribute('allow'),
    /autoplay/,
    'delegate playback before setting the Vimeo preview URL'
  );
  assert.deepEqual(
    sent
      .filter((m) => m.method !== 'addEventListener')
      .map((m) => m.method + (m.value !== undefined ? ':' + m.value : '')),
    ['setMuted:true', 'play'],
    'Vimeo’s own mute, which setVolume does not lift'
  );
});
test('players with no controls stay unloaded unless chosen: Autoplay loads only the one in view; a play button starts one and unloads the rest', async (t) => {
  const p = page(t);
  phone(p, true, -900);
  const a = frameEmbed(p, 'https://www.redgifs.com/ifr/first');
  a.node.getBoundingClientRect = () => ({ top: 100, bottom: 400, height: 300, left: 0, width: 390 });
  const post2 = p.d.createElement('shreddit-post');
  post2.id = 't3_second';
  p.d.body.append(post2);
  const node2 = p.d.createElement('shreddit-embed');
  node2.setAttribute('providername', 'RedGIFs');
  const f2 = node2.attachShadow({ mode: 'open' }).appendChild(p.d.createElement('iframe'));
  f2.setAttribute('src', 'https://www.redgifs.com/ifr/second');
  post2.append(node2);
  node2.getBoundingClientRect = () => ({ top: 2000, bottom: 2300, height: 300, left: 0, width: 390 });
  const controller = await hoverController(p, { videoStart: 'autoplay', embedStart: 'autoplay' });
  controller.scan();
  assert.equal(f2.getAttribute('src'), 'about:blank', 'off-screen: unloaded');
  scroll(p);
  await sleep(250);
  assert.match(a.frame.getAttribute('src'), /redgifs\.com\/ifr\/first/, 'in view: loaded and playing');
  node2.shadowRoot
    .querySelector('[data-rt-parked-cover]')
    .dispatchEvent(new p.W.MouseEvent('click', { bubbles: true, composed: true, cancelable: true }));
  assert.equal(new URL(f2.src).pathname, '/ifr/second', 'the play button loads it');
  assert.equal(a.frame.getAttribute('src'), 'about:blank', 'and the one that was playing is unloaded');
});
test('an Embedly player that never answers player.js is started through flags on the provider address inside it', async (t) => {
  const p = page(t);
  const twitch =
    'https://cdn.embedly.com/widgets/media.html?src=' +
    encodeURIComponent('https://clips.twitch.tv/embed?clip=x&parent=cdn.embedly.com&autoplay=false') +
    '&display_name=Twitch';
  const c = await controlled(p, {}, twitch);
  c.over();
  await waitForHover();
  assert.equal(c.frame.getAttribute('src'), twitch, 'first through player.js');
  await sleep(2600);
  const inner = new URL(new URL(c.frame.getAttribute('src')).searchParams.get('src'));
  assert.equal(inner.searchParams.get('autoplay'), 'true');
  assert.equal(inner.searchParams.get('muted'), 'true');
  assert.equal(inner.searchParams.get('clip'), 'x');
});
test('a Play here tap survives an Embedly control probe that never answers', async (t) => {
  const p = page(t),
    timer = p.W.setTimeout.bind(p.W);
  p.W.setTimeout = (fn, ms, ...args) => timer(fn, ms === 2500 ? 160 : ms, ...args);
  const twitch =
    'https://cdn.embedly.com/widgets/media.html?src=' +
    encodeURIComponent('https://clips.twitch.tv/embed?clip=x&autoplay=false&muted=true');
  const c = await controlled(p, { videoPreviewClick: 'here' }, twitch);
  c.over();
  await waitForHover();
  p.click(c.layer());
  await sleep(180);
  const inner = new URL(new URL(c.frame.getAttribute('src')).searchParams.get('src'));
  assert.equal(inner.searchParams.get('autoplay'), 'true');
  assert.equal(inner.searchParams.get('muted'), 'false');
});

test('a player with no controls that Reddit adds later is caught before it loads and shows the post’s preview image', async (t) => {
  const p = page(t);
  phone(p, true, -900);
  const node = p.d.createElement('shreddit-embed');
  node.setAttribute('providername', 'RedGIFs');
  node.attachShadow({ mode: 'open' });
  node.getBoundingClientRect = () => ({ top: 2000, bottom: 2300, height: 300, left: 0, width: 390 });
  p.player.closest('shreddit-post').append(node);
  const controller = await hoverController(p, { videoStartTouch: 'play' });
  const asked = [];
  controller.readPosters = async (ids) => {
    asked.push(...ids);
    return { t3_test: 'https://preview.redd.it/poster.jpg?width=640' };
  };
  controller.scan();
  const frame = p.d.createElement('iframe');
  frame.setAttribute('src', 'https://www.redgifs.com/ifr/late');
  node.shadowRoot.append(frame);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(frame.getAttribute('src'), 'about:blank', 'unloaded as Reddit adds it');
  assert.equal(frame.dataset.rtSrc, 'https://www.redgifs.com/ifr/late');
  await flush();
  await sleep(100);
  assert.deepEqual(asked, ['t3_test'], 'one batched lookup');
  assert.match(
    node.shadowRoot.querySelector('[data-rt-parked-cover]').dataset.rtStill,
    /preview\.redd\.it\/poster\.jpg/
  );
});
test('default choices are passive on post open; enabling videoOpenPost carries the playing video into its post', async (t) => {
  const p = page(t);
  const c = new p.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({}),
    readPreference: async () => false,
    observe: false
  });
  await c.ready;
  await flush();
  p.startFromControl();
  p.click(p.title);
  assert.equal(
    p.W.sessionStorage.getItem(continuationKey),
    null,
    'passive default leaves post navigation untouched'
  );
  const q = page(t);
  const c2 = new q.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ videoOpenPost: 'position' }),
    readPreference: async () => false,
    observe: false
  });
  await c2.ready;
  await flush();
  q.startFromControl();
  q.click(q.title);
  assert.ok(
    q.W.sessionStorage.getItem(continuationKey),
    'videoOpenPost=position carries playback into the post'
  );
  const r = page(t);
  const c3 = new r.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({ videoStart: 'default', videoOpenPost: 'position' }),
    readPreference: async () => false,
    observe: false
  });
  await c3.ready;
  await flush();
  r.video.currentTime = 4;
  r.start();
  r.click(r.title);
  assert.ok(
    r.W.sessionStorage.getItem(continuationKey),
    'videoOpenPost=position carries Reddit-autoplayed video into the post'
  );
  // Separate policies: clicking the video itself uses clickAudio, clicking the post card around it uses cardClickAudio
  const s1 = page(t);
  const c4 = new s1.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({
      videoStart: 'default',
      mediaClickAction: 'open',
      clickAudio: 'unmute',
      videoOpenPost: 'position',
      cardClickAudio: 'muted'
    }),
    readPreference: async () => false,
    observe: false
  });
  await c4.ready;
  await flush();
  s1.video.currentTime = 5;
  s1.video.muted = true;
  s1.start();
  s1.click(s1.title);
  assert.equal(
    JSON.parse(s1.W.sessionStorage.getItem(continuationKey)).muted,
    true,
    'clicking the post card respects cardClickAudio=muted even when clickAudio=unmute'
  );
  const s2 = page(t);
  const c5 = new s2.W.RTVideoControlRaw.Videos({
    readSettings: async () => ({
      videoStart: 'default',
      mediaClickAction: 'inline',
      clickAudio: 'muted',
      videoOpenPost: 'position',
      cardClickAudio: 'unmute'
    }),
    readPreference: async () => false,
    observe: false
  });
  await c5.ready;
  await flush();
  s2.video.currentTime = 6;
  s2.video.muted = true;
  s2.start();
  s2.click(s2.title);
  assert.equal(
    JSON.parse(s2.W.sessionStorage.getItem(continuationKey)).muted,
    false,
    'clicking the post card respects cardClickAudio=unmute even when clickAudio=muted'
  );
});

test('a player with controls that stops being the one playing stays paused on its own frame, with nothing over it', async (t) => {
  const p = page(t);
  const c = await controlled(p);
  c.controller.readPosters = async () => ({ t3_test: 'https://preview.redd.it/still.jpg?width=640' });
  c.over();
  await waitForHover();
  c.over('pointerout', c.frame, p.d.body);
  await sleep(260);
  await sleep(100);
  assert.equal(
    c.node.shadowRoot.querySelector('[data-rt-parked-cover]'),
    null,
    'no image or black box over the paused frame'
  );
  assert.equal(c.frame.getAttribute('src'), embedly, 'still loaded, so it resumes where it was');
  assert.ok(c.commands().includes('pause'));
  const q = page(t);
  const none = await controlled(q);
  none.controller.readPosters = async () => ({});
  none.over();
  await waitForHover();
  none.over('pointerout', none.frame, q.d.body);
  await sleep(360);
  assert.equal(
    none.node.shadowRoot.querySelector('[data-rt-parked-cover]'),
    null,
    'with no image its paused picture shows'
  );
});
test('when a Reddit video starts, a feed player that was playing pauses on its own frame', async (t) => {
  const p = page(t);
  const c = await controlled(p, { videoStart: 'reddit' });
  c.controller.readPosters = async () => ({ t3_test: 'https://preview.redd.it/still.jpg' });
  p.W.dispatchEvent(
    new p.W.MessageEvent('message', {
      data: JSON.stringify({ context: 'player.js', event: 'play' }),
      source: c.frame.contentWindow
    })
  );
  assert.equal(
    c.node.shadowRoot.querySelector('[data-rt-parked-cover]'),
    null,
    'the one playing is not covered'
  );
  p.startFromControl();
  assert.equal(
    c.node.shadowRoot.querySelector('[data-rt-parked-cover]'),
    null,
    'its paused frame stays visible'
  );
  assert.equal(c.node.dataset.rtEmbedUsed, undefined, 'a paused player is not carried into its post');
});
test('opening the post of a Vimeo preview turns its sound on with Vimeo’s own unmute', async (t) => {
  const p = page(t);
  const c = await controlled(p, {}, 'https://player.vimeo.com/video/9?dnt=1');
  c.node.addEventListener('rt-hold-feed-embed', (event) => event.preventDefault());
  c.over();
  await waitForHover();
  c.sent.length = 0;
  c.layer().dispatchEvent(new p.W.MouseEvent('click', { bubbles: true, composed: true, cancelable: true }));
  assert.deepEqual(
    c.sent
      .filter((m) => m.method !== 'addEventListener')
      .map((m) => m.method + (m.value !== undefined ? ':' + m.value : '')),
    ['setMuted:false', 'play']
  );
});
test('Embedly sound is requested on the tap and after the same player lands in the post', async (t) => {
  const p = page(t);
  const c = await controlled(p);
  const card = c.node.closest('shreddit-post'),
    feed = p.d.createElement('shreddit-feed');
  card.before(feed);
  feed.append(card);
  c.node.addEventListener('rt-hold-feed-embed', (event) => event.preventDefault());
  c.over();
  await waitForHover();
  c.sent.length = 0;
  c.layer().click();
  assert.deepEqual(c.commands(), ['unmute', 'play']);
  p.W.history.pushState({}, '', postPath);
  const post = Object.assign(p.d.createElement('shreddit-post'), { id: 't3_test' }),
    target = p.d.createElement('shreddit-embed');
  p.d.body.append(post);
  post.append(target);
  target.addEventListener(
    'rt-place-held-embed',
    (event) => {
      target.attachShadow({ mode: 'open' }).append(c.frame);
      event.preventDefault();
    },
    { once: true }
  );
  c.controller.scan();
  assert.deepEqual(c.commands(), ['unmute', 'play', 'unmute', 'play']);
  assert.equal(target.shadowRoot.querySelector('iframe'), c.frame);
  assert.equal(c.frame.getAttribute('src'), embedly);
});
test('a late Vimeo readiness signal applies only the current sound and playback intent', async (t) => {
  const p = page(t);
  const c = await controlled(p, {}, 'https://player.vimeo.com/video/9?dnt=1');
  c.over();
  await waitForHover();
  c.layer().querySelector('button').click();
  c.sent.length = 0;
  p.W.dispatchEvent(
    new p.W.MessageEvent('message', {
      data: JSON.stringify({ event: 'ready' }),
      source: c.frame.contentWindow
    })
  );
  assert.deepEqual(
    c.sent.filter((m) => m.method !== 'addEventListener').map((m) => [m.method, m.value]),
    [
      ['setMuted', false],
      ['play', undefined]
    ]
  );
});
test('the sound overlay for a Twitch clip hands control to its current player without restarting', async (t) => {
  const p = page(t);
  const c = await controlled(p, {}, 'https://clips.twitch.tv/embed?clip=x&parent=www.reddit.com');
  c.over();
  await waitForHover();
  const src = c.frame.getAttribute('src'),
    button = c.layer().querySelector('button');
  assert.equal(button.getAttribute('aria-label'), 'Use player’s sound control');
  button.click();
  assert.equal(c.layer(), null);
  assert.equal(c.frame.getAttribute('src'), src);
  assert.equal(c.node.dataset.rtEmbedUsed, '1');
});
test('as a feed card approaches, warm its native poster and batch a missing embed poster before either is needed', async (t) => {
  const p = page(t);
  p.player.setAttribute('poster', 'https://preview.redd.it/native.jpg');
  const c = await controlled(p),
    decoded = [],
    requests = [];
  p.W.Image = class {
    decode() {
      decoded.push(this.src);
      return Promise.resolve();
    }
  };
  c.controller.readPosters = async (ids) => {
    requests.push(Array.from(ids));
    return { t3_test: 'https://preview.redd.it/embed.jpg' };
  };
  c.controller.preparedPosters = new WeakSet();
  c.controller.warmedPosters.clear();
  c.controller.posters.clear();
  c.controller.scan();
  await flush();
  await sleep(100);
  assert.deepEqual(requests, [['t3_test']]);
  assert.deepEqual(decoded, ['https://preview.redd.it/native.jpg', 'https://preview.redd.it/embed.jpg']);
  assert.equal(
    c.node.shadowRoot.querySelector('[data-rt-parked-cover]'),
    null,
    'preparing the image does not change playback or visible markup'
  );
});
test('after a feed sound tap, leaving the viewport pauses and covers the same running player', async (t) => {
  const p = page(t);
  const c = await controlled(p);
  c.controller.readPosters = async () => ({});
  c.over();
  await waitForHover();
  c.layer().querySelector('button').click();
  assert.ok(p.io.observed.includes(c.node));
  c.sent.length = 0;
  p.io.cb([{ target: c.node, intersectionRatio: 0.3 }]);
  assert.deepEqual(c.commands(), []);
  p.io.cb([{ target: c.node, intersectionRatio: 0 }]);
  assert.deepEqual(c.commands(), ['pause']);
  await sleep(80);
  const cover = c.node.shadowRoot.querySelector('[data-rt-parked-cover]');
  assert.ok(cover, 'Play is available over the paused frame even with no other poster');
  assert.equal(c.frame.getAttribute('src'), embedly);
  cover.click();
  assert.deepEqual(c.commands(), ['pause', 'unmute', 'play']);
  assert.equal(c.frame.getAttribute('src'), embedly, 'resume the same frame');
});
test('when a player cannot pause, leaving the viewport after the sound overlay stops its loop', async (t) => {
  const p = page(t);
  const c = await controlled(p, {}, 'https://www.redgifs.com/ifr/example');
  c.over();
  await waitForHover();
  c.layer().querySelector('button').click();
  p.io.cb([{ target: c.node, intersectionRatio: 0 }]);
  assert.equal(c.frame.getAttribute('src'), 'about:blank');
  assert.ok(c.node.shadowRoot.querySelector('[data-rt-parked-cover]'));
});

test('with direct controls on, a player that starts by itself stays loaded and is told to wait on its first frame unless chosen', async (t) => {
  const p = page(t);
  const e = frameEmbed(p, 'https://www.redgifs.com/ifr/example');
  p.W.HTMLMediaElement.prototype.play = function () {
    this._playing = true;
    this.dispatchEvent(new p.W.Event('play'));
    return Promise.resolve();
  };
  const c = new p.W.RTVideoControl.Videos({
    readSettings: async () => ({ embedStart: 'play' }),
    readPreference: async () => true,
    readDirect: async () => true,
    observe: false
  });
  await c.ready;
  await flush();
  c.scan();
  assert.equal(e.frame.getAttribute('src'), 'https://www.redgifs.com/ifr/example', 'not unloaded');
  assert.equal(
    e.node.shadowRoot.querySelector('[data-rt-parked-cover]'),
    null,
    'no image over its own first frame'
  );
  const told = [];
  e.frame.contentWindow.postMessage = (data) => told.push(data.rtMedia);
  p.W.dispatchEvent(
    new p.W.MessageEvent('message', {
      data: { rtMedia: 'hello' },
      origin: 'https://www.redgifs.com',
      source: e.frame.contentWindow
    })
  );
  assert.ok(told.includes('pause'), 'an idle feed card waits');
  assert.equal(told.includes('play'), false);
  told.length = 0;
  e.node.dataset.rtEmbedUsed = '1';
  p.W.dispatchEvent(
    new p.W.MessageEvent('message', {
      data: { rtMedia: 'hello' },
      origin: 'https://www.redgifs.com',
      source: e.frame.contentWindow
    })
  );
  assert.ok(told.includes('play'), 'one you chose plays');
});
test('without a usable still a parked player shows a plain placeholder with the provider’s name', async (t) => {
  const p = page(t);
  const e = frameEmbed(p, 'https://www.redgifs.com/ifr/example');
  e.node.setAttribute('providername', 'RedGIFs');
  const c = await hoverController(p, { embedStart: 'play' });
  c.readPosters = async () => ({});
  c.scan();
  await sleep(100);
  const cover = e.node.shadowRoot.querySelector('[data-rt-parked-cover]'),
    label = cover.querySelector('[data-rt-parked-label]');
  assert.equal(cover.hasAttribute('data-rt-placeholder'), true);
  assert.equal(label.textContent, 'RedGIFs');
  assert.equal(label.hidden, false);
  assert.match(
    cover.style.backgroundColor,
    /color-neutral-background-weak/,
    'missing artwork leaves a themed placeholder'
  );
});
test('On Play: a still that turns out tiny gives way to the player loaded idle, without autoplay', async (t) => {
  const p = page(t);
  phone(p, true, -900);
  const tiny = 'https://cdn.example.test/tiny.jpg',
    address = embedly + '&autoplay=1&image=' + encodeURIComponent(tiny);
  p.W.Image = class {
    constructor() {
      this.listeners = {};
    }
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    }
    decode() {
      return Promise.resolve();
    }
  };
  const e = frameEmbed(p, address);
  e.node.getBoundingClientRect = () => ({ top: 205, height: 280 });
  const c = await hoverController(p, { embedStartTouch: 'play' });
  c.scan();
  assert.equal(e.frame.getAttribute('src'), 'about:blank', 'parked behind Reddit’s still');
  const { image } = c.warmedPosters.get(tiny);
  Object.assign(image, { complete: true, naturalWidth: 40, naturalHeight: 30 });
  image.listeners.load();
  const loaded = new URL(e.frame.getAttribute('src'));
  assert.equal(loaded.origin, 'https://cdn.embedly.com');
  assert.equal(loaded.searchParams.has('autoplay'), false, 'idle, not started');
  assert.equal(
    e.node.shadowRoot.querySelector('[data-rt-parked-cover]'),
    null,
    'its own first frame or poster shows'
  );
});

test('a RedGIFs card with no still in the markup gets one from its post’s Shreddit partial, drawn without a referrer', async (t) => {
  const p = page(t);
  const asked = [];
  p.W.fetch = async (url) => {
    asked.push(String(url));
    return {
      ok: true,
      status: 200,
      text: async () =>
        '<shreddit-post id="t3_test"><shreddit-embed poster="https://media.redgifs.com/CamelName-poster.jpg"></shreddit-embed></shreddit-post>'
    };
  };
  const e = frameEmbed(p, 'https://www.redgifs.com/ifr/camelname');
  e.node.setAttribute('providername', 'RedGIFs');
  const c = await hoverController(p, { embedStart: 'play' });
  c.scan();
  await flush();
  await sleep(500);
  assert.deepEqual(
    asked,
    ['https://www.reddit.com/svc/shreddit/partial-feed-post/t3_test'],
    'one small read for the one post'
  );
  const cover = e.node.shadowRoot.querySelector('[data-rt-parked-cover]'),
    still = cover.querySelector('[data-rt-parked-still]');
  assert.equal(cover.dataset.rtStill, 'https://media.redgifs.com/CamelName-poster.jpg');
  assert.equal(still.referrerPolicy, 'no-referrer');
  assert.equal(cover.hasAttribute('data-rt-placeholder'), false);
});

test('stills are found for cards whose player Reddit has not inserted yet, every queued card included', async (t) => {
  const p = page(t);
  const asked = [];
  p.W.fetch = async (url) => {
    asked.push(String(url));
    const idx = asked.length;
    return {
      ok: true,
      status: 200,
      text: async () =>
        `<shreddit-post><shreddit-embed poster="https://media.example.test/${idx}.jpg"></shreddit-embed></shreddit-post>`
    };
  };
  const nodes = [];
  for (let i = 0; i < 6; i++) {
    const post = p.d.createElement('shreddit-post');
    post.id = 't3_late' + i;
    p.d.body.append(post);
    const node = p.d.createElement('shreddit-embed');
    node.setAttribute('providername', 'Example');
    node.setAttribute('embed-html', '<iframe src="https://www.redgifs.com/ifr/late' + i + '"></iframe>');
    node.attachShadow({ mode: 'open' });
    post.append(node);
    nodes.push(node);
  }
  const c = await hoverController(p, { embedStart: 'play' });
  c.scan();
  await flush();
  await sleep(1600);
  assert.equal(asked.length, 6, 'every queued card is read, not only the first four');
  for (let i = 0; i < 6; i++)
    assert.ok(c.posters.get('t3_late' + i)?.[0], 'still known for card ' + i + ' before it is shown');
});

test('on a fresh page the stills nearest the screen are looked up first and each shows as soon as it is read', async (t) => {
  const p = page(t);
  const asked = [];
  let release;
  const slow = new Promise((resolve) => {
    release = resolve;
  });
  p.W.fetch = async (url) => {
    const id = /partial-feed-post\/t3_(\w+)/.exec(String(url))[1];
    asked.push(id);
    if (id === 'far') await slow;
    return {
      ok: true,
      status: 200,
      text: async () =>
        `<shreddit-post id="t3_${id}"><shreddit-embed poster="https://media.example.test/${id}.jpg"></shreddit-embed></shreddit-post>`
    };
  };
  const make = (id) => {
    const post = p.d.createElement('shreddit-post');
    post.id = 't3_' + id;
    p.d.body.append(post);
    const node = p.d.createElement('shreddit-embed');
    node.setAttribute('embed-html', '<iframe src="https://www.redgifs.com/ifr/' + id + '"></iframe>');
    node.attachShadow({ mode: 'open' });
    post.append(node);
    return node;
  };
  const far = make('far'),
    mid = make('mid'),
    near = make('near');
  far.getBoundingClientRect = () => ({ top: 4000, height: 300 });
  mid.getBoundingClientRect = () => ({ top: 1500, height: 300 });
  near.getBoundingClientRect = () => ({ top: 200, height: 300 });
  const c = await hoverController(p, { embedStart: 'play' });
  c.scan();
  await sleep(500);
  assert.deepEqual(asked.slice(0, 2), ['near', 'mid'], 'nearest first, two at a time');
  assert.equal(
    c.posters.get('t3_near')?.[0],
    'https://media.example.test/near.jpg',
    'shown before the slow one finishes'
  );
  release();
  await sleep(50);
  assert.equal(c.posters.get('t3_far')?.[0], 'https://media.example.test/far.jpg');
});

test('empty poster lookups stay bounded across a long feed and a recent miss is not requested twice', async (t) => {
  const { W } = page(t),
    methods = W.RTVideoControlRaw.Videos.prototype;
  const c = {
    win: W,
    active: true,
    posters: new Map(),
    providerPosters: new Set(),
    posterWanted: new Map(),
    paintPosters() {},
    readPosters: async () => ({})
  };
  for (let i = 0; i < 512 + 32; i += 8) {
    for (let j = i; j < i + 8; j++) c.posterWanted.set('t3_missing' + j, '');
    await methods.loadPosters.call(c);
  }
  assert.equal(c.posters.size, 512);
  assert.equal(c.posters.has('t3_missing0'), false);
  methods.queuePoster.call(c, 't3_missing543', '');
  assert.equal(c.posterWanted.size, 0);
  c.posterWanted.set('t3_found', '');
  c.readPosters = async () => ({ t3_found: 'https://media.example.test/still.jpg' });
  await methods.loadPosters.call(c);
  assert.equal(c.posters.size, 512);
  assert.equal(c.posters.get('t3_found')[0], 'https://media.example.test/still.jpg');
});

test('a card shows its still while Reddit has not inserted its player, and until that player has drawn', async (t) => {
  const p = page(t),
    image = 'https://cdn.example.test/still.jpg';
  const node = p.d.createElement('shreddit-embed');
  node.setAttribute(
    'embedly-iframe',
    '<iframe src="' + embedly + '&image=' + encodeURIComponent(image) + '"></iframe>'
  );
  node.attachShadow({ mode: 'open' });
  p.player.closest('shreddit-post').append(node);
  const c = await hoverController(p, { embedStart: 'autoplay' });
  c.scan();
  await flush();
  const pre = () => node.shadowRoot.querySelector('[data-rt-pre-still]');
  assert.equal(pre()?.getAttribute('src'), image, 'the still, not a black box');
  assert.equal(pre().referrerPolicy, 'no-referrer');
  const mark = () => node.shadowRoot.querySelector('[data-rt-pre-mark]');
  assert.equal(mark()?.hidden, true, 'no play mark before the still has drawn');
  pre().dispatchEvent(new p.W.Event('load'));
  assert.equal(mark().hidden, false, 'the play mark appears with the still');
  const frame = p.d.createElement('iframe');
  frame.setAttribute('src', embedly);
  node.shadowRoot.append(frame);
  await flush();
  assert.ok(pre(), 'kept while the player loads');
  frame.dispatchEvent(new p.W.Event('load'));
  await sleep(450);
  assert.equal(pre(), null, 'gone once the player has drawn');
  assert.equal(mark(), null, 'its mark goes with it');
});

test('an in-place muted click unlocks Reddit’s controls and keeps the preview position with opening sound on', async (t) => {
  const p = page(t);
  await hoverController(p, {
    videoPreviewClick: 'muted',
    videoUnmutePreview: true,
    videoPreviewFrom: 'start'
  });
  const clicks = surfaceClick(p);
  pointer(p);
  await waitForHover();
  p.video.currentTime = 4;
  p.click(p.video);
  pointer(p, 'pointerout');
  await sleep(260);
  assert.deepEqual(clicks.count(), { toggled: 0, opened: 0 });
  assert.equal(p.video.muted, true);
  assert.equal(p.video.paused, false);
  assert.equal(p.video.currentTime, 4);
  p.click(p.video);
  assert.equal(clicks.count().toggled, 1, 'the next tap reaches the native player');
});

test('an embed preview can reveal the same controls at the same position while keeping muted', async (t) => {
  const p = page(t);
  const c = await controlled(p, { videoPreviewClick: 'muted', videoUnmutePreview: true });
  let opened = 0;
  p.title.addEventListener('click', () => opened++);
  c.over();
  await waitForHover();
  c.layer().click();
  assert.equal(opened, 0);
  assert.equal(c.layer(), null);
  assert.equal(c.node.dataset.rtEmbedUsed, '1');
  assert.equal(c.frame.src, embedly);
  assert.deepEqual(c.commands(), ['mute', 'play']);
  assert.ok(
    p.io.observed.includes(c.node),
    'a user-owned muted player is observed offscreen like a sound player'
  );
});

test('unified clickAudio controls sound on both inline clicks and post opens', async (t) => {
  const p = page(t);
  const e = embed(p, { muted: true });
  await hoverController(p, { mediaClickAction: 'inline', clickAudio: 'unmute' });
  e.over();
  await waitForHover();
  p.click(p.title);
  assert.equal(JSON.parse(p.W.sessionStorage.getItem(embedKey)).muted, false);
  const q = page(t);
  const f = await controlled(q, { mediaClickAction: 'inline', clickAudio: 'unmute' });
  f.over();
  await waitForHover();
  f.layer().click();
  assert.deepEqual(f.commands(), ['mute', 'play', 'unmute', 'play']);
  const r = page(t);
  const g = await controlled(r, { mediaClickAction: 'inline', clickAudio: 'muted' });
  g.over();
  await waitForHover();
  g.layer().click();
  assert.deepEqual(g.commands(), ['mute', 'play']);
});

test('Vimeo can show Reddit’s fallback still until the provider begins playback', async (t) => {
  const p = page(t),
    node = p.d.createElement('shreddit-embed');
  node.setAttribute('providerName', 'Vimeo');
  const lite = node.attachShadow({ mode: 'open' }).appendChild(p.d.createElement('lite-vimeo'));
  lite.setAttribute('videoid', '123');
  lite.attachShadow({ mode: 'open' });
  p.player.closest('shreddit-post').append(node);
  lite.addEventListener('click', () => {
    if (lite.shadowRoot.querySelector('iframe')) return;
    const frame = lite.shadowRoot.appendChild(p.d.createElement('iframe'));
    frame.src = 'https://player.vimeo.com/video/123';
  });
  const c = await hoverController(p);
  c.readPosters = async () => ({ t3_test: 'https://preview.redd.it/vimeo.jpg' });
  c.scan();
  await sleep(100);
  assert.equal(
    node.shadowRoot.querySelector('[data-rt-parked-still]')?.getAttribute('src'),
    'https://preview.redd.it/vimeo.jpg'
  );
  const over = new p.W.MouseEvent('pointerover', { bubbles: true, composed: true });
  Object.defineProperty(over, 'pointerType', { value: 'mouse' });
  lite.dispatchEvent(over);
  await waitForHover();
  assert.equal(node.shadowRoot.querySelector('[data-rt-parked-cover]'), null);
  assert.ok(lite.shadowRoot.querySelector('iframe'));
});

test('a broken native poster tries the post alternatives and keeps the case of the RedGIFs still', async (t) => {
  const p = page(t),
    native = 'https://preview.redd.it/invalid-native.jpg',
    reddit = 'https://preview.redd.it/invalid-post.jpg',
    poster = 'https://media.redgifs.com/SampleCamel-poster.jpg';
  p.W.Image = class {
    constructor() {
      this.listeners = {};
    }
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    }
  };
  let reads = 0;
  p.W.fetch = async () => {
    reads++;
    return {
      ok: true,
      status: 200,
      text: async () =>
        `<shreddit-post id="t3_test"><shreddit-embed poster="${reddit}" thumbnail-url="${poster}"></shreddit-embed></shreddit-post>`
    };
  };
  const e = frameEmbed(p, 'https://www.redgifs.com/ifr/samplecamel');
  e.node.setAttribute('poster', native);
  const c = await hoverController(p, { embedStart: 'play' });
  c.scan();
  const fail = (url) => {
    const { image } = c.warmedPosters.get(url);
    image.complete = true;
    image.listeners.error();
  };
  fail(native);
  await sleep(120);
  fail(reddit);
  const still = e.node.shadowRoot.querySelector('[data-rt-parked-still]');
  assert.equal(reads, 1);
  assert.equal(still?.src, poster);
  assert.equal(still.referrerPolicy, 'no-referrer');
});

test('playing raw provider previews leave the iframe at Reddit’s own size', async (t) => {
  const p = page(t),
    e = frameEmbed(p, 'https://www.redgifs.com/ifr/layout');
  e.node.getBoundingClientRect = () => ({ width: 408, height: 312, top: 120, bottom: 432 });
  e.frame.width = '600';
  e.frame.height = '338';
  await hoverController(p, { videoPreviewClick: 'muted' });
  e.over();
  await waitForHover();
  assert.equal(e.frame.hasAttribute('data-rt-fit-preview'), false);
  assert.equal(e.node.shadowRoot.querySelector('style[data-rt-preview-sizing]'), null);
  assert.equal(e.frame.width, '600');
  assert.equal(e.frame.height, '338');
  e.layer().click();
  assert.equal(
    e.frame.hasAttribute('data-rt-fit-preview'),
    false,
    'revealing the same provider controls does not resize it'
  );
});

test('a provider metadata still that fails lets Reddit supply the replacement', async (t) => {
  const p = page(t),
    bad = 'https://media.redgifs.com/broken.jpg',
    poster = 'https://preview.redd.it/replacement.jpg',
    reads = [];
  p.W.Image = class {
    constructor() {
      this.listeners = {};
    }
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    }
  };
  p.W.chrome = {
    runtime: {
      sendMessage: async (message) => {
        reads.push(message.scope);
        return { t3_test: bad };
      }
    }
  };
  p.W.fetch = async () => {
    reads.push('reddit');
    return {
      ok: true,
      status: 200,
      text: async () => `<shreddit-post id="t3_test"><img src="${poster}"></shreddit-post>`
    };
  };
  const e = frameEmbed(p, 'https://www.redgifs.com/ifr/example');
  const c = await hoverController(p, { embedStart: 'play' });
  c.scan();
  await sleep(100);
  const { image } = c.warmedPosters.get(bad);
  image.complete = true;
  image.listeners.error();
  await sleep(100);
  assert.deepEqual(reads, ['rt-embed-posters', 'reddit']);
  assert.equal(e.node.shadowRoot.querySelector('[data-rt-parked-still]')?.src, poster);
});

test('muted controls stay muted if the Embedly preview needs startup flags', async (t) => {
  const p = page(t),
    timer = p.W.setTimeout.bind(p.W);
  p.W.setTimeout = (fn, ms, ...args) => timer(fn, ms === 2500 ? 350 : ms, ...args);
  const wrapped =
    'https://cdn.embedly.com/widgets/media.html?src=' +
    encodeURIComponent('https://clips.twitch.tv/embed?clip=x&autoplay=false');
  const c = await controlled(p, { videoPreviewClick: 'muted' }, wrapped);
  c.over();
  await waitForHover();
  c.layer().click();
  await sleep(380);
  const provider = new URL(new URL(c.frame.src).searchParams.get('src'));
  assert.equal(provider.searchParams.get('autoplay'), 'true');
  assert.equal(provider.searchParams.get('muted'), 'true');
  assert.equal(c.layer(), null);
});

test('Vimeo uses an Embedly image baked into Reddit’s html attribute before the player exists', async (t) => {
  const p = page(t),
    image = 'https://i.vimeocdn.com/video/123_640.jpg',
    node = p.d.createElement('shreddit-embed');
  node.setAttribute('providername', 'Vimeo');
  node.setAttribute(
    'html',
    '<iframe src="' + embedly + '&amp;image=' + encodeURIComponent(image) + '"></iframe>'
  );
  node.attachShadow({ mode: 'open' });
  p.player.closest('shreddit-post').append(node);
  const c = await hoverController(p, { embedStart: 'play' });
  c.readPosters = async () => {
    throw Error('markup already supplies poster');
  };
  c.scan();
  await flush();
  assert.equal(node.shadowRoot.querySelector('[data-rt-pre-still]')?.src, image);
});

test('fallback poster lookups wait until a distant card approaches the viewport', async (t) => {
  const p = page(t),
    requests = [];
  const e = frameEmbed(p, 'https://www.redgifs.com/ifr/distant');
  let top = 12000;
  e.node.getBoundingClientRect = () => ({ width: 408, height: 300, top, bottom: top + 300 });
  const c = await hoverController(p, { embedStart: 'play' });
  c.readPosters = async (ids) => {
    requests.push(...ids);
    return {};
  };
  c.scan();
  await sleep(100);
  assert.deepEqual(requests, []);
  top = 1300;
  p.io.posters.cb([{ target: e.node, isIntersecting: true }]);
  await sleep(100);
  assert.deepEqual(requests, ['t3_test']);
});

test('feed preview selection preserves detail viewport ownership and teardown restores it', async (t) => {
  const p = page(t, { detail: true });
  let managed = 0,
    released = 0;
  p.player.addEventListener('rt-manage-media-viewport', (event) => {
    managed++;
    event.preventDefault();
  });
  p.player.addEventListener('rt-restore-media-viewport', () => released++);
  const c = await hoverController(p);
  assert.equal(managed, 1);
  c.pickInView();
  c.pickInView();
  assert.equal(released, 0);
  c.destroy();
  assert.equal(released, 1);
});

test('a direct embed that was already playing when it announced can pause and resume on its detail page', async (t) => {
  const p = page(t, { detail: true });
  const e = frameEmbed(p, 'https://www.redgifs.com/ifr/detail'),
    c = await hoverController(p),
    sent = [];
  e.frame.contentWindow.postMessage = (message) => sent.push(message.rtMedia);
  c.onFrameMessage({
    source: e.frame.contentWindow,
    origin: 'https://www.redgifs.com',
    data: { rtMedia: 'hello', playing: true, rendered: true }
  });
  sent.length = 0;
  p.io.cb([{ target: e.node, intersectionRatio: 0 }]);
  p.io.cb([{ target: e.node, intersectionRatio: 0.65 }]);
  assert.deepEqual(sent, ['pause', 'play']);
  c.onFrameMessage({
    source: e.frame.contentWindow,
    origin: 'https://www.redgifs.com',
    data: { rtMedia: 'pause' }
  });
  sent.length = 0;
  p.io.cb([{ target: e.node, intersectionRatio: 0 }]);
  p.io.cb([{ target: e.node, intersectionRatio: 1 }]);
  assert.deepEqual(sent, [], 'manual pause remains paused');
});

test('an offscreen feed iframe stays parked before a poster arrives and its first picture replaces the still', async (t) => {
  const p = page(t);
  const e = frameEmbed(p, 'https://player.vimeo.com/video/9'),
    still = 'https://preview.redd.it/embed.jpg';
  let top = 950;
  e.node.getBoundingClientRect = () => ({ top, bottom: top + 280, height: 280, width: 390 });
  e.node.setAttribute('poster', still);
  const c = await hoverController(p);
  c.scan();
  assert.equal(e.frame.getAttribute('src'), 'about:blank');
  top = 150;
  e.over();
  await waitForHover();
  assert.equal(e.frame.hasAttribute('data-rt-fit-preview'), false, 'no sizing style is applied');
  const image = () => e.node.shadowRoot.querySelector('[data-rt-pre-still]');
  assert.equal(image()?.src, still);
  assert.equal(
    image().style.objectFit,
    'cover',
    'the still fills the reserved container while the frame connects'
  );
  c.onFrameMessage({
    source: e.frame.contentWindow,
    origin: 'https://player.vimeo.com',
    data: { rtMedia: 'hello', playing: false, rendered: false }
  });
  assert.ok(image(), 'a handshake alone is too early');
  c.onFrameMessage({
    source: e.frame.contentWindow,
    origin: 'https://player.vimeo.com',
    data: { rtMedia: 'rendered' }
  });
  assert.equal(image(), null, 'the first frame replaces the still');
});

test('the sound tap does not reload a playing flag-only frame', async (t) => {
  const p = page(t),
    c = await controlled(p, { videoPreviewClick: 'sound' }, 'https://www.redgifs.com/ifr/example');
  c.over();
  await waitForHover();
  const original = c.frame.getAttribute('src');
  c.layer().click();
  assert.equal(c.frame.getAttribute('src'), original);
  assert.equal(c.layer(), null);
});

test('another player cannot pause an iframe held on its way into a detail post', async (t) => {
  const p = page(t),
    c = await controlled(p);
  c.node.addEventListener('rt-hold-feed-embed', (event) => event.preventDefault(), { once: true });
  c.over();
  await waitForHover();
  p.click(p.title);
  c.sent.length = 0;
  const other = p.d.createElement('video');
  p.d.body.append(other);
  c.controller.exclusive(other);
  assert.deepEqual(c.commands(), []);
});

test('autoplay does not replace a promoted visible embed while its controls are in use', async (t) => {
  const p = page(t);
  phone(p, true);
  const first = frameEmbed(p, 'https://player.vimeo.com/video/1');
  first.node.getBoundingClientRect = () => ({ top: 150, bottom: 360, height: 210, width: 390 });
  const c = await hoverController(p, {
    embedStartTouch: 'autoplay',
    videoPreviewClick: 'sound',
    videoStartTouch: 'play'
  });
  c.pickInView();
  first.layer().click();
  const card = p.d.createElement('shreddit-post');
  card.id = 't3_second';
  const second = frameEmbed(p, 'https://player.vimeo.com/video/2');
  card.append(second.node);
  p.d.body.append(card);
  second.node.getBoundingClientRect = () => ({ top: 370, bottom: 710, height: 340, width: 390 });
  c.scan();
  c.pickInView();
  assert.equal(second.layer(), null);
});

test('a direct embed remembers its time across a full navigation when the iframe cannot move', async (t) => {
  const p = page(t),
    c = await controlled(p, {}, 'https://www.redgifs.com/ifr/example'),
    origin = 'https://www.redgifs.com';
  const tell = (controller, frame, data) =>
    controller.onFrameMessage({ source: frame.contentWindow, origin, data });
  c.over();
  await waitForHover();
  tell(c.controller, c.frame, { rtMedia: 'hello', playing: true, rendered: true });
  tell(c.controller, c.frame, { rtMedia: 'progress', time: 7.25, muted: true });
  p.click(p.title);
  const saved = p.W.sessionStorage.getItem(embedKey);
  assert.ok(saved);
  const detail = page(t, { detail: true }),
    e = frameEmbed(detail, 'https://www.redgifs.com/ifr/example'),
    sent = [];
  detail.W.sessionStorage.setItem(embedKey, saved);
  const d = await hoverController(detail);
  e.frame.contentWindow.postMessage = (data) => sent.push(data);
  tell(d, e.frame, { rtMedia: 'hello', playing: false, rendered: true });
  assert.deepEqual(JSON.parse(JSON.stringify(sent.find((data) => data.rtMedia === 'resume'))), {
    rtMedia: 'resume',
    time: 7.25,
    muted: false
  });
  assert.equal(detail.W.sessionStorage.getItem(embedKey), null);
});
