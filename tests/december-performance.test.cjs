const { bundleInputs } = require('./helpers/bundle-inputs.cjs');
const { withRuntime } = require('./helpers/runtime.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const source = (name) => readFileSync(path.join(__dirname, '..', 'extension', name), 'utf8');

test('worker settings share the initial read and a change wins over an old result', async () => {
  let reads = 0,
    release,
    changed;
  const coordinator = vm.createContext({
    chrome: {
      storage: {
        local: {
          get() {
            reads++;
            return new Promise((resolve) => {
              release = resolve;
            });
          }
        },
        onChanged: {
          addListener(fn) {
            changed = fn;
          }
        }
      }
    }
  });
  for (const file of ['post-model.js', 'worker-settings.js'])
    vm.runInContext(withRuntime(source(file)), coordinator);
  const { RTWorkerSettings: settings } = coordinator;
  const first = settings.get(),
    second = settings.get();
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(reads, 1);
  changed({ 'rt-settings-v1': { newValue: { ownRemoval: true, downloadMedia: false } } }, 'local');
  release({ 'rt-settings-v1': { ownRemoval: false } });
  assert.equal((await first).ownRemoval, true);
  assert.equal((await settings.get()).downloadMedia, false);
  changed({ 'rt-settings-v1': { oldValue: { downloadMedia: false } } }, 'local');
  assert.equal((await settings.get()).downloadMedia, true);
  assert.equal(reads, 1);
});

test('startup leaves the chat database engine in the worker and skips anonymous frames', () => {
  const manifest = JSON.parse(source('manifest.json'));
  assert.equal(
    manifest.content_scripts.some((block) => block.js.flatMap(bundleInputs).includes('message-store.js')),
    false
  );
  const worker = bundleInputs(manifest.background.service_worker);
  assert.ok(worker.indexOf('message-store-shared.js') >= 0);
  assert.equal(worker.indexOf('message-store.js'), worker.indexOf('message-store-shared.js') + 1);
  const anonymousFrame = vm.createContext({ window: { credentialless: true } });
  for (const file of ['chat-startup.js', 'message-cache-client.js', 'page-bridge.js', 'content.js']) {
    assert.doesNotThrow(() => vm.runInContext(withRuntime(source(file)), anonymousFrame));
  }
  assert.equal(anonymousFrame.RCSContent, undefined);
  assert.equal(anonymousFrame.RCSMessages, undefined);
});

test('an outer comment does not read its descendants’ removal notices', (t) => {
  const dom = new JSDOM(
    '<shreddit-comment deleted><p></p><div id="comment-children"><shreddit-comment><p>[removed]</p></shreddit-comment></div></shreddit-comment>',
    { runScripts: 'outside-only' }
  );
  t.after(() => dom.window.close());
  dom.window.eval(source('post-model.js'));
  const { document, RTPostModel: model } = dom.window,
    comment = document.querySelector('shreddit-comment');
  const replies = document.getElementById('comment-children');
  Object.defineProperty(replies, 'firstElementChild', {
    get() {
      assert.fail('traversed the reply tree');
    }
  });
  assert.equal(model.noticeParagraph(comment), null);
  assert.equal(model.domStatus(comment), 'deleted');
});

test('post menus share the viewport stylesheet without sending a window resize', (t) => {
  const dom = new JSDOM(
    '<shreddit-post-overflow-menu></shreddit-post-overflow-menu><shreddit-post-overflow-menu></shreddit-post-overflow-menu>',
    { runScripts: 'outside-only' }
  );
  t.after(() => dom.window.close());
  let parses = 0,
    resizes = 0;
  dom.window.CSSStyleSheet = class {
    replaceSync() {
      parses++;
    }
  };
  dom.window.addEventListener('resize', () => resizes++);
  dom.window.eval(source('post-menu-dom.js'));
  const roots = [...dom.window.document.querySelectorAll('shreddit-post-overflow-menu')].map((menu) => {
    menu.innerHTML = '<li data-rt-menu-action="download"></li>';
    const root = menu.attachShadow({ mode: 'open' });
    root.adoptedStyleSheets = [];
    dom.window.RTPostMenuDOM.prepareOpen(menu);
    return root;
  });
  assert.equal(parses, 1);
  assert.equal(resizes, 0);
  assert.equal(roots[0].adoptedStyleSheets[0], roots[1].adoptedStyleSheets[0]);
});
