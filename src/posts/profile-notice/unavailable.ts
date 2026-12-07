import { env } from './state';

export const unavailableSelector =
  'shreddit-app > div:has(> img[alt="Deleted user"]):has(> h3),shreddit-app > #shreddit-forbidden:has(svg[icon-name="ban-fill"]):has(#shreddit-forbidden-title)';
export const notFoundSelector =
  'shreddit-app[user-logged-in="true"] > #shreddit-forbidden:has(#shreddit-forbidden-not_found):has(svg[icon-name="meme-fill"]):not(:has(svg[icon-name="ban-fill"],img[alt="Deleted user"]))';

export function unavailableState(notice: Element) {
  if (notice.matches('shreddit-app > div:has(> img[alt="Deleted user"]):has(> h3)')) return 'deleted';
  return notice.matches('shreddit-app > #shreddit-forbidden:has(svg[icon-name="ban-fill"])') &&
    /^This account (?:has been (?:banned|suspended)|is suspended)$/i.test(
      notice.querySelector('#shreddit-forbidden-title')?.textContent!.trim()!
    )
    ? 'banned'
    : '';
}

/* Reddit's user hover card links a live account's name and picture to its profile (new tab) but leaves a suspended
   account's as plain text (captured 2026-11-15). Give them the same links, with the live card's classes, so the
   profile (and its archived activity) is one click away. Only cards Reddit marks suspended are changed. */
export const cardSelector = '[data-testid="user-hover-card"]';
export function linkSuspendedCards(doc: Document, records?: MutationRecord[] | Event) {
  const cards = new Set<HTMLElement>();
  if (Array.isArray(records)) {
    for (const record of records) {
      if (!record.addedNodes.length) continue;
      for (const node of record.addedNodes)
        if (node.nodeType === 1) {
          if ((node as HTMLElement).matches(cardSelector)) cards.add(node as HTMLElement);
          else if ((node as Element).firstElementChild)
            for (const card of (node as Element).querySelectorAll<HTMLElement>(cardSelector)) cards.add(card);
        }
    }
  } else for (const card of doc.querySelectorAll<HTMLElement>(cardSelector)) cards.add(card);
  if (!cards.size) return;
  for (const card of cards) {
    if (
      card.dataset.rtProfileLinked ||
      !(card.querySelector('img[src*="suspended-snoo"]') || /\bAccount suspended\b/i.test(card.textContent!))
    )
      continue;
    const label = card.querySelector('span.font-bold.text-18'),
      handle = card.querySelector('span.truncate[dir]')?.textContent!.trim().replace(/^u\//i, '');
    const name = label?.textContent!.trim() || handle || '';
    if (!label || label.closest('a') || !/^[A-Za-z0-9_-]{3,20}$/.test(name)) continue;
    card.dataset.rtProfileLinked = 'true';
    const href = '/user/' + name + '/';
    const link = doc.createElement('a');
    link.setAttribute('rpl', '');
    link.className =
      'inline-flex items-center font-bold text-18 text-neutral-content-strong a no-visited hover:underline cursor-pointer';
    link.href = href;
    link.target = '_blank';
    const plate = doc.createElement('span');
    plate.className = 'inline-flex items-center max-w-full whitespace-nowrap';
    plate.dir = 'auto';
    plate.dataset.testid = 'nameplate';
    const text = doc.createElement('span');
    text.className = 'truncate';
    text.textContent = name;
    plate.append(text);
    link.append(plate);
    label.replaceWith(link);
    const picture = card.querySelector('img[src*="suspended-snoo"]');
    if (picture && !picture.closest('a')) {
      const wrap = doc.createElement('a');
      wrap.setAttribute('rpl', '');
      wrap.className = ' a no-visited hover:underline cursor-pointer';
      wrap.href = href;
      wrap.target = '_blank';
      wrap.setAttribute('aria-label', 'u/' + name + '’s profile');
      picture.replaceWith(wrap);
      wrap.append(picture);
    }
  }
}
export function unavailableNotice(): {
  notice: HTMLElement;
  anchor: Comment;
  state: 'deleted' | 'banned';
} | null {
  for (const [notice, anchor] of env.notices)
    if (anchor.isConnected) {
      const state = notice.querySelector('img[alt="Deleted user"]')
        ? 'deleted'
        : notice.id === 'shreddit-forbidden'
          ? 'banned'
          : '';
      if (state) return { notice, anchor, state };
    }
  return null;
}
export function notFoundNotice(doc = globalThis.document || window.document) {
  const node = doc?.getElementById('shreddit-forbidden');
  return node?.matches(notFoundSelector) ? node : null;
}
