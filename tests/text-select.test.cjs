'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

function setup(html) {
  const dom = new JSDOM('<!doctype html><body><main>' + html + '</main></body>', {
      url: 'https://www.reddit.com/',
      runScripts: 'outside-only',
      pretendToBeVisual: true
    }),
    W = dom.window,
    D = W.document;
  W.__rtTextSelectTest = true;
  W.eval(fs.readFileSync('extension/text-select.js', 'utf8'));
  const p = D.querySelector('.md p');
  if (p) {
    const a = D.createElement('a');
    a.className = 'inner';
    a.href = '/r/y/comments/b/z/';
    a.textContent = 'linked thread';
    p.append(a);
  }
  // Layout: the text node the test points at is under the pointer, at (10..210, 10..30).
  let node = null;
  const box = { left: 10, right: 210, top: 10, bottom: 30, width: 200, height: 20 };
  W.Range.prototype.getClientRects = function () {
    return this.startContainer === node ||
      (node && this.startContainer.contains(node) && this.endContainer.contains(node))
      ? [box]
      : [];
  };
  W.Element.prototype.getBoundingClientRect = () => ({
    left: 0,
    right: 600,
    top: 0,
    bottom: 300,
    width: 600,
    height: 300
  });
  D.caretPositionFromPoint = (x) => ({
    offsetNode: node,
    offset: Math.max(0, Math.min(node.data.length, Math.round((x - 10) / 10)))
  });
  const controller = new W.RTTextSelect.Controller({ win: W, doc: D });
  controller.configure({});
  const fire = (type, target, x, init = {}) => {
    const e = new W.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: x,
      clientY: 20,
      detail: 1,
      buttons: type === 'mouseup' ? 0 : 1,
      ...init
    });
    target.dispatchEvent(e);
    return e;
  };
  const drag = (target, text, init) => {
    node = text;
    fire('mousedown', target, 10, init);
    const start = fire('dragstart', target, 13, init);
    for (const x of [13, 40, 60]) fire('mousemove', target, x, init);
    const during = D.documentElement.hasAttribute('data-rt-text-selecting');
    fire('mouseup', target, 60, init);
    const click = fire('click', target, 60, init);
    return { start, during, click, text: String(W.getSelection()) };
  };
  return {
    W,
    D,
    controller,
    fire,
    drag,
    point: (text) => {
      node = text;
    },
    tick: () => new Promise((r) => W.setTimeout(r, 5))
  };
}
const CARD =
  '<shreddit-feed><shreddit-post id="t3_a"><a slot="full-post-link" class="absolute inset-0" href="/r/x/comments/a/t/"></a><a class="author" href="/user/bob/">u/bob</a><a slot="title" href="/r/x/comments/a/t/">Hello selectable world</a><a slot="text-body" href="/r/x/comments/a/t/"><div class="md" id="t3_a-post-rtjson-content"><p>Body text here </p></div></a><button>Share</button></shreddit-post></shreddit-feed>';

