/* Raffles from a post's ⋯ menu (docs/raffle-spec.md). The menu item sits in the menu's own action slot
   (devvit-context-actions), measured identical to Reddit's items; the dialog uses Reddit's rpl-modal-card.
   Read-only: comments and account facts are read through the page bridge; nothing is posted or stored. */
import { bridgeRead } from './page-tool-request';
import { Raffle } from './raffle-ui/controller';
import { env } from './raffle-ui/env';
import { defaultAvatar } from './raffle-ui/helpers';

(() => {
  'use strict';
  if (globalThis.RTRaffle) return;
  env.M = globalThis.RTPostModel;
  env.R = globalThis.RTRaffleModel!;
  env.F = globalThis.RTFeedFilters!;
  if (!env.M || !env.R || !env.F) return;
  globalThis.RTRaffle = Object.freeze({ Raffle, bridgeRead, defaultAvatar });
  if (window.top === window && globalThis.chrome?.runtime?.id && location.hostname !== 'old.reddit.com')
    Object.defineProperty(globalThis, 'RTRaffleInstance', { value: new Raffle() });
})();
