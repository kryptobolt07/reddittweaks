import type { UnifiedSearch } from './controller';
import type { MessagePreview, ChatRecord, SenderChoice, BackfillState, VirtualItem } from './types';
import { C, timestamp, parseSeqNum, direct, request, unread } from './helpers';

export const resultModelMethods = {
  setItems(this: UnifiedSearch, items: Omit<VirtualItem, 'offset' | 'dayIndex' | 'lastMessageIndex'>[]) {
    let offset = 0,
      dayIndex = -1,
      lastMessageIndex = -1;
    const context = JSON.stringify([this.queryValue(), this.sort, this.snippetMax || 60]);
    const next: VirtualItem[] = items.map((item, index) => {
      if (item.kind === 'day') dayIndex = index;
      if (item.kind === 'message') lastMessageIndex++;
      const r = item.record,
        value: VirtualItem = { ...item, offset, dayIndex, lastMessageIndex };
      let details: unknown[];
      if (item.kind === 'chat') {
        const preview = this.chatPreview(r as ChatRecord);
        details = [
          (r as ChatRecord).name,
          (r as ChatRecord).avatar,
          (r as ChatRecord).timestamp,
          (r as ChatRecord).lastSeq,
          (r as ChatRecord).accountUnavailable,
          (r as ChatRecord).accountState,
          (r as ChatRecord).historicalName,
          (r as ChatRecord).membership,
          (r as ChatRecord).type,
          unread(r as ChatRecord),
          preview?.text,
          preview?.stale,
          preview?.authorSelf,
          preview?.author,
          preview?.attachmentType,
          preview?.attachmentPreview,
          preview?.attachmentMime,
          preview?.attachmentWidth,
          preview?.attachmentHeight,
          this.summaries.get((r as ChatRecord).id)?.timestamp,
          this.previewResults?.get((r as ChatRecord).id)
        ];
      } else if (item.kind === 'message') {
        // Compare the payload directly so every row key stays small even for a long body or attachment URL.
        const previous = this.itemsByKey?.get(item.key!),
          payload = previous?.messagePayload;
        if (
          payload &&
          payload.text === (r as RCSMessageRecord).text &&
          payload.preview === (r as RCSMessageRecord).attachmentPreview
        ) {
          payload.text = (r as RCSMessageRecord).text;
          payload.preview = (r as RCSMessageRecord).attachmentPreview;
          value.messagePayload = payload;
        } else {
          this.messagePayloadRevision = (this.messagePayloadRevision || 0) + 1;
          value.messagePayload = {
            text: (r as RCSMessageRecord).text,
            preview: (r as RCSMessageRecord).attachmentPreview,
            revision: this.messagePayloadRevision
          };
        }
        details = [
          value.messagePayload.revision,
          (r as RCSMessageRecord).searchPreview,
          (r as RCSMessageRecord).attachmentType,
          (r as RCSMessageRecord).attachmentMime,
          (r as RCSMessageRecord).attachmentWidth,
          (r as RCSMessageRecord).attachmentHeight,
          (r as RCSMessageRecord).timestamp,
          (r as RCSMessageRecord).authorSelf,
          (r as RCSMessageRecord).author,
          (r as RCSMessageRecord).avatar,
          item.chat!.name,
          item.chat!.avatar,
          item.chat!.type,
          item.chat!.participantIds?.length,
          item.chat!.participants?.length,
          item.chat!.accountUnavailable,
          item.chat!.accountState,
          item.chat!.historicalName,
          (r as RCSMessageRecord).authorUnavailable,
          (r as RCSMessageRecord).authorHistorical
        ];
      } else if (item.kind === 'value') {
        const c = (r as SenderChoice).chat,
          preview = c ? this.chatPreview(c) : item.preview;
        details = [
          (r as SenderChoice).name,
          (r as SenderChoice).avatar,
          c?.timestamp,
          c?.membership,
          c?.accountUnavailable,
          c?.accountState,
          c?.historicalName,
          preview?.text,
          preview?.stale,
          preview?.groupName,
          preview?.authorSelf,
          preview?.author,
          preview?.attachmentType,
          preview?.attachmentPreview,
          preview?.attachmentMime,
          preview?.attachmentWidth,
          preview?.attachmentHeight
        ];
      } else if (item.kind === 'loading-more') details = ['loading-more'];
      else
        details = [
          item.text,
          item.query,
          (r as ChatRecord | undefined)?.name,
          (r as ChatRecord | undefined)?.avatar
        ];
      value.renderKey = context + JSON.stringify([item.key, item.kind, details]);
      if (item.kind === 'message')
        value.height =
          this.messageHeights.get(value.renderKey) || this.keyHeights?.get(item.key!) || value.height;
      offset += value.height;
      return value;
    });
    const prev = this.items;
    let same = this.itemsStamp === 'valid' && prev?.length === next.length;
    if (same)
      for (let i = 0; i < next.length; i++) {
        if (
          next[i].renderKey !== prev[i].renderKey ||
          next[i].height !== prev[i].height ||
          (next[i].kind === 'loading-more' && next[i].text !== prev[i].text)
        ) {
          same = false;
          break;
        }
        // Keep the virtual item and hit list on the same refreshed record.
        if (next[i].kind === 'message') prev[i].record = next[i].record;
      }
    if (same) return;
    // Every rebuild keeps the row the reader is looking at in place. Global search adds conversations and messages,
    // summaries and opened rooms re-key rows, and a refreshed search inserts hits: drawn at the old scroll offset,
    // anything added, removed or re-sized above the viewport moved the whole list (only the saved-search refresh
    // used to restore its place). The new offset is applied by the next renderWindow.
    const top = Number.isFinite(this.anchoredTop) ? this.anchoredTop : this.results?.scrollTop || 0;
    let anchor: { key: string; kind: string; within: number } | null = null;
    if (top! > 0)
      for (const item of this.items || [])
        if (item.key && item.offset + item.height > top!) {
          anchor = { key: item.key, kind: item.kind, within: top! - item.offset };
          break;
        }
    this.itemsStamp = 'valid';
    this.items = next;
    this.itemsByKey = new Map(next.filter((item) => item.key).map((item) => [item.key!, item]));
    this.totalHeight = offset;
    this.itemsRevision = (this.itemsRevision || 0) + 1;
    const found = anchor && this.itemsByKey.get(anchor.key);
    if (found && found.kind === anchor!.kind) {
      const nextTop = Math.max(0, found.offset + anchor!.within);
      if (Math.abs(nextTop - top!) > 0.5) this.anchoredTop = nextTop;
    }
  },
  // People previews: a chat on screen with no saved message gets its newest events read once (bridge method latest),
  // saved through the normal cache path, then the summaries reload (docs/chat-history-search-spec.md, People Previews).
  wantPreview(this: UnifiedSearch, id: string) {
    if (!id || this.contextInvalidated || !globalThis.RCSData?.request || this.previewTried?.has(id)) return;
    (this.previewQueue ||= new Set()).add(id);
    clearTimeout(this.previewTimer!);
    this.previewTimer = setTimeout(() => this.fetchPreviews(), 250);
  },
  async fetchPreviews(this: UnifiedSearch) {
    if (this.previewBusy || this.destroyed || this.suspended || !this.previewQueue?.size) return;
    this.previewTried ||= new Set();
    this.previewResults ||= new Map();
    const ids = [...this.previewQueue].filter((id) => !this.previewTried!.has(id)).slice(0, 12);
    for (const id of ids) {
      this.previewQueue.delete(id);
      this.previewTried.add(id);
    }
    if (!ids.length) return;
    this.previewBusy = true;
    const owner = this.owner,
      generation = this.generation;
    try {
      const result = await RCSData!.request<{ rooms?: Record<string, string> }>('latest', { roomIds: ids })
        .promise;
      if (this.destroyed || generation !== this.generation || owner !== this.owner) return;
      for (const [id, state] of Object.entries(result?.rooms || {})) this.previewResults.set(id, state);
      this.summaryDirty = true;
      this.loadSummaries();
    } catch {
      // A failed read can be tried again on a later render.
      if (generation === this.generation && owner === this.owner)
        for (const id of ids) this.previewTried.delete(id);
    } finally {
      this.previewBusy = false;
      if (this.previewQueue?.size && !this.destroyed) {
        clearTimeout(this.previewTimer!);
        this.previewTimer = setTimeout(() => this.fetchPreviews(), 400);
      }
    }
  },
  chatPreview(this: UnifiedSearch, chat: ChatRecord): MessagePreview | null {
    const stored = this.summaries?.get(chat.id),
      dir = chat.lastPreview;
    const valid = (p: MessagePreview | undefined): p is MessagePreview =>
      Boolean(p && (p.text?.trim() || p.attachmentType === 'image'));
    const candidates = [stored, dir].filter(valid);
    if (!candidates.length) return null;
    candidates.sort((a, b) => timestamp(b) - timestamp(a) || (b.seq ?? -1) - (a.seq ?? -1));
    const best = candidates[0],
      chatSeq = parseSeqNum(chat.lastSeq);
    const stale = Boolean(
      (chatSeq !== null && best.seq != null && best.seq < chatSeq) || timestamp(chat) > timestamp(best)
    );
    return stale ? { ...best, stale: true } : best;
  },
  groupPreviewsForSenders(this: UnifiedSearch, names: string[]) {
    const namesByKey = new Map(
      names
        .filter((name) => name && !['me', 'them', 'You', 'Other people'].includes(name))
        .map((name) => [name, C().normalize(name)])
    );
    const wanted = new Set(namesByKey.values());
    const previews = new Map<string, MessagePreview>();
    if (!wanted.size) return previews;
    for (const chat of this.cache.values()) {
      if (direct(chat)) continue;
      const preview = this.chatPreview(chat);
      if (!preview || preview.authorSelf) continue;
      const author = C().normalize(preview.author);
      if (!wanted.has(author)) continue;
      const best = previews.get(author);
      if (!best || timestamp(preview) > timestamp(best))
        previews.set(author, { ...preview, groupName: chat.name || 'Group chat' });
    }
    return new Map([...namesByKey].map(([name, key]) => [name, previews.get(key)]));
  },
  chatRowHeight(this: UnifiedSearch) {
    return this.nativeRowHeight || 64;
  },
  backfillFooterLabel(this: UnifiedSearch, state: BackfillState | null) {
    if (this.loadingMore) return 'Loading more matches…';
    if (state?.rateLimited) return 'Paused for Reddit’s rate limit…';
    return state?.watermark! > 0
      ? `Searching older messages (back to ${C().dayLabel(state!.watermark)})…`
      : 'Searching older messages…';
  },
  makeItems(this: UnifiedSearch, peopleRecords?: ChatRecord[] | null) {
    if (this.suspended || this.destroyed || this.queryPending) return;
    if (this.panel.hidden) {
      this.setItems([]);
      return;
    }
    const picker = this.valuePicker();
    if (!picker && C().parseQuery(this.queryValue()).invalid) {
      this.setItems([]);
      return;
    }
    if (picker) {
      const choices = this.valueChoices(),
        previews = this.groupPreviewsForSenders(
          choices.filter((choice) => !choice.chat).map((choice) => choice.name)
        );
      const items: Omit<VirtualItem, 'offset' | 'dayIndex' | 'lastMessageIndex'>[] = choices.map((choice) => {
        const preview = choice.chat ? null : previews.get(choice.name) || null;
        const rich = choice.chat
          ? this.chatPreview(choice.chat) || choice.chat.accountUnavailable || request(choice.chat)
          : preview;
        return {
          kind: 'value',
          record: choice,
          key: 'value:' + choice.token,
          preview,
          height: rich ? this.chatRowHeight(choice.chat) : 52
        };
      });
      if (!choices.length) items.push({ kind: 'empty', height: 160 });
      this.setItems(items);
      return;
    }
    const items: Omit<VirtualItem, 'offset' | 'dayIndex' | 'lastMessageIndex'>[] = [],
      people = this.scope === 'messages' ? [] : peopleRecords || this.people(),
      parametersKey = JSON.stringify(this.parameters()),
      visibleHits = this.appliedKey === parametersKey ? this.savedHits : [],
      activeBf = this.activeBackfillState(),
      bs = activeBf?.bs || null,
      backfillRunning = bs?.state === 'running';
    this.visiblePeopleCount = people.length;
    this.visibleMessageCount = visibleHits.length;
    if (
      !this.input.value &&
      !this.filtersActive() &&
      this.scope !== 'messages' &&
      this.focused &&
      this.recent.length
    ) {
      items.push({ kind: 'heading', text: 'Recent searches', height: 32 });
      for (const query of this.recent)
        items.push({ kind: 'recent', query, key: 'recent:' + query, height: 42 });
    }
    if (this.scope !== 'messages') {
      if (this.searchingMode() && this.scope === 'all')
        items.push({ kind: 'heading', text: `People · ${people.length}`, height: 32 });
      for (const record of people)
        items.push({ kind: 'chat', record, key: 'chat:' + record.id, height: this.chatRowHeight(record) });
    }
    if (this.searchingMode() && this.scope !== 'people') {
      const headingPlus = Boolean(
        bs && (bs.state === 'running' || bs.state === 'paused') && this.savedTotal > 0
      )
        ? '+'
        : '';
      if (this.scope === 'all')
        items.push({
          kind: 'heading',
          text: `Messages · ${this.countKey === parametersKey ? this.savedTotal.toLocaleString() + headingPlus : '…'}`,
          height: 32
        });
      let lastDay: string | null = null;
      for (const record of visibleHits) {
        const chat: ChatRecord = this.cache.get(record.roomId!) || {
          id: record.roomId!,
          name: 'Saved conversation'
        };
        const day = C().dayKey(record.timestamp!);
        if (this.sort !== 'relevant' && day !== lastDay) {
          items.push({
            kind: 'day',
            text: C().dayLabel(record.timestamp!),
            height: Math.max(28, parseFloat(this.nativeAppearance?.['--rcs-row-time-line-height']!) || 28)
          });
          lastDay = day;
        }
        items.push({
          kind: 'message',
          chat,
          record,
          key: 'message:' + record.roomId + ':' + record.id,
          height: this.messageRowHeight(chat, record)
        });
      }
      if (this.hasMore && this.appliedKey === parametersKey)
        items.push({ kind: 'more', key: 'more', height: 44 });
      if (visibleHits.length && (this.loadingMore || backfillRunning)) {
        items.push({
          kind: 'loading-more',
          key: 'loading-more',
          text: this.backfillFooterLabel(bs),
          height: this.chatRowHeight() * 2 + 28
        });
      }
    }
    if (
      (this.scope === 'people'
        ? !people.length
        : this.scope === 'messages'
          ? !visibleHits.length
          : !people.length && (!this.searchingMode() || !visibleHits.length)) &&
      !(this.searching && !this.cache.size)
    )
      items.push({ kind: 'empty', height: 200 });
    this.setItems(items);
  }
};
