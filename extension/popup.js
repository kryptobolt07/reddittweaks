const SETTINGS_KEY = globalThis.RTRuntime.SETTINGS_STORAGE_KEY;
const FALLBACK_HISTORY_LIMITS = [20, 100, 500, 1000, 5000, 0];
const FALLBACK_VIDEO_DEFAULTS = {
  videoStart: 'default',
  embedStart: 'default',
  gifStart: 'default',
  mediaClickAction: 'default',
  clickAudio: 'muted',
  embedBlockLinks: 'off',
  singleVideo: false,
  volumeMemory: false,
  videoScrollAway: 'default',
  videoOpenPost: 'default',
  cardClickAudio: 'keep',
  videoDirectOpen: 'default',
  holdFor2x: false,
  loopPolicy: 'default',
  streamQuality: 'auto'
};
const FALLBACK_SETTINGS_DEFAULTS = {
  postDiscovery: true,
  feedControls: true,
  blockedProfiles: true,
  blockedAuthors: true,
  signedOutSearch: false,
  signedOutOverview: true,
  signedOutComments: true,
  archiveDiscovery: false,
  restoreDeletedContent: true,
  subredditArchive: false,
  subredditArchiveAutomatic: false,
  visualSearch: false,
  visualSearchPostMenu: true,
  visualClick: 'post',
  visualSearchMediaButton: false,
  visualNsfw: false,
  reverseImageSearch: false,
  reverseEntry: 'both',
  reverseCopyFrame: 'manual',
  reverseGoogle: true,
  reverseBing: true,
  reverseYandex: true,
  reverseTineye: true,
  reverseSaucenao: false,
  reverseTracemoe: false,
  reverseCopyseeker: false,
  reverseAscii2d: false,
  reverseIqdb: false,
  reverseAnimetrace: false,
  reverseImgops: false,
  reverseFotoforensics: false,
  cleanShareLinks: false,
  stopAutoTranslation: false,
  commentThreadlines: 'off',
  commentThreadlinesCvd: false,
  commentJump: 'off',
  commentJumpSide: 'right',
  backToTop: false,
  backForwardLoadingBar: true,
  collapseAutoMod: false,
  collapseChildComments: false,
  autoLoadMoreComments: false,
  betterComposer: false,
  cardTextSelect: true,
  unreadComments: false,
  unreadFeedBadge: true,
  unreadDimVisited: 'visited',
  unreadUnvisitedTheme: 'match',
  unreadBadgeHome: true,
  unreadBadgeSubreddits: true,
  unreadBadgeProfiles: true,
  unreadBadgeSearch: true,
  unreadMarkHome: true,
  unreadMarkSubreddits: true,
  unreadMarkProfiles: false,
  unreadMarkSearch: true,
  unreadDefaultMode: 'lastVisit',
  unreadTheme: 'gold',
  unreadSkipOwn: true,
  unreadTrackPrivate: false,
  unreadRetentionDays: 30,
  unreadVisitLimit: 5,
  contentMuting: false,
  muteCommentAction: 'placeholder',
  muteCommentReplies: 'keep',
  muteShowPeek: true,
  muteHidePostBody: false,
  muteSelection: true,
  muteHome: true,
  muteSubreddits: true,
  muteProfiles: true,
  muteSearch: true,
  muteComments: true,
  modUnapprovedFilter: true,
  raffles: false,
  downloadMedia: true,
  ownRemoval: false,
  removalCheckRecent: true,
  removalCheckOlder: true,
  removalFollowUps: true,
  removalCheckBrowsing: true,
  removalCheckOnOpen: true,
  removalCheckOnScroll: true,
  removalShowCardStatus: true,
  removalNotifications: false,
  removalNotify: false,
  historyLimit: 20,
  historyNsfw: false,
  historyNsfwTab: true,
  historyNsfwRecent: false,
  smoothFeeds: true,
  smoothHome: true,
  smoothSubreddits: true,
  smoothProfiles: true,
  smoothSearch: true,
  smoothComments: false,
  hideMatureOverlay: true,
  revealNsfwPostMedia: false,
  chatSearch: true,
  fasterChatSync: false,
  navHome: 'scroll',
  navFeeds: 'default',
  navCommunity: 'default',
  navPost: 'scroll',
  navProfile: 'default',
  navSearch: 'default',
  ...FALLBACK_VIDEO_DEFAULTS
};
function fallbackNormalizeSettings(raw) {
  const starts = ['default', 'autoplay', 'preview', 'play'];
  const mapStart = (v) =>
    starts.includes(v) ? v : v === 'hover' || v === 'stop' ? 'preview' : v === 'reddit' ? 'default' : null;
  const pick = (k, allowed, fb) => (allowed.includes(raw?.[k]) ? raw[k] : fb);
  return {
    postDiscovery: raw?.postDiscovery !== false,
    feedControls: raw?.feedControls !== false,
    blockedProfiles: raw?.blockedProfiles !== false,
    blockedAuthors:
      typeof raw?.blockedAuthors === 'boolean' ? raw.blockedAuthors : raw?.blockedProfiles !== false,
    signedOutSearch: raw?.signedOutSearch === true,
    signedOutOverview: raw?.signedOutOverview !== false,
    signedOutComments: raw?.signedOutComments !== false,
    archiveDiscovery: raw?.archiveDiscovery === true,
    restoreDeletedContent: raw?.restoreDeletedContent !== false,
    subredditArchive: raw?.subredditArchive === true,
    subredditArchiveAutomatic: raw?.subredditArchiveAutomatic === true,
    visualSearch: raw?.visualSearch === true,
    visualSearchPostMenu: raw?.visualSearchPostMenu !== false,
    visualClick: pick('visualClick', ['post', 'viewer', 'inline'], 'post'),
    visualSearchMediaButton: raw?.visualSearchMediaButton === true,
    visualNsfw: raw?.visualNsfw === true,
    reverseImageSearch: raw?.reverseImageSearch === true,
    reverseEntry: pick('reverseEntry', ['both', 'menu', 'lens'], 'both'),
    reverseCopyFrame: raw?.reverseCopyFrame === 'off' ? 'off' : 'manual',
    reverseGoogle: raw?.reverseGoogle !== false,
    reverseBing: raw?.reverseBing !== false,
    reverseYandex: raw?.reverseYandex !== false,
    reverseTineye: raw?.reverseTineye !== false,
    reverseSaucenao: raw?.reverseSaucenao === true,
    reverseTracemoe: raw?.reverseTracemoe === true,
    reverseCopyseeker: raw?.reverseCopyseeker === true,
    reverseAscii2d: raw?.reverseAscii2d === true,
    reverseIqdb: raw?.reverseIqdb === true,
    reverseAnimetrace: raw?.reverseAnimetrace === true,
    reverseImgops: raw?.reverseImgops === true,
    reverseFotoforensics: raw?.reverseFotoforensics === true,
    cleanShareLinks: raw?.cleanShareLinks === true,
    stopAutoTranslation: raw?.stopAutoTranslation === true,
    commentThreadlines: pick('commentThreadlines', ['off', 'classic', 'muted', 'autumn'], 'off'),
    commentThreadlinesCvd: raw?.commentThreadlinesCvd === true,
    commentJump: pick('commentJump', ['off', 'easy', 'pro'], 'off'),
    commentJumpSide: pick('commentJumpSide', ['right', 'left'], 'right'),
    backToTop: raw?.backToTop === true,
    backForwardLoadingBar: raw?.backForwardLoadingBar !== false,
    collapseAutoMod: raw?.collapseAutoMod === true,
    collapseChildComments: raw?.collapseChildComments === true,
    autoLoadMoreComments: raw?.autoLoadMoreComments === true,
    betterComposer: raw?.betterComposer === true,
    cardTextSelect: raw?.cardTextSelect !== false,
    unreadComments: raw?.unreadComments === true,
    unreadFeedBadge: raw?.unreadFeedBadge !== false,
    unreadDimVisited: ['visited', 'accent', 'dim', 'both', 'off'].includes(raw?.unreadDimVisited)
      ? raw.unreadDimVisited
      : raw?.unreadDimVisited === true
        ? 'dim'
        : raw?.unreadDimVisited === false
          ? 'off'
          : 'visited',
    unreadUnvisitedTheme: pick('unreadUnvisitedTheme', ['match', 'gold', 'amber', 'teal', 'blue'], 'match'),
    unreadBadgeHome: raw?.unreadBadgeHome !== false,
    unreadBadgeSubreddits: raw?.unreadBadgeSubreddits !== false,
    unreadBadgeProfiles: raw?.unreadBadgeProfiles !== false,
    unreadBadgeSearch: raw?.unreadBadgeSearch !== false,
    unreadMarkHome: raw?.unreadMarkHome !== false,
    unreadMarkSubreddits: raw?.unreadMarkSubreddits !== false,
    unreadMarkProfiles: raw?.unreadMarkProfiles === true,
    unreadMarkSearch: raw?.unreadMarkSearch !== false,
    muteHome: raw?.muteHome !== false,
    muteSubreddits: raw?.muteSubreddits !== false,
    muteProfiles: raw?.muteProfiles !== false,
    muteSearch: raw?.muteSearch !== false,
    muteComments: raw?.muteComments !== false,
    unreadDefaultMode: pick('unreadDefaultMode', ['lastVisit', '15m', '1h', '6h', '24h', 'off'], 'lastVisit'),
    unreadTheme: pick('unreadTheme', ['gold', 'amber', 'teal', 'blue'], 'gold'),
    unreadSkipOwn: raw?.unreadSkipOwn !== false,
    unreadTrackPrivate: raw?.unreadTrackPrivate === true,
    unreadRetentionDays: [7, 30, 90, -1].includes(Number(raw?.unreadRetentionDays))
      ? Number(raw?.unreadRetentionDays)
      : 30,
    unreadVisitLimit:
      Number.isInteger(Number(raw?.unreadVisitLimit)) &&
      Number(raw.unreadVisitLimit) >= 1 &&
      Number(raw.unreadVisitLimit) <= 15
        ? Number(raw.unreadVisitLimit)
        : FALLBACK_SETTINGS_DEFAULTS.unreadVisitLimit,
    contentMuting: raw?.contentMuting === true,
    muteCommentAction: pick('muteCommentAction', ['placeholder', 'collapse', 'hide'], 'placeholder'),
    muteCommentReplies: pick('muteCommentReplies', ['keep', 'collapse', 'hide'], 'keep'),
    muteShowPeek: raw?.muteShowPeek !== false,
    muteHidePostBody: raw?.muteHidePostBody === true,
    muteSelection: raw?.muteSelection !== false,
    modUnapprovedFilter: raw?.modUnapprovedFilter !== false,
    raffles: raw?.raffles === true,
    downloadMedia: raw?.downloadMedia !== false,
    ownRemoval: raw?.ownRemoval === true,
    removalCheckRecent: raw?.removalCheckRecent !== false,
    removalCheckOlder: raw?.removalCheckOlder !== false,
    removalFollowUps: raw?.removalFollowUps !== false,
    removalCheckBrowsing: raw?.removalCheckBrowsing !== false,
    removalCheckOnOpen: raw?.removalCheckOnOpen !== false,
    removalCheckOnScroll: raw?.removalCheckOnScroll !== false,
    removalShowCardStatus: raw?.removalShowCardStatus !== false,
    removalNotifications: raw?.removalNotifications === true,
    removalNotify: raw?.removalNotify === true,
    historyLimit: FALLBACK_HISTORY_LIMITS.includes(raw?.historyLimit) ? raw.historyLimit : 20,
    historyNsfw:
      typeof raw?.historyNsfw === 'boolean'
        ? raw.historyNsfw
        : FALLBACK_HISTORY_LIMITS.includes(raw?.historyLimit) && raw.historyLimit !== 20,
    historyNsfwTab: raw?.historyNsfwTab !== false,
    historyNsfwRecent: raw?.historyNsfwRecent === true,
    smoothFeeds: raw?.smoothFeeds !== false,
    smoothHome: raw?.smoothHome !== false,
    smoothSubreddits: raw?.smoothSubreddits !== false,
    smoothProfiles: raw?.smoothProfiles !== false,
    smoothSearch: raw?.smoothSearch !== false,
    smoothComments: raw?.smoothComments === true,
    hideMatureOverlay: raw?.hideMatureOverlay !== false,
    revealNsfwPostMedia: raw?.revealNsfwPostMedia === true,
    chatSearch: raw?.chatSearch !== false,
    fasterChatSync: raw?.fasterChatSync === true,
    ...Object.fromEntries(
      Object.entries({
        navHome: 'scroll',
        navFeeds: 'default',
        navCommunity: 'default',
        navPost: 'scroll',
        navProfile: 'default',
        navSearch: 'default'
      }).map(([k, fb]) => [k, pick(k, ['default', 'scroll', 'hidden'], fb)])
    ),
    videoStart:
      mapStart(raw?.videoStart) ??
      mapStart(raw?.videoStartTouch) ??
      (raw?.videoPreviewsInView === true ? 'preview' : 'default'),
    embedStart: mapStart(raw?.embedStart) ?? mapStart(raw?.embedStartTouch) ?? 'default',
    gifStart: mapStart(raw?.gifStart) ?? mapStart(raw?.gifStartTouch) ?? 'default',
    mediaClickAction: pick(
      'mediaClickAction',
      ['default', 'inline', 'open', 'fullscreen'],
      ['muted', 'sound', 'here'].includes(raw?.videoPreviewClick) || raw?.videoPreviewClickPlays === true
        ? 'inline'
        : raw?.videoPreviewClick === 'open'
          ? 'open'
          : 'default'
    ),
    clickAudio: pick(
      'clickAudio',
      ['muted', 'unmute'],
      raw?.videoPreviewClick === 'muted'
        ? 'muted'
        : raw?.videoPreviewClick === 'sound'
          ? 'unmute'
          : (raw?.videoPreviewClick === 'here' || raw?.videoPreviewClickPlays === true) &&
              raw?.videoUnmutePreview !== false
            ? 'unmute'
            : raw?.videoUnmutePreview === true
              ? 'unmute'
              : 'muted'
    ),
    embedBlockLinks: pick('embedBlockLinks', ['off', 'feed', 'posts', 'both'], 'off'),
    singleVideo: raw?.singleVideo === true,
    volumeMemory: raw?.volumeMemory === true,
    videoScrollAway: pick('videoScrollAway', ['default', 'pause', 'mini'], 'default'),
    videoOpenPost: pick(
      'videoOpenPost',
      ['default', 'position', 'start'],
      raw?.videoOpenPost === 'reddit'
        ? 'default'
        : raw?.videoOpenPost === 'continue'
          ? raw?.videoPreviewFrom === 'start' || raw?.videoPreviewRestart === true
            ? 'start'
            : 'position'
          : raw?.videoPreviewFrom === 'start' || raw?.videoPreviewRestart === true
            ? 'start'
            : 'default'
    ),
    cardClickAudio: pick('cardClickAudio', ['keep', 'muted', 'unmute'], 'keep'),
    videoDirectOpen: pick('videoDirectOpen', ['default', 'muted', 'sound', 'paused'], 'default'),
    holdFor2x: raw?.holdFor2x === true,
    loopPolicy: pick('loopPolicy', ['default', 'always', 'never', 'short'], 'default'),
    streamQuality: pick('streamQuality', ['auto', 'max', 'saver'], 'auto')
  };
}
const Model = globalThis.RTPostModel || {
  SETTINGS_DEFAULTS: FALLBACK_SETTINGS_DEFAULTS,
  VIDEO_DEFAULTS: FALLBACK_VIDEO_DEFAULTS,
  HISTORY_LIMITS: FALLBACK_HISTORY_LIMITS,
  normalizeSettings: fallbackNormalizeSettings,
  exportSettingsPayload: (raw, version = '') => ({
    app: 'Reddit Tweaks',
    schema: 1,
    version: String(version || ''),
    exportedAt: new Date().toISOString(),
    settings: fallbackNormalizeSettings(raw)
  }),
  parseSettingsBackup(text) {
    if (typeof text !== 'string' || !text.trim() || text.length > 131072)
      return { ok: false, error: 'Settings backup file is empty or too large.' };
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: 'Selected file is not valid JSON.' };
    }
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      (parsed.app != null && parsed.app !== 'Reddit Tweaks') ||
      parsed.schema !== 1 ||
      !parsed.settings ||
      typeof parsed.settings !== 'object' ||
      Array.isArray(parsed.settings)
    )
      return { ok: false, error: 'Unsupported or invalid settings backup schema.' };
    const filtered = Object.create(null);
    let count = 0;
    for (const k of Object.keys(FALLBACK_SETTINGS_DEFAULTS))
      if (Object.hasOwn(parsed.settings, k)) {
        filtered[k] = parsed.settings[k];
        count++;
      }
    return count
      ? { ok: true, settings: fallbackNormalizeSettings(filtered), keyCount: count }
      : { ok: false, error: 'No recognizable Reddit Tweaks settings found in backup.' };
  }
};
const SETTINGS_DEFAULTS = Model.SETTINGS_DEFAULTS;
const VIDEO_DEFAULTS = Model.VIDEO_DEFAULTS;
const normalizeSettings = Model.normalizeSettings;
const DEPRECATED_KEYS = [
  'videoStartTouch',
  'embedStartTouch',
  'gifStartTouch',
  'videoPreviews',
  'videoPreviewsInView',
  'videoPreviewClick',
  'videoPreviewClickPlays',
  'videoPreviewFrom',
  'videoPreviewRestart',
  'videoUnmutePreview'
];
function mergeStored(raw, patch) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const merged = { ...source, ...normalizeSettings(source), ...patch };
  for (const key of DEPRECATED_KEYS) delete merged[key];
  return merged;
}

