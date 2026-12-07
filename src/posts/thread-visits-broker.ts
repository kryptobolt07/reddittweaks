/* Worker broker for Unified New Comment Counter & Unread Comment Highlights.
   Stores per-account visit history locally (never exported in settings backups),
   gates private/incognito tabs strictly, and broadcasts updates across Reddit tabs. */
(() => {
  'use strict';
  if (globalThis.RTThreadVisitsBroker) return;
  const Model = globalThis.RTThreadVisitsModel!;
  const SETTINGS_KEY = globalThis.RTRuntime.SETTINGS_STORAGE_KEY;
  if (!Model || !globalThis.RTThreadVisitsStore) return;

  let writeQueue: Promise<unknown> = Promise.resolve();

  const isPopup = (sender: RTMessageSender | undefined) =>
    (sender?.frameId ?? 0) === 0 && sender?.url?.split(/[?#]/, 1)[0] === chrome.runtime.getURL('popup.html');

  const isRedditTop = (sender: RTMessageSender | undefined) => {
    try {
      const u = new URL(sender?.url || sender?.tab?.url || '');
      return (
        (sender?.frameId == null || sender.frameId === 0) &&
        u.protocol === 'https:' &&
        !u.port &&
        ['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(u.hostname)
      );
    } catch {
      return false;
    }
  };

  async function readSettings(): Promise<Partial<RTSettings>> {
    try {
      if (globalThis.RTWorkerSettings) return await RTWorkerSettings.get();
      const stored = await chrome.storage.local.get(SETTINGS_KEY);
      return globalThis.RTPostModel
        ? globalThis.RTPostModel.normalizeSettings(stored?.[SETTINGS_KEY])
        : stored?.[SETTINGS_KEY] || {};
    } catch {
      return {};
    }
  }

  const store = globalThis.RTThreadVisitsStore.create({
    legacy: {
      // Only the key names: everything else in storage (directories, checks) can be large.
      async keys() {
        const all =
          typeof (chrome.storage.local as RTStorageArea & { getKeys?(): Promise<string[]> }).getKeys ===
          'function'
            ? await (chrome.storage.local as RTStorageArea & { getKeys(): Promise<string[]> }).getKeys()
            : Object.keys((await chrome.storage.local.get(null)) || {});
        return all.filter((key: string) => key.startsWith(Model.STORAGE_PREFIX));
      },
      get: (keys: string[]) => chrome.storage.local.get(keys),
      remove: (keys: string[]) => chrome.storage.local.remove(keys)
    }
  });
  const PRUNE_EVERY_MS = 60 * 60 * 1000;
  let prunedAt = 0,
    retentionRevision = 0;
  function pruneHistory(days: number | undefined, revision = retentionRevision) {
    return store.prune(days, () => revision === retentionRevision);
  }
  function pruneSometimes() {
    if (Date.now() - prunedAt < PRUNE_EVERY_MS) return;
    prunedAt = Date.now();
    const revision = retentionRevision;
    readSettings()
      .then((settings) => pruneHistory(settings.unreadRetentionDays, revision))
      .catch(() => {
        prunedAt = 0;
      });
  }

  // Not awaited: a frozen or busy tab must never hold up the answer, or the visits queued behind it.
  function broadcastUpdate(
    payload: Record<string, unknown>,
    { includeIncognito = false }: { includeIncognito?: boolean } = {}
  ) {
    return Promise.resolve(
      (chrome.tabs as unknown as RTThreadVisitsTabs).query({
        url: ['https://reddit.com/*', 'https://*.reddit.com/*']
      })
    )
      .then((tabs) => {
        for (const tab of tabs) {
          if (!Number.isInteger(tab?.id)) continue;
          if (tab.incognito && !includeIncognito) continue;
          Promise.resolve(
            (chrome.tabs as unknown as RTThreadVisitsTabs).sendMessage(
              tab.id!,
              { scope: 'rt-thread-visits', ...payload },
              { frameId: 0 }
            )
          ).catch(() => {});
        }
      })
      .catch(() => {});
  }

  async function handle(
    message: RTThreadVisitsMessage,
    sender: RTMessageSender | undefined
  ): Promise<RTThreadVisitsReply> {
    if (sender?.id !== chrome.runtime.id) throw Error('Invalid extension sender.');
    const popup = isPopup(sender);
    const reddit = isRedditTop(sender);
    if (!popup && !reddit) throw Error('Thread visit history is only available on Reddit.');

    const action = message?.action;
    if (action === 'stats') {
      if (!popup) throw Error('Open the popup to view visit history stats.');
      // Expired visits are dropped first, so none is shown as kept.
      const revision = retentionRevision;
      const settings = await readSettings();
      const retentionDays = Model.normalizeRetentionDays(settings.unreadRetentionDays);
      await pruneHistory(retentionDays, revision);
      const byOwner = await store.counts();
      const posts = Object.values(byOwner).reduce((sum, n) => sum + n, 0);
      return { ok: true, posts, accounts: Object.keys(byOwner).length, byOwner, retentionDays };
    }

    if (action === 'clear') {
      if (!popup) throw Error('Open the popup to clear thread visit history.');
      // One account's visits ('anon' is signed out), or everyone's.
      const only = message.owner === undefined ? '' : Model.normalizeOwner(message.owner);
      if (only && only !== String(message.owner).toLowerCase()) throw Error('Invalid account.');
      await store.clear(only);
      broadcastUpdate({ action: 'cleared', ...(only ? { owner: only } : {}) }, { includeIncognito: true });
      return { ok: true, cleared: true };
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
    const limits = {
      retentionDays: settings.unreadRetentionDays,
      visitLimit: Model.normalizeVisitLimit(settings.unreadVisitLimit)
    };

    if (action === 'lookup-batch') {
      if (!Array.isArray(message.postIds)) throw Error('Invalid post IDs.');
      const ids = [...new Set(message.postIds.slice(0, 200).map(Model.normalizePostId).filter(Boolean))];
      return { ok: true, owner, entries: await store.read(owner, ids, limits) };
    }

    if (action === 'read-post') {
      const id = Model.normalizePostId(message.postId);
      if (!id) throw Error('Invalid post ID.');
      const entries = await store.read(owner, [id], limits);
      return { ok: true, owner, postId: id, entry: entries[id] || null };
    }

    if (action === 'visit') {
      if (!settings.unreadComments) {
        return {
          ok: true,
          recorded: false,
          disabled: true,
          entry: null,
          previousVisit: 0,
          previousCount: null,
          previousVisits: []
        };
      }
      const id = Model.normalizePostId(message.postId);
      if (!id) throw Error('Invalid post ID.');
      const res = await store.update(
        owner,
        id,
        (ledger) =>
          Model.recordVisit(ledger, id, {
            count: message.count,
            now: Date.now(),
            ...limits,
            isPermalink: message.isPermalink === true
          }),
        limits
      );
      if (res.changed) {
        pruneSometimes();
        broadcastUpdate(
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
      const res = await store.update(
        owner,
        id,
        (ledger) =>
          Model.markReadNow(ledger, id, {
            count: message.count,
            now: Date.now(),
            ...limits
          }),
        limits
      );
      if (res.changed) {
        pruneSometimes();
        broadcastUpdate(
          { action: 'updated', owner, postId: id, entry: res.entry },
          { includeIncognito: settings.unreadTrackPrivate === true }
        );
      }
      return { ok: true, recorded: res.changed, owner, postId: id, entry: res.entry };
    }

    if (action === 'self-reply') {
      if (!settings.unreadComments || settings.unreadSkipOwn === false)
        return { ok: true, recorded: false, disabled: true };
      const id = Model.normalizePostId(message.postId);
      if (!id) throw Error('Invalid post ID.');
      const res = await store.update(
        owner,
        id,
        (ledger) =>
          Model.creditSelfReply(ledger, id, {
            delta: message.delta,
            currentCount: message.currentCount,
            now: Date.now(),
            ...limits
          }),
        limits
      );
      if (res.changed) {
        pruneSometimes();
        broadcastUpdate(
          { action: 'updated', owner, postId: id, entry: res.entry },
          { includeIncognito: settings.unreadTrackPrivate === true }
        );
      }
      return { ok: true, recorded: res.changed, owner, postId: id, entry: res.entry };
    }

    throw Error('Unknown thread visit action.');
  }

  const onMessage = (
    message: RTThreadVisitsMessage | undefined,
    sender: RTMessageSender,
    respond: (value: unknown) => void
  ) => {
    if (message?.scope !== 'rt-thread-visits') return;
    const isRead = ['lookup-batch', 'read-post', 'stats'].includes(message.action!);
    const work = isRead
      ? handle(message, sender)
      : (writeQueue = writeQueue.catch(() => {}).then(() => handle(message, sender)));
    work.then(respond, (err: { message?: string } | undefined) =>
      respond({ ok: false, error: err?.message || 'Thread visit history unavailable.' })
    );
    return true;
  };
  if (globalThis.RTBackground) globalThis.RTBackground.register('rt-thread-visits', onMessage);
  else chrome.runtime.onMessage.addListener(onMessage);

  // A shorter retention takes effect at once, for every account.
  chrome.storage.onChanged?.addListener?.((changes, area) => {
    if (area !== 'local' || !changes[SETTINGS_KEY]) return;
    const { newValue, oldValue } = changes[SETTINGS_KEY];
    const next = Model.normalizeRetentionDays(newValue?.unreadRetentionDays);
    const previous = Model.normalizeRetentionDays(oldValue?.unreadRetentionDays);
    if (next !== previous) {
      retentionRevision++;
      // A positive cutoff becomes larger when the expiry window shortens.
      const now = Date.now();
      if (Model.retentionCutoff(next, now) > Model.retentionCutoff(previous, now))
        pruneHistory(next).catch(() => {});
    }
    const limit = (value: { unreadVisitLimit?: unknown } | undefined) =>
      Model.normalizeVisitLimit(value?.unreadVisitLimit);
    if (limit(changes[SETTINGS_KEY].newValue) < limit(changes[SETTINGS_KEY].oldValue)) compactHistory();
  });

  function compactHistory() {
    writeQueue = writeQueue
      .catch(() => {})
      .then(async () => {
        const settings = await readSettings();
        await store.trimVisits(Model.normalizeVisitLimit(settings.unreadVisitLimit));
      })
      .catch(() => {});
  }
  (
    chrome.runtime as RTExtensionAPI['runtime'] & {
      onInstalled?: RTBrowserEvent<(details: { reason?: string }) => void>;
    }
  ).onInstalled?.addListener((details) => {
    if (details.reason === 'update') compactHistory();
  });

  globalThis.RTThreadVisitsBroker = Object.freeze({ handle });
})();
