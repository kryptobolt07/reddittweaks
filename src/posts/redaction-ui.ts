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
import { installMethods } from '../core/install-methods';
import { env } from './redaction/env';
import { FRAGMENT } from './redaction/helpers';
import { filterMethods } from './redaction/filter-methods';
import { previewMethods } from './redaction/preview-methods';
import { runMethods } from './redaction/run-methods';
import {
  PREVIEW_ROWS,
  closeIcon,
  dateText,
  make,
  n,
  operations,
  settingsRead,
  sleepFor
} from './redaction/helpers';
import type {
  AggregateReply,
  RedactionControl,
  RedactionForm,
  RedactionModelApi,
  RedactionOptions,
  RedactionRead,
  RedactionSleep,
  RedactionState
} from './redaction/types';

type FilterMethods = typeof filterMethods;
type PreviewMethods = typeof previewMethods;
type RunMethods = typeof runMethods;

export interface Redaction extends FilterMethods, PreviewMethods, RunMethods {}
export class Redaction {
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
        button.append(env.F.svgIcon(icon, 20)!, caption, env.F.svgIcon('caret-down', 16)!);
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
        area('text', env.X.DEFAULT_TEXT),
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
            env.F!.subLabel(item.subreddit!) +
            ' · ' +
            dateText(item.created) +
            ' · ' +
            n(item.score) +
            ' votes' +
            (env.X!.overwritable(item) ? '' : ' · delete only')
        );
        const title = make('label', 'rt-redact-excerpt', text.length > 220 ? text.slice(0, 219) + '…' : text);
        checkbox.id = 'rt-redact-select-' + item.fullname;
        title.htmlFor = checkbox.id;
        const link = make('a', 'rt-redact-link', 'View on Reddit');
        link.href = item.permalink || '#';
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        const icon = env.F!.communityIcon(item.subreddit!, 24),
          metaRow = make('div', 'rt-redact-meta');
        metaRow.append(icon, meta);
        content.append(metaRow, title);
        if (group.observer) group.observer.observe(icon);
        else if (typeof IntersectionObserver !== 'function') env.F!.loadIcon(icon);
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
}

installMethods(Redaction, filterMethods, previewMethods, runMethods);

(() => {
  'use strict';
  if (globalThis.RTRedaction) return;

  env.X = globalThis.RTRedactionModel as RedactionModelApi;
  env.F = globalThis.RTFeedFilters as RTFeedFiltersApi;
  if (!env.X || !env.F) return;

  globalThis.RTRedaction = Object.freeze({ Redaction, FRAGMENT });
})();
