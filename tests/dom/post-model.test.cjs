const { withRuntime } = require('../helpers/runtime.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  vm = require('node:vm');
function model() {
  const context = vm.createContext({ URL });
  vm.runInContext(withRuntime(fs.readFileSync('extension/post-model.js', 'utf8')), context);
  return context.RTPostModel;
}
const post = (extra = {}) => ({
  id: 'abc12',
  author: 'Example',
  created_utc: 1700000000,
  title: 'Title',
  selftext: 'Original body',
  ...extra
});
test('automatic deleted-content restoration defaults on independently of archive opt-in and media defaults are passive', () => {
  const m = model();
  assert.deepEqual(JSON.parse(JSON.stringify(m.normalizeSettings())), {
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
    cleanShareLinks: false,
    stopAutoTranslation: false,
    commentThreadlines: 'off',
    commentThreadlinesCvd: false,
    commentJump: 'off',
    commentJumpSide: 'right',
    backToTop: false,
    loadingBar: 'on',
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
    navHome: 'scroll',
    navFeeds: 'default',
    navCommunity: 'default',
    navPost: 'scroll',
    navProfile: 'default',
    navSearch: 'default',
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
  assert.deepEqual(
    JSON.parse(JSON.stringify(m.SETTINGS_DEFAULTS)),
    JSON.parse(JSON.stringify(m.normalizeSettings()))
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(m.VIDEO_DEFAULTS)),
    JSON.parse(JSON.stringify(m.videoSettings()))
  );
  assert.equal(m.normalizeSettings({ blockedProfiles: false }).blockedProfiles, false);
  // Signed-out reading: the search is off until chosen, a stored choice is kept, and people who blocked you follow the setting they were part of.
  for (const value of [undefined, null, 0, 1, 'true', false])
    assert.equal(m.normalizeSettings({ signedOutSearch: value }).signedOutSearch, false);
  assert.equal(m.normalizeSettings({ signedOutSearch: true }).signedOutSearch, true);
  for (const key of ['signedOutOverview', 'signedOutComments']) {
    assert.equal(m.normalizeSettings({ [key]: false })[key], false);
    assert.equal(m.normalizeSettings({ [key]: null })[key], true);
  }
  // One loading bar choice: Reddit's own bar by default; ours on Back, Forward or both only when chosen.
  for (const [raw, expected] of [
    [{}, 'on'],
    [{ loadingBar: 'both' }, 'both'],
    [{ loadingBar: 'back' }, 'back'],
    [{ loadingBar: 'forward' }, 'forward'],
    [{ loadingBar: 'off' }, 'off'],
    [{ loadingBar: 'sometimes' }, 'on'],
    [{ backForwardLoadingBar: true }, 'on']
  ])
    assert.equal(m.normalizeSettings(raw).loadingBar, expected, JSON.stringify(raw));
  for (const [raw, expected] of [
    [{}, true],
    [{ blockedProfiles: false }, false],
    [{ blockedProfiles: false, blockedAuthors: true }, true],
    [{ blockedProfiles: true, blockedAuthors: false }, false],
    [{ blockedProfiles: false, blockedAuthors: 'yes' }, false]
  ])
    assert.equal(m.normalizeSettings(raw).blockedAuthors, expected, JSON.stringify(raw));
  const backup = m.parseSettingsBackup(
    JSON.stringify(
      m.exportSettingsPayload({ signedOutSearch: true, signedOutOverview: false, blockedAuthors: false })
    )
  );
  assert.deepEqual(
    [
      backup.settings.signedOutSearch,
      backup.settings.signedOutOverview,
      backup.settings.signedOutComments,
      backup.settings.blockedAuthors
    ],
    [true, false, true, false]
  );
  for (const value of [true, null, 0, 'false'])
    assert.equal(m.normalizeSettings({ blockedProfiles: value }).blockedProfiles, true);
  assert.equal(m.normalizeSettings({ restoreDeletedContent: false }).restoreDeletedContent, false);
  for (const value of [true, null, 0, 'false'])
    assert.equal(m.normalizeSettings({ restoreDeletedContent: value }).restoreDeletedContent, true);
  assert.equal(
    m.normalizeSettings({ restoreDeletedContent: true, archiveDiscovery: false }).archiveDiscovery,
    false
  );
  for (const value of [undefined, null, 0, 'true'])
    assert.equal(m.normalizeSettings({ raffles: value }).raffles, false);
  assert.equal(m.normalizeSettings({ raffles: true }).raffles, true);
  assert.equal(m.normalizeSettings({ downloadMedia: false, chatSearch: false }).downloadMedia, false);
  assert.equal(m.normalizeSettings({ downloadMedia: false, chatSearch: false }).chatSearch, false);
});
test('legacy 0.46–0.54 settings migrate cleanly to canonical rt-settings-v1 while fresh installs remain passive', () => {
  const m = model();
  // Per-surface smooth scrolling controls remain independently configurable.
  assert.equal(
    m.normalizeSettings({
      smoothFeeds: true,
      smoothHome: false,
      smoothSubreddits: true,
      smoothProfiles: false,
      smoothSearch: true
    }).smoothFeeds,
    true
  );
  assert.equal(m.normalizeSettings({ smoothHome: false }).smoothHome, false);
  assert.equal(m.normalizeSettings({ smoothProfiles: false }).smoothProfiles, false);
  assert.equal(m.normalizeSettings({ smoothSubreddits: false }).smoothSubreddits, false);
  assert.equal(m.normalizeSettings({ smoothSearch: false }).smoothSearch, false);
  // Feed start migration (desktop hover, touch stop, 0.48 reddit, 0.46 videoPreviewsInView)
  assert.equal(m.videoSettings({ videoStart: 'hover' }).videoStart, 'preview');
  assert.equal(m.videoSettings({ videoStartTouch: 'stop' }).videoStart, 'preview');
  assert.equal(m.videoSettings({ videoStart: 'reddit' }).videoStart, 'default');
  assert.equal(m.videoSettings({ videoPreviewsInView: true }).videoStart, 'preview');
  assert.equal(m.videoSettings({ embedStartTouch: 'stop', gifStart: 'play' }).embedStart, 'preview');
  assert.equal(m.videoSettings({ embedStartTouch: 'stop', gifStart: 'play' }).gifStart, 'play');
  // Click & audio migration
  assert.deepEqual(
    {
      a: m.videoSettings({ videoPreviewClick: 'muted' }).mediaClickAction,
      b: m.videoSettings({ videoPreviewClick: 'muted' }).clickAudio
    },
    { a: 'inline', b: 'muted' }
  );
  assert.deepEqual(
    {
      a: m.videoSettings({ videoPreviewClick: 'sound' }).mediaClickAction,
      b: m.videoSettings({ videoPreviewClick: 'sound' }).clickAudio
    },
    { a: 'inline', b: 'unmute' }
  );
  assert.deepEqual(
    {
      a: m.videoSettings({ videoPreviewClick: 'here', videoUnmutePreview: false }).mediaClickAction,
      b: m.videoSettings({ videoPreviewClick: 'here', videoUnmutePreview: false }).clickAudio
    },
    { a: 'inline', b: 'muted' }
  );
  assert.deepEqual(
    {
      a: m.videoSettings({ videoPreviewClickPlays: true }).mediaClickAction,
      b: m.videoSettings({ videoPreviewClickPlays: true }).clickAudio
    },
    { a: 'inline', b: 'unmute' }
  );
  assert.deepEqual(
    {
      a: m.videoSettings({ videoPreviewClick: 'open', videoUnmutePreview: true }).mediaClickAction,
      b: m.videoSettings({ videoPreviewClick: 'open', videoUnmutePreview: true }).clickAudio
    },
    { a: 'open', b: 'unmute' }
  );
  assert.deepEqual(
    {
      a: m.videoSettings({ videoPreviewClick: 'open', videoUnmutePreview: false }).mediaClickAction,
      b: m.videoSettings({ videoPreviewClick: 'open', videoUnmutePreview: false }).clickAudio
    },
    { a: 'open', b: 'muted' }
  );
  // Open post & scroll away migration + new enhancements
  assert.equal(
    m.videoSettings({ videoOpenPost: 'continue', videoPreviewFrom: 'position' }).videoOpenPost,
    'position'
  );
  assert.equal(
    m.videoSettings({ videoOpenPost: 'continue', videoPreviewFrom: 'start' }).videoOpenPost,
    'start'
  );
  assert.equal(
    m.videoSettings({ videoOpenPost: 'continue', videoPreviewRestart: true }).videoOpenPost,
    'start'
  );
  assert.equal(m.videoSettings({ videoOpenPost: 'reddit' }).videoOpenPost, 'default');
  assert.equal(m.videoSettings({ videoScrollAway: 'reddit' }).videoScrollAway, 'default');
  assert.equal(m.videoSettings({ videoScrollAway: 'mini' }).videoScrollAway, 'mini');
  const enh = m.videoSettings({
    mediaClickAction: 'fullscreen',
    clickAudio: 'unmute',
    singleVideo: true,
    volumeMemory: true,
    holdFor2x: true,
    loopPolicy: 'short',
    streamQuality: 'saver'
  });
  assert.deepEqual(JSON.parse(JSON.stringify(enh)), {
    videoStart: 'default',
    embedStart: 'default',
    gifStart: 'default',
    mediaClickAction: 'fullscreen',
    clickAudio: 'unmute',
    embedBlockLinks: 'off',
    singleVideo: true,
    volumeMemory: true,
    videoScrollAway: 'default',
    videoOpenPost: 'default',
    cardClickAudio: 'keep',
    videoDirectOpen: 'default',
    holdFor2x: true,
    loopPolicy: 'short',
    streamQuality: 'saver'
  });
  // Invalid values fall back safely
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        m.videoSettings({ videoStart: 'bogus', loopPolicy: 'nope', streamQuality: '4k', singleVideo: 'true' })
      )
    ),
    JSON.parse(JSON.stringify(m.VIDEO_DEFAULTS))
  );
});
test('post normalization validates identity, caps untrusted text and rejects unsafe URLs', () => {
  const m = model();
  assert.equal(m.validateUsername('x'), true);
  assert.equal(m.validateUsername('name?query'), false);
  assert.equal(m.validateId('t3_abc12'), true);
  assert.equal(m.normalizePost(post({ id: 'bad!' })), null);
  assert.equal(m.normalizePost(post({ author: 'some/one' })), null);
  const p = m.normalizePost(
    post({
      selftext: 'a'.repeat(50000),
      url: 'javascript:alert(1)',
      thumbnail: 'data:image/png,abc',
      permalink: 'https://evil.test/'
    })
  );
  assert.equal(p.body.length, 40000);
  assert.equal(p.url, '');
  assert.equal(p.thumbnail, '');
  assert.equal(p.permalink, 'https://www.reddit.com/comments/abc12/');
  assert.equal(m.normalizePost(post({ author: '[deleted]' })).status, 'available');
});
test('current live metadata wins with separately attributed archive recovery only for removed posts', () => {
  const m = model(),
    archive = [post()],
    removed = post({ author: '[deleted]', selftext: '[deleted]', score: 7, title: 'Current' });
  const [merged] = m.mergePosts([removed], archive, { username: 'example', visibleIds: [] });
  assert.equal(merged.status, 'deleted');
  assert.equal(merged.source, 'reddit');
  assert.equal(merged.body, '[deleted]');
  assert.equal(merged.archivedBody, 'Original body');
  assert.equal(merged.archivedBodySource, 'arctic-shift');
  assert.equal(merged.archiveAuthor, 'Example');
  assert.equal(merged.title, 'Current');
  assert.equal(merged.outsideVisibleFeed, true);
  assert.equal(merged.profileHidden, undefined);
  const [current] = m.mergePosts([post({ selftext: 'Current body' })], archive, {
    username: 'Example',
    visibleIds: ['t3_abc12']
  });
  assert.equal(current.archivedBody, undefined);
  assert.equal(current.visible, true);
  assert.equal(current.body, 'Current body');
});
test('archive absence and stale deletion never imply current deletion; foreign authors are excluded', () => {
  const m = model(),
    [archived] = m.mergePosts([], [post({ selftext: '[removed]' })], { username: 'example' });
  assert.equal(archived.status, 'unknown');
  assert.equal(archived.archiveStatus, 'removed');
  assert.equal(m.mergePosts([post({ author: 'Foreign' })], [], { username: 'Example' }).length, 0);
  assert.equal(m.mergePosts([], [], { username: 'Example' }).length, 0);
  assert.equal(m.normalizeSettings({ archiveDiscovery: true }).archiveDiscovery, true);
  assert.equal(m.normalizeSettings({ archiveDiscovery: 'true' }).archiveDiscovery, false);
  assert.equal(m.normalizeSettings().postDiscovery, true);
});
test('restriction flags are conservative across live and archive snapshots', () => {
  const m = model();
  for (const [live, archive] of [
    [{ over_18: true }, { spoiler: true }],
    [{ spoiler: true }, { over_18: true }]
  ]) {
    const [merged] = m.mergePosts([post({ ...live, selftext: '[removed]' })], [post(archive)], {
      username: 'Example'
    });
    assert.equal(merged.over18, true);
    assert.equal(merged.spoiler, true);
    assert.equal(merged.archivedBody, 'Original body');
  }
});
test('modern comment IDs, parent links and post/comment identity remain distinct', () => {
  const m = model(),
    comment = m.normalizeComment({
      id: 't1_19rktoupyflj9',
      author: 'Example',
      created_utc: 1700000000,
      body: 'A comment',
      link_id: 't3_abc12'
    });
  assert.equal(comment.id, '19rktoupyflj9');
  assert.equal(comment.kind, 'comment');
  assert.match(comment.permalink, /abc12\/comment\/19rktoupyflj9/);
  assert.equal(m.validateCommentId('t1_' + 'x'.repeat(33)), false);
  assert.equal(
    m.normalizeComment({ id: 'one', author: 'Example', created_utc: 1700000000, link_id: 'bad!' }),
    null
  );
  const shared = { ...comment, id: 'abc12', fullname: 't1_abc12' };
  const merged = m.mergePosts([post(), shared], [], { username: 'Example', visibleIds: ['t3_abc12'] });
  assert.equal(merged.length, 2);
  assert.equal(merged.find((p) => p.kind === 'comment').visible, false);
});
test('profile sorts use dates for New, scores for Top and Reddit order for Hot', () => {
  const m = model(),
    data = [
      post({ id: 'older', created_utc: 1700000000, score: 100 }),
      post({ id: 'recent', created_utc: 1700000100, score: 1 }),
      post({ id: 'middle', created_utc: 1700000050, score: 10 })
    ];
  const ids = (sort) => Array.from(m.mergePosts(data, [], { username: 'Example', sort }), (p) => p.id);
  assert.deepEqual(ids('new'), ['recent', 'middle', 'older']);
  assert.deepEqual(ids('top'), ['older', 'middle', 'recent']);
  assert.deepEqual(ids('hot'), ['older', 'recent', 'middle']);
  const ranged = m.mergePosts(data, [post({ id: 'ancient', created_utc: 1600000000, score: 1000 })], {
    username: 'Example',
    sort: 'top',
    range: 'day',
    now: 1700000150
  });
  assert.equal(
    ranged.some((p) => p.id === 'ancient'),
    false
  );
});

