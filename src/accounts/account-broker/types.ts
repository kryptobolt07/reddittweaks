export interface AccountJar {
  id?: string;
  private: boolean;
  windowId?: number;
}
export interface AccountCookie {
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
export interface SavedAccount {
  owner: string;
  username: string;
  avatar: string;
  savedAt: number;
  expired: boolean;
  cookies: AccountCookie[];
}
export interface AddingState {
  from: string;
  at: number;
  tab: number | null;
}
export interface AccountsRecord {
  accounts: SavedAccount[];
  current: string;
  pending: string;
  pendingAt: number;
  anonymous: boolean;
  adding: AddingState | null;
}
export interface AccountsState extends AccountsRecord {
  jar: AccountJar;
  shared: SavedAccount[];
}
export interface BrokerSender {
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
export interface BrokerTab {
  id?: number;
  url?: string;
  active?: boolean;
  incognito?: boolean;
  cookieStoreId?: string;
  windowId?: number;
  lastAccessed?: number;
  discarded?: boolean;
}
export interface BrokerMessage {
  scope?: string;
  action?: string;
  owner?: string;
  from?: string;
  username?: string;
  avatar?: string;
}
export interface CookieStoreInfo {
  id: string;
  incognito?: boolean;
  tabIds?: number[];
}
export interface StoreDetails {
  owner: string;
  username?: string;
  avatar?: string;
}
export interface RawAccounts {
  accounts?: unknown;
  current?: unknown;
  pending?: unknown;
  pendingAt?: unknown;
  anonymous?: unknown;
  adding?: { from?: unknown; at?: unknown; tab?: unknown } | null;
}
export type BrokerWindow = NonNullable<
  Awaited<ReturnType<NonNullable<NonNullable<RTExtensionAPI['windows']>['getLastFocused']>>>
>;
export type AccountsReply = { ok: boolean } & Record<string, unknown>;

export const KEY = 'rt-accounts-v1',
  ADDING_TABS_KEY = 'rt-accounts-adding-tabs-v1',
  LOGIN = 'https://www.reddit.com/login/',
  MAX = 20;
// Measured 2026-11-17: the signed-in session lives in these cookies; everything else is device or analytics state.
export const SESSION = ['reddit_session', 'token_v2', 'loid', 'csrf_token', 'session_tracker'];
export const ownerOK = (value: unknown): value is string =>
    /^t2_[a-z0-9]{1,13}$/i.test((value as string) || ''),
  nameOK = (value: unknown): value is string => /^[\w-]{1,20}$/.test((value as string) || '');
export const avatarOf = (value: unknown): string => {
  const url = globalThis.RTPostModel?.avatarUrl?.(value) || '';
  return url.length <= 2048 ? url : '';
};
export const redditPage = (sender: BrokerSender): boolean => {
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
export const popupPage = (sender: BrokerSender): boolean => {
  try {
    const u = new URL(sender.url!),
      own = new URL(chrome.runtime.getURL('popup.html'));
    return u.origin === own.origin && u.pathname === own.pathname;
  } catch {
    return false;
  }
};
export const privateId = (id: string | undefined): boolean => id === '1' || id === 'firefox-private';
export const normalId = (id: string | undefined): boolean => id === '0' || id === 'firefox-default';
