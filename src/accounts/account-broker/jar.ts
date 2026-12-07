import {
  type AccountJar,
  type BrokerSender,
  type BrokerTab,
  type BrokerWindow,
  type CookieStoreInfo,
  normalId,
  popupPage,
  privateId
} from './types';

// ---- Cookie store of the asking tab or window: {id (undefined = the normal default), private, windowId}. ----
export async function activeTab(excludeId?: number): Promise<BrokerTab | null> {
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
export async function jarOf(sender?: BrokerSender): Promise<AccountJar> {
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
      ((tabs || []) as BrokerTab[]).find((t) => t && t.active === true && !popupPage({ url: t.url })) || null;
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
export async function cookieStores(): Promise<CookieStoreInfo[]> {
  try {
    return (await chrome.cookies!.getAllCookieStores?.()) || [];
  } catch {
    return [];
  }
}
export async function jarForTab(tab: BrokerTab): Promise<AccountJar> {
  if (tab.incognito == null && !tab.cookieStoreId && Number.isInteger(tab.id)) {
    try {
      tab = { ...tab, ...(await chrome.tabs!.get?.(tab.id)) };
    } catch {}
  }
  const stores: CookieStoreInfo[] = !tab.cookieStoreId && tab.incognito !== false ? await cookieStores() : [];
  const store =
    (Number.isInteger(tab.id) ? stores.find((entry) => entry.tabIds?.includes(tab.id!)) : null) ||
    (tab.incognito === true ? stores.find((entry) => entry.incognito === true || privateId(entry.id)) : null);
  const id = tab.cookieStoreId || store?.id,
    priv = tab.incognito === true || store?.incognito === true || privateId(id);
  if (priv && (!id || normalId(id)))
    throw Error('Reddit’s private cookie store is unavailable in this window.');
  return { id, private: priv, windowId: tab.windowId };
}
export const scoped = <T extends object>(
  jar: AccountJar | undefined,
  details: T
): T & { storeId?: string } => (jar?.id == null ? details : { ...details, storeId: jar.id });