test('comment parent identities preserve native fullnames and normalize archive bare IDs without confusing top-level comments', () => {
  const m = model(),
    base = { id: 'child', author: 'Example', created_utc: 1700000000, link_id: 't3_post', body: 'Reply' };
  for (const [input, expected] of [
    ['t1_Parent', 't1_parent'],
    ['parent', 't1_parent'],
    ['post', 't3_post'],
    ['t3_post', 't3_post'],
    [null, 't3_post'],
    ['', 't3_post'],
    ['../../bad', '']
  ])
    assert.equal(
      m.normalizeComment({ ...base, parent_id: input }, { source: 'arctic-shift' }).parentId,
      expected
    );
  assert.equal(m.normalizeComment(base).parentId, '');
});

test('archive retrieval time is kept only for valid arctic-shift snapshots, including comments', () => {
  const m = model();
  assert.equal(
    m.normalizePost(post({ retrieved_on: 1700000500.7 }), { source: 'arctic-shift' }).retrieved,
    1700000500
  );
  assert.equal(
    m.normalizePost(post({ retrieved_on: '1700000600' }), { source: 'arctic-shift' }).retrieved,
    1700000600
  );
  assert.equal(
    m.normalizePost(post({ retrieved_on: 32503680000 }), { source: 'arctic-shift' }).retrieved,
    32503680000
  );
  assert.equal('retrieved' in m.normalizePost(post({ retrieved_on: 1700000700 })), false);
  for (const value of [
    0,
    -5,
    '',
    ' ',
    '12abc',
    '1e9',
    '0x10',
    NaN,
    Infinity,
    32503680001,
    '32503680001',
    null,
    {}
  ])
    assert.equal(
      'retrieved' in m.normalizePost(post({ retrieved_on: value }), { source: 'arctic-shift' }),
      false,
      String(value)
    );
  const comment = {
    id: 't1_19rktoupyflj9',
    author: 'Example',
    created_utc: 1700000000,
    body: 'A comment',
    link_id: 't3_abc12'
  };
  assert.equal(
    m.normalizeComment({ ...comment, retrieved_on: '1700000800' }, { source: 'arctic-shift' }).retrieved,
    1700000800
  );
  assert.equal(
    'retrieved' in m.normalizeComment({ ...comment, retrieved_on: 1700000800 }, { source: 'reddit' }),
    false
  );
  assert.equal(
    'retrieved' in m.normalizeComment({ ...comment, retrieved_on: -1 }, { source: 'arctic-shift' }),
    false
  );
});
test('parent link info accepts only valid post IDs and bounded text for comment titles', () => {
  const m = model();
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        m.normalizeLinkInfo({
          id: 't3_ABC12',
          title: 'x'.repeat(1200),
          subreddit: 'example',
          over_18: true,
          spoiler: 'yes'
        })
      )
    ),
    { id: 'abc12', title: 'x'.repeat(1000), subreddit: 'example', over18: true, spoiler: false }
  );
  assert.equal(m.normalizeLinkInfo({ id: 'bad!' }), null);
  assert.equal(m.normalizeLinkInfo(null), null);
});

