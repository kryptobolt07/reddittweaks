import type { UnifiedSearch } from './controller';
import type { SearchParameters } from './types';
import {
  C,
  INITIAL_MESSAGE_PAGE,
  aborted,
  savedHitKey,
  timestamp,
  NEXT_MESSAGE_PAGE,
  SAVED_READ_LIMIT,
  changedSnapshot
} from './helpers';

export const savedSearchMethods = {
  parameters(this: UnifiedSearch): SearchParameters {
    return {
      query: this.queryValue().trim(),
      from: this.from,
      wholeWord: this.wholeWord,
      sort: this.sort,
      dates: { ...this.dates },
      ...(this.filter !== 'all' || (this.chatType && this.chatType !== 'all')
        ? {
            roomIds: [...this.cache.values()]
              .filter((record) => this.roomAllowed(record))
              .map((record) => record.id)
          }
        : {})
    };
  },
  async refreshSavedRooms(
    this: UnifiedSearch,
    parameters: SearchParameters,
    wanted: number,
    read: (
      options: SearchParameters & { limit?: number; offset?: number; searchSince?: number }
    ) => Promise<RCSMessagesSearchResult>
  ) {
    const outline = await read({ ...parameters, limit: 1, offset: 0, searchSince: this.searchRevision });
    if (!outline.searchRevision || !Array.isArray(outline.searchRooms)) return null;
    const changed = new Set(outline.searchRooms);
    const readSnapshot = async (
      options: SearchParameters & { limit?: number; offset?: number; searchSince?: number }
    ) => {
      const page = await read(options);
      if (page.searchRevision !== outline.searchRevision) throw changedSnapshot;
      return page;
    };
    const rooms = parameters.roomIds ? parameters.roomIds.filter((id) => changed.has(id)) : [...changed];
    const boundary = this.savedHits.at(-1),
      sort = parameters.sort,
      parsed = C().parseQuery(parameters.query);
    const scores = new WeakMap<RCSMessageRecord, number>(),
      score = (record: RCSMessageRecord) => {
        if (sort !== 'relevant') return 0;
        if (!scores.has(record))
          scores.set(
            record,
            record.searchScore ??
              C().relevanceScore(record.text!, parsed, { wholeWord: parameters.wholeWord })
          );
        return scores.get(record)!;
      };
    const compare = (a: RCSMessageRecord, b: RCSMessageRecord) =>
      score(b) - score(a) ||
      (sort === 'oldest' ? 1 : -1) * (timestamp(a) - timestamp(b)) ||
      a.roomId!.localeCompare(b.roomId!) ||
      a.id!.localeCompare(b.id!);
    // The old last row is a rank boundary. Any unchanged row before it is
    // already known. Re-read changed rooms only up to that same boundary.
    const prefix = new Map(
      this.savedHits
        .filter((record) => !changed.has(record.roomId!))
        .map((record) => [savedHitKey(record), record])
    );
    if (rooms.length && boundary) {
      let offset = 0;
      while (offset < wanted) {
        const page = await readSnapshot({
          ...parameters,
          roomIds: rooms,
          offset,
          limit: Math.min(SAVED_READ_LIMIT, wanted - offset)
        });
        const records = page.records || [];
        for (const record of records) {
          if (compare(record, boundary) > 0) break;
          prefix.set(savedHitKey(record), record);
        }
        if (!page.hasMore || !records.length || compare(records.at(-1)!, boundary) > 0) break;
        offset += records.length;
      }
    }
    const sorted = [...prefix.values()].sort(compare).slice(0, wanted);
    const expected = Math.min(wanted, outline.total || 0);
    // When changed rows leave the prefix, fill exactly the resulting gap.
    // Everything before this offset is already known from the two inputs.
    const seen = new Set(sorted.map(savedHitKey));
    let offset = sorted.length;
    while (offset < expected) {
      const page = await readSnapshot({
        ...parameters,
        offset,
        limit: Math.min(SAVED_READ_LIMIT, expected - offset)
      });
      const records = page.records || [];
      if (!records.length) return null;
      for (const record of records) {
        const key = savedHitKey(record),
          previous = sorted.at(-1);
        if (seen.has(key) || (previous && compare(previous, record) > 0)) return null;
        sorted.push(record);
        seen.add(key);
      }
      offset += records.length;
    }
    // A commit between the local reads can shift the boundary. If the
    // head or count disagree, use the ordinary full-prefix refresh.
    if (
      sorted.length !== expected ||
      (sorted.length && savedHitKey(sorted[0]) !== savedHitKey(outline.records?.[0]))
    )
      return null;
    return { ...outline, records: sorted, hasMore: sorted.length < (outline.total || 0) };
  },
  async searchSaved(this: UnifiedSearch, more = false): Promise<void> {
    if (
      this.contextInvalidated ||
      this.destroyed ||
      this.queryPending ||
      (!this.suggestions.hidden && !this.suggestionsAtBoundary) ||
      this.valuePicker() ||
      C().parseQuery(this.queryValue()).invalid ||
      !this.shouldSearchMessages() ||
      !globalThis.RCSMessages
    )
      return;
    const parameters = this.parameters(),
      key = JSON.stringify(parameters),
      records = this.scope !== 'people';
    if (
      this.captureTimer &&
      key === (records ? this.appliedKey : this.countKey) &&
      !more &&
      !this.retryWrites
    )
      return;
    if (this.searching) {
      if (key !== this.inFlightKey || (records && !this.inFlightRecords) || this.dirty) this.queued = true;
      return;
    }
    if (this.failedKey === key && !this.retryWrites) return;
    if (!more && key === (records ? this.appliedKey : this.countKey) && !this.dirty) return;
    if (more && (!this.hasMore || key !== this.appliedKey)) return;
    const preserveViewport = key === this.appliedKey,
      positionRevision = this.positionRevision,
      wanted =
        records && !more && preserveViewport
          ? Math.max(INITIAL_MESSAGE_PAGE, this.savedHits.length)
          : records
            ? INITIAL_MESSAGE_PAGE
            : 1;
    const generation = this.generation;
    this.loadingMore = Boolean(more);
    this.backgroundSearch = key === this.countKey && !this.retryWrites;
    this.searching = true;
    this.inFlightKey = key;
    this.inFlightPositionRevision = this.positionRevision;
    this.inFlightRecords = records;
    this.dirty = more && this.dirty;
    this.queued = false;
    if (this.searchError) this.notice = '';
    this.searchError = '';
    this.updateControls();
    if (more) this.makeItems();
    this.renderWindow();
    const readStartedAt = performance.now();
    try {
      const parsed = C().parseQuery(parameters.query);
      const stale = () =>
        this.destroyed || generation !== this.generation || JSON.stringify(this.parameters()) !== key;
      const read = async (
        options: SearchParameters & {
          limit?: number;
          offset?: number;
          searchSince?: number;
          retryWrites?: boolean;
        }
      ) => {
        const page = await RCSMessages!.search(options);
        if (stale()) throw aborted;
        if (this.owner && page.owner && page.owner !== this.owner) {
          this.resetSaved();
          throw aborted;
        }
        return records
          ? {
              ...page,
              records: (page.records || []).map((record) => C().keepSearchPreview(record, parsed, parameters))
            }
          : page;
      };
      let result: RCSMessagesSearchResult | null | undefined;
      if (
        records &&
        !more &&
        preserveViewport &&
        this.savedHits.length >= SAVED_READ_LIMIT &&
        this.searchRevision &&
        !this.retryWrites
      ) {
        try {
          result = await this.refreshSavedRooms(parameters, wanted, read);
        } catch (error) {
          if (error !== changedSnapshot) throw error;
        }
      }
      if (!result) {
        result = await read({
          ...parameters,
          limit: more ? NEXT_MESSAGE_PAGE : Math.min(SAVED_READ_LIMIT, wanted),
          offset: more ? this.savedHits.length : 0,
          ...(this.retryWrites ? { retryWrites: true } : {})
        });
        if (records && !more) {
          const fetched = new Map<string | null | undefined, RCSMessageRecord>();
          let offset = 0,
            revision = result.searchRevision;
          for (;;) {
            const page = result.records || [];
            for (const record of page) fetched.set(savedHitKey(record), record);
            offset += page.length;
            if (!result.hasMore || offset >= wanted || !page.length) break;
            result = await read({
              ...parameters,
              limit: Math.min(SAVED_READ_LIMIT, wanted - offset),
              offset
            });
            if (revision !== result.searchRevision) revision = undefined;
          }
          result = { ...result, records: [...fetched.values()], searchRevision: revision };
        }
      }
      if (stale()) return;
      if (records && !more) this.savedRefreshCost = performance.now() - readStartedAt;
      if (this.owner && result.owner && result.owner !== this.owner) {
        this.resetSaved();
        return;
      }
      if (result.owner) this.setOwner(result.owner);
      this.savedTotal = result.total || 0;
      this.savedComplete = result.coverage?.complete === true;
      this.savedRooms = Array.isArray(result.matchedRooms)
        ? result.matchedRooms.length
        : Number(result.matchedRooms) || new Set((result.records || []).map((record) => record.roomId)).size;
      this.countKey = key;
      this.savedMediaCounts = result.mediaCounts || null;
      this.mediaCountKey = result.mediaCounts ? key : '';
      this.availableMediaTypes = new Set(['image', 'gif', 'link', ...(result.availableMediaTypes || [])]);
      this.failedKey = '';
      this.savingError = result.savingError || '';
      this.retryWrites = false;
      this.importing = Boolean(result.importing);
      this.cacheProgress = result.cacheProgress;
      this.cacheError = result.cacheError || '';
      this.savingPending = Boolean(result.savingPending);
      this.notice = result.savingError ? 'Some messages could not be saved' : '';
      const viewport =
        preserveViewport && positionRevision === this.positionRevision
          ? this.pendingResumeViewport || this.captureViewport()
          : null;
      if (records) {
        const page = result.records || [];
        if (more) {
          this.savedHits.push(...page);
          if (this.searchRevision !== result.searchRevision) {
            if (this.searchRevision && result.searchRevision) this.dirty = true;
            this.searchRevision = undefined;
          }
        } else {
          this.savedHits = page;
          this.searchRevision = result.searchRevision;
        }

        this.senderChoicesCache = null;
        this.hasMore = Boolean(result.hasMore);
        this.appliedKey = key;
      }
      this.makeItems();
      this.updateControls();
      this.renderWindow();
      if (viewport) this.restoreViewport(viewport);
    } catch (error) {
      if (
        error !== aborted &&
        generation === this.generation &&
        !this.destroyed &&
        JSON.stringify(this.parameters()) === key
      ) {
        this.pendingNavigation = '';
        this.contextInvalidated ||= (error as { code?: string }).code === 'RCS_CONTEXT_INVALIDATED';
        this.failedKey = key;
        this.searchError = this.notice =
          (error as { message?: string }).message || 'Saved messages unavailable';
        this.updateControls();
      }
    } finally {
      if (generation === this.generation) {
        this.searching = false;
        this.loadingMore = false;
        this.updateControls();
        const nextKey = JSON.stringify(this.parameters()),
          needsRecords = this.scope !== 'people' && nextKey !== this.appliedKey;
        if (this.queued || this.dirty || nextKey !== key || (needsRecords && !records)) {
          this.queued = false;
          if (nextKey !== key || (needsRecords && !records)) this.searchSaved();
          else this.scheduleSavedRefresh();
        } else {
          this.makeItems();
          this.renderWindow();
        }
        if (
          this.pendingNavigation &&
          !this.queryPending &&
          !this.queued &&
          !this.searching &&
          this.appliedKey === JSON.stringify(this.parameters())
        ) {
          const action = this.pendingNavigation;
          this.pendingNavigation = '';
          if (action === 'Enter') this.activateFirst();
          else this.move(action === 'ArrowDown' ? 1 : -1);
        }
      }
    }
  },
  async loadSummaries(this: UnifiedSearch) {
    if (
      this.contextInvalidated ||
      this.suspended ||
      this.summaryLoading ||
      !globalThis.RCSMessages?.summaries
    )
      return;
    this.summaryLoading = true;
    this.updateControls();
    this.summaryDirty = false;
    const generation = this.generation;
    try {
      const result = await RCSMessages!.summaries!();
      if (generation !== this.generation || this.destroyed) return;
      if (result.owner) this.setOwner(result.owner);
      this.importing = Boolean(result.importing);
      this.cacheProgress = result.cacheProgress;
      this.cacheError = result.cacheError || '';
      this.savingPending = Boolean(result.savingPending);
      this.summaries = new Map((result.summaries || []).map((record) => [record.roomId, record]));
      if (!this.queryPending) {
        this.makeItems();
        this.renderWindow();
      }
    } catch (error) {
      if ((error as { code?: string }).code === 'RCS_CONTEXT_INVALIDATED') {
        this.contextInvalidated = true;
        this.notice = (error as { message?: string }).message!;
      }
    } finally {
      this.summaryLoading = false;
      this.updateControls();
      if (this.summaryDirty && !this.queryPending && this.shouldLoadSummaries()) this.scheduleSavedRefresh();
    }
  },
  async setOwner(this: UnifiedSearch, owner: string) {
    if (this.owner === owner) return;
    this.previewTried = new Set();
    this.previewResults = new Map();
    this.previewQueue = new Set();
    if (this.owner) {
      this.tabStates = {};
      this.chatType = this.filter = 'all';
      this.sort = 'newest';
      this.queryState.clear();
      this.dates = { from: '', to: '' };
    }
    this.owner = owner;
    this.recent = [];
    const generation = this.generation;
    try {
      const key = 'rcs-unified-recent:' + owner,
        result = await globalThis.chrome?.storage?.local?.get(key);
      if (!this.destroyed && generation === this.generation && this.owner === owner) {
        this.recent = Array.isArray(result?.[key])
          ? result[key].filter((value): value is string => typeof value === 'string').slice(0, 5)
          : [];
        if (!this.queryPending) {
          this.makeItems();
          this.renderWindow();
        }
      }
    } catch {}
  },
  saveRecent(this: UnifiedSearch) {
    const query = this.input.value.trim();
    if (!query || !this.owner) return;
    this.recent = [query, ...this.recent.filter((value) => value !== query)].slice(0, 5);
    this.writeRecent();
  },
  writeRecent(this: UnifiedSearch) {
    if (this.owner)
      globalThis.chrome?.storage?.local
        ?.set({ ['rcs-unified-recent:' + this.owner]: this.recent })
        .catch?.(() => {});
  }
};
