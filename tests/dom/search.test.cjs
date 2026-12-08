const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { JSDOM } = require('jsdom');
const source = (file) => readFileSync(require('node:path').join(__dirname, '../..', file), 'utf8');
function environment() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://www.reddit.com/chat/',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const clock = installClock(null, dom.window); // uninstalled when the window closes
  clocks.add(clock);
  const close = dom.window.close.bind(dom.window);
  dom.window.close = () => (clocks.delete(clock), close());
  dom.window.matchMedia = () => ({ matches: true });
  dom.window.HTMLElement.prototype.scrollIntoView = function () {
    this.dataset.scrolled = 'true';
  };
  for (const file of ['extension/search-core.js', 'extension/adapter.js', 'demo/fixture.js'])
    dom.window.eval(source(file));
  return dom;
}
const { installClock } = require('../helpers/clock.cjs');
const clocks = new Set();
// Virtual time for every open page window; real turns flush jsdom-internal async work.
const tick = async () => {
  for (const clock of clocks) await clock.tickAsync(220);
  await new Promise((resolve) => setImmediate(resolve));
};
const plain = (value) => JSON.parse(JSON.stringify(value));
test('room sort keeps relevance, timestamps and input order for tied results', (t) => {
  const dom = environment();
  t.after(() => dom.window.close());
  const C = dom.window.RCSCore,
    query = '"café au lait" OR coffee';
  const hits = [
    { id: 'z', text: 'Café au lait', timestamp: '2026-10-08T12:00:00Z' },
    { id: 'a', text: 'Café au lait', timestamp: '2026-10-08T12:00:00Z' },
    { id: 'b', text: 'coffee coffee', timestamp: '2026-10-09T12:00:00Z' },
    { id: 'c', text: 'coffee among other words', timestamp: 'invalid' },
    { id: 'd', text: 'Café au lait coffee', timestamp: '2026-10-07T12:00:00Z' }
  ];
  for (const sort of ['relevant', 'newest', 'oldest'])
    for (const wholeWord of [true, false]) {
      const reference = [...hits].sort((a, b) => {
        const newest = (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0);
        if (sort === 'oldest') return -newest;
        return (
          (sort === 'relevant'
            ? C.relevanceScore(b.text, query, { wholeWord }) - C.relevanceScore(a.text, query, { wholeWord })
            : 0) || newest
        );
      });
      assert.deepEqual(
        Array.from(C.sortRoomHits(hits, C.parseQuery(query), { sort, wholeWord }), (hit) => hit.id),
        reference.map((hit) => hit.id)
      );
    }
});
test('inactive room releases durable-only records and keeps live or pending history', (t) => {
  const dom = environment();
  t.after(() => dom.window.close());
  const index = new dom.window.RCSCore.MessageIndex(Infinity);
  index.upsert(
    'room',
    [
      { id: 'overlap', text: 'native' },
      { id: 'live', text: 'live only' }
    ],
    { authoritative: true }
  );
  index.upsert(
    'room',
    [
      { id: 'overlap', text: 'saved' },
      { id: 'persisted', text: 'durable only' },
      { id: 'visible', text: 'saved and later seen' }
    ],
    { authoritative: true, saved: true }
  );
  index.upsert('room', [{ id: 'visible', text: 'DOM text' }], { dom: true });
  index.upsert('other', [{ id: 'other-room', text: 'independent' }], { authoritative: true, saved: true });
  index.releaseSaved('room');
  assert.deepEqual(
    Array.from(index.rooms.get('room').values(), (r) => [r.id, r.text]),
    [
      ['overlap', 'saved'],
      ['live', 'live only'],
      ['visible', 'saved and later seen']
    ]
  );
  assert.equal(index.rooms.get('other').size, 1);
});
test('a committed room snapshot can release matching native history without dropping native differences', (t) => {
  const dom = environment();
  t.after(() => dom.window.close());
  const index = new dom.window.RCSCore.MessageIndex(Infinity),
    room = 'room';
  const first = {
    id: '$first',
    roomId: room,
    text: 'earliest match',
    author: 'Alex',
    sender: '@alex:reddit.com',
    timestamp: '2026-10-01T00:00:00.000Z'
  };
  const withAliases = { ...first, id: '$alias', authorAliases: ['Old name'] };
  const withSize = {
    ...first,
    id: '$image',
    attachmentType: 'image',
    attachmentWidth: 300,
    attachmentHeight: 200
  };
  const stored = [
    first,
    { ...first, id: withAliases.id },
    { ...first, id: withSize.id, attachmentType: 'image' }
  ];
  index.upsert(room, [first, withAliases, withSize], { authoritative: true });
  index.upsert(room, stored, { saved: true, authoritative: true });
  index.upsert(
    room,
    [{ id: first.id, text: 'visible DOM preview', author: first.author, timestamp: first.timestamp }],
    { dom: true }
  );
  index.releaseSaved(room);
  assert.equal(index.released.has(room), true);
  assert.deepEqual(
    Array.from(index.rooms.get(room).values(), (r) => r.id),
    [withAliases.id, withSize.id]
  );
  index.upsert(room, stored, { saved: true, authoritative: true });
  assert.equal(index.released.has(room), false);
  assert.deepEqual(
    Array.from(index.search(room, 'earliest'), (r) => r.id).sort(),
    [first.id, withAliases.id, withSize.id].sort()
  );
  assert.equal(index.search(room, 'from:"Old name"')[0].id, withAliases.id);
});
test('room search ignores local echo IDs until a confirmed server ID arrives', (t) => {
  const dom = environment();
  t.after(() => dom.window.close());
  const index = new dom.window.RCSCore.MessageIndex();
  index.upsert('room', [{ id: '~room:m123', text: 'pending' }]);
  assert.equal(index.search('room', '').length, 0);
  index.upsert('room', [{ id: '$confirmed', text: 'sent' }]);
  assert.equal(index.search('room', '').length, 1);
  dom.window.eval(source('extension/history-store.js'));
  const history = new dom.window.RCSHistoryStore(),
    room = history.get('@alice:reddit.com', 'room');
  assert.equal(
    history.accept(room, { event_id: '~room:m123', type: 'm.room.message', content: { body: 'pending' } })
      .length,
    0
  );
  assert.equal(room.events.size, 0);
});
test('message dates include both selected local days and support open ranges, date-only searches, and invalid input', () => {
  const dom = environment(),
    W = dom.window,
    C = W.RCSCore,
    index = new C.MessageIndex(Infinity);
  const stamp = (day, h = 0, m = 0, s = 0, ms = 0) => new W.Date(2026, 9, day, h, m, s, ms).toISOString();
  index.upsert('room', [
    { id: 'before', text: 'needle', timestamp: stamp(7, 23, 59, 59, 999) },
    { id: 'start', text: 'needle', timestamp: stamp(8) },
    { id: 'end', text: 'needle', timestamp: stamp(8, 23, 59, 59, 999) },
    { id: 'after', text: 'needle', timestamp: stamp(9) },
    { id: 'unknown', text: 'needle', timestamp: 'not a date' }
  ]);
  assert.deepEqual(
    plain(index.search('room', '', { from: '2026-10-08', to: '2026-10-08' }).map((m) => m.id)),
    ['start', 'end']
  );
  assert.equal(index.search('room', 'needle', { from: '2026-10-09' }).length, 1);
  assert.equal(index.search('room', 'needle', { to: '2026-10-07' }).length, 1);
  assert.equal(index.search('room', 'needle', { from: '2026-10-09', to: '2026-10-08' }).length, 0);
  assert.equal(index.search('room', 'needle', { from: '2026-02-30' }).length, 0);
  assert.equal(index.search('room', 'needle').length, 5);
  dom.window.close();
});
test('search treats punctuation literally and matches all words, Unicode, and u/ prefixes', () => {
  const dom = environment();
  const C = dom.window.RCSCore;
  assert.equal(C.matches('Alex_Morgan', 'u/ALEX'), true);
  assert.equal(C.matches('coffee tomorrow', 'tomorrow coffee'), true);
  assert.equal(C.matches('coffee today', 'coffee tomorrow'), false);
  assert.equal(C.matches('ＣＯＦＦＥＥ', 'coffee'), true);
  assert.deepEqual(plain(C.ranges('price [a.b] and [a.b]', '[a.b]')), [
    [6, 11],
    [16, 21]
  ]);
  assert.deepEqual(plain(C.ranges('coffee coffee', 'coffee co')), [
    [0, 6],
    [7, 13]
  ]);
  dom.window.close();
});
test('message index scopes by room, deduplicates stable IDs, accepts edits, and is bounded', () => {
  const dom = environment();
  const index = new dom.window.RCSCore.MessageIndex(2);
  index.upsert('one', [
    { id: '1', text: 'coffee' },
    { id: '2', text: 'tea' },
    { id: '3', text: 'coffee tomorrow' }
  ]);
  index.upsert('two', [{ id: '1', text: 'different conversation' }]);
  assert.equal(index.search('one', '').length, 2);
  assert.equal(index.search('one', 'coffee').length, 1);
  assert.equal(index.search('two', 'coffee').length, 0);
  index.upsert('one', [{ id: '3', text: 'edited coffee' }]);
  assert.equal(index.search('one', 'edited')[0].text, 'edited coffee');
  index.clear();
  assert.equal(index.search('one', '').length, 0);
  dom.window.close();
});
test('native adapter traverses the host shadow root and reads the correct message body', () => {
  const dom = environment();
  const W = dom.window;
  const api = W.ChatFixture.build(W.document.body);
  const A = W.RCSAdapter;
  const rows = A.queryAll(A.selectors.row, api.nav);
  assert.equal(rows.length, 5);
  assert.equal(A.conversation(rows[0]).name, 'alex_morgan');
  assert.equal(A.roomKey(api.room), 'alex');
  const messages = A.messages(api.room);
  assert.equal(messages.length, 6);
  assert.equal(messages[2].text, 'Nice. Want to grab a coffee tomorrow?');
  assert.equal(messages[2].author, 'alex_morgan');
  assert.equal(messages[2].id, 'alex-remote-3');
  assert.ok(!messages[2].text.includes('AM'));
  const slotHost = W.document.createElement('div');
  slotHost.attachShadow({ mode: 'open' }).innerHTML = '<slot></slot>';
  slotHost.textContent = 'assigned text';
  W.document.body.append(slotHost);
  assert.equal(A.text(slotHost), 'assigned text');
  const point = A.mountPoint(api.room, A.selectors.header);
  assert.equal(point.parent.localName, 'main');
  assert.equal(point.before.localName, 'rs-room-banners');
  dom.window.close();
});
test('list search filters usernames rather than previews; keyboard selection opens the selected room', async () => {
  const dom = environment();
  const W = dom.window;
  const api = W.ChatFixture.build(W.document.body);
  W.eval(source('extension/date-picker.js'));
  W.eval(source('extension/content.js'));
  const control = W.RCSAdapter.query('[data-rcs-ui="list"]', api.nav).shadowRoot;
  const input = control.querySelector('input');
  input.value = 'coffee';
  input.dispatchEvent(new W.Event('input'));
  await tick(170);
  assert.equal(control.querySelectorAll('.result').length, 0);
  input.value = 'alex';
  input.dispatchEvent(new W.Event('input'));
  await tick(170);
  assert.equal(control.querySelectorAll('.result').length, 2);
  input.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.equal(control.querySelector('.result.active .name').textContent, 'alex_morgan');
  input.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(api.active.id, 'alex');
  input.value = 'jules';
  input.dispatchEvent(new W.Event('input'));
  await tick(170);
  control.querySelector('.result').click();
  await tick();
  assert.equal(api.active.id, 'jules');
  assert.equal(control.querySelector('.panel').hidden, true);
  assert.equal(W.RCSAdapter.queryAll('[data-rcs-ui="list"]', api.nav).length, 1);
  dom.window.close();
});
test('message search finds and jumps to matches, clears, and resets when a reused room changes', async (t) => {
  const dom = environment();
  t.after(() => dom.window.close());
  const W = dom.window;
  const api = W.ChatFixture.build(W.document.body);
  W.eval(source('extension/date-picker.js'));
  W.eval(source('extension/content.js'));
  const scroller = W.RCSAdapter.query('rs-virtual-scroll-dynamic', api.room);
  Object.defineProperties(scroller, { scrollHeight: { value: 800 }, clientHeight: { value: 200 } });
  scroller.getBoundingClientRect = () => ({ top: 0, height: 200 });
  for (const { element } of W.RCSAdapter.messages(api.room))
    element.getBoundingClientRect = () => ({ top: 300, height: 50 });
  const trigger = W.RCSAdapter.query('[data-rcs-ui="message-trigger"]', api.room).shadowRoot.querySelector(
    'button'
  );
  trigger.click();
  const host = W.RCSAdapter.query('[data-rcs-ui="messages"]', api.room);
  const control = host.shadowRoot;
  const input = control.querySelector('input');
  assert.equal(host.parentElement.localName, 'main');
  assert.equal(host.hidden, false);
  input.value = 'coffee';
  input.dispatchEvent(new W.Event('input'));
  await tick(170);
  assert.equal(control.querySelectorAll('.result').length, 2);
  assert.ok(control.querySelector('mark'));
  input.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  assert.equal(control.querySelector('.result.active'), control.querySelectorAll('.result')[1]);
  assert.match(control.querySelector('[role=status]').textContent, /2 results/);
  assert.equal(scroller.scrollTop, 0);
  assert.equal(control.querySelector('.panel').hidden, false);
  input.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(scroller.scrollTop, 225);
  control.querySelector('[aria-label="Clear search"]').click();
  assert.equal(input.value, '');
  assert.equal(control.querySelector('.panel').hidden, false);
  assert.equal(control.querySelectorAll('.result').length, 6);
  input.value = 'coffee';
  input.dispatchEvent(new W.Event('input'));
  await tick(170);
  api.select('jules');
  await tick();
  const next = W.RCSAdapter.query('[data-rcs-ui="messages"]', api.room).shadowRoot;
  assert.equal(next.querySelector('input').value, '');
  W.RCSAdapter.query('[data-rcs-ui="message-trigger"]', api.room).shadowRoot.querySelector('button').click();
  next.querySelector('input').value = 'coffee';
  next.querySelector('input').dispatchEvent(new W.Event('input'));
  await tick(170);
  assert.equal(next.querySelectorAll('.result').length, 0);
  dom.window.close();
});
test('messages that unload from a virtual timeline remain searchable without retaining their DOM', async () => {
  const dom = environment();
  const W = dom.window;
  const api = W.ChatFixture.build(W.document.body);
  W.eval(source('extension/date-picker.js'));
  W.eval(source('extension/content.js'));
  const old = W.RCSAdapter.messages(api.room)[2];
  old.element.remove();
  await tick();
  W.RCSAdapter.query('[data-rcs-ui="message-trigger"]', api.room).shadowRoot.querySelector('button').click();
  const control = W.RCSAdapter.query('[data-rcs-ui="messages"]', api.room).shadowRoot;
  const input = control.querySelector('input');
  input.value = 'grab';
  input.dispatchEvent(new W.Event('input'));
  await tick(170);
  assert.equal(control.querySelectorAll('.result').length, 1);
  control.querySelector('.result').click();
  assert.match(control.querySelector('[role="status"]').textContent, /connected/);
  api.appendMessage('alex_morgan', 'A new coffee message', 'new-live-id');
  await tick();
  input.value = 'coffee';
  input.dispatchEvent(new W.Event('input'));
  await tick(170);
  assert.equal(control.querySelectorAll('.result').length, 3);
  dom.window.close();
});
test('room snippets fit narrow results around a deep URL match and retain nodes through unrelated live activity', async () => {
  const dom = environment();
  const W = dom.window;
  const api = W.ChatFixture.build(W.document.body);
  const text =
    'Opening context '.repeat(35) + 'https://example.com/' + 'a'.repeat(70) + 'MATCHPOINT' + 'z'.repeat(60);
  api.appendMessage('alex_morgan', text, 'deep-link');
  W.eval(source('extension/date-picker.js'));
  W.eval(source('extension/content.js'));
  W.RCSAdapter.query('[data-rcs-ui="message-trigger"]', api.room).shadowRoot.querySelector('button').click();
  const control = W.RCSAdapter.query('[data-rcs-ui="messages"]', api.room).shadowRoot;
  const results = control.querySelector('.results');
  results.getBoundingClientRect = () => ({ width: 300 });
  const input = control.querySelector('input');
  input.value = 'MATCHPOINT';
  input.dispatchEvent(new W.Event('input'));
  await tick(170);
  const preview = control.querySelector('.preview'),
    mark = preview.querySelector('mark');
  assert.equal(mark.textContent, 'MATCHPOINT');
  assert.ok(preview.textContent.length <= 135);
  assert.ok(preview.textContent.startsWith('…'));
  api.appendMessage('alex_morgan', 'Unrelated live message', 'unrelated');
  await tick();
  assert.equal(control.querySelector('.preview'), preview);
  assert.equal(preview.querySelector('mark'), mark);
  dom.window.close();
});
test('untrusted message text renders as text and never becomes HTML', async () => {
  const dom = environment();
  const W = dom.window;
  const api = W.ChatFixture.build(W.document.body);
  api.appendMessage('alex_morgan', '<img src=x onerror=alert(1)> coffee', 'xss');
  W.eval(source('extension/date-picker.js'));
  W.eval(source('extension/content.js'));
  W.RCSAdapter.query('[data-rcs-ui="message-trigger"]', api.room).shadowRoot.querySelector('button').click();
  const control = W.RCSAdapter.query('[data-rcs-ui="messages"]', api.room).shadowRoot;
  const input = control.querySelector('input');
  input.value = 'onerror';
  input.dispatchEvent(new W.Event('input'));
  await tick(170);
  assert.equal(control.querySelectorAll('.result img').length, 0);
  assert.match(control.querySelector('.preview').textContent, /<img/);
  dom.window.close();
});
test('floating chat inside an anonymous shell works, minimized search restores and focuses the list', async () => {
  const dom = environment();
  const W = dom.window;
  const shell = W.document.createElement('div');
  W.document.body.append(shell);
  const root = shell.attachShadow({ mode: 'open' });
  const resizable = W.document.createElement('div');
  resizable.id = 'resizable';
  root.append(resizable);
  const api = W.ChatFixture.build(resizable, { compact: true });
  assert.equal(W.document.querySelector('rs-app'), null);
  W.eval(source('extension/date-picker.js'));
  W.eval(source('extension/content.js'));
  assert.equal(W.RCSAdapter.queryAll('[data-rcs-ui="list"]', api.app).length, 1);
  resizable.hidden = true;
  const bar = W.document.createElement('div');
  const restore = W.document.createElement('button');
  restore.setAttribute('aria-label', 'Maximize chat view');
  bar.append(restore);
  root.append(bar);
  restore.addEventListener('click', () => {
    resizable.hidden = false;
    bar.remove();
  });
  await tick();
  assert.equal(W.RCSAdapter.queryAll('[data-rcs-ui="list"]', api.app).length, 0);
  const shortcut = root.querySelector('[data-rcs-ui="minimized-search"]');
  assert.ok(shortcut);
  shortcut.shadowRoot.querySelector('button').click();
  await tick();
  const control = W.RCSAdapter.query('[data-rcs-ui="list"]', api.nav).shadowRoot;
  assert.equal(control.activeElement, control.querySelector('input'));
  assert.equal(root.querySelector('[data-rcs-ui="minimized-search"]'), null);
  assert.equal(W.RCSAdapter.queryAll('[data-rcs-ui="message-trigger"]', api.room).length, 1);
  dom.window.close();
});
test('nothing mounts on an unrelated Reddit feed or thread', () => {
  const dom = environment();
  dom.window.document.body.innerHTML = '<main><header>Post</header><p>A normal Reddit post</p></main>';
  dom.window.eval(source('extension/content.js'));
  assert.equal(dom.window.document.querySelector('[data-rcs-ui]'), null);
  dom.window.close();
});
test('username search keeps its header anchor while the native scroller hydrates', async () => {
  const dom = environment();
  const W = dom.window;
  const api = W.ChatFixture.build(W.document.body);
  const scroller = api.nav.shadowRoot.querySelector('rs-virtual-scroll');
  scroller.remove();
  W.eval(source('extension/date-picker.js'));
  W.eval(source('extension/content.js'));
  const host = W.RCSAdapter.query('[data-rcs-ui="list"]', api.nav);
  const header = api.nav.shadowRoot.querySelector('.nav-head');
  assert.equal(host.previousElementSibling, header);
  api.nav.shadowRoot.append(scroller);
  await tick();
  assert.equal(host.previousElementSibling, header);
  assert.ok(host.previousElementSibling);
  assert.equal(api.nav.shadowRoot.querySelectorAll('[data-rcs-ui="list"]').length, 1);
  dom.window.close();
});
test('opaque server sender IDs do not replace an already known native author name', (t) => {
  const dom = environment();
  t.after(() => dom.window.close());
  const index = new dom.window.RCSCore.MessageIndex(Infinity);
  index.upsert(
    'room',
    [
      {
        id: 'known',
        text: 'coffee',
        author: 'alex_morgan',
        sender: '@t2_alex:reddit.com',
        avatar: 'https://example.com/avatar.png'
      }
    ],
    { dom: true }
  );
  index.upsert(
    'room',
    [
      {
        id: 'known',
        text: 'coffee',
        author: '@t2_alex:reddit.com',
        sender: '@t2_alex:reddit.com',
        avatar: ''
      }
    ],
    { authoritative: true }
  );
  const hit = index.search('room', 'coffee')[0];
  assert.equal(hit.author, 'alex_morgan');
  assert.equal(hit.avatar, 'https://example.com/avatar.png');
});
test('arrow keys within focused result rows change selection and keep the menu open until Enter', async (t) => {
  const dom = environment();
  t.after(() => dom.window.close());
  const W = dom.window,
    api = W.ChatFixture.build(W.document.body);
  W.eval(source('extension/date-picker.js'));
  W.eval(source('extension/content.js'));
  const scroller = W.RCSAdapter.query('rs-virtual-scroll-dynamic', api.room);
  Object.defineProperties(scroller, { scrollHeight: { value: 800 }, clientHeight: { value: 200 } });
  scroller.getBoundingClientRect = () => ({ top: 0, height: 200 });
  for (const { element } of W.RCSAdapter.messages(api.room))
    element.getBoundingClientRect = () => ({ top: 300, height: 50 });
  W.RCSAdapter.query('[data-rcs-ui="message-trigger"]', api.room).shadowRoot.querySelector('button').click();
  const root = W.RCSAdapter.query('[data-rcs-ui="messages"]', api.room).shadowRoot,
    input = root.querySelector('input');
  input.value = 'coffee';
  input.dispatchEvent(new W.Event('input'));
  await tick(170);
  input.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  const first = root.querySelector('.result.active');
  first.focus();
  first.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.equal(root.querySelector('.result.active'), root.querySelectorAll('.result')[1]);
  assert.equal(root.activeElement, root.querySelector('.result.active'));
  assert.equal(root.querySelector('.panel').hidden, false);
  assert.equal(scroller.scrollTop, 0);
  root.activeElement.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(root.querySelector('.panel').hidden, true);
  assert.equal(scroller.scrollTop, 225);
});
test('authoritative replacement preserves known native identities and shares them only by verified sender', (t) => {
  const dom = environment();
  t.after(() => dom.window.close());
  const index = new dom.window.RCSCore.MessageIndex(Infinity);
  index.upsert(
    'room',
    [
      {
        id: 'named',
        text: 'old body',
        author: 'alex_morgan',
        sender: '@t2_alex:reddit.com',
        avatar: 'https://example.com/alex.png'
      },
      { id: 'remove', text: 'stale body', author: 'Other', sender: '@t2_other:reddit.com' }
    ],
    { dom: true }
  );
  index.replace('room', [
    { id: 'named', text: 'edited body', author: '@t2_alex:reddit.com', sender: '@t2_alex:reddit.com' },
    { id: 'grouped', text: 'next message', author: '@t2_alex:reddit.com', sender: '@t2_alex:reddit.com' },
    { id: 'unresolved', text: 'unknown message', author: '@t2_new:reddit.com', sender: '@t2_new:reddit.com' }
  ]);
  assert.equal(index.rooms.get('room').has('remove'), false);
  assert.equal(index.rooms.get('room').get('named').text, 'edited body');
  for (const id of ['named', 'grouped']) {
    assert.equal(index.rooms.get('room').get(id).author, 'alex_morgan');
    assert.equal(index.rooms.get('room').get(id).avatar, 'https://example.com/alex.png');
  }
  assert.equal(index.rooms.get('room').get('unresolved').author, '@t2_new:reddit.com');
  index.upsert('room', [{ id: 'named', text: 'changed sender', sender: '@t2_new:reddit.com' }], {
    authoritative: true
  });
  assert.equal(index.rooms.get('room').get('named').author, '');
  assert.equal(index.rooms.get('room').get('named').avatar, '');
});
test('the signed-in sender stays You through later DOM username refreshes and replacement', (t) => {
  const dom = environment();
  t.after(() => dom.window.close());
  const index = new dom.window.RCSCore.MessageIndex(Infinity),
    sender = '@t2_me:reddit.com';
  index.upsert(
    'room',
    [
      {
        id: 'self',
        text: 'hello',
        author: 'You',
        authorSelf: true,
        sender,
        avatar: 'https://example.com/self.png'
      }
    ],
    { authoritative: true }
  );
  index.upsert('room', [{ id: 'self', text: 'hello', author: 'example_user', sender }], { dom: true });
  assert.equal(index.search('room', 'hello')[0].author, 'You');
  index.replace('room', [{ id: 'self', text: 'hello', author: '@t2_me:reddit.com', sender }]);
  assert.equal(index.search('room', 'hello')[0].author, 'You');
  assert.equal(index.search('room', 'hello')[0].avatar, 'https://example.com/self.png');
  index.upsert('room', [{ id: 'next-self', text: 'next', author: 'example_user', sender }], { dom: true });
  assert.equal(index.search('room', 'next')[0].author, 'You');
});

