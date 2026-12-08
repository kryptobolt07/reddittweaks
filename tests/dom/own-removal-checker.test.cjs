// Incremental removal runs (docs/own-removal-detection-spec.md §35): request counts, classification, sweep, budgets.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const NOW = Date.parse('2026-12-03T12:00:00Z'),
  ago = (min) => Math.floor((NOW - min * 60000) / 1000);
const ALLOWED = new Set(['removal-own-page', 'removal-public-profile', 'removal-public']);
function post(id, { category = null, created = ago(600), sub = 'Alpha', state = '' } = {}) {
  return {
    fullname: 't3_' + id,
    id,
    kind: 'post',
    created,
    subreddit: sub,
    permalink: '/r/' + sub + '/comments/' + id + '/t/',
    title: 'T',
    body: 'Body',
    moderation: {
      category,
      nativeRemoved: Boolean(state),
      subredditType: 'public',
      quarantined: false,
      visibilityKnown: false,
      native: true
    }
  };
}
function comment(id, { created = ago(600), sub = 'Alpha', type = 'public', body = 'Comment' } = {}) {
  return {
    fullname: 't1_' + id,
    id,
    kind: 'comment',
    created,
    subreddit: sub,
    permalink: '/r/' + sub + '/comments/p/t/' + id + '/',
    body,
    moderation: {
      category: null,
      nativeRemoved: false,
      subredditType: type,
      quarantined: false,
      visibilityKnown: false,
      native: true
    }
  };
}
async function setup(
  t,
  {
    own = [],
    visitor = [],
    plan = {},
    proofs = {},
    window = null,
    windowVisitor = null,
    lease,
    hidden = false,
    settings = { archiveDiscovery: false },
    archive
  } = {}
) {
  const dom = new JSDOM('<main></main>', {
      url: 'https://www.reddit.com/r/Alpha/',
      runScripts: 'outside-only',
      pretendToBeVisual: true
    }),
    W = dom.window;
  t.after(() => W.close());
  for (const f of ['post-model.js', 'removal-model.js', 'native-removal.js', 'own-removal.js'])
    W.eval(fs.readFileSync('extension/' + f, 'utf8'));
  if (hidden) Object.defineProperty(W.document, 'visibilityState', { value: 'hidden' });
  const reads = [],
    sent = [],
    archives = [];
  const send = async (m) => {
    sent.push(m);
    if (m.action === 'lease')
      return {
        ok: true,
        ...(lease
          ? lease(m)
          : {
              granted: true,
              leaseId: 'L1',
              allow: 5,
              plan: { recent: {}, followUps: [], sweep: null, shownSubs: [], ...plan }
            })
      };
    return { ok: true };
  };
  const reddit = async (p) => {
    reads.push(p);
    assert.ok(ALLOWED.has(p.action), p.action);
    assert.equal(p.url, undefined);
    if (p.action === 'removal-own-page') return p.anchor ? window : { posts: own, hasMore: true };
    if (p.action === 'removal-public-profile') return p.anchor ? windowVisitor : { items: visitor };
    const proof = proofs[p.fullname];
    return {
      proof:
        typeof proof === 'function'
          ? proof()
          : { fullname: p.fullname, status: 'visible', verified: true, ...proof }
    };
  };
  const c = new W.RTOwnRemoval.Checker({
    doc: W.document,
    send,
    reddit,
    archive: async (m) => {
      archives.push(m);
      return archive ? archive(m) : { ok: true, posts: [] };
    },
    now: () => NOW,
    identity: () => ({ owner: 't2_self', username: 'Example' }),
    settings: () => settings,
    quietMs: 0
  });
  Object.defineProperty(W.document, 'readyState', { value: 'complete' });
  return { W, c, reads, sent, archives, report: () => sent.find((m) => m.action === 'report') };
}
test('recent check: posts from the author view, visible comments from the visitor page, the rest one signed-out read each, newest first, within 5 requests', async (t) => {
  const s = await setup(t, {
    own: [
      post('removed', { category: 'moderator' }),
      post('fine'),
      comment('seen'),
      comment('young', { created: ago(5) }),
      comment('older', { created: ago(900) }),
      comment('newer', { created: ago(300) })
    ],
    visitor: [{ fullname: 't1_seen', created: ago(600), subreddit: 'alpha' }],
    proofs: { t1_newer: { status: 'removed' } }
  });
  const out = await s.c.runNow('recent');
  assert.equal(out.granted, true);
  assert.deepEqual(
    s.reads.map((r) => r.action + (r.fullname ? ':' + r.fullname : '')),
    ['removal-own-page', 'removal-public-profile', 'removal-public:t1_newer', 'removal-public:t1_older']
  );
  const r = s.report();
  assert.equal(r.requests, 4);
  assert.ok(r.requests <= 5);
  assert.equal(r.refused, false);
  const by = Object.fromEntries(r.records.map((x) => [x.fullname, x]));
  assert.equal(by.t3_removed.state, 'removed-mod');
  assert.equal(by.t3_removed.proof, 'author');
  assert.equal(by.t3_fine.state, 'visible');
  assert.equal(by.t3_fine.proof, 'author');
  assert.equal(by.t1_seen.proof, 'visitor');
  assert.equal(
    by.t1_young.state,
    'unknown',
    'a young comment is saved for follow-ups without counting as checked or removed'
  );
  assert.equal(by.t1_newer.state, 'removed-unknown');
  assert.equal(by.t1_newer.proof, 'fragment');
  assert.equal(by.t1_older.state, 'visible');
  for (const x of r.records) {
    assert.equal(x.body, undefined);
    assert.equal(x.title, undefined);
  }
});
test('at most 3 single reads a run, and two requests are kept for the sweep', async (t) => {
  const own = Array.from({ length: 6 }, (_, i) => comment('c' + i, { created: ago(100 + i) }));
  const a = await setup(t, { own });
  await a.c.runNow('recent');
  assert.equal(a.reads.filter((r) => r.action === 'removal-public').length, 3);
  assert.equal(a.report().requests, 5);
  const b = await setup(t, {
    own,
    plan: { sweep: { anchor: 't1_anchor', ids: ['t1_w1'], extend: false } },
    window: { posts: [], hasMore: true },
    windowVisitor: { items: [] }
  });
  await b.c.runNow('recent');
  assert.equal(b.reads.filter((r) => r.action === 'removal-public').length, 1);
  assert.equal(b.reads.length, 5);
  assert.equal(b.report().requests, 5);
});
test('the sweep reads one older window with a cursor built from a stored item; absence counts only inside the visitor page’s coverage', async (t) => {
  const s = await setup(t, {
    plan: { sweep: { anchor: 't1_anchor', ids: ['t1_w2'], extend: false } },
    window: {
      posts: [
        comment('w1', { created: ago(5000) }),
        comment('w2', { created: ago(5100) }),
        comment('w3', { created: ago(9000) }),
        post('wp', { created: ago(5050) })
      ],
      hasMore: true
    },
    windowVisitor: {
      items: [
        { fullname: 't1_w1', created: ago(5000), subreddit: 'alpha' },
        { fullname: 't3_wp', created: ago(5200), subreddit: 'alpha' }
      ]
    },
    proofs: { t1_w2: { status: 'removed' } }
  });
  await s.c.runNow('recent');
  const sweep = s.reads.filter((r) => r.anchor);
  assert.equal(sweep.length, 2);
  for (const r of sweep) {
    assert.equal(r.anchor, 't1_anchor');
    assert.equal(r.stored, true);
  }
  const by = Object.fromEntries(s.report().records.map((x) => [x.fullname, x]));
  assert.equal(by.t1_w1.state, 'visible');
  assert.equal(by.t1_w2.state, 'removed-unknown');
  assert.equal(by.t1_w2.proof, 'fragment');
  assert.equal(by.t1_w3.state, 'unknown', 'outside coverage remains unknown');
  assert.ok(!s.reads.some((r) => r.fullname === 't1_w3'));
  assert.equal(by.t3_wp.proof, 'author');
});
test('an extending sweep that reaches the end of your profile says so', async (t) => {
  const s = await setup(t, {
    plan: { sweep: { anchor: 't1_last', ids: [], extend: true } },
    window: { posts: [], hasMore: false },
    windowVisitor: { items: [] }
  });
  await s.c.runNow('recent');
  assert.equal(s.report().end, true);
});
test('HTTP 429 on a signed-out read stops the run and reports the refusal (the worker backs off)', async (t) => {
  const s = await setup(t, {
    own: [comment('a', { created: ago(100) }), comment('b', { created: ago(200) })],
    proofs: {
      t1_a: () => ({
        fullname: 't1_a',
        status: 'unknown',
        verified: false,
        why: 'Signed-out check unavailable: Reddit blocked logged-out item checks (HTTP 429).'
      })
    }
  });
  await s.c.runNow('recent');
  assert.deepEqual(s.reads.map((r) => r.fullname).filter(Boolean), ['t1_a']);
  const r = s.report();
  assert.equal(r.refused, true);
  assert.equal(r.requests, 3);
  assert.equal(
    r.records.find((x) => x.fullname === 't1_a').state,
    'unknown',
    'a failure never becomes a verdict'
  );
});
test('a refused signed-in page reports the refusal and reads nothing else', async (t) => {
  const s = await setup(t);
  s.c.reddit = async (p) => {
    s.reads.push(p);
    throw Error('Reddit could not load your native profile (HTTP 403).');
  };
  await s.c.runNow('recent');
  assert.equal(s.reads.length, 1);
  assert.equal(s.report().refused, true);
});
test('deleted items and private or quarantined communities are never read signed out', async (t) => {
  const s = await setup(t, {
    own: [
      comment('gone', { body: '[deleted]' }),
      comment('priv', { type: 'private' }),
      { ...comment('quar'), moderation: { ...comment('quar').moderation, quarantined: true } }
    ],
    plan: {
      followUps: [{ fullname: 't1_old', created: ago(3), known: { state: 'deleted', restricted: true } }]
    }
  });
  await s.c.runNow('recent');
  assert.equal(s.reads.filter((r) => r.action === 'removal-public').length, 0);
  const by = Object.fromEntries(s.report().records.map((x) => [x.fullname, x]));
  assert.equal(by.t1_gone.state, 'deleted');
  assert.ok(by.t1_priv.flags.includes('private-community'));
  assert.ok(by.t1_quar.flags.includes('quarantined-community'));
});
test('new items are followed up with a signed-out read even when not on your newest page', async (t) => {
  const s = await setup(t, {
    plan: { followUps: [{ fullname: 't1_new', created: ago(3), known: null }] },
    proofs: { t1_new: { status: 'removed' } }
  });
  await s.c.runNow('recent');
  const read = s.reads.find((r) => r.fullname === 't1_new');
  assert.equal(read.stored, true);
  const r = s.report();
  assert.deepEqual([...r.done], ['t1_new']);
  assert.equal(r.records.find((x) => x.fullname === 't1_new').state, 'removed-unknown');
});
test('with the archive on, a newly removed comment is labelled in one batched lookup', async (t) => {
  const T = ago(600);
  const s = await setup(t, {
    settings: { archiveDiscovery: true },
    own: [comment('x', { created: T })],
    proofs: { t1_x: { status: 'removed' } },
    archive: () => ({
      ok: true,
      posts: [
        {
          fullname: 't1_x',
          id: 'x',
          author: 'Example',
          kind: 'comment',
          body: 'Comment',
          created: T,
          retrieved: T + 600
        }
      ]
    })
  });
  await s.c.runNow('recent');
  assert.equal(s.archives.length, 1);
  assert.deepEqual([...s.archives[0].ids], ['x']);
  const rec = s.report().records.find((x) => x.fullname === 't1_x');
  assert.equal(rec.state, 'removed-mod');
  assert.equal(rec.confidence, 'likely');
  const off = await setup(t, {
    own: [comment('x', { created: T })],
    proofs: { t1_x: { status: 'removed' } }
  });
  await off.c.runNow('recent');
  assert.equal(off.archives.length, 0);
});
test('a hidden tab, a denied lease or a page transition sends no Reddit request', async (t) => {
  const hidden = await setup(t, { hidden: true, own: [comment('a')] });
  assert.equal(await hidden.c.runNow('recent'), null);
  assert.equal(hidden.sent.length, 0);
  assert.equal(hidden.reads.length, 0);
  const denied = await setup(t, {
    own: [comment('a')],
    lease: () => ({ granted: false, reason: 'spacing', retryAt: NOW + 600000 })
  });
  const r = await denied.c.runNow('recent');
  assert.equal(r.granted, false);
  assert.equal(denied.reads.length, 0);
  denied.c.enable(false);
  const moving = await setup(t, { own: [comment('a')] });
  moving.c.quietMs = 60000;
  moving.c.lastNav = performance.now();
  assert.equal(await moving.c.runNow('recent'), null);
  assert.equal(moving.reads.length, 0);
  moving.c.enable(false);
});
test('an account switch mid-run reports nothing for the old account', async (t) => {
  const s = await setup(t, { own: [comment('a', { created: ago(100) })] });
  let me = { owner: 't2_self', username: 'Example' };
  s.c.identity = () => me;
  const reddit = s.c.reddit;
  s.c.reddit = async (p) => {
    const r = await reddit(p);
    if (p.action === 'removal-public-profile') me = { owner: 't2_other', username: 'Other' };
    return r;
  };
  await s.c.runNow('recent');
  assert.equal(s.report(), undefined);
  assert.ok(s.sent.some((m) => m.action === 'release'));
});
test('automatic runs hold one timer only while enabled and visible, and free the lease on pagehide', async (t) => {
  const s = await setup(t);
  s.c.enable(true);
  assert.ok(s.c.timer);
  s.c.leaseHolder = { owner: 't2_self', username: 'Example' };
  s.W.dispatchEvent(new s.W.Event('pagehide'));
  assert.ok(s.sent.some((m) => m.action === 'release'));
  s.c.enable(false);
  assert.equal(s.c.timer, 0);
});

