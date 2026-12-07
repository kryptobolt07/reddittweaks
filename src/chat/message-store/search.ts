import type {
  DirectoryLike,
  Identity,
  MessageRecord,
  SearchCoverage,
  SearchGroup,
  SearchParams,
  SearchResult,
  CountResult
} from './types';
import type { MessageCore } from './internal-types';
import { MEDIA_TYPES, emptyMediaCounts, bytes, identity } from './event-records';
import { done } from './storage-helpers';
import { projectionTooLarge } from './projection';
import { messageStoreEnv } from './validators';
import type { Store } from '../message-store';

export const searchMethods = {
  async searchCount(
    this: Store,
    owner: string,
    {
      query = '',
      roomId,
      roomIds,
      dates = {},
      from = 'all',
      wholeWord = false,
      minTimeExclusive = -Infinity,
      stopAt = 0,
      committed = true
    }: SearchParams = {},
    directory?: DirectoryLike
  ): Promise<CountResult> {
    if (!messageStoreEnv.ownerOK(owner)) throw Error('Invalid account');
    if (
      typeof query !== 'string' ||
      query.length > 1000 ||
      !['all', 'me', 'them'].includes(from) ||
      (roomIds !== undefined &&
        (!Array.isArray(roomIds) || roomIds.some((id) => typeof id !== 'string' || !id || id.length > 1000)))
    )
      throw Error('Invalid message query');
    if (!committed) await this.queue;
    if (this.legacy && (await this.legacy.probe())) {
      const acc = await this._readAccountQuick(owner);
      if (!acc || acc.migration?.state !== 'done') {
        this.ensureMigration(owner).catch(() => {});
        const v1Res = await this.legacy.searchV1(
          owner,
          {
            query,
            roomId,
            roomIds,
            dates,
            from,
            wholeWord,
            sort: 'newest',
            limit: Math.min(500, Math.max(100, stopAt || 100)),
            offset: 0
          },
          directory
        );
        if (v1Res) {
          const hasMin = Number.isFinite(minTimeExclusive);
          let certified = 0;
          for (const rec of v1Res.records || []) {
            const ts =
              typeof rec.timestamp === 'number' ? rec.timestamp : Date.parse(rec.timestamp || '') || 0;
            if (!hasMin || ts > minTimeExclusive) {
              certified++;
              if (stopAt > 0 && certified >= stopAt) break;
            }
          }
          return { certified };
        }
      }
    }
    const proj = await this._ensureProjection(owner);
    if (!proj) return { certified: 0 };
    if (proj === projectionTooLarge)
      return this._searchStored(
        owner,
        { query, roomId, roomIds, dates, from, wholeWord, minTimeExclusive, stopAt, countOnly: true },
        directory
      );
    const plan = (RCSCore as unknown as MessageCore).compilePlan(query, { from, wholeWord, dates });
    if (plan.invalid || plan.impossible) return { certified: 0 };
    let roomSet: Set<number> | null = null;
    if (roomId) {
      const ord = proj.roomOrdById.get(roomId);
      if (ord === undefined || (roomIds && !roomIds.includes(roomId))) return { certified: 0 };
      roomSet = new Set([ord]);
    } else if (roomIds) {
      roomSet = new Set();
      for (const id of roomIds) {
        const ord = proj.roomOrdById.get(id);
        if (ord !== undefined) roomSet.add(ord);
      }
      if (!roomSet.size) return { certified: 0 };
    }
    const { senderInfos, senderMask } = this._senderFilter(proj, owner, plan, directory);
    const { start: tStart, end: tEnd, active: timeActive } = plan.timeRange;
    const hasMin = Number.isFinite(minTimeExclusive);
    proj.compactTail({ onlyDeleted: !(timeActive || hasMin) });
    const { t, room, senderIdx, flags, folded, count, ids } = proj;
    const effStart = hasMin ? Math.max(tStart, minTimeExclusive) : tStart;
    const needles = plan.requiredNeedles,
      needleCount = plan.structured ? needles.length : 0;
    const reqMask = plan.requiredMediaMask;
    const { matchFinal } = plan;
    const wordAt = (RCSCore as unknown as MessageCore).wordAt;
    const ranges = timeActive || hasMin ? proj.timeRanges(effStart, tEnd) : [[0, count]],
      sortedEnd = timeActive || hasMin ? proj.sortedCount : 0;
    let certified = 0;
    scan: for (const [lo, hi] of ranges)
      for (let i = lo; i < hi; i++) {
        const ti = t[i];
        if (hasMin && ti <= minTimeExclusive) {
          if (i < sortedEnd) continue scan;
          continue;
        }
        // Skip deleted slots that have not been compacted yet.
        if (!ids[i]) continue;
        if (timeActive && (ti < tStart || ti >= tEnd)) continue;
        if (roomSet && !roomSet.has(room[i])) continue;
        const s = senderIdx[i];
        if (senderMask && !senderMask[s]) continue;
        const fi = flags[i];
        if (reqMask && (fi & reqMask) !== reqMask) continue;
        const text = folded[i];
        if (needleCount) {
          let hit = true;
          for (let k = 0; k < needleCount; k++) {
            const nd = needles[k];
            if (!wordAt(text, nd.needle, nd.bounded)) {
              hit = false;
              break;
            }
          }
          if (!hit) continue;
        }
        if (matchFinal(text, ti, fi, senderInfos ? senderInfos[s] : null)) {
          certified++;
          if (stopAt > 0 && certified >= stopAt) break scan;
        }
      }
    return { certified };
  },

  async search(
    this: Store,
    owner: string,
    {
      query = '',
      roomId,
      roomIds,
      dates = {},
      from = 'all',
      wholeWord = false,
      sort = 'newest',
      grouped = false,
      limit = 200,
      offset = 0,
      committed = false
    }: SearchParams = {},
    directory?: DirectoryLike
  ): Promise<SearchResult> {
    if (!messageStoreEnv.ownerOK(owner)) throw Error('Invalid account');
    if (
      typeof query !== 'string' ||
      query.length > 1000 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 500 ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset > 1000000 ||
      !['all', 'me', 'them'].includes(from) ||
      !['newest', 'oldest', 'relevant'].includes(sort) ||
      (roomIds !== undefined &&
        (!Array.isArray(roomIds) || roomIds.some((id) => typeof id !== 'string' || !id || id.length > 1000)))
    )
      throw Error('Invalid message query');
    if (!committed) await this.queue;

    // During v1->v2 migration, serve reads from v1 until this owner finishes migrating.
    if (this.legacy && (await this.legacy.probe())) {
      const acc = await this._readAccountQuick(owner);
      if (!acc || acc.migration?.state !== 'done') {
        this.ensureMigration(owner).catch(() => {});
        const v1Res = await this.legacy.searchV1(
          owner,
          { query, roomId, roomIds, dates, from, wholeWord, sort, grouped, limit, offset },
          directory
        );
        if (v1Res) return v1Res;
      }
    }

    // Single-room fast path when projection is cold: read only that room's key range without scanning the whole account.
    if (roomId && !this.projections.has(owner)) {
      return this._searchStored(
        owner,
        { query, roomId, roomIds, dates, from, wholeWord, sort, grouped, limit, offset },
        directory
      );
    }

    const proj = await this._ensureProjection(owner);
    if (proj === projectionTooLarge)
      return this._searchStored(
        owner,
        { query, roomId, roomIds, dates, from, wholeWord, sort, grouped, limit, offset },
        directory
      );
    const mediaCounts = emptyMediaCounts();
    if (!proj) {
      return {
        owner,
        selfIdentity: null,
        persistent: this.persistent,
        records: [],
        total: 0,
        hasMore: false,
        matchedRooms: 0,
        mediaCounts,
        availableMediaTypes: [],
        ...(grouped ? { groups: [] } : {}),
        stats: { messages: 0, rooms: 0, completeRooms: 0, approxBytes: 0 },
        coverage: roomId
          ? { complete: false, dateComplete: false }
          : { complete: false, unknownRooms: false, threadsVerified: false }
      };
    }
    const acc = proj.account;
    const availableMediaTypes = MEDIA_TYPES.filter((type) => (acc.mediaTypeCounts?.[type] || 0) > 0);
    const selfId = identity(proj.people.get(owner));
    const statsObj = {
      messages: acc.stats?.messages || 0,
      rooms: acc.stats?.rooms || 0,
      completeRooms: acc.stats?.completeRooms || 0,
      approxBytes: acc.stats?.bytes || 0,
      ...(acc.stats?.unknownEvents ? { unknownEvents: acc.stats.unknownEvents } : {})
    };

    const plan = (RCSCore as unknown as MessageCore).compilePlan(query, { from, wholeWord, dates });
    if (plan.invalid || plan.impossible) {
      const cov = roomId
        ? proj.roomMeta.get(proj.roomOrdById.get(roomId)!)?.coverage || {
            complete: false,
            dateComplete: false
          }
        : { complete: false, unknownRooms: false, threadsVerified: false };
      return {
        owner,
        selfIdentity: selfId,
        persistent: this.persistent,
        records: [],
        total: 0,
        hasMore: false,
        matchedRooms: 0,
        mediaCounts,
        availableMediaTypes,
        ...(grouped ? { groups: [] } : {}),
        stats: statsObj,
        coverage: cov
      };
    }

    // Room filter set (integer ordinals).
    let roomSet: Set<number> | null = null;
    if (roomId) {
      const ord = proj.roomOrdById.get(roomId);
      if (ord === undefined) {
        return {
          owner,
          selfIdentity: selfId,
          persistent: this.persistent,
          records: [],
          total: 0,
          hasMore: false,
          matchedRooms: 0,
          mediaCounts,
          availableMediaTypes,
          ...(grouped ? { groups: [] } : {}),
          stats: statsObj,
          coverage: { complete: false, dateComplete: false }
        };
      }
      if (roomIds && !roomIds.includes(roomId)) {
        return {
          owner,
          selfIdentity: selfId,
          persistent: this.persistent,
          records: [],
          total: 0,
          hasMore: false,
          matchedRooms: 0,
          mediaCounts,
          availableMediaTypes,
          ...(grouped ? { groups: [] } : {}),
          stats: statsObj,
          coverage: proj.roomMeta.get(ord)?.coverage || { complete: false, dateComplete: false }
        };
      }
      roomSet = new Set([ord]);
    } else if (roomIds) {
      roomSet = new Set();
      for (const id of roomIds) {
        const ord = proj.roomOrdById.get(id);
        if (ord !== undefined) roomSet.add(ord);
      }
    }

    // Pre-resolve distinct senders only when the query filters by sender.
    const { senderInfos, senderMask } = this._senderFilter(proj, owner, plan, directory);

    const { start: tStart, end: tEnd, active: timeActive } = plan.timeRange;
    proj.compactTail({ onlyDeleted: !timeActive });
    const { t, room, senderIdx, flags, folded, ids, count } = proj;
    const needles = plan.requiredNeedles,
      needleCount = plan.structured ? needles.length : 0;
    const reqMask = plan.requiredMediaMask;
    const { matchIgnoreMedia, matchFinal } = plan;
    const wordAt = (RCSCore as unknown as MessageCore).wordAt;

    const ranges = timeActive ? proj.timeRanges(tStart, tEnd) : [[0, count]];
    const dir = sort === 'oldest' ? 1 : -1;
    const rId = proj.roomIdByOrd;
    const topLimit = offset + limit;
    const streamTopK = !grouped && sort !== 'relevant' && topLimit <= 2000;
    const cmpTime = (aIdx: number, bIdx: number) => {
      const dt = dir * (t[aIdx] - t[bIdx]);
      if (dt) return dt;
      const ra = rId.get(room[aIdx]) || '',
        rb = rId.get(room[bIdx]) || '';
      const dr = ra.localeCompare(rb);
      if (dr) return dr;
      return ids[aIdx].localeCompare(ids[bIdx]);
    };

    const matchedIdx: number[] = [];
    const roomOrdCounts = streamTopK ? new Map<number, number>() : null;
    let totalMatched = 0;
    for (const [lo, hi] of ranges)
      for (let i = lo; i < hi; i++) {
        if (!ids[i]) continue;
        if (roomSet && !roomSet.has(room[i])) continue;
        const s = senderIdx[i];
        if (senderMask && !senderMask[s]) continue;
        const ti = t[i];
        if (timeActive && (ti < tStart || ti >= tEnd)) continue;
        const fText = folded[i];
        if (needleCount) {
          let ok = true;
          for (let k = 0; k < needleCount; k++) {
            const nd = needles[k];
            if (!wordAt(fText, nd.needle, nd.bounded)) {
              ok = false;
              break;
            }
          }
          if (!ok) continue;
        }
        const fl = flags[i];
        const sInfo = senderInfos ? senderInfos[s] : null;
        if (!matchIgnoreMedia(fText, ti, fl, sInfo)) continue;
        if (fl) {
          if (fl & 1) mediaCounts.image++;
          if (fl & 2) mediaCounts.gif++;
          if (fl & 4) mediaCounts.link++;
          if (fl & 8) mediaCounts.video++;
          if (fl & 16) mediaCounts.audio++;
          if (fl & 32) mediaCounts.file++;
        }
        if (reqMask && (fl & reqMask) !== reqMask) continue;
        if (!matchFinal(fText, ti, fl, sInfo)) continue;
        totalMatched++;
        if (streamTopK) {
          const ord = room[i];
          roomOrdCounts!.set(ord, (roomOrdCounts!.get(ord) || 0) + 1);
          if (matchedIdx.length < topLimit) {
            let cur = matchedIdx.length;
            matchedIdx.push(i);
            while (cur > 0) {
              const p = (cur - 1) >> 1;
              if (cmpTime(matchedIdx[p], matchedIdx[cur]) >= 0) break;
              const tmp = matchedIdx[p];
              matchedIdx[p] = matchedIdx[cur];
              matchedIdx[cur] = tmp;
              cur = p;
            }
          } else {
            const dt = dir * (ti - t[matchedIdx[0]]);
            if (dt < 0 || (dt === 0 && cmpTime(i, matchedIdx[0]) < 0)) {
              matchedIdx[0] = i;
              let cur = 0,
                n = matchedIdx.length;
              while (true) {
                let worst = cur,
                  l = cur * 2 + 1,
                  r = l + 1;
                if (l < n && cmpTime(matchedIdx[l], matchedIdx[worst]) > 0) worst = l;
                if (r < n && cmpTime(matchedIdx[r], matchedIdx[worst]) > 0) worst = r;
                if (worst === cur) break;
                const tmp = matchedIdx[cur];
                matchedIdx[cur] = matchedIdx[worst];
                matchedIdx[worst] = tmp;
                cur = worst;
              }
            }
          }
        } else {
          matchedIdx.push(i);
        }
      }

    // Compute exact relevance scores when sort === 'relevant'.
    let scores: Map<number, number> | null = null;
    if (sort === 'relevant' && matchedIdx.length) {
      scores = new Map();
      const nonAscii: number[] = [];
      for (const idx of matchedIdx) {
        const fText = folded[idx];
        if (/[^\x00-\x7f]/.test(fText)) nonAscii.push(idx);
        else
          scores.set(
            idx,
            (RCSCore as unknown as MessageCore).relevanceScore(fText, plan.parsed, { wholeWord })
          );
      }
      if (nonAscii.length) {
        const tx = await this.transaction('msgs', 'readonly');
        for (let offset = 0; offset < nonAscii.length; offset += 256) {
          const batch = nonAscii.slice(offset, offset + 256);
          const rawMsgs = await Promise.all(
            batch.map((idx) => this._getMsg(tx, proj.a, room[idx], ids[idx]))
          );
          for (const [position, idx] of batch.entries()) {
            scores.set(
              idx,
              (RCSCore as unknown as MessageCore).relevanceScore(
                rawMsgs[position]?.b || folded[idx],
                plan.parsed,
                {
                  wholeWord
                }
              )
            );
          }
        }
      }
    }

    // Deterministic sort matching v1 tie-breakers: (score desc) -> (time desc/asc) -> roomId asc -> id asc.
    if (scores) {
      matchedIdx.sort((aIdx, bIdx) => {
        const ds = scores!.get(bIdx)! - scores!.get(aIdx)!;
        if (ds) return ds;
        return cmpTime(aIdx, bIdx);
      });
    } else {
      matchedIdx.sort(cmpTime);
    }

    let counts: Map<string, number> | null = null;
    if (!streamTopK) {
      counts = new Map();
      for (const idx of matchedIdx) {
        const rid = rId.get(room[idx])!;
        counts.set(rid, (counts.get(rid) || 0) + 1);
      }
    }
    const matchedRoomsCount = streamTopK ? roomOrdCounts!.size : counts!.size;

    // Fetch ONLY the final page (<=500) of full message records by primary key!
    const pageIdx = matchedIdx.slice(offset, offset + limit);
    const txRead = pageIdx.length ? await this.transaction('msgs', 'readonly') : null;
    const pageRaw = pageIdx.length
      ? await Promise.all(pageIdx.map((idx) => this._getMsg(txRead, proj.a, room[idx], ids[idx])))
      : [];
    const idCache = new Map<string, Partial<Identity>>();
    const page: MessageRecord[] = [];
    for (let k = 0; k < pageIdx.length; k++) {
      const msg = pageRaw[k];
      if (!msg) continue;
      page.push(this._materializeRecord(owner, rId.get(msg.n)!, msg, proj.people, directory, idCache));
    }

    const groups: SearchGroup[] = [];
    if (grouped) {
      const byRoom = new Map<string, SearchGroup>();
      for (const [id, total] of counts!) {
        const g: SearchGroup = { roomId: id, total, records: [] };
        byRoom.set(id, g);
        groups.push(g);
      }
      for (const rec of page) byRoom.get(rec.roomId)?.records.push(rec);
    }

    let coverage: SearchCoverage;
    if (roomId) {
      const rm = proj.roomMeta.get(proj.roomOrdById.get(roomId)!);
      coverage = rm?.coverage || { complete: false, dateComplete: false };
    } else {
      let allComplete = matchedRoomsCount > 0;
      if (allComplete) {
        if (streamTopK) {
          for (const ord of roomOrdCounts!.keys()) {
            const rm = proj.roomMeta.get(ord);
            if (!rm?.coverage?.complete) {
              allComplete = false;
              break;
            }
          }
        } else {
          for (const rid of counts!.keys()) {
            const rm = proj.roomMeta.get(proj.roomOrdById.get(rid)!);
            if (!rm?.coverage?.complete) {
              allComplete = false;
              break;
            }
          }
        }
      }
      coverage = { complete: allComplete, unknownRooms: false, threadsVerified: false };
    }

    return {
      owner,
      selfIdentity: selfId,
      persistent: this.persistent,
      records: page,
      total: totalMatched,
      hasMore: offset + limit < totalMatched,
      matchedRooms: matchedRoomsCount,
      mediaCounts,
      availableMediaTypes,
      ...(grouped ? { groups } : {}),
      stats: statsObj,
      coverage
    };
  }
};
