import { icon, signedIn } from './helpers';
import type { Switcher } from './switcher';
import type { AccountIcon } from './types';

/** Desktop in-place account submenu and phone modal Accounts sheet. */
export const panelMethods = {
  // The panel replaces the menu's sections in place; Reddit's nodes are hidden, never removed.
  openPanel(this: Switcher, menu: Element) {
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
        .querySelector<HTMLElement>('[data-owner] a[tabindex="0"],[data-rt-ui="account-row"] a[tabindex="0"]')
        ?.focus?.({ preventScroll: true });
    });
    backButton.focus?.({ preventScroll: true });
  },
  // Phones: an Accounts sheet shaped like Reddit's app (accounts, Anonymous browsing, Add account) over Reddit's own
  // menu sheet, instead of swapping that sheet's content in place.
  async openSheet(this: Switcher, menu: Element, entry: HTMLElement) {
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
  },
  closePanel(this: Switcher, menu: Element, focus = false) {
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
};
