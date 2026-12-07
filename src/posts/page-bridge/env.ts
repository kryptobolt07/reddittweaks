/* Shared mutable state and runtime-computed values of the page bridge. */
import type { HeldEmbed, HeldVideo, MiniMedia, RedditEmbed, RedditFeed } from './types';

export interface BridgeEnv {
  M: RTPostModel;
  active: number;
  cardActive: number;
  postCardActive: number;
  cooldown: number;
  heldVideo: HeldVideo | null | undefined;
  heldEmbed: HeldEmbed | null;
  userScrollAt: number;
  playingEmbeds: RTWeakElementMap<RedditEmbed, boolean>;
  miniMedia: MiniMedia | null;
  streamWrapped: boolean;
  profileNavObserver: MutationObserver;
  syncFrame: number | null;
  observedFeed: RedditFeed | null;
  feedObserver: MutationObserver | null;
  keepQueued: boolean;
  lastScroll: number;
  idleTimer: number | null;
  restoreFrame: number | null;
  restoreObserver: IntersectionObserver | null;
  skipObserver: IntersectionObserver | null;
  signedOutOwner: string;
  removalOwner: string;
  removalQueue: Promise<unknown>;
  ownListOwner: string;
  modOwner: string;
  raffleChatOwner: string | undefined;
}

export const env = {
  active: 0,
  cardActive: 0,
  postCardActive: 0,
  cooldown: 0,
  heldVideo: undefined,
  heldEmbed: null,
  userScrollAt: -Infinity,
  // Floating mini-player (Beta) for post-detail media scrolled off screen: reuses reparent/moveBefore for zero reload.
  miniMedia: null,
  // Reddit's requests are wrapped only while a quality is chosen (the settings mirror says so before the first request,
  // the attribute later). Otherwise every request Reddit makes would run through, and be reported as, this file.
  streamWrapped: false,
  // Reddit's feed virtualizer assumes its placeholders form one block at the top
  // of the feed, in stack order. Discovery inserts and reorders cards, which
  // breaks that: entries end up out of order, duplicated or detached, Reddit
  // stops restoring at the first one out of range and readers see blank space
  // (mostly when scrolling up). While discovery owns a profile feed, drive the
  // same controller from the document instead: restore any placeholder near the
  // viewport, wherever its stack entry is, and only virtualize cards far above.
  // Entries keep Reddit's {node,placeholder,height} shape so its state survives.
  syncFrame: null,
  observedFeed: null,
  keepQueued: false,
  // Fast flicks (measured 2026-11-17, phone emulation at 4x CPU): measuring every feed child on every scroll frame
  // forced seconds of layout, and a 1.5-screen restore window let flicks up reach placeholders (blank screens). While
  // the reader scrolls, an IntersectionObserver swaps placeholders back as they come within 4 screens, with no layout
  // reads of ours; the full measure-and-virtualize pass waits until scrolling pauses.
  lastScroll: -Infinity,
  idleTimer: null,
  restoreFrame: null,
  signedOutOwner: '',
  removalOwner: '',
  ownListOwner: '',
  modOwner: '',
  raffleChatOwner: undefined
} as BridgeEnv;
