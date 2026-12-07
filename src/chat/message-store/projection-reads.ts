import type {
  AccountRow,
  DirectoryLike,
  Identity,
  IdentityInput,
  MessageRecord,
  MsgRow,
  PersonRow
} from './types';
import type { MessageCore, SenderInfo, SearchPlan, ProjectionLog } from './internal-types';
import { bytes, mergeIdentity } from './event-records';
import { request, attachTypeFromFlags, storedBatchSize } from './storage-helpers';
import { AccountProjection, projectionTooLarge } from './projection';
import type { Store } from '../message-store';

export const projectionReadMethods = {
  // --- Projection Builder & Search Engine ---
  async _readAccountQuick(this: Store, owner: string) {
    const tx = await this.transaction('accounts', 'readonly');
    return this._getAccount(tx, owner);
  },

  fitsProjection(this: Store, account: AccountRow | null | undefined) {
    // Include estimated column/map overhead for very short messages. The
    // memory-only fallback already owns all records and cannot read from disk.
    return (
      !this.persistent ||
      (account?.stats?.bytes || 0) + (account?.stats?.messages || 0) * 100 <= this.projectionBudget
    );
  },

  async _ensureProjection(
    this: Store,
    owner: string
  ): Promise<AccountProjection | typeof projectionTooLarge | null> {
    const cached = this.projections.get(owner);
    if (cached) return cached;
    // One build per account at a time; every caller shares it.
    const pending = this.projectionReads.get(owner);
    if (pending) return pending.promise;
    const log: ProjectionLog = [];
    this.projectionLogs.set(owner, log);
    const promise = this._buildProjection(owner).then(
      (projection) => {
        if (this.projectionLogs.get(owner) === log) this.projectionLogs.delete(owner);
        // Dropped meanwhile (cleared, migrated): the snapshot answers its own callers but is not kept.
        if (!projection || projection === projectionTooLarge || log.dropped) return projection;
        for (const patch of log) patch(projection);
        if (!this.fitsProjection(projection.account)) return projectionTooLarge;
        // Only the last searched account's full column projection stays warm.
        // Readers already using another snapshot can finish with that snapshot.
        if (this.keepProjection(owner)) {
          this.projections.clear();
          this.projections.set(owner, projection);
        }
        return projection;
      },
      (error) => {
        if (this.projectionLogs.get(owner) === log) this.projectionLogs.delete(owner);
        throw error;
      }
    );
    this.projectionReads.set(owner, { promise });
    try {
      return await promise;
    } finally {
      if (this.projectionReads.get(owner)?.promise === promise) this.projectionReads.delete(owner);
    }
  },

  async _buildProjection(
    this: Store,
    owner: string
  ): Promise<AccountProjection | typeof projectionTooLarge | null> {
    const tx = await this.transaction(['accounts', 'rooms', 'msgs', 'people'], 'readonly');
    const acc = await this._getAccount(tx, owner);
    if (!acc) return null;
    if (!this.fitsProjection(acc)) return projectionTooLarge;
    const a = acc.a;
    const [roomList, peopleList] = await Promise.all([this._getAllRooms(tx, a), this._getAllPeople(tx, a)]);
    const proj = new AccountProjection(a);
    proj.account = acc;
    for (const rm of roomList) proj.registerRoom(rm);
    for (const p of peopleList) proj.people.set(p.id, p);

    if (tx) {
      // Stream msgs in bounded 5,000-row primary-key getAll batches: O(N/5000) IDB IPC calls
      // instead of O(N) cursor steps, with strictly unique cursor keys and ~1 MB peak batch memory.
      const store = tx.objectStore('msgs'),
        upper = [a, Number.MAX_SAFE_INTEGER, '\uffff'];
      let lower: [number, number, string] = [a, 0, ''],
        lowerOpen = false;
      while (true) {
        const batch = await request<MsgRow[]>(
          store.getAll(IDBKeyRange.bound(lower, upper, lowerOpen, false), storedBatchSize)
        );
        for (let i = 0; i < batch.length; i++) {
          const m = batch[i];
          if (!m.e?.startsWith('~') && !m.eb?.startsWith('~')) proj.upsert(m);
        }
        if (batch.length < storedBatchSize) break;
        const last = batch[batch.length - 1];
        lower = [a, last.n, last.e];
        lowerOpen = true;
      }
    } else {
      for (const m of this.mem.msgs.values()) {
        if (m.a === a && !m.e?.startsWith('~') && !m.eb?.startsWith('~')) proj.upsert(m);
      }
    }
    // Sort projection columns descending by t once on cold build so date queries use O(log N) binary search.
    if (!proj.sortedDesc || proj.sortedCount !== proj.count) proj.sortDescending();
    return proj;
  },

  _materializeRecord(
    this: Store,
    owner: string,
    roomId: string,
    msg: MsgRow,
    peopleMap: Map<string, PersonRow | null | undefined>,
    directory?: DirectoryLike,
    identityCache?: Map<string, Partial<Identity>>
  ): MessageRecord {
    let person = identityCache?.get(msg.u);
    if (!person) {
      const cached = peopleMap.get(msg.u) || {},
        known = directory?.identities?.[msg.u] || {};
      person = mergeIdentity(cached, { ...known, id: msg.u });
      identityCache?.set(msg.u, person);
    }
    const self = msg.u === owner;
    return {
      id: msg.e,
      roomId,
      text: msg.b || '',
      sender: msg.u,
      timestamp: msg.t ? new Date(msg.t).toISOString() : '',
      attachmentType: attachTypeFromFlags(msg.f || 0),
      attachmentMime: msg.m || '',
      attachmentPreview: msg.v || '',
      ...(msg.w && msg.h ? { attachmentWidth: msg.w, attachmentHeight: msg.h } : {}),
      author: self ? 'You' : person.name || msg.u,
      authorSelf: self,
      authorHistorical: Boolean(
        (person as IdentityInput).historical ?? (person as IdentityInput).historicalName
      ),
      authorUnavailable: Boolean(
        (person as IdentityInput).unavailable ?? (person as IdentityInput).accountUnavailable
      ),
      avatar: person.avatar || '',
      thread: Boolean(msg.th),
      threadRoot: msg.th || ''
    };
  },

  _senderFilter(
    this: Store,
    proj: AccountProjection,
    owner: string,
    plan: SearchPlan,
    directory?: DirectoryLike
  ) {
    if (!plan.needsSenderInfo) return { senderInfos: null, senderMask: null };
    const senderCount = proj.senderIdByIdx.length;
    const senderInfos: SenderInfo[] = new Array(senderCount);
    const senderMask = plan.fromMode !== 'all' || plan.anySenders ? new Uint8Array(senderCount) : null;
    if (!plan.needsSenderIdentity) {
      const selfInfo = { self: true, sender: owner, author: 'You', aliases: [] };
      const otherInfo = { self: false, sender: '', author: '', aliases: [] };
      for (let s = 0; s < senderCount; s++) {
        const self = proj.senderIdByIdx[s] === owner;
        senderInfos[s] = self ? selfInfo : otherInfo;
        if (senderMask) senderMask[s] = (plan.fromMode === 'me' ? self : !self) ? 1 : 0;
      }
      return { senderInfos, senderMask };
    }
    for (let s = 0; s < senderCount; s++) {
      const sid = proj.senderIdByIdx[s];
      const cached = proj.people.get(sid) || {},
        known = directory?.identities?.[sid] || {};
      const person = mergeIdentity(cached, { ...known, id: sid });
      const self = sid === owner;
      const info = {
        self,
        sender: sid,
        author: self ? 'You' : person.name || sid,
        aliases: person.aliases || []
      };
      senderInfos[s] = info;
      if (senderMask) {
        let ok = true;
        if ((plan.fromMode === 'me' && !self) || (plan.fromMode === 'them' && self)) ok = false;
        if (ok && plan.anySenders) {
          ok = plan.anySenders.some((wanted) => {
            if (wanted === 'me') return self;
            if (wanted === 'them') return !self;
            if (self) return false;
            return (
              (RCSCore as unknown as MessageCore).matches(info.author || info.sender, wanted) ||
              info.aliases.some((alias) => (RCSCore as unknown as MessageCore).matches(alias, wanted))
            );
          });
        }
        senderMask[s] = ok ? 1 : 0;
      }
    }
    return { senderInfos, senderMask };
  }
};
