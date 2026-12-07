/* Credential-free Visual Search broker for infini.wtf (worker-side transport, bounds, backoff, and cache). */
import {
  VisualMessage,
  VisualResult,
  api,
  cache,
  clearCache,
  disable,
  env,
  fail,
  featureEnabled,
  loadBackoff,
  senderAuthorized
} from './visual-search-http';
import {
  checkImageQuery,
  downloadMedia,
  fetchStill,
  fetchVideo,
  hostAccess,
  openSite,
  resolvePost,
  runAutocomplete,
  runQuery,
  runRelated,
  uploadAddress,
  uploadImage
} from './visual-search-handlers';

(() => {
  'use strict';
  if (globalThis.RTVisualSearchBroker) return;

  env.Model = globalThis.RTVisualSearchModel!;
  env.PostModel = globalThis.RTPostModel;
  env.DownloadModel = globalThis.RTDownloadModel;
  if (!env.Model) return;

  try {
    api()?.storage?.onChanged?.addListener((changes: Record<string, RTStorageChange>, area: string) => {
      if (area !== 'local' || !changes?.[globalThis.RTRuntime.SETTINGS_STORAGE_KEY]) return;
      const raw = changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY].newValue;
      const enabled = env.PostModel?.normalizeSettings
        ? env.PostModel.normalizeSettings(raw).visualSearch
        : raw?.visualSearch === true;
      if (!enabled) disable();
    });
  } catch {}
  env.backoffLoaded = loadBackoff();

  async function handle(message: VisualMessage, sender: RTMessageSender): Promise<VisualResult> {
    if (!senderAuthorized(sender)) return fail('Visual search must start from a Reddit page.', 'forbidden');
    if (message?.action === 'clear-cache') {
      clearCache({ nsfwOnly: message.nsfwOnly === true });
      return { ok: true, cleared: true };
    }
    if (!(await featureEnabled())) {
      disable();
      return fail('Enable Visual search in Reddit Tweaks settings.', 'disabled');
    }
    if (message?.action === 'fetch-still') return fetchStill(message);
    const serviceOrigin =
      message?.action === 'fetch-video' ? 'https://video.infini.wtf/*' : 'https://infini.wtf/*';
    // Site access can be withheld after install (Chrome site access, Firefox optional host permissions).
    if (message?.action !== 'download' && !(await hostAccess(serviceOrigin))) {
      return fail(
        'Reddit Tweaks needs access to infini.wtf. Open the extension popup, turn Visual search off and on, and choose Allow.',
        'permission-required'
      );
    }
    switch (message?.action) {
      case 'query':
        return runQuery(message);
      case 'related':
        return runRelated(message);
      case 'autocomplete':
        return runAutocomplete(message);
      case 'resolve-post':
        return resolvePost(message);
      case 'check-image-query':
        return checkImageQuery(message);
      case 'upload-image':
        return uploadImage(message);
      case 'upload-address':
        return uploadAddress(message);
      case 'open-site':
        return openSite(message, sender);
      case 'fetch-video':
        return fetchVideo(message);
      case 'download':
        return downloadMedia(message);
      default:
        return fail('Unknown visual search action.', 'invalid-request');
    }
  }

  const onMessage = (
    message: VisualMessage,
    sender: RTMessageSender,
    sendResponse: (response?: unknown) => void
  ) => {
    if (message?.scope !== 'rt-visual-search') return;
    handle(message, sender).then(
      (result) => sendResponse(result),
      () => sendResponse(fail('Visual search request failed.', 'network-error'))
    );
    return true;
  };
  try {
    if (globalThis.RTBackground) globalThis.RTBackground.register('rt-visual-search', onMessage);
    else api()?.runtime?.onMessage?.addListener(onMessage);
  } catch {}

  globalThis.RTVisualSearchBroker = Object.freeze({ handle, clearCache });
})();
