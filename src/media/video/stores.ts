import { env } from './env';
import { PREF_KEY, PREF_TTL, VOLUME_KEY } from './constants';
import type { SavedVolume, Win } from './types';

// Reddit's preference, from its settings page (the prefs API needs a token the page does not expose).
export async function readAutoplayDisabled({
  doc = document,
  fetcher = globalThis.fetch,
  store = globalThis.sessionStorage
} = {}) {
  const me = env.owner(doc);
  if (!me) return null;
  try {
    const saved = JSON.parse(store?.getItem(PREF_KEY) || 'null');
    if (saved?.owner === me && Date.now() - saved.at < PREF_TTL && typeof saved.disabled === 'boolean')
      return saved.disabled;
  } catch {}
  try {
    const html = await (
      await fetcher('/settings/preferences', { credentials: 'include', cache: 'no-store' })
    ).text();
    const match = /isVideoAutoplayDisabled(?:&quot;|")\s*:\s*(true|false)/.exec(html);
    if (!match) return null;
    const disabled = match[1] === 'true';
    try {
      store?.setItem(PREF_KEY, JSON.stringify({ owner: me, disabled, at: Date.now() }));
    } catch {}
    return disabled;
  } catch {
    return null;
  }
}
export function parseSavedVolume(saved: { volume?: number; muted?: unknown } | null | undefined) {
  return saved &&
    typeof saved === 'object' &&
    Number.isFinite(saved.volume) &&
    saved.volume! >= 0 &&
    saved.volume! <= 1
    ? { volume: saved.volume!, muted: saved.muted === true }
    : null;
}
export function readLocalVolume(win?: Win | null) {
  try {
    return parseSavedVolume(JSON.parse(win?.localStorage?.getItem(VOLUME_KEY) || 'null'));
  } catch {
    return null;
  }
}
export function writeLocalVolume(win: Win | null | undefined, value: SavedVolume | null) {
  try {
    win?.localStorage?.setItem(VOLUME_KEY, JSON.stringify(value));
  } catch {}
}
export function readStoredVolume(win?: Win | null) {
  const api = win?.browser || win?.chrome || globalThis.browser || globalThis.chrome;
  if (api?.storage?.local?.get) {
    try {
      return Promise.resolve(api.storage.local.get(VOLUME_KEY)).then(
        (res) => parseSavedVolume(res?.[VOLUME_KEY]) || readLocalVolume(win),
        () => readLocalVolume(win)
      );
    } catch {}
  }
  return Promise.resolve(readLocalVolume(win));
}
export function writeStoredVolume(win: Win | null | undefined, value: SavedVolume | null) {
  const api = win?.browser || win?.chrome || globalThis.browser || globalThis.chrome;
  if (api?.storage?.local?.set) {
    try {
      Promise.resolve(api.storage.local.set({ [VOLUME_KEY]: value })).catch(() =>
        writeLocalVolume(win, value)
      );
      return;
    } catch {}
  }
  writeLocalVolume(win, value);
}
