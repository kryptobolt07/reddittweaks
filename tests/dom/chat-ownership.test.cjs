const { withRuntime } = require('../helpers/runtime.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { JSDOM } = require('jsdom');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const source = (file) => readFileSync(join(__dirname, '../..', file), 'utf8');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, label) => {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await wait(1);
  }
  throw Error('Timed out: ' + label);
};
const ME = '@t2_me:reddit.com',
  OLD = '@t2_old:reddit.com',
  FRIEND = '@t2_friend:reddit.com';
const LAST = 'rt-chat-cache-owner',
  ROOMS = 'rt-chat-rooms-v1';
const STORES = ['sync', 'account_data', 'rooms', 'room_state', 'room_timeline'];
const message = (id, room_id, sender = FRIEND, seq = 1) => ({
  event_id: id,
  room_id,
  type: 'm.room.message',
  seq_id: seq,
  sender,
  origin_server_ts: 1700000000000 + seq,
  content: { body: 'synthetic ' + id }
});
const jwt = (aid) =>
  ['x', Buffer.from(JSON.stringify({ aid, lid: aid })).toString('base64url'), 'y'].join('.');
function openCache(idb) {
  return new Promise((resolve, reject) => {
    const open = idb.open('reddit-chat-store', 1);
    open.onupgradeneeded = () => {
      const db = open.result;
      db.createObjectStore('sync');
      db.createObjectStore('account_data', { keyPath: ['room_id', 'event_type'] });
      db.createObjectStore('rooms', { keyPath: 'room_id' });
      db.createObjectStore('room_state', { keyPath: ['room_id', 'event_type', 'state_key'] });
      db.createObjectStore('room_timeline', {
        keyPath: ['room_id', 'scope', 'parent_id', 'seq_id']
      }).createIndex('room_timeline@sender_id', 'sender_id');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}
const put = (db, name, ...rows) =>
  new Promise((resolve) => {
    const tx = db.transaction(name, 'readwrite');
    for (const row of rows) tx.objectStore(name).put(...(name === 'sync' ? [row, 'sync'] : [row]));
    tx.oncomplete = resolve;
  });
const row = (id, room, sender = FRIEND, seq = 1) => ({
  room_id: room,
  scope: '',
  parent_id: '',
  seq_id: seq,
  sender_id: sender,
  content: message(id, room, sender, seq)
});
const count = (db, name) =>
  new Promise((resolve) => {
    const request = db.transaction(name).objectStore(name).count();
    request.onsuccess = () => resolve(request.result);
  });
function emitter(client) {
  const handlers = new Map();
  client.on = (name, fn) => {
    if (!handlers.has(name)) handlers.set(name, new Set());
    handlers.get(name).add(fn);
  };
  client.off = (name, fn) => handlers.get(name)?.delete(fn);
  client.emit = (name, ...args) => {
    for (const fn of handlers.get(name) || []) fn(...args);
  };
}
function page(t) {
  const dom = new JSDOM('<!doctype html><body></body>', {
      url: 'https://www.reddit.com/chat/',
      runScripts: 'outside-only',
      pretendToBeVisual: true
    }),
    W = dom.window;
  t.after(() => dom.window.close());
  W.indexedDB = new IDBFactory();
  W.IDBKeyRange = IDBKeyRange;
  W.eval(source('extension/chat-ownership.js'));
  return W;
}
const fakeClient = (owner = ME, extra = {}) => {
  const client = {
    getUserId: () => owner,
    getRooms: () => [],
    getRoom: () => null,
    store: { backend: {} },
    ...extra
  };
  emitter(client);
  return client;
};

// ---- The cache ----
function host(W, client) {
  W.eval(source('extension/chat-cache-read.js'));
  const order = [];
  class Host extends W.HTMLElement {
    startSync() {
      order.push('start');
      return 'started';
    }
    pauseSync() {}
  }
  W.customElements.define('rs-matrix-client', Host);
  const element = W.document.createElement('rs-matrix-client');
  element.client = client;
  W.document.body.append(element);
  return { element, order };
}
test('chat starting under another account empties Reddit’s chat cache first, every table, and in place', async (t) => {
  const W = page(t),
    db = await openCache(W.indexedDB);
  await put(db, 'sync', { next: 1 });
  await put(db, 'account_data', { room_id: '', event_type: 'm.direct' });
  await put(db, 'rooms', { room_id: '!a' });
  await put(db, 'room_state', { room_id: '!a', event_type: 'm.room.member', state_key: OLD });
  await put(db, 'room_timeline', row('$a', '!a', OLD));
  W.localStorage.setItem(LAST, 't2_old');
  const { element, order } = host(W, fakeClient());
  // Another tab still has the database open: that must not hold anything up.
  const first = element.startSync(),
    second = element.startSync();
  assert.deepEqual(order, [], 'nothing starts while the cache is being emptied');
  await first;
  await second;
  assert.deepEqual(order, ['start', 'start']);
  for (const name of STORES) assert.equal(await count(db, name), 0, name);
  assert.equal(W.localStorage.getItem(LAST), 't2_me');
  await put(db, 'rooms', { room_id: '!mine' });
  assert.equal(element.startSync(), 'started', 'later starts do not wait');
  assert.equal(await count(db, 'rooms'), 1);
  db.close();
});
test('the same account never waits and keeps its cache; the first run only notes the account', async (t) => {
  for (const last of ['t2_me', null]) {
    const W = page(t),
      db = await openCache(W.indexedDB);
    await put(db, 'rooms', { room_id: '!a' });
    if (last) W.localStorage.setItem(LAST, last);
    const { element, order } = host(W, fakeClient());
    assert.equal(element.startSync(), 'started');
    assert.deepEqual(order, ['start']);
    await wait(20);
    assert.equal(await count(db, 'rooms'), 1);
    assert.equal(W.localStorage.getItem(LAST), 't2_me');
    db.close();
  }
});
test('no cache yet: none is created for Reddit to trip over', async (t) => {
  const W = page(t);
  W.localStorage.setItem(LAST, 't2_old');
  const { element } = host(W, fakeClient());
  await element.startSync();
  assert.deepEqual(await W.indexedDB.databases(), []);
  assert.equal(W.localStorage.getItem(LAST), 't2_me');
});
test('a cache that cannot be emptied never blocks chat, is not wiped later, and is tried again next time', async (t) => {
  const W = page(t),
    db = await openCache(W.indexedDB);
  await put(db, 'rooms', { room_id: '!a' });
  W.localStorage.setItem(LAST, 't2_old');
  const real = W.setTimeout.bind(W);
  W.setTimeout = (fn, ms, ...args) => real(fn, ms === 3000 ? 30 : ms, ...args);
  // Another tab is in the middle of a long write, so ours cannot run.
  const busy = db.transaction('rooms', 'readwrite');
  let hold = true;
  (function again() {
    const r = busy.objectStore('rooms').count();
    r.onsuccess = () => {
      if (hold) again();
    };
  })();
  const { element, order } = host(W, fakeClient());
  await element.startSync();
  assert.deepEqual(order, ['start']);
  assert.equal(W.localStorage.getItem(LAST), 't2_old');
  hold = false;
  await wait(40);
  assert.equal(await count(db, 'rooms'), 1, 'the clear that came too late was given up');
  db.close();
  W.setTimeout = real;
  const next = fakeClient();
  element.client = next;
  await element.startSync();
  assert.equal(W.localStorage.getItem(LAST), 't2_me');
});
test('an already open cache, a signed-out client and broken storage start unchanged', async (t) => {
  const W = page(t);
  W.localStorage.setItem(LAST, 't2_old');
  const { element, order } = host(W, fakeClient(ME, { store: { backend: { db: {} } } }));
  assert.equal(element.startSync(), 'started');
  assert.equal(W.localStorage.getItem(LAST), 't2_old');
  element.client = fakeClient(null);
  assert.equal(element.startSync(), 'started');
  W.indexedDB.open = () => {
    throw Error('denied');
  };
  element.client = fakeClient();
  await element.startSync();
  assert.equal(order.length, 3);
  assert.equal(W.localStorage.getItem(LAST), 't2_old');
});
test('the first signed-in page notes the account, so the very first switch clears too', async (t) => {
  const dom = new JSDOM('<shreddit-app user-logged-in="true" logged-in-user-id="t2_old"></shreddit-app>', {
      url: 'https://www.reddit.com/',
      runScripts: 'outside-only',
      pretendToBeVisual: true
    }),
    W = dom.window;
  t.after(() => W.close());
  W.__rtAccountSwitcherTest = true;
  W.chrome = { runtime: { id: 'x', sendMessage: (m, done) => done({ ok: true }) } };
  W.eval(withRuntime(source('extension/account-switcher.js')));
  const s = new W.RTAccountSwitcher.Switcher({ send: async () => ({ ok: true }) });
  await wait(10);
  assert.equal(W.localStorage.getItem(LAST), 't2_old');
  W.document.querySelector('shreddit-app').setAttribute('logged-in-user-id', 't2_me');
  await wait(20);
  assert.equal(
    W.localStorage.getItem(LAST),
    't2_old',
    'a switch does not overwrite it: chat clears and then notes the new account'
  );
  s.destroy?.();
});

// ---- The rooms ----
function room(id, { events = [], member = null } = {}) {
  return {
    roomId: id,
    name: id,
    events,
    getLiveTimeline: () => ({ getEvents: () => events }),
    getThreads: () => [],
    getMembers: () => [{ userId: FRIEND, name: 'friend_name', membership: 'join', events: {} }],
    getMember: (who) =>
      member && who === ME ? { userId: ME, membership: 'join', events: { member: {} } } : null,
    getMyMembership: () => 'join',
    getStateEvents: () => null
  };
}
// Rooms are in the cache before chat starts; `live` adds what the first real sync brings.
function chat(t, { rooms = [], token, seed } = {}) {
  const W = page(t);
  seed?.(W);
  W.eval(source('demo/fixture.js'));
  for (const file of ['extension/history-store.js', 'extension/native-identities.js'])
    W.eval(withRuntime(source(file)));
  const api = W.ChatFixture.build(W.document.body),
    client = api.app.querySelector('rs-matrix-client').client;
  const list = [...rooms],
    batches = [],
    connected = [];
  client.getUserId = () => ME;
  client.getRooms = () => list;
  client.getRoom = (id) => list.find((r) => r.roomId === id) || null;
  client.getAccountData = () => null;
  if (token) client.http.opts = { accessToken: token };
  emitter(client);
  W.RCSChatOwnership.track(client);
  client.emit('sync', 'PREPARED', null, { fromCache: true });
  W.document.addEventListener('rcs-message-cache-batch', (event) => batches.push(JSON.parse(event.detail)));
  W.document.addEventListener('rcs-message-cache-connected', (event) =>
    connected.push(JSON.parse(event.detail))
  );
  // The isolated half: chat search on, every request granted.
  let enabled = true;
  W.document.addEventListener('rcs-store-control-request', (event) => {
    const { id, owner, action } = JSON.parse(event.detail);
    W.document.dispatchEvent(
      new W.CustomEvent('rcs-store-control-response', {
        detail: JSON.stringify({ ok: enabled, id, owner, action, rooms: {} })
      })
    );
  });
  W.document.addEventListener('rcs-traffic-request', (event) => {
    const { id } = JSON.parse(event.detail);
    W.document.dispatchEvent(
      new W.CustomEvent('rcs-traffic-response', { detail: JSON.stringify({ ok: true, id, token: 't' }) })
    );
  });
  W.document.addEventListener('rcs-message-cache-flush', (event) => {
    const { id, owner } = JSON.parse(event.detail);
    W.document.dispatchEvent(
      new W.CustomEvent('rcs-message-cache-flushed', { detail: JSON.stringify({ ok: true, id, owner }) })
    );
  });
  const real = W.setTimeout.bind(W);
  W.setTimeout = (fn, ms, ...args) =>
    real(fn, ms === 3000 ? 15 : ms === 400 ? 10 : ms === 500 ? 5 : ms, ...args);
  W.eval(source('extension/page-bridge.js'));
  W.eval(source('extension/data-client.js'));
  W.document.dispatchEvent(new W.CustomEvent('rcs-message-cache-listening'));
  const ids = () => batches.flatMap((b) => b.events.map((e) => e.event_id)),
    people = () => batches.flatMap((b) => b.identities.map((p) => p.id));
  const sync = () => client.emit('sync', 'PREPARED', 'PREPARED', {});
  return {
    W,
    client,
    list,
    batches,
    connected,
    ids,
    people,
    sync,
    request: (m, o) => W.RCSData.request(m, o),
    disable() {
      enabled = false;
    },
    saved: () => JSON.parse(W.localStorage.getItem(ROOMS) || 'null')
  };
}
const ready = async (env) => {
  await env.request('identity-context').promise;
  await wait(30);
};

test('the previous account’s cached rooms save nothing: no messages, people, chat list or live events', async (t) => {
  const theirs = room('!theirs', {
    events: [message('$1', '!theirs', OLD), message('$2', '!theirs', FRIEND, 2)]
  });
  const env = chat(t, { rooms: [theirs] });
  await ready(env);
  env.sync();
  await wait(30);
  const live = message('$3', '!theirs', FRIEND, 3);
  theirs.events.push(live);
  env.client.emit('Room.timeline', live, theirs);
  env.client.emit('event', live);
  env.client.emit('RoomMember.name', {
    event: {
      type: 'm.room.member',
      room_id: '!theirs',
      event_id: '$m',
      state_key: FRIEND,
      sender: FRIEND,
      content: { displayname: 'friend_name' }
    }
  });
  env.client.emit('RoomState.events', {
    event: {
      type: 'm.room.member',
      room_id: '!theirs',
      event_id: '$m',
      state_key: FRIEND,
      sender: FRIEND,
      content: { displayname: 'friend_name' }
    },
    getRoomId: () => '!theirs'
  });
  // real-time: page save/release timers share turns with fake-indexeddb, which runs on Node's real timers
  await wait(60);
  assert.deepEqual(env.ids(), []);
  assert.deepEqual(env.people(), []);
  const context = await env.request('directory-context').promise;
  assert.deepEqual([...context.ids], []);
  assert.deepEqual(Object.keys(context.roomMeta), []);
  assert.deepEqual([...env.W.RCSChatOwnership.held(env.client)], ['!theirs']);
});
test('every proof releases a room: membership, an own message, the server’s first sync, a server reply', async (t) => {
  const member = room('!member', { events: [message('$member', '!member')], member: true }),
    own = room('!own', { events: [message('$own', '!own', ME), message('$own2', '!own', FRIEND, 2)] }),
    listed = room('!listed', { events: [message('$listed', '!listed')] }),
    theirs = room('!theirs', { events: [message('$theirs', '!theirs')] });
  const env = chat(t, { rooms: [member, own, listed, theirs] });
  let answer;
  const gate = new Promise((resolve) => (answer = resolve));
  env.client.getRoomList = async (options) => (
    await gate,
    {
      rooms: options.next_batch ? [{ room_id: '!listed' }] : [{ room_id: '!other' }],
      ...(options.next_batch ? {} : { next_batch: '2' })
    }
  );
  await ready(env);
  assert.deepEqual(env.ids().sort(), ['$member', '$own', '$own2']);
  // Not in the cache when the real sync arrived, so the server sent it.
  env.list.push(room('!new', { events: [message('$new', '!new')] }));
  env.sync();
  await wait(20);
  assert.ok(env.ids().includes('$new'));
  assert.equal(env.ids().includes('$listed'), false);
  answer();
  await until(() => env.ids().includes('$listed'), 'the held room the server lists is captured');
  // real-time: page save/release timers share turns with fake-indexeddb, which runs on Node's real timers
  await wait(60);
  assert.equal(env.ids().includes('$theirs'), false);
  assert.deepEqual([...env.W.RCSChatOwnership.held(env.client)], ['!theirs']);
});
test('a live event proves nothing on its own, unless this account sent it', async (t) => {
  const a = room('!a'),
    b = room('!b'),
    env = chat(t, { rooms: [a, b] });
  await ready(env);
  env.client.emit('event', message('$a', '!a'));
  env.client.emit('event', message('$b', '!b', ME));
  await wait(20);
  assert.deepEqual(env.ids(), ['$b']);
});
test('the server is asked once, remembers its answer across pages, and again only for new held rooms', async (t) => {
  let asked = 0;
  const storage = {};
  const open = (rooms, keep = true) => {
    const env = chat(t, {
      rooms,
      seed: (W) => {
        if (keep) for (const [k, v] of Object.entries(storage)) W.localStorage.setItem(k, v);
      }
    });
    env.client.getRoomList = async () => {
      asked++;
      return { rooms: [{ room_id: '!listed' }] };
    };
    return env;
  };
  const listed = () => room('!listed', { events: [message('$listed', '!listed')] }),
    theirs = () => room('!theirs', { events: [message('$theirs', '!theirs')] });
  const one = open([listed(), theirs()]);
  await ready(one);
  one.sync();
  await until(() => one.ids().includes('$listed'), 'first answer');
  // real-time: page save/release timers share turns with fake-indexeddb, which runs on Node's real timers
  await wait(60);
  one.sync();
  // real-time: page save/release timers share turns with fake-indexeddb, which runs on Node's real timers
  await wait(60);
  assert.equal(asked, 1);
  storage[ROOMS] = one.W.localStorage.getItem(ROOMS);
  assert.equal(
    JSON.stringify(storage).includes('!listed'),
    false,
    'room ids are not kept in the page in the clear'
  );
  const two = open([listed(), theirs()]);
  await ready(two);
  assert.deepEqual(two.ids(), ['$listed'], 'known rooms are captured at once on the next page');
  two.sync();
  // real-time: page save/release timers share turns with fake-indexeddb, which runs on Node's real timers
  await wait(80);
  assert.equal(asked, 1);
  const three = open([listed(), theirs(), room('!third', { events: [message('$third', '!third')] })]);
  await ready(three);
  three.sync();
  // real-time: page save/release timers share turns with fake-indexeddb, which runs on Node's real timers
  await wait(80);
  assert.equal(asked, 2);
  // Another account's notes are never used.
  storage[ROOMS] = JSON.stringify({ ...JSON.parse(storage[ROOMS]), owner: 't2_old' });
  const four = open([listed()]);
  four.client.getRoomList = async () => ({ rooms: [] });
  await ready(four);
  assert.deepEqual(four.ids(), []);
});
test('a failed or odd room list confirms nothing and is asked again; chat search off asks nothing', async (t) => {
  let reply = () => {
      throw Error('offline');
    },
    asked = 0;
  const env = chat(t, { rooms: [room('!a', { events: [message('$a', '!a')] })] });
  env.client.getRoomList = async () => {
    asked++;
    return reply();
  };
  let ahead = 0;
  const now = env.W.Date.now.bind(env.W.Date);
  env.W.Date.now = () => now() + ahead;
  await ready(env);
  env.sync();
  await until(() => asked === 1, 'asked');
  await wait(40);
  assert.deepEqual(env.ids(), []);
  env.sync();
  env.sync();
  await wait(40);
  assert.equal(asked, 1, 'one read, and no repeat right after a failure');
  ahead += 300001;
  reply = () => ({ rooms: 'nonsense' });
  env.sync();
  await until(() => asked === 2, 'asked again');
  await wait(40);
  assert.equal(env.W.RCSChatOwnership.needsCheck(env.client), true, 'no answer is not an answer');
  ahead += 300001;
  reply = () => ({ rooms: [{ room_id: '!a' }] });
  env.sync();
  await until(() => env.ids().includes('$a'), 'confirmed');
  const off = chat(t, { rooms: [room('!a')] });
  off.disable();
  let calls = 0;
  off.client.getRoomList = async () => {
    calls++;
    return { rooms: [] };
  };
  await ready(off);
  off.sync();
  // real-time: page save/release timers share turns with fake-indexeddb, which runs on Node's real timers
  await wait(80);
  assert.equal(calls, 0);
  // An account without any chats answers without a list: that is an answer.
  const none = chat(t, { rooms: [room('!a')] });
  let n = 0;
  none.client.getRoomList = async () => {
    n++;
    return {};
  };
  await ready(none);
  none.sync();
  await until(() => n === 1, 'asked');
  await wait(30);
  none.sync();
  // real-time: page save/release timers share turns with fake-indexeddb, which runs on Node's real timers
  await wait(60);
  assert.equal(n, 1);
  assert.equal(none.W.RCSChatOwnership.needsCheck(none.client), false);
});
test('the cache import holds foreign rooms, takes proven ones, and never calls that import complete', async (t) => {
  const env = chat(t),
    db = await openCache(env.W.indexedDB);
  await put(
    db,
    'room_state',
    { room_id: '!member', event_type: 'm.room.member', state_key: ME },
    { room_id: '!theirs', event_type: 'm.room.member', state_key: OLD }
  );
  await put(
    db,
    'room_timeline',
    row('$m', '!member'),
    row('$o1', '!own'),
    row('$o2', '!own', ME, 2),
    row('$t1', '!theirs', OLD),
    row('$t2', '!theirs', FRIEND, 2)
  );
  env.client.store = { backend: { db } };
  env.client.getRoomList = async () => ({ rooms: [] });
  const result = await env.request('cache-native-history', { owner: ME }).promise;
  assert.deepEqual(env.ids().sort(), ['$m', '$o1', '$o2']);
  assert.equal(result.available, true);
  assert.equal(result.imported, 3);
  assert.equal(result.held, 2);
  assert.equal(env.people().includes(OLD), false);
  // Once the room turns out to be the account's, the cache is read again.
  await ready(env);
  const before = env.connected.length,
    attachment = env.connected.at(-1).attachment;
  env.W.RCSChatOwnership.confirm(env.client, '!theirs');
  await until(
    () => env.connected.length > before && env.connected.at(-1).attachment !== attachment,
    'announced as a new read'
  );
  const again = await env.request('cache-native-history', { owner: ME }).promise;
  assert.equal(again.held, undefined);
  assert.ok(env.ids().includes('$t1') && env.ids().includes('$t2'));
  db.close();
});
test('a saved-messages client does not mark an import with held rooms as complete', async (t) => {
  for (const held of [2, undefined]) {
    const dom = new JSDOM('<!doctype html><body></body>', {
        url: 'https://www.reddit.com/chat/',
        runScripts: 'outside-only'
      }),
      W = dom.window,
      calls = [];
    t.after(() => W.close());
    W.TextEncoder = TextEncoder;
    W.eval(source('extension/search-core.js'));
    W.eval(source('extension/message-store-shared.js'));
    W.eval(source('extension/message-store.js'));
    W.RCSData = {
      request: (method) => ({
        promise: Promise.resolve(
          method === 'identity-context'
            ? { owner: ME }
            : { available: true, imported: 3, ...(held ? { held } : {}) }
        ),
        cancel() {}
      })
    };
    W.chrome = {
      runtime: {
        id: 'x',
        sendMessage: async (m) => {
          calls.push(m.action);
          return { ok: true, owner: ME, settings: {} };
        },
        onMessage: { addListener() {} }
      }
    };
    W.eval(source('extension/message-cache-client.js'));
    await W.RCSMessages.ready();
    assert.equal(calls.includes('mark-native-import-complete'), !held);
  }
});
test('a page handed another account’s token saves nothing, not even server replies', async (t) => {
  const mine = room('!mine', { events: [message('$mine', '!mine', ME)], member: true });
  const env = chat(t, { rooms: [mine], token: jwt('t2_me') });
  await ready(env);
  assert.deepEqual(env.ids(), ['$mine']);
  env.client.http.opts.accessToken = jwt('t2_old');
  env.client.emit('event', message('$later', '!mine', ME, 9));
  env.client.getRoomList = async () => ({
    rooms: [{ room_id: '!leak', timeline: [message('$leak', '!leak', OLD)], state: [] }]
  });
  await assert.rejects(env.request('conversations').promise);
  await wait(40);
  assert.deepEqual(env.ids(), ['$mine']);
  assert.equal(env.W.RCSChatOwnership.owns(env.client, '!mine'), false);
  assert.equal(env.W.RCSChatOwnership.confirm(env.client, '!x'), false);
  env.client.http.opts.accessToken = jwt('t2_me');
  env.client.emit('event', message('$back', '!mine', FRIEND, 10));
  await wait(20);
  assert.ok(env.ids().includes('$back'));
  // A token that names nobody (cookie sign-in) is not held against the account.
  env.client.http.opts.accessToken = 'opaque';
  assert.equal(env.W.RCSChatOwnership.foreign(env.client), false);
});
test('the chat list is built without the previous account’s rooms, and server-listed rooms enter it', async (t) => {
  const env = chat(t, {
    rooms: [
      room('!theirs', { events: [message('$t', '!theirs')] }),
      room('!mine', { events: [message('$m', '!mine')], member: true })
    ]
  });
  const state = [{ type: 'com.reddit.chat.type', state_key: '', content: { type: 'group' } }];
  env.client.getRoomList = async () => ({
    rooms: [
      { room_id: '!mine', state, timeline: [] },
      { room_id: '!server', state, timeline: [message('$s', '!server')] }
    ]
  });
  env.client.http.authedRequest = async () => ({ chunk: [] });
  await ready(env);
  const records = await env.request('conversations').promise;
  assert.deepEqual([...records].map((r) => r.id).sort(), ['!mine', '!server']);
  assert.ok(env.ids().includes('$s'));
  assert.equal(env.ids().includes('$t'), false);
  const delta = await env.request('conversations', { knownIds: ['!mine', '!server'], changedIds: [] })
    .promise;
  assert.equal(
    [...delta].some((r) => r.id === '!theirs'),
    false
  );
});
test('an account that changes in the same page starts with no rooms of its own yet', async (t) => {
  const W = page(t);
  let owner = ME;
  const client = fakeClient();
  client.getUserId = () => owner;
  W.RCSChatOwnership.confirm(client, '!a');
  assert.equal(W.RCSChatOwnership.owns(client, '!a'), true);
  owner = OLD;
  assert.equal(W.RCSChatOwnership.owns(client, '!a'), false);
});
test('a message the account sent earlier in the room is proof, and an unchanged room is not read again', (t) => {
  const W = page(t);
  let reads = 0;
  const events = [message('$1', '!a')],
    native = {
      roomId: '!a',
      getLiveTimeline: () => ({
        getEvents() {
          reads++;
          return events;
        }
      })
    };
  const client = fakeClient(ME, { getRoom: () => native });
  assert.equal(W.RCSChatOwnership.owns(client, '!a'), false);
  let scans = 0;
  events.some = (...args) => {
    scans++;
    return Array.prototype.some.apply(events, args);
  };
  assert.equal(W.RCSChatOwnership.owns(client, '!a'), false);
  assert.equal(scans, 0);
  events.push(message('$2', '!a', ME, 2));
  assert.equal(W.RCSChatOwnership.owns(client, '!a'), true);
});
test('searching inside a held room saves nothing until the server has answered for it', async (t) => {
  const theirs = room('!theirs', { events: [message('$t', '!theirs')] }),
    env = chat(t, { rooms: [theirs] });
  env.disable();
  await ready(env);
  env.client.http.authedRequest = async () => {
    throw Object.assign(Error('forbidden'), { httpStatus: 403 });
  };
  await assert.rejects(env.request('history', { roomId: '!theirs' }).promise);
  assert.deepEqual(env.ids(), []);
});
test('a room the chat list reply names is proven by that alone', async (t) => {
  const listed = room('!listed', { events: [message('$listed', '!listed')] }),
    env = chat(t, { rooms: [listed] });
  env.disable();
  await ready(env);
  assert.deepEqual(env.ids(), []);
  env.client.getRoomList = async () => ({
    rooms: [
      {
        room_id: '!listed',
        state: [{ type: 'com.reddit.chat.type', state_key: '', content: { type: 'group' } }],
        timeline: []
      }
    ]
  });
  env.client.http.authedRequest = async () => ({ chunk: [] });
  await env.request('conversations').promise;
  await until(() => env.ids().includes('$listed'), 'captured once listed');
});
