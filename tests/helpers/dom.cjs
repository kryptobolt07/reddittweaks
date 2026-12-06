'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { withRuntime } = require('./runtime.cjs');

const EXT_DIR = path.resolve(__dirname, '../../extension');

function readExt(file) {
  return fs.readFileSync(path.join(EXT_DIR, file), 'utf8');
}

function createPage(
  t,
  { html = '', url = 'https://www.reddit.com/', scripts = [], pretendToBeVisual = false, beforeEval } = {}
) {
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

  if (typeof beforeEval === 'function') {
    beforeEval(win, doc, dom);
  }

  for (const file of scripts) {
    evalExt(file);
  }

  return { dom, win, doc, evalExt, onCleanup };
}

module.exports = {
  EXT_DIR,
  readExt,
  createPage
};
