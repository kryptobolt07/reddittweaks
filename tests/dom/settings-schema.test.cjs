'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { types } = require('node:util');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { withRuntime } = require('../helpers/runtime.cjs');

const EXT_DIR = path.join(__dirname, '../..', 'extension');
const readExt = (file) => fs.readFileSync(path.join(EXT_DIR, file), 'utf8');

function loadSchemaEnv() {
  const ctx = vm.createContext({ URL });
  ctx.globalThis = ctx;
  vm.runInContext(withRuntime(readExt('post-model.js')), ctx, { filename: 'extension/post-model.js' });
  return { ctx, Runtime: ctx.RTRuntime, Model: ctx.RTPostModel };
}

test('SETTINGS_SCHEMA is the single frozen source of truth shared by RTRuntime and RTPostModel', () => {
  const { ctx, Runtime, Model } = loadSchemaEnv();

  assert.equal(Model.SETTINGS_SCHEMA, Runtime.SETTINGS_SCHEMA);
  assert.equal(Model.SETTINGS_DEFAULTS, Runtime.SETTINGS_DEFAULTS);
  assert.equal(Model.VIDEO_DEFAULTS, Runtime.VIDEO_DEFAULTS);
  assert.equal(Model.BOOT_SETTING_KEYS, Runtime.BOOT_SETTING_KEYS);
  assert.equal(Model.HISTORY_LIMITS, Runtime.HISTORY_LIMITS);
  assert.equal(Model.normalizeSettings, Runtime.normalizeSettings);
  assert.equal(Model.videoSettings, Runtime.videoSettings);

  assert.equal(Object.isFrozen(Model.SETTINGS_SCHEMA), true);
  assert.equal(Object.isFrozen(Model.SETTINGS_DEFAULTS), true);
  assert.equal(Object.isFrozen(Model.VIDEO_DEFAULTS), true);
  assert.equal(Object.isFrozen(Model.BOOT_SETTING_KEYS), true);
  assert.ok(types.isSet(Model.BOOT_SETTING_KEYS));
  assert.throws(() => Model.BOOT_SETTING_KEYS.add('rogueKey'), {
    name: 'TypeError',
    message: /immutable/
  });
  assert.throws(() => Model.BOOT_SETTING_KEYS.delete('postDiscovery'), {
    name: 'TypeError',
    message: /immutable/
  });
  assert.throws(() => Model.BOOT_SETTING_KEYS.clear(), { name: 'TypeError', message: /immutable/ });

  const schemaKeys = Object.keys(Model.SETTINGS_SCHEMA);
  assert.equal(schemaKeys.length, 121, 'all 121 settings are declared in SETTINGS_SCHEMA');
  assert.deepEqual(Object.keys(Model.SETTINGS_DEFAULTS), schemaKeys);

  const videoKeys = schemaKeys.filter((k) => Model.SETTINGS_SCHEMA[k].group === 'video');
  assert.equal(videoKeys.length, 15);
  assert.deepEqual(Object.keys(Model.VIDEO_DEFAULTS), videoKeys);

  const expectedBootKeys = schemaKeys.filter((k) => Model.SETTINGS_SCHEMA[k].bootMirror !== false);
  assert.deepEqual([...Model.BOOT_SETTING_KEYS], expectedBootKeys);

  for (const [key, entry] of Object.entries(Model.SETTINGS_SCHEMA)) {
    assert.equal(Object.isFrozen(entry), true, `${key} schema entry is frozen`);
    assert.ok(['boolean', 'enum', 'number', 'integer'].includes(entry.type), `${key} has valid type`);
    assert.equal(Model.SETTINGS_DEFAULTS[key], entry.default, `${key} default matches schema`);
    if (entry.type === 'boolean') {
      assert.equal(typeof entry.default, 'boolean', `${key} boolean default`);
    } else if (entry.type === 'enum' || entry.type === 'number') {
      assert.ok(Array.isArray(entry.values) && Object.isFrozen(entry.values), `${key} frozen values`);
      assert.ok(entry.values.includes(entry.default), `${key} default is in allowed values`);
    } else if (entry.type === 'integer') {
      assert.ok(Number.isInteger(entry.default), `${key} integer default`);
      assert.ok(entry.default >= entry.min && entry.default <= entry.max, `${key} default within bounds`);
    }
  }
});