test('archive retrieval time survives re-normalizing an already normalized record', () => {
  const M = model(),
    first = M.normalizeComment(
      {
        id: 'c1',
        author: 'Example',
        body: 'b',
        created_utc: 1700000000,
        link_id: 't3_abc12',
        retrieved_on: 1700000500,
        title: 'Parent'
      },
      { source: 'arctic-shift' }
    );
  const again = M.normalizeItem(first, { source: 'arctic-shift' });
  assert.equal(again.retrieved, 1700000500);
  assert.equal(again.title, 'Parent');
});

test('archive media preserves safe gallery order, image previews and thumbnail distinctions across normalization', () => {
  const m = model(),
    gallery = post({
      url: 'https://www.reddit.com/gallery/abc12',
      gallery_data: { items: [{ media_id: 'b' }, { media_id: 'a' }] },
      media_metadata: {
        a: {
          e: 'Image',
          m: 'image/jpeg',
          s: { u: 'https://preview.redd.it/a.jpg?width=600&amp;format=pjpg' }
        },
        b: { e: 'Image', m: 'image/png', s: { u: 'https://i.redd.it/b.png' } }
      }
    });
  const first = m.normalizePost(gallery, { source: 'arctic-shift' }),
    again = m.normalizePost(first, { source: 'arctic-shift' });
  assert.deepEqual(JSON.parse(JSON.stringify(again.media)), [
    { url: 'https://i.redd.it/b.png', kind: 'image' },
    { url: 'https://preview.redd.it/a.jpg?width=600&format=pjpg', kind: 'image' }
  ]);
  const link = m.normalizePost(
    post({
      url: 'https://example.com/article',
      preview: {
        images: [{ source: { url: 'https://external-preview.redd.it/image.jpg?width=100&amp;x=2' } }]
      },
      thumbnail: 'https://b.thumbs.redditmedia.com/t.jpg'
    }),
    { source: 'arctic-shift' }
  );
  assert.equal(link.media[0].kind, 'preview');
  assert.equal(link.media[0].url, 'https://external-preview.redd.it/image.jpg?width=100&x=2');
  assert.equal(
    m.normalizePost(
      post({ url: 'https://example.com/article', thumbnail: 'https://b.thumbs.redditmedia.com/t.jpg' })
    ).media[0].kind,
    'thumbnail'
  );
  for (const url of [
    'https://example.com/image.jpg',
    'http://i.redd.it/a.jpg',
    'https://i.redd.it.evil.test/a.jpg',
    'https://user@i.redd.it/a.jpg',
    'https://i.redd.it/a.svg'
  ])
    assert.equal(m.mediaUrl(url), '');
});

