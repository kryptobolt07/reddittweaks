import type { LatestRow, MsgRow, RoomRow, SpanRow } from './types';
import { MEDIA_BITS, reduce } from './event-records';

export const request = <T>(task: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    task.onsuccess = () => resolve(task.result);
    task.onerror = () => reject(task.error || Error('Message storage failed'));
  });
export const done = (tx: IDBTransaction) =>
  new Promise<Event>((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = tx.onerror = () => reject(tx.error || Error('Message storage failed'));
  });

export function mergeSpanList(
  existing: SpanRow[],
  incoming: Partial<SpanRow> & { a: number; n: number; lo: number; hi: number }
) {
  const overlapping: SpanRow[] = [],
    kept: SpanRow[] = [];
  for (const sp of existing) {
    if (sp.lo <= incoming.hi + 1 && incoming.lo <= sp.hi + 1) overlapping.push(sp);
    else kept.push(sp);
  }
  let lo = incoming.lo,
    hi = incoming.hi,
    tLo = incoming.tLo! > 0 ? incoming.tLo! : Infinity,
    tHi = incoming.tHi || 0,
    bottom = Boolean(incoming.bottom),
    at = incoming.at || Date.now();
  for (const sp of overlapping) {
    if (sp.lo < lo) lo = sp.lo;
    if (sp.hi > hi) hi = sp.hi;
    if (sp.tLo > 0 && sp.tLo < tLo) tLo = sp.tLo;
    if (sp.tHi > tHi) tHi = sp.tHi;
    if (sp.bottom) bottom = true;
    if (sp.at > at) at = sp.at;
  }
  const merged: SpanRow = {
    a: incoming.a,
    n: incoming.n,
    p: incoming.p!,
    hi,
    lo,
    tHi,
    tLo: Number.isFinite(tLo) ? tLo : 0,
    bottom,
    at,
    src: incoming.src || overlapping[0]?.src || ''
  };
  return { merged, removed: overlapping, all: [...kept, merged].sort((x, y) => x.hi - y.hi) };
}

export function roomCompleteFromSpans(room: RoomRow, spansByScope: Map<string, SpanRow[]>) {
  if (room.unknownCount > 0 || room.inaccessible) return false;
  const main = spansByScope.get('') || [];
  const top = main.length
    ? main.reduce<SpanRow | null>((best, sp) => (!best || sp.hi > best.hi ? sp : best), null)
    : null;
  if (!top || !top.bottom) return false;
  if (room.headSeen?.s != null && top.hi < room.headSeen.s) return false;
  for (const [p, info] of Object.entries(room.threads || {})) {
    const tspans = spansByScope.get(p) || [];
    const ttop = tspans.length
      ? tspans.reduce<SpanRow | null>((best, sp) => (!best || sp.hi > best.hi ? sp : best), null)
      : null;
    if (!ttop || !ttop.bottom || info.dirty) return false;
  }
  return true;
}

export function makeLatestFromMsg(msg?: MsgRow | null): LatestRow | null {
  if (!msg || !msg.b) return null;
  return {
    e: msg.e,
    t: msg.t || 0,
    ...(msg.s != null ? { s: msg.s } : {}),
    u: msg.u || '',
    b: msg.b.slice(0, 200),
    f: msg.f || 0,
    ...(msg.m ? { m: msg.m } : {}),
    ...(msg.v ? { v: msg.v } : {}),
    ...(msg.w && msg.h ? { w: msg.w, h: msg.h } : {})
  };
}
export function isNewerLatest(candidate?: LatestRow | null, current?: LatestRow | null) {
  if (!candidate) return false;
  if (!current) return true;
  return candidate.t - current.t || candidate.e.localeCompare(current.e) > 0;
}
export function attachTypeFromFlags(f?: number) {
  if (f! & MEDIA_BITS.image) return 'image';
  if (f! & MEDIA_BITS.video) return 'video';
  if (f! & MEDIA_BITS.audio) return 'audio';
  if (f! & MEDIA_BITS.file) return 'file';
  return '';
}

export const changedKey = (a: number, n: number) => 'changed:' + a + ':' + n;
export const storedBatchSize = 256;