test('normalizeSettings preserves all 121 defaults, strict bounds, and legacy migrations', () => {
  const { Model } = loadSchemaEnv();

  for (const input of [undefined, null, {}, { unknownKey: 'ignored' }]) {
    assert.deepEqual(
      JSON.parse(JSON.stringify(Model.normalizeSettings(input))),
      JSON.parse(JSON.stringify(Model.SETTINGS_DEFAULTS))
    );
  }
  assert.deepEqual(
    JSON.parse(JSON.stringify(Model.videoSettings())),
    JSON.parse(JSON.stringify(Model.VIDEO_DEFAULTS))
  );

  // unreadVisitLimit: integer bounds [1..15]
  assert.equal(Model.normalizeSettings({ unreadVisitLimit: 1 }).unreadVisitLimit, 1);
  assert.equal(Model.normalizeSettings({ unreadVisitLimit: '10' }).unreadVisitLimit, 10);
  assert.equal(Model.normalizeSettings({ unreadVisitLimit: 15 }).unreadVisitLimit, 15);
  for (const bad of [0, -1, 16, 2.5, null, '', true, false, 'abc', NaN, Infinity]) {
    assert.equal(Model.normalizeSettings({ unreadVisitLimit: bad }).unreadVisitLimit, 5, String(bad));
  }

  // unreadRetentionDays: numeric enum [7, 30, 90, -1]
  for (const [raw, expected] of [
    [7, 7],
    ['30', 30],
    [90, 90],
    [-1, -1],
    ['-1', -1],
    [0, 30],
    [14, 30],
    [null, 30],
    ['', 30],
    [false, 30],
    ['forever', 30]
  ]) {
    assert.equal(Model.normalizeSettings({ unreadRetentionDays: raw }).unreadRetentionDays, expected);
  }

  // historyLimit: strict enum (must NOT coerce null/''/false to 0)
  for (const ok of [20, 100, 500, 1000, 5000, 0]) {
    assert.equal(Model.normalizeSettings({ historyLimit: ok }).historyLimit, ok);
  }
  for (const bad of [null, '', false, '0', '100', 50, -1]) {
    assert.equal(Model.normalizeSettings({ historyLimit: bad }).historyLimit, 20, String(bad));
  }

  // historyNsfw legacy migration
  assert.equal(Model.normalizeSettings({ historyLimit: 500 }).historyNsfw, true);
  assert.equal(Model.normalizeSettings({ historyLimit: 20 }).historyNsfw, false);
  assert.equal(Model.normalizeSettings({ historyLimit: 500, historyNsfw: false }).historyNsfw, false);
  assert.equal(Model.normalizeSettings({ historyLimit: 20, historyNsfw: true }).historyNsfw, true);

  // blockedAuthors legacy migration
  assert.equal(Model.normalizeSettings({ blockedProfiles: false }).blockedAuthors, false);
  assert.equal(
    Model.normalizeSettings({ blockedProfiles: false, blockedAuthors: true }).blockedAuthors,
    true
  );
  assert.equal(
    Model.normalizeSettings({ blockedProfiles: true, blockedAuthors: false }).blockedAuthors,
    false
  );

  // unreadDimVisited legacy boolean migration
  assert.equal(Model.normalizeSettings({ unreadDimVisited: true }).unreadDimVisited, 'dim');
  assert.equal(Model.normalizeSettings({ unreadDimVisited: false }).unreadDimVisited, 'off');
  assert.equal(Model.normalizeSettings({ unreadDimVisited: 'both' }).unreadDimVisited, 'both');
  assert.equal(Model.normalizeSettings({ unreadDimVisited: 'bogus' }).unreadDimVisited, 'visited');

  // Video legacy migrations
  const legacyVideo = Model.normalizeSettings({
    videoStartTouch: 'stop',
    embedStart: 'hover',
    gifStart: 'reddit',
    videoPreviewClick: 'here',
    videoUnmutePreview: true,
    videoOpenPost: 'continue',
    videoPreviewRestart: true
  });
  assert.equal(legacyVideo.videoStart, 'preview');
  assert.equal(legacyVideo.embedStart, 'preview');
  assert.equal(legacyVideo.gifStart, 'default');
  assert.equal(legacyVideo.mediaClickAction, 'inline');
  assert.equal(legacyVideo.clickAudio, 'unmute');
  assert.equal(legacyVideo.videoOpenPost, 'start');
});

