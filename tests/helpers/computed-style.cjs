'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Assert what jsdom's cascade computes for an element instead of matching stylesheet text.
// jsdom applies author stylesheets with real selector matching, but it does not resolve var(), color-mix() or
// min()/calc() with viewport units, apply @media or :hover/:focus rules, or compute pseudo-elements and layout:
// keep checks on those as text, each with a `// structural: <why>` comment.

function injectStyle(doc, css, parent) {
  const style = doc.createElement('style');
  style.textContent = css;
  (parent || doc.head || doc.documentElement).append(style);
  return style;
}

// Inject an extension stylesheet (default post-discovery.css) into a window.
function applyStylesheet(win, file = 'post-discovery.css') {
  return injectStyle(win.document, fs.readFileSync(path.join(__dirname, '../../extension', file), 'utf8'));
}

function computed(el, prop) {
  return el.ownerDocument.defaultView.getComputedStyle(el).getPropertyValue(prop);
}

// A throwaway page holding `html` with `css` applied, closed in t.after.
function stylePage(t, css, html = '') {
  const { JSDOM } = require('jsdom'); // lazily, like dom.cjs
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  injectStyle(doc, css);
  return {
    win: dom.window,
    doc,
    q: (selector) => doc.querySelector(selector),
    style: (elOrSelector) =>
      dom.window.getComputedStyle(
        typeof elOrSelector === 'string' ? doc.querySelector(elOrSelector) : elOrSelector
      )
  };
}

module.exports = { injectStyle, applyStylesheet, computed, stylePage };
