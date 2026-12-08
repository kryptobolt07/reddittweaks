const { withRuntime } = require('../helpers/runtime.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  vm = require('node:vm');
const { JSDOM } = require('jsdom');
function setup({
  notifications = true,
  executeScript,
  settings = { ownRemoval: true, removalNotifications: true }
} = {}) {
  let listener,
    changed,
    removed,
    clicked,
    me = { owner: 't2_self', username: 'Example' };
  const values = { 'rt-settings-v1': settings },
    badges = [],
    shown = [],
    opened = [];
  const chrome = {
    scripting: { executeScript },
    runtime: {
      id: 'extension',
      getURL: (p) => 'chrome-extension://extension/' + p,
      onMessage: {
        addListener(fn) {
          listener = fn;
        }
      }
    },
    storage: {
      local: {
        async get(key) {
          const keys = key === null ? Object.keys(values) : [key].flat();
          return Object.fromEntries(keys.map((k) => [k, structuredClone(values[k])]));
        },
        async set(v) {
          Object.assign(values, structuredClone(v));
        },
        async remove(key) {
          for (const k of [key].flat()) delete values[k];
        }
      },
      onChanged: {
        addListener(fn) {
          changed = fn;
        }
      }
    },
    tabs: {
      async sendMessage(id, msg) {
        return me;
      },
      async query() {
        return [{ id: 1 }];
      },
      async create(v) {
        opened.push(v);
      },
      onRemoved: {
        addListener(fn) {
          removed = fn;
        }
      }
    },
    action: {
      async setBadgeText(v) {
        badges.push(v);
      },
      async setBadgeBackgroundColor() {}
    },
    ...(notifications
      ? {
          notifications: {
            async create(id, options) {
              shown.push({ id, ...options });
              return id;
            },
            clear() {},
            onClicked: {
              addListener(fn) {
                clicked = fn;
              }
            }
          }
        }
      : {})
  };
  const c = vm.createContext({ chrome, URL, Date, Map, Set, Promise, console });
  for (const f of ['removal-model.js', 'removal-store.js', 'removal-broker.js'])
    vm.runInContext(withRuntime(fs.readFileSync('extension/' + f, 'utf8')), c);
  const sender = {
      id: 'extension',
      frameId: 0,
      tab: { id: 1 },
      url: 'https://www.reddit.com/r/Alpha/comments/post1/title/'
    },
    popup = { id: 'extension', url: 'chrome-extension://extension/popup.html' };
  const send = (message, from = sender) =>
    new Promise((resolve) => {
      if (listener({ scope: 'rt-removal', ...message }, from, resolve) !== true) resolve(undefined);
    });
  const setting = async (patch) => {
    values['rt-settings-v1'] = { ...values['rt-settings-v1'], ...patch };
    await changed({ 'rt-settings-v1': { newValue: values['rt-settings-v1'] } }, 'local');
  };
  return {
    send,
    popup,
    values,
    badges,
    shown,
    opened,
    setting,
    setMe: (v) => (me = v),
    changed,
    removed: (id) => removed(id),
    click: (id) => clicked(id),
    c
  };
}
const rec = (state, time, extra = {}) => ({
  fullname: 't3_post1',
  state,
  confidence: 'verified',
  flags: [],
  permalink: '/r/Alpha/comments/post1/title/',
  checkedAt: time,
  proof: 'author',
  ...extra
});
test('monitor broker verifies current native account and rejects stale, foreign and subframe reports', async () => {
  const b = setup(),
    t = Date.now() - 1000;
  const report = { action: 'record', owner: 't2_self', username: 'Example', records: [rec('visible', t)] };
  assert.equal((await b.send(report)).ok, true);
  b.setMe({ owner: 't2_other', username: 'Other' });
  assert.equal((await b.send(report)).ok, false);
  assert.equal(
    (await b.send(report, { id: 'extension', frameId: 2, tab: { id: 1 }, url: 'https://www.reddit.com/' }))
      .ok,
    false
  );
  assert.equal(
    (await b.send(report, { id: 'evil', tab: { id: 1 }, url: 'https://www.reddit.com/' })).ok,
    false
  );
});
test('toolbar unread is tab-scoped; popup history acknowledges only the active account', async () => {
  const b = setup(),
    t = Date.now() - 1000;
  for (const [state, time] of [
    ['visible', t],
    ['removed-mod', t + 1]
  ])
    await b.send({ action: 'record', owner: 't2_self', username: 'Example', records: [rec(state, time)] });
  assert.equal(b.badges.at(-1).text, '1');
  assert.equal(b.badges.at(-1).tabId, 1);
  const summary = await b.send({ action: 'summary', tabId: 1 }, b.popup);
  assert.equal(summary.value.unread, 1);
  assert.equal((await b.send({ action: 'seen', tabId: 1, owner: 't2_self' }, b.popup)).value.unread, 0);
  assert.equal(b.badges.at(-1).text, '');
  b.setMe(null);
  assert.equal((await b.send({ action: 'summary', tabId: 1 }, b.popup)).ok, false);
});
test('monitoring off blocks records; notifications off leaves toolbar empty', async () => {
  const b = setup();
  await b.setting({ ownRemoval: false });
  assert.equal(
    (await b.send({ action: 'record', owner: 't2_self', username: 'Example', records: [] })).ok,
    false
  );
  await b.changed({ 'rt-settings-v1': { newValue: b.values['rt-settings-v1'] } }, 'local');
  assert.equal(b.badges.at(-1).text, '');
});
test('a site page cannot clear history or choose another tab; only the extension popup may do that', async () => {
  const b = setup();
  assert.equal((await b.send({ action: 'clear', tabId: 1 })).ok, false);
  assert.equal((await b.send({ action: 'summary', tabId: 999 })).ok, false);
  assert.equal((await b.send({ action: 'clear', tabId: 1, owner: 't2_self' }, b.popup)).ok, true);
});
test('popup acknowledgement and clear cannot affect an account other than the one displayed', async () => {
  const b = setup();
  b.setMe({ owner: 't2_other', username: 'Other' });
  for (const action of ['seen', 'clear'])
    assert.equal((await b.send({ action, tabId: 1, owner: 't2_self' }, b.popup)).ok, false);
});
test('the Removed view’s result cache works with monitoring off, for the verified current account only', async () => {
  const b = setup({ settings: { ownRemoval: false } });
  const t = Date.now();
  const w = await b.send({
    action: 'walk-record',
    owner: 't2_self',
    username: 'Example',
    records: [{ fullname: 't1_a', state: 'visible', confidence: 'verified', checkedAt: t, proof: 'walk' }]
  });
  assert.equal(w.ok, true, w.error);
  const loaded = await b.send({ action: 'proofs-load', owner: 't2_self', username: 'Example' });
  assert.equal(loaded.ok, true);
  assert.equal(loaded.proofs.t1_a.status, 'visible');
  b.setMe({ owner: 't2_other', username: 'Other' });
  assert.equal((await b.send({ action: 'proofs-load', owner: 't2_self', username: 'Example' })).ok, false);
});
test('the saved Removed list loads and saves for the verified current account only', async () => {
  const b = setup({ settings: { ownRemoval: false } });
  const items = [
    {
      fullname: 't3_a1',
      kind: 'post',
      id: 'a1',
      created: 1790000000,
      subreddit: 'Alpha',
      permalink: '/r/Alpha/comments/a1/title/',
      title: 'T',
      body: 'B',
      source: 'reddit',
      removal: { state: 'removed-mod', confidence: 'verified', why: '', flags: [] }
    }
  ];
  assert.equal(
    (await b.send({ action: 'list-save', owner: 't2_self', username: 'Example', items })).ok,
    true
  );
  const loaded = await b.send({ action: 'list-load', owner: 't2_self', username: 'Example' });
  assert.equal(loaded.ok, true);
  assert.equal(loaded.items[0].fullname, 't3_a1');
  b.setMe({ owner: 't2_other', username: 'Other' });
  assert.equal((await b.send({ action: 'list-load', owner: 't2_self', username: 'Example' })).ok, false);
});

test('opening Removed acknowledges new changes for the verified account, clearing the toolbar count', async () => {
  const b = setup(),
    t = Date.now() - 1000;
  for (const [state, time] of [
    ['visible', t],
    ['removed-mod', t + 1]
  ])
    await b.send({ action: 'record', owner: 't2_self', username: 'Example', records: [rec(state, time)] });
  assert.equal(b.badges.at(-1).text, '1');
  b.setMe({ owner: 't2_other', username: 'Other' });
  assert.equal(
    (await b.send({ action: 'list-seen', owner: 't2_self', username: 'Example' })).ok,
    false,
    'another account cannot acknowledge'
  );
  b.setMe({ owner: 't2_self', username: 'Example' });
  assert.equal(
    (await b.send({ action: 'summary', tabId: 1 }, b.popup)).value.unread,
    1,
    'still unread after the refused attempt'
  );
  assert.equal((await b.send({ action: 'list-seen', owner: 't2_self', username: 'Example' })).ok, true);
  assert.equal(b.badges.at(-1).text, '');
  assert.equal((await b.send({ action: 'summary', tabId: 1 }, b.popup)).value.unread, 0);
});
test('on phones the popup opens as a tab and is still trusted; a Reddit page claiming to be it is not', async () => {
  const b = setup(),
    t = Date.now() - 1000;
  for (const [state, time] of [
    ['visible', t],
    ['removed-mod', t + 1]
  ])
    await b.send({ action: 'record', owner: 't2_self', username: 'Example', records: [rec(state, time)] });
  const asTab = { ...b.popup, tab: { id: 9 } };
  assert.equal((await b.send({ action: 'summary', tabId: 1 }, asTab)).value.unread, 1);
  assert.equal(
    (
      await b.send(
        { action: 'summary', tabId: 1 },
        { id: 'extension', tab: { id: 1 }, url: 'https://www.reddit.com/' }
      )
    ).ok,
    false
  );
});
test('popup can identify the current account without reading its removal records', async () => {
  const b = setup();
  const asTab = { ...b.popup, tab: { id: 9 } };
  const result = await b.send({ action: 'identity', tabId: 1 }, asTab);
  assert.equal(result.ok, true);
  assert.equal(result.value.owner, 't2_self');
  assert.equal(result.value.username, 'Example');
  assert.deepEqual(Object.keys(result.value).sort(), ['owner', 'username']);
  assert.equal((await b.send({ action: 'identity', tabId: 1 })).ok, false);
  b.setMe(null);
  assert.equal((await b.send({ action: 'identity', tabId: 1 }, asTab)).ok, false);
});

test('a run report records results, frees the lease and sends one summarising notification', async (t) => {
  const b = setup({ settings: { ownRemoval: true, removalNotifications: true, removalNotify: true } }),
    me = { owner: 't2_self', username: 'Example' },
    now = Date.now();
  const seed = await b.send({ action: 'lease', purpose: 'recent', ...me });
  assert.equal(seed.granted, true);
  await b.send({
    action: 'report',
    ...me,
    leaseId: seed.leaseId,
    requests: 2,
    records: [
      rec('visible', now - 5000, {
        fullname: 't1_c1',
        permalink: '',
        sub: 'Alpha',
        created: Math.floor(now / 1000) - 50,
        proof: 'fragment'
      }),
      rec('visible', now - 5000, {
        fullname: 't1_c2',
        permalink: '',
        sub: 'Beta',
        created: Math.floor(now / 1000) - 50,
        proof: 'fragment'
      })
    ]
  });
  assert.equal(b.shown.length, 0, 'the seeding run never notifies');
  const run = await b.send({ action: 'lease', purpose: 'open', ...me });
  assert.equal(run.granted, true);
  const r = await b.send({
    action: 'report',
    ...me,
    leaseId: run.leaseId,
    requests: 3,
    records: [
      rec('removed-mod', now - 1000, {
        fullname: 't1_c1',
        permalink: '',
        confidence: 'likely',
        proof: 'fragment'
      })
    ]
  });
  assert.equal(r.ok, true);
  assert.equal(r.changes, 1);
  assert.equal(b.shown.length, 1);
  assert.equal(b.shown[0].message, 'Your comment in r/Alpha was removed by moderators (likely)');
  assert.equal(b.badges.at(-1).text, '', 'changes shown in Removed do not add to the toolbar count');
  const again = await b.send({ action: 'lease', purpose: 'open', ...me });
  assert.equal(again.granted, true, 'the lease was freed');
  await b.send({
    action: 'report',
    ...me,
    leaseId: again.leaseId,
    requests: 1,
    records: [
      rec('removed-mod', now - 500, { fullname: 't1_c2', permalink: '', proof: 'fragment' }),
      rec('removed-auto', now - 500, {
        fullname: 't3_new',
        permalink: '',
        created: Math.floor(now / 1000) - 20,
        proof: 'author'
      })
    ]
  });
  assert.equal(b.shown.length, 2);
  assert.equal(b.shown[1].message, '2 removals');
  b.click(b.shown[1].id);
  assert.equal(b.opened[0].url, 'https://www.reddit.com/user/Example/hidden/?rt_view=removed');
});
test('no notification without "Notify me", without the permission, or for checks made in the Removed view', async (t) => {
  for (const [settings, notifications, view] of [
    [{ ownRemoval: true, removalNotify: false }, true, false],
    [{ ownRemoval: true, removalNotify: true }, false, false],
    [{ ownRemoval: true, removalNotify: true }, true, true]
  ]) {
    const b = setup({ settings, notifications }),
      me = { owner: 't2_self', username: 'Example' },
      now = Date.now();
    await b.send({ action: 'record', ...me, records: [rec('visible', now - 5000)] });
    const g = await b.send({ action: 'lease', purpose: view ? 'scroll' : 'item', ...me });
    assert.equal(g.granted, true);
    await b.send({
      action: 'report',
      view,
      ...me,
      leaseId: g.leaseId,
      requests: 1,
      records: [rec('removed-mod', now - 1000)]
    });
    assert.equal(b.shown.length, 0);
  }
});
test('the master switch stops automatic checks even inside Removed, and leaves manual checks available', async () => {
  const b = setup({ settings: { ownRemoval: false } }),
    me = { owner: 't2_self', username: 'Example' };
  for (const purpose of ['recent', 'follow-up', 'item', 'open', 'scroll']) {
    const result = await b.send({ action: 'lease', purpose, view: true, ...me });
    assert.equal(result.granted, false, purpose);
    assert.equal(result.reason, 'off');
  }
  const manual = await b.send({ action: 'lease', purpose: 'manual', ...me });
  assert.equal(manual.granted, true);
});
test('the broker gates each trigger and the periodic plan on its own setting', async () => {
  const me = { owner: 't2_self', username: 'Example' },
    now = Date.now();
  const b = setup();
  await b.send({
    action: 'record',
    ...me,
    records: [rec('visible', now - 5000, { created: Math.floor(now / 1000) - 86400 * 8 })]
  });
  await b.setting({
    removalCheckRecent: false,
    removalFollowUps: false,
    removalCheckBrowsing: false,
    removalCheckOnOpen: false
  });
  for (const purpose of ['open', 'item', 'follow-up'])
    assert.equal((await b.send({ action: 'lease', purpose, ...me })).reason, 'off');
  const sweep = await b.send({ action: 'lease', purpose: 'recent', ...me });
  assert.equal(sweep.granted, true);
  assert.equal(sweep.plan.checkRecent, false);
  assert.ok(sweep.plan.sweep);
  assert.equal(sweep.plan.followUps.length, 0);
  await b.send({ action: 'report', ...me, leaseId: sweep.leaseId });
  const scroll = await b.send({ action: 'lease', purpose: 'scroll', ...me });
  assert.equal(scroll.granted, true);
  await b.setting({ removalCheckOnScroll: false });
  const cancelled = await b.send({
    action: 'report',
    ...me,
    leaseId: scroll.leaseId,
    requests: 1,
    records: [rec('removed-mod', now)]
  });
  assert.equal(cancelled.ok, false);
  const lookup = await b.send({ action: 'lookup', ...me, fullnames: ['t3_post1'] });
  assert.equal(lookup.items.t3_post1.state, 'visible');
  assert.equal((await b.send({ action: 'lease', purpose: 'scroll', ...me })).reason, 'off');
  await b.setting({ removalCheckOlder: false, removalCheckOnOpen: true });
  assert.equal((await b.send({ action: 'lease', purpose: 'recent', ...me })).reason, 'off');
  const open = await b.send({ action: 'lease', purpose: 'open', ...me });
  assert.equal(open.plan.checkRecent, true);
  assert.equal(open.plan.sweep, null);
});
test('follow-ups off prevents new queue entries from observed items and stored results', async () => {
  const b = setup({ settings: { ownRemoval: true, removalFollowUps: false } }),
    me = { owner: 't2_self', username: 'Example' },
    now = Date.now(),
    created = Math.floor(now / 1000) - 20;
  const manual = await b.send({
    action: 'walk-record',
    ...me,
    records: [rec('visible', now - 1000, { created })]
  });
  assert.equal(manual.ok, true);
  assert.equal(
    (await b.send({ action: 'enqueue', ...me, items: [{ fullname: 't1_a', created }] })).queued,
    0
  );
  await b.setting({ removalFollowUps: true });
  assert.equal((await b.send({ action: 'lease', purpose: 'follow-up', ...me })).reason, 'empty');
});
test('closing the tab that holds the lease frees it for another tab', async (t) => {
  const b = setup(),
    me = { owner: 't2_self', username: 'Example' };
  const g = await b.send({ action: 'lease', purpose: 'open', ...me });
  assert.equal(g.granted, true);
  const other = { id: 'extension', frameId: 0, tab: { id: 2 }, url: 'https://www.reddit.com/' };
  assert.equal((await b.send({ action: 'lease', purpose: 'item', ...me }, other)).granted, false);
  b.removed(1);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await b.send({ action: 'lease', purpose: 'item', ...me }, other)).granted, true);
});
test('notification text summarises one item precisely and several by kind', () => {
  const b = setup(),
    text = b.c.RTRemovalBroker.notificationText;
  assert.equal(
    text([{ type: 'removed', kind: 'post', sub: 'Alpha', state: 'removed-auto', confidence: 'verified' }]),
    'Your post in r/Alpha was removed automatically'
  );
  assert.equal(
    text([{ type: 'approved', kind: 'comment', sub: 'Beta', state: 'visible' }]),
    'Your comment in r/Beta was approved: others can see it again'
  );
  assert.equal(
    text([{ type: 'removed' }, { type: 'removed' }, { type: 'approved' }]),
    '2 removals, 1 approval'
  );
});

