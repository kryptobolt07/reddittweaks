/* Viewed-posts History messages (docs/viewed-history-spec.md). Only this extension's top-level Reddit pages may record
   or load, and only for the account signed in to that tab (verified by the removal broker's native check). */
(() => {
  'use strict';
  if (globalThis.RTViewedBroker) return;
  const store = globalThis.RTViewedStore!.create({ indexedDB: globalThis.indexedDB }),
    key = globalThis.RTRuntime.SETTINGS_STORAGE_KEY;
  const reddit = (sender: RTMessageSender) => {
    try {
      const u = new URL(sender.url!);
      return (
        (sender.frameId == null || sender.frameId === 0) &&
        Number.isInteger(sender.tab?.id) &&
        u.protocol === 'https:' &&
        !u.port &&
        ['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(u.hostname)
      );
    } catch {
      return false;
    }
  };
  const popup = (sender: RTMessageSender | undefined) =>
    (sender?.frameId ?? 0) === 0 &&
    sender?.url?.split(/[?#]/, 1)[0] === chrome.runtime.getURL?.('popup.html');
  interface ViewedRules {
    limit: number;
    nsfw: boolean;
    tab: boolean;
    recent: boolean;
  }
  const rulesOf = async (): Promise<ViewedRules> => {
    const settings = await (globalThis.RTWorkerSettings?.get() ||
      chrome.storage.local.get(key).then((saved) => globalThis.RTPostModel.normalizeSettings(saved?.[key])));
    return settings.postDiscovery
      ? {
          limit: settings.historyLimit,
          nsfw: settings.historyNsfw,
          tab: settings.historyNsfwTab,
          recent: settings.historyNsfw && settings.historyNsfwRecent
        }
      : { limit: 20, nsfw: false, tab: false, recent: false };
  };
  // Reddit's 20 keeps nothing but NSFW posts, and those only while they are asked for; a longer History leaves them out otherwise.
  const kept = (item: RTViewedRaw | undefined, { limit, nsfw }: ViewedRules) =>
    item?.over18 === true ? nsfw : limit !== 20;
  // NSFW posts are kept once, and shown where they are chosen to be.
  const listed = (item: RTViewedRaw | undefined, rules: ViewedRules) =>
    kept(item, rules) && (item?.over18 !== true || rules.tab);
  // Recent Posts needs the order other posts were opened in. At Reddit's 20 those aren't kept, so only their IDs and
  // times are, in session storage: gone when the browser closes.
  const openedKey = (owner: string) => 'rt-recent-opened-v1:' + owner.toLowerCase(),
    clearedKey = (owner: string) => 'rt-recent-cleared-v1:' + owner.toLowerCase(),
    sinceKey = 'rt-recent-since-v1';
  let sessionQueue: Promise<unknown> = Promise.resolve();
  const session = <T>(run: () => Promise<T>): Promise<T> =>
    (sessionQueue = sessionQueue.catch(() => {}).then(run)) as Promise<T>;
  const readSession = async (name: string) => {
    try {
      return (await chrome.storage.session?.get(name))?.[name];
    } catch {}
  };
  const writeSession = async (name: string, value: unknown) => {
    try {
      await chrome.storage.session?.set({ [name]: value });
    } catch {}
  };
  async function sessionStart() {
    let since = await readSession(sinceKey);
    if (!since) {
      since = Date.now();
      await writeSession(sinceKey, since);
    }
    return since;
  }
  const noteOpened = (owner: string, id: string) =>
    session(async () => {
      await sessionStart();
      const opened = { ...(await readSession(openedKey(owner))) };
      delete opened[id];
      opened[id] = Date.now();
      await writeSession(openedKey(owner), Object.fromEntries(Object.entries(opened).slice(-40)));
    });
  const forget = async (owner?: string) => {
    const local = Object.keys((await chrome.storage.local.get(null)) || {}).filter((name) =>
      owner ? name === clearedKey(owner) : name.startsWith('rt-recent-cleared-v1:')
    );
    if (local.length) await chrome.storage.local.remove(local);
    await session(async () => {
      try {
        const names = owner
          ? [openedKey(owner)]
          : Object.keys((await chrome.storage.session?.get(null)) || {}).filter((name) =>
              name.startsWith('rt-recent-opened-v1:')
            );
        if (names.length) await chrome.storage.session!.remove(names);
      } catch {}
    });
  };
  async function handle(
    message: RTViewedMessage,
    sender: RTMessageSender | undefined
  ): Promise<RTViewedReply> {
    if (sender?.id !== chrome.runtime.id) throw Error('Invalid extension sender.');
    if (['stats', 'clear'].includes(message.action!)) {
      if (!popup(sender)) throw Error('Open the popup to manage History.');
      if (message.action === 'stats') return { ok: true, accounts: await store.counts() };
      if (message.owner !== undefined && !/^t2_[a-z0-9]{1,13}$/i.test(message.owner))
        throw Error('Invalid account.');
      await store.clear({ owner: message.owner });
      await forget(message.owner);
      return { ok: true, cleared: true };
    }
    if (!['record', 'seed', 'load', 'page', 'recent', 'recent-cleared'].includes(message.action!))
      throw Error('Unknown History action.');
    // Recording comes from a top-level Reddit page, keyed by the logged-in account ID the page carries (post pages have no
    // username). Reading the list needs the account verified in that tab, as Removed does.
    if (['recent', 'recent-cleared'].includes(message.action!)) {
      if (!reddit(sender!) || !/^t2_[a-z0-9]{1,13}$/i.test(message.owner || ''))
        throw Error('Recent Posts is only available on Reddit.');
      const rules = await rulesOf(),
        owner = message.owner!.toLowerCase();
      if (!rules.recent) return { ok: true, items: [] };
      if (message.action === 'recent-cleared') {
        await chrome.storage.local.set({ [clearedKey(owner)]: Date.now() });
        return { ok: true };
      }
      const ids = Array.isArray(message.ids)
        ? [...new Set(message.ids.filter((id) => /^t3_[a-z0-9]{1,10}$/.test(id)))].slice(0, 30)
        : [];
      const after = Number((await chrome.storage.local.get(clearedKey(owner)))?.[clearedKey(owner)]) || 0,
        since = await session(sessionStart),
        found = await store.recent({
          owner,
          ids,
          count: Math.max(1, Math.min(10, Math.floor(message.count as number) || 5)),
          after
        });
      return {
        ok: true,
        items: found.items,
        opened: { ...found.opened, ...(await readSession(openedKey(owner))) },
        since
      };
    }
    if (message.action === 'record') {
      if (!reddit(sender!) || !/^t2_[a-z0-9]{1,13}$/i.test(message.owner || ''))
        throw Error('History can only be recorded from Reddit.');
      const rules = await rulesOf();
      if (rules.recent) await session(sessionStart);
      if (
        rules.recent &&
        message.item?.over18 !== true &&
        /^t3_[a-z0-9]{1,10}$/.test(message.item?.fullname || '') &&
        rules.limit === 20
      ) {
        await noteOpened(message.owner!, message.item!.fullname!);
        return { ok: true, recorded: true };
      }
      if (!kept(message.item, rules)) return { ok: true, recorded: false };
      return {
        ok: true,
        recorded: await store.record({ owner: message.owner!, item: message.item, limit: rules.limit })
      };
    }
    const me = await globalThis.RTRemovalBroker?.verify(sender, message.username);
    if (!me || me.owner !== message.owner) throw Error('The signed-in account changed.');
    const rules = await rulesOf(),
      { limit } = rules;
    if (limit === 20 && (!rules.nsfw || !rules.tab || message.action === 'seed'))
      return message.action === 'seed' ? { ok: true, recorded: false } : { ok: true, items: [], limit };
    if (message.action === 'seed') {
      if (!Array.isArray(message.items) || message.items.length > 100) throw Error('Invalid recent History.');
      return {
        ok: true,
        recorded: Boolean(
          await store.seed({
            owner: me.owner,
            items: message.items.filter((item) => kept(item, rules)),
            limit
          })
        )
      };
    }
    if (message.action === 'page') {
      const nativeIds = Array.isArray(message.nativeIds)
        ? [...new Set(message.nativeIds.slice(0, 100).filter((id) => /^t3_[a-z0-9]{1,10}$/.test(id)))]
        : [];
      const remaining = limit === 20 ? 20 : limit > 0 ? Math.max(0, limit - nativeIds.length) : 0;
      if (limit > 0 && !remaining) return { ok: true, items: [], opened: {}, next: null, limit };
      const filters = globalThis.RTFeedFilters!,
        match = filters.predicate(
          filters.parse(typeof message.params === 'string' ? message.params.slice(0, 2048) : '')
        );
      return {
        ok: true,
        ...(await store.loadPage({
          owner: me.owner,
          before: message.before,
          nativeIds,
          limit: remaining,
          match,
          listed: (item) => listed(item, rules)
        })),
        limit
      };
    }
    return {
      ok: true,
      items: (await store.load({ owner: me.owner, limit })).filter((item) => listed(item, rules)),
      limit
    };
  }
  const onMessage = (
    message: RTViewedMessage | undefined,
    sender: RTMessageSender,
    respond: (value: unknown) => void
  ) => {
    if (message?.scope !== 'rt-viewed') return;
    handle(message, sender).then(respond, (error: { message?: string }) =>
      respond({ ok: false, error: error.message || 'History is unavailable.' })
    );
    return true;
  };
  if (globalThis.RTBackground) globalThis.RTBackground.register('rt-viewed', onMessage);
  else chrome.runtime.onMessage.addListener(onMessage);
  // Reddit's 20 means nothing is kept (but NSFW posts, if chosen): recorded views are deleted. A lower limit trims the
  // stored views, and turning NSFW posts off deletes those.
  chrome.storage.onChanged?.addListener(async (changes, area) => {
    if (area !== 'local' || !changes[key]) return;
    const normalize = globalThis.RTPostModel.normalizeSettings;
    const old = normalize(changes[key].oldValue),
      next = normalize(changes[key].newValue),
      before = old.historyLimit,
      limit = next.historyLimit;
    // Not shown there any more: what was kept only for that goes.
    if (old.historyNsfw && old.historyNsfwRecent && !(next.historyNsfw && next.historyNsfwRecent))
      forget().catch(() => {});
    if (limit === before && old.historyNsfw === next.historyNsfw) return;
    try {
      if (limit === 20 && !next.historyNsfw) {
        await store.clear();
        return;
      }
      if (old.historyNsfw && !next.historyNsfw) await store.clear({ over18: true });
      if (limit === 20 && before !== 20) await store.clear({ over18: false });
      if (limit > 0 && (before === 0 || limit < before)) await store.trimAll(limit);
    } catch {}
  });
  globalThis.RTViewedBroker = Object.freeze({ handle });
})();
