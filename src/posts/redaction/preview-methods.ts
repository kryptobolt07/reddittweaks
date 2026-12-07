/* Preview rows, selection and the confirmation view of the redaction dialog. */
import type { Redaction } from '../redaction-ui';
import { env } from './env';
import { PREVIEW_ROWS, dateText, make, n, operationIcons, operations } from './helpers';
import type { PreviewGroup } from './types';

export const previewMethods = {
  clearPreview(this: Redaction) {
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
  },
  syncPrimary(this: Redaction) {
    const state = this.state;
    if (!state) return;
    if (state.phase === 'previewed') state.primary.disabled = !state.selection!.matches.length;
    else if (state.phase === 'confirming') {
      const count = state.selection!.matches.length,
        text = state.selection!.rules.text,
        invalid = state.selection!.rules.operation !== 'delete' && (!text.trim() || text.length > 1000);
      state.primary.disabled =
        !count || invalid || !env.X!.confirmed(state.confirm.value, count, state.selection!.rules.operation);
    } else state.primary.disabled = ['finding', 'running'].includes(state.phase);
  },
  renderPreview(this: Redaction) {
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
                  env.F!.loadIcon(entry.target);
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
  },
  syncSelection(this: Redaction) {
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
  },
  showConfirmation(this: Redaction) {
    const state = this.state;
    if (!state || !state.selection!.matches.length) return;
    state.phase = 'confirming';
    state.confirmWrap.hidden = false;
    state.confirm.value = '';
    this.renderConfirmation();
    this.showStep('confirm');
    this.syncPrimary();
    state.confirm.focus({ preventScroll: true });
  },
  // The action and message stay editable on the confirmation screen; the reviewed selection is kept.
  changeConfirmationOperation(this: Redaction, value: string) {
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
      (item) => state.selected!.has(item.fullname) && (value !== 'overwrite' || env.X!.overwritable(item))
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
  },
  // A menu control's leading icon follows its chosen value.
  syncControlIcon(this: Redaction, name: string, icon: string | undefined) {
    const button = this.state?.controls[name]?.button,
      lead = button?.firstElementChild,
      next = icon && env.F!.svgIcon(icon, 20);
    if (lead?.tagName?.toLowerCase() === 'svg' && next) lead.replaceWith(next);
  },
  renderConfirmation(this: Redaction) {
    const state = this.state!,
      sel = state.selection!,
      count = sel.matches.length,
      operation = sel.rules.operation;
    state.confirmLabel.textContent = 'Type “' + env.X!.confirmation(count, operation) + '” to confirm';
    state.confirm.placeholder = env.X!.confirmation(count, operation);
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
      env.F!.svgIcon(operationIcons[operation] || 'collection', 20)!,
      caption,
      env.F!.svgIcon('caret-down', 16)!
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
};
