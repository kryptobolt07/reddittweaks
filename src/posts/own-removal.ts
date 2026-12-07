/* Your own posts and comments: incremental removal checks (docs/own-removal-detection-spec.md §35).
   Checker: runs in a visible, signed-in Reddit tab when the worker grants the account's lease. A run reads your newest
   page signed in and signed out, checks differences one signed-out item at a time, follows up new items, and reads one
   older window (the sweep). Every request goes through the worker's budget (5 a run, 40 an hour, one in flight).
   Monitor: badges your own cards on any Reddit page from the stored results and rechecks the ones on screen whose result
   is due under the freshness policy, one a second, through the same budget. No legacy JSON endpoints. */
import { Checker } from './own-removal/checker';
import { Monitor } from './own-removal/monitor';
import { env } from './own-removal/env';
import { authorVerdict, checkedAgo } from './own-removal/facts';

(() => {
  'use strict';
  if (globalThis.RTOwnRemoval) return;

  env.N = globalThis.RTNativeRemoval!;
  env.R = globalThis.RTRemovalModel!;

  globalThis.RTOwnRemoval = Object.freeze({ Monitor, Checker, checkedAgo, authorVerdict });
  if (window.top === window && globalThis.chrome?.runtime?.id && location.hostname !== 'old.reddit.com')
    globalThis.RTOwnRemovalInstance = new Monitor();
  })();
