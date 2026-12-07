export const SVG = 'http://www.w3.org/2000/svg';

export const STYLE_ID = 'rt-visual-search';

export const BOOT_STYLE_ID = 'rt-visual-search-boot';

export const ENABLED_SESSION_KEY = 'rt-visual-enabled-v1';

export const UPLOAD_META_PREFIX = 'rt-visual-upload:';

export const POST_SEED_PREFIX = 'rt-visual-seed:';

export const SUPPORTED_POST_TYPES = new Set(['image', 'gallery', 'video', 'gif']);

export const PARK_TTL_MS = 15 * 60_000;

export const MAX_PARKS = 6;

export const MAX_PARKED_TILES = 120;

export const MAX_VIDEO_BLOBS = 4;

export const MAX_VIDEO_BLOB_BYTES = 24_000_000;

export const MAX_VIDEO_FETCHES = 2;

export const POLL_INTERVAL_MS = 1600;

export const MAX_POLLS = 18;

export const LEAVE_FAILSAFE_MS = 6000;

export const OUTGOING_HOLD_MS = 8000;

export const SEARCH_DOM =
  '#search-results-page-tabgroup, search-media-feed, [data-testid="search-sdui-post"], [data-testid="search-error-message"]';

export const HEADER_SEARCH = 'reddit-search-large, reddit-search-small, prominent-search';

export const POST_DETAIL = 'shreddit-post[view-context="CommentsPage"]';

export const POST_MENU_SHEET = '#post-overflow-menu-bottom-sheet';

export const RETURN_RESTORE_MS = 900;

export const POST_SCROLL_WAIT_MS = 1200;

export const HOVER_PREVIEW_MS = 200;

// Touch: holding a clip shows the loading ring and preloads it in parallel, then latches playback on until stopped.
export const HOLD_RING_MS = 90;

export const HOLD_PREVIEW_MS = 300;

export const UI_CONTROL_SEL =
  'reddit-header-small, reddit-header-large, reddit-search-small, reddit-search-large, faceplate-search-input, dialog, [role="dialog"], [role="menu"], [role="menuitem"], button, a[href], input, textarea, [data-rt-ui="feed-sheet"]';

export const RETRY_CODES = new Set(['timeout', 'network-error']);

export const AUTO_PREVIEW_MS = 150;

export const DWELL_PREVIEW_MS = 600;

export const PATHS = {
  camera: [
    'M5.5 2.5h9A3 3 0 0 1 17.5 5.5v9a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-9a3 3 0 0 1 3-3Zm0 1.8a1.2 1.2 0 0 0-1.2 1.2v9c0 .66.54 1.2 1.2 1.2h9c.66 0 1.2-.54 1.2-1.2v-9c0-.66-.54-1.2-1.2-1.2h-9ZM10 6.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Zm0 1.8a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4ZM14.2 5.2a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Z'
  ],
  caret: [
    'M10 13.7a.897.897 0 0 1-.636-.264l-4.6-4.6a.9.9 0 1 1 1.272-1.273L10 11.526l3.964-3.963a.9.9 0 1 1 1.272 1.273l-4.6 4.6A.897.897 0 0 1 10 13.7Z'
  ],
  close: [
    'm11.273 10 5.363-5.363a.9.9 0 1 0-1.273-1.273L10 8.727 4.637 3.364a.9.9 0 1 0-1.273 1.273L8.727 10l-5.363 5.363a.9.9 0 1 0 1.274 1.273L10 11.273l5.363 5.363a.897.897 0 0 0 1.274 0 .9.9 0 0 0 0-1.273L11.275 10Z'
  ],
  play: ['M6.8 4.4a.8.8 0 0 1 1.22-.68l7.6 4.6a.8.8 0 0 1 0 1.36l-7.6 4.6A.8.8 0 0 1 6.8 13.6V4.4Z'],
  expand: [
    'M3.5 8V4.2A.7.7 0 0 1 4.2 3.5H8a.9.9 0 0 1 0 1.8H5.3V8a.9.9 0 0 1-1.8 0ZM12 3.5h3.8a.7.7 0 0 1 .7.7V8a.9.9 0 0 1-1.8 0V5.3H12a.9.9 0 0 1 0-1.8ZM4.4 11.1a.9.9 0 0 1 .9.9v2.7H8a.9.9 0 0 1 0 1.8H4.2a.7.7 0 0 1-.7-.7V12a.9.9 0 0 1 .9-.9ZM15.6 11.1a.9.9 0 0 1 .9.9v3.8a.7.7 0 0 1-.7.7H12a.9.9 0 0 1 0-1.8h2.7V12a.9.9 0 0 1 .9-.9Z'
  ],
  // An image frame with a magnifier: search with this picture.
  similar: [
    'M4.6 2.5h10.8a2.1 2.1 0 0 1 2.1 2.1v4.1h-1.8V4.6a.3.3 0 0 0-.3-.3H4.6a.3.3 0 0 0-.3.3v10.8c0 .17.13.3.3.3h4.1v1.8H4.6a2.1 2.1 0 0 1-2.1-2.1V4.6a2.1 2.1 0 0 1 2.1-2.1Z',
    'M6.3 12.9 8.6 10l1.6 2 .1-.1a4.9 4.9 0 0 0-.5 1.9H6.3v-.9ZM12.75 6.6a1.35 1.35 0 1 1-2.7 0 1.35 1.35 0 0 1 2.7 0Z',
    'M14.1 10a3.6 3.6 0 0 1 3.01 5.58l1.63 1.63a.9.9 0 1 1-1.27 1.27l-1.63-1.63A3.6 3.6 0 1 1 14.1 10Zm0 1.8a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z'
  ],
  overflow: [
    'M4.25 11.75a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Zm5.75 0a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Zm5.75 0a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z'
  ],
  image: [
    'M15.5 2.5h-11a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-11a2 2 0 0 0-2-2Zm.2 13a.2.2 0 0 1-.2.2h-11a.2.2 0 0 1-.2-.2v-1.33l3.3-3.96 2.2 2.64 3.1-3.72 2.8 3.36v3.01Zm0-5.82-2.8-3.36-3.1 3.72-2.2-2.64-3.3 3.96V4.5c0-.11.09-.2.2-.2h11c.11 0 .2.09.2.2v5.18ZM7.75 8.25a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z'
  ],
  download: [
    'M9.1 2.5h1.8v6.6l2.55-2.55 1.27 1.27L10 12.57 5.28 7.82 6.55 6.55 9.1 9.1V2.5Z',
    'M3.9 12.5h1.8v2.8h8.6v-2.8h1.8v3.5c0 .5-.4.9-.9.9H4.8a.9.9 0 0 1-.9-.9v-3.5Z'
  ],
  upload: [
    'M10 2.5a.9.9 0 0 1 .64.26l4 4a.9.9 0 1 1-1.28 1.28L10.9 5.58v7.82a.9.9 0 0 1-1.8 0V5.58L6.64 8.04a.9.9 0 1 1-1.28-1.28l4-4A.9.9 0 0 1 10 2.5ZM3.4 15.2h13.2a.9.9 0 0 1 0 1.8H3.4a.9.9 0 0 1 0-1.8Z'
  ]
};

