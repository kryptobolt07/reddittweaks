import { MENUS, avatarOf, profileName, profileRow, signedIn } from './helpers';
import type { Switcher } from './switcher';
import type { AccountContext, AccountIdentity, AccountListResult } from './types';

/** Session reporting, identity lookup, saved-account list caching, and worker swap/sign-out actions. */
export const sessionMethods = {
  // Every signed-in page refreshes a saved account's session (rotating tokens) and settles a pending switch; an
  // account not saved yet is saved now, so switching works straight away. Reddit's app element (and its signed-in
  // attributes) can arrive after this script on slower phones: until it has reported, each scan tries again, and a
  // change of account or sign-in state reports again.
  remember(this: Switcher) {
    const owner = signedIn();
    if (owner === null || this.remembering) return this.remembering || Promise.resolve(false);
    // Whose chats Reddit's cache holds (chat-ownership.js): known from the first page on, so the first switch clears it.
    if (owner)
      try {
        if (!localStorage.getItem('rt-chat-cache-owner')) localStorage.setItem('rt-chat-cache-owner', owner);
      } catch {}
    this.remembering = this.send({ action: 'remember', owner })
      .then(async (result) => {
        if (!result?.ok || this.dead || signedIn() !== owner) return false;
        if (result.save) {
          this.awaitingIdentity = owner;
          if ((await this.saveNew(owner))?.ok) this.awaitingIdentity = '';
        } else this.awaitingIdentity = '';
        this.remembered = true;
        this.reported = owner;
        this.reconnected = false;
        return true;
      })
      .finally(() => {
        this.remembering = null;
        if (!this.dead && signedIn() !== owner) this.schedule();
      });
    return this.remembering;
  },
  nativeAccount(this: Switcher, owner: string) {
    if (!owner || signedIn() !== owner) return null;
    for (const menu of document.querySelectorAll(MENUS)) {
      const row = profileRow(menu),
        username = profileName(row);
      if (username) return { username, avatar: avatarOf(row) };
    }
    const native = globalThis.RTNativeRemoval?.identity(document);
    return native?.owner === owner ? { username: native.username, avatar: '' } : null;
  },
  async readAccount(this: Switcher, owner: string): Promise<AccountIdentity | undefined> {
    const fetchers = [globalThis.content?.fetch?.bind(globalThis.content), globalThis.fetch].filter(
      (fn, i, a): fn is typeof fetch => typeof fn === 'function' && a.indexOf(fn) === i
    );
    if (!fetchers.length) return;
    const options: RequestInit = { credentials: 'include', cache: 'no-store', redirect: 'error' };
    const get = async (url: string, headers: HeadersInit) => {
      for (const fn of fetchers) {
        try {
          const r = await fn(url, { ...options, headers });
          if (r?.ok) return r;
        } catch {}
      }
      return null;
    };
    // This account-specific partial is already provided by Reddit's own drawer. Its query is opaque (and may be absent on mobile).
    const partial =
      document
        .querySelector('#expand-user-drawer-button')
        ?.closest('rpl-dropdown,hui-user-drawer')
        ?.querySelector('faceplate-partial[src*="/user-drawer-menu"]') ||
      document.querySelector(
        '#user-drawer-content faceplate-partial[src],#hui-user-drawer-bottom-sheet faceplate-partial[src]'
      );
    if (partial)
      try {
        const url = new URL(partial.getAttribute('src')!, location.origin);
        if (
          url.origin === location.origin &&
          /^\/svc\/shreddit\/partial\/[\w-]+\/user-drawer-menu\/?$/.test(url.pathname)
        ) {
          const response = await get(url.href, { Accept: 'text/vnd.reddit.partial+html' });
          if (response) {
            const row = profileRow(globalThis.RTRuntime.parseHtml(await response.text())),
              username = profileName(row);
            if (username && signedIn() === owner) return { username, avatar: avatarOf(row) };
          }
        }
      } catch {}
    // Where Reddit redirects /user/me/ (S01): the signed-in profile. Shreddit's Identity operation does not return the
    // username (measured 2026-12-06), and /api/me.json is retired. The page must still show the same account afterwards.
    for (const fn of fetchers)
      try {
        const response = await fn(new URL('/user/me/', location.origin).href, {
          credentials: 'include',
          cache: 'no-store',
          redirect: 'follow',
          headers: { Accept: 'text/html' }
        });
        try {
          response?.body?.cancel?.()?.catch?.(() => {});
        } catch {}
        if (!response?.ok) continue;
        const url = new URL(response.url);
        const name = /^\/user\/([\w-]{3,20})\/?$/.exec(url.pathname)?.[1];
        if (url.origin !== location.origin || !name || /^me$/i.test(name) || signedIn() !== owner) return;
        return { username: name, avatar: '' };
      } catch {}
  },
  async saveNew(
    this: Switcher,
    owner: string,
    account: AccountIdentity | null | undefined = this.nativeAccount(owner)
  ) {
    account ||= await this.readAccount(owner);
    if (!account || this.dead || signedIn() !== owner) return;
    this.captureAttempted = { owner, username: account.username, at: Date.now() };
    const avatar = avatarOf(document.getElementById('expand-user-drawer-button')) || account.avatar;
    return this.send({ action: 'save-current', owner, username: account.username, avatar });
  },
  async load(
    this: Switcher,
    menu: Element,
    { owner, username, avatar }: AccountContext,
    { saveMissing = false } = {}
  ) {
    let pending = this.lists.get(menu);
    if (!pending || pending.owner !== owner || (pending.at !== null && Date.now() - pending.at > 5000)) {
      pending = { owner, at: null };
      pending.job = (async () => {
        let result = (await this.send({ action: 'list', owner })) as AccountListResult;
        if (result?.transient && !this.dead && signedIn() === owner) {
          await new Promise((resolve) => setTimeout(resolve, 200));
          if (!this.dead && signedIn() === owner)
            result = (await this.send({ action: 'list', owner })) as AccountListResult;
        }
        if (this.lists.get(menu) === pending) {
          if (result?.ok) pending.at = Date.now();
          else this.lists.delete(menu);
          if (!this.dead && signedIn() === owner) this.updateCaption(menu, owner, result);
        }
        return result;
      })();
      this.lists.set(menu, pending);
    }
    const result = await pending.job!;
    // In a reattached document only an explicit open can save a missing account.
    if (
      !saveMissing ||
      this.dead ||
      !menu.isConnected ||
      !owner ||
      signedIn() !== owner ||
      !username ||
      !result?.ok ||
      result.signedOut ||
      result.accounts.some((a) => a.owner === owner)
    )
      return result;
    pending.saving ||= this.send({ action: 'save-current', owner, username, avatar }).then((saved) => {
      if (!saved?.ok) {
        pending.saving = null;
        return result;
      }
      this.awaitingIdentity = '';
      const updated = { ...result, ...saved };
      if (this.lists.get(menu) === pending) {
        pending.job = Promise.resolve(updated);
        this.updateCaption(menu, owner, updated);
      }
      return updated;
    });
    return pending.saving;
  },
  updateCaption(this: Switcher, menu: Element, owner: string, result: AccountListResult) {
    const entry = menu.querySelector<HTMLElement>('[data-rt-ui="accounts"]'),
      caption = entry?.querySelector<HTMLElement>('.text-caption-1');
    if (!caption || entry!.dataset.owner !== owner) return;
    const others = result?.ok ? result.accounts.filter((a) => a.owner !== owner).length : 0;
    const text = result?.ok
      ? result.anonymous
        ? 'Browsing anonymously'
        : !owner || result.signedOut
          ? 'Signed out here'
          : others
            ? others + (others === 1 ? ' other account' : ' other accounts')
            : 'Add another account'
      : result?.error || '';
    if (caption.textContent !== text) caption.textContent = text;
    if (caption.hidden === Boolean(text)) caption.hidden = !text;
  },
  switchTo(this: Switcher, target: string, from: string) {
    return this.send({ action: 'switch', owner: target, from });
  },
  add(this: Switcher, me: AccountContext) {
    return this.send({ action: 'add', owner: me.owner, username: me.username, avatar: me.avatar });
  },
  anonymousMode(this: Switcher, me: AccountContext) {
    return this.send({ action: 'anonymous', from: me.owner, username: me.username, avatar: me.avatar });
  }
};
