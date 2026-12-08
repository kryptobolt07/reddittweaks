const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs');
test('extension icons use the circular transparent master at every runtime and listing size', async () => {
  const { decodePng } = await import('../../scripts/live/png.mjs');
  for (const size of [16, 32, 48, 64, 96, 128, 256, 512]) {
    const file =
        size <= 128 ? 'extension/icons/' + size + '.png' : 'scripts/assets/extension-icon-' + size + '.png',
      png = decodePng(fs.readFileSync(file));
    assert.equal(png.width, size);
    assert.equal(png.height, size);
    for (const [x, y] of [
      [0, 0],
      [size - 1, 0],
      [0, size - 1],
      [size - 1, size - 1]
    ])
      assert.equal(png.data[(y * size + x) * 4 + 3], 0, 'transparent circular corner ' + file);
    assert.ok(
      png.data[(Math.floor(size / 2) * size + Math.floor(size / 2)) * 4 + 3] > 250,
      'opaque mascot interior'
    );
  }
  const master = decodePng(fs.readFileSync('scripts/assets/extension-icon.png'));
  assert.equal(master.width, master.height);
  assert.equal(master.data[3], 0);
  const manifest = JSON.parse(fs.readFileSync('extension/manifest.json'));
  assert.equal(manifest.icons['96'], 'icons/96.png');
  assert.deepEqual(
    Object.keys(manifest.icons),
    ['16', '32', '48', '64', '96', '128'],
    'every size Firefox Add-ons and the browsers use'
  );
  // structural: popup.html is static markup referencing the packaged icon file; no scripts to run.
  assert.match(fs.readFileSync('extension/popup.html', 'utf8'), /src="icons\/96.png"/);
  assert.equal(
    fs.existsSync('extension/icons/logo-small.svg'),
    false,
    'retired artwork is no longer shipped'
  );
});
