/* Viewed-posts History beyond Reddit's 20 (docs/viewed-history-spec.md). Worker-side IndexedDB, one record per account
   ID and post, newest view wins. Only what a History row needs is kept: identity, title, community, author, link, dates
   and the facts shown on the row. Nothing leaves the device. */
(() => {
  'use strict';
  if (globalThis.RTViewedStore) return;
  const DB = 'rt-viewed-history',
    STORE = 'views',
    INDEX = 'owner_time',
    RECENT = 'recent_nsfw';
  const ownerOK = (value: string | null | undefined) => /^t2_[a-z0-9]{1,13}$/i.test(value || ''),
    nameOK = (value: string | null | undefined) => /^[\w-]{1,20}$/.test(value || '');
  function clean(raw: RTViewedRaw | null | undefined): RTViewedPost | null {
    const fullname = String(raw?.fullname || '').toLowerCase(),
      id = fullname.slice(3);
    if (
      !/^t3_[a-z0-9]{1,10}$/.test(fullname) ||
      String(raw!.id || '').toLowerCase() !== id ||
      !Number.isFinite(raw!.created) ||
      raw!.created! <= 0
    )
      return null;
    let url: URL;
    try {
      url = new URL(raw!.permalink!, 'https://www.reddit.com');
    } catch {
      return null;
    }
    if (
      url.origin !== 'https://www.reddit.com' ||
      !new RegExp('^/(?:r|user)/[\\w-]+/comments/' + id + '(?:/|$)', 'i').test(url.pathname)
    )
      return null;
    const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : ''),
      num = (value: unknown) =>
        typeof value === 'number' && Number.isFinite(value)
          ? Math.max(-1e9, Math.min(1e9, Math.floor(value)))
          : undefined;
    const thumbnail = globalThis.RTPostModel?.mediaUrl?.(raw!.thumbnail),
      out: RTViewedPost = {
        fullname,
        id,
        title: text(raw!.title, 300),
        subreddit: /^[\w]{1,21}$/.test(raw!.subreddit || '') ? raw!.subreddit! : '',
        author: nameOK(raw!.author) ? raw!.author! : '',
        permalink: url.pathname,
        created: Math.floor(raw!.created!),
        postType: /^[a-z]{1,16}$/.test(raw!.postType || '') ? raw!.postType! : '',
        over18: raw!.over18 === true,
        spoiler: raw!.spoiler === true
      };
    const score = num(raw!.score),
      comments = num(raw!.comments);
    if (score !== undefined) out.score = score;
    if (comments !== undefined) out.comments = Math.max(0, comments);
    if (thumbnail && thumbnail.length <= 2048) out.thumbnail = thumbnail;
    return out;
  }
  function create({
    indexedDB = globalThis.indexedDB,
    now = () => Date.now()
  }: RTViewedStoreOptions = {}): Readonly<RTViewedStoreApi> {
    let opening: Promise<IDBDatabase> | null = null;
    const open = () => {
      if (opening) return opening;
      opening = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DB, 2);
        let blocked = false;
        request.onupgradeneeded = (event) => {
          const store =
            event.oldVersion === 0
              ? request.result.createObjectStore(STORE, { keyPath: ['owner', 'fullname'] })
              : request.transaction!.objectStore(STORE);
          if (event.oldVersion === 0) store.createIndex(INDEX, ['owner', 'viewedAt']);
          store.createIndex(RECENT, ['recentNsfwOwner', 'viewedAt']);
          if (event.oldVersion === 1) {
            const cursor = store.openCursor();
            cursor.onsuccess = () => {
              const row = cursor.result;
              if (!row) return;
              const value = row.value;
              if (value.over18 && !value.seeded) row.update({ ...value, recentNsfwOwner: value.owner });
              row.continue();
            };
          }
        };
        request.onsuccess = () => {
          const db = request.result;
          if (blocked) {
            db.close();
            return;
          }
          db.onversionchange = () => {
            db.close();
            opening = null;
          };
          resolve(db);
        };
        request.onerror = () => {
          if (!blocked) opening = null;
          reject(request.error);
        };
        request.onblocked = () => {
          blocked = true;
          opening = null;
          reject(Error('Viewed history is open in another extension context.'));
        };
      });
      return opening;
    };
    const done = (tx: IDBTransaction) =>
      new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    const range = (owner: string, after = -Infinity) =>
      globalThis.IDBKeyRange.bound([owner, after], [owner, Infinity], after !== -Infinity);
    // Walks one account's views newest first; visit returns false to stop.
    const walk = (
      index: IDBIndex,
      owner: string,
      visit: (cursor: IDBCursorWithValue) => boolean | void,
      after?: number
    ) =>
      new Promise<void>((resolve, reject) => {
        const request = index.openCursor(range(owner, after), 'prev');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor || visit(cursor) === false) resolve();
          else cursor.continue();
        };
      });
    function trimOwner(store: IDBObjectStore, owner: string, limit: number) {
      if (!(limit > 0)) return;
      return new Promise<void>((resolve, reject) => {
        const request = store.index(INDEX).openKeyCursor(range(owner), 'prev');
        let retained = false;
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return resolve();
          if (!retained) {
            retained = true;
            cursor.advance(limit);
            return;
          }
          store.delete(cursor.primaryKey);
          cursor.continue();
        };
      });
    }
    async function record({
      owner,
      item,
      limit
    }: {
      owner: string;
      item: RTViewedRaw | undefined;
      limit: number;
    }) {
      const value = clean(item);
      if (!value || !ownerOK(owner)) return false;
      owner = owner.toLowerCase();
      const db = await open(),
        tx = db.transaction(STORE, 'readwrite'),
        store = tx.objectStore(STORE),
        finished = done(tx);
      store.put({ ...value, owner, viewedAt: now(), ...(value.over18 ? { recentNsfwOwner: owner } : {}) });
      await Promise.all([finished, trimOwner(store, owner, limit)]);
      return true;
    }
    async function seed({ owner, items, limit }: { owner: string; items: RTViewedRaw[]; limit: number }) {
      if (!ownerOK(owner) || !Array.isArray(items) || items.length > 100) return 0;
      owner = owner.toLowerCase();
      const values = items.map(clean).filter(Boolean) as RTViewedPost[],
        db = await open(),
        tx = db.transaction(STORE, 'readwrite'),
        finished = done(tx),
        store = tx.objectStore(STORE);
      const oldest = new Promise<number | undefined>((resolve, reject) => {
        const r = store.index(INDEX).openCursor(range(owner), 'next');
        r.onsuccess = () => resolve(r.result?.value?.viewedAt);
        r.onerror = () => reject(r.error);
      });
      const existing = values.map(
        (value) =>
          new Promise<RTViewedRow | undefined>((resolve, reject) => {
            const r = store.get([owner, value.fullname]);
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
          })
      );
      const [first, found] = await Promise.all([oldest, Promise.all(existing)]),
        base = Math.min(now(), first ?? now());
      let added = 0;
      const seen = new Set();
      for (let i = 0; i < values.length; i++) {
        const value = values[i];
        if (found[i] || seen.has(value.fullname)) continue;
        seen.add(value.fullname);
        store.put({ ...value, owner, seeded: true, viewedAt: base - i - 1 });
        added++;
      }
      await Promise.all([finished, trimOwner(store, owner, limit)]);
      return added;
    }
    async function load({ owner, limit }: { owner: string; limit: number }) {
      if (!ownerOK(owner)) return [];
      owner = owner.toLowerCase();
      const db = await open(),
        tx = db.transaction(STORE, 'readonly'),
        items: RTViewedItem[] = [];
      await walk(tx.objectStore(STORE).index(INDEX), owner, (cursor) => {
        const { owner: _o, recentNsfwOwner: _n, ...value } = cursor.value;
        items.push(value);
        return !(limit > 0 && items.length >= limit);
      });
      return items;
    }
    async function loadPage({
      owner,
      before = null,
      nativeIds = [],
      limit,
      match = () => true,
      listed = () => true
    }: {
      owner: string;
      before?: RTViewedCursor | null;
      nativeIds?: string[];
      limit: number;
      match?: (row: RTViewedRow) => boolean;
      listed?: (row: RTViewedRow) => boolean;
    }): Promise<RTViewedPage> {
      if (!ownerOK(owner)) return { items: [], opened: {}, next: null };
      if (
        before &&
        (!Number.isFinite(before.at) ||
          !/^t3_[a-z0-9]{1,10}$/.test(before.fullname) ||
          !Number.isInteger(before.scanned) ||
          before.scanned < 0)
      )
        throw Error('Invalid History page.');
      owner = owner.toLowerCase();
      const db = await open(),
        tx = db.transaction(STORE, 'readonly'),
        views = tx.objectStore(STORE),
        items: RTViewedItem[] = [],
        opened: Record<string, number> = {},
        native = new Set(nativeIds),
        size = 25;
      const times: Promise<void>[] = before
        ? []
        : nativeIds.map(
            (id) =>
              new Promise<void>((resolve, reject) => {
                const request = views.get([owner, id]);
                request.onerror = () => reject(request.error);
                request.onsuccess = () => {
                  const row = request.result;
                  if (row && !row.seeded) opened[id] = row.viewedAt;
                  resolve();
                };
              })
          );
      const next = await new Promise<RTViewedCursor | null>((resolve, reject) => {
        const bounds = before
          ? globalThis.IDBKeyRange.bound([owner, -Infinity], [owner, before.at])
          : range(owner);
        const request = views.index(INDEX).openCursor(bounds, 'prev');
        let scanned = before?.scanned || 0,
          last: RTViewedCursor | null = null;
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor || (limit > 0 && scanned >= limit)) {
            resolve(null);
            return;
          }
          const row = cursor.value;
          if (
            (before && row.viewedAt === before.at && row.fullname >= before.fullname) ||
            native.has(row.fullname) ||
            !listed(row)
          ) {
            cursor.continue();
            return;
          }
          if (match(row)) {
            if (items.length === size) {
              resolve(last);
              return;
            }
            const { owner: _owner, recentNsfwOwner: _nsfw, ...value } = row;
            items.push(value);
            last = { at: row.viewedAt, fullname: row.fullname, scanned: scanned + 1 };
          }
          scanned++;
          cursor.continue();
        };
      });
      await Promise.all(times);
      return { items, next, opened };
    }
    // The newest NSFW views, and when the given posts were last opened (a seeded row carries no real time).
    async function recent({
      owner,
      ids = [],
      count = 5,
      after = 0
    }: {
      owner: string;
      ids?: string[];
      count?: number;
      after?: number;
    }) {
      if (!ownerOK(owner)) return { items: [], opened: {} };
      owner = owner.toLowerCase();
      const db = await open(),
        tx = db.transaction(STORE, 'readonly'),
        views = tx.objectStore(STORE),
        items: RTViewedItem[] = [],
        opened: Record<string, number> = {};
      const times = ids.map(
        (id) =>
          new Promise<void>((resolve, reject) => {
            const r = views.get([owner, id]);
            r.onerror = () => reject(r.error);
            r.onsuccess = () => {
              if (r.result && !r.result.seeded) opened[id] = r.result.viewedAt;
              resolve();
            };
          })
      );
      await Promise.all([
        ...times,
        walk(
          views.index(RECENT),
          owner,
          (cursor) => {
            const { owner: _o, recentNsfwOwner: _n, ...value } = cursor.value;
            items.push(value);
            return items.length < count;
          },
          after
        )
      ]);
      return { items, opened };
    }
    async function trimAll(limit: number) {
      if (!(limit > 0)) return;
      const db = await open(),
        tx = db.transaction(STORE, 'readwrite'),
        store = tx.objectStore(STORE),
        finished = done(tx);
      let owner: string | undefined,
        seen = 0;
      const trim = new Promise<void>((resolve, reject) => {
        const request = store.index(INDEX).openKeyCursor(null, 'prev');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return resolve();
          const [current] = cursor.key as string[];
          if (current !== owner) {
            owner = current;
            seen = 0;
          }
          if (++seen > limit) store.delete(cursor.primaryKey);
          cursor.continue();
        };
      });
      await Promise.all([finished, trim]);
    }
    // Removes one account's views, or everyone's; `over18` limits it to NSFW views (true) or to all others (false).
    async function clear({ owner, over18 }: { owner?: string; over18?: boolean } = {}) {
      const db = await open(),
        tx = db.transaction(STORE, 'readwrite'),
        store = tx.objectStore(STORE),
        finished = done(tx);
      if (!owner && over18 === undefined) store.clear();
      else {
        if (owner && !ownerOK(owner)) throw Error('Invalid account.');
        const source = owner ? store.index(INDEX).openCursor(range(owner.toLowerCase())) : store.openCursor();
        source.onsuccess = () => {
          const cursor = source.result;
          if (!cursor) return;
          if (over18 === undefined || (cursor.value.over18 === true) === over18) cursor.delete();
          cursor.continue();
        };
      }
      await finished;
    }
    // How many views each account has, from the index alone.
    async function counts() {
      const db = await open(),
        tx = db.transaction(STORE, 'readonly'),
        index = tx.objectStore(STORE).index(INDEX),
        owners: string[] = [];
      await new Promise<void>((resolve, reject) => {
        const request = index.openKeyCursor(null, 'nextunique');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return resolve();
          const owner = (cursor.key as string[])[0];
          owners.push(owner);
          cursor.continue([owner, []]);
        };
      });
      const found = await Promise.all(
        owners.map(
          (owner) =>
            new Promise<[string, number]>((resolve, reject) => {
              const request = index.count(range(owner));
              request.onerror = () => reject(request.error);
              request.onsuccess = () => resolve([owner, request.result]);
            })
        )
      );
      return Object.fromEntries(found);
    }
    return Object.freeze({ record, seed, load, loadPage, recent, trimAll, clear, counts });
  }
  globalThis.RTViewedStore = Object.freeze({ create, clean });
})();
