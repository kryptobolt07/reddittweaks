// Chat startup (docs/chat-startup-spec.md): Reddit's cached conversation read, and holding the list until it settles.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const read = (file) => fs.readFileSync('extension/' + file, 'utf8');

function page() {
  const dom = new JSDOM('<!doctype html><body></body>', {
      url: 'https://www.reddit.com/chat',
      runScripts: 'outside-only'
    }),
    W = dom.window;
  W.eval(read('chat-cache-read.js'));
  const calls = [];
  class MatrixClient extends W.HTMLElement {
    startSync() {
      this.started = (this.started || 0) + 1;
      return this.client.store.getSavedSync({ limit: 20, cursor: undefined });
    }
  }
  const store = {
    getSavedSync(options) {
      calls.push(options === undefined ? 'none' : JSON.parse(JSON.stringify(options)));
      return Promise.resolve({ data: null });
    }
  };
  return { W, calls, store, MatrixClient };
}
test('after Reddit’s first cached page (newest 20), the rest of the saved conversations are read 100 at a time', async (t) => {
  const { W, calls, store, MatrixClient } = page();
  t.after(() => W.close());
  W.customElements.define('rs-matrix-client', MatrixClient);
  const el = W.document.createElement('rs-matrix-client');
  el.client = { store };
  W.document.body.append(el);
  await el.startSync();
  assert.deepEqual(calls[0], { limit: 20 }, 'the first page stays Reddit’s 20 newest');
  await el.client.store.getSavedSync({ limit: 20, cursor: { updated_at: 5, room_id: '!a' } });
  assert.equal(calls[1].limit, 100);
  assert.deepEqual(calls[1].cursor, { updated_at: 5, room_id: '!a' });
  await el.client.store.getSavedSync();
  assert.equal(calls[2], 'none', 'the unpaged full read is untouched');
  await el.client.store.getSavedSync({ limit: 500, cursor: {} });
  assert.equal(calls[3].limit, 500, 'larger pages are never shrunk');
  await el.startSync();
  await el.client.store.getSavedSync({ limit: 20, cursor: {} });
  assert.equal(calls.at(-1).limit, 100, 'wrapped once, not twice');
  assert.equal(el.started, 2);
});
test('other components and a missing client or store are left alone', async (t) => {
  const { W, MatrixClient } = page();
  t.after(() => W.close());
  class Other extends W.HTMLElement {
    startSync() {
      return 'own';
    }
  }
  W.customElements.define('rs-other', Other);
  assert.equal(new Other().startSync(), 'own');
  W.customElements.define(
    'rs-matrix-client',
    class extends MatrixClient {
      startSync() {
        return 'started';
      }
    }
  );
  const el = W.document.createElement('rs-matrix-client');
  assert.equal(el.startSync(), 'started', 'no client yet: Reddit runs unchanged');
});
test('opt-in fasterChatSync tunes pollTimeout and defers routine pauseSync across brief tab switches', async (t) => {
  const { W, store } = page();
  t.after(() => W.close());
  const startCalls = [],
    pauseCalls = [];
  class SyncMatrix extends W.HTMLElement {
    constructor() {
      super();
      this.syncTimeout = 30000;
    }
    startSync() {
      return this.client.startClient({ pollTimeout: this.syncTimeout, streamingSync: true });
    }
    pauseSync(opts) {
      pauseCalls.push(opts || {});
      return Promise.resolve();
    }
  }
  W.customElements.define('rs-matrix-client', SyncMatrix);
  const el = W.document.createElement('rs-matrix-client');
  el.client = {
    store,
    startClient(opts) {
      startCalls.push(opts);
      return Promise.resolve();
    }
  };
  W.document.body.append(el);
  // Default off: Reddit runs completely unchanged.
  await el.startSync();
  assert.equal(startCalls.at(-1).pollTimeout, 30000);
  assert.equal(el.syncTimeout, 30000);
  await el.pauseSync();
  assert.equal(pauseCalls.length, 1, 'off: pauseSync runs immediately');
  // Enable opt-in fasterChatSync via the page-world event.
  W.document.dispatchEvent(new W.CustomEvent('rcs-chat-sync-settings', { detail: true }));
  await el.startSync();
  assert.equal(el.syncTimeout, 10000);
  assert.equal(startCalls.at(-1).pollTimeout, 10000, 'on: pollTimeout capped to 10s');
  // Routine background pause is deferred; returning to the tab cancels it.
  await el.pauseSync();
  assert.equal(pauseCalls.length, 1, 'on: routine pauseSync deferred during grace window');
  await el.startSync();
  assert.equal(pauseCalls.length, 1, 'returning cancels pending pause');
  // Forced or blockRestart pauses still execute immediately.
  await el.pauseSync({ force: true });
  assert.equal(pauseCalls.length, 2, 'force bypasses grace period');
  await el.pauseSync({ blockRestart: true });
  assert.equal(pauseCalls.length, 3, 'blockRestart bypasses grace period');
  // Toggling back off restores original syncTimeout and flushes pending pause when hidden.
  Object.defineProperty(W.document, 'hidden', { value: true, configurable: true });
  await el.pauseSync();
  assert.equal(pauseCalls.length, 3, 'deferred while hidden and enabled');
  W.document.dispatchEvent(new W.CustomEvent('rcs-chat-sync-settings', { detail: false }));
  assert.equal(el.syncTimeout, 30000, 'original syncTimeout restored');
  assert.equal(pauseCalls.length, 4, 'disabling while hidden flushes deferred pause');
});
