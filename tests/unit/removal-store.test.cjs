const { withRuntime } = require('../helpers/runtime.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  vm = require('node:vm');
function setup({ limit = 5000, now = () => 1800000000000 } = {}) {
  const data = {},
    writes = [],
    reads = [];
  let failNext = false;
  const storage = {
    async get(key) {
      const keys = key === null ? Object.keys(data) : [key].flat();
      reads.push(keys);
      return Object.fromEntries(keys.map((k) => [k, structuredClone(data[k])]));
    },
    async set(value) {
      if (failNext) {
        failNext = false;
        throw Error('Storage write failed');
      }
      writes.push(Object.keys(value));
      Object.assign(data, structuredClone(value));
    },
    async remove(key) {
      for (const k of [key].flat()) delete data[k];
    }
  };
  const c = vm.createContext({ Date, URL, URLSearchParams, Map, Set, Promise });
  for (const f of ['post-model.js', 'feed-filters.js', 'removal-model.js', 'removal-store.js'])
    vm.runInContext(withRuntime(fs.readFileSync('extension/' + f, 'utf8')), c);
  const restart = () => c.RTRemovalStore.create({ storage, now, limit });
  return {
    store: restart(),
    restart,
    data,
    writes,
    reads,
    failWrite: () => {
      failNext = true;
    }
  };
}
const record = (state = 'unknown', checkedAt = 1799999000000, extra = {}) => ({
  fullname: 't1_19gsnavtu46ip',
  state,
  confidence: state === 'unknown' ? 'unknown' : 'verified',
  why: 'Native evidence',
  flags: [],
  permalink: '/r/Alpha/comments/post1/title/19gsnavtu46ip/',
  checkedAt,
  ...extra
});
const report = (records, extra = {}) => ({ owner: 't2_self', username: 'Example', records, ...extra });
test('monitor storage keeps bounded metadata only, account scoped, with no body or credential persistence', async () => {
  const { store, data } = setup();
  await store.record(
    report([record('removed-auto', undefined, { proof: 'fragment', body: 'PRIVATE TEXT', token: 'SECRET' })])
  );
  const a = await store.read('t2_self', 'Example');
  assert.equal(Object.keys(a.items).length, 1);
  assert.equal(a.unread, 0);
  assert.equal(JSON.stringify(data).includes('PRIVATE TEXT'), false);
  assert.equal(JSON.stringify(data).includes('SECRET'), false);
  assert.equal(Object.keys((await store.read('t2_other', 'Other')).items).length, 0);
});
test('first observations are a baseline; subsequent proven transitions increment unread once with notifications enabled', async () => {
  const { store } = setup();
  await store.record(report([record('unknown')], { notify: true }));
  await store.record(
    report([record('removed-auto', 1799999000100, { proof: 'fragment' })], { notify: true })
  );
  const a = await store.read('t2_self', 'Example');
  assert.equal(a.unread, 1);
  assert.equal(a.changes[0].type, 'removed');
  await store.record(
    report([record('removed-auto', 1799999000200, { proof: 'fragment' })], { notify: true })
  );
  assert.equal((await store.read('t2_self', 'Example')).changes.length, 1);
});
test('failed checks cannot produce approval and keep the earlier result with its age; a fresh signed-out approval can', async () => {
  const { store } = setup();
  await store.record(report([record('removed-mod', 1799999000000, { proof: 'fragment' })]));
  await store.record(report([record('unknown', 1799999000100)], { notify: true }));
  const kept = (await store.read('t2_self', 'Example')).items.t1_19gsnavtu46ip;
  assert.equal(kept.state, 'removed-mod');
  assert.equal(kept.checkedAt, 1799999000000, 'the old result keeps its age');
  assert.equal(kept.failedAt, 1799999000100);
  await store.record(report([record('visible', 1799999000150, { proof: 'visitor' })], { notify: true }));
  assert.equal(
    (await store.read('t2_self', 'Example')).items.t1_19gsnavtu46ip.state,
    'removed-mod',
    'a (possibly cached) visitor page is not approval proof'
  );
  await store.record(report([record('visible', 1799999000200, { proof: 'fragment' })], { notify: true }));
  const a = await store.read('t2_self', 'Example');
  assert.equal(a.unread, 1);
  assert.equal(a.changes[0].type, 'approved');
});
test('a removal alert needs positive proof: never mere absence or a visitor page', async () => {
  const { store } = setup();
  await store.record(report([record('visible', 1799999000000, { proof: 'visitor' })]));
  await store.record(
    report([record('removed-unknown', 1799999000100, { confidence: 'likely', proof: 'visitor' })], {
      notify: true
    })
  );
  let a = await store.read('t2_self', 'Example');
  assert.equal(a.changes.length, 0);
  assert.equal(a.items.t1_19gsnavtu46ip.state, 'visible');
  await store.record(
    report([record('removed-unknown', 1799999000200, { confidence: 'likely', proof: 'fragment' })], {
      notify: true
    })
  );
  a = await store.read('t2_self', 'Example');
  assert.equal(a.changes.length, 1);
  assert.equal(a.changes[0].type, 'removed');
});
test('concurrent and stale reports do not duplicate or undo changes; restart retains the baseline', async () => {
  const { store } = setup();
  await store.record(report([record('visible', 1799999000000, { proof: 'fragment' })]));
  await Promise.all([
    store.record(report([record('removed-mod', 1799999000100, { proof: 'fragment' })], { notify: true })),
    store.record(report([record('removed-mod', 1799999000100, { proof: 'fragment' })], { notify: true }))
  ]);
  await store.record(report([record('visible', 1799999000001, { proof: 'fragment' })], { notify: true }));
  const a = await store.read('t2_self', 'Example');
  assert.equal(a.unread, 1);
  assert.equal(a.items.t1_19gsnavtu46ip.state, 'removed-mod');
});
test('marking history seen and clearing data apply only to the requested account', async () => {
  const { store } = setup();
  for (const owner of ['t2_self', 't2_other']) {
    await store.record(report([record('unknown')], { owner }));
    await store.record(
      report([record('removed-mod', 1799999000100, { proof: 'fragment' })], { owner, notify: true })
    );
  }
  await store.seen('t2_self', 'Example');
  assert.equal((await store.read('t2_self', 'Example')).unread, 0);
  assert.equal((await store.read('t2_other', 'Example')).unread, 1);
  await store.clear('t2_self');
  assert.equal(Object.keys((await store.read('t2_self', 'Example')).items).length, 0);
  assert.equal(Object.keys((await store.read('t2_other', 'Example')).items).length, 1);
});
test('invalid accounts, impossible timestamps, unknown states and external links are rejected', async () => {
  const { store } = setup();
  for (const input of [
    report([record()], { owner: '../x' }),
    report([record('fake')]),
    report([record('visible', Infinity)]),
    report([record('visible', 1800000500000)]),
    report([record('visible', undefined, { permalink: 'https://evil.example/x' })])
  ])
    await assert.rejects(() => store.record(input));
});
test('notification-off records changes without unread counts; self-deletion never alerts and is final', async () => {
  const { store } = setup();
  await store.record(report([record('unknown')]));
  await store.record(report([record('removed-mod', 1799999000100, { proof: 'fragment' })]));
  assert.equal((await store.read('t2_self', 'Example')).unread, 0);
  await store.record(report([record('deleted', 1799999000200, { proof: 'fragment' })], { notify: true }));
  assert.equal((await store.read('t2_self', 'Example')).changes.length, 1);
  await store.record(report([record('visible', 1799999000300, { proof: 'fragment' })], { notify: true }));
  assert.equal(
    (await store.read('t2_self', 'Example')).items.t1_19gsnavtu46ip.state,
    'deleted',
    'deleted is final'
  );
});
test('the account cap keeps every removed item and the most recently created others', async () => {
  const { store } = setup({ limit: 2 });
  await store.record(
    report([
      record('visible', 1799999000000, { fullname: 't3_a', created: 1700000000, proof: 'author' }),
      record('visible', 1799999000100, { fullname: 't3_b', created: 1700000100, proof: 'author' }),
      record('removed-mod', 1799999000200, { fullname: 't3_c', created: 1600000000, proof: 'author' }),
      record('visible', 1799999000300, { fullname: 't3_d', created: 1700000200, proof: 'author' })
    ])
  );
  const a = await store.read('t2_self', 'Example');
  assert.deepEqual(
    Object.keys(a.items).sort(),
    ['t3_b', 't3_c', 't3_d'],
    'the old removal stays; the oldest visible item goes'
  );
});
test('posts published to a user profile are valid monitoring links and do not reject the batch', async () => {
  const { store } = setup();
  await store.record(
    report([
      record('unknown', 1799999000000, {
        fullname: 't3_profile',
        permalink: '/user/Example/comments/profile/title/'
      }),
      record('unknown')
    ])
  );
  assert.equal(Object.keys((await store.read('t2_self', 'Example')).items).length, 2);
});
test('entries keep a short signature and proof kind but never response bodies or item text', async () => {
  const { store, data } = setup();
  await store.record(
    report([
      record('visible', 1799999000100, {
        proof: 'fragment',
        sig: '7:abc123',
        publicBody: 'not saved',
        body: 'my words'
      })
    ])
  );
  const item = (await store.read('t2_self', 'Example')).items.t1_19gsnavtu46ip;
  assert.equal(item.sig, '7:abc123');
  assert.equal(item.proof, 'fragment');
  assert.equal(item.publicBody, undefined);
  assert.equal(JSON.stringify(data).includes('my words'), false);
});
test('a first sighting already removed alerts after the seeding run', async () => {
  const now = 1800000000000,
    { store } = setup({ now: () => now });
  const s = (n) => Math.floor((now - n) / 1000);
  let r = await store.record(
    report(
      [record('removed-auto', now - 1000, { fullname: 't1_seed', created: s(60000), proof: 'fragment' })],
      { notify: true }
    )
  );
  assert.equal(r.bootstrap, true);
  assert.equal(r.fresh.length, 0, 'nothing alerts while the store is seeded');
  r = await store.record(
    report(
      [
        record('removed-auto', now - 500, { fullname: 't1_new', created: s(30000), proof: 'fragment' }),
        record('removed-mod', now - 500, {
          fullname: 't1_ancient',
          created: s(400 * 86400000),
          proof: 'fragment'
        })
      ],
      { notify: true }
    )
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(r.fresh.map((c) => c.fullname))),
    ['t1_new', 't1_ancient'],
    'positive proof alerts even on a first sighting after bootstrap'
  );
  assert.equal(r.unread, 2);
});
test('migration keeps states, signed-out results and the saved list in one item map and retires the proofs key', async () => {
  const now = 1800000000000,
    { store, data } = setup({ now: () => now });
  data['rt-removal-v1:t2_self'] = {
    username: 'Example',
    items: {
      t1_a: {
        fullname: 't1_a',
        state: 'unknown',
        confidence: 'unknown',
        why: '',
        flags: [],
        permalink: '/r/Alpha/comments/p/t/a/',
        checkedAt: now - 5000,
        known: {
          fullname: 't1_a',
          state: 'removed-mod',
          confidence: 'verified',
          why: 'Native',
          flags: [],
          permalink: '/r/Alpha/comments/p/t/a/',
          checkedAt: now - 9000
        }
      }
    },
    changes: [
      {
        fullname: 't1_a',
        type: 'removed',
        state: 'removed-mod',
        confidence: 'verified',
        flags: [],
        permalink: '/r/Alpha/comments/p/t/a/',
        checkedAt: now - 9000,
        unread: true
      }
    ]
  };
  data['rt-removal-proofs-v1:t2_self'] = {
    username: 'Example',
    proofs: {
      t1_b: { status: 'visible', checkedAt: now - 3000, created: 1700000000 },
      t1_a: { status: 'removed', checkedAt: now - 1000, created: 1700000001 }
    }
  };
  data['rt-removal-list-v1:t2_self'] = {
    username: 'Example',
    savedAt: now - 2000,
    items: [
      {
        fullname: 't3_c',
        kind: 'post',
        id: 'c',
        created: 1700000002,
        subreddit: 'Beta',
        permalink: '/r/Beta/comments/c/t/',
        title: 'T',
        body: 'Body text',
        source: 'reddit',
        removal: { state: 'removed-auto', confidence: 'verified', why: 'Native', flags: [] }
      },
      {
        fullname: 't1_gone',
        kind: 'comment',
        id: 'gone',
        created: 1700000003,
        subreddit: 'Beta',
        permalink: '/r/Beta/comments/x/t/gone/',
        title: '',
        body: '',
        source: 'arctic-shift',
        removal: { state: 'removed-mod', confidence: 'verified', why: '', flags: ['gone'] }
      }
    ]
  };
  const a = await store.read('t2_self', 'Example');
  assert.equal(a.items.t1_a.state, 'removed-mod');
  assert.equal(a.items.t1_a.checkedAt, now - 1000, 'the newer signed-out result dates it');
  assert.equal(a.items.t1_a.created, 1700000001);
  assert.equal(a.items.t1_b.state, 'visible');
  assert.equal(a.items.t3_c.state, 'removed-auto');
  assert.equal(a.items.t3_c.sub, 'Beta');
  assert.equal(a.items.t1_gone, undefined, 'archive-only rows stay in the list only');
  assert.equal(a.unread, 1);
  assert.ok(a.since > 0, 'migrated data is the baseline');
  assert.equal(data['rt-removal-proofs-v1:t2_self'], undefined);
  assert.ok(data['rt-removal-list-v1:t2_self'], 'the display cache stays');
  assert.equal(JSON.stringify(data['rt-removal-v1:t2_self']).includes('Body text'), false);
  assert.deepEqual(Object.keys(await store.readProofs('t2_self', 'Example')).sort(), [
    't1_a',
    't1_b',
    't3_c'
  ]);
});
test('stored verdicts upgrade atomically; checks update one shard and seen updates only metadata', async () => {
  const { store, restart, data, writes, failWrite } = setup(),
    owner = 't2_self',
    username = 'Example',
    at = 1799999000000;
  const key = 'rt-removal-v1:' + owner,
    id = 't1_a';
  data[key] = {
    v: 2,
    username,
    since: at,
    items: {
      [id]: record('visible', at, { fullname: id }),
      t1_b: record('visible', at, { fullname: 't1_b' })
    },
    changes: []
  };
  failWrite();
  await assert.rejects(store.read(owner, username), /Storage write failed/);
  assert.equal(data[key].v, 2);
  let view = await store.read(owner, username);
  assert.equal(view.since, at);
  assert.deepEqual(Object.keys(view.items).sort(), ['t1_a', 't1_b']);
  assert.equal(data[key].items, undefined);
  assert.equal(data[key].v, 3);
  const shard = Object.keys(data).find((k) => k.startsWith('rt-removal-items-v1:') && data[k][id]);
  failWrite();
  const removed = report([record('removed-mod', at + 10, { fullname: id, proof: 'fragment' })], {
    notify: true
  });
  await assert.rejects(store.record(removed), /Storage write failed/);
  assert.equal((await store.read(owner, username)).items[id].state, 'visible');
  await store.record(removed);
  assert.deepEqual(writes.at(-1).sort(), [key, shard].sort());
  const worker = restart();
  view = await worker.read(owner, username);
  assert.equal(view.items[id].state, 'removed-mod');
  assert.equal(view.unread, 1);
  assert.equal((await worker.accounts())[owner].items, 2);
  await worker.seen(owner, username);
  assert.deepEqual(writes.at(-1), [key]);
  assert.equal((await restart().read(owner, username)).unread, 0);
  await worker.clear(owner);
  assert.equal(
    Object.keys(data).some((k) => k.includes(owner)),
    false
  );
});
test('replacing a mismatched identity cannot expose its stored verdicts after restart', async () => {
  const { store, restart } = setup(),
    owner = 't2_self';
  await store.record(report([record('visible')]));
  await store.record(report([record('visible', 1799999000100, { fullname: 't1_new' })], { username: 'New' }));
  const view = await restart().read(owner, 'New');
  assert.deepEqual(Object.keys(view.items), ['t1_new']);
});
test('signed-out results for the full walk come from the item map: short-lived, statuses only', async () => {
  const now = 1800000000000,
    { store } = setup({ now: () => now });
  const h = 3600000,
    d = 24 * h,
    old = Math.floor((now - 30 * d) / 1000),
    recent = Math.floor((now - 2 * d) / 1000);
  await store.record(
    report(
      [
        ['t1_visible', 'visible', now - 11 * h, recent],
        ['t1_stale', 'visible', now - 13 * h, recent],
        ['t1_old', 'visible', now - 6 * d, old],
        ['t1_older', 'visible', now - 8 * d, old],
        ['t3_gone', 'removed-mod', now - 23 * h, recent],
        ['t1_unknown', 'unknown', now, recent]
      ].map(([fullname, state, checkedAt, created]) =>
        record(state, checkedAt, { fullname, created, proof: 'fragment' })
      )
    )
  );
  assert.deepEqual(Object.keys(await store.readProofs('t2_self', 'Example')).sort(), [
    't1_old',
    't1_visible',
    't3_gone'
  ]);
  await assert.rejects(store.readProofs('nope', 'Example'));
});
// Leases, budgets and backoff (spec §35).
test('one run at a time across tabs, at most every 15 minutes for automatic runs', async () => {
  let now = 1800000000000;
  const { store } = setup({ now: () => now }),
    me = { owner: 't2_self', username: 'Example' };
  const a = await store.lease({ ...me, tabId: 1, purpose: 'recent' });
  assert.equal(a.granted, true);
  assert.equal(a.allow, 5);
  assert.ok(a.plan);
  const b = await store.lease({ ...me, tabId: 2, purpose: 'recent' });
  assert.equal(b.granted, false);
  assert.equal(b.reason, 'busy');
  assert.equal(
    (await store.lease({ ...me, tabId: 2, purpose: 'item' })).granted,
    false,
    'an item check waits for the run too'
  );
  await store.report({ ...me, tabId: 1, leaseId: a.leaseId, requests: 2 });
  const c = await store.lease({ ...me, tabId: 2, purpose: 'recent' });
  assert.equal(c.reason, 'spacing');
  assert.equal(c.retryAt, now + 15 * 60000);
  assert.equal(
    (await store.lease({ ...me, tabId: 2, purpose: 'open' })).granted,
    true,
    'opening Removed skips the wait'
  );
  const other = await store.release({ ...me, tabId: 2 });
  assert.equal(other, true, 'the tab frees its lease');
  assert.equal(await store.release({ ...me, tabId: 2 }), false);
  now += 16 * 60000;
  assert.equal((await store.lease({ ...me, tabId: 2, purpose: 'recent' })).granted, true);
});
test('a lease expires after 2 minutes when its tab never reports', async () => {
  let now = 1800000000000;
  const { store } = setup({ now: () => now }),
    me = { owner: 't2_self', username: 'Example' };
  await store.lease({ ...me, tabId: 1, purpose: 'open' });
  now += 60000;
  assert.equal((await store.lease({ ...me, tabId: 2, purpose: 'item' })).granted, false);
  now += 61000;
  assert.equal((await store.lease({ ...me, tabId: 2, purpose: 'item' })).granted, true);
});
test('at most 40 Reddit requests an hour per account; unused requests are refunded', async () => {
  let now = 1800000000000;
  const { store } = setup({ now: () => now }),
    me = { owner: 't2_self', username: 'Example' };
  let used = 0;
  const run = await store.lease({ ...me, tabId: 1, purpose: 'open' });
  await store.report({ ...me, tabId: 1, leaseId: run.leaseId, requests: 2 });
  used += 2;
  assert.equal((await store.budget(me.owner, me.username)).requests.length, 2, '3 of 5 refunded');
  while (true) {
    now += 1000;
    const g = await store.lease({ ...me, tabId: 1, purpose: 'item' });
    if (!g.granted) {
      assert.equal(g.reason, 'budget');
      break;
    }
    await store.report({ ...me, tabId: 1, leaseId: g.leaseId, requests: 1 });
    used++;
  }
  assert.equal(used, 40);
  now += 3600000;
  assert.equal(
    (await store.lease({ ...me, tabId: 1, purpose: 'item' })).granted,
    true,
    'the hour rolls over'
  );
});
test('a refusal (HTTP 403/429) backs off 30 minutes, doubling to 4 hours; success resets it', async () => {
  let now = 1800000000000;
  const { store } = setup({ now: () => now }),
    me = { owner: 't2_self', username: 'Example' };
  const waits = [];
  for (let i = 0; i < 5; i++) {
    const g = await store.lease({ ...me, tabId: 1, purpose: 'item' });
    assert.equal(g.granted, true);
    const r = await store.report({ ...me, tabId: 1, leaseId: g.leaseId, requests: 1, refused: true });
    waits.push((r.backoffUntil - now) / 60000);
    const denied = await store.lease({ ...me, tabId: 1, purpose: 'open' });
    assert.equal(denied.reason, 'backoff');
    now = r.backoffUntil + 1;
    now += 3600000;
  }
  assert.deepEqual(waits, [30, 60, 120, 240, 240]);
  const g = await store.lease({ ...me, tabId: 1, purpose: 'item' });
  const r = await store.report({ ...me, tabId: 1, leaseId: g.leaseId, requests: 1 });
  assert.equal(r.backoffUntil, 0);
});
test('new items are followed up about 2 and 60 minutes after posting; old ones are not', async () => {
  let now = 1800000000000;
  const { store } = setup({ now: () => now }),
    me = { owner: 't2_self', username: 'Example' };
  await store.enqueue({
    ...me,
    items: [
      { fullname: 't1_new', created: Math.floor((now - 30000) / 1000) },
      { fullname: 't1_old', created: Math.floor((now - 5 * 3600000) / 1000) }
    ]
  });
  let s = await store.budget(me.owner, me.username);
  assert.deepEqual(
    s.queue.map((q) => q.fullname),
    ['t1_new', 't1_new']
  );
  now += 100000;
  let lease = await store.lease({ ...me, tabId: 1, purpose: 'open' });
  assert.deepEqual(
    lease.plan.followUps.map((f) => f.fullname),
    ['t1_new']
  );
  await store.report({ ...me, tabId: 1, leaseId: lease.leaseId, requests: 1, done: ['t1_new'] });
  s = await store.budget(me.owner, me.username);
  assert.equal(s.queue.length, 1, 'the 60-minute check remains');
});
test('the sweep picks the window with the most overdue items and anchors it on the stored item just above', async () => {
  const now = 1800000000000,
    { store } = setup({ now: () => now }),
    me = { owner: 't2_self', username: 'Example' },
    day = 86400000,
    h = 3600000;
  const items = [];
  for (let i = 0; i < 80; i++) {
    const created = Math.floor((now - (i + 1) * day) / 1000);
    const due = i >= 40 && i < 60;
    items.push(
      record('visible', now - (due ? 40 * day : h), { fullname: 't1_i' + i, created, proof: 'fragment' })
    );
  }
  items[39].state = 'deleted';
  await store.record(report(items));
  const lease = await store.lease({ ...me, tabId: 1, purpose: 'open' });
  assert.equal(lease.plan.sweep.anchor, 't1_i38', 'the deleted item just above is skipped as an anchor');
  assert.equal(lease.plan.sweep.ids.length, 20);
  assert.equal(lease.plan.sweep.ids[0], 't1_i40');
});
test('deleted, private and quarantined items are never due', async () => {
  const now = 1800000000000,
    { store: s2 } = setup({ now: () => now }),
    old = Math.floor((now - 200 * 86400000) / 1000);
  await s2.record(
    report([
      record('deleted', now - 400 * 86400000, { fullname: 't1_d', created: old, proof: 'fragment' }),
      record('unknown', now - 400 * 86400000, {
        fullname: 't1_p',
        created: old,
        flags: ['private-community']
      }),
      record('visible', now - 400 * 86400000, {
        fullname: 't1_q',
        created: old,
        flags: ['quarantined-community'],
        proof: 'author'
      }),
      record('visible', now, { fullname: 't1_top', created: old + 100, proof: 'author' })
    ])
  );
  const lease = await s2.lease({ owner: 't2_self', username: 'Example', tabId: 1, purpose: 'open' });
  assert.equal(lease.plan.sweep?.ids?.length || 0, 0);
  assert.ok(
    lease.plan.recent.t1_d.restricted &&
      lease.plan.recent.t1_p.restricted &&
      lease.plan.recent.t1_q.restricted
  );
});
test('the saved Removed list keeps removed items only, per account, bounded, for 30 days', async () => {
  let now = 1800000000000;
  const { store, data } = setup({ now: () => now }),
    day = 86400000;
  const item = (id, extra = {}) => ({
    fullname: 't3_' + id,
    kind: 'post',
    id,
    created: 1790000000,
    subreddit: 'Alpha',
    permalink: '/r/Alpha/comments/' + id + '/title/',
    title: 'Title ' + id,
    body: 'Body ' + id,
    source: 'reddit',
    removal: {
      state: 'removed-mod',
      confidence: 'verified',
      why: 'Native evidence',
      flags: ['gone', 'bogus']
    },
    ...extra
  });
  await store.saveList({
    owner: 't2_self',
    username: 'Example',
    items: [
      item('a1'),
      item('b2', { removal: { state: 'visible', confidence: 'verified', why: '', flags: [] } }),
      item('c3', { token: 'SECRET', body: 'x'.repeat(9000) }),
      { fullname: 'bad' }
    ]
  });
  const list = await store.readList('t2_self', 'Example');
  assert.deepEqual(
    Array.from(list.items, (i) => i.fullname),
    ['t3_a1', 't3_c3']
  );
  assert.deepEqual([...list.items[0].removal.flags], ['gone']);
  assert.ok(list.items[1].body.length <= 4000);
  assert.equal(JSON.stringify(data).includes('SECRET'), false);
  assert.equal((await store.readList('t2_self', 'Other')).items.length, 0, 'bound to the account name');
  now += 31 * day;
  assert.equal((await store.readList('t2_self', 'Example')).items.length, 0, 'expires after 30 days');
});

