const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const A = '@t2_alice:reddit.com',
  B = '@t2_bob:reddit.com',
  C = '@t2_cara:reddit.com';
function env(idb) {
  const ctx = vm.createContext({
    indexedDB: idb,
    IDBKeyRange,
    TextEncoder,
    console,
    setTimeout,
    clearTimeout,
    crypto
  });
  for (const file of ['search-core.js', 'message-store-shared.js', 'message-store.js', 'message-accounts.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension', file), 'utf8'), ctx);
  return {
    Store: ctx.RCSMessageStore.Store,
    M: ctx.RCSMessageStore,
    Accounts: ctx.RCSMessageAccounts.Accounts
  };
}
const msg = (id, room, body, time = 1000, extra = {}) => ({
  event_id: id,
  room_id: room,
  type: 'm.room.message',
  sender: A,
  origin_server_ts: time,
  content: { body },
  ...extra
});
const names = async (idb) => (await idb.databases()).map((db) => db.name).sort();
async function dump(idb, name) {
  const db = await new Promise((resolve, reject) => {
    const open = idb.open(name);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const out = {};
  for (const store of ['accounts', 'rooms', 'msgs', 'rels', 'spans', 'people'])
    out[store] = await new Promise((resolve, reject) => {
      const r = db.transaction(store).objectStore(store).getAll();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  db.close();
  return out;
}
// A shared v2 database as 0.68.0 leaves it: two accounts, edits, redactions, threads, spans and people.
async function seedShared(idb, { rooms = 6, perRoom = 5 } = {}) {
  const { Store } = env(idb),
    old = new Store({ indexedDB: idb, legacyName: null });
  for (const owner of [A, B])
    for (let r = 0; r < rooms; r++) {
      const room = `!r${r}:reddit.com`,
        tag = owner === A ? 'apple' : 'banana',
        events = [];
      for (let i = 0; i < perRoom; i++)
        events.push(
          msg(`$${tag}-${r}-${i}`, room, `${tag} body ${r} ${i}`, 1000 + r * 100 + i, {
            sender: owner,
            seq_id: 'm' + (i + 1)
          })
        );
      await old.ingest({
        owner,
        roomId: room,
        events,
        identities: [
          { id: owner, name: tag + '_name' },
          { id: '@t2_friend:reddit.com', name: 'friend' }
        ],
        span: { p: '', lo: 0, hi: perRoom, tLo: 1000, tHi: 2000, bottom: true, src: 'backfill' }
      });
    }
  await old.ingest({
    owner: A,
    roomId: '!r0:reddit.com',
    events: [
      msg('$edit', '!r0:reddit.com', '* changed', 5000, {
        content: {
          body: '* changed',
          'm.new_content': { body: 'apple changed' },
          'm.relates_to': { rel_type: 'm.replace', event_id: '$apple-0-0' }
        }
      }),
      {
        event_id: '$redact',
        room_id: '!r0:reddit.com',
        type: 'm.room.redaction',
        sender: A,
        origin_server_ts: 6000,
        redacts: '$apple-0-1'
      }
    ]
  });
  await old.importState(A, true);
  (await old.db()).close();
  const before = await dump(idb, 'rcs-chat-v2');
  const own = (owner) => {
    const a = before.accounts.find((acc) => acc.owner === owner).a;
    return Object.fromEntries(
      Object.entries(before).map(([name, rows]) => [name, rows.filter((row) => row.a === a)])
    );
  };
  return { [A]: own(A), [B]: own(B) };
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const everything = async (store, owner) =>
  (await store.search(owner, { query: '', limit: 500 })).records.map((r) => r.id + ':' + r.text).sort();

test('each account has its own database, and a store bound to one account refuses another', async () => {
  const idb = new IDBFactory(),
    { Accounts } = env(idb),
    all = new Accounts({ indexedDB: idb });
  await all.ingest({
    owner: A,
    roomId: '!r:reddit.com',
    events: [msg('$a', '!r:reddit.com', 'alice words')]
  });
  await all.ingest({ owner: B, roomId: '!r:reddit.com', events: [msg('$b', '!r:reddit.com', 'bob words')] });
  assert.deepEqual(
    (await names(idb)).filter((n) => n.startsWith('rcs-chat-v3:')),
    ['rcs-chat-v3:' + A, 'rcs-chat-v3:' + B]
  );
  assert.equal(
    (await names(idb)).includes('rcs-chat-v2'),
    false,
    'a new install never creates the shared database'
  );
  assert.equal((await all.search(A, { query: 'bob' })).total, 0);
  assert.equal((await all.search(B, { query: 'bob' })).total, 1);
  const own = all._own(A);
  await assert.rejects(
    own.ingest({ owner: B, events: [msg('$x', '!r:reddit.com', 'x')] }),
    /another account/
  );
  await assert.rejects(own.search(B, { query: '' }), /another account/);
  await assert.rejects(own.stats(B), /another account/);
  await all.close();
  assert.deepEqual(
    (await dump(idb, 'rcs-chat-v3:' + A)).msgs.map((m) => m.b),
    ['alice words']
  );
});

test('updating moves every row of every account byte for byte, then removes the shared database', async () => {
  const idb = new IDBFactory(),
    before = await seedShared(idb),
    { Accounts } = env(idb),
    all = new Accounts({ indexedDB: idb, batchRows: 4 });
  await all.resume({ recheck: true });
  assert.equal((await names(idb)).includes('rcs-chat-v2'), false);
  assert.equal((await all.stats(A)).nativeImportComplete, true);
  assert.equal((await all.search(A, { query: 'changed' })).total, 1);
  assert.equal((await all.search(A, { query: '"apple body 0 1"' })).total, 0);
  const cov = await all.coverage(B, ['!r2:reddit.com']);
  assert.equal(cov.rooms['!r2:reddit.com'].coverage.complete, true);
  await all.close();
  for (const owner of [A, B]) assert.deepEqual(await dump(idb, 'rcs-chat-v3:' + owner), before[owner]);
});

test('while an account moves, reads answer, saves survive, and changed rooms are copied again', async () => {
  const idb = new IDBFactory();
  await seedShared(idb);
  const { Accounts } = env(idb);
  let all,
    step = 0;
  const seen = [];
  all = new Accounts({ indexedDB: idb, batchRows: 3 });
  const copyTables = all._copyTables.bind(all);
  all._copyTables = async (shared, target, a, task) => {
    const done = copyTables(shared, target, a, task);
    if (target.owner === A) {
      // New text, an edit, a deletion and a new chat arrive while rows are being copied.
      await all.ingest({
        owner: A,
        roomId: '!r0:reddit.com',
        events: [msg('$live', '!r0:reddit.com', 'arrived while moving', 9000)]
      });
      await all.ingest({
        owner: A,
        roomId: '!new:reddit.com',
        events: [msg('$fresh', '!new:reddit.com', 'a new chat', 9001)]
      });
      seen.push(
        (await all.search(A, { query: 'arrived' })).total,
        (await all.room(A, '!r1:reddit.com')).records.length,
        (await all.summaries(A)).summaries.length
      );
    }
    await done;
    if (target.owner === A) {
      await all.ingest({
        owner: A,
        roomId: '!r5:reddit.com',
        events: [
          {
            event_id: '$late',
            room_id: '!r5:reddit.com',
            type: 'm.room.redaction',
            sender: A,
            origin_server_ts: 9500,
            redacts: '$apple-5-0'
          }
        ]
      });
      await all.rememberDimensions({ owner: A, records: [] });
      step++;
    }
  };
  await all.resume();
  assert.equal(step, 1);
  assert.deepEqual(seen, [1, 5, 7]);
  assert.equal((await names(idb)).includes('rcs-chat-v2'), false);
  const ids = await everything(all, A);
  assert.ok(ids.includes('$live:arrived while moving'));
  assert.ok(ids.includes('$fresh:a new chat'));
  assert.equal(
    ids.some((id) => id.startsWith('$apple-5-0:')),
    false,
    'a message deleted during the move stays deleted'
  );
  assert.equal(ids.length, 30 - 2 + 2);
  assert.equal((await all.stats(A)).stats.messages, 30);
  // The index still works for new saves after the switch.
  await all.ingest({
    owner: A,
    roomId: '!r0:reddit.com',
    events: [msg('$after', '!r0:reddit.com', 'after the switch', 9900)]
  });
  assert.equal((await all.search(A, { query: 'after the switch' })).total, 1);
  await all.close();
  assert.equal(
    (await dump(idb, 'rcs-chat-v3:' + A)).msgs.some((m) => m.e === '$apple-5-0'),
    false
  );
});

test('a worker stopped after any transaction of the move loses and duplicates nothing', async () => {
  let finished = false,
    stops = 0;
  for (let budget = 1; !finished; budget++) {
    const idb = new IDBFactory(),
      expected = await seedShared(idb, { rooms: 3, perRoom: 3 });
    const { Accounts } = env(idb);
    const worker = new Accounts({ indexedDB: idb, batchRows: 2 });
    // Every write transaction the move opens counts; past the budget the worker is gone, so each later step fails for good.
    let left = budget,
      dead = false;
    const gate = (store) => {
      const real = store.transaction.bind(store);
      store.transaction = async (stores, mode) => {
        if (mode === 'readwrite' && (dead || left-- <= 0)) {
          dead = true;
          throw Error('worker stopped');
        }
        return real(stores, mode);
      };
      return store;
    };
    const own = worker._own.bind(worker),
      gated = new Set();
    worker._own = (owner) => {
      const store = own(owner);
      if (!gated.has(store)) {
        gated.add(store);
        gate(store);
      }
      return store;
    };
    const open = worker._openShared.bind(worker);
    worker._openShared = async () => {
      const store = await open();
      return store && gate(store);
    };
    for (const name of ['_registryPut', '_registryDelete', '_deleteDatabase']) {
      const real = worker[name].bind(worker);
      worker[name] = async (...args) => {
        if (dead || left-- <= 0) {
          dead = true;
          throw Error('worker stopped');
        }
        return real(...args);
      };
    }
    await worker.resume().catch(() => {});
    finished = !dead;
    stops += dead ? 1 : 0;
    await worker.close().catch(() => {});
    const next = new Accounts({ indexedDB: idb, batchRows: 2 });
    // Readable straight away, whichever database answers, before anything resumes.
    assert.equal((await next.search(A, { query: 'apple' })).total, 8, 'budget ' + budget);
    assert.equal((await next.search(B, { query: 'banana' })).total, 9, 'budget ' + budget);
    await next.resume();
    await next.resume({ recheck: true });
    await next.close();
    assert.equal((await names(idb)).includes('rcs-chat-v2'), false, 'budget ' + budget);
    for (const owner of [A, B])
      assert.deepEqual(await dump(idb, 'rcs-chat-v3:' + owner), expected[owner], 'budget ' + budget);
  }
  assert.ok(stops > 20, 'stopped at ' + stops + ' points');
});

test('a copy that fails or does not match keeps the shared database in use and is retried later', async () => {
  const idb = new IDBFactory();
  await seedShared(idb);
  const { Accounts } = env(idb),
    first = new Accounts({ indexedDB: idb });
  const finish = first._finishCopy.bind(first);
  first._finishCopy = async (owner, ...rest) => {
    if (owner === A) throw Object.assign(Error('full'), { name: 'QuotaExceededError' });
    return finish(owner, ...rest);
  };
  await first.resume();
  assert.equal((await first.search(A, { query: 'apple' })).total, 29);
  assert.equal((await first._registryGet('accounts', A)).state, 'copying');
  assert.ok((await first._registryGet('accounts', A)).retryAt > Date.now());
  assert.deepEqual(
    (await names(idb)).filter((n) => /^rcs-chat-v/.test(n)),
    ['rcs-chat-v2', 'rcs-chat-v3:' + B],
    'the failed copy gives its space back and the other account moved'
  );
  await first.ingest({
    owner: A,
    roomId: '!r0:reddit.com',
    events: [msg('$kept', '!r0:reddit.com', 'saved meanwhile', 9000)]
  });
  await first.close();
  const wait = new Accounts({ indexedDB: idb });
  await wait.resume();
  assert.equal((await names(idb)).includes('rcs-chat-v2'), true, 'not retried before its time');
  const entry = await wait._registryGet('accounts', A);
  await wait._registryPut('accounts', { ...entry, retryAt: 1 });
  await wait.close();
  const later = new Accounts({ indexedDB: idb });
  // A mismatch between the two row counts is caught before anything is deleted.
  const copyTables = later._copyTables.bind(later);
  later._copyTables = async (shared, target, a, task) => {
    await copyTables(shared, target, a, task);
    const tx = await target.transaction('msgs', 'readwrite');
    await new Promise((resolve) => {
      tx.objectStore('msgs').delete([a, 2, '$apple-1-0']);
      tx.oncomplete = resolve;
    });
  };
  await later.resume();
  assert.equal((await later._registryGet('accounts', A)).error, 'Copied messages do not match');
  assert.equal((await later.search(A, { query: 'saved meanwhile' })).total, 1);
  await later._registryPut('accounts', { ...(await later._registryGet('accounts', A)), retryAt: 1 });
  await later.close();
  const last = new Accounts({ indexedDB: idb });
  await last.resume();
  assert.equal((await names(idb)).includes('rcs-chat-v2'), false);
  assert.equal((await last.search(A, { query: 'saved meanwhile' })).total, 1);
  assert.equal((await last.search(A, { query: 'apple' })).total, 29);
  await last.close();
});

test('deleting one account removes its database and leaves the others alone', async () => {
  const idb = new IDBFactory(),
    deltas = [],
    { Accounts } = env(idb),
    all = new Accounts({ indexedDB: idb, onStatsDelta: (d) => deltas.push(d) });
  for (const [owner, word] of [
    [A, 'alpha'],
    [B, 'beta']
  ])
    await all.ingest({
      owner,
      roomId: '!r:reddit.com',
      events: [msg('$' + word, '!r:reddit.com', word)],
      identities: [{ id: owner, name: word + '_user' }]
    });
  assert.deepEqual(
    plain(await all.accounts()).map((x) => [x.owner, x.name, x.stats.messages]),
    [
      [A, 'alpha_user', 1],
      [B, 'beta_user', 1]
    ]
  );
  await all.clear(A);
  assert.deepEqual(
    (await names(idb)).filter((n) => n.startsWith('rcs-chat-v3:')),
    ['rcs-chat-v3:' + B]
  );
  assert.deepEqual(plain(deltas.at(-1)), { owner: A, removed: true });
  assert.equal((await all.search(A, { query: 'alpha' })).total, 0);
  assert.equal((await all.search(B, { query: 'beta' })).total, 1);
  assert.deepEqual(
    plain(await all.accounts()).map((x) => x.owner),
    [B]
  );
  await all.ingest({
    owner: A,
    roomId: '!r:reddit.com',
    events: [msg('$again', '!r:reddit.com', 'started again')]
  });
  assert.equal((await all.search(A, { query: 'started' })).total, 1);
  assert.equal((await all.search(A, { query: 'alpha' })).total, 0);
  await all.clear();
  assert.deepEqual(
    (await names(idb)).filter((n) => /^rcs-(chat-v|messages)/.test(n)),
    []
  );
  assert.deepEqual(plain(await all.accounts()), []);
  await assert.rejects(all.clear('nobody'), /Invalid account/);
  await all.close();
});

test('a deletion cut short is finished before the account is read again', async () => {
  for (const point of ['_deleteDatabase', '_registryDelete']) {
    const idb = new IDBFactory();
    await seedShared(idb);
    const { Accounts } = env(idb),
      first = new Accounts({ indexedDB: idb });
    await first.resume();
    const real = first[point];
    first[point] = async () => {
      throw Error('worker stopped');
    };
    await assert.rejects(first.clear(A), /worker stopped/);
    first[point] = real;
    await first.close();
    const second = new Accounts({ indexedDB: idb });
    assert.deepEqual(
      plain(await second.accounts()).map((x) => x.owner),
      [B]
    );
    await second.resume();
    assert.equal((await names(idb)).includes('rcs-chat-v3:' + A), false, point);
    assert.equal((await second.search(A, { query: 'apple' })).total, 0);
    assert.equal((await second.search(B, { query: 'banana' })).total, 30);
    await second.close();
  }
});

test('deleting an account while it is being moved wins, and the move of the other account continues', async () => {
  const idb = new IDBFactory();
  await seedShared(idb);
  const { Accounts } = env(idb),
    all = new Accounts({ indexedDB: idb, batchRows: 2 });
  let cleared;
  all.onWorking = ({ owner }) => {
    if (owner === A && !cleared) cleared = all.clear(A);
  };
  await all.resume();
  await cleared;
  assert.ok(cleared);
  assert.equal((await all.search(A, { query: 'apple' })).total, 0);
  assert.equal((await all.search(B, { query: 'banana' })).total, 30);
  await all.resume({ recheck: true });
  assert.deepEqual(
    plain(await all.accounts()).map((x) => x.owner),
    [B]
  );
  assert.equal((await names(idb)).includes('rcs-chat-v2'), false);
  await all.close();
});

test('clearing everything during a move leaves no database behind', async () => {
  const idb = new IDBFactory();
  await seedShared(idb);
  const { Accounts } = env(idb),
    all = new Accounts({ indexedDB: idb, batchRows: 2 });
  let cleared;
  all.onWorking = () => {
    cleared ||= all.clear();
  };
  const resumed = all.resume().catch(() => {});
  await all.search(A, { query: 'apple' }).catch(() => {});
  await resumed;
  await cleared;
  assert.deepEqual(
    (await names(idb)).filter((n) => /^rcs-chat-v/.test(n)),
    []
  );
  assert.equal((await all.search(A, { query: 'apple' })).total, 0);
  await all.close();
});

test('going back to an older version and updating again keeps the account’s own database and removes the rest', async () => {
  const idb = new IDBFactory();
  await seedShared(idb);
  const { Accounts, Store } = env(idb),
    first = new Accounts({ indexedDB: idb });
  await first.resume();
  await first.close();
  const old = new Store({ indexedDB: idb, legacyName: null });
  await old.ingest({
    owner: A,
    roomId: '!r0:reddit.com',
    events: [msg('$down', '!r0:reddit.com', 'saved by the older version', 9000)]
  });
  await old.ingest({
    owner: C,
    roomId: '!c:reddit.com',
    events: [msg('$c', '!c:reddit.com', 'only known to the older version', 9000)]
  });
  (await old.db()).close();
  const again = new Accounts({ indexedDB: idb });
  await again.resume({ recheck: true });
  assert.equal(
    (await names(idb)).includes('rcs-chat-v2'),
    false,
    'nothing is left where Delete could not reach it'
  );
  assert.equal((await again.search(A, { query: 'apple' })).total, 29);
  assert.equal(
    (await again.search(C, { query: 'only known' })).total,
    1,
    'an account first used there is moved'
  );
  await again.close();
});

test('an older version that wrote during an unfinished move: the copy starts over', async () => {
  const idb = new IDBFactory();
  await seedShared(idb);
  const { Accounts, Store } = env(idb),
    first = new Accounts({ indexedDB: idb, batchRows: 2 });
  let batches = 0;
  first.onWorking = () => {
    if (++batches === 4) for (const task of first.copies.values()) task.cancelled = true;
  };
  await first.resume();
  assert.equal((await first._registryGet('accounts', A)).state, 'copying');
  await first.close();
  const old = new Store({ indexedDB: idb, legacyName: null });
  await old.ingest({
    owner: A,
    roomId: '!r0:reddit.com',
    events: [
      msg('$e2', '!r0:reddit.com', '* unmarked', 9000, {
        content: {
          body: '* unmarked',
          'm.new_content': { body: 'unmarked edit' },
          'm.relates_to': { rel_type: 'm.replace', event_id: '$apple-0-2' }
        }
      })
    ]
  });
  (await old.db()).close();
  const again = new Accounts({ indexedDB: idb, batchRows: 2 });
  await again.resume({ recheck: true });
  assert.equal((await again.search(A, { query: 'unmarked edit' })).total, 1);
  assert.equal((await names(idb)).includes('rcs-chat-v2'), false);
  await again.close();
});

test('a read that started on the shared database keeps its rows until it finishes', async () => {
  const idb = new IDBFactory();
  await seedShared(idb);
  const { Accounts } = env(idb),
    all = new Accounts({ indexedDB: idb }),
    shared = await all._sharedStore();
  let release;
  const gate = new Promise((resolve) => (release = resolve)),
    search = shared.search.bind(shared);
  shared.search = async (...args) => {
    await gate;
    return search(...args);
  };
  const reading = all.search(A, { query: 'apple' });
  while ((await all._registryGet('accounts', A))?.state !== 'ready')
    await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 30));
  release();
  assert.equal((await reading).total, 29);
  await all.resume();
  assert.equal((await names(idb)).includes('rcs-chat-v2'), false);
  await all.close();
});

test('a read waiting while its account moves is answered by the account’s own database', async () => {
  const idb = new IDBFactory();
  await seedShared(idb);
  const { Accounts } = env(idb),
    all = new Accounts({ indexedDB: idb }),
    shared = await all._sharedStore();
  await all._registryPut('accounts', { owner: A, state: 'ready' });
  let settle;
  const stale = new Promise((resolve) => (settle = resolve));
  all.routes.set(A, stale);
  const reading = all._read(A, async (store) => store.owner);
  await new Promise((resolve) => setTimeout(resolve, 5));
  all.routes.set(A, Promise.resolve(all._own(A)));
  settle(shared);
  assert.equal(await reading, A);
  await all.close();
});

test('a message arriving while everything is being cleared is saved after it, not lost inside it', async () => {
  const idb = new IDBFactory(),
    { Accounts } = env(idb),
    all = new Accounts({ indexedDB: idb });
  await all.ingest({
    owner: A,
    roomId: '!r:reddit.com',
    events: [msg('$old', '!r:reddit.com', 'before the clear')]
  });
  await all.resume();
  let release;
  const gate = new Promise((resolve) => (release = resolve)),
    drop = all._dropShared.bind(all);
  all._dropShared = async () => {
    await gate;
    return drop();
  };
  const clearing = all.clear();
  let saved = false;
  const saving = all
    .ingest({ owner: A, roomId: '!r:reddit.com', events: [msg('$new', '!r:reddit.com', 'after the clear')] })
    .then(() => {
      saved = true;
    });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(saved, false);
  release();
  await clearing;
  await saving;
  assert.deepEqual(plain(await everything(all, A)), ['$new:after the clear']);
  await all.close();
});

test('a brand-new account with messages still in v1 starts as not yet migrated, for every kind of first write', async () => {
  for (const first of [
    (s) => s.ingest({ owner: A, roomId: '!n:reddit.com', events: [msg('$n', '!n:reddit.com', 'new words')] }),
    (s) => s.updateHeads(A, [{ roomId: '!n:reddit.com', lastSeq: 'm9' }]),
    (s) => s.markInaccessible(A, '!n:reddit.com', 403),
    (s) => s.importState(A, true)
  ]) {
    const idb = new IDBFactory();
    await seedV1(idb, [A]);
    const { Store } = env(idb),
      store = new Store({ indexedDB: idb });
    await first(store);
    assert.equal((await store.search(A, { query: 'long ago' })).total, 1, String(first));
    await store.ensureMigration(A);
    assert.equal((await store.search(A, { query: 'long ago' })).total, 1, String(first));
    await store.close();
  }
});

async function seedV1(idb, owners = [A, B]) {
  const { M } = env(idb);
  const db = await new Promise((resolve, reject) => {
    const open = idb.open('rcs-messages-v1', 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('rooms', { keyPath: ['owner', 'roomId'] });
      open.result.createObjectStore('identities', { keyPath: 'owner' });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const tx = db.transaction(['rooms', 'identities'], 'readwrite');
  for (const owner of owners) {
    tx.objectStore('rooms').put(
      M.reduce(
        { owner, roomId: '!v1:reddit.com', events: [] },
        [
          M.compact(
            msg('$v1', '!v1:reddit.com', 'written long ago', 500, { sender: owner }),
            '!v1:reddit.com'
          )
        ],
        { complete: true }
      )
    );
    tx.objectStore('identities').put({
      owner,
      people: { [owner]: { id: owner, name: 'old_name' } },
      nativeImportComplete: true,
      nativeReconciledAt: 1
    });
  }
  await new Promise((resolve) => {
    tx.oncomplete = resolve;
  });
  db.close();
}
test('updating from 0.59 or earlier: a message saved before the first search does not hide the old index', async () => {
  const idb = new IDBFactory();
  await seedV1(idb);
  const { Accounts } = env(idb),
    all = new Accounts({ indexedDB: idb });
  await Promise.all([
    all.ingest({
      owner: A,
      roomId: '!v1:reddit.com',
      events: [msg('$new', '!v1:reddit.com', 'written today', 2000)]
    }),
    all.search(A, { query: 'today' })
  ]);
  assert.equal((await all.search(A, { query: 'written' })).total, 2);
  await all.resume();
  assert.equal((await names(idb)).includes('rcs-messages-v1'), false);
  assert.equal((await all.search(A, { query: 'written' })).total, 2);
  assert.equal((await all.search(B, { query: 'long ago' })).total, 1);
  assert.deepEqual(
    (await names(idb)).filter((n) => n.startsWith('rcs-chat-v3:')),
    ['rcs-chat-v3:' + A, 'rcs-chat-v3:' + B]
  );
  await all.close();
});

test('one account in the shared database and another in v1, with the same ordinal, never mix', async () => {
  for (const [inShared, inV1] of [
    [A, B],
    [B, A]
  ]) {
    const idb = new IDBFactory(),
      { Store, Accounts } = env(idb),
      old = new Store({ indexedDB: idb, legacyName: null });
    await old.ingest({
      owner: inShared,
      roomId: '!s:reddit.com',
      events: [msg('$s', '!s:reddit.com', 'shared words', 2000)]
    });
    await old.importState(inShared, true);
    (await old.db()).close();
    await seedV1(idb, [inV1]);
    const all = new Accounts({ indexedDB: idb });
    await all.resume({ recheck: true });
    await all.close();
    const shared = await dump(idb, 'rcs-chat-v3:' + inShared),
      v1 = await dump(idb, 'rcs-chat-v3:' + inV1);
    assert.deepEqual([shared.accounts[0].a, v1.accounts[0].a], [1, 1]);
    assert.deepEqual(
      [shared.msgs.map((m) => m.e), shared.rooms.map((r) => r.roomId)],
      [['$s'], ['!s:reddit.com']]
    );
    assert.deepEqual([v1.msgs.map((m) => m.e), v1.rooms.map((r) => r.roomId)], [['$v1'], ['!v1:reddit.com']]);
    assert.deepEqual(
      [...shared.accounts, ...v1.accounts].map((a) => a.owner),
      [inShared, inV1]
    );
  }
});

test('an account an earlier version marked migrated too soon gets its old messages back', async () => {
  const idb = new IDBFactory(),
    { Store, Accounts } = env(idb);
  const old = new Store({ indexedDB: idb, legacyName: null });
  await old.ingest({
    owner: A,
    roomId: '!v1:reddit.com',
    events: [
      msg('$new', '!v1:reddit.com', 'written today', 2000),
      {
        event_id: '$r',
        room_id: '!v1:reddit.com',
        type: 'm.room.redaction',
        sender: A,
        origin_server_ts: 3000,
        redacts: '$gone'
      }
    ]
  });
  (await old.db()).close();
  await seedV1(idb, [A]);
  const all = new Accounts({ indexedDB: idb });
  await all.resume();
  assert.equal((await all.search(A, { query: 'written' })).total, 2);
  assert.deepEqual(
    (await names(idb)).filter((n) => /^rcs-(chat-v2|messages)/.test(n)),
    []
  );
  await all.close();
});

test('v1 messages of one account can be deleted without touching the other', async () => {
  const idb = new IDBFactory();
  await seedV1(idb);
  const { Accounts } = env(idb),
    all = new Accounts({ indexedDB: idb });
  assert.deepEqual(
    plain(await all.accounts())
      .map((x) => x.owner)
      .sort(),
    [A, B],
    'accounts still in v1 are listed, so they can be deleted'
  );
  await all.clear(A);
  await all.resume();
  assert.equal((await all.search(A, { query: 'long ago' })).total, 0);
  assert.equal((await all.search(B, { query: 'long ago' })).total, 1);
  await all.close();
});

test('without IndexedDB each account still has its own in-memory index', async () => {
  const { Accounts } = env(undefined),
    all = new Accounts({ indexedDB: null });
  await all.ingest({
    owner: A,
    roomId: '!r:reddit.com',
    events: [msg('$a', '!r:reddit.com', 'alice words')]
  });
  await all.ingest({ owner: B, roomId: '!r:reddit.com', events: [msg('$b', '!r:reddit.com', 'bob words')] });
  assert.equal((await all.search(A, { query: 'words' })).total, 1);
  await all.clear(A);
  assert.equal((await all.search(A, { query: '' })).total, 0);
  assert.equal((await all.search(B, { query: '' })).total, 1);
  await all.clear();
  assert.equal((await all.search(B, { query: '' })).total, 0);
});

// The whole worker, as the extension loads it.
function worker(idb, local = {}) {
  const listeners = [],
    installed = [];
  const area = (data) => ({
    async get(key) {
      const keys = key === null ? Object.keys(data) : [].concat(key);
      return Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, plain(data[k])]));
    },
    async set(value) {
      Object.assign(data, plain(value));
    },
    async remove(keys) {
      for (const k of [].concat(keys)) delete data[k];
    },
    setAccessLevel() {}
  });
  const session = {},
    context = vm.createContext({
      indexedDB: idb,
      IDBKeyRange,
      TextEncoder,
      crypto,
      URL,
      console,
      setTimeout,
      clearTimeout
    });
  context.chrome = {
    runtime: {
      id: 'ext',
      getURL: (p) => 'chrome-extension://ext/' + p,
      onMessage: { addListener: (fn) => listeners.push(fn) },
      onInstalled: { addListener: (fn) => installed.push(fn) }
    },
    storage: { local: area(local), session: area(session) },
    tabs: { query: async () => [], sendMessage: async () => {} }
  };
  for (const file of [
    'rt-runtime.js',
    'directory-model.js',
    'post-model.js',
    'worker-settings.js',
    'search-core.js',
    'message-store-shared.js',
    'message-store.js',
    'message-accounts.js',
    'cache-broker.js'
  ]) {
    if (file === 'cache-broker.js') {
      vm.runInContext(
        '(() => { const Orig = RCSMessageAccounts.Accounts; globalThis.RCSMessageAccounts = Object.freeze({ ...RCSMessageAccounts, Accounts: function Accounts(opts) { return (globalThis.messages = new Orig(opts)); } }); })();',
        context
      );
    }
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension', file), 'utf8'), context);
  }
  const send = (message, sender) =>
    new Promise((resolve) =>
      listeners.find((listener) => listener({ scope: 'rcs-messages', ...message }, sender, resolve))
    );
  return { send, local, session, installed, messages: vm.runInContext('messages', context) };
}
const popup = { id: 'ext', url: 'chrome-extension://ext/popup.html' },
  tab = { id: 'ext', url: 'https://chat.reddit.com/', tab: { id: 1 } };

test('the popup gets one named row per account, and deleting one removes only that account’s data', async () => {
  const directory = (owner) => ({
    schema: 2,
    owner,
    records: [],
    identities: { [owner]: { id: owner, name: 'bob_dir' } }
  });
  const w = worker(new IDBFactory(), {
    'rt-accounts-v1': {
      accounts: [
        { owner: 't2_alice', username: 'alice_saved', cookies: [{ name: 'reddit_session', value: 'secret' }] }
      ]
    },
    'rcs-message-stats-v1': {
      owners: [A],
      stats: { messages: 999, rooms: 1, completeRooms: 0, approxBytes: 1 }
    },
    ['rcs-directory-v2:' + A]: directory(A),
    ['rcs-directory-v2:' + B]: directory(B),
    ['rcs-unified-recent:' + A]: ['x'],
    ['rt-recent-v1:t2_alice']: { scopes: {} },
    ['rcs-unified-recent:' + B]: ['y'],
    ['rt-recent-v1:t2_bob']: { scopes: {} },
    ['rcs-request-cooldown-v1:' + A]: { until: 1 },
    ['rcs-request-cooldown-v1:' + B]: { until: 1 }
  });
  for (const [owner, count] of [
    [A, 2],
    [B, 1]
  ])
    for (let i = 0; i < count; i++)
      await w.send(
        {
          action: 'ingest',
          owner,
          roomId: '!r:reddit.com',
          events: [msg('$' + i, '!r:reddit.com', 'hello ' + i, 1000 + i)]
        },
        tab
      );
  const stats = await w.send({ action: 'stats' }, popup);
  assert.equal(stats.accounts, 2);
  assert.equal(stats.stats.messages, 3);
  assert.deepEqual(
    plain(stats.list).map((x) => [x.owner, x.name, x.stats.messages]),
    [
      [A, 'alice_saved', 2],
      [B, 'bob_dir', 1]
    ]
  );
  assert.equal(JSON.stringify(stats).includes('secret'), false);
  assert.equal('rcs-message-stats-v1' in w.local, false, 'the old combined totals are dropped');
  // Only the popup can delete, and only a real account id.
  assert.equal((await w.send({ action: 'clear', owner: A }, tab)).ok, false);
  assert.equal((await w.send({ scope: 'rcs-directory', action: 'clear', owner: A }, tab)).ok, false);
  assert.equal((await w.send({ scope: 'rcs-directory', action: 'clear', owner: 'nobody' }, popup)).ok, false);
  assert.equal((await w.send({ action: 'clear', owner: A }, popup)).ok, true);
  assert.equal((await w.send({ scope: 'rcs-directory', action: 'clear', owner: A }, popup)).ok, true);
  assert.deepEqual(
    Object.keys(w.local).filter((k) => k.includes('alice')),
    [],
    'messages, usernames, recent searches and cooldown of this account are gone'
  );
  for (const key of [
    'rcs-directory-v2:' + B,
    'rcs-unified-recent:' + B,
    'rt-recent-v1:t2_bob',
    'rcs-request-cooldown-v1:' + B
  ])
    assert.ok(key in w.local, key);
  const after = await w.send({ action: 'stats' }, popup);
  assert.equal(after.accounts, 1);
  assert.equal(after.stats.messages, 1);
  assert.deepEqual(
    plain(after.list).map((x) => x.owner),
    [B]
  );
  assert.equal((await w.send({ action: 'search', owner: B, query: 'hello' }, tab)).total, 1);
  await w.messages.close();
});

test('each account’s row carries the saved account’s picture, else chat’s, and only an https one', async () => {
  const F = '@t2_frank:reddit.com',
    C = '@t2_carol:reddit.com',
    D = '@t2_dave:reddit.com',
    E = '@t2_erin:reddit.com',
    pic = (n) => 'https://i.redd.it/snoovatar/avatars/' + n + '-headshot.png';
  const directory = (owner, avatar, name = 'You') => ({
    schema: 2,
    owner,
    records: [],
    identities: { [owner]: { id: owner, name, avatar } }
  });
  const w = worker(new IDBFactory(), {
    'rt-accounts-v1': {
      accounts: [
        {
          owner: 't2_alice',
          username: 'alice_saved',
          avatar: pic('alice'),
          cookies: [{ name: 'reddit_session', value: 'secret' }]
        },
        { owner: 't2_bob', username: 'bob_saved', avatar: '', cookies: [] },
        { owner: 't2_frank', avatar: pic('frank'), cookies: [] },
        { owner: 't2_dave', username: 'dave_saved', avatar: 'http://insecure.test/d.png', cookies: [] }
      ]
    },
    ['rcs-directory-v2:' + A]: directory(A, pic('alice-chat')),
    ['rcs-directory-v2:' + B]: directory(B, pic('bob-chat'), 'bob_chat'),
    ['rcs-directory-v2:' + C]: directory(C, pic('carol-chat')),
    ['rcs-directory-v2:' + D]: directory(D, 'javascript:alert(1)'),
    ['rcs-directory-v2:' + F]: directory(F, pic('frank-chat'), 'frank_chat')
  });
  for (const owner of [A, B, C, D, E, F])
    await w.send(
      {
        action: 'ingest',
        owner,
        roomId: '!r:reddit.com',
        events: [msg('$1', '!r:reddit.com', 'hello', 1000)]
      },
      tab
    );
  const rows = async () =>
    Object.fromEntries(
      (await w.send({ action: 'stats' }, popup)).list.map((x) => [x.owner, [x.name, x.avatar]])
    );
  const expected = {
    [A]: ['alice_saved', pic('alice')],
    [B]: ['bob_saved', pic('bob-chat')],
    [C]: ['', pic('carol-chat')],
    [D]: ['dave_saved', ''],
    [E]: ['', ''],
    [F]: ['frank_chat', pic('frank')]
  };
  const first = await rows();
  for (const owner of Object.keys(expected)) assert.deepEqual(first[owner], expected[owner], owner);
  // A picture changed since the counts were cached is the one shown.
  w.local['rt-accounts-v1'].accounts[0].avatar = pic('alice-new');
  assert.deepEqual((await rows())[A], ['alice_saved', pic('alice-new')]);
  await w.messages.close();
});

test('after an update the worker moves the saved messages on its own, without chat being opened', async () => {
  const idb = new IDBFactory();
  await seedShared(idb);
  const w = worker(idb);
  w.messages.copyDelay = 0;
  for (const fn of w.installed) fn({ reason: 'update' });
  for (let i = 0; i < 300 && (await names(idb)).includes('rcs-chat-v2'); i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal((await names(idb)).includes('rcs-chat-v2'), false);
  const stats = await w.send({ action: 'stats' }, popup);
  assert.equal(stats.accounts, 2);
  assert.equal(stats.stats.messages, 59);
  assert.deepEqual(
    plain(stats.list).map((x) => x.name),
    ['banana_name', 'apple_name']
  );
  await w.messages.close();
});

test('switching saved searches releases the previous account projection without losing its messages', async () => {
  const idb = new IDBFactory(),
    { Accounts } = env(idb),
    all = new Accounts({ indexedDB: idb });
  const room = '!r:reddit.com';
  try {
    await all.ingest({ owner: A, roomId: room, events: [msg('$a', room, 'alice words')] });
    await all.ingest({ owner: B, roomId: room, events: [msg('$b', room, 'bob words')] });
    assert.equal((await all.search(A, { query: 'alice' })).total, 1);
    assert.equal(all._own(A).projections.has(A), true);
    assert.equal((await all.search(B, { query: 'bob' })).total, 1);
    assert.equal(all._own(A).projections.has(A), false);
    assert.equal(all._own(B).projections.has(B), true);
    assert.equal((await all.search(A, { query: 'alice' })).total, 1);
    assert.equal(all._own(B).projections.has(B), false);
  } finally {
    await all.close();
  }
});
