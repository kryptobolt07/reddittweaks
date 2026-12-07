import { watchDocumentChildren } from '../../core/document-observer';
import { installMethods } from '../../core/install-methods';
import { MENUS, send, signedIn } from './helpers';
import { menuMethods } from './menu-methods';
import { panelMethods } from './panel-methods';
import { sessionMethods } from './session-methods';
import type { PendingList, PanelState, AccountTransport, SwitcherOptions } from './types';

type SessionMethods = typeof sessionMethods;
type MenuMethods = typeof menuMethods;
type PanelMethods = typeof panelMethods;

export interface Switcher extends SessionMethods, MenuMethods, PanelMethods {}
export class Switcher {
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

installMethods(Switcher, sessionMethods, menuMethods, panelMethods);