test('direct image media does not append a duplicate preview and retains gallery dimensions', () => {
  const m = model(),
    single = m.normalizePost(
      post({
        url: 'https://i.redd.it/x.jpg',
        preview: { images: [{ source: { url: 'https://preview.redd.it/x.jpg?width=600' } }] }
      })
    );
  assert.equal(single.media.length, 1);
  assert.equal(single.media[0].kind, 'image');
  const gallery = m.normalizePost(
    post({
      gallery_data: { items: [{ media_id: 'x' }] },
      media_metadata: {
        x: { e: 'Image', m: 'image/jpeg', s: { u: 'https://i.redd.it/x.jpg', x: 640, y: 480 } }
      }
    })
  );
  assert.equal(gallery.media[0].width, 640);
  assert.equal(gallery.media[0].height, 480);
});

test('Reddit video stream and poster data survive re-normalization and reject foreign or mismatched streams', () => {
  const m = model(),
    raw = post({
      post_hint: 'hosted:video',
      is_video: true,
      url: 'https://v.redd.it/clip',
      preview: {
        images: [
          {
            source: {
              url: 'https://external-preview.redd.it/poster.png?x=1&amp;s=signed',
              width: 405,
              height: 720
            }
          }
        ]
      },
      secure_media: {
        reddit_video: {
          hls_url: 'https://v.redd.it/clip/HLSPlaylist.m3u8?a=1&amp;v=1',
          dash_url: 'https://v.redd.it/clip/DASHPlaylist.mpd?a=signed',
          fallback_url: 'https://v.redd.it/clip/CMAF_1080.mp4?source=fallback',
          width: 1080,
          height: 1920,
          has_audio: true,
          duration: 8
        }
      }
    });
  const first = m.normalizePost(raw, { source: 'arctic-shift' }),
    again = m.normalizePost(first, { source: 'arctic-shift' }),
    v = again.media[0];
  assert.equal(again.media.length, 1);
  assert.equal(v.kind, 'video');
  assert.equal(v.poster, 'https://external-preview.redd.it/poster.png?x=1&s=signed');
  assert.equal(v.hls, 'https://v.redd.it/clip/HLSPlaylist.m3u8?a=1&v=1');
  assert.equal(v.dash, 'https://v.redd.it/clip/DASHPlaylist.mpd?a=signed');
  assert.equal(v.fallback, 'https://v.redd.it/clip/CMAF_1080.mp4?source=fallback');
  assert.equal(v.hasAudio, true);
  assert.equal(v.width, 1080);
  assert.equal(v.height, 1920);
  assert.equal(v.duration, 8);
  const bad = m.normalizePost(
    post({
      is_video: true,
      secure_media: {
        reddit_video: {
          hls_url: 'https://evil.test/clip/HLSPlaylist.m3u8',
          dash_url: 'https://v.redd.it/clip/DASHPlaylist.mpd',
          fallback_url: 'https://v.redd.it/other/CMAF_1080.mp4'
        }
      }
    })
  );
  assert.equal(bad.media[0].hls, '');
  assert.equal(bad.media[0].fallback, '');
  assert.equal(bad.media[0].hasAudio, null);
  assert.equal(m.videoUrl('https://v.redd.it.evil.test/clip/HLSPlaylist.m3u8', 'm3u8'), '');
  assert.ok(m.mediaUrl('https://cf.preview.redd.it/image.jpg'));
  const image = m.normalizePost(
    post({
      post_hint: 'image',
      url: '',
      preview: { images: [{ source: { url: 'https://preview.redd.it/image.jpg', width: 716, height: 940 } }] }
    })
  );
  assert.equal(image.media[0].kind, 'image');
  assert.equal(image.media[0].width, 716);
});
test('comment media requires a body reference and validated Reddit image metadata', () => {
  const M = model();
  const url = 'https://preview.redd.it/synthetic123.jpeg?width=960&format=pjpg&s=signature';
  const raw = {
    id: 'abc',
    author: 'Example',
    created_utc: 1700000000,
    link_id: 't3_post1',
    body: url,
    media_metadata: { synthetic123: { e: 'Image', m: 'image/jpeg', s: { u: url, x: 960, y: 1482 } } }
  };
  const image = M.normalizeComment(raw, { source: 'arctic-shift' });
  assert.equal(image.media[0].url, url);
  assert.equal(image.media[0].width, 960);
  assert.equal(M.normalizeComment(image, { source: 'arctic-shift' }).media[0].height, 1482);
  assert.equal(
    M.normalizeComment({ ...raw, body: 'Unrelated synthetic123' }, { source: 'arctic-shift' }).media.length,
    0
  );
  assert.equal(
    M.normalizeComment(
      {
        ...raw,
        media_metadata: {
          synthetic123: { e: 'Image', m: 'image/jpeg', s: { u: 'https://evil.example/synthetic123.jpeg' } }
        }
      },
      { source: 'arctic-shift' }
    ).media.length,
    0
  );
});

