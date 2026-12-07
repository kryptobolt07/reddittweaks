/* Keeps the page's scrollbar in place on Reddit's pages whose content we swap (docs/profile-tab-transition-spec.md).
   Reddit always shows it (body overflow-y: scroll), but ad-block lists, Brave's included, override that with
   "body {overflow: auto !important}". A page that is short while it loads then loses its scrollbar, and Reddit's logo
   and columns sit half a scrollbar to the right until the content arrives. The stylesheet makes the page 1px taller
   than the window: unlike scrollbar-gutter, that leaves every width Reddit measures by as it is. */
declare var RTPageScrollbar: Readonly<{ sync(): boolean | undefined }> | undefined;

(() => {
  'use strict';
  if (window.top !== window || globalThis.RTPageScrollbar || !globalThis.RTCore) return;
  const ATTR = 'data-rt-page-scrollbar';
  // Feeds, posts, profiles and search. Chat, settings and sign-in pages lay themselves out to the window.
  const PAGES =
    /^\/(?:$|(?:r|u|user|search|best|hot|new|top|rising|controversial|popular|all|explore|news)(?:\/|$))/i;
  let wanted = true;
  const sync = () => document.documentElement?.toggleAttribute(ATTR, wanted && PAGES.test(location.pathname));
  // Off with every feature that replaces a page's content: then Reddit's page is left as the browser has it.
  const apply = (settings: Partial<RTSettings> | null) => {
    wanted =
      !settings ||
      settings.postDiscovery !== false ||
      settings.feedControls !== false ||
      settings.visualSearch === true;
    sync();
  };
  sync();
  RTCore.settings.subscribe(apply);
  RTCore.routes.subscribe(sync);
  globalThis.RTPageScrollbar = Object.freeze({ sync });
})();
