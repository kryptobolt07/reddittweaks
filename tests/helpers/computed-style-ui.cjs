'use strict';
// Inject author CSS into a jsdom document so tests can assert getComputedStyle(el) instead of the stylesheet text.
// jsdom does not resolve var(), @media or pseudo-elements; keep those as structural text checks.
function injectStyle(doc, css, parent) {
  const style = doc.createElement('style');
  style.textContent = css;
  (parent || doc.head || doc.documentElement).append(style);
  return style;
}
function computed(win, el, prop) {
  return win.getComputedStyle(el).getPropertyValue(prop);
}
module.exports = { injectStyle, computed };
