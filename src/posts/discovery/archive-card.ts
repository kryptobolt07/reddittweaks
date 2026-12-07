import { Discovery } from './controller';
import { env } from './env';
import { link, make, startNavigatedPageAtTop } from './dom-helpers';

// One archive item as the same Reddit-native card the profile archive draws, for pages that are not a
// profile (the subreddit archive). Inert actions, archive status badge, no live Reddit lookups.
export function archiveCard(post?, { thread = false, viewType = 'cardView', settings = null } = {}) {
  const d = Object.create(Discovery.prototype);
  d.archived = new Map();
  d.context = { kind: 'archive', username: '' };
  d.recoveredMedia = new env.M.WeakElementMap();
  d.recoveredBodies = new env.M.WeakElementMap();
  if (settings) d.settings = settings;
  const item = {
      ...post,
      source: 'arctic-shift',
      status: post.status || 'available',
      rtThread: thread === true,
      rtViewType: viewType === 'compactView' ? 'compactView' : 'cardView'
    },
    node = make('div', 'rt-native-card');
  node.dataset.rtUi = 'archive-item';
  node.dataset.fullname = item.fullname;
  const native = d.renderArchivedNative(item, node);
  // A snapshot's current Reddit status is unknown: use the archive badge, never a deleted/removed claim.
  const badge = d.indicator({ ...item, status: 'unknown' });
  badge.dataset.rtSource = 'true';
  if (native.matches('shreddit-profile-comment')) {
    const host = native.firstElementChild || native;
    host.classList.add('rt-comment-source-host');
    host.firstElementChild?.classList.add('rt-comment-source-credit');
    host.append(badge);
  } else {
    const right = native.querySelector('[data-rt-credit-right]');
    if (right) right.prepend(badge);
    else (native.querySelector('[slot="credit-bar"]') || native).append(badge);
  }
  // Snapshot cards retain navigation even before native controls hydrate.
  // Stop captured actions before Reddit can vote/save/share against archived values.
  const guard = (event?) => {
    // The archive's own safe controls (reveal, Back, copy-link Share, Download, gallery nav, flair filter) never act on Reddit: let them through.
    if (
      event
        .composedPath()
        .some((n) =>
          n.matches?.(
            '.rt-sensitive:not(.rt-revealed),.rt-sra-back,.rt-sra-share,[data-rt-download],.rt-gallery-nav,.rt-gallery-dot,.rt-archive-flair-pill[data-rt-flair],.preview-img,shreddit-player,shreddit-player-2,video'
          )
        )
    )
      return;
    if (
      (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) ||
      (event.type === 'auxclick' && event.button !== 1)
    )
      return;
    const path = event.composedPath(),
      anchor = path.find((n) => n.matches?.('a[href]'));
    if (anchor) {
      let url;
      try {
        url = new URL(anchor.href, location.href);
      } catch {}
      if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
        if (event.type === 'keydown' && event.key === ' ') return;
        const handled = event.defaultPrevented;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (handled) return;
        // A capture stop inside an upgrading native card can swallow its default
        // link activation. Forward the URL outside that card, retaining new-tab gestures.
        const forward = link('', url.href);
        forward.hidden = true;
        forward.dataset.rtUi = 'archive-navigation-link';
        forward.target =
          event.ctrlKey || event.metaKey || event.shiftKey || event.button === 1
            ? '_blank'
            : anchor.target || '';
        document.body.append(forward);
        try {
          forward.click();
        } finally {
          forward.remove();
        }
        if (
          !forward.target &&
          url.origin === location.origin &&
          !url.hash &&
          !/\/comments\/[a-z0-9]+\/[^/]*\/[a-z0-9]+\/?$/i.test(url.pathname)
        )
          startNavigatedPageAtTop(url);
        return;
      }
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (
      event.type === 'click' &&
      !thread &&
      !path.some((n) => n.matches?.('button,input,textarea,select,video,audio,[role="button"]')) &&
      !String(globalThis.getSelection?.() || '')
    )
      native.querySelector('[slot="title"] a,a[slot="title"]')?.click();
  };
  for (const type of ['click', 'auxclick', 'keydown']) node.addEventListener(type, guard, true);
  native.removeAttribute('inert');
  for (const row of native.querySelectorAll('shreddit-comment-action-row')) {
    row.removeAttribute('inert');
    row.setAttribute('aria-label', 'Archived values; open the thread for current actions');
  }
  return node;
}
