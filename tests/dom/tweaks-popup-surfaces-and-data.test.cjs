const { withRuntime } = require('../helpers/runtime.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  html,
  settle,
  popup,
  dataReplies,
  groups,
  CHAT_A,
  SURFACES,
  everything
} = require('../helpers/tweaks-popup.cjs');

test('every setting that covers several regions uses the same Choose surfaces list, closed, under its setting', async (t) => {
  const p = popup(t, { openTab: 'settings', touch: true, settings: { 'rt-settings-v1': everything } });
  await settle();
  const doc = p.w.document,
    el = (id) => doc.getElementById(id);
  const drawers = [...doc.querySelectorAll('.drawer-section[data-surfaces]:not([data-sites])')];
  // The reverse search sites are the same list under another name.
  assert.equal(doc.querySelector('[data-sites] .drawer-title').firstChild.textContent.trim(), 'Choose sites');
  assert.equal(doc.querySelectorAll('[data-sites] .setting-row .switch').length, 12);
  assert.deepEqual(
    drawers.map((d) => d.querySelector('.drawer-body').id).sort(),
    [...Object.keys(SURFACES), 'nav'].map((n) => n + '-surfaces').sort()
  );
  const shape = (drawer) =>
    [
      ...drawer.querySelectorAll(
        '.drawer-toggle,.drawer-copy,.drawer-title,.drawer-title>.badge,.drawer-subtitle,.drawer-chevron,.drawer-body>.drawer-inner'
      )
    ]
      .map((n) => n.getAttribute('class'))
      .join(' ');
  for (const drawer of drawers) {
    const body = drawer.querySelector('.drawer-body'),
      name = body.id.replace('-surfaces', '');
    assert.equal(shape(drawer), shape(drawers[0]), name);
    assert.equal(drawer.querySelector('.drawer-title').firstChild.textContent.trim(), 'Choose surfaces');
    assert.equal(drawer.hidden, false, name);
    assert.equal(el(name + '-surfaces-toggle').getAttribute('aria-expanded'), 'false');
    assert.ok(body.querySelector('.drawer-inner').hasAttribute('inert'));
    assert.equal(
      el(name + '-surfaces-badge').textContent,
      name === 'nav' ? 'Default' : SURFACES[name][1],
      name
    );
    for (const row of body.querySelectorAll('.setting-row')) {
      assert.equal(row.querySelector('.tile'), null);
      assert.ok(row.querySelector('label') && row.querySelector('.setting-copy>p').textContent, name);
    }
    el(name + '-surfaces-toggle').click();
    assert.equal(body.dataset.open, 'true');
    assert.equal(body.querySelector('.drawer-inner').hasAttribute('inert'), false);
  }
  // The same words for the same place, whatever the setting.
  const words = (name) =>
    [...el(name + '-surfaces').querySelectorAll('label')].map((l) => l.firstChild.textContent.trim());
  assert.deepEqual(words('unread-badge'), [
    'Home, Popular & All',
    'Subreddits',
    'Profiles',
    'Search results'
  ]);
  assert.deepEqual(words('unread-mark'), words('unread-badge'));
  assert.deepEqual(words('smooth').slice(0, 4), words('unread-badge'));
  assert.deepEqual(words('mute'), [...words('unread-badge'), 'Comment threads']);
  // No setting offers its regions any other way.
  for (const row of doc.querySelectorAll('#panel-settings [data-setting],#panel-settings [data-choice]'))
    if (
      /(Home|Subreddits|Profiles|Search|Community|Overview)$/.test(
        row.dataset.setting || row.dataset.choice
      ) &&
      !/^(visual|reverse|chat|signedOutSearch|blockedProfiles|collapse)/.test(
        row.dataset.setting || row.dataset.choice
      )
    )
      assert.ok(row.closest('.drawer-section[data-surfaces]'), row.id);
});
test('Choose surfaces: a choice is saved and counted, and the list goes with its setting', async (t) => {
  const p = popup(t, { openTab: 'settings', settings: { 'rt-settings-v1': everything } });
  await settle();
  const doc = p.w.document,
    el = (id) => doc.getElementById(id),
    drawer = (name) => el(name + '-surfaces').closest('.drawer-section'),
    kept = () => p.state['rt-settings-v1'];
  el('unread-mark-profiles').click();
  await settle();
  assert.equal(kept().unreadMarkProfiles, true);
  assert.equal(el('unread-mark-surfaces-badge').textContent, '4 of 4 on');
  el('mute-profiles').click();
  await settle();
  assert.equal(kept().muteProfiles, false);
  assert.equal(el('mute-surfaces-badge').textContent, '4 of 5 on');
  el('signed-out-overview').click();
  await settle();
  assert.equal(kept().signedOutOverview, false);
  assert.equal(el('signed-out-surfaces-badge').textContent, '1 of 2 on');
  el('unread-dim-visited-menu').querySelector('[data-value="off"]').click();
  await settle();
  assert.equal(drawer('unread-mark').hidden, true, 'nothing is marked anywhere');
  assert.equal(drawer('unread-badge').hidden, false);
  el('unread-feed-badge').click();
  await settle();
  assert.equal(drawer('unread-badge').hidden, true);
  el('unread-dim-visited-menu').querySelector('[data-value="visited"]').click();
  await settle();
  assert.equal(drawer('unread-mark').hidden, false);
  assert.equal(el('unread-mark-profiles').checked, true, 'choices are kept');
  for (const [name, [parent]] of Object.entries(SURFACES)) {
    if (!el(parent).checked) continue;
    el(parent).click();
    await settle();
    assert.equal(drawer(name).hidden, true, name);
    assert.equal(
      [...el(name + '-surfaces').querySelectorAll('.setting-row')].every((r) => r.hidden),
      true,
      name
    );
  }
  const off = popup(t, { openTab: 'settings', settings: { 'rt-settings-v1': { unreadComments: false } } });
  await settle();
  for (const name of ['unread-badge', 'unread-mark'])
    assert.equal(off.w.document.getElementById(name + '-surfaces').closest('.drawer-section').hidden, true);
  const firefox = popup(t, {
    openTab: 'settings',
    firefox: true,
    settings: { 'rt-settings-v1': everything }
  });
  await settle();
  assert.equal(
    firefox.w.document.getElementById('signed-out-surfaces').closest('.drawer-section').hidden,
    true
  );
});
test('Choose surfaces: the phone navigation bar counts what differs, and search finds and opens any of them', async (t) => {
  const p = popup(t, { openTab: 'settings', touch: true, settings: { 'rt-settings-v1': everything } });
  await settle();
  const doc = p.w.document,
    el = (id) => doc.getElementById(id),
    search = el('settings-search'),
    type = (v) => {
      search.value = v;
      search.dispatchEvent(new p.w.Event('input', { bubbles: true }));
    };
  el('nav-profile-menu').querySelector('[data-value="hidden"]').click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].navProfile, 'hidden');
  assert.equal(el('nav-surfaces-badge').textContent, '1 changed');
  type('profiles');
  for (const name of ['unread-mark', 'unread-badge', 'mute', 'smooth', 'nav']) {
    assert.equal(el(name + '-surfaces').closest('.drawer-section').hidden, false, name);
    assert.equal(el(name + '-surfaces-toggle').getAttribute('aria-expanded'), 'true', name);
  }
  const heading = [...doc.querySelectorAll('.sub-heading')].find((s) => s.textContent === 'Navigation bar');
  assert.equal(heading.hidden, false);
  type('threadlines');
  assert.equal(heading.hidden, true);
  type('');
  for (const name of ['unread-mark', 'nav'])
    assert.equal(el(name + '-surfaces-toggle').getAttribute('aria-expanded'), 'false', name);
});
test('Data tab groups everything that is kept by account: chats, thread visits, viewed posts and removal checks', async (t) => {
  const p = popup(t, {
    openTab: 'data',
    sendMessage: dataReplies({
      chats: () => ({
        stats: { messages: 1200, rooms: 12, approxBytes: 2097152 },
        list: [{ owner: CHAT_A, name: 'alice', stats: { messages: 1200, rooms: 12, approxBytes: 2097152 } }]
      }),
      threads: () => ({ posts: 124, byOwner: { t2_alice: 120, t2_bob: 1, anon: 3 } }),
      views: () => ({ accounts: { t2_bob: 84 } }),
      checks: () => ({
        accounts: { t2_bob: { username: 'bob', items: 1 }, t2_zed: { username: '', items: 0 } }
      }),
      saved: () => ({
        accounts: [
          { owner: 't2_bob', username: 'bob', avatar: '', current: true },
          { owner: 't2_new', username: 'nothing_kept' }
        ]
      })
    })
  });
  await settle();
  await settle();
  const doc = p.w.document;
  assert.deepEqual(
    groups(doc),
    [
      [
        'u/bob',
        'true',
        [
          'threads: 1 post with visit times and comment counts',
          'views: 84 posts in your longer History',
          'checks: 1 post or comment checked',
          'all: For this account only'
        ]
      ],
      [
        'u/alice',
        'false',
        [
          'chats: 1,200 messages · 12 chats · 2.0 MB',
          'threads: 120 posts with visit times and comment counts',
          'all: For this account only'
        ]
      ],
      ['Signed out', 'false', ['threads: 3 posts with visit times and comment counts']]
    ],
    'the signed-in account first and open, signed out last; accounts with nothing are left out'
  );
  assert.equal(doc.querySelector('#data-accounts .badge').textContent, 'Signed in');
  assert.equal(doc.getElementById('thread-visits-stats').textContent, '124 posts · kept 30 days');
  assert.equal(doc.getElementById('viewed-posts-stats').textContent, '84 posts in longer History');
  const alice = doc.querySelector('[data-owner="t2_alice"]'),
    toggle = alice.querySelector('.data-toggle');
  assert.equal(alice.querySelector('.data-kinds').hidden, true);
  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(alice.querySelector('#' + toggle.getAttribute('aria-controls')).hidden, false);
});
test('Data tab: each Delete asks once, names one account and one kind, and reports next to it', async (t) => {
  let kept = { t2_alice: 5, anon: 2 },
    chats = [{ owner: CHAT_A, name: 'alice', stats: { messages: 7, rooms: 1, approxBytes: 900 } }];
  const p = popup(t, {
    openTab: 'data',
    sendMessage: dataReplies({
      chats: () => ({ stats: { messages: 7, rooms: 1, approxBytes: 900 }, list: chats }),
      threads: () => ({ posts: 7, byOwner: { ...kept } }),
      clear: (r) => {
        if (r.scope === 'rt-thread-visits') delete kept[r.owner];
        if (r.scope === 'rcs-messages') chats = [];
        return { ok: true };
      }
    })
  });
  await settle();
  await settle();
  const doc = p.w.document,
    status = doc.getElementById('cache-status'),
    clears = () => p.messages.filter((m) => /^clear/.test(m.action)).map((m) => [m.scope, m.owner]),
    button = (owner, kind) =>
      doc.querySelector('[data-owner="' + owner + '"] [data-kind="' + kind + '"] button');
  let remove = button('t2_alice', 'threads');
  assert.equal(remove.getAttribute('aria-label'), 'Delete thread visits for u/alice');
  remove.click();
  assert.deepEqual(clears(), []);
  assert.equal(remove.textContent, 'Delete?');
  assert.match(status.textContent, /Deletes thread visits for u\/alice on this device only/);
  assert.ok(doc.querySelector('[data-owner="t2_alice"]').contains(status));
  doc.body.click();
  assert.equal(remove.textContent, 'Delete');
  assert.equal(status.textContent, '');
  remove.click();
  remove.click();
  await settle();
  await settle();
  assert.deepEqual(clears(), [['rt-thread-visits', 't2_alice']]);
  assert.deepEqual(
    groups(doc).map((g) => g[0]),
    ['u/alice', 'Signed out']
  );
  assert.equal(status.textContent, 'Deleted thread visits for u/alice.');
  assert.ok(doc.querySelector('[data-owner="t2_alice"]').contains(status));
  remove = button('t2_alice', 'chats');
  remove.click();
  remove.click();
  await settle();
  await settle();
  assert.deepEqual(clears().slice(1), [
    ['rcs-messages', CHAT_A],
    ['rcs-directory', CHAT_A]
  ]);
  assert.deepEqual(
    groups(doc).map((g) => g[0]),
    ['Signed out']
  );
  assert.match(status.textContent, /Deleted saved chat data for u\/alice/);
  assert.equal(status.previousElementSibling.id, 'data-accounts', 'kept when the account’s group is gone');
});
test('Data tab: Delete all removes every kind of one account, and a failure says so', async (t) => {
  const p = popup(t, {
    openTab: 'data',
    sendMessage: dataReplies({
      threads: () => ({ posts: 1, byOwner: { t2_a: 1 } }),
      views: () => ({ accounts: { t2_a: 2 } }),
      checks: () => ({ accounts: { t2_a: { username: 'a', items: 3 } } }),
      clear: (r) => ({ ok: r.scope !== 'rt-viewed' })
    })
  });
  await settle();
  await settle();
  const doc = p.w.document,
    all = doc.querySelector('[data-kind="all"] button');
  all.click();
  all.click();
  await settle();
  await settle();
  assert.deepEqual(
    p.messages.filter((m) => /^clear/.test(m.action)).map((m) => [m.scope, m.action, m.owner]),
    [
      ['rt-thread-visits', 'clear', 't2_a'],
      ['rt-viewed', 'clear', 't2_a'],
      ['rt-removal', 'clear-account', 't2_a']
    ]
  );
  assert.match(doc.getElementById('cache-status').textContent, /Could not delete everything saved for u\/a/);
  const empty = popup(t, { openTab: 'data', sendMessage: dataReplies() });
  await settle();
  await settle();
  assert.equal(empty.w.document.getElementById('data-empty').hidden, false);
  assert.equal(empty.w.document.getElementById('thread-visits-stats').textContent, 'None saved');
  const down = popup(t, { openTab: 'data', runtimeFailure: true });
  await settle();
  await settle();
  for (const id of ['message-stats', 'thread-visits-stats', 'viewed-posts-stats'])
    assert.match(down.w.document.getElementById(id).textContent, /unavailable/, id);
});
test('Data tab shows each account’s picture, and its initial when there is none or it cannot load', async (t) => {
  const row = (owner, name, avatar) => ({
      owner,
      name,
      avatar,
      stats: { messages: 1, rooms: 1, approxBytes: 10 }
    }),
    src = 'https://preview.redd.it/snoovatar/avatars/a-headshot.png?width=64&s=x';
  const p = popup(t, {
    openTab: 'data',
    sendMessage: dataReplies({
      chats: () => ({
        list: [
          row('@t2_a:reddit.com', 'alice', src),
          row('@t2_b:reddit.com', 'bob', ''),
          row('@t2_c:reddit.com', '', '')
        ]
      })
    })
  });
  await settle();
  await settle();
  const pictures = [...p.w.document.querySelectorAll('#data-accounts .data-toggle')].map(
      (x) => x.firstElementChild
    ),
    [a, b, c] = pictures,
    toggle = a.parentElement;
  assert.deepEqual(
    pictures.map((x) => [x.tagName, x.className]),
    [
      ['IMG', 'account-avatar'],
      ['SPAN', 'account-avatar'],
      ['SPAN', 'account-avatar']
    ]
  );
  assert.equal(a.src, src);
  assert.equal(a.alt, '');
  assert.equal(a.referrerPolicy || a.getAttribute('referrerpolicy'), 'no-referrer');
  assert.deepEqual([b.textContent, c.textContent], ['b', '?']);
  a.dispatchEvent(new p.w.Event('error'));
  assert.equal(toggle.querySelector('img'), null);
  assert.equal(toggle.firstElementChild.textContent, 'a');
});
test('Data tab: an older reply never replaces a newer one', async (t) => {
  let reply;
  const p = popup(t, {
    openTab: 'data',
    sendMessage: (request) =>
      request.scope === 'rt-viewed' && !reply
        ? new Promise((resolve) => {
            reply = resolve;
          })
        : dataReplies({ threads: () => ({ posts: 1, byOwner: { t2_a: 1 } }) })(request)
  });
  await settle();
  const clear = p.w.document.getElementById('clear-messages');
  clear.click();
  clear.click();
  await settle();
  await settle();
  assert.equal(groups(p.w.document).length, 1);
  reply({ ok: true, accounts: { t2_stale: 9 } });
  await settle();
  await settle();
  assert.deepEqual(
    groups(p.w.document).map((g) => g[0]),
    ['Account t2_a']
  );
});

