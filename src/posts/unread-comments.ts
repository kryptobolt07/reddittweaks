/* Unified New Comment Counter (feed "(N new)" badges) & Unread Comment Highlights
   (in-thread bar, visit-history dropdown, relative presets, collapsed-branch "+N new" pills,
   Prev/Next New stepper, and self-reply crediting). Zero Reddit API fetches. */
import { Controller } from './unread-comments/controller';
import { env } from './unread-comments/env';
import {
  detectOwner,
  detectSelfUsername,
  readCardCommentCount,
  readCardPostId
} from './unread-comments/helpers';

(() => {
  'use strict';
  if (window.top !== window || globalThis.RTUnreadComments) return;

  env.Model = globalThis.RTThreadVisitsModel!;
  env.PostModel = globalThis.RTPostModel;
  env.ErgonomicsModel = globalThis.RTCommentErgonomicsModel;
  if (!env.Model) return;

  globalThis.RTUnreadComments = Object.freeze({
    Controller,
    detectOwner,
    detectSelfUsername,
    readCardPostId,
    readCardCommentCount
  });

  if (!globalThis.__rtUnreadCommentsTest) {
    if (globalThis.RTCore?.settings) {
      const sync = globalThis.RTCore.settings.readSync();
      const ctrl = new Controller({ readSettings: () => globalThis.RTCore.settings.get() });
      if (sync) ctrl.configure(sync, { provisional: true });
      ctrl.settingsUnsubscribe = globalThis.RTCore.settings.subscribe((s, meta) => {
        if (!meta?.sync && s) ctrl.configure(s);
      });
    } else if (globalThis.chrome?.runtime?.id) {
      const read = async () => {
        try {
          const r = await (globalThis.RTCore?.settings.getResponse() ||
            chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
          return r?.ok ? r.settings : null;
        } catch {
          return null;
        }
      };
      const ctrl = new Controller({ readSettings: read });
      const onSettings = (
        message: { scope?: string; action?: string; settings?: Partial<RTSettings> } | undefined,
        sender: RTMessageSender
      ) => {
        if (
          message?.scope === 'rt-posts' &&
          message.action === 'settings-changed' &&
          (!sender?.id || sender.id === chrome.runtime.id)
        ) {
          ctrl.configure(message.settings);
        }
      };
      chrome.runtime.onMessage?.addListener(onSettings);
      ctrl.settingsUnsubscribe = () => globalThis.chrome?.runtime?.onMessage?.removeListener?.(onSettings);
    }
  }
})();
