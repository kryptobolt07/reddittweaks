const { withRuntime } = require('../helpers/runtime.cjs');
const { readStyleModule } = require('../helpers/css.cjs');
('use strict');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { installClock } = require('../helpers/clock.cjs');
const read = (f) => fs.readFileSync('extension/' + f, 'utf8');
const pause = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const POST =
  '<shreddit-post id="t3_abc" post-type="image" permalink="/r/pics/comments/abc/x/" post-title="T" content-href="https://i.redd.it/abcdefgh12345.jpg"><shreddit-post-overflow-menu post-id="t3_abc"><div slot="devvit-context-actions"></div></shreddit-post-overflow-menu><div slot="post-media-container"><div style="position:relative"><img src="https://preview.redd.it/some-title-v0-abcdefgh12345.jpg?width=640&s=x"></div></div></shreddit-post>';
const windows = [];
test.after(() => {
  // Open pretendToBeVisual windows keep their frame timers alive after the last test.
  for (const win of windows) win.close();
});
function setup(html = POST, { phone = false, clock: useClock = false } = {}) {
  const dom = new JSDOM(
      '<!doctype html><body><main><shreddit-feed>' + html + '</shreddit-feed></main></body>',
      { url: 'https://www.reddit.com/r/pics/', runScripts: 'outside-only', pretendToBeVisual: true }
    ),
    W = dom.window,
    D = W.document;
  windows.push(W);
  // Virtual time for the extension's timers (windows are closed in the file-level after hook).
  const clock = useClock ? installClock(null, W) : null;
  W.matchMedia = (q) => ({
    matches: phone && q.includes('767.98'),
    addEventListener() {},
    removeEventListener() {}
  });
  W.__rtVisualSearchTest = true;
  W.__rtReverseSearchTest = true;
  for (const f of [
    'post-model.js',
    'feed-filters.js',
    'video-overlay.js',
    'download-model.js',
    'visual-search-model.js',
    'visual-search.js',
    'search-icons.js',
    'reverse-sites.js',
    'reverse-search.js'
  ])
    W.eval(withRuntime(read(f)));
  const tabs = [],
    controller = new W.RTReverseSearch.ReverseSearchController({
      observe: false,
      openTab: (url) => tabs.push(url)
    });
  return {
    W,
    D,
    clock,
    R: W.RTReverseSearch,
    V: W.RTVisualSearch,
    controller,
    tabs,
    post: D.querySelector('shreddit-post'),
    menu: () => D.querySelector('[data-rt-ui="reverse-menu"]'),
    rows: () => [...D.querySelectorAll('[data-rt-ui="reverse-menu"] [role=menuitem]')]
  };
}
const row = (s, text) => s.rows().find((r) => r.textContent.includes(text));

