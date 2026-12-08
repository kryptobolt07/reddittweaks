const { bundleInputs } = require('../helpers/bundle-inputs.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ext = (file) => fs.readFileSync(path.join(__dirname, '../..', 'extension', file), 'utf8');

test('native-identities emits rcs-chat-starting only once per rs-app instance across repeated updates', (t) => {
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'https://www.reddit.com/',
    runScripts: 'outside-only'
  });
  const W = dom.window;
  t.after(() => W.close());

  W.eval(ext('native-identities.js'));
  const app = W.document.createElement('rs-app');
  W.document.body.append(app);

  let startingCount = 0;
  W.document.addEventListener('rcs-chat-starting', () => startingCount++);

  const ctx = {
    client: { getUserId: () => '@me:reddit.com' },
    all: () => [app],
    rsHosts: [app]
  };
  W.RCSNativeIdentities.configure(() => ctx);
  assert.equal(startingCount, 1, 'initial configure announces rs-app once');

  for (let i = 0; i < 5; i++) {
    W.RCSNativeIdentities.update(ctx, {
      owner: '@me:reddit.com',
      people: [{ id: '@gone:reddit.com', name: 'olduser', avatar: '' }],
      rooms: [{ id: '!room:reddit.com', person: '@gone:reddit.com' }],
      restoring: false
    });
  }
  assert.equal(startingCount, 1, 'repeated updates must not re-emit rcs-chat-starting');

  const app2 = W.document.createElement('rs-app');
  W.document.body.append(app2);
  ctx.rsHosts = [app, app2];
  W.RCSNativeIdentities.update(ctx, { owner: '@me:reddit.com', people: [], rooms: [], restoring: false });
  assert.equal(startingCount, 2, 'a newly mounted rs-app instance is announced once');
});

test('adapter roots and query avoid querySelectorAll("*") churn and structuralChatRoots filters leaf widgets', (t) => {
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'https://www.reddit.com/',
    runScripts: 'outside-only'
  });
  const W = dom.window;
  t.after(() => W.close());

  W.eval(ext('adapter.js'));

  const app = W.document.createElement('rs-app');
  const appRoot = app.attachShadow({ mode: 'open' });
  const room = W.document.createElement('rs-room');
  const roomRoot = room.attachShadow({ mode: 'open' });
  const header = W.document.createElement('rs-room-header');
  header.textContent = 'Chat';
  const timeline = W.document.createElement('rs-timeline');
  const tlRoot = timeline.attachShadow({ mode: 'open' });
  const scroller = W.document.createElement('rs-virtual-scroll-dynamic');
  const scrollerRoot = scroller.attachShadow({ mode: 'open' });
  for (let i = 0; i < 10; i++) {
    const ev = W.document.createElement('rs-timeline-event');
    const evRoot = ev.attachShadow({ mode: 'open' });
    const badge = W.document.createElement('faceplate-number');
    badge.attachShadow({ mode: 'open' });
    evRoot.append(badge);
    scrollerRoot.append(ev);
  }
  tlRoot.append(scroller);
  roomRoot.append(header, timeline);
  appRoot.append(room);
  W.document.body.append(app);

  let wildcardCalls = 0;
  const origElQSA = W.Element.prototype.querySelectorAll;
  const origSrQSA = W.ShadowRoot.prototype.querySelectorAll;
  W.Element.prototype.querySelectorAll = function (sel) {
    if (sel === '*') wildcardCalls++;
    return origElQSA.call(this, sel);
  };
  W.ShadowRoot.prototype.querySelectorAll = function (sel) {
    if (sel === '*') wildcardCalls++;
    return origSrQSA.call(this, sel);
  };

  const allRoots = W.RCSAdapter.roots(app);
  const foundHeader = W.RCSAdapter.query(W.RCSAdapter.selectors.header, room);
  assert.equal(wildcardCalls, 0, 'roots() and query() never call querySelectorAll("*")');
  assert.equal(foundHeader, header, 'query() finds the room header');
  assert.ok(allRoots.length >= 24, 'allRoots includes shadow roots across the tree');

  const structural = W.RCSAdapter.structuralChatRoots(allRoots);
  const hosts = structural.map((r) => (r.host || r).localName);
  assert.ok(
    hosts.includes('rs-app') &&
      hosts.includes('rs-room') &&
      hosts.includes('rs-timeline') &&
      hosts.includes('rs-virtual-scroll-dynamic')
  );
  assert.ok(!hosts.includes('rs-timeline-event'), 'leaf timeline-event shadow roots are excluded');
  assert.ok(!hosts.includes('faceplate-number'), 'leaf faceplate widget shadow roots are excluded');
});

