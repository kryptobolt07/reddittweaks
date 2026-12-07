import { watchDocumentChildren } from '../core/document-observer';

interface DownloadItem {
  kind: 'image' | 'video';
  url: string;
  width?: number;
  height?: number;
  bitrate?: number;
}

interface DownloadMedia {
  type: 'image' | 'gallery' | 'video' | 'gif';
  items: DownloadItem[];
}

interface DownloadFile {
  url: string;
  filename: string;
}

interface DownloadModel {
  hasMediaSource(post: Element, type: string): boolean;
  mediaFor(post: Element): DownloadMedia | null;
  labelFor(item: DownloadItem, index: number, total: number): string;
  captionFor(item: DownloadItem): string;
  filesFor(post: Element, items: DownloadItem[]): { files: DownloadFile[] };
}

interface DownloadRequest {
  action: 'download';
  files: DownloadFile[];
}

interface DownloadReply {
  ok?: boolean;
  error?: string;
}

type DownloadCallback = (response?: DownloadReply) => void;
type DownloadReader = (message: DownloadRequest) => Promise<DownloadReply>;
type DownloadSettingsReader = () => Promise<Partial<RTSettings> | null>;

interface DownloadOptions {
  observe?: boolean;
  read?: DownloadReader;
  mobile?: boolean | MediaQueryList;
  readSettings?: DownloadSettingsReader;
  enabled?: boolean;
}

interface DownloadPost extends HTMLElement {
  updateComplete?: PromiseLike<unknown>;
}

interface DownloadRow {
  label: string;
  caption?: string;
  icon: 'arrow-back' | 'image' | 'video';
  onSelect(): void | Promise<void>;
  disabled?: boolean;
}

interface MobileQuery {
  matches: boolean;
  addEventListener?: MediaQueryList['addEventListener'];
  removeEventListener?: MediaQueryList['removeEventListener'];
  addListener?: MediaQueryList['addListener'];
  removeListener?: MediaQueryList['removeListener'];
}

declare global {
  var RTDownloadMediaStyles: string | undefined;
  var RTDownloadUI: object | undefined;
}

