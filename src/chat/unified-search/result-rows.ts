import type { UnifiedSearch } from './controller';
import type { MessagePreview, ChatRecord, SenderChoice, VirtualItem } from './types';
import {
  C,
  make,
  svg,
  accountMarker,
  markerIcon,
  button,
  icon,
  loadingMoreFooter,
  timestamp,
  previewBodyText,
  direct,
  request,
  unread
} from './helpers';

interface ResultRowsMethods {
  time(value: RCSTimestamp | null | undefined, options?: { message?: boolean }): HTMLTimeElement;
  avatar(chat: { name?: string; avatar?: string }, key: string): HTMLElement;
  mediaResized(record: RCSMediaRecord): void;
  invalidateMediaMeasurements(): void;
  messageRowHeight(chat: ChatRecord, record?: RCSMessageRecord): number;
  marked(
    record: RCSMessageRecord,
    chat?: ChatRecord | Record<string, never>,
    excerpt?: { text: string; ranges?: RCSRange[] }
  ): HTMLElement;
  messageRow(record: RCSMessageRecord, chat: ChatRecord): HTMLDivElement;
  chatRow(
    chat: ChatRecord,
    key: string,
    select?: (event: MouseEvent) => void,
    query?: string,
    overridePreview?: MessagePreview | null
  ): HTMLButtonElement;
  buildItem(item: VirtualItem): HTMLElement;
  renderItem(item: VirtualItem): HTMLElement;
}