test('room-header-actions ignores timeline mutations inside rs-room without re-querying header or reflowing', async (t) => {
  const dom = new JSDOM('<!doctype html><body><main></main></body>', { runScripts: 'outside-only' });
  const W = dom.window;
  const container = W.document.querySelector('main');
  let rectCalls = 0,
    queryCalls = 0;
  container.getBoundingClientRect = () => {
    rectCalls++;
    return { width: 400 };
  };
  const root = container.attachShadow({ mode: 'open' });
  const header = W.document.createElement('header');
  const settingsBtn = W.document.createElement('button');
  settingsBtn.setAttribute('aria-label', 'Chat settings');
  header.append(settingsBtn);
  const timeline = W.document.createElement('rs-timeline');
  root.append(header, timeline);

  W.eval(ext('room-header-actions.js'));
  const adapter = {
    selectors: { header: 'header' },
    query: (selector, el) => {
      queryCalls++;
      return (el.shadowRoot || el).querySelector(selector);
    },
    queryAll: (selector, el) => [...el.querySelectorAll(selector)]
  };
  const actions = W.RCSRoomHeaderActions.attach(container, { adapter });
  t.after(() => {
    actions.destroy();
    W.close();
  });

  const queriesAfterInit = queryCalls;
  const rectsAfterInit = rectCalls;

  for (let i = 0; i < 20; i++) {
    const item = W.document.createElement('rs-timeline-event');
    timeline.append(item);
  }
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(queryCalls, queriesAfterInit, 'timeline scroll mutations do not re-query the header');
  assert.equal(rectCalls, rectsAfterInit, 'timeline scroll mutations do not force getBoundingClientRect');
});

test('native-labels does not grow badge inline cssText across repeated updates on non-flex rows', async (t) => {
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'https://www.reddit.com/chat',
    runScripts: 'outside-only'
  });
  const W = dom.window;
  t.after(() => W.close());

  W.eval(ext('adapter.js'));
  W.eval(ext('directory-model.js'));
  W.RCSData = { request: () => ({ promise: Promise.resolve({ owner: '@me:reddit.com' }) }) };
  W.eval(ext('native-labels.js'));

  const app = W.document.createElement('rs-app');
  const row = W.document.createElement('rs-rooms-nav-room');
  row.setAttribute('room', '!r1:reddit.com');
  const frame = W.document.createElement('div');
  frame.className = 'container';
  frame.style.display = 'block';
  const name = W.document.createElement('span');
  name.className = 'room-name';
  name.textContent = '[deleted]';
  const preview = W.document.createElement('div');
  preview.className = 'last-message';
  preview.textContent = 'hi';
  frame.append(name, preview);
  row.append(frame);
  app.append(row);
  W.document.body.append(app);

  const directory = new Map([
    [
      '!r1:reddit.com',
      {
        id: '!r1:reddit.com',
        type: 'direct',
        name: 'oldfriend',
        accountUnavailable: true,
        historicalName: true,
        accountState: 'deleted',
        participantIds: ['@u1:reddit.com'],
        identities: [
          {
            id: '@u1:reddit.com',
            name: 'oldfriend',
            accountUnavailable: true,
            historicalName: true,
            accountState: 'deleted'
          }
        ]
      }
    ]
  ]);
  const index = { rooms: new Map() };

  for (let i = 0; i < 6; i++) {
    await W.RCSNativeLabels.update(directory, index, '@me:reddit.com');
  }
  const badge = row.querySelector('[data-rcs-ui="identity-status"]');
  assert.ok(badge, 'badge is mounted');
  const firstLen = badge.getAttribute('style').length;
  for (let i = 0; i < 6; i++) {
    await W.RCSNativeLabels.update(directory, index, '@me:reddit.com');
  }
  assert.equal(
    badge.getAttribute('style').length,
    firstLen,
    'badge style attribute stays constant length across updates'
  );
});

test('manifest omits match_about_blank on chat content script groups', () => {
  const manifest = JSON.parse(ext('manifest.json'));
  const chatGroups = manifest.content_scripts.filter((g) =>
    g.js.flatMap(bundleInputs).some((f) => f === 'page-bridge.js' || f === 'adapter.js' || f === 'content.js')
  );
  assert.equal(chatGroups.length, 3);
  for (const group of chatGroups) {
    assert.notEqual(group.match_about_blank, true, 'chat scripts should not inject into about:blank iframes');
  }
});
