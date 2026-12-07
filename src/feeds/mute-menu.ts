/* "Mute “…”" in the browser's right-click menu for text selected on Reddit. The page adds the rule, shows Undo and Edit
   (content-mute.js). Where the browser has no such menu (Firefox for Android) the page offers the same beside the
   selection, so nothing here is required. */
(() => {
  'use strict';
  if (globalThis.RTMuteMenu) return;
  const ID = 'rt-mute-selection',
    KEY = globalThis.RTRuntime.SETTINGS_STORAGE_KEY;
  const PAGES = [
    'https://reddit.com/*',
    'https://www.reddit.com/*',
    'https://new.reddit.com/*',
    'https://sh.reddit.com/*'
  ];
  const menus = chrome.contextMenus;
  if (!menus?.create) return;

  const wanted = (settings: { contentMuting?: unknown; muteSelection?: unknown } | undefined) =>
    settings?.contentMuting === true && settings.muteSelection !== false;
  // One at a time: removing and creating are asynchronous, and creating an ID that is still there fails.
  let work = Promise.resolve(),
    shown: boolean | undefined;
  const sync = () =>
    (work = work
      .then(async () => {
        const on = wanted((await chrome.storage.local.get(KEY))?.[KEY]);
        if (on === shown) return;
        await new Promise<void>((resolve) =>
          menus.removeAll(() => {
            void chrome.runtime.lastError;
            resolve();
          })
        );
        // Not awaited: some browsers answer only with a callback, and lastError has to be read either way.
        if (on)
          menus.create(
            { id: ID, title: 'Mute “%s”', contexts: ['selection'], documentUrlPatterns: PAGES },
            () => {
              void chrome.runtime.lastError;
            }
          );
        shown = on;
      })
      .catch(() => {}));

  menus.onClicked.addListener(
    (info: { menuItemId?: unknown; selectionText?: unknown }, tab?: { id?: number }) => {
      if (info.menuItemId !== ID || !Number.isInteger(tab?.id) || typeof info.selectionText !== 'string')
        return;
      Promise.resolve(
        chrome.tabs!.sendMessage(
          tab!.id,
          { scope: 'rt-mutes-page', action: 'mute-selection', text: info.selectionText.slice(0, 1000) },
          { frameId: 0 }
        )
      ).catch(() => {});
    }
  );
  // The browser keeps the menu while the worker sleeps: it is checked when it can have changed.
  type RuntimeLifecycle = Record<
    'onInstalled' | 'onStartup',
    { addListener(callback: () => unknown): void } | undefined
  >;
  (chrome.runtime as unknown as RuntimeLifecycle).onInstalled?.addListener(sync);
  (chrome.runtime as unknown as RuntimeLifecycle).onStartup?.addListener(sync);
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes?.[KEY]) sync();
  });
  globalThis.RTMuteMenu = Object.freeze({ ID, sync });
})();