test('stored requests need a current account lease and an owned fullname before reaching the page world', async () => {
  const injected = [],
    b = setup({
      executeScript: async (options) => {
        injected.push(options);
        return [{ result: { items: [] } }];
      }
    }),
    me = { owner: 't2_self', username: 'Example' };
  const req = { action: 'stored-read', ...me, kind: 'visitor-window', fullname: 't3_post1' };
  const now = Date.now() - 1000;
  await b.send({
    action: 'record',
    ...me,
    records: [rec('visible', now), rec('deleted', now, { fullname: 't3_deleted' })]
  });
  assert.equal((await b.send(req)).ok, false);
  const lease = await b.send({ action: 'lease', ...me, purpose: 'recent' });
  assert.equal((await b.send({ ...req, leaseId: lease.leaseId, fullname: 't3_foreign' })).ok, false);
  assert.equal((await b.send({ ...req, leaseId: lease.leaseId, fullname: 't3_deleted' })).ok, false);
  assert.equal((await b.send({ ...req, leaseId: lease.leaseId })).ok, true);
  assert.equal(injected.length, 1);
  assert.equal(injected[0].world, 'MAIN');
  assert.equal(injected[0].args[2], req.fullname);
  await b.send({ action: 'report', ...me, leaseId: lease.leaseId, requests: 1 });
  assert.equal((await b.send({ ...req, leaseId: lease.leaseId })).ok, false);
});

