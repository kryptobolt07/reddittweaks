/* Videos (docs/video-control-spec.md): enforce Reddit's own "Autoplay media" off, which its phone layout ignores, pause
   a playing video as soon as it is mostly scrolled away, muted YouTube-style previews (hover on desktop, optionally the
   video in view on phones), and keep playing the same video when its post opens. Reddit's player (shreddit-player)
   keeps its <video> in an open shadow root and starts it from script, so its non-bubbling play event is caught there
   in the capture phase. */
import { env } from './video/env';
import { Videos } from './video/controller';
import { PREF_KEY, VOLUME_KEY } from './video/constants';
import { parseSavedVolume, readAutoplayDisabled } from './video/stores';

(() => {
  'use strict';
  if (globalThis.RTVideoControl || window.top !== window) return;
  env.Overlay = globalThis.RTVideoOverlay;
  env.SEARCH_TILE = env.Overlay.searchTile;
  env.SEARCH_RESULT = env.SEARCH_TILE + ',[data-rt-ui="visual-search"] .rt-vs-tile';
  env.embedHosts = globalThis.RTEmbedHosts!;
  const { videoSettings } = globalThis.RTPostModel;
  env.videoSettings = videoSettings;
  env.owner = globalThis.RTRuntime.account;
  globalThis.RTVideoControl = Object.freeze({ Videos, readAutoplayDisabled });
  if (globalThis.chrome?.runtime?.id && !globalThis.__rtVideoControlTest) {
    const read = async (): Promise<Partial<RTSettings> | null> => {
      const r = await (globalThis.RTCore?.settings.getResponse() ||
        chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
      return r?.ok ? r.settings : {};
    };
    const direct = () =>
      chrome.runtime.sendMessage({ scope: 'rt-embed-direct' }).then(
        (value) => value,
        () => null
      );
    const videos = new Videos({ readSettings: read, readDirect: direct });
    globalThis.RTVideoControlInstance = videos;
    // Where content scripts may read extension storage (Firefox), the level is kept there: other tabs hear of it here.
    chrome.storage?.onChanged?.addListener?.((changes, area) => {
      if (area === 'local' && changes?.[VOLUME_KEY])
        videos.takeSaved(parseSavedVolume(changes[VOLUME_KEY].newValue));
    });
    chrome.runtime.onMessage.addListener((message, sender) => {
      if (
        message?.scope === 'rt-embed-direct' &&
        message.action === 'changed' &&
        sender?.id === chrome.runtime.id
      )
        videos.setDirect({ core: message.core === true, origins: message.origins });
    });
    chrome.runtime.onMessage.addListener((message, sender) => {
      if (
        message?.scope === 'rt-posts' &&
        message.action === 'settings-changed' &&
        sender?.id === chrome.runtime.id
      ) {
        videos.refreshDirect();
        videos.configure(message.settings);
      }
    });
    // Visiting Reddit's own settings re-reads the preference next time.
    if (/^\/settings\//.test(location.pathname))
      try {
        sessionStorage.removeItem(PREF_KEY);
      } catch {}
  }
})();
