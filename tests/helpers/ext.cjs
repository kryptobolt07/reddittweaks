'use strict';

const fs = require('node:fs');
const path = require('node:path');

// jsdom-free access to the built extension so pure-logic and worker tests skip loading jsdom.
const EXT_DIR = path.resolve(__dirname, '../../extension');

function readExt(file) {
  return fs.readFileSync(path.join(EXT_DIR, file), 'utf8');
}

module.exports = { EXT_DIR, readExt };
