/* Worker broker for Unified New Comment Counter & Unread Comment Highlights.
   Stores per-account visit history locally (never exported in settings backups),
   gates private/incognito tabs strictly, and broadcasts updates across Reddit tabs. */
(() => {
  'use strict';
  if (globalThis.RTThreadVisitsBroker) return;
  const Model = globalThis.RTThreadVisitsModel;
  const SETTINGS_KEY = 'rt-settings-v1';
  if (!Model) return;

  let writeQueue = Promise.resolve();

  const isPopup = sender => (sender?.frameId ?? 0) === 0 &&
    sender?.url?.split(/[?#]/, 1)[0] === chrome.runtime.getURL('popup.html');

  const isRedditTop = sender => {
    try {
      const u = new URL(sender?.url || sender?.tab?.url || '');
      return (sender?.frameId == null || sender.frameId === 0) &&
        u.protocol === 'https:' && !u.port &&
        ['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(u.hostname);
    } catch {
      return false;
    }
  };

  async function readSettings() {
    try {
      const stored = await chrome.storage.local.get(SETTINGS_KEY);
      return globalThis.RTPostModel ? globalThis.RTPostModel.normalizeSettings(stored?.[SETTINGS_KEY]) : (stored?.[SETTINGS_KEY] || {});
    } catch {
      return {};
    }
  }

  async function readLedger(owner, settings) {
    const key = Model.storageKeyForOwner(owner);
    const stored = await chrome.storage.local.get(key);
    return Model.normalizeLedger(stored?.[key], { retentionDays: settings.unreadRetentionDays });
  }

  async function writeLedger(owner, ledger) {
    const key = Model.storageKeyForOwner(owner);
    await chrome.storage.local.set({ [key]: ledger });
  }

  async function broadcastUpdate(payload, { includeIncognito = false } = {}) {
    try {
      const tabs = await chrome.tabs.query({ url: ['https://reddit.com/*', 'https://*.reddit.com/*'] });
      await Promise.all(tabs.map(tab => {
        if (!Number.isInteger(tab?.id)) return;
        if (tab.incognito && !includeIncognito) return;
        return chrome.tabs.sendMessage(tab.id, { scope: 'rt-thread-visits', ...payload }).catch(() => {});
      }));
    } catch {}
  }

  async function handle(message, sender) {
    if (sender?.id !== chrome.runtime.id) throw Error('Invalid extension sender.');
    const popup = isPopup(sender);
    const reddit = isRedditTop(sender);
    if (!popup && !reddit) throw Error('Thread visit history is only available on Reddit.');

    const action = message?.action;
    if (action === 'stats') {
      if (!popup) throw Error('Open the popup to view visit history stats.');
      const all = await chrome.storage.local.get(null);
      let posts = 0;
      let accounts = 0;
      for (const [k, v] of Object.entries(all || {})) {
        if (!k.startsWith(Model.STORAGE_PREFIX)) continue;
        const n = Object.keys(v?.posts || {}).length;
        if (n > 0) {
          accounts++;
          posts += n;
        }
      }
      return { ok: true, posts, accounts };
    }

    if (action === 'clear') {
      if (!popup) throw Error('Open the popup to clear thread visit history.');
      const all = await chrome.storage.local.get(null);
      const keys = Object.keys(all || {}).filter(k => k.startsWith(Model.STORAGE_PREFIX));
      if (keys.length) await chrome.storage.local.remove(keys);
      await broadcastUpdate({ action: 'cleared' }, { includeIncognito: true });
      return { ok: true, cleared: true, count: keys.length };
    }

    const settings = await readSettings();
    const isIncognito = sender?.tab?.incognito === true;
    if (isIncognito && settings.unreadTrackPrivate !== true) {
      if (action === 'lookup-batch') return { ok: true, entries: {}, incognitoSkipped: true };
      return {
        ok: true,
        recorded: false,
        incognitoSkipped: true,
        entry: null,
        previousVisit: 0,
        previousCount: null,
        previousVisits: []
      };
    }

    const owner = Model.normalizeOwner(message.owner);

    if (action === 'lookup-batch') {
      if (!Array.isArray(message.postIds)) throw Error('Invalid post IDs.');
      const ledger = await readLedger(owner, settings);
      const entries = {};
      for (const rawId of message.postIds.slice(0, 200)) {
        const id = Model.normalizePostId(rawId);
        if (id && ledger.posts[id]) entries[id] = ledger.posts[id];
      }
      return { ok: true, owner, entries };
    }

    if (action === 'read-post') {
      const id = Model.normalizePostId(message.postId);
      if (!id) throw Error('Invalid post ID.');
      const ledger = await readLedger(owner, settings);
      return { ok: true, owner, postId: id, entry: ledger.posts[id] || null };
    }

    if (action === 'visit') {
      if (!settings.unreadComments) {
        return { ok: true, recorded: false, disabled: true, entry: null, previousVisit: 0, previousCount: null, previousVisits: [] };
      }
      const id = Model.normalizePostId(message.postId);
      if (!id) throw Error('Invalid post ID.');
      const ledger = await readLedger(owner, settings);
      const res = Model.recordVisit(ledger, id, {
        count: message.count,
        now: Date.now(),
        retentionDays: settings.unreadRetentionDays,
        isPermalink: message.isPermalink === true
      });
      if (res.changed) {
        await writeLedger(owner, res.ledger);
        await broadcastUpdate(
          { action: 'updated', owner, postId: id, entry: res.entry },
          { includeIncognito: settings.unreadTrackPrivate === true }
        );
      }
      return {
        ok: true,
        recorded: res.changed,
        owner,
        postId: id,
        entry: res.entry,
        previousVisit: res.previousVisit,
        previousCount: res.previousCount,
        previousVisits: res.previousVisits
      };
    }

    if (action === 'mark-read') {
      if (!settings.unreadComments) return { ok: true, recorded: false, disabled: true };
      const id = Model.normalizePostId(message.postId);
      if (!id) throw Error('Invalid post ID.');
      const ledger = await readLedger(owner, settings);
      const res = Model.markReadNow(ledger, id, {
        count: message.count,
        now: Date.now(),
        retentionDays: settings.unreadRetentionDays
      });
      if (res.changed) {
        await writeLedger(owner, res.ledger);
        await broadcastUpdate(
          { action: 'updated', owner, postId: id, entry: res.entry },
          { includeIncognito: settings.unreadTrackPrivate === true }
        );
      }
      return { ok: true, recorded: res.changed, owner, postId: id, entry: res.entry };
    }

    if (action === 'self-reply') {
      if (!settings.unreadComments) return { ok: true, recorded: false, disabled: true };
      const id = Model.normalizePostId(message.postId);
      if (!id) throw Error('Invalid post ID.');
      const ledger = await readLedger(owner, settings);
      const res = Model.creditSelfReply(ledger, id, {
        delta: message.delta,
        currentCount: message.currentCount,
        now: Date.now(),
        retentionDays: settings.unreadRetentionDays
      });
      if (res.changed) {
        await writeLedger(owner, res.ledger);
        await broadcastUpdate(
          { action: 'updated', owner, postId: id, entry: res.entry },
          { includeIncognito: settings.unreadTrackPrivate === true }
        );
      }
      return { ok: true, recorded: res.changed, owner, postId: id, entry: res.entry };
    }

    throw Error('Unknown thread visit action.');
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.scope !== 'rt-thread-visits') return;
    const isRead = ['lookup-batch', 'read-post', 'stats'].includes(message.action);
    const work = isRead
      ? handle(message, sender)
      : (writeQueue = writeQueue.catch(() => {}).then(() => handle(message, sender)));
    work.then(respond, err => respond({ ok: false, error: err?.message || 'Thread visit history unavailable.' }));
    return true;
  });

  globalThis.RTThreadVisitsBroker = Object.freeze({ handle });
})();