test('a site gets the original picture’s address, never a signed preview of it when the original is known', () => {
  const { R } = setup();
  assert.equal(R.publicImage('https://i.redd.it/abc123.png?x=1'), 'https://i.redd.it/abc123.png');
  assert.equal(
    R.publicImage(
      'https://preview.redd.it/some-long-title-v0-abcdefgh12345.jpeg?width=640&amp;crop=smart&amp;s=sig'
    ),
    'https://i.redd.it/abcdefgh12345.jpeg'
  );
  assert.equal(
    R.publicImage('https://preview.redd.it/abcdefgh12345.png?s=x'),
    'https://i.redd.it/abcdefgh12345.png'
  );
  assert.equal(
    R.publicImage('https://external-preview.redd.it/AbC_x-1.png?format=png&s=x'),
    'https://external-preview.redd.it/AbC_x-1.png?format=png&s=x',
    'signed addresses elsewhere are kept whole'
  );
  for (const bad of [
    'http://i.redd.it/a.png',
    'https://u:p@i.redd.it/a.png',
    'https://i.redd.it:8443/a.png',
    'data:image/png;base64,x',
    'javascript:alert(1)',
    '',
    null
  ])
    assert.equal(R.publicImage(bad), '', String(bad));
});
test('every site is https, encodes the address and is chosen by its own setting', () => {
  const { R } = setup(),
    image = 'https://i.redd.it/a&b=c.png';
  for (const p of R.PROVIDERS) {
    const url = new URL(p.url(image));
    assert.equal(url.protocol, 'https:');
    assert.ok(
      [...url.searchParams.values()].some((v) => v === image || v === 'imgurl:' + image) ||
        (p.key === 'imgops' && url.pathname.endsWith('/i.redd.it/a&b=c.png')) ||
        (p.key === 'ascii2d' && decodeURIComponent(url.pathname).endsWith(image)),
      p.key
    );
  }
  assert.equal(R.PROVIDERS.length, 12);
  assert.deepEqual(
    [...R.providersFor({})].map((p) => p.key),
    ['google', 'bing', 'yandex', 'tineye']
  );
  assert.deepEqual(
    [...R.providersFor({ reverseGoogle: false, reverseTracemoe: true })].map((p) => p.key),
    ['bing', 'yandex', 'tineye', 'tracemoe']
  );
});
test('off: no lens, no menu row, and the lens of Visual search is told to carry on by itself', () => {
  const s = setup();
  s.controller.configure({});
  s.controller.syncLenses === undefined || assert.equal(s.controller.lens, false);
  assert.equal(s.controller.open(s.post, s.post), false);
  assert.equal(s.menu(), null);
  assert.equal(s.D.querySelector('[data-rt-ui="reverse-lens"]'), null);
  s.controller.configure({
    reverseImageSearch: true,
    reverseGoogle: false,
    reverseBing: false,
    reverseYandex: false,
    reverseTineye: false
  });
  assert.equal(s.controller.enabled, false, 'no site chosen');
});
test('the lens opens the list, a press on a site opens it in a new tab at once, and nothing is sent before', async () => {
  const s = setup(undefined, { clock: true });
  s.controller.configure({ reverseImageSearch: true });
  await s.clock.tickAsync(40);
  const lens = s.D.querySelector('[data-rt-ui="reverse-lens"]');
  assert.ok(lens);
  s.controller.syncLenses();
  assert.equal(s.D.querySelectorAll('[data-rt-ui="reverse-lens"]').length, 1);
  let opened = 0;
  s.post.addEventListener('click', () => opened++);
  lens.click();
  assert.deepEqual(
    s.rows().map((r) => r.textContent),
    ['Google Lens', 'Bing Visual Search', 'Yandex Images', 'TinEye']
  );
  assert.equal(s.tabs.length, 0);
  assert.equal(opened, 0);
  row(s, 'TinEye').click();
  assert.deepEqual(s.tabs, [
    'https://tineye.com/search?url=' + encodeURIComponent('https://i.redd.it/abcdefgh12345.jpg')
  ]);
  assert.equal(s.menu(), null);
  lens.click();
  lens.click();
  assert.equal(s.menu(), null, 'pressed again, it closes');
  lens.click();
  s.menu().dispatchEvent(new s.W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(s.menu(), null);
  lens.click();
  s.D.body.dispatchEvent(new s.W.Event('pointerdown', { bubbles: true }));
  assert.equal(s.menu(), null);
});
test('one lens: Visual search draws it when its own is on; turning this off takes ours away', async () => {
  const s = setup(undefined, { clock: true });
  s.controller.configure({ reverseImageSearch: true, visualSearch: true, visualSearchMediaButton: true });
  await s.clock.tickAsync(40);
  assert.equal(s.D.querySelector('[data-rt-ui="reverse-lens"]'), null);
  s.controller.configure({ reverseImageSearch: true });
  await s.clock.tickAsync(40);
  assert.ok(s.D.querySelector('[data-rt-ui="reverse-lens"]'));
  s.controller.configure({ reverseImageSearch: true, reverseEntry: 'menu' });
  assert.equal(s.D.querySelector('[data-rt-ui="reverse-lens"]'), null);
});
test('where the list opens from: the ⋯ menu, the lens, or both, and Visual search takes the other place back', async () => {
  const s = setup(undefined, { clock: true }),
    menu = s.post.querySelector('shreddit-post-overflow-menu'),
    press = () => s.controller.handleMenu({ type: 'pointerdown', composedPath: () => [menu] });
  const rowIn = () => Boolean(menu.querySelector('[data-rt-ui="reverse-menu-action"]'));
  s.controller.configure({ reverseImageSearch: true });
  await s.clock.tickAsync(40);
  press();
  assert.deepEqual(
    [
      rowIn(),
      Boolean(s.D.querySelector('[data-rt-ui="reverse-lens"]')),
      s.controller.inMenu,
      s.controller.onLens
    ],
    [true, true, true, true]
  );
  s.controller.configure({ reverseImageSearch: true, reverseEntry: 'lens' });
  await s.clock.tickAsync(40);
  press();
  assert.deepEqual(
    [
      rowIn(),
      Boolean(s.D.querySelector('[data-rt-ui="reverse-lens"]')),
      s.controller.inMenu,
      s.controller.onLens
    ],
    [false, true, false, true],
    'Visual search’s own ⋯ row may come back'
  );
  s.controller.configure({ reverseImageSearch: true, reverseEntry: 'menu' });
  await s.clock.tickAsync(40);
  press();
  assert.deepEqual(
    [
      rowIn(),
      Boolean(s.D.querySelector('[data-rt-ui="reverse-lens"]')),
      s.controller.inMenu,
      s.controller.onLens
    ],
    [true, false, true, false],
    'Visual search’s lens searches by itself'
  );
});
test('the ⋯ menu gets one row, for the post it belongs to, and none on blurred or text posts', async () => {
  const s = setup(
      POST +
        POST.replaceAll('abc"', 'xyz"')
          .replace('t3_abc', 't3_xyz')
          .replace('post-type="image"', 'post-type="text"')
    ),
    menu = s.post.querySelector('shreddit-post-overflow-menu');
  s.controller.configure({ reverseImageSearch: true });
  const press = (target) => s.controller.handleMenu({ type: 'pointerdown', composedPath: () => [target] });
  press(menu);
  press(menu);
  const item = menu.querySelectorAll('[data-rt-ui="reverse-menu-action"]');
  assert.equal(item.length, 1);
  item[0].querySelector('[role=menuitem]').click();
  await pause();
  assert.ok(s.menu());
  s.controller.close(false);
  item[0].dataset.rtReversePost = 't3_other';
  press(menu);
  assert.equal(
    menu.querySelector('[data-rt-ui="reverse-menu-action"]').dataset.rtReversePost,
    't3_abc',
    'a row left from another post is replaced'
  );
  const text = s.D.querySelectorAll('shreddit-post')[1].querySelector('shreddit-post-overflow-menu');
  press(text);
  assert.equal(text.querySelector('[data-rt-ui="reverse-menu-action"]'), null);
  s.controller.configure({});
  assert.equal(s.D.querySelector('[data-rt-ui="reverse-menu-action"]'), null);
});
// A player on a frame: jsdom has no media, so the video, the canvas and the second video are stand-ins.
function video(
  s,
  {
    time = 12.5,
    ready = 4,
    tainted = false,
    src = 'https://packaged-media.redd.it/v1/pb/m2-res_480p.mp4'
  } = {}
) {
  const player = s.D.createElement('shreddit-player'),
    v = s.D.createElement('video');
  player.attachShadow({ mode: 'open' }).append(v);
  player.setAttribute('poster', 'https://preview.redd.it/clipposter12.jpg?s=x');
  for (const [k, val] of Object.entries({
    readyState: ready,
    videoWidth: 1920,
    videoHeight: 1080,
    currentTime: time,
    currentSrc: src
  }))
    Object.defineProperty(v, k, { value: val, configurable: true });
  const box = s.post.querySelector('[slot=post-media-container]>div');
  box.replaceChildren(player);
  s.post.setAttribute('post-type', 'video');
  s.post.removeAttribute('content-href');
  const drawn = [];
  s.W.HTMLCanvasElement.prototype.getContext = () => ({
    drawImage: (source, x, y, w, h) => drawn.push([source, w, h])
  });
  s.W.HTMLCanvasElement.prototype.toDataURL = () => {
    if (tainted && drawn.at(-1)[0] === v) throw Error('tainted');
    return 'data:image/jpeg;base64,QUJD';
  };
  return { v, drawn };
}
test('a video that has played is searched with the frame it is on; before that, with its thumbnail', async () => {
  const s = setup(),
    { drawn } = video(s);
  const frame = await s.V.captureFrame(s.post);
  assert.deepEqual({ ...frame }, { url: 'data:image/jpeg;base64,QUJD', time: 12.5 });
  assert.deepEqual(drawn[0].slice(1), [960, 540], 'kept small');
  const media = s.V.withFrame(s.V.extractPostMedia(s.post), frame);
  assert.equal(media.part, 'f' + (12500).toString(36));
  assert.equal(media.fallbackImageUrl, frame.url);
  const fresh = setup();
  video(fresh, { time: 0 });
  assert.equal(await fresh.V.captureFrame(fresh.post), null);
  assert.equal(
    fresh.V.extractPostMedia(fresh.post).fallbackImageUrl,
    'https://preview.redd.it/clipposter12.jpg?s=x'
  );
});
test('a plain MP4 a canvas may not read is read through a second video at the same moment; failing that, the thumbnail', async () => {
  for (const [works, firefox] of [
    [true, false],
    [false, false],
    [true, true],
    [false, true]
  ]) {
    const s = setup(),
      { drawn } = video(s, { tainted: true }),
      made = [],
      create = s.D.createElement.bind(s.D);
    let bridged = null;
    if (firefox) {
      s.W.cloneInto = () => {};
      s.D.addEventListener('rt-load-frame-source', (event) => {
        bridged = event.target;
        assert.equal(bridged.parentNode, s.D.body);
        assert.equal(bridged.hidden, true);
        assert.equal(bridged.crossOrigin, 'anonymous');
        event.preventDefault();
        bridged.src = bridged.dataset.rtFrameSource;
      });
    }
    s.D.createElement = (tag, ...rest) => {
      const el = create(tag, ...rest);
      if (tag === 'video') {
        made.push(el);
        el.load = () => {};
        Object.defineProperty(el, 'videoWidth', { value: 1280 });
        Object.defineProperty(el, 'videoHeight', { value: 720 });
        Object.defineProperty(el, 'duration', { value: 60 });
        Object.defineProperty(el, 'src', {
          set(u) {
            el.from = u;
            setTimeout(() => {
              if (!works) {
                el.dispatchEvent(new s.W.Event('error'));
                return;
              }
              el.dispatchEvent(new s.W.Event('loadedmetadata'));
              el.dispatchEvent(new s.W.Event('seeked'));
            }, 0);
          }
        });
      }
      return el;
    };
    const frame = await s.V.captureFrame(s.post);
    assert.equal(made[0].crossOrigin, 'anonymous');
    assert.equal(made[0].from, 'https://packaged-media.redd.it/v1/pb/m2-res_480p.mp4');
    assert.equal(made[0].muted, true);
    assert.equal(bridged, firefox ? made[0] : null);
    assert.equal(made[0].isConnected, false, 'temporary player is removed after capture or failure');
    if (works) {
      assert.equal(made[0].currentTime, 12.5);
      assert.equal(frame.url, 'data:image/jpeg;base64,QUJD');
      assert.equal(drawn.at(-1)[0], made[0]);
    } else assert.equal(frame, null);
  }
});
test('the list on a playing video: this frame or the thumbnail, the frame as it was when the list opened', async () => {
  const s = setup(),
    { v } = video(s),
    searched = [];
  s.W.RTVisualSearchInstance = { enabled: true, searchFromPost: (m) => searched.push(m) };
  s.controller.configure({ reverseImageSearch: true, visualSearch: true });
  s.controller.open(s.post, s.post);
  const two = s.rows().slice(0, 2);
  assert.deepEqual(
    two.map((r) => r.textContent),
    ['Visual search', 'Thumbnail']
  );
  assert.deepEqual(
    two.map((r) => r.getAttribute('aria-label')),
    ['Visual search: this frame', 'Visual search: thumbnail']
  );
  assert.deepEqual(
    two.map((r) => r.querySelector('svg').dataset.rtIcon),
    ['lens-frame', 'lens']
  );
  assert.equal(s.menu().querySelector('.rt-reverse-note'), null, 'no note in the list: the popup explains');
  assert.doesNotMatch(s.menu().textContent, /Art and manga|get the thumbnail/);
  Object.defineProperty(v, 'currentTime', { value: 20, configurable: true });
  two[0].click();
  await pause();
  assert.equal(searched[0].part, 'f' + (12500).toString(36));
  s.controller.open(s.post, s.post);
  s.rows()[1].click();
  assert.equal(searched[1].part, undefined);
  assert.match(searched[1].fallbackImageUrl, /clipposter12/);
  s.controller.open(s.post, s.post);
  row(s, 'Google').click();
  assert.equal(
    s.tabs[0],
    'https://lens.google.com/uploadbyurl?url=' + encodeURIComponent('https://i.redd.it/clipposter12.jpg')
  );
});
test('phones: the list is a sheet', () => {
  const s = setup(POST, { phone: true }),
    sheets = [];
  s.W.eval('globalThis.RTReverseSearch=undefined');
  s.W.RTFeedSheet = {
    open: (o) => {
      const rows = [];
      o.build(s.D.createElement('div'), { row: (r) => rows.push(r) });
      sheets.push({ title: o.title, rows });
    }
  };
  s.W.eval(read('reverse-search.js'));
  const tabs = [],
    c = new s.W.RTReverseSearch.ReverseSearchController({ observe: false, openTab: (u) => tabs.push(u) });
  c.configure({ reverseImageSearch: true });
  c.open(s.post, s.post);
  assert.deepEqual(
    sheets[0].rows.map((r) => r.label),
    ['Google Lens', 'Bing Visual Search', 'Yandex Images', 'TinEye']
  );
  sheets[0].rows[2].onSelect();
  assert.match(tabs[0], /^https:\/\/yandex\.com\//);
  assert.equal(s.D.querySelector('[data-rt-ui="reverse-menu"]'), null);
});
test('each site has its own icon, kept in the extension, a setting and a switch; none is asked for anything to show the list', () => {
  const s = setup(),
    html = read('popup.html');
  s.controller.configure({
    reverseImageSearch: true,
    ...Object.fromEntries(s.R.PROVIDERS.map((p) => [p.setting, true]))
  });
  s.controller.open(s.post, s.post);
  assert.deepEqual(
    s.rows().map((r) => r.querySelector('.rt-inline-menu-label').textContent),
    [...s.R.PROVIDERS].map((p) => p.name)
  );
  for (const img of s.menu().querySelectorAll('img')) {
    assert.match(img.src, /^data:image\/png;base64,/);
    assert.equal(img.alt, '');
  }
  assert.equal(s.menu().querySelectorAll('img').length, 12);
  assert.equal(new Set([...s.menu().querySelectorAll('img')].map((i) => i.src)).size, 12);
  const M = s.W.RTPostModel.normalizeSettings({});
  for (const p of s.R.PROVIDERS) {
    assert.equal(M[p.setting], p.on, p.key);
    assert.match(
      html,
      new RegExp('data-site="' + p.key + '"[\\s\\S]{0,400}data-setting="' + p.setting + '"')
    );
    assert.ok(s.W.RTSearchIcons[p.key].length < 6000);
  }
});
test('a post without Reddit’s slot for other apps’ actions still gets the row, and choosing it closes Reddit’s menu', async () => {
  const s = setup(
      POST.replace('<div slot="devvit-context-actions"></div>', '<button aria-expanded="true"></button>')
    ),
    menu = s.post.querySelector('shreddit-post-overflow-menu'),
    button = menu.querySelector('button');
  let closed = 0;
  button.addEventListener('click', () => {
    closed++;
    button.setAttribute('aria-expanded', 'false');
  });
  s.controller.configure({ reverseImageSearch: true });
  s.controller.handleMenu({ type: 'pointerdown', composedPath: () => [menu] });
  const row = menu.querySelector(
    '[slot="devvit-context-actions"] [data-rt-ui="reverse-menu-action"] [role=menuitem]'
  );
  assert.ok(row);
  row.click();
  await pause();
  assert.equal(closed, 1);
  assert.ok(s.menu());
  s.controller.close(false);
});
test('Copy frame: offered unless off, and sites open at once with the thumbnail', async () => {
  const run = async (mode, { still = false, visual = true, uploads = true } = {}) => {
    const s = setup(undefined, { clock: true }),
      order = [];
    if (!still) video(s);
    let inClick = false;
    s.W.ClipboardItem = class {
      constructor(items) {
        this.items = items;
      }
    };
    Object.defineProperty(s.W.navigator, 'clipboard', {
      configurable: true,
      value: {
        write: async ([item]) => {
          assert.ok(inClick, 'starts the write before the gesture ends');
          const png = await item.items['image/png'];
          assert.equal(png.type, 'image/png');
          order.push('copied');
        }
      }
    });
    s.W.Image = class {
      set src(u) {
        this.naturalWidth = 4;
        this.naturalHeight = 3;
        setTimeout(() => this.onload?.(), 0);
      }
    };
    s.W.HTMLCanvasElement.prototype.toBlob = function (done) {
      done(new s.W.Blob(['x'], { type: 'image/png' }));
    };
    s.W.RTVisualSearchInstance = { enabled: visual, searchFromPost() {} };
    const send = async (m) => {
      order.push(m.action + (m.site ? ' ' + m.site : '') + (m.image ? ' ' + new URL(m.image).hostname : ''));
      if (m.action === 'upload-image')
        return uploads ? { ok: true, hash: 'h', uuid: '', hasEmbedding: false } : { ok: false };
      if (m.action === 'check-image-query') return { ok: true, uuid: 'Abcdefgh12345678' };
      if (m.action === 'upload-address')
        return {
          ok: true,
          url: 'https://ai-scroller-user-uploads.s3.us-west-2.amazonaws.com/Abcdefgh12345678.webp?X-Amz-Expires=300'
        };
      return { ok: true };
    };
    const c = new s.W.RTReverseSearch.ReverseSearchController({
      observe: false,
      send,
      openTab: (u) => order.push('opened ' + new URL(u).hostname)
    });
    c.configure({ reverseImageSearch: true, ...(mode ? { reverseCopyFrame: mode } : {}) });
    const toast = () => s.D.querySelector('[data-rt-ui="reverse-toast"]')?.textContent || '';
    const press = async (text) => {
      c.open(s.post, s.post);
      const r = row(s, text);
      if (!r) return null;
      inClick = true;
      r.click();
      inClick = false;
      await pause(); // the test's own Image/Blob mocks resolve on Node's real timers
      await s.clock.tickAsync(1400);
      return { order: order.splice(0), toast: toast() };
    };
    return { site: await press('TinEye'), copy: await press('Copy frame') };
  };
  for (const mode of [undefined, 'manual']) {
    const r = await run(mode);
    assert.deepEqual(r.site, { order: ['opened tineye.com'], toast: '' });
    assert.deepEqual(r.copy, { order: ['copied'], toast: 'Frame copied.' });
  }
  const auto = await run('auto');
  assert.deepEqual(
    auto.site.order,
    ['opened tineye.com'],
    'an old Automatic setting reads as On: nothing is uploaded, the site opens at once'
  );
  assert.deepEqual(auto.copy.order, ['copied']);
  const off = await run('off');
  assert.deepEqual(off.site.order, ['opened tineye.com']);
  assert.equal(off.copy, null);
  const image = await run('manual', { still: true });
  assert.deepEqual(image.site.order, ['opened tineye.com'], 'a picture has its own address');
  assert.equal(image.copy, null);
});
test('the worker opens only listed sites, at https addresses', () => {
  const { R, W } = setup(),
    S = W.RTReverseSites;
  assert.equal(
    S.siteUrl('tineye', 'https://ai-scroller-user-uploads.s3.us-west-2.amazonaws.com/a.webp?X=1&Y=2'),
    'https://tineye.com/search?url=' +
      encodeURIComponent('https://ai-scroller-user-uploads.s3.us-west-2.amazonaws.com/a.webp?X=1&Y=2')
  );
  for (const [k, u] of [
    ['evil', 'https://i.redd.it/a.png'],
    ['tineye', 'http://i.redd.it/a.png'],
    ['tineye', 'javascript:alert(1)'],
    ['tineye', '']
  ])
    assert.equal(S.siteUrl(k, u), '', k + ' ' + u);
  assert.equal(R.PROVIDERS, S.PROVIDERS);
});
test('an embedded player answers with its frame only through the extension’s own script, and only one that answers is asked', async () => {
  const s = setup(
    POST.replace('post-type="image"', 'post-type="link"')
      .replace(/ content-href="[^"]*"/, '')
      .replace(
        '<img src="https://preview.redd.it/some-title-v0-abcdefgh12345.jpg?width=640&s=x">',
        '<shreddit-embed><iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe></shreddit-embed>'
      )
  );
  s.W.RTEmbedHosts = { playerOrigin: (u) => (/youtube\.com/.test(u) ? 'https://www.youtube.com' : '') };
  const frame = s.D.querySelector('iframe'),
    posted = [];
  assert.equal(s.V.embedFrame(s.post), null, 'a player without the script is not asked');
  frame.dataset.rtDirect = 'true';
  Object.defineProperty(frame, 'contentWindow', {
    value: {
      postMessage: (data, origin) => {
        posted.push([data.rtMedia, origin]);
        setTimeout(() => {
          for (const [source, origin2, url] of [
            [{}, 'https://www.youtube.com', 'data:image/jpeg;base64,BAD'],
            [frame.contentWindow, 'https://evil.example', 'data:image/jpeg;base64,BAD'],
            [frame.contentWindow, 'https://www.youtube.com', 'data:image/jpeg;base64,QUJD']
          ])
            s.W.dispatchEvent(
              new s.W.MessageEvent('message', {
                data: { rtMedia: 'frame-data', id: data.id, url, time: 7.5 },
                origin: origin2,
                source
              })
            );
        }, 0);
      }
    }
  });
  const got = await s.V.captureFrame(s.post);
  assert.deepEqual(posted, [['frame', 'https://www.youtube.com']]);
  assert.deepEqual(
    { ...got },
    { url: 'data:image/jpeg;base64,QUJD', time: 7.5 },
    'only from that player, at its address'
  );
  s.W.ClipboardItem = class {};
  Object.defineProperty(s.W.navigator, 'clipboard', { configurable: true, value: { write: async () => {} } });
  s.controller.configure({ reverseImageSearch: true });
  s.controller.open(s.post, s.post);
  assert.ok(row(s, 'Copy frame'), 'its list offers the frame');
});
test('opened from Reddit’s menu, the list stands where that menu was, and ⋯ pressed again only closes it', async () => {
  const s = setup(),
    menu = s.post.querySelector('shreddit-post-overflow-menu');
  s.W.eval(read('post-menu-dom.js'));
  const root = menu.attachShadow({ mode: 'open' });
  root.innerHTML = '<faceplate-menu></faceplate-menu>';
  root.firstChild.getBoundingClientRect = () => ({
    left: 500,
    top: 120,
    right: 760,
    bottom: 480,
    width: 260,
    height: 360
  });
  s.controller.configure({ reverseImageSearch: true });
  s.controller.open(s.post, menu, { at: s.W.RTPostMenuDOM.panelRect(menu) });
  const list = s.menu();
  assert.equal(list.style.top, '120px');
  assert.equal(
    parseFloat(list.style.left) + (list.offsetWidth || 240),
    760,
    'right edge on the menu’s right edge'
  );
  let reddit = 0;
  for (const type of ['mousedown', 'click']) menu.addEventListener(type, () => reddit++);
  const at = (type) => {
    const e = new s.W.MouseEvent(type, { bubbles: true, cancelable: true, composed: true });
    menu.dispatchEvent(e);
    return e;
  };
  at('pointerdown');
  assert.equal(s.menu(), null, 'closed');
  at('mousedown');
  at('click');
  assert.equal(reddit, 0, 'Reddit never saw the press');
});
test('the list grows from where Reddit’s menu met ⋯, the way that menu opened', () => {
  const s = setup(),
    M = (s.W.eval(read('post-menu-dom.js')), s.W.RTPostMenuDOM),
    el = s.D.createElement('div');
  s.W.innerWidth = 1200;
  s.W.innerHeight = 800;
  const place = (panel, button) => {
    M.placeAt(el, { ...panel, button }, 200, 150);
    return [parseFloat(el.style.left), parseFloat(el.style.top)];
  };
  // Below the button, its right edge on the button's: the list hangs from the same top and right.
  assert.deepEqual(
    place({ left: 500, top: 140, right: 760, bottom: 500 }, { left: 728, top: 100, right: 760, bottom: 132 }),
    [560, 140]
  );
  // Above the button (no room below): the list stands on the same bottom edge and grows up.
  assert.deepEqual(
    place({ left: 500, top: 240, right: 760, bottom: 600 }, { left: 728, top: 608, right: 760, bottom: 640 }),
    [560, 450]
  );
  // Opened to the right of a button near the left edge: its left edge.
  assert.deepEqual(
    place({ left: 40, top: 140, right: 300, bottom: 500 }, { left: 40, top: 100, right: 72, bottom: 132 }),
    [40, 140]
  );
});
test('a search from a video holds it on that frame, and Back puts it there again, paused or playing', async () => {
  const s = setup(),
    { v } = video(s);
  let paused = false;
  Object.defineProperty(v, 'paused', { get: () => paused, configurable: true });
  v.pause = () => {
    paused = true;
  };
  v.play = () => {
    paused = false;
    return Promise.resolve();
  };
  s.controller.configure({ reverseImageSearch: true });
  s.controller.open(s.post, s.post);
  assert.equal(paused, true, 'the list holds the frame it is for');
  s.controller.close(false);
  const vs = new s.V.VisualSearchController({ observe: false, readSettings: async () => null });
  await vs.ready;
  vs.enabled = true;
  vs.navigateUrl = () => {};
  vs.searchFromPost(
    s.V.withFrame(
      { ...s.V.extractPostMedia(s.post), subreddit: 'pics' },
      { url: 'data:image/jpeg;base64,QUJD', time: 12.5 }
    )
  );
  const saved = JSON.parse(s.W.sessionStorage.getItem('rt-visual-return-player-v1'));
  assert.deepEqual(
    { url: saved.url, postId: saved.postId, time: saved.time, paused: saved.paused },
    { url: '/r/pics/', postId: 'abc', time: 12.5, paused: true }
  );
  // Back: Reddit draws the player again from the start, and starts it.
  const fresh = video(s, { time: 0 }).v;
  let at = 0,
    playing = true;
  Object.defineProperty(fresh, 'currentTime', {
    get: () => at,
    set: (t) => {
      at = t;
    },
    configurable: true
  });
  Object.defineProperty(fresh, 'paused', { get: () => !playing, configurable: true });
  fresh.pause = () => {
    playing = false;
  };
  fresh.play = () => {
    playing = true;
    fresh.dispatchEvent(new s.W.Event('play'));
    return Promise.resolve();
  };
  vs.restorePlayer();
  assert.equal(at, 12.5);
  assert.equal(playing, false, 'paused where it was');
  fresh.play();
  assert.equal(playing, false, 'Reddit’s own start is undone for a moment');
  assert.equal(s.W.sessionStorage.getItem('rt-visual-return-player-v1'), null, 'used once');
  // Another page, or a search from somewhere else, restores nothing.
  s.W.sessionStorage.setItem(
    'rt-visual-return-player-v1',
    JSON.stringify({ ...saved, url: '/r/other/', at: Date.now() })
  );
  at = 0;
  vs.restorePlayer();
  assert.equal(at, 0);
  vs.destroy?.();
});

test('RTVideoControlInstance hold/release/restore contract: menu hold, Thumbnail & frame search, retry until engaged', async () => {
  const s = setup(undefined, { clock: true }),
    calls = [];
  video(s, { time: 14.2 });
  let restoreReady = false;
  s.W.RTVideoControlInstance = {
    active: true,
    snapshotPostMedia: (p) => ({ kind: 'native', played: true, time: 14.2, paused: false, muted: false }),
    holdPostMedia: (p, opts) => {
      calls.push(['hold', p.id, Boolean(opts?.keepMenuOpen)]);
      return { kind: 'native', played: true, time: 14.2, paused: false, wasPlaying: true, muted: false };
    },
    releasePostMediaHold: (p) => {
      calls.push(['release', p.id]);
    },
    restorePostMedia: (p, saved) => {
      calls.push(['restore', p.id, saved.time, saved.paused, saved.wasPlaying, saved.muted]);
      return restoreReady;
    }
  };
  const vs = new s.V.VisualSearchController({ observe: false, readSettings: async () => null });
  await vs.ready;
  vs.enabled = true;
  vs.navigateUrl = () => {};
  s.W.RTVisualSearchInstance = vs;
  s.controller.configure({ reverseImageSearch: true, visualSearch: true });

  // Open & cancel with Escape -> hold with keepMenuOpen, then release once.
  s.controller.open(s.post, s.post);
  assert.deepEqual(calls, [['hold', 't3_abc', true]]);
  s.menu().dispatchEvent(new s.W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.deepEqual(calls, [
    ['hold', 't3_abc', true],
    ['release', 't3_abc']
  ]);

  // Open & choose Thumbnail -> still preserves timeline & pre-pause metadata in PLAYER_KEY.
  calls.length = 0;
  s.controller.open(s.post, s.post);
  row(s, 'Thumbnail').click();
  assert.deepEqual(calls, [
    ['hold', 't3_abc', true],
    ['release', 't3_abc']
  ]);
  const saved = JSON.parse(s.W.sessionStorage.getItem('rt-visual-return-player-v1'));
  assert.deepEqual(
    {
      url: saved.url,
      postId: saved.postId,
      kind: saved.kind,
      time: saved.time,
      wasPlaying: saved.wasPlaying,
      paused: saved.paused,
      muted: saved.muted
    },
    {
      url: '/r/pics/',
      postId: 'abc',
      kind: 'native',
      time: 14.2,
      wasPlaying: true,
      paused: true,
      muted: false
    }
  );

  // Back: restorePostMedia returns false first -> PLAYER_KEY is NOT consumed yet; next poll returns true -> consumed.
  calls.length = 0;
  vs.restorePlayer();
  assert.equal(calls.length, 1);
  assert.ok(
    s.W.sessionStorage.getItem('rt-visual-return-player-v1'),
    'PLAYER_KEY kept until restore engages'
  );
  restoreReady = true;
  await s.clock.tickAsync(150);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], ['restore', 't3_abc', 14.2, true, true, false]);
  assert.equal(
    s.W.sessionStorage.getItem('rt-visual-return-player-v1'),
    null,
    'PLAYER_KEY consumed once engaged'
  );
  vs.destroy();
});

test('non-direct YouTube, Vimeo shadow iframe, unplayed direct embed, and tainted-canvas embed frame preservation', async () => {
  // 1. Non-direct YouTube: pauses via rt-embed-pause, preserves time without broken Copy frame/Thumbnail rows, restores via rt-embed-restore.
  const ytHtml = POST.replace('post-type="image"', 'post-type="link"')
    .replace(/ content-href="[^"]*"/, '')
    .replace(
      '<img src="https://preview.redd.it/some-title-v0-abcdefgh12345.jpg?width=640&s=x">',
      '<shreddit-embed providername="YouTube" html="&lt;iframe src=&quot;https://www.youtube.com/embed/abcdefghijk&quot;&gt;&lt;/iframe&gt;"></shreddit-embed>'
    );
  const yt = setup(ytHtml),
    embed = yt.D.querySelector('shreddit-embed'),
    events = [];
  embed.addEventListener('rt-embed-snapshot', () => {
    embed.dataset.rtEmbedState = 'playing';
    embed.dataset.rtEmbedTime = '21.5';
    embed.dataset.rtEmbedMuted = 'false';
  });
  embed.addEventListener('rt-embed-pause', (e) => {
    e.preventDefault();
    events.push('pause');
  });
  embed.addEventListener('rt-embed-restore', (e) => {
    e.preventDefault();
    events.push(['restore', embed.dataset.rtStart, embed.dataset.rtPaused, embed.dataset.rtMuted]);
  });
  yt.W.ClipboardItem = class {};
  Object.defineProperty(yt.W.navigator, 'clipboard', {
    configurable: true,
    value: { write: async () => {} }
  });
  const vsYt = new yt.V.VisualSearchController({ observe: false, readSettings: async () => null });
  await vsYt.ready;
  vsYt.enabled = true;
  vsYt.navigateUrl = () => {};
  yt.W.RTVisualSearchInstance = vsYt;
  yt.controller.configure({ reverseImageSearch: true, visualSearch: true });
  yt.controller.open(yt.post, yt.post);
  assert.deepEqual(events, ['pause']);
  assert.equal(yt.menu().getAttribute('aria-label'), 'Search this video');
  assert.equal(
    row(yt, 'Thumbnail'),
    undefined,
    'no broken frame/thumbnail split without direct pixel capture'
  );
  assert.equal(row(yt, 'Copy frame'), undefined);
  row(yt, 'Visual search').click();
  const ytSaved = JSON.parse(yt.W.sessionStorage.getItem('rt-visual-return-player-v1'));
  assert.deepEqual(
    {
      kind: ytSaved.kind,
      time: ytSaved.time,
      wasPlaying: ytSaved.wasPlaying,
      paused: ytSaved.paused,
      muted: ytSaved.muted
    },
    { kind: 'youtube', time: 21.5, wasPlaying: true, paused: true, muted: false }
  );
  vsYt.restorePlayer();
  assert.deepEqual(events, ['pause', ['restore', '21.5', 'true', 'false']]);
  assert.equal(yt.W.sessionStorage.getItem('rt-visual-return-player-v1'), null);
  vsYt.destroy();

  // 2. Vimeo inside embed.shadowRoot -> lite-vimeo.shadowRoot -> iframe, skipping parked iframes.
  const vim = setup(
    POST.replace('post-type="image"', 'post-type="link"')
      .replace(/ content-href="[^"]*"/, '')
      .replace(
        '<img src="https://preview.redd.it/some-title-v0-abcdefgh12345.jpg?width=640&s=x">',
        '<shreddit-embed providername="Vimeo"></shreddit-embed>'
      )
  );
  vim.W.RTEmbedHosts = { playerOrigin: (u) => (/vimeo\.com/.test(u) ? 'https://player.vimeo.com' : '') };
  const vEmbed = vim.D.querySelector('shreddit-embed'),
    lite = vim.D.createElement('lite-vimeo'),
    ifr = vim.D.createElement('iframe');
  ifr.src = 'https://player.vimeo.com/video/123456';
  ifr.dataset.rtDirect = 'true';
  Object.defineProperty(ifr, 'contentWindow', { value: { postMessage() {} }, configurable: true });
  lite.attachShadow({ mode: 'open' }).append(ifr);
  vEmbed.attachShadow({ mode: 'open' }).append(lite);
  assert.equal(vim.V.embedFrame(vim.post)?.frame, ifr, 'finds iframe inside lite-vimeo shadowRoot');
  ifr.dataset.rtParked = '1';
  assert.equal(vim.V.embedFrame(vim.post), null, 'skips parked iframe');

  // 3. Unplayed frame-0 direct embed with RTVideoControlInstance does NOT show Copy frame / Thumbnail.
  ifr.dataset.rtParked = '0';
  vim.W.RTVideoControlInstance = {
    active: true,
    snapshotPostMedia: () => ({ kind: 'embed', played: false, time: 0, paused: true, muted: true }),
    holdPostMedia: () => null
  };
  vim.W.ClipboardItem = class {};
  Object.defineProperty(vim.W.navigator, 'clipboard', {
    configurable: true,
    value: { write: async () => {} }
  });
  vim.W.RTVisualSearchInstance = { enabled: true, searchFromPost() {} };
  vim.controller.configure({ reverseImageSearch: true, visualSearch: true });
  vim.controller.open(vim.post, vim.post);
  assert.equal(vim.menu().getAttribute('aria-label'), 'Search this image');
  assert.equal(row(vim, 'Thumbnail'), undefined);
  assert.equal(row(vim, 'Copy frame'), undefined);
  vim.controller.close(false);

  // 4. Tainted-canvas direct embed returns {url:'', time:7.5}: warns & uses thumbnail for search, STILL saves time:7.5.
  const tEmbed = setup(
    POST.replace('post-type="image"', 'post-type="link"')
      .replace(/ content-href="[^"]*"/, '')
      .replace(
        '<img src="https://preview.redd.it/some-title-v0-abcdefgh12345.jpg?width=640&s=x">',
        '<shreddit-embed providername="Streamable"><iframe src="https://streamable.com/e/abcd"></iframe></shreddit-embed>'
      ),
    { clock: true }
  );
  tEmbed.W.RTEmbedHosts = {
    playerOrigin: (u) => (/streamable\.com/.test(u) ? 'https://streamable.com' : '')
  };
  const tf = tEmbed.D.querySelector('iframe');
  tf.dataset.rtDirect = 'true';
  Object.defineProperty(tf, 'contentWindow', {
    value: {
      postMessage: (data) => {
        if (data.rtMedia === 'frame')
          setTimeout(
            () =>
              tEmbed.W.dispatchEvent(
                new tEmbed.W.MessageEvent('message', {
                  data: { rtMedia: 'frame-data', id: data.id, url: '', time: 7.5, muted: false },
                  origin: 'https://streamable.com',
                  source: tf.contentWindow
                })
              ),
            0
          );
      }
    }
  });
  const vsT = new tEmbed.V.VisualSearchController({ observe: false, readSettings: async () => null });
  await vsT.ready;
  vsT.enabled = true;
  vsT.navigateUrl = () => {};
  tEmbed.W.RTVisualSearchInstance = vsT;
  tEmbed.controller.configure({ reverseImageSearch: true, visualSearch: true });
  tEmbed.controller.open(tEmbed.post, tEmbed.post);
  row(tEmbed, 'Visual search').click();
  await tEmbed.clock.tickAsync(40);
  assert.match(
    tEmbed.D.querySelector('[data-rt-ui="reverse-toast"]')?.textContent || '',
    /thumbnail is searched/
  );
  const tSaved = JSON.parse(tEmbed.W.sessionStorage.getItem('rt-visual-return-player-v1'));
  assert.deepEqual(
    { time: tSaved.time, muted: tSaved.muted, paused: tSaved.paused },
    { time: 7.5, muted: false, paused: true }
  );
  const tSeed = JSON.parse(tEmbed.W.sessionStorage.getItem('rt-visual-seed:pics/abc'));
  assert.equal(tSeed.part, undefined, 'thumbnail fallback does not set frame part');
  vsT.destroy();
});

test('live reverseEntry and reverseImageSearch toggling syncs Visual search ⋯ menu immediately even when visual-search runs first', async () => {
  const html =
    POST + '<div id="post-overflow-menu-bottom-sheet"><div slot="devvit-context-actions"></div></div>';
  const dom = new JSDOM(
    '<!doctype html><body><main><shreddit-feed>' + html + '</shreddit-feed></main></body>',
    { url: 'https://www.reddit.com/r/pics/', runScripts: 'outside-only', pretendToBeVisual: true }
  );
  const W = dom.window,
    D = W.document;
  W.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  let onSettings = null;
  W.RTCore = {
    settings: {
      subscribe: (fn) => {
        onSettings = fn;
      }
    },
    observer: { subscribe() {} }
  };
  W.__rtVisualSearchTest = true;
  for (const f of [
    'post-model.js',
    'post-menu-dom.js',
    'feed-filters.js',
    'video-overlay.js',
    'download-model.js',
    'visual-search-model.js',
    'visual-search.js',
    'search-icons.js',
    'reverse-sites.js',
    'reverse-search.js'
  ])
    W.eval(withRuntime(read(f)));
  const vs = new W.RTVisualSearch.VisualSearchController({
    observe: false,
    readSettings: async () => ({ visualSearch: true, visualSearchPostMenu: true, reverseImageSearch: false })
  });
  W.RTVisualSearchInstance = vs;
  await vs.ready;
  const menu = D.querySelector('shreddit-post-overflow-menu');
  const applyBoth = (settings) => {
    vs.applySettings(settings);
    onSettings(settings);
  }; // Manifest order: visual-search before reverse-search!

  // Initially reverse off: Visual Search owns ⋯ row.
  applyBoth({ visualSearch: true, visualSearchPostMenu: true, reverseImageSearch: false });
  assert.equal(menu.querySelectorAll('[data-rt-visual-menu="item"]').length, 1);

  // Turn reverse on (default both): Visual Search's ⋯ row disappears immediately (no duplicates).
  applyBoth({
    visualSearch: true,
    visualSearchPostMenu: true,
    reverseImageSearch: true,
    reverseEntry: 'both'
  });
  assert.equal(menu.querySelectorAll('[data-rt-visual-menu="item"]').length, 0);
  assert.equal(W.RTReverseSearch.active(), true);

  // Switch to lens only: Visual Search's ⋯ row comes back immediately.
  applyBoth({
    visualSearch: true,
    visualSearchPostMenu: true,
    reverseImageSearch: true,
    reverseEntry: 'lens'
  });
  assert.equal(menu.querySelectorAll('[data-rt-visual-menu="item"]').length, 1);
  assert.equal(W.RTReverseSearch.active(), false);

  // Switch to menu only: Visual Search's ⋯ row removed from inline menu AND mobile sheet.
  const sheetSlot = D.querySelector('#post-overflow-menu-bottom-sheet [slot="devvit-context-actions"]');
  const stray = D.createElement('li');
  stray.dataset.rtVisualMenu = 'item';
  sheetSlot.append(stray);
  applyBoth({
    visualSearch: true,
    visualSearchPostMenu: true,
    reverseImageSearch: true,
    reverseEntry: 'menu'
  });
  assert.equal(menu.querySelectorAll('[data-rt-visual-menu="item"]').length, 0);
  assert.equal(D.querySelectorAll('#post-overflow-menu-bottom-sheet [data-rt-visual-menu="item"]').length, 0);

  // Disable all providers while reverseImageSearch stays true: Visual Search reclaims ⋯ row.
  applyBoth({
    visualSearch: true,
    visualSearchPostMenu: true,
    reverseImageSearch: true,
    reverseEntry: 'both',
    reverseGoogle: false,
    reverseBing: false,
    reverseYandex: false,
    reverseTineye: false
  });
  assert.equal(menu.querySelectorAll('[data-rt-visual-menu="item"]').length, 1);
  vs.destroy();
});

test('phone RTFeedSheet releases hold on close, closes on disable and route change, and static box gets lens host + touch-action CSS', async () => {
  const staticPost = POST.replace('style="position:relative"', 'style="position:static"');
  const s = setup(staticPost, { phone: true, clock: true }),
    calls = [];
  s.W.eval('globalThis.RTReverseSearch=undefined');
  s.W.eval(read('feed-sheet.js'));
  s.W.eval(read('reverse-search.js'));
  s.W.RTVideoControlInstance = {
    active: true,
    snapshotPostMedia: () => ({ kind: 'native', played: true, time: 5, paused: false, muted: true }),
    holdPostMedia: (p, o) => {
      calls.push(['hold', Boolean(o?.keepMenuOpen)]);
      return { kind: 'native', played: true, time: 5, paused: false, wasPlaying: true, muted: true };
    },
    releasePostMediaHold: () => {
      calls.push(['release']);
    }
  };
  const c = new s.W.RTReverseSearch.ReverseSearchController({ observe: false });
  c.configure({ reverseImageSearch: true });
  await s.clock.tickAsync(40);
  const box = s.post.querySelector('[slot="post-media-container"] > div');
  assert.ok(box.hasAttribute('data-rt-lens-host'), 'static container gets lens host attribute');
  assert.ok(s.D.querySelector('[data-rt-ui="reverse-lens"]'));

  // Open real phone sheet -> disable reverse search -> sheet closes and releases hold.
  c.open(s.post, s.post);
  assert.ok(s.W.RTFeedSheet.isOpen());
  c.configure({ reverseImageSearch: false });
  assert.equal(s.W.RTFeedSheet.isOpen(), false);
  assert.equal(box.hasAttribute('data-rt-lens-host'), false, 'host attribute cleaned up when lens removed');
  assert.deepEqual(calls, [['hold', true], ['release']]);

  // Open again -> route change closes sheet and releases hold.
  calls.length = 0;
  c.configure({ reverseImageSearch: true });
  c.open(s.post, s.post);
  assert.ok(s.W.RTFeedSheet.isOpen());
  s.W.dispatchEvent(new s.W.PopStateEvent('popstate'));
  assert.equal(s.W.RTFeedSheet.isOpen(), false);
  assert.deepEqual(calls, [['hold', true], ['release']]);

  // Verify CSS covers both visual-media-lens and reverse-lens with touch-action: manipulation and lens host positioning.
  const css = readStyleModule('extension/visual-search-styles.js', 'RTVisualSearchStyles');
  assert.match(css, /\[data-rt-lens-host\]\s*\{\s*position:\s*relative;/);
  assert.match(css, /\.rt-vs-media-lens\s*\{\s*touch-action:\s*manipulation;/);
});

test('passive RTVideoControlInstance (active: false) is still delegated to, and no-vc fallbacks freeze cleanly and release feed preview mute', async () => {
  // 1. Passive RTVideoControlInstance (default settings: active === false): snapshot, hold, and restore still delegate to vc!
  const s = setup(
    POST.replace('post-type="image"', 'post-type="link"')
      .replace(/ content-href="[^"]*"/, '')
      .replace(
        '<img src="https://preview.redd.it/some-title-v0-abcdefgh12345.jpg?width=640&s=x">',
        '<shreddit-embed providername="Vimeo"><iframe src="https://player.vimeo.com/video/123456"></iframe></shreddit-embed>'
      )
  );
  s.W.RTEmbedHosts = { playerOrigin: (u) => (/vimeo\.com/.test(u) ? 'https://player.vimeo.com' : '') };
  const ifr = s.D.querySelector('iframe'),
    posted = [];
  ifr.dataset.rtDirect = 'true';
  Object.defineProperty(ifr, 'contentWindow', {
    value: { postMessage: (data) => posted.push(data) },
    configurable: true
  });
  const vcCalls = [];
  s.W.RTVideoControlInstance = {
    active: false,
    snapshotPostMedia: (p) => {
      vcCalls.push(['snap', p.id]);
      return { kind: 'embed', played: false, time: 0, paused: true, muted: true };
    },
    holdPostMedia: (p) => {
      vcCalls.push(['hold', p.id]);
      return null;
    },
    restorePostMedia: (p, saved) => {
      vcCalls.push(['restore', p.id, saved.time]);
      return true;
    }
  };
  assert.deepEqual(s.V.snapshotPost(s.post), {
    kind: 'embed',
    played: false,
    time: 0,
    paused: true,
    muted: true
  });
  assert.equal(
    s.V.holdFrame(s.post),
    null,
    'unplayed frame-0 embed returns null even when vc.active === false'
  );
  assert.deepEqual(posted, [], 'must NOT fall through to post bare pause to iframe');
  const vs = new s.V.VisualSearchController({ observe: false, readSettings: async () => null });
  await vs.ready;
  vs.enabled = true;
  s.W.sessionStorage.setItem(
    'rt-visual-return-player-v1',
    JSON.stringify({
      url: '/r/pics/',
      postId: 'abc',
      kind: 'embed',
      time: 9.5,
      wasPlaying: true,
      paused: true,
      muted: true,
      at: Date.now()
    })
  );
  vs.restorePlayer();
  assert.deepEqual(vcCalls, [
    ['snap', 't3_abc'],
    ['hold', 't3_abc'],
    ['restore', 't3_abc', 9.5]
  ]);
  assert.equal(s.W.sessionStorage.getItem('rt-visual-return-player-v1'), null);
  vs.destroy();

  // 2. True no-vc fallback: holdFrame sends { rtMedia: 'pause', freeze: true } (never locking holding()).
  delete s.W.RTVideoControlInstance;
  const held = s.V.holdFrame(s.post);
  assert.ok(held);
  assert.deepEqual(
    posted.map((x) => ({ ...x })),
    [{ rtMedia: 'pause', freeze: true }]
  );

  // 3. True no-vc native fallback: dispatching rt-prepare-feed-preview always releases via rt-release-feed-preview.
  const nv = setup();
  const { v } = video(nv, { time: 0, ready: 0 });
  const player = nv.D.querySelector('shreddit-player');
  player.setAttribute('player-type', 'in_feed_player');
  const evs = [];
  player.addEventListener('rt-prepare-feed-preview', () => {
    evs.push('prepare');
    Object.defineProperty(v, 'readyState', { value: 4, configurable: true });
  });
  player.addEventListener('rt-release-feed-preview', () => {
    evs.push('release');
  });
  let cur = 0,
    pau = false;
  Object.defineProperty(v, 'currentTime', {
    get: () => cur,
    set: (t) => {
      cur = t;
    },
    configurable: true
  });
  Object.defineProperty(v, 'paused', { get: () => pau, configurable: true });
  v.pause = () => {
    pau = true;
  };
  const vsN = new nv.V.VisualSearchController({ observe: false, readSettings: async () => null });
  await vsN.ready;
  vsN.enabled = true;
  nv.W.sessionStorage.setItem(
    'rt-visual-return-player-v1',
    JSON.stringify({
      url: '/r/pics/',
      postId: 'abc',
      kind: 'native',
      time: 6.2,
      wasPlaying: true,
      paused: true,
      muted: true,
      at: Date.now()
    })
  );
  vsN.restorePlayer();
  assert.equal(cur, 6.2);
  assert.deepEqual(evs, ['prepare']);
  nv.W.dispatchEvent(new nv.W.Event('pointerdown'));
  assert.deepEqual(evs, ['prepare', 'release'], 'releases feed preview mute on cleanup/user gesture');
  vsN.destroy();
});

test('the shared route signal dismisses the desktop popup and phone sheet after pushState', async () => {
  for (const phone of [false, true]) {
    const s = setup(POST, { phone });
    s.W.eval(withRuntime(read('rt-core.js')));
    if (phone) {
      s.W.eval('globalThis.RTReverseSearch=undefined');
      s.W.eval(read('feed-sheet.js'));
      s.W.eval(read('reverse-search.js'));
    }
    const c = new s.W.RTReverseSearch.ReverseSearchController({ observe: false });
    const open = () => (phone ? s.W.RTFeedSheet.isOpen() : Boolean(s.menu()));
    try {
      if (s.D.readyState !== 'complete')
        await new Promise((resolve) => s.W.addEventListener('load', resolve, { once: true }));
      c.configure({ reverseImageSearch: true, reverseEntry: 'menu' });
      assert.equal(c.open(s.post, s.post), true);
      assert.equal(open(), true);
      s.D.dispatchEvent(new s.W.Event('reddit:route'));
      assert.equal(open(), true, 'same-address updates leave the menu open');
      s.W.history.pushState({}, '', '/user/Fixture/');
      s.D.querySelector('main').replaceChildren(s.D.createElement('shreddit-feed'));
      await new Promise((resolve) => s.W.requestAnimationFrame(() => s.W.requestAnimationFrame(resolve)));
      assert.equal(open(), false);
    } finally {
      c.destroy();
      s.W.close();
    }
  }
});
