/* Stateless helpers shared across extension script contexts. */

import { deriveSettingsRegistry, HISTORY_LIMITS, SETTINGS_SCHEMA } from './settings-schema';

export const SETTINGS_STORAGE_KEY = 'rt-settings-v1' as const;

export function accountFromApp(app: Element | null | undefined): string {
  if (app?.getAttribute('user-logged-in') !== 'true') return '';
  const id = app.getAttribute('logged-in-user-id') || '';
  return /^t2_[a-z0-9]{1,13}$/i.test(id) ? id.toLowerCase() : '';
}

export function account(doc: Document = globalThis.document): string {
  return accountFromApp(doc.querySelector('shreddit-app'));
}

export function parseHtml(html: string, doc?: Document | null): Document {
  const Parser = doc?.defaultView?.DOMParser || globalThis.DOMParser;
  return new Parser().parseFromString(html, 'text/html');
}

// The caller adopts the inert element after setting its allowed attributes or validating its source.
export function parseElement(doc: Document | null | undefined, html: string): Element | null {
  return parseHtml(html, doc).body.firstElementChild;
}

if (!globalThis.RTRuntime) {
  const registry = deriveSettingsRegistry(SETTINGS_SCHEMA);
  globalThis.RTRuntime = Object.freeze({
    SETTINGS_STORAGE_KEY,
    HISTORY_LIMITS,
    SETTINGS_SCHEMA: registry.SETTINGS_SCHEMA,
    SETTINGS_DEFAULTS: registry.SETTINGS_DEFAULTS,
    VIDEO_DEFAULTS: registry.VIDEO_DEFAULTS,
    BOOT_SETTING_KEYS: registry.BOOT_SETTING_KEYS,
    normalizeSettings: registry.normalizeSettings,
    videoSettings: registry.videoSettings,
    deriveSettingsRegistry,
    account,
    accountFromApp,
    parseHtml,
    parseElement
  });
}
