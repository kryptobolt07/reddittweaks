/* Account switcher (docs/account-switcher-spec.md). Each saved Reddit account keeps a snapshot of its five session
   cookies here in the worker; pages and the popup only ever receive names, avatars and states. By the user's explicit
   choice this stores Reddit sessions on this device (recorded as an exception in AGENTS.md).
   Private (incognito) windows have their own cookie store: everything acts on the store of the tab or window that asked,
   and accounts first saved in a private window live in session storage only (gone when the browser closes). */
interface AccountJar {
  id?: string;
  private: boolean;
  windowId?: number;
}
interface AccountCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: string;
  hostOnly: boolean;
  session: boolean;
  expirationDate?: number;
}
interface SavedAccount {
  owner: string;
  username: string;
  avatar: string;
  savedAt: number;
  expired: boolean;
  cookies: AccountCookie[];
}
interface AddingState {
  from: string;
  at: number;
  tab: number | null;
}
interface AccountsRecord {
  accounts: SavedAccount[];
  current: string;
  pending: string;
  pendingAt: number;
  anonymous: boolean;
  adding: AddingState | null;
}
interface AccountsState extends AccountsRecord {
  jar: AccountJar;
  shared: SavedAccount[];
}
interface BrokerSender {
  id?: string;
  url?: string;
  frameId?: number;
  tab?: {
    id?: number;
    url?: string;
    incognito?: boolean;
    cookieStoreId?: string;
    openerTabId?: number;
    windowId?: number;
    [key: string]: unknown;
  };
}
interface BrokerTab {
  id?: number;
  url?: string;
  active?: boolean;
  incognito?: boolean;
  cookieStoreId?: string;
  windowId?: number;
  lastAccessed?: number;
  discarded?: boolean;
}
interface BrokerMessage {
  scope?: string;
  action?: string;
  owner?: string;
  from?: string;
  username?: string;
  avatar?: string;
}
interface CookieStoreInfo {
  id: string;
  incognito?: boolean;
  tabIds?: number[];
}
interface StoreDetails {
  owner: string;
  username?: string;
  avatar?: string;
}
interface RawAccounts {
  accounts?: unknown;
  current?: unknown;
  pending?: unknown;
  pendingAt?: unknown;
  anonymous?: unknown;
  adding?: { from?: unknown; at?: unknown; tab?: unknown } | null;
}
type BrokerWindow = NonNullable<
  Awaited<ReturnType<NonNullable<NonNullable<RTExtensionAPI['windows']>['getLastFocused']>>>
>;
type AccountsReply = { ok: boolean } & Record<string, unknown>;