test('a notice counts only as the first own paragraph; later user text "[removed]" does not', () => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('', { runScripts: 'outside-only' }),
    W = dom.window;
  W.eval(withRuntime(fs.readFileSync('extension/post-model.js', 'utf8')));
  const status = (html) => {
    const box = W.document.createElement('div');
    box.innerHTML = html;
    return W.RTPostModel.domStatus(box.firstElementChild);
  };
  assert.equal(status('<shreddit-comment><div><p>[removed]</p></div></shreddit-comment>'), 'removed');
  assert.equal(
    status('<shreddit-comment><div><p>[ Removed by Reddit ]</p></div></shreddit-comment>'),
    'removed'
  );
  assert.equal(
    status('<shreddit-comment><div><p>Comment deleted by user</p></div></shreddit-comment>'),
    'deleted'
  );
  assert.equal(status('<shreddit-comment><div><p>I wrote:</p><p>[removed]</p></div></shreddit-comment>'), '');
  assert.equal(
    status('<shreddit-comment><div><p>  </p><p>[deleted]</p></div></shreddit-comment>'),
    'deleted',
    'blank paragraphs are skipped'
  );
  assert.equal(
    status(
      '<shreddit-comment><div><p>Live text</p></div><shreddit-comment><div><p>[removed]</p></div></shreddit-comment></shreddit-comment>'
    ),
    '',
    'a nested reply’s notice never counts'
  );
  assert.equal(W.RTPostModel.noticeParagraph(null), null);
});

