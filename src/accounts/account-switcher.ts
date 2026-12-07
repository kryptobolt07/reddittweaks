/* Account switcher in Reddit's own account menu (docs/account-switcher-spec.md). The desktop dropdown
   (#user-drawer-content) and the phone bottom sheet (#hui-user-drawer-bottom-sheet) share one structure: ul sections
   whose first row is View Profile (faceplate-tracker > li > a[href="/user/<you>/"]), measured live 2026-11-17; signed
   out, the first row is Log In. One "Switch accounts" row goes right after that first row, built by cloning it.
   Selecting it shows, in the same menu, a panel: Back, saved accounts, Anonymous browsing and Add account (phones: an Accounts sheet instead).
   Session cookies stay in the worker; this script only sees names, avatars and states. */
import { watchDocumentChildren } from '../core/document-observer';

interface AccountIdentity {
  username: string;
  avatar: string;
}

interface AccountContext extends AccountIdentity {
  owner: string;
}

interface SavedAccount extends AccountContext {
  expired?: boolean;
  private?: boolean;
}

type AccountRequest =
  | { action: 'remember' | 'list'; owner: string }
  | ({ action: 'save-current' | 'add' } & AccountContext)
  | { action: 'update-avatar'; owner: string; avatar: string }
  | { action: 'switch'; owner: string; from: string }
  | ({ action: 'anonymous'; from: string } & AccountIdentity);

interface AccountResult {
  ok: boolean;
  error?: string;
  expired?: boolean;
  transient?: boolean;
  needsReload?: boolean;
  stay?: boolean;
  save?: boolean;
}

type AccountListResult =
  | (AccountResult & { ok: false })
  | (AccountResult & {
      ok: true;
      accounts: SavedAccount[];
      signedOut?: boolean;
      anonymous?: boolean;
    });

type AccountTransport = (request: AccountRequest) => Promise<AccountResult>;
type AccountMessageListener = (response?: AccountResult) => void;
type AccountRuntime = RTExtensionAPI['runtime'] & {
  sendMessage(message: AccountRequest & { scope: 'rt-accounts' }, callback: AccountMessageListener): void;
};

interface SwitcherOptions {
  send?: AccountTransport;
  reconnected?: boolean;
}

interface PendingList {
  owner: string;
  at: number | null;
  job?: Promise<AccountListResult>;
  saving?: Promise<AccountListResult> | null;
}

interface PanelState {
  checking?: boolean;
  emptyUntil?: number;
  source?: HTMLElement;
  me?: AccountContext;
  open?: boolean;
  node?: HTMLUListElement | null;
  hidden?: [HTMLElement, string][] | null;
}

type AccountIcon = 'checkmark' | 'add' | 'swap' | 'next' | 'back' | 'signedOut' | 'logout' | 'switchAccount';

interface RowOptions {
  label: string;
  caption: string;
  avatar?: string;
  keepAvatar?: boolean;
  check?: boolean;
  lead?: AccountIcon | '';
  tail?: AccountIcon | '';
  disabled?: boolean;
  owner?: string;
  confirm?: boolean;
  run?: (() => Promise<AccountResult>) | null;
}

interface ReportMessage {
  scope?: string;
  action?: string;
}

declare global {
  var RTAccountSwitcher:
    | Readonly<{
        Switcher: new (options?: SwitcherOptions) => { destroy(): void; ready: Promise<void> };
        profileRow(menu: ParentNode): HTMLElement | null;
      }>
    | undefined;
  var __rtAccountSwitcherReconnect: boolean | undefined;
  var __rtAccountSwitcherTest: boolean | undefined;
  var content: Pick<Window, 'fetch'> | undefined;
}

