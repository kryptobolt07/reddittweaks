/* Settings compatibility for content scripts, the worker and the popup. */

import { str } from './post-model.js';

export function createPostSettings() {
  const Runtime = globalThis.RTRuntime;
  const HISTORY_LIMITS = Runtime?.HISTORY_LIMITS || Object.freeze([]);
  const SETTINGS_SCHEMA = Runtime?.SETTINGS_SCHEMA || Object.freeze({});
  const BOOT_SETTING_KEYS = Runtime?.BOOT_SETTING_KEYS || Object.freeze(new Set<string>());
  const VIDEO_DEFAULTS = Runtime?.VIDEO_DEFAULTS || (Object.freeze({}) as Readonly<RTVideoSettings>);
  const SETTINGS_DEFAULTS = Runtime?.SETTINGS_DEFAULTS || (Object.freeze({}) as Readonly<RTSettings>);
  const normalizeSettings = Runtime?.normalizeSettings || (() => ({}) as RTSettings);
  const videoSettings = Runtime?.videoSettings || (() => ({}) as RTVideoSettings);
  // Strip share tracking without resolving URLs or touching message/clipboard contents that are not a single URL.
  const SETTINGS_CONFLICTS = Object.freeze([
    Object.freeze({
      target: 'autoLoadMoreComments',
      by: 'collapseChildComments',
      kind: 'scoped',
      when: (s: RTSettings) => s.collapseChildComments === true && s.autoLoadMoreComments === true,
      message: 'Top-level batches only while Collapse child comments is on.'
    }),
    Object.freeze({
      target: 'backToTop',
      by: 'commentJump',
      kind: 'scoped',
      when: (s: RTSettings) => s.commentJump !== 'off' && s.backToTop === true,
      message: 'Combines into the Comment jump pill on post pages.'
    }),
    Object.freeze({
      target: 'commentJump',
      by: 'smoothComments',
      kind: 'scoped',
      when: (s: RTSettings) => s.smoothComments === true && s.commentJump !== 'off',
      message: 'Automatically reveals virtualized comments before scrolling.'
    }),
    Object.freeze({
      target: 'unreadComments',
      by: 'collapseChildComments',
      kind: 'scoped',
      when: (s: RTSettings) => s.collapseChildComments === true && s.unreadComments === true,
      message: 'Shows +N new on collapsed reply headers while paired with Collapse child comments.'
    })
  ]);
  function resolveSettingsConflicts(
    raw?: Record<string, unknown> | RTSettings | null,
    rules: readonly RTSettingsConflictRule[] = SETTINGS_CONFLICTS
  ): RTSettingsConflict[] {
    const normalized = normalizeSettings(raw),
      active: RTSettingsConflict[] = [];
    for (const rule of (Array.isArray(rules) ? rules : []) as readonly RTSettingsConflictRule[]) {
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
  function effectiveSettings(
    raw?: Record<string, unknown> | null,
    rules: readonly RTSettingsConflictRule[] = SETTINGS_CONFLICTS
  ) {
    const normalized = normalizeSettings(raw);
    for (const conflict of resolveSettingsConflicts(normalized, rules)) {
      if (conflict.kind === 'paused' && Object.hasOwn(SETTINGS_DEFAULTS, conflict.target)) {
        (normalized as unknown as Record<string, unknown>)[conflict.target] = Object.hasOwn(
          conflict,
          'overrideValue'
        )
          ? conflict.overrideValue
          : SETTINGS_DEFAULTS[conflict.target as keyof RTSettings];
      }
    }
    return normalized;
  }
  function exportSettingsPayload(
    raw?: Record<string, unknown> | null,
    version = '',
    { muteRules = null }: { muteRules?: Record<string, unknown> | null } = {}
  ): RTSettingsBackupPayload {
    const payload: RTSettingsBackupPayload = {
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
  function parseSettingsBackup(text: unknown): RTSettingsBackupParseResult {
    if (typeof text !== 'string' || !text.trim() || text.length > 524288)
      return { ok: false, error: 'Settings backup file is empty or too large.' };
    let parsed: { app?: unknown; schema?: unknown; settings?: Record<string, unknown>; muteRules?: unknown };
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
    const filtered: Record<string, unknown> = Object.create(null);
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
  function surfaceOn(settings: Partial<RTSettings> | null | undefined, prefix: string, surface: string) {
    const key = (prefix + surface[0].toUpperCase() + surface.slice(1)) as keyof RTSettings;
    if (Object.hasOwn(SETTINGS_DEFAULTS, key)) return settings?.[key] ?? SETTINGS_DEFAULTS[key];
    return ['Home', 'Subreddits', 'Profiles', 'Search'].some((surface) => {
      const name = (prefix + surface) as keyof RTSettings;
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