test('a due follow-up checks only the queued item under the same lease', async (t) => {
  const s = await setup(t, {
    plan: { followUps: [{ fullname: 't1_new', created: ago(2), known: { state: 'unknown' } }] },
    proofs: { t1_new: { status: 'removed' } }
  });
  const out = await s.c.runNow('follow-up');
  assert.equal(out.used, 1);
  assert.deepEqual(
    s.reads.map((r) => r.action),
    ['removal-public']
  );
  assert.equal(s.report().records[0].state, 'removed-unknown');
  assert.equal(s.report().done[0], 't1_new');
});

test('a fresh fragment can establish approval even while the signed-in card shows old removal metadata', async (t) => {
  const s = await setup(t, { proofs: { t1_old: { status: 'visible' } } });
  const p = comment('old');
  p.moderation.nativeRemoved = true;
  p.moderation.category = 'moderator';
  const result = await s.c.checkItem({ ...p, knownState: 'removed-mod' });
  assert.equal(result.record.state, 'visible');
  assert.equal(result.record.proof, 'fragment');
  assert.equal(s.reads[0].refresh, true);
});

test('older-only checks use native continuations without fetching either newest page', async (t) => {
  const s = await setup(t, {
    plan: { checkRecent: false, sweep: { anchor: 't1_anchor', ids: [], extend: true } },
    window: { posts: [], hasMore: false },
    windowVisitor: { items: [] }
  });
  await s.c.runNow('recent');
  assert.deepEqual(
    s.reads.map((r) => [r.action, r.anchor]),
    [
      ['removal-own-page', 't1_anchor'],
      ['removal-public-profile', 't1_anchor']
    ]
  );
  assert.equal(s.report().requests, 2);
});
