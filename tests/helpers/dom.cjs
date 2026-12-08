'use strict';

const { withRuntime } = require('./runtime.cjs');
const { EXT_DIR, readExt } = require('./ext.cjs');
const { installClock } = require('./clock.cjs');

// `clock: true` (or `{ now }`) installs virtual timers on the window before any extension script runs.
function createPage(
  t,
  {
    html = '',
    url = 'https://www.reddit.com/',
    scripts = [],
    pretendToBeVisual = false,
    beforeEval,
    clock
  } = {}
) {
  // Required lazily so helpers/index.cjs stays cheap for tests that never build a DOM.
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM(html, {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual
  });
  const win = dom.window;
  const doc = win.document;

  const cleanups = [];
  const onCleanup = (fn) => {
    if (typeof fn === 'function') cleanups.push(fn);
  };

  if (t && typeof t.after === 'function') {
    t.after(() => {
      for (let i = cleanups.length - 1; i >= 0; i--) {
        cleanups[i]();
      }
      win.close();
    });
  }

  const evalExt = (file) => win.eval(withRuntime(readExt(file)));
  const fakeClock = clock ? installClock(t, win, clock === true ? {} : clock) : null;

  if (typeof beforeEval === 'function') {
    beforeEval(win, doc, dom);
  }

  for (const file of scripts) {
    evalExt(file);
  }

  return { dom, win, doc, evalExt, onCleanup, clock: fakeClock };
}

module.exports = {
  EXT_DIR,
  readExt,
  createPage
};
