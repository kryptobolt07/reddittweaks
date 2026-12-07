/* Post pages: show archived text for comments Reddit marks deleted or removed.
   Only comments Reddit itself labels deleted/removed are changed. Archive text
   is never proof of deletion, and it is shown with a cue naming its source.
   Requires the separate Arctic Shift and automatic-restoration preferences. */
import { ThreadRestore } from './thread-restore/controller';
import { env } from './thread-restore/env';
import { postIdOf } from './thread-restore/helpers';
import './thread-restore/types';

(() => {
  'use strict';
  env.M = globalThis.RTPostModel!;
  if (!env.M || window.top !== window || !globalThis.chrome?.runtime?.id) return;

  globalThis.RTThreadRestore = Object.freeze({ ThreadRestore, postIdOf });
  if (!globalThis.RTThreadRestoreDisabled) new ThreadRestore();
})();
