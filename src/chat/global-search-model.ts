/* Pure state and matching shared by the global search interface. */
(() => {
  'use strict';
  const alphaCollator = new Intl.Collator(undefined, { sensitivity: 'base' });
  const core = () => globalThis.RCSCore!;
  const mediaTypes: readonly string[] = Object.freeze(['image', 'file', 'video', 'gif', 'audio', 'link']);
  const mediaLabels: Record<string, string> = {
    image: 'Images',
    file: 'Files',
    video: 'Videos',
    gif: 'GIFs',
    audio: 'Audio',
    link: 'Links'
  };
  const senderValue = (value: string) => {
    value = String(value ?? '').trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    return value && !/[":\r\n]/.test(value) ? value : '';
  };
  const senderToken = (value: string) => 'from:' + (/[\s()]/.test(value) ? '"' + value + '"' : value);

  class QueryState {
    declare applied: Map<string, RCSGlobalSearchFilter>;
    constructor() {
      this.applied = new Map();
    }
    get filters() {
      return [...this.applied.values()].map((item) => ({ ...item }));
    }
    apply(kind: string, value: string) {
      kind = String(kind).toLowerCase();
      if (kind === 'from') {
        value = senderValue(value);
        if (!value) return null;
        const key = 'from:' + core().normalize(value),
          item = {
            key,
            kind,
            value,
            label: 'From ' + (key === 'from:me' ? 'you' : key === 'from:them' ? 'other people' : value),
            token: senderToken(value)
          };
        if (!this.applied.has(key)) this.applied.set(key, item);
        return { ...this.applied.get(key) };
      }
      if (kind === 'has') {
        value = core().normalize(value).replace(/s$/, '');
        if (!mediaTypes.includes(value)) return null;
        for (const [key, item] of this.applied) if (item.kind === 'has') this.applied.delete(key);
        const key = 'has:' + value,
          item = { key, kind, value, label: mediaLabels[value], token: key };
        this.applied.set(key, item);
        return { ...item };
      }
      if (kind === 'before' || kind === 'after') {
        value = String(value ?? '').trim();
        if (!value || core().dateBounds({ from: value }).invalid) return null;
        const key = kind + ':' + value,
          label = (kind === 'before' ? 'Before ' : 'On or after ') + core().dayLabel(value + 'T12:00:00'),
          item = { key, kind, value, label, token: key };
        this.applied.set(key, item);
        return { ...item };
      }
      return null;
    }
    remove(key: string) {
      return this.applied.delete(key);
    }
    clear() {
      this.applied.clear();
    }
    ingestDraft(draft: string, { commit = false }: { commit?: boolean } = {}) {
      draft = String(draft ?? '');
      // Keep typed fields in place until Enter: a later OR/NOT may make their
      // position significant. Boolean expressions always remain editable text.
      const parsed = core().parseQuery(draft);
      // Several typed media fields are conjunctive. A single-choice chip would
      // replace an earlier type, so leave such combinations in the draft.
      const mediaFields = (parsed.expr.children || []).filter(
        (node) => node.type === 'field' && node.field === 'has'
      );
      if (
        !commit ||
        parsed.invalid ||
        parsed.hasOperators ||
        parsed.explicitBoolean ||
        mediaFields.length > 1 ||
        mediaFields.some((node) =>
          this.filters.some(
            (item) => item.kind === 'has' && item.value !== core().normalize(node.value).replace(/s$/, '')
          )
        )
      )
        return draft;
      let output = '',
        start = 0,
        index = 0;
      // Scan complete tokens without touching whitespace or quoted text in the draft.
      while (index < draft.length) {
        if (/\s/.test(draft[index])) {
          index++;
          continue;
        }
        const tokenStart = index;
        let quoted = false;
        while (index < draft.length) {
          const char = draft[index];
          if (quoted && char === '\\' && /["\\]/.test(draft[index + 1] || '')) {
            index += 2;
            continue;
          }
          if (char === '"') quoted = !quoted;
          if (!quoted && /\s/.test(char)) break;
          index++;
        }
        const token = draft.slice(tokenStart, index),
          operator = token.match(/^(from|has|before|after):(.*)$/i);
        if (!operator || quoted) continue;
        const kind = operator[1].toLowerCase(),
          value = operator[2];
        const complete =
          index < draft.length ||
          commit ||
          (kind === 'has' && mediaTypes.includes(core().normalize(value).replace(/s$/, ''))) ||
          ((kind === 'before' || kind === 'after') && value && !core().dateBounds({ from: value }).invalid);
        if (complete && this.apply(kind, value)) {
          output += draft.slice(start, tokenStart);
          start = index;
        }
      }
      return output + draft.slice(start);
    }
    query(draft = '') {
      const filters = this.filters,
        text = String(draft ?? ''),
        parsed = core().parseQuery(text);
      if (filters.length && (parsed.hasOperators || parsed.explicitBoolean)) {
        // Sender chips remain alternatives, even when the draft uses explicit
        // Boolean syntax. Each other chip narrows the entire draft.
        const senders = filters.filter((item) => item.kind === 'from').map((item) => item.token);
        return [
          ...(senders.length ? ['(' + senders.join(' OR ') + ')'] : []),
          ...filters.filter((item) => item.kind !== 'from').map((item) => item.token),
          ...(text.trim() ? ['(' + text + ')'] : [])
        ].join(' AND ');
      }
      const tokens = filters.map((item) => item.token).join(' ');
      return tokens ? tokens + (text ? ' ' + text : '') : text;
    }
  }
  const timestamp = (record: RCSGlobalSearchRecord | null | undefined) =>
    typeof record?.timestamp === 'number'
      ? record.timestamp
      : Date.parse((record?.timestamp as string) || '') || 0;
  const direct = (record: RCSGlobalSearchRecord) =>
    ['direct', 'reddit_titled_direct'].includes(record.type!) ||
    ((!record.type || record.type === 'request') &&
      (record.participantIds?.length || record.participants?.length || 0) <= 1);
  const request = (record: RCSGlobalSearchRecord) =>
    record.membership === 'invite' ||
    /request|invite|pending/i.test(record.status || '') ||
    record.type === 'request';
  const unread = (record: RCSGlobalSearchRecord) =>
    record.unread === true || record.isUnread === true || Number(record.unreadCount) > 0;
  function legacyRoomAllowed(
    record: RCSGlobalSearchRecord,
    filter: string | ((record: RCSGlobalSearchRecord) => boolean)
  ) {
    if (typeof filter === 'function') return filter(record);
    const nativeDirect = ['direct', 'reddit_titled_direct'].includes(record.type!);
    return (
      !filter ||
      filter === 'all' ||
      (filter === 'unread' && unread(record)) ||
      (filter === 'groups' && !nativeDirect && !request(record)) ||
      (filter === 'requests' && request(record)) ||
      (filter === 'direct' && nativeDirect && !request(record)) ||
      (filter === 'unavailable' && record.accountUnavailable)
    );
  }
  function roomAllowed(
    record: RCSGlobalSearchRecord,
    { chatType = 'all', status = 'all' }: { chatType?: string; status?: string } = {}
  ) {
    return (
      (chatType === 'all' ||
        (chatType === 'direct' && direct(record)) ||
        (chatType === 'groups' && !direct(record))) &&
      (status === 'all' ||
        (status === 'unread' && unread(record)) ||
        (status === 'requests' && request(record)) ||
        (status === 'unavailable' && Boolean(record.accountUnavailable)))
    );
  }
  const recordList = <T>(records: RCSRecordSource<T>): T[] =>
    records && typeof (records as { values?: unknown }).values === 'function' && !Array.isArray(records)
      ? [...(records as Map<string, T>).values()]
      : [...((records as T[] | null | undefined) || [])];
  function queryFeedback(parsed: RCSParsedQuery) {
    const feedback = parsed.errors.join(' · '),
      hasField = (node: RCSQueryNode): boolean =>
        node.type === 'field' ||
        (node.type === 'not' && hasField(node.child!)) ||
        (node.children || []).some(hasField);
    return (
      feedback +
      (parsed.errors.includes('Put a word on both sides of OR') && hasField(parsed.expr)
        ? ' · Group chat-field alternatives, e.g. (from:alice OR from:bob).'
        : '')
    );
  }
  function peoplePredicate(
    draft: string,
    { wholeWord = false, ignoreFields = false }: { wholeWord?: boolean; ignoreFields?: boolean } = {}
  ) {
    const parsed = core().parseQuery(draft);
    const hasField = (node: RCSQueryNode): boolean =>
      node.type === 'field' ||
      (node.type === 'not' && hasField(node.child!)) ||
      (node.children || []).some(hasField);
    if (parsed.invalid) return () => false;
    // Message operators (from:, has:, before:, after:) describe messages. In All they leave the people rows empty; the
    // People tab (ignoreFields) leaves them out instead, so "alex has:image" lists Alex and a bare operator lists everyone.
    if (hasField(parsed.expr) && !ignoreFields) return () => false;
    const names = hasField(parsed.expr)
      ? core().splitQuery(parsed, ['and', 'or', 'not', 'term', 'phrase']).server
      : parsed;
    const predicate = core().prepareQuery(names, { wholeWord, shortTermsWholeWord: false });
    return (record: RCSGlobalSearchRecord) =>
      predicate({
        text: [
          record.name,
          ...(record.participants || []),
          ...(record.aliases || []),
          ...(record.accountUnavailable
            ? [
                record.accountState === 'banned'
                  ? 'banned suspended unavailable retained username'
                  : 'deleted unavailable retained username'
              ]
            : [])
        ].join(' ')
      });
  }
  function chatFilterCounts(
    records: RCSRecordSource<RCSGlobalSearchRecord>,
    draft = '',
    {
      chatType = 'all',
      status = 'all',
      wholeWord = false,
      ignoreFields = false
    }: { chatType?: string; status?: string; wholeWord?: boolean; ignoreFields?: boolean } = {}
  ) {
    const counts = {
      types: { all: 0, direct: 0, groups: 0 },
      statuses: { all: 0, unread: 0, requests: 0, unavailable: 0 }
    };
    const matches = peoplePredicate(draft, { wholeWord, ignoreFields });
    for (const record of recordList(records)) {
      if (!matches(record)) continue;
      for (const type of Object.keys(counts.types))
        if (roomAllowed(record, { chatType: type, status }))
          counts.types[type as keyof typeof counts.types]++;
      for (const state of Object.keys(counts.statuses))
        if (roomAllowed(record, { chatType, status: state }))
          counts.statuses[state as keyof typeof counts.statuses]++;
    }
    return counts;
  }
  function countPeople(
    records: RCSRecordSource<RCSGlobalSearchRecord>,
    draft = '',
    {
      filter = 'all',
      chatType = 'all',
      status = 'all',
      wholeWord = false,
      ignoreFields = false
    }: {
      filter?: string | ((record: RCSGlobalSearchRecord) => boolean);
      chatType?: string;
      status?: string;
      wholeWord?: boolean;
      ignoreFields?: boolean;
    } = {}
  ) {
    const matches = peoplePredicate(draft, { wholeWord, ignoreFields });
    let total = 0;
    const iterable: Iterable<RCSGlobalSearchRecord> =
      records && typeof (records as { values?: unknown }).values === 'function' && !Array.isArray(records)
        ? (records as Map<string, RCSGlobalSearchRecord>).values()
        : (records as RCSGlobalSearchRecord[] | null | undefined) || [];
    for (const record of iterable)
      if (legacyRoomAllowed(record, filter) && roomAllowed(record, { chatType, status }) && matches(record))
        total++;
    return total;
  }
  function matchPeople<T extends RCSGlobalSearchRecord>(
    records: RCSRecordSource<T>,
    draft = '',
    {
      filter = 'all',
      chatType = 'all',
      status = 'all',
      sort = 'newest',
      wholeWord = false,
      ignoreFields = false
    }: {
      filter?: string | ((record: T) => boolean);
      chatType?: string;
      status?: string;
      sort?: string | ((a: T, b: T) => number);
      wholeWord?: boolean;
      ignoreFields?: boolean;
    } = {}
  ) {
    const matches = peoplePredicate(draft, { wholeWord, ignoreFields });
    const newest = (a: RCSGlobalSearchRecord, b: RCSGlobalSearchRecord) => timestamp(b) - timestamp(a);
    const compare =
      typeof sort === 'function'
        ? sort
        : sort === 'oldest'
          ? (a: T, b: T) => timestamp(a) - timestamp(b)
          : sort === 'alphabetical'
            ? (a: T, b: T) =>
                alphaCollator.compare(String(a.name || ''), String(b.name || '')) || newest(a, b)
            : sort === 'unread'
              ? (a: T, b: T) => Number(unread(b)) - Number(unread(a)) || newest(a, b)
              : newest;
    return recordList(records)
      .filter(
        (record) =>
          legacyRoomAllowed(record, filter as string) &&
          roomAllowed(record, { chatType, status }) &&
          matches(record)
      )
      .sort(compare);
  }
  (globalThis as unknown as { RCSGlobalSearchModel?: unknown }).RCSGlobalSearchModel = Object.freeze({
    QueryState,
    matchPeople,
    countPeople,
    roomAllowed,
    chatFilterCounts,
    mediaTypes,
    queryFeedback
  });
})();
