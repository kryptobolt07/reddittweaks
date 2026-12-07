import { MENUS, avatarOf, icon, loginRow, profileName, profileRow, signedIn } from './helpers';
import type { Switcher } from './switcher';
import type { AccountContext, AccountResult, RowOptions } from './types';

/** Menu scanning, Switch accounts entry injection, and cloned menu-row construction. */
export const menuMethods = {
  schedule(this: Switcher) {
    if (this.queued || this.dead) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      if (!this.dead) this.scan();
    });
  },
  scan(this: Switcher) {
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
  },
  context(this: Switcher, row: HTMLElement, owner: string): AccountContext {
    return { owner, username: owner ? profileName(row) : '', avatar: owner ? avatarOf(row) : '' };
  },
  retryAction(this: Switcher, result: AccountResult, retry: () => void | Promise<void>): RowOptions {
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
  },
  // The single entry row in Reddit's menu.
  render(this: Switcher, menu: Element, anchor: Element, row: HTMLElement, owner: string) {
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
  },
  phone(this: Switcher) {
    return Boolean(globalThis.matchMedia?.('(max-width: 767.98px)')?.matches);
  },
  row(
    this: Switcher,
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
      a.querySelector('span.shrink-0.items-center.justify-center') || a.firstElementChild?.firstElementChild;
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
};
