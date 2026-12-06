/* Disposable fixture state for offline popup preview. Never touches real extension or browser storage. */
(() => {
  'use strict';

  const makeEvent = () => {
    const listeners = new Set();
    return {
      addListener: fn => { if (typeof fn === 'function') listeners.add(fn); },
      removeListener: fn => { listeners.delete(fn); },
      hasListener: fn => listeners.has(fn),
      _emit: (...args) => { for (const fn of [...listeners]) { try { fn(...args); } catch {} } }
    };
  };

  const storageOnChanged = makeEvent();
  const permsOnAdded = makeEvent();
  const permsOnRemoved = makeEvent();
  const runtimeOnMessage = makeEvent();

  const fixtureSettings = {
    'rt-settings-v1': {
      postDiscovery: true,
      archiveDiscovery: true,
      contentMuting: true,
      unreadComments: true,
      ownRemoval: true,
      chatSearch: true,
      historyLimit: 500
    }
  };

  let accounts = [
    { owner: 't2_example', username: 'Example', avatar: '', current: true, expired: false, private: false },
    { owner: 't2_designalt', username: 'DesignAlt', avatar: '', current: false, expired: false, private: false }
  ];
  let anonymousMode = false;

  let muteStore = {
    schema: 1,
    rules: [
      {
        id: 'mock-rule-1',
        kind: 'keyword',
        pattern: 'spoilers',
        matchMode: 'word',
        unless: '',
        targets: ['title', 'comment'],
        scope: 'everywhere',
        subreddits: [],
        enabled: true,
        expiresAt: 0,
        createdAt: 1792587600000
      }
    ],
    allowlistSubs: []
  };

  let chatByOwner = [
    {
      owner: 't2_example',
      name: 'Example',
      avatar: '',
      stats: { messages: 1200, rooms: 40, approxBytes: 300000 }
    }
  ];
  let threadVisitsByOwner = { t2_example: 14 };
  let viewedByOwner = { t2_example: 42 };
  let removalByOwner = { t2_example: { items: 6, username: 'Example' } };

  const grantedPermissions = new Set(['storage', 'unlimitedStorage', 'cookies', 'scripting', 'downloads', 'contextMenus']);
  const grantedOrigins = new Set([
    'https://reddit.com/*',
    'https://www.reddit.com/*',
    'https://new.reddit.com/*',
    'https://sh.reddit.com/*'
  ]);

  const clone = value => JSON.parse(JSON.stringify(value));
  const sumChatStats = () => chatByOwner.reduce(
    (acc, item) => ({
      messages: acc.messages + (item.stats?.messages || 0),
      rooms: acc.rooms + (item.stats?.rooms || 0),
      approxBytes: acc.approxBytes + (item.stats?.approxBytes || 0)
    }),
    { messages: 0, rooms: 0, approxBytes: 0 }
  );

  function handleAccounts(request) {
    switch (request.action) {
      case 'list':
        return {
          ok: true,
          signedOut: anonymousMode,
          anonymous: anonymousMode,
          detecting: false,
          accounts: clone(accounts)
        };
      case 'switch': {
        const target = accounts.find(a => a.owner === request.owner);
        if (!target) return { ok: false, error: 'Account not found.' };
        anonymousMode = false;
        accounts = accounts.map(a => ({ ...a, current: a.owner === target.owner }));
        return { ok: true };
      }
      case 'remove':
        accounts = accounts.filter(a => a.owner !== request.owner);
        return { ok: true };
      case 'anonymous':
        anonymousMode = true;
        accounts = accounts.map(a => ({ ...a, current: false }));
        return { ok: true };
      case 'save-permanent':
        accounts = accounts.map(a => (a.owner === request.owner ? { ...a, private: false } : a));
        return { ok: true };
      case 'add':
        return { ok: true };
      default:
        return { ok: true };
    }
  }

  function handleMutes(request) {
    switch (request.action) {
      case 'get':
        return { ok: true, store: clone(muteStore) };
      case 'add-rule': {
        const rule = {
          id: 'mock-rule-' + (Date.now() + Math.floor(Math.random() * 1000)),
          enabled: true,
          createdAt: Date.now(),
          ...request.rule
        };
        muteStore = { ...muteStore, rules: [rule, ...muteStore.rules] };
        return { ok: true, rule: clone(rule), duplicate: false, store: clone(muteStore) };
      }
      case 'update-rule':
        muteStore = {
          ...muteStore,
          rules: muteStore.rules.map(r => (r.id === request.id ? { ...r, ...request.patch } : r))
        };
        return { ok: true, store: clone(muteStore) };
      case 'toggle-rule':
        muteStore = {
          ...muteStore,
          rules: muteStore.rules.map(r => (r.id === request.id ? { ...r, enabled: Boolean(request.enabled) } : r))
        };
        return { ok: true, store: clone(muteStore) };
      case 'remove-rule':
        muteStore = {
          ...muteStore,
          rules: muteStore.rules.filter(r => r.id !== request.id)
        };
        return { ok: true, store: clone(muteStore) };
      case 'save-store':
        if (request.store && typeof request.store === 'object') {
          muteStore = clone(request.store);
        }
        return { ok: true, store: clone(muteStore) };
      case 'import-res':
        return { ok: true, added: 0, skipped: 0, store: clone(muteStore) };
      default:
        return { ok: true, store: clone(muteStore) };
    }
  }

  function handleSendMessage(request) {
    if (!request || typeof request !== 'object') return { ok: true };
    const { scope, action, owner } = request;

    if (scope === 'rt-accounts') return handleAccounts(request);
    if (scope === 'rt-mutes') return handleMutes(request);

    if (scope === 'rt-thread-visits') {
      if (action === 'stats') {
        const posts = Object.values(threadVisitsByOwner).reduce((s, n) => s + (Number(n) || 0), 0);
        return { ok: true, posts, retentionDays: 30, byOwner: clone(threadVisitsByOwner) };
      }
      if (action === 'clear') {
        if (owner) delete threadVisitsByOwner[owner];
        else threadVisitsByOwner = {};
        return { ok: true };
      }
      return { ok: true };
    }

    if (scope === 'rt-viewed') {
      if (action === 'stats') return { ok: true, accounts: clone(viewedByOwner) };
      if (action === 'clear') {
        if (owner) delete viewedByOwner[owner];
        else viewedByOwner = {};
        return { ok: true };
      }
      return { ok: true };
    }

    if (scope === 'rt-removal') {
      if (action === 'stats') return { ok: true, accounts: clone(removalByOwner) };
      if (action === 'identity') {
        const current = accounts.find(a => a.current);
        return current
          ? { ok: true, value: { owner: current.owner, username: current.username } }
          : { ok: true, value: null };
      }
      if (action === 'clear' || action === 'clear-account') {
        if (owner) delete removalByOwner[owner];
        else removalByOwner = {};
        return { ok: true };
      }
      return { ok: true };
    }

    if (scope === 'rt-access') {
      if (action === 'sync') {
        const core = grantedOrigins.has('https://www.redgifs.com/*');
        return { ok: true, core, origins: [...grantedOrigins] };
      }
      return { ok: true };
    }

    if (scope === 'rt-posts') {
      if (action === 'get-settings') {
        return { ok: true, settings: clone(fixtureSettings['rt-settings-v1']) };
      }
      return { ok: true };
    }

    if (scope === 'rcs-messages' || (!scope && action === 'stats')) {
      if (action === 'stats') {
        return { ok: true, stats: sumChatStats(), list: clone(chatByOwner) };
      }
      if (action === 'clear') {
        chatByOwner = owner ? chatByOwner.filter(item => item.owner !== owner) : [];
        return { ok: true };
      }
      return { ok: true };
    }

    if (scope === 'rcs-directory') {
      return { ok: true };
    }

    return { ok: true };
  }

  window.chrome = {
    storage: {
      local: {
        get: async keys => {
          if (keys == null) return clone(fixtureSettings);
          if (typeof keys === 'string') return { [keys]: clone(fixtureSettings[keys]) };
          if (Array.isArray(keys)) {
            const out = {};
            for (const k of keys) out[k] = clone(fixtureSettings[k]);
            return out;
          }
          const out = {};
          for (const [k, fallback] of Object.entries(keys)) {
            out[k] = Object.hasOwn(fixtureSettings, k) ? clone(fixtureSettings[k]) : fallback;
          }
          return out;
        },
        set: async values => {
          const changes = {};
          for (const [k, v] of Object.entries(values || {})) {
            changes[k] = { oldValue: clone(fixtureSettings[k]), newValue: clone(v) };
            fixtureSettings[k] = clone(v);
          }
          storageOnChanged._emit(changes, 'local');
        },
        remove: async keys => {
          const list = Array.isArray(keys) ? keys : [keys];
          const changes = {};
          for (const k of list) {
            if (Object.hasOwn(fixtureSettings, k)) {
              changes[k] = { oldValue: clone(fixtureSettings[k]) };
              delete fixtureSettings[k];
            }
          }
          if (Object.keys(changes).length) storageOnChanged._emit(changes, 'local');
        }
      },
      onChanged: storageOnChanged
    },
    permissions: {
      contains: async ({ origins = [], permissions = [] } = {}) =>
        origins.every(o => grantedOrigins.has(o)) && permissions.every(p => grantedPermissions.has(p)),
      getAll: async () => ({ origins: [...grantedOrigins], permissions: [...grantedPermissions] }),
      request: async ({ origins = [], permissions = [] } = {}) => {
        for (const o of origins) grantedOrigins.add(o);
        for (const p of permissions) grantedPermissions.add(p);
        permsOnAdded._emit({ origins, permissions });
        return true;
      },
      remove: async ({ origins = [], permissions = [] } = {}) => {
        for (const o of origins) grantedOrigins.delete(o);
        for (const p of permissions) grantedPermissions.delete(p);
        permsOnRemoved._emit({ origins, permissions });
        return true;
      },
      onAdded: permsOnAdded,
      onRemoved: permsOnRemoved
    },
    scripting: {
      getRegisteredContentScripts: async () => [],
      registerContentScripts: async () => {},
      updateContentScripts: async () => {},
      unregisterContentScripts: async () => {}
    },
    tabs: {
      query: async () => [{ id: 1, active: true, url: 'https://www.reddit.com/user/Example/' }],
      sendMessage: async (_tabId, msg) => {
        if (msg?.scope === 'rt-mutes-page') {
          if (msg.action === 'community-icons') return { ok: true, icons: {} };
          if (msg.action === 'community-suggestions') return { ok: true, items: [{ name: 'design', icon: '' }] };
          if (msg.action === 'open-manager') return { ok: true, opened: true };
        }
        if (msg?.scope === 'rt-redact' && msg.action === 'open') return { ok: true, opened: true };
        return { ok: true };
      },
      update: async () => ({}),
      create: async () => ({})
    },
    runtime: {
      id: 'preview-mock',
      getManifest: () => ({ version: '0.72.4', version_name: '0.72.4 preview' }),
      onMessage: runtimeOnMessage,
      sendMessage: async request => handleSendMessage(request)
    }
  };
})();
