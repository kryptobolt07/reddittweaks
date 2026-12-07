import { ANY_EMBED } from '../embed-frames';
import type { MediaKind } from './types';

export const PLAYERS = 'shreddit-player, shreddit-player-2';
export const GESTURE_MS = 1500;
export const HOVER_MS = 300;
export const LEAVE_MS = 250;
export const FADE_MS = 200;
export const IN_VIEW = 0.6;
export const DWELL_MS = 600;
export const AUTOPLAY_MS = 150;
export const PROBE_MS = 2500;
export const HOLD_2X_MOUSE_MS = 300;
export const HOLD_2X_TOUCH_MS = 350;
export const HOLD_RING_MS = 90;
export const HOLD_PREVIEW_MS = 300;
export const PREF_KEY = 'rt-video-autoplay-v1';
export const PREF_TTL = 3600000;
export const CONTINUE_KEY = 'rt-video-continue-v1';
export const CONTINUE_MS = 12000;
export const VOLUME_KEY = 'rt-video-volume-v1';
export const DIRECT_PREPARE_MS = 1500;
export const DIRECT_TRIAL_MS = 250;
export const HELLO_MS = 3500;
export const PLAY_SETTLE_MS = 1500;
export const EMBED_TRIAL_MS = 1500;
export const PREVIEW_STALL_MS = 4000;
export const UI_CONTROL_SEL =
  'reddit-header-small,reddit-header-large,reddit-search-small,reddit-search-large,faceplate-search-input,dialog,[role="dialog"],[role="menu"],[role="menuitem"],button,a[href],input,textarea,[data-rt-ui="feed-sheet"]';
export const COMMENT = 'shreddit-comment';
export const MEDIA_NODES = PLAYERS + ', ' + COMMENT + ' video';
export const PLAY_BUTTON = '.poster-play-button,.play-pause-button';
export const SOUND_CONTROL = '.mute-button,.volume-slider';
export const PLAYER_CONTROLS =
  'button,a[href],input,select,textarea,[role="button"],[role="slider"],[role="menu"],[role="menuitem"],.fullscreen-button,.captions-button,.settings-button,[slot="controls"],vds-time-slider,media-time-range';
export const FEED_PLAYER = 'in_feed_player';
export const DETAIL_PLAYER = 'post_detail_screen';
export const SEARCH_PLAYER = 'search_results';
// YouTube embeds Reddit renders as lite-youtube with the YouTube player API (controlled by the page bridge).
export const EMBED_KEY = 'rt-embed-continue-v1';
export const DISCOVERY_NODES = PLAYERS + ',video,' + ANY_EMBED;
export const EMBED_UI =
  '[data-rt-ui],[data-rt-pre-still],[data-rt-pre-mark],[data-rt-parked-still],[data-rt-parked-cover],[data-rt-parked-play],[data-rt-parked-label],[data-rt-embed-shield]';
export const BLURRED = 'shreddit-blurred-container[blurred]';
export const NSFW_GATE = 'shreddit-blurred-container[reason="nsfw"]';
export const POST_MEDIA = '[slot="post-media-container"]';
export const kinds: MediaKind[] = ['video', 'gif', 'embed'];
