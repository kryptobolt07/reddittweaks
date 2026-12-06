# Build the Firefox add-on for review

The build uses Linux, Node.js 22.22.1 or 24, and Python 3.10 or newer. It uses the
open-source [esbuild](https://esbuild.github.io/) package pinned in
`package-lock.json`. esbuild supports Linux on ARM64 and x64. Python packaging
uses the standard library.

From the root of the extracted source ZIP, install the locked dependencies and
build the unsigned AMO upload ZIP.

```sh
npm ci --no-audit --no-fund
npm run build
python3 scripts/package.py --target firefox
```

If the locked packages for your platform are already in the npm cache, add
`--offline` to `npm ci`. After installation the build runs offline and uses
the pre-rendered icons included in the archive. It requires no signing keys.

The upload ZIP is `artifacts/reddit-tweaks-firefox-v<VERSION>.zip`. esbuild
produces readable, non-minified scripts in `extension/bundles/` and
`extension/background.js`. Chromium and Firefox use the same background bundle.
Firefox selects the event-page entry in its packaged manifest.

Run `npm run build:check` to compare each generated file with a fresh build.