test('adding a synthetic setting entry to SETTINGS_SCHEMA propagates to defaults, boot keys, and normalization in one place', () => {
  const { Runtime } = loadSchemaEnv();

  const extendedSchema = {
    ...Runtime.SETTINGS_SCHEMA,
    syntheticChoice: Object.freeze({
      type: 'enum',
      default: 'warm',
      values: Object.freeze(['warm', 'cool']),
      bootMirror: true
    }),
    syntheticPrivateFlag: Object.freeze({
      type: 'boolean',
      default: false,
      bootMirror: false
    }),
    syntheticVideoToggle: Object.freeze({
      type: 'boolean',
      default: false,
      bootMirror: true,
      group: 'video'
    })
  };

  const derived = Runtime.deriveSettingsRegistry(extendedSchema);

  assert.equal(Object.keys(derived.SETTINGS_DEFAULTS).length, 124);
  assert.equal(derived.SETTINGS_DEFAULTS.syntheticChoice, 'warm');
  assert.equal(derived.SETTINGS_DEFAULTS.syntheticPrivateFlag, false);
  assert.equal(derived.VIDEO_DEFAULTS.syntheticVideoToggle, false);

  assert.equal(derived.BOOT_SETTING_KEYS.has('syntheticChoice'), true);
  assert.equal(derived.BOOT_SETTING_KEYS.has('syntheticVideoToggle'), true);
  assert.equal(derived.BOOT_SETTING_KEYS.has('syntheticPrivateFlag'), false);

  assert.equal(derived.normalizeSettings({ syntheticChoice: 'cool' }).syntheticChoice, 'cool');
  assert.equal(derived.normalizeSettings({ syntheticChoice: 'invalid' }).syntheticChoice, 'warm');
  assert.equal(derived.normalizeSettings({ syntheticPrivateFlag: true }).syntheticPrivateFlag, true);
  assert.equal(derived.videoSettings({ syntheticVideoToggle: true }).syntheticVideoToggle, true);
});

test('RTCore derives 0ms boot allowlist from RTRuntime without post-model.js, and post-model.js stays safe in MAIN world without RTRuntime', (t) => {
  // 1. Isolated document_start: rt-runtime.js + rt-core.js (post-model.js not loaded until document_idle)
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://www.reddit.com/',
    runScripts: 'outside-only'
  });
  const W = dom.window;
  t.after(() => W.close());

  W.localStorage.setItem(
    'rt-boot-cfg-v1',
    JSON.stringify({
      postDiscovery: false,
      streamQuality: 'saver',
      unreadVisitLimit: 9,
      unlistedSecret: 'drop-me'
    })
  );
  W.eval(withRuntime(readExt('rt-core.js')));

  assert.equal(W.RTPostModel, undefined, 'post-model.js is not loaded at isolated document_start');
  assert.deepEqual(JSON.parse(JSON.stringify(W.RTCore.settings.readSync())), {
    postDiscovery: false,
    streamQuality: 'saver',
    unreadVisitLimit: 9
  });

  // 2. MAIN document_start: post-model.js alone without rt-runtime.js
  const mainCtx = vm.createContext({ URL });
  mainCtx.globalThis = mainCtx;
  assert.doesNotThrow(() =>
    vm.runInContext(readExt('post-model.js'), mainCtx, { filename: 'extension/post-model.js' })
  );
  assert.equal(mainCtx.RTPostModel.validateUsername('alice'), true);
  assert.equal(
    mainCtx.RTPostModel.stripTranslationParam('https://www.reddit.com/r/test/?tl=fr'),
    'https://www.reddit.com/r/test/'
  );
});