test('popup Mute rules UI has zero raw selects, uses custom overlay menus, target chips, and community picker', async (t) => {
  const muteModelSrc = fs.readFileSync(path.join(__dirname, '../../extension/mute-model.js'), 'utf8');
  const popupMutesSrc = fs.readFileSync(path.join(__dirname, '../../extension/popup-mutes.js'), 'utf8');
  let muteStore = { schema: 1, rules: [], allowlistSubreddits: [] };
  let nextId = 1;
  const tabMessages = [];
  const p = popup(t, {
    openTab: 'settings',
    settings: { 'rt-settings-v1': { contentMuting: true } },
    tabs: {
      async query() {
        return [{ id: 9, url: 'https://www.reddit.com/r/pics/' }];
      },
      async sendMessage(tabId, msg) {
        tabMessages.push({ tabId, msg });
        if (msg.scope === 'rt-mutes-page' && msg.action === 'community-suggestions') {
          return {
            ok: true,
            entries: [
              {
                key: 'explainlikeimfive',
                icon: 'https://styles.redditmedia.com/t5_2qh1i/icon.png',
                matched: true
              },
              { key: 'movies', icon: '', matched: false }
            ]
          };
        }
        if (msg.scope === 'rt-mutes-page' && msg.action === 'open-manager') return { ok: true, opened: true };
        return { ok: false };
      }
    },
    sendMessage: (request) => {
      if (request.scope === 'rt-mutes') {
        if (request.action === 'get') return { ok: true, store: muteStore };
        if (request.action === 'add-rule') {
          const rule = { id: 'r' + nextId++, enabled: true, ...request.rule };
          muteStore = { ...muteStore, rules: [rule, ...muteStore.rules] };
          return { ok: true, rule, store: muteStore };
        }
        if (request.action === 'update-rule') {
          muteStore = {
            ...muteStore,
            rules: muteStore.rules.map((r) => (r.id === request.id ? { ...r, ...request.patch } : r))
          };
          return { ok: true, store: muteStore };
        }
        if (request.action === 'remove-rule') {
          muteStore = { ...muteStore, rules: muteStore.rules.filter((r) => r.id !== request.id) };
          return { ok: true, store: muteStore };
        }
      }
      if (request.scope === 'rt-thread-visits' && request.action === 'stats')
        return { ok: true, posts: 3, accounts: 1, byOwner: { anon: 3 } };
      return { ok: true, stats: { messages: 0, rooms: 0, approxBytes: 0 } };
    }
  });
  p.w.eval(withRuntime(muteModelSrc));
  p.w.eval(withRuntime(popupMutesSrc));
  await settle();
  const doc = p.w.document;

  assert.equal(
    doc.querySelectorAll('select').length,
    0,
    'popup.html must have zero raw browser <select> elements'
  );

  // Switch Scope via custom styled menu to "Only in selected communities"
  const scopeBtn = doc.getElementById('mute-scope');
  scopeBtn.click();
  const scopeMenu = doc.getElementById('mute-scope-menu');
  assert.equal(scopeMenu.hidden, false);
  scopeMenu.querySelector('[data-value="onlyOn"]').click();
  assert.equal(scopeMenu.hidden, true);
  assert.equal(doc.getElementById('mute-subs-row').hidden, false);

  // Open Popup Subreddit Picker and verify live suggestions with icon + chip creation
  const pickerBtn = doc.getElementById('mute-subs-picker');
  pickerBtn.click();
  await settle();
  const subsMenu = doc.getElementById('mute-subs-menu');
  assert.equal(subsMenu.hidden, false);
  const eli5Opt = subsMenu.querySelector('[data-sub="explainlikeimfive"]');
  assert.ok(eli5Opt, 'live subreddit suggestion from active Reddit tab renders in picker');
  assert.ok(eli5Opt.querySelector('img.mute-sub-icon'));
  eli5Opt.click();
  assert.match(doc.getElementById('mute-subs-chips').textContent, /r\/explainlikeimfive/);

  // Toggle post text chip on & add keyword rule
  doc.getElementById('mute-target-body').click();
  assert.equal(doc.getElementById('mute-target-body').getAttribute('aria-pressed'), 'true');
  doc.getElementById('mute-pattern').value = 'spoilers';
  doc.getElementById('mute-add-btn').click();
  await settle();
  assert.equal(muteStore.rules.length, 1);
  assert.deepEqual([...muteStore.rules[0].subreddits], ['explainlikeimfive']);
  assert.deepEqual([...muteStore.rules[0].targets], ['title', 'comment', 'body']);

  // Edit rule loads into form & saves cleanly
  doc.querySelector('.mute-rule-edit').click();
  assert.equal(doc.getElementById('mute-add-btn').textContent, 'Save');
  doc.getElementById('mute-pattern').value = 'leaks';
  doc.getElementById('mute-add-btn').click();
  await settle();
  assert.equal(muteStore.rules[0].pattern, 'leaks');
  assert.equal(doc.getElementById('mute-add-btn').textContent, 'Add');

  // Open on Reddit button delegates to active Reddit tab
  doc.getElementById('mute-open-reddit-btn').click();
  await settle();
  assert.ok(tabMessages.some((m) => m.msg.scope === 'rt-mutes-page' && m.msg.action === 'open-manager'));
});

