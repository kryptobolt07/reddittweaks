/* Stateless helpers shared across extension script contexts. */
(() => {
  'use strict';
  if (globalThis.RTRuntime) return;

  /**
   * @param {Element | null | undefined} app
   * @returns {string}
   */
  function accountFromApp(app) {
    if (app?.getAttribute('user-logged-in') !== 'true') return '';
    const id = app.getAttribute('logged-in-user-id') || '';
    return /^t2_[a-z0-9]{1,13}$/i.test(id) ? id.toLowerCase() : '';
  }

  /**
   * @param {Document} [doc]
   * @returns {string}
   */
  function account(doc = globalThis.document) {
    return accountFromApp(doc.querySelector('shreddit-app'));
  }

  /**
   * @param {string} html
   * @param {Document | null} [doc]
   * @returns {Document}
   */
  function parseHtml(html, doc) {
    const Parser = doc?.defaultView?.DOMParser || globalThis.DOMParser;
    return new Parser().parseFromString(html, 'text/html');
  }

  // The caller adopts the inert element after setting its allowed attributes or validating its source.
  /**
   * @param {Document | null | undefined} doc
   * @param {string} html
   * @returns {Element | null}
   */
  function parseElement(doc, html) {
    return parseHtml(html, doc).body.firstElementChild;
  }

  // Viewed-posts History: 20 is Reddit's own limit (nothing recorded); 0 means no limit.
  /** @type {readonly RTHistoryLimit[]} */
  const HISTORY_LIMITS = Object.freeze([20, 100, 500, 1000, 5000, 0]);
  const NAV_MODES = Object.freeze(['default', 'scroll', 'hidden']);
  const MEDIA_START_MODES = Object.freeze(['default', 'autoplay', 'preview', 'play']);

  const mapMediaStart = (value) =>
    MEDIA_START_MODES.includes(value)
      ? value
      : value === 'hover' || value === 'stop'
        ? 'preview'
        : value === 'reddit'
          ? 'default'
          : null;

  const bool = (def, extra) => Object.freeze({ type: 'boolean', default: def, bootMirror: true, ...extra });
  const choice = (def, values, extra) =>
    Object.freeze({
      type: 'enum',
      default: def,
      values: Object.freeze([...values]),
      bootMirror: true,
      ...extra
    });
  const numChoice = (def, values, extra) =>
    Object.freeze({
      type: 'number',
      default: def,
      values: Object.freeze([...values]),
      bootMirror: true,
      ...extra
    });
  const intRange = (def, min, max, extra) =>
    Object.freeze({ type: 'integer', default: def, min, max, bootMirror: true, ...extra });

  // Single declarative source of truth for every user setting.
  // Videos & Embeds entries default to passive ('default'/'muted'/'off'/'auto'/false) so fresh installs
  // leave Reddit & third-party embeds untouched; legacy 0.46-0.54 explicit choices migrate cleanly.
  const SETTINGS_SCHEMA = Object.freeze({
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
    visualClick: choice('post', ['post', 'viewer', 'inline']),
    visualSearchMediaButton: bool(false),
    visualNsfw: bool(false),
    reverseImageSearch: bool(false),
    reverseEntry: choice('both', ['both', 'menu', 'lens']),
    reverseCopyFrame: choice('manual', ['manual', 'off']),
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
    commentThreadlines: choice('off', ['off', 'classic', 'muted', 'autumn']),
    commentThreadlinesCvd: bool(false),
    commentJump: choice('off', ['off', 'easy', 'pro']),
    commentJumpSide: choice('right', ['right', 'left']),
    backToTop: bool(false),
    backForwardLoadingBar: bool(true),
    collapseAutoMod: bool(false),
    collapseChildComments: bool(false),
    autoLoadMoreComments: bool(false),
    betterComposer: bool(false),
    cardTextSelect: bool(true),
    unreadComments: bool(false),
    unreadFeedBadge: bool(true),
    unreadDimVisited: choice('visited', ['visited', 'accent', 'dim', 'both', 'off'], {
      normalize: (raw, entry) =>
        entry.values.includes(raw?.unreadDimVisited)
          ? raw.unreadDimVisited
          : raw?.unreadDimVisited === true
            ? 'dim'
            : raw?.unreadDimVisited === false
              ? 'off'
              : entry.default
    }),
    unreadUnvisitedTheme: choice('match', ['match', 'gold', 'amber', 'teal', 'blue']),
    unreadBadgeHome: bool(true),
    unreadBadgeSubreddits: bool(true),
    unreadBadgeProfiles: bool(true),
    unreadBadgeSearch: bool(true),
    unreadMarkHome: bool(true),
    unreadMarkSubreddits: bool(true),
    unreadMarkProfiles: bool(false),
    unreadMarkSearch: bool(true),
    unreadDefaultMode: choice('lastVisit', ['lastVisit', '15m', '1h', '6h', '24h', 'off']),
    unreadTheme: choice('gold', ['gold', 'amber', 'teal', 'blue']),
    unreadSkipOwn: bool(true),
    unreadTrackPrivate: bool(false),
    unreadRetentionDays: numChoice(30, [7, 30, 90, -1]),
    unreadVisitLimit: intRange(5, 1, 15),
    contentMuting: bool(false),
    muteCommentAction: choice('placeholder', ['placeholder', 'collapse', 'hide']),
    muteCommentReplies: choice('keep', ['keep', 'collapse', 'hide']),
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
    historyLimit: choice(20, HISTORY_LIMITS),
    // Before this choice existed, a longer History kept NSFW posts too: that stays until it is turned off.
    historyNsfw: bool(false, {
      normalize: (raw) =>
        typeof raw?.historyNsfw === 'boolean'
          ? raw.historyNsfw
          : HISTORY_LIMITS.includes(raw?.historyLimit) && raw.historyLimit !== 20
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
    navHome: choice('scroll', NAV_MODES, { group: 'nav' }),
    navFeeds: choice('default', NAV_MODES, { group: 'nav' }),
    navCommunity: choice('default', NAV_MODES, { group: 'nav' }),
    navPost: choice('scroll', NAV_MODES, { group: 'nav' }),
    navProfile: choice('default', NAV_MODES, { group: 'nav' }),
    navSearch: choice('default', NAV_MODES, { group: 'nav' }),
    videoStart: choice('default', MEDIA_START_MODES, {
      group: 'video',
      normalize: (raw) =>
        mapMediaStart(raw?.videoStart) ??
        mapMediaStart(raw?.videoStartTouch) ??
        (raw?.videoPreviewsInView === true ? 'preview' : 'default')
    }),
    embedStart: choice('default', MEDIA_START_MODES, {
      group: 'video',
      normalize: (raw) => mapMediaStart(raw?.embedStart) ?? mapMediaStart(raw?.embedStartTouch) ?? 'default'
    }),
    gifStart: choice('default', MEDIA_START_MODES, {
      group: 'video',
      normalize: (raw) => mapMediaStart(raw?.gifStart) ?? mapMediaStart(raw?.gifStartTouch) ?? 'default'
    }),
    mediaClickAction: choice('default', ['default', 'inline', 'open', 'fullscreen'], {
      group: 'video',
      normalize: (raw, entry) =>
        entry.values.includes(raw?.mediaClickAction)
          ? raw.mediaClickAction
          : ['muted', 'sound', 'here'].includes(raw?.videoPreviewClick) ||
              raw?.videoPreviewClickPlays === true
            ? 'inline'
            : raw?.videoPreviewClick === 'open'
              ? 'open'
              : entry.default
    }),
    clickAudio: choice('muted', ['muted', 'unmute'], {
      group: 'video',
      normalize: (raw, entry) =>
        entry.values.includes(raw?.clickAudio)
          ? raw.clickAudio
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
    embedBlockLinks: choice('off', ['off', 'feed', 'posts', 'both'], { group: 'video' }),
    singleVideo: bool(false, { group: 'video' }),
    volumeMemory: bool(false, { group: 'video' }),
    videoScrollAway: choice('default', ['default', 'pause', 'mini'], { group: 'video' }),
    videoOpenPost: choice('default', ['default', 'position', 'start'], {
      group: 'video',
      normalize: (raw, entry) =>
        entry.values.includes(raw?.videoOpenPost)
          ? raw.videoOpenPost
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
    cardClickAudio: choice('keep', ['keep', 'muted', 'unmute'], { group: 'video' }),
    // A post's own video when the post is the page the tab first loaded (link, new tab, reload).
    videoDirectOpen: choice('default', ['default', 'muted', 'sound', 'paused'], { group: 'video' }),
    holdFor2x: bool(false, { group: 'video' }),
    loopPolicy: choice('default', ['default', 'always', 'never', 'short'], { group: 'video' }),
    streamQuality: choice('auto', ['auto', 'max', 'saver'], { group: 'video' })
  });

  function freezeSet(values) {
    const set = new Set(values);
    const deny = () => {
      throw new TypeError('BOOT_SETTING_KEYS is immutable');
    };
    Object.defineProperties(set, {
      add: { value: deny },
      delete: { value: deny },
      clear: { value: deny }
    });
    return Object.freeze(set);
  }

  function normalizeEntry(key, entry, raw) {
    if (typeof entry.normalize === 'function') return entry.normalize(raw, entry);
    const value = raw?.[key];
    if (entry.type === 'boolean') return entry.default ? value !== false : value === true;
    if (entry.type === 'enum') return entry.values.includes(value) ? value : entry.default;
    if (entry.type === 'number') {
      if (value === null || value === undefined || value === '' || typeof value === 'boolean')
        return entry.default;
      const n = Number(value);
      return entry.values.includes(n) ? n : entry.default;
    }
    if (entry.type === 'integer') {
      if (value === null || value === undefined || value === '' || typeof value === 'boolean')
        return entry.default;
      const n = Number(value);
      return Number.isInteger(n) && n >= entry.min && n <= entry.max ? n : entry.default;
    }
    return entry.default;
  }

  /**
   * @param {RTSettingsSchema} schema
   * @returns {RTSettingsRegistry}
   */
  function deriveSettingsRegistry(schema) {
    const entries = Object.entries(schema);
    /** @type {Record<string, any>} */
    const defaults = {};
    /** @type {Record<string, any>} */
    const videoDefaults = {};
    const videoEntries = [];
    const bootKeys = [];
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
      SETTINGS_DEFAULTS: /** @type {Readonly<RTSettings>} */ (Object.freeze(defaults)),
      VIDEO_DEFAULTS: /** @type {Readonly<RTVideoSettings>} */ (Object.freeze(videoDefaults)),
      BOOT_SETTING_KEYS: freezeSet(bootKeys),
      /**
       * @param {Record<string, any> | null} [raw]
       * @returns {RTSettings}
       */
      normalizeSettings(raw) {
        /** @type {Record<string, any>} */
        const out = {};
        for (const [key, entry] of entries) out[key] = normalizeEntry(key, entry, raw);
        return /** @type {RTSettings} */ (out);
      },
      /**
       * @param {Record<string, any> | null} [raw]
       * @returns {RTVideoSettings}
       */
      videoSettings(raw) {
        /** @type {Record<string, any>} */
        const out = {};
        for (const [key, entry] of videoEntries) out[key] = normalizeEntry(key, entry, raw);
        return /** @type {RTVideoSettings} */ (out);
      }
    });
  }

  const registry = deriveSettingsRegistry(SETTINGS_SCHEMA);

  globalThis.RTRuntime = Object.freeze({
    SETTINGS_STORAGE_KEY: 'rt-settings-v1',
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
})();
