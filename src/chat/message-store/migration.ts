import type { Identity, Migration, MigrationBatch, MigrationResult, PersonRow, SearchParams } from './types';
import { bytes, identity, mergeIdentity } from './event-records';
import { done } from './storage-helpers';
import { legacyEvents } from './legacy-v1';
import type { Store } from '../message-store';

export const migrationMethods = {
  // --- Resumable v1 -> v2 Migration with Differential Verification (3.8) ---
  ensureMigration(
    this: Store,
    owner?: string,
    { batchEvents = 500, onBatch }: { batchEvents?: number; onBatch?: (batch: MigrationBatch) => void } = {}
  ): Promise<MigrationResult> {
    if (!this.legacy || !this.migrateLegacy) return Promise.resolve({ migrated: false });
    const key = owner || '*';
    if (!this.migrationTasks.has(key)) {
      const task = this._runMigration(owner, { batchEvents, onBatch }).finally(() => {
        this.migrationTasks.delete(key);
      });
      this.migrationTasks.set(key, task);
    }
    return this.migrationTasks.get(key)!;
  },

  async _runMigration(
    this: Store,
    targetOwner?: string,
    { batchEvents = 500, onBatch }: { batchEvents?: number; onBatch?: (batch: MigrationBatch) => void } = {}
  ): Promise<MigrationResult> {
    if (!(await this.legacy!.probe())) return { migrated: false };
    const owners = targetOwner ? [targetOwner] : await this.legacy!.owners();
    if (!owners.length) {
      await this.legacy!.closeAndDelete();
      return { migrated: true, deletedV1: true };
    }

    for (const owner of owners) {
      const res = await this._migrateSingleOwner(owner, { batchEvents, onBatch });
      if (!res.ok) return { migrated: false, error: res.error };
      // With one database per account, each account's v1 rows go as soon as that account is verified.
      if (this.legacyShared) await this.legacy!.clearOwner(owner);
    }
    if (this.legacyShared) {
      if ((await this.legacy!.owners()).length) return { migrated: true, deletedV1: false };
      await this.legacy!.closeAndDelete();
      return { migrated: true, deletedV1: true };
    }
    // Delete v1 ONLY once every owner in v1 has passed differential verification.
    const allLegacyOwners = await this.legacy!.owners();
    let allDone = true;
    for (const o of allLegacyOwners) {
      const acc = await this._readAccountQuick(o);
      if (acc?.migration?.state !== 'done') {
        allDone = false;
        break;
      }
    }
    if (allDone) {
      await this.legacy!.closeAndDelete();
      return { migrated: true, deletedV1: true };
    }
    return { migrated: true, deletedV1: false };
  },

  async _absorbLegacy(this: Store, owner: string, batchEvents = 500) {
    const saved = await this.legacy!.readIdentities(owner),
      people = Object.values(saved?.people || {});
    for (let at = 0; at < people.length; at += 500)
      await this.ingest({
        owner,
        events: [],
        identities: people.slice(at, at + 500),
        _internalMigration: true
      });
    let cursor = '';
    while (true) {
      const { rows, done: eof } = await this.legacy!.readRoomBatch(owner, cursor, 20);
      for (const row of rows) {
        const events = legacyEvents(row);
        for (let at = 0; at < events.length; at += batchEvents)
          await this.ingest({
            owner,
            roomId: row.roomId,
            events: events.slice(at, at + batchEvents),
            _internalMigration: true
          });
        cursor = row.roomId;
      }
      if (eof || !rows.length) return;
    }
  },

  async _migrateSingleOwner(
    this: Store,
    owner: string,
    { batchEvents = 500, onBatch }: { batchEvents?: number; onBatch?: (batch: MigrationBatch) => void } = {}
  ) {
    try {
      let acc = await this._readAccountQuick(owner);
      if (acc?.migration?.state === 'done') {
        // Older versions could mark an account migrated before copying it. Saving is idempotent, so the leftovers are
        // saved again before this account's v1 rows go.
        if (this.legacyShared) await this._absorbLegacy(owner, batchEvents);
        return { ok: true };
      }

      // Step 1: Initialize account migration state and copy identities.
      const v1Id = await this.legacy!.readIdentities(owner);
      let cursor = acc?.migration?.cursor || '';
      const initBatch = async () => {
        const tx = await this.transaction(['accounts', 'people', 'meta'], 'readwrite'),
          completion = done(tx!);
        acc = await this._ensureAccount(tx, owner);
        if (!acc.migration || acc.migration.state === 'done') {
          acc.migration = { state: 'running', cursor: '' };
        } else {
          acc.migration = { ...acc.migration, state: 'running' };
        }
        if (v1Id?.nativeImportComplete) {
          acc.nativeImportComplete = true;
          acc.nativeReconciledAt = v1Id.nativeReconciledAt || acc.nativeReconciledAt || Date.now();
        }
        let deltaBytes = 0;
        for (const raw of Object.values(v1Id?.people || {})) {
          const p = identity(raw);
          if (!p) continue;
          const prev = await this._getPerson(tx, acc.a, p.id);
          const merged = mergeIdentity(prev, p);
          const nextRec: PersonRow = { a: acc.a, ...(merged as Identity) };
          const prevB = prev ? (prev.approxBytes ?? bytes(prev)) : 0;
          nextRec.approxBytes = bytes(nextRec);
          if (!prev || prevB !== nextRec.approxBytes) {
            deltaBytes += nextRec.approxBytes - prevB;
            this._putPerson(tx, nextRec);
          }
        }
        acc.stats = { ...acc.stats, bytes: Math.max(0, (acc.stats?.bytes || 0) + deltaBytes) };
        this._putAccount(tx, acc);
        await completion;
        cursor = acc.migration.cursor || '';
      };
      await this.queue.then(initBatch);

      // Step 2: Walk v1 rooms resumable by cursor, exploding events in <=batchEvents chunks.
      while (true) {
        const { rows, done: eof } = await this.legacy!.readRoomBatch(owner, cursor, 20);
        if (!rows.length) break;
        for (const row of rows) {
          const rawEvents = legacyEvents(row);
          for (let off = 0; off < Math.max(1, rawEvents.length); off += batchEvents) {
            const slice = rawEvents.slice(off, off + batchEvents);
            await this.ingest({ owner, roomId: row.roomId, events: slice, _internalMigration: true });
            onBatch?.({ owner, roomId: row.roomId, offset: off, count: slice.length });
          }
          // Mark legacyComplete (never a verified span!) and advance durable cursor atomically.
          await this.queue.then(async () => {
            const tx = await this.transaction(['accounts', 'rooms'], 'readwrite'),
              completion = done(tx!);
            const latestAcc = (await this._getAccount(tx, owner))!;
            if (row.coverage?.complete === true) {
              const rm = await this._getRoomById(tx, latestAcc.a, row.roomId);
              if (rm) {
                const prevComplete = rm.coverage?.complete ? 1 : 0;
                rm.legacyComplete = { at: Date.now() };
                rm.coverage = { complete: false, dateComplete: false, dates: { from: '', to: '' } };
                this._putRoom(tx, rm);
                if (prevComplete)
                  latestAcc.stats.completeRooms = Math.max(0, (latestAcc.stats.completeRooms || 0) - 1);
              }
            }
            latestAcc.migration = { state: 'running', cursor: row.roomId };
            this._putAccount(tx, latestAcc);
            await completion;
            this.dropProjection(owner);
          });
          cursor = row.roomId;
        }
        if (eof) break;
      }

      // Step 3: Differential check (20 fixed queries comparing v1 vs v2 totals and ids).
      const checks: SearchParams[] = [
        { query: '' },
        { query: '', sort: 'oldest' },
        { query: '', from: 'me' },
        { query: '', from: 'them' },
        { query: 'has:image' },
        { query: 'has:gif' },
        { query: 'has:link' },
        { query: 'has:video' },
        { query: 'has:audio' },
        { query: 'has:file' },
        { query: 'from:me' },
        { query: 'from:them' },
        { query: 'a' },
        { query: 'the' },
        { query: 'hello' },
        { query: 'test OR hello' },
        { query: '-zzz_nonexistent' },
        { query: 'a', wholeWord: true },
        { query: '', dates: { from: '2020-01-01', to: '2030-12-31' } },
        { query: '', sort: 'relevant' }
      ];
      // Temporarily query v2 directly bypassing legacy fallback.
      await this.queue.then(async () => {
        const tx = await this.transaction('accounts', 'readwrite'),
          completion = done(tx!);
        const aRec = (await this._getAccount(tx, owner))!;
        aRec.migration = { state: 'verifying', cursor };
        this._putAccount(tx, aRec);
        await completion;
      });
      this.dropProjection(owner);
      const savedLegacy = this.legacy;
      let verified = true;
      // Under the write queue: a save landing between the two sides would fail the comparison, and skip v1, for good.
      await this.enqueueWrite(async () => {
        this.legacy = null;
        try {
          for (const q of checks) {
            const [r1, r2] = await Promise.all([
              savedLegacy!.searchV1(owner, { ...q, limit: 500, offset: 0 }),
              this.search(owner, { ...q, limit: 500, offset: 0, committed: true })
            ]);
            if (!r1) continue;
            if (
              r1.total !== r2.total ||
              r1.records.length !== r2.records.length ||
              r1.records.some(
                (rec, i) => rec.id !== r2.records[i]?.id || rec.roomId !== r2.records[i]?.roomId
              )
            ) {
              verified = false;
              break;
            }
          }
        } finally {
          this.legacy = savedLegacy;
        }
      });

      if (!verified) throw Error('Differential migration check mismatch');
      await this.queue.then(async () => {
        const tx = await this.transaction('accounts', 'readwrite'),
          completion = done(tx!);
        const aRec = (await this._getAccount(tx, owner))!;
        aRec.migration = { state: 'done', cursor: '' };
        this._putAccount(tx, aRec);
        await completion;
        this.patchProjection(owner, (proj) => {
          proj.account = aRec;
        });
      });
      return { ok: true };
    } catch (error) {
      try {
        await this.queue.then(async () => {
          const tx = await this.transaction('accounts', 'readwrite'),
            completion = done(tx!);
          const aRec = await this._getAccount(tx, owner);
          if (aRec) {
            aRec.migration = {
              ...(aRec.migration || {}),
              state: 'failed',
              error: (error as Error).message
            } as Migration;
            this._putAccount(tx, aRec);
          }
          await completion;
        });
      } catch {}
      return { ok: false, error: (error as Error).message };
    }
  }
};