test('own-comment highlight is off by default and the visit limit is stored as a number', async (t) => {
  const p = popup(t, { settings: { 'rt-settings-v1': { unreadComments: true } }, openTab: 'settings' });
  await settle();
  const doc = p.w.document,
    own = doc.getElementById('unread-skip-own'),
    visits = doc.getElementById('unread-visit-limit');
  assert.equal(own.checked, false);
  assert.match(own.labels[0].textContent, /Highlight my own comments/);
  assert.equal(visits.querySelector('[data-choice-value]').textContent, '5 visits');
  own.click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].unreadSkipOwn, false);
  visits.click();
  doc.querySelector('#unread-visit-limit-menu [data-value="15"]').click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].unreadVisitLimit, 15);
  assert.equal(visits.querySelector('[data-choice-value]').textContent, '15 visits');
});

test('thread history can be kept without an age limit', async (t) => {
  const p = popup(t, { settings: { 'rt-settings-v1': { unreadComments: true } }, openTab: 'settings' });
  await settle();
  const doc = p.w.document,
    choice = doc.getElementById('unread-retention-days');
  assert.equal(choice.querySelector('[data-choice-value]').textContent, '30 days');
  choice.click();
  doc.querySelector('#unread-retention-days-menu [data-value="-1"]').click();
  await settle();
  assert.equal(p.state['rt-settings-v1'].unreadRetentionDays, -1);
  assert.equal(choice.querySelector('[data-choice-value]').textContent, 'Unlimited');
});
