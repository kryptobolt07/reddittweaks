import type {
  CompactEvent,
  Identity,
  IngestBatch,
  LatestRow,
  MsgBase,
  MsgRow,
  PersonRow,
  RelRow,
  SpanRow
} from './types';
import type { ProjectionUpdate } from './internal-types';
import {
  str,
  isUnknownEvent,
  compact,
  bytes,
  EMPTY_REL_MAP,
  order,
  relOrder,
  identity,
  mergeIdentity,
  computeMediaFlags
} from './event-records';
import {
  done,
  mergeSpanList,
  roomCompleteFromSpans,
  makeLatestFromMsg,
  isNewerLatest,
  attachTypeFromFlags
} from './storage-helpers';
import { messageStoreEnv } from './validators';
import type { Store } from '../message-store';

export const ingestMethods = {
  // --- Public Write Path: O(batch) per transaction ---
  ingest(this: Store, batch: IngestBatch) {
    return this.enqueueWrite(() => this.write(batch));
  },
  async write(this: Store, batch: IngestBatch) {
    if (!messageStoreEnv.ownerOK(batch?.owner)) throw Error('Invalid account');
    if (!Array.isArray(batch.events) || batch.events.length > 1000 || (batch.identities?.length || 0) > 1000)
      throw Error('Invalid message batch');
    this._assertOwner(batch.owner);
    const initial = batch._internalMigration ? undefined : await this._initialMigration(batch.owner);
    // Dual-write into legacy v1 if this owner is still mid-migration (skip for migration's own copy batches).
    if (!batch._internalMigration && this.legacy && (await this.legacy.probe())) {
      const accCheck = await this._readAccountQuick(batch.owner);
      if (!accCheck || accCheck.migration?.state !== 'done') await this.legacy.dualWriteIngest(batch);
    }
    const grouped = new Map<string, CompactEvent[]>(),
      unknownByRoom = new Map<string, number>();
    for (const raw of batch.events) {
      const ev = compact(raw, batch.roomId);
      if (ev) {
        if (!grouped.has(ev.room)) grouped.set(ev.room, []);
        grouped.get(ev.room)!.push(ev);
      } else if (isUnknownEvent(raw)) {
        const rid = str(raw.room_id || batch.roomId);
        if (rid) unknownByRoom.set(rid, (unknownByRoom.get(rid) || 0) + 1);
      }
    }
    for (const rid of unknownByRoom.keys()) if (!grouped.has(rid)) grouped.set(rid, []);
    if (batch.roomId && !grouped.has(batch.roomId)) grouped.set(str(batch.roomId), []);

    const tx = await this.transaction(
        ['accounts', 'rooms', 'msgs', 'rels', 'spans', 'people', 'meta'],
        'readwrite'
      ),
      completion = tx ? done(tx) : null;
    const projUpdates: ProjectionUpdate[] = [];
    try {
      const acc = await this._ensureAccount(tx, batch.owner, initial);
      const a = acc.a;
      let deltaMessages = 0,
        deltaRooms = 0,
        deltaCompleteRooms = 0,
        deltaBytes = 0,
        deltaUnknown = 0,
        identitiesChanged = false;

      // 1. Prefetch people and rooms in parallel (Wave 1).
      const incomingPeople: Identity[] = [];
      const uniquePersonIds: string[] = [];
      const personIdSeen = new Set<string>();
      for (const raw of batch.identities || []) {
        const person = identity(raw);
        if (!person) continue;
        incomingPeople.push(person);
        if (!personIdSeen.has(person.id)) {
          personIdSeen.add(person.id);
          uniquePersonIds.push(person.id);
        }
      }
      const roomEntries = [...grouped.entries()];
      const [prefetchedPeople, prefetchedRooms] = await Promise.all([
        Promise.all(uniquePersonIds.map((id) => this._getPerson(tx, a, id))),
        Promise.all(roomEntries.map(([roomId]) => this._getRoomById(tx, a, roomId)))
      ]);
      const seenPeople = new Map<string, PersonRow>();
      for (let i = 0; i < uniquePersonIds.length; i++)
        if (prefetchedPeople[i]) seenPeople.set(uniquePersonIds[i], prefetchedPeople[i]!);

      for (const person of incomingPeople) {
        const prev = seenPeople.get(person.id);
        const merged = mergeIdentity(prev, person);
        const nextRec: PersonRow = { a, ...(merged as Identity) };
        const prevClean: Partial<PersonRow> | null = prev ? { ...prev } : null;
        if (prevClean) delete prevClean.approxBytes;
        if (JSON.stringify(prevClean) !== JSON.stringify(nextRec)) {
          const prevB = prev ? (prev.approxBytes ?? bytes(prev)) : 0;
          nextRec.approxBytes = bytes(nextRec);
          deltaBytes += nextRec.approxBytes - prevB;
          this._putPerson(tx, nextRec);
          seenPeople.set(person.id, nextRec);
          identitiesChanged = true;
          projUpdates.push({ kind: 'person', person: nextRec });
        } else if (prev) {
          seenPeople.set(person.id, prev);
        }
      }

      // 2. Prefetch existing msgs & rels across all existing rooms in parallel (Wave 2).
      // Brand-new rooms have zero existing msgs/rels so they need 0 IDB reads!
      const roomPrefetch = await Promise.all(
        roomEntries.map(async ([, events], idx) => {
          const existingRoom = prefetchedRooms[idx];
          if (!existingRoom || !events.length) return null;
          const n = existingRoom.n;
          const msgIds = new Set<string>(),
            relIds = new Set<string>(),
            targetIds = new Set<string>();
          for (const ev of events) {
            if (ev.type === 'm.room.redaction') {
              relIds.add(ev.id);
              if (ev.redacts) {
                msgIds.add(ev.redacts);
                relIds.add(ev.redacts);
                targetIds.add(ev.redacts);
              }
            } else if (ev.redacted) {
              relIds.add(ev.id);
              msgIds.add(ev.id);
              targetIds.add(ev.id);
            } else if (ev.replaces) {
              relIds.add(ev.id);
              targetIds.add(ev.id);
              targetIds.add(ev.replaces);
              msgIds.add(ev.replaces);
            } else {
              msgIds.add(ev.id);
              targetIds.add(ev.id);
            }
          }
          const skipRels = existingRoom.hasRels === false;
          const mArr = [...msgIds],
            rArr = skipRels ? [] : [...relIds],
            tArr = skipRels ? [] : [...targetIds];
          const [mRes, rRes, tRes] = await Promise.all([
            Promise.all(mArr.map((id) => this._getMsg(tx, a, n, id))),
            rArr.length ? Promise.all(rArr.map((id) => this._getRel(tx, a, n, id))) : Promise.resolve([]),
            tArr.length
              ? Promise.all(tArr.map((id) => this._getRelsByTarget(tx, a, n, id)))
              : Promise.resolve([])
          ]);
          const msgCache = new Map<string, MsgRow | null>(),
            relCache = new Map<string, RelRow | null>(),
            relsByTargetCache = new Map<string, Map<string, RelRow> | null>();
          for (let i = 0; i < mArr.length; i++) msgCache.set(mArr[i], mRes[i] ?? null);
          for (let i = 0; i < rArr.length; i++) relCache.set(rArr[i], rRes[i] ?? null);
          for (let i = 0; i < tArr.length; i++) {
            const list = tRes[i];
            if (!list?.length) {
              relsByTargetCache.set(tArr[i], null);
              continue;
            }
            const map = new Map<string, RelRow>();
            for (const r of list) {
              map.set(r.e, r);
              if (!relCache.has(r.e)) relCache.set(r.e, r);
            }
            relsByTargetCache.set(tArr[i], map);
          }
          return { msgCache, relCache, relsByTargetCache };
        })
      );

      const changedRoomIds: string[] = [];
      for (let roomIdx = 0; roomIdx < roomEntries.length; roomIdx++) {
        const [roomId, events] = roomEntries[roomIdx];
        let room = prefetchedRooms[roomIdx];
        const isNewRoom = !room;
        const prevRoomComplete = room?.coverage?.complete === true ? 1 : 0;
        const prevRoomBytes = room ? (room.approxBytes ?? bytes(room)) : 0;
        if (!room) {
          const n = acc.nextRoom++;
          room = {
            a,
            n,
            roomId,
            latest: null,
            headSeen: null,
            threads: {},
            inaccessible: null,
            legacyComplete: null,
            coverage: { complete: false, dateComplete: false, dates: { from: '', to: '' } },
            msgCount: 0,
            unknownCount: 0,
            hasRels: false,
            approxBytes: 0
          };
        } else {
          room = {
            ...room,
            threads: { ...(room.threads || {}) },
            coverage: {
              ...(room.coverage || { complete: false, dateComplete: false, dates: { from: '', to: '' } })
            }
          };
        }
        const n = room.n;
        let roomDirty = isNewRoom,
          latestDirty = false,
          hadUnverifiedChange = false;

        // Track unknown event types (never drop silently).
        const unknownAdded = unknownByRoom.get(roomId) || 0;
        if (unknownAdded > 0) {
          room.unknownCount = (room.unknownCount || 0) + unknownAdded;
          deltaUnknown += unknownAdded;
          if (room.coverage.complete) room.coverage.complete = false;
          roomDirty = true;
        }

        // Local per-batch caches pre-populated from Wave 2 (brand-new rooms never touch IDB for reads).
        const pre = roomPrefetch[roomIdx];
        const msgCache = pre ? pre.msgCache : new Map<string, MsgRow | null>(),
          relCache = pre ? pre.relCache : new Map<string, RelRow | null>(),
          relsByTargetCache = pre ? pre.relsByTargetCache : new Map<string, Map<string, RelRow> | null>();
        const getMsg = async (e: string) => {
          if (msgCache.has(e)) return msgCache.get(e);
          if (isNewRoom) {
            msgCache.set(e, null);
            return null;
          }
          const v = await this._getMsg(tx, a, n, e);
          msgCache.set(e, v ?? null);
          return v ?? null;
        };
        const setMsg = (m: MsgRow) => {
          msgCache.set(m.e, m);
          this._putMsg(tx, m);
        };
        const delMsg = (e: string) => {
          msgCache.set(e, null);
          this._deleteMsg(tx, a, n, e);
        };
        const getRel = async (e: string) => {
          if (relCache.has(e)) return relCache.get(e);
          if (isNewRoom || room.hasRels === false) {
            relCache.set(e, null);
            return null;
          }
          const v = await this._getRel(tx, a, n, e);
          relCache.set(e, v ?? null);
          return v ?? null;
        };
        const getTargetRels = async (target: string) => {
          if (!relsByTargetCache.has(target)) {
            const list =
              isNewRoom || room.hasRels === false ? [] : await this._getRelsByTarget(tx, a, n, target);
            if (!list?.length) {
              relsByTargetCache.set(target, null);
            } else {
              const map = new Map<string, RelRow>();
              for (const r of list) {
                map.set(r.e, r);
                if (!relCache.has(r.e)) relCache.set(r.e, r);
              }
              relsByTargetCache.set(target, map);
            }
          }
          return relsByTargetCache.get(target) || EMPTY_REL_MAP;
        };
        const putRel = (rel: RelRow) => {
          const hadNone = isNewRoom || room.hasRels === false;
          if (room.hasRels === false) {
            room.hasRels = true;
            roomDirty = true;
          }
          relCache.set(rel.e, rel);
          const map = relsByTargetCache.get(rel.target);
          if (map) map.set(rel.e, rel);
          else if (hadNone || relsByTargetCache.has(rel.target))
            relsByTargetCache.set(rel.target, new Map([[rel.e, rel]]));
          this._putRel(tx, rel);
        };

        const recomputeOriginal = async (targetId: string) => {
          const orig = await getMsg(targetId);
          if (!orig) return;
          const targetRels = await getTargetRels(targetId);
          let bestEdit: RelRow | null = null;
          for (const r of targetRels.values()) {
            if (r.k === 'edit' && !r.x && r.u === orig.u) {
              if (!bestEdit || relOrder(bestEdit, r) < 0) bestEdit = r;
            }
          }
          const base: MsgBase = orig.orig || {
            b: orig.b,
            f: orig.f,
            m: orig.m,
            v: orig.v,
            w: orig.w,
            h: orig.h,
            ds: orig.ds
          };
          const hadVisible = Boolean(orig.b);
          const oldFlags = hadVisible ? orig.f || 0 : 0;
          const oldBytes = orig.approxBytes ?? bytes(orig);

          const next: MsgRow = {
            a,
            n,
            e: orig.e,
            p: orig.p || '',
            ...(orig.s != null ? { s: orig.s } : {}),
            t: orig.t,
            u: orig.u,
            ...(orig.th ? { th: orig.th } : {})
          };
          if (bestEdit) {
            next.b = bestEdit.b || '';
            next.f = bestEdit.f || 0;
            if (bestEdit.m) next.m = bestEdit.m;
            if (bestEdit.v) next.v = bestEdit.v;
            if (bestEdit.w && bestEdit.h) {
              next.w = bestEdit.w;
              next.h = bestEdit.h;
            }
            if (bestEdit.ds) next.ds = bestEdit.ds;
            next.eb = bestEdit.e;
            next.et = bestEdit.t;
            next.orig = {
              b: base.b || '',
              f: base.f || 0,
              ...(base.m ? { m: base.m } : {}),
              ...(base.v ? { v: base.v } : {}),
              ...(base.w && base.h ? { w: base.w, h: base.h } : {}),
              ...(base.ds ? { ds: base.ds } : {})
            };
          } else {
            next.b = base.b || '';
            next.f = base.f || 0;
            if (base.m) next.m = base.m;
            if (base.v) next.v = base.v;
            if (base.w && base.h) {
              next.w = base.w;
              next.h = base.h;
            }
            if (base.ds) next.ds = base.ds;
          }
          const nowVisible = Boolean(next.b);
          const newFlags = nowVisible ? next.f || 0 : 0;
          next.approxBytes = bytes(next);
          deltaBytes += next.approxBytes - oldBytes;
          if (hadVisible !== nowVisible) {
            const diff = nowVisible ? 1 : -1;
            room.msgCount = Math.max(0, (room.msgCount || 0) + diff);
            deltaMessages += diff;
          }
          if (oldFlags !== newFlags) {
            this._adjustMediaTypeCounts(acc, oldFlags, -1);
            this._adjustMediaTypeCounts(acc, newFlags, 1);
          }
          setMsg(next);
          projUpdates.push({ kind: 'msg', msg: next });
          if (room.latest?.e === next.e) {
            const cand = makeLatestFromMsg(next);
            if (cand) room.latest = cand;
            else latestDirty = true;
          } else if (nowVisible) {
            const cand = makeLatestFromMsg(next);
            if (isNewerLatest(cand, room.latest)) room.latest = cand;
          }
          roomDirty = true;
        };

        const redactTarget = async (
          targetId: string,
          redactorId: string,
          redactorTime: number,
          redactorSender: string
        ) => {
          // Record permanent body-free redact tombstone.
          const targetRels = await getTargetRels(targetId);
          const existingSelf = await getRel(redactorId);
          if (!existingSelf || existingSelf.k !== 'redact' || existingSelf.target !== targetId) {
            const prevB = existingSelf ? (existingSelf.approxBytes ?? bytes(existingSelf)) : 0;
            const tomb: RelRow = {
              a,
              n,
              e: redactorId,
              k: 'redact',
              target: targetId,
              t: redactorTime || 0,
              u: redactorSender || ''
            };
            tomb.approxBytes = bytes(tomb);
            deltaBytes += tomb.approxBytes - prevB;
            putRel(tomb);
            roomDirty = true;
            hadUnverifiedChange = true;
          }
          // Case A: target is a stored original message.
          const existingMsg = await getMsg(targetId);
          if (existingMsg) {
            const prevB = existingMsg.approxBytes ?? bytes(existingMsg);
            deltaBytes -= prevB;
            if (existingMsg.b) {
              room.msgCount = Math.max(0, (room.msgCount || 0) - 1);
              deltaMessages -= 1;
              this._adjustMediaTypeCounts(acc, existingMsg.f || 0, -1);
            }
            delMsg(targetId);
            projUpdates.push({ kind: 'delete', n, e: targetId });
            if (room.latest?.e === targetId) latestDirty = true;
            roomDirty = true;
            hadUnverifiedChange = true;
          }
          // Strip plaintext from any stored edits targeting this original.
          for (const r of targetRels.values()) {
            if (r.k === 'edit' && !r.x) {
              const prevB = r.approxBytes ?? bytes(r);
              const stripped: RelRow = { a, n, e: r.e, k: 'edit', target: r.target, t: r.t, u: r.u, x: 1 };
              stripped.approxBytes = bytes(stripped);
              deltaBytes += stripped.approxBytes - prevB;
              putRel(stripped);
              roomDirty = true;
            }
          }
          // Case B: target itself is an edit in rels.
          const existingEdit = await getRel(targetId);
          if (existingEdit && existingEdit.k === 'edit' && !existingEdit.x) {
            const prevB = existingEdit.approxBytes ?? bytes(existingEdit);
            const stripped: RelRow = {
              a,
              n,
              e: existingEdit.e,
              k: 'edit',
              target: existingEdit.target,
              t: existingEdit.t,
              u: existingEdit.u,
              x: 1
            };
            stripped.approxBytes = bytes(stripped);
            deltaBytes += stripped.approxBytes - prevB;
            putRel(stripped);
            await recomputeOriginal(existingEdit.target);
            roomDirty = true;
            hadUnverifiedChange = true;
          }
        };

        for (const ev of events) {
          // Update headSeen and thread roots metadata.
          if (ev.seq != null && !ev.seqScope && !ev.thread) {
            if (!room.headSeen || ev.seq > room.headSeen.s) {
              room.headSeen = { s: ev.seq, at: Date.now() };
              roomDirty = true;
            }
          }
          if (ev.threadCount! > 0 && ev.seqRaw) {
            const prevThread = room.threads[ev.seqRaw];
            const latestTs = Math.max(ev.threadLatestTs || 0, prevThread?.latestTs || 0);
            const rootTs = ev.time || prevThread?.rootTs || 0;
            if (
              !prevThread ||
              prevThread.count !== ev.threadCount ||
              latestTs > (prevThread.latestTs || 0) ||
              (rootTs && !prevThread.rootTs)
            ) {
              room.threads[ev.seqRaw] = {
                root: ev.id,
                count: ev.threadCount!,
                dirty: !prevThread || prevThread.count !== ev.threadCount ? true : Boolean(prevThread.dirty),
                ...(latestTs ? { latestTs } : {}),
                ...(rootTs ? { rootTs } : {})
              };
              roomDirty = true;
            }
          }

          // 1. Redactions
          if (ev.type === 'm.room.redaction') {
            if (ev.redacts) await redactTarget(ev.redacts, ev.id, ev.time, ev.sender);
            continue;
          }
          if (ev.redacted) {
            await redactTarget(ev.id, ev.id, ev.time, ev.sender);
            continue;
          }

          // 2. Edits (m.replace)
          if (ev.replaces) {
            const selfRels = await getTargetRels(ev.id);
            const origRels = await getTargetRels(ev.replaces);
            const isRedacted =
              [...selfRels.values()].some((r) => r.k === 'redact') ||
              [...origRels.values()].some((r) => r.k === 'redact');
            const existingRel = await getRel(ev.id);
            if (isRedacted || existingRel?.x) {
              if (!existingRel || !existingRel.x) {
                const prevB = existingRel ? (existingRel.approxBytes ?? bytes(existingRel)) : 0;
                const stripped: RelRow = {
                  a,
                  n,
                  e: ev.id,
                  k: 'edit',
                  target: ev.replaces,
                  t: ev.time,
                  u: ev.sender,
                  x: 1
                };
                stripped.approxBytes = bytes(stripped);
                deltaBytes += stripped.approxBytes - prevB;
                putRel(stripped);
                roomDirty = true;
              }
              continue;
            }
            const f = computeMediaFlags(ev.body, ev.attachmentType, ev.attachmentMime);
            let mergedRel: RelRow;
            if (!existingRel) {
              mergedRel = {
                a,
                n,
                e: ev.id,
                k: 'edit',
                target: ev.replaces,
                t: ev.time,
                u: ev.sender,
                b: ev.body,
                f,
                ...(ev.attachmentMime ? { m: ev.attachmentMime } : {}),
                ...(ev.attachmentPreview ? { v: ev.attachmentPreview } : {}),
                ...(ev.attachmentWidth && ev.attachmentHeight
                  ? { w: ev.attachmentWidth, h: ev.attachmentHeight }
                  : {})
              };
            } else {
              const srcChanged = Boolean(ev.attachmentPreview && existingRel.v !== ev.attachmentPreview);
              const nextBody = existingRel.b || ev.body;
              const nextType = attachTypeFromFlags(existingRel.f) || ev.attachmentType;
              const nextMime = existingRel.m || ev.attachmentMime || '';
              const nextPreview = ev.attachmentPreview || existingRel.v || '';
              const nextF = computeMediaFlags(nextBody, nextType, nextMime);
              let nextW = existingRel.w,
                nextH = existingRel.h,
                nextDs = existingRel.ds;
              if (srcChanged) {
                nextW = undefined;
                nextH = undefined;
                nextDs = undefined;
              }
              if (ev.attachmentWidth && ev.attachmentHeight && (srcChanged || existingRel.ds !== 'decoded')) {
                nextW = ev.attachmentWidth;
                nextH = ev.attachmentHeight;
                nextDs = undefined;
              }
              const changed =
                nextBody !== existingRel.b ||
                nextF !== existingRel.f ||
                nextMime !== (existingRel.m || '') ||
                nextPreview !== (existingRel.v || '') ||
                nextW !== existingRel.w ||
                nextH !== existingRel.h;
              if (!changed) continue;
              mergedRel = {
                a,
                n,
                e: ev.id,
                k: 'edit',
                target: ev.replaces,
                t: existingRel.t,
                u: existingRel.u,
                b: nextBody,
                f: nextF,
                ...(nextMime ? { m: nextMime } : {}),
                ...(nextPreview ? { v: nextPreview } : {}),
                ...(nextW && nextH ? { w: nextW, h: nextH } : {}),
                ...(nextDs ? { ds: nextDs } : {})
              };
            }
            const prevB = existingRel ? (existingRel.approxBytes ?? bytes(existingRel)) : 0;
            mergedRel.approxBytes = bytes(mergedRel);
            deltaBytes += mergedRel.approxBytes - prevB;
            putRel(mergedRel);
            await recomputeOriginal(ev.replaces);
            roomDirty = true;
            hadUnverifiedChange = true;
            continue;
          }

          // 3. Original messages (m.room.message / m.sticker)
          const targetRels = await getTargetRels(ev.id);
          if ([...targetRels.values()].some((r) => r.k === 'redact')) continue;

          const existing = await getMsg(ev.id);
          const f = computeMediaFlags(ev.body, ev.attachmentType, ev.attachmentMime);
          let base: MsgBase;
          if (!existing) {
            base = {
              b: ev.body,
              f,
              ...(ev.attachmentMime ? { m: ev.attachmentMime } : {}),
              ...(ev.attachmentPreview ? { v: ev.attachmentPreview } : {}),
              ...(ev.attachmentWidth && ev.attachmentHeight
                ? { w: ev.attachmentWidth, h: ev.attachmentHeight }
                : {})
            };
          } else {
            const prevBase = existing.orig || {
              b: existing.b,
              f: existing.f,
              m: existing.m,
              v: existing.v,
              w: existing.w,
              h: existing.h,
              ds: existing.ds
            };
            const srcChanged = Boolean(ev.attachmentPreview && prevBase.v !== ev.attachmentPreview);
            const nextBody = prevBase.b || ev.body;
            const nextType = attachTypeFromFlags(prevBase.f) || ev.attachmentType;
            const nextMime = prevBase.m || ev.attachmentMime || '';
            const nextPreview = ev.attachmentPreview || prevBase.v || '';
            const nextF = computeMediaFlags(nextBody, nextType, nextMime);
            let nextW = prevBase.w,
              nextH = prevBase.h,
              nextDs = prevBase.ds;
            if (srcChanged) {
              nextW = undefined;
              nextH = undefined;
              nextDs = undefined;
            }
            if (ev.attachmentWidth && ev.attachmentHeight && (srcChanged || prevBase.ds !== 'decoded')) {
              nextW = ev.attachmentWidth;
              nextH = ev.attachmentHeight;
              nextDs = undefined;
            }
            const seqChanged = ev.seq != null && existing.s == null;
            const changed =
              seqChanged ||
              nextBody !== prevBase.b ||
              nextF !== prevBase.f ||
              nextMime !== (prevBase.m || '') ||
              nextPreview !== (prevBase.v || '') ||
              nextW !== prevBase.w ||
              nextH !== prevBase.h;
            if (!changed) continue;
            base = {
              b: nextBody,
              f: nextF,
              ...(nextMime ? { m: nextMime } : {}),
              ...(nextPreview ? { v: nextPreview } : {}),
              ...(nextW && nextH ? { w: nextW, h: nextH } : {}),
              ...(nextDs ? { ds: nextDs } : {})
            };
          }

          // Apply newest valid same-sender edit if any already arrived out-of-order.
          let bestEdit: RelRow | null = null;
          for (const r of targetRels.values()) {
            if (r.k === 'edit' && !r.x && r.u === ev.sender) {
              if (!bestEdit || relOrder(bestEdit, r) < 0) bestEdit = r;
            }
          }
          const next: MsgRow = {
            a,
            n,
            e: ev.id,
            p: ev.seqScope || '',
            ...(ev.seq != null || existing?.s != null ? { s: ev.seq ?? existing!.s } : {}),
            t: existing ? existing.t : ev.time,
            u: existing ? existing.u : ev.sender,
            ...(ev.thread && ev.threadRoot ? { th: ev.threadRoot } : existing?.th ? { th: existing.th } : {})
          };
          if (bestEdit) {
            next.b = bestEdit.b || '';
            next.f = bestEdit.f || 0;
            if (bestEdit.m) next.m = bestEdit.m;
            if (bestEdit.v) next.v = bestEdit.v;
            if (bestEdit.w && bestEdit.h) {
              next.w = bestEdit.w;
              next.h = bestEdit.h;
            }
            if (bestEdit.ds) next.ds = bestEdit.ds;
            next.eb = bestEdit.e;
            next.et = bestEdit.t;
            next.orig = base;
          } else {
            next.b = base.b || '';
            next.f = base.f || 0;
            if (base.m) next.m = base.m;
            if (base.v) next.v = base.v;
            if (base.w && base.h) {
              next.w = base.w;
              next.h = base.h;
            }
            if (base.ds) next.ds = base.ds;
          }

          const prevVisible = Boolean(existing?.b);
          const nowVisible = Boolean(next.b);
          const prevFlags = prevVisible ? existing!.f || 0 : 0;
          const nowFlags = nowVisible ? next.f || 0 : 0;
          const prevB = existing ? (existing.approxBytes ?? bytes(existing)) : 0;
          next.approxBytes = bytes(next);
          deltaBytes += next.approxBytes - prevB;
          if (prevVisible !== nowVisible) {
            const diff = nowVisible ? 1 : -1;
            room.msgCount = Math.max(0, (room.msgCount || 0) + diff);
            deltaMessages += diff;
          }
          if (prevFlags !== nowFlags) {
            this._adjustMediaTypeCounts(acc, prevFlags, -1);
            this._adjustMediaTypeCounts(acc, nowFlags, 1);
          }
          setMsg(next);
          projUpdates.push({ kind: 'msg', msg: next });
          if (nowVisible) {
            const cand = makeLatestFromMsg(next);
            if (isNewerLatest(cand, room.latest) || room.latest?.e === next.e) room.latest = cand;
          }
          roomDirty = true;
          hadUnverifiedChange = true;
        }

        // Recompute room.latest if the previous latest message was redacted.
        if (latestDirty) {
          const allMsgs = await this._getRoomMsgs(tx, a, n);
          let best: LatestRow | null = null;
          for (const m of allMsgs) {
            const cand = makeLatestFromMsg(m);
            if (isNewerLatest(cand, best)) best = cand;
          }
          room.latest = best;
          roomDirty = true;
        }

        // 4. Span metadata (backfill & in-room history pages)
        const spanInput = roomId === batch.roomId ? batch.span : null;
        const covInput = roomId === batch.roomId ? batch.coverage : undefined;
        if (
          spanInput &&
          Number.isSafeInteger(spanInput.lo) &&
          Number.isSafeInteger(spanInput.hi) &&
          spanInput.lo >= 0 &&
          spanInput.hi >= spanInput.lo
        ) {
          if (Number.isInteger(spanInput.unknownDelta) && spanInput.unknownDelta! > 0) {
            room.unknownCount = (room.unknownCount || 0) + spanInput.unknownDelta!;
            acc.unknownEvents = (acc.unknownEvents || 0) + spanInput.unknownDelta!;
            roomDirty = true;
          }
          const scope = str(spanInput.p || '', 200);
          const existingSpans = await this._getSpans(tx, a, n, scope);
          let lo = spanInput.lo,
            bottom = Boolean(spanInput.bottom);
          // Upgrade legacyComplete room to a real bottomed span once a head pass overlaps a stored event.
          if (!scope && room.legacyComplete && spanInput.overlapLegacy) {
            lo = 0;
            bottom = true;
            room.legacyComplete = null;
          }
          const incoming = {
            a,
            n,
            p: scope,
            lo,
            hi: spanInput.hi,
            tLo: spanInput.tLo || 0,
            tHi: spanInput.tHi || 0,
            bottom,
            at: Date.now(),
            src: str(spanInput.src || batch.source || '', 40)
          };
          const { merged, removed } = mergeSpanList(existingSpans, incoming);
          for (const old of removed) this._deleteSpan(tx, a, n, scope, old.hi);
          this._putSpan(tx, merged);
          if (!scope && (!room.headSeen || merged.hi > room.headSeen.s))
            room.headSeen = { s: merged.hi, at: merged.at };
          if (scope && room.threads[scope] && merged.bottom)
            room.threads[scope] = { ...room.threads[scope], dirty: false };
          const allSpans = await this._getSpans(tx, a, n);
          const byScope = new Map<string, SpanRow[]>();
          for (const sp of allSpans) {
            if (!byScope.has(sp.p)) byScope.set(sp.p, []);
            byScope.get(sp.p)!.push(sp);
          }
          const complete = roomCompleteFromSpans(room, byScope);
          room.coverage = {
            complete,
            dateComplete: Boolean(complete || covInput?.dateComplete),
            dates: { from: str(covInput?.dates?.from, 10), to: str(covInput?.dates?.to, 10) }
          };
          roomDirty = true;
        } else if (covInput) {
          const nextCov = {
            complete: covInput.complete === true && !room.unknownCount && !room.inaccessible,
            dateComplete: covInput.dateComplete === true,
            dates: { from: str(covInput.dates?.from, 10), to: str(covInput.dates?.to, 10) }
          };
          if (JSON.stringify(nextCov) !== JSON.stringify(room.coverage)) {
            room.coverage = nextCov;
            roomDirty = true;
          }
        } else if (hadUnverifiedChange && room.coverage?.complete) {
          // Any unverified incoming event may introduce a gap (matching v1 guarantee).
          room.coverage = { complete: false, dateComplete: false, dates: { from: '', to: '' } };
          roomDirty = true;
        }

        if (!roomDirty) continue;
        const nextRoomComplete = room.coverage?.complete === true ? 1 : 0;
        delete room.approxBytes;
        room.approxBytes = bytes(room);
        deltaBytes += room.approxBytes - prevRoomBytes;
        deltaRooms += isNewRoom ? 1 : 0;
        deltaCompleteRooms += nextRoomComplete - prevRoomComplete;
        this._putRoom(tx, room);
        projUpdates.push({ kind: 'room', room });
        changedRoomIds.push(roomId);
      }

      const changed = identitiesChanged || changedRoomIds.length > 0;
      if (changed) {
        acc.stats = {
          messages: Math.max(0, (acc.stats?.messages || 0) + deltaMessages),
          rooms: Math.max(0, (acc.stats?.rooms || 0) + deltaRooms),
          completeRooms: Math.max(0, (acc.stats?.completeRooms || 0) + deltaCompleteRooms),
          bytes: Math.max(0, (acc.stats?.bytes || 0) + deltaBytes),
          unknownEvents: Math.max(0, (acc.stats?.unknownEvents || 0) + deltaUnknown)
        };
        this._putAccount(tx, acc);
      }
      if (completion) await completion;

      // Patch in-memory projection AFTER transaction commits so failed writes never poison memory.
      if (changed)
        this.patchProjection(batch.owner, (proj) => {
          for (const u of projUpdates) {
            if (u.kind === 'person') proj.people.set(u.person.id, u.person);
            else if (u.kind === 'room') proj.registerRoom(u.room);
            else if (u.kind === 'msg') proj.upsert(u.msg);
            else if (u.kind === 'delete') proj.remove(u.n, u.e);
          }
          proj.account = acc;
        });
      if (changed && this.onStatsDelta)
        this.onStatsDelta({
          owner: batch.owner,
          messages: deltaMessages,
          rooms: deltaRooms,
          completeRooms: deltaCompleteRooms,
          approxBytes: deltaBytes
        });
      return {
        owner: batch.owner,
        persistent: this.persistent,
        changed,
        ...(!identitiesChanged ? { roomIds: changedRoomIds } : {}),
        ...(batch.span ? { coverageChanged: true } : {})
      };
    } catch (error) {
      try {
        tx?.abort();
      } catch {}
      await completion?.catch(() => {});
      throw error;
    }
  }
};
