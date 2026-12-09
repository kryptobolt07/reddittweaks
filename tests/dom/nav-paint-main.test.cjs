'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { installClock } = require('../helpers/clock.cjs');

const source = fs.readFileSync(path.join(__dirname, '../../extension/bundles/nav-paint-main.js'), 'utf8');

function paintPage(t, { mode = 'both', hidden = false, from = 3 } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://www.reddit.com/',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const W = dom.window;
  t.after(() => W.close());
  const clock = installClock(t, W);
  if (mode) W.document.documentElement.setAttribute('data-rt-loading-bar', mode);
  if (hidden) Object.defineProperty(W.document, 'hidden', { configurable: true, get: () => true });

  const calls = [];
  class FakeNavigateEvent {}
  FakeNavigateEvent.prototype.intercept = function (options) {
    calls.push(options);
  };
  W.NavigateEvent = FakeNavigateEvent;
  W.navigation = { currentEntry: { index: from } };
  W.eval(source);

  const event = (navigationType, to) => {
    const value = Object.create(FakeNavigateEvent.prototype);
    value.navigationType = navigationType;
    value.destination = { index: to };
    return value;
  };
  return { W, clock, calls, event };
}

async function deferredRun(t, { mode, from, to, hidden } = {}) {
  const page = paintPage(t, { mode, from, hidden });
  let ran = 0;
  const handler = () => {
    ran++;
    return 'done';
  };
  const navigate = page.event('traverse', to);
  navigate.intercept({ handler });
  const pending = page.calls[0].handler.call(navigate);
  return { ...page, ran: () => ran, pending };
}

test('a Back traversal handler waits for one painted frame and leaves precommitHandler alone', async (t) => {
  const { clock, calls, event } = paintPage(t, { mode: 'back' });
  let ran = 0;
  const precommit = () => {
    throw new Error('the extension must never touch precommitHandler');
  };
  const handler = () => {
    ran++;
    return 'done';
  };
  const navigate = event('traverse', 2);
  navigate.intercept({ handler, precommitHandler: precommit });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].precommitHandler, precommit, 'the commit hook is passed through untouched');
  assert.notEqual(calls[0].handler, handler, 'only the rebuild handler is wrapped');

  const pending = calls[0].handler.call(navigate);
  assert.equal(ran, 0, 'the handler has not run during the navigate dispatch');
  await clock.tickAsync(8);
  assert.equal(ran, 0, 'still before the first frame');
  await clock.tickAsync(16);
  assert.equal(ran, 1, 'the handler runs after a frame has been painted');
  assert.equal(await pending, 'done', 'the navigation promise still resolves with the handler result');
});

test('a Forward traversal gets the same painted frame when Forward is chosen', async (t) => {
  const { clock, ran, pending } = await deferredRun(t, { mode: 'forward', from: 3, to: 4 });
  assert.equal(ran(), 0);
  await clock.tickAsync(24);
  assert.equal(ran(), 1);
  assert.equal(await pending, 'done');
});

test('either direction waits when both are chosen, including an unknown direction', async (t) => {
  for (const [from, to] of [
    [3, 2],
    [3, 4],
    [undefined, 2]
  ]) {
    const { clock, ran } = await deferredRun(t, { mode: 'both', from, to });
    assert.equal(ran(), 0, `held for ${from} -> ${to}`);
    await clock.tickAsync(24);
    assert.equal(ran(), 1, `ran for ${from} -> ${to}`);
  }
});

test('Back only leaves a Forward exactly as Reddit wrote it', async (t) => {
  const { calls, event } = paintPage(t, { mode: 'back', from: 3 });
  const handler = () => 'kept';
  event('traverse', 4).intercept({ handler });
  assert.equal(calls[0].handler, handler);
});

test('Forward only leaves a Back exactly as Reddit wrote it', async (t) => {
  const { calls, event } = paintPage(t, { mode: 'forward', from: 3 });
  const handler = () => 'kept';
  event('traverse', 2).intercept({ handler });
  assert.equal(calls[0].handler, handler);
});

test('a push, a replacement and any non-traverse navigation are left alone', async (t) => {
  const { calls, event } = paintPage(t, { mode: 'both' });
  const handler = () => 'kept';
  event('traverse', 4).intercept({ handler });
  assert.notEqual(calls.at(-1).handler, handler, 'a traverse with both chosen is wrapped');
  event('push', 2).intercept({ handler });
  event('replace', 2).intercept({ handler });
  event('reload', 2).intercept({ handler });
  assert.deepEqual(
    calls.slice(1).map((options) => options.handler),
    [handler, handler, handler],
    'other navigation types are untouched'
  );
});

test('the guard is inert when the bar is On or Off, or when the attribute is absent', async (t) => {
  for (const mode of ['on', 'off', '']) {
    const { calls, event } = paintPage(t, { mode });
    const handler = () => 'kept';
    event('traverse', 2).intercept({ handler });
    assert.equal(calls[0].handler, handler, `untouched for ${mode || 'no attribute'}`);
  }
});

test('a hidden tab never waits for a frame', async (t) => {
  const { calls, event } = paintPage(t, { mode: 'back', hidden: true });
  let ran = 0;
  const handler = () => {
    ran++;
    return 'hidden';
  };
  const navigate = event('traverse', 2);
  navigate.intercept({ handler });
  const pending = calls[0].handler.call(navigate);
  assert.equal(ran, 1, 'the rebuild starts at once when nothing can be seen');
  assert.equal(await pending, 'hidden');
});

test('a throttled frame cannot hold Reddit’s navigation', async (t) => {
  const { W, clock, calls, event } = paintPage(t, { mode: 'back' });
  W.requestAnimationFrame = () => 0; // a tab that never gets a frame
  let ran = 0;
  const handler = () => {
    ran++;
  };
  const navigate = event('traverse', 2);
  navigate.intercept({ handler });
  calls[0].handler.call(navigate);
  await clock.tickAsync(149);
  assert.equal(ran, 0, 'the fallback has not expired yet');
  await clock.tickAsync(2);
  assert.equal(ran, 1, 'the fallback still runs the handler');
});

test('the document-start patch installs once', (t) => {
  const { W } = paintPage(t);
  const installed = W.NavigateEvent.prototype.intercept;
  W.eval(source);
  assert.equal(W.NavigateEvent.prototype.intercept, installed);
});
