interface NativePerson {
  name: string;
  avatar: string;
  avatarView: { src: string; isSnoovatar: boolean };
}
interface NativeRoomMember {
  userId?: string;
}
interface NativeRoom {
  roomId?: string;
  client?: NativeClient;
  currentState?: {
    getStateEvents?(
      type: string,
      key: string
    ):
      | {
          getContent?(): { displayname?: unknown } | undefined;
          getUnsigned?():
            | Record<
                string,
                { 'com.reddit.profile'?: { username?: unknown; icon_url?: unknown } } | undefined
              >
            | undefined;
        }
      | null
      | undefined;
  };
  getJoinedMembers?(): NativeRoomMember[] | undefined;
  getMembersWithMembership?(membership: string): NativeRoomMember[] | undefined;
}
interface NativeClient {
  getUserId?(): string | null | undefined;
  getRooms?(): NativeRoom[] | undefined;
}
interface NativeProfile {
  displayName?: unknown;
  avatar?: object;
  [key: string]: unknown;
}
interface NativeUsers {
  [method: string]: unknown;
}
/** A Reddit chat custom element (Lit component) as the hooks see it. */
interface NativeHost extends HTMLElement {
  roomId?: string;
  getRoom?(): NativeRoom | undefined;
  requestUpdate?(): void;
  updated?: (...args: unknown[]) => unknown;
  users?: NativeUsers | null;
  usersController?: NativeUsers | null;
  roomController?: (NativeUsers & { roomId?: string; getRoom?(): NativeRoom | undefined }) | null;
  username?: unknown;
  isCommunityAgent?: unknown;
}
interface NativeContext {
  client: NativeClient;
  rsHosts?: NativeHost[];
  all(selector: string): NativeHost[];
}
/** What a hook replacement runs as: the host, or a controller such as the room controller. */
type NativeThis = NativeHost & { roomId?: string; getRoom?(): NativeRoom | undefined };
type HookTarget = Record<string, unknown>;
type NativeArgs = [id: string, ...rest: unknown[]];
type NativeReplace = (
  this: NativeThis,
  original: (...args: NativeArgs) => unknown,
  args: NativeArgs
) => unknown;
interface NativeHookEntry {
  original: unknown;
  wrapper: unknown;
}
interface NativeUpdateRequest {
  owner?: string;
  people?: Array<{ id: string; name: string; avatar: string }>;
  rooms?: Array<{ id: string; person: string }>;
  restoring?: boolean;
}
declare var RCSNativeIdentities:
  | Readonly<{
      update(ctx: NativeContext, request: NativeUpdateRequest): { hooks: number } | undefined;
      clear(): void;
      configure(getContext: () => NativeContext, bindEvent?: unknown): void;
      setClient(client: NativeClient | null): void;
    }>
  | undefined;

