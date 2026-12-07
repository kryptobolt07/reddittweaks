import type { UnifiedSearch } from './controller';
import type { MessagePreview, ChatRecord, SenderChoice, SuggestionOption } from './types';
import {
  C,
  make,
  messageTypes,
  searchOperators,
  booleanOperators,
  svg,
  button,
  timestamp,
  direct,
  request,
  self
} from './helpers';

export const suggestionsMethods = {
  valueRow(this: UnifiedSearch, choice: SenderChoice, key: string, shared?: MessagePreview | null) {
    const chat: ChatRecord = choice.chat || {
        id: choice.token,
        name: choice.name,
        avatar: choice.avatar,
        type: 'direct'
      },
      el = this.chatRow(
        chat,
        key,
        () => this.selectValue(choice),
        this.valuePicker()?.prefix || '',
        choice.chat ? shared : (shared ?? null)
      );
    el.classList.remove('chat-result');
    el.classList.add('sender-result');
    if (!this.roomOnly) {
      el.classList.add('global-sender-result');
      if ((choice.chat ? this.chatPreview(chat) : shared) || chat.accountUnavailable || request(chat))
        el.classList.add('with-preview');
    }
    el.setAttribute('aria-label', `Filter messages ${choice.token}`);
    return el;
  },

  closeSuggestions(this: UnifiedSearch) {
    this.suggestions.hidden = true;
    this.suggestionIndex = -1;
    this.suggestionOptions = [];
    this.suggestionsAtBoundary = false;
    this.input.removeAttribute('aria-activedescendant');
  },
  dismissSuggestions(this: UnifiedSearch) {
    const query = this.input.value,
      match = query.match(/(?:^|[\s(])([^\s"]*)$/),
      token = match?.[1] || '';
    this.suggestionDismissedPrefix = query.slice(0, query.length - token.length);
    this.closeSuggestions();
  },
  senderChoices(this: UnifiedSearch) {
    const own = globalThis.RCSMessages?.getSelfIdentity?.(),
      owner = globalThis.RCSDirectory?.getOwner?.() || this.owner || own?.id,
      ownAvatar =
        (own?.id === owner ? own?.avatar : '') ||
        this.savedHits.find((record) => self(record) && record.avatar)?.avatar ||
        '',
      selfKey = JSON.stringify([owner, ownAvatar]);
    if (this.senderChoicesCache && this.senderSelfKey === selfKey) return this.senderChoicesCache;
    this.senderSelfKey = selfKey;
    const candidates = new Map<string, SenderChoice>(),
      chats = new Map(
        [...this.cache.values()]
          .sort((a, b) => timestamp(b) - timestamp(a))
          .map((record): [string, ChatRecord] => [C().normalize(record.name), record])
          .reverse()
      ),
      add = (name: string | null | undefined, avatar = '') => {
        if (typeof name !== 'string' || !name.trim() || name.startsWith('@') || C().normalize(name) === 'you')
          return;
        const key = C().normalize(name);
        if (!candidates.has(key) || avatar)
          candidates.set(key, {
            name: name.trim(),
            avatar: avatar || candidates.get(key)?.avatar || '',
            token: 'from:' + (/\s/.test(name) ? '"' + name.replace(/"/g, '') + '"' : name),
            label: 'From ' + name,
            help: 'Sender in saved conversations',
            chat: chats.get(key)
          });
      };
    for (const record of this.cache.values()) {
      if (direct(record)) add(record.name, record.avatar);
      for (const identity of record.identities || []) if (identity.name) add(identity.name, identity.avatar);
      for (const name of record.participants || []) {
        const identity = (record.identities || []).find(
          (person) => C().normalize(person.name) === C().normalize(name)
        );
        add(name, identity?.avatar || '');
      }
    }
    for (const record of this.savedHits) if (!self(record)) add(record.author, record.avatar);
    const choices: SenderChoice[] = [
      {
        token: 'from:me',
        label: 'From me',
        help: 'Messages you sent',
        avatar: ownAvatar,
        icon: ownAvatar ? '' : 'user',
        name: 'me'
      },
      {
        token: 'from:them',
        label: 'From them',
        help: 'Messages other people sent',
        avatar: '',
        icon: 'group',
        name: 'them'
      },
      ...candidates.values()
    ].sort((a, b) =>
      a.name === 'me'
        ? -1
        : b.name === 'me'
          ? 1
          : a.name === 'them'
            ? -1
            : b.name === 'them'
              ? 1
              : timestamp(b.chat) - timestamp(a.chat) || a.name.localeCompare(b.name)
    );
    this.senderChoicesCache = choices;
    return choices;
  },
  suggest(this: UnifiedSearch, { explicit = false } = {}) {
    const query = this.input.value,
      match = query.match(/(?:^|[\s(])([^\s"]*)$/),
      token = match?.[1] || '',
      prefix = query.slice(0, query.length - token.length),
      normalized = C().normalize(token),
      options: SuggestionOption[] = [];
    if (explicit) {
      this.suggestionDismissedPrefix = null;
      // Message fields (from:, has:, before:, after:) belong to Messages and All, not People.
      if (this.messageScope())
        for (const [word, label, shape] of searchOperators)
          options.push({ token: word + ':', label, icon: shape });
      for (const option of booleanOperators) options.push({ ...option, icon: 'search' });
    } else {
      const hasColonOp = /^(has|before|after):/i.test(token);
      if (this.suggestionDismissedPrefix !== null) {
        if (prefix === this.suggestionDismissedPrefix && !hasColonOp) {
          this.closeSuggestions();
          return;
        }
        this.suggestionDismissedPrefix = null;
      }
      const value = this.messageScope() ? token.match(/^(has|before|after):(.*)$/i) : null;
      if (value) {
        const kind = value[1].toLowerCase(),
          valPrefix = C().normalize(value[2]);
        if (kind === 'has') {
          for (const [type, label, shape] of messageTypes)
            if (type.startsWith(valPrefix) || label.toLowerCase().startsWith(valPrefix))
              options.push({ token: 'has:' + type, label, icon: shape });
        } else {
          options.push({ token: 'Custom', label: 'Choose a date', icon: 'calendar', dateMode: kind });
          const now = new Date(),
            iso = (date: Date) =>
              [
                date.getFullYear(),
                String(date.getMonth() + 1).padStart(2, '0'),
                String(date.getDate()).padStart(2, '0')
              ].join('-'),
            yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1),
            candidates = [
              [iso(now), 'Today'],
              [iso(yesterday), 'Yesterday'],
              [iso(new Date(now.getFullYear(), now.getMonth(), 1)), 'This month'],
              [iso(new Date(now.getFullYear(), 0, 1)), 'This year']
            ];
          if (valPrefix && !C().dateBounds({ from: valPrefix }).invalid)
            candidates.unshift([valPrefix, C().dayLabel(valPrefix + 'T12:00:00')]);
          const seen = new Set();
          for (const [date, label] of candidates)
            if (date.startsWith(valPrefix) && !seen.has(date)) {
              seen.add(date);
              options.push({ token: kind + ':' + date, label, icon: 'calendar' });
            }
        }
      } else if (token && !token.includes(':')) {
        // Preemptively pop up the matching field operator, or an uppercase Boolean of 2+ letters after a term.
        if (this.messageScope())
          for (const [word, label, shape] of searchOperators)
            if (normalized === word) options.push({ token: word + ':', label, icon: shape });
        if (prefix.trim() && token.length >= 2 && /^[A-Z]+$/.test(token)) {
          for (const option of booleanOperators)
            if (/^[A-Z]+$/.test(option.token) && option.token.startsWith(token))
              options.push({ ...option, icon: 'search' });
        }
      }
    }
    if (!options.length) {
      this.closeSuggestions();
      return;
    }
    this.suggestionsAtBoundary = Boolean(explicit);
    this.suggestionPrefix = explicit && !token ? query : prefix;
    this.suggestionOptions = options;
    this.suggestionIndex = -1;
    this.suggestions.hidden = false;
    this.suggestions.replaceChildren();
    for (const [index, option] of options.entries()) {
      const el = button('', 'suggestion-option menu-option operator-option', () =>
        this.acceptSuggestion(index)
      );
      el.id = 'rcs-suggestion-' + index;
      el.setAttribute('role', 'option');
      el.setAttribute('aria-selected', 'false');
      el.append(
        svg(option.icon!),
        make('code', 'operator-token', option.token),
        make('span', 'operator-label', option.label)
      );
      this.suggestions.append(el);
    }
  },
  acceptSuggestion(this: UnifiedSearch, index: number) {
    const option = this.suggestionOptions![index];
    if (!option) return;
    this.suggestionDismissedPrefix = null;
    this.closeSuggestions();
    if (option.dateMode && this.datePicker) {
      this.pendingDateOperator = { kind: option.dateMode, prefix: this.suggestionPrefix! };
      this.datePicker.show(option.dateMode === 'before' ? 'Before' : 'After');
      this.controlButtons.date?.setAttribute('aria-expanded', 'true');
      return;
    }
    const field = option.token.match(/^(has|before|after):(.+)$/),
      parsed = C().parseQuery(this.input.value);
    if (field && this.queryState && !parsed.hasOperators && !parsed.explicitBoolean) {
      this.queryState.apply(field[1], field[2]);
      this.setQuery(this.suggestionPrefix!);
      this.closeSuggestions();
      return;
    }
    this.setQuery(this.suggestionPrefix + (option.insert ?? option.token));
    if (option.insert) this.closeSuggestions();
  },
  completeDateOperator(this: UnifiedSearch, selection: RCSDatePickerSelection | undefined) {
    const pending = this.pendingDateOperator;
    if (!pending || !selection?.start) return false;
    this.pendingDateOperator = null;
    this.closeSuggestions();
    const parsed = C().parseQuery(pending.prefix);
    if (this.queryState && !parsed.hasOperators && !parsed.explicitBoolean) {
      this.queryState.apply(pending.kind, selection.start);
      this.setQuery(pending.prefix);
    } else this.setQuery(pending.prefix + pending.kind + ':' + selection.start);
    this.closeSuggestions();
    return true;
  }
};
