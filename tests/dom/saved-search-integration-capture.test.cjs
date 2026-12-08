const { test } = require('node:test');
const assert = require('node:assert/strict');
const { turn, wait, msgs, worker, page, event } = require('../helpers/saved-search-integration.cjs');
test('startup native timelines exceeding both buffer limits save completely and unchanged sync does not replay', async (t) => {
  const broker = worker(t),
    writes = [],
    original = broker.send;
  broker.send = async (message, sender) => {
    if (message.action === 'ingest') {
      writes.push(message);
      await turn(); // real turn: the worker is not on virtual time
    }
    return original(message, sender);
  };
  const env = page(t, broker, 1, undefined, (client) => {
    const rooms = Array.from({ length: 1020 }, (_, room) => ({
      roomId: `!startup-${room}:reddit.com`,
      events: Array.from({ length: 20 }, (_, i) =>
        event(`$startup-${room}-${i}`, 'startup coffee', { room_id: `!startup-${room}:reddit.com` })
      )
    }));
    for (const room of rooms) room.getLiveTimeline = () => ({ getEvents: () => room.events });
    client.getRooms = () => rooms;
    client.getRoom = (id) => rooms.find((room) => room.roomId === id);
  });
  await wait(30);
  await msgs(env.W).flush();
  // The producer announces durable completion, so a test cannot pass on a
  // partially drained snapshot merely because one read won a scheduling race.
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('startup capture did not drain')), 20000);
    env.W.document.addEventListener(
      'rcs-message-cache-snapshot-saved',
      () => {
        clearTimeout(timeout);
        resolve();
      },
      { once: true }
    );
  });
  const result = await msgs(env.W).search({ query: 'startup', limit: 1 });
  assert.equal(result.total, 20400);
  assert.equal(env.api.calls.length, 0);
  const before = writes.length;
  // Registered sync listener belongs to the native client, not a new fetch.
  env.client.emitSync();
  await wait(40);
  await msgs(env.W).flush();
  assert.equal(writes.length, before);
});
test('a live event burst recovers rejected captures locally and clears the latched error without a reload', async (t) => {
  const broker = worker(t),
    env = page(t, broker, 1);
  await wait(30);
  const events = Array.from({ length: 12500 }, (_, i) =>
    event('$live-' + i, 'burst coffee', { room_id: '!burst:reddit.com' })
  );
  const native = { roomId: '!burst:reddit.com', getLiveTimeline: () => ({ getEvents: () => events }) },
    getRoom = env.client.getRoom;
  env.client.getRoom = (id) => (id === native.roomId ? native : getRoom(id));
  const recovered = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('burst recovery did not finish')), 20000);
    env.W.document.addEventListener(
      'rcs-message-cache-recovered',
      (event) => {
        clearTimeout(timeout);
        resolve(JSON.parse(event.detail));
      },
      { once: true }
    );
  });
  for (const raw of events) env.emit(raw);
  assert.equal((await recovered).complete, true);
  const result = await msgs(env.W).search({ query: 'burst', limit: 1 });
  assert.equal(result.total, 12500);
  assert.equal(result.captureIncomplete, false);
  assert.equal(env.api.calls.length, 0);
});
