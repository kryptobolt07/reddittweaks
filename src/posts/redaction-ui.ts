/* Bulk redaction dialog (docs/redaction-spec.md): find (dry run) → typed confirmation → overwrite, then delete.
   Opened by the address fragment #rt-redact (the popup's "Redact my posts and comments…"). Reads and writes go
   through the page bridge, which holds the modhash and only writes to items it read from your own lists. */
import type { bridgeRead } from './page-tool-request';
import type {
  RedactionItem,
  RedactionRules,
  RedactionRunOptions,
  RedactionRunResult,
  RedactionSelection
} from './redaction-types';

(() => {
  'use strict';
  if (globalThis.RTRedaction) return;

  type ReadOptions = { signal?: AbortSignal; timeout?: number };
  type ReadReply = Record<string, unknown> & {
    canWrite?: boolean;
    username?: string;
    unread?: number;
    items?: RedactionItem[];
    hasMore?: boolean;
    after?: string | null;
    unavailable?: boolean;
    entries?: RTSubredditCount[];
    written?: boolean;
    rateLimited?: boolean;
    retryAfterMs?: number;
    reason?: string;
  };
  type RedactionRead = (parameters: { action: string; [key: string]: unknown }, options?: ReadOptions) => Promise<ReadReply>;
  type RedactionSleep = (ms: number, signal?: AbortSignal | null) => Promise<void>;
  type AggregateReply = { ok?: boolean; buckets?: { key: string; count: number }[] };
  interface RedactionOptions {
    read?: RedactionRead;
    sleep?: RedactionSleep;
    readSettings?: () => Promise<Partial<RTSettings>>;
    aggregate?: (args: {
      kind: string;
      author: string;
      by: string;
    }) => Promise<AggregateReply | undefined> | undefined;
    observe?: boolean;
  }
  interface RedactionControl {
    button: HTMLButtonElement;
    caption: HTMLSpanElement;
    input: HTMLInputElement;
  }
  interface FilterMenuElement extends HTMLDivElement {
    rtRemote?: RTSubredditCount[];
    rtSearching?: boolean;
    rtCommunityPanel?: RTSubredditPanel;
    rtNote?: HTMLParagraphElement;
    rtRefresh?: () => void;
  }
  interface FilterChoiceRow {
    label: string;
    icon: string;
    value: string;
    choose: () => void;
  }
  interface RedactionPopup {
    name: string;
    el: HTMLElement & { rtRefresh?: () => void };
    button: HTMLButtonElement;
    place?: () => void;
    outside?: (event: Event) => void;
    focus?: (event: Event) => void;
    follow?: () => void;
    searchTimer?: ReturnType<typeof setTimeout>;
    queryGeneration?: number;
    sheet?: RTFeedSheetHandle;
  }
  interface PreviewGroup {
    kind: string;
    items: RedactionItem[];
    list: HTMLUListElement;
    tail: HTMLLIElement;
    selected: HTMLSpanElement;
    visible: number;
    observer?: IntersectionObserver;
  }
  type RedactionForm = HTMLFormElement & {
    elements: HTMLFormControlsCollection & { text: HTMLTextAreaElement; operation: HTMLInputElement };
  };
  interface RedactionState {
    media: MediaQueryList | undefined;
    onMedia: () => void;
    dialog: HTMLDialogElement;
    h2: HTMLHeadingElement;
    step: HTMLParagraphElement;
    steps: HTMLSpanElement;
    intro: HTMLParagraphElement;
    form: RedactionForm;
    messageField: HTMLLabelElement;
    controls: Record<string, RedactionControl>;
    dateButton: HTMLButtonElement;
    from: HTMLInputElement;
    to: HTMLInputElement;
    status: HTMLParagraphElement;
    preview: HTMLElement;
    confirmation: HTMLElement;
    confirm: HTMLInputElement;
    confirmWrap: HTMLLabelElement;
    confirmLabel: HTMLSpanElement;
    results: HTMLElement;
    primary: HTMLButtonElement;
    cancel: HTMLButtonElement;
    username: string;
    items: Map<string, RedactionItem>;
    selection: RedactionSelection | null;
    phase: string;
    controller: AbortController;
    stopController?: AbortController;
    finding: Promise<void> | null;
    running: Promise<void> | null;
    closeAsked: boolean;
    popup?: RedactionPopup | null;
    picker?: ReturnType<NonNullable<typeof globalThis.RCSDatePicker>['hosted']>;
    rowObserver?: { disconnect(): void };
    historyPromise?: Promise<void> | null;
    historyEntries?: Map<string, RTSubredditCount>;
    suggestionUsername?: string;
    historyReady?: boolean;
    historyFailed?: boolean;
    limited?: boolean;
    failures?: string[];
    unread?: number;
    candidates?: RedactionItem[];
    selected?: Set<string>;
    visibleRows?: number;
    groups?: PreviewGroup[];
    list?: HTMLUListElement;
    tail?: HTMLLIElement;
    selectionCount?: HTMLParagraphElement;
    selectAll?: HTMLButtonElement;
    replacementEditor?: HTMLTextAreaElement | null;
  }
  interface RedactionModelApi {
    DEFAULT_TEXT: string;
    normalizeRules(raw?: Record<string, unknown>): RedactionRules;
    keepIds(value: unknown): Set<string>;
    select(
      items: RedactionItem[],
      rawRules?: RedactionRules | Record<string, unknown>,
      options?: { now?: number }
    ): RedactionSelection;
    overwritable(item: RedactionItem): boolean;
    confirmation(count: number, operation?: string): string;
    confirmed(typed: unknown, count: number, operation?: string): boolean;
    run(
      items: RedactionItem[],
      rules: RedactionRules,
      options?: RedactionRunOptions
    ): Promise<RedactionRunResult>;
    minutesLeft(items: RedactionItem[], operation?: string): number;
  }

  const X = globalThis.RTRedactionModel as RedactionModelApi,
    F = globalThis.RTFeedFilters as RTFeedFiltersApi;
  if (!X || !F) return;
  const FRAGMENT = '#rt-redact',
    PAGES_PER_LIST = 10,
    PREVIEW_ROWS = 50;
  const SOURCES = [
    ['overview', 'new'],
    ['submitted', 'top'],
    ['submitted', 'controversial'],
    ['comments', 'top'],
    ['comments', 'controversial']
  ] as const;
  const operations: Record<string, string> = {
    'overwrite-delete': 'Overwrite, then delete',
    overwrite: 'Overwrite text',
    delete: 'Delete'
  };
  const operationIcons: Record<string, string> = {
    'overwrite-delete': 'collection',
    overwrite: 'text-post',
    delete: 'close'
  };
  const settingsRead = async (): Promise<Partial<RTSettings>> => {
    const result = await (globalThis.RTCore?.settings.getResponse() ||
      chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
    return result?.ok ? result.settings! : {};
  };
  type Made<K extends string> = K extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[K] : HTMLElement;
  const make = <K extends string>(tag: K, cls?: string, text?: string): Made<K> => {
    let el: Element;
    if (tag.includes('-')) {
      if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(tag)) throw Error('Invalid custom element name.');
      el = document.adoptNode(globalThis.RTRuntime.parseElement(document, '<' + tag + '></' + tag + '>')!);
    } else el = document.createElement(tag);
    if (cls) (el as HTMLElement).className = cls;
    if (text != null && text !== '') el.textContent = text;
    return el as Made<K>;
  };
  const n = (value: unknown) => Number(value).toLocaleString('en-US');
  const dateText = (seconds: number) =>
    new Date(seconds * 1000).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  const CLOSE =
    'm11.273 10 5.363-5.363a.9.9 0 10-1.273-1.273L10 8.727 4.637 3.364a.9.9 0 10-1.273 1.273L8.727 10l-5.363 5.363a.9.9 0 101.274 1.273L10 11.273l5.363 5.363a.897.897 0 001.274 0 .9.9 0 000-1.273L11.275 10Z';
  function closeIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [k, v] of Object.entries({
      fill: 'currentColor',
      height: '16',
      width: '16',
      viewBox: '0 0 20 20',
      'aria-hidden': 'true'
    }))
      svg.setAttribute(k, v);
    const p = document.createElementNS(svg.namespaceURI, 'path');
    p.setAttribute('d', CLOSE);
    svg.append(p);
    return svg;
  }
  const sleepFor = (ms: number, signal?: AbortSignal | null) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', stop);
        resolve();
      }, ms);
      const stop = () => {
        clearTimeout(timer);
        reject(Object.assign(Error('Stopped.'), { stopped: true }));
      };
      if (signal?.aborted) stop();
      else signal?.addEventListener('abort', stop, { once: true });
    });

  class Redaction {
    declare read: RedactionRead;
    declare sleep: RedactionSleep;
    declare readSettings: () => Promise<Partial<RTSettings>>;
    declare aggregate: (args: {
      kind: string;
      author: string;
      by: string;
    }) => Promise<AggregateReply | undefined> | undefined;
    declare state: RedactionState | null;
    declare dead: boolean;
    declare onHash: (() => void) | undefined;
    declare onMessage: RTMessageListener | undefined;

    constructor({
      read = (...args) => (globalThis.RTRaffle as { bridgeRead: typeof bridgeRead }).bridgeRead(...args),
      sleep = sleepFor,
      readSettings = settingsRead,
      aggregate = (args) =>
        globalThis.RTArchiveQuery?.aggregate(args) as Promise<AggregateReply | undefined> | undefined,
      observe = true
    }: RedactionOptions = {}) {
      this.read = read;
      this.sleep = sleep;
      this.readSettings = readSettings;
      this.aggregate = aggregate;
      this.state = null;
      this.dead = false;
      if (observe) {
        this.onHash = () => this.checkFragment();
        addEventListener('hashchange', this.onHash);
        this.checkFragment();
        // The popup asks the page to open the dialog by message: no address change, so Reddit's router redraws nothing.
        this.onMessage = (message, sender, reply) => {
          if (
            message?.scope !== 'rt-redact' ||
            message.action !== 'open' ||
            sender?.id !== globalThis.chrome?.runtime?.id ||
            this.dead
          )
            return;
          this.open();
          reply({ ok: true, opened: true });
        };
        try {
          chrome.runtime?.onMessage?.addListener(this.onMessage);
        } catch {}
      }
    }
    destroy() {
      this.dead = true;
      if (this.onHash) removeEventListener('hashchange', this.onHash);
      try {
        if (this.onMessage) chrome.runtime?.onMessage?.removeListener!(this.onMessage);
      } catch {}
      this.close(true);
    }
    checkFragment() {
      if (this.dead || location.hash !== FRAGMENT) return;
      // Remove the fragment once (a different address, so Reddit's router doesn't reload; contract F3).
      try {
        history.replaceState(history.state, '', location.pathname + location.search);
      } catch {}
      this.open();
    }
    open() {
      if (this.state) {
        this.state.dialog.querySelector<HTMLElement>('input,select,textarea')?.focus();
        return this.state;
      }
      const dialog = make('dialog', 'rt-raffle-dialog rt-redact-dialog');
      dialog.dataset.rtRedact = 'dialog';
      dialog.setAttribute('aria-labelledby', 'rt-redact-title');
      const card = make('rpl-modal-card', 'rt-raffle-card');
      card.setAttribute('appearance', 'modal');
      // Header: the step as a small kicker above the title (shared with the raffle dialog).
      const head = make('div', 'rt-dialog-head');
      head.slot = 'title';
      const step = make('p', 'rt-dialog-kicker rt-redact-step m-0', 'Step 1 of 3 · Choose filters');
      const h2 = make(
        'h2',
        'rt-dialog-title m-0 text-neutral-content-strong',
        'Redact your posts and comments'
      );
      h2.id = 'rt-redact-title';
      // A three-part progress bar beside the step text (decorative: the kicker already says which step).
      const steps = make('span', 'rt-dialog-steps');
      steps.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 3; i++) {
        const bar = make('span');
        bar.dataset.state = i ? 'todo' : 'current';
        steps.append(bar);
      }
      const kicker = make('div', 'rt-dialog-kicker-row');
      kicker.append(step, steps);
      head.append(kicker, h2);
      const close = make(
        'button',
        'rt-dialog-close button-small button-secondary icon items-center justify-center button inline-flex'
      );
      close.type = 'button';
      close.slot = 'close-button';
      close.setAttribute('aria-label', 'Close');
      close.append(closeIcon());
      const body = make('div', 'rt-raffle-body');
      const intro = make(
        'p',
        'text-14 text-neutral-content-weak m-0',
        'Overwrites the text of the items you choose, then deletes them. This can’t be undone, and archives that already saved an item keep their copy.'
      );
      const form = make('form', 'rt-raffle-form') as RedactionForm;
      form.noValidate = true;
      const field = (label: string, input: HTMLElement, hint?: string) => {
        const wrap = make('label', 'rt-raffle-field');
        wrap.append(make('span', 'rt-raffle-label', label), input);
        if (hint) wrap.append(make('span', 'rt-raffle-hint', hint));
        return wrap;
      };
      const input = (name: string, type: string, placeholder = '') => {
        const el = make('input');
        el.type = type;
        el.name = name;
        el.placeholder = placeholder;
        if (type === 'number') el.inputMode = 'numeric';
        return el;
      };
      const area = (name: string, value = '', placeholder = '') => {
        const el = make('textarea', 'rt-redact-area');
        el.name = name;
        el.value = value;
        el.placeholder = placeholder;
        el.rows = 2;
        return el;
      };
      const group = (title: string, ...fields: HTMLElement[]) => {
        const box = make('fieldset', 'rt-redact-group');
        box.append(make('legend', 'text-14 font-semibold', title), ...fields);
        return box;
      };
      const controls: Record<string, RedactionControl> = {};
      const choice = (name: string, label: string, icon: string, value: string, initial: string) => {
        const hidden = input(name, 'hidden');
        hidden.value = value;
        const button = make('button', 'rt-redact-control');
        button.type = 'button';
        button.dataset.rtRedactFilter = name;
        button.setAttribute('aria-label', label);
        button.setAttribute('aria-haspopup', name === 'date' ? 'dialog' : 'menu');
        button.setAttribute('aria-expanded', 'false');
        const caption = make('span', 'rt-redact-control-value', initial);
        button.append(F.svgIcon(icon, 20)!, caption, F.svgIcon('caret-down', 16)!);
        button.addEventListener('click', () =>
          name === 'date' ? this.openCalendar() : this.openFilter(name)
        );
        controls[name] = { button, caption, input: hidden };
        const wrap = make('div', 'rt-raffle-field');
        wrap.append(make('span', 'rt-raffle-label', label), button, hidden);
        return wrap;
      };
      const kindsField = choice('kinds', 'Content type', 'collection', 'both', 'Posts and comments'),
        kinds = controls.kinds!.input;
      const from = input('from', 'hidden'),
        to = input('to', 'hidden');
      const dateField = choice('date', 'Date range', 'calendar', '', 'Any date'),
        dateButton = controls.date!.button;
      dateField.append(from, to);
      const includeField = choice('onlyIn', 'Include communities', 'community', '', 'All communities');
      const excludeField = choice('neverIn', 'Exclude communities', 'community', '', 'None excluded');
      const actionField = choice(
        'operation',
        'Action',
        'collection',
        'overwrite-delete',
        operations['overwrite-delete']!
      );
      const messageField = field(
        'Replacement message',
        area('text', X.DEFAULT_TEXT),
        'Edit this message before finding matches. Items without editable text can only be deleted.'
      );
      messageField.querySelector('textarea')!.maxLength = 1000;
      const full = (el: HTMLElement) => {
        el.classList.add('rt-redact-full');
        return el;
      };
      form.append(
        group(
          'Find items',
          kindsField,
          dateField,
          field('Minimum age (days)', input('olderThanDays', 'number', 'Any age')),
          includeField,
          full(field('Include text', input('onlyContaining', 'text', 'Words in the title or text')))
        ),
        group(
          'Keep items safe',
          excludeField,
          field('Minimum votes to keep', input('keepScoreAtLeast', 'number', 'Not set')),
          full(
            make('p', 'rt-raffle-hint', '10 keeps items with 10 or more votes. Leave empty to ignore votes.')
          ),
          full(field('Keep text containing', input('keepContaining', 'text', 'Words to protect'))),
          full(
            field('Keep specific items', area('keep', '', 'Reddit links or item IDs, separated by spaces'))
          )
        ),
        group('Action and message', actionField, messageField)
      );
      const status = make('p', 'rt-raffle-status text-12 text-neutral-content-weak m-0');
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      const preview = make('section', 'rt-redact-preview');
      preview.hidden = true;
      preview.setAttribute('aria-label', 'Matching items');
      const confirmWrap = make('label', 'rt-raffle-field rt-redact-confirm');
      confirmWrap.hidden = true;
      const confirm = input('confirm', 'text');
      confirm.autocomplete = 'off';
      confirm.spellcheck = false;
      const confirmLabel = make('span', 'rt-raffle-label');
      confirmWrap.append(confirmLabel, confirm);
      const results = make('section', 'rt-redact-results');
      results.hidden = true;
      const confirmation = make('section', 'rt-redact-confirmation');
      confirmation.hidden = true;
      confirmation.append(confirmWrap);
      body.append(intro, form, status, preview, confirmation, results);
      const cancel = make(
        'button',
        'button-medium button-secondary button inline-flex items-center justify-center px-md',
        'Cancel'
      );
      cancel.type = 'button';
      cancel.slot = 'secondary-button';
      const primary = make(
        'button',
        'button-medium button-primary button inline-flex items-center justify-center px-md',
        'Find matching items'
      );
      primary.type = 'button';
      primary.slot = 'primary-button';
      card.append(head, close, body, cancel, primary);
      dialog.append(card);
      document.body.append(dialog);
      // Below 640 px Reddit's card stacks its button group: Cancel moves to the leading slot, on the main action's line.
      // Phones: Reddit's own bottom sheet, as raffles use, switched live when the window changes.
      cancel.dataset.rtSlot = 'secondary-button';
      const media = globalThis.matchMedia?.('(max-width: 639px)'),
        footer = () => {
          const small = Boolean(media?.matches);
          cancel.slot = small ? 'tertiary-button' : 'secondary-button';
          dialog.classList.toggle('rt-raffle-sheet', small);
          card.setAttribute('appearance', small ? 'bottom-sheet' : 'modal');
        };
      footer();
      media?.addEventListener?.('change', footer);
      const state: RedactionState = (this.state = {
        media,
        onMedia: footer,
        dialog,
        h2,
        step,
        steps,
        intro,
        form,
        messageField,
        controls,
        dateButton,
        from,
        to,
        status,
        preview,
        confirmation,
        confirm,
        confirmWrap,
        confirmLabel,
        results,
        primary,
        cancel,
        username: '',
        items: new Map(),
        selection: null,
        phase: 'idle',
        controller: new AbortController(),
        finding: null,
        running: null,
        closeAsked: false
      });
      const requestClose = () => this.close();
      close.addEventListener('click', requestClose);
      cancel.addEventListener('click', () => {
        if (state.phase === 'confirming') {
          state.phase = 'previewed';
          state.confirm.value = '';
          this.showStep('review');
          this.syncSelection();
        } else if (state.phase === 'previewed') this.clearPreview();
        else if (state.phase === 'running') {
          state.stopController!.abort();
          state.status.textContent = 'Stopping after the current request…';
        } else requestClose();
      });
      dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        if (state.popup) this.closeFilter();
        else requestClose();
      });
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) requestClose();
      });
      // Any rule change invalidates the preview: the run must use exactly what was previewed.
      form.addEventListener('input', () => {
        if (['previewed', 'confirming', 'done'].includes(state.phase)) this.clearPreview();
        this.syncOperation();
      });
      form.addEventListener('submit', (event) => event.preventDefault());
      confirm.addEventListener('input', () => this.syncPrimary());
      primary.addEventListener('click', () => {
        if (state.phase === 'previewed') this.showConfirmation();
        else if (state.phase === 'confirming') this.runRedaction();
        else if (['idle', 'done', 'error'].includes(state.phase)) this.find();
      });
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute('open', '');
      }
      this.syncOperation();
      controls.kinds.button.focus({ preventScroll: true });
      return state;
    }
    close(force = false) {
      const state = this.state;
      if (!state) return;
      if (state.phase === 'running' && !force && !state.closeAsked) {
        state.closeAsked = true;
        state.status.textContent =
          'A run is in progress. Close again to stop it after the current request and close.';
        return;
      }
      this.closeFilter(false);
      state.rowObserver?.disconnect();
      state.media?.removeEventListener?.('change', state.onMedia);
      this.state = null;
      state.picker?.close(false);
      state.controller.abort();
      try {
        state.dialog.close();
      } catch {}
      state.dialog.remove();
    }
    syncOperation() {
      const s = this.state!,
        operation = this.rules().operation;
      s.messageField.hidden = operation === 'delete';
      s.intro.textContent =
        operation === 'overwrite'
          ? 'Replace the text of selected items without deleting them. Existing archives may still retain their earlier text.'
          : operation === 'delete'
            ? 'Delete selected items without overwriting their text. This can’t be undone, and existing archives may keep their copy.'
            : 'Overwrite selected items, then delete them. This can’t be undone, and existing archives may keep their copy.';
    }
    closeFilter(restore = true) {
      const s = this.state,
        p = s?.popup;
      if (!p) return;
      s.popup = null;
      clearTimeout(p.searchTimer);
      if (p.outside) document.removeEventListener('pointerdown', p.outside, true);
      if (p.focus) document.removeEventListener('focusin', p.focus);
      if (p.place) {
        window.removeEventListener('resize', p.place);
        window.removeEventListener('scroll', p.place, true);
      }
      if (p.follow) {
        s.dialog.removeEventListener('wheel', p.follow);
        s.dialog.removeEventListener('touchmove', p.follow);
      }
      p.button.setAttribute('aria-expanded', 'false');
      if (p.name === 'date') {
        s.picker?.close(false);
        if (restore && p.button.isConnected) p.button.focus({ preventScroll: true });
        return;
      }
      // The sheet gives the focus back itself.
      if (p.sheet) {
        p.sheet.close();
        return;
      }
      p.el.remove();
      if (restore && p.button.isConnected) p.button.focus({ preventScroll: true });
    }
    attachFilter(name: string, el: HTMLElement) {
      const s = this.state!,
        button = s.controls[name]!.button;
      el.hidden = false;
      el.id = 'rt-redact-filter-' + name;
      button.setAttribute('aria-controls', el.id);
      button.setAttribute('aria-expanded', 'true');
      const p: RedactionPopup = (s.popup = { name, el, button });
      p.place = () => this.positionFilter();
      p.outside = (event: Event) => {
        const path = event.composedPath();
        if (!path.includes(el) && !path.includes(button)) this.closeFilter(false);
      };
      p.focus = (event: Event) => {
        const path = event.composedPath();
        if (!path.includes(el) && !path.includes(button)) this.closeFilter(false);
      };
      document.addEventListener('pointerdown', p.outside, true);
      document.addEventListener('focusin', p.focus);
      window.addEventListener('resize', p.place);
      window.addEventListener('scroll', p.place, true);
      // The card scrolls inside Reddit's scrollbox (a shadow root), whose scroll events don't reach the page.
      p.follow = () => requestAnimationFrame(p.place!);
      s.dialog.addEventListener('wheel', p.follow, { passive: true });
      s.dialog.addEventListener('touchmove', p.follow, { passive: true });
      el.addEventListener(
        'keydown',
        (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            this.closeFilter();
            return;
          }
          if (event.key === 'Enter' && (event.target as Element).matches('input[type=search]')) {
            this.pickTyped(event, el);
            return;
          }
          if (
            !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) ||
            ((event.target as Element).matches('input') && !['ArrowDown', 'ArrowUp'].includes(event.key))
          )
            return;
          const rows = [...el.querySelectorAll<HTMLElement>('[role^=menuitem]:not([aria-disabled=true])')];
          if (!rows.length) return;
          event.preventDefault();
          event.stopPropagation();
          const at = rows.indexOf(document.activeElement as HTMLElement),
            next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? rows.length - 1
                  : at < 0
                    ? event.key === 'ArrowUp'
                      ? rows.length - 1
                      : 0
                    : (at + (event.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length;
          for (const row of rows) row.tabIndex = -1;
          rows[next]!.tabIndex = 0;
          rows[next]!.focus({ preventScroll: true });
        },
        true
      );
      this.positionFilter();
    }
    // Enter (a phone keyboard's Go) picks the community whose name was typed.
    pickTyped(event: KeyboardEvent, el: Element) {
      const term = (event.target as HTMLInputElement).value
          .trim()
          .replace(/^\/?r\//i, '')
          .toLowerCase(),
        row = [...el.querySelectorAll<HTMLElement>('[data-rt-sub-row]')].find(
          (row) => row.dataset.rtSubRow!.toLowerCase() === term
        );
      if (row) {
        event.preventDefault();
        event.stopPropagation();
        row.click();
      }
    }
    positionFilter() {
      const p = this.state?.popup;
      if (!p) return;
      if (!p.button.isConnected) {
        this.closeFilter(false);
        return;
      }
      const a = p.button.getBoundingClientRect(),
        width = Math.min(256, innerWidth - 16),
        height = 240;
      const below = innerHeight - a.bottom - 12,
        above = a.top - 12,
        up = below < Math.min(height, 240) && above > below,
        available = Math.max(80, up ? above : below),
        size = Math.min(height, available);
      p.el.style.width = width + 'px';
      p.el.style.maxHeight = size + 'px';
      p.el.style.left = Math.max(8, Math.min(a.left, innerWidth - width - 8)) + 'px';
      p.el.style.top =
        (up
          ? Math.max(8, a.top - Math.min(p.el.getBoundingClientRect().height || size, size) - 4)
          : a.bottom + 4) + 'px';
    }
    loadCommunityHistory(s: RedactionState) {
      if (s.historyPromise) return s.historyPromise;
      const refresh = () => {
        if (this.state === s) s.popup?.el!.rtRefresh?.();
      };
      const merge = (entries: RTSubredditCount[] | undefined) => {
        s.historyEntries ||= new Map();
        for (const entry of entries || []) {
          const name = X!.normalizeRules({ onlyIn: entry.key }).onlyIn[0];
          if (!name) continue;
          const old = s.historyEntries.get(name);
          s.historyEntries.set(name, {
            key: name,
            count: Math.max(old?.count || 0, Number(entry.count) || 0)
          });
        }
        refresh();
      };
      s.historyPromise = (async () => {
        const [base, settings] = await Promise.all([
          this.read(
            { action: 'community-suggestions', query: '' },
            { signal: s.controller.signal, timeout: 12000 }
          ),
          this.readSettings().catch(() => ({}) as Partial<RTSettings>)
        ]);
        if (this.state !== s) return;
        s.suggestionUsername = base.username;
        s.historyReady = true;
        s.historyFailed = Boolean(base.unavailable);
        merge(base.entries);
        const discovery = globalThis.RTDiscoveryDebug as
          | { context?: { username?: string }; subredditCounts?: () => { entries?: RTSubredditCount[] } }
          | undefined;
        if (discovery?.context?.username?.toLowerCase() === base.username?.toLowerCase())
          merge(discovery!.subredditCounts?.().entries);
        if (settings.archiveDiscovery && base.username) {
          const answers = await Promise.allSettled(
            ['post', 'comment'].map((kind) =>
              this.aggregate({ kind, author: base.username!, by: 'subreddit' })
            )
          );
          if (this.state !== s) return;
          const counts = new Map<string, number>();
          for (const answer of answers)
            if (answer.status === 'fulfilled' && answer.value?.ok)
              for (const bucket of answer.value.buckets || [])
                counts.set(bucket.key, (counts.get(bucket.key) || 0) + Number(bucket.count || 0));
          if (counts.size) s.historyFailed = false;
          merge([...counts].map(([key, count]) => ({ key, count })));
        }
      })().catch(() => {
        s.historyPromise = null;
        s.historyReady = true;
        s.historyFailed = true;
        refresh();
      });
      return s.historyPromise;
    }
    openFilter(name: string) {
      const s = this.state;
      if (!s) return;
      if (s.popup?.name === name) {
        this.closeFilter();
        return;
      }
      this.closeFilter(false);
      const menu = make('div', 'rt-redact-popover') as FilterMenuElement;
      menu.setAttribute('data-rt-feed-options', '');
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', s.controls[name]!.button.getAttribute('aria-label')!);
      const phone = this.phone(),
        rows: FilterChoiceRow[] = [],
        radio = ['kinds', 'operation', 'confirmationOperation'].includes(name),
        ctx = F!.plainContext((kind) => F!.svgIcon(kind), {
          role: radio ? 'menuitemradio' : 'menuitemcheckbox'
        });
      const change = (value: string) => {
        s.controls[name]!.input.value = value;
        s.controls[name]!.input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      if (radio) {
        const choices =
          name === 'kinds'
            ? [
                ['both', 'Posts and comments', 'collection'],
                ['posts', 'Posts only', 'text-post'],
                ['comments', 'Comments only', 'comment']
              ]
            : Object.keys(operations).map((value) => [value, operations[value]!, operationIcons[value]!]);
        for (const [value, label, icon] of choices) {
          const choose = () => {
            // Step 3: switch the action in place (the selection stays reviewed); the control is rebuilt, so focus the new one.
            if (name === 'confirmationOperation') {
              this.closeFilter(false);
              this.changeConfirmationOperation(value!);
              return;
            }
            change(value!);
            s.controls[name]!.caption.textContent = label!;
            this.syncControlIcon(name, icon!);
            this.closeFilter();
          };
          rows.push({ label: label!, icon: icon!, value: value!, choose });
          menu.append(
            F!.menuOption(ctx, {
              label: label!,
              icon: icon!,
              value: value!,
              checked: s.controls[name]!.input.value === value,
              onSelect: choose
            })
          );
        }
      } else {
        const picked = () => X!.normalizeRules({ onlyIn: s.controls[name]!.input.value }).onlyIn;
        const note = make('p', 'rt-redact-suggestion-status text-12 text-neutral-content-weak');
        note.setAttribute('role', 'status');
        const sync = () => {
          const counts = new Map<string, number>();
          for (const item of s.items.values())
            if (item.subreddit) counts.set(item.subreddit, (counts.get(item.subreddit) || 0) + 1);
          for (const entry of s.historyEntries?.values() || [])
            counts.set(entry.key, Math.max(counts.get(entry.key) || 0, entry.count));
          const entries: (RTSubredditCount & { matched?: boolean })[] = [...counts]
            .map(([key, count]) => ({ key, count }))
            .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
          for (const entry of menu.rtRemote || []) {
            const old = entries.find((e) => e.key.toLowerCase() === entry.key.toLowerCase());
            if (old) old.matched = true;
            else entries.push({ key: entry.key, count: 0, matched: true });
          }
          const term = panel.input.value.trim().replace(/^\/?r\//i, '');
          if (
            /^[a-z0-9_]{2,21}$/i.test(term) &&
            ![...counts.keys()].some((n) => n.toLowerCase() === term.toLowerCase())
          )
            counts.set(term, 0);
          if (counts.has(term) && !entries.some((e) => e.key.toLowerCase() === term.toLowerCase()))
            entries.push({ key: term, count: 0 });
          panel.render({ entries, picked: picked(), source: 'loaded' });
          note.textContent = menu.rtSearching
            ? 'Searching Reddit…'
            : !s.historyReady
              ? 'Loading your communities…'
              : s.historyFailed
                ? 'Activity suggestions unavailable. Search Reddit or enter a name.'
                : '';
          note.hidden = !note.textContent;
          s.controls[name]!.caption.textContent = picked().length
            ? picked().length === 1
              ? F!.subLabel(picked()[0]!)
              : n(picked().length) + ' communities'
            : name === 'onlyIn'
              ? 'All communities'
              : 'None excluded';
          const row = panel.list.querySelector<HTMLElement>('[role^=menuitem]');
          if (row) row.tabIndex = 0;
        };
        const panel = F!.subredditPanel({
          ctx,
          nativeHeader: true,
          clearLabel: name === 'neverIn' ? 'None excluded' : 'All communities',
          onClear: () => {
            change('');
            sync();
          },
          onToggle: (key) => {
            const next = picked(),
              at = next.findIndex((n) => n.toLowerCase() === key.toLowerCase());
            if (at >= 0) next.splice(at, 1);
            else next.push(key);
            change(next.join(','));
            sync();
            if (!phone) panel.input.focus({ preventScroll: true });
          }
        });
        panel.input.placeholder = 'Search or enter r/name';
        panel.input.title = 'Search communities or enter an exact r/name';
        panel.input.maxLength = 50;
        panel.input.addEventListener('input', () => {
          const p = s.popup;
          if (p?.el !== menu) return;
          clearTimeout(p.searchTimer);
          const query = panel.input.value.trim().replace(/^\/?r\//i, '');
          const generation = (p.queryGeneration = (p.queryGeneration || 0) + 1);
          menu.rtRemote = [];
          menu.rtSearching = query.length >= 2;
          sync();
          if (query.length < 2) return;
          p.searchTimer = setTimeout(async () => {
            try {
              const result = await this.read(
                { action: 'community-suggestions', query },
                { signal: s.controller.signal, timeout: 10000 }
              );
              if (this.state !== s || s.popup !== p || p.queryGeneration !== generation) return;
              menu.rtRemote = result.entries || [];
            } catch {
            } finally {
              if (this.state === s && s.popup === p && p.queryGeneration === generation) {
                menu.rtSearching = false;
                sync();
                this.positionFilter();
              }
            }
          }, 250);
        });
        menu.append(panel.el, note);
        sync();
        menu.rtCommunityPanel = panel;
        menu.rtNote = note;
        menu.rtRefresh = sync;
      }
      if (phone) {
        this.openSheet(name, menu, rows);
        if (menu.rtCommunityPanel) this.loadCommunityHistory(s);
        return;
      }
      s.dialog.append(menu);
      this.attachFilter(name, menu);
      const focus =
        menu.rtCommunityPanel?.input ||
        menu.querySelector<HTMLElement>('[aria-checked=true]') ||
        menu.querySelector<HTMLElement>('[role^=menuitem]');
      if (focus) {
        focus.tabIndex = 0;
        focus.focus({ preventScroll: true });
      }
      if (menu.rtCommunityPanel) this.loadCommunityHistory(s);
    }
    // Phones: the pull-up sheet the rest of the extension uses, in place of a menu beside the control.
    phone() {
      return Boolean(globalThis.RTFeedSheet && globalThis.matchMedia?.('(max-width: 767.98px)')?.matches);
    }
    openSheet(name: string, menu: FilterMenuElement, rows: FilterChoiceRow[]) {
      const s = this.state!,
        button = s.controls[name]!.button,
        p: RedactionPopup = (s.popup = { name, el: menu, button }),
        panel = menu.rtCommunityPanel;
      button.setAttribute('aria-expanded', 'true');
      p.sheet = globalThis.RTFeedSheet!.open({
        title: button.getAttribute('aria-label')!,
        modal: true,
        returnFocus: button,
        className: panel ? 'rt-redact-sheet-tall' : '',
        build: (body, ui) => {
          if (!panel) {
            for (const row of rows)
              ui.row({
                label: row.label,
                icon: F!.svgIcon(row.icon, 20),
                selected: s.controls[name]!.input.value === row.value,
                onSelect: row.choose
              });
            return;
          }
          // Several can be picked, so the sheet stays until Done; every choice is applied as it is made.
          const done = make('button', 'rt-fsheet-done', 'Done');
          done.type = 'button';
          done.addEventListener('click', () => this.closeFilter());
          panel.input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') this.pickTyped(event, panel.el);
          });
          panel.el.setAttribute('data-rt-feed-options', ''); // The menu's own row styles; the menu element stays behind.
          ui.lend(panel.el, () => {});
          body.append(menu.rtNote!, done);
        },
        onClose: () => {
          button.setAttribute('aria-expanded', 'false');
          clearTimeout(p.searchTimer);
          if (s.popup === p) s.popup = null;
        }
      });
    }
    openCalendar() {
      const state = this.state,
        Picker = globalThis.RCSDatePicker;
      if (!state || !Picker) return;
      if (state.picker?.open) {
        this.closeFilter();
        return;
      }
      this.closeFilter(false);
      const picker = (state.picker ||= Picker.hosted({
        label: 'Filter your posts and comments by date',
        anchor: () => state.dateButton,
        toggles: true,
        parent: () => state.dialog,
        onChange: (bounds) => {
          state.from.value = bounds!.from || '';
          state.to.value = bounds!.to || '';
          state.controls.date.caption.textContent = picker.applied.start ? picker.summary() : 'Any date';
          state.from.dispatchEvent(new Event('input', { bubbles: true }));
        },
        onClose: () => {
          state.dateButton.setAttribute('aria-expanded', 'false');
          if (state.popup?.name === 'date') state.popup = null;
        }
      }));
      state.popup = { name: 'date', el: picker.host!, button: state.dateButton };
      state.dateButton.setAttribute('aria-expanded', 'true');
      picker.show();
    }
    showStep(view: 'filters' | 'review' | 'confirm' | 'results') {
      const s = this.state!;
      s.form.hidden = view !== 'filters';
      s.intro.hidden = view !== 'filters';
      s.preview.hidden = view !== 'review';
      s.confirmation.hidden = view !== 'confirm';
      s.results.hidden = view !== 'results';
      s.h2.textContent = {
        filters: 'Redact your posts and comments',
        review: 'Review matching items',
        confirm: 'Confirm redaction',
        results: 'Redaction results'
      }[view];
      s.step.textContent = {
        filters: 'Step 1 of 3 · Choose filters',
        review: 'Step 2 of 3 · Review and select',
        confirm: 'Step 3 of 3 · Confirm',
        results: 'Run finished'
      }[view];
      const at = { filters: 0, review: 1, confirm: 2, results: 3 }[view];
      [...s.steps.children].forEach((bar, i) => {
        (bar as HTMLElement).dataset.state = i < at ? 'done' : i === at ? 'current' : 'todo';
      });
      s.cancel.textContent = {
        filters: 'Cancel',
        review: s.phase === 'finding' ? 'Cancel' : 'Back to filters',
        confirm: 'Back to selection',
        results: 'Close'
      }[view];
      s.h2.tabIndex = -1;
      s.h2.focus({ preventScroll: true });
    }
    rules() {
      const state = this.state!;
      return X!.normalizeRules(Object.fromEntries(new FormData(state.form).entries()));
    }
    clearPreview() {
      const state = this.state!;
      state.rowObserver?.disconnect();
      state.phase = 'idle';
      state.selection = null;
      state.preview.replaceChildren();
      state.confirmWrap.hidden = true;
      state.confirm.value = '';
      state.primary.textContent = 'Find matching items';
      state.primary.classList.remove('rt-redact-danger');
      state.status.textContent = '';
      this.showStep('filters');
      this.syncPrimary();
    }
    syncPrimary() {
      const state = this.state;
      if (!state) return;
      if (state.phase === 'previewed') state.primary.disabled = !state.selection!.matches.length;
      else if (state.phase === 'confirming') {
        const count = state.selection!.matches.length,
          text = state.selection!.rules.text,
          invalid = state.selection!.rules.operation !== 'delete' && (!text.trim() || text.length > 1000);
        state.primary.disabled =
          !count || invalid || !X!.confirmed(state.confirm.value, count, state.selection!.rules.operation);
      } else state.primary.disabled = ['finding', 'running'].includes(state.phase);
    }
    // B2/B3: confirm the account, read your own lists (several sorts, union by ID), then select.
    async find() {
      const state = this.state;
      if (!state) return;
      const signal = state.controller.signal,
        current = () => this.state === state && !signal.aborted;
      const rules = this.rules();
      if (rules.operation !== 'delete' && !state.form.elements.text.value.trim()) {
        state.status.textContent = 'Enter a replacement message before finding matches.';
        state.status.dataset.error = 'true';
        return;
      }
      if (rules.from != null && rules.to != null && rules.from > rules.to) {
        state.status.textContent = 'The start date must be on or before the end date.';
        state.status.dataset.error = 'true';
        return;
      }
      this.closeFilter(false);
      state.phase = 'finding';
      state.form.inert = true;
      const loading = make('div', 'rt-redact-loading');
      loading.append(make('shreddit-loading'));
      loading.setAttribute('aria-label', 'Finding matching items');
      state.preview.replaceChildren(loading);
      this.showStep('review');
      state.primary.textContent = 'Finding matching items…';
      this.syncPrimary();
      state.status.textContent = 'Confirming your account…';
      try {
        const me = await this.read({ action: 'redact-identity' }, { signal });
        if (!current()) return;
        if (!me.canWrite)
          throw Error(
            'Reddit didn’t provide the token needed to edit or delete. Reload the page and try again.'
          );
        state.items.clear();
        state.limited = false;
        state.failures = [];
        state.unread = 0;
        state.username = me.username!;
        state.status.textContent = 'Finding your posts and comments…';
        const bounded = rules.from != null || rules.to != null;
        const sources = bounded
          ? ([
              [
                rules.kinds === 'comments' ? 'comments' : rules.kinds === 'posts' ? 'submitted' : 'overview',
                'new'
              ]
            ] as const)
          : SOURCES;
        let successful = 0;
        for (const [source, sort] of sources) {
          if (
            (rules.kinds === 'posts' && source === 'comments') ||
            (rules.kinds === 'comments' && source === 'submitted')
          )
            continue;
          let after: string | null = null;
          const cursors = new Set<string>();
          try {
            for (let page = 0; page < PAGES_PER_LIST; page++) {
              const result = await this.read(
                {
                  action: 'redact-list',
                  username: state.username,
                  source,
                  sort,
                  after,
                  native: true
                },
                { signal }
              );
              if (!current()) return;
              successful++;
              state.unread! += Number(result.unread) || 0;
              for (const item of result.items || [])
                if (!state.items.has(item.fullname)) state.items.set(item.fullname, item);
              state.status.textContent = 'Finding your posts and comments… ' + n(state.items.size) + ' found';
              // Only newest-first lists are chronological. Top/controversial pages may still contain newer matches.
              if (
                sort === 'new' &&
                rules.from != null &&
                result.items?.some((item) => !item.pinned && item.created < rules.from!)
              )
                break;
              after = result.hasMore ? result.after! : null;
              if (!after || cursors.has(after)) break;
              cursors.add(after);
              if (page === PAGES_PER_LIST - 1) state.limited = true;
            }
          } catch (error) {
            if (!current()) return;
            state.failures!.push(String((error as Error).message).replace(/\.$/, ''));
          }
        }
        if (!successful && state.failures!.length) throw Error(state.failures!.join('; '));
        state.selection = X!.select([...state.items.values()], rules);
        state.phase = 'previewed';
        this.renderPreview();
      } catch (error) {
        if (current()) {
          state.phase = 'error';
          state.status.textContent =
            'Couldn’t find your items: ' + String((error as Error).message).replace(/\.$/, '') + '.';
          state.status.dataset.error = 'true';
        }
      } finally {
        if (current()) {
          state.form.inert = false;
          if (state.phase === 'error') {
            this.showStep('filters');
            state.primary.textContent = 'Find matching items';
          } else delete state.status.dataset.error;
          this.syncPrimary();
        }
      }
    }
    renderPreview() {
      const state = this.state!,
        sel = state.selection!,
        count = sel.matches.length;
      state.status.textContent =
        n(count) +
        ' ' +
        (count === 1 ? 'item matches' : 'items match') +
        ' (' +
        n(sel.posts) +
        ' ' +
        (sel.posts === 1 ? 'post' : 'posts') +
        ', ' +
        n(sel.comments) +
        ' ' +
        (sel.comments === 1 ? 'comment' : 'comments') +
        ') out of ' +
        n(sel.found) +
        ' found' +
        (sel.oldest ? ' · oldest found: ' + dateText(sel.oldest) : '') +
        ' · Reddit may not list older items';
      if (state.limited) state.status.append(' · Discovery limit reached; more items may exist.');
      if (state.failures?.length)
        state.status.append(
          ' · Incomplete discovery: ' +
            state.failures.join('; ') +
            '. Only the items found are available below.'
        );
      if (state.unread)
        state.status.append(
          ' · Incomplete discovery: ' +
            n(state.unread) +
            ' ' +
            (state.unread === 1 ? 'item could' : 'items could') +
            ' not be read and ' +
            (state.unread === 1 ? 'was' : 'were') +
            ' excluded.'
        );
      state.status.dataset.incomplete = String(
        Boolean(state.limited || state.failures?.length || state.unread)
      );
      state.candidates = [...sel.matches];
      state.selected = new Set(sel.matches.map((item) => item.fullname));
      state.visibleRows = 0;
      state.rowObserver?.disconnect();
      const sections = make('div', 'rt-redact-sections');
      state.groups = [];
      const observers: IntersectionObserver[] = [];
      state.rowObserver = { disconnect: () => observers.forEach((observer) => observer.disconnect()) };
      for (const [kind, label] of [
        ['post', 'Posts'],
        ['comment', 'Comments']
      ] as const) {
        const items = state.candidates.filter((item) => item.kind === kind);
        if (!items.length) continue;
        const section = make('section', 'rt-redact-section');
        section.dataset.rtRedactKind = kind;
        const head = make('div', 'rt-redact-section-head'),
          heading = make('h3', 'text-14 font-semibold m-0', label),
          selected = make('span', 'text-12 text-neutral-content-weak');
        heading.id = 'rt-redact-' + kind + '-heading';
        section.setAttribute('aria-labelledby', heading.id);
        head.append(heading, selected);
        const list = make('ul', 'rt-redact-rows');
        list.setAttribute('aria-label', 'Select ' + label.toLowerCase() + ' to redact');
        const tail = make('li', 'rt-redact-tail');
        tail.setAttribute('aria-hidden', 'true');
        list.append(tail);
        const group: PreviewGroup = { kind, items, list, tail, selected, visible: 0 };
        state.groups.push(group);
        section.append(head, list);
        sections.append(section);
        list.addEventListener(
          'scroll',
          () => {
            if (list.clientHeight > 0 && list.scrollTop + list.clientHeight >= list.scrollHeight - 120)
              this.appendRows(group);
          },
          { passive: true }
        );
      }
      state.list = state.groups[0]?.list;
      state.tail = state.groups[0]?.tail;
      state.selectionCount = make('p', 'text-14 font-semibold m-0');
      state.selectAll = make(
        'button',
        'button-small button-secondary button inline-flex items-center justify-center px-md',
        'Deselect all'
      );
      state.selectAll.type = 'button';
      state.selectAll.addEventListener('click', () => {
        if (state.selected!.size === state.candidates!.length) state.selected!.clear();
        else for (const item of state.candidates!) state.selected!.add(item.fullname);
        for (const box of sections.querySelectorAll<HTMLInputElement>('input[type=checkbox]'))
          box.checked = state.selected!.has(box.value);
        this.syncSelection();
      });
      const tools = make('div', 'rt-redact-review-tools');
      tools.append(state.selectionCount, state.selectAll);
      const backup = make(
        'button',
        'button-small button-secondary button inline-flex items-center justify-center px-md',
        'Download a copy'
      );
      backup.type = 'button';
      backup.addEventListener('click', () => this.download());
      state.preview.replaceChildren(tools, sections, backup);
      for (const group of state.groups) {
        this.appendRows(group);
        if (typeof IntersectionObserver === 'function') {
          group.observer = new IntersectionObserver(
            (entries) => {
              if (this.state !== state) return;
              for (const entry of entries)
                if (entry.isIntersecting) {
                  if (entry.target === group.tail) this.appendRows(group);
                  else {
                    group.observer!.unobserve(entry.target);
                    F!.loadIcon(entry.target);
                  }
                }
            },
            { root: group.list, rootMargin: '120px' }
          );
          observers.push(group.observer);
          if (!group.tail.hidden) group.observer.observe(group.tail);
          for (const icon of group.list.querySelectorAll('[data-rt-community]')) group.observer.observe(icon);
        }
      }
      this.showStep('review');
      this.syncSelection();
      if (!count) {
        state.status.append(' · Go back to adjust your filters.');
        state.primary.disabled = true;
      }
    }
    appendRows(group = this.state?.groups?.[0]) {
      const state = this.state;
      if (
        !state ||
        !group ||
        !state.groups!.includes(group) ||
        state.phase !== 'previewed' ||
        group.visible >= group.items.length
      )
        return;
      const end = Math.min(group.visible + PREVIEW_ROWS, group.items.length);
      for (const item of group.items.slice(group.visible, end)) {
        const li = make('li', 'rt-redact-row'),
          content = make('div', 'rt-redact-item'),
          text = (item.kind === 'post' ? item.title : item.body) || '(no text)';
        const checkbox = make('input');
        checkbox.type = 'checkbox';
        checkbox.value = item.fullname;
        checkbox.checked = state.selected!.has(item.fullname);
        checkbox.setAttribute('aria-label', 'Select ' + item.kind + ': ' + text.slice(0, 100));
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) state.selected!.add(item.fullname);
          else state.selected!.delete(item.fullname);
          this.syncSelection();
        });
        const meta = make(
          'span',
          'text-12 text-neutral-content-weak',
          (item.kind === 'post' ? 'Post' : 'Comment') +
            ' · ' +
            F!.subLabel(item.subreddit!) +
            ' · ' +
            dateText(item.created) +
            ' · ' +
            n(item.score) +
            ' votes' +
            (X!.overwritable(item) ? '' : ' · delete only')
        );
        const title = make('label', 'rt-redact-excerpt', text.length > 220 ? text.slice(0, 219) + '…' : text);
        checkbox.id = 'rt-redact-select-' + item.fullname;
        title.htmlFor = checkbox.id;
        const link = make('a', 'rt-redact-link', 'View on Reddit');
        link.href = item.permalink || '#';
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        const icon = F!.communityIcon(item.subreddit!, 24),
          metaRow = make('div', 'rt-redact-meta');
        metaRow.append(icon, meta);
        content.append(metaRow, title);
        if (group.observer) group.observer.observe(icon);
        else if (typeof IntersectionObserver !== 'function') F!.loadIcon(icon);
        const fullText =
          item.kind === 'post' ? [item.title, item.body].filter(Boolean).join('\n\n') : item.body;
        if (fullText && fullText !== title.textContent) {
          const collapsed = title.textContent,
            expand = make('button', 'rt-redact-expand', 'Read full text');
          expand.type = 'button';
          expand.setAttribute('aria-expanded', 'false');
          title.id = 'rt-redact-text-' + item.fullname;
          expand.setAttribute('aria-controls', title.id);
          expand.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const open = expand.getAttribute('aria-expanded') !== 'true';
            title.textContent = open ? fullText : collapsed;
            expand.setAttribute('aria-expanded', String(open));
            expand.textContent = open ? 'Read less' : 'Read full text';
          });
          content.append(expand);
        }
        content.append(link);
        li.append(checkbox, content);
        group.list.insertBefore(li, group.tail);
      }
      group.visible = end;
      state.visibleRows = state.groups!.reduce((sum, entry) => sum + entry.visible, 0);
      group.tail.hidden = end >= group.items.length;
      if (group.tail.hidden) group.observer?.unobserve(group.tail);
    }
    syncSelection() {
      const state = this.state!,
        sel = state.selection!;
      sel.matches = state.candidates!.filter((item) => state.selected!.has(item.fullname));
      sel.posts = sel.matches.filter((item) => item.kind === 'post').length;
      sel.comments = sel.matches.length - sel.posts;
      for (const group of state.groups || [])
        group.selected.textContent =
          n(group.items.filter((item) => state.selected!.has(item.fullname)).length) +
          ' of ' +
          n(group.items.length) +
          ' selected';
      state.selectionCount!.textContent =
        n(sel.matches.length) + ' of ' + n(state.candidates!.length) + ' selected';
      state.selectAll!.textContent =
        state.selected!.size === state.candidates!.length ? 'Deselect all' : 'Select all';
      state.confirm.value = '';
      state.primary.textContent =
        'Review ' + n(sel.matches.length) + ' selected ' + (sel.matches.length === 1 ? 'item' : 'items');
      state.primary.classList.remove('rt-redact-danger');
      this.syncPrimary();
    }
    showConfirmation() {
      const state = this.state;
      if (!state || !state.selection!.matches.length) return;
      state.phase = 'confirming';
      state.confirmWrap.hidden = false;
      state.confirm.value = '';
      this.renderConfirmation();
      this.showStep('confirm');
      this.syncPrimary();
      state.confirm.focus({ preventScroll: true });
    }
    // The action and message stay editable on the confirmation screen; the reviewed selection is kept.
    changeConfirmationOperation(value: string) {
      const state = this.state,
        sel = state?.selection;
      if (!state || !sel || state.phase !== 'confirming') return;
      sel.rules.operation = value;
      state.form.elements.operation.value = value;
      const control = state.controls.operation;
      if (control) {
        control.input.value = value;
        control.caption.textContent = operations[value] || value;
        this.syncControlIcon('operation', operationIcons[value]);
      }
      this.syncOperation();
      sel.matches = state.candidates!.filter(
        (item) => state.selected!.has(item.fullname) && (value !== 'overwrite' || X!.overwritable(item))
      );
      sel.posts = sel.matches.filter((item) => item.kind === 'post').length;
      sel.comments = sel.matches.length - sel.posts;
      state.confirm.value = '';
      this.renderConfirmation();
      this.syncPrimary();
      state.status.textContent = sel.matches.length
        ? ''
        : 'No selected items can be ' +
          (value === 'delete' ? 'deleted' : 'overwritten') +
          ' with this action.';
      state.controls.confirmationOperation?.button.focus({ preventScroll: true });
    }
    // A menu control's leading icon follows its chosen value.
    syncControlIcon(name: string, icon: string | undefined) {
      const button = this.state?.controls[name]?.button,
        lead = button?.firstElementChild,
        next = icon && F!.svgIcon(icon, 20);
      if (lead?.tagName?.toLowerCase() === 'svg' && next) lead.replaceWith(next);
    }
    renderConfirmation() {
      const state = this.state!,
        sel = state.selection!,
        count = sel.matches.length,
        operation = sel.rules.operation;
      state.confirmLabel.textContent = 'Type “' + X!.confirmation(count, operation) + '” to confirm';
      state.confirm.placeholder = X!.confirmation(count, operation);
      const action =
        operation === 'overwrite'
          ? 'Their text will be replaced; the items will remain on Reddit.'
          : operation === 'delete'
            ? 'These items will be permanently deleted without overwriting.'
            : 'These items will be overwritten where possible, then permanently deleted.';
      const summary = make(
        'p',
        'text-14 m-0',
        'u/' +
          state.username +
          ' · ' +
          n(sel.posts) +
          ' ' +
          (sel.posts === 1 ? 'post' : 'posts') +
          ' and ' +
          n(sel.comments) +
          ' ' +
          (sel.comments === 1 ? 'comment' : 'comments') +
          ' selected. ' +
          action +
          (state.limited || state.failures?.length || state.unread
            ? ' Discovery was incomplete; this run includes only the selected items found.'
            : '')
      );
      // The same menu control as step 1's Action; its value lives outside the form so a change never clears the review.
      const operationField = make('div', 'rt-raffle-field'),
        button = make('button', 'rt-redact-control'),
        caption = make('span', 'rt-redact-control-value', operations[operation] || operation),
        hidden = make('input');
      button.type = 'button';
      button.dataset.rtRedactFilter = 'confirmationOperation';
      button.setAttribute('aria-label', 'Action for the selected items');
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
      button.append(
        F!.svgIcon(operationIcons[operation] || 'collection', 20)!,
        caption,
        F!.svgIcon('caret-down', 16)!
      );
      hidden.type = 'hidden';
      hidden.name = 'confirmationOperation';
      hidden.value = operation;
      button.addEventListener('click', () => this.openFilter('confirmationOperation'));
      state.controls.confirmationOperation = { button, caption, input: hidden };
      operationField.append(make('span', 'rt-raffle-label', 'Action'), button, hidden);
      const children: HTMLElement[] = [summary, operationField];
      if (operation !== 'delete') {
        const replacement = make('label', 'rt-raffle-field'),
          editor = make('textarea', 'rt-redact-area rt-redact-replacement-editor'),
          hint = make(
            'span',
            'rt-raffle-hint',
            'Edit this message here. Changing it clears the typed confirmation.'
          );
        state.replacementEditor = editor;
        editor.rows = 3;
        editor.maxLength = 1000;
        editor.value = sel.rules.text;
        editor.name = 'confirmationMessage';
        editor.setAttribute('aria-label', 'Replacement message');
        hint.id = 'rt-redact-message-hint';
        editor.setAttribute('aria-describedby', hint.id);
        editor.setAttribute('aria-invalid', String(!editor.value.trim() || editor.value.length > 1000));
        editor.addEventListener('input', () => {
          if (this.state !== state || state.phase !== 'confirming') return;
          sel.rules.text = editor.value;
          state.form.elements.text.value = editor.value;
          state.confirm.value = '';
          const invalid = !editor.value.trim() || editor.value.length > 1000;
          editor.setAttribute('aria-invalid', String(invalid));
          hint.textContent = invalid
            ? 'Enter a replacement message of 1–1,000 characters.'
            : 'Edit this message here. Changing it clears the typed confirmation.';
          this.syncPrimary();
        });
        replacement.append(make('span', 'rt-raffle-label', 'Replacement message'), editor, hint);
        children.push(replacement);
      } else state.replacementEditor = null;
      children.push(state.confirmWrap);
      state.confirmation.replaceChildren(...children);
      state.primary.textContent =
        (operation === 'overwrite'
          ? 'Overwrite'
          : operation === 'delete'
            ? 'Delete'
            : 'Overwrite and delete') +
        ' ' +
        n(count) +
        ' ' +
        (count === 1 ? 'item' : 'items');
      state.primary.classList.add('rt-redact-danger');
    }
    download() {
      const state = this.state;
      if (!state?.selection) return;
      const data = JSON.stringify(
        {
          account: state.username,
          exportedAt: new Date().toISOString(),
          items: state.selection.matches.map(
            ({ fullname, kind, subreddit, created, score, title, body, permalink }) => ({
              fullname,
              kind,
              subreddit,
              created,
              score,
              title,
              body,
              permalink: permalink ? 'https://www.reddit.com' + permalink : ''
            })
          )
        },
        null,
        2
      );
      const url = URL.createObjectURL(new Blob([data], { type: 'application/json' })),
        a = make('a');
      a.href = url;
      a.download = 'reddit-' + state.username + '-redaction-copy.json';
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    // B4–B6
    async runRedaction() {
      const state = this.state;
      if (!state || state.phase !== 'confirming') return;
      const items = [...state.selection!.matches],
        rules = state.selection!.rules;
      if (
        !X!.confirmed(state.confirm.value, items.length, rules.operation) ||
        (rules.operation !== 'delete' && (!rules.text.trim() || rules.text.length > 1000))
      )
        return;
      state.phase = 'running';
      state.form.inert = true;
      state.preview.inert = true;
      state.confirm.disabled = true;
      state.primary.textContent = 'Redacting…';
      this.syncPrimary();
      state.cancel.textContent = 'Stop';
      if (state.replacementEditor) state.replacementEditor.disabled = true;
      const signal = state.controller.signal;
      state.stopController = new AbortController();
      const stopOnClose = () => state.stopController!.abort();
      signal.addEventListener('abort', stopOnClose, { once: true });
      const combined = state.stopController.signal;
      const write = async (item: RedactionItem, step: string, text: string) => {
        // No abort signal: Stop and Close take effect after the current request, so Reddit's answer is never lost.
        const r = await this.read(
          { action: 'redact-item', fullname: item.fullname, step, text, username: state.username },
          { timeout: 30000 }
        );
        return {
          ok: r.written === true,
          rateLimited: r.rateLimited === true,
          retryAfterMs: r.retryAfterMs,
          error: r.reason
        };
      };
      state.status.textContent = 'Starting… about ' + X!.minutesLeft(items, rules.operation) + ' min';
      const result = await X!.run(items, rules, {
        write,
        sleep: this.sleep,
        signal: combined,
        onProgress: ({ done, failed, total }) => {
          if (this.state === state)
            state.status.textContent =
              'Done ' +
              n(done) +
              ' of ' +
              n(total) +
              ' · ' +
              n(failed) +
              ' failed · about ' +
              X!.minutesLeft(items.slice(done + failed), rules.operation) +
              ' min left';
        }
      });
      signal.removeEventListener('abort', stopOnClose);
      if (this.state !== state) return;
      state.phase = 'done';
      state.form.inert = false;
      state.preview.inert = false;
      state.confirm.disabled = false;
      state.cancel.textContent = 'Close';
      state.closeAsked = false;
      if (state.replacementEditor) state.replacementEditor.disabled = false;
      this.renderResults(result, items.length);
      this.showStep('results');
      this.syncPrimary();
      state.primary.textContent = 'Find matching items';
      state.primary.classList.remove('rt-redact-danger');
      state.confirmWrap.hidden = true;
    }
    renderResults(result: RedactionRunResult, total: number) {
      const state = this.state!,
        box = state.results;
      box.replaceChildren();
      box.hidden = false;
      const verb = state.selection!.rules.operation === 'overwrite' ? 'Overwritten' : 'Deleted';
      state.status.textContent =
        verb +
        ' ' +
        n(result.done.length) +
        ' of ' +
        n(total) +
        '. ' +
        n(result.failed.length + result.overwrittenOnly.length) +
        ' failed.' +
        (result.stopped ? ' ' + result.stopped : '') +
        (result.remaining ? ' ' + n(result.remaining) + ' not processed.' : '');
      const group = (title: string, entries: { item: RedactionItem; error: string | undefined }[]) => {
        if (!entries.length) return;
        box.append(make('h3', 'text-14 font-semibold m-0 text-neutral-content-strong', title));
        const ul = make('ul', 'rt-redact-rows');
        for (const { item, error } of entries.slice(0, 200)) {
          const li = make('li', 'rt-redact-row'),
            a = make(
              'a',
              'rt-redact-link',
              (item.kind === 'post' ? item.title : item.body!.split('\n')[0]) || item.fullname
            );
          a.href = item.permalink || '#';
          a.target = '_blank';
          a.rel = 'noopener';
          li.append(a, make('span', 'text-12 text-neutral-content-weak', error));
          ul.append(li);
        }
        box.append(ul);
      };
      group(
        verb + ' items',
        result.done.map((item) => ({ item, error: verb }))
      );
      group('Failed', result.failed);
      group('Text overwritten, delete failed', result.overwrittenOnly);
      state.preview.hidden = true;
      state.selection = null;
    }
  }
  globalThis.RTRedaction = Object.freeze({ Redaction, FRAGMENT });
})();
