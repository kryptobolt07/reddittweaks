import { moderationCommunity, redditPage } from '../posts/page-tool-policy';
import type { PageTool } from '../posts/page-tool-policy';
import type { RouterHandler, ScopedMessage } from './router';
import { runtimeApi } from './router';

const files: Readonly<Record<PageTool, string>> = {
  raffle: 'bundles/raffle.js',
  redaction: 'bundles/redaction.js',
  moderation: 'bundles/moderation.js'
};

const loadPageTool: RouterHandler = (value, sender, reply) => {
  const api = runtimeApi();
  const message = value as ScopedMessage | null;
  const feature = message?.feature;
  const page = redditPage(sender?.url);
  const tabId = sender?.tab?.id;
  const execute = api?.scripting?.executeScript;
  if (
    message?.scope !== 'rt-page-tools' ||
    typeof feature !== 'string' ||
    !Object.hasOwn(files, feature) ||
    !api?.runtime.id ||
    sender?.id !== api.runtime.id ||
    sender.frameId !== 0 ||
    !page ||
    (sender.origin && sender.origin !== page.origin) ||
    (sender.tab?.url && redditPage(sender.tab.url)?.origin !== page.origin) ||
    !Number.isInteger(tabId) ||
    tabId! < 0 ||
    typeof execute !== 'function'
  ) {
    reply({ ok: false });
    return;
  }
  const tool = feature as PageTool;
  if (tool === 'moderation' && !moderationCommunity(page.pathname)) {
    reply({ ok: false });
    return;
  }
  Promise.resolve()
    .then(async () => {
      if (tool !== 'redaction') {
        const settings = await globalThis.RTWorkerSettings.get();
        if (tool === 'raffle' ? !settings.raffles : !settings.modUnapprovedFilter) return false;
      }
      await api.scripting!.executeScript({
        target: { tabId, frameIds: [0] },
        files: [files[tool]]
      });
      return true;
    })
    .then(
      (ok) => reply({ ok }),
      () => reply({ ok: false })
    );
  return true;
};

globalThis.RTBackground.register('rt-page-tools', loadPageTool);
