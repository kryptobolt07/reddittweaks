import { scoped } from './jar';
import {
  type AccountCookie,
  type AccountJar,
  type AccountsRecord,
  type AccountsState,
  ADDING_TABS_KEY,
  KEY,
  type RawAccounts,
  type SavedAccount,
  SESSION,
  ownerOK
} from './types';

// Active sign-in tab index, shared with the entry's tabs.onRemoved listener.
export const env = {
  addingTabs: null as Map<number, AccountJar> | null,
  addingTabsLoading: null as Promise<Map<number, AccountJar>> | null
};
// ---- Active sign-in tab index: prevents tabs.onRemoved from scanning session/local storage on unrelated tab closes. ----
export function persistAddingTabs(): Promise<unknown> | undefined {
  if (!chrome.storage?.session) return;
  if (!env.addingTabs || !env.addingTabs.size) {
    return Promise.resolve(chrome.storage.session.remove?.(ADDING_TABS_KEY)).catch(() => {});
  }
  const payload = Object.fromEntries(
    [...env.addingTabs].map(([id, jar]: [number, AccountJar]) => [
      String(id),
      { id: jar.id ?? null, private: Boolean(jar.private) }
    ])
  );
  return Promise.resolve(chrome.storage.session.set?.({ [ADDING_TABS_KEY]: payload })).catch(() => {});
}
export async function ensureAddingTabs(): Promise<Map<number, AccountJar>> {
  if (env.addingTabs) return env.addingTabs;
  if (!env.addingTabsLoading) {
    env.addingTabsLoading = (async () => {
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
      if (!env.addingTabs) env.addingTabs = map;
      return env.addingTabs!;
    })().finally(() => {
      env.addingTabsLoading = null;
    });
  }
  return env.addingTabsLoading!;
}
export async function trackAdding(jar: AccountJar | undefined, tabId: number | null | undefined) {
  await ensureAddingTabs();
  let changed = false;
  const jarKey = jar?.private ? jar.id || '' : '';
  for (const [id, entry] of env.addingTabs!) {
    const entryKey = entry.private ? entry.id || '' : '';
    if (entryKey === jarKey && id !== tabId) {
      env.addingTabs!.delete(id);
      changed = true;
    }
  }
  if (Number.isInteger(tabId)) {
    const cur = env.addingTabs!.get(tabId!);
    if (!cur || cur.private !== Boolean(jar?.private) || cur.id !== jar?.id) {
      env.addingTabs!.set(tabId!, { id: jar?.id, private: Boolean(jar?.private) });
      changed = true;
    }
  }
  if (changed) await persistAddingTabs();
}

// ---- State: one record for normal windows (local storage), one per private cookie store (session storage). ----
export const privateMemory = new Map<string, AccountsRecord>();
export const privateKey = (jar: AccountJar) => KEY + ':' + jar.id;
export async function readPrivate(jar: AccountJar): Promise<RawAccounts | undefined> {
  const key = privateKey(jar);
  if (privateMemory.has(key)) return structuredClone(privateMemory.get(key));
  try {
    return (await chrome.storage.session?.get(key))?.[key];
  } catch {}
}
export const SWITCH_SETTLE_MS = 8000;
export const clean = (value: RawAccounts | null | undefined): AccountsRecord & Partial<AccountsState> => ({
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
export async function state(jar: AccountJar | undefined): Promise<AccountsState> {
  const s = clean(jar?.private ? await readPrivate(jar) : (await chrome.storage.local.get(KEY))?.[KEY]);
  s.jar = jar;
  // A private window can also switch to accounts saved in normal windows (read-only there: never overwritten).
  s.shared = jar?.private ? clean((await chrome.storage.local.get(KEY))?.[KEY]).accounts! : [];
  return s as AccountsState;
}
export async function save(s: AccountsState) {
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
export const known = (s: AccountsState, owner: string | undefined): SavedAccount | undefined =>
  s.accounts.find((a) => a.owner === owner) || s.shared.find((a) => a.owner === owner);

export async function snapshot(jar: AccountJar | undefined): Promise<AccountCookie[]> {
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