// Standardized platform detection across CSS and JS: true touch-primary devices only.
const touchQuery = globalThis.matchMedia?.('(hover: none) and (pointer: coarse)');
const isTouch = Boolean(touchQuery?.matches);
const isFirefox = Boolean(globalThis.browser?.runtime?.getBrowserInfo);
const activeDevice = isTouch ? 'touch' : 'mouse';
// Each image search site beside its switch, with its own icon.
for (const row of document.querySelectorAll('.setting-row[data-site]')) {
  const src = globalThis.RTSearchIcons?.[row.dataset.site];
  if (!src) continue;
  const img = document.createElement('img');
  img.className = 'site-icon';
  img.alt = '';
  img.width = img.height = 24;
  img.src = src;
  row.prepend(img);
}
for (const el of document.querySelectorAll('[data-device]')) el.hidden = el.dataset.device !== activeDevice;
// Settings that read Reddit signed out, in a browser without signed-out sessions (Firefox): what is stored stays as it
// is, and the rows say what the archive can do instead (docs/popup-settings-spec.md, S8–S14).
const signedOutReads = Boolean(
  globalThis.HTMLIFrameElement && 'credentialless' in HTMLIFrameElement.prototype
);
const isUnsupported = (el) => !signedOutReads && Boolean(el?.closest?.('[data-chromium-only]'));
const storedSignedOut = {};
const here = isFirefox ? 'Firefox' : 'this browser';
// The archive's part of each row: what it needs, one short line for what it then does, and its limit (a tooltip).
const ARCHIVE_PART = {
  'blocked-profiles': {
    needs: ['archive-discovery'],
    usable: true,
    say: ['Opens their archived profile.'],
    limit: 'In ' + here + ' this can’t tell a block from an account that no longer exists.'
  },
  'blocked-authors': {
    needs: ['archive-discovery', 'restore-deleted-content'],
    say: ['Through ', 'restore-deleted-content', '.'],
    limit: 'In ' + here + ' the archive can’t tell a block from a deletion.'
  },
  'signed-out-search': {
    needs: ['archive-discovery'],
    say: ['Archived comments, sorted by New.'],
    limit: 'In ' + here + ' only comments the archive has, on profiles sorted by New.'
  }
};
// One line in place of the row's description, with the setting it names as a link.
function unsupportedNote(row, control, [before, target, after = '']) {
  let note = row.querySelector('.unsupported-note');
  if (!note) {
    note = document.createElement('p');
    note.className = 'unsupported-note';
    note.id = control.id + '-unsupported';
    for (const p of row.querySelectorAll('.setting-copy>p')) p.hidden = true;
    row.querySelector('.setting-copy').append(note);
    control.setAttribute('aria-describedby', note.id);
  }
  const text = before + (target ? controlLabel(document.getElementById(target)) : '') + after;
  if (note.textContent === text) return;
  note.replaceChildren(before);
  if (target) {
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'permission-link conflict-link';
    link.dataset.jumpTarget = target;
    link.textContent = controlLabel(document.getElementById(target));
    note.append(link, after);
  }
}
// Covered by the archive in part, with nothing to switch: a chip stands in the switch's place.
function partlyChip(row, control, limit, shown) {
  let chip = row.querySelector('.partly-chip');
  if (shown && !chip) {
    chip = document.createElement('span');
    chip.className = 'partly-chip';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
      path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', 'M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm0 2v12a6 6 0 0 0 0-12Z');
    svg.append(path);
    chip.append(svg, 'Partly');
    control.after(chip);
  }
  if (chip) {
    chip.hidden = !shown;
    chip.title = limit;
  }
  control.hidden = shown;
}
function syncUnsupported() {
  if (signedOutReads) return;
  for (const [id, part] of Object.entries(ARCHIVE_PART)) {
    const control = document.getElementById(id),
      row = control?.closest('.setting-row');
    if (!row || control.classList.contains('is-unavailable')) continue;
    const parent = document.getElementById(row.dataset.requires),
      missing = part.needs.find((need) => !document.getElementById(need)?.checked);
    const usable = Boolean(part.usable && !missing && parent?.checked);
    unsupportedNote(row, control, missing ? ['Needs ', missing, '.'] : part.say);
    partlyChip(row, control, part.limit, !missing && !part.usable);
    row.classList.toggle('is-inactive', Boolean(missing) || !parent?.checked);
    control.classList.toggle('is-partial', usable);
    control.title = usable ? part.limit : '';
    control.checked = usable && Boolean(storedSignedOut[control.dataset.setting]);
    if (usable && control.dataset.ready === '1') control.disabled = false;
    else control.disabled = true;
    if (usable) control.removeAttribute('aria-disabled');
    else control.setAttribute('aria-disabled', 'true');
    control.dataset.usable = String(usable);
  }
}
if (isTouch) {
  for (const option of document.querySelectorAll('[data-touch-label]')) {
    option.textContent = option.dataset.touchLabel;
    if (option.dataset.touchShort) option.dataset.short = option.dataset.touchShort;
  }
  for (const desc of document.querySelectorAll('[data-touch-desc]'))
    desc.textContent = desc.dataset.touchDesc;
}

// Synchronous mirror keeps switches and choices accurate on the first paint before async storage resolves.
const SETTINGS_MIRROR = 'rt-settings-mirror-v1';
const readMirror = () => {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_MIRROR) || 'null');
  } catch {
    return null;
  }
};
const writeMirror = (settings) => {
  try {
    localStorage.setItem(SETTINGS_MIRROR, JSON.stringify(settings));
  } catch {}
};
const mirror = readMirror(),
  initialSettings = normalizeSettings(mirror);
const storage = globalThis.chrome?.storage?.local;
const storedSettings =
  storage?.get && storage?.set
    ? Promise.resolve()
        .then(() => storage.get(SETTINGS_KEY))
        .then((stored) => normalizeSettings(stored?.[SETTINGS_KEY]))
    : null;
const frame = globalThis.requestAnimationFrame || ((callback) => setTimeout(callback, 16));

const choiceViews = new Map();
let settingsWrite = Promise.resolve();

function setStatus(text, { error = false } = {}) {
  const status = globalThis.document?.querySelector?.('#settings-status');
  if (!status) return;
  status.classList.toggle('error', error);
  status.textContent = text;
  if (error) status.dataset.inactive = 'false';
}

function closeAllMenus(except = null) {
  for (const view of choiceViews.values()) {
    if (view !== except && !view.menu.hidden) view.close();
  }
  if (aboutPanel && !aboutPanel.hidden) setAbout(false);
  if (except !== 'mute') globalThis.RTPopupMutes?.closeMenus?.();
}
globalThis.RTPopupCloseMenus = closeAllMenus;