test('Removed migrates a saved snapshot, filters across its full directory, and reads only the requested card pages', async () => {
  const { store, data, reads } = setup(),
    owner = 't2_self',
    username = 'Example';
  const saved = Array.from({ length: 60 }, (_, index) => ({
    fullname: 't3_p' + index,
    kind: 'post',
    id: 'p' + index,
    created: 1790000060 - index,
    subreddit: index < 32 ? 'Alpha' : 'Beta',
    permalink: '/r/Alpha/comments/p' + index + '/title/',
    body: 'saved text',
    removal: { state: 'removed-mod', confidence: 'verified', why: 'Native evidence', flags: [] }
  }));
  data['rt-removal-list-v1:' + owner] = { username, savedAt: 1799999000000, items: saved };
  const first = await store.readPage(owner, username);
  assert.equal(first.items.length, 25);
  assert.equal(first.total, 60);
  assert.equal(data['rt-removal-list-v1:' + owner].items, undefined);
  reads.length = 0;
  const tail = await store.readPage(owner, username, { after: first.next });
  assert.equal(tail.items[0].snapshot.fullname, 't3_p25');
  assert.equal(tail.items.length, 25);
  assert.deepEqual(
    reads.flat().filter((key) => key.startsWith('rt-removal-cards-v1:')),
    ['rt-removal-cards-v1:t2_self:1']
  );
  const filtered = await store.readPage(owner, username, { params: 'rt_sub=Beta' });
  assert.equal(filtered.total, 28);
  assert.equal(filtered.items[0].snapshot.fullname, 't3_p32');
  assert.equal(
    (await store.readPage(owner, username, { params: 'rt_sub=Beta', after: filtered.next })).items.length,
    3
  );
  await store.clear(owner);
  assert.ok(!Object.keys(data).some((key) => key.startsWith('rt-removal-cards-v1:')));
});