(() => {
  'use strict';
  if (globalThis.RTAccountBroker) return;
  const KEY = 'rt-accounts-v1',
    ADDING_TABS_KEY = 'rt-accounts-adding-tabs-v1',
    LOGIN = 'https://www.reddit.com/login/',
    MAX = 20;
  // Measured 2026-11-17: the signed-in session lives in these cookies; everything else is device or analytics state.
  const SESSION = ['reddit_session', 'token_v2', 'loid', 'csrf_token', 'session_tracker'];
  const ownerOK = (value: unknown): value is string => /^t2_[a-z0-9]{1,13}$/i.test((value as string) || ''),
    nameOK = (value: unknown): value is string => /^[\w-]{1,20}$/.test((value as string) || '');
  const avatarOf = (value: unknown): string => {
    const url = globalThis.RTPostModel?.avatarUrl?.(value) || '';
    return url.length <= 2048 ? url : '';
  };
  const redditPage = (sender: BrokerSender): boolean => {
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
  // The popup: a panel on desktop, a tab on phones (Firefox for Android, Kiwi). Its extension URL identifies it either way.
  const popupPage = (sender: BrokerSender): boolean => {
    try {
      const u = new URL(sender.url!),
        own = new URL(chrome.runtime.getURL('popup.html'));
      return u.origin === own.origin && u.pathname === own.pathname;
    } catch {
      return false;
    }
  };

  const privateId = (id: string | undefined): boolean => id === '1' || id === 'firefox-private';
  const normalId = (id: string | undefined): boolean => id === '0' || id === 'firefox-default';
  // ---- Cookie store of the asking tab or window: {id (undefined = the normal default), private, windowId}. ----
  async function activeTab(excludeId?: number): Promise<BrokerTab | null> {
    for (const query of [{ active: true, currentWindow: true }, { active: true }]) {
      try {
        const tabs = await chrome.tabs?.query?.(query);
        const hit = ((tabs || []) as BrokerTab[]).find(
          (t) => t && t.id !== excludeId && !popupPage({ url: t.url })
        );
        if (hit) return hit;
      } catch {}
    }
    if (!chrome.windows?.getLastFocused) {
      try {
        const all = (((await chrome.tabs?.query?.({})) || []) as BrokerTab[]).filter(
          (t) => t && t.id !== excludeId && !popupPage({ url: t.url }) && Number.isFinite(t.lastAccessed)
        );
        all.sort((a, b) => b.lastAccessed! - a.lastAccessed!);
        if (all[0]) return all[0];
      } catch {}
    }
    return null;
  }
  async function jarOf(sender?: BrokerSender): Promise<AccountJar> {
    // On phones the popup can be a tab of its own: act on the store of the tab it was opened from.
    if (sender?.tab && popupPage(sender)) {
      if (Number.isInteger(sender.tab.openerTabId)) {
        try {
          const opener = await chrome.tabs!.get(sender.tab.openerTabId);
          if (opener) return jarOf({ tab: opener });
        } catch {}
      }
      // Firefox for Android (no windows API) may open the popup as a non-private tab without openerTabId.
      if (!sender.tab.incognito && !privateId(sender.tab.cookieStoreId) && !chrome.windows?.getLastFocused) {
        const active = await activeTab(sender.tab.id);
        if (active) return jarForTab(active);
      }
    }
    if (sender?.tab) return jarForTab(sender.tab);
    // Desktop popup: query only the single active tab in the last focused window instead of populating every tab.
    let tab: BrokerTab | null = null;
    try {
      const tabs = await chrome.tabs?.query?.({ active: true, lastFocusedWindow: true });
      tab =
        ((tabs || []) as BrokerTab[]).find((t) => t && t.active === true && !popupPage({ url: t.url })) ||
        null;
    } catch {}
    if (tab) return jarForTab(tab);
    let win: BrokerWindow | null | undefined = null;
    try {
      win = await chrome.windows?.getLastFocused?.({ populate: false });
    } catch {}
    if (win?.tabs?.length) {
      tab = win.tabs.find((t) => t.active) || win.tabs[0];
      return jarForTab({
        ...tab,
        windowId: tab?.windowId ?? win.id,
        incognito: tab?.incognito ?? win.incognito
      });
    }
    if (!tab) tab = await activeTab();
    if (!tab && !win) return jarForTab({});
    return jarForTab({
      ...tab,
      windowId: tab?.windowId ?? win?.id,
      incognito: tab?.incognito ?? win?.incognito
    });
  }
  async function cookieStores(): Promise<CookieStoreInfo[]> {
    try {
      return (await chrome.cookies!.getAllCookieStores?.()) || [];
    } catch {
      return [];
    }
  }
  async function jarForTab(tab: BrokerTab): Promise<AccountJar> {
    if (tab.incognito == null && !tab.cookieStoreId && Number.isInteger(tab.id)) {
      try {
        tab = { ...tab, ...(await chrome.tabs!.get?.(tab.id)) };
      } catch {}
    }
    const stores: CookieStoreInfo[] =
      !tab.cookieStoreId && tab.incognito !== false ? await cookieStores() : [];
    const store =
      (Number.isInteger(tab.id) ? stores.find((entry) => entry.tabIds?.includes(tab.id!)) : null) ||
      (tab.incognito === true
        ? stores.find((entry) => entry.incognito === true || privateId(entry.id))
        : null);
    const id = tab.cookieStoreId || store?.id,
      priv = tab.incognito === true || store?.incognito === true || privateId(id);
    if (priv && (!id || normalId(id)))
      throw Error('Reddit’s private cookie store is unavailable in this window.');
    return { id, private: priv, windowId: tab.windowId };
  }
  const scoped = <T extends object>(jar: AccountJar | undefined, details: T): T & { storeId?: string } =>
    jar?.id == null ? details : { ...details, storeId: jar.id };

  // ---- Active sign-in tab index: prevents tabs.onRemoved from scanning session/local storage on unrelated tab closes. ----
  let addingTabs: Map<number, AccountJar> | null = null;
  let addingTabsLoading: Promise<Map<number, AccountJar>> | null = null;
  function persistAddingTabs(): Promise<unknown> | undefined {
    if (!chrome.storage?.session) return;
    if (!addingTabs || !addingTabs.size) {
      return Promise.resolve(chrome.storage.session.remove?.(ADDING_TABS_KEY)).catch(() => {});
    }
    const payload = Object.fromEntries(
      [...addingTabs].map(([id, jar]: [number, AccountJar]) => [
        String(id),
        { id: jar.id ?? null, private: Boolean(jar.private) }
      ])
    );
    return Promise.resolve(chrome.storage.session.set?.({ [ADDING_TABS_KEY]: payload })).catch(() => {});
  }
  async function ensureAddingTabs(): Promise<Map<number, AccountJar>> {
    if (addingTabs) return addingTabs;
    if (!addingTabsLoading) {
      addingTabsLoading = (async () => {
        const map = new Map<number, AccountJar>();
        if (chrome.storage?.session?.get) {
          try {
            const saved = (await chrome.storage.session.get(ADDING_TABS_KEY))?.[ADDING_TABS_KEY];
            if (saved && typeof saved === 'object') {
              for (const [k, jar] of Object.entries(saved) as [string, Partial<AccountJar> | null][]) {
                const tabId = Number(k);
                if (Number.isInteger(tabId) && jar && typeof jar === 'object')
                  map.set(tabId, { id: jar.id ?? undefined, private: jar.private === true });
              }
            }
          } catch {}
        } else {
          try {
            const local = (await chrome.storage.local.get(KEY))?.[KEY];
            if (Number.isInteger(local?.adding?.tab))
              map.set(local.adding.tab, { id: undefined, private: false });
          } catch {}
        }
        if (!addingTabs) addingTabs = map;
        return addingTabs!;
      })().finally(() => {
        addingTabsLoading = null;
      });
    }
    return addingTabsLoading!;
  }
  async function trackAdding(jar: AccountJar | undefined, tabId: number | null | undefined) {
    await ensureAddingTabs();
    let changed = false;
    const jarKey = jar?.private ? jar.id || '' : '';
    for (const [id, entry] of addingTabs!) {
      const entryKey = entry.private ? entry.id || '' : '';
      if (entryKey === jarKey && id !== tabId) {
        addingTabs!.delete(id);
        changed = true;
      }
    }
    if (Number.isInteger(tabId)) {
      const cur = addingTabs!.get(tabId!);
      if (!cur || cur.private !== Boolean(jar?.private) || cur.id !== jar?.id) {
        addingTabs!.set(tabId!, { id: jar?.id, private: Boolean(jar?.private) });
        changed = true;
      }
    }
    if (changed) await persistAddingTabs();
  }

  // ---- State: one record for normal windows (local storage), one per private cookie store (session storage). ----
  const privateMemory = new Map<string, AccountsRecord>();
  const privateKey = (jar: AccountJar) => KEY + ':' + jar.id;
  async function readPrivate(jar: AccountJar): Promise<RawAccounts | undefined> {
    const key = privateKey(jar);
    if (privateMemory.has(key)) return structuredClone(privateMemory.get(key));
    try {
      return (await chrome.storage.session?.get(key))?.[key];
    } catch {}
  }
  const SWITCH_SETTLE_MS = 8000;
  const clean = (value: RawAccounts | null | undefined): AccountsRecord & Partial<AccountsState> => ({
    accounts: Array.isArray(value?.accounts) ? value.accounts.filter((a) => ownerOK(a?.owner)) : [],
    current: ownerOK(value?.current) ? value.current : '',
    pending: ownerOK(value?.pending) ? value.pending : '',
    pendingAt: Number(value?.pendingAt) || 0,
    anonymous: value?.anonymous === true,
    adding: ownerOK(value?.adding?.from)
      ? {
          from: value.adding.from,
          at: Number(value.adding.at) || 0,
          tab: Number.isInteger(value.adding.tab) ? (value.adding.tab as number) : null
        }
      : null
  });
  async function state(jar: AccountJar | undefined): Promise<AccountsState> {
    const s = clean(jar?.private ? await readPrivate(jar) : (await chrome.storage.local.get(KEY))?.[KEY]);
    s.jar = jar;
    // A private window can also switch to accounts saved in normal windows (read-only there: never overwritten).
    s.shared = jar?.private ? clean((await chrome.storage.local.get(KEY))?.[KEY]).accounts! : [];
    return s as AccountsState;
  }
  async function save(s: AccountsState) {
    const { jar, shared, ...value } = s;
    await trackAdding(jar, value.adding?.tab ?? null);
    if (!jar?.private) return chrome.storage.local.set({ [KEY]: value });
    const key = privateKey(jar);
    if (chrome.storage.session)
      try {
        await chrome.storage.session.set({ [key]: value });
        privateMemory.delete(key);
        return;
      } catch {}
    privateMemory.set(key, structuredClone(value));
  }
  const known = (s: AccountsState, owner: string | undefined): SavedAccount | undefined =>
    s.accounts.find((a) => a.owner === owner) || s.shared.find((a) => a.owner === owner);

  async function snapshot(jar: AccountJar | undefined): Promise<AccountCookie[]> {
    const all = await chrome.cookies!.getAll(scoped(jar, { domain: 'reddit.com' }));
    return (all as AccountCookie[])
      .filter((c) => SESSION.includes(c.name))
      .map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path || '/',
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite,
        hostOnly: c.hostOnly,
        session: c.session,
        expirationDate: c.expirationDate
      }));
  }
  function cookiesEqual(a: unknown, b: unknown): boolean {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    const keyOf = (c: AccountCookie) => c.name + '\0' + (c.domain || '') + '\0' + (c.path || '/');
    const map = new Map(a.map((c) => [keyOf(c), c]));
    if (map.size !== b.length) return false;
    for (const c of b) {
      const prev = map.get(keyOf(c));
      if (
        !prev ||
        prev.value !== c.value ||
        prev.secure !== c.secure ||
        prev.httpOnly !== c.httpOnly ||
        prev.sameSite !== c.sameSite ||
        prev.hostOnly !== c.hostOnly ||
        prev.session !== c.session ||
        prev.expirationDate !== c.expirationDate
      )
        return false;
    }
    return true;
  }
  const cookieUrl = (c: { domain?: string; path?: string }) =>
    'https://' + String(c.domain || 'reddit.com').replace(/^\./, '') + (c.path || '/');
  // Signing out locally removes only the sign-in cookies: Reddit's sign-in form needs the device's csrf_token and loid.
  const AUTH = ['reddit_session', 'token_v2'];
  async function clearSession(jar: AccountJar | undefined, names: string[] = SESSION) {
    for (const c of await chrome.cookies!.getAll(scoped(jar, { domain: 'reddit.com' })))
      if (names.includes(c.name))
        await chrome.cookies!.remove(scoped(jar, { url: cookieUrl(c), name: c.name }));
  }
  async function apply(jar: AccountJar | undefined, cookies: AccountCookie[]) {
    await clearSession(jar);
    for (const c of cookies) {
      const details: Record<string, unknown> = {
        url: cookieUrl(c),
        name: c.name,
        value: c.value,
        path: c.path || '/',
        secure: c.secure !== false,
        httpOnly: Boolean(c.httpOnly)
      };
      if (['lax', 'strict', 'no_restriction'].includes(c.sameSite)) details.sameSite = c.sameSite;
      if (!c.hostOnly) details.domain = c.domain;
      if (!c.session && Number.isFinite(c.expirationDate)) details.expirationDate = c.expirationDate;
      await chrome.cookies!.set(scoped(jar, details));
    }
  }
  async function signedIn(jar: AccountJar | undefined): Promise<boolean> {
    if (typeof chrome.cookies?.get === 'function') {
      try {
        return Boolean(
          await chrome.cookies!.get(scoped(jar, { url: 'https://www.reddit.com/', name: 'reddit_session' }))
        );
      } catch {}
    }
    return (await snapshot(jar)).some((c) => c.name === 'reddit_session');
  }
  // Saving (or refreshing) the account this cookie store is signed into now.
  async function store(
    s: AccountsState,
    { owner, username, avatar }: StoreDetails
  ): Promise<{ saved: boolean; changed: boolean }> {
    const cookies = await snapshot(s.jar);
    if (!cookies.some((c) => c.name === 'reddit_session')) return { saved: false, changed: false };
    const now = Date.now(),
      existing = s.accounts.find((a) => a.owner === owner),
      shared = s.shared.find((a) => a.owner === owner);
    if (existing) {
      const nextName = nameOK(username) ? username : existing.username;
      const nextAvatar = avatar ? avatarOf(avatar) || existing.avatar : existing.avatar;
      if (
        existing.expired === false &&
        existing.username === nextName &&
        existing.avatar === nextAvatar &&
        cookiesEqual(existing.cookies, cookies)
      ) {
        return { saved: true, changed: false };
      }
      existing.cookies = cookies;
      existing.savedAt = now;
      existing.expired = false;
      existing.username = nextName;
      existing.avatar = nextAvatar;
      return { saved: true, changed: true };
    }
    const name = nameOK(username) ? username : shared?.username;
    if (!nameOK(name)) return { saved: false, changed: false };
    s.accounts.push({
      owner,
      username: name,
      avatar: avatarOf(avatar) || shared?.avatar || '',
      savedAt: now,
      expired: false,
      cookies
    });
    if (s.accounts.length > MAX) s.accounts.shift();
    return { saved: true, changed: true };
  }
  // A signed-in session the switcher has not saved would be lost by clearing or replacing cookies.
  async function unsavedSession(s: AccountsState, owner: string | undefined): Promise<boolean> {
    return (await signedIn(s.jar)) && !(ownerOK(owner) && known(s, owner));
  }
  const UNSAVED =
    'Reddit hasn’t reported the account you’re signed in to yet. Reload a Reddit tab, then try again.';
  // Ask one Reddit tab first when detecting on popup open to avoid bursting every Reddit tab simultaneously.
  async function askToReport(jar: AccountJar | undefined, { one = false } = {}) {
    const tabs = await redditTabs(jar);
    if (!tabs.length) return;
    if (!one) {
      for (const tab of tabs)
        chrome.tabs!.sendMessage?.(tab.id, { scope: 'rt-accounts', action: 'report' })?.catch?.(() => {});
      return;
    }
    const ordered = [...tabs].sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)));
    for (const tab of ordered) {
      try {
        await chrome.tabs!.sendMessage?.(tab.id, { scope: 'rt-accounts', action: 'report' });
        return;
      } catch {}
    }
  }
  const unsaved = (jar: AccountJar | undefined) => {
    askToReport(jar).catch(() => {});
    return { ok: false, error: UNSAVED, unsaved: true };
  };
  const view = (s: AccountsState, current: string) => {
    const own = s.accounts.map((a) => ({
        ...a,
        private: Boolean(s.jar?.private) && !s.shared.some((b) => b.owner === a.owner)
      })),
      rest = s.shared
        .filter((a) => !s.accounts.some((b) => b.owner === a.owner))
        .map((a) => ({ ...a, private: false }));
    return [...own, ...rest].map((a) => ({
      owner: a.owner,
      username: a.username,
      avatar: a.avatar || '',
      savedAt: a.savedAt,
      expired: a.expired === true,
      current: a.owner === current,
      private: a.private
    }));
  };
  // Reddit's sign-in and sign-up pages: a signed-out report from these means sign-in is still in progress.
  const authPage = (url: string | undefined): boolean => {
    try {
      return /^\/(login|register|account|password|verification|onboarding)(\/|$)/i.test(
        new URL(url!).pathname
      );
    } catch {
      return false;
    }
  };
  // Reddit tabs that share the asking cookie store (a private window's tabs never reload for a normal window's switch).
  async function redditTabs(jar: AccountJar | undefined): Promise<BrokerTab[]> {
    const tabs: BrokerTab[] = (
      (await chrome.tabs!.query({ url: ['https://*.reddit.com/*', 'https://reddit.com/*'] })) as BrokerTab[]
    ).filter((t) => Number.isInteger(t.id));
    if (tabs.some((t) => typeof t.cookieStoreId === 'string'))
      return tabs.filter((t) => t.cookieStoreId === (jar?.id ?? 'firefox-default'));
    if (jar?.private) {
      const store = (await cookieStores()).find((entry) => entry.id === jar.id);
      return tabs.filter((t) => store?.tabIds?.includes(t.id!));
    }
    return tabs.filter((t) => !t.incognito);
  }
  const reloadAll = async (jar: AccountJar | undefined) => {
    for (const tab of await redditTabs(jar)) chrome.tabs!.reload(tab.id).catch?.(() => {});
  };
  // Add account did not end in a sign-in: put the account you came from back, and show it in every Reddit tab.
  async function restore(s: AccountsState): Promise<boolean> {
    const from = known(s, s.adding?.from);
    s.adding = null;
    if (!from) {
      await save(s);
      return false;
    }
    await apply(s.jar, from.cookies);
    s.current = from.owner;
    s.pending = '';
    await save(s);
    await reloadAll(s.jar);
    return true;
  }

  async function handle(message: BrokerMessage, sender: BrokerSender): Promise<AccountsReply> {
    if (sender?.id !== chrome.runtime.id || !(redditPage(sender) || popupPage(sender)))
      throw Error('Accounts can only be managed from Reddit or this extension.');
    const jar = await jarOf(sender),
      s = await state(jar),
      owner = String(message.owner || '').toLowerCase();
    if (message.action === 'list') {
      const signedOut = !(await signedIn(jar)) || (redditPage(sender) && !ownerOK(owner));
      const current = signedOut || s.anonymous ? '' : redditPage(sender) ? owner : s.current;
      const detecting = Boolean(
        popupPage(sender) && !signedOut && !s.anonymous && !(ownerOK(current) && known(s, current))
      );
      if (detecting) askToReport(jar, { one: true }).catch(() => {});
      return {
        ok: true,
        accounts: view(s, current),
        current,
        signedOut,
        anonymous: s.anonymous,
        private: Boolean(jar.private),
        ...(detecting ? { detecting: true } : {})
      };
    }
    if (message.action === 'remember') {
      // A page reports who is signed in now. A switch that did not land on its target means that session expired.
      const prevCurrent = s.current,
        prevPending = s.pending,
        prevAnonymous = s.anonymous,
        prevAdding = s.adding;
      let dirty = false;
      let now = ownerOK(owner) ? owner : '';
      if (s.anonymous && now) {
        if (await signedIn(jar)) {
          s.anonymous = false;
          dirty = true;
        } else now = '';
      }
      // Right after a switch, a tab that loaded before it can still report the old account while the jar already holds
      // the new one: saving then would file the new session under the old account. Such reports wait out the reloads.
      if (now && s.pending && s.pending !== now && Date.now() - s.pendingAt < SWITCH_SETTLE_MS)
        return { ok: true, save: false, current: s.current, anonymous: s.anonymous };
      if (s.pending && s.pending !== now) {
        const target = s.accounts.find((a) => a.owner === s.pending);
        if (target && target.expired !== true) {
          target.expired = true;
          dirty = true;
        }
      }
      s.pending = '';
      const fromSignIn =
        s.adding &&
        (s.adding.tab == null || sender.tab?.id === s.adding.tab || Date.now() - s.adding.at > 600000);
      if (fromSignIn && !now && !authPage(sender.url) && redditPage(sender))
        return { ok: true, restored: await restore(s) };
      s.current = now;
      const storeResult =
        now && known(s, now)
          ? await store(s, { owner: now, username: message.username, avatar: message.avatar })
          : { saved: false, changed: false };
      if (storeResult.changed) dirty = true;
      if (now) s.adding = null;
      if (
        s.current !== prevCurrent ||
        s.pending !== prevPending ||
        s.anonymous !== prevAnonymous ||
        Boolean(s.adding) !== Boolean(prevAdding)
      )
        dirty = true;
      // Skip no-op disk rewrites when session cookies and state flags are unchanged.
      if (dirty) await save(s);
      return {
        ok: true,
        save: Boolean(now) && !storeResult.saved,
        current: s.current,
        anonymous: s.anonymous
      };
    }
    if (message.action === 'save-current') {
      if (!redditPage(sender) || !ownerOK(owner)) throw Error('Open Reddit signed in to save this account.');
      if (!(await store(s, { owner, username: message.username, avatar: message.avatar })).saved)
        throw Error('Reddit’s session was not found.');
      s.current = owner;
      s.anonymous = false;
      await save(s);
      return { ok: true, accounts: view(s, owner), current: owner, anonymous: false };
    }
    if (message.action === 'save-permanent') {
      if (!jar.private) throw Error('This account is already saved permanently.');
      if (!ownerOK(owner)) throw Error('Unknown account.');
      const account = s.accounts.find((a) => a.owner === owner);
      if (!account) throw Error('That account is not saved in this private window.');
      if (s.current === owner) await store(s, { owner });
      const latest = s.accounts.find((a) => a.owner === owner) || account;
      if (!latest?.cookies?.some((c) => c.name === 'reddit_session'))
        throw Error('Reddit’s session was not found.');
      const normal = await state({ id: undefined, private: false });
      const existing = normal.accounts.find((a) => a.owner === owner);
      const record = {
        owner: latest.owner,
        username: latest.username,
        avatar: latest.avatar || '',
        savedAt: Date.now(),
        expired: false,
        cookies: structuredClone(latest.cookies)
      };
      if (existing) Object.assign(existing, record);
      else {
        normal.accounts.push(record);
        if (normal.accounts.length > MAX) normal.accounts.shift();
      }
      await save(normal);
      s.shared = normal.accounts;
      return { ok: true, accounts: view(s, s.current), current: s.current };
    }
    if (message.action === 'update-avatar') {
      const avatar = avatarOf(message.avatar);
      if (!redditPage(sender) || s.anonymous || s.current !== owner || !avatar || !known(s, owner))
        return { ok: false };
      const account = s.accounts.find((a) => a.owner === owner);
      if (account && account.avatar !== avatar) {
        account.avatar = avatar;
        await save(s);
      }
      return { ok: true };
    }
    if (message.action === 'remove') {
      if (!ownerOK(owner)) throw Error('Unknown account.');
      s.accounts = s.accounts.filter((a) => a.owner !== owner);
      await save(s);
      // From a private window, an account saved in normal windows is forgotten there too.
      if (jar.private) {
        const normal = await state({ id: undefined, private: false });
        normal.accounts = normal.accounts.filter((a) => a.owner !== owner);
        await save(normal);
        s.shared = normal.accounts;
      }
      return { ok: true, accounts: view(s, s.current) };
    }
    if (message.action === 'anonymous') {
      if (!(await signedIn(jar))) return { ok: true, current: '', signedOut: true, anonymous: s.anonymous };
      const from = String(message.from || s.current || '').toLowerCase();
      if (ownerOK(from) && redditPage(sender))
        await store(s, { owner: from, username: message.username, avatar: message.avatar });
      if (await unsavedSession(s, from)) return unsaved(jar);
      const before = await snapshot(jar);
      try {
        await clearSession(jar, AUTH);
        s.current = '';
        s.pending = '';
        s.adding = null;
        s.anonymous = true;
        await save(s);
      } catch (error) {
        try {
          await apply(jar, before);
        } catch {}
        throw error;
      }
      await reloadAll(jar);
      return { ok: true, current: '', anonymous: true };
    }
    if (message.action === 'switch') {
      const target = known(s, owner);
      if (!target) throw Error('That account is not saved.');
      if (target.expired) return { ok: false, expired: true, error: 'Sign in to this account again.' };
      const from = String(message.from || s.current || '').toLowerCase();
      if (from !== owner && (await unsavedSession(s, from))) return unsaved(jar);
      if (ownerOK(from) && from !== owner && s.accounts.some((a) => a.owner === from))
        await store(s, { owner: from });
      await apply(jar, target.cookies);
      s.pending = owner;
      s.pendingAt = Date.now();
      s.current = owner;
      s.anonymous = false;
      s.adding = null;
      await save(s);
      await reloadAll(jar);
      return { ok: true };
    }
    if (message.action === 'add') {
      const active = await signedIn(jar),
        here = active ? (ownerOK(owner) && redditPage(sender) ? owner : s.current) : '';
      if (here && ownerOK(owner) && redditPage(sender))
        await store(s, { owner, username: message.username, avatar: message.avatar });
      else if (here && s.accounts.some((a) => a.owner === here)) await store(s, { owner: here });
      if (active && (await unsavedSession(s, here))) return unsaved(jar);
      const from = s.anonymous ? '' : here;
      if (active) await clearSession(jar, AUTH);
      s.current = '';
      s.pending = '';
      // Other tabs are not reloaded: simultaneous reloads raced the sign-in page for fresh cookies.
      const tab = redditPage(sender)
        ? await chrome.tabs!.update(sender.tab!.id, { url: LOGIN })
        : await chrome.tabs!.create(
            Number.isInteger(jar.windowId) ? { url: LOGIN, windowId: jar.windowId } : { url: LOGIN }
          );
      s.adding =
        ownerOK(from) && known(s, from)
          ? { from, at: Date.now(), tab: Number.isInteger(tab?.id) ? tab.id : null }
          : null;
      await save(s);
      return { ok: true };
    }
    throw Error('Unknown account action.');
  }
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work);
    queue = next.catch(() => {});
    return next;
  };
  const onMessage = (
    message: BrokerMessage | undefined,
    sender: BrokerSender,
    respond: (value: unknown) => void
  ) => {
    if (message?.scope !== 'rt-accounts') return;
    serial(() => handle(message, sender)).then(respond, (error) =>
      respond({ ok: false, error: error.message || 'Accounts are unavailable.' })
    );
    return true;
  };
  if (globalThis.RTBackground) globalThis.RTBackground.register('rt-accounts', onMessage);
  else chrome.runtime.onMessage.addListener(onMessage);
  // Content scripts in an existing tab lose messaging when the extension is
  // replaced. Reconnect only the account menu, without navigating the document.
  (
    chrome.runtime as typeof chrome.runtime & {
      onInstalled?: RTBrowserEvent<(details: { reason: string }) => unknown>;
    }
  ).onInstalled?.addListener(async ({ reason }) => {
    if (!['install', 'update'].includes(reason) || !chrome.scripting?.executeScript) return;
    const url = [
      'https://reddit.com/*',
      'https://www.reddit.com/*',
      'https://new.reddit.com/*',
      'https://sh.reddit.com/*'
    ];
    const tabs: BrokerTab[] = await chrome.tabs!.query({ url }).catch(() => []);
    await Promise.allSettled(
      tabs
        .filter((tab) => Number.isInteger(tab.id) && !tab.discarded)
        .map(async (tab) => {
          const target = { tabId: tab.id };
          const [frame] = await chrome.scripting!.executeScript({
            target,
            func: () => {
              if (globalThis.RTAccountSwitcher) return false;
              globalThis.__rtAccountSwitcherReconnect = true;
              return true;
            }
          });
          if (frame?.result)
            await chrome.scripting!.executeScript({
              target: frame.documentId ? { tabId: tab.id, documentIds: [frame.documentId] } : target,
              files: ['bundles/account-refresh.js']
            });
        })
    );
  });
  // Closing the sign-in tab while still signed out also ends Add account (normal windows and each private store).
  chrome.tabs?.onRemoved?.addListener((tabId: number) => {
    if (addingTabs !== null && !addingTabs.has(tabId)) return;
    return (async () => {
      try {
        const map = await ensureAddingTabs();
        const jar = map.get(tabId);
        if (!jar) return;
        await serial(async () => {
          const currentJar = addingTabs?.get(tabId);
          if (!currentJar) return;
          addingTabs!.delete(tabId);
          persistAddingTabs();
          const s = await state(currentJar);
          if (!s.adding || s.adding.tab !== tabId) return;
          if (await signedIn(currentJar)) return;
          await restore(s);
        });
      } catch {}
    })();
  });
  globalThis.RTAccountBroker = Object.freeze({ handle, SESSION });
})();
