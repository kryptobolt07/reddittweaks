/* Declarative single source of truth for all Reddit Tweaks user settings. */

export type SettingType = 'boolean' | 'enum' | 'number' | 'integer';
export type SettingName = keyof RTSettings;
export type RawSettings = Record<string, unknown> | null | undefined;

export interface SettingDef<T = unknown> {
  readonly type: SettingType;
  readonly default: T;
  readonly values?: readonly T[];
  readonly min?: number;
  readonly max?: number;
  readonly bootMirror?: boolean;
  readonly group?: string;
  readonly normalize?: (raw: RawSettings, entry: SettingDef<T>) => T;
}

type SettingExtra<T> = Partial<Pick<SettingDef<T>, 'bootMirror' | 'group' | 'normalize'>>;

// Viewed-posts History: 20 is Reddit's own limit (nothing recorded); 0 means no limit.
export const HISTORY_LIMITS: readonly RTHistoryLimit[] = Object.freeze([20, 100, 500, 1000, 5000, 0]);
export const NAV_MODES: readonly RTNavMode[] = Object.freeze(['default', 'scroll', 'hidden']);
export const MEDIA_START_MODES: readonly RTMediaStartMode[] = Object.freeze([
  'default',
  'autoplay',
  'preview',
  'play'
]);

function mapMediaStart(value: unknown): RTMediaStartMode | null {
  if (typeof value === 'string' && (MEDIA_START_MODES as readonly string[]).includes(value)) {
    return value as RTMediaStartMode;
  }
  if (value === 'hover' || value === 'stop') return 'preview';
  if (value === 'reddit') return 'default';
  return null;
}

function bool(def: boolean, extra?: SettingExtra<boolean>): SettingDef<boolean> {
  return Object.freeze({ type: 'boolean', default: def, bootMirror: true, ...extra });
}

function choice<T extends string | number>(
  def: T,
  values: readonly T[],
  extra?: SettingExtra<T>
): SettingDef<T> {
  return Object.freeze({
    type: 'enum',
    default: def,
    values: Object.freeze([...values]),
    bootMirror: true,
    ...extra
  });
}

function numChoice<T extends number>(def: T, values: readonly T[], extra?: SettingExtra<T>): SettingDef<T> {
  return Object.freeze({
    type: 'number',
    default: def,
    values: Object.freeze([...values]),
    bootMirror: true,
    ...extra
  });
}

function intRange(def: number, min: number, max: number, extra?: SettingExtra<number>): SettingDef<number> {
  return Object.freeze({ type: 'integer', default: def, min, max, bootMirror: true, ...extra });
}

