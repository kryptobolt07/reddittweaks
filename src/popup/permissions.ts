import { syncDependencies } from './dependencies';
import { env } from './env';
import { settled } from './navigation';
import { syncSummary } from './summary';
import type { EmbedHostsApi, ExtensionApi } from './types';

// Call inside the click: browsers ask only then. `missing` says a prompt is expected. The background finishes the change
// (access-broker.js), so it does not matter whether this page lives to see the answer.
export function askAccess(origins: string[], { missing = true, want = '' } = {}): Promise<boolean> {
  const tell = (message: Record<string, unknown>) => {
    try {
      Promise.resolve(chrome.runtime.sendMessage({ scope: 'rt-access', ...message })).catch(() => {});
    } catch {}
  };
  if (want) tell({ action: 'want', setting: want });
  let ask: Promise<unknown>;
  try {
    ask = Promise.resolve(env.extensionApi.permissions!.request({ origins }));
  } catch {
    ask = Promise.resolve(false);
  }
  if (missing && env.coversPrompt()) window.close();
  return ask
    .catch(() => false)
    .then((granted) => {
      if (want && !granted) tell({ action: 'cancel' });
      return granted === true;
    });
}

// Direct embed controls: one switch that shows what the browser has granted. An older grant without the newer players
// counts as on, and one line offers the rest.
export async function loadDirectEmbedControls() {
  if (env.directEmbedLoaded) return;
  env.directEmbedLoaded = true;
  const api = env.extensionApi,
    hosts = globalThis.RTEmbedHosts as unknown as EmbedHostsApi | undefined;
  const toggle = document.getElementById('direct-embed-controls') as HTMLInputElement | null,
    status = document.getElementById('direct-embed-status')!;
  const more = document.getElementById('direct-embed-more') as HTMLButtonElement | null,
    heading = document.getElementById('embed-controls-heading');
  if (!toggle || !hosts || !api?.permissions?.request || !api.scripting?.registerContentScripts) return;
  env.directEmbedAvailable = true;
  if (heading) heading.hidden = false;
  toggle.closest<HTMLElement>('.setting-row')!.hidden = false;
  toggle.disabled = true;
  let core = false,
    missing: string[] = [],
    busy = false;
  const read = async () => {
    const state = await hosts.access(api);
    core = state.core;
    missing = core ? hosts.missingProviders(state.hosts) : [];
  };
  const paint = () => {
    toggle.checked = core;
    toggle.disabled = busy;
    toggle.dataset.granted = String(core);
    toggle.dataset.partial = String(missing.length > 0);
    more!.hidden = !missing.length;
    more!.disabled = busy;
    more!.textContent =
      missing.length === 1 ? 'Allow ' + missing[0] + ' too' : 'Allow ' + missing.length + ' more players';
    syncDependencies();
    syncSummary();
    settled();
  };
  // Only the background registers and removes player scripts: two contexts doing it at once collide (Chrome refuses a
  // duplicate, and the loser then tells no page).
  const settleAccess = async (): Promise<{ ok?: boolean; core?: boolean }> => {
    const result = await chrome.runtime.sendMessage({ scope: 'rt-access', action: 'sync' });
    if (!result?.ok) throw Error('Access is unavailable.');
    return result;
  };
  const change = async (work: () => Promise<string>) => {
    busy = true;
    paint();
    try {
      status.textContent = await work();
    } catch {
      status.textContent = 'Could not change access. Please retry.';
    }
    try {
      await read();
    } catch {}
    busy = false;
    paint();
  };
  const allow = () => {
    const asked = askAccess(hosts.allOrigins);
    return change(async () => {
      if (!(await asked)) return 'Access wasn’t allowed, so nothing changed.';
      if (!(await settleAccess()).core) throw Error('Player permission is unavailable.');
      return 'Refresh Reddit to control players already on the page.';
    });
  };
  const revoke = () =>
    change(async () => {
      await api.permissions!.remove({ origins: hosts.allOrigins });
      await settleAccess();
      return 'Access removed. Players on open pages were let go.';
    });
  toggle.addEventListener('change', () => {
    if (!busy) toggle.checked ? allow() : revoke();
  });
  more!.addEventListener('click', () => {
    if (!busy) allow();
  });
  // Changed by the background, another window or the browser's own settings.
  const refresh = () => {
    if (!busy) read().then(paint, () => {});
  };
  api.permissions!.onAdded?.addListener(refresh);
  api.permissions!.onRemoved?.addListener(refresh);
  try {
    await read();
  } catch {}
  paint();
}

export function installPermissions() {
  // Optional access to other sites (docs/popup-settings-spec.md, 4 and 5).
  env.extensionApi = (globalThis.browser || globalThis.chrome) as unknown as ExtensionApi;
  // Firefox draws its consent prompt where its toolbar popup is, so the popup must go for the prompt to be seen. Opened as
  // a tab (or on Android, where the prompt is over the page) it stays.
  env.coversPrompt = () => {
    try {
      return (
        env.isFirefox &&
        !env.isTouch &&
        Boolean(env.extensionApi.extension?.getViews?.({ type: 'popup' })?.includes(window))
      );
    } catch {
      return false;
    }
  };
  env.directEmbedAvailable = false;
  env.directEmbedLoaded = false;
}
