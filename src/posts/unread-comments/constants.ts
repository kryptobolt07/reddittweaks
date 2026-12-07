export const SHADOW_STYLE_ATTR = 'data-rt-unread-shadow';
export const THREAD_UI_KEY = 'rt-unread-ui-v1';
export const MAX_THREAD_UI_ENTRIES = 80;
export const MAX_ENTRY_CACHE = 2000;
export const CARD_MARKS = ['data-rt-visited-accent', 'data-rt-visited-post', 'data-rt-unvisited-post'];
export const CARDS =
  'shreddit-post, [data-testid="search-sdui-post"], [data-rt-ui="activity-item"], .rt-native-card';
// How long a thread's own highlight choice outlives leaving it. Later it is a new visit, and starts like one: kept
// for good, it showed comments already read as new again on every return.
export const RESUME_MS = 5 * 60 * 1000;
export const RESUME_BACK_MS = 30 * 60 * 1000;
export const RETRY_MS = 15000;
// "New only" with nothing to show looks further by itself: one of Reddit's own "more comments" buttons at a time, a
// few per request, never faster than a reader would press them.
export const MORE_BATCH = 5;
export const MORE_START_MS = 700;
export const MORE_STEP_MS = 900;
export const MORE_WAIT_MS = 7000;
export const VISIT_MENU_TITLE = 'Previous visits';
export const SVG_NS = 'http://www.w3.org/2000/svg';
export const ICONS: Readonly<Record<string, string>> = Object.freeze({
  more: 'M9 3h2v6h6v2h-6v6H9v-6H3V9h6Z',
  stop: 'M5 5h10v10H5z',
  caretDown:
    'M10 13.7a.9.9 0 0 1-.64-.26l-4.5-4.5a.9.9 0 1 1 1.28-1.28L10 11.53l3.86-3.87a.9.9 0 1 1 1.28 1.28l-4.5 4.5a.9.9 0 0 1-.64.26Z',
  prev: 'M10 6.3a.9.9 0 0 1 .64.26l4.5 4.5a.9.9 0 0 1-1.28 1.28L10 8.47l-3.86 3.87a.9.9 0 0 1-1.28-1.28l4.5-4.5a.9.9 0 0 1 .64-.26Z',
  next: 'M10 13.7a.9.9 0 0 1-.64-.26l-4.5-4.5a.9.9 0 1 1 1.28-1.28L10 11.53l3.86-3.87a.9.9 0 1 1 1.28 1.28l-4.5 4.5a.9.9 0 0 1-.64.26Z',
  check:
    'M7.09 15.84c-.23 0-.46-.09-.64-.26L1.3 10.42a.9.9 0 0 1 0-1.27.9.9 0 0 1 1.27 0l4.52 4.52L17.5 3.26a.9.9 0 0 1 1.27 0 .9.9 0 0 1 0 1.27L7.73 15.58c-.18.18-.41.26-.64.26Z',
  clock:
    'M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 1.8a6.2 6.2 0 1 1 0 12.4 6.2 6.2 0 0 1 0-12.4Zm-.9 2.2v4.37l2.9 1.74.93-1.54-2.03-1.22V6h-1.8Z',
  filter:
    'M3 4.8A.8.8 0 0 1 3.8 4h12.4a.8.8 0 0 1 .62 1.3l-4.62 5.66v4.64a.8.8 0 0 1-1.2.69l-2.4-1.4a.8.8 0 0 1-.4-.69v-3.24L3.18 5.3A.8.8 0 0 1 3 4.8Z',
  chevronRight:
    'M7.3 5.2a.9.9 0 0 1 1.28 0l4.5 4.5a.9.9 0 0 1 0 1.28l-4.5 4.5a.9.9 0 1 1-1.28-1.28L11.16 10.34 7.3 6.48a.9.9 0 0 1 0-1.28Z',
  arrowBack:
    'M12.7 14.8a.9.9 0 0 1-1.28 0l-4.5-4.5a.9.9 0 0 1 0-1.28l4.5-4.5a.9.9 0 1 1 1.28 1.28L8.84 9.66l3.86 3.86a.9.9 0 0 1 0 1.28Z'
});
// The count on a post's comments button: a small chip in the highlight's own colour, inside Reddit's button and never
// taller than its text row. The same rules are in unread-comments.css for cards without a shadow root.
export const SHADOW_STYLE_CSS =
  '.rt-unread-feed-badge{box-sizing:border-box;display:inline-flex;align-items:center;gap:5px;height:18px;margin-inline-start:6px;padding:0 7px;border-radius:9px;' +
  'background:var(--rt-unread-chip-bg,rgba(196,136,0,.16));color:var(--rt-unread-badge-text,#855a00);' +
  'font-size:11px;font-weight:700;line-height:18px;letter-spacing:.01em;font-variant-numeric:tabular-nums;white-space:nowrap;}' +
  '.rt-unread-feed-badge::before{content:"";flex:none;width:5px;height:5px;border-radius:50%;background:currentColor;}' +
  '.rt-unread-feed-badge[data-compact="true"]{height:16px;margin-inline-start:4px;padding:0 5px;border-radius:8px;line-height:16px;}' +
  '.rt-unread-feed-badge[data-compact="true"]::before{display:none;}';
