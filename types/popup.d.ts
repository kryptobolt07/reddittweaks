/* Ambient types for the account broker (worker) and the popup page. */

// Provisional: chrome.windows is only read by src/accounts/account-broker.ts; the coordinator may merge it into extension.d.ts.
interface RTExtensionAPI {
  windows?: {
    getLastFocused?(options?: { populate?: boolean }): Promise<{ id?: number; incognito?: boolean; tabs?: Array<{
        id?: number;
        url?: string;
        active?: boolean;
        incognito?: boolean;
        cookieStoreId?: string;
        windowId?: number;
        lastAccessed?: number;
        discarded?: boolean;
      }> }>;
  };
}

declare var RTAccountBroker: Readonly<{
  handle(message: Record<string, unknown>, sender: Record<string, unknown>): Promise<Record<string, unknown>>;
  SESSION: string[];
}> | undefined;

// Assigned by src/popup/popup.ts and src/popup/popup-mutes.ts.
declare var RTPopupCloseMenus: ((except?: string) => void) | undefined;
declare var RTPopupMutes:
  | Readonly<{
      open(): Promise<void> | null | undefined;
      reload(): Promise<boolean | undefined>;
      closeMenus(): void;
    }>
  | undefined;
