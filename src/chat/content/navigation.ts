import type { SearchControl } from './control';
import { env } from './env';
import { schedule } from './lifecycle';
import type { ChatRecord, DataProgress, HistoryRecords } from './types';

export const navigationMethods = {
  move(this: SearchControl, direction: number, jump = false) {
    const total = this.hits.length;
    if (!total) return;
    const next =
      this.active < 0 ? (direction < 0 ? total - 1 : 0) : (this.active + direction + total) % total;
    if (next >= this.renderLimit) this.renderLimit = Math.ceil((next + 1) / 50) * 50;
    this.active = next;
    if (
      this.kind === 'messages' &&
      this.roomItems &&
      !this.rows.get(this.rowKey(this.hits[next]))?.result.isConnected
    ) {
      const item = this.roomItems[next],
        top = this.results.scrollTop,
        bottom = top + (this.results.clientHeight || 520);
      if (item) {
        if (item.offset < top + 28) this.results.scrollTop = Math.max(0, item.offset - 28);
        else if (item.offset + item.height > bottom)
          this.results.scrollTop = item.offset + item.height - (this.results.clientHeight || 520);
      }
    }
    this.render();
    const result = this.rows.get(this.rowKey(this.hits[this.active]))?.result;
    if (result) {
      const row = result.getBoundingClientRect(),
        viewport = this.results.getBoundingClientRect(),
        sticky = this.results.querySelector('.day-heading')?.getBoundingClientRect().height || 0,
        top = viewport.top + sticky;
      if (row.top < top) this.results.scrollTop -= top - row.top;
      else if (row.bottom > viewport.bottom) this.results.scrollTop += row.bottom - viewport.bottom;
    }
    if (this.kind === 'messages' && jump) this.jump(this.hits[this.active]);
  },
  async activate(this: SearchControl, i: number) {
    const hit = this.hits[i];
    if (!hit) return;
    this.active = i;
    if (this.kind === 'list' && !this.isGlobal) {
      try {
        if (globalThis.RCSData) await RCSData!.request('open', { roomId: hit.id }).promise;
        else {
          const row = env.A.conversationNode?.(hit) || hit.element;
          if (!row?.isConnected) throw Error('Reddit chat is not connected yet. Please retry.');
          (env.A.conversationNode?.(hit, 'link') || hit.link || row).click();
        }
        this.input.value = '';
        this.render();
        this.dismiss();
      } catch (error) {
        this.status.textContent = (error as Error).message;
      }
    } else {
      this.render();
      this.jump(hit);
    }
  },
  finishJump(this: SearchControl) {
    this.stopJumpScroll?.();
    this.stopJumpScroll = null;
    clearTimeout(this.jumpRetry!);
    this.jumpRetry = null;
    this.jumpTask = null;
  },
  cancelJump(this: SearchControl) {
    this.navigationGeneration = (this.navigationGeneration || 0) + 1;
    this.jumpTask?.cancel?.();
    this.finishJump();
  },
  async jump(this: SearchControl, hit: ChatRecord) {
    this.cancelJump();
    const navigation = this.navigationGeneration;
    const room = hit.roomId || this.room;
    this.stopJumpScroll = env.A.watchJumpScroll(room, () => {
      this.cancelJump();
      this.status.textContent = '';
    });
    const isCurrent = () =>
      navigation === this.navigationGeneration &&
      this.host.isConnected &&
      env.A.roomKey(this.container) === room;
    const target = () =>
      env.A.roomKey(this.container) === room &&
      env.A.messages(this.container, { includeNontext: true }).find((message) => message.id === hit.id)
        ?.element;
    const reveal = (attempts = 40) => {
      if (navigation !== this.navigationGeneration || !this.host.isConnected) return false;
      const current = target();
      if (current && env.A.revealMessage(current, this.queryValue(), this.queryOptions || {}, isCurrent)) {
        this.finishJump();
        return true;
      }
      if (attempts > 0) this.jumpRetry = setTimeout(() => reveal(attempts - 1), 100);
      else {
        this.finishJump();
        this.status.textContent = 'Message could not be displayed. Retry opening it.';
      }
      return false;
    };
    if (target()) {
      this.dismiss();
      reveal();
      return;
    }
    if (globalThis.RCSData) {
      this.status.textContent = 'Opening message…';
      try {
        this.jumpTask = RCSData!.request<unknown, { label?: string }>(
          'jump',
          { roomId: room, eventId: hit.id, thread: Boolean(hit.thread) },
          (progress) => {
            if (navigation === this.navigationGeneration && progress.label)
              this.status.textContent = progress.label;
          }
        );
        await this.jumpTask.promise;
        if (navigation !== this.navigationGeneration) return;
        this.dismiss();
        reveal();
      } catch (error) {
        if (navigation === this.navigationGeneration) {
          this.finishJump();
          this.status.textContent = (error as Error).message;
        }
      }
      return;
    }
    this.finishJump();
    this.status.textContent = 'Reddit chat is not connected yet. Please retry.';
  },
  cancelLoad(this: SearchControl, showNotice = false) {
    this.cancelInput();
    if (showNotice) this.stoppedByUser = true;
    this.roomSavedRead?.controller.abort();
    this.roomSavedRead = null;
    this.savedGeneration++;
    clearTimeout(this.savedTimer);
    this.savedLoading = false;
    this.savedDirty = false;
    this.savedKey = '';
    this.dataTask?.cancel();
    this.dataTask = null;
    this.loading = false;
    this.updateLoad();
    if (showNotice) {
      this.notice = 'Search stopped. Results may be incomplete.';
      this.render();
    }
  },
  async ensureData(this: SearchControl, force = false, reconcile = false) {
    if (this.inputPending) return;
    if (
      (this.tools?.suggestions?.hidden === false && !this.tools.suggestionsAtBoundary) ||
      this.tools?.valuePicker?.() ||
      env.C.parseQuery(this.queryValue()).invalid
    )
      return;
    if (this.isGlobal) {
      if (force) this.savedKey = '';
      this.querySaved(false, force, force);
      return;
    }
    if (this.kind === 'messages') {
      const generation = this.savedGeneration;
      this.preparingSearch = (this.preparingSearch || 0) + 1;
      this.updateLoad();
      try {
        await this.readSavedRoom();
      } finally {
        this.preparingSearch = Math.max(0, this.preparingSearch - 1);
        this.updateLoad();
      }
      if (generation !== this.savedGeneration || !this.host.isConnected || !globalThis.document) return;
    }
    const dateKey = JSON.stringify(this.dates || {});
    if (
      this.kind === 'messages' &&
      !force &&
      !this.queryValue().trim() &&
      !this.dates?.from &&
      !this.dates?.to
    ) {
      this.render();
      return;
    }
    if (
      !globalThis.RCSData ||
      this.loading ||
      (this.complete && !force && !reconcile) ||
      (this.kind === 'messages' && !force && this.dateCompleteKey === dateKey)
    ) {
      if (this.kind === 'messages') this.render();
      return;
    }
    this.refreshing = force;
    this.stoppedByUser = false;
    this.loading = true;
    this.notice = '';
    this.progress = '';
    this.updateLoad();
    const room = this.room;
    const task: Pick<RCSDataTask<HistoryRecords>, 'promise' | 'cancel'> = this.kind === 'list' &&
      globalThis.RCSDirectory
        ? RCSDirectory!.load!(force, (progress) => {
            if (this.dataTask !== task) return;
            if (progress.records) {
              for (const record of progress.records)
                this.cache.set(record.id, { ...this.cache.get(record.id), ...record });
            }
            this.progress = `${progress.label} (${progress.loaded})`;
            if (!this.panel.hidden) this.scheduleResultsUpdate();
          })
        : RCSData!.request<HistoryRecords, DataProgress>(
            this.kind === 'list' ? 'conversations' : 'history',
            this.kind === 'list' ? {} : { roomId: room, refresh: force, dates: this.dates },
            (progress) => {
              if (this.dataTask !== task) return;
              if (this.kind === 'messages' && progress.records)
                env.index.upsert(room, progress.records, {
                  authoritative: true,
                  redacted: progress.redacted || []
                });
              this.progress = `${progress.label} (${progress.loaded})`;
              if (!this.panel.hidden) this.scheduleResultsUpdate();
            }
          );
    this.dataTask = task;
    this.render();
    try {
      const records: HistoryRecords = await task.promise;
      if (this.dataTask !== task || !this.host.isConnected || this.room !== room) return;
      if (this.kind === 'list') {
        const previous = new Map(this.cache);
        this.cache.clear();
        for (const record of records) this.cache.set(record.id, { ...previous.get(record.id), ...record });
        this.complete = !records.some((record) => record.identityPending);
        env.directoryComplete = this.complete;
        if (!this.complete)
          this.notice = records.some((record) => record.status === 'invite-pending')
            ? 'Some chat requests are pending. Available conversations remain searchable.'
            : 'Some usernames are unavailable. Saved matches remain searchable.';
      } else {
        // Only a verified-complete snapshot may drop messages it lacks. Missing or partial metadata is incomplete:
        // merge what arrived, never hide or clear what the index already holds.
        const verified = records.historyMeta?.complete === true;
        if (verified && !records.historyMeta?.resumedFromStore)
          env.index.replace(room, records, records.historyMeta);
        else
          env.index.upsert(room, records, {
            authoritative: true,
            redacted: records.historyMeta?.redacted || []
          });
        // History can finish after a saved read with the same complete native data.
        // Confirm which rows are durable so they can be released on close.
        if (globalThis.RCSMessages && (records.length || records.historyMeta?.resumedFromStore)) {
          this.roomSavedKey = '';
          this.queueRoomRead();
        }
        this.complete = verified;
        this.dateCompleteKey = records.historyMeta?.dateComplete
          ? JSON.stringify(records.historyMeta.dates || {})
          : '';
        if (this.complete) env.completeRooms.add(room);
        else env.completeRooms.delete(room);
      }
    } catch (error) {
      if (this.dataTask === task) this.notice = (error as Error).message;
    } finally {
      if (this.dataTask === task) {
        this.dataTask = null;
        this.loading = false;
        if (!globalThis.document || env.stopped) return;
        this.updateLoad();
        if (!this.panel.hidden) this.render();
        schedule();
        if (
          this.kind === 'messages' &&
          !this.bar.hidden &&
          !this.notice &&
          dateKey !== JSON.stringify(this.dates || {}) &&
          !this.complete &&
          this.dateCompleteKey !== JSON.stringify(this.dates || {})
        )
          this.ensureData();
      }
    }
  }
};
