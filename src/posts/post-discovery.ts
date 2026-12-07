/* Inline public-post discovery. Does not change Reddit's posts or chat client. */

import { env } from './discovery/env';
import { Discovery } from './discovery/controller';
import { archiveCard } from './discovery/archive-card';
import { PROFILE_REDDIT_SEARCH_CAPABILITIES, avatarHints, identityKey } from './discovery/constants';
import { clipFade, navSkeleton } from './discovery/dom-helpers';
import { glyph, nativeStatusPaths } from './discovery/icons';
import { redditRead } from './discovery/reads';
import { pageRoute } from './discovery/route-identity';
import { closeTips, openTips, tipsTarget } from './discovery/search-tips';

(() => {
  'use strict';

  env.M = globalThis.RTPostModel;

  if (!env.M) return;

  env.key = globalThis.RTRuntime.SETTINGS_STORAGE_KEY;

  env.listIcons = {
    saved: 'save',
    history: 'history',
    hidden: 'hide',
    upvoted: 'upvote',
    downvoted: 'downvote'
  };

  // The cached name belongs to one Reddit account ID: after switching accounts (or signing out) it is never reused.
  env.loggedInOwner = globalThis.RTRuntime.account;

  env.signedInName = (() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(identityKey) || 'null'),
        owner = env.loggedInOwner();
      return saved &&
        owner &&
        saved.owner === owner &&
        Date.now() - saved.at < 3600000 &&
        /^[\w-]{3,20}$/.test(saved.name)
        ? saved.name
        : '';
    } catch {
      return '';
    }
  })();

  // Viewed-posts History (docs/viewed-history-spec.md): above Reddit's own 20, your History tab is drawn by the extension.
  env.viewedHistoryOn = false;

  env.earlySettingsUsed = false;

  Object.assign(nativeStatusPaths, {
    filter:
      'M3 6.9h7.11A4 4 0 0014 10c2.21 0 4-1.79 4-4s-1.79-4-4-4a4 4 0 00-3.89 3.1H3c-.5 0-.9.4-.9.9s.4.9.9.9Zm11-3.1c1.21 0 2.2.99 2.2 2.2 0 1.21-.99 2.2-2.2 2.2-1.21 0-2.2-.99-2.2-2.2 0-1.21.99-2.2 2.2-2.2Zm3 9.3H9.89A4 4 0 006 10c-2.21 0-4 1.79-4 4s1.79 4 4 4a4 4 0 003.89-3.1H17c.5 0 .9-.4.9-.9s-.4-.9-.9-.9ZM6 16.2c-1.21 0-2.2-.99-2.2-2.2 0-1.21.99-2.2 2.2-2.2 1.21 0 2.2.99 2.2 2.2 0 1.21-.99 2.2-2.2 2.2Z',
    checkmark:
      'M7.09 15.84c-.23 0-.46-.09-.64-.26L1.3 10.42a.9.9 0 010-1.27.9.9 0 011.27 0l4.52 4.52L17.5 3.26a.9.9 0 011.27 0 .9.9 0 010 1.27L7.73 15.58c-.18.18-.41.26-.64.26Z',
    'chevron-right':
      'M7.5 17.9a.898.898 0 01-.636-1.536L13.227 10 6.864 3.636a.898.898 0 010-1.272.898.898 0 011.272 0l7 7a.898.898 0 010 1.272l-7 7a.897.897 0 01-.636.264Z',
    'arrow-back':
      'M17.5 9.1H4.679l5.487-5.462a.898.898 0 00.003-1.272.898.898 0 00-1.272-.003l-7.032 7a.898.898 0 000 1.275l7.03 7a.896.896 0 001.273-.003.898.898 0 00-.002-1.272l-5.487-5.462h12.82a.9.9 0 000-1.8Z'
  });

  // Reddit's own icons (copied from its live icon set): remove, archive outline, rotate, pie-chart.
  Object.assign(nativeStatusPaths, {
    removed:
      'M16.38 16.34A8.967 8.967 0 0019 10c0-4.96-4.04-9-9-9-2.47 0-4.71 1-6.34 2.62 0 0-.01 0-.02.01s0 .01-.01.02a8.967 8.967 0 00-2.62 6.34c0 4.96 4.04 9 9 9 2.47 0 4.71-1 6.34-2.62 0 0 .01 0 .02-.01s0-.01.01-.02ZM17.2 10c0 1.66-.57 3.19-1.52 4.41L5.59 4.32A7.157 7.157 0 0110 2.8c3.97 0 7.2 3.23 7.2 7.2ZM2.8 10c0-1.66.57-3.19 1.52-4.41l10.09 10.09A7.157 7.157 0 0110 17.2c-3.97 0-7.2-3.23-7.2-7.2Z',
    archive:
      'M15.7 1H4.3C2.48 1 1 2.48 1 4.3v2.76c0 .5.4.9.9.9H2v6.74C2 16.52 3.48 18 5.3 18h9.4c1.82 0 3.3-1.48 3.3-3.3V7.96h.1c.5 0 .9-.4.9-.9V4.3C19 2.48 17.52 1 15.7 1Zm1.5 5.16H2.8V4.3c0-.83.67-1.5 1.5-1.5h11.4c.83 0 1.5.67 1.5 1.5v1.86ZM3.8 7.96h12.4v6.74c0 .83-.67 1.5-1.5 1.5H5.3c-.83 0-1.5-.67-1.5-1.5V7.96ZM7 10.07h6v1.8H7z',
    refresh:
      'M18 10.1a.9.9 0 01-1.8 0c0-2.867-2.332-5.2-5.199-5.2H8.074l.564.564a.9.9 0 01-1.274 1.272l-2.1-2.1a.898.898 0 010-1.272l2.1-2.1a.9.9 0 111.273 1.272l-.564.564H11c3.859 0 7 3.14 7 7Zm-5.363 3.164a.9.9 0 10-1.273 1.272l.564.564H9.001a5.205 5.205 0 01-5.199-5.2.9.9 0 00-1.8 0c0 3.86 3.141 7 7 7h2.927l-.564.564a.9.9 0 001.274 1.272l2.1-2.1a.898.898 0 000-1.272l-2.102-2.1Z',
    activity:
      'M10 1c-.5 0-.9.4-.9.9v.17C5.11 2.52 2 5.9 2 10c0 4.41 3.59 8 8 8 4.11 0 7.48-3.11 7.93-7.1h.17c.5 0 .9-.4.9-.9 0-4.96-4.04-9-9-9Zm.9 1.86c3.25.41 5.84 2.99 6.24 6.24H10.9V2.86ZM10 16.2c-3.42 0-6.2-2.78-6.2-6.2 0-3.11 2.31-5.69 5.3-6.12V10c0 .5.4.9.9.9h6.12c-.44 2.99-3.01 5.3-6.12 5.3Z'
  });

  // Reddit's 20x20 action icons (same paths as Reddit's own markup), for archive-only controls.
  env.REDDIT_ICONS = {
    close:
      'm11.273 10 5.363-5.363a.9.9 0 10-1.273-1.273L10 8.727 4.637 3.364a.9.9 0 10-1.273 1.273L8.727 10l-5.363 5.363a.9.9 0 101.274 1.273L10 11.273l5.363 5.363a.897.897 0 001.274 0 .9.9 0 000-1.273L11.275 10h-.002Z',
    'radio-button':
      'M10 2.8c3.97 0 7.2 3.23 7.2 7.2s-3.23 7.2-7.2 7.2-7.2-3.23-7.2-7.2S6.03 2.8 10 2.8ZM10 1a9 9 0 10.001 18.001A9 9 0 0010 1Z',
    'radio-button-fill':
      'M10 2.8c3.97 0 7.2 3.23 7.2 7.2s-3.23 7.2-7.2 7.2-7.2-3.23-7.2-7.2S6.03 2.8 10 2.8ZM10 1a9 9 0 10.001 18.001A9 9 0 0010 1Z M10 14a4 4 0 100-8 4 4 0 000 8Z',
    upvote:
      'M10 19a3.966 3.966 0 01-3.96-3.962V10.98H2.838a1.731 1.731 0 01-1.605-1.073 1.734 1.734 0 01.377-1.895L9.364.254a.925.925 0 011.272 0l7.754 7.759c.498.499.646 1.242.376 1.894-.27.652-.9 1.073-1.605 1.073h-3.202v4.058A3.965 3.965 0 019.999 19H10ZM2.989 9.179H7.84v5.731c0 1.13.81 2.163 1.934 2.278a2.163 2.163 0 002.386-2.15V9.179h4.851L10 2.163 2.989 9.179Z',
    downvote:
      'M10 1a3.966 3.966 0 013.96 3.962V9.02h3.202c.706 0 1.335.42 1.605 1.073.27.652.122 1.396-.377 1.895l-7.754 7.759a.925.925 0 01-1.272 0l-7.754-7.76a1.734 1.734 0 01-.376-1.894c.27-.652.9-1.073 1.605-1.073h3.202V4.962A3.965 3.965 0 0110 1Zm7.01 9.82h-4.85V5.09c0-1.13-.81-2.163-1.934-2.278a2.163 2.163 0 00-2.386 2.15v5.859H2.989l7.01 7.016 7.012-7.016Z',
    comment:
      'M10 1a9 9 0 00-9 9c0 1.947.79 3.58 1.935 4.957L.231 17.661A.784.784 0 00.785 19H10a9 9 0 009-9 9 9 0 00-9-9Zm0 16.2H6.162c-.994.004-1.907.053-3.045.144l-.076-.188a36.981 36.981 0 002.328-2.087l-1.05-1.263C3.297 12.576 2.8 11.331 2.8 10c0-3.97 3.23-7.2 7.2-7.2s7.2 3.23 7.2 7.2-3.23 7.2-7.2 7.2Z',
    share:
      'm12.8 17.524 6.89-6.887a.9.9 0 000-1.273L12.8 2.477a1.64 1.64 0 00-1.782-.349 1.64 1.64 0 00-1.014 1.518v2.593C4.054 6.728 1.192 12.075 1 17.376a1.353 1.353 0 00.862 1.32 1.35 1.35 0 001.531-.364l.334-.381c1.705-1.944 3.323-3.791 6.277-4.103v2.509c0 .667.398 1.262 1.014 1.518a1.638 1.638 0 001.783-.349v-.002Zm-.994-1.548V12h-.9c-3.969 0-6.162 2.1-8.001 4.161.514-4.011 2.823-8.16 8-8.16h.9V4.024L17.784 10l-5.977 5.976Z',
    overflow:
      'M16 11.75a1.75 1.75 0 11.001-3.501A1.75 1.75 0 0116 11.75ZM11.75 10a1.75 1.75 0 10-3.501.001A1.75 1.75 0 0011.75 10Zm-6 0a1.75 1.75 0 10-3.501.001A1.75 1.75 0 005.75 10Z',
    caret:
      'M10 13.7a.897.897 0 01-.636-.264l-4.6-4.6a.9.9 0 111.272-1.273L10 11.526l3.964-3.963a.9.9 0 011.272 1.273l-4.6 4.6A.897.897 0 0110 13.7Z',
    save: 'M13.6 3.8c.882 0 1.6.718 1.6 1.6v11.166l-5.201-2.911L4.8 16.566V5.4a1.6 1.6 0 011.6-1.6h7.2Zm0-1.8H6.4A3.4 3.4 0 003 5.4v12.24c0 .682.56 1.172 1.172 1.172.19 0 .385-.047.57-.151L10 15.717l5.259 2.944a1.167 1.167 0 001.742-1.021V5.4A3.4 3.4 0 0013.6 2Z',
    hide: 'M3.497 3.503a.9.9 0 10-1.273 1.273l.909.909A10.141 10.141 0 00.92 8.472a3.225 3.225 0 000 3.058A10.296 10.296 0 0010 16.973a10.13 10.13 0 003.709-.712l1.457 1.457a.897.897 0 001.274 0 .9.9 0 000-1.273L3.497 3.503ZM10 15.172a8.497 8.497 0 01-7.495-4.494 1.448 1.448 0 010-1.354 8.436 8.436 0 011.9-2.365l2.069 2.068c-.062.271-.105.55-.105.84a3.77 3.77 0 003.767 3.767c.29 0 .569-.043.84-.106l1.31 1.31a8.284 8.284 0 01-2.284.335L10 15.172Zm.476-7.237L8.874 6.333a3.722 3.722 0 011.26-.233 3.77 3.77 0 013.767 3.767c0 .444-.091.864-.233 1.26l-1.603-1.603a1.963 1.963 0 00-1.59-1.589Zm8.605 3.595a10.297 10.297 0 01-2.22 2.792L15.59 13.05a8.512 8.512 0 001.905-2.372 1.448 1.448 0 000-1.354A8.496 8.496 0 007.69 5.15L6.282 3.742A10.249 10.249 0 0110 3.028c3.8 0 7.28 2.087 9.08 5.444a3.225 3.225 0 010 3.058Z',
    // Reddit has no History icon; a clock on its outline ring.
    history:
      'M10 2.8c3.97 0 7.2 3.23 7.2 7.2s-3.23 7.2-7.2 7.2-7.2-3.23-7.2-7.2S6.03 2.8 10 2.8ZM10 1a9 9 0 10.001 18.001A9 9 0 0010 1Zm-.9 4h1.8v4.627l3.036 3.037-1.272 1.272L9.1 10.373V5Z',
    back: 'M17.5 9.1H4.679l5.487-5.462a.898.898 0 00.003-1.272.898.898 0 00-1.272-.003l-7.032 7a.898.898 0 000 1.275l7.03 7a.896.896 0 001.273-.003.898.898 0 00-.002-1.272l-5.487-5.462h12.82a.9.9 0 000-1.8Z'
  };

  env.commentFadeObserver = undefined;

  // Reddit can re-render a result card while it is being clicked (the full-card link changes between mouse down and
  // up), so the click lands on the card itself and nothing opens. A plain click on an empty part of a card that has
  // not navigated by the next task opens the card's own link.
  if (!globalThis.__rtCardClickFallback) {
    globalThis.__rtCardClickFallback = true;
    document.addEventListener('click', (event) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const path = event.composedPath(),
        card = path.find((n) => (n as Element).classList?.contains('rt-native-card')) as
          | HTMLElement
          | undefined;
      if (!card) return;
      // Only what was clicked inside the card counts (the card's own containers are ours too).
      // A click on a blurred NSFW or spoiler area reveals it; that is not a click meant to open the post.
      if (
        path
          .slice(0, path.indexOf(card))
          .some((n) =>
            (n as Element).matches?.(
              'a[href],button,input,textarea,select,label,summary,[role="button"],[role="menuitem"],faceplate-dropdown-menu,shreddit-post-overflow-menu,shreddit-comment-action-row,shreddit-blurred-container,shreddit-spoiler,[blurred],.rt-sensitive'
            )
          )
      )
        return;
      if (String(globalThis.getSelection?.() || '')) return;
      const target = card.querySelector<HTMLAnchorElement>(
        'a.absolute.inset-0[href],a[slot="full-post-link"][href],a[data-testid="post-title"][href],a[slot="title"][href],a[href*="/comments/"]'
      );
      if (!target) return;
      const from = location.href;
      setTimeout(() => {
        if (location.href === from && card.isConnected) target.click();
      }, 0);
    });
  }

  env.tipsCard = null;

  if (!globalThis.__rtSearchTipsKey) {
    globalThis.__rtSearchTipsKey = true;
    document.addEventListener(
      'keydown',
      (event) => {
        if (
          event.key !== '/' ||
          !(event.ctrlKey || event.metaKey) ||
          event.altKey ||
          event.shiftKey ||
          event.repeat
        )
          return;
        if (env.tipsCard) {
          event.preventDefault();
          closeTips(true);
          return;
        }
        const target = tipsTarget(event);
        if (!target) return;
        event.preventDefault();
        event.stopPropagation();
        openTips(target);
      },
      true
    );
  }

  env.generationSeq = 0;

  globalThis.RTPostDiscovery = Object.freeze({
    Discovery,
    pageRoute,
    glyph,
    redditRead,
    archiveCard,
    clipFade,
    navSkeleton,
    PROFILE_REDDIT_SEARCH_CAPABILITIES,
    avatarHint: (name?: string) => avatarHints.get(String(name || '').toLowerCase())?.url || ''
  });

  // Debug handle in the extension's isolated world only (not visible to Reddit's page).
  if (window.top === window && globalThis.chrome?.runtime?.id)
    Object.defineProperty(globalThis, 'RTDiscoveryDebug', { value: new Discovery() });
})();
