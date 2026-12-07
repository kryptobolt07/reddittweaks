import type { EmbedAccess, EmbedHostApi, EmbedHostBrowserApi } from './embed-player-hosts';

interface PermissionChange {
  origins?: string[];
}

interface PendingAccess {
  setting: string;
  at: number;
}

type AccessHandler = (
  message: { scope?: string; action?: string; setting?: string } | null | undefined,
  sender: RTMessageSender,
  respond: (value: unknown) => void
) => boolean | void;

type AccessBrowserApi = Omit<RTExtensionAPI, 'permissions' | 'runtime' | 'tabs' | 'scripting'> &
  EmbedHostBrowserApi & {
    permissions?: EmbedHostBrowserApi['permissions'] & {
      onAdded?: RTBrowserEvent<(change: PermissionChange) => void>;
      onRemoved?: RTBrowserEvent<(change: PermissionChange) => void>;
    };
    runtime: RTExtensionAPI['runtime'] & {
      onInstalled?: RTBrowserEvent<() => void>;
      onStartup?: RTBrowserEvent<() => void>;
    };
    tabs?: {
      query?: (query: { url: string[] }) => Promise<{ id?: number }[]>;
      sendMessage: (
        id: number,
        message: Record<string, unknown>,
        options: { frameId: number }
      ) => Promise<unknown>;
    };
  };

/* Optional access to other sites (docs/popup-settings-spec.md, 4 and 5). What is on is what the browser has granted;
   nothing else is stored. The background finishes every change, because the popup may be gone by the time the browser's
   prompt is answered, and access can also change in the browser's own settings. Needs embed-player-hosts.js. */
