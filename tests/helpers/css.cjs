const fs = require('node:fs');
const vm = require('node:vm');

// Normalize formatting for source assertions while keeping literals, comments,
// descendant selectors, and spaces between values intact.
function compactCss(source) {
  const tokens =
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/)|(;)\s*(?=})|\s*([{},;>])\s*|(:|\()\s+|\s+(\)|!important)|(@media)(?=\()|\[([\w-]+)=([a-zA-Z][\w-]*)\]|(?<![\w.%-])-?0\.\d+|\s+/g;
  return source.replace(
    tokens,
    (match, literal, finalSemicolon, punctuation, beforeSpace, afterSpace, media, attribute, value) => {
      if (finalSemicolon) return '';
      if (media) return '@media ';
      if (attribute) return `[${attribute}="${value}"]`;
      if (literal || punctuation || beforeSpace || afterSpace) {
        return literal || punctuation || beforeSpace || afterSpace;
      }
      return match.includes('.') ? match.replace('0.', '.') : ' ';
    }
  );
}

function readStyleModule(filePath, globalName) {
  const ctx = {};
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(filePath, 'utf8'), ctx);
  return String(ctx[globalName] || '');
}

module.exports = { compactCss, readStyleModule };