test('native chat navigation references remain usable after a metadata merge', (t) => {
  const dom = environment();
  t.after(() => dom.window.close());
  const { document, RCSAdapter: A } = dom.window;
  const row = document.createElement('rs-rooms-nav-room');
  row.setAttribute('room-id', 'fixture');
  row.setAttribute('display-name', 'Example');
  const link = document.createElement('a');
  link.href = '/chat/room/fixture';
  row.append(link);
  document.body.append(row);
  const record = { ...A.retainConversation(A.conversation(row)), lastSeq: 2 };
  assert.equal(A.conversationNode(record), row);
  assert.equal(A.conversationNode(record, 'link'), link);
  const serialized = structuredClone(record);
  assert.equal(serialized.name, 'Example');
  assert.equal(A.conversationNode(serialized), undefined);
});

test('compact match previews preserve exact excerpts across widths and keep deep Unicode highlights', (t) => {
  const dom = environment();
  t.after(() => dom.window.close());
  const C = dom.window.RCSCore;
  const texts = [
    'old lead '.repeat(180) + 'café and milk ' + 'tail '.repeat(100),
    'old lead '.repeat(180) + 'café at the very end',
    'café early ' + 'tail '.repeat(100),
    'a prefix '.repeat(50) + 'ＨＩ near Café ' + 'tail '.repeat(60),
    ' '.repeat(500) + 'café' + ' cafés'.repeat(150)
  ];
  for (const text of texts) {
    const query = 'café OR hi',
      record = { text },
      options = { wholeWord: true, sort: 'relevant' };
    const saved = C.keepSearchPreview(record, query, options);
    assert.ok(saved.text.length <= 320);
    assert.equal(saved.searchPreview.length, text.length);
    assert.equal(saved.searchScore, C.relevanceScore(text, query, options));
    for (const max of [20, 48, 60, 113, 220, 240]) {
      assert.deepEqual(
        C.searchExcerpt(saved, query, { ...options, max }),
        C.excerpt(text, query, { ...options, max })
      );
    }
  }
});