(() => {
  'use strict';
  const Hosts = globalThis.RTEmbedHosts as EmbedHostApi,
    api = chrome as AccessBrowserApi,
    WANT = 'rt-access-want-v1',
    WANT_MS = 120000;
  // Settings that wait for access. Only these can be turned on this way.
  const WANTS: Record<string, string[]> = {
    visualSearch: [
      'https://infini.wtf/*',
      'https://video.infini.wtf/*',
      'https://i.redd.it/*',
      'https://preview.redd.it/*',
      'https://cf.preview.redd.it/*',
      'https://external-preview.redd.it/*',
      'https://i.ytimg.com/*'
    ]
  };
  // One at a time: overlapping changes would register and unregister the same scripts. Null: unknown, change nothing.
  let work: Promise<EmbedAccess | null | void> = Promise.resolve(),
    cached: Promise<EmbedAccess | null> | null = null;
  function sync() {
    if (cached) return cached;
    const task = work.then(() => Hosts.sync(api)).catch(() => null);
    work = task;
    cached = task;
    task.then((result) => {
      if (!result && cached === task) cached = null;
    });
    return task;
  }
  function refresh() {
    cached = null;
    return sync();
  }
  async function tellPages(access: EmbedAccess | null) {
    if (!access) return;
    let tabs: { id?: number }[] = [];
    try {
      tabs = (await api.tabs?.query?.({ url: ['https://*.reddit.com/*', 'https://reddit.com/*'] })) || [];
    } catch {}
    for (const tab of tabs)
      if (Number.isInteger(tab.id))
        Promise.resolve(
          api.tabs!.sendMessage(
            tab.id!,
            { scope: 'rt-embed-direct', action: 'changed', ...access },
            { frameId: 0 }
          )
        ).catch(() => {});
  }
  const embed = (changed?: PermissionChange) =>
    (changed?.origins || []).some(
      (origin) =>
        Hosts.allOrigins.includes(origin) || origin === '<all_urls>' || /^\*:\/\/|:\/\/\*/.test(origin)
    );
  const changed = (what: PermissionChange) => (embed(what) ? refresh().then(tellPages) : Promise.resolve());

  async function finishWant() {
    const want = (await api.storage.session!.get(WANT))[WANT] as PendingAccess | undefined,
      origins = Object.hasOwn(WANTS, want?.setting || '') ? WANTS[want!.setting] : null;
    if (!origins || !(Date.now() - want!.at < WANT_MS) || !(await api.permissions!.contains!({ origins })))
      return false;
    await api.storage.session!.remove(WANT);
    const key = globalThis.RTRuntime.SETTINGS_STORAGE_KEY,
      saved = (await api.storage.local.get(key))[key] || {};
    if (saved[want!.setting] !== true)
      await api.storage.local.set({ [key]: { ...saved, [want!.setting]: true } });
    return true;
  }
  const fromOwnPage = (sender: RTMessageSender) =>
    sender?.id === api.runtime.id &&
    String(sender.url || '').startsWith(api.runtime.getURL?.('') || '\u0000');
  const registerScope = (scope: string, fn: AccessHandler) => {
    if (globalThis.RTBackground) globalThis.RTBackground.register(scope, fn);
    else api.runtime.onMessage.addListener(fn);
  };
  registerScope('rt-access', (message, sender, respond) => {
    if (message?.scope !== 'rt-access') return;
    if (!fromOwnPage(sender)) {
      respond({ ok: false });
      return;
    }
    const done = () => respond({ ok: true }),
      failed = () => respond({ ok: false });
    if (message.action === 'sync')
      refresh().then((access) => respond(access ? { ok: true, ...access } : { ok: false }));
    else if (message.action === 'want' && Object.hasOwn(WANTS, message.setting || ''))
      api.storage
        .session!.set({ [WANT]: { setting: message.setting, at: Date.now() } })
        .then(finishWant)
        .then(done, failed);
    else if (message.action === 'cancel') api.storage.session!.remove(WANT).then(done, failed);
    else {
      failed();
      return;
    }
    return true;
  });
  api.permissions?.onAdded?.addListener((what) => {
    changed(what);
    finishWant().catch(() => {});
  });
  api.permissions?.onRemoved?.addListener(changed);
  // Chrome drops dynamic scripts when an unpacked extension reloads. Access that is still granted restores them.
  api.runtime.onInstalled?.addListener(refresh);
  api.runtime.onStartup?.addListener(refresh);

  // A Reddit page asks what it may control: {core, origins}. A page expects a frame to drive itself only where its
  // provider is granted.
  registerScope('rt-embed-direct', (message, sender, respond) => {
    if (message?.scope !== 'rt-embed-direct') return;
    let origin = '';
    try {
      origin = new URL(sender.url!).origin;
    } catch {}
    if (sender.id !== api.runtime.id || sender.frameId !== 0 || !Hosts.redditOrigins.includes(origin)) {
      respond(false);
      return;
    }
    sync().then(respond);
    return true;
  });
  // A player's frame script asks whether it may act: inside Reddit, and only while its own site is granted.
  registerScope('rt-embed-player', (message, sender, respond) => {
    if (message?.scope !== 'rt-embed-player') return;
    let origin = '';
    try {
      origin = new URL(sender.tab?.url!).origin;
    } catch {}
    const player = Hosts.playerOrigin(sender.url);
    if (
      sender.id !== api.runtime.id ||
      !(sender.frameId! > 0) ||
      !player ||
      !Hosts.redditOrigins.includes(origin)
    ) {
      respond({ authorized: false, holdFeed: false });
      return;
    }
    Promise.resolve(
      api.permissions?.contains ? api.permissions.contains({ origins: [player + '/*'] }) : false
    )
      .then(async (granted) => {
        if (!granted) return { authorized: false, holdFeed: false };
        const settings = await (
          globalThis.RTWorkerSettings?.get() ||
          Promise.resolve(api.storage?.local?.get?.(globalThis.RTRuntime.SETTINGS_STORAGE_KEY)).then(
            (stored) =>
              globalThis.RTPostModel?.normalizeSettings?.(stored?.[globalThis.RTRuntime.SETTINGS_STORAGE_KEY])
          )
        ).catch(() => null);
        return {
          authorized: true,
          holdFeed: Boolean(
            settings && (settings.embedStart !== 'default' || settings.videoDirectOpen === 'paused')
          )
        };
      })
      .then(respond, () => respond({ authorized: false, holdFeed: false }));
    return true;
  });
})();
