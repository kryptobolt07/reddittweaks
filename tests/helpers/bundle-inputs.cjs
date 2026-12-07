const { basename } = require('node:path');
const { bundles } = require('../../extension/bundles/inputs.json');

// Bundle membership and ordering from esbuild, while the manifest retains the actual injection paths.
function bundleInputs(file) {
  return bundles[file].map((input) => basename(input).replace(/(\.css)?\.ts$/, '.js'));
}

module.exports = { bundleInputs };