export const resultRowsMethods: ResultRowsMethods = {
  time(this: UnifiedSearch, value: RCSTimestamp | null | undefined, { message = false } = {}) {
    const known = Boolean(value) && Number.isFinite(new Date(value!).getTime()),
      el = make(
        'time',
        'row-time',
        known ? (message ? C().messageTime(value!, { sort: this.sort }) : C().compactTime(value!)) : ''
      );
    el.title = C().fullTimestamp(known ? value! : NaN);
    if (known) el.dateTime = new Date(value!).toISOString();
    return el;
  },
  avatar(this: UnifiedSearch, chat: { name?: string; avatar?: string }, key: string) {
    const raw = typeof chat.avatar === 'string' && /^https:\/\//.test(chat.avatar) ? chat.avatar : '';
    const source = (() => {
      if (!raw) return '';
      try {
        const u = new URL(raw);
        if (
          u.hostname === 'i.redd.it' &&
          /^\/snoovatar\/avatars\/[0-9a-z_-]+\.png$/i.test(u.pathname) &&
          !/-headshot\.png$/i.test(u.pathname)
        ) {
          u.pathname = u.pathname.replace(/\.png$/i, '-headshot.png');
          u.search = '';
          return u.href;
        }
      } catch {}
      return raw;
    })();
    if (!source) {
      const el = make(
        'span',
        'avatar initials',
        String(chat.name || '?')
          .split(/[\s_-]+/)
          .slice(0, 2)
          .map((part) => part[0])
          .join('')
          .toUpperCase()
      );
      el.setAttribute('aria-hidden', 'true');
      return el;
    }
    const cached = this.imageCache.get(key);
    if (cached?.source === source) {
      this.imageCache.delete(key);
      this.imageCache.set(key, cached);
      return cached.element;
    }
    const snoo = /\/snoovatar\/avatars\/|redditstatic\.com\/avatars\//i.test(source),
      element = make('img', 'avatar' + (snoo ? ' avatar-snoovatar' : ''));
    element.alt = '';
    element.width = 32;
    element.height = 32;
    element.loading = 'lazy';
    element.referrerPolicy = 'no-referrer';
    if (source !== raw)
      element.addEventListener(
        'error',
        () => {
          if (element.src === source) element.src = raw;
        },
        { once: true }
      );
    element.src = source;
    this.imageCache.set(key, { source, element });
    while (this.imageCache.size > 160) this.imageCache.delete(this.imageCache.keys().next().value!);
    return element;
  },
  mediaResized(this: UnifiedSearch, record: RCSMediaRecord) {
    if (this.destroyed || this.suspended) return;
    this.changedMedia ||= new Set();
    this.changedMedia.add('message:' + record.roomId + ':' + record.id);
    if (this.mediaFrame) return;
    this.mediaFrame = requestAnimationFrame(() => {
      this.mediaFrame = 0;
      if (this.destroyed || this.suspended || this.queryPending) return;
      this.invalidateMediaMeasurements();
      this.renderWindow();
    });
  },
  invalidateMediaMeasurements(this: UnifiedSearch) {
    for (const item of this.items)
      if (this.changedMedia!.has(item.key!)) this.messageHeights.delete(item.renderKey!);
    this.changedMedia!.clear();
    this.renderedWindow = '';
  },
  messageRowHeight(this: UnifiedSearch, chat: ChatRecord, record: RCSMessageRecord = {}) {
    const prefix = C().messageSender(record, chat).prefix,
      length = prefix.length + (record.searchPreview?.length || record.text?.length || 0);
    return Math.max(
      this.nativeRowHeight || 64,
      record.attachmentType === 'image'
        ? 48 +
            ((globalThis.RCSMediaPreview as RCSMediaPreviewApi | undefined)?.fitSize({
              width: record.attachmentWidth,
              height: record.attachmentHeight
            }).height || 64) +
            (prefix ? 22 : 0)
        : length > 80
          ? 96
          : length > 32
            ? 80
            : 64
    );
  },
  marked(
    this: UnifiedSearch,
    record: RCSMessageRecord,
    chat: ChatRecord | Record<string, never> = this.cache.get(record.roomId || this.room!) || {},
    excerpt: { text: string; ranges?: RCSRange[] } = C().searchExcerpt(record, this.queryValue(), {
      wholeWord: this.wholeWord,
      max: this.snippetMax || 60
    })
  ) {
    if (record.attachmentType === 'image' && this.mediaView)
      return this.mediaView.render(record, {
        owner: this.owner,
        prefix: C().messageSender(record, chat).prefix
      });
    const el = make('span', 'snippet');
    if (record.searchPreview?.link ?? /(?:https?:\/\/|www\.)/i.test(record.text!))
      el.classList.add('link-snippet');
    const sender = C().messageSender(record, chat);
    if (sender.prefix) el.append(make('span', sender.self ? 'you-prefix' : 'sender-prefix', sender.prefix));
    let at = 0;
    for (const [start, end] of excerpt.ranges!) {
      el.append(
        document.createTextNode(excerpt.text.slice(at, start)),
        make('mark', '', excerpt.text.slice(start, end))
      );
      at = end;
    }
    el.append(document.createTextNode(excerpt.text.slice(at)));
    return el;
  },
  messageRow(this: UnifiedSearch, record: RCSMessageRecord, chat: ChatRecord) {
    const el = make('div', 'message-result');
    const open = button('', 'message-open', () => {
      this.active = 'message:' + record.roomId + ':' + record.id;
      this.renderWindow();
      this.openMessage(record);
    });
    const sender = C().messageSender(record, chat),
      snippet: { text: string; ranges?: RCSRange[] } =
        record.attachmentType === 'image'
          ? {
              text: (globalThis.RCSMediaPreview as RCSMediaPreviewApi | undefined)?.label(record) || 'Image'
            }
          : C().searchExcerpt(record, this.queryValue(), {
              wholeWord: this.wholeWord,
              max: this.snippetMax || 60
            });
    open.setAttribute(
      'aria-label',
      `${sender.label} sent: ${snippet.text}. In ${chat.name || 'Saved conversation'}. ${C().fullTimestamp(record.timestamp!)}. Open message.`
    );
    const person = { ...chat, avatar: chat.avatar || (!sender.group && !sender.self ? record.avatar : '') };
    open.append(this.avatar(person, 'message:' + record.roomId + ':' + record.id));
    const copy = make('span', 'message-copy row-main'),
      heading = make('span', 'message-heading row-top');
    const name = make('span', 'message-name row-title', chat.name || 'Saved conversation');
    name.title = name.textContent;
    const unavailable = Boolean(
        (chat.accountUnavailable && !sender.group) || (record.authorUnavailable && !sender.self)
      ),
      title = make('span', 'message-identity');
    title.append(name);
    if (unavailable) {
      const marker = accountMarker(sender.group ? '' : chat.accountState),
        label = sender.group ? 'Unavailable sender: ' + sender.label : marker.label,
        badge = make('span', 'unavailable-marker');
      badge.title =
        label +
        ' · ' +
        marker.detail.split(' · ')[1] +
        (chat.historicalName || record.authorHistorical ? ' · Retained identity' : '');
      badge.setAttribute('role', 'img');
      badge.setAttribute('aria-label', label);
      badge.append(markerIcon(sender.group ? accountMarker('') : marker));
      title.append(badge);
      open.setAttribute('aria-label', open.getAttribute('aria-label') + ' ' + label + '.');
    }
    heading.append(title, this.time(record.timestamp, { message: true }));
    copy.append(heading, this.marked(record, chat, snippet));
    open.append(copy);
    el.append(open);
    return el;
  },
  chatRow(
    this: UnifiedSearch,
    chat: ChatRecord,
    key: string,
    select?: (event: MouseEvent) => void,
    query: string = this.input.value,
    overridePreview?: MessagePreview | null
  ) {
    const summary = overridePreview !== undefined ? overridePreview : this.chatPreview(chat),
      el = button(
        '',
        'result-row chat-result' + (unread(chat) ? ' unread' : ''),
        select ||
          (() => {
            this.active = 'chat:' + chat.id;
            this.openChat(chat);
          })
      );
    el.setAttribute('aria-label', `Open ${chat.name}${unread(chat) ? ', unread' : ''}`);
    el.append(this.avatar(chat, key));
    const main = make('span', 'row-main'),
      top = make('span', 'row-top');
    const title = make('span', 'row-title');
    title.title = chat.name;
    const excerpt = C().excerpt(chat.name, query, { max: 38, shortTermsWholeWord: false });
    let at = 0;
    for (const [start, end] of excerpt.ranges) {
      title.append(
        document.createTextNode(excerpt.text.slice(at, start)),
        make('mark', '', excerpt.text.slice(start, end))
      );
      at = end;
    }
    title.append(document.createTextNode(excerpt.text.slice(at)));
    top.append(
      title,
      this.time(Math.max(timestamp(chat), timestamp(this.summaries?.get(chat.id)), timestamp(summary)))
    );
    if (unread(chat)) {
      const dot = make('span', 'unread-dot');
      dot.setAttribute('aria-label', 'Unread');
      top.append(dot);
    }
    main.append(top);
    const secondary = make('span', 'row-secondary');
    if ((!summary || summary.stale) && overridePreview === undefined) this.wantPreview(chat.id);
    const previewState = !summary && this.previewResults?.get(chat.id);
    if (previewState === 'none' || previewState === 'empty')
      secondary.append(make('span', 'row-snippet', 'No messages yet'));
    if (summary) {
      const groupTag = summary.groupName ? summary.groupName + ' · ' : '';
      if (summary.attachmentType === 'image' && !summary.stale && !groupTag && this.mediaView) {
        const media = this.mediaView.render(summary, {
          owner: this.owner,
          compact: true,
          prefix: C().messageSender(summary, chat).prefix
        });
        media.classList.add('row-image-preview');
        secondary.append(media);
      } else {
        const body = previewBodyText(summary),
          prefix = groupTag || C().messageSender(summary, chat).prefix,
          snippet = make('span', 'row-snippet', prefix + body);
        secondary.append(snippet);
      }
    }
    if (chat.accountUnavailable || request(chat) || !direct(chat)) {
      const marker = chat.accountUnavailable ? accountMarker(chat.accountState, chat.historicalName) : null,
        meta = make('span', 'row-meta', marker ? '' : request(chat) ? 'Request' : 'Group');
      meta.title = marker ? marker.detail : request(chat) ? 'Request pending' : 'Group chat';
      if (marker) {
        meta.classList.add('unavailable-marker');
        meta.setAttribute('role', 'img');
        meta.setAttribute('aria-label', marker.label);
        meta.append(markerIcon(marker));
      }
      secondary.append(meta);
    }
    if (secondary.childNodes.length) main.append(secondary);
    el.append(main);
    return el;
  },
  buildItem(this: UnifiedSearch, item: VirtualItem) {
    let el: HTMLElement;
    if (item.kind === 'chat') el = this.chatRow(item.record as ChatRecord, item.key!);
    else if (item.kind === 'value')
      el = this.valueRow(
        item.record as SenderChoice,
        item.key!,
        (item.record as SenderChoice).chat ? undefined : item.preview
      );
    else if (item.kind === 'message') el = this.messageRow(item.record as RCSMessageRecord, item.chat!);
    else if (item.kind === 'recent') {
      el = make('div', 'recent-row');
      el.append(
        button(
          item.query!,
          '',
          () => {
            this.input.value = item.query!;
            this.invalidate();
            this.input.focus({ preventScroll: true });
          },
          'history'
        ),
        icon('Remove recent search ' + item.query, 'close', () => {
          this.recent = this.recent.filter((value) => value !== item.query);
          this.writeRecent();
          this.makeItems();
          this.renderWindow();
        })
      );
    } else if (item.kind === 'heading' || item.kind === 'day')
      el = make(
        item.kind === 'day' ? 'h3' : 'h2',
        item.kind === 'day' ? 'day-heading' : 'recent-heading',
        item.text
      );
    else if (item.kind === 'hint') el = make('p', 'recent-hint', item.text);
    else if (item.kind === 'more')
      el = button(
        this.loadingMore ? 'Loading more saved matches…' : 'Load more saved matches',
        'load-more control-pill',
        () => this.searchSaved(true)
      );
    else if (item.kind === 'loading-more') el = loadingMoreFooter(item.text || 'Searching older messages…');
    else {
      const activeBf = this.activeBackfillState(),
        bs = activeBf?.bs || null,
        pausedOlder = Boolean(this.scope !== 'people' && !this.searchError && bs?.state === 'paused'),
        wm = pausedOlder && bs!.watermark > 0 ? C().dayLabel(bs!.watermark) : '',
        checkingCache =
          this.scope !== 'people' &&
          (this.importing || this.backfillState?.state === 'running') &&
          !this.searchError;
      if (checkingCache) this.emptyShownFor = this.emptyKey();
      el = make('div', 'empty-state');
      el.append(
        svg('search'),
        make(
          'h2',
          '',
          checkingCache
            ? this.backfillState?.state === 'running'
              ? 'No matches yet'
              : 'No saved matches yet'
            : pausedOlder
              ? 'No newer matches yet'
              : this.searchError
                ? 'Saved search unavailable'
                : this.valuePicker()
                  ? 'No matching people'
                  : this.scope === 'people'
                    ? 'No chats found'
                    : this.searchingMode()
                      ? 'No messages match'
                      : 'No conversations saved yet'
        ),
        make(
          'p',
          '',
          this.searchError ||
            (checkingCache
              ? this.backfillState?.state === 'running'
                ? 'Searching older messages across your chats. Results appear as messages are found.'
                : 'Checking Reddit’s local cache. Results appear as messages are saved.'
              : pausedOlder
                ? wm
                  ? `Searched back to ${wm}. Continue searching to check older messages.`
                  : 'Continue searching to check older messages.'
                : this.filtersActive()
                  ? 'Try removing a filter or searching another phrase.'
                  : this.input.value
                    ? 'Try a different name or fewer search terms.'
                    : 'Your accessible conversations will appear here.')
        )
      );
      if (pausedOlder)
        el.append(
          button('Search older messages', 'control-pill', () =>
            this.syncBackfill({ continueRun: true, maxRequests: 300 })
          )
        );
      if (this.filtersActive())
        el.append(
          button('Clear filters', 'control-pill', () => {
            this.queryState?.clear();
            this.chatType = this.filter = this.from = 'all';
            this.sort = 'newest';
            this.wholeWord = false;
            this.datePicker?.reset();
            this.invalidate();
          })
        );
    }
    if (item.key) {
      el.dataset.key = item.key;
      el.classList.toggle('keyboard-focus', item.key === this.active);
      const selected =
        item.kind === 'chat' && this.selectedRoomId
          ? (item.record as ChatRecord).id === this.selectedRoomId
          : item.key === this.selectedKey;
      el.classList.toggle('selected', selected);
      el.classList.toggle('selection-rail', item.key === this.railKey);
      el.classList.toggle('keyboard-preview', item.key === this.active && this.navigating);
      if (item.kind === 'chat' && selected) el.setAttribute('aria-current', 'page');
      if (item.key === this.active) el.id = 'rcs-active-search-result';
    }
    return el;
  },
  renderItem(this: UnifiedSearch, item: VirtualItem) {
    if (!item.key) return this.buildItem(item);
    let cached = this.rowCache.get(item.key);
    if (!cached || cached.signature !== item.renderKey) {
      cached = {
        signature: item.renderKey!,
        node: this.buildItem(item),
        wrapper: make('div', 'virtual-item')
      };
      this.rowCache.set(item.key, cached);
    } else {
      this.rowCache.delete(item.key);
      this.rowCache.set(item.key, cached);
    }
    const el = cached.node;
    if (item.kind === 'loading-more') {
      const labelEl = el.querySelector('.loading-more-text');
      if (labelEl && labelEl.textContent !== item.text) labelEl.textContent = item.text!;
      return el;
    }
    el.classList.toggle('keyboard-focus', item.key === this.active);
    const selected =
      item.kind === 'chat'
        ? (item.record as ChatRecord).id === this.selectedRoomId
        : item.key === this.selectedKey;
    el.classList.toggle('selected', selected);
    el.classList.toggle('selection-rail', item.key === this.railKey);
    el.classList.toggle('keyboard-preview', item.key === this.active && this.navigating);
    if (item.kind === 'chat' && selected) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
    if (item.key === this.active) el.id = 'rcs-active-search-result';
    else el.removeAttribute('id');
    while (this.rowCache.size > 160) this.rowCache.delete(this.rowCache.keys().next().value!);
    return el;
  }
};
