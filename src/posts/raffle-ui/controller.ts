import { watchDocumentChildren } from '../../core/document-observer';
import { installMethods } from '../../core/install-methods';
import { bridgeRead } from '../page-tool-request';
import type { DialogShell, RaffleDialog, RaffleOptions, RaffleRead, RafflerRead } from '../raffle-ui-types';
import { dialogMethods } from './dialog';
import { env } from './env';
import { defaultRaffler, defaultSettings } from './helpers';
import { menuMethods } from './menu';
import { messageMethods } from './message';
import { privateDrawMethods } from './private-draw';
import { rafflerMethods } from './raffler';
import { resultsMethods } from './results';
import { rulesSummaryMethods } from './rules-summary';
import { threadReaderMethods } from './thread-reader';
import { usersMenuMethods } from './users-menu';

type MenuMethods = typeof menuMethods;
type DialogMethods = typeof dialogMethods;
type ThreadReaderMethods = typeof threadReaderMethods;
type UsersMenuMethods = typeof usersMenuMethods;
type RulesSummaryMethods = typeof rulesSummaryMethods;
type PrivateDrawMethods = typeof privateDrawMethods;
type ResultsMethods = typeof resultsMethods;
type RafflerMethods = typeof rafflerMethods;
type MessageMethods = typeof messageMethods;

export interface Raffle
  extends MenuMethods,
    DialogMethods,
    ThreadReaderMethods,
    UsersMenuMethods,
    RulesSummaryMethods,
    PrivateDrawMethods,
    ResultsMethods,
    RafflerMethods,
    MessageMethods {}

export class Raffle {
  declare read: RaffleRead;
  declare raffler: RafflerRead;
  declare readSettings: NonNullable<RaffleOptions['readSettings']>;
  declare random: RaffleOptions['random'];
  declare enabled: boolean;
  declare dead: boolean;
  declare dialog: RaffleDialog | null;
  declare onRecords: ((records: MutationRecord[]) => void) | undefined;
  declare onSettings: ((changes: Record<string, RTStorageChange>, area: string) => void) | undefined;
  declare onSettingsMessage: ((message?: { scope?: string; action?: string }) => void) | undefined;
  declare onPress: (event: Event) => void;
  declare onNear: (event: Event) => void;
  declare ready: Promise<void>;
  declare settingsRetry: number | undefined;
  declare stopWatching: (() => void) | undefined;
  declare raffleStatus:
    | Map<
        string,
        { at: number; status?: { exists: boolean; verified?: boolean } | null; menus: Set<Element> }
      >
    | undefined;
  declare pendingDialog: DialogShell | null | undefined;
  declare excerptFrame: number | undefined;
  declare excerptObserver: ResizeObserver | null | undefined;