test('a drag over a card’s title or text selects it, and the click it ends with never opens the card', async () => {
  const s = setup(CARD),
    overlay = s.D.querySelector('[slot=full-post-link]');
  let opened = 0;
  s.D.addEventListener('click', () => opened++);
  for (const [text, want] of [
    [s.D.querySelector('[slot=title]').firstChild, 'Hello'],
    [s.D.querySelector('p').firstChild, 'Body ']
  ]) {
    const r = s.drag(overlay, text);
    assert.equal(r.text, want);
    assert.equal(r.start.defaultPrevented, true, 'the link is not dragged');
    assert.equal(r.during, true);
    assert.equal(r.click.defaultPrevented, true);
    assert.equal(s.D.documentElement.hasAttribute('data-rt-text-selecting'), false);
    await s.tick();
    s.W.getSelection().removeAllRanges();
    await s.tick();
  }
  assert.equal(opened, 0);
});
test('a press that is not a drag is Reddit’s own, with every modifier', async () => {
  const s = setup(CARD),
    overlay = s.D.querySelector('[slot=full-post-link]'),
    text = s.D.querySelector('[slot=title]').firstChild;
  s.point(text);
  for (const init of [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
    const down = s.fire('mousedown', overlay, 20, init);
    s.fire('mousemove', overlay, 22, init);
    s.fire('mouseup', overlay, 22, init);
    const click = s.fire('click', overlay, 22, init);
    assert.deepEqual(
      [down.defaultPrevented, click.defaultPrevented, String(s.W.getSelection())],
      [false, false, '']
    );
    await s.tick();
  }
});
test('names, links written in the text, buttons, empty parts of the card and the open post keep their own drag', () => {
  const s = setup(CARD),
    title = s.D.querySelector('[slot=title]').firstChild;
  for (const target of [
    s.D.querySelector('.author'),
    s.D.querySelector('.inner'),
    s.D.querySelector('button')
  ]) {
    const r = s.drag(target, target.firstChild);
    assert.deepEqual(
      [r.start.defaultPrevented, r.during, r.text],
      [false, false, ''],
      target.className || target.localName
    );
  }
  s.point(null);
  const overlay = s.D.querySelector('[slot=full-post-link]');
  s.fire('mousedown', overlay, 20);
  assert.equal(s.fire('dragstart', overlay, 24).defaultPrevented, false);
  s.fire('mouseup', overlay, 24);
  s.D.querySelector('shreddit-post').setAttribute('view-context', 'CommentsPage');
  assert.equal(s.drag(overlay, title).during, false);
});
test('touch, and the setting off, change nothing', () => {
  const s = setup(CARD),
    overlay = s.D.querySelector('[slot=full-post-link]'),
    title = s.D.querySelector('[slot=title]').firstChild;
  const touch = new s.W.Event('pointerdown', { bubbles: true });
  Object.defineProperty(touch, 'pointerType', { value: 'touch' });
  overlay.dispatchEvent(touch);
  assert.equal(s.drag(overlay, title).during, false);
  const mouse = new s.W.Event('pointerdown', { bubbles: true });
  Object.defineProperty(mouse, 'pointerType', { value: 'mouse' });
  overlay.dispatchEvent(mouse);
  s.controller.configure({ cardTextSelect: false });
  assert.equal(s.drag(overlay, title).start.defaultPrevented, false);
  s.controller.configure({ cardTextSelect: true });
  assert.equal(s.drag(overlay, title).text, 'Hello');
});
test('over its selection the card’s link steps aside for the right click, a press there clears it, and then it is over', async () => {
  const s = setup(CARD),
    overlay = s.D.querySelector('[slot=full-post-link]'),
    title = s.D.querySelector('[slot=title]'),
    root = s.D.documentElement;
  s.drag(overlay, title.firstChild);
  await s.tick();
  assert.equal(root.hasAttribute('data-rt-text-selected'), true);
  s.fire('mousedown', title, 20, { button: 2 });
  assert.equal(String(s.W.getSelection()), 'Hello', 'a right click keeps it');
  s.fire('mousedown', title, 20);
  s.fire('mouseup', title, 20);
  const click = s.fire('click', title, 20);
  assert.deepEqual([click.defaultPrevented, String(s.W.getSelection())], [true, '']);
  s.D.dispatchEvent(new s.W.Event('selectionchange'));
  assert.equal(root.hasAttribute('data-rt-text-selected'), false);
  s.fire('mousedown', overlay, 20);
  s.fire('mouseup', overlay, 20);
  assert.equal(s.fire('click', overlay, 20).defaultPrevented, false, 'the next press opens the card');
});
test('text over the card’s own words only: labels for screen readers, menus and cut-off lines are not selectable', () => {
  const s = setup(
      '<shreddit-post><a slot="full-post-link" class="absolute inset-0" href="/r/x/comments/a/t/"><faceplate-screen-reader-content>Hidden words</faceplate-screen-reader-content></a><div style="overflow:hidden" id="clip"><p>Cut off</p></div></shreddit-post>'
    ),
    overlay = s.D.querySelector('a');
  assert.equal(
    s.drag(overlay, s.D.querySelector('faceplate-screen-reader-content').firstChild).during,
    false
  );
  s.D.getElementById('clip').getBoundingClientRect = () => ({
    left: 0,
    right: 600,
    top: 100,
    bottom: 200,
    width: 600,
    height: 100
  });
  assert.equal(s.drag(overlay, s.D.querySelector('p').firstChild).during, false);
});

// ---- Where a drag may begin (0.71.0, after "the post link was dragging") ----
const from = (s, target, text, x, y, to) => {
  s.point(text);
  const at = (type, X, Y, buttons = 1) => {
    const e = new s.W.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: X,
      clientY: Y,
      detail: 1,
      buttons
    });
    target.dispatchEvent(e);
    return e;
  };
  at('mousedown', x, y);
  const start = at('dragstart', x + 4, y);
  for (const step of [0.3, 0.7, 1]) at('mousemove', x + (to - x) * step, y);
  at('mouseup', to, y, 0);
  const click = at('click', to, y, 0);
  return {
    dragged: !start.defaultPrevented,
    opened: !click.defaultPrevented,
    text: String(s.W.getSelection())
  };
};
test('a drag may begin before the first letter, after the last, between lines, or on what is already selected', async () => {
  const s = setup(CARD),
    overlay = s.D.querySelector('[slot=full-post-link]'),
    title = s.D.querySelector('[slot=title]').firstChild;
  for (const [name, x, y, to, want] of [
    ['left edge', 4, 20, 60, /^Hello/],
    ['between lines', 30, 34, 90, /./],
    ['above', 30, 6, 90, /./],
    ['after the end', 400, 20, 120, /./]
  ]) {
    const r = from(s, overlay, title, x, y, to);
    assert.deepEqual([r.dragged, r.opened], [false, false], name);
    assert.match(r.text, want, name);
    await s.tick();
    s.W.getSelection().removeAllRanges();
    s.D.dispatchEvent(new s.W.Event('selectionchange'));
  }
  const far = from(s, overlay, title, 60, 80, 120);
  assert.equal(far.dragged, true, 'well below it, the card is dragged as before');
  await s.tick();
  from(s, overlay, title, 10, 20, 60);
  await s.tick();
  const again = from(s, s.D.querySelector('[slot=title]'), title, 20, 20, 110);
  assert.deepEqual(
    [again.dragged, again.opened],
    [false, false],
    'pressed on the selection, a drag makes a new one'
  );
  assert.equal(again.text, s.D.querySelector('[slot=title]').textContent.slice(1, 10));
});
test('two presses close together are two presses, and small text is only selected from its letters', async () => {
  const s = setup(CARD.replace('<button>', '<span class="age">6 days ago</span><button>')),
    overlay = s.D.querySelector('[slot=full-post-link]'),
    title = s.D.querySelector('[slot=title]').firstChild;
  assert.equal(s.drag(overlay, title, { detail: 2 }).text, 'Hello');
  await s.tick();
  s.W.getSelection().removeAllRanges();
  s.D.dispatchEvent(new s.W.Event('selectionchange'));
  const age = s.D.querySelector('.age').firstChild;
  assert.equal(from(s, overlay, age, 300, 20, 400).dragged, true);
  await s.tick();
  assert.equal(from(s, overlay, age, 20, 20, 80).dragged, false);
});
test('an ad’s title, which is a link of its own to the advertiser, is selected like any other', () => {
  const s = setup(
      '<shreddit-ad-post><a slot="full-post-link" class="absolute inset-0" href="https://example.com/"></a><delegated-link><a slot="title" href="https://example.com/">Sponsored words here</a></delegated-link><a class="cta" href="https://example.com/">Shop now</a></shreddit-ad-post>'
    ),
    title = s.D.querySelector('[slot=title]');
  const r = from(s, title, title.firstChild, 10, 20, 90);
  assert.deepEqual([r.dragged, r.opened, r.text], [false, false, 'Sponsore']);
  assert.equal(
    from(s, s.D.querySelector('.cta'), s.D.querySelector('.cta').firstChild, 10, 20, 60).dragged,
    true,
    'its button is not text'
  );
});
test('with something over the text, its letters are measured instead', () => {
  const s = setup(CARD),
    overlay = s.D.querySelector('[slot=full-post-link]'),
    title = s.D.querySelector('[slot=title]').firstChild;
  s.D.caretPositionFromPoint = () => null;
  s.W.Range.prototype.getClientRects = function () {
    if (this.startContainer !== title && !this.startContainer.contains?.(title)) return [];
    const one = this.startContainer === title && this.endOffset - this.startOffset === 1,
      l = 10 + (one ? this.startOffset * 10 : 0),
      r = one ? l + 10 : 230;
    return [{ left: l, right: r, top: 10, bottom: 30, width: r - l, height: 20 }];
  };
  const r = from(s, overlay, title, 10, 20, 60);
  assert.equal(r.text, 'Hello');
});