// Single declarative source of truth for every user setting.
// Videos & Embeds entries default to passive ('default'/'muted'/'off'/'auto'/false) so fresh installs
// leave Reddit & third-party embeds untouched; legacy 0.46-0.54 explicit choices migrate cleanly.
export const SETTINGS_SCHEMA: Readonly<{ [K in SettingName]: SettingDef<RTSettings[K]> }> = Object.freeze({
  postDiscovery: bool(true),
  feedControls: bool(true),
  blockedProfiles: bool(true),
  // Part of blockedProfiles in earlier versions: follows it until chosen.
  blockedAuthors: bool(true, {
    normalize: (raw) =>
      typeof raw?.blockedAuthors === 'boolean' ? raw.blockedAuthors : raw?.blockedProfiles !== false
  }),
  signedOutSearch: bool(false),
  signedOutOverview: bool(true),
  signedOutComments: bool(true),
  archiveDiscovery: bool(false),
  restoreDeletedContent: bool(true),
  subredditArchive: bool(false),
  subredditArchiveAutomatic: bool(false),
  visualSearch: bool(false),
  visualSearchPostMenu: bool(true),
  visualClick: choice<RTSettings['visualClick']>('post', ['post', 'viewer', 'inline']),
  visualSearchMediaButton: bool(false),
  visualNsfw: bool(false),
  reverseImageSearch: bool(false),
  reverseEntry: choice<RTSettings['reverseEntry']>('both', ['both', 'menu', 'lens']),
  reverseCopyFrame: choice<RTSettings['reverseCopyFrame']>('manual', ['manual', 'off']),
  reverseGoogle: bool(true),
  reverseBing: bool(true),
  reverseYandex: bool(true),
  reverseTineye: bool(true),
  reverseSaucenao: bool(false),
  reverseTracemoe: bool(false),
  reverseCopyseeker: bool(false),
  reverseAscii2d: bool(false),
  reverseIqdb: bool(false),
  reverseAnimetrace: bool(false),
  reverseImgops: bool(false),
  reverseFotoforensics: bool(false),
  cleanShareLinks: bool(false),
  stopAutoTranslation: bool(false),
  commentThreadlines: choice<RTSettings['commentThreadlines']>('off', ['off', 'classic', 'muted', 'autumn']),
  commentThreadlinesCvd: bool(false),
  commentJump: choice<RTSettings['commentJump']>('off', ['off', 'easy', 'pro']),
  commentJumpSide: choice<RTSettings['commentJumpSide']>('right', ['right', 'left']),
  backToTop: bool(false),
  // 'on' leaves Reddit's own bar for opening pages; the rest add ours on Back and/or Forward; 'off' hides Reddit's too.
  loadingBar: choice<RTSettings['loadingBar']>('on', ['on', 'both', 'back', 'forward', 'off']),
  collapseAutoMod: bool(false),
  collapseChildComments: bool(false),
  autoLoadMoreComments: bool(false),
  betterComposer: bool(false),
  cardTextSelect: bool(true),
  unreadComments: bool(false),
  unreadFeedBadge: bool(true),
  unreadDimVisited: choice<RTSettings['unreadDimVisited']>(
    'visited',
    ['visited', 'accent', 'dim', 'both', 'off'],
    {
      normalize: (raw, entry) =>
        entry.values?.includes(raw?.unreadDimVisited as RTSettings['unreadDimVisited'])
          ? (raw?.unreadDimVisited as RTSettings['unreadDimVisited'])
          : raw?.unreadDimVisited === true
            ? 'dim'
            : raw?.unreadDimVisited === false
              ? 'off'
              : entry.default
    }
  ),
  unreadUnvisitedTheme: choice<RTSettings['unreadUnvisitedTheme']>('match', [
    'match',
    'gold',
    'amber',
    'teal',
    'blue'
  ]),
  unreadBadgeHome: bool(true),
  unreadBadgeSubreddits: bool(true),
  unreadBadgeProfiles: bool(true),
  unreadBadgeSearch: bool(true),
  unreadMarkHome: bool(true),
  unreadMarkSubreddits: bool(true),
  unreadMarkProfiles: bool(false),
  unreadMarkSearch: bool(true),
  unreadDefaultMode: choice<RTSettings['unreadDefaultMode']>('lastVisit', [
    'lastVisit',
    '15m',
    '1h',
    '6h',
    '24h',
    'off'
  ]),
  unreadTheme: choice<RTSettings['unreadTheme']>('gold', ['gold', 'amber', 'teal', 'blue']),
  unreadSkipOwn: bool(true),
  unreadTrackPrivate: bool(false),
  unreadRetentionDays: numChoice<RTUnreadRetentionDays>(30, [7, 30, 90, -1]),
  unreadVisitLimit: intRange(5, 1, 15),
  contentMuting: bool(false),
  muteCommentAction: choice<RTSettings['muteCommentAction']>('placeholder', [
    'placeholder',
    'collapse',
    'hide'
  ]),
  muteCommentReplies: choice<RTSettings['muteCommentReplies']>('keep', ['keep', 'collapse', 'hide']),
  muteShowPeek: bool(true),
  muteHidePostBody: bool(false),
  muteSelection: bool(true),
  muteHome: bool(true),
  muteSubreddits: bool(true),
  muteProfiles: bool(true),
  muteSearch: bool(true),
  muteComments: bool(true),
  modUnapprovedFilter: bool(true),
  raffles: bool(false),
  downloadMedia: bool(true),
  ownRemoval: bool(false),
  removalCheckRecent: bool(true),
  removalCheckOlder: bool(true),
  removalFollowUps: bool(true),
  removalCheckBrowsing: bool(true),
  removalCheckOnOpen: bool(true),
  removalCheckOnScroll: bool(true),
  removalShowCardStatus: bool(true),
  removalNotifications: bool(false),
  removalNotify: bool(false),
  historyLimit: choice<RTHistoryLimit>(20, HISTORY_LIMITS),
  // Before this choice existed, a longer History kept NSFW posts too: that stays until it is turned off.
  historyNsfw: bool(false, {
    normalize: (raw) =>
      typeof raw?.historyNsfw === 'boolean'
        ? raw.historyNsfw
        : HISTORY_LIMITS.includes(raw?.historyLimit as RTHistoryLimit) && raw?.historyLimit !== 20
  }),
  historyNsfwTab: bool(true),
  historyNsfwRecent: bool(false),
  smoothFeeds: bool(true),
  smoothHome: bool(true),
  smoothSubreddits: bool(true),
  smoothProfiles: bool(true),
  smoothSearch: bool(true),
  smoothComments: bool(false),
  hideMatureOverlay: bool(true),
  revealNsfwPostMedia: bool(false),
  chatSearch: bool(true),
  fasterChatSync: bool(false),
  // Phone navigation bar per page group: Reddit's own ('default'), hidden while scrolling down ('scroll'), or 'hidden'.
  navHome: choice<RTNavMode>('scroll', NAV_MODES, { group: 'nav' }),
  navFeeds: choice<RTNavMode>('default', NAV_MODES, { group: 'nav' }),
  navCommunity: choice<RTNavMode>('default', NAV_MODES, { group: 'nav' }),
  navPost: choice<RTNavMode>('scroll', NAV_MODES, { group: 'nav' }),
  navProfile: choice<RTNavMode>('default', NAV_MODES, { group: 'nav' }),
  navSearch: choice<RTNavMode>('default', NAV_MODES, { group: 'nav' }),
  videoStart: choice<RTMediaStartMode>('default', MEDIA_START_MODES, {
    group: 'video',
    normalize: (raw) =>
      mapMediaStart(raw?.videoStart) ??
      mapMediaStart(raw?.videoStartTouch) ??
      (raw?.videoPreviewsInView === true ? 'preview' : 'default')
  }),
  embedStart: choice<RTMediaStartMode>('default', MEDIA_START_MODES, {
    group: 'video',
    normalize: (raw) => mapMediaStart(raw?.embedStart) ?? mapMediaStart(raw?.embedStartTouch) ?? 'default'
  }),
  gifStart: choice<RTMediaStartMode>('default', MEDIA_START_MODES, {
    group: 'video',
    normalize: (raw) => mapMediaStart(raw?.gifStart) ?? mapMediaStart(raw?.gifStartTouch) ?? 'default'
  }),
  mediaClickAction: choice<RTSettings['mediaClickAction']>(
    'default',
    ['default', 'inline', 'open', 'fullscreen'],
    {
      group: 'video',
      normalize: (raw, entry) =>
        entry.values?.includes(raw?.mediaClickAction as RTSettings['mediaClickAction'])
          ? (raw?.mediaClickAction as RTSettings['mediaClickAction'])
          : ['muted', 'sound', 'here'].includes(String(raw?.videoPreviewClick ?? '')) ||
              raw?.videoPreviewClickPlays === true
            ? 'inline'
            : raw?.videoPreviewClick === 'open'
              ? 'open'
              : entry.default
    }
  ),
  clickAudio: choice<RTSettings['clickAudio']>('muted', ['muted', 'unmute'], {
    group: 'video',
    normalize: (raw, entry) =>
      entry.values?.includes(raw?.clickAudio as RTSettings['clickAudio'])
        ? (raw?.clickAudio as RTSettings['clickAudio'])
        : raw?.videoPreviewClick === 'muted'
          ? 'muted'
          : raw?.videoPreviewClick === 'sound'
            ? 'unmute'
            : (raw?.videoPreviewClick === 'here' || raw?.videoPreviewClickPlays === true) &&
                raw?.videoUnmutePreview !== false
              ? 'unmute'
              : raw?.videoUnmutePreview === true
                ? 'unmute'
                : entry.default
  }),
  embedBlockLinks: choice<RTSettings['embedBlockLinks']>('off', ['off', 'feed', 'posts', 'both'], {
    group: 'video'
  }),
  singleVideo: bool(false, { group: 'video' }),
  volumeMemory: bool(false, { group: 'video' }),
  videoScrollAway: choice<RTSettings['videoScrollAway']>('default', ['default', 'pause', 'mini'], {
    group: 'video'
  }),
  videoOpenPost: choice<RTSettings['videoOpenPost']>('default', ['default', 'position', 'start'], {
    group: 'video',
    normalize: (raw, entry) =>
      entry.values?.includes(raw?.videoOpenPost as RTSettings['videoOpenPost'])
        ? (raw?.videoOpenPost as RTSettings['videoOpenPost'])
        : raw?.videoOpenPost === 'reddit'
          ? 'default'
          : raw?.videoOpenPost === 'continue'
            ? raw?.videoPreviewFrom === 'start' || raw?.videoPreviewRestart === true
              ? 'start'
              : 'position'
            : raw?.videoPreviewFrom === 'start' || raw?.videoPreviewRestart === true
              ? 'start'
              : entry.default
  }),
  cardClickAudio: choice<RTSettings['cardClickAudio']>('keep', ['keep', 'muted', 'unmute'], {
    group: 'video'
  }),
  // A post's own video when the post is the page the tab first loaded (link, new tab, reload).
  videoDirectOpen: choice<RTSettings['videoDirectOpen']>('default', ['default', 'muted', 'sound', 'paused'], {
    group: 'video'
  }),
  holdFor2x: bool(false, { group: 'video' }),
  loopPolicy: choice<RTSettings['loopPolicy']>('default', ['default', 'always', 'never', 'short'], {
    group: 'video'
  }),
  streamQuality: choice<RTSettings['streamQuality']>('auto', ['auto', 'max', 'saver'], { group: 'video' })
});

