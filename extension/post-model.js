/* Public post data only. Archive snapshots never establish current deletion status. */
(() => {
  'use strict';
  const validateUsername = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,20}$/.test(value);
  const validateId = (value) => typeof value === 'string' && /^(?:t3_)?[a-z0-9]{1,10}$/i.test(value);
  const validateCommentId = (value) => typeof value === 'string' && /^(?:t1_)?[a-z0-9]{1,32}$/i.test(value);
  const idOf = (value) => (validateId(value) ? value.toLowerCase().replace(/^t3_/, '') : '');
  const str = (value, max) => (typeof value === 'string' ? value.slice(0, max).replace(/\u0000/g, '') : '');
  const hexColor = (value) =>
    typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim() : '';
  const redditAssetHosts = /(?:^|\.)(?:redd\.it|redditmedia\.com|reddituploads\.com|redditstatic\.com)$/i;
  function redditAssetUrl(value) {
    if (typeof value !== 'string' || value.length > 4096) return '';
    try {
      const url = new URL(value.replace(/&amp;/gi, '&'));
      return url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.port &&
        redditAssetHosts.test(url.hostname)
        ? url.href
        : '';
    } catch {
      return '';
    }
  }
  const flairTone = (value) => {
    const tone = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return tone === 'light' || tone === 'dark' ? tone : '';
  };
  function normalizeFlairRichtext(list) {
    if (!Array.isArray(list)) return null;
    const out = [];
    for (const entry of list.slice(0, 20)) {
      if (entry?.e === 'text') {
        const t = str(entry.t, 200);
        if (t) out.push({ e: 'text', t });
      } else if (entry?.e === 'emoji') {
        const u = redditAssetUrl(entry.u);
        if (u) out.push({ e: 'emoji', u });
      }
    }
    return out.length ? out : null;
  }
  function normalizeCrosspost(raw) {
    raw = raw?.data || raw;
    if (!raw || typeof raw !== 'object') return null;
    const id = idOf(raw.id || raw.name || raw.fullname),
      author = str(raw.author, 20),
      created = Number(raw.created_utc ?? raw.created);
    if (
      !id ||
      !(validateUsername(author) || author === '[deleted]') ||
      !Number.isFinite(created) ||
      created <= 0 ||
      created > 32503680000
    )
      return null;
    const score = Number(raw.score),
      comments = Number(raw.num_comments ?? raw.numComments ?? raw.comments);
    return {
      id,
      subreddit: str(raw.subreddit, 100),
      author,
      title: str(raw.title, 1000),
      permalink: safeUrl(raw.permalink, true) || 'https://www.reddit.com/comments/' + id + '/',
      created: Math.floor(created),
      score: Number.isFinite(score) ? Math.max(-1e9, Math.min(1e9, score)) : 0,
      numComments: Number.isFinite(comments) ? Math.max(0, Math.min(1e9, Math.floor(comments))) : 0,
      media: normalizeMedia(raw)
    };
  }
  function normalizePoll(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.options)) return null;
    const options = [];
    for (const opt of raw.options.slice(0, 20)) {
      const text = str(opt?.text, 300).trim();
      if (!text) continue;
      const rawVotes = opt?.vote_count ?? opt?.votes,
        n = Number(rawVotes);
      const votes =
        rawVotes != null && rawVotes !== '' && Number.isFinite(n) && n >= 0
          ? Math.min(1e9, Math.floor(n))
          : null;
      options.push({ text, votes });
    }
    if (!options.length) return null;
    const rawTotal = raw.total_vote_count ?? raw.totalVotes,
      totalNum = Number(rawTotal);
    const totalVotes =
      rawTotal != null && rawTotal !== '' && Number.isFinite(totalNum) && totalNum >= 0
        ? Math.min(1e9, Math.floor(totalNum))
        : 0;
    let closed = false;
    if (typeof raw.closed === 'boolean') closed = raw.closed;
    else {
      const end = Number(raw.voting_end_timestamp);
      if (Number.isFinite(end) && end > 0) closed = (end < 1e12 ? end * 1000 : end) <= Date.now();
    }
    return { options, totalVotes, closed };
  }
  function normalizeOembed(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const provider = str(raw.provider_name ?? raw.provider, 100).trim();
    const title = str(raw.title, 300).trim();
    const thumbnail = redditAssetUrl(raw.thumbnail_url ?? raw.thumbnail);
    return provider || title || thumbnail ? { provider, title, thumbnail } : null;
  }
  // Archive retrieval time arrives as epoch seconds, sometimes as a numeric string. Anything else is omitted.
  const retrievedAt = (value) => {
    const number =
      typeof value === 'number'
        ? value
        : typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)
          ? Number(value)
          : NaN;
    return Number.isFinite(number) && number > 0 && number <= 32503680000 ? Math.floor(number) : 0;
  };
  function safeUrl(value, redditOnly = false) {
    if (
      typeof value !== 'string' ||
      value.length > 4096 ||
      !(redditOnly ? /^(?:https:\/\/|\/(?!\/))/i : /^https?:\/\//i).test(value)
    )
      return '';
    try {
      const url = new URL(value, 'https://www.reddit.com');
      if (
        !['https:', 'http:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        (redditOnly &&
          (!['reddit.com', 'www.reddit.com', 'old.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(
            url.hostname
          ) ||
            url.protocol !== 'https:'))
      )
        return '';
      return url.href;
    } catch {
      return '';
    }
  }
  // Whether this browser can hold a signed-out Reddit session beside the reader's own (Chromium's credentialless frames).
  // Asked of the browser itself: content scripts have no reliable way to be told which browser it is.
  function signedOutReads() {
    return Boolean(
      globalThis.HTMLIFrameElement?.prototype && 'credentialless' in globalThis.HTMLIFrameElement.prototype
    );
  }
  function avatarUrl(value) {
    const url = safeUrl(value);
    return url.startsWith('https://') ? url : '';
  }
  // Only Reddit's image hosts are loaded automatically. Archive URLs may contain
  // HTML-escaped query separators; decoding those is not HTML execution.
  function mediaUrl(value) {
    if (typeof value !== 'string' || value.length > 4096) return '';
    try {
      const url = new URL(value.replace(/&amp;/gi, '&'));
      return url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.port &&
        [
          'i.redd.it',
          'preview.redd.it',
          'cf.preview.redd.it',
          'external-preview.redd.it',
          'i.reddituploads.com',
          'a.thumbs.redditmedia.com',
          'b.thumbs.redditmedia.com'
        ].includes(url.hostname) &&
        /\.(?:jpe?g|png|gif|webp)$/i.test(url.pathname)
        ? url.href
        : '';
    } catch {
      return '';
    }
  }
  function videoUrl(value, extension) {
    if (typeof value !== 'string' || value.length > 4096) return '';
    try {
      const url = new URL(value.replace(/&amp;/gi, '&'));
      return url.protocol === 'https:' &&
        url.hostname === 'v.redd.it' &&
        !url.username &&
        !url.password &&
        !url.port &&
        new RegExp('^/[a-z0-9]+/[^/]+\\.' + extension + '$', 'i').test(url.pathname)
        ? url.href
        : '';
    } catch {
      return '';
    }
  }
  function normalizeMedia(raw) {
    const result = [],
      seen = new Set();
    const dims = (item, source) => {
      const width = Number(source?.width ?? source?.x),
        height = Number(source?.height ?? source?.y);
      if (
        Number.isInteger(width) &&
        width > 0 &&
        width <= 20000 &&
        Number.isInteger(height) &&
        height > 0 &&
        height <= 20000
      ) {
        item.width = width;
        item.height = height;
      }
    };
    const add = (value, kind, dimensions) => {
      const url = mediaUrl(value);
      if (url && !seen.has(url) && result.length < 20) {
        seen.add(url);
        const item = { url, kind };
        dims(item, dimensions);
        result.push(item);
      }
    };
    const addVideo = (source, poster) => {
      if (!source || result.length) return;
      const hls = videoUrl(source.hls ?? source.hls_url, 'm3u8'),
        dash = videoUrl(source.dash ?? source.dash_url, 'mpd'),
        fallback = videoUrl(source.fallback ?? source.fallback_url, 'mp4');
      const first = hls || dash || fallback;
      if (!first) return;
      const id = new URL(first).pathname.split('/')[1],
        same = (value) => (value && new URL(value).pathname.split('/')[1] === id ? value : '');
      const item = {
        kind: 'video',
        hls: same(hls),
        dash: same(dash),
        fallback: same(fallback),
        poster: mediaUrl(poster || source.poster),
        hasAudio:
          typeof source.hasAudio === 'boolean'
            ? source.hasAudio
            : typeof source.has_audio === 'boolean'
              ? source.has_audio
              : null
      };
      dims(item, source);
      const duration = Number(source.duration);
      if (Number.isFinite(duration) && duration > 0 && duration <= 86400) item.duration = duration;
      result.push(item);
    };
    // A second normalization happens across the worker boundary; validate again.
    if (Array.isArray(raw.media))
      for (const item of raw.media.slice(0, 20)) {
        if (item?.kind === 'video') addVideo(item);
        else if (['image', 'preview', 'thumbnail'].includes(item?.kind)) add(item.url, item.kind, item);
      }
    const preview = Array.isArray(raw.preview?.images) ? raw.preview.images[0]?.source : null;
    if (!result.length && (raw.is_video === true || raw.post_hint === 'hosted:video'))
      addVideo(raw.secure_media?.reddit_video || raw.media?.reddit_video, preview?.url);
    const items = Array.isArray(raw.gallery_data?.items) ? raw.gallery_data.items.slice(0, 20) : [];
    if (!result.length)
      for (const item of items) {
        const id = item?.media_id;
        if (typeof id !== 'string' || !/^[a-z0-9]{1,40}$/i.test(id)) continue;
        const entry = raw.media_metadata?.[id];
        if (entry?.e === 'Image' && /^image\/(?:jpe?g|png|gif|webp)$/i.test(entry.m || ''))
          add(entry.s?.u, 'image', entry.s);
      }
    if (!items.length && !result.length) {
      const direct = mediaUrl(raw.url);
      if (direct && new URL(direct).hostname === 'i.redd.it') add(direct, 'image', preview);
      if (!result.length && preview)
        add(preview.url, raw.post_hint === 'image' ? 'image' : 'preview', preview);
    }
    if (!result.length) add(raw.thumbnail, 'thumbnail');
    return result;
  }
  // Viewed-posts History: 20 is Reddit's own limit (nothing recorded); 0 means no limit.
  const HISTORY_LIMITS = Object.freeze([20, 100, 500, 1000, 5000, 0]);
  const VIDEO_DEFAULTS = Object.freeze({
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
  });
  const SETTINGS_DEFAULTS = Object.freeze({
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
    // Phone navigation bar per page group: Reddit's own ('default'), hidden while scrolling down ('scroll'), or 'hidden'.
    navHome: 'scroll',
    navFeeds: 'default',
    navCommunity: 'default',
    navPost: 'scroll',
    navProfile: 'default',
    navSearch: 'default',
    ...VIDEO_DEFAULTS
  });
  function normalizeSettings(raw) {
    return {
      postDiscovery: raw?.postDiscovery !== false,
      feedControls: raw?.feedControls !== false,
      blockedProfiles: raw?.blockedProfiles !== false,
      // Part of blockedProfiles in earlier versions: follows it until chosen.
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
      visualClick: ['post', 'viewer', 'inline'].includes(raw?.visualClick) ? raw.visualClick : 'post',
      visualSearchMediaButton: raw?.visualSearchMediaButton === true,
      visualNsfw: raw?.visualNsfw === true,
      reverseImageSearch: raw?.reverseImageSearch === true,
      reverseEntry: ['both', 'menu', 'lens'].includes(raw?.reverseEntry) ? raw.reverseEntry : 'both',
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
      commentThreadlines: ['off', 'classic', 'muted', 'autumn'].includes(raw?.commentThreadlines)
        ? raw.commentThreadlines
        : 'off',
      commentThreadlinesCvd: raw?.commentThreadlinesCvd === true,
      commentJump: ['off', 'easy', 'pro'].includes(raw?.commentJump) ? raw.commentJump : 'off',
      commentJumpSide: ['right', 'left'].includes(raw?.commentJumpSide) ? raw.commentJumpSide : 'right',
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
      unreadUnvisitedTheme: ['match', 'gold', 'amber', 'teal', 'blue'].includes(raw?.unreadUnvisitedTheme)
        ? raw.unreadUnvisitedTheme
        : 'match',
      unreadBadgeHome: raw?.unreadBadgeHome !== false,
      unreadBadgeSubreddits: raw?.unreadBadgeSubreddits !== false,
      unreadBadgeProfiles: raw?.unreadBadgeProfiles !== false,
      unreadBadgeSearch: raw?.unreadBadgeSearch !== false,
      unreadMarkHome: raw?.unreadMarkHome !== false,
      unreadMarkSubreddits: raw?.unreadMarkSubreddits !== false,
      unreadMarkProfiles: raw?.unreadMarkProfiles === true,
      unreadMarkSearch: raw?.unreadMarkSearch !== false,
      unreadDefaultMode: ['lastVisit', '15m', '1h', '6h', '24h', 'off'].includes(raw?.unreadDefaultMode)
        ? raw.unreadDefaultMode
        : 'lastVisit',
      unreadTheme: ['gold', 'amber', 'teal', 'blue'].includes(raw?.unreadTheme) ? raw.unreadTheme : 'gold',
      unreadSkipOwn: raw?.unreadSkipOwn !== false,
      unreadTrackPrivate: raw?.unreadTrackPrivate === true,
      unreadRetentionDays: [7, 30, 90, -1].includes(Number(raw?.unreadRetentionDays))
        ? Number(raw.unreadRetentionDays)
        : 30,
      unreadVisitLimit:
        Number.isInteger(Number(raw?.unreadVisitLimit)) &&
        Number(raw.unreadVisitLimit) >= 1 &&
        Number(raw.unreadVisitLimit) <= 15
          ? Number(raw.unreadVisitLimit)
          : SETTINGS_DEFAULTS.unreadVisitLimit,
      contentMuting: raw?.contentMuting === true,
      muteCommentAction: ['placeholder', 'collapse', 'hide'].includes(raw?.muteCommentAction)
        ? raw.muteCommentAction
        : 'placeholder',
      muteCommentReplies: ['keep', 'collapse', 'hide'].includes(raw?.muteCommentReplies)
        ? raw.muteCommentReplies
        : 'keep',
      muteShowPeek: raw?.muteShowPeek !== false,
      muteHidePostBody: raw?.muteHidePostBody === true,
      muteSelection: raw?.muteSelection !== false,
      muteHome: raw?.muteHome !== false,
      muteSubreddits: raw?.muteSubreddits !== false,
      muteProfiles: raw?.muteProfiles !== false,
      muteSearch: raw?.muteSearch !== false,
      muteComments: raw?.muteComments !== false,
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
      historyLimit: HISTORY_LIMITS.includes(raw?.historyLimit) ? raw.historyLimit : 20,
      // Before this choice existed, a longer History kept NSFW posts too: that stays until it is turned off.
      historyNsfw:
        typeof raw?.historyNsfw === 'boolean'
          ? raw.historyNsfw
          : HISTORY_LIMITS.includes(raw?.historyLimit) && raw.historyLimit !== 20,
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
      ...navSettings(raw),
      ...videoSettings(raw)
    };
  }
  const NAV_DEFAULTS = Object.freeze({
    navHome: 'scroll',
    navFeeds: 'default',
    navCommunity: 'default',
    navPost: 'scroll',
    navProfile: 'default',
    navSearch: 'default'
  });
  function navSettings(raw) {
    const out = {};
    for (const [key, fallback] of Object.entries(NAV_DEFAULTS))
      out[key] = ['default', 'scroll', 'hidden'].includes(raw?.[key]) ? raw[key] : fallback;
    return out;
  }
  // Videos & Embeds: every media/enhancement setting defaults to passive ('default'/'muted'/'off'/'auto'/false)
  // so fresh installs leave Reddit & third-party embeds untouched. Legacy 0.46–0.54 explicit choices migrate cleanly.
  function videoSettings(raw) {
    const starts = ['default', 'autoplay', 'preview', 'play'];
    const mapStart = (value) =>
      starts.includes(value)
        ? value
        : value === 'hover' || value === 'stop'
          ? 'preview'
          : value === 'reddit'
            ? 'default'
            : null;
    const pick = (key, allowed, fallback) => (allowed.includes(raw?.[key]) ? raw[key] : fallback);
    const videoStart =
      mapStart(raw?.videoStart) ??
      mapStart(raw?.videoStartTouch) ??
      (raw?.videoPreviewsInView === true ? 'preview' : 'default');
    const embedStart = mapStart(raw?.embedStart) ?? mapStart(raw?.embedStartTouch) ?? 'default';
    const gifStart = mapStart(raw?.gifStart) ?? mapStart(raw?.gifStartTouch) ?? 'default';
    const mediaClickAction = pick(
      'mediaClickAction',
      ['default', 'inline', 'open', 'fullscreen'],
      ['muted', 'sound', 'here'].includes(raw?.videoPreviewClick) || raw?.videoPreviewClickPlays === true
        ? 'inline'
        : raw?.videoPreviewClick === 'open'
          ? 'open'
          : 'default'
    );
    const clickAudio = pick(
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
    );
    const videoOpenPost = pick(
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
    );
    const videoScrollAway = pick('videoScrollAway', ['default', 'pause', 'mini'], 'default');
    return {
      videoStart,
      embedStart,
      gifStart,
      mediaClickAction,
      clickAudio,
      embedBlockLinks: pick('embedBlockLinks', ['off', 'feed', 'posts', 'both'], 'off'),
      singleVideo: raw?.singleVideo === true,
      volumeMemory: raw?.volumeMemory === true,
      videoScrollAway,
      videoOpenPost,
      cardClickAudio: pick('cardClickAudio', ['keep', 'muted', 'unmute'], 'keep'),
      // A post's own video when the post is the page the tab first loaded (link, new tab, reload).
      videoDirectOpen: pick('videoDirectOpen', ['default', 'muted', 'sound', 'paused'], 'default'),
      holdFor2x: raw?.holdFor2x === true,
      loopPolicy: pick('loopPolicy', ['default', 'always', 'never', 'short'], 'default'),
      streamQuality: pick('streamQuality', ['auto', 'max', 'saver'], 'auto')
    };
  }
  // Strip share tracking without resolving URLs or touching message/clipboard contents that are not a single URL.
  function cleanShareUrl(value, canonical = '') {
    if (typeof value !== 'string' || value !== value.trim()) return value;
    let url;
    try {
      url = new URL(value);
    } catch {
      return value;
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return value;
    if (url.hostname === 'redd.it' && /^\/[a-z0-9]{1,10}\/?$/i.test(url.pathname))
      return 'https://www.reddit.com/comments/' + url.pathname.split('/')[1] + '/';
    if (
      ![
        'reddit.com',
        'www.reddit.com',
        'old.reddit.com',
        'new.reddit.com',
        'sh.reddit.com',
        'm.reddit.com'
      ].includes(url.hostname)
    )
      return value;
    const permalink = /^\/(?:(?:r|user)\/[^/]+\/)?comments\/[a-z0-9]{1,10}(?:\/[^?#]*)?$/i;
    const short = url.pathname.match(/^\/(?:r\/([A-Za-z0-9_]{2,21})\/)?s\/[A-Za-z0-9_-]+\/?$/);
    if (short) {
      let target;
      try {
        target = new URL(canonical, 'https://www.reddit.com');
      } catch {
        return value;
      }
      const sub = target.pathname.match(/^\/r\/([^/]+)\//i)?.[1];
      if (
        target.protocol !== 'https:' ||
        !['reddit.com', 'www.reddit.com'].includes(target.hostname) ||
        target.username ||
        target.password ||
        target.port ||
        !permalink.test(target.pathname) ||
        (short[1] && sub?.toLowerCase() !== short[1].toLowerCase())
      )
        return value;
      url = target;
    }
    if (permalink.test(url.pathname)) {
      url.hostname = 'www.reddit.com';
      url.search = '';
      url.hash = '';
      return url.href;
    }
    // Functional parameters on searches, feeds and profiles remain intact.
    for (const key of [...url.searchParams.keys()])
      if (/^(?:utm_.+|share_id|share_token|rdt|ref|ref_source)$/i.test(key)) url.searchParams.delete(key);
    return url.href;
  }
  function stripTranslationParam(value) {
    if (typeof value !== 'string' || !value || value.length > 4096) return '';
    let url;
    try {
      url = new URL(value);
    } catch {
      return '';
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
    if (
      ![
        'reddit.com',
        'www.reddit.com',
        'old.reddit.com',
        'new.reddit.com',
        'sh.reddit.com',
        'm.reddit.com'
      ].includes(url.hostname)
    )
      return '';
    if (!url.searchParams.has('tl')) return '';
    url.searchParams.delete('tl');
    return url.href;
  }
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
  function exportSettingsPayload(raw, version = '', { muteRules = null } = {}) {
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
  function snapshotStatus(raw, body) {
    if (body === '[deleted]' || raw.removed_by_category === 'deleted' || raw.status === 'deleted')
      return 'deleted';
    if (body === '[removed]' || raw.removed_by_category || raw.status === 'removed') return 'removed';
    return raw.status === 'unknown' ? 'unknown' : 'available';
  }
  // Post type for local filtering (Arctic Shift has no type filter). Already-normalized posts keep theirs.
  const postTypes = [
    'text',
    'textmedia',
    'poll',
    'image',
    'gif',
    'video',
    'gallery',
    'link',
    'embed',
    'crosspost'
  ];
  const embedHosts =
    /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|streamable\.com|twitch\.tv|dailymotion\.com|dai\.ly|gfycat\.com|redgifs\.com|tiktok\.com|rumble\.com|soundcloud\.com|spotify\.com|twitter\.com|x\.com)$/i;
  const embedProviders =
    /youtube|vimeo|streamable|twitch|dailymotion|gfycat|redgifs|tiktok|rumble|soundcloud|spotify|twitter/i;
  function postTypeOf(raw) {
    if (postTypes.includes(raw.postType)) return raw.postType;
    if (
      raw.crosspost_parent ||
      (Array.isArray(raw.crosspost_parent_list) && raw.crosspost_parent_list.length)
    )
      return 'crosspost';
    if (raw.poll_data && typeof raw.poll_data === 'object') return 'poll';
    if (raw.is_gallery === true || raw.gallery_data) return 'gallery';
    let host = '',
      path = '';
    try {
      const url = new URL(String(raw.url_overridden_by_dest ?? raw.url ?? ''));
      host = url.hostname.toLowerCase();
      path = url.pathname;
    } catch {}
    const isSelf = raw.is_self === true,
      images = Array.isArray(raw.preview?.images) ? raw.preview.images : [];
    const previewPath = (() => {
      try {
        return new URL(String(images[0]?.source?.url ?? '').replace(/&amp;/gi, '&')).pathname;
      } catch {
        return '';
      }
    })();
    if (
      !isSelf &&
      (/\.gif$/i.test(path) ||
        /\.gif$/i.test(previewPath) ||
        images[0]?.variants?.gif ||
        raw.media?.reddit_video?.is_gif === true ||
        raw.preview?.reddit_video_preview?.is_gif === true)
    )
      return 'gif';
    if (raw.is_video === true || raw.post_hint === 'hosted:video' || host === 'v.redd.it') return 'video';
    const oembed = raw.secure_media?.oembed ?? raw.media?.oembed;
    if (
      raw.post_hint === 'rich:video' ||
      (oembed && embedProviders.test(String(oembed.provider_name ?? oembed.provider_url ?? ''))) ||
      (!isSelf && embedHosts.test(host))
    )
      return 'embed';
    if (
      raw.post_hint === 'image' ||
      (['i.redd.it', 'i.imgur.com', 'preview.redd.it'].includes(host) &&
        /\.(?:jpe?g|png|gif|webp)$/i.test(path))
    )
      return 'image';
    if (isSelf) {
      const inline =
        (raw.media_metadata &&
          typeof raw.media_metadata === 'object' &&
          Object.keys(raw.media_metadata).length > 0) ||
        /(?:https?:\/\/(?:preview|i)\.redd\.it\/\S+\.(?:jpe?g|png|gif|webp)|!\[[^\]]*\]\(https?:)/i.test(
          String(raw.selftext ?? '')
        );
      return inline ? 'textmedia' : 'text';
    }
    return 'link';
  }
  // Images embedded in a text body (Reddit's media_metadata). Only entries the
  // body references are accepted, each validated as a Reddit-hosted image.
  function bodyMedia(raw, text) {
    const media = [];
    if (Array.isArray(raw.bodyMedia)) {
      for (const item of raw.bodyMedia.slice(0, 20)) {
        const url = mediaUrl(item?.url);
        if (!url || item.kind !== 'image') continue;
        const entry = { url, kind: 'image' },
          width = Number(item.width),
          height = Number(item.height);
        if (
          Number.isInteger(width) &&
          width > 0 &&
          width <= 20000 &&
          Number.isInteger(height) &&
          height > 0 &&
          height <= 20000
        ) {
          entry.width = width;
          entry.height = height;
        }
        media.push(entry);
      }
      return media;
    }
    if (!raw.media_metadata || typeof raw.media_metadata !== 'object') return media;
    const body = str(text, 40000);
    for (const [key, entry] of Object.entries(raw.media_metadata).slice(0, 100)) {
      if (
        !/^[a-z0-9]{1,40}$/i.test(key) ||
        entry?.e !== 'Image' ||
        !/^image\/(?:jpe?g|png|gif|webp)$/i.test(entry.m || '')
      )
        continue;
      const source = mediaUrl(entry.s?.u);
      if (!source) continue;
      const path = new URL(source).pathname
        .split('/')
        .pop()
        ?.replace(/\.[^.]+$/, '');
      const references = [...body.matchAll(/https:\/\/[^\s<>()]+/gi)].some((match) => {
        const ref = mediaUrl(match[0]);
        return (
          ref &&
          new URL(ref).pathname
            .split('/')
            .pop()
            ?.replace(/\.[^.]+$/, '') === key
        );
      });
      const marker = new RegExp('!\\[[^\\]\\n]*\\]\\(' + key + '\\)', 'i').test(body);
      if (path !== key || (!references && !marker)) continue;
      const item = { url: source, kind: 'image' },
        width = Number(entry.s?.x),
        height = Number(entry.s?.y);
      if (
        Number.isInteger(width) &&
        width > 0 &&
        width <= 20000 &&
        Number.isInteger(height) &&
        height > 0 &&
        height <= 20000
      ) {
        item.width = width;
        item.height = height;
      }
      media.push(item);
      if (media.length === 20) break;
    }
    return media;
  }
  function normalizePost(raw, { source = 'reddit' } = {}) {
    raw = raw?.data || raw;
    if (!raw || typeof raw !== 'object' || !['reddit', 'arctic-shift'].includes(source)) return null;
    const id = idOf(raw.id || raw.name || raw.fullname),
      author = str(raw.author, 20),
      created = Number(raw.created_utc ?? raw.created);
    if (
      !id ||
      !(validateUsername(author) || author === '[deleted]') ||
      !Number.isFinite(created) ||
      created <= 0 ||
      created > 32503680000
    )
      return null;
    const body = str(raw.selftext ?? raw.body, 40000),
      status = snapshotStatus(raw, body);
    const result = {
      id,
      fullname: 't3_' + id,
      author,
      subreddit: str(raw.subreddit, 100),
      title: str(raw.title, 1000),
      body,
      created: Math.floor(created),
      permalink: safeUrl(raw.permalink, true) || 'https://www.reddit.com/comments/' + id + '/',
      url: safeUrl(raw.url),
      thumbnail: safeUrl(raw.thumbnail),
      media: normalizeMedia(raw),
      over18: raw.over_18 === true || raw.over18 === true,
      spoiler: raw.spoiler === true,
      score: Number.isFinite(Number(raw.score)) ? Math.max(-1e9, Math.min(1e9, Number(raw.score))) : 0,
      comments: Number.isFinite(Number(raw.num_comments ?? raw.comments))
        ? Math.max(0, Math.min(1e9, Math.floor(Number(raw.num_comments ?? raw.comments))))
        : 0,
      status: source === 'arctic-shift' ? 'unknown' : status,
      source,
      bodySource: source,
      postType: postTypeOf(raw)
    };
    // Retain public search metadata across page-world and archive normalization.
    result.flair = str(raw.link_flair_text ?? raw.flair, 1000);
    const flairBg = hexColor(raw.link_flair_background_color ?? raw.flairBg);
    if (flairBg) result.flairBg = flairBg;
    const flairTextColor = flairTone(raw.link_flair_text_color ?? raw.flairTextColor);
    if (flairTextColor) result.flairTextColor = flairTextColor;
    const flairRichtext = normalizeFlairRichtext(raw.link_flair_richtext ?? raw.flairRichtext);
    if (flairRichtext) result.flairRichtext = flairRichtext;
    if (raw.stickied === true) result.stickied = true;
    if (raw.locked === true) result.locked = true;
    if (raw.distinguished === 'moderator' || raw.distinguished === 'admin')
      result.distinguished = raw.distinguished;
    const crosspost = normalizeCrosspost(
      Array.isArray(raw.crosspost_parent_list) ? raw.crosspost_parent_list[0] : raw.crosspost
    );
    if (crosspost) result.crosspost = crosspost;
    const poll = normalizePoll(raw.poll_data ?? raw.poll);
    if (poll) result.poll = poll;
    const oembed = normalizeOembed(raw.secure_media?.oembed ?? raw.media?.oembed ?? raw.oembed);
    if (oembed) result.oembed = oembed;
    result.domain = str(raw.domain, 255);
    // Search-row facts: the community icon (Reddit's image hosts only) and, for comments, the parent post's counts.
    const icon = avatarUrl(raw.subredditIcon);
    if (icon && /(?:^|\.)(?:redditmedia\.com|redditstatic\.com|redd\.it)$/.test(new URL(icon).hostname))
      result.subredditIcon = icon;
    if (typeof raw.subredditColor === 'string' && /^#[0-9a-f]{6}$/i.test(raw.subredditColor))
      result.subredditColor = raw.subredditColor;
    for (const key of ['postScore', 'postComments']) {
      const n = Number(raw[key]);
      if (raw[key] != null && raw[key] !== '' && Number.isFinite(n))
        result[key] = Math.max(-1e9, Math.min(1e9, Math.floor(n)));
    }
    const inline = bodyMedia(raw, body);
    if (inline.length) result.bodyMedia = inline;
    if (typeof (raw.is_self ?? raw.isSelf) === 'boolean') result.isSelf = raw.is_self ?? raw.isSelf;
    if (source === 'arctic-shift') {
      result.archiveStatus = ['available', 'deleted', 'removed', 'unknown'].includes(raw.archiveStatus)
        ? raw.archiveStatus
        : status;
      // Who removed it, at Arctic Shift's first capture or its later re-check, and whether the author deleted it later.
      const removedBy = (value) => (['moderator', 'reddit', 'automod_filtered'].includes(value) ? value : ''),
        meta = raw._meta && typeof raw._meta === 'object' ? raw._meta : {};
      // Reddit also retitles a removed post "[ Removed by moderator ]", which the archive's re-check can record.
      const retitled =
        /^\[\s*Removed by (moderator|Reddit)s?\s*\]$/i
          .exec(String(meta.edited_title || '').trim())?.[1]
          ?.toLowerCase() || '';
      result.archiveRemovedBy =
        removedBy(raw.archiveRemovedBy) ||
        removedBy(meta.removal_type) ||
        removedBy(raw.removed_by_category) ||
        removedBy(retitled);
      result.archiveDeletedLater =
        raw.archiveDeletedLater === true ||
        meta.was_deleted_later === true ||
        meta.removal_type === 'deleted';
      const retrieved = retrievedAt(raw.retrieved_on ?? raw.retrieved);
      if (retrieved) result.retrieved = retrieved;
      // Server-rendered markdown from the archive. Untrusted: pages must sanitize before display.
      const html = str(raw.bodyHtml ?? raw.selftext_html ?? raw.body_html, 120000);
      if (html) result.bodyHtml = html;
    }
    return result;
  }
  function normalizeComment(raw, { source = 'reddit' } = {}) {
    raw = raw?.data || raw;
    if (!raw || typeof raw !== 'object' || !['reddit', 'arctic-shift'].includes(source)) return null;
    const input = raw.id || raw.name || raw.fullname;
    if (!validateCommentId(input)) return null;
    const id = input.toLowerCase().replace(/^t1_/, ''),
      linkId = idOf(raw.link_id || raw.linkId);
    const base = normalizePost(
      { ...raw, id: 'comment', selftext: raw.body, permalink: undefined },
      { source }
    );
    if (!base || !linkId) return null;
    // Comment image metadata is independent of post galleries. Only accept
    // entries referenced by the body, and validate their Reddit-hosted source.
    if (!base.media.length) base.media = bodyMedia(raw, raw.body);
    const parent = str(raw.parent_id ?? raw.parentId, 40).toLowerCase();
    let parentId = '';
    if (/^t1_[a-z0-9]{1,32}$/.test(parent) || /^t3_[a-z0-9]{1,10}$/.test(parent)) parentId = parent;
    else if (/^[a-z0-9]{1,32}$/.test(parent)) parentId = (parent === linkId ? 't3_' : 't1_') + parent;
    else if (Object.hasOwn(raw, 'parent_id') && (raw.parent_id == null || raw.parent_id === ''))
      parentId = 't3_' + linkId;
    delete base.postType;
    delete base.flairBg;
    delete base.flairTextColor;
    delete base.flairRichtext;
    delete base.crosspost;
    delete base.poll;
    delete base.oembed;
    const extra = {};
    if (raw.is_submitter === true || raw.isSubmitter === true) extra.isSubmitter = true;
    if (raw.edited === true) extra.edited = true;
    else if (
      typeof raw.edited === 'number' &&
      Number.isFinite(raw.edited) &&
      raw.edited > 0 &&
      raw.edited <= 32503680000
    )
      extra.edited = Math.floor(raw.edited);
    const authorFlair = str(raw.author_flair_text ?? raw.authorFlair, 200).trim();
    if (authorFlair) extra.authorFlair = authorFlair;
    const authorFlairBg = hexColor(raw.author_flair_background_color ?? raw.authorFlairBg);
    if (authorFlairBg) extra.authorFlairBg = authorFlairBg;
    const authorFlairTextColor = flairTone(raw.author_flair_text_color ?? raw.authorFlairTextColor);
    if (authorFlairTextColor) extra.authorFlairTextColor = authorFlairTextColor;
    return {
      ...base,
      ...extra,
      kind: 'comment',
      id,
      fullname: 't1_' + id,
      linkId,
      title: str(raw.link_title ?? raw.title, 1000),
      permalink:
        safeUrl(raw.permalink, true) || 'https://www.reddit.com/comments/' + linkId + '/comment/' + id + '/',
      parentId
    };
  }
  // Minimal parent-post facts for comment titles and restriction flags. Only the requested ID set is trusted by callers.
  function normalizeLinkInfo(raw) {
    raw = raw?.data || raw;
    if (!raw || typeof raw !== 'object' || !validateId(raw.id)) return null;
    return {
      id: idOf(raw.id),
      title: str(raw.title, 1000),
      subreddit: str(raw.subreddit, 100),
      over18: raw.over_18 === true || raw.over18 === true,
      spoiler: raw.spoiler === true
    };
  }
  // Reddit's deletion evidence. Current markup shows notices ("Comment deleted by
  // user", "[ Removed by moderator ]" titles, a removal banner); older markup
  // used [deleted]/[removed]. Notices of nested replies never count.
  const deletedNotice = /^(?:\[deleted\]|comment deleted by user|\[\s*deleted by user\s*\])$/i,
    removedNotice =
      /^(?:\[removed\]|comment removed by moderator|\[\s*removed by (?:moderator|reddit)\s*\])$/i;
  const noticeStatus = (text) => {
    const value = String(text || '').trim();
    return deletedNotice.test(value) ? 'deleted' : removedNotice.test(value) ? 'removed' : '';
  };
  // The item's own notice paragraph: only the first non-empty paragraph of its own
  // body counts, so user text that is exactly "[removed]" in a later paragraph (or
  // in a nested reply) is never mistaken for Reddit's notice.
  const itemSelector = 'shreddit-comment,shreddit-profile-comment,shreddit-post';
  const isComment = (node) => node?.matches?.('shreddit-comment,shreddit-profile-comment');
  function* ownElements(node, selector, skip = '') {
    const blocked = skip
      ? itemSelector + ',#comment-children,[slot="children"],' + skip
      : itemSelector + ',#comment-children,[slot="children"]';
    const pending = [node?.firstElementChild];
    while (pending.length) {
      const element = pending.pop();
      if (!element) continue;
      if (element.nextElementSibling) pending.push(element.nextElementSibling);
      if (element.matches(blocked)) continue;
      if (element.matches(selector)) yield element;
      if (element.firstElementChild) pending.push(element.firstElementChild);
    }
  }
  function noticeParagraph(node) {
    for (const p of ownElements(
      node,
      'p',
      'summary,[slot="actionRow"],[slot="commentMeta"],[data-rt-recovered-text]'
    )) {
      const text = p.textContent.trim();
      if (text) return noticeStatus(text) ? p : null;
    }
    return null;
  }
  function domStatus(node, paragraph = noticeParagraph(node)) {
    if (!node?.querySelectorAll) return '';
    const flag = (name) => node.hasAttribute(name) && node.getAttribute(name) !== 'false',
      state = (node.getAttribute('item-state') || '').toLowerCase(),
      title = noticeStatus(node.getAttribute('post-title'));
    const notice = noticeStatus(paragraph?.textContent);
    // The post banner has different wording for author and moderator deletion.
    const bannerText = isComment(node)
      ? ''
      : [...ownElements(node, '[slot="post-removed-banner"]')]
          .map((el) => el.textContent.replace(/\s+/g, ' ').trim())
          .join(' ');
    const banner = bannerText
      ? /\bdeleted\b/i.test(bannerText) && !/\bremoved\b/i.test(bannerText)
        ? 'deleted'
        : 'removed'
      : '';
    if (
      ((flag('deleted') || flag('is-comment-deleted')) && notice !== 'removed') ||
      state === 'deleted' ||
      notice === 'deleted' ||
      title === 'deleted' ||
      banner === 'deleted'
    )
      return 'deleted';
    if (
      flag('removed') ||
      state === 'removed' ||
      banner === 'removed' ||
      notice === 'removed' ||
      title === 'removed'
    )
      return 'removed';
    return '';
  }
  const normalizeItem = (raw, options) =>
    raw?.kind === 'comment' || /^t1_/i.test(raw?.name || raw?.fullname || raw?.id || '')
      ? normalizeComment(raw, options)
      : normalizePost(raw, options);
  function mergePosts(
    livePosts,
    archivePosts,
    { username, visibleIds = [], sort = 'new', range = 'all', now = Date.now() / 1000 } = {}
  ) {
    if (!validateUsername(username)) return [];
    const same = (post) => post.author.toLowerCase() === username.toLowerCase();
    const visible = new Set(Array.from(visibleIds, (value) => String(value).toLowerCase())),
      posts = new Map(),
      rank = new Map();
    for (const raw of Array.isArray(archivePosts) ? archivePosts : []) {
      const post = normalizeItem(raw, { source: 'arctic-shift' });
      if (post && same(post)) posts.set(post.fullname, { ...post, archiveAvailable: true });
    }
    for (const raw of Array.isArray(livePosts) ? livePosts : []) {
      const post = normalizeItem(raw, { source: 'reddit' });
      if (!post) continue;
      if (!rank.has(post.fullname)) rank.set(post.fullname, rank.size);
      const archived = posts.get(post.fullname);
      if (!same(post) && !(post.author === '[deleted]' && archived)) continue;
      const merged = {
        ...post,
        over18: post.over18 || archived?.over18 === true,
        spoiler: post.spoiler || archived?.spoiler === true,
        archiveAvailable: Boolean(archived)
      };
      if (
        archived &&
        ['deleted', 'removed'].includes(post.status) &&
        archived.body &&
        !noticeStatus(archived.body)
      ) {
        merged.archivedBody = archived.body;
        merged.archivedBodySource = 'arctic-shift';
        merged.archiveAuthor = archived.author;
        if (archived.bodyHtml) merged.archivedBodyHtml = archived.bodyHtml;
      }
      posts.set(post.fullname, merged);
    }
    const duration = { hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 }[range],
      cutoff = sort === 'top' && duration ? now - duration : -Infinity;
    return [...posts.values()]
      .filter((post) => post.created >= cutoff)
      .map((post) => ({
        ...post,
        visible: visible.has(post.fullname) || (post.kind !== 'comment' && visible.has(post.id)),
        outsideVisibleFeed: !visible.has(post.fullname) && !(post.kind !== 'comment' && visible.has(post.id))
      }))
      .sort(
        (a, b) =>
          (sort === 'top'
            ? b.score - a.score
            : sort === 'comments'
              ? (b.comments || 0) - (a.comments || 0)
              : sort === 'hot' || sort === 'relevance'
                ? (rank.get(a.fullname) ?? Infinity) - (rank.get(b.fullname) ?? Infinity)
                : 0) ||
          b.created - a.created ||
          a.fullname.localeCompare(b.fullname)
      );
  }
  // One record shape for search predicates, whether backed by API/archive data
  // or a native card. Comment parent titles must never become comment body text.
  function searchNativeFacts(native) {
    const attr = (...names) => {
      for (const name of names) {
        const value = native.getAttribute(name);
        if (value != null) return value;
      }
      return undefined;
    };
    const flag = (...names) => {
      const value = attr(...names);
      return value == null ? undefined : !['false', 'no', '0'].includes(value.toLowerCase());
    };
    const comment = native.matches('shreddit-profile-comment'),
      type = globalThis.RTFeedFilters?.inferType(native);
    return {
      comment,
      type,
      title: comment ? '' : attr('post-title') || native.querySelector('[slot="title"]')?.textContent,
      body: native.querySelector('[slot="text-body"],[slot="comment-body"],[id$="-post-rtjson-content"],.md')
        ?.textContent,
      author: attr('author'),
      subreddit: attr('subreddit-name', 'subreddit-prefixed-name'),
      url: attr('content-href', 'url'),
      domain: attr('domain'),
      flair: native.querySelector('[slot="post-flair"],.linkflairlabel')?.textContent,
      isSelf:
        flag('is-self') ??
        (['text', 'textmedia'].includes(type)
          ? true
          : ['link', 'image', 'gif', 'video', 'gallery', 'embed'].includes(type)
            ? false
            : undefined),
      nsfw: flag('nsfw', 'is-nsfw'),
      spoiler: flag('spoiler', 'is-spoiler'),
      created: attr('created-timestamp')
    };
  }
  function searchRecord(item = {}, native = null) {
    if (item?.nodeType === 1) {
      native = item;
      item = {};
    }
    const facts = native?.nodeType === 1 ? searchNativeFacts(native) : native,
      comment = item.kind === 'comment' || facts?.comment;
    const url = item.url || facts?.url,
      type = facts?.type || globalThis.RTFeedFilters?.inferType(item) || item.postType;
    let domain = item.domain || facts?.domain;
    if (!domain && url)
      try {
        domain = new URL(url).hostname;
      } catch {}
    return {
      title: comment ? '' : item.title || facts?.title,
      body: item.body || item.selftext || facts?.body || '',
      author: item.author || facts?.author,
      subreddit: item.subreddit || facts?.subreddit,
      url,
      domain,
      flair: item.flair || item.link_flair_text || facts?.flair,
      isSelf: item.isSelf ?? item.is_self ?? facts?.isSelf,
      nsfw: item.nsfw ?? item.over_18 ?? item.over18 ?? facts?.nsfw,
      spoiler: item.spoiler ?? facts?.spoiler,
      type: comment ? undefined : type,
      created: item.created ?? item.created_utc ?? facts?.created
    };
  }
  function filteredCommunity(url) {
    const match = /^\/r\/([a-z0-9_]{2,21})(?:\/(?:best|hot|new|top|rising|controversial))?\/?$/i.exec(
      url.pathname
    );
    const name = match?.[1].toLowerCase();
    return name &&
      !['all', 'popular'].includes(name) &&
      (url.searchParams.get('rt_type') ||
        url.searchParams.get('rt_nsfw') === '1' ||
        /^flair_name:/.test(url.searchParams.get('f') || ''))
      ? name
      : '';
  }
  // Preserve insertion order for live DOM keys without keeping abandoned elements alive.
  class WeakElementMap {
    #entries = new WeakMap();
    #ordered = new Set();
    #registry = new FinalizationRegistry((ref) => this.#ordered.delete(ref));

    get size() {
      return this.#ordered.size;
    }
    has(key) {
      return this.#entries.has(key);
    }
    get(key) {
      return this.#entries.get(key)?.value;
    }
    set(key, value) {
      const existing = this.#entries.get(key);
      if (existing) {
        existing.value = value;
        return this;
      }
      const ref = new WeakRef(key);
      this.#entries.set(key, { ref, value });
      this.#ordered.add(ref);
      this.#registry.register(key, ref, ref);
      return this;
    }
    delete(key) {
      const entry = this.#entries.get(key);
      if (!entry) return false;
      this.#registry.unregister(entry.ref);
      this.#ordered.delete(entry.ref);
      return this.#entries.delete(key);
    }
    clear() {
      for (const ref of this.#ordered) this.#registry.unregister(ref);
      this.#ordered.clear();
      this.#entries = new WeakMap();
    }
    *keys() {
      for (const [key] of this) yield key;
    }
    *[Symbol.iterator]() {
      for (const ref of this.#ordered) {
        const key = ref.deref();
        if (key) yield [key, this.#entries.get(key).value];
        else this.#ordered.delete(ref);
      }
    }
  }
  class WeakElementSet extends WeakElementMap {
    constructor(values = []) {
      super();
      for (const value of values) this.add(value);
    }
    add(value) {
      this.set(value, true);
      return this;
    }
    keys() {
      return this.values();
    }
    *values() {
      for (const [key] of super[Symbol.iterator]()) yield key;
    }
    [Symbol.iterator]() {
      return this.values();
    }
  }
  // The surfaces every "Choose surfaces" list in the popup offers, and which one an address is.
  function surfaceOf(path = globalThis.location?.pathname || '/') {
    // Post pages carry the post ID after /comments/; a profile's Comments tab (/user/x/comments/) does not.
    if (/\/comments\/[a-z0-9]+(\/|$)/i.test(path)) return 'comments';
    if (/(^|\/)search\/?$/.test(path)) return 'search';
    if (
      /^\/user\/[^/]+(\/(submitted|comments|overview|saved|hidden|upvoted|downvoted|history|gilded))?\/?$/i.test(
        path
      )
    )
      return 'profiles';
    if (/^\/r\/(popular|all)(\/|$)/i.test(path)) return 'home';
    if (/^\/r\/[^/]+/i.test(path)) return 'subreddits';
    return 'home';
  }
  // Whether a feature is on there. A surface it has no choice for (a post's own page) follows the rest of them.
  function surfaceOn(settings, prefix, surface) {
    const key = prefix + surface[0].toUpperCase() + surface.slice(1);
    if (Object.hasOwn(SETTINGS_DEFAULTS, key)) return settings?.[key] ?? SETTINGS_DEFAULTS[key];
    return ['Home', 'Subreddits', 'Profiles', 'Search'].some((surface) => {
      const name = prefix + surface;
      return Object.hasOwn(SETTINGS_DEFAULTS, name) && (settings?.[name] ?? SETTINGS_DEFAULTS[name]);
    });
  }
  globalThis.RTPostModel = Object.freeze({
    surfaceOf,
    surfaceOn,
    WeakElementMap,
    WeakElementSet,
    SETTINGS_DEFAULTS,
    SETTINGS_CONFLICTS,
    VIDEO_DEFAULTS,
    HISTORY_LIMITS,
    noticeStatus,
    noticeParagraph,
    ownElements,
    domStatus,
    signedOutReads,
    avatarUrl,
    validateUsername,
    validateId,
    validateCommentId,
    mediaUrl,
    videoUrl,
    normalizePost,
    normalizeComment,
    normalizeItem,
    normalizeLinkInfo,
    mergePosts,
    normalizeSettings,
    resolveSettingsConflicts,
    effectiveSettings,
    exportSettingsPayload,
    parseSettingsBackup,
    videoSettings,
    cleanShareUrl,
    stripTranslationParam,
    searchNativeFacts,
    searchRecord,
    filteredCommunity
  });
})();
