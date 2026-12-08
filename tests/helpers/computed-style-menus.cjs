const fs = require('node:fs');
const path = require('node:path');

// Injects an extension stylesheet into a jsdom window so tests can assert what jsdom's cascade
// computes (selector matching, specificity, order) instead of matching the stylesheet's text.
function applyStylesheet(win, file = 'post-discovery.css') {
  const doc = win.document;
  const style = doc.createElement('style');
  style.textContent = fs.readFileSync(path.join(__dirname, '../../extension', file), 'utf8');
  doc.head.append(style);
  return style;
}

function computed(el, prop) {
  return el.ownerDocument.defaultView.getComputedStyle(el).getPropertyValue(prop);
}

module.exports = { applyStylesheet, computed };
