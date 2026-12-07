/* Shared 0ms settings mirror and single-IPC settings client with live cross-tab subscription. */
import { env } from './rt-core-state';
import { clearTraverseBar } from './rt-routes';

export const BOOT_KEY = 'rt-boot-cfg-v1';

const api = () => globalThis.browser || globalThis.chrome;

type BootPrimitive = boolean | number | string;

function allowlistedPrimitives(raw: unknown): Record<string, BootPrimitive> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, BootPrimitive> = {};
  let count = 0;
  for (const key of Object.keys(raw)) {
    if (!env.BOOT_SETTING_KEYS.has(key)) continue;
    const value = (raw as Record<string, unknown>)[key];
    if (
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value)) ||
      (typeof value === 'string' && value.length <= 40)
    ) {
      out[key] = value;
      count++;
    }
  }
  return count ? out : null;
}

export function readSync(): Partial<RTSettings> | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(BOOT_KEY) || 'null');
    return allowlistedPrimitives(parsed) as Partial<RTSettings> | null;
  } catch {
    return null;
  }
}

export function writeSync(raw: unknown): boolean {
  const clean = allowlistedPrimitives(raw);
  if (!clean) return false;
  try {
    localStorage.setItem(BOOT_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

// Shared single-IPC settings client + live cross-tab subscription.
type SettingsListener = (settings: Partial<RTSettings> | null, meta: RTSettingsMeta) => void;
const settingsListeners = new Set<SettingsListener>();
let workerLoaded = false;
let settingsRevision = 0;
let settingsPromise: Promise<RTSettingsResponse> | null = null;
let settingsEventsBound = false;

function sameSettings(left: object | null, right: object): boolean {
  if (left === right) return true;
  if (!left) return false;
  const keys = Object.keys(right);
  return (
    keys.length === Object.keys(left).length &&
    keys.every((key) => {
      if (!Object.hasOwn(left, key)) return false;
      const a = (left as Record<string, unknown>)[key],
        b = (right as Record<string, unknown>)[key];
      return (
        a === b ||
        (a && b && typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b))
      );
    })
  );
}

function applyIncomingSettings(next: RTSettings | null | undefined, meta: RTSettingsMeta) {
  if (!next || typeof next !== 'object' || Array.isArray(next)) return;
  if (sameSettings(env.currentSettings, next)) return;
  settingsRevision++;
  env.currentSettings = next;
  writeSync(next);
  if (next.backForwardLoadingBar === false) clearTraverseBar();
  for (const listener of [...settingsListeners]) {
    try {
      listener(next, meta);
    } catch {}
  }
}

function bindSettingsEvents() {
  if (settingsEventsBound) return;
  settingsEventsBound = true;
  const ext = api();
  try {
    ext?.runtime?.onMessage?.addListener((message, sender) => {
      const ownId = ext?.runtime?.id;
      if (sender?.id && ownId && sender.id !== ownId) return;
      if (message?.scope === 'rt-posts' && message.action === 'settings-changed' && message.settings) {
        applyIncomingSettings(message.settings, { sync: false, source: 'change' });
      }
    });
    ext?.storage?.onChanged?.addListener((changes, area) => {
      if (area === 'local' && changes?.[globalThis.RTRuntime.SETTINGS_STORAGE_KEY]?.newValue) {
        applyIncomingSettings(changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY].newValue, {
          sync: false,
          source: 'change'
        });
      }
    });
  } catch {}
}

function getResponse(): Promise<RTSettingsResponse> {
  if (env.currentSettings) return Promise.resolve({ ok: true, settings: env.currentSettings });
  if (settingsPromise) return settingsPromise;
  bindSettingsEvents();
  const ext = api();
  if (typeof ext?.runtime?.sendMessage !== 'function') {
    return Promise.resolve({ ok: false, settings: null });
  }
  const initialRev = settingsRevision;
  let req: Promise<RTSettingsResponse | undefined>;
  try {
    req = Promise.resolve(ext.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
  } catch {
    return Promise.resolve({ ok: false, settings: null });
  }
  settingsPromise = req
    .then(
      (response) => {
        if (response?.ok && response.settings && typeof response.settings === 'object') {
          workerLoaded = true;
          if (settingsRevision === initialRev) {
            env.currentSettings = response.settings;
            writeSync(env.currentSettings);
          }
          return { ...response, settings: env.currentSettings };
        }
        return { ok: Boolean(env.currentSettings), settings: env.currentSettings };
      },
      () => ({ ok: Boolean(env.currentSettings), settings: env.currentSettings })
    )
    .finally(() => {
      settingsPromise = null;
    });
  return settingsPromise;
}

const getSettings = () => getResponse().then((res) => (res?.ok ? res.settings : null));

function subscribeSettings(fn: SettingsListener): () => void {
  if (typeof fn !== 'function') return () => {};
  bindSettingsEvents();
  settingsListeners.add(fn);
  const subRev = settingsRevision;
  let deliveredSync = false;

  if (env.currentSettings) {
    deliveredSync = true;
    try {
      fn(env.currentSettings, { sync: true, source: workerLoaded ? 'worker' : 'cache' });
    } catch {}
  } else {
    const mirrored = readSync();
    if (mirrored) {
      deliveredSync = true;
      try {
        fn(mirrored, { sync: true, source: 'mirror' });
      } catch {}
    }
  }

  if (!env.currentSettings) {
    getSettings().then((resolved) => {
      if (!settingsListeners.has(fn) || settingsRevision !== subRev) return;
      if (resolved) {
        try {
          fn(resolved, { sync: false, source: 'worker' });
        } catch {}
      } else if (!deliveredSync) {
        try {
          fn(null, { sync: false, source: 'worker' });
        } catch {}
      }
    });
  }

  return () => {
    settingsListeners.delete(fn);
  };
}

export const settings = Object.freeze({
  readSync,
  writeSync,
  getResponse,
  get: getSettings,
  subscribe: subscribeSettings
});