test('stored sweeps construct only native URLs and preserve the signed-in and visitor transports', async (t) => {
  const dom = new JSDOM('', {
    url: 'https://www.reddit.com/',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const w = dom.window,
    requests = [],
    me = { owner: 't2_self', username: 'Example' };
  t.after(() => w.close());
  w.TextDecoder = TextDecoder;
  w.RTNativeRemoval = {
    identity: () => me,
    listing: () => ({ posts: [] }),
    publicListing: () => ({ items: [] }),
    publicItem: (_doc, item) => ({ fullname: item.fullname, status: 'visible', verified: true })
  };
  w.fetch = async (url, options) => {
    requests.push({ url: new URL(url), credentials: options.credentials });
    return new Response('<main></main>');
  };
  w.RTPublicBrowser = {
    read: async (url) => {
      requests.push({ url: new URL(url), credentials: 'visitor' });
      return '<main></main>';
    }
  };
  const b = setup({
    executeScript: async ({ func, args }) => [{ result: await w.eval('(' + func.toString() + ')')(...args) }]
  });
  await b.send({ action: 'record', ...me, records: [rec('visible', Date.now() - 1000)] });
  const lease = await b.send({ action: 'lease', ...me, purpose: 'recent' });
  const input = { action: 'stored-read', ...me, leaseId: lease.leaseId, fullname: 't3_post1' };
  const route = '/svc/shreddit/profiles/profile_overview-more-posts/new/';
  assert.equal(
    (
      await b.send({
        ...input,
        kind: 'own-window',
        template: route + '?name=Example&after=old&feedLength=25'
      })
    ).ok,
    true
  );
  assert.equal((await b.send({ ...input, kind: 'visitor-window' })).ok, true);
  assert.equal((await b.send({ ...input, kind: 'fragment' })).proof.status, 'visible');
  assert.equal(
    (
      await b.send({
        ...input,
        kind: 'own-window',
        template: 'https://example.org' + route + '?name=Example'
      })
    ).ok,
    false
  );
  assert.equal(
    (await b.send({ ...input, kind: 'visitor-window', template: route + '?name=SomeoneElse' })).ok,
    false
  );
  assert.deepEqual(
    requests.map(({ url, credentials }) => [url.pathname, credentials]),
    [
      [route, 'include'],
      [route, 'visitor'],
      ['/svc/shreddit/partial-feed-post/t3_post1', 'visitor']
    ]
  );
  for (const { url } of requests.slice(0, 2)) {
    assert.equal(url.searchParams.get('name'), 'Example');
    assert.equal(url.searchParams.get('after'), Buffer.from(input.fullname).toString('base64url'));
  }
  assert.equal(requests[0].url.searchParams.get('feedLength'), '25');
});