test('saved Removed rows keep bounded vote facts and safe preview URLs without retaining unrelated fields', async () => {
  const { store } = setup();
  await store.saveList({
    owner: 't2_self',
    username: 'Example',
    items: [
      {
        fullname: 't3_facts',
        kind: 'post',
        id: 'facts',
        created: 1790000000,
        subreddit: 'Alpha',
        permalink: '/r/Alpha/comments/facts/title/',
        title: 'Saved facts',
        body: 'Text',
        score: 57,
        comments: 8,
        postScore: 99,
        postComments: 12,
        thumbnail: 'https://preview.redd.it/syntheticpreview.jpg',
        token: 'SECRET',
        removal: { state: 'removed-mod', confidence: 'verified', why: 'Native', flags: [] }
      }
    ]
  });
  const [item] = (await store.readList('t2_self', 'Example')).items;
  assert.equal(item.score, 57);
  assert.equal(item.comments, 8);
  assert.equal(item.postScore, 99);
  assert.equal(item.postComments, 12);
  assert.equal(item.thumbnail, 'https://preview.redd.it/syntheticpreview.jpg');
  assert.equal(item.token, undefined);
});

test('the saved Removed list remembers when its last complete archive-history read started, never a future or bogus time', async () => {
  let now = 1800000000000;
  const { store } = setup({ now: () => now });
  const item = {
    fullname: 't3_a1',
    kind: 'post',
    id: 'a1',
    created: 1790000000,
    subreddit: 'Alpha',
    permalink: '/r/Alpha/comments/a1/title/',
    title: 'T',
    body: 'B',
    source: 'arctic-shift',
    removal: { state: 'removed-mod', confidence: 'verified', why: '', flags: ['gone'] }
  };
  await store.saveList({ owner: 't2_self', username: 'Example', items: [item], historyAt: now - 1000 });
  assert.equal((await store.readList('t2_self', 'Example')).historyAt, now - 1000);
  await store.saveList({ owner: 't2_self', username: 'Example', items: [item] });
  assert.equal((await store.readList('t2_self', 'Example')).historyAt, 0, 'no complete read: no time');
  for (const bad of [now + 60000, 'x', -5]) {
    await store.saveList({ owner: 't2_self', username: 'Example', items: [item], historyAt: bad });
    assert.equal((await store.readList('t2_self', 'Example')).historyAt, 0);
  }
});

