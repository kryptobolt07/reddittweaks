const { withRuntime } = require('./helpers/runtime.cjs');
// NSFW posts in Reddit's Recent Posts (docs/viewed-history-spec.md).
const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm'),
  { JSDOM } = require('jsdom'),
  { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const read = (f) => fs.readFileSync('extension/' + f, 'utf8'),
  tick = (ms = 15) => new Promise((r) => setTimeout(r, ms)),
  ON = { historyNsfw: true, historyNsfwRecent: true };
const native = (id) =>
  '<div class="mx-md"><a href="/r/A/comments/' +
  id +
  '/x/"><div class="i18n-list-item-post-content" post-id="t3_' +
  id +
  '"><h3>' +
  id +
  '</h3></div></a></div><hr class="w-100 my-sm border-neutral-border-weak">';
const widget = (ids, user = 't2_me') =>
  '<recent-posts user-id="' +
  user +
  '" recent-post-ids="' +
  JSON.stringify(ids.map((i) => 't3_' + i)).replace(/"/g, '&quot;') +
  '"><div slot="posts">' +
  ids.map(native).join('') +
  '</div></recent-posts>';
const item = (id, viewedAt, extra = {}) => ({
  fullname: 't3_' + id,
  id,
  title: 'Post ' + id,
  subreddit: 'Alpha',
  author: 'W',
  permalink: '/r/Alpha/comments/' + id + '/x/',
  created: 1790000000,
  over18: true,
  score: 1,
  comments: 7,
  viewedAt,
  ...extra
});
function page(
  t,
  {
    ids = ['a', 'b', 'c'],
    user,
    owner = 't2_me',
    answer = () => ({ ok: true, items: [] }),
    settings = ON
  } = {}
) {
  const dom = new JSDOM(
      '<shreddit-app user-logged-in="' +
        Boolean(owner) +
        '" logged-in-user-id="' +
        owner +
        '"></shreddit-app><aside>' +
        widget(ids, user) +
        '</aside>',
      { url: 'https://www.reddit.com/', runScripts: 'outside-only', pretendToBeVisual: true }
    ),
    W = dom.window,
    D = W.document,
    sent = [];
  t.after(() => {
    r.destroy();
    W.close();
  });
  W.__rtRecentPostsTest = true;
  W.eval(read('post-model.js'));
  W.eval(withRuntime(read('rt-core.js')));
  W.eval(withRuntime(read('recent-posts.js')));
  const r = new W.RTRecentPosts.Recent({
    doc: D,
    send: async (m) => {
      sent.push(m);
      return answer(m);
    }
  });
  r.configure(settings);
  const el = () => D.querySelector('recent-posts'),
    list = () =>
      [...el().querySelectorAll('[post-id],[data-rt-post-id]')]
        .map(
          (n) => (n.dataset.rtPostId ? '*' : '') + (n.dataset.rtPostId || n.getAttribute('post-id')).slice(3)
        )
        .join(' ');
  return { W, D, r, sent, el, list };
}
test('NSFW posts sit among Reddit’s by when they were opened; posts with no known time are older than this session and newer than the last', async (t) => {
  const s = await page(t, {
    answer: () => ({
      ok: true,
      since: 1000,
      opened: { t3_a: 5000, t3_b: 3000 },
      items: [item('n1', 6000), item('n2', 4000), item('n3', 2000), item('n4', 500)]
    })
  });
  await tick(40);
  assert.equal(s.list(), '*n1 a *n2 b *n3 c *n4');
  assert.deepEqual(
    s.sent.map((m) => [m.action, m.owner, [...m.ids].join(), m.count]),
    [['recent', 't2_me', 't3_a,t3_b,t3_c', 5]]
  );
  const slot = s.el().querySelector('[slot=posts]');
  assert.equal(slot.querySelectorAll('[data-rt-ui="recent-rule"]').length, 4, 'a rule with each');
  assert.equal(
    [...slot.querySelectorAll('.mx-md')].filter((n) => !n.dataset.rtUi).length,
    3,
    'Reddit’s are untouched'
  );
});
test('a row is Reddit’s row: community, time, title, NSFW and counts, with text and addresses only ever set', async (t) => {
  const s = await page(t, {
    answer: () => ({
      ok: true,
      since: 0,
      opened: {},
      items: [item('n1', 1, { title: '<img src=x onerror=alert(1)>', subreddit: 'u_Some_one' })]
    })
  });
  await tick(40);
  const row = s.el().querySelector('[data-rt-ui="recent-post"]'),
    links = [...row.querySelectorAll('a')].map((a) => a.getAttribute('href'));
  assert.deepEqual(links, ['/user/Some_one/', '/r/Alpha/comments/n1/x/']);
  assert.equal(row.querySelector('[data-rt-name]').textContent, 'u/Some_one');
  assert.equal(row.querySelector('h3').textContent, '<img src=x onerror=alert(1)>');
  assert.equal(row.querySelector('img'), null);
  assert.equal(
    row.querySelector('faceplate-timeago').getAttribute('ts'),
    new Date(1790000000000).toISOString()
  );
  assert.equal(row.querySelector('.rt-recent-nsfw').textContent, 'NSFW');
  assert.deepEqual(
    [...row.querySelectorAll('faceplate-number')].map((n) => [n.getAttribute('number'), n.textContent]),
    [
      ['1', ''],
      ['7', '']
    ],
    'Reddit draws the number itself'
  );
  assert.match(row.textContent, /upvote\s*·\s*comments/);
});
test('the community picture is the shared one, fetched once when it isn’t known, and a bad one is ignored', async (t) => {
  const run = async (icons) => {
    const s = page(t, {
      settings: {},
      answer: () => ({ ok: true, since: 0, opened: {}, items: [item('n1', 1)] })
    });
    s.W.RTCommunityIcons = icons;
    s.r.configure(ON);
    await tick(40);
    return s.el().querySelector('[data-rt-icon] img')?.getAttribute('src') ?? null;
  };
  const url = 'https://styles.redditmedia.com/x.png';
  let asked = 0;
  assert.equal(
    await run({
      peek: () => url,
      get: () => {
        asked++;
      }
    }),
    url
  );
  assert.equal(asked, 0);
  assert.equal(
    await run({
      peek: () => '',
      get: async () => {
        asked++;
        return url;
      }
    }),
    url
  );
  assert.equal(asked, 1);
  for (const bad of ['', 'javascript:1', 'data:x', null, 7])
    assert.equal(await run({ peek: () => '', get: async () => bad }), null);
  assert.equal(
    await run({
      peek: () => '',
      get: async () => {
        throw Error('x');
      }
    }),
    null
  );
  assert.equal(await run(undefined), null);
});
test('nothing for another account’s list, a signed-out page, an empty list or the choice off; nothing is asked then', async (t) => {
  const answer = () => ({ ok: true, items: [item('n1', 1)] });
  for (const [why, o] of Object.entries({
    other: { user: 't2_other' },
    out: { owner: '' },
    empty: { ids: [] },
    off: { settings: { historyNsfw: true } },
    noNsfw: { settings: { historyNsfwRecent: true } },
    noDiscovery: { settings: { ...ON, postDiscovery: false } }
  })) {
    const s = page(t, { answer, ...o });
    await tick(25);
    assert.equal(s.list().includes('*'), false, why);
    assert.equal(s.sent.length, 0, why);
  }
  const s = page(t, { answer });
  await tick(30);
  assert.match(s.list(), /\*n1/);
  s.r.configure({ historyNsfw: true });
  assert.equal(s.list(), 'a b c');
  assert.equal(s.el().querySelector('[data-rt-ui]'), null);
  s.r.configure(ON);
  await tick(30);
  assert.match(s.list(), /\*n1/);
  const gone = page(t, {
    answer: async () => {
      await tick(2);
      gone.D.querySelector('shreddit-app').setAttribute('logged-in-user-id', 't2_next');
      return answer();
    }
  });
  await tick(30);
  assert.equal(gone.list(), 'a b c', 'the account changed meanwhile');
});
test('Reddit drawing its list again, or a post Reddit now lists itself, keeps one copy of each; an unchanged list is left alone', async (t) => {
  let rows = [item('n1', 9), item('n2', 8)];
  const s = page(t, { answer: () => ({ ok: true, since: 0, opened: {}, items: rows }) });
  await tick(40);
  assert.equal(s.list(), '*n1 *n2 a b c');
  assert.equal(s.sent.length, 1, 'own rules do not re-trigger sync');
  const first = s.el().querySelector('[data-rt-ui]');
  s.r.sync();
  await tick(40);
  assert.equal(s.el().querySelector('[data-rt-ui]'), first, 'not drawn again');
  assert.equal(s.sent.length, 2);
  rows = [item('n3', 10)];
  s.r.sync();
  await tick(40);
  assert.equal(s.list(), '*n3 a b c');
  assert.equal(s.sent.length, 3, 'replacing own rows does not re-trigger sync');
  rows = [item('n1', 9), item('n2', 8)];
  s.el().querySelector('[slot=posts]').innerHTML = ['n1', 'a', 'b'].map(native).join('');
  await tick(60);
  assert.equal(s.list(), '*n2 n1 a b');
  assert.equal(s.sent.length, 4);
  s.D.querySelector('aside').innerHTML = widget(['x', 'y']);
  await tick(60);
  assert.equal(s.list(), '*n1 *n2 x y', 'a new page’s list');
  assert.equal(s.sent.length, 5);
});
test('Reddit’s Clear takes ours with it, once Reddit’s own list is empty; pressing anything else does not', async (t) => {
  const s = page(t, {
    answer: (m) =>
      m.action === 'recent' ? { ok: true, since: 0, opened: {}, items: [item('n1', 9)] } : { ok: true }
  });
  const el = s.el();
  el.attachShadow({ mode: 'open' }).innerHTML =
    '<aside><button>Clear</button><slot name="posts"></slot></aside>';
  await tick(40);
  const cleared = () => s.sent.filter((m) => m.action === 'recent-cleared');
  el.querySelector('h3').dispatchEvent(new s.W.MouseEvent('click', { bubbles: true, composed: true }));
  assert.equal(s.r.clearing, null);
  el.shadowRoot
    .querySelector('button')
    .dispatchEvent(new s.W.MouseEvent('click', { bubbles: true, composed: true }));
  await tick(650);
  assert.equal(cleared().length, 0, 'Reddit still lists them: not confirmed yet');
  assert.match(s.list(), /\*n1/);
  for (const row of [...el.querySelectorAll('.mx-md:not([data-rt-ui]),hr:not([data-rt-ui])')]) row.remove();
  await tick(60);
  assert.deepEqual(
    cleared().map((m) => m.owner),
    ['t2_me']
  );
  assert.equal(el.querySelector('[data-rt-ui]'), null);
});
// ---- The worker ----
function worker(settings = { historyLimit: 20, ...ON }) {
  const values = { 'rt-settings-v1': settings },
    sess = {};
  let listener, changed;
  const area = (o) => ({
    get: async (k) => (k == null ? structuredClone(o) : { [k]: structuredClone(o[k]) }),
    set: async (v) => {
      Object.assign(o, structuredClone(v));
    },
    remove: async (k) => {
      for (const x of [].concat(k)) delete o[x];
    }
  });
  const chrome = {
    runtime: {
      id: 'own',
      getURL: (p) => 'chrome-extension://own/' + p,
      onMessage: {
        addListener(fn) {
          listener = fn;
        }
      }
    },
    storage: {
      local: area(values),
      session: area(sess),
      onChanged: {
        addListener(fn) {
          changed = fn;
        }
      }
    }
  };
  const clock = { now: 1800000000000 },
    ctx = vm.createContext({
      chrome,
      indexedDB: new IDBFactory(),
      IDBKeyRange,
      Date: class extends Date {
        static now() {
          return clock.now;
        }
      },
      console,
      setTimeout,
      clearTimeout,
      URL,
      structuredClone,
      RTRemovalBroker: { verify: async () => ({ owner: 't2_me', username: 'Me' }) }
    });
  for (const f of ['post-model.js', 'viewed-store.js', 'viewed-broker.js'])
    vm.runInContext(withRuntime(read(f)), ctx);
  const reddit = { id: 'own', frameId: 0, tab: { id: 1 }, url: 'https://www.reddit.com/' },
    popup = { id: 'own', frameId: 0, url: 'chrome-extension://own/popup.html' };
  const send = (m, from = reddit) =>
    new Promise((r) =>
      listener({ scope: 'rt-viewed', owner: 't2_me', username: 'Me', ...m }, from, (v) =>
        r(JSON.parse(JSON.stringify(v)))
      )
    );
  return {
    send,
    popup,
    values,
    sess,
    clock,
    set: async (next) => {
      const oldValue = values['rt-settings-v1'];
      values['rt-settings-v1'] = next;
      await changed({ 'rt-settings-v1': { oldValue, newValue: next } }, 'local');
      await tick(10);
    },
    open: async (id, over18) => {
      clock.now += 1000;
      return send({ action: 'record', item: { ...item(id, 0), over18 } });
    }
  };
}
test('at Reddit’s 20 only NSFW posts are stored; the others leave an ID and a time, in this session only', async () => {
  const w = worker();
  await w.open('n1', true);
  await w.open('s1', false);
  await w.open('n2', true);
  const r = await w.send({ action: 'recent', ids: ['t3_s1', 't3_zz'], count: 5 });
  assert.deepEqual(
    r.items.map((i) => i.id),
    ['n2', 'n1']
  );
  assert.ok(r.opened.t3_s1 > r.items[1].viewedAt && r.opened.t3_s1 < r.items[0].viewedAt);
  assert.ok(r.since <= r.items[1].viewedAt, 'the first post of the session belongs to it');
  assert.deepEqual(Object.keys(w.sess['rt-recent-opened-v1:t2_me']), ['t3_s1']);
  assert.equal(JSON.stringify(w.sess).includes('Post s1'), false, 'no titles');
  assert.equal(JSON.stringify(w.values).includes('s1'), false, 'nothing on disk');
  for (let i = 0; i < 60; i++) await w.open('x' + i, false);
  assert.equal(Object.keys(w.sess['rt-recent-opened-v1:t2_me']).length, 40);
  assert.equal(
    (
      await w.send(
        { action: 'recent', ids: [] },
        { ...w.popup, url: 'https://evil.example/', tab: { id: 1 } }
      )
    ).ok,
    false
  );
  assert.equal((await w.send({ action: 'recent', owner: 'nope' })).ok, false);
});
test('Clear hides what was opened before it, and History keeps it', async () => {
  const w = worker();
  await w.open('n1', true);
  w.clock.now += 10;
  await w.send({ action: 'recent-cleared' });
  assert.deepEqual((await w.send({ action: 'recent', ids: [] })).items.length, 0);
  await w.open('n2', true);
  assert.deepEqual(
    (await w.send({ action: 'recent', ids: [] })).items.map((i) => i.id),
    ['n2']
  );
  assert.deepEqual(
    (await w.send({ action: 'load' })).items.map((i) => i.id),
    ['n2', 'n1']
  );
});
test('History and Recent Posts are separate choices over the same kept posts', async () => {
  const w = worker({ historyLimit: 100, ...ON });
  await w.open('n1', true);
  await w.open('s1', false);
  const history = async () => (await w.send({ action: 'load' })).items.map((i) => i.id),
    recent = async () => (await w.send({ action: 'recent', ids: [] })).items.map((i) => i.id);
  assert.deepEqual([await history(), await recent()], [['s1', 'n1'], ['n1']]);
  await w.set({ historyLimit: 100, ...ON, historyNsfwTab: false });
  assert.deepEqual([await history(), await recent()], [['s1'], ['n1']]);
  await w.set({ historyLimit: 100, historyNsfw: true });
  assert.deepEqual([await history(), await recent()], [['s1', 'n1'], []]);
  await w.set({ historyLimit: 20, ...ON, historyNsfwTab: false });
  assert.deepEqual([await history(), await recent()], [[], ['n1']]);
});
test('turning it off, or deleting viewed posts in Data, removes what was kept only for Recent Posts', async () => {
  const w = worker();
  await w.open('s1', false);
  await w.open('n1', true);
  await w.send({ action: 'recent-cleared' });
  assert.ok(w.sess['rt-recent-opened-v1:t2_me'] && w.values['rt-recent-cleared-v1:t2_me']);
  await w.send({ action: 'clear', owner: 't2_me' }, w.popup);
  assert.equal(w.sess['rt-recent-opened-v1:t2_me'], undefined);
  assert.equal(w.values['rt-recent-cleared-v1:t2_me'], undefined);
  await w.open('s2', false);
  await w.set({ historyLimit: 20, historyNsfw: true });
  assert.equal(w.sess['rt-recent-opened-v1:t2_me'], undefined);
  assert.equal((await w.open('s3', false)).recorded, false, 'off: no times either');
  assert.equal(w.sess['rt-recent-opened-v1:t2_me'], undefined);
});