(() => {
  let owner = '',
    people = new Map<string, NativePerson>(),
    rooms = new Map<string, NativePerson>(),
    signature = '';
  const hookTargets = new WeakMap<object, Map<string, NativeHookEntry>>(),
    hookRefs = new Set<WeakRef<object>>();
  const hookRegistry = new FinalizationRegistry<WeakRef<object>>((ref) => hookRefs.delete(ref));
  let contextProvider: (() => NativeContext) | null = null,
    identityClient: NativeClient | null = null,
    identityAccount = '',
    pending = false;
  let eventBinder: ((host: NativeHost) => void) | null = null;
  const boundEventHosts = new WeakSet(),
    announcedApps = new WeakSet();
  const placeholder = (value: unknown) =>
    typeof value === 'string' && ['[deleted]', 'Someone'].includes(value.trim());
  // "…" only covers a short recovery window; after that Reddit's own label shows.
  const pendingMs = 6000;
  let pendingSince = 0,
    pendingTimer: ReturnType<typeof setTimeout> | null = null;
  const waiting = () => pending && Date.now() - pendingSince < pendingMs;
  function refreshHosts() {
    const ctx = contextProvider?.();
    for (const host of ctx?.rsHosts || ctx?.all('*') || [])
      if (host.isConnected && host.tagName.startsWith('RS-')) host.requestUpdate?.();
  }
  function setPending(value: unknown) {
    const next = Boolean(value);
    if (next && !pending) pendingSince = Date.now();
    pending = next;
    clearTimeout(pendingTimer!);
    if (pending) pendingTimer = setTimeout(refreshHosts, pendingMs + 50);
  }
  // A deleted account's membership record in a room Reddit already loaded
  // usually keeps the name and avatar it had. Use it when no saved identity
  // exists (for example a browser where the extension never saw the person).
  const stateNames = new Map<string, { value: NativePerson | null; at: number }>(),
    stateTtl = 60000;
  function stateIdentity(id: unknown) {
    if (typeof id !== 'string' || !/^@[^:\s]+:[^\s]+$/.test(id)) return null;
    const cached = stateNames.get(id);
    if (cached && Date.now() - cached.at < stateTtl) return cached.value;
    let value: NativePerson | null = null;
    try {
      const client = identityClient || contextProvider?.()?.client;
      for (const room of client?.getRooms?.() || []) {
        const event = room.currentState?.getStateEvents?.('m.room.member', id);
        if (!event) continue;
        const content = event.getContent?.() || {},
          profile = (event.getUnsigned?.() || {})['m.relations']?.['com.reddit.profile'];
        const name = [profile?.username, content.displayname]
          .map((v: unknown) => (typeof v === 'string' ? v.replace(/^u\//i, '').trim() : ''))
          .find((v) => /^[A-Za-z0-9_-]{3,20}$/.test(v) && !/^t2_/.test(v));
        if (name) {
          const avatar = safeAvatar(typeof profile?.icon_url === 'string' ? profile.icon_url : '');
          value = { name, avatar, avatarView: { src: avatar, isSnoovatar: false } };
          break;
        }
      }
    } catch {
      /* Reddit's client model changed: keep its own label. */
    }
    if (stateNames.size > 500) stateNames.delete(stateNames.keys().next().value!);
    stateNames.set(id, { value, at: Date.now() });
    return value;
  }
  const seenPlaceholder = new Set<string>();
  function rememberPlaceholder(id?: string | null) {
    if (!id) return;
    seenPlaceholder.delete(id);
    seenPlaceholder.add(id);
    if (seenPlaceholder.size > 1024) seenPlaceholder.delete(seenPlaceholder.values().next().value!);
  }
  function currentPerson(id?: string | null, room = false) {
    return identityClient?.getUserId?.() === owner ? (room ? rooms : people).get(id!) : undefined;
  }
  function fallbackPerson(id?: string | null) {
    return seenPlaceholder.has(id!) ? stateIdentity(id) : null;
  }
  const currentName = (id?: string | null, room = false) => currentPerson(id, room)?.name;
  function safeAvatar(value: string) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.hash &&
        ![...url.searchParams.keys()].some((key) =>
          /token|auth|signature|credential|password|(?:^|[_-])key(?:$|[_-])/i.test(key)
        )
        ? url.href
        : '';
    } catch {
      return '';
    }
  }

  function bindHost(host: NativeHost) {
    if (host.tagName === 'RS-TIMELINE-EVENT' && eventBinder) {
      try {
        eventBinder(host);
      } catch {
        /* Keep Reddit usable if its event model changes. */
      }
      if (!boundEventHosts.has(host) && typeof host.updated === 'function') {
        const updated = host.updated,
          binder = eventBinder;
        host.updated = function (this: NativeHost, ...args: unknown[]) {
          const result = updated.apply(this, args);
          try {
            binder(this);
          } catch {}
          return result;
        };
        boundEventHosts.add(host);
      }
    }
    // Announce each rs-app instance once; re-emitting on every update() loops content.js refresh().
    if (host.tagName === 'RS-APP' && !announcedApps.has(host)) {
      announcedApps.add(host);
      document.dispatchEvent(new CustomEvent('rcs-chat-starting'));
    }
    let installed = false;
    for (const users of [host.users, host.usersController]) {
      installed =
        hook(users, 'getDisplayName', function (original, args) {
          const recovered = currentName(args[0]);
          if (recovered) return recovered;
          const value = original.apply(this, args);
          if (!placeholder(value)) return value;
          rememberPlaceholder(args[0]);
          const kept = stateIdentity(args[0]);
          if (kept) return kept.name;
          return waiting() ? '…' : value;
        }) || installed;
      installed =
        hook(users, 'getAvatar', function (original, args) {
          const person = currentPerson(args[0]) || fallbackPerson(args[0]);
          return person?.avatar ? person.avatarView : original.apply(this, args);
        }) || installed;
      installed =
        hook(users, 'getRedditUser', function (original, args) {
          const profile = original.apply(this, args) as NativeProfile | null | undefined;
          let person: NativePerson | null | undefined = currentPerson(args[0]);
          if (!person && profile && placeholder(profile.displayName)) {
            rememberPlaceholder(args[0]);
            person = stateIdentity(args[0]);
          }
          return profile && (person || (waiting() && placeholder(profile.displayName)))
            ? {
                ...profile,
                displayName: person?.name || '…',
                ...(person?.avatar
                  ? {
                      avatar: {
                        ...profile.avatar,
                        src: person.avatar,
                        isSnoovatar: false,
                        snoovatarSrc: undefined
                      },
                      snoovatarIcon: undefined
                    }
                  : {})
              }
            : profile;
        }) || installed;
    }
    installed =
      hook(host.roomController, 'getDirectRoomUsername', function (original, args) {
        const recovered = currentName(this.roomId || this.getRoom?.()?.roomId, true);
        if (recovered) return recovered;
        const value = original.apply(this, args);
        if (!placeholder(value)) return value;
        const room = this.getRoom?.(),
          me = room?.client?.getUserId?.() || identityClient?.getUserId?.(),
          other = room
            ?.getJoinedMembers?.()
            ?.concat(room?.getMembersWithMembership?.('leave') || [])
            .map((m) => m.userId)
            .find((id) => id && id !== me);
        const kept = other && stateIdentity(other);
        if (kept) {
          rememberPlaceholder(other);
          return kept.name;
        }
        return waiting() ? '…' : value;
      }) || installed;
    if (host.tagName === 'RS-USERNAME')
      installed =
        hook(host, 'render', function (original, args) {
          const id = this.getAttribute('user-id'),
            fallback = placeholder(this.username) ? (rememberPlaceholder(id), stateIdentity(id)?.name) : '';
          const recovered =
            currentName(id) || fallback || (waiting() && placeholder(this.username) ? '…' : '');
          return recovered
            ? original.apply(
                new Proxy(this, {
                  get: (target, key) => (key === 'username' ? recovered : Reflect.get(target, key, target))
                }),
                args
              )
            : original.apply(this, args);
        }) || installed;
    if (host.tagName === 'RS-USER-AVATAR')
      installed =
        hook(host, 'render', function (original, args) {
          const avatar = (
            currentPerson(this.getAttribute('user-id')) || fallbackPerson(this.getAttribute('user-id'))
          )?.avatar;
          // Supply presentation inputs only; preserve native membership/profile flags.
          return avatar && !this.isCommunityAgent
            ? original.apply(
                new Proxy(this, {
                  get: (target, key) =>
                    key === 'icon' ? avatar : key === 'snoovatar' ? null : Reflect.get(target, key, target)
                }),
                args
              )
            : original.apply(this, args);
        }) || installed;
    return installed;
  }
  function configure(getContext: () => NativeContext, bindEvent?: unknown) {
    contextProvider = getContext;
    eventBinder = typeof bindEvent === 'function' ? (bindEvent as (host: NativeHost) => void) : null;
    // Register before Reddit defines its components: connectedCallback runs before Lit's first paint.
    const prepare = (constructor: CustomElementConstructor) => {
      const proto = constructor.prototype,
        original = proto.connectedCallback;
      if (typeof original !== 'function' || Object.hasOwn(proto, '__rcsConnect')) return;
      Object.defineProperty(proto, '__rcsConnect', { value: true });
      proto.connectedCallback = function (this: NativeHost, ...args: unknown[]) {
        bindHost(this);
        return original.apply(this, args);
      };
    };
    const define = customElements.define;
    customElements.define = function (
      this: CustomElementRegistry,
      name: string,
      constructor: CustomElementConstructor,
      ...args: [ElementDefinitionOptions?]
    ) {
      try {
        if (name.startsWith('rs-')) prepare(constructor);
      } catch {
        /* Let Reddit register future incompatible components normally. */
      }
      return define.call(this, name, constructor, ...args);
    };
    const initial = getContext();
    for (const host of initial.rsHosts ||
      initial.all('*').filter((e: NativeHost) => e.tagName.startsWith('RS-')))
      bindHost(host);
  }
  function clear() {
    owner = '';
    people.clear();
    rooms.clear();
    signature = '';
    setPending(false);
    identityClient = null;
    identityAccount = '';
    stateNames.clear();
    seenPlaceholder.clear();
    for (const ref of hookRefs) {
      hookRegistry.unregister(ref);
      const target = ref.deref();
      if (!target) continue;
      for (const [key, { original, wrapper }] of hookTargets.get(target)!)
        if ((target as HookTarget)[key] === wrapper) (target as HookTarget)[key] = original;
      hookTargets.delete(target);
    }
    hookRefs.clear();
    refreshHosts();
  }
  function setClient(client?: NativeClient | null) {
    const account = client?.getUserId?.();
    if (account && account !== identityAccount) {
      stateNames.clear();
      seenPlaceholder.clear();
      identityAccount = account;
    }
    identityClient = client!;
  }
  function hook(object: object | null | undefined, key: string, replace: NativeReplace) {
    if (!object || typeof (object as HookTarget)[key] !== 'function') return false;
    let target = object as HookTarget;
    while (!Object.hasOwn(target, key) && Object.getPrototypeOf(target))
      target = Object.getPrototypeOf(target);
    let methods = hookTargets.get(target);
    if (methods?.has(key)) return false;
    const original = target[key] as (...args: NativeArgs) => unknown;
    const wrapper = function (this: NativeThis, ...args: NativeArgs) {
      return replace.call(this, original, args);
    };
    try {
      target[key] = wrapper;
    } catch {
      return false;
    }
    if (target[key] !== wrapper) return false;
    if (!methods) {
      methods = new Map<string, NativeHookEntry>();
      hookTargets.set(target, methods);
      const ref = new WeakRef(target);
      hookRefs.add(ref);
      hookRegistry.register(target, ref, ref);
    }
    methods.set(key, { original, wrapper });
    return true;
  }
  function update(ctx: NativeContext, request: NativeUpdateRequest) {
    const current = ctx.client.getUserId!()!;
    if (request.owner && request.owner !== current) return;
    if (owner && owner !== current) clear();
    owner = current;
    setClient(ctx.client);
    const valid = (id: unknown): id is string =>
      typeof id === 'string' && /^@[^:\s]+:[^\s]+$/.test(id) && id !== current;
    people = new Map<string, NativePerson>(
      (Array.isArray(request.people) ? request.people : [])
        .filter((p) => valid(p?.id) && /^[A-Za-z0-9_-]{3,20}$/.test(p.name || ''))
        .map((p): [string, NativePerson] => {
          const avatar = safeAvatar(p.avatar),
            previous = people.get(p.id);
          return [
            p.id,
            previous?.name === p.name && previous!.avatar === avatar
              ? previous
              : { name: p.name, avatar, avatarView: { src: avatar, isSnoovatar: false } }
          ];
        })
    );
    rooms = new Map<string, NativePerson>(
      (Array.isArray(request.rooms) ? request.rooms : [])
        .filter((r) => typeof r?.id === 'string' && r.id.length <= 1000 && people.has(r.person))
        .map((r): [string, NativePerson] => [r.id, people.get(r.person)!])
    );
    const next = JSON.stringify([[...people], [...rooms]]),
      changed = pending !== Boolean(request.restoring) || signature !== next;
    signature = next;
    setPending(request.restoring);
    const hosts = ctx.rsHosts || ctx.all('*').filter((e: NativeHost) => e.tagName.startsWith('RS-'));
    for (const host of hosts) {
      const installed = bindHost(host);
      if (changed || installed) host.requestUpdate?.();
    }
    let hooks = 0;
    for (const ref of hookRefs) {
      const target = ref.deref();
      if (target) hooks += hookTargets.get(target)!.size;
      else hookRefs.delete(ref);
    }
    return { hooks };
  }
  document.addEventListener('rcs-native-identities-clear', clear);
  document.addEventListener('rcs-native-identities-start', () => setPending(true));
  globalThis.RCSNativeIdentities = Object.freeze({ update, clear, configure, setClient });
})();
