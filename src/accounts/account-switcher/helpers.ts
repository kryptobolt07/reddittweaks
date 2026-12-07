import type { AccountIcon, AccountResult, AccountRuntime, AccountTransport } from './types';

export const MENUS = '#user-drawer-content,#hui-user-drawer-bottom-sheet',
  SVG = 'http://www.w3.org/2000/svg';

export const ICONS: Partial<Record<AccountIcon, string>> = {
  checkmark:
    'M7.09 15.84c-.23 0-.46-.09-.64-.26L1.3 10.42a.9.9 0 010-1.27.9.9 0 011.27 0l4.52 4.52L17.5 3.26a.9.9 0 011.27 0 .9.9 0 010 1.27L7.73 15.58c-.18.18-.41.26-.64.26Z',
  add: 'M19 9.1h-8.1V1H9.1v8.1H1v1.8h8.1V19h1.8v-8.1H19V9.1Z',
  swap: 'M6.2 2.4 1.9 6.7l4.3 4.3 1.3-1.3-2.1-2.1H16V5.8H5.4l2.1-2.1-1.3-1.3Zm7.6 6.6-1.3 1.3 2.1 2.1H4v1.8h10.6l-2.1 2.1 1.3 1.3 4.3-4.3L13.8 9Z',
  next: 'M7.4 3.6 6.1 4.9 11.2 10l-5.1 5.1 1.3 1.3 6.4-6.4-6.4-6.4Z',
  back: 'M12.6 3.6 6.2 10l6.4 6.4 1.3-1.3L8.8 10l5.1-5.1-1.3-1.3Z',
  signedOut:
    'M2.3 1.1 1.1 2.3l3.1 3.1C2.8 6.5 1.7 8.1 1 10c1.4 3.8 5 6.5 9 6.5 1.6 0 3.1-.4 4.4-1.1l3.3 3.3 1.2-1.2L2.3 1.1ZM10 14.7c-3 0-5.8-1.9-7.1-4.7.6-1.3 1.5-2.4 2.6-3.2l1.7 1.7a3 3 0 0 0 3.9 3.9l1.6 1.6c-.9.5-1.8.7-2.7.7Zm0-11.2c-1.2 0-2.3.2-3.3.6l1.4 1.4c.6-.2 1.2-.2 1.9-.2 3 0 5.8 1.9 7.1 4.7-.4.9-1 1.7-1.6 2.4l1.3 1.3c.9-1 1.7-2.3 2.2-3.7-1.4-3.8-5-6.5-9-6.5Z'
};

// Switch accounts: a portrait card with a second card stacked behind it (Reddit's web has no such icon; drawn in its
// 20 px outline style). Strokes, not fills.
export const STROKES: Partial<Record<AccountIcon, string[]>> = {
  switchAccount: [
    'M2.8 13.2V4.6c0-1 .8-1.8 1.8-1.8h8.6',
    'M7.6 5.8h7.8c1 0 1.8.8 1.8 1.8v7.8c0 1-.8 1.8-1.8 1.8H7.6c-1 0-1.8-.8-1.8-1.8V7.6c0-1 .8-1.8 1.8-1.8Z',
    'M11.5 8.3a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8Z',
    'M8.4 17.1c.5-1.8 1.6-2.8 3.1-2.8s2.6 1 3.1 2.8'
  ]
};

export const icon = (name: AccountIcon, size = 20) => {
  if (STROKES[name]) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 20 20');
    s.setAttribute('width', String(size));
    s.setAttribute('height', String(size));
    s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '1.7');
    s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    s.dataset.rtIcon = name;
    for (const d of STROKES[name]) {
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('d', d);
      s.append(p);
    }
    return s;
  }
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 20 20');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('fill', 'currentColor');
  s.setAttribute('aria-hidden', 'true');
  s.dataset.rtIcon = name;
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', ICONS[name]!);
  s.append(p);
  return s;
};

export const transportFailure = (error?: string): AccountResult =>
  /extension context invalidated/i.test(error || '') || !globalThis.chrome?.runtime?.id
    ? { ok: false, needsReload: true, error: 'Reload this tab to reconnect the account switcher.' }
    : { ok: false, transient: true, error: 'Couldn’t reach the account switcher.' };

export const send: AccountTransport = (message) =>
  new Promise<AccountResult>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (value: AccountResult) => {
      clearTimeout(timer);
      resolve(value);
    };
    if (message.action === 'list') timer = setTimeout(() => done(transportFailure()), 5000);
    try {
      (chrome.runtime as AccountRuntime).sendMessage({ scope: 'rt-accounts', ...message }, (response) => {
        try {
          const error = chrome.runtime.lastError;
          done(error || !response ? transportFailure(error?.message) : response);
        } catch (error) {
          done(transportFailure((error as Error).message));
        }
      });
    } catch (error) {
      done(transportFailure((error as Error).message));
    }
  });

export const profileName = (row: Element | null | undefined) =>
  /^\/user\/([\w-]{3,20})\/?$/i.exec(row?.querySelector(':scope > a')?.getAttribute('href') || '')?.[1] || '';

export const profileRow = (menu: ParentNode) => {
  for (const link of menu.querySelectorAll('li > a[href^="/user/"]')) {
    if (!link.closest('[data-rt-ui]') && /^\/user\/[\w-]{3,20}\/?$/i.test(link.getAttribute('href')!))
      return link.parentElement as HTMLLIElement | null;
  }
  return null;
};

export const loginRow = (menu: ParentNode) =>
  [...menu.querySelectorAll<HTMLLIElement>('ul li')].find((li) => {
    if (li.closest('[data-rt-ui]')) return false;
    const action = li.querySelector<HTMLElement>(':scope > a, :scope > button');
    return (
      /^\/(?:login|register)(?:[/?#]|$)/i.test(action?.getAttribute('href') || '') ||
      Boolean(
        action?.matches('button') &&
          /^(?:log in|sign in|log in \/ sign up)$/i.test(
            (action.getAttribute('aria-label') || action.textContent!).trim()
          )
      )
    );
  });

// An incomplete app header is distinct from Reddit reporting a signed-out session.
export const signedIn = () => {
  const app = document.querySelector('shreddit-app'),
    status = app?.getAttribute('user-logged-in');
  if (status === 'true') return globalThis.RTRuntime.accountFromApp(app) || null;
  if (status === 'false' || (app && [...document.querySelectorAll(MENUS)].some(loginRow))) return '';
  return null;
};

export const avatarOf = (root: Element | null | undefined) => {
  const portrait = root?.querySelector('[avatar]') || root;
  const image = portrait?.querySelector('img[src],svg image[href]');
  try {
    const url = new URL(
      (image as HTMLImageElement | null | undefined)?.currentSrc ||
        image?.getAttribute('src') ||
        image?.getAttribute('href') ||
        ''
    );
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      /(^|\.)(redditmedia\.com|redditstatic\.com|redd\.it|reddit\.com)$/i.test(url.hostname)
      ? url.href
      : '';
  } catch {
    return '';
  }
};