// Unified custom overlay menu controller for History length and all Videos & Embeds selectors.
function initChoices() {
  const triggers = [...document.querySelectorAll('.setting-choice[data-choice]')];
  if (!triggers.length) return;
  for (const trigger of triggers) {
    const key = trigger.dataset.choice,
      menu = document.getElementById(trigger.getAttribute('aria-controls'));
    if (!menu) continue;
    document.body.append(menu); // Escape .panel scroll mask so menus are never clipped.
    const options = [...menu.querySelectorAll('[role="menuitemradio"]')];
    const labelEl = document.querySelector('label[for="' + trigger.id + '"]');
    const label = (labelEl?.childNodes?.[0]?.textContent || labelEl?.textContent || key).trim();
    const numeric = trigger.dataset.valueType === 'number';
    const parseVal = (raw) => (numeric ? Number(raw) : raw);
    const defaultValue = parseVal(trigger.dataset.default ?? String(SETTINGS_DEFAULTS[key] ?? ''));
    const view = { key, trigger, menu, options, defaultValue, numeric, value: defaultValue };
    view.isModified = () => String(view.value) !== String(view.defaultValue);
    view.paint = () => {
      const chosen = options.find((o) => String(o.dataset.value) === String(view.value)) || options[0];
      if (!chosen) return;
      trigger.querySelector('[data-choice-value]').textContent = chosen.dataset.short || chosen.textContent;
      trigger.setAttribute('aria-label', label + ': ' + chosen.textContent.trim());
      trigger.dataset.modified = String(view.isModified());
      for (const option of options) {
        option.setAttribute('aria-checked', String(option === chosen));
        option.tabIndex = -1;
      }
    };
    view.close = (focus = false) => {
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (focus) trigger.focus({ preventScroll: true });
    };
    view.open = () => {
      if (trigger.disabled || trigger.getAttribute('aria-disabled') === 'true') return;
      closeAllMenus(view);
      view.paint();
      const baseWidth = Number(trigger.dataset.menuWidth) || (isTouch ? 320 : 236);
      const width = Math.max(0, Math.min(isTouch ? Math.max(baseWidth, 220) : baseWidth, innerWidth - 16));
      const maxHeight = Math.max(0, innerHeight - 16);
      menu.style.width = width + 'px';
      menu.style.maxHeight = maxHeight + 'px';
      menu.hidden = false;
      const rect = trigger.getBoundingClientRect();
      const height = Math.min(menu.getBoundingClientRect().height || 140, maxHeight);
      menu.style.left = Math.max(8, Math.min(rect.right - width, innerWidth - width - 8)) + 'px';
      const below = rect.bottom + 4,
        above = (rect.top ?? rect.bottom) - 4 - height;
      const top =
        below + height <= innerHeight - 8
          ? below
          : above >= 8
            ? above
            : Math.max(8, innerHeight - height - 8);
      menu.style.top = top + 'px';
      trigger.setAttribute('aria-expanded', 'true');
      (options.find((o) => o.getAttribute('aria-checked') === 'true') || options[0])?.focus({
        preventScroll: true
      });
    };
    trigger.addEventListener('click', () => (menu.hidden ? view.open() : view.close()));
    trigger.addEventListener('keydown', (event) => {
      if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        view.open();
      }
    });
    menu.addEventListener('keydown', (event) => {
      const index = options.indexOf(document.activeElement);
      if (event.key === 'Escape') {
        event.preventDefault();
        view.close(true);
      } else if (event.key === 'Tab') view.close();
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? options.length - 1
              : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
        options[next]?.focus();
      }
    });
    document.addEventListener('click', (event) => {
      if (!menu.hidden && !menu.contains(event.target) && !trigger.contains(event.target)) view.close();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !menu.hidden) view.close(true);
    });
    document.addEventListener(
      'scroll',
      (event) => {
        if (!menu.hidden && !menu.contains(event.target)) view.close();
      },
      true
    );
    for (const option of options)
      option.addEventListener('click', () => {
        if (trigger.disabled || !storedSettings) return;
        const next = parseVal(option.dataset.value),
          previous = view.value;
        view.close(true);
        if (next === previous) return;
        view.value = next;
        view.paint();
        syncDependencies();
        syncSummary();
        settled();
        trigger.disabled = true;
        setStatus('Saving…');
        settingsWrite = settingsWrite
          .catch(() => {})
          .then(async () => {
            const latest = await storage.get(SETTINGS_KEY);
            const merged = mergeStored(latest?.[SETTINGS_KEY], { [key]: next });
            await storage.set({ [SETTINGS_KEY]: merged });
            writeMirror(normalizeSettings(merged));
          })
          .then(
            () => {
              setStatus('Settings saved automatically.');
            },
            () => {
              view.value = previous;
              view.paint();
              syncDependencies();
              syncSummary();
              settled();
              setStatus('Could not save this setting. Please retry.', { error: true });
            }
          )
          .finally(() => {
            trigger.disabled = false;
          });
      });
    choiceViews.set(key, view);
  }
}

function applySettingsToUI(settings, { enable = false } = {}) {
  for (const control of document.querySelectorAll('[data-setting]')) {
    if (isUnsupported(control)) {
      storedSignedOut[control.dataset.setting] = Boolean(settings[control.dataset.setting]);
      if (enable) control.dataset.ready = '1';
      control.checked = false;
      control.disabled = true;
      continue;
    }
    const value = Boolean(settings[control.dataset.setting]) !== control.hasAttribute('data-invert');
    if (control.checked !== value) control.checked = value;
    if (enable) control.disabled = false;
  }
  for (const view of choiceViews.values()) {
    view.value = settings[view.key] ?? view.defaultValue;
    view.paint();
    if (enable) view.trigger.disabled = false;
  }
}

async function loadSettings() {
  const controls = [...document.querySelectorAll('[data-setting]')];
  if (!controls.length) return;
  const markUnavailable = () => {
    for (const control of controls) {
      control.disabled = true;
      control.indeterminate = true;
      control.classList.add('is-unavailable');
      control.setAttribute('aria-disabled', 'true');
    }
    for (const view of choiceViews.values()) view.trigger.disabled = true;
  };
  if (!storedSettings) {
    markUnavailable();
    setStatus('Settings storage unavailable.', { error: true });
    syncDependencies();
    syncSummary();
    return;
  }
  document.documentElement.classList.add('rt-settling');
  applySettingsToUI(initialSettings, { enable: Boolean(mirror) });
  if (!mirror) for (const control of controls) control.disabled = true;
  syncDependencies();
  syncSummary();
  settled();
  frame(() => frame(() => document.documentElement.classList.remove('rt-settling')));
  for (const control of controls) control.addEventListener('change', () => saveSetting(control));
  try {
    const settings = await storedSettings;
    applySettingsToUI(settings, { enable: true });
    writeMirror(settings);
    setStatus('Settings saved automatically.');
  } catch {
    markUnavailable();
    setStatus('Could not load settings. Reopen the popup to retry.', { error: true });
  }
  syncDependencies();
  syncSummary();
  settled();
}

// Ask from the toggle's user gesture for service access and for stills the background may need to read.
const VISUAL_ORIGINS = [
  'https://infini.wtf/*',
  'https://video.infini.wtf/*',
  'https://i.redd.it/*',
  'https://preview.redd.it/*',
  'https://cf.preview.redd.it/*',
  'https://external-preview.redd.it/*',
  'https://i.ytimg.com/*'
];
// Known ahead of the click, which has no time to ask: whether the browser will prompt.
let visualMissing = true;
async function readVisualAccess() {
  try {
    visualMissing = !(await extensionApi.permissions.contains({ origins: VISUAL_ORIGINS }));
  } catch {}
}
function saveSetting(control) {
  const key = control.dataset.setting,
    next = Boolean(control.checked) !== control.hasAttribute('data-invert');
  if (key === 'visualSearch' && next && extensionApi?.permissions?.request) {
    return askAccess(VISUAL_ORIGINS, { missing: visualMissing, want: 'visualSearch' }).then((granted) => {
      readVisualAccess();
      if (granted) return writeSetting(control, key, next);
      control.checked = false;
      syncDependencies();
      syncSummary();
      settled();
      setStatus(
        'Visual search needs access to infini.wtf and image hosts. Turn it on again and choose Allow.',
        { error: true }
      );
    });
  }
  // Notify me (spec §35): the browser asks for the notifications permission from this click; without it, the switch stays off.
  if (key === 'removalNotify' && next) {
    control.disabled = true;
    let ask;
    try {
      ask = Promise.resolve(extensionApi?.permissions?.request?.({ permissions: ['notifications'] }));
    } catch {
      ask = Promise.resolve(false);
    }
    return ask
      .catch(() => false)
      .then((granted) => {
        control.disabled = false;
        if (granted === true && document.getElementById('own-removal')?.checked)
          return writeSetting(control, key, next);
        control.checked = false;
        syncDependencies();
        syncSummary();
        settled();
        setStatus('Notifications need your permission. Turn “Notify me” on again and choose Allow.', {
          error: true
        });
      });
  }
  return writeSetting(control, key, next);
}
function writeSetting(control, key, next) {
  if (isUnsupported(control)) storedSignedOut[key] = next;
  syncDependencies();
  syncSummary();
  settled();
  control.disabled = true;
  setStatus('Saving…');
  settingsWrite = settingsWrite
    .catch(() => {})
    .then(async () => {
      if (!storage?.get || !storage?.set) throw Error('storage unavailable');
      const latest = await storage.get(SETTINGS_KEY);
      const merged = mergeStored(latest?.[SETTINGS_KEY], { [key]: next });
      await storage.set({ [SETTINGS_KEY]: merged });
      writeMirror(normalizeSettings(merged));
      setStatus('Settings saved automatically.');
    })
    .catch(() => {
      control.checked = next === control.hasAttribute('data-invert');
      if (isUnsupported(control)) storedSignedOut[key] = !next;
      syncDependencies();
      syncSummary();
      settled();
      setStatus('Could not save this setting. Please retry.', { error: true });
    })
    .finally(() => {
      control.disabled = false;
      if (isUnsupported(control)) syncUnsupported();
    });
  return settingsWrite;
}

// One-click Reset for Videos & Embeds back to passive Reddit/Provider defaults.
document.getElementById('reset-video-defaults')?.addEventListener('click', async (event) => {
  if (!storedSettings) return;
  const button = event.currentTarget;
  const previous = {};
  for (const key of Object.keys(VIDEO_DEFAULTS)) {
    if (choiceViews.has(key)) previous[key] = choiceViews.get(key).value;
    else {
      const el = document.querySelector(`[data-setting="${key}"]`);
      if (el) previous[key] = el.checked;
    }
  }
  button.disabled = true;
  closeAllMenus();
  for (const [key, def] of Object.entries(VIDEO_DEFAULTS)) {
    if (choiceViews.has(key)) {
      const view = choiceViews.get(key);
      view.value = def;
      view.paint();
    } else {
      const el = document.querySelector(`[data-setting="${key}"]`);
      if (el) el.checked = Boolean(def);
    }
  }
  syncDependencies();
  syncSummary();
  settled();
  setStatus('Resetting video defaults…');
  settingsWrite = settingsWrite
    .catch(() => {})
    .then(async () => {
      const latest = await storage.get(SETTINGS_KEY);
      const merged = mergeStored(latest?.[SETTINGS_KEY], VIDEO_DEFAULTS);
      await storage.set({ [SETTINGS_KEY]: merged });
      writeMirror(normalizeSettings(merged));
    })
    .then(
      () => {
        setStatus('Video defaults restored.');
      },
      () => {
        for (const [key, val] of Object.entries(previous)) {
          if (choiceViews.has(key)) {
            const view = choiceViews.get(key);
            view.value = val;
            view.paint();
          } else {
            const el = document.querySelector(`[data-setting="${key}"]`);
            if (el) el.checked = Boolean(val);
          }
        }
        syncDependencies();
        syncSummary();
        settled();
        setStatus('Could not reset video defaults. Please retry.', { error: true });
      }
    )
    .finally(() => {
      button.disabled = false;
    });
});

