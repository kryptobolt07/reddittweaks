/* Subreddit archive: for communities Reddit itself will not show (banned, private).
   - Feed: Reddit's notice gets a "Browse archived posts" action; choosing it shows the archive
     laid out like a normal subreddit page (banner, header, sort/time/type row, cards, sidebar).
   - Search: Reddit's own header search lands on Reddit's own search page, which stays empty for
     these communities. We fill that page with archive results in Reddit's search-row markup, and
     Reddit's tabs (Posts/Comments/Media) and sort/time controls drive the archive query.
   Live, quarantined (gated) and nonexistent communities are never touched. Data comes from the
   Arctic Shift archive through RTArchiveQuery; coverage is always described as partial. */

import { SubredditArchive } from './subreddit-archive/controller';
import { unavailable } from './subreddit-archive/notice';
import { searchRoute, threadRoute } from './subreddit-archive/routes';
import type { ArchiveGlobal } from './subreddit-archive-types';

(() => {
  'use strict';
  if ((globalThis as ArchiveGlobal).RTSubredditArchive) return;
  (globalThis as ArchiveGlobal).RTSubredditArchive = Object.freeze({
    SubredditArchive,
    unavailable,
    searchRoute,
    threadRoute
  });
  // Content script entry (top frame of a Reddit page only). Tests construct SubredditArchive themselves.
  if (window.top === window && globalThis.chrome?.runtime?.id)
    Object.defineProperty(globalThis, 'RTSubredditArchiveInstance', { value: new SubredditArchive() });
})();
