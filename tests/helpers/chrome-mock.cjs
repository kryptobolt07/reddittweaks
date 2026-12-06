'use strict';

function createEvent() {
  const listeners = new Set();
  return {
    addListener(fn) {
      if (typeof fn === 'function') listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    hasListener(fn) {
      return listeners.has(fn);
    },
    get listeners() {
      return [...listeners];
    }
  };
}

function createStorageArea(initial = {}, { onChanged, areaName = 'local' } = {}) {
  const data = structuredClone(initial || {});

  const maybeCallback = (promise, cb) => {
    if (typeof cb === 'function') {
      promise.then((value) => cb(value));
      return undefined;
    }
    return promise;
  };

  const area = {
    data,
    get(keys, cb) {
      const promise = Promise.resolve().then(() => {
        if (keys == null) return structuredClone(data);
        if (typeof keys === 'string') {
          return Object.hasOwn(data, keys) ? { [keys]: structuredClone(data[keys]) } : {};
        }
        if (Array.isArray(keys)) {
          const out = {};
          for (const k of keys) {
            if (Object.hasOwn(data, k)) out[k] = structuredClone(data[k]);
          }
          return out;
        }
        if (typeof keys === 'object') {
          const out = {};
          for (const [k, fallback] of Object.entries(keys)) {
            out[k] = Object.hasOwn(data, k) ? structuredClone(data[k]) : structuredClone(fallback);
          }
          return out;
        }
        return {};
      });
      return maybeCallback(promise, cb);
    },
    set(items, cb) {
      const promise = Promise.resolve().then(async () => {
        const changes = {};
        for (const [k, rawValue] of Object.entries(items || {})) {
          const hadOld = Object.hasOwn(data, k);
          const oldValue = hadOld ? structuredClone(data[k]) : undefined;
          const newValue = structuredClone(rawValue);
          data[k] = newValue;
          changes[k] = hadOld
            ? { oldValue, newValue: structuredClone(newValue) }
            : { newValue: structuredClone(newValue) };
        }
        if (onChanged && Object.keys(changes).length) {
          await onChanged(changes, areaName);
        }
      });
      return maybeCallback(promise, cb);
    },
    remove(keys, cb) {
      const promise = Promise.resolve().then(async () => {
        const list = Array.isArray(keys) ? keys : [keys];
        const changes = {};
        for (const k of list) {
          if (Object.hasOwn(data, k)) {
            changes[k] = { oldValue: structuredClone(data[k]) };
            delete data[k];
          }
        }
        if (onChanged && Object.keys(changes).length) {
          await onChanged(changes, areaName);
        }
      });
      return maybeCallback(promise, cb);
    },
    clear(cb) {
      const promise = Promise.resolve().then(async () => {
        const changes = {};
        for (const k of Object.keys(data)) {
          changes[k] = { oldValue: structuredClone(data[k]) };
          delete data[k];
        }
        if (onChanged && Object.keys(changes).length) {
          await onChanged(changes, areaName);
        }
      });
      return maybeCallback(promise, cb);
    }
  };

  return area;
}

function createPermissionsMock(spec = {}) {
  if (spec && typeof spec.contains === 'function') return spec;
  const grantedPerms = new Set(spec.permissions || []);
  const grantedOrigins = new Set(spec.origins || []);
  const onAdded = createEvent();
  const onRemoved = createEvent();

  return {
    async contains({ permissions = [], origins = [] } = {}) {
      return permissions.every((p) => grantedPerms.has(p)) && origins.every((o) => grantedOrigins.has(o));
    },
    async request({ permissions = [], origins = [] } = {}) {
      for (const p of permissions) grantedPerms.add(p);
      for (const o of origins) grantedOrigins.add(o);
      const payload = { permissions: [...permissions], origins: [...origins] };
      for (const fn of onAdded.listeners) await fn(structuredClone(payload));
      return true;
    },
    async remove({ permissions = [], origins = [] } = {}) {
      for (const p of permissions) grantedPerms.delete(p);
      for (const o of origins) grantedOrigins.delete(o);
      const payload = { permissions: [...permissions], origins: [...origins] };
      for (const fn of onRemoved.listeners) await fn(structuredClone(payload));
      return true;
    },
    onAdded,
    onRemoved
  };
}

function createChromeMock({
  local,
  session,
  id = 'own',
  urlPrefix = `chrome-extension://${id}/`,
  sendMessage,
  permissions,
  cookies,
  tabs,
  windows
} = {}) {
  const storageOnChanged = createEvent();
  storageOnChanged.dispatch = async (changes, areaName = 'local') => {
    const snapshot = structuredClone(changes);
    await Promise.all(storageOnChanged.listeners.map((fn) => fn(structuredClone(snapshot), areaName)));
  };

  const runtimeOnMessage = createEvent();
  runtimeOnMessage.dispatch = (message, sender = { id }) =>
    new Promise((resolve, reject) => {
      const listeners = runtimeOnMessage.listeners;
      if (!listeners.length) {
        resolve(undefined);
        return;
      }
      let settled = false;
      let keptAsync = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        resolve(structuredClone(value));
      };
      const payload = structuredClone(message);
      const senderCopy = structuredClone(sender);
      for (const fn of listeners) {
        try {
          const result = fn(payload, senderCopy, done);
          if (result === true) {
            keptAsync = true;
          } else if (result && typeof result.then === 'function') {
            keptAsync = true;
            result.then(done, reject);
          }
        } catch (err) {
          if (!settled) {
            settled = true;
            reject(err);
          }
          return;
        }
        if (settled) return;
      }
      if (!keptAsync && !settled) {
        settled = true;
        resolve(undefined);
      }
    });

  const localArea =
    local && typeof local.get === 'function'
      ? local
      : createStorageArea(local, { onChanged: storageOnChanged.dispatch, areaName: 'local' });

  const sessionArea =
    session && typeof session.get === 'function'
      ? session
      : createStorageArea(session, { onChanged: storageOnChanged.dispatch, areaName: 'session' });

  const runtimeSendMessage = (message, cb) => {
    const promise = Promise.resolve().then(() =>
      typeof sendMessage === 'function'
        ? sendMessage(structuredClone(message))
        : runtimeOnMessage.dispatch(message, { id })
    );
    if (typeof cb === 'function') {
      promise.then((value) => cb(structuredClone(value)));
      return undefined;
    }
    return promise.then((value) => structuredClone(value));
  };

  const chrome = {
    runtime: {
      id,
      lastError: null,
      getURL: (p = '') => urlPrefix + String(p).replace(/^\//, ''),
      onMessage: runtimeOnMessage,
      sendMessage: runtimeSendMessage
    },
    storage: {
      local: localArea,
      session: sessionArea,
      onChanged: storageOnChanged
    }
  };

  if (permissions !== false && permissions !== null) {
    chrome.permissions = createPermissionsMock(permissions);
  }
  if (cookies !== undefined) chrome.cookies = cookies;
  if (tabs !== undefined) chrome.tabs = tabs;
  if (windows !== undefined) chrome.windows = windows;

  return chrome;
}

module.exports = {
  createStorageArea,
  createChromeMock
};