test('community archive preferences require explicit booleans independently of other archive features', () => {
  const M = model();
  for (const key of ['subredditArchive', 'subredditArchiveAutomatic']) {
    assert.equal(M.normalizeSettings({ [key]: true })[key], true);
    for (const value of [undefined, false, 'true', 1, null])
      assert.equal(M.normalizeSettings({ [key]: value })[key], false);
  }
  assert.equal(M.normalizeSettings({ archiveDiscovery: true }).subredditArchive, false);
});
test('Reddit’s “[ Removed by moderator ]” title recorded by the archive is removal evidence', () => {
  const M = model();
  const p = M.normalizePost(
    post({
      _meta: { edited_title: '[ Removed by moderator ]', removal_type: 'deleted', was_deleted_later: true }
    }),
    { source: 'arctic-shift' }
  );
  assert.equal(p.archiveRemovedBy, 'moderator');
  assert.equal(p.archiveDeletedLater, true);
  assert.equal(
    M.normalizePost(post({ _meta: { edited_title: 'A better title' } }), { source: 'arctic-shift' })
      .archiveRemovedBy || '',
    '',
    'an ordinary title edit is not evidence'
  );
});

test('normalizePost preserves sanitized optional flair, badges, crosspost, poll and oembed metadata and omits absent keys', () => {
  const M = model();
  const plain = M.normalizePost(post(), { source: 'arctic-shift' });
  for (const key of [
    'flairBg',
    'flairTextColor',
    'flairRichtext',
    'stickied',
    'locked',
    'distinguished',
    'crosspost',
    'poll',
    'oembed'
  ]) {
    assert.equal(key in plain, false, 'omits absent ' + key);
  }
  const raw = post({
    link_flair_text: 'News',
    link_flair_background_color: '#ff4500',
    link_flair_text_color: 'light',
    link_flair_richtext: [
      { e: 'emoji', u: 'https://emoji.redditmedia.com/abc_t5_1?w=32&amp;s=1' },
      { e: 'emoji', u: 'https://evil.test/track.png' },
      { e: 'text', t: ' Breaking' }
    ],
    stickied: true,
    locked: true,
    distinguished: 'moderator',
    crosspost_parent_list: [
      {
        id: 't3_par99',
        subreddit: 'ParentSub',
        author: 'ParentAuthor',
        title: 'Parent Title',
        permalink: '/r/ParentSub/comments/par99/parent_title/',
        created_utc: 1699999000,
        score: 42,
        num_comments: 7,
        url: 'https://i.redd.it/pic.jpg'
      }
    ],
    poll_data: {
      options: [{ text: 'Yes', vote_count: 15 }, { text: 'No', vote_count: 5 }, { text: '   ' }],
      total_vote_count: 20,
      voting_end_timestamp: 1000000000000
    },
    secure_media: {
      oembed: {
        provider_name: 'YouTube',
        title: 'Demo clip',
        thumbnail_url: 'https://external-preview.redd.it/thumb.jpg?w=320&amp;s=1'
      }
    }
  });
  const first = M.normalizePost(raw, { source: 'arctic-shift' }),
    again = M.normalizePost(first, { source: 'arctic-shift' });
  for (const item of [first, again]) {
    assert.equal(item.flairBg, '#ff4500');
    assert.equal(item.flairTextColor, 'light');
    assert.deepEqual(JSON.parse(JSON.stringify(item.flairRichtext)), [
      { e: 'emoji', u: 'https://emoji.redditmedia.com/abc_t5_1?w=32&s=1' },
      { e: 'text', t: ' Breaking' }
    ]);
    assert.equal(item.stickied, true);
    assert.equal(item.locked, true);
    assert.equal(item.distinguished, 'moderator');
    assert.deepEqual(JSON.parse(JSON.stringify(item.crosspost)), {
      id: 'par99',
      subreddit: 'ParentSub',
      author: 'ParentAuthor',
      title: 'Parent Title',
      permalink: 'https://www.reddit.com/r/ParentSub/comments/par99/parent_title/',
      created: 1699999000,
      score: 42,
      numComments: 7,
      media: [{ url: 'https://i.redd.it/pic.jpg', kind: 'image' }]
    });
    assert.deepEqual(JSON.parse(JSON.stringify(item.poll)), {
      options: [
        { text: 'Yes', votes: 15 },
        { text: 'No', votes: 5 }
      ],
      totalVotes: 20,
      closed: true
    });
    assert.deepEqual(JSON.parse(JSON.stringify(item.oembed)), {
      provider: 'YouTube',
      title: 'Demo clip',
      thumbnail: 'https://external-preview.redd.it/thumb.jpg?w=320&s=1'
    });
  }
  const invalid = M.normalizePost(
    post({
      link_flair_background_color: 'red',
      link_flair_text_color: 'neon',
      link_flair_richtext: [{ e: 'emoji', u: 'http://emoji.redditmedia.com/x' }],
      stickied: false,
      locked: 'yes',
      distinguished: 'special',
      crosspost_parent_list: [{ id: 'bad!' }],
      poll_data: { options: [] },
      secure_media: { oembed: { provider_name: 'Demo', thumbnail_url: 'https://evil.test/t.jpg' } }
    }),
    { source: 'arctic-shift' }
  );
  for (const key of [
    'flairBg',
    'flairTextColor',
    'flairRichtext',
    'stickied',
    'locked',
    'distinguished',
    'crosspost',
    'poll'
  ])
    assert.equal(key in invalid, false, key);
  assert.deepEqual(JSON.parse(JSON.stringify(invalid.oembed)), {
    provider: 'Demo',
    title: '',
    thumbnail: ''
  });
});

