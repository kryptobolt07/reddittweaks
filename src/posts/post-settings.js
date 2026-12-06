// @ts-check
/* Settings compatibility for content scripts, the worker and the popup. */

import { str } from './post-model.js';

export function createPostSettings() {
  const Runtime = globalThis.RTRuntime;
  const HISTORY_LIMITS = Runtime?.HISTORY_LIMITS || Object.freeze([]);
  const SETTINGS_SCHEMA = Runtime?.SETTINGS_SCHEMA || Object.freeze({});
  const BOOT_SETTING_KEYS = Runtime?.BOOT_SETTING_KEYS || Object.freeze(new Set());
  const VIDEO_DEFAULTS =
    Runtime?.VIDEO_DEFAULTS || /** @type {Readonly<RTVideoSettings>} */ (Object.freeze({}));
  const SETTINGS_DEFAULTS =
    Runtime?.SETTINGS_DEFAULTS || /** @type {Readonly<RTSettings>} */ (Object.freeze({}));
  const normalizeSettings = Runtime?.normalizeSettings || (() => /** @type {RTSettings} */ ({}));
  const videoSettings = Runtime?.videoSettings || (() => /** @type {RTVideoSettings} */ ({}));
  // Strip share tracking without resolving URLs or touching message/clipboard contents that are not a single URL.
  const SETTINGS_CONFLICTS = Object.freeze([
    Object.freeze({
      target: 'autoLoadMoreComments',
      by: 'collapseChildComments',
      kind: 'scoped',
      when: (s) => s.collapseChildComments === true && s.autoLoadMoreComments === true,
      message: 'Top-level batches only while Collapse child comments is on.'
    }),
    Object.freeze({
      target: 'backToTop',
      by: 'commentJump',
      kind: 'scoped',
      when: (s) => s.commentJump !== 'off' && s.backToTop === true,
      message: 'Combines into the Comment jump pill on post pages.'
    }),
    Object.freeze({
      target: 'commentJump',
      by: 'smoothComments',
      kind: 'scoped',
      when: (s) => s.smoothComments === true && s.commentJump !== 'off',
      message: 'Automatically reveals virtualized comments before scrolling.'
    }),
    Object.freeze({
      target: 'unreadComments',
      by: 'collapseChildComments',
      kind: 'scoped',
      when: (s) => s.collapseChildComments === true && s.unreadComments === true,
      message: 'Shows +N new on collapsed reply headers while paired with Collapse child comments.'
    })
  ]);
  function resolveSettingsConflicts(raw, rules = SETTINGS_CONFLICTS) {
    const normalized = normalizeSettings(raw),
      active = [];
    for (const rule of Array.isArray(rules) ? rules : []) {
      if (!rule || typeof rule.when !== 'function') continue;
      if (rule.when(normalized)) {
        active.push({
          target: rule.target,
          by: rule.by,
          kind: rule.kind === 'paused' ? 'paused' : 'scoped',
          message: str(rule.message, 300),
          ...(Object.hasOwn(rule, 'overrideValue') ? { overrideValue: rule.overrideValue } : {})
        });
      }
    }
    return active;
  }
  function effectiveSettings(raw, rules = SETTINGS_CONFLICTS) {
    const normalized = normalizeSettings(raw);
    for (const conflict of resolveSettingsConflicts(normalized, rules)) {
      if (conflict.kind === 'paused' && Object.hasOwn(SETTINGS_DEFAULTS, conflict.target)) {
        normalized[conflict.target] = Object.hasOwn(conflict, 'overrideValue')
          ? conflict.overrideValue
          : SETTINGS_DEFAULTS[conflict.target];
      }
    }
    return normalized;
  }
  /**
   * @param {Record<string, any> | null} [raw]
   * @param {string} [version]
   * @param {{ muteRules?: Record<string, any> | null }} [options]
   * @returns {RTSettingsBackupPayload}
   */
  function exportSettingsPayload(raw, version = '', { muteRules = null } = {}) {
    /** @type {RTSettingsBackupPayload} */
    const payload = {
      app: 'Reddit Tweaks',
      schema: 1,
      version: str(version, 40),
      exportedAt: new Date().toISOString(),
      settings: normalizeSettings(raw)
    };
    if (muteRules && typeof muteRules === 'object') {
      const normalized = globalThis.RTMuteModel?.normalizeStore
        ? globalThis.RTMuteModel.normalizeStore(muteRules)
        : null;
      if (normalized && (normalized.rules.length || normalized.allowlistSubreddits.length))
        payload.muteRules = normalized;
    }
    return payload;
  }
  /**
   * @param {unknown} text
   * @returns {RTSettingsBackupParseResult}
   */
  function parseSettingsBackup(text) {
    if (typeof text !== 'string' || !text.trim() || text.length > 524288)
      return { ok: false, error: 'Settings backup file is empty or too large.' };
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: 'Selected file is not valid JSON.' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return { ok: false, error: 'Unexpected settings backup format.' };
    if (parsed.app != null && parsed.app !== 'Reddit Tweaks')
      return { ok: false, error: 'Backup belongs to another application.' };
    if (
      parsed.schema !== 1 ||
      !parsed.settings ||
      typeof parsed.settings !== 'object' ||
      Array.isArray(parsed.settings)
    )
      return { ok: false, error: 'Unsupported or invalid settings backup schema.' };
    const filtered = Object.create(null);
    let recognized = 0;
    for (const key of Object.keys(SETTINGS_DEFAULTS)) {
      if (Object.hasOwn(parsed.settings, key)) {
        filtered[key] = parsed.settings[key];
        recognized++;
      }
    }
    if (!recognized) return { ok: false, error: 'No recognizable Reddit Tweaks settings found in backup.' };
    const muteRules =
      parsed.muteRules && typeof parsed.muteRules === 'object' && globalThis.RTMuteModel?.normalizeStore
        ? globalThis.RTMuteModel.normalizeStore(parsed.muteRules)
        : null;
    return {
      ok: true,
      settings: normalizeSettings(filtered),
      keyCount: recognized,
      ...(muteRules ? { muteRules } : {})
    };
  }
  // Whether a feature is on there. A surface it has no choice for (a post's own page) follows the rest of them.
  /**
   * @param {Partial<RTSettings> | null | undefined} settings
   * @param {string} prefix
   * @param {string} surface
   */
  function surfaceOn(settings, prefix, surface) {
    const key = prefix + surface[0].toUpperCase() + surface.slice(1);
    if (Object.hasOwn(SETTINGS_DEFAULTS, key)) return settings?.[key] ?? SETTINGS_DEFAULTS[key];
    return ['Home', 'Subreddits', 'Profiles', 'Search'].some((surface) => {
      const name = prefix + surface;
      return Object.hasOwn(SETTINGS_DEFAULTS, name) && (settings?.[name] ?? SETTINGS_DEFAULTS[name]);
    });
  }
  return {
    surfaceOn,
    SETTINGS_SCHEMA,
    SETTINGS_DEFAULTS,
    BOOT_SETTING_KEYS,
    SETTINGS_CONFLICTS,
    VIDEO_DEFAULTS,
    HISTORY_LIMITS,
    normalizeSettings,
    resolveSettingsConflicts,
    effectiveSettings,
    exportSettingsPayload,
    parseSettingsBackup,
    videoSettings
  };
}