// Collapsible drawers (Smooth scrolling surfaces & Videos Enhancements)
const enhancementsBody = document.getElementById('video-enhancements');
const drawerControllers = new Map();
for (const toggle of document.querySelectorAll('.drawer-toggle[aria-controls]')) {
  const body = document.getElementById(toggle.getAttribute('aria-controls'));
  if (!body) continue;
  const inner = body.querySelector('.drawer-inner');
  const setDrawer = (open) => {
    toggle.setAttribute('aria-expanded', String(open));
    body.dataset.open = String(open);
    if (inner) {
      if (open) inner.removeAttribute('inert');
      else inner.setAttribute('inert', '');
    }
    if (open && body.id === 'mute-rules-drawer') globalThis.RTPopupMutes?.open();
    settled();
  };
  drawerControllers.set(body.id, {
    toggle,
    body,
    setDrawer,
    isOpen: () => toggle.getAttribute('aria-expanded') === 'true'
  });
  toggle.addEventListener('click', () => setDrawer(toggle.getAttribute('aria-expanded') !== 'true'));
  body.addEventListener('transitionend', () => settled());
}

// Optional access to other sites (docs/popup-settings-spec.md, 4 and 5).
const extensionApi = globalThis.browser || globalThis.chrome;
// Firefox draws its consent prompt where its toolbar popup is, so the popup must go for the prompt to be seen. Opened as
// a tab (or on Android, where the prompt is over the page) it stays.
const coversPrompt = () => {
  try {
    return (
      isFirefox &&
      !isTouch &&
      Boolean(extensionApi.extension?.getViews?.({ type: 'popup' })?.includes(window))
    );
  } catch {
    return false;
  }
};
// Call inside the click: browsers ask only then. `missing` says a prompt is expected. The background finishes the change
// (access-broker.js), so it does not matter whether this page lives to see the answer.
function askAccess(origins, { missing = true, want = '' } = {}) {
  const tell = (message) => {
    try {
      Promise.resolve(chrome.runtime.sendMessage({ scope: 'rt-access', ...message })).catch(() => {});
    } catch {}
  };
  if (want) tell({ action: 'want', setting: want });
  let ask;
  try {
    ask = Promise.resolve(extensionApi.permissions.request({ origins }));
  } catch {
    ask = Promise.resolve(false);
  }
  if (missing && coversPrompt()) window.close();
  return ask
    .catch(() => false)
    .then((granted) => {
      if (want && !granted) tell({ action: 'cancel' });
      return granted === true;
    });
}

// Direct embed controls: one switch that shows what the browser has granted. An older grant without the newer players
// counts as on, and one line offers the rest.
let directEmbedAvailable = false,
  directEmbedLoaded = false;
async function loadDirectEmbedControls() {
  if (directEmbedLoaded) return;
  directEmbedLoaded = true;
  const api = extensionApi,
    hosts = globalThis.RTEmbedHosts;
  const toggle = document.getElementById('direct-embed-controls'),
    status = document.getElementById('direct-embed-status');
  const more = document.getElementById('direct-embed-more'),
    heading = document.getElementById('embed-controls-heading');
  if (!toggle || !hosts || !api?.permissions?.request || !api.scripting?.registerContentScripts) return;
  directEmbedAvailable = true;
  if (heading) heading.hidden = false;
  toggle.closest('.setting-row').hidden = false;
  toggle.disabled = true;
  let core = false,
    missing = [],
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
    more.hidden = !missing.length;
    more.disabled = busy;
    more.textContent =
      missing.length === 1 ? 'Allow ' + missing[0] + ' too' : 'Allow ' + missing.length + ' more players';
    syncDependencies();
    syncSummary();
    settled();
  };
  // Only the background registers and removes player scripts: two contexts doing it at once collide (Chrome refuses a
  // duplicate, and the loser then tells no page).
  const settleAccess = async () => {
    const result = await chrome.runtime.sendMessage({ scope: 'rt-access', action: 'sync' });
    if (!result?.ok) throw Error('Access is unavailable.');
    return result;
  };
  const change = async (work) => {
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
      await api.permissions.remove({ origins: hosts.allOrigins });
      await settleAccess();
      return 'Access removed. Players on open pages were let go.';
    });
  toggle.addEventListener('change', () => {
    if (!busy) toggle.checked ? allow() : revoke();
  });
  more.addEventListener('click', () => {
    if (!busy) allow();
  });
  // Changed by the background, another window or the browser's own settings.
  const refresh = () => {
    if (!busy) read().then(paint, () => {});
  };
  api.permissions.onAdded?.addListener(refresh);
  api.permissions.onRemoved?.addListener(refresh);
  try {
    await read();
  } catch {}
  paint();
}

// Data tab: chat message stats, two-click clear actions, and About popover.
const MESSAGE_STATS_KEY = 'rt-message-stats-v1';
let messageStatsRead = 0;
function formatMessageStats(stats) {
  return `${(stats?.messages || 0).toLocaleString()} saved messages · ${(stats?.rooms || 0).toLocaleString()} chats · ${formatBytes(stats?.approxBytes || 0)} estimated data`;
}
function formatBytes(bytes) {
  return bytes < 1048576
    ? `${Math.ceil(bytes / 1024).toLocaleString()} KB`
    : `${(bytes / 1048576).toFixed(1)} MB`;
}
// One group per Reddit account: what is kept for it, with its own Delete for each kind (docs/popup-settings-spec.md, 7).
const dataOpen = new Map();
const plural = (n, one, many = one + 's') => n.toLocaleString() + ' ' + (n === 1 ? one : many);
function dataAccounts({ chats = [], threads = {}, views = {}, checks = {}, saved = [] }) {
  const found = new Map(),
    at = (owner) => {
      if (!found.has(owner)) found.set(owner, { owner, name: '', avatar: '', kinds: [] });
      return found.get(owner);
    };
  for (const chat of chats) {
    const account = at(String(chat.owner).replace(/^@/, '').split(':')[0]),
      s = chat.stats || {};
    account.name = chat.name || '';
    account.avatar = chat.avatar || '';
    account.kinds.push({
      key: 'chats',
      label: 'Saved chats',
      short: plural(s.messages || 0, 'message'),
      detail: `${plural(s.messages || 0, 'message')} · ${plural(s.rooms || 0, 'chat')} · ${formatBytes(s.approxBytes || 0)}`,
      requests: ['rcs-messages', 'rcs-directory'].map((scope) => ({
        scope,
        action: 'clear',
        owner: chat.owner
      })),
      what: 'saved chat data',
      keeps: 'Your Reddit chats and other accounts stay.'
    });
  }
  const add = (owner, n, kind) => {
    if (n > 0 && (owner === 'anon' || /^t2_[a-z0-9]{1,13}$/i.test(owner))) at(owner).kinds.push(kind);
  };
  for (const [owner, n] of Object.entries(threads))
    add(owner, n, {
      key: 'threads',
      label: 'Thread visits',
      short: plural(n, 'thread'),
      detail: plural(n, 'post') + ' with visit times and comment counts',
      requests: [{ scope: 'rt-thread-visits', action: 'clear', owner }],
      what: 'thread visits',
      keeps: '“N new” and highlights start over.'
    });
  for (const [owner, n] of Object.entries(views))
    add(owner, n, {
      key: 'views',
      label: 'Viewed posts',
      short: n.toLocaleString() + ' viewed',
      detail: plural(n, 'post') + ' in your longer History',
      requests: [{ scope: 'rt-viewed', action: 'clear', owner }],
      what: 'viewed posts',
      keeps: 'Reddit’s own History stays.'
    });
  for (const [owner, value] of Object.entries(checks))
    if (value?.items > 0) {
      add(owner, value.items, {
        key: 'checks',
        label: 'Removal checks',
        short: plural(value.items, 'check'),
        detail: plural(value.items, 'post or comment', 'posts and comments') + ' checked',
        requests: [{ scope: 'rt-removal', action: 'clear-account', owner }],
        what: 'removal checks',
        keeps: 'New checks start a fresh baseline.'
      });
      if (found.has(owner)) at(owner).name ||= value.username || '';
    }
  for (const account of saved)
    if (found.has(account?.owner)) {
      const row = at(account.owner);
      row.name = account.username || row.name;
      row.avatar = account.avatar || row.avatar;
      row.current = account.current === true;
    }
  const rank = (a) => (a.owner === 'anon' ? 3 : a.current ? 0 : a.name ? 1 : 2);
  return [...found.values()].sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner)
  );
}
const dataCopy = (name, detail) => {
  const copy = document.createElement('span');
  copy.className = 'data-copy';
  for (const [cls, text] of [
    ['data-name', name],
    ['data-detail', detail]
  ]) {
    const el = document.createElement('span');
    el.className = cls;
    el.textContent = text;
    copy.append(el);
  }
  return copy;
};
function renderDataAccounts(accounts) {
  const list = document.querySelector('#data-accounts');
  if (!list) return;
  if (armed && list.contains(armed.button)) disarm();
  const status = document.querySelector('#cache-status'),
    told = status.closest('.data-account')?.dataset.owner;
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  const focused = list.contains(document.activeElement)
    ? document.activeElement.closest('[data-owner]')?.dataset.owner
    : '';
  list.replaceChildren(
    ...accounts.map((account, index) => {
      const name =
        account.owner === 'anon'
          ? 'Signed out'
          : account.name
            ? 'u/' + account.name
            : 'Account ' + account.owner;
      const li = make('li', 'data-account'),
        toggle = make('button', 'data-toggle'),
        initial = make('span', 'account-avatar', account.owner === 'anon' ? '–' : account.name?.[0] || '?'),
        body = make('ul', 'data-kinds');
      li.dataset.owner = account.owner;
      initial.setAttribute('aria-hidden', 'true');
      let avatar = initial;
      if (account.avatar) {
        const image = (avatar = make('img', 'account-avatar'));
        image.alt = '';
        image.referrerPolicy = 'no-referrer';
        image.addEventListener('error', () => image.replaceWith(initial), { once: true });
        image.src = account.avatar;
      }
      const title = dataCopy(name, account.kinds.map((kind) => kind.short).join(' · '));
      if (account.current) title.firstChild.append(make('span', 'badge badge-muted', 'Signed in'));
      toggle.type = 'button';
      toggle.append(avatar, title);
      toggle.insertAdjacentHTML(
        'beforeend',
        '<svg class="drawer-chevron" aria-hidden="true" viewBox="0 0 20 20"><path d="m5 7 5 5 5-5"/></svg>'
      );
      body.id = 'data-account-' + index;
      toggle.setAttribute('aria-controls', body.id);
      const setOpen = (open) => {
        toggle.setAttribute('aria-expanded', String(open));
        body.hidden = !open;
        dataOpen.set(account.owner, open);
      };
      setOpen(dataOpen.get(account.owner) ?? (accounts.length === 1 || account.current === true));
      toggle.addEventListener('click', () => {
        setOpen(body.hidden);
        settled();
      });
      const row = (kind, cls = '') => {
        const item = make('li', cls),
          button = make('button', 'data-delete', kind.button || 'Delete');
        button.type = 'button';
        button.setAttribute('aria-label', `Delete ${kind.what} for ${name}`);
        item.dataset.kind = kind.key;
        item.append(dataCopy(kind.label, kind.detail), button);
        clearAction(button, {
          requests: kind.requests,
          confirm: 'Delete?',
          place: () => body.after(status),
          warning: `Deletes ${kind.what} for ${name} on this device only. ${kind.keeps} Select Delete? to proceed.`,
          done: `Deleted ${kind.what} for ${name}.`,
          failed: `Could not delete ${kind.what} for ${name}. Please retry.`,
          after: reloadData
        });
        return item;
      };
      body.append(...account.kinds.map((kind) => row(kind)));
      if (account.kinds.length > 1)
        body.append(
          row(
            {
              key: 'all',
              label: 'Everything above',
              detail: 'For this account only',
              button: 'Delete all',
              what: 'everything saved',
              keeps: 'Your Reddit account and other accounts stay.',
              requests: account.kinds.flatMap((kind) => kind.requests)
            },
            'data-everything'
          )
        );
      li.append(toggle, body);
      return li;
    })
  );
  // What was just done stays next to where it was done.
  if (told !== undefined) {
    const row = [...list.children].find((li) => li.dataset.owner === told);
    if (row) row.append(status);
    else list.after(status);
  }
  list.removeAttribute('aria-busy');
  const empty = document.querySelector('#data-empty');
  if (empty) empty.hidden = accounts.length > 0;
  if (focused)
    (
      list.querySelector(`[data-owner="${CSS.escape(focused)}"] .data-toggle`) ||
      list.querySelector('.data-toggle')
    )?.focus({ preventScroll: true });
}
const askData = (message) =>
  Promise.resolve()
    .then(() => chrome.runtime.sendMessage(message))
    .then(
      (result) => (result?.ok ? result : null),
      () => null
    );
