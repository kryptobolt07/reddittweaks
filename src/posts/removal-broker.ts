import type {
  FollowUpItem,
  RemovalAccountKey,
  RemovalObservation,
  RemovalStoredChange,
  RemovalStoredView,
  RemovedPageCursor,
  RemovedSnapshot
} from './removal-store-types';

interface RemovalBrokerMessage {
  scope?: string;
  action: string;
  owner?: string;
  tabId?: number;
  username?: string;
  purpose?: string;
  items?: RemovedSnapshot[] | FollowUpItem[];
  records?: RemovalObservation[];
  after?: RemovedPageCursor | null;
  historyAt?: number;
  params?: string;
  fullnames?: string[];
  removed?: boolean;
  leaseId?: string;
  requests?: number;
  refused?: boolean;
  success?: boolean;
  shownSubs?: string[];
  done?: string[];
  end?: boolean | null;
  skipAnchor?: string;
  kind?: 'own-window' | 'visitor-window' | 'fragment';
  fullname?: string;
  template?: string;
}

type InjectedResult =
  | { error: string }
  | { proof: RTNativePublicItemProof }
  | RTNativePublicListing
  | RTNativeRemovalListing;

interface RemovalBrowserApi extends RTExtensionAPI {
  action?: { setBadgeText?(details: { tabId: number; text: string }): Promise<void> };
  tabs?: {
    sendMessage(
      tabId: number,
      message: { scope: string; action: 'context' | 'cleared'; owner?: string },
      options: { frameId: number }
    ): Promise<RemovalAccountKey>;
    query(filter: { url: string[] }): Promise<{ id?: number }[]>;
    create(options: { url: string }): Promise<unknown>;
    onRemoved?: RTBrowserEvent<(id: number) => void>;
  };
  permissions?: { onAdded?: RTBrowserEvent<(permissions: { permissions?: string[] }) => void> };
  notifications?: {
    create(
      id: string,
      options: { type: string; iconUrl: string; title: string; message: string; priority: number }
    ): Promise<string>;
    clear(id: string): Promise<boolean>;
    onClicked?: RTBrowserEvent<(id: string) => void>;
  };
  scripting?: {
    executeScript(options: {
      target: { tabId: number; frameIds: number[] };
      world: string;
      args: unknown[];
      func: (...args: never[]) => Promise<InjectedResult>;
    }): Promise<{ result?: InjectedResult & { error?: string } }[]>;
  };
}

declare global {
  var RTRemovalBroker:
    | {
        verify(
          sender: RTMessageSender | undefined,
          username?: string
        ): Promise<RemovalAccountKey | null>;
        notificationText(changes: RemovalStoredChange[]): string;
      }
    | undefined;
}

/* Own-removal worker broker (docs/own-removal-detection-spec.md §35). Account identity is rechecked in the sending
   Reddit tab; the store keeps metadata only. It grants one run at a time per account (the lease), keeps the request
   budget and backoff, records results and changes, and shows the toolbar count and the optional notifications. */
