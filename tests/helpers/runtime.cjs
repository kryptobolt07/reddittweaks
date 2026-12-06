const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const runtimeSource = readFileSync(join(__dirname, '../../extension/rt-runtime.js'), 'utf8');

// Standalone fixtures evaluate scripts individually without the manifest or popup boot order.
function withRuntime(source) {
  return typeof source === 'string' && source.includes('globalThis.RTRuntime')
    ? runtimeSource + '\n' + source
    : source;
}

module.exports = { withRuntime };