async function updateDataTab({ fresh = false } = {}) {
  const read = messageStatsRead + 1,
    [chats, threads, views, checks, saved] = await Promise.all([
      updateMessageStats({ fresh }),
      askData({ scope: 'rt-thread-visits', action: 'stats' }),
      askData({ scope: 'rt-viewed', action: 'stats' }),
      askData({ scope: 'rt-removal', action: 'stats' }),
      askData({ scope: 'rt-accounts', action: 'list' })
    ]);
  if (read !== messageStatsRead) return;
  const count = (values) => Object.values(values || {}).reduce((sum, n) => sum + (Number(n) || 0), 0),
    say = (id, result, n, words) => {
      const el = document.getElementById(id);
      if (el)
        el.textContent = !result ? 'Statistics unavailable. Reopen to retry.' : n ? words : 'None saved';
    };
  say(
    'thread-visits-stats',
    threads?.byOwner && threads,
    threads?.posts,
    plural(threads?.posts || 0, 'post') +
      (threads?.retentionDays === -1
        ? ' · no age limit'
        : threads?.retentionDays
          ? ' · kept ' + threads.retentionDays + ' days'
          : '')
  );
  say(
    'viewed-posts-stats',
    views?.accounts && views,
    count(views?.accounts),
    plural(count(views?.accounts), 'post') + ' in longer History'
  );
  renderDataAccounts(
    dataAccounts({
      chats: chats || [],
      threads: threads?.byOwner,
      views: views?.accounts,
      checks: checks?.accounts,
      saved: Array.isArray(saved?.accounts) ? saved.accounts : []
    })
  );
  settled();
}
const reloadData = () => {
  writeCachedMessageStats(null);
  return updateDataTab({ fresh: true });
};
function readCachedMessageStats() {
  try {
    const parsed = JSON.parse(localStorage.getItem(MESSAGE_STATS_KEY) || 'null');
    if (
      parsed &&
      Number.isFinite(parsed.messages) &&
      Number.isFinite(parsed.rooms) &&
      Number.isFinite(parsed.approxBytes)
    )
      return parsed;
  } catch {}
  return null;
}
function writeCachedMessageStats(stats) {
  try {
    if (!stats) localStorage.removeItem(MESSAGE_STATS_KEY);
    else
      localStorage.setItem(
        MESSAGE_STATS_KEY,
        JSON.stringify({
          messages: stats.messages || 0,
          rooms: stats.rooms || 0,
          approxBytes: stats.approxBytes || 0
        })
      );
  } catch {}
}
async function updateMessageStats({ fresh = false } = {}) {
  const read = ++messageStatsRead;
  let list = [];
  const element = document.querySelector('#message-stats');
  const cached = fresh ? null : readCachedMessageStats();
  element.textContent = cached ? formatMessageStats(cached) : 'Checking saved messages…';
  try {
    const result = await chrome.runtime.sendMessage({ scope: 'rcs-messages', action: 'stats' });
    if (!result?.ok) throw Error('Cache unavailable');
    const stats = result.stats || {};
    writeCachedMessageStats(stats);
    if (read === messageStatsRead) {
      element.textContent = formatMessageStats(stats);
      list = Array.isArray(result.list) ? result.list : [];
    }
  } catch {
    if (read === messageStatsRead) element.textContent = 'Statistics unavailable. Reopen to retry.';
  }
  return list;
}
const CONFIRM_MS = 5000;
let armed = null;
function disarm() {
  if (!armed) return;
  clearTimeout(armed.timer);
  armed.button.classList.remove('confirming');
  armed.button.textContent = armed.label;
  const status = document.querySelector('#cache-status');
  if (status.dataset.confirming) status.textContent = '';
  delete status.dataset.confirming;
  armed = null;
}
function clearAction(target, { requests, place, confirm = 'Confirm clear', warning, done, failed, after }) {
  const button = typeof target === 'string' ? document.querySelector(target) : target,
    status = document.querySelector('#cache-status');
  if (!button) return;
  button.addEventListener('click', async () => {
    if (armed?.button !== button) {
      disarm();
      armed = { button, label: button.textContent, timer: setTimeout(disarm, CONFIRM_MS) };
      button.classList.add('confirming');
      button.textContent = confirm;
      place?.();
      status.dataset.confirming = '1';
      status.textContent = warning;
      return;
    }
    disarm();
    status.textContent = '';
    button.disabled = true;
    try {
      let ok = true;
      for (const request of requests) ok = (await chrome.runtime.sendMessage(request))?.ok === true && ok;
      status.textContent = ok ? done : failed;
      if ((ok || requests.length > 1) && after) await after();
    } catch {
      status.textContent = failed;
    } finally {
      button.disabled = false;
    }
  });
}
const underAll = () =>
  document.querySelector('#data-all-card').append(document.querySelector('#cache-status'));
const clearAll = (id, scope, text) =>
  clearAction(id, {
    requests: [{ scope, action: 'clear' }],
    place: underAll,
    after: scope === 'rcs-directory' ? undefined : reloadData,
    ...text
  });
clearAll('#clear-cache', 'rcs-directory', {
  warning: 'Clears saved usernames for every Reddit account on this device. Click Confirm clear to proceed.',
  done: 'Saved usernames cleared. Refresh Reddit to rebuild.',
  failed: 'Could not clear the cache. Please retry.'
});
clearAll('#clear-messages', 'rcs-messages', {
  warning: 'Clears saved messages for every Reddit account on this device. Click Confirm clear to proceed.',
  done: 'Saved messages cleared. Open chats can save newly received messages.',
  failed: 'Could not clear saved messages. Please retry.'
});
clearAll('#clear-thread-visits', 'rt-thread-visits', {
  warning:
    'Clears visit times and comment counts for every Reddit account on this device. Click Confirm clear to proceed.',
  done: 'Thread visits cleared.',
  failed: 'Could not clear thread visits. Please retry.'
});
clearAll('#clear-viewed-posts', 'rt-viewed', {
  warning: 'Clears viewed posts for every Reddit account on this device. Click Confirm clear to proceed.',
  done: 'Viewed posts cleared.',
  failed: 'Could not clear viewed posts. Please retry.'
});

// Data tab: allowlisted Settings JSON Export/Import (never touches saved accounts/cookies or chat messages).
const exportBtn = document.getElementById('export-settings');
const importBtn = document.getElementById('import-settings');
const importFile = document.getElementById('import-settings-file');
const backupStatus = document.getElementById('backup-status');
let pendingImport = null;
function disarmImport() {
  if (!pendingImport) return;
  clearTimeout(pendingImport.timer);
  if (importBtn) {
    importBtn.classList.remove('confirming');
    importBtn.textContent = pendingImport.label;
  }
  if (backupStatus?.dataset.confirming) {
    backupStatus.textContent = '';
    delete backupStatus.dataset.confirming;
  }
  pendingImport = null;
}
function setBackupStatus(text, { error = false } = {}) {
  if (!backupStatus) return;
  backupStatus.classList.toggle('error', error);
  delete backupStatus.dataset.confirming;
  backupStatus.textContent = text;
}
exportBtn?.addEventListener('click', async () => {
  disarmImport();
  if (!storage?.get) {
    setBackupStatus('Settings storage unavailable.', { error: true });
    return;
  }
  exportBtn.disabled = true;
  try {
    const muteKey = globalThis.RTMuteModel?.STORAGE_KEY || 'rt-mute-rules-v1';
    const stored = await storage.get(SETTINGS_KEY);
    const muteStored = await storage.get(muteKey).catch(() => null);
    const version = globalThis.chrome?.runtime?.getManifest?.()?.version || '';
    const payload = Model.exportSettingsPayload(stored?.[SETTINGS_KEY], version, {
      muteRules: muteStored?.[muteKey]
    });
    const json = JSON.stringify(payload, null, 2);
    if (typeof URL.createObjectURL === 'function') {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'reddit-tweaks-settings.json';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {}
      }, 1000);
    }
    setBackupStatus('Settings exported to JSON.');
  } catch {
    setBackupStatus('Could not export settings.', { error: true });
  } finally {
    exportBtn.disabled = false;
  }
});
importBtn?.addEventListener('click', async () => {
  if (!storage?.get || !storage?.set) {
    setBackupStatus('Settings storage unavailable.', { error: true });
    return;
  }
  if (!pendingImport) {
    if (importFile) {
      importFile.value = '';
      importFile.click();
    }
    return;
  }
  const { settings: imported, keyCount, muteRules } = pendingImport;
  disarmImport();
  importBtn.disabled = true;
  setBackupStatus('Importing settings…');
  settingsWrite = settingsWrite
    .catch(() => {})
    .then(async () => {
      const latest = await storage.get(SETTINGS_KEY);
      const merged = mergeStored(latest?.[SETTINGS_KEY], imported);
      await storage.set({ [SETTINGS_KEY]: merged });
      if (muteRules && globalThis.chrome?.runtime?.sendMessage) {
        await Promise.resolve(
          chrome.runtime.sendMessage({ scope: 'rt-mutes', action: 'save-store', store: muteRules })
        ).catch(() => {});
        globalThis.RTPopupMutes?.reload?.();
      }
      const normalized = normalizeSettings(merged);
      applySettingsToUI(normalized, { enable: true });
      writeMirror(normalized);
      syncDependencies();
      syncSummary();
      settled();
      const muteNote = muteRules?.rules?.length
        ? ` and ${muteRules.rules.length} mute rule${muteRules.rules.length === 1 ? '' : 's'}`
        : '';
      setBackupStatus('Imported ' + keyCount + ' settings' + muteNote + '.');
      setStatus('Settings imported.');
    })
    .catch(() => {
      setBackupStatus('Could not import settings. Please retry.', { error: true });
    })
    .finally(() => {
      importBtn.disabled = false;
    });
});
importFile?.addEventListener('change', async () => {
  disarmImport();
  const file = importFile.files?.[0];
  if (!file) return;
  let text = '';
  try {
    if (typeof file.text === 'function') text = await file.text();
    else if (typeof FileReader === 'function')
      text = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ''));
        r.onerror = () => reject(r.error);
        r.readAsText(file);
      });
  } catch {
    setBackupStatus('Could not read the selected file.', { error: true });
    return;
  }
  const parsed = Model.parseSettingsBackup(text);
  if (!parsed.ok) {
    setBackupStatus(parsed.error, { error: true });
    return;
  }
  pendingImport = {
    settings: parsed.settings,
    keyCount: parsed.keyCount,
    muteRules: parsed.muteRules || null,
    label: importBtn.textContent,
    timer: setTimeout(disarmImport, 10000)
  };
  importBtn.classList.add('confirming');
  importBtn.textContent = 'Confirm import (' + parsed.keyCount + ')';
  backupStatus.classList.remove('error');
  backupStatus.dataset.confirming = '1';
  const muteNote = parsed.muteRules?.rules?.length
    ? ` + ${parsed.muteRules.rules.length} mute rule${parsed.muteRules.rules.length === 1 ? '' : 's'}`
    : '';
  backupStatus.textContent =
    'Ready to apply ' +
    parsed.keyCount +
    ' settings' +
    muteNote +
    ' from backup. Click Confirm import to proceed.';
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    disarm();
    disarmImport();
  }
});
document.addEventListener('click', (event) => {
  if (armed && event.target !== armed.button) disarm();
  if (pendingImport && event.target !== importBtn && event.target !== importFile) disarmImport();
});

const aboutWrap = document.querySelector('#cache-about'),
  aboutButton = document.querySelector('#cache-info-toggle'),
  aboutPanel = document.querySelector('#cache-info-panel');
