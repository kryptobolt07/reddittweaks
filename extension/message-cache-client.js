/* Isolated-world client. Page event account claims are checked against native identity. */
(() => {
  if (globalThis.window?.credentialless === true) return;
  const subscribers = new Set(),
    initializations = new Map(),
    preparing = new Set(),
    imports = new Map(),
    importRequests = new Map(),
    attachments = new Map(),
    clearedAccounts = new Set(),
    captureGaps = new Set(),
    pending = [];
  const dimensionPatches = new Map();
  let dimensionTimer = null,
    dimensionsRunning = false;
  const cacheErrors = new Map(),
    cacheProgress = new Map(),
    cacheActivity = new Map();
  const MAX_BATCHES = 500,
    MAX_EVENTS = 10000,
    MAX_BYTES = 8 * 1024 * 1024;
  let contextError = null,
    healthProbe = null;
  let owner = null,
    selfIdentity = null,
    nativeSelfIdentity = null,
    readRevision = 0,
    queue = Promise.resolve(),
    draining = false,
    writeError = null,
    overflowError = null,
    chatSearchEnabled = true;
  const runtime = globalThis.chrome?.runtime,
    memory = !runtime?.sendMessage
      ? globalThis.RCSMessageStore && new RCSMessageStore.Store({ indexedDB: null })
      : null;
  const { ownerOK } = globalThis.RCSMessageShared;
  const notify = (value) => {
    if (owner && value.owner && value.owner !== owner) return;
    for (const listener of subscribers)
      try {
        listener(value);
      } catch {}
  };
  function discard(account) {
    for (let i = pending.length - 1; i >= 0; i--)
      if (!account || pending[i].batch.owner === account) pending.splice(i, 1);
    for (const [key, item] of dimensionPatches)
      if (!account || item.owner === account) {
        dimensionPatches.delete(key);
        item.resolve({ changed: false });
      }
  }
  function setEnabled(next) {
    const value = next !== false;
    if (chatSearchEnabled === value) return;
    chatSearchEnabled = value;
    if (!chatSearchEnabled) {
      clearTimeout(dimensionTimer);
      dimensionTimer = null;
      discard();
      for (const request of importRequests.values()) request.cancel?.();
      importRequests.clear();
      initializations.clear();
      preparing.clear();
      cacheProgress.clear();
      notify({ owner, statusOnly: true, chatSearchEnabled: false });
      return;
    }
    notify({ owner, statusOnly: true, chatSearchEnabled: true });
    document.dispatchEvent(new CustomEvent('rcs-message-cache-listening', { detail: 'resume' }));
  }
  function transportError(error) {
    if (contextError) return contextError;
    if (!/extension context invalidated/i.test(error?.message || '')) return error;
    contextError = Error('Extension updated. Refresh this Reddit tab to reconnect.');
    contextError.code = 'RCS_CONTEXT_INVALIDATED';
    discard();
    preparing.clear();
    for (const request of importRequests.values()) request.cancel?.();
    importRequests.clear();
    notify({ owner, contextInvalidated: true, error: contextError.message });
    return contextError;
  }
  async function context() {
    if (contextError) throw contextError;
    const value = await RCSData.request('identity-context').promise;
    if (!ownerOK(value?.owner)) throw Error('Authenticated Reddit account unavailable');
    if (owner !== value.owner) {
      if (owner) {
        discard(owner);
        preparing.delete(owner);
        initializations.delete(owner);
      }
      owner = value.owner;
      selfIdentity = null;
      nativeSelfIdentity = null;
      readRevision++;
      writeError = null;
      if (overflowError?.account !== owner) overflowError = null;
      notify({ owner, accountChanged: true });
    }
    const person = value.selfIdentity;
    nativeSelfIdentity =
      person?.id === owner
        ? {
            id: owner,
            name: 'You',
            self: true,
            avatar:
              typeof person.avatar === 'string' && /^https:\/\//i.test(person.avatar) ? person.avatar : ''
          }
        : null;
    if (nativeSelfIdentity)
      selfIdentity = {
        ...selfIdentity,
        ...nativeSelfIdentity,
        avatar: nativeSelfIdentity.avatar || selfIdentity?.avatar || ''
      };
    return owner;
  }
  function workerResponsive() {
    if (!healthProbe) {
      let timer;
      healthProbe = (async () => {
        try {
          return await Promise.race([
            runtime.sendMessage({ scope: 'rcs-cache-health' }).then((value) => value?.ok === true),
            new Promise((resolve) => (timer = setTimeout(() => resolve(false), 1000)))
          ]);
        } catch (error) {
          const failure = transportError(error);
          if (failure?.code === 'RCS_CONTEXT_INVALIDATED') throw failure;
          return false;
        } finally {
          clearTimeout(timer);
        }
      })().finally(() => {
        healthProbe = null;
      });
    }
    return healthProbe;
  }
  function receiveRoom(port, { owner, roomId }, onRecords) {
    return new Promise((resolve, reject) => {
      const records = [];
      port.onDisconnect.addListener(() =>
        reject(Error(runtime.lastError?.message || 'Saved room connection closed. Please retry.'))
      );
      port.onMessage.addListener((packet) => {
        if (packet.records) {
          if (onRecords) {
            try {
              onRecords(packet.records);
            } catch (error) {
              reject(error);
            }
          } else for (const record of packet.records) records.push(record);
          return;
        }
        if (!packet.ok) {
          reject(Error(packet.error || 'Unable to access saved messages'));
          return;
        }
        // The legacy reader already delivers the exact result order. The
        // current database streams primary key batches from one snapshot.
        if (!packet.result.migrating)
          records.sort(
            (a, b) =>
              (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0) || a.id.localeCompare(b.id)
          );
        resolve({ ok: true, ...packet.result, records });
      });
      port.postMessage({ owner, roomId });
    });
  }
  async function call(action, parameters = {}, signal, onRecords) {
    if (contextError) throw contextError;
    if (signal?.aborted) throw signal.reason;
    if (runtime?.sendMessage) {
      let timer, port, onAbort;
      const reading = [
        'search',
        'search-count',
        'room',
        'message-bodies',
        'stats',
        'summaries',
        'coverage',
        'backfill-lease'
      ].includes(action);
      try {
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                Object.assign(
                  Error(
                    reading
                      ? 'Reading saved messages took too long. Saved data is kept; try Refresh.'
                      : 'Saving messages took too long. Saved data is kept; try Refresh.'
                  ),
                  { code: reading ? 'RCS_READ_TIMEOUT' : 'RCS_WRITE_TIMEOUT' }
                )
              ),
            reading ? 15000 : 30000
          );
        });
        const interrupted =
          signal &&
          new Promise((_, reject) => {
            onAbort = () => reject(signal.reason);
            signal.addEventListener('abort', onAbort, { once: true });
          });
        const reply =
          action === 'room' && runtime.connect
            ? ((port = runtime.connect({ name: 'rcs-room-snapshot' })),
              receiveRoom(port, parameters, onRecords))
            : runtime.sendMessage({ scope: 'rcs-messages', ...parameters, action });
        const value = await Promise.race(interrupted ? [reply, timeout, interrupted] : [reply, timeout]);
        if (!value?.ok) throw Error(value?.error || 'Unable to access saved messages');
        return value;
      } catch (error) {
        if (error?.code === 'RCS_READ_TIMEOUT' && !(await workerResponsive()))
          throw Error(
            'Reddit Tweaks’ background worker is not responding. Reload Reddit Tweaks, then refresh this Reddit tab. Saved data is kept.'
          );
        throw transportError(error);
      } finally {
        clearTimeout(timer);
        if (onAbort) signal.removeEventListener('abort', onAbort);
        try {
          port?.disconnect();
        } catch {}
      }
    }
    if (action === 'ingest') return memory.ingest(parameters);
    if (action === 'image-dimensions') return memory.rememberDimensions(parameters);
    if (action === 'summaries') return memory.summaries(parameters.owner, { committed: true });
    if (action === 'stats') return memory.stats(parameters.owner, { committed: true });
    if (action === 'coverage') return memory.coverage(parameters.owner, parameters.roomIds);
    if (action === 'mark-inaccessible')
      return memory.markInaccessible(parameters.owner, parameters.roomId, parameters.status);
    if (action === 'update-heads') return memory.updateHeads(parameters.owner, parameters.heads);
    if (action === 'backfill-lease')
      return {
        token: parameters.op === 'acquire' ? 'memory-lease' : undefined,
        renewed: parameters.op === 'renew',
        released: parameters.op === 'release'
      };
    if (action === 'mark-native-import-complete')
      return { nativeImportComplete: await memory.importState(parameters.owner, true) };
    if (action === 'search') return memory.search(parameters.owner, { ...parameters, committed: true });
    if (action === 'search-count')
      return memory.searchCount(parameters.owner, { ...parameters, committed: true });
    if (action === 'room')
      return memory.room(parameters.owner, parameters.roomId, undefined, {
        committed: true,
        send: onRecords
      });
    if (action === 'message-bodies') return memory.messageBodies(parameters.owner, parameters.ids);
  }
  async function drain() {
    while (pending.length) {
      if (!chatSearchEnabled) {
        discard();
        return;
      }
      const item = pending[0],
        active = await context();
      if (!chatSearchEnabled) {
        discard();
        return;
      }
      if (!pending.includes(item)) continue;
      if (item.batch.owner !== active) {
        pending.splice(pending.indexOf(item), 1);
        continue;
      }
      let result;
      item.inFlight = true;
      try {
        result = await call('ingest', item.batch);
      } finally {
        item.inFlight = false;
      }
      const index = pending.indexOf(item);
      if (index >= 0) pending.splice(index, 1);
      writeError = null;
      cacheActivity.get(active)?.();
      if (result.changed !== false || result.coverageChanged)
        notify({
          owner: active,
          changed: true,
          roomIds: result.roomIds,
          ...(result.coverageChanged ? { coverageChanged: true } : {})
        });
    }
  }
  function schedule() {
    if (!chatSearchEnabled) return Promise.resolve();
    if (contextError) return Promise.reject(contextError);
    if (draining) return queue;
    draining = true;
    notify({ owner, statusOnly: true, savingPending: pending.length > 0 });
    queue = queue
      .then(drain)
      .catch((error) => {
        writeError = error;
        notify({ owner, error: error.message });
      })
      .finally(() => {
        draining = false;
        notify({ owner, statusOnly: true, savingPending: pending.length > 0 });
      });
    return queue;
  }
  function enqueue(batch, detailBytes) {
    if (!chatSearchEnabled) return Promise.resolve();
    if (contextError) return Promise.reject(contextError);
    const events = Array.isArray(batch.events) ? batch.events : [],
      identities = Array.isArray(batch.identities) ? batch.identities.slice(0, 1000) : [],
      additions = [];
    const singleChunk = events.length <= 500;
    for (let offset = 0; offset < Math.max(1, events.length); offset += 500) {
      const isLast = offset + 500 >= events.length;
      const slice = singleChunk ? events : events.slice(offset, offset + 500);
      const normalized = slice.every((event) => event.room_id)
        ? slice
        : slice.map((event) => (event.room_id ? event : { ...event, room_id: batch.roomId }));
      const chunk = {
        owner: batch.owner,
        roomId: batch.roomId,
        events: normalized,
        identities,
        coverage: isLast ? batch.coverage : undefined,
        ...(isLast && batch.span ? { span: batch.span } : {}),
        ...(batch.source ? { source: batch.source } : {})
      };
      additions.push({
        batch: chunk,
        bytes: singleChunk && Number.isFinite(detailBytes) ? detailBytes : JSON.stringify(chunk).length * 2
      });
    }
    let pendingEvents = 0,
      pendingBytes = 0,
      addedEvents = 0,
      addedBytes = 0;
    for (const item of pending) {
      pendingEvents += item.batch.events.length;
      pendingBytes += item.bytes;
    }
    for (const item of additions) {
      addedEvents += item.batch.events.length;
      addedBytes += item.bytes;
    }
    if (
      pending.length + additions.length > MAX_BATCHES ||
      pendingEvents + addedEvents > MAX_EVENTS ||
      pendingBytes + addedBytes > MAX_BYTES
    ) {
      overflowError = Error(
        writeError
          ? `Saved message storage failed: ${writeError.message}. Waiting to recover captured messages.`
          : 'Saved message buffer is full. Recovering captured messages…'
      );
      overflowError.account = batch.owner;
      overflowError.id = crypto.randomUUID();
      captureGaps.add(batch.owner);
      notify({ owner: batch.owner, error: overflowError.message });
      document.dispatchEvent(
        new CustomEvent('rcs-message-cache-rejected', {
          detail: JSON.stringify({
            owner: batch.owner,
            id: overflowError.id,
            roomId: batch.roomId,
            events: events.map((event) => ({
              roomId: event.room_id || batch.roomId,
              id: event.event_id,
              sender: event.sender
            })),
            identities: identities.map((person) => person.id)
          })
        })
      );
      schedule();
      return Promise.reject(overflowError);
    }
    for (const item of additions) {
      const tail = pending.at(-1),
        a = tail?.batch,
        b = item.batch;
      // Coalesce native one-event bursts before transport, never mutate a batch
      // already handed to the worker or merge away a coverage or span boundary.
      if (
        tail &&
        !tail.inFlight &&
        a.owner === b.owner &&
        !a.coverage &&
        !b.coverage &&
        !a.span &&
        !b.span &&
        a.events.length + b.events.length <= 200 &&
        a.identities.length + b.identities.length <= 1000 &&
        tail.bytes + item.bytes <= 512 * 1024
      ) {
        a.events.push(...b.events);
        a.identities.push(...b.identities);
        a.roomId = undefined;
        tail.bytes += item.bytes;
      } else pending.push(item);
    }
    return schedule();
  }
  document.addEventListener('rcs-message-cache-batch', (event) => {
    if (!chatSearchEnabled) return;
    let batch;
    try {
      batch = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (batch && ownerOK(batch.owner))
      enqueue(batch, typeof event.detail === 'string' ? event.detail.length * 2 : undefined).catch(() => {});
  });
  runtime?.onMessage?.addListener((message, sender) => {
    if (
      message?.scope === 'rt-posts' &&
      message.action === 'settings-changed' &&
      (!sender?.id || !runtime?.id || sender.id === runtime.id)
    ) {
      setEnabled(message.settings?.chatSearch !== false);
      return;
    }
    if (message?.scope !== 'rcs-messages-changed') return;
    const affectsActive = !message.owner || message.owner === owner;
    if (message.cleared) {
      const accounts = message.owner
        ? [message.owner]
        : new Set([
            owner,
            ...initializations.keys(),
            ...imports.keys(),
            ...importRequests.keys(),
            ...clearedAccounts,
            ...pending.map((item) => item.batch.owner)
          ]);
      discard(message.owner);
      for (const account of accounts)
        if (account) {
          initializations.delete(account);
          preparing.delete(account);
          cacheErrors.delete(account);
          cacheProgress.delete(account);
          captureGaps.delete(account);
          clearedAccounts.add(account);
          importRequests.get(account)?.cancel?.();
          imports.set(account, { available: false, cleared: true });
        }
      if (affectsActive) {
        selfIdentity = null;
        nativeSelfIdentity = null;
        readRevision++;
        writeError = null;
        overflowError = null;
        document.dispatchEvent(
          new CustomEvent('rcs-message-cache-reset', {
            detail: JSON.stringify({ owner: message.owner || owner })
          })
        );
      }
    }
    if (affectsActive)
      notify({
        owner,
        changed: true,
        cleared: message.cleared,
        roomIds: message.roomIds,
        ...(message.coverageChanged ? { coverageChanged: true } : {})
      });
  });
  // Narrow page-world bridge for coverage reads, head updates, inaccessible flags, and backfill lease coordination.
  document.addEventListener('rcs-store-control-request', async (event) => {
    let value;
    try {
      value = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (!ownerOK(value?.owner) || typeof value.id !== 'string' || !value.id || value.id.length > 100) return;
    if (
      !['coverage', 'mark-inaccessible', 'update-heads', 'backfill-lease', 'search-count'].includes(
        value.action
      )
    )
      return;
    let reply;
    try {
      if (!chatSearchEnabled) throw Error('Chat search is turned off.');
      if ((await context()) !== value.owner) throw Error('Reddit account changed. Please retry.');
      const res = await call(value.action, value);
      reply = { ok: true, ...res };
    } catch (error) {
      reply = { ok: false, error: error.message };
    }
    document.dispatchEvent(
      new CustomEvent('rcs-store-control-response', {
        detail: JSON.stringify({ ...reply, owner: value.owner, id: value.id })
      })
    );
  });
  async function flush({ barrier = false } = {}) {
    if (contextError) throw contextError;
    await queue;
    if (pending.length) await schedule();
    if (writeError) throw writeError;
    if (overflowError && (!owner || overflowError.account === owner) && !barrier) throw overflowError;
  }
  document.addEventListener('rcs-message-cache-flush', async (event) => {
    let value;
    try {
      value = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (!ownerOK(value?.owner) || typeof value.id !== 'string' || !value.id || value.id.length > 100) return;
    let reply;
    try {
      if ((await context()) !== value.owner) throw Error('Reddit account changed. Please retry.');
      await flush({ barrier: true });
      if ((await context()) !== value.owner) throw Error('Reddit account changed. Please retry.');
      reply = { ok: true };
    } catch (error) {
      reply = { ok: false, error: error.message };
    }
    document.dispatchEvent(
      new CustomEvent('rcs-message-cache-flushed', {
        detail: JSON.stringify({ ...reply, owner: value.owner, id: value.id })
      })
    );
  });
  document.addEventListener('rcs-message-cache-recovered', (event) => {
    let value;
    try {
      value = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (!overflowError || value?.owner !== overflowError.account || value.id !== overflowError.id) return;
    if (value.complete === true) captureGaps.delete(value.owner);
    overflowError = null;
    notify({ owner: value.owner, changed: true });
  });
  async function ensureReady(active) {
    if (!initializations.has(active)) {
      preparing.add(active);
      cacheErrors.delete(active);
      cacheProgress.delete(active);
      let timer,
        expired = false;
      const current = () =>
        !expired && initializations.get(active) === task && owner === active && !clearedAccounts.has(active);
      let rejectStalled;
      const stalled = new Promise((_, reject) => {
        rejectStalled = reject;
      });
      const touch = () => {
        if (expired) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          expired = true;
          const error = Error(
            'Reddit’s local cache check stopped responding. Saved messages remain available; try Refresh.'
          );
          rejectStalled(error);
          if (initializations.get(active) === task) importRequests.get(active)?.cancel?.();
        }, 45000);
      };
      touch();
      const work = (async () => {
        await flush();
        // Completion records a successful past read, not future freshness.
        // Reconcile local cached events once for each new page attachment.
        if (!memory && current()) {
          if (!imports.has(active)) {
            let request;
            try {
              request = RCSData.request(
                'cache-native-history',
                { owner: active, awaitCache: true },
                (progress) => {
                  if (!current()) return;
                  touch();
                  const value = {
                    loaded: Number(progress.loaded) || 0,
                    scanned: Number(progress.scanned) || 0
                  };
                  cacheProgress.set(active, value);
                  notify({ owner: active, statusOnly: true, importing: true, cacheProgress: value });
                }
              );
              importRequests.set(active, request);
              const result = await request.promise;
              if (current()) {
                imports.set(active, result);
                if (result.available === false)
                  cacheErrors.set(
                    active,
                    result.retryable
                      ? 'Reddit’s local cache is not ready. Saved messages remain available.'
                      : 'Some of Reddit’s local cache could not be checked. Saved messages remain available.'
                  );
              }
            } catch (error) {
              if (current()) {
                imports.set(active, { available: false });
                cacheErrors.set(active, error.message);
              }
            } finally {
              if (importRequests.get(active) === request) importRequests.delete(active);
            }
          }
          await flush();
          if (
            current() &&
            !captureGaps.has(active) &&
            imports.get(active)?.available === true &&
            !imports.get(active).held
          ) {
            if ((await context()) !== active) throw Error('Reddit account changed. Please retry.');
            if (current()) await call('mark-native-import-complete', { owner: active });
          }
        }
        return { owner: active };
      })();
      const task = Promise.race([work, stalled]).finally(() => {
        clearTimeout(timer);
        if (cacheActivity.get(active) === touch) cacheActivity.delete(active);
      });
      initializations.set(active, task);
      cacheActivity.set(active, touch);
      notify({ owner: active, statusOnly: true, importing: true, cacheError: '' });
      task.then(
        () => {
          if (initializations.get(active) === task) {
            preparing.delete(active);
            notify({
              owner: active,
              changed: true,
              importing: false,
              cacheProgress: null,
              cacheError: cacheErrors.get(active) || ''
            });
          }
        },
        (error) => {
          if (initializations.get(active) === task) {
            preparing.delete(active);
            cacheErrors.set(active, error.message);
            notify({
              owner: active,
              statusOnly: true,
              importing: false,
              cacheProgress: null,
              cacheError: error.message
            });
          }
        }
      );
    }
    return initializations.get(active);
  }
  document.addEventListener('rcs-message-cache-connected', async (event) => {
    if (!chatSearchEnabled) return;
    document.dispatchEvent(new CustomEvent('rcs-message-cache-listening'));
    let value;
    try {
      value = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (!ownerOK(value?.owner) || typeof value.attachment !== 'string' || value.attachment.length > 100)
      return;
    try {
      const active = await context();
      if (!chatSearchEnabled || active !== value.owner || clearedAccounts.has(active)) return;
      const previous = attachments.get(active);
      attachments.set(active, value.attachment);
      if (previous && previous !== value.attachment) {
        importRequests.get(active)?.cancel?.();
        initializations.delete(active);
        preparing.delete(active);
        imports.delete(active);
      }
      await ensureReady(active);
      // A client can expose its account before its database opens. Retry once
      // on the native ready transition, not on every sync heartbeat.
      if (
        owner === active &&
        value.sourceReady &&
        !clearedAccounts.has(active) &&
        imports.get(active)?.retryable
      ) {
        initializations.delete(active);
        imports.delete(active);
        await ensureReady(active);
      }
    } catch (error) {
      notify({ owner: value.owner, error: error.message });
    }
  });
  async function read(action, parameters = {}, waitForImport = false) {
    const { signal, retryWrites, onRecords, ...options } = parameters;
    if (signal?.aborted) throw signal.reason;
    const active = await context(),
      revision = readRevision;
    if (retryWrites && pending.length && !draining) schedule();
    if ((retryWrites || waitForImport) && cacheErrors.has(active)) {
      importRequests.get(active)?.cancel?.();
      initializations.delete(active);
      if (retryWrites || imports.get(active)?.available !== true) imports.delete(active);
      cacheErrors.delete(active);
      cacheProgress.delete(active);
    }
    const initialization = waitForImport || (!writeError && !overflowError) ? ensureReady(active) : null;
    // Interactive reads never drain captures. Only ready()/flush() and native
    // producer acknowledgements establish that pending messages are saved.
    if (waitForImport) {
      await initialization;
      await flush();
    } else initialization?.catch(() => {});
    const result = await call(action, { ...options, owner: active }, signal, onRecords);
    if ((await context()) !== active) throw Error('Reddit account changed. Please retry.');
    if (revision !== readRevision) throw Error('Saved messages changed. Please retry.');
    if (result.selfIdentity?.id === active)
      selfIdentity = {
        ...result.selfIdentity,
        ...nativeSelfIdentity,
        avatar: nativeSelfIdentity?.avatar || result.selfIdentity.avatar || selfIdentity?.avatar || ''
      };
    return {
      ...result,
      importing: preparing.has(active),
      cacheProgress: preparing.has(active) ? cacheProgress.get(active) : null,
      cacheError: cacheErrors.get(active) || '',
      savingPending: pending.length > 0,
      savingError: writeError?.message || '',
      captureIncomplete: captureGaps.has(active)
    };
  }
  async function saveDimensionPatches() {
    dimensionTimer = null;
    if (dimensionsRunning || !dimensionPatches.size) return;
    dimensionsRunning = true;
    const items = [...dimensionPatches.values()];
    dimensionPatches.clear();
    try {
      const active = await context(),
        valid = items.filter(
          (item) => item.owner === active && item.revision === readRevision && !clearedAccounts.has(active)
        );
      const result = valid.length
        ? await call('image-dimensions', {
            owner: active,
            records: valid.map(({ roomId, eventId, preview, width, height }) => ({
              roomId,
              eventId,
              preview,
              width,
              height
            }))
          })
        : { changed: false };
      for (const item of items) item.resolve(valid.includes(item) ? result : { changed: false });
    } catch {
      for (const item of items) item.resolve({ changed: false });
    } finally {
      dimensionsRunning = false;
      if (dimensionPatches.size) dimensionTimer = setTimeout(saveDimensionPatches, 100);
    }
  }
  function rememberImageDimensions(patch) {
    if (!chatSearchEnabled || !ownerOK(patch?.owner)) return Promise.resolve({ changed: false });
    return new Promise((resolve) => {
      const key = JSON.stringify([patch.owner, patch.roomId, patch.eventId]),
        old = dimensionPatches.get(key);
      old?.resolve({ changed: false });
      dimensionPatches.delete(key);
      if (dimensionPatches.size >= 100) {
        const first = dimensionPatches.keys().next().value;
        dimensionPatches.get(first).resolve({ changed: false });
        dimensionPatches.delete(first);
      }
      dimensionPatches.set(key, { ...patch, revision: readRevision, resolve });
      if (!dimensionTimer && !dimensionsRunning) dimensionTimer = setTimeout(saveDimensionPatches, 100);
    });
  }
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) {
      clearTimeout(dimensionTimer);
      for (const item of dimensionPatches.values()) item.resolve({ changed: false });
      dimensionPatches.clear();
    }
  });
  globalThis.RCSMessages = Object.freeze({
    getSelfIdentity: () => (selfIdentity?.id === owner ? { ...selfIdentity } : null),
    ready: () => read('stats', {}, true),
    search: (parameters) => read('search', parameters),
    room: (roomId, { signal, onRecords } = {}) => read('room', { roomId, signal, onRecords }),
    messageBodies: (ids, { signal } = {}) => read('message-bodies', { ids, signal }),
    stats: () => read('stats'),
    summaries: () => read('summaries'),
    coverage: (roomIds) => read('coverage', { ...(roomIds ? { roomIds } : {}) }),
    markInaccessible: (roomId, status) => read('mark-inaccessible', { roomId, status }),
    updateHeads: (heads) => read('update-heads', { heads }),
    backfillLease: (op, token) => read('backfill-lease', { op, ...(token ? { token } : {}) }),
    rememberImageDimensions,
    flush,
    setEnabled,
    isEnabled: () => chatSearchEnabled,
    subscribe(listener) {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    }
  });
  if (runtime?.id && runtime.sendMessage) {
    (
      globalThis.RCSChatStartup?.getSettings?.() ||
      Promise.resolve().then(() => runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }))
    ).then(
      (response) => {
        if (response?.ok && response.settings?.chatSearch === false) setEnabled(false);
      },
      () => {}
    );
  }
  document.dispatchEvent(new CustomEvent('rcs-message-cache-listening'));
})();