export const NSFW_PATH =
  'M6.506 5.119a.641.641 0 01.002-.723.74.74 0 01.31-.244 1.16 1.16 0 01.874 0 .695.695 0 01.306.244.647.647 0 01-.001.723.768.768 0 01-.303.259 1.008 1.008 0 01-.439.095 1.01 1.01 0 01-.44-.095.765.765 0 01-.309-.259Zm1.255 1.406a1.176 1.176 0 00-.507-.106c-.189 0-.36.036-.508.106a.854.854 0 00-.348.279.647.647 0 00-.127.386.6.6 0 00.13.382.87.87 0 00.353.266c.154.063.317.096.5.096s.352-.034.5-.1a.895.895 0 00.35-.27.625.625 0 00.123-.378.632.632 0 00-.124-.382.85.85 0 00-.342-.279Zm3.918.668c-.359.671-.958 1.57-1.937 2.55-.979.98-1.879 1.579-2.55 1.937-.749.4-1.637.4-2.386 0-.67-.358-1.57-.958-2.55-1.937-.98-.979-1.579-1.879-1.938-2.55-.4-.749-.4-1.637 0-2.387.36-.671.958-1.57 1.937-2.55.98-.98 1.88-1.579 2.55-1.937.75-.4 1.637-.4 2.386 0 .671.358 1.57.958 2.55 1.937.98.98 1.58 1.879 1.938 2.55.4.749.4 1.637 0 2.387ZM4 3.2H2.8v5.6H4V3.2Zm5.5 4.01a1.39 1.39 0 00-.246-.794 1.776 1.776 0 00-.6-.544c.168-.144.3-.312.395-.501.108-.21.163-.44.163-.682 0-.315-.089-.597-.266-.836a1.73 1.73 0 00-.712-.556A2.387 2.387 0 007.26 3.1c-.35 0-.677.065-.976.195-.298.13-.54.316-.72.555-.18.238-.27.521-.27.836 0 .243.054.472.163.684.096.189.228.357.394.501a1.788 1.788 0 00-.6.547 1.393 1.393 0 00.046 1.651c.192.255.465.46.806.608.341.148.727.223 1.151.223.416 0 .8-.074 1.14-.217.341-.145.613-.348.81-.605.197-.258.297-.549.297-.867l-.003-.001Z';

export const MEDIA_LABELS = [
  ['', 'All media'],
  ['images', 'Images'],
  ['gifs', 'GIFs'],
  ['videos', 'Videos']
];

export const TIME_LABELS = [
  ['', 'All time'],
  ['year', 'Past year'],
  ['month', 'Past month']
];

export const MENU_ROW_CLS =
  'flex justify-between relative px-md gap-xs text-secondary-plain hover:text-secondary-plain-hover active:bg-interactive-pressed hover:bg-neutral-background-hover hover:no-underline cursor-pointer py-2xs -outline-offset-1';

export const NATIVE_TAB_SELECTED_CLS = [
  'bg-secondary-background-selected',
  '!text-neutral-content-strong',
  'tab-selected'
];

export const DEFAULT_TAB_CLS =
  'flex hover:no-underline button-medium px-[calc(var(--rem12)-var(--button-border-width,0px))] button-tertiary items-center justify-center button inline-flex';

// Longest wait per request before the page gives up on the worker (each is above the broker's own fetch timeout,
// so the broker's answer normally arrives first; this catches a worker that never answers).
export const SEND_TIMEOUT_MS: Record<string, number> = {
  query: 25_000,
  related: 10_000,
  autocomplete: 10_000,
  'resolve-post': 25_000,
  'check-image-query': 25_000,
  'fetch-still': 25_000,
  'upload-image': 45_000,
  'fetch-video': 40_000,
  download: 20_000
};

export const PREVIEW_TILE = '.rt-vs-media[data-video-url], [data-rt-native-video]';

// The video a search started from, where it was and whether it played: Back to its page puts it there again.
export const PLAYER_KEY = 'rt-visual-return-player-v1';

export const PLAYER_MS = 30 * 60 * 1000;

export const PLAYER_WAIT_MS = 10000;

export const PLAYER_HOLD_MS = 3000;
