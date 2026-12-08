const { JSDOM } = require('jsdom');

// Build a throwaway jsdom page holding `html` with the stylesheet `css` applied,
// so tests can assert `getComputedStyle` results instead of CSS source text.
function stylePage(t, css, html = '') {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const style = doc.createElement('style');
  style.textContent = css;
  doc.head.append(style);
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

module.exports = { stylePage };
