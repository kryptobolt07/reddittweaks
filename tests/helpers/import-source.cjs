const path = require('node:path');
const { build } = require('esbuild');

// Import the source's actual exports on Node builds without native TypeScript stripping.
async function importSource(relativePath) {
  const result = await build({
    absWorkingDir: path.resolve(__dirname, '../..'),
    entryPoints: [relativePath],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false
  });
  const source = Buffer.from(result.outputFiles[0].contents).toString('base64');
  return import('data:text/javascript;base64,' + source);
}
module.exports = { importSource };
