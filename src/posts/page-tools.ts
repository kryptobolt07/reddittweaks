import { moderationCommunity, redditPage } from './page-tool-policy';
import type { PageTool } from './page-tool-policy';

const FRAGMENT = '#rt-redact';
const RAFFLE_MENU = 'shreddit-post-overflow-menu';

function loaded(tool: PageTool): boolean {
  if (tool === 'redaction') return typeof globalThis.RTOpenRedaction === 'function';
  if (tool === 'raffle') return Boolean(globalThis.RTRaffle);
  return Boolean(globalThis.RTUnapprovedFilter);
}

export function installPageTools() {
  const api = globalThis.chrome;
  if (window.top !== window || !api?.runtime?.id || !redditPage(location.href)) return;

  // At most one outstanding load per feature in this document. Failed requests may be retried on the next use.
  const pending = new Map<PageTool, Promise<boolean>>();
  function load(tool: PageTool): Promise<boolean> {
    if (loaded(tool)) return Promise.resolve(true);
    const existing = pending.get(tool);
    if (existing) return existing;
    const request = Promise.resolve()
      .then(() => api.runtime.sendMessage({ scope: 'rt-page-tools', feature: tool }))
      .then(
        (answer) => answer?.ok === true && loaded(tool),
        () => false
      )
      .finally(() => pending.delete(tool));
    pending.set(tool, request);
    return request;
  }

  async function openRedaction(fromFragment = false) {
    const href = location.href;
    if (!(await load('redaction')) || href !== location.href) return false;
    const opened = globalThis.RTOpenRedaction?.() === true;
    if (opened && fromFragment) {
      try {
        history.replaceState(history.state, '', location.pathname + location.search);
      } catch {}
    }
    return opened;
  }

  api.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.scope !== 'rt-redact' || message.action !== 'open' || sender?.id !== api.runtime.id) return;
    openRedaction().then(
      (opened) => reply({ ok: opened, opened }),
      () => reply({ ok: false, opened: false })
    );
    return true;
  });
  function checkFragment() {
    if (location.hash === FRAGMENT) openRedaction(true).catch(() => {});
  }
  addEventListener('hashchange', checkFragment);
  checkFragment();

  const core = globalThis.RTCore;
  if (!core?.settings || !core?.observer || !core?.routes) return;
  let stopRaffle: (() => void) | undefined;
  let stopModeration: (() => void) | undefined;

  function syncModeration() {
    if (!moderationCommunity(location.pathname)) return;
    load('moderation').then((ok) => {
      if (!ok) return;
      stopModeration?.();
      stopModeration = undefined;
    });
  }
  core.settings.subscribe((settings) => {
    if (!settings) return;
    if (settings.raffles && !loaded('raffle')) {
      stopRaffle ||= core.observer.watchSelector(RAFFLE_MENU, {
        onAdd() {
          if (loaded('raffle')) return;
          load('raffle').then((ok) => {
            if (!ok) return;
            stopRaffle?.();
            stopRaffle = undefined;
          });
        }
      });
    } else {
      stopRaffle?.();
      stopRaffle = undefined;
    }
    if (settings.modUnapprovedFilter) {
      if (!stopModeration && !loaded('moderation')) {
        stopModeration = core.routes.subscribe(syncModeration);
        syncModeration();
      }
    } else {
      stopModeration?.();
      stopModeration = undefined;
    }
  });
}
