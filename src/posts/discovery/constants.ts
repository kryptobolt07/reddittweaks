// Reddit's profile button is "Sort & filter"; ours reads Sort & filter (docs/feed-controls-ux-plan.md, 1).
export const FEED_TRIGGER = 'button[aria-label="Feed options"],button[data-rt-feed-trigger]';

export const MENU_LABEL = 'Sort & filter';

// Arctic Shift is community-run: removal lookups send up to 100 IDs per request instead of 25.
export const profileBatchSize = 25;

export const archiveIdBatch = 100;

export const historyFullMs = 7 * 86400000;

// Verified from native account markup or the page-world identity read. The last confirmed name is kept so a
// list search can show its pill with Reddit's first header; every list request still re-confirms the account.
export const identityKey = 'rt-own-identity-v1';

export const mediaTypes: string[] = ['image', 'gif', 'video', 'gallery'];

// Widen only after live verification against native post AND comment search.
// Each capability must preserve a superset; unsupported predicates stay local.
export const PROFILE_REDDIT_SEARCH_CAPABILITIES = Object.freeze(['term', 'phrase', 'and', 'or']);

// Bounded waits keep the combined feed in date order without letting a slow
// source stall it. Native continuation cards wait at most nativeWaitMs for
// discovery coverage; a discovery source that has not answered within
// sourceWaitMs stops holding back the other sources' publication.
export const nativeWaitMs = 1200;

export const sourceWaitMs = 2500;

// Reddit often refuses logged-out search (HTTP 403). That stream is only a
// supplement, so pause it quietly and say results may be incomplete.
// Rate limits, timeouts and gateway failures retry on their own with
// backoff before a source is reported as failed.
export const retryLimit = 5;

export const quietRetries = 2;

// Removed reads your profile, the signed-out view of it and your Arctic Shift history until each has nothing left
// (measured 2026-11-16: 2,094 items signed in, 85 pages; 73 pages signed out; Reddit has no 1,000-item limit there).
// These bounds only stop a runaway walk, and stopping at one is reported as incomplete.
export const removedItemBound = 20000;

export const removedVisitorPages = 1000;

export const removedHistoryPages = 500;

export const publicBlockMs = 600000;

export const publicBlockedNote = 'Some comments may be missing · Reddit is blocking logged-out search';

export const cardSelector =
  'shreddit-post[id],shreddit-profile-comment[comment-id],[data-testid="post-container"][data-fullname]';

// Community artwork found on the page, kept per subreddit (a miss expires quickly).
export const avatarHints = new Map<string, { url: string; shape: string; at: number }>();

export const commentFades = new WeakMap<Element, HTMLElement>();

// Search tips: Ctrl+/ (⌘/ on Mac) in a search box that uses our query language opens one compact card
// under it, limited to the fields that box supports. Clicking a tip puts its example into the box.
export const postFieldsAll = [
  'title',
  'body',
  'subreddit',
  'author',
  'site',
  'url',
  'flair',
  'self',
  'nsfw',
  'spoiler',
  'type'
];

export const commentFieldsAll = ['body', 'author'];

// Instance fields that belong to the extension, not to one profile view.
export const sharedKeys = new Set([
  'arrivalAgain',
  'holdKey',
  'holdSince',
  'holdTimer',
  'listTab',
  'stripGroup',
  'stripLeft',
  'stripUser',
  'removedTabWrites',
  'settings',
  'settingsPending',
  'settingsError',
  'settingsRevision',
  'parked',
  'searchParks',
  'parkingVisible',
  'listChips',
  'searchReattachQueued',
  'leaveHidden',
  'leaveRestoreTimer',
  'leaveRestoreMs',
  'profileOwner',
  'observer',
  'watchingDiscovery',
  'pagerPacer',
  'scrollDeferTimer',
  'scrollDeferred',
  'nativeResumeTimer',
  'stripShowTimer',
  'onRoute',
  'onUserScroll',
  'onFeedClick',
  'profileClickScroll',
  'onSettings',
  'onWorkerSettings',
  'onEmptyProfileSearch',
  'avatarUnsubscribe',
  'ready',
  'reddit',
  'archive',
  'readSettings',
  'nativeRenderer',
  'autoDiscover',
  'nativeWaitMs',
  'retryUnitMs',
  'sourceWaitMs',
  'timer',
  'profileNavigation',
  'profileHandoff',
  'profileReturnKey',
  'profileScrollRestore',
  'navigationLease',
  'archiveForceUntil',
  'flushingVirtualization',
  'feedViewportUpdate',
  'runtimeId',
  'dead',
  'scanFull',
  'ownIdentityTask',
  'ownIdentityController',
  'ownIdentityChecked',
  'ownHeader',
  'ownHeaderObserver',
  'ownHeaderDismissed',
  'onOwnSubmit',
  'onOwnFocus',
  'ownIdentityError',
  'onRemovedTab',
  'tabPages',
  'removedTabSelection',
  'removedTabObserver',
  'removedTabOwner',
  'onOwnListLink',
  'searchInlineBar',
  'searchInlineButtons',
  'blockedProbes',
  'blockedProbeInFlight',
  'listFilters'
]);

export const parkLimit = 4;

export const publishedProfileCard =
  ':scope > [data-rt-ui="activity-item"][data-rt-native-state="ready"]:not([hidden])';

export const searchProofs = new WeakMap<Element, RTSearchNativeFacts>();

export const nativeQueueLimit = 64;

export const profileHandoffMs = 12000;