  constructor({
    read = bridgeRead as RaffleRead,
    readSettings = defaultSettings,
    observe = true,
    random,
    raffler = defaultRaffler
  }: RaffleOptions = {}) {
    this.read = read;
    this.raffler = raffler;
    this.readSettings = readSettings;
    this.random = random;
    this.enabled = false;
    this.dead = false;
    this.dialog = null;
    if (observe) {
      this.onRecords = (records) => {
        if (!this.enabled) return;
        const menus = new Set<Element>();
        let portalChanged = false;
        for (const record of records) {
          const menu = (record.target as Element).closest?.('shreddit-post-overflow-menu');
          if (menu) menus.add(menu);
          if ((record.target as Element).closest?.('#post-overflow-menu-bottom-sheet')) portalChanged = true;
          for (const node of record.addedNodes) {
            if ((node as Element).matches?.('shreddit-post-overflow-menu')) menus.add(node as Element);
            else if ((node as Element).firstElementChild)
              for (const menu of (node as Element).querySelectorAll('shreddit-post-overflow-menu'))
                menus.add(menu);
            if ((node as Element).id === 'post-overflow-menu-bottom-sheet') portalChanged = true;
          }
        }
        for (const menu of menus) this.syncMenu(menu);
        if (menus.size || portalChanged) this.dedupe();
      };
      this.onSettings = (changes, area) => {
        if (area === 'local' && changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY]) this.loadSettings();
      };
      this.onSettingsMessage = (message) => {
        if (message?.scope === 'rt-posts' && message.action === 'settings-changed') this.loadSettings();
      };
      try {
        chrome.storage?.onChanged?.addListener(this.onSettings);
      } catch {}
      try {
        chrome.runtime?.onMessage?.addListener(this.onSettingsMessage);
      } catch {}
    }
    // Safety net: make sure the item exists the moment a post's ⋯ button is pressed, before Reddit draws the menu.
    this.onPress = (event) => {
      if (
        !this.enabled ||
        (event.type === 'keydown' && !['Enter', ' '].includes((event as KeyboardEvent).key))
      )
        return;
      const menu = event
        .composedPath?.()
        .find(
          (node): node is HTMLElement => (node as HTMLElement)?.tagName === 'SHREDDIT-POST-OVERFLOW-MENU'
        );
      if (menu) {
        this.syncMenu(menu);
        this.menuStatus(menu);
        globalThis.RTPostMenuDOM?.prepareOpen?.(menu);
      }
    };
    // Fetch the Reddit Raffler status as ⋯ is hovered or focused, so the menu usually opens with it already known.
    this.onNear = (event) => {
      if (!this.enabled) return;
      const target = event.target as Element | null;
      let menu =
        target?.tagName === 'SHREDDIT-POST-OVERFLOW-MENU'
          ? target
          : target?.closest?.('shreddit-post-overflow-menu');
      if (!menu && target?.shadowRoot)
        menu = event
          .composedPath?.()
          .find(
            (node): node is HTMLElement => (node as HTMLElement)?.tagName === 'SHREDDIT-POST-OVERFLOW-MENU'
          );
      if (menu) this.menuStatus(menu);
    };
    this.ready = this.loadSettings();
  }
  /* Settings decide whether the item shows. A failed read (the worker waking, or just reloaded) must not change that
     for the page's whole life: keep what was known (off at first) and retry with backoff. */
  async loadSettings(attempt = 0) {
    clearTimeout(this.settingsRetry);
    let settings = null;
    try {
      settings = env.M.normalizeSettings(await this.readSettings());
    } catch {}
    if (this.dead) return;
    if (settings) {
      const enabled = settings.raffles === true;
      if (enabled !== this.enabled) {
        this.enabled = enabled;
        this.watch(enabled);
        this.sync();
      }
    } else {
      if (attempt < 6)
        this.settingsRetry = setTimeout(
          () => this.loadSettings(attempt + 1),
          Math.min(30000, 1000 * 2 ** attempt)
        );
    }
  }
  watch(enabled: boolean) {
    const action = enabled ? 'addEventListener' : 'removeEventListener';
    for (const type of ['pointerdown', 'keydown']) document[action](type, this.onPress, true);
    for (const type of ['pointerover', 'focusin']) document[action](type, this.onNear, true);
    if (enabled && this.onRecords) this.stopWatching ||= watchDocumentChildren(this.onRecords);
    else {
      this.stopWatching?.();
      this.stopWatching = undefined;
    }
  }
  destroy() {
    this.dead = true;
    clearTimeout(this.settingsRetry);
    document.removeEventListener('pointerdown', this.onPress, true);
    document.removeEventListener('keydown', this.onPress, true);
    document.removeEventListener('pointerover', this.onNear, true);
    document.removeEventListener('focusin', this.onNear, true);
    this.stopWatching?.();
    this.stopWatching = undefined;
    try {
      chrome.storage?.onChanged?.removeListener!(this.onSettings!);
    } catch {}
    try {
      chrome.runtime?.onMessage?.removeListener!(this.onSettingsMessage!);
    } catch {}
    this.close(true);
    const slots = new Set<Element>();
    for (const item of document.querySelectorAll<HTMLElement>('[data-rt-raffle="item"]')) {
      const slot = item.closest?.('[slot="devvit-context-actions"]');
      if (slot) slots.add(slot);
      item.remove();
    }
    for (const slot of slots) globalThis.RTPostMenuDOM?.reconcile?.(slot);
  }
}

installMethods(
  Raffle,
  menuMethods,
  dialogMethods,
  threadReaderMethods,
  usersMenuMethods,
  rulesSummaryMethods,
  privateDrawMethods,
  resultsMethods,
  rafflerMethods,
  messageMethods
);