function setAbout(open, restoreFocus = false) {
  if (!aboutPanel || !aboutButton) return;
  if (open) {
    for (const view of choiceViews.values()) if (!view.menu.hidden) view.close();
  }
  aboutPanel.hidden = !open;
  aboutButton.setAttribute('aria-expanded', String(open));
  if (open) aboutPanel.querySelector('.popover-close')?.focus({ preventScroll: true });
  else if (restoreFocus) aboutButton.focus({ preventScroll: true });
}
aboutButton?.addEventListener('click', () => setAbout(aboutPanel.hidden));
aboutPanel?.querySelector('.popover-close')?.addEventListener('click', () => setAbout(false, true));
aboutWrap?.addEventListener('focusout', (event) => {
  if (!aboutPanel.hidden && !aboutWrap.contains(event.relatedTarget)) setAbout(false);
});
document.addEventListener('click', (event) => {
  if (aboutPanel && !aboutPanel.hidden && !aboutWrap.contains(event.target)) setAbout(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && aboutPanel && !aboutPanel.hidden) setAbout(false, true);
});

// Dependency & graceful conflict engine: checkbox parents, choice parents, permissions, and mutual/scoped conflicts.
function isDeviceHidden(el) {
  const scoped = el?.closest?.('[data-device]');
  return Boolean(scoped && scoped.dataset.device !== activeDevice);
}
function controlLabel(el) {
  const labelEl = el?.id ? document.querySelector('label[for="' + el.id + '"]') : null;
  return (labelEl?.childNodes?.[0]?.textContent || labelEl?.textContent || el?.id || 'that setting').trim();
}
function ensureRequiresNote(row, blockerId, blockerName) {
  const copy = row?.querySelector('.setting-copy');
  if (!copy) return;
  let note = copy.querySelector('.requires-note:not([data-permission-note]):not([data-conflict-note])');
  if (!blockerId) {
    note?.remove();
    return;
  }
  if (!note) {
    note = document.createElement('p');
    note.className = 'requires-note';
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'permission-link conflict-link';
    note.append('Requires ', link);
    copy.append(note);
  }
  const link = note.querySelector('.conflict-link');
  if (link) {
    link.dataset.jumpTarget = blockerId;
    link.textContent = blockerName;
  }
}
function parseConflictRules(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const rules = [];
  for (const part of raw.split(';')) {
    const m = part.trim().match(/^([a-z0-9-]+):(paused|scoped):([\s\S]+)$/i);
    if (m) rules.push({ blockerId: m[1], kind: m[2].toLowerCase(), message: m[3].trim() });
  }
  return rules;
}
function isSettingControlActive(control) {
  const row = control?.closest?.('.setting-row');
  if (!control || isDeviceHidden(control) || row?.classList.contains('is-inactive')) return false;
  if (control.hasAttribute('data-setting')) return Boolean(control.checked);
  if (control.hasAttribute('data-choice'))
    return Boolean(choiceViews.get(control.dataset.choice)?.isModified());
  return false;
}
function setConflictNote(row, control, { id, className, message, blockerId, blockerName }) {
  const copy = row.querySelector('.setting-copy');
  if (!copy) return;
  let note = copy.querySelector('[data-conflict-note]');
  if (!note) {
    note = document.createElement('p');
    note.dataset.conflictNote = '';
    note.id = id;
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'permission-link conflict-link';
    note.append(document.createTextNode(''), link);
    copy.append(note);
  }
  note.className = className;
  note.firstChild.textContent = message + ' ';
  const link = note.querySelector('.conflict-link');
  link.dataset.jumpTarget = blockerId;
  link.textContent = blockerName;
  const described = new Set((control?.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
  if (control && !described.has(id)) {
    described.add(id);
    control.setAttribute('aria-describedby', [...described].join(' '));
  }
}
function clearConflictNote(row, control) {
  row.classList.remove('is-conflicted');
  delete row.dataset.conflictTarget;
  const note = row.querySelector('.setting-copy [data-conflict-note]');
  if (note) {
    const described = new Set((control?.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    if (control && described.delete(note.id))
      control.setAttribute('aria-describedby', [...described].join(' '));
    note.remove();
  }
}
function syncDependencies({ skipSearch = false } = {}) {
  const prereqInactive = new WeakSet();
  for (const drawer of document.querySelectorAll('.drawer-section[data-requires]')) {
    if (isDeviceHidden(drawer)) continue;
    const parent = document.getElementById(drawer.dataset.requires),
      up = parent?.closest('.setting-row[data-requires]'),
      above = up && document.getElementById(up.dataset.requires);
    const choice = choiceViews.get(
      document.getElementById(drawer.dataset.requiresChoice || '')?.dataset.choice
    );
    drawer.hidden =
      !parent?.checked ||
      Boolean(above && !above.checked) ||
      isUnsupported(drawer) ||
      Boolean(
        choice &&
          String(drawer.dataset.requiresNot || '')
            .split(',')
            .includes(String(choice.value))
      );
  }
  for (const row of document.querySelectorAll('.setting-row[data-requires]')) {
    if (isDeviceHidden(row)) continue;
    const parent = document.getElementById(row.dataset.requires),
      ancestor = parent?.closest('.setting-row[data-requires]');
    const active = Boolean(parent?.checked) && (!ancestor || !ancestor.classList.contains('is-inactive'));
    row.classList.toggle('is-inactive', !active);
    if (!active) prereqInactive.add(row);
    let blocker = null;
    for (let at = parent; at; ) {
      if (!at.checked) blocker = at;
      const up = at.closest('.setting-row[data-requires]');
      at = up ? document.getElementById(up.dataset.requires) : null;
    }
    row.hidden =
      !active && parent?.closest('.card') === row.closest('.card') && row.dataset.searchReveal !== '1';
    if (!active && blocker && !row.hidden) ensureRequiresNote(row, blocker.id, controlLabel(blocker));
    else ensureRequiresNote(row, '', '');
    const control = row.querySelector('[data-setting], .setting-choice[data-choice]');
    if (control && !control.classList.contains('is-unavailable')) {
      if (active) control.removeAttribute('aria-disabled');
      else control.setAttribute('aria-disabled', 'true');
    }
  }
  syncUnsupported();
  for (const row of document.querySelectorAll('.setting-row[data-requires-choice]')) {
    if (isDeviceHidden(row)) continue;
    const parent = document.getElementById(row.dataset.requiresChoice);
    const parentView = parent ? choiceViews.get(parent.dataset.choice) : null;
    const forbidden = String(row.dataset.requiresNot || '').split(',');
    const parentRow = parent?.closest('.setting-row');
    const active =
      Boolean(parentView) &&
      !forbidden.includes(String(parentView.value)) &&
      (!parentRow || !parentRow.classList.contains('is-inactive'));
    row.classList.toggle('is-inactive', !active);
    if (!active) prereqInactive.add(row);
    row.hidden = !active && row.dataset.searchReveal !== '1';
    if (!active && parent && !row.hidden) ensureRequiresNote(row, parent.id, controlLabel(parent));
    else if (!row.hasAttribute('data-requires')) ensureRequiresNote(row, '', '');
    const control = row.querySelector('[data-setting], .setting-choice[data-choice]');
    if (control) {
      if (active) control.removeAttribute('aria-disabled');
      else control.setAttribute('aria-disabled', 'true');
    }
  }
  // Options that need an optional permission stay visible but dimmed until it is granted, saying what to enable; a
  // click (or Enter/Space) on them leads to the permission's own button. Hidden only where the permission API is.
  for (const row of document.querySelectorAll('.setting-row[data-requires-permission]')) {
    if (isDeviceHidden(row)) continue;
    const { available, granted, name } = permissionState(row.dataset.requiresPermission);
    row.hidden = !available;
    row.classList.toggle('is-inactive', !granted);
    if (!granted) prereqInactive.add(row);
    row.classList.toggle('needs-permission', available && !granted);
    const control = row.querySelector('[data-setting], .setting-choice[data-choice]');
    if (control) {
      if (granted) control.removeAttribute('aria-disabled');
      else control.setAttribute('aria-disabled', 'true');
    }
    permissionNote(
      row,
      control,
      available && !granted ? 'Needs ' : '',
      name,
      'requires-note permission-note'
    );
  }
  // Options that work without it but reach some embeds only through it: a one-line hint, not dimmed.
  for (const row of document.querySelectorAll('.setting-row[data-permission-hint]')) {
    if (isDeviceHidden(row)) continue;
    const { available, granted, partial, name } = permissionState(row.dataset.permissionHint);
    const control = row.querySelector('[data-setting], .setting-choice[data-choice]');
    const lead = !available
      ? ''
      : !granted
        ? row.dataset.permissionHintText || 'Some embedded players need'
        : partial
          ? 'Some other embedded players need'
          : '';
    permissionNote(row, control, lead ? lead + ' ' : '', name, 'permission-hint');
  }
  // Graceful conflict handling: paused overrides preserve stored state without mutating it; scoped rules explain active cooperation.
  const conflictRows = [...document.querySelectorAll('.setting-row[data-conflicts]')];
  for (const row of conflictRows) {
    if (prereqInactive.has(row)) continue;
    const control = row.querySelector('[data-setting], .setting-choice[data-choice]');
    row.classList.remove('is-inactive');
    clearConflictNote(row, control);
    if (control && !control.classList.contains('is-unavailable')) control.removeAttribute('aria-disabled');
  }
  for (const row of conflictRows) {
    if (isDeviceHidden(row)) continue;
    const control = row.querySelector('[data-setting], .setting-choice[data-choice]');
    if (prereqInactive.has(row)) {
      clearConflictNote(row, control);
      continue;
    }
    const rules = parseConflictRules(row.dataset.conflicts);
    const pausedRule = rules.find(
      (r) => r.kind === 'paused' && isSettingControlActive(document.getElementById(r.blockerId))
    );
    if (pausedRule) {
      const blocker = document.getElementById(pausedRule.blockerId);
      row.classList.add('is-inactive', 'is-conflicted');
      row.dataset.conflictTarget = pausedRule.blockerId;
      if (control) control.setAttribute('aria-disabled', 'true');
      setConflictNote(row, control, {
        id: (control?.id || pausedRule.blockerId) + '-conflict-note',
        className: 'requires-note conflict-note',
        message: pausedRule.message,
        blockerId: pausedRule.blockerId,
        blockerName: 'Go to ' + controlLabel(blocker)
      });
      continue;
    }
    const selfActive = isSettingControlActive(control);
    const scopedRule = selfActive
      ? rules.find((r) => r.kind === 'scoped' && isSettingControlActive(document.getElementById(r.blockerId)))
      : null;
    if (scopedRule) {
      const blocker = document.getElementById(scopedRule.blockerId);
      setConflictNote(row, control, {
        id: (control?.id || scopedRule.blockerId) + '-conflict-note',
        className: 'permission-hint conflict-hint',
        message: scopedRule.message,
        blockerId: scopedRule.blockerId,
        blockerName: controlLabel(blocker)
      });
    } else clearConflictNote(row, control);
  }
  if (!skipSearch && searchInput?.value.trim()) applySearchFilter({ fromSync: true });
}
function permissionState(id) {
  const button = document.getElementById(id),
    row = button?.closest('.setting-row');
  const available = Boolean(button) && !row?.hidden;
  const label = document.querySelector('label[for="' + id + '"]');
  return {
    available,
    granted: available && button.dataset.granted === 'true',
    partial: available && button.dataset.partial === 'true',
    name: (label?.textContent || 'the permission').trim(),
    target: id
  };
}
// The note under a row's description, with the permission's name as a link-style button, named by its control.
function permissionNote(row, control, lead, name, className) {
  const copy = row.querySelector('.setting-copy');
  let note = copy?.querySelector('[data-permission-note]');
  const id =
    (control?.id || row.dataset.requiresPermission || row.dataset.permissionHint) + '-permission-note';
  const described = new Set((control?.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
  if (!lead) {
    note?.remove();
    if (control && described.delete(id)) control.setAttribute('aria-describedby', [...described].join(' '));
    return;
  }
  if (!note) {
    note = document.createElement('p');
    note.dataset.permissionNote = '';
    note.id = id;
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'permission-link';
    link.dataset.permissionTarget = row.dataset.requiresPermission || row.dataset.permissionHint;
    note.append(document.createTextNode(''), link);
    copy?.append(note);
  }
  note.className = className;
  note.firstChild.textContent = lead;
  note.lastChild.textContent = name;
  if (control && !described.has(id)) {
    described.add(id);
    control.setAttribute('aria-describedby', [...described].join(' '));
  }
}
// Two clicks, no hunting: dimmed/conflicted/linked rows scroll to the controlling row, outline it briefly and focus it.
function jumpToControl(id) {
  if (!id) return;
  if (searchInput?.value.trim()) clearSettingsSearch({ focusInput: false });
  const target = document.getElementById(id),
    row = target?.closest('.setting-row');
  if (!target || !row || isDeviceHidden(row)) return;
  const drawerBody = row.closest('.drawer-body');
  if (drawerBody && drawerControllers.has(drawerBody.id))
    drawerControllers.get(drawerBody.id).setDrawer(true);
  if (row.hidden) row.hidden = false;
  closeAllMenus();
  const reduced = Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  row.scrollIntoView?.({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
  row.classList.remove('is-pulsing');
  void row.offsetWidth;
  row.classList.add('is-pulsing');
  clearTimeout(row.pulseTimer);
  row.pulseTimer = setTimeout(() => row.classList.remove('is-pulsing'), 1000);
  target.focus({ preventScroll: true });
}
const jumpToPermission = jumpToControl;
// Where a search result is once the search is gone: itself, or the setting it depends on while that one hides it.
function showInPlace(el) {
  const root = document.documentElement;
  root.classList.add('rt-settling');
  if (searchInput?.value) clearSettingsSearch();
  let row = el;
  for (const seen = new Set(); row?.hidden && !seen.has(row); ) {
    seen.add(row);
    const up = row.classList.contains('setting-row')
      ? topUnmetParentId(row) || row.dataset.requires
      : row.dataset.requires;
    const parent = document.getElementById(up || '')?.closest('.setting-row');
    if (!parent) break;
    row = parent;
  }
  if (!row || row.hidden) row = el.closest('.card') || el;
  const body = row.classList.contains('drawer-section')
    ? row.querySelector('.drawer-body')
    : row.closest('.drawer-body');
  if (body) drawerControllers.get(body.id)?.setDrawer(true);
  closeAllMenus();
  const focus =
    row.querySelector(
      row.classList.contains('drawer-section')
        ? '.drawer-toggle'
        : '[data-setting]:not([hidden]),.setting-choice,button,input'
    ) || row.querySelector('button');
  const reduced = Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  // A drawer can be taller than the popup: its heading is what was looked for.
  row.scrollIntoView?.({
    block: row.classList.contains('setting-row') ? 'center' : 'start',
    behavior: reduced ? 'auto' : 'smooth'
  });
  row.classList.remove('is-pulsing');
  void row.offsetWidth;
  row.classList.add('is-pulsing');
  clearTimeout(row.pulseTimer);
  row.pulseTimer = setTimeout(() => row.classList.remove('is-pulsing'), 1000);
  focus?.focus({ preventScroll: true });
  frame(() => frame(() => root.classList.remove('rt-settling')));
  settled();
}
// While searching, a result is a way to its place. Its own switch, menu and links keep working where they are.
function openSearchResult(event) {
  if (!searchInput?.value.trim() || event.button || !settingsPanel.contains(event.target)) return false;
  const toggle = event.target.closest?.('.drawer-toggle');
  if (toggle) {
    event.preventDefault();
    event.stopPropagation();
    showInPlace(toggle.closest('.drawer-section'));
    return true;
  }
  if (event.target.closest?.('button,a,input,select,textarea,[role="menu"],.drawer-inner .mute-form'))
    return false;
  const row = event.target.closest?.('.setting-row');
  if (!row || row.hidden) return false;
  // A label would press its switch.
  event.preventDefault();
  event.stopPropagation();
  showInPlace(row);
  return true;
}
document.addEventListener(
  'click',
  (event) => {
    const conflictLink = event.target.closest?.('.conflict-link');
    if (conflictLink) {
      event.preventDefault();
      event.stopPropagation();
      jumpToControl(conflictLink.dataset.jumpTarget);
      return;
    }
    if (openSearchResult(event)) return;
    const link = event.target.closest?.('.permission-link'),
      permRow = event.target.closest?.('.setting-row.needs-permission');
    if (link || permRow) {
      event.preventDefault();
      event.stopPropagation();
      jumpToControl(link ? link.dataset.permissionTarget : permRow.dataset.requiresPermission);
      return;
    }
    const confRow = event.target.closest?.('.setting-row.is-conflicted');
    if (confRow) {
      event.preventDefault();
      event.stopPropagation();
      jumpToControl(confRow.dataset.conflictTarget);
    }
  },
  true
);
document.addEventListener(
  'keydown',
  (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.target.closest?.('.permission-link, .conflict-link')) return;
    const permRow = event.target.closest?.('.setting-row.needs-permission');
    if (permRow) {
      event.preventDefault();
      event.stopPropagation();
      jumpToControl(permRow.dataset.requiresPermission);
      return;
    }
    const confRow = event.target.closest?.('.setting-row.is-conflicted');
    if (confRow) {
      event.preventDefault();
      event.stopPropagation();
      jumpToControl(confRow.dataset.conflictTarget);
    }
  },
  true
);

// Settings panel live search: filters across labels, descriptions, headings, menus, and keywords; opens matching drawers.
const searchInput = document.getElementById('settings-search');
const searchClear = document.getElementById('settings-search-clear');
const searchStatus = document.getElementById('settings-search-status');
const searchEmpty = document.getElementById('settings-search-empty');
const searchReset = document.getElementById('settings-search-reset');
const settingsPanel = document.getElementById('panel-settings');
const preSearchDrawerState = new Map();
const searchTextByRow = new WeakMap();

function rowSearchText(row) {
  if (searchTextByRow.has(row)) return searchTextByRow.get(row);
  const parts = [];
  const cardHeading = row.closest('.card')?.querySelector('.card-heading h2')?.textContent;
  if (cardHeading) parts.push(cardHeading);
  let prev = row.previousElementSibling;
  while (prev) {
    if (prev.classList.contains('sub-heading')) {
      parts.push(prev.textContent);
      break;
    }
    prev = prev.previousElementSibling;
  }
  const labelEl = row.querySelector('.setting-copy label');
  if (labelEl) parts.push(labelEl.textContent);
  for (const p of row.querySelectorAll(
    '.setting-copy p:not(.requires-note):not([data-permission-note]):not([data-conflict-note])'
  ))
    parts.push(p.textContent);
  if (row.dataset.keywords) parts.push(row.dataset.keywords);
  const choiceBtn = row.querySelector('.setting-choice[data-choice]');
  if (choiceBtn) {
    const view = choiceViews.get(choiceBtn.dataset.choice);
    if (view) for (const opt of view.options) parts.push(opt.textContent, opt.dataset.short || '');
  }
  const text = parts.join(' ').toLowerCase();
  searchTextByRow.set(row, text);
  return text;
}
function isRowPlatformHidden(row) {
  if (isDeviceHidden(row)) return true;
  if (isUnsupported(row) && isUnsupported(document.getElementById(row.dataset.requires))) return true;
  if (row.id === 'direct-embed-row' && !directEmbedAvailable) return true;
  if (
    row.hasAttribute('data-requires-permission') &&
    !permissionState(row.dataset.requiresPermission).available
  )
    return true;
  return false;
}
function topUnmetParentId(row) {
  if (row.hasAttribute('data-requires')) {
    let blocker = null;
    for (let at = document.getElementById(row.dataset.requires); at; ) {
      if (!at.checked) blocker = at;
      const up = at.closest('.setting-row[data-requires]');
      at = up ? document.getElementById(up.dataset.requires) : null;
    }
    if (blocker) return blocker.id;
  }
  if (row.hasAttribute('data-requires-choice')) return row.dataset.requiresChoice;
  return '';
}
function applySearchFilter({ fromSync = false } = {}) {
  if (!searchInput || !settingsPanel) return;
  const tokens = searchInput.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) {
    clearSettingsSearch({ focusInput: false, alreadyEmpty: true, fromSync });
    return;
  }
  if (!preSearchDrawerState.size) {
    for (const [id, ctrl] of drawerControllers) preSearchDrawerState.set(id, ctrl.isOpen());
  }
  if (!fromSync) syncDependencies({ skipSearch: true });
  let totalMatches = 0;
  for (const card of settingsPanel.querySelectorAll('.card:not(.settings-search-empty)')) {
    if (isDeviceHidden(card)) {
      card.hidden = true;
      continue;
    }
    let cardMatches = 0;
    for (const row of card.querySelectorAll('.setting-row')) {
      if (isRowPlatformHidden(row)) {
        row.hidden = true;
        delete row.dataset.searchReveal;
        continue;
      }
      const matched = tokens.every((tok) => rowSearchText(row).includes(tok));
      if (matched) {
        cardMatches++;
        totalMatches++;
        row.hidden = false;
        if (row.classList.contains('is-inactive')) {
          row.dataset.searchReveal = '1';
          const bId = topUnmetParentId(row);
          if (bId) ensureRequiresNote(row, bId, controlLabel(document.getElementById(bId)));
        } else delete row.dataset.searchReveal;
      } else {
        row.hidden = true;
        delete row.dataset.searchReveal;
      }
    }
    for (const drawer of card.querySelectorAll('.drawer-section')) {
      const body = drawer.querySelector('.drawer-body');
      let hasMatch = [...drawer.querySelectorAll('.setting-row')].some((r) => !r.hidden);
      // A drawer that holds a form instead of rows (Mute rules) is found by its own words.
      if (!hasMatch && drawer.dataset.keywords && !isDeviceHidden(drawer)) {
        const text = (
          drawer.querySelector('.drawer-copy')?.textContent +
          ' ' +
          drawer.dataset.keywords
        ).toLowerCase();
        if (tokens.every((token) => text.includes(token))) {
          hasMatch = true;
          cardMatches++;
          totalMatches++;
        }
      }
      drawer.hidden = !hasMatch;
      if (hasMatch && body && drawerControllers.has(body.id)) drawerControllers.get(body.id).setDrawer(true);
    }
    for (const sub of card.querySelectorAll('.sub-heading')) {
      let hasVisible = false;
      for (
        let el = sub.nextElementSibling;
        el &&
        !el.classList.contains('sub-heading') &&
        !(
          el.classList.contains('drawer-section') &&
          !el.dataset.surfaces &&
          !el.hasAttribute('data-triggers')
        );
        el = el.nextElementSibling
      ) {
        if ((el.classList.contains('setting-row') || el.dataset.surfaces) && !el.hidden) {
          hasVisible = true;
          break;
        }
      }
      sub.hidden = !hasVisible;
    }
    for (const extra of card.querySelectorAll('.group-note, .card-action-row'))
      extra.hidden = cardMatches === 0;
    card.hidden = cardMatches === 0;
  }
  if (searchClear) searchClear.hidden = false;
  if (searchStatus) {
    searchStatus.hidden = false;
    searchStatus.textContent =
      totalMatches === 0
        ? 'No matching settings'
        : (totalMatches === 1 ? '1 matching setting' : totalMatches + ' matching settings') +
          '. Select one to go to it.';
  }
  settingsPanel.toggleAttribute('data-searching', true);
  if (searchEmpty) searchEmpty.hidden = totalMatches > 0;
  settled();
}
function clearSettingsSearch({ focusInput = false, alreadyEmpty = false, fromSync = false } = {}) {
  if (!searchInput) return;
  if (!alreadyEmpty && searchInput.value) searchInput.value = '';
  if (settingsPanel) {
    for (const row of settingsPanel.querySelectorAll('.setting-row')) {
      delete row.dataset.searchReveal;
      if (row.id === 'direct-embed-row') row.hidden = !directEmbedAvailable;
      else if (isDeviceHidden(row)) row.hidden = true;
      else if (
        !row.hasAttribute('data-requires') &&
        !row.hasAttribute('data-requires-choice') &&
        !row.hasAttribute('data-requires-permission')
      )
        row.hidden = false;
    }
    for (const sub of settingsPanel.querySelectorAll('.sub-heading'))
      sub.hidden = sub.id === 'embed-controls-heading' ? !directEmbedAvailable : false;
    for (const extra of settingsPanel.querySelectorAll('.group-note, .card-action-row')) extra.hidden = false;
    for (const drawer of settingsPanel.querySelectorAll('.drawer-section'))
      drawer.hidden = isDeviceHidden(drawer);
    for (const card of settingsPanel.querySelectorAll('.card:not(.settings-search-empty)'))
      card.hidden = isDeviceHidden(card);
  }
  if (preSearchDrawerState.size) {
    for (const [id, wasOpen] of preSearchDrawerState) {
      drawerControllers.get(id)?.setDrawer(wasOpen);
    }
    preSearchDrawerState.clear();
  }
  settingsPanel?.removeAttribute('data-searching');
  if (searchClear) searchClear.hidden = true;
  if (searchStatus) {
    searchStatus.hidden = true;
    searchStatus.textContent = '';
  }
  if (searchEmpty) searchEmpty.hidden = true;
  if (!fromSync) syncDependencies({ skipSearch: true });
  settled();
  if (focusInput) searchInput.focus({ preventScroll: true });
}
searchInput?.addEventListener('input', () => applySearchFilter());
searchClear?.addEventListener('click', () => clearSettingsSearch({ focusInput: true }));
searchReset?.addEventListener('click', () => clearSettingsSearch({ focusInput: true }));
searchInput?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && searchInput.value.trim() && !event.isComposing) {
    const first = [
      ...settingsPanel.querySelectorAll(
        '.card:not([hidden]) .setting-row:not([hidden]),.card:not([hidden]) .drawer-section[data-keywords]:not([hidden])'
      )
    ].find((el) => !el.closest('[hidden]'));
    if (first) {
      event.preventDefault();
      showInPlace(first);
    }
    return;
  }
  if (event.key === 'Escape' && searchInput.value) {
    event.preventDefault();
    event.stopPropagation();
    clearSettingsSearch({ focusInput: true });
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
  if (selectedTab?.dataset.tab !== 'settings' || !searchInput) return;
  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable))
    return;
  event.preventDefault();
  if (settingsPanel) settingsPanel.scrollTop = 0;
  searchInput.focus({ preventScroll: true });
});

// Accurate counters: count visible active booleans + visible overridden selectors; exclude historyLimit, clickAudio, action/permission buttons, and hidden device cards.
const isCountable = (control) =>
  !isDeviceHidden(control) &&
  (!isUnsupported(control) || control.dataset.usable === 'true') &&
  control.dataset.count !== 'exclude';
function isControlActive(control) {
  if (control.closest('.setting-row')?.classList.contains('is-inactive')) return false;
  if (control.hasAttribute('data-setting')) return Boolean(control.checked);
  if (control.hasAttribute('data-choice')) {
    const view = choiceViews.get(control.dataset.choice);
    return Boolean(view && view.isModified());
  }
  return false;
}
function syncSummary() {
  const switches = [...document.querySelectorAll('[data-setting]')];
  if (switches.some((c) => c.classList.contains('is-unavailable'))) {
    const summary = document.getElementById('feature-summary');
    if (summary) summary.textContent = 'Settings unavailable';
    return;
  }
  const allControls = [
    ...document.querySelectorAll(
      '#panel-settings [data-setting], #panel-settings .setting-choice[data-choice]'
    )
  ].filter(isCountable);
  const summary = document.getElementById('feature-summary');
  if (summary)
    summary.textContent =
      allControls.filter(isControlActive).length + ' of ' + allControls.length + ' active';

  for (const card of document.querySelectorAll('#panel-settings .card')) {
    if (isDeviceHidden(card)) continue;
    const own = [...card.querySelectorAll('[data-setting], .setting-choice[data-choice]')].filter(
      isCountable
    );
    const count = card.querySelector('.group-count');
    if (!count) continue;
    const activeCount = own.filter(isControlActive).length;
    if (count.dataset.countMode === 'media') {
      count.textContent = activeCount === 0 ? 'Default' : activeCount + ' of ' + own.length + ' active';
      count.classList.toggle('is-modified', activeCount > 0);
    } else {
      count.textContent = activeCount + ' of ' + own.length + ' on';
    }
  }

  // Count enabled switches in surface and check-trigger drawers, or choices that differ from their defaults.
  for (const drawer of document.querySelectorAll('.drawer-section:is([data-surfaces],[data-triggers])')) {
    const badge = drawer.querySelector('.drawer-title .badge'),
      own = [
        ...drawer.querySelectorAll('.drawer-body [data-setting], .drawer-body .setting-choice[data-choice]')
      ];
    const active = own.filter(isControlActive).length;
    badge.hidden = !own.length;
    badge.textContent =
      drawer.dataset.surfaces === 'choices'
        ? active
          ? active + ' changed'
          : 'Default'
        : active + ' of ' + own.length + ' on';
  }
  // Enhancements drawer live badge & Videos & Embeds Reset button visibility.
  const enhBadge = document.getElementById('enhancements-badge');
  if (enhBadge && enhancementsBody) {
    const enhControls = [
      ...enhancementsBody.querySelectorAll('[data-setting], .setting-choice[data-choice]')
    ].filter(isCountable);
    const enhActive = enhControls.filter(isControlActive).length;
    enhBadge.hidden = enhActive === 0;
    enhBadge.textContent = enhActive > 0 ? enhActive + ' active' : '';
  }
  const resetBtn = document.getElementById('reset-video-defaults');
  const videosCard = document.getElementById('videos-card');
  if (resetBtn && videosCard) {
    const anyVideoModified = [
      ...videosCard.querySelectorAll('[data-setting], .setting-choice[data-choice]')
    ].some((c) => {
      if (isDeviceHidden(c) || c.closest('.setting-row')?.classList.contains('is-inactive')) return false;
      if (c.hasAttribute('data-setting'))
        return Boolean(c.checked) !== Boolean(VIDEO_DEFAULTS[c.dataset.setting]);
      const view = choiceViews.get(c.dataset.choice);
      return Boolean(view && view.isModified());
    });
    resetBtn.hidden = !anyVideoModified;
  }

  // Data tab Chat Search Paused indicator (Clear buttons stay active).
  const chatToggle = document.getElementById('chat-search'),
    pausedPill = document.getElementById('chat-paused-pill'),
    statsBox = document.getElementById('chat-stats-box');
  if (chatToggle) {
    const paused = !chatToggle.checked;
    if (pausedPill) pausedPill.hidden = !paused;
    if (statsBox) statsBox.classList.toggle('is-paused', paused);
  }
}

try {
  const manifest = globalThis.chrome?.runtime?.getManifest?.();
  const version = document.querySelector('#version');
  if (manifest && version)
    version.textContent = 'v' + (manifest.version_name || manifest.version).replace(/ preview$/, '');
} catch {}

// Redaction launcher
document.getElementById('open-redaction')?.addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    let url;
    try {
      url = new URL(tab?.url);
    } catch {}
    if (
      tab?.id != null &&
      url?.protocol === 'https:' &&
      ['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(url.hostname)
    ) {
      let opened = false;
      try {
        opened =
          (await chrome.tabs.sendMessage(tab.id, { scope: 'rt-redact', action: 'open' }, { frameId: 0 }))
            ?.opened === true;
      } catch {}
      if (!opened) {
        url.hash = 'rt-redact';
        await chrome.tabs.update(tab.id, { url: url.href });
      }
    } else await chrome.tabs.create({ url: 'https://www.reddit.com/user/me/#rt-redact' });
    window.close?.();
  } catch {
    button.disabled = false;
    document.getElementById('redaction-open-status').textContent =
      'Couldn’t open Redaction. Open a Reddit page and try again.';
  }
});

