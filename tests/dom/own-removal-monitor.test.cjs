// On-screen own-item badges and rechecks (docs/own-removal-detection-spec.md §35): results come from the store; your
// comments on screen are rechecked signed out when their result is due, through the worker's budget.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { installClock } = require('../helpers/clock.cjs');
const T = '2026-11-15T10:00:00Z',
  postCard = (id = 'post1', author = 'Example', state = 'UNMODERATED', extra = '') =>
    `<shreddit-post id="t3_${id}" author="${author}" author-id="${author === 'Example' ? 't2_self' : 't2_other'}" item-state="${state}" created-timestamp="${T}" subreddit-name="Alpha" permalink="/r/Alpha/comments/${id}/title/" post-title="Example" ${extra}><div slot="credit-bar"><faceplate-timeago ts="${T}"></faceplate-timeago></div><div slot="text-body">Own text</div></shreddit-post>`;
const commentCard = (id = 'c1', author = 'Example', extra = '', created = T) =>
  `<shreddit-comment thingid="t1_${id}" comment-id="t1_${id}" author="${author}" author-id="${author === 'Example' ? 't2_self' : 't2_other'}" created-timestamp="${created}" permalink="/r/Alpha/comments/post1/title/${id}/" ${extra}><div slot="commentMeta"><faceplate-timeago ts="${created}"></faceplate-timeago></div><div slot="comment"><p>Own comment ${id}</p></div></shreddit-comment>`;
async function setup(
  t,
  {
    visible = () => true,
    settings = { ownRemoval: true, archiveDiscovery: false },
    stored = {},
    html = postCard() + postCard('other', 'Other'),
    observe = false,
    grant = () => ({ granted: true, leaseId: 'L' + Math.random() }),
    proof,
    visitor,
    now = () => Date.parse('2026-11-15T12:00:00Z'),
    virtual = false
  } = {}
) {
  const dom = new JSDOM(
      '<shreddit-app user-logged-in="true" logged-in-user-id="t2_self"></shreddit-app><reddit-page-data data="{&quot;profile&quot;:{&quot;id&quot;:&quot;t2_self&quot;,&quot;name&quot;:&quot;Example&quot;}}"></reddit-page-data><main>' +
        html +
        '</main>',
      {
        url: 'https://www.reddit.com/r/Alpha/comments/post1/title/',
        runScripts: 'outside-only',
        pretendToBeVisual: true
      }
    ),
    W = dom.window,
    calls = [],
    reads = [];
  let m;
  t.after(() => {
    m?.destroy();
    W.close();
  });
  const clock = virtual ? installClock(t, W) : null; // the scan throttle runs on virtual time
  for (const f of ['post-model.js', 'removal-model.js', 'native-removal.js', 'own-removal.js'])
    W.eval(fs.readFileSync('extension/' + f, 'utf8'));
  const send = async (message) => {
    calls.push(message);
    if (message.action === 'lookup')
      return {
        ok: true,
        items: Object.fromEntries(Object.entries(stored).filter(([k]) => message.fullnames.includes(k)))
      };
    if (message.action === 'lease') return { ok: true, ...grant(message) };
    return { ok: true };
  };
  const reddit = async (params) => {
    reads.push(params);
    if (params.action === 'removal-public')
      return {
        proof: proof ? proof(params) : { fullname: params.fullname, status: 'visible', verified: true }
      };
    if (params.action === 'removal-public-profile') return visitor ? visitor(params) : { items: [] };
    throw Error('unexpected ' + params.action);
  };
  m = new W.RTOwnRemoval.Monitor({
    observe,
    visible,
    readSettings: async () => settings,
    send,
    reddit,
    archive: async () => ({ ok: true, posts: [] }),
    now,
    gapMs: 0
  });
  await m.ready;
  if (clock) await clock.tickAsync(20);
  else await new Promise((r) => setTimeout(r, 20));
  return { W, m, calls, reads, clock };
}
const records = (s) =>
  s.calls.filter((x) => ['record', 'report'].includes(x.action)).flatMap((x) => x.records || []);