(() => {
  'use strict';
  if (globalThis.RTDownloadUI) return;
  const M = globalThis.RTDownloadModel as DownloadModel;
  if (!M) return;
  const ROW =
    'flex justify-between relative px-md gap-xs text-secondary-plain hover:text-secondary-plain-hover active:bg-interactive-pressed hover:bg-neutral-background-hover hover:no-underline cursor-pointer py-2xs -outline-offset-1';
  const SUPPORTED = new Set(['image', 'gallery', 'video', 'gif']);
  const SVG = 'http://www.w3.org/2000/svg';
  const PATHS = {
    download: [
      'M9.1 2.5h1.8v6.6l2.55-2.55 1.27 1.27L10 12.57 5.28 7.82 6.55 6.55 9.1 9.1V2.5Z',
      'M3.9 12.5h1.8v2.8h8.6v-2.8h1.8v3.5c0 .5-.4.9-.9.9H4.8a.9.9 0 0 1-.9-.9v-3.5Z'
    ],
    'arrow-back': [
      'M17.5 9.1H4.68l5.49-5.46a.9.9 0 0 0-1.27-1.28l-7.03 7a.9.9 0 0 0 0 1.28l7.03 7a.9.9 0 0 0 1.27-1.28L4.68 10.9H17.5a.9.9 0 0 0 0-1.8Z'
    ],
    'chevron-right': [
      'M7.5 17.9a.9.9 0 0 1-.64-1.54L13.23 10 6.86 3.64a.9.9 0 0 1 1.28-1.28l7 7a.9.9 0 0 1 0 1.28l-7 7a.9.9 0 0 1-.64.26Z'
    ],
    image: [
      'M14.6 2H5.4A3.4 3.4 0 0 0 2 5.4v9.2A3.4 3.4 0 0 0 5.4 18h9.2a3.4 3.4 0 0 0 3.4-3.4V5.4A3.4 3.4 0 0 0 14.6 2Zm1.6 12.6c0 .88-.72 1.6-1.6 1.6H5.4a1.6 1.6 0 0 1-1.6-1.6v-1.03l2.63-2.63a1.6 1.6 0 0 1 2.26 0l4.91 4.91h-2.4Zm0-9.2c0 .88-.72 1.6-1.6 1.6H5.4c-.88 0-1.6-.72-1.6-1.6V5.4c0-.88.72-1.6 1.6-1.6h9.2c.88 0 1.6.72 1.6 1.6v.4ZM10 7.3a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5Z'
    ],
    video: [
      'M8.8 14a1.8 1.8 0 0 1-.87-.22A1.82 1.82 0 0 1 7 12.19V7.81c0-.66.36-1.27.93-1.59a1.79 1.79 0 0 1 1.83.06l3.41 2.19c.52.33.83.9.83 1.53 0 .62-.31 1.19-.83 1.53l-3.41 2.19a1.79 1.79 0 0 1-.96.28Zm0-6.19v4.38L12.2 10 8.8 7.81ZM10 18.9c-1.52 0-2.95-.19-4.37-.57a5.63 5.63 0 0 1-3.96-3.96 16.6 16.6 0 0 1-.57-4.37c0-1.51.19-2.94.57-4.37a5.63 5.63 0 0 1 3.96-3.96 16.9 16.9 0 0 1 8.74 0 5.63 5.63 0 0 1 3.96 3.96c.38 1.43.57 2.86.57 4.37 0 1.51-.19 2.94-.57 4.37a5.63 5.63 0 0 1-3.96 3.96c-1.43.38-2.86.57-4.37.57Zm-6.59-4.99a3.82 3.82 0 0 0 2.69 2.69 15.1 15.1 0 0 0 7.81 0 3.81 3.81 0 0 0 2.69-2.69c.34-1.27.51-2.55.51-3.9 0-1.35-.17-2.63-.51-3.9a3.82 3.82 0 0 0-2.69-2.69 15.1 15.1 0 0 0-7.81 0A3.82 3.82 0 0 0 3.41 6.1a14.8 14.8 0 0 0-.51 3.9c0 1.35.17 2.63.51 3.9Z'
    ]
  };
  function glyph(name: keyof typeof PATHS, size = 20) {
    const svg = document.createElementNS(SVG, 'svg');
    for (const [key, value] of Object.entries({
      fill: 'currentColor',
      height: String(size),
      width: String(size),
      viewBox: '0 0 20 20',
      'aria-hidden': 'true'
    }))
      svg.setAttribute(key, value);
    for (const d of PATHS[name] || []) {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }
  function make<Tag extends keyof HTMLElementTagNameMap>(
    tag: Tag,
    className?: string,
    text?: string
  ): HTMLElementTagNameMap[Tag];
  function make(tag: string, className?: string, text?: string): HTMLElement;
  function make(tag: string, className?: string, text?: string) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }
  function defaultRead(message: DownloadRequest) {
    return new Promise<DownloadReply>((resolve, reject) => {
      if (!globalThis.chrome?.runtime?.sendMessage) return reject(Error('Downloads are unavailable.'));
      let settled = false;
      const finish: DownloadCallback = (response) => {
        if (settled) return;
        settled = true;
        void chrome.runtime.lastError;
        if (!response?.ok) reject(Error(response?.error || 'Unable to download this media.'));
        else resolve(response);
      };
      try {
        const result = (
          chrome.runtime.sendMessage as (
            request: DownloadRequest & { scope: 'rt-download' },
            callback: DownloadCallback
          ) => void | Promise<DownloadReply>
        )({ scope: 'rt-download', ...message }, finish);
        if (result && typeof result.then === 'function')
          result.then(finish, (error) => {
            if (!settled) {
              settled = true;
              reject(error);
            }
          });
      } catch (error) {
        reject(error);
      }
    });
  }
  const STYLE_ID = 'rt-download-media';
  function adoptCss(doc: Document, id: string, cssText: string) {
    if (globalThis.RTCore?.adoptStyles) return globalThis.RTCore.adoptStyles(doc, id, cssText);
    let el = doc?.querySelector?.(`style[data-rt-sheet="${id}"]`);
    if (!cssText) {
      el?.remove();
      return null;
    }
    if (!el && doc?.createElement) {
      el = doc.createElement('style');
      el.setAttribute('data-rt-sheet', id);
      (doc.head || doc.documentElement)?.append(el);
    }
    if (el) el.textContent = cssText;
    return el || null;
  }
  async function defaultSettings(): Promise<Partial<RTSettings> | null> {
    const response = await (globalThis.RTCore?.settings.getResponse() ||
      chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
    if (!response?.ok) throw Error('Settings unavailable.');
    return response.settings;
  }
  class Download {
    declare read: DownloadReader;
    declare readSettings: DownloadSettingsReader | null;
    declare enabled: boolean;
    declare stylesAdopted: boolean;
    declare dead: boolean;
    declare settingsRetry: number;
    declare dropdown: HTMLElement | null;
    declare button: HTMLButtonElement | null;
    declare panel: HTMLElement | null;
    declare post: DownloadPost | null;
    declare sheetItem: HTMLElement | null;
    declare sheet: Element | null;
    declare hidden: { node: HTMLElement; display: string }[];
    declare busy: boolean;
    declare mobile: MobileQuery;
    declare onClick: (event: MouseEvent) => void;
    declare onKeydown: (event: KeyboardEvent) => void;
    declare onViewport: () => void;
    declare dirtyPosts: Set<DownloadPost>;
    declare onRecords: ((records: MutationRecord[]) => void) | undefined;
    declare onSettings: ((changes: Record<string, RTStorageChange>, area: string) => void) | undefined;
    declare onSettingsMessage:
      | ((
          message: { scope?: string; action?: string; settings?: Partial<RTSettings> } | null | undefined,
          sender?: RTMessageSender
        ) => void)
      | undefined;
    declare ready: Promise<void>;
    declare stopWatching: (() => void) | undefined;
    declare scanTimer: number | undefined;
    declare handledPosts: WeakSet<DownloadPost> | undefined;
    declare awaitedPosts: WeakSet<DownloadPost> | undefined;
    declare pressedOpen: boolean | null | undefined;
    declare cancelOptions: (() => void) | null | undefined;
    declare downloadJob: object | null | undefined;

    constructor({ observe = true, read = defaultRead, mobile, readSettings, enabled }: DownloadOptions = {}) {
      this.read = read;
      this.readSettings = readSettings || null;
      this.enabled = typeof enabled === 'boolean' ? enabled : !this.readSettings;
      this.stylesAdopted = false;
      this.dead = false;
      this.settingsRetry = 0;
      this.dropdown = null;
      this.button = null;
      this.panel = null;
      this.post = null;
      this.sheetItem = null;
      this.sheet = null;
      this.hidden = [];
      this.busy = false;
      this.mobile =
        typeof mobile === 'boolean'
          ? { matches: mobile }
          : mobile ||
            globalThis.matchMedia?.('(max-width: 767.98px)') || {
              matches: false,
              addEventListener() {},
              removeEventListener() {}
            };
      this.onClick = (event) => {
        if (!this.dropdown && !this.sheetItem) return;
        const path = event.composedPath?.() || [];
        if (path.includes(this.panel!) || path.includes(this.dropdown!) || path.includes(this.sheetItem!))
          return;
        this.close();
      };
      this.onKeydown = (event) => {
        if (event.key === 'Escape' && (this.dropdown || this.sheetItem)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.close(true);
        }
      };
      this.onViewport = () => {
        if (this.dead) return;
        this.close();
        this.sync();
      };
      document.addEventListener('click', this.onClick, true);
      document.addEventListener('keydown', this.onKeydown, true);
      if (this.mobile.addEventListener) this.mobile.addEventListener('change', this.onViewport);
      else this.mobile.addListener?.(this.onViewport);
      this.dirtyPosts = new Set();
      if (observe) this.onRecords = (records) => this.postsChanged(records);
      if (this.enabled) {
        this.syncStyles(true);
        this.startObserver();
      }
      if (observe || this.readSettings) {
        this.onSettings = (changes, area) => {
          if (area === 'local' && changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY]) this.loadSettings();
        };
        this.onSettingsMessage = (message, sender) => {
          if (sender?.id && globalThis.chrome?.runtime?.id && sender.id !== chrome.runtime.id) return;
          if (message?.scope === 'rt-posts' && message.action === 'settings-changed') {
            if (message.settings) this.applySettings(message.settings);
            else this.loadSettings();
          }
        };
        try {
          chrome.storage?.onChanged?.addListener(this.onSettings);
        } catch {}
        try {
          chrome.runtime?.onMessage?.addListener(this.onSettingsMessage);
        } catch {}
      }
      if (this.enabled && observe) this.sync();
      this.ready = this.readSettings ? this.loadSettings() : Promise.resolve();
    }
    applySettings(settings: Partial<RTSettings>) {
      if (this.dead) return;
      const normalized = globalThis.RTPostModel?.normalizeSettings
        ? globalThis.RTPostModel.normalizeSettings(settings)
        : settings;
      this.setEnabled(normalized?.downloadMedia !== false);
    }
    async loadSettings(attempt = 0) {
      if (!this.readSettings) {
        this.sync();
        return;
      }
      clearTimeout(this.settingsRetry);
      let settings = null;
      try {
        settings = await this.readSettings();
      } catch {}
      if (this.dead) return;
      if (settings) this.applySettings(settings);
      else {
        this.setEnabled(true);
        if (attempt < 6)
          this.settingsRetry = setTimeout(
            () => this.loadSettings(attempt + 1),
            Math.min(30000, 1000 * 2 ** attempt)
          );
      }
    }
    syncStyles(active: boolean) {
      const on = Boolean(active);
      const css = globalThis.RTDownloadMediaStyles || '';
      if (on && !css) return;
      if (this.stylesAdopted === on) return;
      this.stylesAdopted = on;
      adoptCss(document, STYLE_ID, on ? css : '');
    }
    setEnabled(next: boolean) {
      if (this.dead || this.enabled === Boolean(next)) return;
      this.enabled = Boolean(next);
      if (!this.enabled) {
        this.stopObserver();
        this.teardownUI();
        this.syncStyles(false);
      } else {
        this.syncStyles(true);
        this.startObserver();
        this.sync();
      }
    }
    startObserver() {
      if (this.onRecords) this.stopWatching ||= watchDocumentChildren(this.onRecords, ['post-type']);
    }
    stopObserver() {
      this.stopWatching?.();
      this.stopWatching = undefined;
      clearTimeout(this.scanTimer);
      this.scanTimer = 0;
      this.dirtyPosts.clear();
    }
    postsChanged(records: MutationRecord[]) {
      if (!this.enabled) return;
      const dom = globalThis.RTPostMenuDOM;
      if ((this.sheetItem && !this.sheetItem.isConnected) || (this.dropdown && !this.dropdown.isConnected))
        this.close();
      for (const record of records) {
        if (dom?.isMenuMutation(record)) {
          if (this.mobile.matches && (record.target as Element).closest?.(dom.sheet)) this.dedupe();
          continue;
        }
        const post = (record.target as Element).closest?.<DownloadPost>('shreddit-post');
        if (post) this.dirtyPosts.add(post);
        for (const node of record.addedNodes) {
          if ((node as Element).matches?.('shreddit-post')) this.dirtyPosts.add(node as DownloadPost);
          else if ((node as Element).firstElementChild)
            for (const post of (node as Element).querySelectorAll<DownloadPost>('shreddit-post'))
              this.dirtyPosts.add(post);
        }
      }
      if (this.dirtyPosts.size && !this.scanTimer) {
        this.scanTimer = setTimeout(() => {
          this.scanTimer = 0;
          const posts = [...this.dirtyPosts];
          this.dirtyPosts.clear();
          this.sync(posts);
        }, 16);
      }
    }
    teardownUI() {
      this.close();
      const slots = new Set<Element>();
      for (const item of document.querySelectorAll('[data-rt-download="item"]')) {
        const slot = item.closest?.('[slot="devvit-context-actions"]');
        if (slot) slots.add(slot);
        item.remove();
      }
      for (const slot of slots) globalThis.RTPostMenuDOM?.reconcile?.(slot);
      for (const post of document.querySelectorAll('shreddit-post')) {
        for (const action of post.shadowRoot?.querySelectorAll('[data-rt-download="action"]') || [])
          action.remove();
        for (const action of post.querySelectorAll(
          ':scope > [data-rt-ui="archive-action-row"] [data-rt-download="action"]'
        ))
          action.remove();
      }
    }
    destroy() {
      this.dead = true;
      clearTimeout(this.settingsRetry);
      this.stopObserver();
      document.removeEventListener('click', this.onClick, true);
      document.removeEventListener('keydown', this.onKeydown, true);
      if (this.mobile.removeEventListener) this.mobile.removeEventListener('change', this.onViewport);
      else this.mobile.removeListener?.(this.onViewport);
      if (this.onSettings)
        try {
          chrome.storage?.onChanged?.removeListener!(this.onSettings);
        } catch {}
      if (this.onSettingsMessage)
        try {
          chrome.runtime?.onMessage?.removeListener!(this.onSettingsMessage);
        } catch {}
      this.teardownUI();
      this.syncStyles(false);
    }
    sync(posts: Iterable<DownloadPost> | null = null) {
      if (this.dead) return;
      if (!this.enabled) {
        this.teardownUI();
        return;
      }
      if (this.dropdown && !this.dropdown.isConnected) this.close();
      if (this.sheetItem && !this.sheetItem.isConnected) this.close();
      if (!posts && !this.mobile.matches) {
        const slots = new Set<Element>();
        for (const item of document.querySelectorAll('[data-rt-download="item"]')) {
          const slot = item.closest?.('[slot="devvit-context-actions"]');
          if (slot) slots.add(slot);
          item.remove();
        }
        for (const slot of slots) globalThis.RTPostMenuDOM?.reconcile?.(slot);
      }
      for (const post of posts || document.querySelectorAll<DownloadPost>('shreddit-post')) {
        if (!post.isConnected) continue;
        const type = String(post.getAttribute('post-type') || '').toLowerCase();
        if (!SUPPORTED.has(type) && !this.handledPosts?.has(post)) continue;
        const root = post.shadowRoot;
        const fallbackRow = post.querySelector(':scope > [data-rt-ui="archive-action-row"]');
        if (this.mobile.matches) {
          root?.querySelector('[data-rt-download="action"]')?.remove();
          fallbackRow?.querySelector('[data-rt-download="action"]')?.remove();
          if (!SUPPORTED.has(type)) continue;
          const menu = post.querySelector('shreddit-post-overflow-menu');
          if (menu) this.syncMenu(menu, post);
        } else {
          const row = root?.querySelector('rpl-action-bar [data-testid="action-row"]') || fallbackRow;
          let action =
            row?.querySelector('[data-rt-download="action"]') ||
            root?.querySelector('[data-rt-download="action"]') ||
            fallbackRow?.querySelector('[data-rt-download="action"]');
          if (!SUPPORTED.has(type) || !row) {
            action?.remove();
            if (SUPPORTED.has(type) && post.updateComplete && !this.awaitedPosts?.has(post)) {
              (this.awaitedPosts ||= new WeakSet()).add(post);
              Promise.resolve(post.updateComplete).then(
                () => {
                  if (this.enabled && post.isConnected) this.sync([post]);
                },
                () => {}
              );
            }
            continue;
          }
          if (!action) {
            if (!M.hasMediaSource(post, type)) continue;
            action = this.action(post);
            (this.handledPosts ||= new WeakSet()).add(post);
          }
          const share = row.querySelector(':scope > slot[name="share-button"], :scope > .rt-sra-share');
          if (action.parentElement !== row) {
            if (share) share.after(action);
            else {
              const whitespace = row.querySelector(':scope > slot[name="action-row-whitespace"]');
              if (whitespace) whitespace.before(action);
              else row.append(action);
            }
          } else if (share && action.previousElementSibling !== share) share.after(action);
        }
      }
      if (this.mobile.matches) this.dedupe();
    }
    syncMenu(menu: Element, post: DownloadPost) {
      if (!this.enabled) return;
      const type = String(post.getAttribute('post-type') || '').toLowerCase();
      if (!SUPPORTED.has(type)) return;
      const existing = menu.querySelector(
        ':scope > [slot="devvit-context-actions"] [data-rt-download="item"]'
      );
      if (
        existing ||
        globalThis.RTPostMenuDOM?.holds?.(menu, '[data-rt-download="item"]') ||
        !M.hasMediaSource(post, type)
      )
        return;
      let slot = menu.querySelector(':scope > [slot="devvit-context-actions"]');
      if (!slot) {
        slot = make('div');
        slot.setAttribute('slot', 'devvit-context-actions');
        menu.append(slot);
      }
      slot.append(this.menuItem(menu, post));
      globalThis.RTPostMenuDOM?.reconcile?.(slot);
    }
    dedupe() {
      const portal = document.getElementById('post-overflow-menu-bottom-sheet');
      if (!portal) return;
      if (!this.enabled) {
        const slots = new Set<Element>();
        for (const item of portal.querySelectorAll('[data-rt-download="item"]')) {
          const slot = item.closest?.('[slot="devvit-context-actions"]');
          if (slot) slots.add(slot);
          item.remove();
        }
        for (const slot of slots) globalThis.RTPostMenuDOM?.reconcile?.(slot);
        return;
      }
      if (!this.sheetItem) globalThis.RTPostMenuDOM?.retainAction(portal, '[data-rt-download="item"]');
    }
    action(post: DownloadPost) {
      const wrapper = make('rpl-dropdown', 'relative rt-download-action');
      for (const [key, value] of Object.entries({
        placement: 'bottom-start',
        trigger: 'manual',
        hoist: '',
        'data-rt-download': 'action'
      }))
        wrapper.setAttribute(key, value);
      const button = make(
        'button',
        'button rpl-cab border-sm flex flex-row justify-center items-center h-xl font-semibold relative text-label-2 button-secondary inline-flex items-center px-sm py-xs'
      );
      for (const [key, value] of Object.entries({
        type: 'button',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        'aria-label': 'Download media',
        title: 'Download media'
      }))
        button.setAttribute(key, value);
      button.style.height = 'var(--size-button-sm-h)';
      const menu = make('faceplate-menu', 'rt-download-menu');
      for (const [key, value] of Object.entries({
        slot: 'content',
        'data-rt-download': 'panel',
        role: 'menu',
        'aria-label': 'Download media'
      }))
        menu.setAttribute(key, value);
      wrapper.append(button, menu);
      const icon = make('span', 'rpl-cab--leading-icon flex items-center'),
        box = make('span', 'flex text-body-1');
      box.append(glyph('download', 16));
      icon.append(box);
      button.append(icon);
      // Reddit's dropdown closes itself when the focus leaves its panel, which a press on this button does before the
      // click: whether it was open is read at the press, or the click would open it again.
      button.addEventListener(
        'pointerdown',
        () => {
          this.pressedOpen = this.dropdown === wrapper && wrapper.hasAttribute('open');
        },
        true
      );
      button.addEventListener(
        'click',
        (event) => {
          event.preventDefault();
          event.stopImmediatePropagation();
          const open = this.pressedOpen;
          this.pressedOpen = null;
          this.toggle(post, wrapper, button, menu, open);
        },
        true
      );
      menu.addEventListener('keydown', (event) => this.onPanelKey(event), true);
      return wrapper;
    }
    menuItem(menu: Element, post: DownloadPost) {
      const li = make('li', 'relative list-none mt-0');
      li.setAttribute('role', 'presentation');
      li.dataset.rtDownload = 'item';
      li.dataset.rtMenuAction = 'download';
      li.dataset.rtUi = 'download-menu-item';
      const row = make('div', ROW);
      row.setAttribute('role', 'menuitem');
      row.setAttribute('aria-haspopup', 'menu');
      row.setAttribute('aria-expanded', 'false');
      row.tabIndex = -1;
      row.style.paddingInlineEnd = '16px';
      const lead = make('span', 'flex items-center gap-xs min-w-0 shrink'),
        box = make('span', 'flex shrink-0 items-center justify-center h-xl w-xl text-20 leading-4');
      box.append(glyph('download'));
      const text = make('span', 'flex items-center min-w-0 shrink py-[0.375rem]');
      text.append(make('span', 'text-body-2', 'Download media'));
      const tail = make('span', 'flex items-center shrink-0');
      tail.append(glyph('chevron-right'));
      lead.append(box, text);
      row.append(lead, tail);
      li.append(row);
      const choose = (event: Event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.openSheet(menu, post, li);
      };
      row.addEventListener('click', choose, true);
      row.addEventListener(
        'keydown',
        (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            event.stopImmediatePropagation();
            choose(event);
          }
        },
        true
      );
      return li;
    }
    toggle(
      post: DownloadPost,
      dropdown: HTMLElement,
      button: HTMLButtonElement,
      menu: HTMLElement,
      wasOpen?: boolean | null
    ) {
      if (this.dropdown === dropdown && (wasOpen ?? dropdown.hasAttribute('open'))) {
        this.close(true);
        return;
      }
      this.close();
      this.dropdown = dropdown;
      this.button = button;
      this.panel = menu;
      this.post = post;
      dropdown.setAttribute('open', '');
      button.setAttribute('aria-expanded', 'true');
      menu.tabIndex = -1;
      menu.focus({ preventScroll: true });
      this.loadOptions(menu, post);
    }
    openSheet(menu: Element, post: DownloadPost, item: HTMLElement) {
      if (this.sheetItem === item && this.panel) {
        this.close(true);
        return;
      }
      this.close();
      const sheet = item.closest?.('.post-overflow-menu-bottom-sheet'),
        container =
          item.closest?.('.rt-menu-sheet-panel') || item.closest?.('[slot="devvit-context-actions"]');
      if (!sheet || !container) return;
      const host = container.parentElement!,
        hidden = [];
      for (const node of [...host.children] as HTMLElement[]) {
        hidden.push({ node, display: node.style.display });
        node.style.display = 'none';
      }
      item.querySelector('[role="menuitem"]')?.setAttribute('aria-expanded', 'true');
      const panel = make('div', 'rt-download-submenu');
      panel.dataset.rtDownload = 'panel';
      panel.setAttribute('role', 'menu');
      panel.setAttribute('aria-label', 'Download media');
      panel.addEventListener('keydown', (event) => this.onPanelKey(event), true);
      this.sheet = sheet;
      this.sheetItem = item;
      this.panel = panel;
      this.post = post;
      this.hidden = hidden;
      host.append(panel);
      const back = this.row({
        label: 'Back',
        caption: 'Download media',
        icon: 'arrow-back',
        onSelect: () => this.close(true)
      });
      back.dataset.rtDownload = 'back';
      panel.append(back);
      back.focus({ preventScroll: true });
      this.loadOptions(panel, post);
    }
    loadOptions(panel: HTMLElement, post: DownloadPost) {
      const loading = make('div', 'rt-download-loading');
      loading.dataset.rtDownload = 'loading';
      loading.setAttribute('role', 'status');
      loading.setAttribute('aria-label', 'Loading download options');
      loading.style.cssText = 'display:grid;gap:8px;padding:14px 16px';
      for (const width of ['70%', '46%']) {
        const line = make('faceplate-shimmer');
        line.setAttribute('shape', 'pill');
        line.setAttribute('aria-hidden', 'true');
        line.style.cssText =
          'display:block;height:10px;width:' +
          width +
          ';border-radius:999px;background-color:color-mix(in srgb,var(--color-neutral-content-strong,#181c1f) 16%,var(--color-neutral-background,#fff))';
        loading.append(line);
      }
      panel.setAttribute('aria-busy', 'true');
      panel.append(loading);
      const resolve = () => {
        this.cancelOptions = null;
        if (this.panel !== panel || !panel.isConnected || !post.isConnected) return;
        loading.remove();
        panel.removeAttribute('aria-busy');
        const media = M.mediaFor(post);
        if (!media?.items.length) {
          this.showError('No downloadable media found.');
          return;
        }
        this.renderOptions(panel, post, media);
        const active = (panel.getRootNode() as Document | ShadowRoot).activeElement;
        if (this.dropdown && (active === panel || active === this.button))
          panel.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
      };
      // Let the menu and its skeleton paint before parsing media or building quality rows.
      if (!document.hidden && typeof requestAnimationFrame === 'function') {
        let frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(resolve);
        });
        this.cancelOptions = () => cancelAnimationFrame(frame);
      } else {
        const timer = setTimeout(resolve, 0);
        this.cancelOptions = () => clearTimeout(timer);
      }
    }
    renderOptions(panel: HTMLElement, post: DownloadPost, media: DownloadMedia) {
      if (media.type === 'gallery' && media.items.length > 1) {
        panel.append(
          this.row({
            label: 'All images',
            caption: media.items.length + ' images',
            icon: 'image',
            onSelect: () => this.download(post, media.items)
          })
        );
      }
      media.items.forEach((item, index) =>
        panel.append(
          this.row({
            label: M.labelFor(item, index, media.items.length),
            caption: M.captionFor(item),
            icon: item.kind === 'video' ? 'video' : 'image',
            onSelect: () => this.download(post, [item])
          })
        )
      );
    }
    row({ label, caption, icon, onSelect, disabled = false }: DownloadRow) {
      const row = make('div', ROW);
      row.setAttribute('role', 'menuitem');
      row.tabIndex = -1;
      row.style.paddingInlineEnd = '16px';
      if (disabled) row.setAttribute('aria-disabled', 'true');
      const lead = make('span', 'flex items-center gap-xs min-w-0 shrink'),
        box = make('span', 'flex shrink-0 items-center justify-center h-xl w-xl text-20 leading-4');
      box.append(glyph(icon));
      const text = make('span', 'flex flex-col justify-center min-w-0 shrink py-[0.375rem]');
      text.append(make('span', 'text-body-2 rt-download-label', label));
      if (caption)
        text.append(make('span', 'text-caption-1 text-secondary-plain-weak rt-download-caption', caption));
      const tail = make('span', 'flex items-center shrink-0');
      if (!disabled && icon !== 'arrow-back') tail.append(glyph('download'));
      lead.append(box, text);
      row.append(lead, tail);
      if (!disabled) {
        const choose = (event: Event) => {
          event.preventDefault();
          event.stopImmediatePropagation();
          onSelect();
        };
        row.addEventListener('click', choose, true);
        row.addEventListener(
          'keydown',
          (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              event.stopImmediatePropagation();
              choose(event);
            }
          },
          true
        );
      }
      return row;
    }
    onPanelKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.close(true);
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const rows = [
        ...this.panel!.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')
      ];
      if (!rows.length) return;
      const current = rows.indexOf(
          (this.panel!.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement
        ),
        next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? rows.length - 1
              : current < 0
                ? event.key === 'ArrowUp'
                  ? rows.length - 1
                  : 0
                : (current + (event.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length;
      rows[next].focus({ preventScroll: true });
    }
    async download(post: DownloadPost, items: DownloadItem[]) {
      if (this.busy) return;
      const plan = M.filesFor(post, items);
      if (!plan.files.length) {
        this.showError('No downloadable media found.');
        return;
      }
      const request = (this.downloadJob = {});
      this.busy = true;
      this.panel?.setAttribute('aria-busy', 'true');
      try {
        const response = await this.read({ action: 'download', files: plan.files });
        if (this.downloadJob !== request) return;
        if (!response?.ok) throw Error(response?.error || 'Some downloads could not start.');
        const focus = this.button || this.sheetItem?.querySelector<HTMLElement>('[role="menuitem"]');
        this.close();
        focus?.focus({ preventScroll: true });
      } catch (error) {
        if (this.downloadJob === request)
          this.showError((error as Error | undefined)?.message || 'Unable to download this media.');
      } finally {
        if (this.downloadJob === request) {
          this.downloadJob = null;
          this.busy = false;
          this.panel?.removeAttribute('aria-busy');
        }
      }
    }
    showError(message: string) {
      if (!this.panel) return;
      this.panel.querySelector('[data-rt-download="error"]')?.remove();
      const error = make('div', 'rt-download-error');
      error.dataset.rtDownload = 'error';
      error.setAttribute('role', 'status');
      error.textContent = message;
      const back = this.panel.querySelector('[data-rt-download="back"]');
      if (back) back.after(error);
      else this.panel.prepend(error);
    }
    close(focus = false) {
      const button = this.button,
        item = this.sheetItem;
      this.cancelOptions?.();
      this.cancelOptions = null;
      this.downloadJob = null;
      this.panel?.removeAttribute('aria-busy');
      if (this.dropdown) this.dropdown.removeAttribute('open');
      button?.setAttribute('aria-expanded', 'false');
      item?.querySelector<HTMLElement>('[role="menuitem"]')?.setAttribute('aria-expanded', 'false');
      for (const entry of this.hidden) if (entry.node.isConnected) entry.node.style.display = entry.display;
      if (this.sheet) this.panel?.remove();
      else this.panel?.replaceChildren();
      this.dropdown = null;
      this.button = null;
      this.panel = null;
      this.post = null;
      this.sheetItem = null;
      this.sheet = null;
      this.hidden = [];
      this.busy = false;
      if (focus) {
        const target = button || item?.querySelector<HTMLElement>('[role="menuitem"]');
        if (target?.isConnected) target.focus({ preventScroll: true });
      }
    }
  }
  globalThis.RTDownloadUI = Object.freeze({ Download, defaultRead, defaultSettings });
  if (
    globalThis.top === (globalThis as typeof window) &&
    globalThis.chrome?.runtime?.id &&
    globalThis.location?.hostname !== 'old.reddit.com'
  )
    Object.defineProperty(globalThis, 'RTDownloadUIInstance', {
      value: new Download({ readSettings: defaultSettings })
    });
})();
