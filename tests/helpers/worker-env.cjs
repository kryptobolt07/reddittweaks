'use strict';

const vm = require('node:vm');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const { withRuntime } = require('./runtime.cjs');
const { readExt } = require('./ext.cjs');
const { createChromeMock } = require('./chrome-mock.cjs');

function createWorkerEnv({
  scripts = [],
  chrome,
  indexedDB,
  clockNow = 1800000000000,
  globals = {},
  defaultSender
} = {}) {
  const chromeMock = chrome ?? createChromeMock();
  const idb = indexedDB === false ? undefined : (indexedDB ?? new IDBFactory());

  const clock = {
    now: clockNow,
    advance(ms) {
      this.now += ms;
      return this.now;
    },
    set(ts) {
      this.now = ts;
      return this.now;
    }
  };

  class MockDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [clock.now]));
    }
    static now() {
      return clock.now;
    }
  }

  const sandbox = {
    chrome: chromeMock,
    Date: MockDate,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    URL,
    URLSearchParams,
    structuredClone,
    AbortController,
    AbortSignal,
    TextEncoder,
    TextDecoder,
    ...(idb ? { indexedDB: idb, IDBKeyRange } : {}),
    ...globals
  };

  const ctx = vm.createContext(sandbox);
  ctx.self = ctx;

  const evalExt = (file) =>
    vm.runInContext(withRuntime(readExt(file)), ctx, { filename: 'extension/' + file });

  for (const file of scripts) {
    evalExt(file);
  }

  const fallbackSender = defaultSender ?? {
    id: chromeMock?.runtime?.id || 'own',
    frameId: 0,
    tab: { id: 1 },
    url: 'https://www.reddit.com/'
  };

  const send = (message, sender = fallbackSender) => {
    if (typeof chromeMock?.runtime?.onMessage?.dispatch !== 'function') {
      throw new Error(
        'chrome.runtime.onMessage.dispatch is unavailable; pass a createChromeMock() instance.'
      );
    }
    return chromeMock.runtime.onMessage.dispatch(message, sender);
  };

  return {
    ctx,
    chrome: chromeMock,
    clock,
    indexedDB: idb,
    send,
    evalExt
  };
}

module.exports = {
  createWorkerEnv
};
