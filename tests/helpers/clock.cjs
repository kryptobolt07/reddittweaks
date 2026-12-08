'use strict';

const vm = require('node:vm');
const FakeTimers = require('@sinonjs/fake-timers');

// Virtual time for a jsdom window or vm sandbox: tests advance timers instead of sleeping on the wall clock.
// Only the target global is faked; Node's own setImmediate/setTimeout (used by flushMicrotasks) stay real.
const DEFAULT_FAKE = [
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'Date',
  'performance',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback'
];

const clocks = new WeakMap();

function installClock(t, target, { now = Date.now(), toFake = DEFAULT_FAKE } = {}) {
  // A vm sandbox keeps its built-ins off the context object; expose its own Promise so tickAsync exists.
  if (vm.isContext(target) && !Object.hasOwn(target, 'Promise'))
    target.Promise = vm.runInContext('Promise', target);
  const present = toFake.filter((name) => target[name] != null);
  const clock = FakeTimers.withGlobal(target).install({
    now,
    toFake: present,
    shouldClearNativeTimers: true,
    loopLimit: 10000
  });
  clocks.set(target, clock);
  // Idempotent, so a test's t.after, a window close and a suite's own cleanup can all call it.
  const uninstall = clock.uninstall.bind(clock);
  let installed = true;
  clock.uninstall = () => {
    if (!installed) return [];
    installed = false;
    clocks.delete(target);
    return uninstall();
  };
  if (t && typeof t.after === 'function') t.after(() => clock.uninstall());
  else if (!vm.isContext(target) && typeof target.close === 'function') {
    // No test to tie it to (module-level or shared setup): a jsdom window's clock ends with the window.
    const close = target.close.bind(target);
    target.close = () => {
      clock.uninstall();
      return close();
    };
  }
  return clock;
}

function clockFor(target) {
  return (target && clocks.get(target)) || null;
}

const turn = () => new Promise((resolve) => setImmediate(resolve));

// A set of live per-window clocks for suites that open several windows (or one per test).
// tick() moves every OPEN window's clock (a closed jsdom window cannot tick, so closing drops and uninstalls
// its clock), then takes `turns` real setImmediate turns for work that is not on the virtual clock
// (fake-indexeddb, postMessage). until() pumps tick() until a page promise settles.
// With a `t`, everything is uninstalled in t.after; without one (module level, beforeEach/afterEach) call
// dispose() to uninstall or reset() to just forget the windows of a finished test.
function createClocks(t, { turns = 0 } = {}) {
  const live = new Map();
  const drop = (win) => {
    const clock = live.get(win);
    if (!clock) return;
    live.delete(win);
    clock.uninstall();
  };
  const api = {
    get all() {
      return [...live.values()];
    },
    install(win, opts) {
      const clock = installClock(null, win, opts);
      live.set(win, clock);
      const close = win.close.bind(win);
      win.close = () => {
        drop(win);
        close();
      };
      return clock;
    },
    async tick(ms) {
      for (const clock of [...live.values()]) await clock.tickAsync(ms);
      for (let i = 0; i < turns; i++) await turn();
    },
    async until(promise, { step = 250, limit = 400 } = {}) {
      let settled = false;
      const watch = () => {
        settled = true;
      };
      promise.then(watch, watch);
      for (let i = 0; !settled; i++) {
        if (i >= limit) throw new Error('Timed out driving page promise on virtual time');
        await api.tick(step);
      }
      return promise;
    },
    reset() {
      live.clear();
    },
    dispose() {
      for (const win of [...live.keys()]) drop(win);
    }
  };
  if (t && typeof t.after === 'function') t.after(api.dispose);
  return api;
}

module.exports = { installClock, clockFor, createClocks };
