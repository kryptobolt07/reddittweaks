import type { AccountRow, MsgRow, PersonRow, RoomRow } from './types';
import { foldFast } from './event-records';

export const projectionTooLarge = Symbol('stored message scan');

// Column projection held in worker memory per active account for O(N) tight-loop scans.
export class AccountProjection {
  declare a: number;
  declare count: number;
  declare liveCount: number;
  declare capacity: number;
  declare t: Float64Array;
  declare room: Uint32Array;
  declare senderIdx: Uint32Array;
  declare flags: Uint8Array;
  declare folded: string[];
  declare ids: string[];
  declare keyToPos: Map<string, number>;
  declare roomIdByOrd: Map<number, string>;
  declare roomOrdById: Map<string, number>;
  declare roomMeta: Map<number, RoomRow>;
  declare people: Map<string, PersonRow>;
  declare senderIdByIdx: string[];
  declare senderIdxById: Map<string, number>;
  declare sortedDesc: boolean;
  declare sortedCount: number;
  declare lastT: number;
  declare account: AccountRow;
  constructor(a: number) {
    this.a = a;
    this.count = 0;
    this.liveCount = 0;
    this.capacity = 256;
    this.t = new Float64Array(this.capacity);
    this.room = new Uint32Array(this.capacity);
    this.senderIdx = new Uint32Array(this.capacity);
    this.flags = new Uint8Array(this.capacity);
    this.folded = [];
    this.ids = [];
    this.keyToPos = new Map();
    this.roomIdByOrd = new Map();
    this.roomOrdById = new Map();
    this.roomMeta = new Map(); // n -> room record
    this.people = new Map(); // id -> person record
    this.senderIdByIdx = [];
    this.senderIdxById = new Map();
    this.sortedDesc = true;
    // Entries [0, sortedCount) are newest first; live messages append an unsorted tail after them.
    this.sortedCount = 0;
    this.lastT = Infinity;
  }
  ensureCapacity(needed: number) {
    if (needed <= this.capacity) return;
    let next = this.capacity;
    while (next < needed) next *= 2;
    const t = new Float64Array(next);
    t.set(this.t);
    this.t = t;
    const room = new Uint32Array(next);
    room.set(this.room);
    this.room = room;
    const senderIdx = new Uint32Array(next);
    senderIdx.set(this.senderIdx);
    this.senderIdx = senderIdx;
    const flags = new Uint8Array(next);
    flags.set(this.flags);
    this.flags = flags;
    this.capacity = next;
  }
  internSender(senderId: string) {
    let idx = this.senderIdxById.get(senderId);
    if (idx === undefined) {
      idx = this.senderIdByIdx.length;
      this.senderIdByIdx.push(senderId);
      this.senderIdxById.set(senderId, idx);
    }
    return idx;
  }
  registerRoom(room: RoomRow) {
    this.roomIdByOrd.set(room.n, room.roomId);
    this.roomOrdById.set(room.roomId, room.n);
    this.roomMeta.set(room.n, room);
  }
  upsert(msg: MsgRow) {
    const key = msg.n + '\0' + msg.e;
    const pos = this.keyToPos.get(key);
    if (!msg.b) {
      if (pos !== undefined) this.remove(msg.n, msg.e);
      return;
    }
    const sIdx = this.internSender(msg.u || '');
    const folded = foldFast(msg.b);
    if (pos !== undefined) {
      if (this.t[pos] !== (msg.t || 0)) {
        this.sortedDesc = false;
        if (pos < this.sortedCount) this.sortedCount = pos;
      }
      this.t[pos] = msg.t || 0;
      this.room[pos] = msg.n;
      this.senderIdx[pos] = sIdx;
      this.flags[pos] = msg.f || 0;
      this.folded[pos] = folded;
      return;
    }
    const idx = this.count++;
    this.ensureCapacity(this.count);
    const time = msg.t || 0;
    if (idx > 0 && time > this.lastT) this.sortedDesc = false;
    if (this.sortedDesc) this.sortedCount = this.count;
    this.lastT = time;
    this.t[idx] = time;
    this.room[idx] = msg.n;
    this.senderIdx[idx] = sIdx;
    this.flags[idx] = msg.f || 0;
    this.folded[idx] = folded;
    this.ids[idx] = msg.e;
    this.keyToPos.set(key, idx);
    this.liveCount++;
  }
  // Re-sort every column newest first, so date-bounded searches can binary-search the whole projection.
  sortDescending() {
    if (this.count > 1 || this.liveCount !== this.count) {
      const orderIdx = new Uint32Array(this.liveCount);
      for (let i = 0, next = 0; i < this.count; i++) if (this.ids[i]) orderIdx[next++] = i;
      orderIdx.sort((x, y) => this.t[y] - this.t[x]);
      this.capacity = Math.max(256, 2 ** Math.ceil(Math.log2(Math.max(1, this.liveCount))));
      const nt = new Float64Array(this.capacity),
        nr = new Uint32Array(this.capacity),
        ns = new Uint32Array(this.capacity),
        nf = new Uint8Array(this.capacity);
      const nFolded: string[] = new Array(this.liveCount),
        nIds: string[] = new Array(this.liveCount);
      this.keyToPos.clear();
      for (let i = 0; i < this.liveCount; i++) {
        const old = orderIdx[i];
        nt[i] = this.t[old];
        nr[i] = this.room[old];
        ns[i] = this.senderIdx[old];
        nf[i] = this.flags[old];
        nFolded[i] = this.folded[old];
        nIds[i] = this.ids[old];
        this.keyToPos.set(nr[i] + '\0' + nIds[i], i);
      }
      this.t = nt;
      this.room = nr;
      this.senderIdx = ns;
      this.flags = nf;
      this.folded = nFolded;
      this.ids = nIds;
      this.count = this.liveCount;
    }
    this.sortedDesc = true;
    this.sortedCount = this.count;
    this.lastT = this.count ? this.t[this.count - 1] : Infinity;
  }
  // Index ranges a date-bounded scan needs: the matching slice of the sorted prefix, then the unsorted tail.
  // compactTail() folds a long tail back in; call it before reading the column arrays.
  compactTail({ onlyDeleted = false }: { onlyDeleted?: boolean } = {}) {
    const deletedThreshold = Math.max(2048, this.count >> 3);
    const tailThreshold = Math.max(8192, this.count >> 2);
    if (
      this.count - this.liveCount > deletedThreshold ||
      (!onlyDeleted && this.count - this.sortedCount > tailThreshold)
    )
      this.sortDescending();
  }
  timeRanges(start: number, end: number): Array<[number, number]> {
    const [lo, hi] = descendingTimeBounds(this.t, this.sortedCount, start, end);
    return this.sortedCount < this.count
      ? [
          [lo, hi],
          [this.sortedCount, this.count]
        ]
      : [[lo, hi]];
  }
  remove(n: number, e: string) {
    const key = n + '\0' + e;
    const pos = this.keyToPos.get(key);
    if (pos === undefined) return;
    this.keyToPos.delete(key);
    this.ids[pos] = '';
    this.folded[pos] = '';
    this.flags[pos] = 0;
    this.liveCount--;
  }
}

// Binary search bounds on descending Float64Array t[0..count): returns [lo, hi) where t[i] in [start, end).
function descendingTimeBounds(t: Float64Array, count: number, start: number, end: number) {
  let lo = 0,
    hi = count;
  // First index where t[i] < end (since t is descending, larger values are earlier).
  if (Number.isFinite(end)) {
    let l = 0,
      r = count;
    while (l < r) {
      const m = (l + r) >>> 1;
      if (t[m] >= end) l = m + 1;
      else r = m;
    }
    lo = l;
  }
  // First index where t[i] < start.
  if (Number.isFinite(start)) {
    let l = lo,
      r = count;
    while (l < r) {
      const m = (l + r) >>> 1;
      if (t[m] >= start) l = m + 1;
      else r = m;
    }
    hi = l;
  }
  return [lo, hi] as [number, number];
}
