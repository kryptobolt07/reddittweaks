/* Local Keyword & Content Muting runtime (RES filteReddit-style engine).
   Mutes post titles, post bodies (opt-in), comments, users, subreddits, domains, and flairs
   with zero scroll gaps, SPA transition safety, "N muted" peek/reveal, and Quick Mute + Undo. */
import { installMethods } from '../core/install-methods';
import { Controller } from './content-mute/controller';
import { contextSubredditFromPath, extractCommentMeta, extractPostMeta } from './content-mute/dom';
import { env } from './content-mute/env';
import { settingsMethods } from './content-mute/settings-methods';
import { applicationMethods } from './content-mute/application';
import { commentsMethods } from './content-mute/comments';
import { peekMethods } from './content-mute/peek';
import { quickMuteMethods } from './content-mute/quick-mute';
import { selectionToastMethods } from './content-mute/selection-toast';
import { managerLifecycleMethods } from './content-mute/manager-lifecycle';
import { managerMethods } from './content-mute/manager';
import { brokerMethods } from './content-mute/broker';
import { lifecycleMethods } from './content-mute/lifecycle';

(() => {
  'use strict';
  if (window.top !== window || globalThis.RTContentMute) return;

  env.Model = globalThis.RTMuteModel as RTMuteModelApi;
  env.PostModel = globalThis.RTPostModel;
  env.ErgonomicsModel = globalThis.RTCommentErgonomicsModel;
  if (!env.Model) return;

  installMethods(
    Controller,
    settingsMethods,
    applicationMethods,
    commentsMethods,
    peekMethods,
    quickMuteMethods,
    selectionToastMethods,
    managerLifecycleMethods,
    managerMethods,
    brokerMethods,
    lifecycleMethods
  );

  globalThis.RTContentMute = Object.freeze({
    Controller,
    extractPostMeta,
    extractCommentMeta,
    contextSubredditFromPath
  });

  if (!globalThis.__rtContentMuteTest) {
    if (globalThis.RTCore?.settings) {
      const sync = globalThis.RTCore.settings.readSync();
      const ctrl = new Controller({
        readSettings: async () => (await globalThis.RTCore.settings.get()) || sync || {}
      });
      if (sync) ctrl.configure(sync);
      globalThis.RTCore.settings.subscribe((s, meta) => {
        if (!meta?.sync && s) ctrl.configure(s);
      });
    } else if (globalThis.chrome?.runtime?.id) {
      const read = async () => {
        try {
          const r = await (globalThis.RTCore?.settings.getResponse() ||
            chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
          return r?.ok ? r.settings : {};
        } catch {
          return {};
        }
      };
      const ctrl = new Controller({ readSettings: read });
      chrome.runtime.onMessage?.addListener((message, sender) => {
        if (
          message?.scope === 'rt-posts' &&
          message.action === 'settings-changed' &&
          (!sender?.id || sender.id === chrome.runtime.id)
        ) {
          ctrl.configure(message.settings);
        }
      });
    }
  }
})();