// Tabs & scroll-fade
const tabs = [...document.querySelectorAll('[role="tab"]')];
let selectedTab;
function showTab(name, { focus = false } = {}) {
  const tab = tabs.find((t) => t.dataset.tab === name) || tabs[0];
  if (selectedTab === tab) {
    if (focus) tab.focus({ preventScroll: true });
    return;
  }
  closeAllMenus();
  selectedTab = tab;
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
  }
  const statusBar = document.getElementById('settings-status');
  if (statusBar)
    statusBar.dataset.inactive = String(
      tab.dataset.tab !== 'settings' && !statusBar.classList.contains('error')
    );
  if (focus) tab.focus({ preventScroll: true });
  if (tab.dataset.tab === 'data' && !messageStatsRead) updateDataTab();
  if (tab.dataset.tab === 'settings') {
    loadDirectEmbedControls();
    loadRemovalAccount();
  }
  settled();
}
function syncFade(panel) {
  if (!panel) return;
  const room = panel.scrollHeight - panel.clientHeight,
    top = panel.scrollTop;
  panel.dataset.more = room <= 1 ? 'none' : top <= 1 ? 'end' : top >= room - 1 ? 'start' : 'both';
}
let fadePending = false;
function settled() {
  if (isTouch || fadePending) return;
  fadePending = true;
  frame(() => {
    fadePending = false;
    syncFade(document.querySelector('.panel:not([hidden])'));
  });
}
for (const panel of document.querySelectorAll('.panel'))
  panel.addEventListener('scroll', settled, { passive: true });
