import type {
  DialogShell,
  DrawMode,
  DrawOption,
  RaffleDialog,
  RafflePost,
  RaffleView
} from '../raffle-ui-types';
import { CLOSE, type GLYPHS, MOBILE } from './constants';
import type { Raffle } from './controller';
import { env } from './env';
import { afterPaint, glyph, icon, make } from './helpers';

export const dialogMethods = {
  /* --- Dialog (docs/raffle-spec.md B2–B7). Three screens in Reddit's rpl-modal-card: rules, winners, message.
     Two ways to draw, chosen at the top: a public draw on Reddit Raffler (permanent results page, one per post) or a
     private draw here (not recorded, can be redone). Rules use Reddit's settings rows (FINDINGS.md). Revised
     2026-11-15 after an independent review (clear choice, one main action, exists-state, phone fixes, a11y). */
  createDialogShell(this: Raffle, post: RafflePost, trigger: HTMLElement | null): DialogShell {
    const media = globalThis.matchMedia?.(MOBILE),
      narrow = media?.matches === true;
    const dialog = make('dialog', 'rt-raffle-dialog' + (narrow ? ' rt-raffle-sheet' : ''));
    dialog.dataset.rtRaffle = 'dialog';
    dialog.setAttribute('aria-labelledby', 'rt-raffle-title');
    const card = make('rpl-modal-card', 'rt-raffle-card');
    card.setAttribute('appearance', narrow ? 'bottom-sheet' : 'modal');
    // Header: the post as a small kicker above the title (the redaction dialog uses the same header).
    const head = make('div', 'rt-dialog-head');
    head.slot = 'title';
    const h2 = make('h2', 'rt-dialog-title m-0 text-neutral-content-strong', 'Run a raffle');
    h2.id = 'rt-raffle-title';
    h2.tabIndex = -1;
    h2.setAttribute('autofocus', '');
    const postLine = make('p', 'rt-dialog-kicker rt-raffle-post m-0');
    if (post.subreddit)
      postLine.append(
        make('span', 'rt-raffle-post-sub', 'r/' + post.subreddit),
        make('span', 'rt-raffle-post-dot', '•')
      );
    postLine.append(make('span', 'rt-raffle-post-title', post.title || 'Post ' + post.id));
    head.append(postLine, h2);
    const close = make(
      'button',
      'rt-dialog-close button-small button-secondary icon items-center justify-center button inline-flex'
    );
    close.type = 'button';
    close.slot = 'close-button';
    close.setAttribute('aria-label', 'Close');
    close.append(icon(CLOSE, 16));
    card.append(head, close);
    dialog.append(card);
    close.addEventListener('click', () => this.close());
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (this.dialog?.popup) this.closeUsers();
      else this.close();
    });
    // A stray click on the dim backdrop never throws away results or interrupts sending.
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog && !this.dialog?.result && !this.dialog?.chat?.sending) this.close();
    });
    return { dialog, card, h2, media, narrow, trigger };
  },
  showDialog(this: Raffle, shell: DialogShell) {
    document.body.append(shell.dialog);
    try {
      shell.dialog.showModal();
    } catch {
      shell.dialog.setAttribute('open', '');
    }
    // Focus the heading instead of opening the phone keyboard.
    if (document.activeElement !== shell.h2) shell.h2.focus({ preventScroll: true });
  },
  openFromMenu(this: Raffle, post: RafflePost, trigger: HTMLElement | null, item: HTMLElement) {
    if (this.pendingDialog?.item === item) return;
    this.close(true);
    const shell = this.createDialogShell(post, trigger);
    shell.item = item;
    const skeleton = make('div', 'rt-raffle-body rt-raffle-loading rt-skeleton');
    skeleton.dataset.rtRaffle = 'loading';
    skeleton.setAttribute('role', 'status');
    skeleton.setAttribute('aria-label', 'Loading raffle options');
    for (const width of ['76%', '53%', '89%', '62%']) {
      const line = make('span', 'rt-skeleton-line rt-skeleton-fallback');
      line.style.width = width;
      line.setAttribute('aria-hidden', 'true');
      skeleton.append(line);
    }
    shell.card.append(skeleton);
    shell.dialog.setAttribute('aria-busy', 'true');
    this.pendingDialog = shell;
    item.setAttribute('data-rt-raffle-opening', '');
    const sheet = item.closest('#post-overflow-menu-bottom-sheet');
    shell.cancel = afterPaint(() => {
      if (this.pendingDialog !== shell) return;
      if (!item.isConnected || (sheet && !sheet.contains(item))) {
        this.close(true);
        return;
      }
      item.removeAttribute('data-rt-raffle-opening');
      if (trigger?.getAttribute('aria-expanded') === 'true') trigger.click();
      this.showDialog(shell);
      shell.cancel = afterPaint(() => {
        if (this.pendingDialog !== shell) return;
        this.pendingDialog = null;
        skeleton.remove();
        shell.dialog.removeAttribute('aria-busy');
        this.open(post, trigger, shell);
      });
    });
  },
  open(this: Raffle, post: RafflePost, trigger: HTMLElement | null = null, shell: DialogShell | null = null) {
    if (!shell) {
      this.close(true);
      shell = this.createDialogShell(post, trigger);
    }
    const { dialog, card, h2, media, narrow } = shell;
    const body = make('div', 'rt-raffle-body');
    // One polite live region for announcements that matter (reading done, errors, copy, sending), not every keystroke.
    const announce = make('p', 'rt-raffle-sr');
    announce.setAttribute('role', 'status');
    announce.setAttribute('aria-live', 'polite');
    // Rules screen.
    const rulesView = make('div', 'rt-raffle-view');
    rulesView.dataset.rtRaffleView = 'rules';
    const chooser = make('div', 'rt-raffle-choice');
    chooser.setAttribute('role', 'radiogroup');
    chooser.setAttribute('aria-label', 'How to draw');
    const option = (
      value: DrawMode,
      title: string,
      caption: string,
      symbol: keyof typeof GLYPHS
    ): DrawOption => {
      const label = make('label', 'rt-raffle-option');
      label.dataset.rtMode = value;
      const radio = make('input');
      radio.type = 'radio';
      radio.name = 'rt-raffle-draw';
      radio.value = value;
      const text = make('span', 'rt-raffle-option-text');
      const titleRow = make('span', 'rt-raffle-option-head');
      const mark = make('span', 'rt-raffle-option-icon');
      mark.append(glyph(symbol, 18));
      titleRow.append(mark, make('span', 'rt-raffle-option-title', title));
      text.append(titleRow, make('span', 'rt-raffle-option-caption', caption));
      label.append(radio, text);
      chooser.append(label);
      return { label, radio };
    };
    // Two equal cards with one short line each; Reddit Raffler's status (sign-in, existing raffle) sits under both.
    const publicOption = option('public', 'Public draw', 'Results page anyone can check', 'globe');
    const privateOption = option('private', 'Private draw', 'Only you see the winners', 'lock');
    publicOption.sub = make('p', 'rt-raffle-raffler-state m-0');
    const status = make('p', 'rt-raffle-status m-0');
    const progress = make('div', 'rt-raffle-progress');
    progress.setAttribute('aria-hidden', 'true');
    progress.append(make('span'));
    const statusBox = make('div', 'rt-raffle-status-card');
    statusBox.append(status, progress);
    const form = make('form', 'rt-raffle-form');
    form.noValidate = true;
    const symbolBox = (name: keyof typeof GLYPHS) => {
      const box = make('span', 'rt-raffle-row-icon');
      box.append(glyph(name, 18));
      return box;
    };
    const row = (
      label: string,
      caption: string,
      control: Node,
      { forId, name, symbol }: { forId?: string; name?: string; symbol?: keyof typeof GLYPHS } = {}
    ) => {
      const wrap = make(forId ? 'label' : 'div', 'rt-raffle-row');
      if (forId) (wrap as HTMLLabelElement).htmlFor = forId;
      if (name) wrap.dataset.rtRow = name;
      const text = make('span', 'rt-raffle-row-text');
      text.append(make('span', 'rt-raffle-row-label', label));
      const cap = make('span', 'rt-raffle-row-caption', caption);
      text.append(cap);
      const ctl = make('span', 'rt-raffle-row-control');
      ctl.append(control);
      if (symbol) wrap.append(symbolBox(symbol));
      wrap.append(text, ctl);
      return wrap;
    };
    // Text-like fields stack under their label at full width, as in the redaction dialog.
    const stacked = (
      label: string,
      caption: string,
      control: Node | Node[],
      { name, symbol, tag = 'div' }: { name: string; symbol: keyof typeof GLYPHS; tag?: string }
    ) => {
      const wrap = make(tag, 'rt-raffle-row rt-raffle-row-stacked');
      wrap.dataset.rtRow = name;
      const head = make('span', 'rt-raffle-row-head'),
        text = make('span', 'rt-raffle-row-text');
      text.append(make('span', 'rt-raffle-row-label', label), make('span', 'rt-raffle-row-caption', caption));
      head.append(symbolBox(symbol), text);
      wrap.append(head, ...([] as Node[]).concat(control));
      return wrap;
    };
    const toggle = (name: string, checked: boolean, label: string) => {
      const wrap = make('span', 'rt-switch');
      const input = make('input');
      input.type = 'checkbox';
      input.name = name;
      input.id = 'rt-raffle-' + name;
      input.checked = checked;
      input.setAttribute('role', 'switch');
      input.setAttribute('aria-label', label);
      const track = make('span', 'rt-switch-track');
      track.append(make('span', 'rt-switch-knob'));
      wrap.append(input, track);
      return wrap;
    };
    const number = (name: string, value: number, min: number, max: number, label: string) => {
      const input = make('input', 'rt-raffle-input');
      input.type = 'number';
      input.name = name;
      input.value = String(value);
      input.min = String(min);
      input.max = String(max);
      input.inputMode = 'numeric';
      input.setAttribute('aria-label', label);
      return input;
    };
    const text = (name: string, placeholder: string, label: string) => {
      const input = make('input', 'rt-raffle-input rt-raffle-text');
      input.type = 'text';
      input.name = name;
      input.placeholder = placeholder;
      input.maxLength = 100;
      input.autocomplete = 'off';
      input.setAttribute('aria-label', label);
      return input;
    };
    // Exclude users: the redaction dialog's menu control, opening a list of the post's commenters (openUsers).
    const users = make('button', 'rt-redact-control'),
      usersCaption = make('span', 'rt-redact-control-value', 'No one excluded'),
      usersInput = make('input');
    users.type = 'button';
    users.dataset.rtRaffleFilter = 'excludeUsers';
    users.setAttribute('aria-label', 'Exclude users');
    users.setAttribute('aria-haspopup', 'menu');
    users.setAttribute('aria-expanded', 'false');
    users.append(usersCaption, env.F.svgIcon('caret-down', 16)!);
    usersInput.type = 'hidden';
    usersInput.name = 'excludeUsers';
    users.addEventListener('click', () => this.openUsers());
    const winners = number('winners', 1, 1, env.R.MAX_WINNERS, 'Number of winners');
    winners.classList.add('rt-raffle-count');
    const stepper = make('span', 'rt-raffle-stepper');
    const minus = make('button', 'rt-raffle-step', '−'),
      plus = make('button', 'rt-raffle-step', '+');
    for (const [b, label, delta] of [
      [minus, 'Fewer winners', -1],
      [plus, 'More winners', 1]
    ] as const) {
      b.type = 'button';
      b.setAttribute('aria-label', label);
      b.addEventListener('click', () => {
        winners.value = String(
          Math.min(env.R.MAX_WINNERS, Math.max(1, (Number(winners.value) || 1) + delta))
        );
        winners.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    stepper.append(minus, winners, plus);
    // Always shown (not a collapsible): the minimums are part of the rules.
    const account = make('div', 'rt-raffle-account');
    const summary = make('div', 'rt-raffle-row');
    const sumText = make('span', 'rt-raffle-row-text');
    sumText.append(make('span', 'rt-raffle-row-label', 'Account requirements'));
    const accountHint = make('span', 'rt-raffle-row-caption', 'None');
    sumText.append(accountHint);
    summary.append(symbolBox('shield'), sumText);
    const grid = make('div', 'rt-raffle-grid');
    for (const [name, label, max] of [
      ['minAccountAgeDays', 'Account age (days)', 36500],
      ['minCommentKarma', 'Comment karma', 1e9],
      ['minPostKarma', 'Post karma', 1e9],
      ['minTotalKarma', 'Total karma', 1e9]
    ] as const) {
      const field = make('label', 'rt-raffle-mini');
      field.append(
        make('span', 'rt-raffle-row-caption', label),
        number(name, 0, 0, max, 'Minimum ' + label.toLowerCase())
      );
      grid.append(field);
    }
    account.append(summary, grid);
    const winnersRow = row('Winners', 'Between 1 and ' + env.R.MAX_WINNERS, stepper, {
      name: 'winners',
      symbol: 'trophy'
    });
    form.append(
      winnersRow,
      row(
        'Top-level comments only',
        'Replies don’t count as entries',
        toggle('topLevelOnly', true, 'Top-level comments only'),
        { forId: 'rt-raffle-topLevelOnly', name: 'topLevelOnly', symbol: 'comment' }
      ),
      row('Exclude the post’s author', '', toggle('excludeAuthor', true, 'Exclude the post’s author'), {
        forId: 'rt-raffle-excludeAuthor',
        name: 'excludeAuthor',
        symbol: 'person'
      }),
      stacked(
        'Comment must include',
        'Empty accepts any comment',
        text('mustInclude', 'Code word', 'Comment must include'),
        { name: 'mustInclude', symbol: 'hash', tag: 'label' }
      ),
      stacked('Exclude users', 'Pick commenters or enter a username', [users, usersInput], {
        name: 'excludeUsers',
        symbol: 'person-minus'
      }),
      account
    );
    // Consent to draw from an incomplete read: a checkbox, not a switch.
    const ackRow = make('label', 'rt-raffle-ack');
    const ack = make('input');
    ack.type = 'checkbox';
    ack.name = 'acknowledge';
    ackRow.append(ack, make('span', '', 'Draw from the comments read (Reddit didn’t return every comment)'));
    ackRow.hidden = true;
    rulesView.append(chooser, publicOption.sub!, statusBox, form, ackRow);
    const resultsView = make('section', 'rt-raffle-view rt-raffle-results');
    resultsView.dataset.rtRaffleView = 'results';
    resultsView.hidden = true;
    resultsView.setAttribute('aria-label', 'Winners');
    const messageView = make('section', 'rt-raffle-view rt-raffle-message');
    messageView.dataset.rtRaffleView = 'message';
    messageView.hidden = true;
    messageView.setAttribute('aria-label', 'Message winners');
    body.append(rulesView, resultsView, messageView, announce);
    // Footer: one main action per screen; a note beside it carries warnings (kept in view on phones).
    const button = (label: string, slot: string, kind: string) => {
      const b = make(
        'button',
        'button-medium button-' + kind + ' button inline-flex items-center justify-center px-md',
        label
      );
      b.type = 'button';
      b.slot = slot;
      return b;
    };
    const note = make('p', 'rt-raffle-footnote m-0');
    note.slot = 'tertiary-button';
    const drawButton = button('Run public draw', 'primary-button', 'primary');
    drawButton.disabled = true;
    drawButton.classList.add('rt-raffle-draw-icon');
    const back = button('Back to rules', 'tertiary-button', 'plain'),
      again = button('Draw again', 'secondary-button', 'secondary'),
      message = button('Message winners', 'primary-button', 'primary');
    message.classList.add('rt-raffle-chat-icon');
    const msgBack = button('Back', 'secondary-button', 'secondary'),
      send = button('Send', 'primary-button', 'primary');
    again.classList.add('rt-raffle-draw-icon');
    const views = { rules: [drawButton], results: [back, again, message], message: [msgBack, send] };
    for (const b of [...views.results, ...views.message]) b.hidden = true;
    card.append(body, note, drawButton, back, again, message, msgBack, send);
    // Below 640 px Reddit's card stacks its button group; a secondary button moved to the leading slot sits on the
    // same line as the main one instead (the footer becomes a row in post-discovery.css).
    for (const b of [again, msgBack]) b.dataset.rtSlot = b.slot;
    const footerSlots = (small: boolean) => {
      for (const b of [again, msgBack]) b.slot = small ? 'tertiary-button' : b.dataset.rtSlot!;
    };
    footerSlots(narrow);
    const state: RaffleDialog = (this.dialog = {
      dialog,
      card,
      post,
      trigger,
      h2,
      form: form as RaffleDialog['form'],
      winners,
      usersControl: users,
      usersCaption,
      winnersRow,
      minus,
      plus,
      status,
      statusCard: statusBox,
      progress,
      accountHint,
      announce,
      note,
      ack,
      ackWrap: ackRow,
      rulesView,
      resultsView,
      messageView,
      views,
      drawButton,
      draw: drawButton,
      back,
      message,
      again,
      msgBack,
      send,
      publicOption,
      privateOption,
      mode: 'public',
      raffler: {
        phase: 'checking',
        signedIn: '',
        me: '',
        raffle: null,
        confirm: false,
        error: '',
        progress: '',
        override: false
      },
      controller: new AbortController(),
      entries: new Map(),
      coverage: null,
      reading: false,
      privateReady: false,
      preparing: false,
      drawing: false,
      accounts: new Map(),
      generation: 0,
      view: 'rules',
      result: null,
      chat: null,
      draws: 0,
      againConfirm: false,
      closeAsked: false,
      touched: false
    });
    // Phone ↔ desktop follows rotation and resizing (Reddit's bottom sheet below 640 px).
    state.onMedia = () => {
      const small = media!.matches;
      dialog.classList.toggle('rt-raffle-sheet', small);
      card.setAttribute('appearance', small ? 'bottom-sheet' : 'modal');
      footerSlots(small);
    };
    media?.addEventListener?.('change', state.onMedia!);
    state.media = media;
    for (const { radio } of [publicOption, privateOption])
      radio.addEventListener('change', () => {
        if (radio.checked) this.setMode(radio.value as DrawMode, { user: true });
      });
    form.addEventListener('input', (event) => {
      state.touched = true;
      state.raffler.confirm = false;
      this.setNote('');
      if ((event.target as HTMLInputElement).name !== 'winners') state.qualifiedRange = null;
      if ((event.target as HTMLInputElement).name === 'topLevelOnly') {
        state.privateReady = false;
        state.coverage = null;
        state.pool = null;
      }
      if ((event.target as HTMLInputElement).name === 'excludeUsers') this.syncUsersCaption();
      this.updateSummary();
    });
    form.addEventListener('change', (event) => {
      if ((event.target as HTMLInputElement).name !== 'topLevelOnly') this.updateSummary();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.primaryAction();
    });
    ack.addEventListener('change', () => this.updateSummary());
    drawButton.addEventListener('click', () => this.primaryAction());
    again.addEventListener('click', () => this.drawAgain());
    back.addEventListener('click', () => {
      this.showView('rules');
    });
    message.addEventListener('click', () => this.openMessage());
    msgBack.addEventListener('click', () => {
      if (!state.chat?.sending) this.showView('results');
    });
    send.addEventListener('click', () => this.sendMessages());
    if (!dialog.isConnected) this.showDialog(shell);
    this.setMode('public');
    this.checkRaffler();
    return state;
  },
  setMode(this: Raffle, mode: DrawMode, { user = false } = {}) {
    const state = this.dialog;
    if (!state) return;
    state.mode = mode;
    state.raffler.confirm = false;
    if (user) state.touched = true;
    state.publicOption.radio.checked = mode === 'public';
    state.privateOption.radio.checked = mode === 'private';
    state.publicOption.label.dataset.selected = String(mode === 'public');
    state.privateOption.label.dataset.selected = String(mode === 'private');
    this.updateSummary();
  },
  showView(this: Raffle, view: RaffleView) {
    const state = this.dialog;
    if (!state) return;
    this.closeUsers(false);
    state.view = view;
    state.raffler.confirm = false;
    state.againConfirm = false;
    state.closeAsked = false;
    for (const name of ['rules', 'results', 'message'] as const) {
      state[(name + 'View') as `${RaffleView}View`].hidden = name !== view;
      for (const b of state.views[name]) b.hidden = name !== view;
    }
    if (view === 'results' && state.result?.official) state.again.hidden = true;
    if (view === 'results') state.back.textContent = 'Back to rules';
    state.h2.textContent = { rules: 'Run a raffle', results: 'Winners', message: 'Message winners' }[view];
    this.setNote('');
    (view === 'rules'
      ? state.h2
      : state[(view + 'View') as `${RaffleView}View`].querySelector<HTMLElement>('[tabindex="-1"]') ||
        state.h2
    )?.focus?.({ preventScroll: true });
    this.updateSummary();
    if (view === 'message') this.syncSend();
  },
  setNote(this: Raffle, text: string, { alert = false } = {}) {
    const note = this.dialog?.note;
    if (!note) return;
    if (note.textContent !== text) note.textContent = text;
    note.dataset.alert = String(alert);
    note.hidden = !text;
    if (text) note.scrollIntoView?.({ block: 'nearest' });
  },
  say(this: Raffle, text: string) {
    const a = this.dialog?.announce;
    if (a && text && a.textContent !== text) a.textContent = text;
  },
  close(this: Raffle, force = false) {
    const pending = this.pendingDialog;
    if (pending) {
      this.pendingDialog = null;
      pending.cancel?.();
      pending.item?.removeAttribute('data-rt-raffle-opening');
      const opened = pending.dialog.isConnected;
      try {
        pending.dialog.close();
      } catch {}
      pending.dialog.remove();
      if (opened && pending.trigger?.isConnected) pending.trigger.focus({ preventScroll: true });
    }
    const state = this.dialog;
    if (!state) return;
    // Private results exist only here: the first close asks, unless they were copied or messaged.
    if (!force && state.result && !state.result.official && !state.saved && !state.closeAsked) {
      state.closeAsked = true;
      this.setNote('These winners aren’t saved anywhere. Copy them first, or close again to discard.', {
        alert: true
      });
      return;
    }
    if (!force && state.chat?.sending) {
      this.setNote('Messages are still sending. Wait for them to finish.', { alert: true });
      return;
    }
    this.closeUsers(false);
    this.dialog = null;
    state.controller.abort();
    state.media?.removeEventListener?.('change', state.onMedia!);
    if (state.onSignInReturn) window.removeEventListener('focus', state.onSignInReturn!);
    this.clearExcerptMeasurement();
    try {
      state.dialog.close();
    } catch {}
    state.dialog.remove();
    if (state.trigger?.isConnected) state.trigger.focus({ preventScroll: true });
  },
  rules(this: Raffle) {
    const state = this.dialog!,
      raw: Record<string, unknown> = {};
    for (const el of state!.form.elements as unknown as Iterable<HTMLInputElement>)
      if (el.name && el.type !== 'checkbox' && el.type !== 'button') raw[el.name] = el.value;
    raw.topLevelOnly = state.form.elements.topLevelOnly.checked;
    raw.excludeAuthor = state.form.elements.excludeAuthor.checked;
    return env.R.normalizeRules(raw);
  }
};
