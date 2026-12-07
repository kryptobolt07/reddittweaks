/* Account switcher in Reddit's own account menu (docs/account-switcher-spec.md). The desktop dropdown
   (#user-drawer-content) and the phone bottom sheet (#hui-user-drawer-bottom-sheet) share one structure: ul sections
   whose first row is View Profile (faceplate-tracker > li > a[href="/user/<you>/"]), measured live 2026-11-17; signed
   out, the first row is Log In. One "Switch accounts" row goes right after that first row, built by cloning it.
   Selecting it shows, in the same menu, a panel: Back, saved accounts, Anonymous browsing and Add account (phones: an Accounts sheet instead).
   Session cookies stay in the worker; this script only sees names, avatars and states. */
import { ICONS, profileRow } from './account-switcher/helpers';
import { Switcher } from './account-switcher/switcher';
import type { AccountResult, ReportMessage, SwitcherOptions } from './account-switcher/types';

declare global {
  var RTAccountSwitcher:
    | Readonly<{
        Switcher: new (options?: SwitcherOptions) => { destroy(): void; ready: Promise<void> };
        profileRow(menu: ParentNode): HTMLElement | null;
      }>
    | undefined;
  var __rtAccountSwitcherReconnect: boolean | undefined;
  var __rtAccountSwitcherTest: boolean | undefined;
  var content: Pick<Window, 'fetch'> | undefined;
}

(() => {
  'use strict';
  if (globalThis.RTAccountSwitcher || window.top !== window) return;
  // Reddit's Log Out icon (icon-name="logout", captured from its account menu 2026-11-18).
  ICONS.logout =
    'M13.701 1H6.298a3.299 3.299 0 00-3.299 3.299v8.402A3.299 3.299 0 006.298 16h.701v.858a2.26 2.26 0 002.255 2.259c.293 0 .594-.058.889-.184l5.487-2.347a2.257 2.257 0 001.369-2.075V4.299A3.298 3.298 0 0013.701 1ZM7 6.767V14.2h-.701A1.5 1.5 0 014.8 12.701V4.299A1.5 1.5 0 016.299 2.8h6.494L8.37 4.692A2.257 2.257 0 007 6.767Zm8.2 7.744a.457.457 0 01-.277.42l-5.487 2.347a.461.461 0 01-.181.039.46.46 0 01-.455-.459V6.767c0-.183.109-.348.277-.42L14.564 4a.461.461 0 01.181-.039.46.46 0 01.455.459v10.091ZM10.3 9.7h1.8v2.585h-1.8V9.7Z';

  globalThis.RTAccountSwitcher = Object.freeze({ Switcher, profileRow });
  if (globalThis.chrome?.runtime?.id && !globalThis.__rtAccountSwitcherTest) {
    const reconnected = globalThis.__rtAccountSwitcherReconnect === true;
    delete (globalThis as { __rtAccountSwitcherReconnect?: boolean }).__rtAccountSwitcherReconnect;
    if (reconnected) {
      document.dispatchEvent(new Event('rt-account-switcher-detach'));
      // Restore native sections when taking over from an older version that
      // did not listen for detachment.
      for (const panel of document.querySelectorAll('[data-rt-ui="accounts-panel"]'))
        panel.querySelector<HTMLElement>('[aria-label="Back to menu"]')?.click();
      for (const sheet of document.querySelectorAll('[data-rt-ui="feed-sheet"]'))
        if (sheet.querySelector('.rt-fsheet-title')?.textContent === 'Accounts')
          sheet.querySelector<HTMLElement>('.rt-fsheet-close')?.click();
      for (const row of document.querySelectorAll('[data-rt-ui="accounts"]')) row.remove();
    }
    const switcher = new Switcher({ reconnected });
    // The worker asks open Reddit tabs to report who is signed in when the popup finds a session it has not saved.
    const report = (
      message: ReportMessage,
      sender: RTMessageSender,
      respond: (response: AccountResult) => void
    ) => {
      if (message?.scope !== 'rt-accounts' || message.action !== 'report' || sender?.id !== chrome.runtime.id)
        return;
      switcher.remembered = false;
      switcher.remember().then(
        () => respond({ ok: true }),
        () => respond({ ok: false })
      );
      return true;
    };
    chrome.runtime.onMessage.addListener(report);
    document.addEventListener(
      'rt-account-switcher-detach',
      () => {
        switcher.destroy();
        try {
          chrome.runtime.onMessage.removeListener!(report);
        } catch {}
      },
      { once: true }
    );
  }
})();
