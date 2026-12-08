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
  if (t && typeof t.after === 'function') {
    t.after(() => {
      clocks.delete(target);
      clock.uninstall();
    });
  }
  return clock;
}

function clockFor(target) {
  return (target && clocks.get(target)) || null;
}

module.exports = { installClock, clockFor };
