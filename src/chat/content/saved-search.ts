import type { SearchControl } from './control';
import { env } from './env';
import type { ChatRecord, MessageIndexApi, RoomSavedRead, RoomSnapshot, SavedChange } from './types';

export const savedSearchMethods = {
  resetSaved(this: SearchControl) {
    this.tools?.queryState?.clear();
    this.cancelInput();
    this.imageViewport = null;
    this.mediaView?.clear();
    this.savedGeneration++;
    clearTimeout(this.savedTimer);
    this.savedDirty = false;
    this.savedKey = '';
    this.savedHits = [];
    this.savedTotal = 0;
    this.savedHasMore = false;
    this.savedLoading = false;
    this.savedStats = undefined;
    this.savedImporting = false;
    this.savedSavingError = '';
    this.roomSavedKey = '';
    this.clearRoomSnapshot();
    this.complete = false;
    this.dateCompleteKey = '';
    this.active = -1;
    this.hits = [];
    this.clearRows();
  },
  savedChanged(this: SearchControl, value: SavedChange) {
    if (value.contextInvalidated) {
      this.contextInvalidated = true;
      clearTimeout(this.savedTimer);
      this.savedLoading = this.savedDirty = this.savedImporting = false;
      this.notice = value.error;
      this.render();
      return;
    }
    if (value.statusOnly) {
      if (value.importing !== undefined) this.savedImporting = value.importing;
      if (this.isGlobal) this.render();
      return;
    }
    const ownerChanged = this.savedOwner !== undefined && this.savedOwner !== value.owner;
    this.savedOwner = value.owner;
    if (ownerChanged || value.cleared) {
      env.index.clear();
      env.completeRooms.clear();
      if (ownerChanged) {
        env.directory.clear();
        env.directoryComplete = false;
      }
      this.cancelLoad();
      this.resetSaved();
      this.input.value = '';
      this.notice = '';
      this.render();
      if (this.isGlobal) this.ensureData();
      return;
    }
    if (this.isGlobal) {
      if (!value.changed && !value.error && !value.roomIds) return;
      // Captures may arrive faster than the debounce. Keep one query alive,
      // then refresh once for all updates that arrived while it was running.
      if (this.savedLoading) {
        this.savedDirty = true;
        return;
      }
      this.savedKey = '';
      if (this.browseOpen) this.querySaved(false, true);
    } else if (
      this.kind === 'messages' &&
      !this.bar.hidden &&
      (!value.roomIds || value.roomIds.includes(this.room))
    ) {
      this.roomSavedKey = '';
      this.queueRoomRead();
    }
  },
  querySaved(this: SearchControl, more = false, background = false, retryWrites = false) {
    if (
      this.contextInvalidated ||
      !this.isGlobal ||
      env.C.parseQuery(this.queryValue()).invalid ||
      (more && (this.savedLoading || !this.savedHasMore))
    )
      return;
    const key = JSON.stringify([this.input.value.trim(), this.dates]);
    if (!more && key === this.savedKey) return;
    clearTimeout(this.savedTimer);
    const generation = ++this.savedGeneration;
    this.savedKey = key;
    if (!more && !background) {
      this.savedHits = [];
      this.savedTotal = 0;
      this.savedHasMore = false;
      this.active = -1;
      this.renderLimit = 50;
    }
    const offset = more ? this.savedHits.length : 0;
    this.savedLoading = true;
    this.notice = '';
    this.render();
    this.savedTimer = setTimeout(
      async () => {
        if (
          generation !== this.savedGeneration ||
          !this.isGlobal ||
          !this.host.isConnected ||
          !globalThis.document
        )
          return;
        if (env.C.parseQuery(this.queryValue()).invalid) {
          this.savedLoading = false;
          this.render();
          return;
        }
        try {
          if (!globalThis.RCSMessages) throw Error('Saved message storage is unavailable.');
          const result = (await RCSMessages!.search({
            query: this.input.value.trim(),
            dates: { ...this.dates },
            limit: 200,
            offset,
            ...(retryWrites ? { retryWrites: true } : {})
          })) as import('./types').SavedSearchResult;
          if (generation !== this.savedGeneration || !this.isGlobal || !this.host.isConnected) return;
          if (this.savedOwner !== undefined && this.savedOwner !== result.owner) {
            this.resetSaved();
            this.savedOwner = result.owner;
            this.ensureData();
            return;
          }
          this.savedOwner = result.owner;
          this.savedHits = more ? [...this.savedHits, ...result.records] : result.records;
          this.savedTotal = result.total;
          this.savedHasMore = Boolean(result.hasMore);
          this.savedStats = result.stats;
          this.savedPersistent = result.persistent;
          this.savedImporting = result.importing;
          this.savedSavingError = result.savingError || '';
          this.savedCaptureIncomplete = result.captureIncomplete;
          if (more) this.renderLimit += 200;
        } catch (error) {
          if (generation === this.savedGeneration) this.notice = (error as Error).message;
        } finally {
          if (generation === this.savedGeneration && this.host.isConnected && globalThis.document) {
            this.savedLoading = false;
            this.render();
            if (this.savedDirty) {
              this.savedDirty = false;
              this.savedKey = '';
              if (this.browseOpen) this.querySaved(false, true);
            }
          }
        }
      },
      more ? 0 : background && this.savedImporting && !retryWrites ? 500 : 100
    );
  },
  // An ingest burst into the open room would otherwise re-read the whole room per event:
  // read at once, then fold everything that arrives within 500 ms into one trailing read.
  queueRoomRead(this: SearchControl) {
    if (this.roomReadTimer) {
      this.roomReadDirty = true;
      return;
    }
    this.readSavedRoom();
    this.roomReadTimer = setTimeout(() => {
      this.roomReadTimer = null;
      if (this.roomReadDirty) {
        this.roomReadDirty = false;
        if (this.host.isConnected && !this.bar.hidden) this.queueRoomRead();
      }
    }, 500);
  },
  roomQueryKey(this: SearchControl, query = this.queryValue().trim()) {
    return JSON.stringify([query, this.dates || { from: '', to: '' }, this.queryOptions]);
  },
  async readSavedRoom(this: SearchControl) {
    if (this.contextInvalidated || this.kind !== 'messages' || this.bar.hidden || !globalThis.RCSMessages)
      return;
    const room = this.room,
      generation = this.savedGeneration,
      query = this.queryValue().trim(),
      queryKey = this.roomQueryKey(query);
    const key = JSON.stringify([generation, room, this.roomDiskMode ? queryKey : null]);
    if (this.roomSavedRead?.key === key) return this.roomSavedRead.promise;
    if (this.roomSavedKey === key) return this.roomSavedPromise;
    this.roomSavedRead?.controller.abort();
    this.roomSavedKey = key;
    const read: RoomSavedRead = { key, controller: new AbortController(), completed: false };
    this.roomSavedRead = read;
    const current = () =>
      !this.contextInvalidated &&
      generation === this.savedGeneration &&
      room === this.room &&
      this.host.isConnected &&
      this.roomSavedRead === read;
    read.promise = this.roomSavedPromise = (async () => {
      const options = { ...this.queryOptions, dates: this.dates },
        parsed = env.C.parseQuery(query);
      let buffer: ChatRecord[] = [],
        bytes = 0,
        draft: MessageIndexApi | undefined,
        snapshot: RoomSnapshot | undefined,
        mediaMatch: ((record: ChatRecord) => boolean) | undefined,
        match: ((record: ChatRecord) => boolean) | undefined;
      const changes = new Map<string, ChatRecord | null>(),
        before = new Map<string, ChatRecord>();
      const consume = (batch: ChatRecord[]) => {
        if (!current()) return;
        if (!snapshot) {
          for (const record of batch)
            bytes +=
              160 +
              2 *
                ((record.text?.length || 0) +
                  (record.avatar?.length || 0) +
                  (record.attachmentPreview?.length || 0));
          if (!this.roomDiskMode && bytes < 1024 * 1024 && buffer.length + batch.length <= 2048) {
            buffer.push(...batch);
            return;
          }
          snapshot = { key: queryKey, records: new Map(), media: new Map(), days: new Set() };
          draft = new env.C.MessageIndex(Infinity);
          if (env.index.speakers?.has(room))
            draft.speakers = new Map([[room, new Map(env.index.speakers.get(room))]]);
          draft.rooms.set(room, new Map());
          draft.redacted.set(room, env.index.redacted.get(room) || new Set());
          match = env.C.prepareQuery(parsed, options);
          mediaMatch = env.C.prepareQuery(parsed, { ...options, ignoreMedia: true });
          if (buffer.length) {
            const pending = buffer;
            buffer = [];
            consume(pending);
          }
        }
        const local = env.index.rooms.get(room),
          staged = draft!.rooms.get(room)!;
        for (const record of batch) {
          const previous = local?.get(record.id);
          if (previous) {
            staged.set(record.id, previous);
            before.set(record.id, previous);
          }
        }
        draft!.upsert(room, batch, {
          authoritative: true,
          saved: true,
          visitSaved: (record) => {
            if (before.has(record.id)) changes.set(record.id, null);
            const day = env.C.dayKey(record.timestamp);
            if (day) snapshot!.days.add(day);
            if (match!(record))
              (snapshot!.records as Map<string, ChatRecord>).set(
                record.id,
                env.C.keepSearchPreview(record, parsed, options)
              );
            if (mediaMatch!(record)) {
              const flags = env.C.mediaFlags(record);
              if (flags) snapshot!.media.set(record.id, flags);
            }
          }
        });
        // Keep native versions that differ from storage. Commit them only
        // if their original in-tab record is still current at publication.
        for (const [id, record] of staged) if (before.has(id)) changes.set(id, record);
        staged.clear();
      };
      try {
        const result = await RCSMessages!.room(room, {
          signal: read.controller.signal,
          onRecords: consume
        });
        if (!current() || (this.savedOwner !== undefined && this.savedOwner !== result.owner)) return;
        if (result.records?.length) consume(result.records);
        const refreshAgain = this.roomSavedKey !== key;
        read.completed = true;
        this.roomDiskFailure = '';
        this.savedOwner = result.owner;
        if (snapshot) {
          if (result.redacted?.length) env.index.upsert(room, [], { redacted: result.redacted });
          const sharedIndex = [...env.controls.values()].some(
            (control) =>
              control !== this &&
              control.room === room &&
              !control.bar.hidden &&
              control.host.isConnected &&
              !control.roomDiskMode
          );
          const local = env.index.rooms.get(room) || new Map();
          const removed = env.index.redacted.get(room);
          for (const [id, value] of changes) {
            if (local.get(id) !== before.get(id) || removed?.has(id)) continue;
            if (value) local.set(id, value);
            else if (!sharedIndex) local.delete(id);
          }
          if (!env.index.rooms.has(room)) env.index.rooms.set(room, local);
          env.index.released.add(room);
          snapshot.records = [...(snapshot.records as Map<string, ChatRecord>).values()].sort((a, b) =>
            a.id.localeCompare(b.id)
          );
          this.roomDiskMode = true;
          this.roomDiskSnapshot = snapshot;
          this.roomSavedKey = refreshAgain ? '' : JSON.stringify([generation, room, queryKey]);
        } else {
          // Small rooms keep their warm local index and the existing order
          // of native rows. The worker streams in primary-key order.
          buffer.sort(
            (a, b) =>
              (Date.parse(b.timestamp as string) || 0) - (Date.parse(a.timestamp as string) || 0) ||
              a.id.localeCompare(b.id)
          );
          env.index.upsert(room, buffer, {
            authoritative: true,
            redacted: result.redacted || [],
            saved: true
          });
        }
        if (!this.panel.hidden) this.render();
      } catch {
        if (current()) {
          this.roomSavedKey = '';
          this.roomDiskFailure = queryKey;
          if (env.index.released.has(room)) {
            this.complete = false;
            this.dateCompleteKey = '';
            env.completeRooms.delete(room);
          }
        }
      } finally {
        if (this.roomSavedRead === read) {
          this.roomSavedRead = null;
          if (
            read.completed &&
            this.roomSavedKey !== key &&
            !this.bar.hidden &&
            this.host.isConnected &&
            !snapshot
          )
            this.queueRoomRead();
          if (snapshot && read.completed && !this.bar.hidden) {
            if (this.roomQueryKey() !== queryKey) this.readSavedRoom();
            else if (!this.roomSavedKey) this.queueRoomRead();
          }
        }
      }
    })();
    return this.roomSavedPromise;
  },
  roomSearchHits(
    this: SearchControl,
    parsed: import('./types').ParsedChatQuery,
    dates: import('./types').DateRange,
    searchKey: string
  ) {
    const native = env.index.search(this.room, parsed, dates, this.queryOptions || {});
    if (!this.roomDiskMode) return env.C.sortRoomHits(native, parsed, this.queryOptions);
    const snapshot = this.roomDiskSnapshot;
    if (snapshot?.key !== searchKey) {
      if (this.roomDiskFailure !== searchKey && !this.bar.hidden) this.readSavedRoom();
      return env.C.sortRoomHits(native, parsed, this.queryOptions);
    }
    const local = env.index.rooms.get(this.room),
      redacted = env.index.redacted.get(this.room);
    const saved = (snapshot.records as ChatRecord[]).filter(
      (record: ChatRecord) => !local?.has(record.id) && !redacted?.has(record.id)
    );
    return env.C.sortRoomHits([...native, ...saved], parsed, this.queryOptions);
  },
  clearRoomSnapshot(this: SearchControl) {
    this.roomDiskMode = false;
    this.roomDiskSnapshot = null;
    this.roomDiskFailure = '';
    if (this.tools) {
      this.tools.savedHits = [];
      this.tools.senderChoicesCache = null;
    }
  }
};
