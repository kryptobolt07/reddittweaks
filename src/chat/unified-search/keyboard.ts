import type { UnifiedSearch } from './controller';
import type { ChatRecord, SenderChoice } from './types';

export const keyboardMethods = {
  onKey(this: UnifiedSearch, event: KeyboardEvent) {
    if (event.key === 'Enter' && this.suggestionsAtBoundary && this.suggestionIndex < 0)
      this.closeSuggestions();
    if (this.datePicker?.open && this.datePicker.element.contains(event.target as Node)) return;
    if (event.key === 'Escape' && !this.popover.hidden) {
      event.preventDefault();
      event.stopPropagation();
      this.dismissFilterLayer();
      return;
    }
    if (
      event.target === this.input &&
      event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      (event.code === 'Space' || event.key === ' ')
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.suggest({ explicit: true });
      return;
    }
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!this.suggestions.hidden && ['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        this.dismissSuggestions();
        return;
      }
      if (event.key === 'Enter') {
        this.acceptSuggestion(Math.max(0, this.suggestionIndex));
        return;
      }
      const options = [...this.suggestions.querySelectorAll('[role=option]')];
      this.suggestionIndex =
        (this.suggestionIndex + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      for (const [index, option] of options.entries())
        option.setAttribute('aria-selected', String(index === this.suggestionIndex));
      this.input.setAttribute('aria-activedescendant', options[this.suggestionIndex].id);
      return;
    }
    if (event.target === this.input && event.key === '/' && !this.input.value) {
      event.preventDefault();
      event.stopPropagation();
      this.suggest({ explicit: true });
      return;
    }
    if (event.key === 'Escape' && !this.roomOnly) {
      event.preventDefault();
      event.stopPropagation();
      this.dismissSearch();
      return;
    }
    if (
      (event.target as HTMLElement | null)?.dataset.scope &&
      ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
    ) {
      event.preventDefault();
      const values = ['people', 'all', 'messages'],
        index = values.indexOf(this.scope),
        next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? 2
              : (index + (event.key === 'ArrowRight' ? 1 : 2)) % 3;
      this.setScope(values[next]);
      this.scopeButtons[this.scope].focus({ preventScroll: true });
      return;
    }
    if (event.key === 'Escape') {
      if (this.datePicker?.open) return;
      if (this.valuePicker()) {
        event.preventDefault();
        this.senderPickerDismissed = true;
        this.panel.hidden = true;
        this.dismissSuggestions();
        return;
      }
      if (this.datePicker?.open) return;
      if (!this.popover.hidden) {
        event.preventDefault();
        this.closeMenu(true);
        return;
      }
      event.preventDefault();
      this.clearQuery();
      return;
    }
    if (!this.popover.hidden && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const buttons = [...this.popover.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')],
        index = buttons.indexOf(this.shadow.activeElement as HTMLButtonElement);
      buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus({
        preventScroll: true
      });
      return;
    }
    if (event.target === this.input && event.key === 'Enter' && !this.valuePicker()) {
      const before = this.queryState.filters.length,
        draft = this.queryState.ingestDraft(this.input.value, { commit: true });
      if (draft !== this.input.value || this.queryState.filters.length !== before) {
        event.preventDefault();
        this.setQuery(draft);
        return;
      }
    }
    if (
      event.target === this.input &&
      event.key === 'ArrowDown' &&
      this.suggestions.hidden &&
      !this.valuePicker() &&
      !this.input.value.trim() &&
      (this.panel.hidden || !this.items.some((item) => item.key && item.kind !== 'loading-more'))
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.suggest({ explicit: true });
      return;
    }
    const inResults = this.results.contains(event.target as Node);
    if (
      event.target !== this.input &&
      !inResults &&
      !((event.target as HTMLElement | null)?.dataset.scope && event.key === 'ArrowDown')
    )
      return;
    if (['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      if (this.queryPending && (this.valuePicker() || this.scope === 'people')) {
        clearTimeout(this.queryTimer);
        this.queryPending = false;
        this.invalidate();
        if (event.key === 'Enter') this.activateFirst();
        else this.move(event.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (this.queryPending) {
        clearTimeout(this.queryTimer);
        this.queryPending = false;
        this.pendingNavigation = event.key;
        this.invalidate();
        if (event.key !== 'Enter') this.move(event.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (event.key === 'Enter') {
        const item = this.items.find((item) => item.key === this.active);
        if (!item) {
          this.activateFirst();
        } else if (item.kind === 'value') this.selectValue(item.record as SenderChoice);
        else if (item.kind === 'chat') this.openChat(item.record as ChatRecord);
        else if (item.kind === 'message') this.openMessage(item.record as RCSMessageRecord);
        else if (item.kind === 'recent') {
          this.input.value = item.query!;
          this.invalidate();
        } else if (item.kind === 'more') this.searchSaved(true);
      } else this.move(event.key === 'ArrowDown' ? 1 : -1);
    }
  },
  activateFirst(this: UnifiedSearch) {
    const item = this.items.find((item) =>
      ['value', 'chat', 'message', 'recent', 'more'].includes(item.kind)
    );
    if (!item) return;
    this.active = item.key!;
    if (item.kind === 'value') this.selectValue(item.record as SenderChoice);
    else if (item.kind === 'chat') this.openChat(item.record as ChatRecord);
    else if (item.kind === 'message') this.openMessage(item.record as RCSMessageRecord);
    else if (item.kind === 'recent') {
      this.input.value = item.query!;
      this.invalidate();
    } else this.searchSaved(true);
  }
};