test('a post’s removal comes from the author view with no Reddit request; other authors are left alone', async (t) => {
  const s = await setup(t, {
    html:
      postCard('post1', 'Example', 'REMOVED', 'removed-by-category="moderator"') +
      postCard('other', 'Other', 'REMOVED', 'removed-by-category="moderator"')
  });
  assert.equal(s.reads.length, 0);
  assert.equal(s.W.document.querySelectorAll('[data-rt-own-removal]').length, 1);
  const r = records(s);
  assert.equal(r.length, 1);
  assert.equal(r[0].state, 'removed-mod');
  assert.equal(r[0].proof, 'author');
});
test('a stored result paints at once and a fresh one is not rechecked', async (t) => {
  const now = Date.parse('2026-11-15T12:00:00Z'),
    s = await setup(t, {
      html: commentCard(),
      stored: {
        t1_c1: {
          fullname: 't1_c1',
          state: 'removed-mod',
          confidence: 'likely',
          why: 'Archive',
          checkedAt: now - 5 * 60000,
          flags: []
        }
      }
    });
  assert.equal(s.reads.length, 0, 'checked 5 minutes ago');
  const pill = s.W.document.querySelector('[data-rt-own-removal]');
  assert.match(pill.title, /Removed by moderators \(likely\)/);
  assert.match(pill.title, /Checked 5 min ago/);
});
test('an on-screen recent comment whose result is older than an hour is checked once, signed out, through a grant', async (t) => {
  const now = Date.parse('2026-11-15T12:00:00Z'),
    s = await setup(t, {
      html: commentCard(),
      stored: {
        t1_c1: {
          fullname: 't1_c1',
          state: 'visible',
          confidence: 'verified',
          checkedAt: now - 61 * 60000,
          flags: []
        }
      },
      proof: (p) => ({ fullname: p.fullname, status: 'removed', verified: true })
    });
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(
    s.reads.map((r) => r.action),
    ['removal-public']
  );
  assert.equal(s.calls.filter((c) => c.action === 'lease' && c.purpose === 'item').length, 1);
  const report = s.calls.find((c) => c.action === 'report');
  assert.equal(report.requests, 1);
  assert.equal(report.records[0].state, 'removed-unknown');
  assert.equal(report.records[0].proof, 'fragment');
  assert.ok(s.W.document.querySelector('[data-rt-own-removal]'));
  await s.m.scan();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(s.reads.length, 1, 'not again on the next scan');
});
test('denied grants (budget, backoff) send nothing and pause the queue', async (t) => {
  const s = await setup(t, {
    html: commentCard(),
    grant: () => ({ granted: false, reason: 'budget', retryAt: Date.now() + 600000 })
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(s.reads.length, 0);
  assert.equal(
    s.calls.some((c) => c.action === 'report'),
    false
  );
  await s.m.scan();
  assert.equal(s.reads.length, 0);
});
test('several stale comments from the last week share one signed-out read of your newest page', async (t) => {
  const s = await setup(t, {
    html:
      commentCard('c1', 'Example', '', '2026-11-15T11:00:00Z') +
      commentCard('c2', 'Example', '', '2026-11-15T11:10:00Z') +
      commentCard('c3', 'Example', '', '2026-11-15T11:20:00Z'),
    visitor: () => ({
      items: [
        { fullname: 't1_c1', created: 1, subreddit: 'alpha' },
        { fullname: 't1_c2', created: 1, subreddit: 'alpha' }
      ]
    })
  });
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(
    s.reads.map((r) => r.action + (r.fullname ? ':' + r.fullname : '')),
    ['removal-public-profile', 'removal-public:t1_c3']
  );
  const r = records(s);
  assert.equal(r.find((x) => x.fullname === 't1_c1').proof, 'visitor');
  assert.equal(r.find((x) => x.fullname === 't1_c3').proof, 'fragment');
});
test('deleted, private and quarantined items are never checked', async (t) => {
  const now = Date.parse('2026-11-15T12:00:00Z');
  const s = await setup(t, {
    html:
      commentCard('c1') +
      commentCard('c2', 'Example', 'subreddit-type="private"') +
      postCard('q1', 'Example', 'UNMODERATED', 'quarantined'),
    stored: { t1_c1: { fullname: 't1_c1', state: 'deleted', checkedAt: now - 99 * 86400000, flags: [] } }
  });
  await s.m.scan();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(
    s.reads
      .map((r) => r.fullname)
      .filter(Boolean)
      .sort(),
    [],
    'no signed-out read for deleted, private or quarantined items'
  );
});
test('a hidden tab makes no checks; the queue resumes when visible again', async (t) => {
  let shown = false;
  const s = await setup(t, { visible: () => shown, html: commentCard() });
  assert.equal(s.reads.length, 0);
  shown = true;
  await s.m.scan();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(s.reads.length, 1);
});
test('settings off and sign-out clear badges immediately; off holds no observers, timers or listeners', async (t) => {
  const s = await setup(t, { html: postCard('post1', 'Example', 'AUTOMOD_FILTERED'), observe: true });
  assert.equal(s.W.document.querySelectorAll('[data-rt-own-removal]').length, 1);
  await s.m.configure({ ownRemoval: false });
  assert.equal(s.W.document.querySelectorAll('[data-rt-own-removal]').length, 0);
  assert.equal(s.m.watching, false);
  assert.equal(s.m.checker.auto, false);
  assert.equal(s.m.checker.timer, 0);
  let scans = 0;
  const scan = s.m.scan.bind(s.m);
  s.m.scan = () => {
    scans++;
    return scan();
  };
  s.W.document.querySelector('shreddit-post').remove();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(scans, 0);
  await s.m.configure({ ownRemoval: true });
  s.W.document.querySelector('shreddit-app').setAttribute('user-logged-in', 'false');
  await s.m.scan();
  assert.equal(s.W.document.querySelectorAll('[data-rt-own-removal]').length, 0);
});
test('a late check after an account switch is never reported for the old account', async (t) => {
  let release;
  const gate = new Promise((r) => (release = r));
  const s = await setup(t, {
    html: commentCard(),
    proof: (p) => ({ fullname: p.fullname, status: 'removed', verified: true })
  });
  await new Promise((r) => setTimeout(r, 20));
  const before = s.calls.filter((c) => c.action === 'report').length;
  assert.equal(before, 1);
  s.m.checker.reddit = async () => {
    await gate;
    return { proof: { fullname: 't1_c1', status: 'removed', verified: true } };
  };
  s.m.known.clear();
  s.m.queue.clear();
  const job = s.m.scan();
  await new Promise((r) => setTimeout(r, 10));
  s.W.document.querySelector('shreddit-app').setAttribute('logged-in-user-id', 't2_other');
  s.m.idCache = null;
  release();
  await job;
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(s.calls.filter((c) => c.action === 'report' && c.owner === 't2_self').length, before);
});
test('host replacement and repeated scans reuse results without duplicate badges or records', async (t) => {
  const s = await setup(t, { html: postCard('post1', 'Example', 'AUTOMOD_FILTERED') }),
    original = s.W.document.querySelector('shreddit-post');
  const replacement = original.cloneNode(true);
  original.replaceWith(replacement);
  await s.m.scan();
  await s.m.scan();
  assert.equal(replacement.querySelectorAll('[data-rt-own-removal]').length, 1);
  assert.equal(s.calls.filter((x) => x.action === 'record').length, 1);
});
test('a removal is a red ban icon after the time, with its wording in the tooltip only', async (t) => {
  const s = await setup(t, { html: postCard('post1', 'Example', 'AUTOMOD_FILTERED') });
  const pill = s.W.document.querySelector('[data-rt-own-removal]');
  assert.ok(pill);
  assert.equal(pill.textContent.trim(), '');
  assert.ok(pill.querySelector('svg'));
  assert.match(pill.title, /Removed/);
  assert.equal(pill.previousElementSibling?.tagName, 'FACEPLATE-TIMEAGO');
});
test('cards inside the Removed views are left to those views', async (t) => {
  const s = await setup(t, {
    html:
      '<shreddit-feed data-rt-ui="removed-feed">' +
      postCard('post1', 'Example', 'AUTOMOD_FILTERED') +
      '</shreddit-feed><div data-rt-ui="search-feed">' +
      commentCard() +
      '</div>'
  });
  assert.equal(s.W.document.querySelectorAll('[data-rt-own-removal]').length, 0);
  assert.equal(s.reads.length, 0);
});
test('scrolling and page churn scan at most every 300 ms', async (t) => {
  const s = await setup(t, { html: postCard(), observe: true, virtual: true });
  let scans = 0;
  const scan = s.m.scan.bind(s.m);
  s.m.scan = () => {
    scans++;
    return scan();
  };
  for (let i = 0; i < 20; i++) {
    s.W.dispatchEvent(new s.W.Event('scroll'));
    s.m.schedule();
    await s.clock.tickAsync(15);
  }
  await s.clock.tickAsync(350);
  assert.ok(scans >= 1 && scans <= 3, 'scans ' + scans);
});
test('browsing checks use the registered cards and re-read facts only when a card changes', async (t) => {
  const s = await setup(t, { html: postCard(), observe: true }),
    doc = s.W.document,
    card = doc.querySelector('shreddit-post');
  let sweeps = 0,
    bodyReads = 0;
  const documentQuery = doc.querySelectorAll.bind(doc),
    cardQuery = card.querySelectorAll.bind(card);
  doc.querySelectorAll = (selector) => {
    if (selector === 'shreddit-post,shreddit-profile-comment,shreddit-comment') sweeps++;
    return documentQuery(selector);
  };
  card.querySelectorAll = (selector) => {
    if (selector.includes('slot="text-body"')) bodyReads++;
    return cardQuery(selector);
  };
  await s.m.scan();
  await s.m.scan();
  assert.equal(bodyReads, 0);
  doc.querySelector('main').insertAdjacentHTML('beforeend', postCard('new', 'Example', 'AUTOMOD_FILTERED'));
  card.setAttribute('item-state', 'AUTOMOD_FILTERED');
  await Promise.resolve();
  await s.m.scan();
  assert.deepEqual(
    records(s)
      .filter((r) => r.state === 'removed-auto')
      .map((r) => r.fullname),
    ['t3_post1', 't3_new']
  );
  assert.equal(bodyReads, 2, 'the changed card needed the body and preview queries once');
  card.remove();
  await Promise.resolve();
  await s.m.scan();
  assert.equal(s.m.observedRefs.size, 1);
  assert.equal(sweeps, 0);
});
test('your own fresh comment (self-reply credit) is queued for follow-up checks', async (t) => {
  const s = await setup(t, { html: '' });
  s.m.noteOwnItem({ fullname: 't1_fresh', created: 1800000000 });
  await new Promise((r) => setTimeout(r, 5));
  const q = s.calls.find((c) => c.action === 'enqueue');
  assert.equal(q.items[0].fullname, 't1_fresh');
  assert.equal(q.owner, 't2_self');
});

test('disabling browsing checks cancels a late result but keeps stored status indicators', async (t) => {
  const now = Date.parse('2026-11-15T12:00:00Z'),
    s = await setup(t, {
      html: commentCard(),
      stored: {
        t1_c1: {
          fullname: 't1_c1',
          state: 'removed-mod',
          confidence: 'verified',
          checkedAt: now - 25 * 3600000,
          flags: []
        }
      },
      settings: { ownRemoval: true, removalCheckBrowsing: false }
    });
  const doc = s.W.document;
  assert.ok(doc.querySelector('[data-rt-own-removal]'));
  assert.equal(
    s.calls.some((c) => c.action === 'lease'),
    false
  );
  let signal, finish;
  s.m.checker.reddit = (_params, readSignal) => {
    signal = readSignal;
    return new Promise((resolve) => {
      finish = resolve;
    });
  };
  await s.m.configure({ ownRemoval: true });
  assert.ok(signal);
  assert.equal(signal.aborted, false);
  await s.m.configure({ ownRemoval: true, removalCheckBrowsing: false });
  assert.equal(signal.aborted, true);
  finish({ proof: { fullname: 't1_c1', status: 'visible', verified: true } });
  await new Promise((r) => setImmediate(r));
  assert.equal(records(s).length, 0);
  assert.ok(doc.querySelector('[data-rt-own-removal]'));
  await s.m.configure({ ownRemoval: true, removalCheckBrowsing: false, removalShowCardStatus: false });
  assert.equal(doc.querySelector('[data-rt-own-removal]'), null);
});
test('follow-up-only mode queues a fresh own card independently of unread comments, browsing checks and periodic reads', async (t) => {
  const s = await setup(t, {
    html:
      commentCard('new', 'Example', '', '2026-11-15T11:59:00Z') +
      commentCard('old') +
      commentCard('other', 'Other', '', '2026-11-15T11:59:00Z'),
    settings: {
      ownRemoval: true,
      removalCheckBrowsing: false,
      removalShowCardStatus: false,
      removalCheckRecent: false,
      removalCheckOlder: false,
      unreadComments: false
    }
  });
  await s.m.scan();
  assert.deepEqual(
    s.calls.filter((c) => c.action === 'enqueue').flatMap((c) => Array.from(c.items, (p) => p.fullname)),
    ['t1_new']
  );
  assert.equal(s.reads.length, 0);
  assert.equal(s.m.checker.timer, 0);
  assert.ok(s.m.checker.followUpTimer);
  await s.m.configure({
    ownRemoval: true,
    removalCheckBrowsing: false,
    removalShowCardStatus: false,
    removalCheckRecent: false,
    removalCheckOlder: false,
    removalFollowUps: false
  });
  assert.equal(s.m.checker.followUpTimer, 0);
  assert.equal(s.m.watching, false);
});
