/* Visual Search UI (infini.wtf) — Visual tab beside Media, header image upload/paste trigger,
   post ⋯ "Find visually similar" shortcut, 1:1 Reddit media grid, and flicker-free SPA transitions. */
import { SUPPORTED_POST_TYPES } from './controller/constants';
import { VisualSearchController } from './controller/controller';
import { env } from './controller/env';
import { lensIcon } from './controller/helpers';
import { holdFrame, mergeSnap, releaseHold, snapshotPost } from './controller/post-snapshot';
import { captureFrame, embedFrame, playedVideo, withFrame } from './frame-capture';
import { extractPostMedia, postStill } from './post-stills';

(() => {
  'use strict';
  if (globalThis.RTVisualSearch || window.top !== window) return;

  env.Model = globalThis.RTVisualSearchModel!;
  env.Filters = globalThis.RTFeedFilters;
  env.Sheet = globalThis.RTFeedSheet;
  env.MenuDOM = globalThis.RTPostMenuDOM;
  env.DownloadModel = globalThis.RTDownloadModel;
  env.CommunityIcons = globalThis.RTCommunityIcons;
  env.Overlay = globalThis.RTVideoOverlay;
  if (!env.Model) return;

  env.SETTINGS_KEY = globalThis.RTRuntime.SETTINGS_STORAGE_KEY;
  env.MAX_RESULTS = env.Model.MAX_PAGE * env.Model.MAX_PAGE_ITEMS;
  env.NATIVE_MEDIA_TILE = env.Overlay.searchTile;

  globalThis.RTVisualSearch = Object.freeze({
    VisualSearchController,
    extractPostMedia,
    postStill,
    lensIcon,
    captureFrame,
    playedVideo,
    embedFrame,
    withFrame,
    holdFrame,
    releaseHold,
    snapshotPost,
    mergeSnap,
    SUPPORTED_POST_TYPES
  });
  if (globalThis.chrome?.runtime?.id && !globalThis.__rtVisualSearchTest) {
    globalThis.RTVisualSearchInstance = new VisualSearchController();
  }
})();
