'use strict';

const { clockFor } = require('./clock.cjs');

// Deterministic async flush helpers so tests avoid arbitrary sleeps where microtasks or rAF suffice.

async function flushMicrotasks(n = 4) {
  const turns = Math.max(0, Math.floor(n));
  for (let i = 0; i < turns; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function flushAnimationFrames(win, n = 1) {
  const frames = Math.max(0, Math.floor(n));
  const clock = clockFor(win);
  for (let i = 0; i < frames; i++) {
    if (clock) {
      await clock.tickAsync(16);
    } else if (win && typeof win.requestAnimationFrame === 'function') {
      await new Promise((resolve) => win.requestAnimationFrame(() => resolve()));
    } else {
      await tick(0);
    }
    await flushMicrotasks();
  }
}

function tick(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  flushMicrotasks,
  flushAnimationFrames,
  tick
};
