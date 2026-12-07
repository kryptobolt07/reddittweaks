import { env } from './state';
import { notFoundNotice } from './unavailable';

export function updateBlockedHold(doc: Document, loc: Location) {
  const username =
    env.blockedOn &&
    loc?.pathname.match(/^\/user\/([\w-]{1,20})(?:\/(?:submitted|comments|search))?\/?$/i)?.[1].toLowerCase();
  const app = username ? doc.querySelector('shreddit-app') : null;
  const scope =
    username && app?.getAttribute('user-logged-in') !== 'false'
      ? username + ':' + (app?.getAttribute('logged-in-user-id') || '')
      : '';
  if (scope !== env.blockedScope) {
    clearTimeout(env.blockedTimer);
    env.blockedTimer = 0;
    env.blockedScope = scope;
    env.blockedResult = undefined;
    env.blockedReady = false;
    env.blockedLoader?.remove();
    env.blockedLoader = null;
  }
  const hold = Boolean(scope) && env.blockedResult !== false;
  doc.documentElement?.toggleAttribute('data-rt-blocked-profile-hold', hold);
  const notice = hold ? notFoundNotice(doc) : null;
  // The header can be streamed before the main element identifies the page.
  // Suppress its scope briefly until Reddit supplies a normal profile or
  // the blocked view has activity of its own.
  const pending =
    hold &&
    !env.blockedReady &&
    (Boolean(notice) || (doc.readyState === 'loading' && !doc.querySelector('main')));
  doc.documentElement?.toggleAttribute('data-rt-profile-scope-pending', pending);
  if (pending && notice) {
    if (!env.blockedLoader) {
      env.blockedLoader = doc.createElement('div');
      env.blockedLoader.dataset.rtUi = 'blocked-profile-loader';
      env.blockedLoader.className = 'rt-sra-halo-wrap';
      env.blockedLoader.setAttribute('role', 'status');
      env.blockedLoader.setAttribute('aria-label', 'Loading profile');
      const halo = doc.createElement('shreddit-loading');
      halo.className = 'rt-sra-halo';
      halo.setAttribute('aria-hidden', 'true');
      env.blockedLoader.append(halo);
    }
    const shell = notice.previousElementSibling;
    const activity = shell?.matches('[data-rt-account-state="blocked"]')
      ? shell.querySelector('[data-rt-profile-activity]')
      : null;
    // A restored view that already shows activity is not a first load.
    if (activity?.querySelector('[data-rt-ui="activity-item"]')) {
      env.blockedReady = true;
      env.blockedLoader.remove();
      env.blockedLoader = null;
      doc.documentElement?.removeAttribute('data-rt-profile-scope-pending');
    } else if (activity) {
      if (env.blockedLoader.parentNode !== activity) activity.prepend(env.blockedLoader);
    } else if (env.blockedLoader.nextElementSibling !== notice) notice.before(env.blockedLoader);
  } else if (env.blockedLoader) {
    env.blockedLoader.remove();
    env.blockedLoader = null;
  }
  if (notice && env.blockedResult === undefined && !env.blockedTimer) {
    // If discovery never starts, let Reddit explain why the profile is unavailable.
    env.blockedTimer = setTimeout(() => resolveBlockedNotice(username as string, false), 30000);
  }
}
export function resolveBlockedNotice(username: string, confirmed: boolean) {
  if (!env.blockedScope || !env.blockedScope.startsWith(username.toLowerCase() + ':')) return;
  clearTimeout(env.blockedTimer);
  env.blockedTimer = 0;
  env.blockedResult = confirmed;
  updateBlockedHold(document, window.location);
}
export function completeBlockedProfile(username: string) {
  if (
    env.blockedResult !== true ||
    env.blockedReady ||
    !env.blockedScope.startsWith(username.toLowerCase() + ':')
  )
    return;
  env.blockedReady = true;
  updateBlockedHold(document, window.location);
}
