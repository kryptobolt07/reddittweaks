const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  IDBFactory,
  IDBKeyRange,
  turn,
  msgs,
  worker,
  page,
  event
} = require('../helpers/saved-search-integration.cjs');
test('large native cache reconciles in durable chunks and is read again without duplicate rewrites on reload', async (t) => {
  const broker = worker(t),
    send = broker.send;
  broker.send = async (message, sender) => {
    if (message.action === 'ingest') await turn(); // real turn: the worker is not on virtual time
    return send(message, sender);
  };
  const env = page(t, broker, 1);
  env.W.IDBKeyRange = IDBKeyRange;
  const factory = new IDBFactory(),
    db = await new Promise((resolve, reject) => {
      const request = factory.open('reddit-chat-store', 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore('room_timeline', {
          keyPath: ['room_id', 'scope', 'parent_id', 'seq_id']
        });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  t.after(() => db.close());
  await new Promise((resolve, reject) => {
    const tx = db.transaction('room_timeline', 'readwrite'),
      store = tx.objectStore('room_timeline');
    for (let room = 0; room < 600; room++)
      for (let seq = 0; seq < 20; seq++)
        store.put({
          room_id: `!local-${room}:reddit.com`,
          scope: '',
          parent_id: '',
          seq_id: seq,
          content: event(`$${room}-${seq}`, 'local cache coffee', { room_id: undefined })
        });
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  env.client.store = { backend: { db } };
  env.client.emitSync();
  let nativeReads = 0;
  const transaction = db.transaction.bind(db);
  db.transaction = (...args) => {
    nativeReads++;
    return transaction(...args);
  };
  const first = await msgs(env.W).search({ query: 'coffee', limit: 1 });
  assert.equal(first.importing, true);
  await msgs(env.W).ready();
  const result = await msgs(env.W).search({ query: 'coffee', limit: 1 });
  assert.equal(result.total, 12000);
  assert.equal((await msgs(env.W).ready()).nativeImportComplete, true);
  assert.equal(result.coverage.complete, false);
  assert.ok(nativeReads > 1);
  const priorReads = nativeReads,
    reloaded = page(t, broker, 2, undefined, (client, W) => {
      client.store = { backend: { db } };
      W.IDBKeyRange = IDBKeyRange;
    });
  assert.equal((await msgs(reloaded.W).search({ query: 'coffee', limit: 1 })).total, 12000);
  await msgs(reloaded.W).ready();
  assert.ok(
    nativeReads > priorReads,
    'a new attachment checks local cached changes despite the old completion marker'
  );
  assert.equal(env.api.calls.length + reloaded.api.calls.length, 0);
});