(() => {
  'use strict';
  if (globalThis.RTRemovalBroker) return;
  const R = globalThis.RTRemovalModel!,
    store = globalThis.RTRemovalStore!.create({ storage: chrome.storage.local }),
    bindings = new Map<number, RemovalAccountKey>(); // tabId -> {owner,username}; dropped with the tab
  let cachedSettings: Partial<RTSettings> | null = null;
  const settings = async (): Promise<Partial<RTSettings>> =>
    globalThis.RTWorkerSettings?.get() ||
    (cachedSettings ||=
      (await chrome.storage.local.get(globalThis.RTRuntime.SETTINGS_STORAGE_KEY))?.[
        globalThis.RTRuntime.SETTINGS_STORAGE_KEY
      ] || {});
  const purposeSetting: Record<string, string> = {
    open: 'removalCheckOnOpen',
    item: 'removalCheckBrowsing',
    scroll: 'removalCheckOnScroll',
    'follow-up': 'removalFollowUps'
  };
  function allowed(cfg: Partial<RTSettings>, purpose?: string | null) {
    if (purpose === 'manual') return true;
    if (purpose === 'recent')
      return R.checkEnabled(cfg, 'removalCheckRecent') || R.checkEnabled(cfg, 'removalCheckOlder');
    return Object.hasOwn(purposeSetting, purpose!) && R.checkEnabled(cfg, purposeSetting[purpose!]);
  }
  const reddit = (sender: RTMessageSender) => {
    try {
      const u = new URL(sender.url!);
      return (
        sender.id === chrome.runtime.id &&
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
  const badgeText = new Map<number, string>();
  const badge = async (tabId: number, text: string) => {
    if (badgeText.get(tabId) === text) return;
    await (chrome as RemovalBrowserApi).action?.setBadgeText?.({ tabId, text });
    if (bindings.has(tabId)) badgeText.set(tabId, text);
    else badgeText.delete(tabId);
  };
  async function context(tabId: number) {
    const me = await (chrome as RemovalBrowserApi)
      .tabs!.sendMessage(tabId, { scope: 'rt-removal', action: 'context' }, { frameId: 0 })
      .catch(() => null);
    if (!/^t2_[a-z0-9]{1,13}$/i.test(me?.owner || '') || !/^[\w-]{1,20}$/.test(me?.username || '')) {
      const previous = bindings.get(tabId);
      bindings.delete(tabId);
      if (previous) await store.release({ ...previous, tabId });
      await badge(tabId, '');
      throw Error('Open a signed-in Reddit tab to view your removal checks.');
    }
    const previous = bindings.get(tabId);
    if (previous?.owner !== me!.owner) {
      if (previous) await store.release({ ...previous, tabId });
      await badge(tabId, '');
    }
    bindings.set(tabId, { owner: me!.owner, username: me!.username });
    return me!;
  }
  async function verify(sender: RTMessageSender | undefined, username?: string) {
    if (!reddit(sender as RTMessageSender)) return null;
    const me = await context(sender!.tab!.id!);
    return me.username.toLowerCase() === username?.toLowerCase() ? me : null;
  }
  async function update(owner: string, value: Pick<RemovalStoredView, 'unread'>) {
    const cfg = await settings(),
      text =
        cfg.ownRemoval === true && cfg.removalNotifications === true && value.unread
          ? String(Math.min(99, value.unread))
          : '';
    await Promise.all(
      [...bindings]
        .filter(([tabId, known]) => known.owner === owner && badgeText.get(tabId) !== text)
        .map(async ([tabId]) => {
          try {
            if ((await context(tabId)).owner === owner) await badge(tabId, text);
          } catch {}
        })
    );
  }
  /* One notification per run, summarising what changed: "Your comment in r/X was removed by moderators (likely)" or
    "3 removals". Clicking it opens Removed on your profile. Never for the seeding run or for individual scroll checks while you look
    at Removed. */
  const phrase: Record<string, string> = {
    'removed-admin': 'removed by Reddit',
    'removed-filter': 'removed by Reddit’s filters',
    'removed-auto': 'removed automatically',
    'removed-mod': 'removed by moderators',
    'removed-unknown': 'removed (moderators or automatic)'
  };
  function notificationText(changes: RemovalStoredChange[]) {
    if (changes.length === 1) {
      const c = changes[0],
        what = (c.kind === 'post' ? 'post' : 'comment') + (c.sub ? ' in r/' + c.sub : '');
      if (c.type === 'removed')
        return (
          'Your ' +
          what +
          ' was ' +
          (phrase[c.state] || 'removed') +
          (c.confidence === 'likely' && c.state !== 'removed-unknown' ? ' (likely)' : '')
        );
      return (
        'Your ' + what + ' was ' + (c.type === 'approved' ? 'approved: others can see it again' : c.type)
      );
    }
    const counts: Record<string, number> = {};
    for (const c of changes) counts[c.type] = (counts[c.type] || 0) + 1;
    const name: Record<string, string[]> = {
      removed: ['removal', 'removals'],
      approved: ['approval', 'approvals'],
      locked: ['lock', 'locks'],
      unlocked: ['unlock', 'unlocks']
    };
    return Object.entries(counts)
      .map(([type, n]) => n + ' ' + name[type][n === 1 ? 0 : 1])
      .join(', ');
  }
  async function notify(
    me: RemovalAccountKey,
    fresh: RemovalStoredChange[] | undefined,
    cfg: Partial<RTSettings>
  ) {
    if (
      !fresh?.length ||
      cfg.ownRemoval !== true ||
      cfg.removalNotify !== true ||
      typeof (chrome as RemovalBrowserApi).notifications?.create !== 'function'
    )
      return false;
    fresh = fresh.filter((change) => change.type === 'removed' || change.type === 'approved');
    if (!fresh.length) return false;
    const id = 'rt-removal:' + me.username + ':' + Date.now().toString(36);
    try {
      await (chrome as RemovalBrowserApi).notifications!.create(id, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/128.png'),
        title: 'Reddit Tweaks',
        message: notificationText(fresh),
        priority: 0
      });
      return true;
    } catch {
      return false;
    }
  }
  function openNotification(id: string) {
    const name = /^rt-removal:([\w-]{1,20}):[a-z0-9]+$/.exec(id)?.[1];
    if (!name) return;
    (chrome as RemovalBrowserApi).notifications?.clear(id);
    (chrome as RemovalBrowserApi).tabs!.create({
      url: 'https://www.reddit.com/user/' + encodeURIComponent(name) + '/hidden/?rt_view=removed'
    });
  }
  const listenForNotifications = () => {
    const clicked = (chrome as RemovalBrowserApi).notifications?.onClicked;
    if (clicked && !clicked.hasListener?.(openNotification)) clicked.addListener(openNotification);
  };
  listenForNotifications();
  (chrome as RemovalBrowserApi).permissions?.onAdded?.addListener((permissions) => {
    if (permissions.permissions?.includes('notifications')) listenForNotifications();
  });
  async function recordAndTell(
    me: RemovalAccountKey,
    records?: RemovalObservation[],
    { view = false, browser = !view }: { view?: boolean; browser?: boolean } = {}
  ) {
    const cfg = await settings(),
      value = await store.record({
        ...me,
        records: records!,
        includeItems: false,
        notify: !view && cfg.removalNotifications === true,
        queueFollowUps: R.checkEnabled(cfg, 'removalFollowUps')
      });
    await update(me.owner.toLowerCase(), value);
    if (browser && !value.bootstrap) await notify(me, value.fresh, cfg);
    return value;
  }
  // Only this worker path accepts a stored cursor or stored fragment. Page events can request native items
  // the bridge has observed, but cannot vouch for an arbitrary fullname with a caller-supplied boolean.
  async function readStored(message: RemovalBrokerMessage, sender: RTMessageSender, me: RemovalAccountKey) {
    const tabId = sender.tab!.id!,
      ticket = { ...me, tabId, leaseId: message.leaseId };
    const kind = message.kind,
      fullname = message.fullname;
    if (
      !['own-window', 'visitor-window', 'fragment'].includes(kind!) ||
      typeof fullname !== 'string' ||
      !/^t[13]_[a-z0-9]{1,32}$/.test(fullname)
    )
      throw Error('Invalid stored removal request.');
    const purpose = await store.activePurpose(ticket),
      cfg = await settings();
    if (
      !allowed(cfg, purpose) ||
      (kind !== 'fragment' && (purpose !== 'recent' || !R.checkEnabled(cfg, 'removalCheckOlder')))
    )
      throw Error('This removal check is no longer active.');
    const { items } = await store.lookup(me.owner, me.username, { fullnames: [fullname] }),
      known = items[fullname];
    // A follow-up may precede the first completed check. The bounded queue contains observations of our own fresh items.
    const queued =
      kind === 'fragment' &&
      !known &&
      (await store.budget(me.owner, me.username)).queue.some((item) => item.fullname === fullname);
    if (
      (!known && !queued) ||
      known?.state === 'deleted' ||
      (kind === 'fragment' && known && R.uncheckable(known))
    )
      throw Error('This item was not found in your own check history.');
    const options = {
      target: { tabId, frameIds: [0] },
      world: 'MAIN',
      args: [
        me,
        kind,
        fullname,
        typeof message.template === 'string' ? message.template.slice(0, 4096) : '',
        message.leaseId
      ],
      func: async (
        me: RemovalAccountKey,
        kind: string,
        fullname: string,
        template: string,
        leaseId?: string
      ): Promise<InjectedResult> => {
        const native = globalThis.RTNativeRemoval,
          path = location.href;
        const current = () => {
          const user = native?.identity(document);
          return (
            document.visibilityState !== 'hidden' &&
            location.href === path &&
            user?.owner === me.owner &&
            user!.username.toLowerCase() === me.username.toLowerCase()
          );
        };
        if (!current()) return { error: 'The signed-in account or page changed.' };
        const controller = new AbortController();
        const stop = () => controller.abort(),
          timer = setTimeout(stop, 20000),
          cancel = (event: Event) => {
            if ((event as CustomEvent<string>).detail === leaseId) stop();
          };
        document.addEventListener('rt-removal-stored-cancel', cancel);
        addEventListener('pagehide', stop, { once: true });
        document.addEventListener('visibilitychange', stop, { once: true });
        try {
          const continuation = '/svc/shreddit/profiles/profile_overview-more-posts/new/';
          let url;
          if (kind === 'fragment') {
            url = new URL(
              '/svc/shreddit/' + (fullname.startsWith('t1_') ? 'comment/' : 'partial-feed-post/') + fullname,
              location.origin
            );
            url.searchParams.set('isProfile', 'true');
          } else {
            url = new URL(template || continuation, location.origin);
            if (
              url.origin !== location.origin ||
              url.pathname !== continuation ||
              url.username ||
              url.password ||
              (template && url.searchParams.get('name')?.toLowerCase() !== me.username.toLowerCase())
            )
              throw Error('Invalid native profile continuation.');
            url.searchParams.set('name', me.username);
            url.searchParams.set('after', btoa(fullname).replace(/=+$/, ''));
            if (!template) url.searchParams.set('sort', 'new');
          }
          let html;
          if (kind === 'own-window') {
            const response = await fetch(url.href, {
              method: 'GET',
              credentials: 'include',
              cache: 'no-store',
              redirect: 'error',
              headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' },
              signal: controller.signal
            });
            if (!response.ok)
              throw Error('Reddit could not load your native profile (HTTP ' + response.status + ').');
            const reader = response.body?.getReader();
            if (!reader) throw Error('Reddit returned an empty profile window.');
            const decoder = new TextDecoder();
            let bytes = 0;
            html = '';
            try {
              for (;;) {
                const chunk = await reader.read();
                if (chunk.done) break;
                bytes += chunk.value.length;
                if (bytes > 6000000) {
                  await reader.cancel();
                  throw Error('Reddit returned an oversized profile window.');
                }
                html += decoder.decode(chunk.value, { stream: true });
              }
              html += decoder.decode();
            } finally {
              reader.releaseLock();
            }
          } else {
            if (!globalThis.RTPublicBrowser) throw Error('Reddit blocked logged-out checks (HTTP 403).');
            html = await RTPublicBrowser.read(url.href, {
              signal: controller.signal,
              refresh: kind === 'fragment'
            });
          }
          if (!current() || controller.signal.aborted) throw Error('The signed-in account or page changed.');
          const doc = new DOMParser().parseFromString(html, 'text/html');
          if (kind === 'fragment')
            return {
              proof: native!.publicItem(doc, { ...me, fullname, expectsBody: fullname.startsWith('t1_') })
            };
          if (kind === 'visitor-window') return native!.publicListing(doc, me, { continuation: true });
          return native!.listing(doc, me, 'overview', { continuation: true });
        } catch (error) {
          return { error: (error as Error).message || 'Reddit removal check failed.' };
        } finally {
          clearTimeout(timer);
          document.removeEventListener('rt-removal-stored-cancel', cancel);
          removeEventListener('pagehide', stop);
          document.removeEventListener('visibilitychange', stop);
        }
      }
    };
    const [injected] = await (chrome as RemovalBrowserApi).scripting!.executeScript(options);
    if (injected?.result?.error) throw Error(injected.result.error);
    if (!injected?.result) throw Error('Reddit removal check did not finish.');
    return { ok: true, ...injected.result };
  }
  async function handle(message: RemovalBrokerMessage, sender: RTMessageSender) {
    if (sender.id !== chrome.runtime.id) throw Error('Invalid extension sender.');
    // The popup is a panel on desktop and a tab on phones; its extension URL identifies it either way.
    const popup = (() => {
      try {
        const u = new URL(sender.url!),
          own = new URL(chrome.runtime.getURL('popup.html'));
        return u.origin === own.origin && u.pathname === own.pathname;
      } catch {
        return false;
      }
    })();
    // The Data tab lists every account with checks; clearing one there needs no open tab of that account.
    if (['stats', 'clear-account'].includes(message.action)) {
      if (!popup) throw Error('Open Reddit Tweaks to manage removal history.');
      if (message.action === 'stats') return { ok: true, accounts: await store.accounts() };
      if (!/^t2_[a-z0-9]{1,13}$/i.test(message.owner || '')) throw Error('Invalid account.');
      const owner = message.owner!.toLowerCase();
      await store.clear(owner);
      for (const tab of await (chrome as RemovalBrowserApi)
        .tabs!.query({ url: ['https://reddit.com/*', 'https://*.reddit.com/*'] })
        .catch(() => []))
        if (Number.isInteger(tab.id))
          await (chrome as RemovalBrowserApi)
            .tabs!.sendMessage(tab.id!, { scope: 'rt-removal', action: 'cleared', owner }, { frameId: 0 })
            .catch(() => {});
      await update(owner, { unread: 0 });
      return { ok: true, cleared: true };
    }
    if (['identity', 'summary', 'seen', 'clear'].includes(message.action)) {
      if (!popup || !Number.isInteger(message.tabId))
        throw Error('Open Reddit Tweaks to manage removal history.');
      const me = await context(message.tabId!);
      if (message.action === 'identity')
        return { ok: true, value: { owner: me!.owner, username: me!.username } };
      if (message.action !== 'summary' && message.owner !== me.owner)
        throw Error('The signed-in account changed. Reopen Reddit Tweaks.');
      let value;
      if (message.action === 'clear') {
        await store.clear(me.owner);
        value = await store.read(me.owner, me.username);
        for (const [id, bound] of bindings)
          if (bound.owner === me.owner)
            await (chrome as RemovalBrowserApi)
              .tabs!.sendMessage(
                id,
                { scope: 'rt-removal', action: 'cleared', owner: me.owner },
                { frameId: 0 }
              )
              .catch(() => {});
      } else
        value =
          message.action === 'seen'
            ? await store.seen(me.owner, me.username)
            : await store.read(me.owner, me.username);
      await update(me.owner, value);
      if ((await context(message.tabId!)).owner !== me.owner)
        throw Error('The signed-in account changed. Reopen Reddit Tweaks.');
      return { ok: true, value };
    }
    if (!reddit(sender)) throw Error('Monitoring requires a top-level Reddit page.');
    const tabId = sender.tab!.id!;
    if (message.action === 'reset') {
      const bound = bindings.get(tabId);
      if (bound) await store.release({ ...bound, tabId }).catch(() => {});
      bindings.delete(tabId);
      await badge(tabId, '');
      return { ok: true };
    }
    const me = await verify(sender, message.username);
    if (!me || me.owner !== message.owner) throw Error('The signed-in account changed.');
    const cfg = await settings();
    // The Removed view works whether or not automatic checks are on: it is opened on purpose.
    if (message.action === 'proofs-load')
      return { ok: true, proofs: await store.readProofs(me.owner, me.username) };
    if (message.action === 'list-load') return { ok: true, ...(await store.readList(me.owner, me.username)) };
    if (message.action === 'list-page')
      return {
        ok: true,
        ...(await store.readPage(me.owner, me.username, {
          after: message.after,
          includeArchive: cfg.archiveDiscovery,
          params: typeof message.params === 'string' ? message.params.slice(0, 2048) : ''
        }))
      };
    if (message.action === 'list-save') {
      await store.saveList({
        ...me,
        items: message.items as RemovedSnapshot[],
        historyAt: message.historyAt
      });
      return { ok: true };
    }
    // Opening Removed on your profile is where you review removals, so it acknowledges new changes and clears the toolbar count.
    if (message.action === 'list-seen') {
      await update(me.owner, await store.seen(me.owner, me.username, { includeItems: false }));
      return { ok: true };
    }
    if (message.action === 'lookup') {
      const value = await store.lookup(me.owner, me.username, {
        fullnames: Array.isArray(message.fullnames) ? message.fullnames : null,
        removed: message.removed === true
      });
      return { ok: true, ...value };
    }
    if (message.action === 'release') {
      await store.release({ ...me, tabId, leaseId: message.leaseId });
      return { ok: true };
    }
    if (message.action === 'walk-record') {
      const value = await recordAndTell(me, message.records, { view: true });
      return { ok: true, unread: value.unread };
    }
    if (message.action === 'stored-read') return readStored(message, sender, me);
    if (message.action === 'lease') {
      const purpose = message.purpose;
      if (!allowed(cfg, purpose)) return { ok: true, granted: false, reason: 'off' };
      const checkRecent = purpose === 'open' || R.checkEnabled(cfg, 'removalCheckRecent');
      const checkOlder = purpose === 'recent' && R.checkEnabled(cfg, 'removalCheckOlder');
      const queueFollowUps = purpose !== 'open' && R.checkEnabled(cfg, 'removalFollowUps');
      return {
        ok: true,
        ...(await store.lease({ ...me, tabId, purpose, checkRecent, checkOlder, queueFollowUps }))
      };
    }
    if (message.action === 'report') {
      const ticket = { ...me, tabId, leaseId: message.leaseId };
      const purpose = await store.activePurpose(ticket);
      if (!purpose) return { ok: false, error: 'This removal check is no longer active.' };
      const enabled = allowed(cfg, purpose),
        view = ['open', 'scroll', 'manual'].includes(purpose);
      let value = null,
        budget;
      try {
        if (enabled && Array.isArray(message.records) && message.records.length)
          value = await recordAndTell(me, message.records, { view, browser: !view || purpose === 'open' });
      } finally {
        const completed = enabled && (value || !message.records?.length);
        budget = await store.report({
          ...ticket,
          requests: message.requests,
          refused: message.refused === true,
          success: message.success !== false,
          shownSubs: enabled ? message.shownSubs : [],
          done: completed && R.checkEnabled(cfg, 'removalFollowUps') ? message.done : [],
          end: completed ? message.end : null,
          skipAnchor: enabled ? message.skipAnchor : ''
        });
      }
      return {
        ok: budget.ok && enabled,
        backoffUntil: budget.backoffUntil,
        changes: value?.fresh?.length || 0,
        nextFollowUp: budget.nextFollowUp
      };
    }
    if (message.action === 'enqueue') {
      if (!R.checkEnabled(cfg, 'removalFollowUps')) return { ok: true, queued: 0, nextFollowUp: 0 };
      return { ok: true, ...(await store.enqueue({ ...me, items: message.items as FollowUpItem[] })) };
    }
    if (message.action === 'record') {
      if (!R.checkEnabled(cfg, 'removalCheckBrowsing')) throw Error('Removal checks while browsing are off.');
      const value = await recordAndTell(me, message.records),
        schedule = await store.budget(me.owner, me.username);
      return {
        ok: true,
        value: { unread: value.unread, changes: value.fresh?.length || 0 },
        nextFollowUp: schedule.queue[0]?.at || 0
      };
    }
    throw Error('Unknown monitoring action.');
  }
  const onMessage = (
    message: RemovalBrokerMessage | null | undefined,
    sender: RTMessageSender,
    respond: (result: unknown) => void
  ) => {
    if (message?.scope !== 'rt-removal' || ['context', 'cleared'].includes(message.action)) return;
    handle(message, sender).then(respond, (error) =>
      respond({ ok: false, error: (error as Error).message || 'Removal history is unavailable.' })
    );
    return true;
  };
  if (globalThis.RTBackground) globalThis.RTBackground.register('rt-removal', onMessage);
  else chrome.runtime.onMessage.addListener(onMessage);
  chrome.storage.onChanged?.addListener(async (changes, area) => {
    if (area !== 'local' || !changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY]) return;
    const cfg = (cachedSettings = changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY].newValue || {});
    if (cfg.ownRemoval === true && cfg.removalNotifications === true) return;
    for (const tab of await (chrome as RemovalBrowserApi).tabs!.query({
      url: [
        'https://reddit.com/*',
        'https://www.reddit.com/*',
        'https://new.reddit.com/*',
        'https://sh.reddit.com/*'
      ]
    }))
      if (Number.isInteger(tab.id)) await badge(tab.id!, '');
  });
  // A closed tab frees the account's lease at once instead of after its 2 minutes.
  (chrome as RemovalBrowserApi).tabs?.onRemoved?.addListener((id) => {
    const bound = bindings.get(id);
    bindings.delete(id);
    badgeText.delete(id);
    if (bound) store.release({ ...bound, tabId: id }).catch(() => {});
  });
  globalThis.RTRemovalBroker = Object.freeze({ verify, notificationText });
})();
