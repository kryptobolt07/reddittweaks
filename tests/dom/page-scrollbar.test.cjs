const { bundleInputs } = require('../helpers/bundle-inputs.cjs');
const { withRuntime } = require('../helpers/runtime.cjs');
const { compactCss } = require('../helpers/css.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const read = (file) => fs.readFileSync('extension/' + file, 'utf8');
const ATTR = 'data-rt-page-scrollbar';
function setup(
  t,
  { url = 'https://www.reddit.com/', boot = null, settings = {}, core = true, fail = false } = {}
) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
      url,
      runScripts: 'outside-only'
    }),
    W = dom.window,
    listeners = [];
  t.after(() => W.close());
  if (boot) W.localStorage.setItem('rt-boot-cfg-v1', JSON.stringify(boot));
  W.chrome = {
    runtime: {
      id: 'x',
      sendMessage: async () => {
        if (fail) throw Error('x');
        return { ok: true, settings };
      },
      onMessage: { addListener: (f) => listeners.push(f) }
    },
    storage: { onChanged: { addListener() {} } }
  };
  if (core) W.eval(withRuntime(read('rt-core.js')));
  W.eval(read('page-scrollbar.js'));
  return {
    W,
    on: () => W.document.documentElement.hasAttribute(ATTR),
    go: (p) => {
      W.history.pushState({}, '', p);
      W.document.dispatchEvent(new W.Event('reddit:route'));
    },
    change: (s) =>
      listeners.forEach((f) =>
        f({ scope: 'rt-posts', action: 'settings-changed', settings: s }, { id: 'x' })
      ),
    settle: () => new Promise((r) => setTimeout(r, 5))
  };
}
test('the scrollbar is kept on pages whose content is swapped, from the start, and nowhere else', async (t) => {
  for (const path of [
    '/',
    '/r/pics/',
    '/r/pics/comments/abc12/x/',
    '/user/someone/',
    '/user/someone/comments/',
    '/u/someone',
    '/search/?q=x',
    '/r/all/',
    '/popular/',
    '/best',
    '/explore/'
  ])
    assert.equal(setup(t, { url: 'https://www.reddit.com' + path }).on(), true, path);
  for (const path of [
    '/chat',
    '/chat/room/x',
    '/settings/privacy',
    '/login/',
    '/register',
    '/media?url=x',
    '/message/inbox',
    '/svc/x',
    '/rx',
    '/users',
    '/searching'
  ])
    assert.equal(setup(t, { url: 'https://www.reddit.com' + path }).on(), false, path);
});
test('it follows Reddit’s own navigation', async (t) => {
  const s = setup(t);
  assert.equal(s.on(), true);
  s.go('/chat');
  assert.equal(s.on(), false);
  s.go('/user/x/');
  assert.equal(s.on(), true);
  s.go('/settings/');
  assert.equal(s.on(), false);
});
test('it is off only when every feature that swaps a page’s content is off, and follows a change', async (t) => {
  const none = { postDiscovery: false, feedControls: false, visualSearch: false };
  const off = setup(t, { boot: none, settings: none });
  assert.equal(off.on(), false, 'known from the start');
  await off.settle();
  assert.equal(off.on(), false);
  off.go('/user/x/');
  assert.equal(off.on(), false);
  for (const key of ['postDiscovery', 'feedControls', 'visualSearch']) {
    const s = setup(t, { boot: { ...none, [key]: true }, settings: { ...none, [key]: true } });
    await s.settle();
    assert.equal(s.on(), true, key);
  }
  const s = setup(t, { settings: { postDiscovery: true } });
  await s.settle();
  assert.equal(s.on(), true);
  s.change(none);
  assert.equal(s.on(), false);
  s.change({ ...none, feedControls: true });
  assert.equal(s.on(), true);
  const failed = setup(t, { fail: true });
  await failed.settle();
  assert.equal(failed.on(), true, 'settings that could not be read leave it on');
  assert.equal(setup(t, { core: false }).on(), false, 'and nothing happens without the shared core');
});
test('the page is made taller than the window, only where scrollbars take room, and loads with the shared core before the first paint', () => {
  const css = compactCss(read('post-discovery.css'));
  // structural: @media (hover/pointer) does not apply in jsdom, and the single-mention count guards the stylesheet text
  assert.match(
    css,
    /@media \(hover:hover\) and \(pointer:fine\)\{html\[data-rt-page-scrollbar\]>body\{min-height:calc\(100vh \+ 1px\)\}\}/
  );
  assert.equal(css.split('data-rt-page-scrollbar').length, 2);
  // structural: manifest content-script wiring and run_at are build metadata
  const entry = JSON.parse(read('manifest.json')).content_scripts.find((c) =>
    c.js.some((file) => bundleInputs(file).includes('page-scrollbar.js'))
  );
  assert.equal(entry.run_at, 'document_start');
  const core = JSON.parse(read('manifest.json')).content_scripts.find((c) =>
    c.js.includes('bundles/isolated-boot.js')
  );
  assert.ok(core.js.flatMap(bundleInputs).includes('rt-core.js'));
  assert.equal(core.run_at, 'document_start');
  assert.ok(entry.css.includes('post-discovery.css'));
});