test('normalizeComment preserves sanitized optional submitter, mod/admin, stickied, edited and author flair metadata', () => {
  const M = model(),
    base = { id: 'c1', author: 'Example', created_utc: 1700000000, body: 'Hello', link_id: 't3_abc12' };
  const plain = M.normalizeComment(base, { source: 'arctic-shift' });
  for (const key of [
    'isSubmitter',
    'distinguished',
    'stickied',
    'edited',
    'authorFlair',
    'authorFlairBg',
    'authorFlairTextColor'
  ]) {
    assert.equal(key in plain, false, 'omits absent ' + key);
  }
  const raw = {
    ...base,
    is_submitter: true,
    distinguished: 'admin',
    stickied: true,
    edited: 1700000500.9,
    author_flair_text: ' Helper ',
    author_flair_background_color: '#0079d3',
    author_flair_text_color: 'light'
  };
  const first = M.normalizeComment(raw, { source: 'arctic-shift' }),
    again = M.normalizeComment(first, { source: 'arctic-shift' });
  for (const c of [first, again]) {
    assert.equal(c.isSubmitter, true);
    assert.equal(c.distinguished, 'admin');
    assert.equal(c.stickied, true);
    assert.equal(c.edited, 1700000500);
    assert.equal(c.authorFlair, 'Helper');
    assert.equal(c.authorFlairBg, '#0079d3');
    assert.equal(c.authorFlairTextColor, 'light');
  }
  assert.equal(M.normalizeComment({ ...base, edited: true }, { source: 'arctic-shift' }).edited, true);
  assert.equal('edited' in M.normalizeComment({ ...base, edited: false }, { source: 'arctic-shift' }), false);
  assert.equal(
    'authorFlairBg' in
      M.normalizeComment(
        { ...base, author_flair_background_color: 'transparent' },
        { source: 'arctic-shift' }
      ),
    false
  );
});

test('Phase 1 comment settings validate strictly and stripTranslationParam cleans only Reddit ?tl= URLs', () => {
  const M = model();
  const invalid = M.normalizeSettings({
    commentThreadlines: 'neon',
    commentJump: 'warp',
    commentJumpSide: 'top',
    stopAutoTranslation: 'yes',
    backToTop: 1
  });
  assert.equal(invalid.commentThreadlines, 'off');
  assert.equal(invalid.commentJump, 'off');
  assert.equal(invalid.commentJumpSide, 'right');
  assert.equal(invalid.stopAutoTranslation, false);
  assert.equal(invalid.backToTop, false);
  const valid = M.normalizeSettings({
    commentThreadlines: 'autumn',
    commentThreadlinesCvd: true,
    commentJump: 'pro',
    commentJumpSide: 'left',
    backToTop: true,
    collapseAutoMod: true,
    collapseChildComments: true,
    autoLoadMoreComments: true,
    betterComposer: true,
    stopAutoTranslation: true
  });
  assert.equal(valid.commentThreadlines, 'autumn');
  assert.equal(valid.commentThreadlinesCvd, true);
  assert.equal(valid.commentJump, 'pro');
  assert.equal(valid.commentJumpSide, 'left');
  assert.equal(valid.stopAutoTranslation, true);
  assert.equal(valid.betterComposer, true);

  assert.equal(
    M.stripTranslationParam('https://www.reddit.com/r/pics/comments/abc12/post/?tl=es&sort=new#c1'),
    'https://www.reddit.com/r/pics/comments/abc12/post/?sort=new#c1'
  );
  assert.equal(
    M.stripTranslationParam('https://sh.reddit.com/r/pics/?tl=de'),
    'https://sh.reddit.com/r/pics/'
  );
  assert.equal(M.stripTranslationParam('https://www.reddit.com/r/pics/?sort=hot'), '');
  assert.equal(M.stripTranslationParam('https://reddit.com.evil.test/r/pics/?tl=fr'), '');
  assert.equal(M.stripTranslationParam('http://www.reddit.com/r/pics/?tl=fr'), '');
});