(() => {
  'use strict';
  if (globalThis.RTAccountSwitcher || window.top !== window) return;
  const MENUS = '#user-drawer-content,#hui-user-drawer-bottom-sheet',
    SVG = 'http://www.w3.org/2000/svg';
  const ICONS: Partial<Record<AccountIcon, string>> = {
    checkmark:
      'M7.09 15.84c-.23 0-.46-.09-.64-.26L1.3 10.42a.9.9 0 010-1.27.9.9 0 011.27 0l4.52 4.52L17.5 3.26a.9.9 0 011.27 0 .9.9 0 010 1.27L7.73 15.58c-.18.18-.41.26-.64.26Z',
    add: 'M19 9.1h-8.1V1H9.1v8.1H1v1.8h8.1V19h1.8v-8.1H19V9.1Z',
    swap: 'M6.2 2.4 1.9 6.7l4.3 4.3 1.3-1.3-2.1-2.1H16V5.8H5.4l2.1-2.1-1.3-1.3Zm7.6 6.6-1.3 1.3 2.1 2.1H4v1.8h10.6l-2.1 2.1 1.3 1.3 4.3-4.3L13.8 9Z',
    next: 'M7.4 3.6 6.1 4.9 11.2 10l-5.1 5.1 1.3 1.3 6.4-6.4-6.4-6.4Z',
    back: 'M12.6 3.6 6.2 10l6.4 6.4 1.3-1.3L8.8 10l5.1-5.1-1.3-1.3Z',
    signedOut:
      'M2.3 1.1 1.1 2.3l3.1 3.1C2.8 6.5 1.7 8.1 1 10c1.4 3.8 5 6.5 9 6.5 1.6 0 3.1-.4 4.4-1.1l3.3 3.3 1.2-1.2L2.3 1.1ZM10 14.7c-3 0-5.8-1.9-7.1-4.7.6-1.3 1.5-2.4 2.6-3.2l1.7 1.7a3 3 0 0 0 3.9 3.9l1.6 1.6c-.9.5-1.8.7-2.7.7Zm0-11.2c-1.2 0-2.3.2-3.3.6l1.4 1.4c.6-.2 1.2-.2 1.9-.2 3 0 5.8 1.9 7.1 4.7-.4.9-1 1.7-1.6 2.4l1.3 1.3c.9-1 1.7-2.3 2.2-3.7-1.4-3.8-5-6.5-9-6.5Z'
  };
  // Reddit's Log Out icon (icon-name="logout", captured from its account menu 2026-11-18).
  ICONS.logout =
    'M13.701 1H6.298a3.299 3.299 0 00-3.299 3.299v8.402A3.299 3.299 0 006.298 16h.701v.858a2.26 2.26 0 002.255 2.259c.293 0 .594-.058.889-.184l5.487-2.347a2.257 2.257 0 001.369-2.075V4.299A3.298 3.298 0 0013.701 1ZM7 6.767V14.2h-.701A1.5 1.5 0 014.8 12.701V4.299A1.5 1.5 0 016.299 2.8h6.494L8.37 4.692A2.257 2.257 0 007 6.767Zm8.2 7.744a.457.457 0 01-.277.42l-5.487 2.347a.461.461 0 01-.181.039.46.46 0 01-.455-.459V6.767c0-.183.109-.348.277-.42L14.564 4a.461.461 0 01.181-.039.46.46 0 01.455.459v10.091ZM10.3 9.7h1.8v2.585h-1.8V9.7Z';
  // Switch accounts: a portrait card with a second card stacked behind it (Reddit's web has no such icon; drawn in its
  // 20 px outline style). Strokes, not fills.
  const STROKES: Partial<Record<AccountIcon, string[]>> = {
    switchAccount: [
      'M2.8 13.2V4.6c0-1 .8-1.8 1.8-1.8h8.6',
      'M7.6 5.8h7.8c1 0 1.8.8 1.8 1.8v7.8c0 1-.8 1.8-1.8 1.8H7.6c-1 0-1.8-.8-1.8-1.8V7.6c0-1 .8-1.8 1.8-1.8Z',
      'M11.5 8.3a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8Z',
      'M8.4 17.1c.5-1.8 1.6-2.8 3.1-2.8s2.6 1 3.1 2.8'
    ]
  };

  const icon = (name: AccountIcon, size = 20) => {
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
  const transportFailure = (error?: string): AccountResult =>
    /extension context invalidated/i.test(error || '') || !globalThis.chrome?.runtime?.id
      ? { ok: false, needsReload: true, error: 'Reload this tab to reconnect the account switcher.' }
      : { ok: false, transient: true, error: 'Couldn’t reach the account switcher.' };
  const send: AccountTransport = (message) =>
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
  const profileName = (row: Element | null | undefined) =>
    /^\/user\/([\w-]{3,20})\/?$/i.exec(row?.querySelector(':scope > a')?.getAttribute('href') || '')?.[1] ||
    '';
  const profileRow = (menu: ParentNode) => {
    for (const link of menu.querySelectorAll('li > a[href^="/user/"]')) {
      if (!link.closest('[data-rt-ui]') && /^\/user\/[\w-]{3,20}\/?$/i.test(link.getAttribute('href')!))
        return link.parentElement as HTMLLIElement | null;
    }
    return null;
  };
  const loginRow = (menu: ParentNode) =>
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
  const signedIn = () => {
    const app = document.querySelector('shreddit-app'),
      status = app?.getAttribute('user-logged-in');
    if (status === 'true') return globalThis.RTRuntime.accountFromApp(app) || null;
    if (status === 'false' || (app && [...document.querySelectorAll(MENUS)].some(loginRow))) return '';
    return null;
  };
  const avatarOf = (root: Element | null | undefined) => {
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

  class Switcher {
    declare send: AccountTransport;
    declare lists: WeakMap<Element, PendingList>;
    declare panels: WeakMap<Element, PanelState>;
    declare queued: boolean;
    declare dead: boolean;
    declare reconnected: boolean;
    declare stopWatching: () => void;
    declare openMenu?: Element | null;
    declare onPress: (event: PointerEvent) => void;
    declare onKey: (event: KeyboardEvent) => void;
    declare remembered?: boolean;
    declare reported?: string | null;
    declare ready: Promise<void>;
    declare remembering?: Promise<boolean> | null;
    declare awaitingIdentity?: string;
    declare captureAttempted?: { owner: string; username: string; at: number };
    declare reportedAvatar?: { owner: string; avatar: string };
    declare accountSheet?: RTFeedSheetHandle;

    constructor({ send: transport = send, reconnected = false }: SwitcherOptions = {}) {
      this.send = transport;
      this.lists = new WeakMap();
      this.panels = new WeakMap();
      this.queued = false;
      this.dead = false;
      this.reconnected = reconnected;
      this.stopWatching = watchDocumentChildren(
        (records) => {
          if (this.openMenu && !this.openMenu.isConnected) this.closePanel(this.openMenu);
          const header = MENUS + ',#expand-user-drawer-button';
          const selector = header + ',shreddit-app';
          for (const record of records) {
            if (record.type === 'attributes' && (record.target as Element).localName === 'shreddit-app') {
              this.schedule();
              return;
            }
            if (
              (record.target as Element).closest?.(header) &&
              !(record.target as Element).closest('[data-rt-ui]') &&
              [...record.addedNodes, ...record.removedNodes].some(
                (node) => !(node as Element).matches?.('[data-rt-ui]')
              )
            ) {
              this.schedule();
              return;
            }
            if ((record.target as Element).closest?.('main,shreddit-feed,shreddit-comment-tree')) continue;
            if (
              [...record.addedNodes].some(
                (node) =>
                  (node as Element).matches?.(selector) ||
                  ((node as Element).firstElementChild && (node as Element).querySelector(selector))
              )
            ) {
              this.schedule();
              return;
            }
          }
        },
        ['user-logged-in', 'logged-in-user-id']
      );
      // Opening Reddit's menu again always starts from its own view.
      this.onPress = (event) => {
        if (this.openMenu && (event.target as Element | null)?.closest?.('#expand-user-drawer-button'))
          this.closePanel(this.openMenu);
      };
      this.onKey = (event) => {
        if (event.key !== 'Escape' || !this.openMenu) return;
        event.preventDefault();
        event.stopPropagation();
        this.closePanel(this.openMenu, true);
      };
      document.addEventListener('pointerdown', this.onPress, true);
      document.addEventListener('keydown', this.onKey, true);
      if (reconnected) {
        // Already-open documents may show stale identity markup. Only a new
        // document, a changed identity or a requested report should save it.
        this.remembered = true;
        this.reported = signedIn();
        this.scan();
        this.ready = Promise.resolve();
      } else this.ready = this.remember().then(() => this.scan());
    }
    // Every signed-in page refreshes a saved account's session (rotating tokens) and settles a pending switch; an
    // account not saved yet is saved now, so switching works straight away. Reddit's app element (and its signed-in
    // attributes) can arrive after this script on slower phones: until it has reported, each scan tries again, and a
    // change of account or sign-in state reports again.
    remember() {
      const owner = signedIn();
      if (owner === null || this.remembering) return this.remembering || Promise.resolve(false);
      // Whose chats Reddit's cache holds (chat-ownership.js): known from the first page on, so the first switch clears it.
      if (owner)
        try {
          if (!localStorage.getItem('rt-chat-cache-owner'))
            localStorage.setItem('rt-chat-cache-owner', owner);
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
    }
    nativeAccount(owner: string) {
      if (!owner || signedIn() !== owner) return null;
      for (const menu of document.querySelectorAll(MENUS)) {
        const row = profileRow(menu),
          username = profileName(row);
        if (username) return { username, avatar: avatarOf(row) };
      }
      const native = globalThis.RTNativeRemoval?.identity(document);
      return native?.owner === owner ? { username: native.username, avatar: '' } : null;
    }
    async readAccount(owner: string): Promise<AccountIdentity | undefined> {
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
    }
    async saveNew(owner: string, account: AccountIdentity | null | undefined = this.nativeAccount(owner)) {
      account ||= await this.readAccount(owner);
      if (!account || this.dead || signedIn() !== owner) return;
      this.captureAttempted = { owner, username: account.username, at: Date.now() };
      const avatar = avatarOf(document.getElementById('expand-user-drawer-button')) || account.avatar;
      return this.send({ action: 'save-current', owner, username: account.username, avatar });
    }
    schedule() {
      if (this.queued || this.dead) return;
      this.queued = true;
      queueMicrotask(() => {
        this.queued = false;
        if (!this.dead) this.scan();
      });
    }
    scan() {
      const owner = signedIn(),
        menus = [...document.querySelectorAll(MENUS)];
      if (!this.remembering && owner !== null && (!this.remembered || this.reported !== owner))
        this.remember().then((reported) => {
          if (reported && !this.dead) this.schedule();
        });
      if (!this.remembering && owner && this.awaitingIdentity === owner) {
        const account = this.nativeAccount(owner);
        const stale =
          !this.captureAttempted ||
          this.captureAttempted.owner !== owner ||
          this.captureAttempted.username !== account?.username ||
          Date.now() - (this.captureAttempted.at || 0) > 3000;
        if (account && stale)
          this.saveNew(owner, account).then((result) => {
            if (result?.ok) {
              this.awaitingIdentity = '';
              this.lists = new WeakMap();
              this.schedule();
            }
          });
      }
      if (owner && this.remembered && !this.reconnected) {
        const avatar =
          avatarOf(document.getElementById('expand-user-drawer-button')) ||
          menus.map((menu) => avatarOf(profileRow(menu))).find(Boolean);
        if (avatar && (this.reportedAvatar?.owner !== owner || this.reportedAvatar.avatar !== avatar)) {
          this.reportedAvatar = { owner, avatar };
          this.send({ action: 'update-avatar', owner, avatar });
        }
      }
      for (const menu of menus) {
        const row = owner ? profileRow(menu) : owner === '' ? loginRow(menu) : null,
          entry = menu.querySelector<HTMLElement>('[data-rt-ui="accounts"]');
        if (!row) {
          entry?.remove();
          this.closePanel(menu);
          continue;
        }
        const anchor = row.parentElement?.matches('faceplate-tracker') ? row.parentElement : row;
        const panel = this.panels.get(menu);
        if (panel?.open && !panel.node!.isConnected) this.openPanel(menu);
        if (entry && entry.previousElementSibling === anchor && entry.dataset.owner === owner) continue;
        entry?.remove();
        // Signed out, the row appears only when something is saved: decide first, so it is never added and removed again.
        if (!owner) {
          const state = this.panels.get(menu) || {};
          if (state.checking || state.emptyUntil! > Date.now()) continue;
          state.checking = true;
          this.panels.set(menu, state);
          this.load(menu, this.context(row, owner!)).then((result) => {
            state.checking = false;
            if (this.dead || !row.isConnected || signedIn() !== owner) return;
            if (!(result?.ok && result.accounts.length)) {
              state.emptyUntil = Date.now() + 5000;
              return;
            }
            if (!menu.querySelector<HTMLElement>('[data-rt-ui="accounts"]'))
              this.render(menu, anchor, row, owner!);
          });
          continue;
        }
        this.render(menu, anchor, row, owner!);
      }
    }
    context(row: HTMLElement, owner: string): AccountContext {
      return { owner, username: owner ? profileName(row) : '', avatar: owner ? avatarOf(row) : '' };
    }
    async load(menu: Element, { owner, username, avatar }: AccountContext, { saveMissing = false } = {}) {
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
    }
    updateCaption(menu: Element, owner: string, result: AccountListResult) {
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
    }
    retryAction(result: AccountResult, retry: () => void | Promise<void>): RowOptions {
      if (result?.needsReload)
        return {
          label: 'Reload this tab',
          caption: 'Reconnect the account switcher',
          run: async () => {
            location.reload();
            return { ok: true };
          }
        };
      return {
        label: 'Try again',
        caption: result?.error || 'Couldn’t load accounts.',
        run: async () => {
          await retry();
          return { ok: true };
        }
      };
    }
    // The single entry row in Reddit's menu.
    render(menu: Element, anchor: Element, row: HTMLElement, owner: string) {
      const me = this.context(row, owner!);
      const entry = this.row(row, {
        label: 'Switch accounts',
        caption: '',
        lead: 'switchAccount',
        tail: 'next',
        run: async () => {
          if (this.phone() && globalThis.RTFeedSheet) await this.openSheet(menu, entry);
          else this.openPanel(menu);
          return { ok: true, stay: true };
        }
      });
      entry.dataset.rtUi = 'accounts';
      entry.dataset.owner = owner;
      entry
        .querySelector(':scope > a')
        ?.setAttribute('aria-haspopup', this.phone() && globalThis.RTFeedSheet ? 'dialog' : 'menu');
      const wrap = anchor.matches('faceplate-tracker')
        ? (() => {
            const w = document.createElement('div');
            w.className = 'contents';
            w.setAttribute('role', 'presentation');
            return w;
          })()
        : null;
      if (wrap) {
        wrap.dataset.rtUi = 'accounts';
        wrap.dataset.owner = owner;
        delete entry.dataset.rtUi;
        wrap.append(entry);
        anchor.after(wrap);
      } else anchor.after(entry);
      this.panels.set(menu, {
        ...(this.panels.get(menu) || {}),
        source: row,
        me,
        open: this.panels.get(menu)?.open || false
      });
      this.load(menu, me, { saveMissing: !this.reconnected }).then((result) => {
        if (!this.dead && entry.isConnected && signedIn() === owner) this.updateCaption(menu, owner, result);
      });
    }
    // The panel replaces the menu's sections in place; Reddit's nodes are hidden, never removed.
    openPanel(menu: Element) {
      const state = this.panels.get(menu);
      if (!state?.source) return;
      const list = state.source.closest('ul'),
        container = list?.parentElement;
      if (!container) return;
      this.closePanel(menu);
      const panel = document.createElement('ul');
      panel.className = list.className;
      panel.dataset.rtUi = 'accounts-panel';
      panel.setAttribute('role', 'menu');
      panel.setAttribute('aria-label', 'Switch accounts');
      const hidden: [HTMLElement, string][] = [];
      for (const child of container.children as HTMLCollectionOf<HTMLElement>) {
        if (child === panel || child.dataset?.rtUi === 'accounts-panel') continue;
        hidden.push([child, child.style.display]);
        child.style.display = 'none';
      }
      state.hidden = hidden;
      state.node = panel;
      state.open = true;
      this.openMenu = menu;
      container.append(panel);
      // A compact header: round Back (Reddit's arrow) and the panel's title, rather than repeating the row we came from.
      const me = state.me!,
        back = document.createElement('li');
      back.className = 'rt-accounts-head list-none';
      back.setAttribute('role', 'presentation');
      back.dataset.rtUi = 'account-back';
      const backButton = document.createElement('button');
      backButton.type = 'button';
      backButton.className = 'rt-accounts-back';
      backButton.setAttribute('aria-label', 'Back to menu');
      backButton.title = 'Back';
      backButton.append(globalThis.RTFeedFilters?.svgIcon?.('arrow-back', 20) || icon('back'));
      const heading = document.createElement('span');
      heading.className = 'rt-accounts-title';
      heading.textContent = 'Accounts';
      back.append(backButton, heading);
      backButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.closePanel(menu, true);
      });
      for (const type of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'mouseup'])
        backButton.addEventListener(type, (event) => event.stopPropagation());
      panel.append(back);
      this.load(menu, me, { saveMissing: true }).then((result) => {
        if (!panel.isConnected || this.dead || signedIn() !== me.owner) return;
        const rows = [],
          rule = () => {
            const li = document.createElement('li');
            li.setAttribute('role', 'separator');
            li.className = 'list-none';
            const hr = document.createElement('hr');
            hr.className = 'h-px w-100 bg-neutral-border-weak border-0 my-xs';
            li.append(hr);
            return li;
          };
        if (!result?.ok) {
          panel.append(
            this.row(
              state.source!,
              this.retryAction(result, () => this.openPanel(menu))
            )
          );
          return;
        }
        const signedOut = !me.owner || result.signedOut === true || result.anonymous === true;
        for (const account of result.accounts) {
          const current = !signedOut && account.owner === me.owner;
          rows.push(
            this.row(state.source!, {
              label: 'u/' + account.username,
              caption: current
                ? 'Signed in'
                : account.expired
                  ? 'Sign in again'
                  : account.private
                    ? 'This private window'
                    : 'Switch to this account',
              avatar: account.avatar,
              keepAvatar: current && Boolean(me.owner),
              check: current,
              owner: account.owner,
              confirm: account.expired && !current && !signedOut,
              run: current
                ? null
                : account.expired
                  ? () => this.add(me)
                  : () => this.switchTo(account.owner, me.owner)
            })
          );
        }
        rows.push(rule());
        rows.push(
          this.row(state.source!, {
            label: 'Anonymous browsing',
            caption: signedOut ? 'Signed out here' : 'Use Reddit without an account',
            lead: 'signedOut',
            check: signedOut,
            confirm: !signedOut,
            run: signedOut ? null : () => this.anonymousMode(me)
          })
        );
        rows.push(
          this.row(state.source!, {
            label: 'Add account',
            caption: signedOut ? 'Sign in to Reddit' : 'Sign in to another account',
            lead: 'add',
            confirm: !signedOut,
            run: () => this.add(me)
          })
        );
        panel.append(...rows);
        panel
          .querySelector<HTMLElement>(
            '[data-owner] a[tabindex="0"],[data-rt-ui="account-row"] a[tabindex="0"]'
          )
          ?.focus?.({ preventScroll: true });
      });
      backButton.focus?.({ preventScroll: true });
    }
    phone() {
      return Boolean(globalThis.matchMedia?.('(max-width: 767.98px)')?.matches);
    }
    // Phones: an Accounts sheet shaped like Reddit's app (accounts, Anonymous browsing, Add account) over Reddit's own
    // menu sheet, instead of swapping that sheet's content in place.
    async openSheet(menu: Element, entry: HTMLElement) {
      const state = this.panels.get(menu);
      if (!state?.source) return;
      const me = state.me!,
        drawer = menu.closest('rpl-bottom-sheet'),
        result = await this.load(menu, me, { saveMissing: true });
      if (
        this.dead ||
        !entry.isConnected ||
        signedIn() !== me.owner ||
        (drawer && !drawer.hasAttribute('open'))
      )
        return;
      const ownAvatar = () => {
        const node = state.source!.querySelector('[avatar]');
        return node ? node.cloneNode(true) : null;
      };
      const circle = (name: AccountIcon, plain = false) => {
        const wrap = document.createElement('span');
        wrap.className = 'rt-account-glyph' + (plain ? ' rt-plain' : '');
        wrap.append(icon(name));
        return wrap;
      };
      this.accountSheet = globalThis.RTFeedSheet!.open({
        title: 'Accounts',
        modal: true,
        returnFocus: entry.querySelector(':scope > a') || entry,
        build: (_body, ui) => {
          if (!result?.ok) {
            const action = this.retryAction(result, () => this.openSheet(menu, entry));
            ui.row({ label: action.label, subtitle: action.caption, onSelect: action.run, keepOpen: true });
            return;
          }
          const signedOut = !me.owner || result.signedOut === true || result.anonymous === true;
          for (const account of result.accounts) {
            const current = !signedOut && account.owner === me.owner;
            ui.row({
              label: 'u/' + account.username,
              subtitle: current
                ? 'Signed in'
                : account.expired
                  ? 'Sign in again'
                  : account.private
                    ? 'This private window'
                    : '',
              avatar:
                current && me.owner
                  ? account.avatar || ownAvatar() || circle('switchAccount')
                  : account.avatar || circle('switchAccount'),
              selected: current,
              confirm: account.expired && !current && !signedOut,
              busy: account.expired ? 'Opening Reddit sign-in…' : 'Switching…',
              onSelect: current
                ? () => ({ ok: true, stay: true })
                : account.expired
                  ? () => this.add(me)
                  : () => this.switchTo(account.owner, me.owner),
              keepOpen: current,
              action: current
                ? {
                    icon: icon('logout'),
                    label: 'Sign out of u/' + account.username + ' here',
                    confirm: true,
                    busy: 'Signing out here…',
                    onSelect: () => this.anonymousMode(me)
                  }
                : null
            });
          }
          ui.divider();
          ui.row({
            label: 'Anonymous browsing',
            subtitle: signedOut ? 'Signed out here' : '',
            avatar: circle('signedOut'),
            selected: signedOut,
            confirm: !signedOut,
            busy: 'Signing out here…',
            keepOpen: signedOut,
            onSelect: signedOut ? () => ({ ok: true, stay: true }) : () => this.anonymousMode(me)
          });
          ui.row({
            label: 'Add account',
            avatar: circle('add', true),
            confirm: !signedOut,
            busy: 'Opening Reddit sign-in…',
            onSelect: () => this.add(me)
          });
        }
      });
    }
    closePanel(menu: Element, focus = false) {
      const state = this.panels.get(menu);
      if (!state?.open) return;
      for (const [child, display] of state.hidden || []) child.style.display = display;
      state.node?.remove();
      state.open = false;
      state.hidden = null;
      state.node = null;
      if (this.openMenu === menu) this.openMenu = null;
      if (focus)
        menu
          .querySelector<HTMLElement>('[data-rt-ui="accounts"] a,[data-rt-ui="accounts"]')
          ?.focus?.({ preventScroll: true });
    }
    row(
      source: HTMLElement,
      {
        label,
        caption,
        avatar = '',
        keepAvatar = false,
        check = false,
        lead = '',
        tail = '',
        disabled = false,
        owner = '',
        confirm = false,
        run = null
      }: RowOptions
    ) {
      // The leading icon replaces the native portrait. Skip cloning that subtree,
      // including any native avatar elements, during the first drawer paint.
      const action = source.querySelector(':scope > a, :scope > button');
      const portrait =
        lead &&
        !keepAvatar &&
        (action?.querySelector('span.shrink-0.items-center.justify-center') ||
          action?.firstElementChild?.firstElementChild);
      const clone = (node: Node): Node => {
        if (!portrait || !node.contains(portrait)) return node.cloneNode(true);
        const copy = node.cloneNode(false);
        if (node !== portrait) for (const child of node.childNodes) (copy as Element).append(clone(child));
        return copy;
      };
      const li = clone(source) as HTMLElement & { rtDisarm?: ReturnType<typeof setTimeout> };
      li.classList.add('rt-account-row');
      let a = li.querySelector<HTMLElement>(':scope > a, :scope > button');
      if (a?.tagName === 'BUTTON') {
        const link = document.createElement('a');
        link.className = a.className;
        link.append(...a.childNodes);
        a.replaceWith(link);
        a = link;
      }
      if (!a) {
        a = document.createElement('a');
        a.className =
          'flex justify-between relative px-md gap-xs text-secondary-plain hover:bg-neutral-background-hover cursor-pointer py-xs no-underline';
        li.replaceChildren(a);
      }
      li.dataset.rtUi = 'account-row';
      if (owner) li.dataset.owner = owner;
      for (const attr of ['id', 'noun', 'data-testid']) li.removeAttribute(attr);
      a.removeAttribute('href');
      a.removeAttribute('style');
      a.style.paddingInlineEnd = '16px';
      a.setAttribute('role', 'menuitem');
      a.tabIndex = disabled ? -1 : 0;
      if (disabled) a.setAttribute('aria-disabled', 'true');
      // Reddit's row: [lead slot][title, caption] … [tail]. Build that shape when the cloned row lacks it (signed-out rows).
      let texts = a.querySelectorAll<HTMLElement>('.text-body-2,.text-caption-1');
      if (texts.length < 2) {
        const body = document.createElement('span');
        body.className = 'flex items-center gap-xs min-w-0 shrink';
        const slotEl = document.createElement('span');
        slotEl.className = 'flex shrink-0 items-center justify-center h-xl w-xl';
        const copy = document.createElement('span');
        copy.className = 'flex flex-col justify-center min-w-0 shrink py-[0.375rem]';
        const t = document.createElement('span');
        t.className = 'text-body-2';
        const c = document.createElement('span');
        c.className = 'text-caption-1 text-secondary-plain-weak';
        copy.append(t, c);
        body.append(slotEl, copy);
        const end = document.createElement('span');
        end.className = 'flex items-center shrink-0';
        const endSlot = document.createElement('span');
        endSlot.className = 'flex items-center justify-center h-lg';
        end.append(endSlot);
        a.replaceChildren(body, end);
        texts = a.querySelectorAll<HTMLElement>('.text-body-2,.text-caption-1');
      }
      texts[0].textContent = label;
      texts[1].textContent = caption;
      texts[1].hidden = !caption;
      const slot =
        a.querySelector('span.shrink-0.items-center.justify-center') ||
        a.firstElementChild?.firstElementChild;
      if (slot && !keepAvatar) {
        if (lead) slot.replaceChildren(icon(lead));
        else if (avatar) {
          const img = document.createElement('img');
          img.src = avatar;
          img.alt = '';
          img.className = 'rounded-full w-xl h-xl';
          img.loading = 'lazy';
          img.referrerPolicy = 'no-referrer';
          slot.replaceChildren(img);
        }
      }
      const end = a.lastElementChild?.firstElementChild;
      if (end) {
        end.replaceChildren();
        if (check) {
          end.append(icon('checkmark', 16));
          a.setAttribute('aria-current', 'true');
        } else if (tail) end.append(icon(tail, 16));
      }
      // Only a real click, tap or key press by the person acts: Reddit's own scripts must never switch or sign out.
      const activate = (event: MouseEvent | KeyboardEvent) => {
        if (event.type === 'keydown' && !['Enter', ' '].includes((event as KeyboardEvent).key)) return;
        if (!event.isTrusted && !globalThis.__rtAccountSwitcherTest) return;
        // Keep Reddit's menu (and its phone sheet) from treating our row as one of its own items and closing.
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
        if (!run || li.dataset.busy) return;
        // Signing out here (Add account, Anonymous browsing) asks once more; the current account is saved first.
        if (confirm && !li.dataset.armed) {
          li.dataset.armed = 'true';
          texts[1].hidden = false;
          texts[1].textContent = 'Select again to continue';
          clearTimeout(li.rtDisarm);
          li.rtDisarm = setTimeout(() => {
            delete li.dataset.armed;
            if (!li.dataset.busy) {
              texts[1].textContent = caption;
              texts[1].hidden = !caption;
            }
          }, 4000);
          return;
        }
        clearTimeout(li.rtDisarm);
        delete li.dataset.armed;
        li.dataset.busy = 'true';
        const working =
          lead === 'add'
            ? 'Opening Reddit sign-in…'
            : lead === 'signedOut'
              ? 'Signing out here…'
              : lead
                ? ''
                : 'Switching…';
        if (working) {
          texts[1].hidden = false;
          texts[1].textContent = working;
        }
        run().then((result) => {
          if (result?.ok && !result.stay) return;
          delete li.dataset.busy;
          if (result?.ok) return;
          texts[1].hidden = false;
          texts[1].textContent = result?.expired
            ? 'Sign in again'
            : result?.error || 'Could not switch. Try again.';
        });
      };
      // Phones: Reddit's bottom sheet handles touches for dragging and may never deliver the tap's click, so a touch tap
      // (lifted within 10 px of where it started) acts on pointerup; the click that may follow is then ignored.
      let down: { x: number; y: number; id: number } | null = null,
        tappedAt = 0;
      const press = (event: PointerEvent) => {
        event.stopPropagation();
        if (event.type === 'pointerdown')
          down = ['touch', 'pen'].includes(event.pointerType)
            ? { x: event.clientX, y: event.clientY, id: event.pointerId }
            : null;
      };
      const lift = (event: PointerEvent) => {
        event.stopPropagation();
        const start = down;
        down = null;
        if (!start || event.pointerId !== start.id || !['touch', 'pen'].includes(event.pointerType)) return;
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) return;
        tappedAt = Date.now();
        activate(event);
      };
      a.addEventListener('click', (event) => {
        if (Date.now() - tappedAt < 800) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        activate(event);
      });
      a.addEventListener('keydown', activate);
      a.addEventListener('pointerdown', press);
      a.addEventListener('pointerup', lift);
      a.addEventListener('pointercancel', () => {
        down = null;
      });
      for (const type of ['touchstart', 'touchend', 'mousedown', 'mouseup'])
        a.addEventListener(type, (event) => event.stopPropagation());
      return li;
    }
    switchTo(target: string, from: string) {
      return this.send({ action: 'switch', owner: target, from });
    }
    add(me: AccountContext) {
      return this.send({ action: 'add', owner: me.owner, username: me.username, avatar: me.avatar });
    }
    anonymousMode(me: AccountContext) {
      return this.send({ action: 'anonymous', from: me.owner, username: me.username, avatar: me.avatar });
    }
    destroy() {
      this.dead = true;
      this.stopWatching();
      document.removeEventListener('pointerdown', this.onPress, true);
      document.removeEventListener('keydown', this.onKey, true);
      if (this.accountSheet?.root.isConnected) this.accountSheet.close();
      for (const menu of document.querySelectorAll(MENUS)) this.closePanel(menu);
      for (const node of document.querySelectorAll('[data-rt-ui="accounts"],[data-rt-ui="accounts-panel"]'))
        node.remove();
    }
  }
  globalThis.RTAccountSwitcher = Object.freeze({ Switcher, profileRow });
  if (globalThis.chrome?.runtime?.id && !globalThis.__rtAccountSwitcherTest) {
    const reconnected = globalThis.__rtAccountSwitcherReconnect === true;
    delete (globalThis as { __rtAccountSwitcherReconnect?: boolean }).__rtAccountSwitcherReconnect;
    if (reconnected) {
      document.dispatchEvent(new Event('rt-account-switcher-detach'));
      // Restore native sections when taking over from an older version that
      // did not listen for detachment.
      for (const panel of document.querySelectorAll('[data-rt-ui="accounts-panel"]'))
        panel.querySelector<HTMLElement>('[aria-label="Back to menu"]')?.click();
      for (const sheet of document.querySelectorAll('[data-rt-ui="feed-sheet"]'))
        if (sheet.querySelector('.rt-fsheet-title')?.textContent === 'Accounts')
          sheet.querySelector<HTMLElement>('.rt-fsheet-close')?.click();
      for (const row of document.querySelectorAll('[data-rt-ui="accounts"]')) row.remove();
    }
    const switcher = new Switcher({ reconnected });
    // The worker asks open Reddit tabs to report who is signed in when the popup finds a session it has not saved.
    const report = (
      message: ReportMessage,
      sender: RTMessageSender,
      respond: (response: AccountResult) => void
    ) => {
      if (message?.scope !== 'rt-accounts' || message.action !== 'report' || sender?.id !== chrome.runtime.id)
        return;
      switcher.remembered = false;
      switcher.remember().then(
        () => respond({ ok: true }),
        () => respond({ ok: false })
      );
      return true;
    };
    chrome.runtime.onMessage.addListener(report);
    document.addEventListener(
      'rt-account-switcher-detach',
      () => {
        switcher.destroy();
        try {
          chrome.runtime.onMessage.removeListener!(report);
        } catch {}
      },
      { once: true }
    );
  }
})();
