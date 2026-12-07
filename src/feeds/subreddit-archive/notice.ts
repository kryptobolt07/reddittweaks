import type { CommunityKind } from '../subreddit-archive-types';
import { holdAttr, mountedAttr } from './constants';
import type { SubredditArchive } from './controller';
import { make, setParams } from './dom';
import { nameOK } from './routes';

// The community notice text decides: only Reddit's own "is banned" / "is private" wording qualifies.
// Quarantine ("Yes, Continue" gate) and every other state stay untouched.
export function unavailable(modal?: Element | null): CommunityKind {
  if (
    !modal?.matches?.('guard-community-modal[subredditname]') ||
    !nameOK(modal.getAttribute('subredditname'))
  )
    return '';
  return unavailableTitle(modal.querySelector('[slot="title"]')?.textContent);
}
export function unavailableTitle(text?: string | null): CommunityKind {
  const title = (text || '').replace(/\s+/g, ' ').trim();
  if (/\bis banned\.?$/i.test(title)) return 'banned';
  if (/\bis (?:a )?(?:private|premium)(?: community)?\.?$/i.test(title)) return 'private';
  return '';
}
export function hold(modal: HTMLElement) {
  modal.setAttribute(holdAttr, 'true');
  modal.style.setProperty('display', 'none', 'important');
}
// A banned-community notice whose community isn't the current route is stale: Reddit is navigating away (the URL
// changes before the new page replaces it). Keep it hidden instead of flashing it during the load.
export function staleModal(modal?: Element | null) {
  const route = location.pathname.match(/^\/r\/([A-Za-z0-9_]{2,21})(?:\/|$)/)?.[1];
  return !route || route.toLowerCase() !== String(modal?.getAttribute('subredditname') || '').toLowerCase();
}
export function release(modal?: HTMLElement | null) {
  if (!modal || modal.hasAttribute(mountedAttr)) return;
  if (staleModal(modal)) {
    hold(modal);
    return;
  }
  modal.removeAttribute(holdAttr);
  modal.style.removeProperty('display');
  if (!modal.getAttribute('style')) modal.removeAttribute('style');
}

export const noticeMethods = {
  ensureButton(this: SubredditArchive, modal: HTMLElement, kind: CommunityKind) {
    this.syncStyles(true);
    if (modal.querySelector('[data-rt-ui="subreddit-archive-action"]')) return;
    // Same classes as the notice's own secondary button, placed in the same slot as its primary one.
    // Content-sized (no w-100) so it sits on the row of Reddit's own button at the same height.
    const slot = make('div');
    slot.setAttribute('slot', 'primaryButton');
    slot.dataset.rtUi = 'subreddit-archive-action';
    const button = make(
      'button',
      'button-medium px-[calc(var(--rem12)-var(--button-border-width,0px))] button-secondary items-center justify-center button inline-flex'
    );
    button.type = 'button';
    button.setAttribute('rpl', '');
    const outer = make('span', 'flex items-center justify-center');
    outer.append(make('span', 'flex items-center gap-xs', 'Browse archived posts'));
    button.append(outer);
    button.addEventListener('click', (event) => {
      event.preventDefault();
      setParams({ rt_view: 'archive' });
      this.scan();
    });
    slot.append(button);
    modal.append(slot);
  }
};
