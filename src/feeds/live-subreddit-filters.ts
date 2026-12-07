/* Keep native community feeds and search results in charge of loading and rendering. */
import { route } from './feed-routes';
import { searchUrl, withFlair } from './feed-url-filters';
import { Controller } from './live-filters/controller';
import { env } from './live-filters/env';
import type { LiveGlobals, SettingsMessage } from './live-filters/types';

(() => {
  'use strict';
  if (window.top !== window || globalThis.RTLiveSubredditFilters) return;
  env.filters = globalThis.RTFeedFilters!;
  env.sheet = globalThis.RTFeedSheet!;
  if (!env.filters || !env.sheet) return;

  globalThis.RTLiveSubredditFilters = Object.freeze({ Controller, route, searchUrl, withFlair });
  if (globalThis.chrome?.runtime?.id) {
    const controller = new Controller({ enabled: false, waitingForSettings: true });
    globalThis.RTLiveSubredditFiltersDebug = controller;
    // Popup: Sort & filter on feeds (docs/feed-controls-ux-plan.md, 9). Off keeps Reddit's own sort and View.
    const update = (settings: Partial<RTSettings> | null | undefined) => {
      controller.setEnabled(settings?.feedControls !== false);
      controller.setArchiveEnabled(settings?.postDiscovery !== false && settings?.archiveDiscovery === true);
    };
    let receivedChange = false;
    const failed = () => {
      if (!receivedChange) {
        controller.setEnabled(false);
        controller.setArchiveEnabled(false);
      }
    };
    try {
      Promise.resolve(
        (globalThis as LiveGlobals).RTProfileNoticeGuard?.settings ||
          chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' })
      ).then((result) => {
        if (receivedChange) return;
        if (result?.ok) update(result.settings);
        else failed();
      }, failed);
    } catch {
      failed();
    }
    chrome.runtime.onMessage.addListener((message: SettingsMessage | null | undefined) => {
      if (message?.scope === 'rt-posts' && message.action === 'settings-changed') {
        receivedChange = true;
        update(message.settings);
      }
    });
  }
})();