test('conflict resolution reports scoped cooperation and enforces non-destructive paused precedence', () => {
  const M = model();
  const raw = {
    collapseChildComments: true,
    autoLoadMoreComments: true,
    commentJump: 'easy',
    backToTop: true,
    smoothComments: true
  };
  const scoped = M.resolveSettingsConflicts(raw);
  assert.deepEqual([...scoped.map((c) => c.target)].sort(), [
    'autoLoadMoreComments',
    'backToTop',
    'commentJump'
  ]);
  assert.ok(scoped.every((c) => c.kind === 'scoped'));
  const effScoped = M.effectiveSettings(raw);
  assert.equal(effScoped.autoLoadMoreComments, true);
  assert.equal(effScoped.backToTop, true);

  const customRules = [
    {
      target: 'backToTop',
      by: 'commentJump',
      kind: 'paused',
      when: (s) => s.commentJump !== 'off' && s.backToTop === true,
      message: 'Paused'
    }
  ];
  const effPaused = M.effectiveSettings(raw, customRules);
  assert.equal(effPaused.backToTop, false, 'effectiveSettings overrides paused conflict target');
  assert.equal(raw.backToTop, true, 'stored raw settings object is never mutated');
});

test('settings JSON export/import round-trips allowlisted settings and rejects invalid or unsafe backups', () => {
  const M = model();
  const payload = M.exportSettingsPayload(
    {
      commentThreadlines: 'muted',
      betterComposer: true,
      rtAccounts: 'secret-cookies',
      __proto__: { polluted: true }
    },
    '0.66.0'
  );
  assert.equal(payload.app, 'Reddit Tweaks');
  assert.equal(payload.schema, 1);
  assert.equal(payload.version, '0.66.0');
  assert.equal('rtAccounts' in payload.settings, false);
  assert.equal(payload.settings.commentThreadlines, 'muted');
  assert.equal(payload.settings.betterComposer, true);

  const ok = M.parseSettingsBackup(
    JSON.stringify({
      ...payload,
      extraCookie: 'drop',
      settings: { ...payload.settings, unknownEvil: 'drop', rtAccounts: 'drop' }
    })
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.settings.commentThreadlines, 'muted');
  assert.equal('unknownEvil' in ok.settings, false);
  assert.equal('rtAccounts' in ok.settings, false);
  assert.equal({}.polluted, undefined);

  assert.equal(M.parseSettingsBackup('').ok, false);
  assert.equal(M.parseSettingsBackup('x'.repeat(131073)).ok, false);
  assert.equal(M.parseSettingsBackup('{not json').ok, false);
  assert.equal(
    M.parseSettingsBackup(JSON.stringify({ app: 'OtherApp', schema: 1, settings: { backToTop: true } })).ok,
    false
  );
  assert.equal(
    M.parseSettingsBackup(JSON.stringify({ app: 'Reddit Tweaks', schema: 2, settings: { backToTop: true } }))
      .ok,
    false
  );
  assert.equal(
    M.parseSettingsBackup(
      JSON.stringify({ app: 'Reddit Tweaks', schema: 1, settings: { onlyUnknown: true } })
    ).ok,
    false
  );
});
test('signed-out reading is decided by the browser’s own ability, not by its name', () => {
  const { JSDOM } = require('jsdom');
  for (const [able, browser] of [
    [true, null],
    [false, null],
    [false, { runtime: { getBrowserInfo: async () => ({ name: 'Firefox' }) } }],
    [true, { runtime: { getBrowserInfo: async () => ({ name: 'Firefox' }) } }],
    [false, { runtime: {} }]
  ]) {
    const { window: W } = new JSDOM('', { runScripts: 'outside-only' });
    if (browser) W.browser = browser;
    if (able) Object.defineProperty(W.HTMLIFrameElement.prototype, 'credentialless', { value: false });
    W.eval(require('node:fs').readFileSync('extension/post-model.js', 'utf8'));
    assert.equal(W.RTPostModel.signedOutReads(), able);
    // structural: content-script bundles must not reference the background-only getBrowserInfo API.
    for (const file of [
      'post-discovery',
      'thread-restore',
      'post-page-bridge',
      'profile-notice',
      'post-model'
    ])
      assert.doesNotMatch(
        require('node:fs').readFileSync('extension/' + file + '.js', 'utf8'),
        /getBrowserInfo/,
        file + ': content scripts are not given it'
      );
    W.close();
  }
});
