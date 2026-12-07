/* Whose chats these are (docs/account-switcher-spec.md), page world. Reddit keeps one chat cache (reddit-chat-store) per
   browser and nothing in it names its account. After an account switch its client can run over the previous account's
   rooms (measured 2026-11-30: 19 of 19). Two rules keep accounts apart:
   1. Chat starting under another account than last time empties that cache first. Reddit downloads the account's own.
   2. A room from the cache is saved only once it is known to be this account's (owns()). Until then it is held. */
interface OwnershipStart {
  owner: string;
  clearing: Promise<void> | null;
}
interface OwnershipSync {
  cache: Set<string>;
  live: boolean;
}
interface OwnershipBook {
  owner: string;
  rooms: Set<string>;
  held: Map<string, boolean>;
  denied: Set<string>;
  checkedAt: number;
  seen: WeakMap<object, number>;
  released: boolean;
}

(() => {
  'use strict';
  if (globalThis.RCSChatOwnership) return;
  const STORE = 'reddit-chat-store',
    LAST = 'rt-chat-cache-owner',
    ROOMS = 'rt-chat-rooms-v1';
  const CLEAR_MS = 3000,
    CHECK_MS = 24 * 3600000,
    MAX_ROOMS = 5000,
    RELEASE_MS = 400;
  const idOf = (userId?: string | null) =>
    /^@(t2_[a-z0-9]{1,13}):/i.exec(userId || '')?.[1].toLowerCase() || '';
  const get = (key: string) => {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  };
  const set = (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  };
  // Room ids are kept as 53-bit hashes: a thousand rooms take about 11 KB.
  function hash(text: string) {
    let a = 0xdeadbeef,
      b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }

  // ---- 1. The cache ----
  // In place: deleting the database would wait for every other tab's connection, and Reddit's own open would wait behind it.
  function emptyCache(idb: IDBFactory = globalThis.indexedDB) {
    return new Promise<boolean>((resolve) => {
      let db: IDBDatabase | null = null,
        tx: IDBTransaction | null = null,
        created = false,
        settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db?.close();
        } catch {}
        resolve(ok);
      };
      // A clear that finished later would wipe what Reddit has downloaded since.
      const timer: ReturnType<typeof setTimeout> = setTimeout(() => {
        try {
          tx?.abort();
        } catch {}
        finish(false);
      }, CLEAR_MS);
      try {
        const open = idb.open(STORE);
        // No such database: never leave an empty one behind, Reddit would find it without its tables.
        open.onupgradeneeded = (event) => {
          if (event.oldVersion === 0) {
            created = true;
            open.transaction!.abort();
          }
        };
        open.onerror = (event) => {
          event.preventDefault?.();
          finish(created);
        };
        open.onsuccess = () => {
          db = open.result;
          if (settled) {
            db.close();
            return;
          }
          const names = [...db.objectStoreNames];
          if (!names.length) {
            finish(true);
            return;
          }
          tx = db.transaction(names, 'readwrite');
          for (const name of names) tx.objectStore(name).clear();
          tx.oncomplete = () => finish(true);
          tx.onabort = () => finish(false);
        };
      } catch {
        finish(false);
      }
    });
  }
  const starts = new WeakMap<object, OwnershipStart>();
  // Called before Reddit starts chat sync: the account is known and the cache is not open yet. Null when there is nothing
  // to wait for, which is every start under the same account.
  function beforeStart(client?: RCSOwnershipClient | null) {
    const owner = idOf(client?.getUserId?.());
    if (!owner) return null;
    track(client);
    const pending = starts.get(client!);
    if (pending) return pending.owner === owner ? pending.clearing : null;
    const entry: OwnershipStart = { owner, clearing: null };
    starts.set(client!, entry);
    const last = get(LAST);
    if (!last) set(LAST, owner);
    else if (last !== owner && !client!.store?.backend?.db)
      entry.clearing = emptyCache().then((ok) => {
        if (ok) set(LAST, owner);
        entry.clearing = null;
      });
    return entry.clearing;
  }

  // ---- 2. The rooms ----
  const tracked = new WeakMap<object, OwnershipSync>();
  // Rooms Reddit loaded from the cache, as against rooms its server sent: noted when its saved sync has been read.
  function track(client?: RCSOwnershipClient | null) {
    if (!client || tracked.has(client) || typeof client.on !== 'function') return;
    const state: OwnershipSync = { cache: new Set(), live: false };
    tracked.set(client, state);
    client.on('sync', (phase, before, data) => {
      try {
        if (data?.fromCache) {
          for (const room of client.getRooms?.() || []) if (room?.roomId) state.cache.add(room.roomId);
        } else if (!state.live && (phase === 'PREPARED' || phase === 'SYNCING')) state.live = true;
      } catch {}
    });
  }
  const sentByServer = (client: RCSOwnershipClient, roomId: string) => {
    const state = tracked.get(client);
    return Boolean(state?.live && !state.cache.has(roomId) && client.getRoom?.(roomId));
  };
  // Reddit shares tokens between tabs, so a page left on the previous account can be handed the new account's. The token
  // is read here, in Reddit's own page, only to compare the account it names; it goes nowhere.
  let readToken = '',
    readOwner = '';
  function tokenOwner(client?: RCSOwnershipClient | null) {
    const token = client?.http?.opts?.accessToken;
    if (typeof token !== 'string') return '';
    if (token !== readToken) {
      readToken = token;
      readOwner = '';
      try {
        const value = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        const id = String(value.aid || value.lid || '').toLowerCase();
        if (/^t2_[a-z0-9]{1,13}$/.test(id)) readOwner = id;
      } catch {}
    }
    return readOwner;
  }
  const foreign = (client?: RCSOwnershipClient | null) => {
    const token = tokenOwner(client);
    return Boolean(token && token !== idOf(client?.getUserId?.()));
  };

  let book: OwnershipBook | null = null,
    saveTimer = 0,
    releaseTimer = 0;
  function bookOf(client?: RCSOwnershipClient | null): OwnershipBook {
    const owner = idOf(client?.getUserId?.()) || String(client?.getUserId?.() || '');
    if (book?.owner === owner) return book;
    book = {
      owner,
      rooms: new Set(),
      held: new Map(),
      denied: new Set(),
      checkedAt: 0,
      seen: new WeakMap(),
      released: false
    };
    try {
      const saved = JSON.parse(get(ROOMS) || 'null');
      if (saved?.owner === owner) {
        book.rooms = new Set(
          String(saved.rooms || '')
            .split(' ')
            .filter(Boolean)
        );
        book.denied = new Set(
          String(saved.denied || '')
            .split(' ')
            .filter(Boolean)
        );
        book.checkedAt = Number(saved.checkedAt) || 0;
      }
    } catch {}
    return book;
  }
  function saveSoon(current: OwnershipBook) {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      if (book === current)
        set(
          ROOMS,
          JSON.stringify({
            owner: current.owner,
            rooms: [...current.rooms].slice(-MAX_ROOMS).join(' '),
            denied: [...current.denied].slice(-MAX_ROOMS).join(' '),
            checkedAt: current.checkedAt
          })
        );
    }, 500);
  }
  function confirm(client: RCSOwnershipClient, roomId: unknown) {
    if (typeof roomId !== 'string' || !roomId || foreign(client)) return false;
    const current = bookOf(client),
      key = hash(roomId);
    if (!current.rooms.has(key)) {
      current.rooms.add(key);
      current.denied.delete(key);
      saveSoon(current);
    }
    if (current.held.delete(roomId) && !releaseTimer)
      releaseTimer = setTimeout(() => {
        releaseTimer = 0;
        if (book === current) document.dispatchEvent(new CustomEvent('rcs-chat-rooms-confirmed'));
      }, RELEASE_MS);
    return true;
  }
  const senderOf = (value?: RCSOwnershipEvent | null) =>
    value?.getSender?.() || value?.event?.sender || value?.sender;
  // The room itself names the account: its membership event, or a message it sent. A membership Reddit only assumes
  // (getMyMembership) says nothing.
  function namesOwner(
    client: RCSOwnershipClient,
    native: RCSOwnershipRoom | null | undefined,
    owner: string,
    current: OwnershipBook
  ) {
    if (!native) return false;
    try {
      const member = native.getMember?.(owner);
      if (member?.events?.member || (member?.membership && native.getStateEvents?.('m.room.member', owner)))
        return true;
    } catch {}
    try {
      const live = native.getLiveTimeline?.()?.getEvents?.() || [],
        before = current.seen.get(native) || 0;
      // Read again only when the room grew.
      if (live.length === before) return false;
      current.seen.set(native, live.length);
      return live.some((value) => senderOf(value) === owner);
    } catch {
      return false;
    }
  }
  function owns(client: RCSOwnershipClient, roomId: unknown, events: RCSOwnershipEvent[] = []) {
    if (typeof roomId !== 'string' || !roomId || foreign(client)) return false;
    const current = bookOf(client),
      owner = client.getUserId!()!;
    if (current.rooms.has(hash(roomId))) return true;
    if (
      sentByServer(client, roomId) ||
      events.some((value) => senderOf(value) === owner) ||
      namesOwner(client, client.getRoom?.(roomId), owner, current)
    )
      return confirm(client, roomId);
    current.held.set(roomId, true);
    return false;
  }
  const held = (client: RCSOwnershipClient) => [...bookOf(client).held.keys()];
  // Ask the server about held rooms at most once a day, unless there are new ones.
  function needsCheck(client: RCSOwnershipClient) {
    const current = bookOf(client);
    if (foreign(client) || !current.held.size) return false;
    return (
      Date.now() - current.checkedAt > CHECK_MS ||
      [...current.held.keys()].some((id) => !current.denied.has(hash(id)))
    );
  }
  function checked(client: RCSOwnershipClient) {
    const current = bookOf(client);
    current.checkedAt = Date.now();
    for (const id of current.held.keys()) current.denied.add(hash(id));
    saveSoon(current);
  }
  globalThis.RCSChatOwnership = Object.freeze({
    beforeStart,
    emptyCache,
    track,
    foreign,
    owns,
    confirm,
    held,
    needsCheck,
    checked,
    LAST,
    ROOMS,
    CLEAR_MS,
    RELEASE_MS
  });
})();
