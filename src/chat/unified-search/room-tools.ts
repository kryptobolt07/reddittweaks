import type { ChatRecord, RoomControlTarget, DecoratedRoomTools } from './types';
import { C, make, svg, filterShape, appliedGlyph, blockOutsideMenuActivation, icon } from './helpers';

export function installRoomTools(UnifiedSearch: typeof import('./controller').UnifiedSearch) {
  // Adds query tools to the existing room controller without another load loop or subscription.
  UnifiedSearch.decorateMessageControl = function (
    control: RoomControlTarget,
    {
      cache = new Map(),
      adapter = globalThis.RCSAdapter as unknown as RCSAdapterApi
    }: { cache?: Map<string, ChatRecord>; adapter?: RCSAdapterApi } = {}
  ) {
    const tools = Object.create(UnifiedSearch.prototype) as DecoratedRoomTools,
      shadow = control.host.shadowRoot!;
    Object.assign(tools, {
      input: control.input,
      adapter,
      shadow,
      scope: 'messages',
      roomOnly: true,
      filter: 'all',
      from: control.queryOptions?.from || 'all',
      sort: control.queryOptions?.sort || 'newest',
      wholeWord: false,
      savedHits: control.hits || [],
      imageCache: new Map(),
      senderChoicesCache: null,
      active: '',
      menuName: '',
      suggestionIndex: -1,
      composing: false,
      suppressNextSuggest: false,
      suggestionDismissedPrefix: null,
      destroyed: false,
      datePicker: control.datePicker,
      messageFilterCounts: () => control.messageFilterCounts?.(),
      queryState: new RCSGlobalSearchModel.QueryState()
    });
    tools.overlay = make('div', 'query-tools-overlay');
    tools.popover = make('div', 'popover menu-popover');
    tools.popover.hidden = true;
    tools.suggestions = make('div', 'popover operator-suggestions');
    tools.suggestions.hidden = true;
    tools.suggestions.id = 'rcs-room-operator-suggestions';
    tools.suggestions.setAttribute('role', 'listbox');
    tools.suggestions.setAttribute('aria-label', 'Search operators and senders');
    tools.overlay.append(tools.popover, tools.suggestions);
    tools.senderChips = control.appliedFilters || make('div', 'room-applied-filters');
    tools.senderChips.classList.add('sender-chips');
    tools.senderChips.setAttribute('aria-label', 'Applied message filters');
    tools.field = (control.input.closest('.field') || control.input.parentElement) as HTMLDivElement;
    if (control.dateChip && !control.dateChip.querySelector('.applied-filter-icon'))
      control.dateChip.prepend(appliedGlyph('calendar'));
    control.bar.after(tools.senderChips);
    tools.filterButton = icon('Search filters', 'filter', () => {
      tools.sync();
      tools.showMenu('filter');
    });
    tools.filterButton.className = 'icon room-filter-toggle';
    tools.filterButton.dataset.control = 'filter';
    tools.filterButton.setAttribute('aria-haspopup', 'menu');
    tools.filterButton.setAttribute('aria-expanded', 'false');
    tools.controlButtons = { filter: tools.filterButton, date: control.dateToggle! };
    tools.field.append(tools.filterButton);
    if (control.dateToggle) {
      control.dateToggle.className = 'icon room-date-toggle';
      control.dateToggle.replaceChildren(svg('calendar'));
      control.dateToggle.dataset.control = 'date';
      control.dateToggle.setAttribute('aria-label', 'Filter messages by date');
      control.dateToggle.title = 'Filter messages by date';
      control.dateToggle.setAttribute('aria-haspopup', 'dialog');
      tools.field.append(control.dateToggle);
    }
    const style = make(
      'style',
      '',
      (globalThis.RCSUnifiedToolStyles || '') +
        `.room-filter-toggle.active{background:color-mix(in srgb,var(--rcs-accent) 12%,var(--rcs-bg));color:var(--rcs-accent)}`
    );
    shadow.append(style, tools.overlay);
    tools.popover.classList.add('room-filter-menu');
    tools.positionMenu = () => {
      if (tools.popover.hidden || !control.host.getBoundingClientRect) return;
      const host = control.host.getBoundingClientRect(),
        button = tools.filterButton.getBoundingClientRect(),
        scale = host.width / (control.host.offsetWidth || host.width) || 1;
      if (!host.width) return;
      const width = host.width / scale,
        isTips = tools.filterSection === 'tips',
        narrowTips = isTips && width <= 360;
      if (narrowTips) {
        tools.popover.style.left = '8px';
        tools.popover.style.right = '8px';
        tools.popover.style.width = 'auto';
      } else {
        tools.popover.style.left = '';
        tools.popover.style.width = '';
        const menuWidth =
          tools.popover.getBoundingClientRect().width / scale || Math.min(isTips ? 320 : 260, width - 16);
        tools.popover.style.right =
          Math.min(Math.max(8, width - menuWidth - 8), Math.max(8, (host.right - button.right) / scale)) +
          'px';
      }
      tools.popover.style.top = '4px';
      const rootHost = control.host.getRootNode?.()?.host,
        shell = rootHost?.closest?.('rs-room,#resizable') || rootHost,
        shellBottom = shell?.getBoundingClientRect?.().bottom || 0,
        viewportBottom = globalThis.innerHeight || 0,
        limitBottom =
          shellBottom > 0 && viewportBottom > 0
            ? Math.min(shellBottom, viewportBottom)
            : shellBottom || viewportBottom;
      if (limitBottom > 0 && host.bottom > 0) {
        const avail = Math.max(160, Math.floor((limitBottom - host.bottom) / scale - 12));
        tools.popover.style.maxHeight = Math.min(460, avail) + 'px';
      }
    };
    tools.showMenu = (name = 'filter') => {
      if (!tools.popover.hidden && name === 'filter') {
        tools.closeMenu();
        return;
      }
      tools.closeMenu();
      tools.closeSuggestions();
      tools.datePicker?.close(false);
      tools.menuName = 'filter';
      tools.popover.hidden = false;
      tools.popover.setAttribute('role', 'menu');
      tools.filterButton.setAttribute('aria-expanded', 'true');
      tools.showFilterSection(name === 'filter' ? '' : name);
    };
    let previousQuery = tools.queryValue();
    tools.renderValueChoices = () => {
      const pending = tools.valuePicker();
      if (!pending) {
        control.results?.querySelectorAll('.sender-result').forEach((row) => row.remove());
        return false;
      }
      if (!control.results) return false;
      tools.valueOptions = tools.valueChoices();
      const previews = tools.groupPreviewsForSenders(
        tools.valueOptions.filter((choice) => !choice.chat).map((choice) => choice.name)
      );
      control.results.replaceChildren(
        ...tools.valueOptions.map((choice, i) => {
          const row = tools.valueRow(
            choice,
            'room-sender:' + choice.token,
            choice.chat ? undefined : previews.get(choice.name) || null
          );
          row.classList.toggle('keyboard-focus', i === tools.valueIndex);
          row.dataset.valueIndex = i as unknown as string;
          row.style.height = (choice.chat ? tools.chatRowHeight(choice.chat) : 64) + 'px';
          return row;
        })
      );
      if (!tools.valueOptions.length) control.results.append(make('div', 'empty', 'No matching people'));
      control.status.textContent = 'Choose a sender';
      if (control.count) control.count.textContent = '';
      if (control.prev) control.prev.disabled = control.next!.disabled = true;
      return true;
    };
    tools.sync = () => {
      const current = cache.get(control.room);
      if (tools.savedHits !== control.hits || tools.roomRecord !== current) {
        tools.senderChoicesCache = null;
        tools.roomRecord = current;
      }
      tools.savedHits = control.hits || [];
      tools.dates = control.dates || {};
      const dateQuery = C().parseQuery(tools.queryValue()),
        dateActive = Boolean(
          tools.dates.from || tools.dates.to || dateQuery.after.length || dateQuery.before.length
        );
      tools.cache = current ? new Map([[control.room, current]]) : new Map();
      const senders = tools.senderFilters();
      tools.filterButton.dataset.filterCount = (tools.filterCount() || '') as string;
      tools.filterButton.title = tools.filterCount()
        ? `Search filters (${tools.filterCount()} applied)`
        : 'Search filters';
      tools.filterButton.setAttribute('aria-label', tools.filterButton.title);
      tools.filterButton.classList.toggle('active', tools.filterIsActive());
      tools.filterButton.setAttribute('aria-pressed', String(tools.filterIsActive()));
      if (control.dateToggle) {
        control.dateToggle.hidden = false;
        control.dateToggle.classList.toggle('filtered', dateActive);
        control.dateToggle.setAttribute('aria-pressed', String(dateActive));
      }
      tools.renderSenderChips(tools.senderChips);
      tools.senderChips.querySelectorAll('.room-type-chip').forEach((chip) => chip.remove());
      for (const item of tools.queryState.filters.filter((item) => item.kind !== 'from')) {
        const chip = make('span', 'sender-chip room-type-chip');
        chip.append(
          appliedGlyph(filterShape(item.kind, item.value)),
          make('span', 'sender-chip-value', item.label),
          icon('Remove ' + item.value + ' filter', 'close', () => {
            tools.queryState.remove(item.key);
            tools.invalidate();
          })
        );
        tools.senderChips.append(chip);
      }
      if (tools.sort !== 'newest') {
        const chip = make('span', 'sender-chip room-type-chip');
        chip.append(
          appliedGlyph(filterShape('sort', tools.sort)),
          make('span', 'sender-chip-value', tools.sort === 'oldest' ? 'Oldest' : 'Relevant'),
          icon('Remove sort filter', 'close', () => {
            tools.sort = 'newest';
            tools.invalidate();
          })
        );
        tools.senderChips.append(chip);
      }
      if (control.dateChip) {
        control.dateChip.hidden = !(tools.dates.from || tools.dates.to);
        tools.senderChips.append(control.dateChip);
      }
      tools.senderChips.hidden =
        !(tools.queryState.filters.length || tools.sort !== 'newest' || tools.dates.from || tools.dates.to) ||
        control.bar.hidden;
      const add = tools.senderChips.querySelector<HTMLElement>('.control-pill');
      if (add) {
        add.className = 'room-add-sender';
        add.replaceChildren(svg('user'));
        add.setAttribute('aria-label', 'Add sender');
        add.title = 'Add sender';
      }
      tools.field.classList.remove('has-senders');
      tools.positionMenu();
      globalThis.RCSFilterRail?.fit(tools.senderChips);
    };
    tools.invalidate = () => {
      control.resultsDismissed = false;
      control.cancelInput?.();
      tools.queryPending = false;
      control.queryOptions = { from: tools.from, wholeWord: false, sort: tools.sort };
      control.active = -1;
      tools.sync();
      if (previousQuery !== tools.queryValue()) {
        previousQuery = tools.queryValue();
        control.ensureData();
      }
      control.render();
    };
    tools.onProgrammaticInput = () => {
      tools.queryPending = false;
      if (control.inputPending) control.flushInput!();
    };
    tools.onCompStart = () => {
      tools.composing = true;
      tools.closeSuggestions();
    };
    tools.onCompEnd = () => {
      tools.composing = false;
    };
    tools.onPaste = () => {
      tools.suppressNextSuggest = true;
    };
    control.input.addEventListener('compositionstart', tools.onCompStart);
    control.input.addEventListener('compositionend', tools.onCompEnd);
    control.input.addEventListener('paste', tools.onPaste);
    tools.onInput = (event) => {
      tools.valueIndex = -1;
      control.input.value = tools.queryState.ingestDraft(control.input.value);
      const suppress = Boolean(
        tools.composing ||
          event?.isComposing ||
          tools.suppressNextSuggest ||
          (typeof event?.inputType === 'string' &&
            /^(?:delete|insertFromPaste|insertFromDrop|history)/.test(event.inputType))
      );
      tools.suppressNextSuggest = false;
      if (suppress) tools.closeSuggestions();
      else tools.suggest();
    };
    control.input.addEventListener('input', tools.onInput as EventListener, true);
    tools.onKeyboard = (event) => {
      if (
        event.target === tools.input &&
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        (event.code === 'Space' || event.key === ' ')
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        tools.suggest({ explicit: true });
        return;
      }
      if (
        !tools.datePicker?.open &&
        tools.popover.hidden &&
        ['ArrowDown', 'ArrowUp'].includes(event.key) &&
        [tools.filterButton, control.dateToggle].includes(
          event.target as HTMLButtonElement | null | undefined
        )
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.target === control.dateToggle) {
          control.dateToggle!.click();
          return;
        }
        tools.showMenu('filter');
        const choices = [...tools.popover.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        (event.key === 'ArrowUp' ? choices.at(-1) : choices[0])?.focus({ preventScroll: true });
        return;
      }
      if (event.key === 'Escape' && tools.datePicker?.open) {
        if (tools.datePicker.element?.contains(event.target as Node)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        tools.datePicker.close();
        return;
      }
      if (
        event.target === tools.input &&
        tools.valuePicker() &&
        ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const choices = tools.valueChoices();
        if (!choices.length) return;
        if (event.key === 'Enter') tools.selectValue(choices[Math.max(0, tools.valueIndex || 0)]);
        else {
          tools.valueIndex =
            ((tools.valueIndex ?? -1) + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) %
            choices.length;
          tools.renderValueChoices();
          tools.adapter.revealInScroller?.(
            control.results!.querySelector(`[data-value-index="${tools.valueIndex}"]`),
            control.results!
          );
        }
        return;
      }
      if (event.key === 'Enter' && tools.suggestionsAtBoundary && tools.suggestionIndex < 0)
        tools.closeSuggestions();
      if (
        event.target === tools.input &&
        event.key === '/' &&
        !tools.input.value &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.isComposing
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        tools.suggest({ explicit: true });
        return;
      }
      if (
        event.target === tools.input &&
        event.key === 'ArrowDown' &&
        tools.suggestions.hidden &&
        !tools.valuePicker() &&
        !tools.input.value.trim() &&
        !control.hits?.length
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        tools.suggest({ explicit: true });
        return;
      }
      if (
        event.target === tools.input &&
        event.key === 'Enter' &&
        tools.suggestions.hidden &&
        !tools.valuePicker()
      ) {
        const draft = tools.queryState.ingestDraft(tools.input.value, { commit: true });
        if (draft !== tools.input.value) {
          event.preventDefault();
          event.stopImmediatePropagation();
          tools.setQuery(draft);
          tools.closeSuggestions();
          return;
        }
      }
      if (!tools.suggestions.hidden && ['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) {
        UnifiedSearch.prototype.onKey.call(tools, event);
        event.stopImmediatePropagation();
        return;
      }
      if (!tools.popover.hidden && ['ArrowDown', 'ArrowUp', 'Escape'].includes(event.key)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key === 'Escape') {
          tools.dismissFilterLayer();
          return;
        }
        const buttons = [...tools.popover.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')],
          index = buttons.indexOf(shadow.activeElement as HTMLButtonElement);
        buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus({
          preventScroll: true
        });
        return;
      }
      if (!tools.popover.hidden && event.key === 'Enter' && tools.popover.contains(event.target as Node)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        (event.target as Element).closest('button')?.click();
      }
    };
    shadow.addEventListener('keydown', tools.onKeyboard as EventListener, true);
    tools.onOutside = (event) => {
      if (!event.composedPath().includes(control.host)) {
        tools.closeMenu();
        if (!tools.suggestions.hidden) tools.dismissSuggestions();
      }
    };
    document.addEventListener('pointerdown', tools.onOutside);
    tools.menuOutsideGuard = blockOutsideMenuActivation(
      () => !tools.popover.hidden || Boolean(tools.datePicker?.open),
      (path) => path.includes(tools.popover) || path.includes(tools.datePicker?.element!),
      () => {
        tools.closeMenu();
        if (!tools.suggestions.hidden) tools.dismissSuggestions();
        if (tools.datePicker?.open) tools.datePicker.close(false);
      }
    );
    tools.onDate = () => {
      tools.closeMenu();
      tools.closeSuggestions();
    };
    control.dateToggle?.addEventListener('click', tools.onDate, true);
    tools.destroy = () => {
      globalThis.RCSFilterRail?.release?.(tools.senderChips);
      if (tools.destroyed) return;
      tools.destroyed = true;
      tools.menuOutsideGuard?.();
      control.input.removeEventListener('compositionstart', tools.onCompStart);
      control.input.removeEventListener('compositionend', tools.onCompEnd);
      control.input.removeEventListener('paste', tools.onPaste);
      control.input.removeEventListener('input', tools.onInput as EventListener, true);
      shadow.removeEventListener('keydown', tools.onKeyboard as EventListener, true);
      document.removeEventListener('pointerdown', tools.onOutside);
      control.dateToggle?.removeEventListener('click', tools.onDate, true);
      tools.closeSuggestions();
      tools.imageCache.clear();
      tools.senderChips.remove();
      tools.filterButton.remove();
      tools.overlay.remove();
      style.remove();
    };
    tools.sync();
    control.tools = tools;
    return tools;
  };
}
