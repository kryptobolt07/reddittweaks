/* Reddit reads. Authentication and private page HTML stay in Reddit's page world. */

import { installLayoutReadCache } from './page-bridge/layout-read-cache';
import { installVideoHold } from './page-bridge/video-hold';
import { installYoutubeControl } from './page-bridge/youtube-control';
import { installEmbedHold } from './page-bridge/embed-hold';
import { installMiniPlayer } from './page-bridge/mini-player';
import { installStreamQuality } from './page-bridge/stream-quality';
import {
  hiddenSearchScopes,
  installProfileSearchHeader,
  scopedHeaders,
  seedProfileNavigation,
  syncBlockedSearchHeader
} from './page-bridge/profile-search-header';
import {
  installFeedScheduling,
  installFilteredFeedKeeper,
  observedPlaceholders,
  queueRestore,
  scheduleFeedSync,
  skipObserved,
  smoothFeed,
  stopObservingFeed,
  updateFeedTargets
} from './page-bridge/feed-sync';
import { installRequestDispatch } from './page-bridge/request-dispatch';
import { env } from './page-bridge/env';

(() => {
  'use strict';
  if (window.top !== window || !globalThis.RTPostModel) return;
  installLayoutReadCache();

  env.M = RTPostModel;
  installVideoHold();

  // Each followed YouTube player reports when it starts playing, so the content script keeps one video playing; and
  // pauses when something else starts.
  env.playingEmbeds = new RTPostModel.WeakElementMap();
  installYoutubeControl();
  installEmbedHold();
  installMiniPlayer();
  installStreamQuality();

  env.profileNavObserver = new MutationObserver((records) => {
    if (!globalThis.document) return;
    if (env.observedFeed && !env.observedFeed.isConnected) stopObservingFeed();
    seedProfileNavigation(records);
    if (
      scopedHeaders.size ||
      hiddenSearchScopes.size ||
      document.documentElement?.hasAttribute('data-rt-profile-scope-pending') ||
      document.getElementById('shreddit-forbidden')?.hasAttribute('data-rt-archive-notice')
    )
      syncBlockedSearchHeader();
  });
  installProfileSearchHeader();

  env.feedObserver =
    typeof MutationObserver === 'function'
      ? new MutationObserver((records) => {
          updateFeedTargets(records);
          scheduleFeedSync();
        })
      : null;
  installFilteredFeedKeeper();

  env.restoreObserver =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          (entries) => {
            const near = entries
              .filter((entry) => entry.isIntersecting && observedPlaceholders.has(entry.target))
              .map((entry) => entry.target);
            if (near.length) queueRestore(near);
          },
          { rootMargin: '400% 0px 400% 0px' }
        )
      : null;

  env.skipObserver =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          (entries) => {
            const on = smoothFeed();
            for (const entry of entries) {
              const node = entry.target as HTMLElement,
                height = Math.round(entry.boundingClientRect?.height || 0);
              if (!skipObserved.has(node) || node.parentElement !== env.observedFeed) continue;
              if (!on || entry.isIntersecting) {
                if (node.hasAttribute('data-rt-skip')) {
                  node.removeAttribute('data-rt-skip');
                  node.style.removeProperty('contain-intrinsic-size');
                }
                continue;
              }
              if (height > 0 && !node.hasAttribute('data-rt-skip')) {
                node.style.containIntrinsicSize = 'auto ' + height + 'px';
                node.setAttribute('data-rt-skip', '');
              }
            }
          },
          { rootMargin: '200% 0px 200% 0px' }
        )
      : null;
  installFeedScheduling();

  env.removalQueue = Promise.resolve();
  installRequestDispatch();
})();
