/* "Awaiting approval" filter (docs/unmoderated-filter-spec.md).
   In any community feed, shows only the posts held for review and not yet approved, as Reddit's search rows, in
   place of the feed. Moderators read the community's Unmoderated queue (exact); everyone else reads the newest posts
   of the last 7 days from Arctic Shift and asks Reddit for their current state. The feed menu turns it on and off
   (RTUnapprovedFilter.setActive); without a menu, moderators get a standalone button next to Reddit's sort. Read-only. */
import { installMethods } from '../core/install-methods';
import {
  ARCHIVE_DAYS,
  ARCHIVE_PAGES,
  MENU_ATTR,
  NOTES,
  PARAM,
  VALUE,
  awaitingCategory
} from './unapproved-filter/constants';
import { UnapprovedFilter } from './unapproved-filter/controller';
import { env } from './unapproved-filter/env';
import { loaderMethods } from './unapproved-filter/loader';
import { feedRoute, requested } from './unapproved-filter/routing';
import type { StatusListener } from './unapproved-filter/types';
import { renderMethods, viewMethods } from './unapproved-filter/view';

(() => {
  'use strict';
  if (globalThis.RTUnapprovedFilter) return;
  env.M = globalThis.RTPostModel;
  if (!env.M) return;
  env.compactNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
  // The feed menu talks to the page's one live filter (the content-script instance, or the one a test constructs).
  env.primary = null;

  installMethods(UnapprovedFilter, viewMethods, loaderMethods, renderMethods);

  const unavailable = Object.freeze({ available: false, source: null, reason: 'error' });
  globalThis.RTUnapprovedFilter = Object.freeze({
    UnapprovedFilter,
    feedRoute,
    awaitingCategory,
    PARAM,
    VALUE,
    MENU_ATTR,
    NOTES,
    ARCHIVE_PAGES,
    ARCHIVE_DAYS,
    availability: (subreddit: string) =>
      env.primary ? env.primary.availability(subreddit) : Promise.resolve(unavailable),
    active: () => requested(),
    setActive: (on: boolean) => (env.primary ? env.primary.setActive(on) : Promise.resolve(false)),
    onChange: (fn: StatusListener) => (env.primary ? env.primary.onChange(fn) : () => {}),
    // The feed menu calls this once it has taken over (the attribute also works before this script loads).
    useMenu: (on = true) => {
      if (on) document.documentElement.setAttribute(MENU_ATTR, '');
      else document.documentElement.removeAttribute(MENU_ATTR);
      env.primary?.useMenu(on);
    }
  });
  // Content script entry (top frame of a Reddit page only). Tests construct UnapprovedFilter themselves.
  if (window.top === window && globalThis.chrome?.runtime?.id && location.hostname !== 'old.reddit.com')
    Object.defineProperty(globalThis, 'RTUnapprovedFilterInstance', { value: new UnapprovedFilter() });
  try {
    document.dispatchEvent(new CustomEvent('rt-unapproved-ready'));
  } catch {}
})();