for (const tab of tabs) {
  tab.addEventListener('click', () => showTab(tab.dataset.tab));
  tab.addEventListener('keydown', (event) => {
    const at = tabs.indexOf(tab),
      next = {
        ArrowRight: (at + 1) % tabs.length,
        ArrowLeft: (at - 1 + tabs.length) % tabs.length,
        Home: 0,
        End: tabs.length - 1
      }[event.key];
    if (next == null) return;
    event.preventDefault();
    showTab(tabs[next].dataset.tab, { focus: true });
  });
}
document
  .getElementById('manage-features')
  ?.addEventListener('click', () => showTab('settings', { focus: true }));
document.addEventListener('change', (event) => {
  if (event.target.matches?.('[data-setting]')) {
    syncDependencies();
    syncSummary();
    settled();
  }
});

// Removal account check clearing (scoped to active signed-in Reddit tab).
let removalTab = null,
  removalAccount = null,
  removalClearTimer = null,
  removalRead = 0,
  removalClearing = false;
async function loadRemovalAccount() {
  const clear = document.getElementById('clear-removal-history');
  if (!clear) return;
  const read = ++removalRead;
  removalAccount = null;
  removalTab = null;
  clear.disabled = true;
  clearTimeout(removalClearTimer);
  removalClearTimer = null;
  clear.textContent = 'Clear this account’s checks';
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!Number.isInteger(tab?.id) || !/^https:\/\/(?:www\.|new\.|sh\.)?reddit\.com\//.test(tab.url || ''))
      throw Error('Open a signed-in Reddit tab to manage your checks.');
    const result = await chrome.runtime.sendMessage({
      scope: 'rt-removal',
      action: 'identity',
      tabId: tab.id
    });
    if (read !== removalRead || !result?.ok || !/^[\w-]{1,20}$/.test(result.value?.username || '')) return;
    removalTab = tab.id;
    removalAccount = result.value;
    clear.disabled = removalClearing;
  } catch {}
}
document.getElementById('clear-removal-history')?.addEventListener('click', async (event) => {
  const button = event.currentTarget;
  if (removalTab == null) return;
  if (!removalClearTimer) {
    button.textContent = 'Confirm clear for u/' + removalAccount.username;
    removalClearTimer = setTimeout(() => {
      removalClearTimer = null;
      button.textContent = 'Clear this account’s checks';
    }, 6000);
    return;
  }
  clearTimeout(removalClearTimer);
  removalClearTimer = null;
  removalClearing = true;
  button.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({
      scope: 'rt-removal',
      action: 'clear',
      tabId: removalTab,
      owner: removalAccount?.owner
    });
    if (!result?.ok) throw Error(result?.error);
    document.getElementById('removal-status').textContent =
      'This account’s checks cleared. New observations start a fresh baseline.';
    await loadRemovalAccount();
  } catch {
    document.getElementById('removal-status').textContent = 'Could not clear checks. Please retry.';
  } finally {
    removalClearing = false;
    button.disabled = removalTab == null;
    button.textContent = 'Clear this account’s checks';
  }
});

initChoices();
readVisualAccess();
loadSettings();
// Always opens on Home. Versions up to 0.69.0 kept the last tab.
try {
  localStorage.removeItem('rt-popup-tab');
} catch {}
showTab('home');