test('an item lease cannot be replaced in the same tab, and old reports cannot alter the next lease', async () => {
  let now = 1800000000000;
  const { store } = setup({ now: () => now }),
    me = { owner: 't2_self', username: 'Example', tabId: 1 };
  const first = await store.lease({ ...me, purpose: 'item' });
  assert.equal((await store.lease({ ...me, purpose: 'open' })).reason, 'busy');
  now += 31000;
  const next = await store.lease({ ...me, purpose: 'open' });
  assert.equal(next.granted, true);
  assert.equal(await store.release({ ...me, leaseId: first.leaseId }), false);
  assert.equal((await store.report({ ...me, leaseId: first.leaseId, refused: true, end: true })).ok, false);
  assert.equal(await store.activePurpose({ ...me, leaseId: next.leaseId }), 'open');
});

test('a follow-up is granted at two minutes despite recent-run spacing', async () => {
  let now = 1800000000000;
  const { store } = setup({ now: () => now }),
    me = { owner: 't2_self', username: 'Example', tabId: 1 };
  const initial = await store.lease({ ...me, purpose: 'recent' });
  await store.report({ ...me, leaseId: initial.leaseId, requests: 2 });
  const queued = await store.enqueue({ ...me, items: [{ fullname: 't1_fresh', created: now / 1000 }] });
  assert.equal(queued.nextFollowUp, now + 120000);
  assert.equal((await store.lease({ ...me, purpose: 'follow-up' })).reason, 'scheduled');
  now += 120000;
  const due = await store.lease({ ...me, purpose: 'follow-up' });
  assert.equal(due.plan.followUps[0].fullname, 't1_fresh');
  const result = await store.report({ ...me, leaseId: due.leaseId, requests: 1, done: ['t1_fresh'] });
  assert.equal(result.nextFollowUp, now + 58 * 60000);
  assert.equal((await store.lease({ ...me, purpose: 'recent' })).reason, 'spacing');
});