function freezeSet(values: Iterable<string>): ReadonlySet<string> {
  const set = new Set(values);
  const deny = (): never => {
    throw new TypeError('BOOT_SETTING_KEYS is immutable');
  };
  Object.defineProperties(set, {
    add: { value: deny },
    delete: { value: deny },
    clear: { value: deny }
  });
  return Object.freeze(set);
}

function normalizeEntry(key: string, entry: RTSettingsSchemaEntry, raw: RawSettings): unknown {
  if (typeof entry.normalize === 'function') return entry.normalize(raw, entry);
  const value = raw?.[key];
  if (entry.type === 'boolean') return entry.default ? value !== false : value === true;
  if (entry.type === 'enum') return entry.values?.includes(value) ? value : entry.default;
  if (entry.type === 'number') {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
      return entry.default;
    }
    const n = Number(value);
    return entry.values?.includes(n) ? n : entry.default;
  }
  if (entry.type === 'integer') {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
      return entry.default;
    }
    const n = Number(value);
    return Number.isInteger(n) && n >= (entry.min ?? -Infinity) && n <= (entry.max ?? Infinity)
      ? n
      : entry.default;
  }
  return entry.default;
}

export function deriveSettingsRegistry(schema: RTSettingsSchema): RTSettingsRegistry {
  const entries = Object.entries(schema);
  const defaults: Record<string, unknown> = {};
  const videoDefaults: Record<string, unknown> = {};
  const videoEntries: Array<[string, RTSettingsSchemaEntry]> = [];
  const bootKeys: string[] = [];

  for (const [key, entry] of entries) {
    defaults[key] = entry.default;
    if (entry.group === 'video') {
      videoDefaults[key] = entry.default;
      videoEntries.push([key, entry]);
    }
    if (entry.bootMirror !== false) bootKeys.push(key);
  }

  return Object.freeze({
    SETTINGS_SCHEMA: Object.freeze(schema),
    SETTINGS_DEFAULTS: Object.freeze(defaults) as unknown as Readonly<RTSettings>,
    VIDEO_DEFAULTS: Object.freeze(videoDefaults) as unknown as Readonly<RTVideoSettings>,
    BOOT_SETTING_KEYS: freezeSet(bootKeys),
    normalizeSettings(raw?: RawSettings): RTSettings {
      const out: Record<string, unknown> = {};
      for (const [key, entry] of entries) out[key] = normalizeEntry(key, entry, raw);
      return out as unknown as RTSettings;
    },
    videoSettings(raw?: RawSettings): RTVideoSettings {
      const out: Record<string, unknown> = {};
      for (const [key, entry] of videoEntries) out[key] = normalizeEntry(key, entry, raw);
      return out as unknown as RTVideoSettings;
    }
  });
}
